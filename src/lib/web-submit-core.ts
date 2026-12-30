import { faDigits } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۷ — هستهٔ خالصِ تحویل چندفایلیِ وب — web-submit-core.ts
 * ————————————————————————————————————————————————
 *
 *  هم‌ترازیِ کاملِ «ارسال و دریافت تکالیف» بین دو کانال: ربات تلگرام از
 *  دور ۳۵ چندفایلی است (SubmissionFile + نام‌گذاریِ پایه تا ۱۰ فایل) ولی
 *  مسیرِ وبِ شاگرد فقط یک فایل می‌گرفت. این هستهٔ خالص — بدون هیچ I/O،
 *  الگوی دورهای ۶۱/۷۰/۸۲/۸۵/۸۶ — قواعدِ مشترکِ دو سو را یک‌جا قفل می‌کند:
 *
 *   • WEB_SUBMIT_MAX_FILES = ۱۰ — همان سقفِ جریانِ چندفایلیِ تلگرام
 *   • WEB_SUBMIT_MAX_FILE_BYTES = ۱۰MB — همان سقفِ پیشینِ مسیرِ وبِ تحویل
 *   • WEB_SUBMIT_MAX_TOTAL_BYTES — سقفِ مجموع؛ پشتیبانِ گاردِ بدنهٔ مسیر
 *   • buildSubmissionFileName — قاعدهٔ نام‌گذاریِ <پایه>_<نوبت>.<پسوند>؛
 *     از submission-multi.ts به این‌جا آمد تا یک منبعِ حقیقت باشد — ربات
 *     و وب از همین یک تابع نام می‌سازند
 *   • collectSubmitFiles — خواندنِ فایل‌های فرمِ تحویل: مدخل‌های تازهٔ
 *     «files» (چندتایی) + مدخلِ قدیمیِ «file» (کلاینت‌های کش‌شده) با سقف
 *   • webSubmitFileError / isAllowedSubmitMime — همان مرزِ پیشینِ مسیرِ وب
 *     (سقفِ حجم + فهرستِ انواعِ مجاز)؛ اسنیفِ magic bytes در storage.ts
 *     می‌ماند (مرحلهٔ ۱ امنیت — همان گاردِ دور ۷)
 *   • collectDoomedSubmissionKeys (دور ۸۸) — مرگ‌شناسیِ فایل‌های ارسالِ
 *     مجدد، مشترکِ ربات و وب: صدای قبلی فقط با صدای تازه محکوم می‌شود؛
 *     فایل‌های تازه و ارجاع‌های SubmissionHistory محافظت می‌شوند —
 *     ترمیمِ ارجاعِ آویختهٔ audioPath ربات (نکتهٔ جاماندهٔ سندِ دور ۸۷)
 */

/** سقفِ تعداد فایل در هر تحویل — همان سقفِ جریانِ چندفایلیِ تلگرام */
export const WEB_SUBMIT_MAX_FILES = 10

/** سقفِ حجمِ هر فایل (بایت) — همان سقفِ پیشینِ مسیرِ وبِ تحویل */
export const WEB_SUBMIT_MAX_FILE_BYTES = 10 * 1024 * 1024

/** سقفِ مجموعِ فایل‌های یک تحویل — پشتیبانِ گاردِ Content-Length مسیر */
export const WEB_SUBMIT_MAX_TOTAL_BYTES = WEB_SUBMIT_MAX_FILES * WEB_SUBMIT_MAX_FILE_BYTES

/**
 * انواعِ مجازِ فایلِ تحویل — همان فهرستِ پیشینِ مسیرِ وب (مقدار = پسوندِ
 * پیشنهادی برای نامِ جایگزین وقتی نامی نبود).
 */
export const WEB_SUBMIT_ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'text/plain': '.txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip',
}

/** این MIME در فهرستِ انواعِ مجازِ تحویل هست؟ (جستجوی دقیق — مثل پیشین) */
export function isAllowedSubmitMime(mimeType: string): boolean {
  return Boolean(WEB_SUBMIT_ALLOWED_TYPES[mimeType])
}

/**
 * مرزِ هر فایلِ تحویل — همان پیام‌های پیشینِ مسیرِ وب:
 * اول سقفِ حجم، بعد فهرستِ انواع. null یعنی سالم.
 */
export function webSubmitFileError(size: number, mimeType: string): string | null {
  if (size > WEB_SUBMIT_MAX_FILE_BYTES) {
    return 'حجم فایل باید کمتر از ۱۰ مگابایت باشد'
  }
  if (!isAllowedSubmitMime(mimeType)) {
    return 'این نوع فایل پشتیبانی نمی‌شود'
  }
  return null
}

/**
 * ساخت نامِ نهایی فایلِ تحویل:
 *   <baseFileName>_<fileNumber>.<ext>
 *   مثال: Leccion_03_Ejercicio_01_01.pdf
 *
 * اگر baseFileName تعیین نشده، از عنوانِ تکلیف استفاده می‌شود (نام‌های
 * نامعتبر جایگزین و فاصله‌ها زیرخط می‌شوند؛ پایه تا ۴۰ نویسه).
 * پسوند فقط حروف/ارقام لاتین — تا ۸ نویسه؛ بدون پسوندِ معتبر → bin.
 *
 * دور ۸۷ — از submission-multi.ts به این‌جا آمد تا ربات و وب از یک منبعِ
 * حقیقت نام بسازند؛ (۲/۴) دو لبهٔ فارسی («؟» و عنوانِ فقط-فاصله‌ای) با
 * قفل‌های round87-web-submit هم‌تراز شد.
 */
