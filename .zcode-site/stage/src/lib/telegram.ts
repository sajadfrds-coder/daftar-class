import { db } from '@/lib/db'
import { getSetting, setSetting, getTeacherName, getPublicBaseUrl } from '@/lib/settings'
import { formatJalali, formatJalaliWithWeekday, faDigits } from '@/lib/jalali'

// ————————————————————————————————————————————————
//  هستهٔ ربات تلگرام «دفتر کلاس» — نسخهٔ ۳
//
//  لایه‌ها (از پایین به بالا):
//   ۱. tg()          — فراخوان یکپارچهٔ Bot API (تایم‌اوت، نرمال‌سازی خطا، لاگ امن)
//   ۲. ارسال پیام    — HTML امن، تقسیم پیام بلند، ضد-فلود سراسری، «یک تلاش دوباره»،
//                        ویرایش پیام (editMessageText) و توستِ callback
//   ۳. پردازش آپدیت — processUpdate() مشترک بین Poll و Webhook
//        • /start و /link با کد اتصال → شاگرد / والد / خانواده
//        • /myid   → آیدی عددی (لمس‌پذیر برای کپی)
//        • /tareas → تکالیف بازِ شاگرد/فرزندان (داخل خود تلگرام!)
//        • /clase  → کلاس بعدی + دکمه‌های تایید وقت
//        • /help   → راهنما با دکمه‌های شیشه‌ای
//        • پیام آزادِ وصل‌شده → فوروارد به استاد
//        • callback_query: دستورها + تایید وقت کلاس (scon/srej/sprop)
//                        + زمانِ هر تکلیف (ttime/tmin/tcustom)
//   ۴. Poll          — fetchUpdates + syncStudentChats + حلقهٔ سریعِ ۵ ثانیه‌ای
//                        (getUpdates بلند ۲۰ثانیه‌ای — پاسخ تقریباً آنی)
//   ۵. Webhook       — ثبت/حذف/وضعیت + handleWebhookUpdate (حالت آنی)
//   ۶. دفترچهٔ آیدی‌ها — seenChats: هر که به ربات پیام بدهد آیدی‌اش ثبت می‌شود
//   ۷. جریان‌های تعاملی (نسخهٔ ۳ — انتهای فایل):
//        • sendSessionConfirmation — کارت تایید وقت کلاس → ثبت در پروفایل شاگرد
//        • sendTaskToTelegram — کارت تکلیف با لینک + پرسش زمانِ هر تکلیف
//        • recordTaskTime / askTaskTime / parseMinutesInput
// ————————————————————————————————————————————————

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
  /** رمز مخفیِ وب‌هوک (تولید خودکار هنگام فعال‌سازی) */
  webhookSecret?: string
  /** آدرس وب‌هوکِ ثبت‌شده روی تلگرام (null = حالت Poll) */
  webhookUrl?: string | null
  /**
   * فقط این نمونه آپدیت‌ها را Poll کند؟ (پیش‌فرض true)
   * نسخهٔ منتشرشدهٔ عمومی این را false دارد: توکن برای «ارسال» می‌ماند
   * ولی دو مصرف‌کنندهٔ getUpdates یعنی جنگِ ۴۰۹ تلگرام و گم‌شدن آپدیت‌ها.
   */
  pollEnabled?: boolean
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
    offset: t.offset !== undefined ? t.offset : prev.offset ?? 0,
    webhookSecret: t.webhookSecret !== undefined ? t.webhookSecret : prev.webhookSecret,
    // تغییر توکن یعنی رباتِ دیگری — تنظیمات وب‌هوک قبلی بی‌اعتبار است
    webhookUrl: t.botToken !== undefined ? null : (t.webhookUrl !== undefined ? t.webhookUrl : prev.webhookUrl ?? null),
    pollEnabled: t.pollEnabled !== undefined ? Boolean(t.pollEnabled) : prev.pollEnabled ?? true,
  }
  await setSetting('telegram', next)
  invalidateBotUsernameCache()
  if (t.botToken !== undefined) invalidateProcessedUpdates()
  return next
}

// ——— لایهٔ ۱: فراخوان یکپارچهٔ Bot API ———

export interface TgSuccess<T> { ok: true; result: T }
export interface TgFailure { ok: false; description: string; retryAfter?: number }
export type TgResponse<T> = TgSuccess<T> | TgFailure

const TG_TIMEOUT_MS = 10_000

/**
 * همهٔ فراخوان‌های api.telegram.org از همین تابع می‌گذرند:
 *  - تایم‌اوت یکسان
 *  - خطا همیشه به شکل { ok:false, description } نرمال می‌شود
 *  - توکن هرگز در لاگ چاپ نمی‌شود
 */
async function tg<T = unknown>(
  method: string,
  params?: Record<string, unknown>,
  opts?: { timeoutMs?: number }
): Promise<TgResponse<T>> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, description: 'ربات تلگرام تنظیم نشده است' }
  try {
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params ?? {}),
      signal: AbortSignal.timeout(opts?.timeoutMs ?? TG_TIMEOUT_MS),
    })
    const json = (await res.json()) as {
      ok: boolean
      result?: T
      description?: string
      parameters?: { retry_after?: number }
    }
    if (!json.ok) {
      // ۴۰۹: وب‌هوک فعال است؛ عادی و بی‌صدا
      if (String(json.description || '').includes('webhook')) {
        console.warn(`[telegram] ${method} skipped — webhook is active`)
      } else {
        console.warn(`[telegram] ${method} failed: ${json.description}`)
      }
      return { ok: false, description: json.description || 'خطای ناشناختهٔ تلگرام', retryAfter: json.parameters?.retry_after }
    }
    return { ok: true, result: json.result as T }
  } catch (e) {
    return { ok: false, description: `اتصال به تلگرام برقرار نشد (${(e as Error)?.name || 'network'})` }
  }
}

// ——— اطلاعات ربات (getMe) با کش ———

/**
 * نام کاربری ربات با کش درون‌حافظه‌ای:
 * بدون کش، هر Poll ۳۰ثانیه‌ای داشبوردِ استاد و هر بارِ باز شدن صفحهٔ شاگرد
 * یک درخواست HTTP به api.telegram.org می‌زد. حالا فقط هر ۱۰ دقیقه یک بار
 * پرسیده می‌شود (و اگر خطا خورد، ۲ دقیقه «کش منفی»).
 */
export interface BotInfo {
  id: number
  username: string
  firstName: string
}

const BOT_INFO_TTL_MS = 10 * 60_000
const BOT_INFO_FAIL_TTL_MS = 2 * 60_000
let botInfoCache: { value: BotInfo | null; expiresAt: number } | null = null

// جلوگیری از درخواست‌های همزمان تکراری (مثلاً چند شاگرد همزمان صفحه باز کنند)
let botInfoInFlight: Promise<BotInfo | null> | null = null

export function invalidateBotUsernameCache(): void {
  botInfoCache = null
}

export async function getBotInfo(): Promise<BotInfo | null> {
  const hit = botInfoCache
  if (hit && hit.expiresAt > Date.now()) return hit.value
  if (botInfoInFlight) return botInfoInFlight
  botInfoInFlight = fetchBotInfo().finally(() => {
    botInfoInFlight = null
  })
  return botInfoInFlight
}

async function fetchBotInfo(): Promise<BotInfo | null> {
  const r = await tg<{ id: number; username?: string; first_name?: string }>('getMe')
  const info = r.ok && r.result.username ? { id: r.result.id, username: r.result.username, firstName: r.result.first_name || '' } : null
  botInfoCache = { value: info, expiresAt: Date.now() + (info ? BOT_INFO_TTL_MS : BOT_INFO_FAIL_TTL_MS) }
  return info
}

/** نام کاربری ربات — برای دکمهٔ «فعال‌کردن اعلان» صفحهٔ شاگرد */
export async function getBotUsername(): Promise<string | null> {
  return (await getBotInfo())?.username ?? null
}

/** منوی دستورهای ربات که در تلگرام کنار «/» نشان داده می‌شود */
export async function setupBotMenu(): Promise<boolean> {
  const r = await tg('setMyCommands', {
    commands: [
      { command: 'start', description: 'شروع و اتصال به کلاس' },
      { command: 'myid', description: 'آیدی عددی من را نشان بده' },
      { command: 'tareas', description: 'تکالیف باز من را نشان بده' },
      { command: 'clase', description: 'کلاس بعدی من + تایید وقت' },
      { command: 'help', description: 'راهنمای ربات' },
    ],
  })
  return r.ok
}

// ——— لایهٔ ۲: ارسال پیام (HTML امن + تقسیم بلند + ضد-فلود) ———

