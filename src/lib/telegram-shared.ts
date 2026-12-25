/**
 * ————————————————————————————————————————————————
 *  telegram-shared — ابزارهای مشترک لایهٔ دامنه (دور ۶۰ / فاز ۴)
 * ————————————————————————————————————————————————
 *
 *  پس از برشِ اول (دور ۵۹ — telegram-core حمل‌ونقل)، این برشِ دومِ
 *  معماری است: هرچه «چند دامنه» با هم لازم دارند اینجا تک‌نمونه می‌ماند:
 *   • گفتگوهای باز (setConversation/take/peek/drop) — وضعیتِ فلوی نیمه‌کاره
 *   • شناسایی گفتگو و گیت‌ها (whoIsChat/chatAuthorized/isChatAllowedForStudent)
 *   • دفترچهٔ غریبه‌ها و ضد-اسپم (replyStrangerGate/isSpammingChat)
 *   • گیرندهٔ فعال استاد (getTeacherReplyTarget/...)
 *   • notifyTeacher (ماتریس اعلان استاد) و awardXp — چون هم sessions و
 *     هم tasks صدایشان می‌زنند، اینجا نشسته‌اند تا لایه‌ها یک‌طرفه بمانند.
 *   • hhmm (ساعتِ کارت‌ها) و TgActionResult (شکل نتیجهٔ عملیات ربات)
 *
 *  قید معماری: این ماژول فقط به core/db/settings وابسته است؛ هرگز به
 *  telegram.ts یا ماژول‌های دامنه import نمی‌کند (یک‌طرفه: دامنه ← shared).
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { getSetting, setSetting, getTeacherName } from '@/lib/settings'
import { faDigits } from '@/lib/jalali'
import { tehranParts } from './tz'
import { logBotEvent, getBotFeatures } from './bot-stats'
import { teacherNotifOn, type TeacherNotifKey } from './notif-prefs'
import {
  TelegramUpdate,
  escapeTelegramHtml,
  getTelegram,
  isOwnerChat,
  maskPhones,
  sendTelegramHtml,
} from './telegram-core'


/** جلوگیری از اسپمِ پاسخ خودکار: هر گفتگو در ۲۴ ساعت یک بار راهنما می‌گیرد */
export const strangerRepliedAt = new Map<string, number>()
export const STRANGER_REPLY_COOLDOWN_MS = 24 * 3600 * 1000

/** گیرندهٔ پیوستهٔ پیام‌های آزاد استاد — آخرین شاگردِ در حال گفتگو (Setting پایدار) */
export async function getTeacherReplyTarget(): Promise<{ studentId: string; name: string; chatId: string } | null> {
  const id = (await getSetting<string>('teacherReplyTarget')) || null
  if (!id) return null
  const s = await db.student.findFirst({
    where: { id, archived: false },
    select: { id: true, name: true, telegramChatId: true },
  })
  if (!s?.telegramChatId) return null
  return { studentId: s.id, name: s.name, chatId: s.telegramChatId }
}

export async function setTeacherReplyTarget(studentId: string): Promise<void> {
  await setSetting('teacherReplyTarget', studentId)
}

export async function clearTeacherReplyTarget(): Promise<void> {
  await setSetting('teacherReplyTarget', null)
}


/** چه کسی پشت این chatId است؟ (شاگردِ وصل‌شده یا والدِ فرزندان) */
export async function whoIsChat(chatId: string): Promise<
  | { role: 'student'; id: string; name: string }
  | { role: 'parent'; kids: { name: string; id: string }[] }
  | null
> {
  const student = await db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true },
  })
  if (student) return { role: 'student', id: student.id, name: student.name }
  const kids = await db.student.findMany({
    where: { parentChatId: chatId, archived: false },
    select: { id: true, name: true },
  })
  if (kids.length > 0) return { role: 'parent', kids }
  return null
}

/** این گفتگو عضو کلاس است؟ (شاگردِ ثبت‌شده، والد، خودِ استاد یا چنل کلاس) */
export async function chatAuthorized(chatId: string): Promise<boolean> {
  // دور ۵۴ — مالکِ کد-قفل همیشه عضو کلاس است؛ حتی وقتی ردیف تنظیمات تلگرام
  // هنوز ساخته نشده باشد (گیت غریبه نباید استاد را بپندارد).
  if (isOwnerChat(chatId)) return true
  const t = await getTelegram()
  if (t?.teacherChatId && chatId === t.teacherChatId) return true
  if (t?.channelChatId && chatId === t.channelChatId) return true
  return Boolean(await whoIsChat(chatId))
}

/** دفترچهٔ غریبه‌ها: هر گفتگو حداکثر یک رویداد در ۲۴ ساعت (۸۵) */
const strangerLoggedAt = new Map<string, number>()

/** هرس دفترچه‌های کوچک غریبه‌ها (نسخهٔ ۲۷): این نقشه‌ها برای همیشه رشد می‌کردند
 *  — حالا وقتی بزرگ شدند، مدخل‌های قدیمی‌تر از ۲۴ ساعت دور ریخته می‌شوند. */
