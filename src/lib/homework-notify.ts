import { escapeTelegramHtml, getTelegram, sendTelegramHtml } from './telegram-core'
import { notifyTeacher } from './telegram-shared'
import { enqueueOutbox } from './bot-stats'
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

// ————————————————————————————————————————————————
//  دور ۸۴ — اپگرید فوق‌فوق‌سنگین: قیفِ مقاومِ «نتیجهٔ تکلیف» به شاگرد
// ————————————————————————————————————————————————
//
//  شاهدِ مشکل: اعلانِ «بررسی شد» و «برگشت برای اصلاح» فقط در چهار مسیرِ پراکنده
//  با sendTelegramMessage/SendHtml خام ارسال می‌شد — شکستِ گذرای تلگرام یعنی
//  شاگرد هیچ‌وقت خبردار نمی‌شد و هیچ‌جا هم لاگ نمی‌شد؛ برخلافِ مسیرِ تحویلِ
//  دور ۸۳ که صفِ مقاوم BotOutbox داشت. حالا یک قیف برای هر چهار مسیر
//  (بررسیِ تکی، بررسیِ گروهی، برگشت، نمرهٔ ثبت‌شده از ربات):
//   • گیتِ خالص studentResultGateAllowed — ربات تنظیم + chatId + کلیدِ سراسری
//     notifyChecks استاد + برگهٔ «🏆 نمره و بازخورد» خودِ شاگرد (taskChecks)
//   • notifyStudentHtml — ارسال مستقیم؛ شکست → fallback صفِ BotOutbox (تلاش
//     ۵دقیقه‌ای تا ۸ بار). fail-soft — شکستِ اعلان هرگز خودِ عمل را نمی‌شکند.

/** نوعِ نتیجه — بررسیِ تکی، بررسیِ گروهی (بدون نمرهٔ فردی) یا برگشت برای اصلاح */
export type StudentResultKind = 'checked' | 'checked-bulk' | 'returned'

export interface StudentResultInput {
  studentName: string
  taskTitle: string
  kind: StudentResultKind
  /** نمرهٔ ۰-۵ — فقط برای checked */
  quality?: number | null
  /** بازخوردِ متنی — فقط برای checked */
  feedback?: string | null
  /** یادداشتِ اصلاح — فقط برای returned */
  revisionNote?: string | null
  /** صوتِ بازخوردِ استاد پشتِ همین پیام می‌آید */
  hasFeedbackAudio?: boolean
}

/** حداقلِ چیزی که برای اعلانِ شاگرد لازم است — ردیفِ کاملِ Student هم هست */
export interface StudentNotifyTarget {
  telegramChatId?: string | null
  notifPrefs?: unknown
}

/** برگهٔ «🏆 نمره و بازخورد» شاگرد — پیش‌فرضِ روشن؛ خاموشی یعنی سکوت */
export function studentNotifPrefOn(student: StudentNotifyTarget, kind: string): boolean {
  const prefs = student.notifPrefs
  if (!prefs || typeof prefs !== 'object') return true
  const rec = prefs as Record<string, unknown>
  if (kind in rec) return rec[kind] !== false
  return true
}

/**
 * گیتِ خالصِ اعلانِ نتیجه — همهٔ شرایط را یک‌جا می‌بیند؛ قابل تست بدون DB/شبکه.
 * کلیدِ سراسری notifyChecks استاد (میراثِ دورهای قبل) + پیش‌فرضِ شاگرد هر دو محترم‌اند.
 */
export function studentResultGateAllowed(
  tg: { botToken?: string | null; notifyChecks?: boolean | null } | null | undefined,
  student: StudentNotifyTarget
): boolean {
  if (!tg?.botToken) return false
  if (!student.telegramChatId) return false
  if (tg.notifyChecks === false) return false
  return studentNotifPrefOn(student, 'taskChecks')
}

/**
 * متنِ غنیِ نتیجهٔ تکلیف برای شاگرد — خالص و قابل تست.
 * هم‌لحنِ متن‌های قدیمی (buildCheckedTelegramText / buildReturnTelegramText)
 * ولی HTML-امن و با راهنمای قدمِ بعدی.
 */
export function buildStudentResultHtml(input: StudentResultInput): string {
  const title = `«${escapeTelegramHtml(input.taskTitle)}»`
  if (input.kind === 'checked-bulk') {
    return [
      `✅ تکلیف ${title} بررسی شد.`,
      'برای دیدن بازخورد کامل، کارتِ تکلیف را در پنل باز کن.',
    ].join('\n')
  }
  if (input.kind === 'returned') {
    const lines = [
      `↩️ تکلیف ${title} برای اصلاح به تو برگشت داده شد.`,
    ]
    if (input.revisionNote && input.revisionNote.trim()) {
      lines.push(`📝 یادداشتِ استاد: «${escapeTelegramHtml(input.revisionNote.trim().slice(0, 1000))}»`)
    }
    lines.push(
      'نسخهٔ اصلاح‌شده را از کارتِ تکلیف بفرست — دکمهٔ «📤 تحویل از همین‌جا» منتظرت است.',
    )
    return lines.join('\n')
  }
  // checked
  const lines = [`✅ تکلیفت بررسی شد`, title]
  if (input.quality != null) lines.push(`⭐ نمره: <b>${faDigits(input.quality)}/۵</b>`)
  if (input.feedback && input.feedback.trim()) {
    lines.push(`💬 بازخوردِ استاد: «${escapeTelegramHtml(input.feedback.trim().slice(0, 1000))}»`)
  }
  if (input.hasFeedbackAudio) lines.push('🔊 بازخوردِ صوتیِ استاد ضمیمهٔ همین پیام است — گوش کن.')
  return lines.join('\n')
}