/** ترجمهٔ خطاهای رایج تلگرام به فارسی — برای نمایش به استاد */
export function explainTelegramError(err?: string): string {
  if (!err) return 'ارسال ناموفق بود'
  const e = err.toLowerCase()
  if (e.includes('chat not found'))
    return 'شناسه پیدا نشد — یا آیدی اشتباه است یا این کاربر هنوز به ربات پیام نداده (باید یک بار Start بزند)'
  if (e.includes('blocked')) return 'این کاربر ربات را بلاک کرده است'
  if (e.includes('kicked') || e.includes('not a member')) return 'ربات از این گروه/چنل حذف شده یا عضو نیست'
  if (e.includes('bot is not a member') || e.includes('not enough rights'))
    return 'ربات در این چنل ادمین نیست — از تنظیمات چنل ادمینش کن'
  if (e.includes('initiation')) return 'این کاربر هنوز به ربات پیام نداده — تلگرام اجازهٔ ارسال نمی‌دهد'
  if (e.includes('flood')) return 'تلگرام فعلاً محدود کرده — چند دقیقه بعد دوباره امتحان کن'
  if (e.includes('unauthorized') || e.includes('token')) return 'توکن ربات نامعتبر است — از تنظیمات دوباره ذخیره کن'
  if (e.includes('message is too long')) return 'متن پیام خیلی بلند است'
  if (e.includes('connection') || e.includes('network')) return 'اتصال به تلگرام برقرار نشد — اینترنت/فیلترینگ را چک کن'
  return err
}

export interface TelegramSendResult {
  ok: boolean
  /** توضیح خام خطای تلگرام */
  error?: string
  /** همان خطا به فارسی */
  errorFa?: string
  /** شناسهٔ پیام ارسال‌شده (برای ویرایش بعدی — مثلاً بعد از تایید شاگرد) */
  messageId?: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * ضد-فلود سراسری: تلگرام به هر ربات حدود ۳۰ پیام در ثانیه اجازه می‌دهد.
 * همهٔ ارسال‌ها از همین صف می‌گذرند (۶۰ms فاصله ≈ ۱۶ پیام/ثانیه) و
 * اگر تلگرام retry_after بدهد، کل صف تا بعد از آن معلق می‌شود.
 */
let globalNextSendAt = 0
const TG_SEND_GAP_MS = 60

async function paceSend(): Promise<void> {
  const wait = globalNextSendAt - Date.now()
  if (wait > 0) await sleep(wait)
  globalNextSendAt = Math.max(globalNextSendAt, Date.now()) + TG_SEND_GAP_MS
}

/** فرار از کاراکترهای HTML — قبل از قرار دادن متن کاربر در پیامِ parse_mode=HTML */
export function escapeTelegramHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** سقف امنِ یک پیام تلگرام (کمی زیر ۴۰۹۶ واقعی) */
const TG_MAX_LEN = 3800

/** تقسیم متن بلند به تکه‌های سالم — روی مرز خط، نه وسط کلمه */
function splitTelegramText(text: string): string[] {
  if (text.length <= TG_MAX_LEN) return [text]
  const chunks: string[] = []
  let rest = text
  while (rest.length > TG_MAX_LEN) {
    let cut = rest.lastIndexOf('\n', TG_MAX_LEN)
    if (cut < TG_MAX_LEN * 0.5) cut = TG_MAX_LEN
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n+/, '')
  }
  if (rest) chunks.push(rest)
  return chunks
}

/** دکمهٔ شیشه‌ای زیر پیام — callbackData (دستور داخلی) یا url */
export interface TgKeyboardButton {
  text: string
  callbackData?: string
  url?: string
}

/** ارسال خام با همهٔ امکانات — بقیهٔ ارسال‌کننده‌ها از این ساخته می‌شوند */
async function sendCore(
  chatId: string,
  html: string,
  opts?: {
    silent?: boolean
    keyboard?: TgKeyboardButton[][]
  }
): Promise<TelegramSendResult> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, errorFa: 'ربات تلگرام تنظیم نشده است' }
  if (!chatId) return { ok: false, errorFa: 'شناسهٔ گفتگو خالی است' }

  const chunks = splitTelegramText(html)
  let r: TgResponse<unknown> = { ok: false, description: '' }
  for (let i = 0; i < chunks.length; i++) {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: chunks[i],
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }
    if (opts?.silent) payload.disable_notification = true
    // دکمه‌ها فقط به آخرین تکه می‌چسبند تا وسط متنِ بلند معلق نمانند
    if (opts?.keyboard && i === chunks.length - 1) {
      payload.reply_markup = {
        inline_keyboard: opts.keyboard.map((row) =>
          row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.callbackData || 'noop' }))
        ),
      }
    }

    await paceSend()
    r = await tg('sendMessage', payload)
    // در فلود: به اندازهٔ retry_after کل صف صبر می‌کند و یک بار دوباره می‌فرستد
    // (پیام در فلود «قبول نشده» است، پس تکرارش خطر دوبله‌شدن ندارد)
    if (!r.ok && r.retryAfter && r.retryAfter <= 30) {
      globalNextSendAt = Date.now() + r.retryAfter * 1000 + 500
      await sleep(r.retryAfter * 1000 + 300)
      await paceSend()
      r = await tg('sendMessage', payload)
    }
    if (!r.ok) return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
  }
  // (پس از حلقه: r موفق است — تایپ‌اسکریپت درستیِ حلقه را نمی‌فهمد، این چک برای اوست)
  if (!r.ok) return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
  // شناسهٔ پیامِ آخرین تکه — برای ویرایش بعدی (مثلاً پیامِ تایید وقت کلاس)
  const messageId = (r.result as { message_id?: number } | undefined)?.message_id
  return { ok: true, messageId }
}

/**
 * ارسال HTML آماده (خودت تگ‌ها را گذاشتی و متن کاربر را escape کرده‌ای).
 * برای پیام‌های ربات با <b> و <code> — دیدنی‌تر و لمس‌پذیر برای کپی.
 */
export async function sendTelegramHtml(
  chatId: string,
  html: string,
  opts?: { silent?: boolean; keyboard?: TgKeyboardButton[][] }
): Promise<TelegramSendResult> {
  return sendCore(chatId, html, opts)
}

/**
 * ارسال با گزارش کامل خطا — برای جایی که دلیلِ شکست مهم است (ارسال به آیدی عددی و…).
 * متنِ خام می‌گیرد، خودش escape می‌کند؛ فرمت‌دهی ایمن است.
 */
export async function sendTelegramMessageDetailed(
  chatId: string,
  text: string,
  opts?: { silent?: boolean }
): Promise<TelegramSendResult> {
  return sendCore(chatId, escapeTelegramHtml(text), opts)
}

