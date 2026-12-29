/**
 * ————————————————————————————————————————————————
 *  دور ۸۰ (دی ۱۴۰۵) — هستهٔ خالصِ میز کارِ درایو + ارسال گروهی — drive-bulk-core.ts
 * ————————————————————————————————————————————————
 *
 *  این فایل «هستهٔ خالص» است (الگوی دورهای ۶۱/۷۳/۷۹): هیچ I/O، هیچ
 *  Prisma، هیچ fetch — فقط توابعِ محض که UI و مسیرهای API دور ۸۰ و
 *  تست‌های bun رویشان قفل می‌شوند:
 *
 *   • planBulkSend        — ماتریسِ (شاگرد × فایل) برای ارسال گروهی سند
 *   • validateBulkInput   — اعتبارسنجی فارسیِ ورودیِ ارسال گروهی
 *   • parseBulkTargets    — پارسِ امنِ studentIds فرم (JSON رشته‌ای)
 *   • parseOutboxAction   — پارس/اعتبارسنجیِ کنش‌های صفٔ درایو (retry/purge/drain)
 *   • retryPatchFor       — وصلهٔ دیتای Prisma برای زنده‌کردنِ کارِ مرده
 *   • formatBytes         — بایت → متن فارسی خوانا
 *   • progressLine        — «۳ از ۱۲ — نام شاگرد» با ارقام فارسی
 *   • kindMeta / directionMeta / outboxStateMeta — برچسب و رنگِ ردیف‌های دفتر کل و صف
 *   • targetLabel         — برچسب فارسیِ هدفِ کارِ صف (studentMirror/studentInbox)
 *
 *  دور ۸۲ — اضافه‌ها:
 *   • parseArchiveIds     — پارس/سقفِ شناسه‌های بستهٔ تصحیح (ZIP)
 *   • zipEntryPath        — نامِ مدخلِ ZIP: «شاگرد/جهت_نام»
 *   • sourceLabel('web')  — برچسبِ «وبِ شاگرد» برای آپلود از پنل شاگرد
 *   • webUploadFileError  — اعتبارسنجیِ خالصِ فایلِ بارگذاریِ وب (گام ۴)
 *
 *  دور ۸۵ — اضافه‌ها:
 *   • parseGradeInput — پارس/اعتبارسنجیِ کنشِ نمره‌دهیِ سندِ دفتر کل (تکی/گروهی)
 *   • gradeMeta       — برچسب و رنگِ نشانِ نمرهٔ ۱-۵ در فهرست
 *   • ثابت‌های GRADE_* — مرزِ نمره + سقفِ بازخورد و دستهٔ گروهی
 */

import { faDigits } from '@/lib/jalali'

// ————————— ماتریسِ ارسال گروهی —————————

/** شکلِ عمومیِ فایل — File مرورگر هم ارضا می‌کند (نام + حجم) */
export interface BulkFileLike {
  name: string
  size: number
}

/** یک جفتِ (شاگرد، فایل) — یک واحدِ کارِ ارسال گروهی */
export interface BulkSendJob {
  studentId: string
  fileName: string
  fileSize: number
}

export interface BulkSendPlan {
  jobs: BulkSendJob[]
  totalJobs: number
  /** شاگردهای هدف‌گیری‌شده (نامرتب، یکتا) */
  studentCount: number
  /** فایل‌های مختصِ ارسال (یکتا به‌ترتیبِ ورودی) */
  fileCount: number
  /** bytes مجموع (برای نمایش پیش از ارسال) */
  totalBytes: number
}

/**
 * ماتریس ارسال گروهی: هر فایل به هر شاگرد — ترتیبِ شاگرد-محور
 * (اول شاگردِ اول همهٔ فایل‌هایش، بعد شاگردِ دوم…) تا پیشرفتِ خطی
 * برای استاد قابل‌تعقیب باشد: «۳ از ۱۲ — سارا».
 * ورودی‌ها یکتاسازی می‌شوند (شاگردِ تکراری/فایلِ هم‌نامِ تکراری فقط یک‌بار).
 */
