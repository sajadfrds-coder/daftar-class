import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { kickSync } from '@/lib/sync'
import { sendPushToTeachers } from '@/lib/push'
import { recordWebUpload } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { ensureExchangeGradeSchema } from '@/lib/drive-exchange-grade-schema'
import { webUploadFileError } from '@/lib/drive-bulk-core'

/**
 * دور ۸۲ (گام ۴) — بارگذاری مستقیم سند از پنل وبِ شاگرد:
 *
 *   GET  ?s=token → ۳۰ بارگذاریِ اخیرِ همین شاگرد (برای فهرستِ «ارسالی‌های من»)
 *   POST ?s=token (multipart: file + note اختیاری)
 *        → recordWebUpload: درایوی استاد (پوشهٔ شمسیِ «دریافتی از وب»)
 *          + ردیف دفتر کل (direction=inbound, source='web')
 *          + خبر در جریان گفتگو (ChatMessage kind=document)
 *          + اعلان پوشِ مرورگر استاد — همه fail-soft
 *
 * مرزِ فایل همان ارسال استاد است (webUploadFileError — خالص و قفل‌شده در
 * round82-web-upload.test.ts): سقف ۲۵MB + deny-list پسوندهای اجرایی؛
 * محتوای واقعی بایت‌ها هم داخل saveFile اسنیف می‌شود (مرحلهٔ ۱ امنیت).
 *
 * دور ۸۵ — GET حالا نمره و بازخوردِ استاد را هم برمی‌گرداند
 * (grade/gradedAt/feedback) تا حلقهٔ «ارسال → بررسی → نمره» برای شاگرد
 * همین‌جا بسته شود؛ ستون‌ها با ALTER خودشان را به نمونه‌های قدیمی می‌رسانند.
 */

/** پاسخ این مسیر شخصیِ شاگرد است (توکن در URL/فرم) — هرگز کش نشود */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60 // یک فایل تا ۲۵ مگابایت + آپلود درایو

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    // دور ۷۸/۸۵ — پلِ زمانِ اجرا: جدولِ دفتر کل + ستون‌های نمره پیش از خواندن
    await ensureExchangeSchema()
    await ensureExchangeGradeSchema()

    const rows = await db.driveExchange.findMany({
      where: { studentId: student.id, direction: 'inbound', source: 'web' },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        fileName: true,
        fileSize: true,
        mimeType: true,
        caption: true,
        createdAt: true,
        // دور ۸۵ — نمره و بازخوردِ استاد روی سندِ دریافتی
        grade: true,
        gradedAt: true,
        feedback: true,
      },
    })

    return NextResponse.json(
      {
        ok: true,
        uploads: rows.map((r) => ({
          id: r.id,
          fileName: r.fileName,
          fileSize: r.fileSize,
          kind: (r.mimeType || '').startsWith('audio/')
            ? 'صوت'
            : (r.mimeType || '').startsWith('image/')
              ? 'عکس'
              : 'سند',
          caption: r.caption,
          createdAt: r.createdAt.toISOString(),
          // دور ۸۵ — حلقهٔ نمره: null یعنی هنوز بررسی نشده
          grade: r.grade ?? null,
          gradedAt: r.gradedAt ? r.gradedAt.toISOString() : null,
          feedback: r.feedback ?? null,
        })),
      },
      { headers: NO_STORE }
    )
  } catch (e) {
    console.error('GET /api/student-view/upload error', e)
    return NextResponse.json({ error: 'خطای سرور' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    let token = searchParams.get('s') || ''

    const form = await request.formData()
    // توکن از URL (الگوی همهٔ مسیرهای شاگرد) یا از فرم — هر کدام بود
    if (!token) token = String(form.get('s') || '')
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file)) {
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400, headers: NO_STORE })
    }
    const f = file as File
    const fileErr = webUploadFileError(f.name || '', f.size)
    if (fileErr) {
      return NextResponse.json({ error: fileErr }, { status: 400, headers: NO_STORE })
    }

    const note = String(form.get('note') || '')
      .trim()
      .slice(0, 400)

    // دور ۷۸/۸۲ — پلِ زمانِ اجرا (idempotent) پیش از ثبت دفتر کل
    await ensureExchangeSchema()

    const r = await recordWebUpload({
      studentId: student.id,
      buffer: Buffer.from(await f.arrayBuffer()),
      fileName: f.name || 'documento',
      mimeType: f.type || 'application/octet-stream',
      note: note || null,
    })
    if (!r.ok) {
      return NextResponse.json({ error: r.error || 'بارگذاری ناموفق بود' }, { status: 400, headers: NO_STORE })
    }

    // اعلان استاد — پوشِ مرورگر (fail-soft؛ خبرِ چت و دفتر کل از قبل زنده‌اند)
    void sendPushToTeachers(
      { title: `📎 سند از ${student.name} (از وب)`, body: r.exchange?.fileName || '', url: '/?tab=drive' },
      student.teacherId,
    ).catch(() => {})

    void kickSync() // سینک فوری: ردیف دفتر کل همان لحظه به نمونهٔ ربات می‌رسد

    return NextResponse.json({ ok: true, exchange: r.exchange }, { headers: NO_STORE })
  } catch (e) {
    console.error('POST /api/student-view/upload error', e)
    return NextResponse.json({ error: 'بارگذاری ناموفق بود — دوباره تلاش کن' }, { status: 500, headers: NO_STORE })
  }
}