export function sweepStrangerMaps(): void {
  const cutoff = Date.now() - 24 * 3600_000
  // دور ۶۹ — تایپوی دور ۶۸: مقدارِ strangerLoggedAt عدد است نه آبجکت؛ «v.at»
  // تایپ‌چک را می‌شکست (CI قرمز) و هرسِ این دفترچه هرگز اجرا نمی‌شد
  for (const [k, v] of strangerLoggedAt) if (v < cutoff) strangerLoggedAt.delete(k)
  for (const [k, v] of strangerRepliedAt) if (v < cutoff) strangerRepliedAt.delete(k)
}

/** پیامِ «درِ بسته» برای غریبه‌ها — ربات فقط برای شاگردهای ثبت‌شدهٔ کلاس فعال است. */
export async function replyStrangerGate(u: TelegramUpdate): Promise<void> {
  if (strangerLoggedAt.size > 200 || strangerRepliedAt.size > 200) sweepStrangerMaps()
  // ثبت پایدار در پنل استاد (۸۵): آیدی + نام + متن کوتاه
  const lastLog = strangerLoggedAt.get(u.chatId) || 0
  if (Date.now() - lastLog > 24 * 3600_000) {
    strangerLoggedAt.set(u.chatId, Date.now())
    void logBotEvent({
      kind: 'stranger',
      title: `پیام غریبه: ${maskPhones(u.chatName || '')}`,
      chatId: u.chatId,
      // مرحلهٔ ۱۵ ممیزی — محتوای خصوصیِ غریبه ذخیره نمی‌شود؛ فقط نوع/طول
      detail: (u.text || u.media) ? `[${u.media?.kind || 'متن'} — ${u.text.length} نویسه]` : null,
    })
  }
  const last = strangerRepliedAt.get(u.chatId) || 0
  if (Date.now() - last <= STRANGER_REPLY_COOLDOWN_MS) return
  strangerRepliedAt.set(u.chatId, Date.now())
  const teacherName = await getTeacherName()
  try {
    await sendTelegramHtml(
      u.chatId,
      [
        `🔒 این ربات فقط برای شاگردهای کلاسِ اسپانیاییِ ${escapeTelegramHtml(teacherName)} فعال است.`,
        '',
        'اگر شاگرد این کلاسی، آیدی عددی‌ات را برای استاد بفرست تا فعال شوی:',
        `<code>${escapeTelegramHtml(u.chatId)}</code>`,
        '👆 روی عدد بزن تا کپی شود.',
      ].join('\n')
    )
  } catch { /* بی‌صدا */ }
}

/** آیا این گفتگو خودِ شاگرد یا والدِ اوست؟ — امنیتِ کارت‌های تعاملی (تایید وقت/زمان تکلیف) */
export async function isChatAllowedForStudent(
  chatId: string,
  student: { id: string; telegramChatId: string | null }
): Promise<boolean> {
  if (student.telegramChatId && chatId === student.telegramChatId) return true
  const kid = await db.student.findFirst({
    where: { id: student.id, parentChatId: chatId, archived: false },
    select: { id: true },
  })
  return Boolean(kid)
}

/** ساعت و دقیقه به فارسی — برای کارت‌های کلاس */
export function hhmm(d: Date): string {
  const p = tehranParts(d)
  return `${faDigits(String(p.h).padStart(2, '0'))}:${faDigits(String(p.min).padStart(2, '0'))}`
}

/** اعلان به گفتگوی استاد (اگر وصل باشد) — بی‌صدا اگر وصل نیست.
 * نسخهٔ ۳۲ — ماتریس اعلان استاد: هر رویداد جداگانه روشن/خاموش می‌شود
 * (Setting teacherNotifs)؛ کلیدهای قدیمیِ سراسری (notifySubmissions/notifyChecks)
 * همچنان محترم‌اند (AND روی هر دو). event نده = همیشه بفرست (سیستمی/بحرانی). */
export async function notifyTeacher(
  html: string,
  opts?: { event?: TeacherNotifKey; silent?: boolean }
): Promise<boolean> {
  try {
    const t = await getTelegram()
    if (!t?.botToken || !t.teacherChatId) return false
    if (opts?.event) {
      if (!(await teacherNotifOn(opts.event))) return false
      // سازگاری با کلیدهای سراسری قدیمی
      if (opts.event === 'submissions' && t.notifySubmissions === false) return false
      if (opts.event === 'checks' && t.notifyChecks === false) return false
    }
    const r = await sendTelegramHtml(t.teacherChatId, html, { silent: opts?.silent })
    return r.ok
  } catch {
    return false
  }
}

export interface TgActionResult {
  ok: boolean
  errorFa?: string
}