export function buildSubmissionFileName(
  baseFileName: string | null | undefined,
  taskTitle: string,
  fileNumber: number,
  originalName: string
): string {
  // دور ۸۷ (۲/۴) — ترمیمِ هم‌ترازی با قفل‌های خودش (round87-web-submit):
  //  ۱) «؟» (علامت سؤال فارسی) هم مثل «?» کنار گذاشته می‌شود
  //  ۲) زیرخط‌های ابتدا/انتهایِ پایهٔ مشتق‌شده از عنوان تراشیده می‌شوند تا
  //     عنوانِ فقط-فاصله‌ای بعدِ نرمال‌سازی واقعاً خالی شود و tarea بیفتد
  const base =
    baseFileName?.trim() ||
    taskTitle
      .replace(/[\\/:*?"<>|؟]/g, '_')
      .replace(/\s+/g, '_')
      .trim()
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) ||
    'tarea'
  const ext = (originalName.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
  return `${base}_${String(fileNumber).padStart(2, '0')}.${ext}`
}

export interface CollectSubmitFilesResult {
  files: File[]
  error: string | null
}

/**
 * فایل‌های فرمِ تحویل — «files» (چندتاییِ تازه) + «file» (کلاینت‌های
 * کش‌شدهٔ قدیمی) به ترتیبِ ارسال؛ مقادیرِ غیر-فایل و فایل‌های خالی (۰ بایت)
 * نادیده گرفته می‌شوند. بیش از سقف → خطای فارسی و فهرستِ خالی.
 */
export function collectSubmitFiles(form: FormData): CollectSubmitFilesResult {
  const files: File[] = []
  for (const v of [...form.getAll('files'), ...form.getAll('file')]) {
    if (v instanceof File && v.size > 0) files.push(v)
  }
  if (files.length > WEB_SUBMIT_MAX_FILES) {
    return { files: [], error: `حداکثر ${faDigits(WEB_SUBMIT_MAX_FILES)} فایل در هر تحویل می‌شود فرستاد` }
  }
  return { files, error: null }
}

// ————————— دور ۸۸ — مرگ‌شناسیِ فایل‌های ارسالِ مجدد (مشترکِ دو کانال) —————————

export interface DoomedSubmissionKeysInput {
  /** کلیدهای ذخیرهٔ ردیف‌های SubmissionFileِ ارسالِ قبلی */
  oldFileKeys: (string | null | undefined)[]
  /** ستونِ تک‌فایلیِ قدیمیِ Submission.filePath — تحویل‌های legacyِ قبل از دور ۳۵ ردیفِ SubmissionFile ندارند؛ تنها ارجاعشان همین ستون است */
  oldSingleFileKey: string | null | undefined
  /** ستونِ صدای ضبطِ تمرینِ تلفظ (Submission.audioPath) */
  oldAudioKey: string | null | undefined
  /** صدای تازه در همین ارسال آمده؟ — جریانِ ربات هرگز صدای تازه نمی‌آورد */
  hasNewAudio: boolean
  /** کلیدهای محافظت‌شده: فایل‌های تازهٔ همین ارسال + ارجاع‌های SubmissionHistory همین تکلیف */
  keepKeys: (string | null | undefined)[]
}

/**
 * فهرستِ کلیدهای ذخیرهٔ «محکوم به حذف» در ارسالِ مجددِ تکلیف — یک منبعِ
 * حقیقت برای دو کانال (الگوی buildSubmissionFileName دور ۸۷):
 *
 *  • ردیف‌های SubmissionFileِ قبلی و ستونِ تک‌فایلیِ قدیمی جایگزین می‌شوند
 *    → محکوم (به‌جز محافظت‌شده‌ها)
 *  • صدای قبلی (audioPath) فقط وقتی صدای تازه آمده محکوم می‌شود — ربات
 *    هرگز صدای تازه نمی‌آورد (دور ۸۸: قبلاً ربات آن را همیشه می‌کشت و
 *    ستونِ هرگز-بازنویسی‌نشده به فایلِ حذف‌شده اشاره می‌کرد)
 *  • محافظت‌شده‌ها: فایل‌های تازهٔ همین ارسال + هر کلیدی که
 *    SubmissionHistoryِ همین تکلیف به آن ارجاع می‌دهد (تاریخچه مالکِ
 *    فایل‌های قدیمی است)
 *  • تکرارها و کلیدهای خالی حذف می‌شوند
 *
 * بازخوردِ صوتیِ استاد (feedbackAudioPath — فاز ۲ دور ۵۷) اصلاً وارد
 * نمی‌شود: مالِ استاد است و هرگز محکوم نیست.
 */
export function collectDoomedSubmissionKeys(input: DoomedSubmissionKeysInput): string[] {
  const keep = new Set(input.keepKeys.filter((x): x is string => Boolean(x)))
  const candidates = [
    ...input.oldFileKeys,
    input.oldSingleFileKey,
    input.hasNewAudio ? input.oldAudioKey : undefined,
  ]
  return [...new Set(candidates.filter((x): x is string => Boolean(x)))].filter((k) => !keep.has(k))
}