export function planBulkSend(studentIds: readonly string[], files: readonly BulkFileLike[]): BulkSendPlan {
  const students = [...new Set(studentIds.filter(Boolean))]
  const seen = new Set<string>()
  const uniqFiles: BulkFileLike[] = []
  for (const f of files) {
    const key = `${f.name}|${f.size}`
    if (!f.name || seen.has(key)) continue
    seen.add(key)
    uniqFiles.push(f)
  }
  const jobs: BulkSendJob[] = []
  for (const studentId of students) {
    for (const f of uniqFiles) {
      jobs.push({ studentId, fileName: f.name, fileSize: f.size })
    }
  }
  return {
    jobs,
    totalJobs: jobs.length,
    studentCount: students.length,
    fileCount: uniqFiles.length,
    // (f.size || 0) داخل پرانتز — «s + f.size || 0» در اولویت عملگرها
    // با NaN کل جمع را صفر می‌کرد (شاهد دور ۸۲ ترمیم)
    totalBytes: uniqFiles.reduce((s, f) => s + (f.size || 0), 0),
  }
}

/** خطِ پیشرفتِ فارسی: «۳ از ۱۲ — سارا» */
export function progressLine(done: number, total: number, name?: string): string {
  const core = `${faDigits(Math.max(0, done))} از ${faDigits(Math.max(0, total))}`
  return name ? `${core} — ${name}` : core
}

// ————————— اعتبارسنجیِ ورودیِ گروهی —————————

/** خطاهای فارسیِ ورودی — خالی یعنی معتبر */
export function validateBulkInput(
  studentIds: readonly string[],
  files: readonly BulkFileLike[]
): string[] {
  const errors: string[] = []
  const uniq = new Set(studentIds.filter(Boolean))
  if (uniq.size === 0) errors.push('حداقل یک شاگرد را انتخاب کن')
  const realFiles = files.filter((f) => f.name && f.size > 0)
  if (realFiles.length === 0) errors.push('حداقل یک فایل معتبر انتخاب کن')
  // سقفِ محافظِ کار: بیش از ۲۰۰ شاگرد یا ماتریسِ ۴۰۰+ کار در یک مرحله بستنی است
  if (uniq.size > 200) errors.push('در هر مرحله حداکثر ۲۰۰ شاگرد')
  if (uniq.size > 0 && realFiles.length > 0 && uniq.size * realFiles.length > 400) {
    errors.push('حجمِ کاریِ انتخاب (شاگرد × فایل) بیش از حد بزرگ است — در دو مرحله بفرست')
  }
  return errors
}

/** پارسِ امنِ فرمِ ارسال گروهی: studentIds به‌صورت JSON رشته‌ای می‌آید */
export function parseBulkTargets(raw: unknown): { ids: string[]; error?: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ids: [], error: 'شاگردهای مقصد را انتخاب کن' }
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { ids: [], error: 'قالبِ شاگردها نامعتبر است' }
    const ids = parsed.map((x) => String(x)).filter(Boolean)
    if (ids.length === 0) return { ids: [], error: 'شاگردهای مقصد را انتخاب کن' }
    if (ids.length > 200) return { ids: [], error: 'در هر مرحله حداکثر ۲۰۰ شاگرد' }
    return { ids }
  } catch {
    return { ids: [], error: 'قالبِ شاگردها نامعتبر است' }
  }
}

// ————————— کنش‌های صفٔ مقاوم درایو (POST /api/drive-outbox) —————————

export type OutboxAction =
  | { kind: 'retry'; jobIds: string[] }
  | { kind: 'retry-all-dead' }
  | { kind: 'purge' }
  | { kind: 'drain' }