/** افزودن XP به شاگرد (۴۳) */
export async function awardXp(studentId: string, points: number): Promise<void> {
  if (points <= 0) return
  const f = await getBotFeatures()
  if (!f.xpEnabled) return
  await db.student.update({ where: { id: studentId }, data: { xp: { increment: points } } }).catch(() => {})
}

// ——— گفتگوهای باز (منتظر پاسخ متنی) ———

interface TgConversation {
  kind:
    | 'task_time' // عدد دقیقهٔ تمرین
    | 'session_time' // فاز ۲ (دور ۵۷) — عدد دقیقهٔ تمرینِ پس از کلاس (جلسه)
    | 'session_propose' // پیشنهاد زمان کلاس
    | 'task_ext' // تعداد روز تمدید مهلت (۱۷)
    | 'session_absence' // دلیل غیبت (۲۷)
    | 'submit' // تحویل تکلیف: متن/فایل (۱۳)
    | 'teacher_reply' // متن پاسخ استاد به شاگرد (۵۵)
    | 'pin_check' // رمز دستور حساس (۸۹)
    | 'session_feedback' // نظر کوتاه پایان جلسه (۳۱)
    | 'course_survey' // نظر متنی نظرسنجی ثبت‌نام دوره (دور ۴۱)
    | 'student_note' // نکتهٔ تازهٔ شاگرد (فاز پنل‌ها — دکمهٔ «➕ نکتهٔ تازه»)
    | 'ticket' // متن تیکت شاگرد (۳۲)
    | 'ticket_reply' // پاسخ استاد به تیکت (۳۲)
    // ——— دور ۶۸ (چت v۳): جریان‌های گفتگوی نسل سوم ———
    | 'chat_poll_q' // متن پرسش نظرسنجی استاد (refId=studentId)
    | 'chat_poll_o' // گزینه‌های نظرسنجی — هر خط یک گزینه (refId=studentId)
    | 'chat_sched_text' // متن پیام زمان‌بندی‌شدهٔ گفتگویی (refId=studentId)
    | 'chat_sched_time' // ساعت ارسال دلخواه «HH:mm» یا «d HH:mm» (refId=studentId)
    | 'chat_qr_edit' // متن جایگزین جواب سریع شخصی (refId=ایندکس جایگاه ۰..۵)
    | 'chat_search' // کل‌واژهٔ جستجو در گفتگوها
  refId: string
  at: number
}
const conversations = new Map<string, TgConversation>()
const CONVERSATION_TTL_MS = 10 * 60_000

/** گفتگوی باز را مسلح کن (نسخهٔ ۳۲: صادرشده برای ماژول‌های جریان مثل تیکت) */
export function setConversation(chatId: string, kind: TgConversation['kind'], refId: string): void {
  conversations.set(chatId, { kind, refId, at: Date.now() })
  if (conversations.size > 200) {
    const cutoff = Date.now() - CONVERSATION_TTL_MS
    for (const [k, v] of conversations) {
      if (v.at < cutoff) conversations.delete(k)
    }
  }
}

export function takeConversation(chatId: string): TgConversation | null {
  const c = conversations.get(chatId)
  if (!c) return null
  // گفتگوی استاد↔شاگرد (۱۲) پس از هر پیام دوباره مسلح می‌شود — TTL بلند، بدون حذف
  if (c.kind !== 'teacher_reply') conversations.delete(chatId)
  if (Date.now() - c.at > (c.kind === 'teacher_reply' ? 12 * 3600_000 : CONVERSATION_TTL_MS)) {
    conversations.delete(chatId)
    return null
  }
  return c
}

/** نگاه‌کردن بدون حذف — برای رسانه‌ای که در جریان تحویل می‌رسد (۱۳) */
export function peekConversation(chatId: string): TgConversation | null {
  const c = conversations.get(chatId)
  if (!c) return null
  if (Date.now() - c.at > CONVERSATION_TTL_MS) {
    conversations.delete(chatId)
    return null
  }
  return c
}

export function dropConversation(chatId: string): void {
  conversations.delete(chatId)
}

/** دور ۳۱ — کلیدواژه‌های خروج از جریان نیمه‌کاره (متن آزاد، بدون اسلش) */
export const CONV_CANCEL_RE = /^(?:لغو|بی‌خیال|بیخیال|انصراف|کنسل|cancel)$/iu

// ——— ضد-اسپم (۹۰): سقف پیام‌های آزاد هر گفتگو در ساعت ———

const spamTimestamps = new Map<string, number[]>()
const SPAM_HOURLY_LIMIT = 6

export function isSpammingChat(chatId: string): boolean {
  const now = Date.now()
  const list = (spamTimestamps.get(chatId) || []).filter((t) => now - t < 3600_000)
  list.push(now)
  spamTimestamps.set(chatId, list)
  if (spamTimestamps.size > 500) {
    for (const [k, v] of spamTimestamps) {
      if (v.every((t) => now - t > 3600_000)) spamTimestamps.delete(k)
    }
  }
  return list.length > SPAM_HOURLY_LIMIT
}