export async function sendTelegramMessage(chatId: string, text: string): Promise<boolean> {
  const r = await sendTelegramMessageDetailed(chatId, text)
  return r.ok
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

/**
 * ارسال یک متن به چند شناسه — نتیجهٔ هر کدام جداگانه برمی‌گردد.
 * فاصله‌گذاری و ضد-فلود سراسری در sendCore اجرا می‌شود؛
 * اینجا فقط بین شناسه‌ها مکث اضافه‌ای می‌گذاریم تا ارسال گروهی نرم بماند.
 */
export async function bulkSendTelegram(
  chatIds: string[],
  text: string
): Promise<BulkSendItem[]> {
  const results: BulkSendItem[] = []
  const unique = [...new Set(chatIds)]
  for (let i = 0; i < unique.length; i++) {
    if (i > 0) await sleep(120)
    const r = await sendTelegramMessageDetailed(unique[i], text)
    results.push({ chatId: unique[i], ...r })
  }
  return results
}

/** اطلاعات یک گفتگو (برای تأیید دستیِ آیدی عددی) — null یعنی چت پیدا نشد */
export async function getChatInfo(chatId: string): Promise<{ title: string; username: string | null } | null> {
  const r = await tg<{ title?: string; first_name?: string; username?: string }>('getChat', { chat_id: chatId })
  if (!r.ok) return null
  return { title: r.result.title || r.result.first_name || chatId, username: r.result.username || null }
}

// ——— لایهٔ ۶: دفترچهٔ آیدی‌های دیده‌شده ———

export interface SeenChat {
  chatId: string
  name: string
  /** آخرین متنی که فرستاد (کوتاه) */
  snippet: string
  /** زمان آخرین پیام (epoch ms) */
  at: number
  /** اگر به شاگرد/والد/استادی وصل شده، برچسبش */
  linked?: string
}

const SEEN_TTL_DAYS = 30
const SEEN_CAP = 100

async function rememberSeenChat(u: { chatId: string; chatName: string; text: string }, linked?: string): Promise<void> {
  try {
    const all = (await getSetting<Record<string, SeenChat>>('telegramSeenChats')) || {}
    all[u.chatId] = {
      chatId: u.chatId,
      name: u.chatName,
      snippet: u.text.slice(0, 60),
      at: Date.now(),
      linked: linked ?? all[u.chatId]?.linked,
    }
    // هرس: خیلی قدیمی‌ها و اضافه‌ها
    const cutoff = Date.now() - SEEN_TTL_DAYS * 24 * 3600 * 1000
    const entries = Object.values(all).filter((x) => x && x.at >= cutoff)
    entries.sort((a, b) => b.at - a.at)
    const keep = entries.slice(0, SEEN_CAP)
    await setSetting('telegramSeenChats', Object.fromEntries(keep.map((x) => [x.chatId, x])))
  } catch (e) {
    console.warn('[telegram] seenChats write failed', e)
  }
}

/** دفترچهٔ آیدی‌ها — آخرین گفتگوهای ربات، جدیدترین اول */
export async function getSeenChats(): Promise<SeenChat[]> {
  const all = (await getSetting<Record<string, SeenChat>>('telegramSeenChats')) || {}
  const cutoff = Date.now() - SEEN_TTL_DAYS * 24 * 3600 * 1000
  return Object.values(all)
    .filter((x) => x && x.chatId && x.at >= cutoff)
    .sort((a, b) => b.at - a.at)
}

/** برچسب‌گذاری یک گفتگوی دیده‌شده (مثلاً «استاد») — برای انتخاب مستقیم از دفترچه */
export async function markSeenChat(chatId: string, linked: string): Promise<void> {
  try {
    const all = (await getSetting<Record<string, SeenChat>>('telegramSeenChats')) || {}
    const cur = all[chatId]
    if (!cur) return
    all[chatId] = { ...cur, linked }
    await setSetting('telegramSeenChats', all)
  } catch (e) {
    console.warn('[telegram] seenChats mark failed', e)
  }
}

// ——— لایهٔ ۳: پردازش آپدیت (مشترک Poll و Webhook) ———

export interface TelegramUpdate {
  updateId: number
  chatId: string
  chatName: string
  text: string
  /** آپدیت از دکمهٔ شیشه‌ای آمده (callback_query) نه پیام متنی */
  isCallback?: boolean
  /** شناسهٔ callback برای پاسخ (answerCallbackQuery) */
  callbackId?: string
}

/** ضد-تکرار: تلگرام گاهی یک آپدیت را دوبار می‌فرستد (خصوصاً وب‌هوک) */
const processedIds = new Set<number>()
const PROCESSED_CAP = 200

function invalidateProcessedUpdates(): void {
  processedIds.clear()
}

function markProcessed(updateId: number): boolean {
  if (processedIds.has(updateId)) return false
  processedIds.add(updateId)
  if (processedIds.size > PROCESSED_CAP) {
    // قدیمی‌ترین‌ها را دور بریز
    let n = 0
    for (const id of processedIds) {
      if (processedIds.size - n <= PROCESSED_CAP / 2) break
      processedIds.delete(id)
      n++
    }
  }
  return true
}

/** جلوگیری از اسپمِ پاسخ خودکار: هر گفتگو در ۲۴ ساعت یک بار راهنما می‌گیرد */
const strangerRepliedAt = new Map<string, number>()
const STRANGER_REPLY_COOLDOWN_MS = 24 * 3600 * 1000

/**
 * آپدیت خام تلگرام → شکل داخلی برنامه (null = قابل پردازش نیست)
 * هم «message» و هم «callback_query» (دکمهٔ شیشه‌ای) را می‌فهمد.
 */
export function parseTelegramUpdate(raw: unknown): TelegramUpdate | null {
  const u = raw as {
    update_id?: number
    message?: {
      text?: string
      chat?: { id?: number; first_name?: string; last_name?: string; title?: string }
    }
    callback_query?: {
      id?: string
      data?: string
      message?: { chat?: { id?: number } }
      from?: { first_name?: string; last_name?: string }
    }
  }

  // ——— دکمهٔ شیشه‌ای ———
  const cb = u?.callback_query
  if (u?.update_id && cb?.message?.chat?.id) {
    return {
      updateId: u.update_id,
      chatId: String(cb.message.chat.id),
      chatName: [cb.from?.first_name, cb.from?.last_name].filter(Boolean).join(' ') || 'کاربر',
      text: String(cb.data || ''),
      isCallback: true,
      callbackId: cb.id ? String(cb.id) : undefined,
    }
  }

  // ——— پیام متنی ———
  const chatId = u?.message?.chat?.id
  if (!u?.update_id || !chatId || !u.message) return null
  const chat = u.message.chat!
  return {
    updateId: u.update_id,
    chatId: String(chatId),
    chatName:
      chat.title ||
      [chat.first_name, chat.last_name].filter(Boolean).join(' ') ||
      String(chatId),
    text: (u.message.text || '').trim(),
  }
}

/** پاسخ فوری به callback — دکمهٔ «در حال بارگذاری» تلگرام را می‌بندد؛ text = توست کوتاه */
async function answerCallback(u: TelegramUpdate, text?: string): Promise<void> {
  if (!u.callbackId) return
  await tg('answerCallbackQuery', {
    callback_query_id: u.callbackId,
    ...(text ? { text: text.slice(0, 190) } : {}),
  }).catch(() => {})
}

/** دکمه‌های شیشه‌ایِ استاندارد ربات */
function mainKeyboard(): TgKeyboardButton[][] {
  return [
    [
      { text: '📚 تکالیف من', callbackData: 'tasks' },
      { text: '📅 کلاس بعدی', callbackData: 'clase' },
    ],
    [{ text: '🪪 آیدی من', callbackData: 'myid' }],
  ]
}

/** ویرایش یک پیامِ قبلی — برای به‌روزکردن پیامِ تایید بعد از پاسخ شاگرد */
export async function editTelegramMessage(
  chatId: string,
  messageId: number,
  html: string,
  opts?: { keyboard?: TgKeyboardButton[][] }
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(opts?.keyboard
      ? {
          reply_markup: {
            inline_keyboard: opts.keyboard.map((row) =>
              row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.callbackData || 'noop' }))
            ),
          },
        }
      : {}),
  }
  const r = await tg('editMessageText', payload)
  if (r.ok) return true
  const d = String(r.description || '')
  if (d.includes('message is not modified')) return true
  // پیام خیلی قدیمی است و ویرایش نمی‌شود — به‌جایش پیام تازه می‌فرستیم
  if (d.includes('message to edit not found') || d.includes('MESSAGE_ID_INVALID')) {
    return (await sendCore(chatId, html, opts)).ok
  }
  return false
}

/** چه کسی پشت این chatId است؟ (شاگردِ وصل‌شده یا والدِ فرزندان) */
async function whoIsChat(chatId: string): Promise<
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

/** تکالیف بازِ یک شاگرد — خط‌های آماده برای پیام /tareas */
async function studentTaskLines(studentId: string, studentName: string): Promise<string[]> {
  const tasks = await db.task.findMany({
    where: { studentId, status: { in: ['pending', 'submitted'] } },
    orderBy: { dueDate: 'asc' },
    take: 12,
    select: { title: true, status: true, dueDate: true },
  })
  if (tasks.length === 0) return [`${studentName} — چیزی باز نیست! 🎉 همهٔ تکالیف تحویل شده.`]
  return tasks.map((t) => {
    const badge = t.status === 'submitted' ? ' (تحویل داده — منتظر بررسی)' : ''
    const due = t.dueDate ? ` — مهلت: ${formatJalali(t.dueDate)}` : ''
    return `• ${escapeTelegramHtml(t.title)}${badge}${due}`
  })
}

/** دستور /tareas — تکالیف بازِ خود شاگرد یا فرزندانِ والد */
async function handleTasksCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await sendTelegramHtml(
      u.chatId,
      [
        'برای دیدن تکالیفت اول باید وصل شوی 🌻',
        'از صفحهٔ شخصی‌ات (لینکی که استاد فرستاده) دکمهٔ «فعال‌کردن اعلانهای تلگرام» را بزن.',
        '',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n'),
      { keyboard: mainKeyboard() }
    )
    return
  }
  if (who.role === 'student') {
    const lines = await studentTaskLines(who.id, who.name)
    await sendTelegramHtml(u.chatId, `<b>📚 تکالیف بازِ ${escapeTelegramHtml(who.name)}</b>\n\n${lines.join('\n')}`)
    return
  }
  // والد — تکالیف همهٔ فرزندان
  const blocks: string[] = []
  for (const kid of who.kids) {
    const lines = await studentTaskLines(kid.id, kid.name)
    blocks.push(`<b>📚 ${escapeTelegramHtml(kid.name)}</b>\n${lines.join('\n')}`)
  }
  await sendTelegramHtml(u.chatId, blocks.join('\n\n'))
}

