import { escapeTelegramHtml } from './telegram-core'
import { notifyTeacher } from './telegram-shared'
import { enqueueOutbox } from './bot-stats'
import { getTelegram } from './telegram-core'
import { tehranParts } from './tz'
import { faDigits } from './jalali'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۳ — اپگرید فوق‌سنگین: اعلانِ غنی و مقاومِ «تحویل تکلیف»
 * ————————————————————————————————————————————————
 *
 *  شاهدِ مشکل: استاد وقتی شاگرد تکلیف می‌فرستد، یک پیامِ دوخطیِ خام می‌گرفت
 *  (فقط نام و عنوان) و اگر لحظهٔ ارسال، تلگرام کوتاه می‌زد پیام برای همیشه
 *  گم می‌شد. سه مسیرِ تحویل (وبِ شاگرد، رباتِ چندفایلی، رباتِ مدیا) هم هر کدام
 *  متنِ خودشان را داشتند و فقط یکی شان از ماتریسِ اعلان می‌گذشت.
 *
 *  این ماژول یک مسیرِ واحد برای هر سه مسیر می‌سازد:
 *   ۱) buildSubmissionNotifyHtml — متنِ غنیِ خالص (بدون DB؛ قابل تست):
 *      نوبتِ تحویل، تیک‌های چک‌لیست، فایل‌ها، صوت، پیامِ شاگرد، لینکِ درایوی
 *      استاد/شاگرد و ساعتِ دیوارِ تهران.
 *   ۲) notifyTeacherSubmission — ارسال از ماتریسِ اعلان (event: 'submissions'؛
 *      کلید سراسری notifySubmissions هم محترم است) و اگر ارسالِ مستقیم شکست
 *      ولی ربات تنظیم باشد → fallback به صفِ مقاومِ BotOutbox (دریافت با تلاشِ
 *      ۵دقیقه‌ای). هیچ مسیری استاد را بی‌خبر نمی‌گذارد.
 *
 *  اصلِ همیشه: شکستِ اعلان هرگز خودِ تحویل را نمی‌شکند (fail-soft).
 */

/** منبعِ تحویل — فقط برای برچسبِ پایینِ پیام */
export type SubmissionSource = 'web' | 'bot-files' | 'bot-media' | 'bot-text'

export const SUBMISSION_SOURCE_LABEL: Record<SubmissionSource, string> = {
  web: 'وبِ شاگرد',
  'bot-files': 'ربات — ارسالِ فایل‌ها',
  'bot-media': 'ربات — رسانه',
  'bot-text': 'ربات — پاسخِ متنی',
}

export interface SubmissionNotifyInput {
  studentName: string
  taskTitle: string
  source: SubmissionSource
  /** نوبتِ تحویل (۱ = اولین بار) */
  attemptNo?: number | null
  /** تیک‌های خوردهٔ چک‌لیست و کل آیتم‌ها */
  doneCount?: number | null
  totalCount?: number | null
  fileNames?: string[]
  audioName?: string | null
  note?: string | null
  /** لینکِ فایل روی درایوِ استاد */
  driveLink?: string | null
  /** لینکِ آینهٔ درایوِ خودِ شاگرد */
  studentDriveLink?: string | null
  submittedAt?: Date
}

/** ساعتِ دیوارِ تهران به فارسی — هم‌قالبِ hhmm در telegram-shared */
function tehranHhmm(d: Date): string {
  const p = tehranParts(d)
  return `${faDigits(String(p.h).padStart(2, '0'))}:${faDigits(String(p.min).padStart(2, '0'))}`
}

/** متنِ غنیِ اعلانِ تحویل — خالص و قابل تست؛ هرگز نمی‌سوزد */
export function buildSubmissionNotifyHtml(input: SubmissionNotifyInput): string {
  const at = input.submittedAt ?? new Date()
  const lines: string[] = [
    `📥 <b>تحویل تکلیف</b> — ساعتِ ${tehranHhmm(at)}`,
    `<b>${escapeTelegramHtml(input.studentName)}</b> — «${escapeTelegramHtml(input.taskTitle)}»`,
  ]
  if (input.attemptNo != null && input.attemptNo > 1) {
    lines.push(`🔄 نوبتِ تحویل: ${faDigits(input.attemptNo)}`)
  }
  if (input.doneCount != null && input.totalCount != null && input.totalCount > 0) {
    lines.push(`☑️ تیک‌های چک‌لیست: ${faDigits(input.doneCount)} از ${faDigits(input.totalCount)}`)
  }
  if (input.fileNames && input.fileNames.length > 0) {
    const shown = input.fileNames
      .slice(0, 3)
      .map((f) => `• ${escapeTelegramHtml(f)}`)
      .join('\n')
    const more = input.fileNames.length > 3 ? '\n• …' : ''
    lines.push(`📎 فایل‌ها (${faDigits(input.fileNames.length)}):\n${shown}${more}`)
  }
  if (input.audioName) lines.push(`🎤 صوتِ شاگرد: ${escapeTelegramHtml(input.audioName)}`)
  if (input.note && input.note.trim()) {
    lines.push(`💬 پیامِ شاگرد: «${escapeTelegramHtml(input.note.trim().slice(0, 300))}»`)
  }
  if (input.driveLink) {
    lines.push(`🗂 <a href="${input.driveLink}">فایل روی درایوِ استاد</a>`)
  }
  if (input.studentDriveLink) {
    lines.push(`☁️ <a href="${input.studentDriveLink}">آینهٔ درایوِ خودِ شاگرد</a>`)
  }
  lines.push(`<i>${SUBMISSION_SOURCE_LABEL[input.source]}</i>`)
  return lines.join('\n')
}

/**
 * اعلانِ مقاوم به استاد. true = رسید (مستقیم یا از صف). fail-soft — هرگز throw نمی‌کند.
 */
export async function notifyTeacherSubmission(input: SubmissionNotifyInput): Promise<boolean> {
  try {
    const html = buildSubmissionNotifyHtml(input)
    const ok = await notifyTeacher(html, { event: 'submissions' })
    if (ok) return true
    // ارسالِ مستقیم شکست (یا ماتریس خاموش بود) — فقط وقتی ربات واقعاً تنظیم است
    // به صفِ مقاوم می‌رود؛ ماتریسِ خاموش یعنی استاد نخواسته → صف هم نباید دور بزند
    try {
      const tg = await getTelegram()
      if (!tg?.botToken || !tg.teacherChatId) return false
      if (input.source !== undefined && tg.notifySubmissions === false) return false
      if (!(await teacherSubmissionsMatrixOn())) return false
      await enqueueOutbox({ chatId: tg.teacherChatId, html, lastError: 'ارسالِ مستقیم ناموفق بود — از صف' })
      return true
    } catch {
      return false
    }
  } catch {
    return false
  }
}

/** کلیدِ ماتریسِ شاگرد-رویارو برای رویدادِ تحویل — هم‌قاموسِ notifyTeacher */
async function teacherSubmissionsMatrixOn(): Promise<boolean> {
  try {
    const { teacherNotifOn } = await import('./notif-prefs')
    return await teacherNotifOn('submissions')
  } catch {
    return true // پیش‌فرضِ روشن — سکوت یعنی خاموشی، خطا یعنی روشن
  }
}