/** پارس/اعتبارسنجیِ بدنهٔ کنش — هیچ I/O؛ حداکثر ۱۰۰ شناسه در هر retry */
export function parseOutboxAction(body: Record<string, unknown>): { action?: OutboxAction; error?: string } {
  const kind = String(body.action ?? '')
  if (kind === 'drain') return { action: { kind: 'drain' } }
  if (kind === 'purge') return { action: { kind: 'purge' } }
  if (kind === 'retry-all-dead') return { action: { kind: 'retry-all-dead' } }
  if (kind === 'retry') {
    const raw = body.jobIds
    if (!Array.isArray(raw) || raw.length === 0) return { error: 'شناسهٔ کارها را بده' }
    const jobIds = raw.map((x) => String(x)).filter(Boolean).slice(0, 100)
    if (jobIds.length === 0) return { error: 'شناسهٔ کارها نامعتبر است' }
    return { action: { kind: 'retry', jobIds } }
  }
  return { error: 'کنشِ ناشناخته — retry | retry-all-dead | purge | drain' }
}

/** شکلِ ردیفِ مردهٔ صف — هم‌قاموسِ DriveOutboxRow */
export interface OutboxDeadRow {
  id: string
  attempts: number
}

/** وصلهٔ دیتای Prisma برای زنده‌کردنِ کارِ مرده: nextTryAt=الان، dead=false */
export function retryPatchFor(row: OutboxDeadRow, now: Date): Record<string, unknown> {
  return {
    dead: false,
    deadAt: null,
    nextTryAt: now,
    lastError: `دوباره-فعال‌شده توسط استاد (تلاشِ ${faDigits(row.attempts)} قبلاً شکسته)`,
  }
}

// ————————— دور ۸۲: بستهٔ تصحیح (ZIP) —————————

/** سقفِ ردیف‌های هر بسته — ۵۰ سند × ~۲۵MB در بدترین حالت؛ ZIP در حافظه ساخته می‌شود */
export const ARCHIVE_MAX_IDS = 50

/**
 * سقفِ مجموعِ حجمِ هر بسته (گام ۳) — ZIP در حافظه ساخته می‌شود؛ بدونِ این
 * سقف، انتخابِ ۵۰×۲۵MB حافظه را می‌کُشد. ساده و ایمن: بسته را بشکن.
 */
export const ARCHIVE_MAX_TOTAL_BYTES = 300 * 1024 * 1024

/** پارس/اعتبارسنجیِ شناسه‌های بستهٔ تصحیح — فرمت cuid + سقفِ ۵۰ */
export function parseArchiveIds(raw: unknown): { ids: string[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ids: [], error: 'حداقل یک سند را انتخاب کن' }
  const ids = raw
    .map((x) => String(x))
    .filter((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x))
    .slice(0, ARCHIVE_MAX_IDS)
  if (ids.length === 0) return { ids: [], error: 'شناسه‌های سند نامعتبر است' }
  return { ids }
}

/**
 * نامِ مدخلِ ZIP برای یک ردیف دفتر کل — «شاگرد/جهت_نام»:
 *   سارا/ارسالی_Leccion_03.pdf   |   سارا/دریافتی_diario.docx
 * نامِ شاگرد و فایل هر دو پیش‌تر امن‌سازی شده‌اند؛ این‌جا فقط ترکیب می‌شوند.
 */
export function zipEntryPath(
  studentName: string,
  direction: string,
  fileName: string,
  deliveredAt: string
): string {
  const dir = direction === 'outbound' ? 'ارسالی' : 'دریافتی'
  const d = deliveredAt.slice(0, 10) // YYYY-MM-DD از ISO
  return `${studentName}/${dir}_${d}_${fileName}`
}

// ————————— دور ۸۲ (گام ۴): بارگذاری وبِ شاگرد —————————

/** سقفِ حجمِ هر فایلِ بارگذاریِ وبِ شاگرد — هم‌قاموسِ ارسال استاد (api/drive-exchange/send) */
export const WEB_UPLOAD_MAX_BYTES = 25 * 1024 * 1024

/** پسوندهای ممنوع — همان deny-list مسیرِ ارسال استاد */
export const WEB_UPLOAD_BLOCKED_EXTS: readonly string[] = [
  'exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'msi', 'jar', 'apk', 'app', 'sh', 'ps1', 'vbs',
  'html', 'htm', 'svg', 'xhtml', 'js', 'php', 'py', 'hta',
]

