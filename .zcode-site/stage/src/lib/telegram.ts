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
  const r = await sendTelegramMessageDetailed(chatId, text)
  return r.ok
}

/** ترجمهٔ خطاهای رایج تلگرام به فارسی — برای نمایش به استاد */
export function explainTelegramError(err?: string): string {
  if (!err) return 'ارسال ناموفق بود'
  const e = err.toLowerCase()
  if (e.includes('chat not found'))
    return 'شناسه پیدا نشد — یا آیدی اشتباه است یا این کاربر هنوز به ربات پیام نداده (باید یک بار Start بزند)'
  if (e.includes('blocked'))
    return 'این کاربر ربات را بلاک کرده است'
  if (e.includes('kicked') || e.includes('not a member'))
    return 'ربات از این گروه/چنل حذف شده یا عضو نیست'
  if (e.includes('bot is not a member') || e.includes('not enough rights'))
    return 'ربات در این چنل ادمین نیست — از تنظیمات چنل ادمینش کن'
  if (e.includes('initiation'))
    return 'این کاربر هنوز به ربات پیام نداده — تلگرام اجازهٔ ارسال نمی‌دهد'
  if (e.includes('flood'))
    return 'تلگرام فعلاً محدود کرده — چند دقیقه بعد دوباره امتحان کن'
  if (e.includes('unauthorized') || e.includes('token'))
    return 'توکن ربات نامعتبر است — از تنظیمات دوباره ذخیره کن'
  return err
}

export interface TelegramSendResult {
  ok: boolean
  /** توضیح خام خطای تلگرام */
  error?: string
  /** همان خطا به فارسی */
  errorFa?: string
}

/** ارسال با گزارش کامل خطا — برای جایی که دلیلِ شکست مهم است (ارسال به آیدی عددی و…) */
export async function sendTelegramMessageDetailed(
  chatId: string,
  text: string
): Promise<TelegramSendResult> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, errorFa: 'ربات تلگرام تنظیم نشده است' }
  if (!chatId) return { ok: false, errorFa: 'شناسهٔ گفتگو خالی است' }
  try {
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    })
    const json = (await res.json()) as { ok: boolean; description?: string }
    if (!json.ok) {
      console.error('telegram sendMessage failed', json.description)
      return { ok: false, error: json.description, errorFa: explainTelegramError(json.description) }
    }
    return { ok: true }
  } catch (e) {
    console.error('telegram sendMessage error', e)
    return { ok: false, error: String(e), errorFa: 'اتصال به تلگرام برقرار نشد — اینترنت/فیلترینگ را چک کن' }
  }
}

/** پاک‌سازی شناسه‌ای که کاربر دستی وارد می‌کند:
 *  فاصله‌ها حذف می‌شوند و ارقام فارسی/عربی به لاتین تبدیل می‌شوند.
 *  @ ابتدای آدرس (مثل @channel) نگه داشته می‌شود — تلگرام آن را هم می‌پذیرد */
export function normalizeChatId(raw: string): string {
  return String(raw)
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .trim()
    .replace(/\s+/g, '')
}

/** صحت‌سنجی ظاهری شناسهٔ عددی تلگرام (مثبت، یا -100… برای چنل) */
export function isValidTelegramChatId(id: string): boolean {
  return /^-?\d{3,}$/.test(id)
}

export interface BulkSendItem {
  chatId: string
  ok: boolean
  error?: string
  errorFa?: string
}

/** ارسال یک متن به چند شناسه — نتیجهٔ هر کدام جداگانه برمی‌گردد */
export async function bulkSendTelegram(
  chatIds: string[],
  text: string
): Promise<BulkSendItem[]> {
  const results: BulkSendItem[] = []
  // پشتِ سر هم نه — تلگرام در ارسال انبوه محدود می‌کند
  for (const id of chatIds) {
    const r = await sendTelegramMessageDetailed(id, text)
    results.push({ chatId: id, ...r })
  }
  return results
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
      description?: string
      result?: {
        update_id: number
        message?: {
          text?: string
          chat?: { id: number; first_name?: string; last_name?: string; title?: string }
        }
      }[]
    }
    if (!json.ok || !json.result) {
      // ۴۰۹ یعنی روی این ربات webhook فعال است — getUpdates کار نمی‌کند؛
      // مداخله نکن و بی‌صدا رد شو (ارسالها از طریق webhook خودشان می‌رسند)
      if (json.description?.includes('webhook')) {
        console.warn('[telegram] getUpdates skipped — webhook is active')
      }
      return []
    }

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

/**
 * اتصال خودکار شاگردها و والدین از روی /start:
 *  /start <token>        → شاگرد (لینک صفحهٔ شاگرد)
 *  /start p-<parentToken> → والدِ همان شاگرد (لینک صفحهٔ والد)
 *  /start f-<familyKey>   → والدِ همهٔ فرزندانِ یک خانواده
 */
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
    const code = m[1]

    // ——— والدِ شاگرد ———
    if (code.startsWith('p-')) {
      const parentToken = code.slice(2)
      const student = await db.student.findUnique({ where: { parentToken } })
      if (student) {
        await db.student.update({ where: { id: student.id }, data: { parentChatId: u.chatId } })
        matched.push(`والدِ ${student.name}`)
        try {
          const teacherName = await getTeacherName()
          await sendTelegramMessage(
            u.chatId,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ ${student.name} (اسپانیایی با ${teacherName}) همینجا برایتان میآید.`
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        continue
      }
      unmatched.push(u)
      continue
    }

    // ——— والدِ خانواده (همهٔ فرزندان با کلید مشترک) ———
    if (code.startsWith('f-')) {
      const familyKey = code.slice(2)
      const family = await db.student.findMany({ where: { familyKey, archived: false } })
      if (family.length > 0) {
        for (const child of family) {
          await db.student.update({ where: { id: child.id }, data: { parentChatId: u.chatId } })
        }
        matched.push(`والدِ خانوادهٔ ${family[0].name}${family.length > 1 ? ` و ${faDigits(family.length - 1)} فرزند دیگر` : ''}`)
        try {
          const teacherName = await getTeacherName()
          await sendTelegramMessage(
            u.chatId,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ ${family.map((c) => c.name).join(' و ')} (اسپانیایی با ${teacherName}) همینجا برایتان میآید.`
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        continue
      }
      unmatched.push(u)
      continue
    }

    // ——— خودِ شاگرد ———
    const student = await db.student.findUnique({ where: { token: code } })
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

// ——— سینک خودکارِ اهرم‌شده ———
/**
 * سینک دوره‌ای بدون دخالت استاد: هر ۱۰ دقیقه حداکثر یک بار به api.telegram.org می‌زند.
 * در زمان‌بند (هر ۳۰ دقیقه) و باز شدن پنل/صفحه‌ها صدا زده می‌شود —
 * یعنی شاگرد یا والد که روی «فعال‌کردن اعلان» می‌زند، حداکثر تا چند دقیقه بعد خودش وصل می‌شود.
 */
let lastAutoSyncAt = 0
const AUTO_SYNC_MIN_INTERVAL_MS = 10 * 60_000
export async function autoSyncThrottled(): Promise<void> {
  if (Date.now() - lastAutoSyncAt < AUTO_SYNC_MIN_INTERVAL_MS) return
  lastAutoSyncAt = Date.now()
  try {
    await syncStudentChats()
  } catch {
    /* سینک خودکار هرگز نباید مسیری را بپوشد */
  }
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