/** دستور /myid — آیدی عددی به شکل لمس-برای-کپی */
async function handleMyIdCommand(u: TelegramUpdate): Promise<void> {
  await sendTelegramHtml(
    u.chatId,
    [
      '<b>🪪 آیدی عددی تلگرام تو</b>',
      `<code>${escapeTelegramHtml(u.chatId)}</code>`,
      '',
      'روی عدد بزن تا کپی شود — این عدد را برای استاد بفرست تا اعلانهای کلاست را فعال کند.',
    ].join('\n')
  )
}

/** دستور /help — راهنمای کامل با دکمه‌ها */
async function handleHelpCommand(u: TelegramUpdate): Promise<void> {
  const teacherName = await getTeacherName()
  const bot = await getBotUsername()
  const botLine = bot ? `@${bot}` : 'ربات کلاس'
  const who = await whoIsChat(u.chatId)
  const connected = who
    ? who.role === 'student'
      ? `\n✅ تو به‌عنوان شاگرد وصل هستی (${escapeTelegramHtml(who.name)})`
      : `\n✅ تو به‌عنوان والد وصل هستی (${escapeTelegramHtml(who.kids.map((k) => k.name).join('، '))})`
    : ''
  await sendTelegramHtml(
    u.chatId,
    [
      `سلام! من ${escapeTelegramHtml(botLine)} هستم — دستیار کلاس اسپانیاییِ ${escapeTelegramHtml(teacherName)}.`,
      connected,
      '',
      '<b>کارهایی که می‌کنم:</b>',
      '• اعلان تکلیف و نمره را برای شاگردها می‌فرستم',
      '• گزارش کلاس را به والدین می‌فرستم',
      '• تکالیف بازت را همین‌جا نشان می‌دهم',
      '',
      '<b>دستورها:</b>',
      '<code>/start</code> — شروع و اتصال به کلاس (با کد شخصی از صفحهٔ خودت)',
      '<code>/link کد</code> — وصل‌شدن با کد شخصی (مثل start ولی برای وقتی ربات از قبل باز است)',
      '<code>/myid</code> — آیدی عددی تلگرامت',
      '<code>/tareas</code> — تکالیف بازت را نشان بده',
      '<code>/help</code> — همین راهنما',
      '',
      `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
    ].filter((x) => x !== undefined).join('\n'),
    { keyboard: mainKeyboard() }
  )
}

/** /start بدون کد — خوش‌آمد شخصی‌سازی‌شده */
async function handleStartNoCode(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (who) {
    const name = who.role === 'student' ? who.name : who.kids.map((k) => k.name).join('، ')
    await sendTelegramHtml(
      u.chatId,
      `سلام ${escapeTelegramHtml(name)} 👋\nوصل هستی و همهچیز مرتب است. دکمهٔ پایین را برای تکالیفت بزن.`,
      { keyboard: mainKeyboard() }
    )
    return
  }
  await sendTelegramHtml(
    u.chatId,
    [
      'سلام! 👋 من رباتِ «دفتر کلاس» اسپانیایی هستم.',
      '',
      'برای وصل‌شدن، از صفحهٔ شخصی‌ات (لینکی که استاد فرستاده) دکمهٔ «فعال‌کردن اعلانهای تلگرام» را بزن.',
      'یا اگر کد اتصال داری، <code>/link کد</code> بفرست.',
      '',
      `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
    ].join('\n'),
    { keyboard: mainKeyboard() }
  )
}

/** کد اتصال نامعتبر — پاسخ مفید به فرستنده */
async function replyUnknownCode(u: TelegramUpdate, code: string): Promise<void> {
  await rememberSeenChat(u)
  try {
    await sendTelegramHtml(
      u.chatId,
      [
        `این کد اتصال (<code>${escapeTelegramHtml(code)}</code>) در کلاس پیدا نشد 🤔`,
        'لینک شخصی‌ات را دوباره از استاد بگیر و دکمهٔ «فعال‌کردن اعلانهای تلگرام» را از همان صفحه بزن.',
        `یا /link با کد درست بفرست.`,
      ].join('\n'),
      { keyboard: mainKeyboard() }
    )
  } catch { /* اختیاری */ }
}

/**
 * پردازش یک آپدیت:
 *  /start <token>        → شاگرد (لینک صفحهٔ شاگرد)
 *  /start p-<parentToken> → والدِ همان شاگرد (لینک صفحهٔ والد)
 *  /start f-<familyKey>   → والدِ همهٔ فرزندانِ یک خانواده
 *  /link <code>           → همان /start با کد (برای وقتی ربات از قبل باز است)
 *  /myid                 → پاسخ خودکار آیدی عددی (برای دادن به استاد)
 *  /tareas | /tasks       → تکالیف بازِ فرستنده
 *  /clase                → کلاس بعدی + تایید وقت
 *  /help یا /start خالی  → راهنما (+ آیدی عددی + دکمه‌ها)
 *  دکمهٔ شیشه‌ای          → دستورها + جریان‌های تعاملی (تایید وقت / زمان تکلیف)
 *  پاسخِ پرسشِ باز       → عدد دقیقه (زمان تکلیف) یا متن پیشنهاد وقت
 *  متن آزادِ وصل‌شده     → فوروارد به استاد
 *  متن آزاد از ناشناس    → راهنمای کوتاه + آیدی عددی (یک بار در ۲۴ ساعت)
 */