/**
 * خطای فارسیِ فایلِ بارگذاریِ وب — null یعنی معتبر.
 * خالص (قفل round82-web-upload) — مسیر /api/student-view/upload و UI
 * شاگرد هر دو همین را می‌خوانند تا مرزِ دو سو یکسان بماند.
 */
export function webUploadFileError(fileName: string, sizeBytes: number): string | null {
  if (!fileName || !fileName.trim()) return 'نام فایل خالی است'
  if (!sizeBytes || sizeBytes <= 0) return 'فایل خالی است'
  if (sizeBytes > WEB_UPLOAD_MAX_BYTES) return 'حجم فایل باید کمتر از ۲۵ مگابایت باشد'
  const ext = fileName.includes('.')
    ? fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase()
    : ''
  if (ext && WEB_UPLOAD_BLOCKED_EXTS.includes(ext)) {
    return 'فایل‌های اجرایی/اسکریپت قابل ارسال نیستند'
  }
  return null
}

// ————————— دور ۸۵: چرخهٔ نمرهٔ سند (دفتر کل) —————————

/** مرزِ نمرهٔ سند — هم‌قاموسِ quality در مسیرِ تکلیف (۱ تا ۵) */
export const GRADE_MIN = 1
export const GRADE_MAX = 5

/** سقفِ بازخوردِ متنی — هم‌قاموسِ REVISION_NOTE_MAX در صفٔ بازبینی */
export const FEEDBACK_MAX_CHARS = 2000

/** سقفِ سندهای هر دستهٔ نمره‌دهیِ گروهی — هم‌قاموسِ ARCHIVE_MAX_IDS */
export const GRADE_BATCH_MAX_IDS = 50

export interface GradeActionInput {
  ok: boolean
  error?: string
  ids: string[]
  grade: number | null
  feedback: string | null
  notify: boolean
}

/**
 * پارس/اعتبارسنجیِ کنشِ نمره‌دهیِ سند — بدنهٔ POST /api/drive-exchange/grade.
 * نمره و بازخورد هر دو اختیاری‌اند ولی دست‌کم یکی لازم است؛ نمرهٔ غایب یعنی
 * «فقط بازخورد». ذخیره = جایگزینی: نمره و بازخوردِ قبلی هر دو بازنویسی می‌شوند
 * (دیالوگِ UI هر دو فیلد را پیش‌پر می‌کند تا جایگزینی شفاف بماند).
 */
export function parseGradeInput(body: Record<string, unknown>): GradeActionInput {
  const fail = (error: string): GradeActionInput => ({
    ok: false,
    error,
    ids: [],
    grade: null,
    feedback: null,
    notify: true,
  })
  const raw = body.ids
  if (!Array.isArray(raw) || raw.length === 0) return fail('حداقل یک سند را انتخاب کن')
  const ids = raw
    .map((x) => String(x))
    .filter((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x))
    .slice(0, GRADE_BATCH_MAX_IDS)
  if (ids.length === 0) return fail('شناسه‌های سند نامعتبر است')

  // نمره — غایب/خالی یعنی «فقط بازخورد»؛ عددی صحیح ۱ تا ۵
  const rawGrade = body.grade
  let grade: number | null = null
  if (rawGrade !== undefined && rawGrade !== null && rawGrade !== '') {
    if (typeof rawGrade !== 'number' && typeof rawGrade !== 'string') {
      return fail('نمره باید عددی بین ۱ تا ۵ باشد')
    }
    const n = typeof rawGrade === 'number' ? rawGrade : Number(rawGrade)
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < GRADE_MIN || n > GRADE_MAX) {
      return fail('نمره باید عددی بین ۱ تا ۵ باشد')
    }
    grade = n
  }

  const rawFeedback = typeof body.feedback === 'string' ? body.feedback.trim() : ''
  const feedback = rawFeedback ? rawFeedback.slice(0, FEEDBACK_MAX_CHARS) : null
  if (grade === null && feedback === null) return fail('نمره یا بازخورد را بنویس')

  const notify = body.notify === undefined ? true : Boolean(body.notify)
  return { ok: true, ids, grade, feedback, notify }
}

