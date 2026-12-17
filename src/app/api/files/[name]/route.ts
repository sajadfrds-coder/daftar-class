import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { currentTeacher } from '@/lib/teachers'
import { readStoredFile, isDriveKey } from '@/lib/storage'
import { secureCompare } from '@/lib/secure-compare'

/**
 * سرو کردن فایل‌ها — چه روی گوگل درایو (drv-...) و چه لوکال.
 * نام‌های drv-<fileId> از درایو استریم می‌شوند؛ نام‌های hex.ext از دیسک.
 *
 * دور ۲۲ (P0): قبلاً این مسیر برای همهٔ جهان بدون احراز هویت باز بود. حالا:
 *  - استادِ واردشده → مجاز (غیر از مالک، فقط فایل‌های شاگردهای خودش)
 *  - وگرنه فقط با ?s=<token شاگرد> و فقط برای فایل‌های «همان شاگرد»
 */

interface Params {
  params: Promise<{ name: string }>
}

/** مالکِ واقعی فایل: submission → task → studentId، پیوست تکلیف، یا عکس پروفایل شاگرد */
async function fileOwnerStudentId(name: string): Promise<string | null> {
  // اپدیت فوق‌سنگین — خطای DB دیگر fail-open نمی‌شود: قبلاً خطا → null → ردِ بررسی
  // مالکیت؛ حالا خطا به بالاترین catch می‌رود و درخواست کلاً رد می‌شود (fail-closed)
  const sub = await db.submission.findFirst({
    where: { OR: [{ filePath: name }, { audioPath: name }, { feedbackAudioPath: name }] },
    select: { taskId: true },
  })
  if (sub) {
    const task = await db.task.findUnique({ where: { id: sub.taskId }, select: { studentId: true } })
    if (task) return task.studentId
  }
  const att = await db.taskAttachment.findFirst({ where: { filePath: name }, select: { taskId: true } })
  if (att) {
    const task = await db.task.findUnique({ where: { id: att.taskId }, select: { studentId: true } })
    if (task) return task.studentId
  }
  const st = await db.student.findFirst({ where: { photoPath: name }, select: { id: true } })
  if (st) return st.id
  return null
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { name } = await params
    // drv-<id> (درایو) یا hex.ext (لوکال)
    const valid = isDriveKey(name) || /^[A-Za-z0-9]+\.[A-Za-z0-9]+$/.test(name)
    if (!valid) return NextResponse.json({ error: 'نام فایل نامعتبر است' }, { status: 400 })

    // ——— دور ۲۲ (P0): دروازهٔ دسترسی ———
    const { searchParams } = new URL(request.url)
    const teacher = await currentTeacher(request)
    if (teacher) {
      // استاد واردشده: غیر از مالک، فقط فایل‌های شاگردهای خودش (فایل‌های بی‌مالک مثل منابع عمومی مجازند)
      if (teacher.role !== 'owner') {
        const ownerId = await fileOwnerStudentId(name)
        if (ownerId) {
          const owner = await db.student.findUnique({ where: { id: ownerId }, select: { teacherId: true } })
          if (owner?.teacherId && owner.teacherId !== teacher.id) {
            return NextResponse.json({ error: 'دسترسی به این فایل مجاز نیست' }, { status: 403 })
          }
        }
      }
    } else {
      // شاگرد از صفحهٔ خودش (?s=token) — فقط فایل‌های «همان شاگرد»
      const sToken = searchParams.get('s') || ''
      if (!sToken) {
        return NextResponse.json({ error: 'برای این فایل باید وارد شوی یا از صفحهٔ خودِ شاگرد باز شود' }, { status: 401 })
      }
      const ownerId = await fileOwnerStudentId(name)
      if (ownerId) {
        const owner = await db.student.findUnique({ where: { id: ownerId }, select: { token: true } })
        // مرحلهٔ ۱: مقایسهٔ زمان-ثابت توکن شاگرد
        if (!owner || !secureCompare(owner.token, sToken)) {
          return NextResponse.json({ error: 'دسترسی به این فایل مجاز نیست' }, { status: 403 })
        }
      } else {
        // فایل بدون-مالک (مثل منابع کتابخانهٔ مشترک) — با هر توکن معتبرِ شاگرد باز می‌شود
        const anyStudent = await db.student.findUnique({ where: { token: sToken }, select: { id: true } })
        if (!anyStudent) {
          return NextResponse.json({ error: 'دسترسی به این فایل مجاز نیست' }, { status: 403 })
        }
      }
    }

    const stored = await readStoredFile(name)
    if (!stored) return NextResponse.json({ error: 'فایل پیدا نشد' }, { status: 404 })

    // اپدیت فوق‌سنگین (P0) — Content-Type دیگر به metadata درایو «اعتماد» نمی‌کند:
    // آپلودکننده هر MIME‑ی خواست موقع آپلود ادعا می‌کند؛ فایلِ HTML روی درایو
    // با text/html سرو می‌شد → اسکریپت روی دامنهٔ اپ اجرا می‌شد (stored-XSS).
    // فقط خانواده‌های امنِ قابل‌نمایش inline مجازند؛ بقیه octet-stream + دانلود.
    const rawFamily = String(stored.mimeType || '').split(';')[0].trim().toLowerCase()
    const INLINE_SAFE = /^(image\/(png|jpeg|jpg|gif|webp|bmp)|audio\/(mpeg|mp3|wav|ogg|webm|mp4|aac|x-m4a|m4a)|video\/(mp4|webm)|application\/pdf|text\/plain)$/
    const inlineSafe = INLINE_SAFE.test(rawFamily)
    const serveType = inlineSafe ? rawFamily : 'application/octet-stream'

    const headers: Record<string, string> = {
      'Content-Type': serveType,
      // مرحلهٔ ۱۵ ممیزی — مسیر توکن‌دار: بدون کش (کوکی/توکنِ شخصی) و بدون sniffer
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    // هر چیز غیرقابل‌نمایش امن (HTML/SVG/JS/خام) همیشه به‌صورت دانلود سرو می‌شود
    if (searchParams.get('download') || !inlineSafe) {
      // نام اصلی فایل: از تحویلی (فایل/صدا/پاسخ صوتی) یا پیوست تکلیف یا عکس پروفایل
      let fileName = ''
      try {
        const sub = await db.submission.findFirst({
          where: {
            OR: [{ filePath: name }, { audioPath: name }, { feedbackAudioPath: name }],
          },
        })
        if (sub) {
          fileName = sub.fileName || sub.audioName || sub.feedbackAudioName || ''
        }
        if (!fileName) {
          const att = await db.taskAttachment.findFirst({ where: { filePath: name } })
          fileName = att?.fileName || ''
        }
        if (!fileName) {
          const st = await db.student.findFirst({ where: { photoPath: name } })
          fileName = st?.name ? `عکس-${st.name}` : ''
        }
      } catch { /* بی‌اهمیت */ }
      headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(fileName || name)}`
    }

    return new NextResponse(new Uint8Array(stored.buffer), { headers })
  } catch (e) {
    console.error('GET /api/files/[name] error', e)
    return NextResponse.json({ error: 'فایل پیدا نشد' }, { status: 404 })
  }
}