export async function processUpdate(u: TelegramUpdate): Promise<{ matched: string | null }> {
  if (!markProcessed(u.updateId)) return { matched: null }

  // ——— دکمهٔ شیشه‌ای: اول چرخشِ «در حال بارگذاری» بسته شود، بعد محتوا ———
  if (u.isCallback) {
    const data = u.text
    if (data === 'myid') { void answerCallback(u); await handleMyIdCommand(u); return { matched: null } }
    if (data === 'tasks') { void answerCallback(u); await handleTasksCommand(u); return { matched: null } }
    if (data === 'help') { void answerCallback(u); await handleHelpCommand(u); return { matched: null } }
    if (data === 'clase') { void answerCallback(u); await handleClaseCommand(u); return { matched: null } }
    // تایید وقت کلاس: scon (تایید) | srej (رد) | sprop (پیشنهاد زمان)
    const sm = /^s(con|rej|prop):(.+)$/.exec(data)
    if (sm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleSessionCallback(u, sm[1] as 'con' | 'rej' | 'prop', sm[2])
      return { matched: null }
    }
    // زمانِ تکلیف: ttime (پرسش) | tmin (دکمهٔ سریع) | tcustom (عدد دلخواه)
    const tm = /^t(time|min|custom):(.+)$/.exec(data)
    if (tm) {
      void answerCallback(u, tm[1] === 'min' ? 'در حال ثبت…' : '…')
      await handleTaskTimeCallback(u, tm[1] as 'time' | 'min' | 'custom', tm[2])
      return { matched: null }
    }
    return { matched: null }
  }

  const isCommand = u.text.startsWith('/')
  const m = u.text.match(/^\/(?:start|link)\s+(\S+)/i)
  const t = await getTelegram()

  // ——— /start یا /link با کد اتصال ———
  if (m) {
    const code = m[1]

    // والدِ شاگرد
    if (code.startsWith('p-')) {
      const parentToken = code.slice(2)
      const student = await db.student.findUnique({ where: { parentToken } })
      if (student) {
        await db.student.update({ where: { id: student.id }, data: { parentChatId: u.chatId } })
        await rememberSeenChat(u, `والدِ ${student.name}`)
        try {
          const teacherName = await getTeacherName()
          await sendTelegramHtml(
            u.chatId,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ <b>${escapeTelegramHtml(student.name)}</b> (اسپانیایی با ${escapeTelegramHtml(teacherName)}) همینجا برایتان میآید.\n\nبا <code>/tareas</code> تکالیف بازش را ببینید.`,
            { keyboard: mainKeyboard() }
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        return { matched: `والدِ ${student.name}` }
      }
      await replyUnknownCode(u, code)
      return { matched: null }
    }

    // والدِ خانواده (همهٔ فرزندان با کلید مشترک)
    if (code.startsWith('f-')) {
      const familyKey = code.slice(2)
      const family = await db.student.findMany({ where: { familyKey, archived: false } })
      if (family.length > 0) {
        for (const child of family) {
          await db.student.update({ where: { id: child.id }, data: { parentChatId: u.chatId } })
        }
        await rememberSeenChat(u, `والدِ خانوادهٔ ${family[0].name}`)
        try {
          const teacherName = await getTeacherName()
          await sendTelegramHtml(
            u.chatId,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ <b>${escapeTelegramHtml(family.map((c) => c.name).join(' و '))}</b> (اسپانیایی با ${escapeTelegramHtml(teacherName)}) همینجا برایتان میآید.\n\nبا <code>/tareas</code> تکالیف بازشان را ببینید.`,
            { keyboard: mainKeyboard() }
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        return { matched: `والدِ خانوادهٔ ${family[0].name}${family.length > 1 ? ` و ${faDigits(family.length - 1)} فرزند دیگر` : ''}` }
      }
      await replyUnknownCode(u, code)
      return { matched: null }
    }

    // خودِ شاگرد
    const student = await db.student.findUnique({ where: { token: code } })
    if (student) {
      await db.student.update({ where: { id: student.id }, data: { telegramChatId: u.chatId } })
      await rememberSeenChat(u, student.name)
      try {
        const teacherName = await getTeacherName()
        await sendTelegramHtml(
          u.chatId,
          `سلام <b>${escapeTelegramHtml(student.name)}</b> عزیز 👋\nاز این به بعد اعلانهای تکلیف اسپانیاییِ ${escapeTelegramHtml(teacherName)} همینجا برات میآید.\n\nبا <code>/tareas</code> تکالیف بازت را ببینید.`,
          { keyboard: mainKeyboard() }
        )
      } catch { /* پیام خوش‌آمد اختیاری است */ }
      return { matched: student.name }
    }
    await replyUnknownCode(u, code)
    return { matched: null }
  }

  // ——— دستورهای ربات ———

  if (/^\/(myid|id)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleMyIdCommand(u)
    return { matched: null }
  }

  if (/^\/(tareas|tasks|homework|تکلیف|تکالیف)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleTasksCommand(u)
    return { matched: null }
  }

  if (/^\/(clase|class|horario|کلاس)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleClaseCommand(u)
    return { matched: null }
  }

  if (/^\/(help|ayuda|راهنما)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleHelpCommand(u)
    return { matched: null }
  }

  if (/^\/(start|link)$/i.test(u.text) || !u.text) {
    await rememberSeenChat(u)
    await handleStartNoCode(u)
    return { matched: null }
  }

  // ——— دستور ناشناخته ———
  if (isCommand) {
    await rememberSeenChat(u)
    await sendTelegramHtml(
      u.chatId,
      [
        'این دستور را نمی‌شناسم 🤔',
        'لیست کامل: /help',
        '',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n'),
      { keyboard: mainKeyboard() }
    )
    return { matched: null }
  }

  // ——— پیام آزاد از کسی که هنوز وصل نیست ———
  const linked = u.chatId === t?.teacherChatId || u.chatId === t?.channelChatId
  if (!linked) {
    // پاسخ به پرسشِ بازِ ربات (عدد دقیقه یا پیشنهاد زمان) — قبل از هر چیز
    const conv = takeConversation(u.chatId)
    if (conv) {
      if (conv.kind === 'task_time') await handleTaskTimeText(u, conv.refId)
      else await handleSessionProposeText(u, conv.refId)
      return { matched: null }
    }
  }

  // ——— پیام آزادِ شاگرد/والدِ وصل‌شده → فوروارد به استاد ———
  const who = await whoIsChat(u.chatId)
  if (who) {
    const label = who.role === 'student' ? who.name : `والدِ ${who.kids.map((k) => k.name).join(' و ')}`
    const forwarded = t?.teacherChatId
      ? await sendTelegramHtml(t.teacherChatId, `💬 <b>پیام از ${escapeTelegramHtml(label)}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`)
      : { ok: false } as TelegramSendResult
    await sendTelegramHtml(
      u.chatId,
      forwarded.ok
        ? 'پیامت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
        : 'پیامت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏',
      { keyboard: mainKeyboard() }
    )
    await rememberSeenChat(u)
    return { matched: null }
  }

  // ——— پیام آزادِ خودِ استاد ———
  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    const last = strangerRepliedAt.get(u.chatId) || 0
    if (Date.now() - last > STRANGER_REPLY_COOLDOWN_MS) {
      strangerRepliedAt.set(u.chatId, Date.now())
      await sendTelegramHtml(
        u.chatId,
        'استاد جان 👋 اعلان‌ها (تحویل تکلیف، تایید وقت، پیام شاگردها) همین‌جا به تو می‌رسد.\nبرای کارهای مدیریتی از پنل «دفتر کلاس» استفاده کن — /help برای دستورهای ربات.',
        { keyboard: mainKeyboard() }
      )
    }
    await rememberSeenChat(u)
    return { matched: null }
  }

  // ——— ناشناسِ واقعی ———
  const last = strangerRepliedAt.get(u.chatId) || 0
  if (Date.now() - last > STRANGER_REPLY_COOLDOWN_MS) {
    strangerRepliedAt.set(u.chatId, Date.now())
    await sendTelegramHtml(
      u.chatId,
      [
        'من رباتِ «دفتر کلاس» هستم و پیام آزاد قبول نمی‌کنم 🙏',
        'برای وصل‌شدن به کلاس، از صفحهٔ شخصی‌ات دکمهٔ «فعال‌کردن اعلانهای تلگرام» را بزن.',
        '',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code> — برای ثبتِ دستی به استاد بفرستش.`,
      ].join('\n'),
      { keyboard: mainKeyboard() }
    )
  }
  await rememberSeenChat(u)
  return { matched: null }
}

// ——— لایهٔ ۴: Poll (حالت پشتیبان) ———

/**
 * فقط این نمونه آپدیت‌ها را Poll کند؟
 *  • env TELEGRAM_POLL_DISABLED=1 → نسخهٔ منتشرشدهٔ عمومی (start.sh آن را ست می‌کند)
 *  • pollEnabled=false در تنظیمات → همان محافظ در سطح DB
 *  • وب‌هوک فعال → Poll بی‌معناست
 * دو نمونهٔ همزمان Poll = جنگِ ۴۰۹ تلگرام و گم‌شدن آپدیت‌ها.
 */
function pollAllowed(t: TelegramSettings | null): boolean {
  if (!t?.botToken) return false
  if (process.env.TELEGRAM_POLL_DISABLED === '1') return false
  if (t.pollEnabled === false) return false
  if (t.webhookUrl) return false
  return true
}

/** خواندن آپدیت‌های ربات — اگر وب‌هوک فعال باشد یا Pollِ سریع در کار باشد، کاری نمی‌کند */
export async function fetchUpdates(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t || !pollAllowed(t)) return []
  if (fastPollBusy) return [] // حلقهٔ سریع در حال خواندن است — دو مصرف‌کننده یعنی ۴۰۹ تلگرام

  const r = await tg<{ update_id: number; message?: unknown; callback_query?: unknown }[]>('getUpdates', {
    timeout: 0,
    offset: (t.offset ?? 0) + 1,
    allowed_updates: ['message', 'callback_query'],
    limit: 100,
  })
  if (!r.ok) return []

  const updates = r.result.map(parseTelegramUpdate).filter((x): x is TelegramUpdate => x !== null)
  if (r.result.length > 0) {
    const maxId = Math.max(...r.result.map((u) => u.update_id))
    await saveTelegram({ offset: maxId })
  }
  return updates
}

/**
 * اتصال خودکار شاگردها و والدین از روی پیام‌های ربات (حالت Poll).
 * خروجی: matched = چه کسی وصل شد؛ unmatched = گفتگوهای ناشناسِ اخیر
 */
export async function syncStudentChats(): Promise<{ matched: string[]; unmatched: TelegramUpdate[] }> {
  const updates = await fetchUpdates()
  const matched: string[] = []
  const unmatched: TelegramUpdate[] = []
  for (const u of updates) {
    const r = await processUpdate(u)
    if (r.matched) matched.push(r.matched)
    else unmatched.push(u)
  }
  return { matched, unmatched }
}

// ——— سینک خودکارِ اهرم‌شده ———
/**
 * سینک دوره‌ای بدون دخالت استاد: هر ۱۰ دقیقه حداکثر یک بار به api.telegram.org می‌زند.
 * در زمان‌بند (هر ۳۰ دقیقه) و باز شدن پنل/صفحه‌ها صدا زده می‌شود —
 * یعنی شاگرد یا والد که روی «فعال‌کردن اعلان» می‌زند، حداکثر تا چند دقیقه بعد خودش وصل می‌شود.
 * (اگر وب‌هوک فعال باشد، این سینک خودکار بی‌اثر و بی‌هزینه است.)
 */
let lastAutoSyncAt = 0
const AUTO_SYNC_MIN_INTERVAL_MS = 10 * 60_000
export async function autoSyncThrottled(): Promise<void> {
  const t = await getTelegram()
  if (!pollAllowed(t)) return // این نمونه حق Poll ندارد (یا وب‌هوک فعال است)
  if (Date.now() - lastAutoSyncAt < AUTO_SYNC_MIN_INTERVAL_MS) return
  lastAutoSyncAt = Date.now()
  try {
    await syncStudentChats()
  } catch {
    /* سینک خودکار هرگز نباید مسیری را بپوشد */
  }
}

// ——— لایهٔ ۵: Webhook (حالت آنی) ———

/** ساخت رمز مخفی وب‌هوک */
function generateWebhookSecret(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export interface WebhookStatus {
  active: boolean
  url: string | null
  pendingCount: number
  lastError: string | null
  lastErrorAt: string | null
}

/** وضعیت وب‌هوک از زبان خود تلگرام */
export async function getWebhookStatus(): Promise<WebhookStatus> {
  const t = await getTelegram()
  if (!t?.botToken) return { active: false, url: null, pendingCount: 0, lastError: null, lastErrorAt: null }
  const r = await tg<{ url?: string; pending_update_count?: number; last_error_message?: string; last_error_date?: number }>('getWebhookInfo')
  const info = r.ok ? r.result : {}
  return {
    active: Boolean(info.url),
    url: info.url || null,
    pendingCount: info.pending_update_count || 0,
    lastError: info.last_error_message || null,
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
  }
}

/**
 * ثبت وب‌هوک — موقتاً غیرفعال (معماری دو-نسخه‌ای):
 * آدرسِ عمومیِ برنامه نسخهٔ جدا با دیتابیسِ جدا است؛ وب‌هوک آپدیت‌ها را همانجا
 * می‌فرستد و از پنلِ اصلی — جایی که دیتای واقعی و رباتِ Poll‌شونده است — غایب
 * می‌مانند. Poll سریعِ ۵ ثانیه‌ای همین حالا پاسخِ تقریباً آنی می‌دهد.
 * (بعد از ادغام کاملِ دو نسخه — گزینهٔ ۹۹ فهرست پیشنهادها — دوباره فعال می‌شود.)
 */
export async function registerWebhook(_baseUrl: string): Promise<{ ok: boolean; description?: string; url?: string }> {
  return {
    ok: false,
    description:
      'دریافت آنی (وب‌هوک) فعلاً خاموش است: آدرس عمومیِ برنامه نسخهٔ جدا با دیتابیس جدا است و پیام‌های ربات از پنل اصلی غایب می‌شوند. Poll سریعِ فعال، پیام‌ها را زیر چند ثانیه می‌گیرد — نیازی به وب‌هوک نیست.',
  }
}

/** حذف وب‌هوک — برگشت به حالت Poll دوره‌ای */
export async function removeWebhook(): Promise<{ ok: boolean; description?: string }> {
  const r = await tg('deleteWebhook', { drop_pending_updates: false })
  if (!r.ok) return { ok: false, description: explainTelegramError(r.description) }
  await saveTelegram({ webhookUrl: null, offset: 0 })
  return { ok: true }
}

/**
 * پردازش درخواست وب‌هوک:
 *  - هدر X-Telegram-Bot-Api-Secret-Token با رمز ذخیره‌شده باید یکی باشد
 *  - بدنه را نرمال می‌کند و پردازش را بدون منتظر گذاشتنِ پاسخِ تلگرام انجام می‌دهد
 *  - همیشه 200 برمی‌گردد تا تلگرام آپدیت را دوباره نفرستد
 */
export async function handleWebhookUpdate(request: Request): Promise<{ ok: boolean; status: number }> {
  const t = await getTelegram()
  if (!t?.botToken || !t.webhookSecret) return { ok: false, status: 503 }
  const provided = request.headers.get('x-telegram-bot-api-secret-token') || ''
  if (provided !== t.webhookSecret) return { ok: false, status: 401 }

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return { ok: true, status: 200 } // بدنهٔ خراب را بپذیر و رد شو
  }
  const u = parseTelegramUpdate(raw)
  if (!u) return { ok: true, status: 200 }

  // پردازش در پس‌زمینه — پاسخ فوری به تلگرام
  void processUpdate(u).catch((e) => console.error('[telegram] webhook process failed', e))
  return { ok: true, status: 200 }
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

// ————————————————————————————————————————————————
//  نسخهٔ ۳ — جریان‌های تعاملی ربات
//
//   • تایید وقت کلاس: استاد وقت را در پنل ثبت می‌کند → کارت در تلگرام شاگرد
//     → دکمه‌های «تایید / نمی‌توانم / پیشنهاد زمان دیگر» → ثبت در پروفایل شاگرد
//   • زمانِ هر تکلیف (جداگانه): کارت تکلیف با لینک صفحهٔ شاگرد → دکمهٔ
//     «چقدر زمان گذاشتم؟» → دکمه‌های سریع یا عدد دلخواه → ثبت + اطلاع به استاد
//   • /clase — کلاس بعدی + امکان تایید از داخل تلگرام
//   • پیام آزادِ شاگرد/والد → فوروارد به گفتگوی استاد
//   • Poll سریع (getUpdates بلندِ ۲۰ ثانیه‌ای) — پاسخ تقریباً آنی بدون وب‌هوک
// ————————————————————————————————————————————————

/** ساعت و دقیقه به فارسی — برای کارت‌های کلاس */
function hhmm(d: Date): string {
  return `${faDigits(String(d.getHours()).padStart(2, '0'))}:${faDigits(String(d.getMinutes()).padStart(2, '0'))}`
}

/** اعلان به گفتگوی استاد (اگر وصل باشد) — بی‌صدا اگر وصل نیست */
export async function notifyTeacher(html: string): Promise<boolean> {
  const t = await getTelegram()
  if (!t?.botToken || !t.teacherChatId) return false
  const r = await sendTelegramHtml(t.teacherChatId, html)
  return r.ok
}

// ——— تایید وقت کلاس ———

/** دکمه‌های کارتِ تایید وقت */
function sessionConfirmKeyboard(sessionId: string): TgKeyboardButton[][] {
  return [
    [{ text: '✅ تایید می‌کنم', callbackData: `scon:${sessionId}` }],
    [
      { text: '❌ نمی‌تونم بیام', callbackData: `srej:${sessionId}` },
      { text: '🔄 پیشنهاد زمان دیگر', callbackData: `sprop:${sessionId}` },
    ],
  ]
}

/** متن کارت کلاس — مشترک بین ارسال اولیه و ویرایش بعد از پاسخ */
function sessionCardHtml(s: { date: Date; durationMin: number; topics: string }, studentName: string): string {
  return [
    '<b>📅 وقت کلاس اسپانیایی</b>',
    '',
    `شاگرد: <b>${escapeTelegramHtml(studentName)}</b>`,
    `زمان: <b>${escapeTelegramHtml(formatJalaliWithWeekday(s.date))} — ساعت ${hhmm(s.date)}</b>`,
    `مدت: <b>${faDigits(s.durationMin)} دقیقه</b>`,
    `موضوع: ${escapeTelegramHtml(s.topics)}`,
  ].join('\n')
}

export interface TgActionResult {
  ok: boolean
  errorFa?: string
}

/**
 * ارسال درخواست تایید وقت کلاس به تلگرام شاگرد.
 * استاد از پنل وقتِ جلسهٔ آینده را ثبت می‌کند و همین تابع کارت را می‌فرستد؛
 * پاسخ شاگرد (تایید/رد/پیشنهاد) در همان جلسه ثبت و به استاد اطلاع داده می‌شود.
 */
export async function sendSessionConfirmation(sessionId: string): Promise<TgActionResult> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) return { ok: false, errorFa: 'جلسه پیدا نشد' }
  if (!session.student.telegramChatId) {
    return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده — آیدی عددی‌اش را در پروفایلش وارد کن یا کد اتصالش را بفرست' }
  }
  if (new Date(session.date).getTime() < Date.now() - 30 * 60_000) {
    return { ok: false, errorFa: 'این جلسه در گذشته است — فقط جلسات آینده را می‌شود برای تایید فرستاد' }
  }
  const html =
    sessionCardHtml(session, session.student.name) +
    '\n\nاگر اوکی هستی «تایید می‌کنم» را بزن تا در پروفایلت ثبت شود 🌻'
  const r = await sendTelegramHtml(session.student.telegramChatId, html, {
    keyboard: sessionConfirmKeyboard(session.id),
  })
  if (!r.ok) return { ok: false, errorFa: r.errorFa }
  await db.session.update({
    where: { id: session.id },
    data: {
      confirmStatus: 'pending',
      confirmSentAt: new Date(),
      confirmMsgId: r.messageId ?? null,
      confirmAnswerAt: null,
      confirmNote: null,
    },
  })
  return { ok: true }
}

/** پاک‌کردن وضعیت تایید (بعد از جابه‌جایی وقت و…) — جلسه دوباره قابل ارسال است */
export async function resetSessionConfirmation(sessionId: string): Promise<void> {
  await db.session
    .update({
      where: { id: sessionId },
      data: { confirmStatus: null, confirmSentAt: null, confirmMsgId: null, confirmAnswerAt: null, confirmNote: null },
    })
    .catch(() => {})
}

/** پاسخ به دکمه‌های کارت تایید (scon / srej / sprop) */
async function handleSessionCallback(u: TelegramUpdate, action: 'con' | 'rej' | 'prop', sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این کلاس دیگر در دفتر استاد نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  const when = `${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)}`

  if (action === 'con') {
    if (session.confirmStatus === 'confirmed') {
      await sendTelegramHtml(u.chatId, 'قبلاً تایید کرده‌ای ✅ منتظر کلاس هستیم!', { keyboard: mainKeyboard() })
      return
    }
    await db.session.update({
      where: { id: session.id },
      data: { confirmStatus: 'confirmed', confirmAnswerAt: new Date(), confirmNote: null },
    })
    if (session.confirmMsgId) {
      void editTelegramMessage(
        u.chatId,
        session.confirmMsgId,
        sessionCardHtml(session, session.student.name) + '\n\n<b>✅ شاگرد این وقت را تایید کرد.</b>'
      )
    }
    await sendTelegramHtml(u.chatId, 'ثبت شد ✅ تا کلاسِ ' + when.split(' ').slice(0, 3).join(' ') + ' منتظرت هستیم. ¡Hasta pronto! 🌻', { keyboard: mainKeyboard() })
    void notifyTeacher(
      `✅ <b>${escapeTelegramHtml(session.student.name)}</b> کلاس ${when} (${faDigits(session.durationMin)} دقیقه) را تایید کرد.`
    )
    return
  }

  if (action === 'rej') {
    await db.session.update({
      where: { id: session.id },
      data: { confirmStatus: 'rejected', confirmAnswerAt: new Date() },
    })
    if (session.confirmMsgId) {
      void editTelegramMessage(
        u.chatId,
        session.confirmMsgId,
        sessionCardHtml(session, session.student.name) + '\n\n<b>❌ شاگرد اعلام کرد که نمی‌تواند بیاید.</b>'
      )
    }
    await sendTelegramHtml(u.chatId, 'ثبت شد که نمی‌توانی بیایي 🙏\nاگر زمان دیگری مدنظرت است، /clase را بزن و «پیشنهاد زمان دیگر» را انتخاب کن.', { keyboard: mainKeyboard() })
    void notifyTeacher(
      `❌ <b>${escapeTelegramHtml(session.student.name)}</b> نمی‌تواند سر کلاس ${when} بیاید — برای هماهنگی وقت جدید پیامش بده.`
    )
    return
  }

  // پیشنهاد زمان دیگر — منتظر متنِ شاگرد می‌مانیم
  setConversation(u.chatId, 'session_propose', session.id)
  await sendTelegramHtml(
    u.chatId,
    'خب 👌 زمان پیشنهادی‌ات را همین‌جا بنویس.\nمثلاً: «جمعه ساعت ۱۷» یا «سه‌شنبه بعداز ۶»'
  )
}

/** متنِ پیشنهاد زمان شاگرد → ثبت + اطلاع به استاد */
async function handleSessionProposeText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این کلاس دیگر در دفتر استاد نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  const note = u.text.slice(0, 300)
  await db.session.update({
    where: { id: session.id },
    data: { confirmStatus: 'resched', confirmAnswerAt: new Date(), confirmNote: note },
  })
  void notifyTeacher(
    `🔄 <b>${escapeTelegramHtml(session.student.name)}</b> برای کلاس ${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)} پیشنهاد داد:\n«${escapeTelegramHtml(note)}»`
  )
  await sendTelegramHtml(u.chatId, 'ثبت شد ✅ پیشنهادت به استاد رفت — تا هماهنگ کند کمی صبر کن.', { keyboard: mainKeyboard() })
}

// ——— زمانِ هر تکلیف ———

const QUICK_MINUTES = [15, 30, 45, 60, 90, 120]

function labelMinutes(m: number): string {
  if (m === 60) return '۱ ساعت'
  if (m === 120) return '۲ ساعت'
  return `${faDigits(m)} دقیقه`
}

/**
 * ارسال کارت تکلیف در تلگرام: عنوان + چک‌لیست + مهلت + دکمهٔ لینکِ صفحهٔ
 * شاگرد + دکمهٔ «چقدر زمان گذاشتم؟» (پرسشِ جداگانه برای همین تکلیف).
 */
export async function sendTaskToTelegram(taskId: string): Promise<TgActionResult> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: { student: true, items: { orderBy: { order: 'asc' } } },
  })
  if (!task) return { ok: false, errorFa: 'تکلیف پیدا نشد' }
  if (!task.student.telegramChatId) {
    return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده — آیدی عددی‌اش را در پروفایلش وارد کن' }
  }
  const origin = (await getPublicBaseUrl()) || ''
  const link = origin && task.student.token ? `${origin}/?s=${task.student.token}` : null

  const lines = ['<b>📚 تکلیف جدید اسپانیایی</b>', '', `<b>${escapeTelegramHtml(task.title)}</b>`]
  if (task.items.length > 0) {
    lines.push('', ...task.items.map((i, idx) => `${faDigits(idx + 1)}. ${escapeTelegramHtml(i.text)}`))
  }
  if (task.dueDate) {
    lines.push('', `⏰ مهلت تحویل: <b>${escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate))}</b>`)
  }
  const keyboard: TgKeyboardButton[][] = []
  if (link) keyboard.push([{ text: '🌐 باز کردن صفحهٔ تکلیف', url: link }])
  keyboard.push([{ text: '⏱ چقدر زمان گذاشتم؟', callbackData: `ttime:${task.id}` }])

  const r = await sendTelegramHtml(task.student.telegramChatId, lines.join('\n'), { keyboard })
  if (!r.ok) return { ok: false, errorFa: r.errorFa }
  await db.task.update({
    where: { id: task.id },
    data: { tgSentAt: new Date(), sentAt: new Date(), sentVia: 'telegram' },
  })
  await db.taskEdit.create({ data: { taskId: task.id, summary: 'کارت تکلیف در تلگرام ارسال شد' } }).catch(() => {})
  return { ok: true }
}

/**
 * پرسش «چقدر زمان گذاشتی؟» برای یک تکلیفِ مشخص — دکمه‌های سریع + عدد دلخواه.
 * شاگرد همان لحظه یا بعداً (تا ۱۰ دقیقه) عدد را می‌فرستد؛ ثبتِ جداگانه است.
 */
export async function askTaskTime(taskId: string): Promise<TgActionResult> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) return { ok: false, errorFa: 'تکلیف پیدا نشد' }
  if (!task.student.telegramChatId) return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }
  const rows: TgKeyboardButton[][] = [
    QUICK_MINUTES.slice(0, 3).map((m) => ({ text: labelMinutes(m), callbackData: `tmin:${task.id}:${m}` })),
    QUICK_MINUTES.slice(3).map((m) => ({ text: labelMinutes(m), callbackData: `tmin:${task.id}:${m}` })),
    [{ text: '✍️ عدد دیگه‌ای می‌نویسم', callbackData: `tcustom:${task.id}` }],
  ]
  const r = await sendTelegramHtml(
    task.student.telegramChatId,
    `⏱ روی «<b>${escapeTelegramHtml(task.title)}</b>» چقدر زمان گذاشتی؟\n(فقط همین تکلیف — با دکمه یا عدد خودت)`,
    { keyboard: rows }
  )
  if (r.ok) {
    await db.task.update({ where: { id: task.id }, data: { timeAskedAt: new Date() } }).catch(() => {})
  }
  return r.ok ? { ok: true } : { ok: false, errorFa: r.errorFa }
}

/** ثبت زمانِ اعلام‌شدهٔ شاگرد برای یک تکلیف + اطلاع به استاد */
export async function recordTaskTime(taskId: string, minutes: number, via: string): Promise<TgActionResult> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) return { ok: false, errorFa: 'تکلیف پیدا نشد' }
  const m = Math.max(1, Math.min(12 * 60, Math.round(minutes)))
  await db.task.update({
    where: { id: task.id },
    data: { timeSpentMin: m, timeReportedAt: new Date() },
  })
  await db.taskEdit
    .create({ data: { taskId: task.id, summary: `شاگرد ${faDigits(m)} دقیقه روی این تکلیف زمان گذاشت (${via})` } })
    .catch(() => {})
  void notifyTeacher(
    `⏱ <b>${escapeTelegramHtml(task.student.name)}</b> روی «${escapeTelegramHtml(task.title)}» <b>${faDigits(m)} دقیقه</b> زمان گذاشت.`
  )
  return { ok: true }
}

/** پاسخ به دکمه‌های پرسش زمان (ttime / tmin / tcustom) */
async function handleTaskTimeCallback(u: TelegramUpdate, kind: 'time' | 'min' | 'custom', payload: string): Promise<void> {
  if (kind === 'time') {
    await askTaskTime(payload)
    return
  }
  if (kind === 'custom') {
    const task = await db.task.findUnique({ where: { id: payload } })
    if (!task) {
      await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
      return
    }
    setConversation(u.chatId, 'task_time', task.id)
    await sendTelegramHtml(u.chatId, 'چند دقیقه؟ فقط عدد را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
    return
  }
  // tmin:<taskId>:<minutes>
  const sep = payload.lastIndexOf(':')
  const taskId = payload.slice(0, sep)
  const minutes = parseInt(payload.slice(sep + 1), 10)
  if (!taskId || isNaN(minutes)) return
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  await recordTaskTime(taskId, minutes, 'دکمهٔ سریع')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> روی «${escapeTelegramHtml(task.title)}» — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/** متنِ عددیِ شاگرد در پاسخ به پرسش زمان */
async function handleTaskTimeText(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  const minutes = parseMinutesInput(u.text)
  if (!minutes) {
    setConversation(u.chatId, 'task_time', taskId) // هنوز منتظر عدد هستیم
    await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 فقط عدد دقیقه را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
    return
  }
  await recordTaskTime(taskId, minutes, 'پیام متنی')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> روی «${escapeTelegramHtml(task.title)}» — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/** «۴۵»، «۹۰ دقیقه»، «۱.۵ ساعت»، «2h» → عدد دقیقه (null = نامفهوم) */
export function parseMinutesInput(raw: string): number | null {
  const text = String(raw)
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/،/g, '.')
  let total = 0
  let found = false
  const hours = /(\d+(?:\.\d+)?)\s*(ساعت|ساعته|ساعت\s*و\s*نیم|h\b|hr\b|hour\b)/i.exec(text)
  if (hours) {
    total += Math.round(parseFloat(hours[1]) * 60)
    found = true
  }
  const mins = /(\d+(?:\.\d+)?)\s*(دقیقه|دقیقه‌ای|min\b|m\b)/i.exec(text)
  if (mins) {
    total += Math.round(parseFloat(mins[1]))
    found = true
  }
  if (found) return total > 0 ? total : null
  const plain = /^(\d{1,3})\s*$/.exec(text.trim())
  if (plain) return parseInt(plain[1], 10)
  // «ساعت و نیم» بدون عدد
  if (/ساعت\s*و\s*نیم/.test(text)) return 90
  if (/نیم\s*ساعت/.test(text)) return 30
  return null
}

// ——— گفتگوهای باز (منتظر پاسخ متنی شاگرد) ———

interface TgConversation {
  kind: 'task_time' | 'session_propose'
  refId: string
  at: number
}
const conversations = new Map<string, TgConversation>()
const CONVERSATION_TTL_MS = 10 * 60_000

function setConversation(chatId: string, kind: TgConversation['kind'], refId: string): void {
  conversations.set(chatId, { kind, refId, at: Date.now() })
  if (conversations.size > 200) {
    const cutoff = Date.now() - CONVERSATION_TTL_MS
    for (const [k, v] of conversations) {
      if (v.at < cutoff) conversations.delete(k)
    }
  }
}

function takeConversation(chatId: string): TgConversation | null {
  const c = conversations.get(chatId)
  if (!c) return null
  conversations.delete(chatId)
  if (Date.now() - c.at > CONVERSATION_TTL_MS) return null
  return c
}

// ——— دستور /clase — کلاس بعدی + تایید ———

async function handleClaseCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await sendTelegramHtml(
      u.chatId,
      [
        'برای دیدن کلاس‌هایت اول باید وصل شوی 🌻',
        'از صفحهٔ شخصی‌ات (لینکی که استاد فرستاده) دکمهٔ «فعال‌کردن اعلانهای تلگرام» را بزن.',
        '',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n'),
      { keyboard: mainKeyboard() }
    )
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  for (const kid of kids) {
    const next = await db.session.findFirst({
      where: { studentId: kid.id, date: { gte: new Date() }, status: { not: 'canceled' } },
      orderBy: { date: 'asc' },
    })
    if (!next) {
      await sendTelegramHtml(
        u.chatId,
        `<b>📅 کلاس بعدیِ ${escapeTelegramHtml(kid.name)}</b>\nهنوز ثبت نشده — به‌محض ثبت، همین‌جا خبرت می‌کنم.`,
        { keyboard: mainKeyboard() }
      )
      continue
    }
    const statusLine =
      next.confirmStatus === 'confirmed'
        ? '\n✅ این وقت را تایید کرده‌ای'
        : next.confirmStatus === 'pending'
          ? '\n⏳ منتظر تاییدِ تو هستم — دکمهٔ پایین را بزن'
          : next.confirmStatus === 'resched'
            ? `\n🔄 پیشنهادت ثبت شد: «${escapeTelegramHtml(next.confirmNote || '')}»`
            : next.confirmStatus === 'rejected'
              ? '\n❌ گفته‌ای نمی‌توانی بیایی'
              : ''
    const keyboard = next.confirmStatus === 'pending' ? sessionConfirmKeyboard(next.id) : mainKeyboard()
    await sendTelegramHtml(
      u.chatId,
      [
        `<b>📅 کلاس بعدیِ ${escapeTelegramHtml(kid.name)}</b>`,
        `زمان: <b>${escapeTelegramHtml(formatJalaliWithWeekday(next.date))} — ساعت ${hhmm(next.date)}</b>`,
        `مدت: ${faDigits(next.durationMin)} دقیقه`,
        `موضوع: ${escapeTelegramHtml(next.topics)}`,
        statusLine,
      ]
        .filter((x) => x !== undefined && x !== '')
        .join('\n'),
      { keyboard }
    )
  }
}

// ——— Poll سریع: پاسخ تقریباً آنی بدون وب‌هوک ———

let fastPollTimer: ReturnType<typeof setInterval> | null = null
let fastPollBusy = false

/**
 * حلقهٔ Poll سبک: هر ۵ ثانیه یک getUpdatesِ بلند (۲۰ ثانیه) باز نگه می‌دارد —
 * یعنی پیام شاگرد معمولاً زیر چند ثانیه پردازش می‌شود، بدون وب‌هوک.
 * فقط وقتی توکن هست و وب‌هوک فعال نیست می‌چرخد؛ خطاها بی‌صدا رد می‌شوند.
 */
export function startTelegramFastPoll(): void {
  if (fastPollTimer) return
  fastPollTimer = setInterval(() => {
    void fastPollTick()
  }, 5_000)
}

async function fastPollTick(): Promise<void> {
  if (fastPollBusy) return
  const t = await getTelegram()
  if (!pollAllowed(t)) return
  fastPollBusy = true
  try {
    const updates = await fetchUpdatesLongPoll()
    for (const u of updates) {
      try {
        await processUpdate(u)
      } catch (e) {
        console.error('[telegram] fast poll process failed', e)
      }
    }
  } catch {
    /* بی‌صدا — تلگرام یا اینترنت لحظه‌ای قطع است */
  } finally {
    fastPollBusy = false
  }
}

async function fetchUpdatesLongPoll(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t || !pollAllowed(t)) return []
  const r = await tg<{ update_id: number; message?: unknown; callback_query?: unknown }[]>(
    'getUpdates',
    {
      timeout: 20,
      offset: (t.offset ?? 0) + 1,
      allowed_updates: ['message', 'callback_query'],
      limit: 50,
    },
    { timeoutMs: 25_000 }
  )
  if (!r.ok) return []
  const updates = r.result.map(parseTelegramUpdate).filter((x): x is TelegramUpdate => x !== null)
  if (r.result.length > 0) {
    const maxId = Math.max(...r.result.map((u) => u.update_id))
    await saveTelegram({ offset: maxId })
  }
  return updates
}