/** نشانِ نمره در فهرستِ دفتر کل — برچسبِ فارسی + رنگِ دم (بدون آیکون: مالِ UI است) */
export function gradeMeta(grade: number | null): { label: string; badge: string } {
  if (grade == null) {
    return {
      label: 'بی‌نمره',
      badge:
        'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400',
    }
  }
  let badge: string
  switch (grade) {
    case 5:
      badge =
        'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
      break
    case 4:
      badge =
        'border-lime-200 bg-lime-50 text-lime-700 dark:border-lime-800 dark:bg-lime-950 dark:text-lime-300'
      break
    case 3:
      badge =
        'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300'
      break
    case 2:
      badge =
        'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300'
      break
    default:
      badge =
        'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300'
  }
  return { label: `${faDigits(grade)}/۵`, badge }
}

// ————————— نمایش —————————

/** بایت → متن فارسی خوانا (تا ۴ رقم معنادار) */
export function formatBytes(n: number): string {
  const b = Math.max(0, Math.floor(n || 0))
  if (b < 1024) return `${faDigits(b)} بایت`
  const kb = b / 1024
  if (kb < 1024) return `${faDigits(Math.round(kb * 10) / 10)} کیلوبایت`
  const mb = kb / 1024
  if (mb < 1024) return `${faDigits(Math.round(mb * 10) / 10)} مگابایت`
  const gb = mb / 1024
  return `${faDigits(Math.round(gb * 10) / 10)} گیگابایت`
}

/** نوعِ مبادلهٔ دفتر کل — برچسب + کلاس‌های رنگ دم (بدون آیکون: مالِ UI است) */
export function kindMeta(kind: string): { label: string; badge: string; dot: string } {
  switch (kind) {
    case 'homework':
      return {
        label: 'تکلیف',
        badge: 'border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-300',
        dot: 'bg-teal-500',
      }
    case 'audio':
      return {
        label: 'صوت',
        badge: 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300',
        dot: 'bg-violet-500',
      }
    case 'image':
      return {
        label: 'عکس',
        badge: 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300',
        dot: 'bg-sky-500',
      }
    case 'feedback':
      return {
        label: 'بازخورد',
        badge: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
        dot: 'bg-amber-500',
      }
    default:
      return {
        label: 'سند',
        badge: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
        dot: 'bg-slate-400',
      }
  }
}

/** جهتِ مبادله — استاد→شاگرد / شاگرد→استاد */
export function directionMeta(direction: string): { label: string; badge: string } {
  return direction === 'outbound'
    ? {
        label: 'ارسالِ من',
        badge: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
      }
    : {
        label: 'دریافتی',
        badge: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
      }
}

/** حالتِ کارِ صفٔ درایو */
export function outboxStateMeta(state: 'pending' | 'dead' | 'sent'): { label: string; badge: string } {
  switch (state) {
    case 'pending':
      return {
        label: 'در صف',
        badge: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
      }
    case 'dead':
      return {
        label: 'مرده',
        badge: 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
      }
    default:
      return {
        label: 'رسیده',
        badge: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
      }
  }
}

/** هدفِ کارِ صف — کجای درایوِ شاگرد آینه می‌شود */
export function targetLabel(target: string): string {
  if (target === 'studentMirror') return 'پوشهٔ تکلیف (تحویل شاگرد)'
  if (target === 'studentInbox') return 'Recibidos (سند ارسالی استاد)'
  return target
}

/** منبعِ ثبت‌کنندهٔ ردیفِ دفتر کل */
export function sourceLabel(source: string): string {
  if (source === 'panel') return 'پنل'
  if (source === 'api') return 'API'
  if (source === 'telegram') return 'ربات'
  if (source === 'web') return 'وبِ شاگرد'
  return source
}
