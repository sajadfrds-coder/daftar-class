import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { getTelegram, sendTelegramMessage } from '@/lib/telegram'
import { sendPushToTeachers } from '@/lib/push'
import { kickSync } from '@/lib/sync'
import { recordChatMessage } from '@/lib/chat-store'
import { recordWebUpload } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { webUploadFileError } from '@/lib/drive-bulk-core'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON
import { HttpError } from '@/lib/rbac'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60 // پیوستِ چت: یک فایل تا ۲۵ مگابایت + آپلود درایو

/**
 * چت وب شاگرد↔استاد (دور ۴۵) — روی همان فروشندهٔ ChatMessage که چت
 * تلگرامی استفاده می‌کند؛ یعنی پیام‌های تلگرام و وب در یک رشته‌اند و
 * از هر دو سمت دیده می‌شوند.
 *
 * GET  ?s=token      → ۶۰ پیام آخر + نام استاد + رسید خواندن شاگرد
 * POST {token, body} → پیام شاگرد + اعلان استاد (پوش مرورگر + تلگرام)
 *
 * دور ۸۶ — پیام‌رسانِ پیوست‌دار:
 *   GET  حالا fileId و mime را هم برمی‌گرداند تا حبابِ پیوست (پیش‌نمایشِ
 *        عکس، پخش‌کنندهٔ صدا، کارتِ فایل) در چتِ شاگرد رندر شود؛
 *        بایت‌ها از /api/messages/file?id=…&s=token سرو می‌شوند
 *   POST multipart (file + body اختیاری) → پیوستِ شاگرد در خودِ گفتگو:
 *        همان خطِ لولهٔ بارگذاری وبِ دور ۸۲ (recordWebUpload — درایوی
 *        استاد + دفتر کل + خبرِ چت با جنسِ MIME واقعی) + پوشِ استاد.
 *        مرزِ فایل: webUploadFileError (۲۵MB + deny-list)؛ ضداسپم:
 *        همان ۱۲ پیام/دقیقه + سقفِ ساعتیِ ۲۰ فایل داخل recordWebUpload
 */