/**
 * ارسالِ مقاومِ HTML برای شاگرد — بدون گیتِ سلیقه (مصرف‌کننده خودش گیت می‌گذارد).
 * true = رسید (مستقیم یا از صفِ BotOutbox). fail-soft — هرگز throw نمی‌کند.
 */
export async function notifyStudentHtml(
  student: StudentNotifyTarget,
  html: string,
  lastError?: string
): Promise<boolean> {
  try {
    const tg = await getTelegram()
    if (!tg?.botToken || !student.telegramChatId) return false
    let ok = false
    try {
      const r = await sendTelegramHtml(student.telegramChatId, html)
      ok = Boolean(r?.ok)
    } catch {
      ok = false
    }
    if (ok) return true
    // ارسالِ مستقیم شکست → صفِ مقاوم (تلاشِ ۵دقیقه‌ای) — پیام گم نمی‌شود
    try {
      await enqueueOutbox({ chatId: student.telegramChatId, html, lastError })
      return true
    } catch {
      return false
    }
  } catch {
    return false
  }
}

/**
 * اعلانِ مقاومِ نتیجهٔ تکلیف به شاگرد — گیتِ کامل + ارسال + fallback صف.
 * true = رسید یا به صفِ تحویلِ مجدد رفت. fail-soft.
 */
export async function notifyStudentTaskResult(
  student: StudentNotifyTarget,
  input: StudentResultInput
): Promise<boolean> {
  try {
    const tg = await getTelegram()
    if (!studentResultGateAllowed(tg, student)) return false
    return await notifyStudentHtml(
      student,
      buildStudentResultHtml(input),
      'نتیجهٔ تکلیف — ارسالِ مستقیم ناموفق بود — از صفِ مقاوم'
    )
  } catch {
    return false
  }
}

// ————————————————————————————————————————————————
//  دور ۸۵ — چرخهٔ نمرهٔ سندِ آزاد: اعلانِ مقاومِ «سندت بررسی شد»
// ————————————————————————————————————————————————
//
//  شاهدِ مشکل: مسیرِ سندِ آزادِ دفتر کل (دورهای ۷۸/۸۲) کامل بود — شاگرد از
//  وب/ربات می‌فرستاد، استاد ZIP می‌گرفت و بایگانی می‌کرد — ولی حلقهٔ آخر
//  می‌گشت: نمره و بازخوردِ استاد هیچ راهی به شاگرد نداشت. این بخش همان
//  قیفِ مقاومِ دور ۸۴ (گیتِ ماتریس + ارسال مستقیم + fallback صف BotOutbox)
//  را برای سندِ آزاد باز می‌کند — یک گیت برای همهٔ نتیجه‌ها.

export interface DocumentGradeInput {
  studentName: string
  fileName: string
  /** نمرهٔ ۱ تا ۵ — null یعنی فقط بازخورد */
  grade: number | null
  feedback: string | null
}

/** متنِ غنیِ نمرهٔ سند — خالص و قابل تست؛ هم‌لحنِ buildStudentResultHtml */
export function buildDocumentGradeHtml(input: DocumentGradeInput): string {
  const lines = [
    '✨ <b>سندت بررسی شد</b>',
    `👤 ${escapeTelegramHtml(input.studentName)} — «${escapeTelegramHtml(input.fileName)}»`,
  ]
  if (input.grade != null) {
    lines.push(`⭐ نمره: <b>${faDigits(input.grade)}/${faDigits(5)}</b>`)
  }
  if (input.feedback && input.feedback.trim()) {
    lines.push(`💬 بازخوردِ استاد: «${escapeTelegramHtml(input.feedback.trim().slice(0, 1000))}»`)
  }
  lines.push('نتیجه در پنلِ وبِ خودت (سندهای ارسالی) هم دیده می‌شود.')
  return lines.join('\n')
}

/**
 * اعلانِ مقاومِ نمرهٔ سند به شاگرد — همان گیتِ مشترکِ نتیجه‌ها (کلیدِ
 * سراسری notifyChecks استاد + برگهٔ «🏆 نمره و بازخورد» شاگرد) و همان
 * fallback صف. true = رسید یا به صف رفت. fail-soft.
 */
export async function notifyStudentDocumentGrade(
  student: StudentNotifyTarget,
  input: DocumentGradeInput
): Promise<boolean> {
  try {
    const tg = await getTelegram()
    if (!studentResultGateAllowed(tg, student)) return false
    return await notifyStudentHtml(
      student,
      buildDocumentGradeHtml(input),
      'نمرهٔ سند — ارسالِ مستقیم ناموفق بود — از صفِ مقاوم'
    )
  } catch {
    return false
  }
}
