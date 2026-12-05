import { db } from '@/lib/db'
import { getSetting, setSetting, getTeacherName } from '@/lib/settings'
import { formatJalali } from '@/lib/jalali'
import { faDigits } from '@/lib/jalali'

export interface TelegramSettings {
  botToken: string
  /** شناسهٔ گفتگوی استاد برای اعلان تحویلها */
  teacherChatId: string | null
  /** چنل/گروه عمومی برای اعلان‌های عمومی (اختیاری) */
  channelChatId: string | null
  /** اعلان تحویل تکلیف به استاد */
  notifySubmissions: boolean
  /** اعلان نمره و بازخورد به شاگرد */
  notifyChecks: boolean
  /** آفستِ آخرین آپدیت خوانده‌شده از getUpdates */
  offset?: number
}

export async function getTelegram(): Promise<TelegramSettings | null> {
  return getSetting<TelegramSettings>('telegram')
}

export async function saveTelegram(t: Partial<TelegramSettings>): Promise<TelegramSettings> {
  const prev = (await getTelegram()) || {
    botToken: '',
    teacherChatId: null,
    channelChatId: null,
    notifySubmissions: true,
    notifyChecks: true,
  }
  const next: TelegramSettings = {
    botToken: t.botToken !== undefined ? String(t.botToken).trim() : prev.botToken,
    teacherChatId: t.teacherChatId !== undefined ? (t.teacherChatId === null ? null : String(t.teacherChatId)) : prev.teacherChatId,
    channelChatId: t.channelChatId !== undefined ? (t.channelChatId === null ? null : String(t.channelChatId)) : prev.channelChatId,
    notifySubmissions: t.notifySubmissions !== undefined ? Boolean(t.notifySubmissions) : prev.notifySubmissions,
    notifyChecks: t.notifyChecks !== undefined ? Boolean(t.notifyChecks) : prev.notifyChecks,
    offset: prev.offset ?? 0,
  }
  await setSetting('telegram', next)
  // توکن عوض شده — نام ربات دوباره پرسیده شود
  invalidateBotUsernameCache()
  return next
}

/**
 * نام کاربری ربات با کش درون‌حافظه‌ای:
 * بدون کش، هر Poll ۳۰ثانیه‌ای داشبوردِ استاد و هر بارِ باز شدن صفحهٔ شاگرد
 * یک درخواست HTTP به api.telegram.org می‌زد — با اینترنتِ کندِ ایران یعنی
 * کندیِ اضافه برای هر کاربر. حالا فقط هر ۱۰ دقیقه یک بار پرسیده می‌شود
 * (و اگر خطا خورد، ۲ دقیقه «کش منفی» تا هر درخواستِ شاگرد دوباره منتظر نماند).
 */
const BOT_USERNAME_TTL_MS = 10 * 60_000
const BOT_USERNAME_FAIL_TTL_MS = 2 * 60_000
let botUsernameCache: { value: string | null; expiresAt: number; ok: boolean } | null = null

// جلوگیری از درخواست‌های همزمان تکراری (مثلاً چند شاگرد همزمان صفحه باز کنند)
let botUsernameInFlight: Promise<string | null> | null = null

export function invalidateBotUsernameCache(): void {
  botUsernameCache = null
}

export async function getBotUsername(): Promise<string | null> {
  const hit = botUsernameCache
  if (hit && hit.expiresAt > Date.now()) return hit.value
  if (botUsernameInFlight) return botUsernameInFlight
  botUsernameInFlight = fetchBotUsername().finally(() => {
    botUsernameInFlight = null
  })
  return botUsernameInFlight
}