/** پاسخ این مسیر شخصیِ شاگرد است (توکن در بدنه/URL) — هرگز کش نشود */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const
const MAX_BODY = 2000

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    const [rows, teacherName] = await Promise.all([
      db.chatMessage.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        take: 60,
      }),
      getTeacherName().catch(() => 'استاد'),
    ])

    // رسید خواندن: پیام‌های استاد که شاگرد در وب دید → readByStudent
    const nowUnread = rows.filter((m) => m.sender === 'teacher' && !m.readByStudent).map((m) => m.id)
    if (nowUnread.length) {
      await db.chatMessage.updateMany({
        where: { id: { in: nowUnread } },
        data: { readByStudent: true, readAt: new Date() },
      }).catch(() => {})
    }

    return NextResponse.json({
      ok: true,
      teacherName,
      messages: rows
        .slice()
        .reverse()
        .map((m) => ({
          id: m.id,
          sender: m.sender,
          body: m.body,
          kind: m.kind,
          fileName: m.fileName,
          // دور ۸۶ — پیوستِ گفتگو (null یعنی پیام متنی/رسانهٔ بدون فایل)
          fileId: m.fileId,
          mime: m.mime,
          readByTeacher: m.readByTeacher,
          readByStudent: m.readByStudent,
          at: m.createdAt,
        })),
    }, { headers: NO_STORE })
  } catch (e) {
    return NextResponse.json({ error: 'خطای سرور' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    // دور ۸۶ — پیام‌رسانِ پیوست‌دار: فرمِ چندبخشی (فایل) از همان خطِ لولهٔ
    // بارگذاری وبِ دور ۸۲ می‌گذرد؛ مسیرِ JSON متنی دست‌نخورده ماند
    const contentType = request.headers.get('content-type') || ''
    if (contentType.includes('multipart/form-data')) {
      return await postAttachment(request)
    }
    // دور ۴۹ — سقف بدنهٔ JSON؛ بدنهٔ خراب/خالی مثل قبل به اعتبارسنجیِ زیر برمی‌گردد (۴۰۰)
    let body: Record<string, any>
    try {
      body = await safeJson(request)
    } catch (e) {
      if (e instanceof HttpError && e.status !== 400) throw e
      body = {}
    }
    const token = String(body.token || '')
    const text = String(body.body || '').trim().slice(0, MAX_BODY)
    if (!token || !text) {
      return NextResponse.json({ error: 'متن پیام خالی است' }, { status: 400, headers: NO_STORE })
    }

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    // ضداسپم ساده: بیش از ۱۲ پیام در یک دقیقه از این شاگرد رد می‌شود
    const since = new Date(Date.now() - 60_000)
    const recent = await db.chatMessage.count({
      where: { studentId: student.id, sender: 'student', createdAt: { gte: since } },
    })
    if (recent >= 12) {
      return NextResponse.json({ error: 'کمی صبر کن و بعد دوباره بفرست' }, { status: 429, headers: NO_STORE })
    }

    const rec = await recordChatMessage({
      studentId: student.id,
      sender: 'student',
      body: text,
      kind: 'text',
      fromRole: 's',
      delivered: true,
    })
    if (!rec.ok) return NextResponse.json({ error: 'ثبت پیام ناموفق بود' }, { status: 500, headers: NO_STORE })

    // اعلان استاد: پوش مرورگر + (اگر استاد ربات را استارت زده) تلگرام
    void sendPushToTeachers(
      { title: `💬 پیام از ${student.name}`, body: text.slice(0, 90), url: '/?tab=students' },
      student.teacherId,
    ).catch(() => {})
    void (async () => {
      try {
        const tg = await getTelegram()
        if (tg?.teacherChatId) {
          await sendTelegramMessage(
            tg.teacherChatId,
            `💬 ${student.name} (از صفحهٔ وب):

${text.slice(0, 600)}`,
          )
        }
      } catch { /* اعلان اختیاری است — پیام در اینباکس وب می‌ماند */ }
    })()

    void kickSync()

    return NextResponse.json({
      ok: true,
      message: { id: rec.id, sender: 'student', body: text, kind: 'text', readByTeacher: false, at: new Date() },
    }, { headers: NO_STORE })
  } catch (e) {
    // دور ۴۹ — سقفِ بدنه پیامِ خطای خودش را دارد (۴۱۳)، نه ۵۰۰
    if (e instanceof HttpError) {
      return NextResponse.json({ error: e.message }, { status: e.status, headers: NO_STORE })
    }
    return NextResponse.json({ error: 'خطای سرور' }, { status: 500, headers: NO_STORE })
  }
}

/**
 * دور ۸۶ — پیوستِ شاگرد در خودِ گفتگو (multipart):
 *   token (URL یا فرم) + file + body (یادداشت اختیاری)
 *
 * فایل از recordWebUpload دور ۸۲ می‌گذرد: پوشهٔ شمسیِ «دریافتی از وب» در
 * درایوی استاد + ردیف دفتر کل (inbound, source=web) + خبر در جریان گفتگو
 * با جنسِ MIME واقعی (عکس photo، ویس voice، …). ضداسپم همان ۱۲ پیام/دقیقه
 * (خبرِ چتِ recordWebUpload هم ChatMessage می‌سازد — همین گارد پوششش می‌دهد)
 * + سقفِ ساعتیِ ۲۰ فایل داخل خودِ recordWebUpload. اعلانِ استاد: پوشِ
 * مرورگر (fail-soft — خبرِ چت و دفتر کل از قبل زنده‌اند).
 */
async function postAttachment(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    let token = searchParams.get('s') || ''

    const form = await request.formData()
    // توکن از URL (الگوی همهٔ مسیرهای شاگرد) یا از فرم — هر کدام بود
    if (!token) token = String(form.get('token') || form.get('s') || '')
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

    const note = String(form.get('body') || '').trim().slice(0, 400)

    // همان ضداسپمِ پیام متنی — ۱۲ پیام/دقیقه؛ خبرِ چتِ پایین‌دستی هم همین‌جا سد می‌شود
    const since = new Date(Date.now() - 60_000)
    const recent = await db.chatMessage.count({
      where: { studentId: student.id, sender: 'student', createdAt: { gte: since } },
    })
    if (recent >= 12) {
      return NextResponse.json({ error: 'کمی صبر کن و بعد دوباره بفرست' }, { status: 429, headers: NO_STORE })
    }

    // پلِ زمانِ اجرا (idempotent) پیش از ثبت دفتر کل — الگوی upload دور ۸۲
    await ensureExchangeSchema()

    const r = await recordWebUpload({
      studentId: student.id,
      buffer: Buffer.from(await f.arrayBuffer()),
      fileName: f.name || 'documento',
      mimeType: f.type || 'application/octet-stream',
      note: note || null,
    })
    if (!r.ok) {
      return NextResponse.json({ error: r.error || 'ارسال فایل ناموفق بود' }, { status: 400, headers: NO_STORE })
    }

    // اعلان استاد — پوشِ مرورگر؛ باز می‌شود روی میز کارِ پیام‌ها
    void sendPushToTeachers(
      { title: `📎 سند از ${student.name} (از چت)`, body: r.exchange?.fileName || '', url: '/?tab=messages' },
      student.teacherId,
    ).catch(() => {})

    void kickSync() // سینک فوری: ردیف دفتر کل همان لحظه به نمونهٔ ربات می‌رسد

    // پیامِ گفتگو داخلِ خودِ recordWebUpload ثبت می‌شود (fail-soft) —
    // کلاینت بعد از ارسال فهرست را رفرش می‌کند تا حباب بیاید
    return NextResponse.json({ ok: true, exchange: r.exchange }, { headers: NO_STORE })
  } catch (e) {
    console.error('POST /api/student-view/chat (attachment) error', e)
    return NextResponse.json({ error: 'ارسال فایل ناموفق بود — دوباره تلاش کن' }, { status: 500, headers: NO_STORE })
  }
}
