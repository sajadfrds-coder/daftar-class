import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { readStoredFile } from '@/lib/storage'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * دور ۸۶ — سروِ پیوستِ گفتگو: GET /api/messages/file?id=<chatMsgId>
 *
 * همان بایت‌هایی که ChatMessage.fileId نگه می‌دارد (drv-… درایو یا hex.ext
 * لوکال — رسانه‌های تلگرام و پیوست‌های چتِ دو سو)، با دروازهٔ دسترسیِ مبتنی
 * بر «مالکیتِ گفتگو» — نه مالکیتِ فایلِ مسیرِ /api/files:
 *
 *  • استادِ واردشده → هر گفتگوی شاگردِ خودش (چند-استادی — assertOwnedStudent)
 *  • شاگرد (?s=token) → فقط پیوستِ گفتگوی خودش (هر دو سو: فایل خودش و
 *    سندِ ارسالیِ استاد — چون در گفتگوی اوست)
 *
 * خانوادهٔ Content-Type همان لیستِ امنِ /api/files (P0 دور ۲۲): فقط
 * image/audio/video/pdf/text قابلِ نمایشِ inline؛ بقیه octet-stream +
 * دانلود — ضدِ stored-XSS (MIME اعلامیِ آپلودکننده قابل جعل است).
 */

const NO_STORE = { 'Cache-Control': 'no-store, private' } as const

/** فقط خانواده‌های امنِ قابل‌نمایش inline — هم‌قاموسِ /api/files/[name] */
const INLINE_SAFE =
  /^(image\/(png|jpeg|jpg|gif|webp|bmp)|audio\/(mpeg|mp3|wav|ogg|webm|mp4|aac|x-m4a|m4a)|video\/(mp4|webm)|application\/pdf|text\/plain)$/

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id') || ''
    if (!id) {
      return NextResponse.json({ error: 'شناسهٔ پیام لازم است' }, { status: 400, headers: NO_STORE })
    }
    const token = searchParams.get('s') || ''

    const msg = await db.chatMessage.findUnique({
      where: { id },
      select: { id: true, studentId: true, fileId: true, fileName: true, mime: true },
    })
    if (!msg) {
      return NextResponse.json({ error: 'پیام پیدا نشد' }, { status: 404, headers: NO_STORE })
    }
    if (!msg.fileId) {
      return NextResponse.json({ error: 'این پیام پیوست ندارد' }, { status: 404, headers: NO_STORE })
    }

    // ——— دروازهٔ دسترسی: مالکیتِ گفتگو ———
    if (token) {
      // شاگرد از صفحهٔ خودش (?s=token) — فقط پیوستِ گفتگوی خودش
      const student = await db.student.findUnique({
        where: { token },
        select: { id: true },
      })
      if (!student || student.id !== msg.studentId) {
        return NextResponse.json({ error: 'دسترسی به این فایل مجاز نیست' }, { status: 403, headers: NO_STORE })
      }
    } else {
      // استادِ واردشده — مالکیتِ گفتگو (الگوی /api/messages/list)
      const deny = await teacherOnly(request)
      if (deny) return deny
      const teacher = await teacherContext(request)
      await assertOwnedStudent(teacher, msg.studentId)
    }

    const stored = await readStoredFile(msg.fileId)
    if (!stored) {
      return NextResponse.json({ error: 'فایل پیدا نشد' }, { status: 404, headers: NO_STORE })
    }

    // P0 دور ۲۲ — MIME ذخیره‌شده (درایو/لوکال) به خانوادهٔ امن محدود می‌شود؛
    // پشتیبانِ آن، mime ثبت‌شده روی خودِ پیامِ چت
    const rawFamily = String(stored.mimeType || msg.mime || '')
      .split(';')[0]
      .trim()
      .toLowerCase()
    const inlineSafe = INLINE_SAFE.test(rawFamily)
    const serveType = inlineSafe ? rawFamily : 'application/octet-stream'

    const headers: Record<string, string> = {
      'Content-Type': serveType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    // هر چیز غیرقابل‌نمایشِ امن همیشه دانلود سرو می‌شود؛ download=1 برای کارتِ دانلود
    if (searchParams.get('download') || !inlineSafe) {
      headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(
        msg.fileName || msg.fileId
      )}`
    }
    return new NextResponse(new Uint8Array(stored.buffer), { headers })
  } catch (e) {
    return errorResponse(e)
  }
}