async function fetchBotUsername(): Promise<string | null> {
  const t = await getTelegram()
  if (!t?.botToken) return null
  try {
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/getMe`, { signal: AbortSignal.timeout(8000) })
    const json = (await res.json()) as { ok: boolean; result?: { username?: string } }
    const username = json.ok ? json.result?.username ?? null : null
    botUsernameCache = {
      value: username,
      ok: Boolean(username),
      expiresAt: Date.now() + (username ? BOT_USERNAME_TTL_MS : BOT_USERNAME_FAIL_TTL_MS),
    }
    return username
  } catch {
    botUsernameCache = { value: null, ok: false, expiresAt: Date.now() + BOT_USERNAME_FAIL_TTL_MS }
    return null
  }
}

export async function sendTelegramMessage(
  chatId: string,
  text: string
): Promise<boolean> {
  const t = await getTelegram()
  if (!t?.botToken || !chatId) return false
  try {
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    })
    const json = (await res.json()) as { ok: boolean; description?: string }
    if (!json.ok) console.error('telegram sendMessage failed', json.description)
    return json.ok
  } catch (e) {
    console.error('telegram sendMessage error', e)
    return false
  }
}

export interface TelegramUpdate {
  updateId: number
  chatId: string
  chatName: string
  text: string
}

/** خواندن آپدیت‌های ربات (deep-link های /start) */
export async function fetchUpdates(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t?.botToken) return []
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${t.botToken}/getUpdates?timeout=0&offset=${(t.offset ?? 0) + 1}&allowed_updates=%5B%22message%22%5D`,
      { signal: AbortSignal.timeout(10000) }
    )
    const json = (await res.json()) as {
      ok: boolean
      result?: {
        update_id: number
        message?: {
          text?: string
          chat?: { id: number; first_name?: string; last_name?: string; title?: string }
        }
      }[]
    }
    if (!json.ok || !json.result) return []

    const updates: TelegramUpdate[] = json.result
      .filter((u) => u.message?.chat?.id)
      .map((u) => ({
        updateId: u.update_id,
        chatId: String(u.message!.chat!.id),
        chatName:
          u.message!.chat!.title ||
          [u.message!.chat!.first_name, u.message!.chat!.last_name].filter(Boolean).join(' ') ||
          String(u.message!.chat!.id),
        text: u.message!.text || '',
      }))

    if (json.result.length > 0) {
      const maxId = Math.max(...json.result.map((u) => u.update_id))
      await saveTelegram({ offset: maxId })
    }
    return updates
  } catch (e) {
    console.error('telegram getUpdates error', e)
    return []
  }
}

/** اتصال شاگردها بر اساس /start <token> */
export async function syncStudentChats(): Promise<{ matched: string[]; unmatched: TelegramUpdate[] }> {
  const updates = await fetchUpdates()
  const matched: string[] = []
  const unmatched: TelegramUpdate[] = []
  for (const u of updates) {
    const m = u.text.match(/^\/start\s+(\S+)/i)
    if (!m) {
      unmatched.push(u)
      continue
    }
    const student = await db.student.findUnique({ where: { token: m[1] } })
    if (student) {
      await db.student.update({ where: { id: student.id }, data: { telegramChatId: u.chatId } })
      matched.push(student.name)
      try {
        const teacherName = await getTeacherName()
        await sendTelegramMessage(
          u.chatId,
          `سلام ${student.name} عزیز 👋\nاز این به بعد اعلانهای تکلیف اسپانیاییِ ${teacherName} همینجا برات میآید.`
        )
      } catch { /* پیام خوش‌آمد اختیاری است */ }
    } else {
      unmatched.push(u)
    }
  }
  return { matched, unmatched }
}

// ——— پیام‌های آماده ———

export function buildSubmissionTelegramText(studentName: string, taskTitle: string): string {
  return `📥 تحویل تکلیف\n${studentName} — «${taskTitle}»\n${formatJalali(new Date())}`
}

export function buildCheckedTelegramText(
  studentName: string,
  taskTitle: string,
  quality: number | null,
  feedback: string | null
): string {
  const lines = [`✅ تکلیفت بررسی شد`, `«${taskTitle}»`]
  if (quality) lines.push(`نمره: ${faDigits(quality)}/۵`)
  if (feedback) lines.push(`بازخورد استاد: ${feedback}`)
  return lines.join('\n')
}

export function buildReminderTelegramText(
  studentName: string,
  taskTitle: string,
  dueDate: Date
): string {
  return `⏰ یادآوری تکلیف\nسلام ${studentName}، تکلیف «${taskTitle}» هنوز تحویل نشده.\nمهلت: ${formatJalali(dueDate)}`
}
