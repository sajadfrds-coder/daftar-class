import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { kickSync } from '@/lib/sync'
import { recordChatMessage, stampChatMsgTgId } from '@/lib/chat-store'
import { sendDocumentToStudent } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { ensureExchangeGradeSchema } from '@/lib/drive-exchange-grade-schema'
import { webUploadFileError } from '@/lib/drive-bulk-core'
import { chatKindForMime } from '@/lib/chat-attachment-core'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60 // یک فایل تا ۲۵ مگابایت + آپلود درایو + آینه + تلگرام

/**
 * دور ۸۶ — POST /api/messages/send-file (multipart)
 *
 * پیام‌رسانِ پیوست‌دار، سمتِ استاد: فایل داخلِ خودِ گفتگو — نه در تبِ درایو.
 *
 *   فرم: studentId + file + body? (کپشن/متن) + replyToId? + priority?
 *
 * خطِ لوله — همانِ ارسالِ سند (بدونِ دوباره‌نویسی):
 *   ۱) sendDocumentToStudent (دور ۷۸/۷۹): ذخیره در درایوی استاد (پوشهٔ شمسیِ
 *      اسناد ارسالی + fallback لوکال) → آینهٔ درایوی خودِ شاگرد → خودِ فایل
 *      + کارتِ کپشن در تلگرامش → ردیف دفتر کل (outbound) — همه fail-soft
 *   ۲) recordChatMessage با همان فایل: kind از MIME واقعی (chatKindForMime)،
 *      fileId = کلیدِ ذخیره — حبابِ پیوست در چتِ دو سو
 *   ۳) مُهرِ message_id تلگرام (tgMsgIdStudent) — ریپلایِ بعدیِ شاگرد از
 *      تلگرام به همین پیام وصل می‌ماند (قاموسِ دور ۳۶) — fail-soft
 *
 * مرزِ فایل همان دور ۸۲ است (webUploadFileError): سقف ۲۵MB + deny-list
 * اجرایی/اسکریپت — یکسان با ارسال سند و بارگذاری وبِ شاگرد.
 */

const NO_STORE = { 'Cache-Control': 'no-store, private' } as const
const MAX_CAPTION = 2000
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent'])

export async function POST(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403, headers: NO_STORE })
    }
    await schemaReady

    const form = await request.formData()
    const studentId = String(form.get('studentId') || '')
    if (!studentId) {
      return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400, headers: NO_STORE })
    }
    await assertOwnedStudent(teacher, studentId)

    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true },
    })
    if (!student) {
      return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404, headers: NO_STORE })
    }

    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file)) {
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400, headers: NO_STORE })
    }
    const f = file as File
    const fileErr = webUploadFileError(f.name || '', f.size)
    if (fileErr) {
      return NextResponse.json({ error: fileErr }, { status: 400, headers: NO_STORE })
    }

    const caption = String(form.get('body') || '').trim().slice(0, MAX_CAPTION)
    const replyToId = form.get('replyToId') ? String(form.get('replyToId')) : null
    const rawPriority = String(form.get('priority') || '')
    const priority: 'low' | 'normal' | 'high' | 'urgent' = PRIORITIES.has(rawPriority)
      ? (rawPriority as 'low' | 'normal' | 'high' | 'urgent')
      : 'normal'

    // ریپلای — پیام مبنا باید به گفتگوی همین شاگرد تعلق داشته باشد (الگوی send)
    if (replyToId) {
      const src = await db.chatMessage.findUnique({
        where: { id: replyToId },
        select: { studentId: true },
      })
      if (!src || src.studentId !== studentId) {
        return NextResponse.json(
          { error: 'پیام مبنا به گفتگوی این شاگرد تعلق ندارد' },
          { status: 400, headers: NO_STORE }
        )
      }
    }

    // پلِ زمانِ اجرا (idempotent) پیش از نوشتنِ دفتر کل — الگوی upload دور ۸۲
    await ensureExchangeSchema()
    await ensureExchangeGradeSchema()

    const mimeType = f.type || 'application/octet-stream'
    const sent = await sendDocumentToStudent({
      studentId,
      buffer: Buffer.from(await f.arrayBuffer()),
      fileName: f.name || 'documento',
      mimeType,
      caption: caption || null,
      source: 'panel',
    })
    if (!sent.ok || !sent.exchange) {
      return NextResponse.json(
        { error: sent.error || 'ارسال فایل ناموفق بود' },
        { status: 400, headers: NO_STORE }
      )
    }

    // پیامِ چت با همان فایل — body فقط کپشن است (خالی یعنی فقط کارتِ پیوست)
    const kind = chatKindForMime(mimeType)
    const rec = await recordChatMessage({
      studentId,
      sender: 'teacher',
      body: caption,
      kind,
      fileId: sent.exchange.filePath,
      fileName: sent.exchange.fileName,
      mime: mimeType,
      fromRole: 't',
      delivered: true,
      replyToId,
      priority,
    })

    // مُهرِ message_id تلگرامِ نسخهٔ رسیده — ریپلایِ بعدیِ شاگرد از تلگرام
    // به همین پیام وصل بماند (fail-soft — تزئینی نیست ولی جریان را نمی‌شکند)
    if (rec.ok && sent.exchange.telegramMsgId) {
      const tgId = Number(sent.exchange.telegramMsgId)
      if (Number.isSafeInteger(tgId) && tgId > 0) {
        void stampChatMsgTgId(rec.id, 'student', tgId)
      }
    }

    void kickSync()

    return NextResponse.json(
      {
        ok: true,
        // فایل رفته (درایو + تلگرام + دفتر کل) ولی خبرِ چت ثبت نشد —
        // رفرشِ بعدی فهرست خودش می‌آورد؛ کلاینت نباید خودش حباب بسازد
        chatRecorded: rec.ok,
        telegramDelivered: sent.exchange.telegramDelivered,
        exchange: {
          id: sent.exchange.id,
          fileName: sent.exchange.fileName,
          teacherDriveLink: sent.exchange.teacherDriveLink,
          studentDriveLink: sent.exchange.studentDriveLink,
        },
        message: rec.ok
          ? {
              id: rec.id,
              sender: 'teacher',
              body: caption,
              kind,
              fileName: sent.exchange.fileName,
              fileId: sent.exchange.filePath,
              mime: mimeType,
              priority,
              status: 'sent',
              ticketId: null,
              replyToId,
              readByTeacher: true,
              readByStudent: false,
              delivered: true,
              at: new Date().toISOString(),
            }
          : null,
      },
      { headers: NO_STORE }
    )
  } catch (e) {
    return errorResponse(e)
  }
}
