import { NextResponse } from 'next/server'
import { teacherContext, canWrite, teacherOnly, errorResponse } from '@/lib/rbac'
import { sendDocumentToStudent } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { parseBulkTargets } from '@/lib/drive-bulk-core'
import { kickSync } from '@/lib/sync'
import { db } from '@/lib/db'

/**
 * دور ۸۰ — ارسال گروهی سند/تکلیف به چند شاگرد: POST /api/drive-exchange/send-bulk
 *
 * multipart/form-data:
 *   studentIds — آرایهٔ JSON شناسهٔ شاگردها (الزامی، حداکثر ۲۰۰)
 *   files      — یک یا چند فایل (الزامی؛ هر فایل ≤ ۲۵MB، deny-list پسوند اجرایی)
 *   caption    — توضیح استاد روی کارت تلگرام (اختیاری)
 *   taskId     — تکلیفِ مرتبط (اختیاری؛ فقط اگر متعلق به همان شاگرد باشد وصل می‌شود)
 *
 * برای هر جفتِ (شاگرد × فایل) خطِ لولهٔ کاملِ دور ۷۸/۷۹ اجرا می‌شود:
 * درایو استاد → آینهٔ درایو خود شاگرد (شکستِ گذرا → صفِ مقاوم) → تلگرام → دفتر کل.
 * شکستِ هر جفت بقیه را متوقف نمی‌کند — پاسخ، نتیجهٔ تک‌تک را می‌دهد تا
 * پنل همان لحظه نشان دهد کدام شاگرد رسید و کدام نه.
 */

const MAX_FILE_SIZE = 25 * 1024 * 1024 // ۲۵ مگابایت — هم‌قاموسِ پیوست تکلیف
const MAX_JOBS = 400 // سقفِ ماتریسِ (شاگرد × فایل) در هر درخواست — محافظِ زمانِ پاسخ

const BLOCKED_EXTS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'msi', 'jar', 'apk', 'app', 'sh', 'ps1', 'vbs',
  'html', 'htm', 'svg', 'xhtml', 'js', 'php', 'py', 'hta',
])

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300 // حلقهٔ N×M آپلود درایو — سقفِ سخاوتمندانه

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

    // ——— شاگردهای مقصد ———
    const { ids: studentIds, error: idsError } = parseBulkTargets(form.get('studentIds'))
    if (idsError || studentIds.length === 0) {
      return NextResponse.json({ error: idsError || 'شاگردهای مقصد را انتخاب کن' }, { status: 400 })
    }

    // ——— فایل‌ها ———
    const filesRaw = form.getAll('files').filter((f): f is File => f instanceof File)
    const files = filesRaw.filter((f) => f.size > 0)
    if (files.length === 0) {
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400 })
    }
    if (studentIds.length * files.length > MAX_JOBS) {
      return NextResponse.json(
        {
          error: `حجمِ کاریِ درخواست بیش از حد بزرگ است (${studentIds.length * files.length} کار > ${MAX_JOBS}) — در چند مرحله بفرست`,
        },
        { status: 400 },
      )
    }
    for (const f of files) {
      if (f.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { error: `فایل «${f.name}» از ۲۵ مگابایت بزرگ‌تر است — خودش را جدا بفرست` },
          { status: 400 },
        )
      }
      const ext = f.name.includes('.')
        ? f.name.slice(f.name.lastIndexOf('.') + 1).toLowerCase()
        : ''
      if (ext && BLOCKED_EXTS.has(ext)) {
        return NextResponse.json(
          { error: `فایل‌های اجرایی/اسکریپت قابل ارسال نیستند (${f.name})` },
          { status: 400 },
        )
      }
    }

    const captionRaw = String(form.get('caption') || '')
    const taskIdRaw = String(form.get('taskId') || '')

    // ——— مالکیت + بایگانی: شاگردِ استادِ دیگر/بایگانی‌شده در پاسخ علامت می‌خورد، نه خطای کل ———
    const students = await db.student.findMany({
      where: { id: { in: studentIds } },
      select: { id: true, name: true, archived: true, teacherId: true },
    })
    const byId = new Map(students.map((s) => [s.id, s]))

    // دور ۷۸ (گام ۵ — پلِ زمانِ اجرا): جدولِ دفتر کل پیش از کار ساخته می‌شود (idempotent)
    await ensureExchangeSchema()

    // ——— حلقهٔ شاگرد × فایل — شکستِ هر جفت بقیه را نمی‌شکند ———
    interface BulkRow {
      studentId: string
      studentName: string
      fileName: string
      ok: boolean
      error?: string
      teacherDriveLink?: string | null
      studentDriveLink?: string | null
      telegramDelivered?: boolean
    }
    const results: BulkRow[] = []
    let sentCount = 0
    const totalJobs = studentIds.length * files.length
    let attempted = 0
    for (const studentId of studentIds) {
      const student = byId.get(studentId)
      if (!student) {
        for (const f of files) {
          attempted++
          results.push({ studentId, studentName: '؟', fileName: f.name, ok: false, error: 'شاگرد پیدا نشد' })
        }
        continue
      }
      if (student.archived) {
        for (const f of files) {
          attempted++
          results.push({ studentId, studentName: student.name, fileName: f.name, ok: false, error: 'بایگانی‌شده' })
        }
        continue
      }
      // استادِ غیرمالک: شاگردِ خودش نیست → همان ۴۰۴ِ مسیرِ تکی، بدون شکستنِ بقیهٔ حلقه
      if (teacher.role !== 'owner' && student.teacherId && student.teacherId !== teacher.id) {
        for (const f of files) {
          attempted++
          results.push({ studentId, studentName: student.name, fileName: f.name, ok: false, error: 'شاگرد استادِ دیگر' })
        }
        continue
      }
      for (const f of files) {
        attempted++
        try {
          const r = await sendDocumentToStudent({
            studentId,
            taskId: taskIdRaw || null,
            buffer: Buffer.from(await f.arrayBuffer()),
            fileName: f.name,
            mimeType: f.type || 'application/octet-stream',
            caption: captionRaw || null,
            source: 'panel',
          })
          if (r.ok && r.exchange) {
            sentCount++
            results.push({
              studentId,
              studentName: student.name,
              fileName: f.name,
              ok: true,
              teacherDriveLink: r.exchange.teacherDriveLink,
              studentDriveLink: r.exchange.studentDriveLink,
              telegramDelivered: r.exchange.telegramDelivered,
            })
          } else {
            results.push({
              studentId,
              studentName: student.name,
              fileName: f.name,
              ok: false,
              error: r.error || 'ارسال ناموفق',
            })
          }
        } catch (e) {
          // خطای یک جفت — ثبت (بدون پیامِ خام به کاربر — قاعدهٔ دور ۶۶) و ادامه
          console.warn(
            '[drive-exchange] send-bulk ناموفق (fail-soft):',
            e instanceof Error ? e.message : e,
          )
          results.push({
            studentId,
            studentName: student.name,
            fileName: f.name,
            ok: false,
            error: 'خطای ارسال — جزئیات در لاگ سرور',
          })
        }
      }
    }

    // سینک فوری: ردیف‌های دفتر کل همان لحظه به نمونهٔ ربات می‌رسند
    if (sentCount > 0) void kickSync()

    return NextResponse.json({
      sentCount,
      totalJobs,
      attempted,
      results,
    })
  } catch (e) {
    return errorResponse(e)
  }
}
