import { NextResponse } from 'next/server'
import { teacherContext, canWrite, assertOwnedStudent, teacherOnly, errorResponse } from '@/lib/rbac'
import { sendDocumentToStudent } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { kickSync } from '@/lib/sync'

/**
 * دور ۷۸ — ارسال سند/تکلیف به شاگرد از پنل: POST /api/drive-exchange/send
 *
 * multipart/form-data:
 *   studentId — شاگردِ مقصد (الزامی)
 *   file      — فایل سند (الزامی، حداکثر ۲۵ مگابایت)
 *   taskId    — تکلیفِ مرتبط (اختیاری؛ اگر متعلق به همان شاگرد نباشد نادیده گرفته می‌شود)
 *   caption   — توضیح استاد روی کارت تلگرام (اختیاری)
 *
 * خطِ لوله (drive-exchange.ts): ذخیره در درایو استاد (ساختار شمسی) →
 * آینهٔ درایوی خودِ شاگرد → تحویل تلگرام → ثبت در دفتر کل DriveExchange.
 *
 * الگوی اعتبارسنجی فایل: همان مسیرِ پیوست تکلیف (api/tasks/[id]/attachments)
 * — سقف ۲۵MB، deny-list پسوندهای اجرایی، و اسنیفِ امضای بایت‌ها داخل saveFile.
 */

const MAX_FILE_SIZE = 25 * 1024 * 1024 // ۲۵ مگابایت — هم‌قاموسِ پیوست تکلیف
const BLOCKED_EXTS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'msi', 'jar', 'apk', 'app', 'sh', 'ps1', 'vbs',
  'html', 'htm', 'svg', 'xhtml', 'js', 'php', 'py', 'hta',
])

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقشِ فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }

    const form = await request.formData()
    const studentId = String(form.get('studentId') || '')
    if (!studentId) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })

    // مالکیت: استاد فقط برای شاگردِ خودش (شاگردِ استادِ دیگر → 404)
    await assertOwnedStudent(teacher, studentId)

    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file)) {
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400 })
    }
    const f = file as File
    if (f.size === 0) return NextResponse.json({ error: 'فایل خالی است' }, { status: 400 })
    if (f.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'حجم فایل باید کمتر از ۲۵ مگابایت باشد' }, { status: 400 })
    }
    const name = f.name || 'documento'
    const ext = name.includes('.')
      ? name.slice(name.lastIndexOf('.') + 1).toLowerCase()
      : ''
    if (ext && BLOCKED_EXTS.has(ext)) {
      return NextResponse.json({ error: 'فایل‌های اجرایی/اسکریپت قابل ارسال نیستند' }, { status: 400 })
    }

    const taskIdRaw = String(form.get('taskId') || '')
    const captionRaw = String(form.get('caption') || '')

    // دور ۷۸ (گام ۵ — پلِ زمانِ اجرا): جدولِ دفتر کل پیش از کار ساخته می‌شود
    // (idempotent) — تا زمانِ اعمالِ پچِ db.ts روی نمونه‌های بدونِ db push.
    // شکستِ آن جریان را نمی‌شکند؛ خودِ send هم fail-soft است.
    await ensureExchangeSchema()

    const r = await sendDocumentToStudent({
      studentId,
      taskId: taskIdRaw || null,
      buffer: Buffer.from(await f.arrayBuffer()),
      fileName: name,
      mimeType: f.type || 'application/octet-stream',
      caption: captionRaw || null,
      source: 'panel',
    })
    if (!r.ok) return NextResponse.json({ error: r.error || 'ارسال سند ناموفق بود' }, { status: 400 })

    void kickSync() // سینک فوری: ردیف دفتر کل همان لحظه به نمونهٔ ربات می‌رسد
    return NextResponse.json({ exchange: r.exchange })
  } catch (e) {
    return errorResponse(e)
  }
}
