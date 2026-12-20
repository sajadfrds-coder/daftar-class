import { db } from '@/lib/db'
import { getSetting, setSetting, getTeacherName, getPublicBaseUrl } from '@/lib/settings'
import { formatJalali, formatJalaliWithWeekday, faDigits, getJalaliParts, jalaliToDate, JALALI_MONTHS, getWeekdayName } from '@/lib/jalali'
import { tehranMidnight, tehranParts, tehranDayKey } from './tz'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import {
  bumpApiCall,
  bumpFailed,
  bumpSent,
  enqueueOutbox,
  logBotEvent,
  getBotFeatures,
  verifyBotPin,
  getBotPinHash,
  type BotFeatures,
} from './bot-stats'
import { teacherNotifOn, studentNotifOn, type TeacherNotifKey } from './notif-prefs'
// دور ۳۵ — چت v2: تاریخچهٔ ماندگار گفتگو، اینباکس استاد و رسید خواندن
import {
  recordChatMessage, markStudentThreadRead, teacherUnreadCount, inboxPreview,
  stampChatMsgTgId, findStudentMsgByTeacherTgId, findTeacherMsgByStudentTgId,
} from './chat-store'
// دور ۳۵ — جواب‌های آمادهٔ مشترک (تست هم از همین یک منبع می‌خواند)
import { QUICK_REPLIES, quickReplyRows } from './chat-store-quickreplies'

/** دور ۳۶ — پلِ update_id ↔ ChatMessage.id: پیام شاگرد ثبت شد و فورواردش
 *  به استاد رسید؛ message_id همان فوروارد روی ردیف مهر می‌خورد تا ریپلایِ
 *  بومیِ بعدی استاد به همین ردیف وصل شود. */
const pendingStamp = new Map<number, string>()
// دور ۳۷ — نشت کند: فقط ۲۰۰ آپدیت آخر نگه داشته می‌شود (فوروارد معمولاً
// در همان ثانیه سر می‌رسد؛ قدیمی‌ها بی‌مصرف‌اند)
const PENDING_STAMP_MAX = 200

// ————————————————————————————————————————————————
//  هستهٔ ربات تلگرام «دفتر کلاس» — نسخهٔ ۳
//
//  لایه‌ها (از پایین به بالا):
//   ۱. tg()          — فراخوان یکپارچهٔ Bot API (تایم‌اوت، نرمال‌سازی خطا، لاگ امن)
//   ۲. ارسال پیام    — HTML امن، تقسیم پیام بلند، ضد-فلود سراسری، «یک تلاش دوباره»،
//                        ویرایش پیام (editMessageText) و توستِ callback
//   ۳. پردازش آپدیت — processUpdate() مشترک بین Poll و Webhook
//        • گیتِ لیست‌سفید — ربات فقط برای شاگردها/والدینِ ثبت‌شدهٔ کلاس فعال است؛
//          غریبه فقط آیدی عددی خودش را می‌گیرد تا برای استاد بفرستد (/myid همیشه باز)
//        • /start و /link با کد اتصال → شاگرد / والد / خانواده
//        • فاز بازنویسی پنل‌ها: منوی دستورها حذف شد — فقط /start ثبت می‌شود و
//          همهٔ کارها (شاگرد و استاد) از پنل‌های دکمه‌ای می‌گذرند؛ ناوبری همیشه
//          همان پیام را ویرایش می‌کند (deliverPanel) و پنل روی پنل نمی‌نشیند.
//          دستورهای قدیمی به‌عنوان نام‌های مخفی کار می‌کنند تا عادت نشکند.
//        • /myid   → آیدی عددی (لمس‌پذیر برای کپی)
//        • /tareas → تکالیف بازِ شاگرد/فرزندان (داخل خود تلگرام!)
//        • /clase  → کلاس بعدی + دکمه‌های تایید وقت
//        • /help   → راهنما با دکمه‌های شیشه‌ای
//        • پیام آزادِ وصل‌شده → فوروارد به استاد
//        • callback_query: دستورها + تایید وقت کلاس (scon/srej/sprop)
//                        + زمانِ هر تکلیف (ttime/tmin/tcustom)
//   ۴. Poll          — fetchUpdates + syncStudentChats + حلقهٔ سریعِ ۵ ثانیه‌ای
//                        (getUpdates بلند ۲۰ثانیه‌ای — پاسخ تقریباً آنی)
//   ۵. Webhook       — ثبت/حذف/وضعیت + پردازش آنی (روت رله/وب‌هوک در telegram-ha)
//   ۶. دفترچهٔ آیدی‌ها — seenChats: هر که به ربات پیام بدهد آیدی‌اش ثبت می‌شود
//   ۷. جریان‌های تعاملی (نسخهٔ ۳ — انتهای فایل):
//        • sendSessionConfirmation — کارت تایید وقت کلاس → ثبت در پروفایل شاگرد
//        • sendTaskToTelegram — کارت تکلیف با لینک + پرسش زمانِ هر تکلیف
//        • recordTaskTime / askTaskTime / parseMinutesInput
// ————————————————————————————————————————————————

// آدرس عمومیِ نمونهٔ اصلی (سندباکس/پیش‌نمایش) — مقصد رلهٔ آپدیت‌ها از نسخهٔ ابری
export const DEFAULT_RELAY_URL = 'https://preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai'

// ————————————————————————————————————————————————
//  دور ۵۴ — مالکِ همیشگی ربات (کد-قفل)
//  آیدی عددی تلگرام استاد اصلی و مالک کلاس، در سورس قفل شده است تا
//  هیچ عاملی (بازیابی/بذرِ تازهٔ DB، حذف تنظیمات، claim کسی دیگر) نتواند
//  شناسایی او را بردارد. getTelegram این گفتگو را همیشه «گفتگوی استاد»
//  برمی‌گرداند؛ گیت‌های نقش هم مستقیم مالک را می‌شناسند.
// ————————————————————————————————————————————————
export const OWNER_TELEGRAM_CHAT_ID = '6021582622'

/** این گفتگو خودِ مالک است؟ (بررسی بدون نیاز به DB — برای همهٔ گیت‌ها) */
export function isOwnerChat(chatId?: string | null): boolean {
  return Boolean(chatId && String(chatId).trim() === OWNER_TELEGRAM_CHAT_ID)
}

export interface TelegramSettings {
  botToken: string
  /** شناسهٔ گفتگوی استاد برای اعلان تحویلها */
  teacherChatId: string | null
  /**
   * دور ۵۳ — کد شناسایی استاد (t-XXXX): استاد از پنل می‌گیرد و برای ربات می‌فرستد
   * (/start t-XXXX یا خودِ متن t-XXXX)؛ ربات همان گفتگو را به‌عنوان «استاد خودش»
   * قفل می‌کند. جایگزین بی‌دردسرِ «شناسهٔ عددی دستی» است و از بیرون قابل حدس نیست.
   */
  teacherClaimCode?: string | null
  /** چنل/گروه عمومی برای اعلان‌های عمومی (اختیاری) */
  channelChatId: string | null
  /** کانال لاگ (نسخهٔ ۱۲) — همهٔ پیام‌های کاربران به این کانال فوروارد می‌شود؛ حتی یک نقطه */
  logChannelId?: string | null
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
  /** آدرس نمونهٔ اصلی برای رلهٔ آپدیت‌ها (نسخهٔ ابری پیام‌ها را همین‌جا می‌فرستد) */
  relayUrl?: string | null
  /** دور ۲۲ (P1-5): کلید اختصاصی رمزنگاری توکن — مستقل از webhookSecret */
  encKey?: string
}

// ————————————————————————————————————————————————
//  رمزگذاری توکن (۹۶): توکن هرگز خام در دیتابیس ذخیره نمی‌شود.
//  AES-256-GCM با کلیدِ env TELEGRAM_ENC_KEY (یا کلید پیش‌فرض برنامه).
//  مقدار رمزشده با پیشوند «enc:v1:» مشخص می‌شود؛ مقادیر قدیمی شفاف‌اند
//  و با اولین ذخیرهٔ بعدی رمز می‌شوند.
// ————————————————————————————————————————————————
const ENC_PREFIX = 'enc:v1:'

/** دور ۲۱ — کلید رمزنگاری: env TELEGRAM_ENC_KEY، وگرنه از webhookSecret
 *  (رازِ امنِ DB) مشتق می‌شود. دیگر به کلید ثابتِ سورس برنمی‌گردیم.
 * مقدار قدیمیِ رمزشده با کلید قدیمی همچنان خوانده می‌شود (legacy) و
 * با اولین ذخیرهٔ بعدی با کلید جدید بازرمز می‌شود. */
/** دور ۲۲ — کلید رمزنگاری اختصاصی و مستقل (P1-5):
 *  ۱) env TELEGRAM_ENC_KEY (راز محیط اجرا)
 *  ۲) وگرنه کلید ۲۵۶بیتیِ خودکار که در تنظیمات DB (telegram.encKey) ساخته و ذخیره می‌شود
 * کلید ثابتِ سورس (LEGACY_ENC_SECRET) فقط برای «رمزگشایی» مقادیر قدیمی به کار می‌رود و
 * با اولین خوانشِ موفق، مقدار با کلید جدید بازرمز و ذخیره می‌شود (مهاجرت خودکار).
 * webhookSecret دیگر هیچ‌وقت برای مشتق‌سازی کلید رمزنگاری استفاده نمی‌شود — فقط امضای وب‌هوک/رله است. */
const LEGACY_ENC_SECRET = 'daftar-kelas-bot-enc-default-v1'
let encSecretCache: string | null = null
// نسخهٔ ۳۲ — کشِ رمزگشایی توکن (نشانِ مصرفی: stored → value)
let tokenDecryptCache: { stored: string; value: string } | null = null

async function refreshEncSecret(): Promise<void> {
  if (process.env.TELEGRAM_ENC_KEY) {
    encSecretCache = process.env.TELEGRAM_ENC_KEY
    return
  }
  if (encSecretCache) return
  // نوشتن مستقیم با getSetting/setSetting — نه saveTelegram — تا بازگشت بی‌نهایت
  // (saveTelegram→getTelegram→refreshEncSecret) رخ ندهد
  const raw = await getSetting<Partial<TelegramSettings>>('telegram')
  if (raw?.encKey) {
    encSecretCache = raw.encKey
    return
  }
  // کلید اختصاصی ۲۵۶ بیتی بساز و در DB نگه‌دار (مقاوم به ری‌استارت)
  const key = randomBytes(32).toString('hex')
  await setSetting('telegram', { ...(raw ?? {}), encKey: key })
  encSecretCache = key
}

/** نسخهٔ ۳۲ — کلید رمزنگاری اختصاصی نمونه (env یا telegram.encKey) برای ماژول‌های دیگر
 * (مثل student-drive) — دیگر هیچ ماژولی به کلید ثابت سورس برنمی‌گردد.
 * دور ۴۱ (P1-5 کامل): اگر کلید آماده نشد، خطا می‌دهیم؛ رمزگذاریِ تازه
 * هرگز با کلید ثابتِ سورس انجام نمی‌شود — LEGACY فقط برای رمزگشاییِ تاریخچه است. */
export async function getTelegramEncKey(): Promise<string> {
  await refreshEncSecret()
  if (!encSecretCache) throw new Error('[telegram] کلید رمزنگاری آماده نیست — env TELEGRAM_ENC_KEY یا تنظیمات DB')
  return encSecretCache
}

function encryptionKey(): Buffer {
  const secret = encSecretCache || process.env.TELEGRAM_ENC_KEY
  if (!secret) throw new Error('[telegram] کلید رمزنگاری آماده نیست — refreshEncSecret باید قبلاً اجرا شده باشد')
  return createHash('sha256').update(`bot:${secret}`).digest()
}

function decryptWithSecret(stored: string, secret: string): string | null {
  // ادغام دور ۴۱ — مقادیر تاریخی با دو مشتقِ کلید رمز شده‌اند:
  //   ۱) sha256(`bot:${secret}`) — مشتقِ فعلی
  //   ۲) sha256(secret) خام — سبکِ دورهای ۳۲–۴۰ (مهاجرت خودکار با اولین خواندن)
  for (const keybuf of [
    createHash('sha256').update(`bot:${secret}`).digest(),
    createHash('sha256').update(secret).digest(),
  ]) {
    try {
      const [ivS, tagS, dataS] = stored.slice(ENC_PREFIX.length).split('.')
      const decipher = createDecipheriv('aes-256-gcm', keybuf, Buffer.from(ivS, 'base64url'))
      decipher.setAuthTag(Buffer.from(tagS, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(dataS, 'base64url')), decipher.final()]).toString('utf8')
    } catch {
      /* مشتق بعدی */
    }
  }
  return null
}

function encryptToken(token: string): string {
  // دور ۲۱ — شکست رمزگذاری عملیات ذخیره را متوقف می‌کند (توکن خام نمی‌رود در DB)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const enc = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ENC_PREFIX + [iv, tag, enc].map((b) => b.toString('base64url')).join('.')
}

/**
 * رمزگشایی با کلید اصلی؛ اگر باز نشد، کلیدهای قدیمی (webhookSecret-مشقّق و LEGACY) —
 * فقط برای خواندن مقادیر تاریخی — امتحان می‌شوند (مهاجرت خودکار در getTelegram).
 */
function decryptTokenWithInfo(stored: string, fallbackSecrets: string[]): { value: string; legacy: boolean } {
  if (!stored.startsWith(ENC_PREFIX)) return { value: stored, legacy: false }
  const primary = encSecretCache || process.env.TELEGRAM_ENC_KEY
  const candidates: Array<{ secret: string; legacy: boolean }> = []
  if (primary) candidates.push({ secret: primary, legacy: false })
  for (const f of fallbackSecrets) if (f) candidates.push({ secret: f, legacy: true })
  candidates.push({ secret: LEGACY_ENC_SECRET, legacy: true })
  for (const c of candidates) {
    const v = decryptWithSecret(stored, c.secret)
    if (v !== null) return { value: v, legacy: c.legacy }
  }
  return { value: '', legacy: false }
}

export async function getTelegram(): Promise<TelegramSettings | null> {
  await refreshEncSecret()
  const t = await getSetting<TelegramSettings>('telegram')
  if (!t) return t
  // دور ۵۴ — مالکِ همیشگی: مقدار کد-قفل همیشه بر مقدار DB مقدم است تا ربات
  // «همیشه» مالک را بشناسد — حتی اگر ردیف تلگرام بازسازی/بازبذر شود یا کد
  // شناسایی کس دیگری claim شده باشد. مقدار DB فقط وقتی معتبر است که خودش مالک باشد.
  const effectiveTeacherChatId = isOwnerChat(t.teacherChatId) ? t.teacherChatId : OWNER_TELEGRAM_CHAT_ID
  // توکن رمزگشایی شود (مقادیر قدیمی شفاف بی‌ضرر رد می‌شوند)
  if (t.botToken) {
    // نسخهٔ ۳۲ — کشِ رمزگشایی توکن: کلید = رشتهٔ رمزشدهٔ ذخیره‌شده. تغییر توکن
    // خودکار کش را بی‌اعتبار می‌کند. هر پیام ربات از این مسیر می‌گذرد و رمزگشایی
    // AES-GCM دیگر در هر getUpdates/sendMessage تکرار نمی‌شود.
    if (tokenDecryptCache && tokenDecryptCache.stored === t.botToken) {
      return { ...t, teacherChatId: effectiveTeacherChatId, botToken: tokenDecryptCache.value, relayUrl: t.relayUrl ?? null }
    }
    const info = decryptTokenWithInfo(t.botToken, t.webhookSecret ? [t.webhookSecret] : [])
    if (info.value) tokenDecryptCache = { stored: t.botToken, value: info.value }
    // مهاجرت خودکار (دور ۲۲): مقدار قدیمی که با کلید غیر-اصلی خوانده شد،
    // با کلید اختصاصی جدید بازرمز و ذخیره می‌شود
    if (info.legacy && info.value && (encSecretCache || process.env.TELEGRAM_ENC_KEY)) {
      void saveTelegram({ botToken: info.value }).catch(() => {})
    }
    // دور ۲۹ — زنگ توکنِ شکسته (شاهد ۲۰۲۶-۱۲-۱۲→۱۵): ردیف تلگرام پس از
    // حادثهٔ خرابی/بازیابی DB جفتِ ناسازگارِ «توکن رمزشده + encKey» شد؛
    // هیچ کلیدی بازش نمی‌کرد، getTelegram بی‌سروصدا token خالی برمی‌گرداند و
    // ربات ۳ روز خاموش بود بی‌آنکه هیچ لاگ/رخدادی بدهد (حتی پینگِ سرور سالم بود).
    if (!info.value && String(t.botToken).startsWith(ENC_PREFIX)) {
      const gBroken = globalThis as unknown as { __dkBrokenTokenReported?: boolean }
      if (!gBroken.__dkBrokenTokenReported) {
        gBroken.__dkBrokenTokenReported = true
        console.error('[telegram] توکن ذخیره‌شدهٔ ربات با هیچ کلیدی رمزگشایی نمی‌شود — ربات خاموش است. از پنل، توکن را دوباره ذخیره کن.')
        void logBotEvent({
          kind: 'error',
          title: 'توکن ربات قابل رمزگشایی نیست — ربات خاموش است',
          detail: 'مقدار رمزشدهٔ توکن با encKey/webhookSecret/کلید قدیمی باز نمی‌شود (اختلاط رکورد پس از بازیابی DB). ربات نه Poll می‌کند نه ارسال. از تنظیمات تلگرام، توکن را دوباره ذخیره کنید تا با کلید فعلی بازرمز شود.',
        })
      }
    }
    // آدرس رله همیشه مقدار مؤثر داشته باشد (پیش‌فرض = آدرس پیش‌نمایش این سندباکس)
    return { ...t, teacherChatId: effectiveTeacherChatId, botToken: info.value, relayUrl: t.relayUrl ?? null }
  }
  return { ...t, teacherChatId: effectiveTeacherChatId, relayUrl: t.relayUrl ?? null }
}

/*
 * ذخیرهٔ تنظیمات ربات «نوبتی» است (نسخهٔ ۲۷):
 *  ذخیره الگوی خواندن-و-نوشتنِ کل شیء است و حلقهٔ Poll هر چند ثانیه
 *  «آفست» را می‌نویسد، همزمان استاد ممکن است از پنل توکن/آیدی ذخیره کند.
 *  بدون نوبت‌بندی، نوشتهٔ دومی نوشتهٔ اولی را با نسخهٔ کهنه از بین می‌برد
 *  (مثلاً توکن تازه با آفستِ قدیمی بازنویسی می‌شد). زنجیرهٔ نوبتی یعنی
 *  هر ذخیره همیشه آخرین وضعیت را می‌خواند و هیچ‌کس کسی را له نمی‌کند.
 */
let telegramSaveChain: Promise<unknown> = Promise.resolve()

async function doSaveTelegram(t: Partial<TelegramSettings>): Promise<TelegramSettings> {
  const prev = (await getTelegram()) || {
    botToken: '',
    teacherChatId: null,
    channelChatId: null,
    logChannelId: null,
    notifySubmissions: true,
    notifyChecks: true,
  }
  const next: TelegramSettings = {
    botToken: t.botToken !== undefined ? String(t.botToken).trim() : prev.botToken,
    // دور ۵۳ — «?? null»ها: ردیفِ تلگرام در DB در طول زمان کلیدهایش ناپدید
    // شده بود (getTelegram مقدار غایب را undefined برمی‌گرداند و ذخیرهٔ بعدی
    // همان undefined را در JSON می‌انداخت)؛ حالا کلیدها همیشه در JSON می‌مانند.
    teacherChatId: t.teacherChatId !== undefined ? (t.teacherChatId === null ? null : String(t.teacherChatId)) : prev.teacherChatId ?? null,
    // دور ۵۳ — کد شناسایی استاد فقط از پنل مالک می‌آید؛ ربات خودش آن را تغییر نمی‌دهد
    teacherClaimCode: t.teacherClaimCode !== undefined
      ? (t.teacherClaimCode ? String(t.teacherClaimCode).trim().toUpperCase() : null)
      : prev.teacherClaimCode ?? null,
    channelChatId: t.channelChatId !== undefined ? (t.channelChatId === null ? null : String(t.channelChatId)) : prev.channelChatId ?? null,
    logChannelId: t.logChannelId !== undefined
      ? (t.logChannelId === null || t.logChannelId === '' ? null : String(t.logChannelId).trim())
      : prev.logChannelId ?? null,
    notifySubmissions: t.notifySubmissions !== undefined ? Boolean(t.notifySubmissions) : prev.notifySubmissions ?? true,
    notifyChecks: t.notifyChecks !== undefined ? Boolean(t.notifyChecks) : prev.notifyChecks ?? true,
    offset: t.offset !== undefined ? t.offset : prev.offset ?? 0,
    webhookSecret: t.webhookSecret !== undefined ? t.webhookSecret : prev.webhookSecret,
    // تغییر توکن یعنی رباتِ دیگری — تنظیمات وب‌هوک قبلی بی‌اعتبار است
    webhookUrl: t.botToken !== undefined ? null : (t.webhookUrl !== undefined ? t.webhookUrl : prev.webhookUrl ?? null),
    pollEnabled: t.pollEnabled !== undefined ? Boolean(t.pollEnabled) : prev.pollEnabled ?? true,
    relayUrl: t.relayUrl !== undefined
      ? (t.relayUrl === null ? null : String(t.relayUrl).trim() || null)
      : prev.relayUrl ?? null,
    encKey: t.encKey !== undefined ? t.encKey : prev.encKey,
  }
  // توکن قبل از ذخیره رمز می‌شود (۹۶) — خاموان‌خوانده در DB نمی‌ماند
  const stored: TelegramSettings = { ...next, botToken: next.botToken ? encryptToken(next.botToken) : next.botToken }
  // دور ۵۳ — سازگاری پیش‌رو: کلیدهایی که «نسخهٔ جدیدترِ کد» نوشته و این نسخه
  // نمی‌شناسد، حفظ می‌شوند (نه اینکه ذخیرهٔ هر نسخه، فیلدهای ناشناخته را پاک کند).
  // شاهد: پروسه‌های زامبیِ نسخهٔ قدیم، کد شناسایی استاد را چند دقیقه بعد از
  // ساختش از DB پاک می‌کردند.
  try {
    const raw = await getSetting<Record<string, unknown>>('telegram')
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        if (k !== 'botToken' && !(k in stored)) {
          ;(stored as unknown as Record<string, unknown>)[k] = raw[k]
        }
      }
    }
  } catch { /* extras اختیاری است */ }
  await setSetting('telegram', stored)
  invalidateBotUsernameCache()
  if (t.botToken !== undefined) invalidateProcessedUpdates()
  return next
}

/** ذخیرهٔ نوبتی — فراخوان‌ها به‌ترتیب اجرا می‌شوند تا هم‌زمانی چیزی را از بین نبرد */
export function saveTelegram(t: Partial<TelegramSettings>): Promise<TelegramSettings> {
  const run = telegramSaveChain.then(
    () => doSaveTelegram(t),
    () => doSaveTelegram(t)
  )
  telegramSaveChain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

// ————————————————————————————————————————————————
//  دور ۵۳ — کد شناسایی استاد (t-XXXX)
//  الفبای بدون حروف گیج‌کننده (بدون 0/O و 1/I)؛ ۶ نویسه = ۲.۱ میلیارد ترکیب.
//  کد از پنل ساخته/چرخانده می‌شود؛ ربات با دیدن همان کد، فرستنده را
//  «استاد خودش» می‌شناسد و گفتگو را قفل می‌کند.
// ————————————————————————————————————————————————
const CLAIM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function genClaimCode(): string {
  const bytes = randomBytes(6)
  let out = ''
  for (let i = 0; i < 6; i++) out += CLAIM_ALPHABET[bytes[i] % CLAIM_ALPHABET.length]
  return out
}

/**
 * کد شناسایی استاد را برمی‌گرداند؛ اگر نبود می‌سازد.
 * rotate=true یعنی کد تازه بساز (دکمهٔ «کد جدید» در پنل) — کد قبلی بی‌اعتبار می‌شود.
 */
export async function ensureTeacherClaimCode(opts?: { rotate?: boolean }): Promise<string> {
  const t = await getTelegram()
  if (!opts?.rotate && t?.teacherClaimCode && /^[A-Z0-9]{6}$/.test(t.teacherClaimCode)) {
    return t.teacherClaimCode
  }
  const code = genClaimCode()
  await saveTelegram({ teacherClaimCode: code })
  return code
}

// ——— لایهٔ ۱: فراخوان یکپارچهٔ Bot API ———

export interface TgSuccess<T> { ok: true; result: T }
export interface TgFailure { ok: false; description: string; retryAfter?: number }
export type TgResponse<T> = TgSuccess<T> | TgFailure

const TG_TIMEOUT_MS = 10_000

// ————————————————————————————————————————————————
//  دور ۲۹ — ردیابی کوریِ ربات (شبکه) + تخلیهٔ خودکار صف پس از بازیابی
//
//  شاهد ۲۰۲۶-۱۲-۱۵: پروسهٔ next dev (نود) خودکار روی پورت ۳۰۰۰ بالا آمد؛
//  fetch نود به api.telegram.org TypeError می‌خورد ولی چون fastPollTick و
//  tg() خطاهای شبکه را بی‌صدا برمی‌گرداندند، کوریِ ربات در هیچ لاگ/پنلی
//  دیده نمی‌شد — فقط پیام‌ها بی‌پاسخ در صف جمع می‌شدند. اکنون همهٔ
//  فراخوان‌های Bot API از همین نقطه شمرده می‌شوند:
//   • ۳ شکست پیوستهٔ شبکه = یک خطای لاگ + یک رخداد «بات کور است» در پنل
//     سلامت (فقط یک‌بار در هر دورهٔ کوری، نه هر تیک)
//   • اولین فراخوان موفق پس از کوری = رخداد «برگشت» + بلافاصله تخلیهٔ صف
//     معلق (قرار نیست ۵ دقیقهٔ بعدِ بازیابی، پیام‌های کهنه بمانند)
//   • خطاهای سطح API (۴۰۹/فلود/توکن/چت‌مرده) کوری حساب نمی‌شوند
// ————————————————————————————————————————————————

const NET_ERR_PREFIX = 'اتصال به تلگرام برقرار نشد'
const NET_BLIND_REPORT_THRESHOLD = 3

// دور ۲۹ — state روی globalThis (الگوی خود پروژه: gSched/globalForPrisma):
// در بیلدِ standalone، routeها و instrumentation نمونه‌های جدا از ماژول
// می‌گیرند؛ شمارندهٔ سطح-ماژول فقط در instanceِ instrumentation به‌روز می‌شد و
// /api/ping و /api/telegram/health همیشه مقدار صفرِ instance خودشان را
// می‌دیدند (شاهد: lastOkAt پس از دقیقه‌ها poll سالم همچنان null).
const gNetHealth = globalThis as unknown as {
  __dkNetHealth?: { failStreak: number; blindSince: number; blindReported: boolean; lastOkAt: number }
}
function netState(): { failStreak: number; blindSince: number; blindReported: boolean; lastOkAt: number } {
  gNetHealth.__dkNetHealth ??= { failStreak: 0, blindSince: 0, blindReported: false, lastOkAt: 0 }
  return gNetHealth.__dkNetHealth
}

function isNetworkErrorDesc(desc?: string): boolean {
  return String(desc || '').startsWith(NET_ERR_PREFIX)
}

function noteNetworkOutcome(ok: boolean, desc?: string): void {
  const s = netState()
  if (ok) {
    const wasBlind = s.failStreak >= NET_BLIND_REPORT_THRESHOLD
    const blindSec = s.blindSince ? Math.round((Date.now() - s.blindSince) / 1000) : 0
    s.failStreak = 0
    s.blindSince = 0
    s.blindReported = false
    s.lastOkAt = Date.now()
    if (wasBlind) {
      console.warn(`[telegram] اتصال به تلگرام برگشت (پس از ~${blindSec} ثانیه) — صف پیام‌های معلق تخلیه می‌شود`)
      void logBotEvent({
        kind: 'ha',
        title: 'بات دوباره به تلگرام می‌رسد',
        detail: `اتصال پس از ~${blindSec} ثانیه قطع بود؛ پیام‌های صفِ معلق همین حالا ارسال می‌شوند.`,
      })
      // تخلیهٔ فوری — نه صبر تا تیک بعدیِ ۵ دقیقه‌ایِ شاغل‌های سریع
      void retryOutbox().catch(() => {})
    }
    return
  }
  if (!isNetworkErrorDesc(desc)) return // خطای سطح API — کوری نیست
  s.failStreak += 1
  if (!s.blindSince) s.blindSince = Date.now()
  if (s.failStreak === NET_BLIND_REPORT_THRESHOLD && !s.blindReported) {
    s.blindReported = true
    console.error(`[telegram] بات به تلگرام نمی‌رسد (${desc}) — پیام‌ها تا بازگشت اتصال در صف می‌مانند`)
    void logBotEvent({
      kind: 'error',
      title: 'بات به تلگرام نمی‌رسد — پیام‌ها در صف می‌مانند',
      detail: `فراخوان‌های Bot API خطای شبکه می‌خورند (${desc}). پیام‌های جدید در صف تحویل مجدد جمع می‌شوند و پس از بازگشت اتصال خودکار ارسال می‌شوند.`,
    })
  }
}

/** سلامت اتصالِ ربات به تلگرام — برای پنل سلامت ربات و /api/ping (دور ۲۹) */
export function pollHealthInfo(): { failStreak: number; blindForMs: number | null; lastOkAt: number | null } {
  const s = netState()
  return {
    failStreak: s.failStreak,
    blindForMs: s.failStreak > 0 && s.blindSince ? Date.now() - s.blindSince : null,
    lastOkAt: s.lastOkAt || null,
  }
}

/** دور ۱: متدهایی که از پروکسی مجازند — همان فهرستِ send-proxy؛
 *  متدهای مدیریتی (setWebhook/getWebhookInfo/getUpdates/…) هرگز پروکسی نمی‌شوند.
 *  دور ۱۹: getChat اضافه شد — syncStudentChats پنل هم از این مسیر نجات می‌یابد. */
const PROXY_ALLOWED = /^(sendMessage|editMessageText|editMessageCaption|editMessageReplyMarkup|answerCallbackQuery|sendChatAction|deleteMessage|sendPoll|stopPoll|setMyCommands|getMe|getChat|pinChatMessage|unpinChatMessage)$/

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
  bumpApiCall()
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
      noteNetworkOutcome(false, json.description || 'خطای ناشناختهٔ تلگرام') // خطای سطح API — کوری حساب نمی‌شود
      return { ok: false, description: json.description || 'خطای ناشناختهٔ تلگرام', retryAfter: json.parameters?.retry_after }
    }
    noteNetworkOutcome(true)
    return { ok: true, result: json.result as T }
  } catch (e) {
    // ——— ضدقطعیِ ارسال (نسخهٔ ۲۵): شبکهٔ این نمونه جواب نداد؟ ———
    // همان فراخوان یک‌بار از مسیر نسخهٔ ابری (همیشه‌آنلاین) می‌گذرد؛
    // اگر آن هم ناموفق بود، خطای اصلی برمی‌گردد (صف تحویل مجدد می‌گیردش).
    // getUpdates هرگز به پروکسی نمی‌رود: پروکسی فقط متدهای ارسالی را پاس
    // می‌دهد و خطای ۴۰۳ش پروکسیِ کل ربات را ۵ دقیقه می‌بندد (نسخهٔ ۲۷).
    // دور ۱: فقط متدهای ارسالیِ مجاز از پروکسی می‌گذرند — قبلاً هر متدی (مثل
    // getWebhookInfo های HA) به پروکسی می‌رفت، 403 می‌خورد و proxyFailUntilِ کلِ
    // ربات را ۵ دقیقه می‌بست و sendMessageهای واقعی بی‌پروکسی می‌ماندند.
    if (PROXY_ALLOWED.test(method)) {
      const viaProxy = await sendViaCloudProxy<T>(method, params, (e as Error)?.name)
      if (viaProxy) {
        // ارسال از مسیر ابری موفق/نتیجه‌دار بود — پیام رساندنی است، کوری نیست
        noteNetworkOutcome(viaProxy.ok, viaProxy.ok ? undefined : viaProxy.description)
        return viaProxy
      }
    }
    const desc = `اتصال به تلگرام برقرار نشد (${(e as Error)?.name || 'network'})`
    noteNetworkOutcome(false, desc) // دور ۲۹ — شکست شبکه شمرده می‌شود
    return { ok: false, description: desc }
  }
}

/**
 * پروکسی ارسال (نسخهٔ ۲۵ → دور ۱۹: دو‌سویه) — فقط روی خطای شبکه.
 *  • نمونهٔ اصلی (سندباکس): از مسیرِ ابریِ همیشه‌آنلاین می‌فرستد (طرح ۲۵)
 *  • نسخهٔ ابری: از مسیرِ نمونهٔ اصلی روی رله می‌فرستد (دور ۱۹) — واقعیتِ زندهٔ
 *    ۲۰۲۶-۱۲-۱۲ به بعد برعکسِ فرضِ طرح ۲۵ است: این‌بار ابر است که به
 *    api.telegram.org نمی‌رسد و سندباکس می‌رسد؛ بدون این سمت، هر ارسالِ پنل ابری
 *    روی خطای شبکه «گذرا» علامت می‌خورد، ردیف صف می‌شد و «queued» به استاد برمی‌گشت
 *    — ولی ردیف هم سینک نمی‌شد و هم ارسال‌ناپذیر بود: پیامِ استاد تا ابد در صفِ
 *    ابر می‌مُرد (شاهد: egress ابر از ۱۲-۱۲ تا امروزِ ۱۳-۱۲ telegram reachable=false).
 *  • حلقه نمی‌افتد: مسیر send-proxy مستقیم fetch می‌زند و دوباره پروکسی نمی‌شود
 *  • رمز مشترک همان webhookSecret است — پروکسی بدون آن ۴۰۱ می‌دهد
 */
let proxyFailUntil = 0
async function sendViaCloudProxy<T = unknown>(
  method: string,
  params: Record<string, unknown> | undefined,
  errName?: string
): Promise<TgResponse<T> | null> {
  // خطای واقعیِ تلگرام (json.ok=false) این‌جا نمی‌آید — فقط خطای شبکه
  if (Date.now() < proxyFailUntil) return null
  try {
    const t = await getTelegram()
    if (!t?.webhookSecret) return null
    const base = isPublicDeploy()
      ? String(t.relayUrl || '').replace(/\/+$/, '') // دور ۲۱: بدون relayUrl تنظیم‌شده، رله انجام نمی‌شود
      : ((await getPublicBaseUrl()) || '').replace(/\/+$/, '')
    if (!base || !/^https?:\/\//i.test(base)) return null
    const res = await fetch(`${base}/api/telegram/send-proxy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-relay-secret': t.webhookSecret },
      body: JSON.stringify({ method, params: params ?? {} }),
      signal: AbortSignal.timeout(16_000),
      cache: 'no-store',
    })
    const json = (await res.json()) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } }
    if (json && json.ok) {
      console.log(`[telegram] ${method} sent via cloud proxy (network error: ${errName || 'network'})`)
      return { ok: true, result: json.result as T }
    }
    if (res.status === 401 || res.status === 403) {
      // پیکربندی نیست — ۵ دقیقه امتحان نکن
      proxyFailUntil = Date.now() + 5 * 60_000
      return null
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      // دور ۱: خود پروکسی هم به تلگرام نمی‌رسد — قبلاً 502 بدون backoff هر بار
      // امتحان می‌شد (تأخیر ~۲۶ث برای هر پیام). ۲ دقیقه استراحت.
      proxyFailUntil = Date.now() + 2 * 60_000
      return null
    }
    if (json?.description) return { ok: false, description: String(json.description) }
    return null
  } catch {
    // ابر هم در دسترس نبود — ۲ دقیقه صبر و دوباره
    proxyFailUntil = Date.now() + 2 * 60_000
    return null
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
  // ——— فاز بازنویسی پنل‌ها: منوی دستورها حذف شد — همهٔ کارها از پنل دکمه‌ای ———
  // قبلاً ۱۹ دستور برای همه و ۹ دستور برای استاد ثبت می‌شد؛ کاربر گم می‌شد بین
  // دستور و دکمه. حالا فقط /start می‌ماند (تنها راه استاندارد بازکردن ربات +
  // اتصال با کد) و هر کار دیگری از پنل دکمه‌ای می‌گذرد. دستورهای قدیمی همچنان
  // «مخفی» کار می‌کنند (متن‌شان در processUpdate می‌ماند) تا عادت قبلی نشکند.
  // دور ۳۱ — /cancel کنار /start می‌نشیند: عمل متا است (مثل بازکردن ربات)،
  // نه کارِ روزمره — کارهای روزمره دکمه‌ای‌اند. تنها راهِ متنیِ خروج از فلوی نیمه‌کاره.
  const common = [
    { command: 'start', description: 'بازکردن پنل دفتر کلاس' },
    { command: 'cancel', description: 'لغو کار نیمه‌کاره و بازگشت به منو' },
    // دور ۵۳ — «من تو را می‌شناسم»: ربات می‌گوید فرستنده از دیدش کیست
    { command: 'whoami', description: 'ربات می‌گوید تو کی هستی' },
  ]
  const r1 = await tg('setMyCommands', { commands: common })
  let r2: { ok: boolean } | null = null
  try {
    const t = await getTelegram()
    const teacherChatId = t?.teacherChatId
    if (teacherChatId && /^-?\d+$/.test(teacherChatId)) {
      r2 = await tg('setMyCommands', { commands: common, scope: { type: 'chat', chat_id: Number(teacherChatId) } })
    }
  } catch { /* اسکوپ اختیاری است */ }
  return r1.ok && (!r2 || r2.ok)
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
  // دور ۳۰ — پرتکرارترین خطاهای باقی‌مانده در گزارش‌های «ارسال به آیدی عددی»
  if (e.includes('peer_id_invalid')) return 'این آیدی برای تلگرام شناخته نیست — آیدی عددی را دقیق و بدون @ بفرست (یا اینکه کاربر یک بار به ربات Start بزند)'
  if (e.includes('chat_write_forbidden')) return 'این چت اجازهٔ نوشتن به ربات نمی‌دهد — بلاک را بردار یا ربات را ادمین کن'
  if (e.includes('user is deactivated')) return 'این حساب تلگرام غیرفعال شده است'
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
  /** دور ۱۵ — پیام به صفِ تحویلِ مجدد رفته و retryOutbox آن را می‌رساند؛
   * ارسالِ زندهٔ موفق نیست ولی «تحویل تضمین‌شده» است. همهٔ مصرف‌کننده‌های ok
   * (مُهرهای هفتگی/یادآوری/شمارنده‌ها) باید این را مثلِ ارسال موفق بشمارند —
   * وگرنه مُهر نمی‌خورد و بعد از رسیدِ صف، همان پیام دوباره ساخته می‌شد (کلاس
   * اسپمِ دور ۱۳). */
  queued?: boolean
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * ضد-فلود سراسری: تلگرام به هر ربات حدود ۳۰ پیام در ثانیه اجازه می‌دهد.
 * همهٔ ارسال‌ها از همین صف می‌گذرند (۶۰ms فاصله ≈ ۱۶ پیام/ثانیه) و
 * اگر تلگرام retry_after بدهد، کل صف تا بعد از آن معلق می‌شود.
 */
let globalNextSendAt = 0
// نسخهٔ ۳۲ — فاصلهٔ ضد-فلود از ۶۰ms به ۳۵ms رسید (≈۲۸ پیام/ثانیه، زیر سقف تلگرام):
// پاسخ ربات سریع‌تر می‌شود؛ فلود-کنترل و retry_after همچنان پابرجاست.
const TG_SEND_GAP_MS = 35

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

// ————————————————————————————————————————————————
//  دور ۱۳ — ضد-نشتِ مصنوعات تست به چتِ واقعی استاد
// ————————————————————————————————————————————————

/**
 * امضای نام‌های مصنوعِ سوئیت‌های e2e — «داورN»، «ر۱۲»، «پروبN»، «ریپرو»،
 * «آزمون/تکلیف/گروه/تست دورN»، «یتیم دN». هیچ نام واقعی‌ای رقم پشت این
 * الگوها نمی‌گیرد؛ شرط دور + رقم (نه «دور دوم») عمداً تنگ است تا نام‌های
 * واقعی («آزمون دور دوم») خطا-مثبت نشوند.
 * شاهد حادثه: ۶ پیام «آزمون دور۶ تحویل شد» در ۲۰۲۶-۱۲-۱۲ به گوشی واقعی
 * استاد رفت — تست‌ها روی DB زنده اجرا می‌شوند و notifyTeacher بدون این
 * گارد مستقیم به chatId واقعی استاد می‌زد.
 */
const TEST_ARTIFACT_RE = /(?:داور|پروب)\s*[۰-۹0-9]|ر۱۲|ریپرو|(?:آزمون|تکلیف|گروه|الگوی|جریان|تست)\s*دور\s*[۰-۹۰-۹]|یتیم\s*د[۰-۹۰-۹]/

// ——— لایهٔ ۱ب: فراخوان چندبخشی (ارسال فایل/عکس/صوت) (۶۲) ———

/**
 * فراخوان Bot API با FormData — برای sendPhoto/sendDocument/sendVoice/sendPoll
 */
async function tgMultipart<T = unknown>(method: string, formData: FormData, timeoutMs = 30_000): Promise<TgResponse<T>> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, description: 'ربات تلگرام تنظیم نشده است' }
  bumpApiCall()
  try {
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/${method}`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const json = (await res.json()) as { ok: boolean; result?: T; description?: string; parameters?: { retry_after?: number } }
    if (!json.ok) {
      console.warn(`[telegram] ${method} failed: ${json.description}`)
      noteNetworkOutcome(false, json.description || 'خطای ناشناختهٔ تلگرام') // خطای سطح API — کوری حساب نمی‌شود
      return { ok: false, description: json.description || 'خطای ناشناختهٔ تلگرام', retryAfter: json.parameters?.retry_after }
    }
    noteNetworkOutcome(true)
    return { ok: true, result: json.result as T }
  } catch (e) {
    const desc = `اتصال به تلگرام برقرار نشد (${(e as Error)?.name || 'network'})`
    noteNetworkOutcome(false, desc) // دور ۲۹ — شکست شبکه شمرده می‌شود
    return { ok: false, description: desc }
  }
}

/** آیا این خطا گذراست و ارزش تلاش دوباره دارد؟ (صف اعلان ۹۲) */
function isTransientError(desc?: string): boolean {
  const d = String(desc || '').toLowerCase()
  if (d.includes('test-artifact-blocked')) return false // دور ۱۳ — مصنوع تست: بازنشسته، نه صف
  if (d.includes('chat not found')) return false
  if (d.includes('blocked')) return false
  if (d.includes('unauthorized') || d.includes('token')) return false
  if (d.includes('kicked') || d.includes('not a member')) return false
  if (d.includes('initiation')) return false // شاگرد ربات را بلاک/پاک کرده — بعداً خودش Start می‌زند
  return true // فلود/شبکه/تایم‌اوت/خطای لحظه‌ای
}

/**
 * ارسال فایل به تلگرام (۶۲): عکس → sendPhoto، صدای اپوس → sendVoice،
 * صدای دیگر → sendAudio، بقیه → sendDocument. فایل‌های بزرگ به‌صورت مستند.
 * مقصد: یک گفتگوی مشخص؛ در خطای گذرا به صف تحویل مجدد می‌رود (۹۲).
 */
export async function sendTelegramFile(
  chatId: string,
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  opts?: { caption?: string; silent?: boolean; replyToMessageId?: number }
): Promise<TelegramSendResult> {
  try {
    return await sendTelegramFileInner(chatId, buffer, fileName, mimeType, opts)
  } catch (e) {
    const err = e as Error
    console.warn('[telegram] file send error:', err?.name, String(err?.message || '').slice(0, 120))
    return { ok: false, error: 'internal', errorFa: 'ارسال فایل الان ممکن نشد' }
  }
}

async function sendTelegramFileInner(
  chatId: string,
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  opts?: { caption?: string; silent?: boolean; replyToMessageId?: number }
): Promise<TelegramSendResult> {
  if (!chatId) return { ok: false, errorFa: 'شناسهٔ گفتگو خالی است' }
  // دور ۱۳ — کپشن فایل هم می‌تواند نام مصنوع تست را حمل کند (نمودار/جزوه)
  {
    const t = await getTelegram()
    if (t?.teacherChatId && chatId === t.teacherChatId && opts?.caption && TEST_ARTIFACT_RE.test(opts.caption)) {
      console.warn('[telegram] فایلِ مصنوعِ تست به چت استاد مسدود شد')
      return { ok: false, error: 'test-artifact-blocked', errorFa: 'پیام آزمایشی به استاد فرستاده نمی‌شود' }
    }
  }
  const safeName = String(fileName || 'file').slice(0, 120)
  const isImage = (mimeType || '').startsWith('image/') && buffer.length < 8 * 1024 * 1024
  const isVoice = (mimeType || '').includes('ogg')
  const isAudio = (mimeType || '').startsWith('audio/')
  const method = isImage ? 'sendPhoto' : isVoice ? 'sendVoice' : isAudio ? 'sendAudio' : 'sendDocument'

  // بدنهٔ FormData برای هر تلاش تازه ساخته می‌شود (ابلود دوباره پس از فلود ۴۲۹)
  const buildFd = (): FormData => {
    const fd = new FormData()
    fd.append('chat_id', chatId)
    if (opts?.caption) {
      fd.append('caption', String(opts.caption).slice(0, 950))
      fd.append('parse_mode', 'HTML')
    }
    if (opts?.silent) fd.append('disable_notification', 'true')
    // دور ۳۷ — ریپلای بومی: فایل هم مثل متن به پیام مبنا می‌چسبد
    if (opts?.replyToMessageId) {
      fd.append('reply_parameters', JSON.stringify({ message_id: opts.replyToMessageId, allow_sending_without_reply: true }))
    }
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType || 'application/octet-stream' })
    fd.append(isImage ? 'photo' : isVoice || isAudio ? 'audio' : 'document', blob, safeName)
    return fd
  }

  await paceSend()
  let r = await tgMultipart<{ message_id?: number }>(method, buildFd())
  // فلود ۴۲۹: به اندازهٔ retry_after کل صف معلق می‌شود و یک بار با بدنهٔ تازه دوباره
  // می‌رود (ارسال فایل در فلود «قبول نشده» است، پس تکرارش دوبل نمی‌کند).
  if (!r.ok && r.retryAfter && r.retryAfter <= 30) {
    globalNextSendAt = Date.now() + r.retryAfter * 1000 + 500
    await sleep(r.retryAfter * 1000 + 300)
    await paceSend()
    r = await tgMultipart<{ message_id?: number }>(method, buildFd())
  }
  if (r.ok) {
    bumpSent()
    return { ok: true, messageId: r.result?.message_id }
  }
  bumpFailed()
  // بافر خام قابل بازخوانی نیست — صف فقط برای فایل‌های ذخیره‌شده (sendStoredTelegramFile)
  return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
}

/** ارسال فایل ذخیره‌شدهٔ برنامه (درایو/لوکال) به تلگرام — با صف تحویل مجدد درست */
export async function sendStoredTelegramFile(
  chatId: string,
  storageKey: string,
  fallbackFileName: string,
  opts?: { caption?: string; silent?: boolean; noEnqueue?: boolean; replyToMessageId?: number }
): Promise<TelegramSendResult> {
  const { readStoredFile, extToMime } = await import('./storage')
  const stored = await readStoredFile(storageKey)
  if (!stored) return { ok: false, errorFa: 'فایل پیدا نشد' }
  const ext = storageKey.includes('.') ? '.' + storageKey.split('.').pop() : ''
  const mime = stored.mimeType || extToMime(ext) || 'application/octet-stream'
  const r = await sendTelegramFile(chatId, stored.buffer, fallbackFileName, mime, opts)
  // دور ۷ — noEnqueue: تلاش دوبارهٔ خودِ صف نباید ردیف تکراری بسازد
  if (!r.ok && !opts?.noEnqueue && isTransientError(r.error)) {
    // با کلید ذخیره دوباره در صف — تلاش بعدی مستقیم از درایو/لوکال می‌خواند
    await enqueueOutbox({ chatId, kind: 'file', filePath: storageKey, caption: opts?.caption, fileName: fallbackFileName, lastError: r.error })
  }
  return r
}

/** دانلود فایل رسیده از تلگرام (getFile + fetch) — حداکثر ۲۰ مگابایت */
export async function downloadTelegramFile(fileId: string): Promise<Buffer | null> {
  const t = await getTelegram()
  if (!t?.botToken) return null
  bumpApiCall()
  const r = await tg<{ file_path?: string }>('getFile', { file_id: fileId })
  if (!r.ok || !r.result?.file_path) return null
  try {
    const res = await fetch(`https://api.telegram.org/file/bot${t.botToken}/${r.result.file_path}`, {
      signal: AbortSignal.timeout(60_000),
    })
    if (!res.ok) return null
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length > 20 * 1024 * 1024) return null
    return buffer
  } catch {
    return null
  }
}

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

async function sendCoreInner(
  chatId: string,
  html: string,
  opts?: {
    silent?: boolean
    keyboard?: TgKeyboardButton[][]
    noEnqueue?: boolean
    /** دور ۳۷ — ریپلای بومی + نگاشت پس از تحویل (مستقیم یا از صف) */
    replyToMessageId?: number
    chatMsgId?: string
    /** دور ۵۲ — پیش‌نمایش لینک: فقط برای پیام‌های حاوی لینک یوتیوب روشن می‌شود؛
     * بقیهٔ پیام‌ها مثل قبل بدون پیش‌نمایش می‌مانند (تمیزتر). */
    preview?: boolean
  }
): Promise<TelegramSendResult> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, errorFa: 'ربات تلگرام تنظیم نشده است' }
  if (!chatId) return { ok: false, errorFa: 'شناسهٔ گفتگو خالی است' }
  // دور ۱۳ — گارد پیش از هر ارسال/صف‌کردن: مصنوع تست هرگز به چت استاد نمی‌رود
  if (t.teacherChatId && chatId === t.teacherChatId && TEST_ARTIFACT_RE.test(html)) {
    console.warn('[telegram] پیام مصنوعِ تست به چت استاد مسدود شد')
    return { ok: false, error: 'test-artifact-blocked', errorFa: 'پیام آزمایشی به استاد فرستاده نمی‌شود' }
  }

  // ——— نسخهٔ ۳۲: پیام ساده = بدون دکمه ———
  // قاعدهٔ نسخهٔ ۱۴ («هیچ پیامی بدون دکمه نمی‌ماند») حذف شد: کاربر نخواست با هر
  // پیام یک پنل شیشه‌ای بیاید. دکمه فقط وقتی می‌چسبد که فراخوان‌کننده صریحاً بدهد
  // (کارت‌های عملیاتی مثل تایید کلاس/نظرسنجی) یا پنل منو از deliverPanel بیاید.
  const keyboard = opts?.keyboard

  const chunks = splitTelegramText(html)
  let r: TgResponse<unknown> = { ok: false, description: '' }
  for (let i = 0; i < chunks.length; i++) {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: chunks[i],
      parse_mode: 'HTML',
      // دور ۵۲: preview روشن = اجازهٔ پیش‌نمایش (برای لینک ویدیو)؛ پیش‌فرض مثل قبل خاموش
      disable_web_page_preview: opts?.preview ? false : true,
    }
    if (opts?.silent) payload.disable_notification = true
    // دور ۳۷ — ریپلای بومی: فقط تکهٔ اول می‌چسبد (تکه‌های بعدی ادامه‌اند)
    if (i === 0 && opts?.replyToMessageId) {
      payload.reply_parameters = { message_id: opts.replyToMessageId, allow_sending_without_reply: true }
    }
    // دکمه‌ها فقط به آخرین تکه می‌چسبند تا وسط متنِ بلند معلق نمانند
    if (keyboard && i === chunks.length - 1) {
      payload.reply_markup = {
        inline_keyboard: keyboard.map((row) =>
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
    if (!r.ok) {
      bumpFailed()
      // صف تحویل مجدد (۹۲): خطای گذرا (شبکه/فلود/تایم‌اوت) → بعداً خودکار دوباره
      // دور ۷ — noEnqueue: وقتی خودِ retryOutbox فرا می‌خواند، ردیفِ تازه
      // نسازد (وگرنه هر تلاشِ ناموفقِ صف، یک ردیف تکراری می‌زدود و پیام
      // در نهایت دوبار می‌رفت — شاهد: یک chatId با ۴ ردیف در صف زنده).
      // دور ۱۵ — ردیفِ صف یعنی «تحویل تضمین‌شده»، نه «شکست»: ok=true + queued
      // تا مُهرهای ضدتکرار (debtRemindedAt/timeAskedAt/…) بخورند و اسپم نریزند.
      if (!opts?.noEnqueue && isTransientError(r.description)) {
        // دور ۳۷ — لنگر ریپلای و ردیف چت همراه صف می‌روند تا retry بچسباند و مُهر بزند
        await enqueueOutbox({
          chatId, kind: 'text', html, lastError: r.description,
          replyToTgId: opts?.replyToMessageId,
          chatMsgId: opts?.chatMsgId,
        })
        return { ok: true, queued: true, error: r.description }
      }
      return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
    }
  }
  // (پس از حلقه: r موفق است — تایپ‌اسکریپت درستیِ حلقه را نمی‌فهمد، این چک برای اوست)
  if (!r.ok) return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
  bumpSent()
  // شناسهٔ پیامِ آخرین تکه — برای ویرایش بعدی (مثلاً پیامِ تایید وقت کلاس)
  const messageId = (r.result as { message_id?: number } | undefined)?.message_id
  // دور ۴۱ — پنل یگانه در همهٔ مسیرها: هر پیامِ همراهِ دکمه یعنی پنل؛
  // پنلِ قبلیِ همان گفتگو پیش از این خودکار حذف می‌شود — حتی وقتی فراخوان
  // مستقیم sendTelegramHtml را صدا زده و از deliverPanel رد شده است.
  if (keyboard && messageId) await rememberPanelMsg(chatId, messageId)
  // دور ۳۷ — مُهر نگاشت دو طرف: اگر ردیف چت همراه بود، message_id واقعی می‌نشیند
  if (opts?.chatMsgId && messageId) {
    void stampChatMsgTgId(opts.chatMsgId, chatId === t?.teacherChatId ? 'teacher' : 'student', messageId)
  }
  return { ok: true, messageId }
}

/**
 * پوستهٔ ضد-خطای ارسال (نسخهٔ ۲۷): هر خطای غیرمنتظره (مثلاً قطعِ لحظه‌ای
 * دیتابیس موقع خواندن تنظیمات) به‌جای exception، به نتیجهٔ ناموفق تبدیل
 * می‌شود — تا فراخوان‌های fire-and-forget (`void send…`) هرگز rejection
 * بدون‌دست‌گیر نسازند. لاگ کوتاه است و هرگز توکن در آن نیست.
 */
async function sendCore(
  chatId: string,
  html: string,
  opts?: {
    silent?: boolean
    keyboard?: TgKeyboardButton[][]
    noEnqueue?: boolean
    replyToMessageId?: number
    chatMsgId?: string
    /** دور ۵۲ — پیش‌نمایش لینک یوتیوب (بقیهٔ پیام‌ها بدون پیش‌نمایش می‌مانند) */
    preview?: boolean
  }
): Promise<TelegramSendResult> {
  try {
    return await sendCoreInner(chatId, html, opts)
  } catch (e) {
    const err = e as Error
    console.warn('[telegram] send error:', err?.name, String(err?.message || '').slice(0, 120))
    return { ok: false, error: 'internal', errorFa: 'ارسال الان ممکن نشد — بعداً دوباره تلاش می‌شود' }
  }
}

/**
 * ارسال HTML آماده (خودت تگ‌ها را گذاشتی و متن کاربر را escape کرده‌ای).
 * برای پیام‌های ربات با <b> و <code> — دیدنی‌تر و لمس‌پذیر برای کپی.
 */
/**
 * دور ۳۶ — ارسال متن با ریپلایِ بومی تلگرام (reply_parameters): پیام استاد
 * در چت شاگرد به پیامِ قبلیِ همان شاگرد می‌چسبد — همان تجربهٔ ریپلای تلگرام.
 * sendCore با reply param بازنویسی می‌شود تا صف/ضد-فلود هم درست کار کند.
 */
async function sendTelegramHtmlWithReply(
  chatId: string,
  html: string,
  replyToMessageId: number,
  keyboard?: TgKeyboardButton[][],
  /** دور ۳۷ — ردیف چت برای مُهر خودکار message_id (مستقیم یا از صف) */
  chatMsgId?: string
): Promise<TelegramSendResult> {
  try {
    const t = await getTelegram()
    if (!t?.botToken) return { ok: false, errorFa: 'ربات تلگرام تنظیم نشده است' }
    bumpApiCall()
    const r = await tg<{ message_id?: number }>('sendMessage', {
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true },
      ...(keyboard && keyboard.length > 0
        ? { reply_markup: { inline_keyboard: keyboard.map((row) => row.map((b) => ({ text: b.text, callback_data: b.callbackData }))) } }
        : {}),
    })
    if (!r.ok) return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
    noteNetworkOutcome(true)
    bumpSent()
    const mid = (r.result as { message_id?: number } | undefined)?.message_id
    if (keyboard && mid) await rememberPanelMsg(chatId, mid)
    if (chatMsgId && mid) void stampChatMsgTgId(chatMsgId, chatId === t?.teacherChatId ? 'teacher' : 'student', mid)
    return { ok: true, messageId: mid }
  } catch (e) {
    const err = e as Error
    console.warn('[telegram] reply send error:', err?.name, String(err?.message || '').slice(0, 120))
    return { ok: false, error: 'internal', errorFa: 'ارسال الان ممکن نشد' }
  }
}

export async function sendTelegramHtml(
  chatId: string,
  html: string,
  opts?: { silent?: boolean; keyboard?: TgKeyboardButton[][]; noEnqueue?: boolean }
): Promise<TelegramSendResult> {
  return sendCore(chatId, html, opts)
}

// ——— دکمهٔ ناوبری پیش‌فرض (نسخهٔ ۱۴) — هیچ پیامی بدون دکمه نمی‌ماند ———

const navKbCache = new Map<string, { kb: TgKeyboardButton[][]; expiresAt: number }>()

/** بی‌اعتبار‌کردن کش دکمه‌های پیش‌فرض — بعد از تغییر دسترسی‌ها/نقش‌ها */
export function invalidateNavKbCache(): void {
  navKbCache.clear()
}

/** منوی ناوبریِ نقشِ گیرنده — استاد، شاگرد (فیلترشده با دسترسی‌ها)، والد یا غریبه */
async function defaultNavKeyboard(chatId: string): Promise<TgKeyboardButton[][]> {
  const hit = navKbCache.get(chatId)
  if (hit && hit.expiresAt > Date.now()) return hit.kb
  let kb: TgKeyboardButton[][] = [[{ text: '🏠 خانه', callbackData: 'mn:home' }]]
  try {
    const t = await getTelegram()
    if (t?.teacherChatId && chatId === t.teacherChatId) {
      kb = teacherMenuButtons()
    } else {
      const s = await db.student.findFirst({
        where: { telegramChatId: chatId, archived: false },
        select: { id: true, permissions: true },
      })
      if (s) {
        const { studentHomeKeyboard } = await import('./bot-menu')
        const { studentPerms } = await import('./permissions')
        kb = studentHomeKeyboard(studentPerms(s))
      } else if (
        await db.student.findFirst({ where: { parentChatId: chatId, archived: false }, select: { id: true } })
      ) {
        kb = mainKeyboard()
      } else {
        kb = [
          [{ text: '🪪 آیدی من', callbackData: 'myid' }],
          [{ text: '❓ راهنما', callbackData: 'mn:help' }],
        ]
      }
    }
  } catch {
    /* خطا = دکمهٔ خانه */
  }
  // هرسِ کش: مدخل‌های سپری‌شده دور ریخته می‌شوند تا نقشه برای همیشه رشد نکند
  if (navKbCache.size > 300) {
    const now = Date.now()
    for (const [k, v] of navKbCache) if (v.expiresAt <= now) navKbCache.delete(k)
  }
  navKbCache.set(chatId, { kb, expiresAt: Date.now() + 60_000 })
  return kb
}

/**
 * ارسال با گزارش کامل خطا — برای جایی که دلیلِ شکست مهم است (ارسال به آیدی عددی و…).
 * متنِ خام می‌گیرد، خودش escape می‌کند؛ فرمت‌دهی ایمن است.
 */
export async function sendTelegramMessageDetailed(
  chatId: string,
  text: string,
  opts?: { silent?: boolean; preview?: boolean }
): Promise<TelegramSendResult> {
  return sendCore(chatId, escapeTelegramHtml(text), opts)
}

export async function sendTelegramMessage(chatId: string, text: string): Promise<boolean> {
  const r = await sendTelegramMessageDetailed(chatId, text)
  return r.ok
}

/** دور ۵۲ — پیام با پیش‌نمایش لینک (ویژهٔ ویدیوی یوتیوب):
 *  تلگرام تصویرِ ویدیو را زیر پیام نشان می‌دهد و یک‌لمس پخش می‌شود. */
export async function sendTelegramMessagePreview(chatId: string, text: string): Promise<boolean> {
  const r = await sendTelegramMessageDetailed(chatId, text, { preview: true })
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
    // نسخهٔ ۳۲ — فاصلهٔ بین گیرندگان از ۱۲۰ms به ۴۰ms (ضد-فلود سراسری خودش نوبت می‌دهد)
    if (i > 0) await sleep(40)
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
// نسخهٔ ۳۲ — دریچهٔ نوشتنِ دفترچهٔ آیدی‌ها: هر گفتگو حداکثر هر ۵ دقیقه یک بار
// در Setting نوشته می‌شود (قبلاً هر پیام یک خواندن+نوشتنِ کامل بود — چکهٔ کارایی).
const seenWriteAt = new Map<string, number>()
const SEEN_WRITE_GAP_MS = 5 * 60_000

// مرحلهٔ ۱۵ ممیزی — read-modify-write باید «متوالی» باشد: دو پیامِ هم‌زمان
// قبلاً همان نسخهٔ کهنه را می‌خواندند و نوشتنِ یکی رکوردِ دیگری را می‌پوکید.
// زنجیرهٔ Promise یعنی هر نوشتنِ این پروسه منتظر نوشتنِ قبلی‌اش می‌ماند.
let seenChatChain: Promise<void> = Promise.resolve()

export async function rememberSeenChat(u: { chatId: string; chatName: string; text: string }, linked?: string): Promise<void> {
  const job = seenChatChain.then(async () => {
    try {
      // حفظِ فاصلهٔ نوشتنِ محلی (ادغام دور ۴۱): هر گفتگو حداکثر هر ۵ دقیقه یک‌بار
      // رکورد تازه می‌شود (به‌جز برچسب‌گذاریِ linked) — DB کمتر درگیر می‌ماند.
      if (!linked) {
        const last = seenWriteAt.get(u.chatId) || 0
        if (Date.now() - last < SEEN_WRITE_GAP_MS) return
        seenWriteAt.set(u.chatId, Date.now())
      }
      const all = (await getSetting<Record<string, SeenChat>>('telegramSeenChats')) || {}
      all[u.chatId] = {
        chatId: u.chatId,
        name: maskPhones(u.chatName || ''),
        // اسنیپت با شمارهٔ ماسک‌شده — متن خصوصیِ کامل در Setting نمی‌نشیند
        snippet: maskPhones(u.text.slice(0, 60)),
        at: Date.now(),
        linked: linked ?? all[u.chatId]?.linked,
      }
      // هرس: خیلی قدیمی‌ها و اضافه‌ها (TTL ۳۰ روز، سقف ۱۰۰)
      const cutoff = Date.now() - SEEN_TTL_DAYS * 24 * 3600 * 1000
      const entries = Object.values(all).filter((x) => x && x.at >= cutoff)
      entries.sort((a, b) => b.at - a.at)
      const keep = entries.slice(0, SEEN_CAP)
      await setSetting('telegramSeenChats', Object.fromEntries(keep.map((x) => [x.chatId, x])))
    } catch (e) {
      console.warn('[telegram] seenChats write failed', e)
    }
  })
  seenChatChain = job
  await job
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
  // مرحلهٔ ۱۵ ممیزی — از همان زنجیرهٔ نوشتنِ seenChats می‌گذرد (ضد رِیس)
  const job = seenChatChain.then(async () => {
    try {
      const all = (await getSetting<Record<string, SeenChat>>('telegramSeenChats')) || {}
      const cur = all[chatId]
      if (!cur) return
      all[chatId] = { ...cur, linked }
      await setSetting('telegramSeenChats', all)
    } catch (e) {
      console.warn('[telegram] seenChats mark failed', e)
    }
  })
  seenChatChain = job
  await job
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
  /** فایل رسیده از تلگرام (عکس/ویس/صوت/ویدئو/مستند/انیمیشن/استیکر/ویدئونوت) — ۱۳+۳۲ */
  media?: {
    fileId: string
    kind: 'photo' | 'voice' | 'audio' | 'video' | 'document' | 'animation' | 'sticker' | 'video_note'
    fileName?: string
    mime?: string
  }
  /** ——— دور ۳۶: رسانه‌های بدون فایل — موقعیت، مخاطب، نظرسنجی ———
   *  fileId ندارند؛ متنِ ساخت‌یافته در meta ذخیره می‌شود تا در چت v2
   *  ثبت و برای طرف مقابل بازسازی شوند. */
  meta?: {
    kind: 'location' | 'contact' | 'poll'
    // location: «35.6892, 51.3890» | contact: «نام — 0912…» | poll: «سؤال — گزینه۱ | گزینه۲»
    text: string
    // اجزای خام برای بازسازی دقیق‌تر در آینده
    lat?: number
    lon?: number
    contactName?: string
    contactPhone?: string
    pollQuestion?: string
    pollOptions?: string[]
  }
  /** پیامی که این پیام به آن «ریپلایِ بومی» است (reply_to_message.message_id) — دور ۳۶ */
  replyToMessageId?: number
  /** این آپدیت ویرایشِ پیامِ قبلی است (edited_message) — متن نهایی در text */
  isEdit?: boolean
  /** شناسهٔ پیام تلگرام — برای فورواردِ کامل به کانال لاگ (نسخهٔ ۱۲) */
  messageId?: number
  /** چنلِ مبدأ وقتی پیام از یک کانال فوروارد شده — برای ثبت کانال لاگ (نسخهٔ ۱۲) */
  forwardFromChatId?: string
  forwardFromTitle?: string
  /** ——— دور ۳۸: آلبوم ——— شناسهٔ گروه رسانه‌ای (media_group_id)؛ پیام‌هایی که
   *  همین شناسه را دارند یک آلبوم‌اند و با هم تحویل داده می‌شوند. */
  mediaGroupId?: string
  /** اجزای آلبوم پس از تجمیع: رسانه‌ها + message_id هر پیام (مُهر ریپلای/ویرایش) */
  albumMedia?: { fileId: string; kind: string; fileName?: string; mime?: string; messageId: number }[]
  /** message_id پیامِ حامل کپشن آلبوم — کلید ویرایش آلبوم (srcMsgId ردیف چت) */
  albumCaptionMsgId?: number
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
  // دور ۳۶ — ویرایش پیام هم پردازش می‌شود: همان شکل message با کلید
  // edited_message؛ متن نهایی می‌آید و در چت v2 مثل پیام تازه ثبت می‌شود.
  const rawAny = raw as Record<string, unknown>
  if (!rawAny.message && rawAny.edited_message) {
    rawAny.message = rawAny.edited_message
    rawAny.is_edit = true
  }
  const u = raw as {
    update_id?: number
    is_edit?: boolean
    message?: {
      message_id?: number
      text?: string
      caption?: string
      photo?: { file_id?: string; file_size?: number }[]
      forward_from_chat?: { id?: number; title?: string }
      // دور ۳۶ — ریپلای بومی + رسانه‌های بدون فایل
      reply_to_message?: { message_id?: number }
      // دور ۳۸ — آلبوم: پیام‌های هم‌گروه با media_group_id یک آلبوم‌اند
      media_group_id?: number | string
      location?: { latitude?: number; longitude?: number }
      contact?: { first_name?: string; last_name?: string; phone_number?: string }
      poll?: { question?: string; options?: { text?: string }[] }
      voice?: { file_id?: string; mime_type?: string }
      audio?: { file_id?: string; file_name?: string; mime_type?: string }
      video?: { file_id?: string; file_name?: string; mime_type?: string }
      document?: { file_id?: string; file_name?: string; mime_type?: string }
      animation?: { file_id?: string; file_name?: string; mime_type?: string }
      sticker?: { file_id?: string; is_animated?: boolean }
      video_note?: { file_id?: string; mime_type?: string }
      chat?: { id?: number; first_name?: string; last_name?: string; title?: string }
    }
    callback_query?: {
      id?: string
      data?: string
      message?: { chat?: { id?: number }; message_id?: number }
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
      // شناسهٔ پیامی که دکمه زیرش بود — برای ویرایش درجای منو (نسخهٔ ۲۷):
      // بدون آن، هر لمس دکمه پیام تازه می‌ساخت و گفتگو انباشته می‌شد.
      messageId: cb.message.message_id,
    }
  }

  // ——— پیام متنی / رسانه ———
  const chatId = u?.message?.chat?.id
  if (!u?.update_id || !chatId || !u.message) return null
  const chat = u.message.chat!
  // رسانهٔ رسیده (۱۳): عکس (بزرگ‌ترین سایز)، ویس، صوت، ویدئو یا مستند
  let media: TelegramUpdate['media'] | undefined
  const photo = u.message.photo
  const voice = u.message.voice
  const audio = u.message.audio
  const video = u.message.video
  const document = u.message.document
  const animation = u.message.animation
  const sticker = u.message.sticker
  const videoNote = u.message.video_note
  if (photo && photo.length > 0 && photo[photo.length - 1].file_id) {
    media = { fileId: photo[photo.length - 1].file_id!, kind: 'photo', mime: 'image/jpeg' }
  } else if (voice?.file_id) {
    media = { fileId: voice.file_id, kind: 'voice', mime: voice.mime_type || 'audio/ogg' }
  } else if (audio?.file_id) {
    media = { fileId: audio.file_id, kind: 'audio', fileName: audio.file_name || undefined, mime: audio.mime_type || 'audio/mpeg' }
  } else if (video?.file_id) {
    media = { fileId: video.file_id, kind: 'video', fileName: video.file_name || undefined, mime: video.mime_type || 'video/mp4' }
  } else if (document?.file_id) {
    media = { fileId: document.file_id, kind: 'document', fileName: document.file_name || undefined, mime: document.mime_type || 'application/octet-stream' }
  } else if (animation?.file_id) {
    media = { fileId: animation.file_id, kind: 'animation', fileName: animation.file_name || 'animation.gif', mime: animation.mime_type || 'image/gif' }
  } else if (sticker?.file_id) {
    media = { fileId: sticker.file_id, kind: 'sticker', fileName: 'sticker.webp', mime: sticker.is_animated ? 'application/x-tgsticker' : 'image/webp' }
  } else if (videoNote?.file_id) {
    media = { fileId: videoNote.file_id, kind: 'video_note', fileName: 'video_note.mp4', mime: 'video/mp4' }
  }
  // دور ۳۶ — رسانه‌های بدون فایل: موقعیت، مخاطب، نظرسنجی. متن ساخت‌یافته
  // در meta می‌نشیند تا در چت v2 ثبت و برای طرف مقابل بازسازی شود.
  let meta: TelegramUpdate['meta'] | undefined
  const loc = u.message.location
  const contact = u.message.contact
  const poll = u.message.poll
  if (loc?.latitude != null && loc?.longitude != null) {
    meta = { kind: 'location', text: `${loc.latitude}, ${loc.longitude}`, lat: loc.latitude, lon: loc.longitude }
  } else if (contact?.phone_number) {
    const cname = [contact.first_name, contact.last_name].filter(Boolean).join(' ') || 'مخاطب'
    meta = { kind: 'contact', text: `${cname} — ${contact.phone_number}`, contactName: cname, contactPhone: contact.phone_number }
  } else if (poll?.question) {
    const opts = (poll.options || []).map((o) => o.text || '').filter(Boolean)
    meta = {
      kind: 'poll',
      text: `${poll.question}${opts.length ? ' — ' + opts.join(' | ') : ''}`,
      pollQuestion: poll.question,
      pollOptions: opts,
    }
  }
  // دور ۳۸ — آلبوم: شناسهٔ گروه رسانه‌ای (عکس/ویس/ویدئوهای چسبیده به هم)
  const mediaGroupId = u.message.media_group_id != null ? String(u.message.media_group_id) : undefined
  return {
    updateId: u.update_id,
    chatId: String(chatId),
    chatName:
      chat.title ||
      [chat.first_name, chat.last_name].filter(Boolean).join(' ') ||
      String(chatId),
    text: (u.message.text || u.message.caption || '').trim(),
    media,
    meta,
    messageId: u.message.message_id,
    replyToMessageId: u.message.reply_to_message?.message_id,
    isEdit: Boolean(u.is_edit),
    forwardFromChatId: u.message.forward_from_chat?.id != null ? String(u.message.forward_from_chat.id) : undefined,
    forwardFromTitle: u.message.forward_from_chat?.title,
    // دور ۳۸ — آلبوم
    mediaGroupId,
  }
}

/** پاسخ فوری به callback — دکمهٔ «در حال بارگذاری» تلگرام را می‌بندد؛ text = توست کوتاه */
export async function answerCallback(u: TelegramUpdate, text?: string): Promise<void> {
  if (!u.callbackId) return
  await tg('answerCallbackQuery', {
    callback_query_id: u.callbackId,
    ...(text ? { text: text.slice(0, 190) } : {}),
  }).catch(() => {})
}

/**
 * دور ۳۸ — ارسال آلبوم (sendMediaGroup): همهٔ اعضا در یک پیامِ چندرسانه‌ای
 * به گیرنده می‌روند؛ کپشن فقط روی عضو اول می‌نشیند. فقط photo/video می‌پذیرد؛
 * audio/document فقط از طریق فوروارد ترتیبیِ fallback می‌روند.
 */
export async function sendMediaGroup(
  chatId: string,
  items: { type: 'photo' | 'video'; media: string }[],
  caption?: string
): Promise<{ ok: boolean; messageIds?: number[]; error?: string }> {
  if (!items.length) return { ok: false, error: 'empty' }
  try {
    const media = items.map((it, i) =>
      i === 0 && caption
        ? { type: it.type, media: it.media, caption: caption.slice(0, 950), parse_mode: 'HTML' as const }
        : { type: it.type, media: it.media }
    )
    await paceSend()
    const r = await tg<{ message_id?: number }[]>('sendMediaGroup', { chat_id: chatId, media })
    if (r.ok) {
      bumpSent()
      const arr = Array.isArray(r.result) ? r.result : []
      return { ok: true, messageIds: arr.map((m) => m.message_id).filter((x): x is number => x != null) }
    }
    bumpFailed()
    return { ok: false, error: r.description }
  } catch {
    return { ok: false, error: 'internal' }
  }
}

/** نشانگر «در حال نوشتن…» — تجربهٔ انتظار AI و فایل‌ها را انسانی می‌کند */
export async function sendChatAction(chatId: string, action: 'typing' | 'upload_document' | 'record_voice' = 'typing'): Promise<void> {
  try {
    const t = await getTelegram()
    if (!t?.botToken) return
    void tg('sendChatAction', { chat_id: chatId, action }).catch(() => {})
  } catch { /* هرگز جریان اصلی را نمی‌شکند */ }
}

/**
 * دور ۳۰ — لایهٔ پاسخ‌گویی: نشانگر فعالیتِ خودکار برای هر آپدیت.
 *
 * «در حال نوشتن…» فقط وقتی معنا دارد که کاربر چیزی برای دیدن دارد؛ برای همین:
 *  • پیام/دستور/رسانه → نشانگر فوری: کاربر منتظر جواب است و بدون آن، ثانیه‌های
 *    اولِ هیچ‌پاسخ بودن را حس می‌کند (به‌ویژه AI و نمودار).
 *  • دکمه → ۱٫۲ ثانیه صبر: ویرایش پنل‌های سریع (بیشترِ منو) نشانگر نمی‌خواهد؛
 *    صفحه‌های واقعاً سنگین (نمودار، گزارش‌ها، سنجش AI) که بیشتر از ۱٫۲ ثانیه
 *    طول می‌کشند نشانگر می‌گیرند.
 * نشانگر هر ۴٫۵ ثانیه تازه می‌شود (عمر هر نشانگر در تلگرام ~۵ ثانیه است) و با
 * تمام‌شدن کار خاموش می‌شود. هرگز خطا نمی‌دهد و جریان اصلی را عقب نمی‌اندازد.
 */
export async function runWithTyping<T>(chatId: string, isCallback: boolean, fn: () => Promise<T>): Promise<T> {
  let settled = false
  let starter: ReturnType<typeof setTimeout> | null = null
  let refresher: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    settled = true
    if (starter) { clearTimeout(starter); starter = null }
    if (refresher) { clearInterval(refresher); refresher = null }
  }
  const begin = () => {
    if (settled) return
    void sendChatAction(chatId, 'typing')
    refresher = setInterval(() => {
      if (!settled) void sendChatAction(chatId, 'typing')
    }, 4500)
  }
  if (isCallback) starter = setTimeout(begin, 1200)
  else begin()
  try {
    return await fn()
  } finally {
    stop()
  }
}

/**
 * حذف یک پیام — نسخهٔ ۲۴.
 * کاربرد اصلی: پاک‌کردن پیامی که استاد Client Secret گوگل را در آن فرستاده،
 * تا در تاریخ گفتگو باقی نماند. best-effort و هرگز خطا نمی‌دهد.
 */
export async function deleteTelegramMessage(chatId: string, messageId: number): Promise<boolean> {
  try {
    const r = await tg('deleteMessage', { chat_id: chatId, message_id: messageId })
    return r.ok === true
  } catch {
    return false
  }
}

// ————————————————————————————————————————————————
//  نسخهٔ ۱۲ — کانال لاگ + منوی کامل دکمه‌ای + گفتگوی پیوسته استاد↔شاگرد
// ————————————————————————————————————————————————

/**
 * کانال لاگ: هر پیامی که به ربات برسد — حتی یک نقطه — به کانال فوروارد می‌شود.
 * فوروارد کامل (نه رونوشت) تا هویت فرستنده و رسانه سالم بماند.
 * ضدرفلود: سقف ~۲۰ فوروارد در دقیقه؛ سرریز به یک پیام ترکیبی بعداً می‌رود.
 * هیچ‌وقت خطا نمی‌دهد — جریان اصلی هرگز به کانال لاگ وابسته نیست.
 */
let logBucketMinute = 0
let logBucketCount = 0
const logOverflow: string[] = []

/** مرحلهٔ ۱۵ ممیزی — شمارهٔ تلفن/موبایل در متن‌های لاگ ماسک می‌شود */
export function maskPhones(s: string): string {
  return s.replace(/(\+?\d)[0-9]{5,}(\d)/g, '$1•••••$2')
}

/** توضیحِ نوع پیام برای لاگِ رویدادی — بدون هیچ محتوای خصوصی */
function logKindDesc(u: TelegramUpdate): string {
  return u.text
    ? `متن — ${u.text.length} نویسه`
    : u.media
      ? `${u.media.kind}` // عکس/صدا/سند — محتوای رسانه هرگز به بیرون نمی‌رود
      : 'رویداد'
}

export async function mirrorToLogChannel(u: TelegramUpdate): Promise<void> {
  try {
    const t = await getTelegram()
    if (!t?.botToken || !t.logChannelId) return

    // سبدِ دقیقه‌ای — سرریز را صف می‌کنیم
    const minute = Math.floor(Date.now() / 60_000)
    if (minute !== logBucketMinute) {
      logBucketMinute = minute
      logBucketCount = 0
      // تخلیهٔ صفِ سرریزِ دقیقهٔ قبل — یک پیام ترکیبی
      if (logOverflow.length > 0) {
        const batch = logOverflow.splice(0, 25)
        void tg('sendMessage', {
          chat_id: t.logChannelId,
          text: `⛔ (سقف دقیق پر بود — ${batch.length} پیام دیگر)\n` + batch.join('\n').slice(0, 3500),
        }).catch(() => {}) // ارسالِ در پس‌زمینه هرگز rejection بدون‌دست‌گیر نمی‌سازد
      }
    }
    logBucketCount++
    if (logBucketCount > 20) {
      if (logOverflow.length < 50) {
        // مرحلهٔ ۱۵ ممیزی — فقط رویداد: نام ماسک‌شده + نوع؛ متن خام هرگز
        logOverflow.push(`• ${maskPhones(u.chatName || String(u.chatId))}: ${logKindDesc(u)}`)
      }
      return
    }

    // مرحلهٔ ۱۵ ممیزی — کانال لاگ «رویداد» می‌گیرد نه محتوا: forwardMessageِ
    // متن/رسانهٔ خصوصیِ شاگرد حذف شد؛ فقط چه‌کسی/چه‌نوع/چقدر/کی + ماسک شماره
    const r = await tg('sendMessage', {
      chat_id: t.logChannelId,
      text: `• ${maskPhones(u.chatName || String(u.chatId))} [${u.chatId}] — ${logKindDesc(u)}`,
    })
    if (!r.ok && /chat not found|bot is not a member|kicked|not enough rights/i.test(r.description)) {
      // کانال لاگ از دسترس خارج شده — فقط یک رویداد ثبت می‌کنیم، اسپم نمی‌زنیم
      const lastWarn = logChannelWarnAt.get('w') || 0
      if (Date.now() - lastWarn > 6 * 3600_000) {
        logChannelWarnAt.set('w', Date.now())
        void logBotEvent({ kind: 'error', title: 'کانال لاگ پاسخ نمی‌دهد', chatId: t.logChannelId, detail: String(r.description).slice(0, 120) })
      }
    }
  } catch { /* لاگ هرگز جریان را نمی‌شکند */ }
}
const logChannelWarnAt = new Map<string, number>()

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

/** دکمه‌های شیشه‌ایِ استاندارد ربات — فقط برای اعضای ثبت‌شدهٔ کلاس فرستاده می‌شود */
export function mainKeyboard(): TgKeyboardButton[][] {
  return [
    [
      { text: '📚 تکالیف من', callbackData: 'mn:tasks' },
      { text: '📅 کلاس‌ها', callbackData: 'mn:clase' },
    ],
    [
      { text: '📖 مطالعه', callbackData: 'mn:study' },
      { text: '💳 مالی من', callbackData: 'mn:finanzas' },
    ],
    [
      { text: '📊 من', callbackData: 'mn:me' },
      { text: '⚙️ تنظیمات', callbackData: 'mn:settings' },
    ],
    [{ text: '🏠 خانه', callbackData: 'mn:home' }],
  ]
}

/** صفحهٔ دوم منوی شاگرد — همهٔ دستورها دکمه‌ای + بازگشت */
export function moreMenuKeyboard(): TgKeyboardButton[][] {
  return [
    [
      { text: '🗓 تقویم کلاس‌ها', callbackData: 'cal:0' },
      { text: '✅ حضور جلسات', callbackData: 'asistencia' },
    ],
    [
      { text: '📈 نمودار من', callbackData: 'grafica' },
      { text: '📊 پیشرفت من', callbackData: 'progreso' },
    ],
    [
      { text: '🗒 یادداشت‌ها', callbackData: 'notas' },
      { text: '🔕 حالت سکوت', callbackData: 'silencio' },
    ],
    [{ text: '🔙 بازگشت', callbackData: 'mn:me' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
  ]
}

/** منوی دکمه‌ای استاد — کارهای روزمره بدون هیچ دستور تایپی
 * دور ۳۴ (مرحلهٔ ۲۹): درخت پنل از bot-menu (منبع واحد) — دیگر کپی جدا نیست.
 * import پویا برای قطع چرخهٔ وابستگی (bot-menu خودش از telegram می‌خواند). */
export function teacherMenuButtons(): TgKeyboardButton[][] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { teacherPanelButtons } = require('./bot-menu') as typeof import('./bot-menu')
  return teacherPanelButtons()
}

/** ردیف بازگشت استاندارد (نسخهٔ ۲۶) — همهٔ صفحه‌های عمیق فقط «یک دکمهٔ بازگشت» دارند */
export function backRow(parent?: string): TgKeyboardButton[][] {
  return parent
    ? [[{ text: '🔙 بازگشت', callbackData: `mn:${parent}` }, { text: '🏠 خانه', callbackData: 'mn:home' }]]
    : [[{ text: '🏠 خانه', callbackData: 'mn:home' }]]
}

/** گیت دسترسی شاگرد برای callback/دستورها — true یعنی «رد شد و پیام داد» */
async function permGateChat(u: TelegramUpdate, key: string): Promise<boolean> {
  const s = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true, permissions: true },
  })
  if (!s) return false // استاد/غریبه — گیتِ نقش جای دیگر
  const { denyIfCant } = await import('./bot-menu')
  // دور ۱: امضای تازه — u کامل پاس می‌شود تا در callback فقط توست بدهد (نه پیام تازه)
  return denyIfCant(u, s, key)
}

/** منوی اصلیِ متناسب با هر گفتگو — استاد منوی استاد می‌بیند، شاگرد منوی فیلترشده با دسترسی‌های خودش */
export async function menuKeyboardFor(chatId: string): Promise<TgKeyboardButton[][]> {
  const t = await getTelegram()
  if (t?.teacherChatId && chatId === t.teacherChatId) return teacherMenuButtons()
  const s = await db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, permissions: true },
  })
  if (s) {
    const { studentHomeKeyboard } = await import('./bot-menu')
    const { studentPerms } = await import('./permissions')
    return studentHomeKeyboard(studentPerms(s))
  }
  return [
    [{ text: '🪪 آیدی من', callbackData: 'myid' }],
    [{ text: '❓ راهنما', callbackData: 'mn:help' }],
  ]
}

/** پیامِ منوی اصلی — با دکمه‌های متناسب با نقش فرستنده و دسترسی‌های شاگرد */
export async function sendMenuMessage(u: TelegramUpdate): Promise<void> {
  const { renderMenu } = await import('./bot-menu')
  await renderMenu(u, 'home')
}

/** ویرایش یک پیامِ قبلی — برای به‌روزکردن پیامِ تایید بعد از پاسخ شاگرد */
export async function editTelegramMessage(
  chatId: string,
  messageId: number,
  html: string,
  opts?: { keyboard?: TgKeyboardButton[][] }
): Promise<boolean> {
  try {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      // دور ۱: کیبورد همیشه فرستاده می‌شود — وقتی کیبورد تازه‌ای نیست، آرایهٔ خالی
      // دکمه‌های قدیمیِ پیام را پاک می‌کند (قبلاً دکمه‌های scon/srej پس از تایید زنده می‌ماندند)
      reply_markup: {
        inline_keyboard: (opts?.keyboard ?? []).map((row) =>
          row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.callbackData || 'noop' }))
        ),
      },
    }
    const r = await tg('editMessageText', payload)
    if (r.ok) return true
    const d = String(r.description || '')
    // ویرایشِ بی‌تغییر و پیامِ پاک‌شده خطا نیستند — بی‌صدا رد می‌شوند
    if (d.includes('message is not modified')) return true
    // پیام خیلی قدیمی است و ویرایش نمی‌شود — به‌جایش پیام تازه می‌فرستیم
    if (d.includes('message to edit not found') || d.includes('MESSAGE_ID_INVALID')) {
      return (await sendCore(chatId, html, opts)).ok
    }
    return false
  } catch (e) {
    const err = e as Error
    console.warn('[telegram] edit error:', err?.name, String(err?.message || '').slice(0, 120))
    return false
  }
}

/* ————————————————————————————————————————————————
 * نسخهٔ ۳۲ — پنل یگانه (گوشیِ تمیز):
 * فقط و فقط یک پنل دکمه‌ای در هر گفتگو زنده می‌ماند.
 *  • دکمهٔ شیشه‌ای → همان پیام ویرایش می‌شود (پنل تازه نمی‌سازد)
 *  • پنل تازه (متن/دستور) → پنلِ قبلیِ همان گفتگو «خودکار حذف» می‌شود
 *  • پیام بدون کیبورد = پیام ساده؛ نه پنل شمرده می‌شود نه دکمه می‌گیرد
 * شناسهٔ پنل‌ها در Setting «telegramPanels» ذخیره می‌شود تا ری‌استارت هم انباشته نکند.
 * ———————————————————————————————————————————————— */
const panelMsgIds = new Map<string, number>()
let panelIdsLoaded = false

async function loadPanelIds(): Promise<void> {
  if (panelIdsLoaded) return
  panelIdsLoaded = true
  try {
    const raw = (await getSetting<Record<string, number>>('telegramPanels')) || {}
    for (const [k, v] of Object.entries(raw)) if (v && Number.isFinite(v)) panelMsgIds.set(k, v)
  } catch { /* دفترچه پنل‌ها در دسترس نیست — ادامه با نقشهٔ خالی */ }
}

/** ثبت پنلِ تازه + حذف خودکار پنلِ قبلی همان گفتگو */
async function rememberPanelMsg(chatId: string, messageId: number | undefined): Promise<void> {
  if (!messageId) return
  await loadPanelIds()
  const prev = panelMsgIds.get(chatId)
  if (prev === messageId) return // همان پنل است — نوشتن دیتابیس لازم نیست
  panelMsgIds.set(chatId, messageId)
  if (prev && prev !== messageId) {
    void deleteTelegramMessage(chatId, prev).catch(() => {})
  }
  // ذخیرهٔ پایدار (هر ناوبری منو حداکثر یک نوشتن)
  try {
    const raw: Record<string, number> = {}
    for (const [k, v] of panelMsgIds) raw[k] = v
    await setSetting('telegramPanels', raw)
  } catch { /* ذخیرهٔ دفترچهٔ پنل اختیاری است */ }
}

/**
 * ——— تحویل‌دهندهٔ یکپارچهٔ پنل‌ها ———
 * کیبورد نیامده = پیام ساده بدون دکمه (قاعدهٔ نسخهٔ ۳۲؛ منوی ضمنی حذف شد).
 * کیبورد آمده = پنل: در callback همان پیام ویرایش می‌شود، وگرنه پیام تازه
 * می‌فرستد و پنل قبلی همان گفتگو را خودکار پاک می‌کند (پنل یگانه).
 */
export async function deliverPanel(
  u: TelegramUpdate,
  html: string,
  keyboard?: TgKeyboardButton[][]
): Promise<void> {
  const kb: TgKeyboardButton[][] = keyboard || []
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, html, { keyboard: kb })) {
      if (kb.length > 0) await rememberPanelMsg(u.chatId, u.messageId)
      return
    }
    // ویرایش نشد — پنل کهنه حذف می‌شود تا با پیام تازه روی هم ننشینند
    await deleteTelegramMessage(u.chatId, u.messageId)
  }
  const r = await sendTelegramHtml(u.chatId, html, { keyboard: kb.length > 0 ? kb : undefined })
  // دور ۴۱ — ثبت پنل داخل sendCoreInner انجام می‌شود (keyboard همراه بود)؛
  // این سطرِ پشتیبان دور ۳۰ ترمیم شد: شرطِ قدیمی (!r.messageId) هرگز صدا زده
  // نمی‌شد (منطق وارونه) — ثبتِ اینجا هم‌اکنون صحیح و بی‌ضرر است (rememberPanelMsg
  // با ثبتِ sendCoreInner یکی است و دوباره نمی‌نویسد).
  if (r.ok && kb.length > 0 && r.messageId) await rememberPanelMsg(u.chatId, r.messageId)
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

/** این گفتگو عضو کلاس است؟ (شاگردِ ثبت‌شده، والد، خودِ استاد یا چنل کلاس) */
async function chatAuthorized(chatId: string): Promise<boolean> {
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
function sweepStrangerMaps(): void {
  const cutoff = Date.now() - 24 * 3600_000
  for (const [k, v] of strangerLoggedAt) if (v < cutoff) strangerLoggedAt.delete(k)
  for (const [k, v] of strangerRepliedAt) if (v < cutoff) strangerRepliedAt.delete(k)
}

/** پیامِ «درِ بسته» برای غریبه‌ها — ربات فقط برای شاگردهای ثبت‌شدهٔ کلاس فعال است. */
async function replyStrangerGate(u: TelegramUpdate): Promise<void> {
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
async function isChatAllowedForStudent(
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

/** دستور /tareas — تکالیف بازِ خود شاگرد یا فرزندانِ والد (با دکمهٔ جزئیات هر تکلیف) */
async function handleTasksCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    // اینجا فقط استاد/چنل می‌رسد — غریبه‌ها در گیتِ ورود جواب گرفته‌اند
    await deliverPanel(u, 'این بخش برای شاگردها و والدینِ کلاس است 🙏')
    return
  }
  if (who.role === 'student') {
    const lines = await studentTaskLines(who.id, who.name)
    const keyboard = await taskPickerKeyboard(who.id)
    await deliverPanel(u, `<b>📚 تکالیف بازِ ${escapeTelegramHtml(who.name)}</b>\n\n${lines.join('\n')}`, keyboard || undefined)
    return
  }
  // والد — تکالیف همهٔ فرزندان
  const blocks: string[] = []
  for (const kid of who.kids) {
    const lines = await studentTaskLines(kid.id, kid.name)
    blocks.push(`<b>📚 ${escapeTelegramHtml(kid.name)}</b>\n${lines.join('\n')}`)
  }
  await deliverPanel(u, blocks.join('\n\n'))
}

/** دکمه‌های انتخاب تکلیف باز (برای جزئیات/چک‌لیست/تحویل) — ۱۴/۱۳ */
async function taskPickerKeyboard(studentId: string, onlyPending = false): Promise<TgKeyboardButton[][] | null> {
  const tasks = await db.task.findMany({
    where: { studentId, status: onlyPending ? 'pending' : { in: ['pending', 'submitted'] } },
    orderBy: { dueDate: 'asc' },
    take: 8,
    select: { id: true, title: true },
  })
  if (tasks.length === 0) return null
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < tasks.length; i += 2) {
    rows.push(
      tasks.slice(i, i + 2).map((t) => ({
        text: t.title.length > 28 ? t.title.slice(0, 27) + '…' : t.title,
        callbackData: `tk:${t.id}`,
      }))
    )
  }
  // بازگشت استاندارد (نسخهٔ ۲۶): یک دکمهٔ بازگشت به «تکالیف»
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
  return rows
}

/** آیدی عددی — لمس‌برای‌کپی (از دکمهٔ 🪪 یا متن) */
async function handleMyIdCommand(u: TelegramUpdate): Promise<void> {
  await deliverPanel(
    u,
    [
      '<b>🪪 آیدی عددی تلگرام تو</b>',
      `<code>${escapeTelegramHtml(u.chatId)}</code>`,
      '',
      'روی عدد بزن تا کپی شود — این عدد را برای استاد بفرست تا اعلانهای کلاست را فعال کند.',
    ].join('\n')
  )
}

/**
 * دور ۵۳ — /whoami: ربات از دید خودش می‌گوید فرستنده کیست.
 * استاد/شاگرد/والد/ناشناس + آیدی عددی. سنجش «من تو را می‌شناسم» همین‌جاست.
 */
async function handleWhoAmI(u: TelegramUpdate, t: TelegramSettings | null): Promise<void> {
  const lines: string[] = []
  // دور ۵۴ — مالکِ کد-قفل: حتی بدون ردیف تنظیمات تلگرام شناخته می‌شود
  if (isOwnerChat(u.chatId)) {
    const teacherName = await getTeacherName()
    lines.push(`<b>👤 تو ${escapeTelegramHtml(teacherName)} هستی — استاد من و مالک کلاس.</b>`)
    lines.push('اعلان تکالیف و نمره‌ها و پیام شاگردها همینجا پیش تو می‌آید. 🧑‍🏫')
    lines.push('<i>شناسایی تو در کدِ خودِ ربات قفل شده و هیچ‌وقت عوض نمی‌شود.</i>')
  } else if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    const teacherName = await getTeacherName()
    lines.push(`<b>👤 تو ${escapeTelegramHtml(teacherName)} هستی — استاد من.</b>`)
    lines.push('اعلان تکالیف و نمره‌ها و پیام شاگردها همینجا پیش تو می‌آید. 🧑‍🏫')
  } else {
    const student = await db.student.findFirst({
      where: { telegramChatId: u.chatId, archived: false },
      select: { name: true },
    })
    if (student) {
      lines.push(`<b>👤 تو ${escapeTelegramHtml(student.name)} هستی — شاگرد کلاس.</b>`)
    } else {
      const kids = await db.student.findMany({
        where: { parentChatId: u.chatId, archived: false },
        select: { name: true },
        take: 5,
      })
      if (kids.length > 0) {
        lines.push(`<b>👤 تو والدِ ${escapeTelegramHtml(kids.map((k) => k.name).join(' و '))} هستی.</b>`)
      } else {
        lines.push('<b>👤 هنوز تو را نشناخته‌ام.</b>')
        lines.push('اگر شاگردی: کد اتصال کلاست را با /start بفرست. اگر استادی: کد شناسایی استاد را از پنل بگیر و همینجا بفرست.')
      }
    }
  }
  lines.push('')
  lines.push(`<code>${escapeTelegramHtml(u.chatId)}</code>`)
  await deliverPanel(u, lines.join('\n'))
}

/**
 * دور ۴۱ — دستور /drive (فقط استاد):
 *  • وصل نیست → لینک اتصال گوگل (کلیدها داخل کد) همین‌جا می‌رسد؛
 *    با یک ضربه به گوگل اجازه می‌دهد و کل جریان (بکاپ/تکالیف/درایو شاگردها) روشن می‌شود.
 *  • وصل است → آزمایش زندهٔ توکن تازه‌سازی.
 */
async function handleDriveCommand(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    await sendTelegramHtml(u.chatId, '☁️ این دستور فقط برای استاد است.')
    return
  }
  const { getDrive, getPublicBaseUrl } = await import('./settings')
  const drive = await getDrive()
  if (!drive?.clientId || !drive.clientSecret) {
    await sendTelegramHtml(u.chatId, '☁️ کلیدهای گوگل نه در کد و نه در تنظیمات پیدا شدند.')
    return
  }
  if (drive.refreshToken) {
    try {
      const { getAccessToken } = await import('./drive')
      await getAccessToken(drive)
      await sendTelegramHtml(
        u.chatId,
        '☁️ <b>اتصال گوگل درایو سالم است ✅</b>\nبکاپ‌ها و تکالیف بچه‌ها روی درایو خودت ذخیره می‌شوند.'
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      await sendTelegramHtml(
        u.chatId,
        [
          '☁️ اتصال درایو زنده نیست 🙈',
          'از پنل ← تنظیمات ← «اتصال به گوگل درایو» دوباره اجازه بده.',
          `<i>${escapeTelegramHtml(String(msg).slice(0, 100))}</i>`,
        ].join('\n')
      )
    }
    return
  }
  // وصل نیست → لینک اتصال (redirect_uri = آدرس عمومی ثبت‌شده در گوگل)
  try {
    const { buildAuthUrl } = await import('./drive')
    const base = (await getPublicBaseUrl()) || 'https://daftar-kelas-md6f.zai-ai.site'
    const url = buildAuthUrl(drive, base)
    await sendTelegramHtml(
      u.chatId,
      [
        '☁️ <b>اتصال گوگل درایو</b>',
        '',
        'کلیدها از قبل داخل کد آماده‌اند — فقط دکمهٔ زیر را بزن، به حساب گوگل خودت اجازه بده و تمام:',
        'بعد از اجازه، بکاپ‌ها و تکالیف بچه‌ها روی درایو خودت ذخیره می‌شوند.',
      ].join('\n'),
      { keyboard: [[{ text: '☁️ اتصال به گوگل درایو', url }]] }
    )
  } catch (e) {
    console.warn('[telegram] /drive error', e)
    await sendTelegramHtml(u.chatId, '☁️ ساخت لینک اتصال الان نشد — از پنل ← تنظیمات دوباره تلاش کن.')
  }
}

/** راهنما (دکمه‌ای — فاز پنل‌ها: فهرست دستورها حذف شد، همه‌چیز از 🏠 خانه) */
async function handleHelpCommand(u: TelegramUpdate): Promise<void> {
  const teacherName = await getTeacherName()
  const bot = await getBotUsername()
  const botLine = bot ? `@${bot}` : 'ربات کلاس'
  const who = await whoIsChat(u.chatId)
  const connected = who
    ? who.role === 'student'
      ? `\n✅ تو به‌عنوان شاگرد فعال هستی (${escapeTelegramHtml(who.name)})`
      : `\n✅ تو به‌عنوان والد فعال هستی (${escapeTelegramHtml(who.kids.map((k) => k.name).join('، '))})`
    : ''
  await deliverPanel(
    u,
    [
      `سلام! من ${escapeTelegramHtml(botLine)} هستم — دستیار کلاس اسپانیاییِ ${escapeTelegramHtml(teacherName)}.`,
      connected,
      '',
      '<b>همهٔ کارها دکمه‌ای‌اند — از 🏠 خانه شروع کن:</b>',
      '• 📚 تکالیف: چک‌لیست، تایمر، درخواست تمدید و تحویل فایل/عکس/ویس',
      '• 📅 کلاس‌ها: وقت بعدی، تقویم و تایید جابه‌جایی',
      '• 📖 مطالعه: متن روزانه (با فیدبک AI)، فلش‌کارت لغات، آزمون و کتابخانه',
      '• 💳 مالی: بدهی و ثبت پرداخت با رسید',
      '• 📊 من: پیشرفت، نمودار، حضور و یادداشت‌ها',
      '• ⚙️ تنظیمات: حالت سکوت، پنل وب و گوگل درایو',
      '',
      'پیام آزادت هم مستقیم به استاد می‌رسد.',
      '',
      `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
    ].filter((x) => x !== undefined && x !== '').join('\n')
  )
}

/** /start بدون کد — خوش‌آمد شخصی‌سازی‌شده (غریبه‌ها در گیتِ ورود جواب خودشان را گرفته‌اند) */
async function handleStartNoCode(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (who) {
    const name = who.role === 'student' ? who.name : who.kids.map((k) => k.name).join('، ')
    await sendTelegramHtml(
      u.chatId,
      `سلام ${escapeTelegramHtml(name)} 👋\nفعال هستی و همهچیز مرتب است — منوی دکمه‌ای زیر همهٔ کارها را دارد.`,
      { keyboard: await menuKeyboardFor(u.chatId) }
    )
    return
  }
  // دور ۵۴ — خودِ مالک: شناسایی کد-قفل، بدون هیچ شرط و بدون DB
  if (isOwnerChat(u.chatId)) {
    await rememberSeenChat(u, 'استاد')
    await sendTelegramHtml(
      u.chatId,
      'سلام <b>استاد</b> عزیز 👋\nمن شما را می‌شناسم — این گفتگو برای همیشه «گفتگوی استاد» من است و هیچ چیزی نمی‌تواند آن را تغییر دهد.\nاعلان تکالیف و نمره‌ها، پیام شاگردها و همهٔ پنل مدیریت همین‌جا می‌آید.\n\n<i>مطمئن می‌خواهی باشی؟</i> <code>/whoami</code> بفرست.',
      { keyboard: await menuKeyboardFor(u.chatId) }
    )
    return
  }
  // خودِ استاد یا چنل کلاس
  await sendTelegramHtml(
    u.chatId,
    'سلام استاد 👋 ربات کلاس آماده است — اعلان‌ها همین‌جا می‌رسند و همه‌ٔ کارهای مدیریت هم دکمه‌ای‌اند.',
    { keyboard: await menuKeyboardFor(u.chatId) }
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
        'کد تازه را از استاد بگیر، یا آیدی عددی‌ات را برایش بفرست تا خودش در پروفایلت ثبت کند:',
        `<code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n')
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
 *  غریبه (آیدی ثبت‌نشده) → فقط آیدی عددی خودش (۲۴ ساعت یک‌بار) — ربات برای او خاموش است
 */
export async function processUpdate(u: TelegramUpdate): Promise<{ matched: string | null }> {
  if (!markProcessed(u.updateId)) return { matched: null }

  // ——— دور ۵۴ — ارسال چندفایلی در حالت Poll هم مثل وب‌هوک ———
  // مسیر وب‌هوک (telegram-ha) پیش از پردازش، pending چندفایلی را چک می‌کند؛
  // مسیر Poll این چک را نداشت و رسانه‌های شاگردِ در-جریانِ چندفایلی به مسیر
  // تک‌فایلی می‌رفت. دستورها (متن با «/») همیشه رد می‌شوند تا /cancel و /menu کار کنند.
  if (!u.isCallback) {
    try {
      const sm = await import('./submission-multi')
      if (u.media && (await sm.checkPendingSubmission(u))) return { matched: 'mf' }
      if (u.text && !u.text.startsWith('/') && (await sm.checkPendingSubmissionText(u))) return { matched: 'mf' }
    } catch { /* ماژول اختیاری است */ }
  }

  // ——— کانال لاگ (نسخهٔ ۱۲): هر پیام کاربر — حتی یک نقطه — به کانال می‌رود ———
  if (!u.isCallback) void mirrorToLogChannel(u)

  // ——— دکمهٔ شیشه‌ای: اول چرخشِ «در حال بارگذاری» بسته شود، بعد محتوا ———
  if (u.isCallback) {
    const data = u.text
    // دکمه‌های بی‌کنش (noop) — فقط چرخشِ «در حال بارگذاری» بسته شود (نسخهٔ ۲۸)
    if (data === 'noop') { void answerCallback(u); return { matched: null } }
    // /myid برای همه باز است — پلِ فعال‌سازیِ شاگرد جدید (عددش را برای استاد می‌فرستد)
    if (data === 'myid') { void answerCallback(u); await handleMyIdCommand(u); return { matched: null } }
    // ——— منوی تو در تو (نسخهٔ ۱۴): mn:<page> | دسترسی‌ها pt: | تست AI ———
    // دور ۵۵ — جراحیِ دکمه‌های مرده (شمارهٔ ۱):
    //  • صفحه‌های با آندرلاین (bstudent_sessions/bstudent_tasks) هرگز match نمی‌شدند
    //  • آرگومانِ چندبخشی (bsessset:<id>:<status>) به‌خاطر $ پایانی رد می‌شد
    // گروه صفحه حالا [a-z][a-z0-9_]* است و آرگومان اجازهٔ «:» دارد
    // (bot-menu برای bsessset آرگومان را خودش با split(':') باز می‌کند).
    const mnm = /^mn:([a-z][a-z0-9_]*)(?::([A-Za-z0-9_:-]+))?$/.exec(data)
    if (mnm) {
      // دور ۱: حرکت در منو یعنی کاربر از فلوی نیمه‌کاره منصرف شده — وضعیت گفتگوی
      // قدیمی (مثل «دلیل غیبت را بنویس») پاک می‌شود تا پیام آزاد بعدی ثبت غیبت نشود.
      dropConversation(u.chatId)
      const { handleMenuCallback } = await import('./bot-menu')
      await handleMenuCallback(u, mnm[1], mnm[2])
      return { matched: null }
    }
    // ——— گوگل درایو شخصی شاگرد (نسخهٔ ۱۵): قطع اتصال ———
    if (data === 'gdrive:disconnect') {
      const { handleDriveDisconnect } = await import('./bot-menu')
      await handleDriveDisconnect(u)
      return { matched: null }
    }
    const ptm = /^pt:([A-Za-z0-9_-]+):([a-z]+)$/.exec(data)
    if (ptm) {
      const tgSet = await getTelegram()
      if (tgSet?.teacherChatId && u.chatId === tgSet.teacherChatId) {
        const { handlePermToggle } = await import('./bot-menu')
        await handlePermToggle(u, ptm[1], ptm[2])
      } else void answerCallback(u, '🔒 فقط استاد')
      return { matched: null }
    }
    const ptam = /^ptall:([A-Za-z0-9_-]+):(on|off)$/.exec(data)
    if (ptam) {
      const tgSet = await getTelegram()
      if (tgSet?.teacherChatId && u.chatId === tgSet.teacherChatId) {
        const { handlePermAll } = await import('./bot-menu')
        await handlePermAll(u, ptam[1], ptam[2] === 'on')
      } else void answerCallback(u, '🔒 فقط استاد')
      return { matched: null }
    }
    // ——— فاز پنل‌ها: قابلیت‌های ربات — روشن/خاموش (فقط استاد) ———
    const ftm = /^ft:([a-z]+)$/.exec(data)
    if (ftm) {
      const tgSet = await getTelegram()
      if (tgSet?.teacherChatId && u.chatId === tgSet.teacherChatId) {
        const { handleFeatureToggle } = await import('./bot-menu')
        await handleFeatureToggle(u, ftm[1])
      } else void answerCallback(u, '🔒 فقط استاد')
      return { matched: null }
    }
    // دکمه‌های اصلی فقط برای اعضای ثبت‌شدهٔ کلاس (mn:aiprobe بالا در handleMenuCallback اداره می‌شود)
    if (data === 'tasks' || data === 'help' || data === 'clase') {
      if (await chatAuthorized(u.chatId)) {
        if (data === 'tasks' && (await permGateChat(u, 'tasks'))) return { matched: null }
        if (data === 'clase' && (await permGateChat(u, 'clase'))) return { matched: null }
        // فاز پنل‌ها: دکمه‌های قدیمی به همان صفحه‌های mn: می‌روند تا در همان
        // پیام ویرایش شوند — نه اینکه هر بار پنل/پیام تازه ساخته شود
        void answerCallback(u)
        dropConversation(u.chatId)
        const { handleMenuCallback } = await import('./bot-menu')
        await handleMenuCallback(u, data)
      } else {
        void answerCallback(u, '🔒 فقط برای شاگردان کلاس فعال است')
        await rememberSeenChat(u)
        await replyStrangerGate(u)
      }
      return { matched: null }
    }
    // ——— نسخهٔ ۴: پیشرفت و نمودار ———
    if (data === 'progreso') { if (await permGateChat(u, 'progreso')) return { matched: null }; void answerCallback(u); await handleProgresoCommand(u); return { matched: null } }
    if (data === 'grafica') { if (await permGateChat(u, 'progreso')) return { matched: null }; void answerCallback(u, 'در حال رسم نمودار…'); await handleGraficaCommand(u); return { matched: null } }
    // ——— منوی کامل دکمه‌ای (نسخهٔ ۱۲) — همهٔ دستورها دکمه شیشه‌ای دارند ———
    if (data === 'asistencia') { if (await permGateChat(u, 'progreso')) return { matched: null }; void answerCallback(u); await handleAsistenciaCommand(u); return { matched: null } }
    if (data === 'notas') { if (await permGateChat(u, 'notas')) return { matched: null }; void answerCallback(u); await handleNotasCommand(u); return { matched: null } }
    if (data === 'silencio') { void answerCallback(u); await handleSilencioCommand(u); return { matched: null } }
    // دکمه‌های سریع حالت سکوت (نسخهٔ ۲۶)
    const silq = /^silencio:(\d+)$/.exec(data)
    if (silq) {
      void answerCallback(u, 'اعمال شد')
      u.text = `/silencio ${silq[1]}`
      await handleSilencioCommand(u)
      return { matched: null }
    }
    // ——— فاز پنل‌ها: نکتهٔ تازه / پاک‌کردن نکته‌ها — دکمه‌های صفحهٔ یادداشت‌ها ———
    if (data === 'notanew') {
      void answerCallback(u)
      const who = await whoIsChat(u.chatId)
      if (!who || who.role !== 'student') {
        void answerCallback(u, 'دفترچهٔ نکات برای شاگردهاست 🙏')
        return { matched: null }
      }
      dropConversation(u.chatId)
      setConversation(u.chatId, 'student_note', '')
      await deliverPanel(u, '📝 <b>نکتهٔ تازه</b>\n\nنکته‌ات را همین‌جا بنویس — در دفترچهٔ‌ات ذخیره می‌شود.', backRow('me'))
      return { matched: null }
    }
    if (data === 'notaswipe') {
      void answerCallback(u, 'پاک شد')
      const who = await whoIsChat(u.chatId)
      if (who?.role === 'student') {
        await db.studentNote.deleteMany({ where: { studentId: who.id } })
        await deliverPanel(u, 'همهٔ نکته‌هایت پاک شد 🧹', backRow('me'))
      }
      return { matched: null }
    }
    if (data === 'biblioteca') { if (await permGateChat(u, 'biblioteca')) return { matched: null }; void answerCallback(u); await handleBibliotecaCommand(u, ''); return { matched: null } }
    if (data === 'entregar') { if (await permGateChat(u, 'tasks')) return { matched: null }; void answerCallback(u); await handleEntregarCommand(u); return { matched: null } }
    if (data === 'menu:main' || data === 'menu:more') {
      void answerCallback(u)
      // نسخهٔ ۲۸: همان پیام ویرایش می‌شود (نه پیام تازه) — اگر ویرایش ممکن نشد، منوی تازه می‌آید
      const target = data === 'menu:main' ? 'home' : 'me'
      dropConversation(u.chatId)
      try {
        const { handleMenuCallback } = await import('./bot-menu')
        await handleMenuCallback(u, target)
      } catch (e) {
        console.warn('[telegram] menu edit-in-place failed — fallback to renderMenu', e)
        const { renderMenu } = await import('./bot-menu')
        await renderMenu(u, target)
      }
      return { matched: null }
    }
    // ——— دور ۳۵ (چت v2): اینباکس گفتگوهای استاد ———
    if (data === 'chatinbox') {
      const tgGate = await getTelegram()
      if (!tgGate?.teacherChatId || u.chatId !== tgGate.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u)
      await handleChatInbox(u)
      return { matched: null }
    }
    // بازکردن گفتگوی یک شاگرد از اینباکس: chopen:<studentId>
    const chom = /^chopen:(.+)$/.exec(data)
    if (chom) {
      const tgGate = await getTelegram()
      if (!tgGate?.teacherChatId || u.chatId !== tgGate.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u)
      await handleChatOpen(u, chom[1])
      return { matched: null }
    }
    // پاسخ سریع استاد: qr:<studentId>:<idx> — جواب‌های آمادهٔ پرتکرار
    const qrm = /^qr:(.+):(\d+)$/.exec(data)
    if (qrm) {
      const tgGate = await getTelegram()
      if (!tgGate?.teacherChatId || u.chatId !== tgGate.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u, 'فرستاده شد ✈️')
      await handleQuickReply(u, qrm[1], parseInt(qrm[2], 10))
      return { matched: null }
    }
    // رسید خواندن از سمت شاگرد: chseen (شاگرد گفتگو را باز کرد → پیام‌های استاد خوانده شد)
    if (data === 'chseen') {
      const who = await whoIsChat(u.chatId)
      if (who?.role === 'student') {
        try {
          await db.chatMessage.updateMany({
            where: { studentId: who.id, sender: 'teacher', readByStudent: false },
            data: { readByStudent: true },
          })
        } catch { /* بی‌صدا */ }
      }
      void answerCallback(u, 'خوانده شد')
      return { matched: null }
    }
    // ——— گفتگوی پیوستهٔ استاد↔شاگرد (نسخهٔ ۱۲) — پایان/ادامه فقط با استاد ———
    if (data === 'teacher_chat_end') {
      const tgGate = await getTelegram()
      if (!tgGate?.teacherChatId || u.chatId !== tgGate.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u, 'گفتگو پایان یافت')
      await clearTeacherReplyTarget()
      dropConversation(u.chatId)
      await sendTelegramHtml(u.chatId, '✅ گفتگو پایان یافت. برای شروع گفتگوی تازه از «👥 شاگردها» شاگرد را انتخاب کن.', { keyboard: teacherMenuButtons() })
      return { matched: null }
    }
    if (data === 'menu:chatcontinue') {
      const tgGate = await getTelegram()
      if (!tgGate?.teacherChatId || u.chatId !== tgGate.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u)
      const target = await getTeacherReplyTarget()
      if (target) {
        setConversation(u.chatId, 'teacher_reply', target.chatId)
        await sendTelegramHtml(u.chatId, `✍️ متن پیام برای <b>${escapeTelegramHtml(target.name)}</b> را بفرست — گفتگو ادامه دارد.`)
      } else {
        await sendTelegramHtml(u.chatId, 'گفتگویی باز نیست — از «👥 شاگردها» شاگرد را انتخاب کن.', { keyboard: teacherMenuButtons() })
      }
      return { matched: null }
    }
    // ——— ثبت کانال لاگ با فوروارد از کانال (نسخهٔ ۱۲) ———
    const lset = /^logchset:(.+)$/.exec(data)
    if (lset) {
      void answerCallback(u, 'در حال ثبت…')
      const t2 = await getTelegram()
      if (!t2?.teacherChatId || u.chatId !== t2.teacherChatId) { void answerCallback(u, '🔒 فقط استاد'); return { matched: null } }
      const ch = lset[1]
      const test = await tg('sendMessage', { chat_id: ch, text: '✅ این کانال به‌عنوان «کانال لاگ» دفتر کلاس ثبت شد — از همین لحظه همهٔ پیام‌های کاربران (حتی یک نقطه) اینجا فوروارد می‌شود.' })
      if (test.ok) {
        await saveTelegram({ logChannelId: ch })
        await sendTelegramHtml(u.chatId, '✅ کانال لاگ ثبت شد. پیام‌ها از همین حالا فوروارد می‌شوند.', { keyboard: teacherMenuButtons() })
      } else {
        await sendTelegramHtml(u.chatId, `ثبت نشد: <code>${escapeTelegramHtml(test.description.slice(0, 140))}</code>\n<i>اول ربات را ادمین کانال کن، بعد دوباره امتحان کن.</i>`, { keyboard: teacherMenuButtons() })
      }
      return { matched: null }
    }
    if (data === 'logchno') { void answerCallback(u); return { matched: null } }
    const calm = /^cal:(-?\d+)$/.exec(data)
    if (calm) { void answerCallback(u); await handleCalCommand(u, parseInt(calm[1], 10)); return { matched: null } }
    // ——— جزئیات تکلیف + چک‌لیست تعاملی (۱۴/۱۸) ———
    const tkm = /^tk:(.+)$/.exec(data)
    if (tkm) { void answerCallback(u, '…'); await handleTaskDetailCallback(u, tkm[1]); return { matched: null } }
    const tkim = /^tki:(.+)$/.exec(data)
    if (tkim) { await handleItemToggleCallback(u, tkim[1]); return { matched: null } }
    // ——— تایمر تمرین (۱۶) ———
    const tts = /^ttstart:(.+)$/.exec(data)
    if (tts) { void answerCallback(u, 'تایمر شروع شد ⏱'); await handleTimerStart(u, tts[1]); return { matched: null } }
    const ttp = /^ttstop:(.+)$/.exec(data)
    if (ttp) { void answerCallback(u, 'در حال ثبت…'); await handleTimerStop(u, ttp[1]); return { matched: null } }
    // ——— درخواست تعویق مهلت (۱۷) ———
    const exm = /^treqext:(.+)$/.exec(data)
    if (exm) { void answerCallback(u); await handleExtRequestCallback(u, exm[1]); return { matched: null } }
    const exok = /^extok:(.+):(\d+)$/.exec(data)
    if (exok) { void answerCallback(u, 'مهلت تمدید شد ✅'); await handleExtDecision(u, exok[1], parseInt(exok[2], 10), true); return { matched: null } }
    const exno = /^extno:(.+)$/.exec(data)
    if (exno) { void answerCallback(u, 'رد شد'); await handleExtDecision(u, exno[1], 0, false); return { matched: null } }
    // ——— تحویل از تلگرام (۱۳) ———
    const entm = /^ent:(.+)$/.exec(data)
    if (entm) { void answerCallback(u); await handleEntregarPick(u, entm[1]); return { matched: null } }
    // ——— ارسال منبع کتابخانه (۷۷) ———
    const resm = /^res:(.+)$/.exec(data)
    if (resm) { void answerCallback(u, 'در حال ارسال فایل…'); await handleResourceSend(u, resm[1]); return { matched: null } }
    // ——— نسخهٔ ۳۳: فایل آزاد شاگرد → استاد (رسانهٔ در انتظار، بدون تکلیف) ———
    if (data === 'ff:1') {
      void answerCallback(u, 'در حال ارسال به استاد…')
      const who = await whoIsChat(u.chatId)
      if (!who || who.role !== 'student') {
        void answerCallback(u, '🔒 فقط برای شاگردها')
        return { matched: null }
      }
      const media = takePendingMedia(u.chatId)
      if (!media) {
        await deliverPanel(u, 'فایلی در انتظار نیست — اول فایل را بفرست، بعد این دکمه را بزن.')
        return { matched: null }
      }
      await sendFreeMediaToTeacher(u, who, media)
      return { matched: null }
    }
    // ——— پاسخ سریع استاد (۵۵) ———
    const repm = /^reply:(.+)$/.exec(data)
    if (repm) { void answerCallback(u); await handleReplyCallback(u, repm[1]); return { matched: null } }
    // ——— نظرسنجی پایان جلسه (۳۱) ———
    const fbm = /^fb([1-5]):(.+)$/.exec(data)
    if (fbm) { void answerCallback(u, 'ثبت شد ⭐'); await handleSurveyRating(u, parseInt(fbm[1], 10), fbm[2]); return { matched: null } }
    const fbqm = /^fbq:(.+)$/.exec(data)
    if (fbqm) {
      void answerCallback(u)
      const session = await db.session.findUnique({ where: { id: fbqm[1] }, include: { student: true } })
      if (session && (await isChatAllowedForStudent(u.chatId, session.student))) {
        setConversation(u.chatId, 'session_feedback', session.id)
        await sendTelegramHtml(u.chatId, 'نظرت را همین‌جا بنویس ✍️')
      }
      return { matched: null }
    }
    // ——— نظرسنجی خودکار پس از کلاس (نسخهٔ ۲۵): «برگزار نشد» → خبر به استاد ———
    const fbnm = /^fbno:(.+)$/.exec(data)
    if (fbnm) {
      void answerCallback(u, 'ثبت شد')
      const session = await db.session.findUnique({ where: { id: fbnm[1] }, include: { student: true } })
      if (session && (await isChatAllowedForStudent(u.chatId, session.student))) {
        await db.session.update({ where: { id: session.id }, data: { status: 'canceled' } }).catch(() => {})
        void notifyTeacher(`❌ <b>${escapeTelegramHtml(session.student.name)}</b> گفت کلاسِ «${escapeTelegramHtml((session.topics || '').slice(0, 60))}» (${formatJalali(session.date)}) برگزار نشده است.\nاگر واقعاً برگزار شده، از پنل دوباره ثبتش کن.`, { event: 'absence' }).catch(() => {})
        await deliverPanel(u, 'اطلاع رسانی شد ✅\nاگر کلاس بعداً برگزار شود، استاد خودش دوباره ثبت می‌کند.')
        void logBotEvent({ kind: 'survey', title: `کلاس برگزار نشد: ${session.student.name}`, studentId: session.studentId, detail: (session.topics || '').slice(0, 100) })
      }
      return { matched: null }
    }
    // تایید وقت کلاس: scon (تایید) | srej (رد+دلیل) | sprop (پیشنهاد زمان)
    const sm = /^s(con|rej|prop):(.+)$/.exec(data)
    if (sm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleSessionCallback(u, sm[1] as 'con' | 'rej' | 'prop', sm[2])
      return { matched: null }
    }
    // ——— دور ۵۴ — تایید زمان جبرانیِ پیشنهادی: mkup:<sessionId>:<ISO> ———
    // شاهدِ باگ «دکمه پیدا نشد»: دکمه‌های mkup از یادآور هوشمند (پیشنهاد خودکار
    // زمان جبرانی) فرستاده می‌شد ولی هیچ هندلری برایش وجود نداشت — هر ضربه
    // «این دکمه دیگر معتبر نیست» می‌گرفت. حالا اینجا رسیده و کارش ساخته شده.
    const mkupm = /^mkup:([^:]+):(.+)$/.exec(data)
    if (mkupm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleMakeupConfirm(u, mkupm[1], mkupm[2])
      return { matched: null }
    }
    // زمانِ تکلیف: ttime (پرسش) | tmin (دکمهٔ سریع) | tcustom (عدد دلخواه)
    const tm = /^t(time|min|custom):(.+)$/.exec(data)
    if (tm) {
      void answerCallback(u, tm[1] === 'min' ? 'در حال ثبت…' : '…')
      await handleTaskTimeCallback(u, tm[1] as 'time' | 'min' | 'custom', tm[2])
      return { matched: null }
    }
    // ——— فاز ۲ (دور ۵۷) — زمانِ تمرینِ «پس از کلاس» — stime / smin / scustom ———
    // دکمهٔ «⏱ ثبت زمان تمرین» در پیگیری پس از کلاس (یادآور پیشرفته) از قبل با
    // ttime:<sessionId> فرستاده می‌شد — هندلرِ ttime شناسه را taskId می‌پنداشت،
    // تکلیفی پیدا نمی‌شد و نتیجه هم نادیده گرفته می‌شد: دکمهٔ کاملاً بی‌صدا.
    // حالا پیشوندِ مستقلِ جلسه دارد و ثبتش مستقل از تکلیف است.
    const stm = /^stime:(.+)$/.exec(data)
    if (stm) {
      void answerCallback(u, '…')
      await handleSessionTimeCallback(u, stm[1])
      return { matched: null }
    }
    const smnm = /^smin:([^:]+):(\d+)$/.exec(data)
    if (smnm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleSessionTimeCallback(u, smnm[1], Number(smnm[2]))
      return { matched: null }
    }
    const scm = /^scustom:(.+)$/.exec(data)
    if (scm) {
      void answerCallback(u)
      await handleSessionTimeCustomPrompt(u, scm[1])
      return { matched: null }
    }
    // ——— نسخهٔ ۵: تایید پرداخت، فلش‌کارت، AI، منوی استاد ———
    try {
      const v5c = await import('./telegram-v5')
      if (await v5c.handleV5Callback(u, data)) return { matched: null }
    } catch (e) {
      console.warn('[v5 callback]', e)
    }
    // ——— نسخهٔ ۳۲: تیکت — ثبت (شاگرد) + مدیریت (استاد) + اعلان‌های شخصی شاگرد ———
    if (data === 'tick:new' || /^tick:(go|view|reply|close):/.test(data) || data === 'tick:x' || /^np(all)?:/.test(data)) {
      const tkts = await import('./telegram-tickets')
      if (data === 'tick:new') await tkts.ticketStart(u)
      else if (data === 'tick:x') await tkts.ticketCancel(u)
      else if (data === 'np:screen') await tkts.studentNotifScreen(u)
      else if (/^np:([a-zA-Z]+)$/.test(data)) await tkts.handleStudentNotifToggle(u, data.slice(3))
      else if (data === 'npall:on') await tkts.handleStudentNotifAll(u, true)
      else if (data === 'npall:off') await tkts.handleStudentNotifAll(u, false)
      else {
        const tkm2 = /^tick:(go|view|reply|close):(.*)$/.exec(data)
        if (tkm2) {
          if (tkm2[1] === 'go') await tkts.ticketsScreen(u, tkm2[2])
          else if (tkm2[1] === 'view') await tkts.ticketView(u, tkm2[2])
          else if (tkm2[1] === 'reply') await tkts.ticketReplyPrompt(u, tkm2[2])
          else await tkts.ticketClose(u, tkm2[2])
        }
      }
      return { matched: null }
    }
    // انتخاب موضوع/فوریت/اهمیت تیکت (شاگرد)
    const tkt = /^(tks|tku|ticki):([a-z]+)$/.exec(data)
    if (tkt) {
      const tkts = await import('./telegram-tickets')
      if (tkt[1] === 'tks') await tkts.ticketPickSubject(u, tkt[2])
      else if (tkt[1] === 'tku') await tkts.ticketPickUrgency(u, tkt[2])
      else await tkts.ticketPickImportance(u, tkt[2])
      return { matched: null }
    }
    // ——— نسخهٔ ۳۲: ماتریس اعلان استاد (tn:<key>) ———
    const tnp = /^tn:([a-zA-Z]+)$/.exec(data)
    if (tnp) {
      const tkts = await import('./telegram-tickets')
      await tkts.handleTeacherNotifToggle(u, tnp[1])
      return { matched: null }
    }
    // ——— دور ۴۱: نظرسنجی ثبت‌نام دوره — امتیاز شاگرد (csr:<n>:<id>) ———
    const csr = /^csr:(\d):([a-zA-Z0-9]+)$/.exec(data)
    if (csr) {
      await handleCourseSurveyRating(u, Number(csr[1]), csr[2])
      return { matched: null }
    }
    // ——— دور ۴۱: گزارش نظرسنجی‌های ثبت‌نام برای استاد (csmenu) ———
    if (data === 'csmenu') {
      await handleCourseSurveyReport(u)
      return { matched: null }
    }
    // ——— دور ۴۱: دکمهٔ ☁️ درایو در منوی استاد — وضعیت/لینک اتصال ———
    if (data === 'driveck') {
      void answerCallback(u)
      await handleDriveCommand(u)
      return { matched: null }
    }
    // ——— نسخهٔ ۶: پنل مدیریت استاد در ربات (شاگرد/کلاس/تکلیف/پرداخت/نمره) ———
    try {
      const v6c = await import('./telegram-v6')
      if (await v6c.handleV6Callback(u, data)) return { matched: null }
    } catch (e) {
      console.warn('[v6 callback]', e)
    }
    // دور ۱: callback ناشناس همیشه جواب می‌گیرد — قبلاً ساعت‌شنیِ تلگرام تا تایم‌اوت
    // می‌چرخید (دکمهٔ مرده = تجربهٔ «کار نمی‌کند»)
    console.warn('[telegram] unmatched callback:', u.chatId, data.slice(0, 40))
    // دور ۳۰ — دکمهٔ مرده دیگر فقط در کنسول نمی‌ماند: در رخدادهای ربات ثبت می‌شود
    // تا الگوی آن (کدام صفحه/کدام نسخهٔ کهنه) در داشبورد استاد دیده شود.
    void logBotEvent({ kind: 'unknown', title: 'دکمهٔ ناشناس (نسخهٔ کهنه یا حذف‌شده)', chatId: u.chatId, detail: data.slice(0, 80) })
    void answerCallback(u, 'این دکمه دیگر معتبر نیست')
    // ——— فاز ۲ (دور ۵۷) — fallback به منوی اصلی به‌جای رها‌کردن کاربر ———
    // «دکمه‌ای پیدا نشد» دیگر بن‌بست نیست: کاربر با همان ضربه به منوی اصلی
    // برمی‌گردد و مسیرش ادامه پیدا می‌کند (روتر خودش استاد را به thome می‌برد).
    try {
      const { handleMenuCallback } = await import('./bot-menu')
      await deliverPanel(u, 'این دکمه دیگر فعال نیست — به منوی اصلی برگشتیم 👇')
      await handleMenuCallback(u, 'home')
    } catch { /* رندر منو نباید مسیر خطا را خراب کند */ }
    return { matched: null }
  }

  // دور ۳۱ — کپشنِ رسانه دستور نیست: عکسی که کپشنش با «/» شروع می‌شود نباید
  // «دستور ناشناخته» بگیرد؛ رسانه است و مسیر تحویل/فایل را طی می‌کند.
  const isCommand = !u.media && u.text.startsWith('/')
  const m = u.text.match(/^\/(?:start|link)\s+(\S+)/i)
  const t = await getTelegram()

  // دور ۵۳ — متنِ خالیِ «t-XXXX» (بدون /start) هم کد شناسایی استاد است؛
  // گیت غریبه نباید آن را بپندارد؛ در بلوک کد اتصال رسیدگی می‌شود.
  const plainClaim = !m && !u.media ? u.text.trim().toUpperCase() : ''
  const isPlainClaim = /^T-[A-Z0-9]{4,10}$/.test(plainClaim)

  // دور ۳۱ — فرمان یعنی «از فلوی قبلی منصرف شدم»: گفتگوی باز این چت بسته
  // می‌شود تا پیام آزادِ بعدی، ناخواسته داخل فلوی فراموش‌شده نرود (شاهد: بعد از
  // «➕ نکتهٔ تازه» و یک دستورِ بین‌راه، «مرسی» به‌عنوان نکته ثبت می‌شد).
  if (isCommand) dropConversation(u.chatId)

  // ——— /myid همیشه پاسخ می‌گیرد — تنها راهِ گرفتنِ آیدی عددی برای فعال‌شدن ———
  if (/^\/(myid|id)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleMyIdCommand(u)
    return { matched: null }
  }

  // ——— دور ۵۳: /whoami — ربات از دید خودش می‌گوید فرستنده کیست ———
  if (/^\/(whoami|whois|کی‌ام)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleWhoAmI(u, t)
    return { matched: null }
  }

  // ——— دور ۴۱: /drive — وضعیت و لینک اتصال گوگل درایو (فقط استاد) ———
  if (/^\/drive\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleDriveCommand(u)
    return { matched: null }
  }

  // ——— نسخهٔ ۵: دستورهای جدید (/pago /tarjetas /examen /ia /registro /menu) +
  //     گفتگوهای باز + پیام آزادِ حالت AI ———
  try {
    const v5 = await import('./telegram-v5')
    if (await v5.handleV5Text(u)) {
      await rememberSeenChat(u)
      return { matched: null }
    }
  } catch (e) {
    console.warn('[v5 text]', e)
  }

  // ——— نسخهٔ ۶: پنل مدیریت استاد (/panel) + مالی شاگرد (/finanzas) +
  //     گفتگوهای بازِ ثبت شاگرد/کلاس/تکلیف/پرداخت/نمره ———
  try {
    const v6 = await import('./telegram-v6')
    if (await v6.handleV6Text(u)) {
      await rememberSeenChat(u)
      return { matched: null }
    }
  } catch (e) {
    console.warn('[v6 text]', e)
  }

  // ——— گیتِ لیست‌سفید: ربات فقط برای اعضای ثبت‌شدهٔ کلاس فعال است ———
  // استاد آیدی عددی را در پروفایل شاگرد ثبت می‌کند و از همان لحظه همه‌چیز فعال است.
  // (کد اتصال /start مستثناست؛ خودش شاگرد/والد را وصل می‌کند)
  if (!m && !isPlainClaim && !(await chatAuthorized(u.chatId))) {
    await rememberSeenChat(u)
    await replyStrangerGate(u)
    return { matched: null }
  }

  // ——— /start یا /link با کد اتصال ———
  if (m || isPlainClaim) {
    const code = m ? m[1] : plainClaim

    // ——— دور ۵۳ — خودِ استاد: کد شناسایی t-XXXX ———
    if (/^t-/i.test(code)) {
      const claim = code.slice(2).toUpperCase()
      const expected = t?.teacherClaimCode
      if (expected && claim === expected) {
        const prevTeacherChatId = t?.teacherChatId ?? null
        await saveTelegram({ teacherChatId: u.chatId })
        await rememberSeenChat(u, 'استاد')
        const teacherName = await getTeacherName()
        const changed = prevTeacherChatId && prevTeacherChatId !== u.chatId
        try {
          await deliverPanel(
            u,
            `سلام <b>${escapeTelegramHtml(teacherName)}</b> عزیز 👋\nمن شما را شناختم — از این لحظه این گفتگو، «گفتگوی استاد» من است.\nاعلان تکالیف و نمره‌ها، پیام شاگردها و همهٔ پنل استاد همینجا می‌آید.\n\n<i>اگر خواستی مطمئن شوی:</i> <code>/whoami</code> بفرست — من می‌گویم که کی‌ای ${changed ? '\n<i>(گفتگوی استادِ قبلی جای خود را به همین گفتگو داد)</i>' : ''}`,
            await menuKeyboardFor(u.chatId)
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        void logBotEvent({
          kind: 'teacher',
          title: 'استاد در تلگرام شناسایی شد',
          chatId: u.chatId,
          detail: changed
            ? `گفتگوی استاد از ${prevTeacherChatId} به ${u.chatId} تغییر کرد — با کد شناسایی از پنل.`
            : `گفتگوی استاد با کد شناسایی از پنل قفل شد.`,
        })
        return { matched: 'استاد' }
      }
      await rememberSeenChat(u)
      await sendTelegramHtml(
        u.chatId,
        'این کد شناسایی استاد معتبر نیست 🤔\nکد تازه را از «تنظیمات ← ربات تلگرام» در پنل بگیر و همینجا بفرست.'
      )
      return { matched: null }
    }

    // والدِ شاگرد
    if (code.startsWith('p-')) {
      const parentToken = code.slice(2)
      const student = await db.student.findUnique({ where: { parentToken } })
      if (student) {
        await db.student.update({ where: { id: student.id }, data: { parentChatId: u.chatId } })
        await rememberSeenChat(u, `والدِ ${student.name}`)
        try {
          const teacherName = await getTeacherName()
          await deliverPanel(
            u,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ <b>${escapeTelegramHtml(student.name)}</b> (اسپانیایی با ${escapeTelegramHtml(teacherName)}) همینجا برایتان میآید.\n\nهمهٔ کارها دکمه‌ای‌اند — پنل زیر را ببینید 👇`,
            await menuKeyboardFor(u.chatId)
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        return { matched: `والدِ ${student.name}` }
      }
      await replyUnknownCode(u, code)
      return { matched: null }
    }

    // والدِ خانواده (همهٔ فرزندان با کلید مشترک)
    if (code.startsWith('f-')) {
      // دور ۱۴ — کلید خامِ قابل‌حدس («ahmadi») دیگر بِرِر نیست؛
      // فقط شناسهٔ مُهرخوردهٔ «ahmadi-<mac>» قبول می‌شود
      const { verifyFamilyPublicId } = await import('@/lib/family')
      const familyKey = await verifyFamilyPublicId(code.slice(2))
      const family = familyKey
        ? await db.student.findMany({ where: { familyKey, archived: false } })
        : []
      if (family.length > 0) {
        for (const child of family) {
          await db.student.update({ where: { id: child.id }, data: { parentChatId: u.chatId } })
        }
        await rememberSeenChat(u, `والدِ خانوادهٔ ${family[0].name}`)
        try {
          const teacherName = await getTeacherName()
          await deliverPanel(
            u,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ <b>${escapeTelegramHtml(family.map((c) => c.name).join(' و '))}</b> (اسپانیایی با ${escapeTelegramHtml(teacherName)}) همینجا برایتان میآید.\n\nهمهٔ کارها دکمه‌ای‌اند — پنل زیر را ببینید 👇`,
            await menuKeyboardFor(u.chatId)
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
        await deliverPanel(
          u,
          `سلام <b>${escapeTelegramHtml(student.name)}</b> عزیز 👋\nاز این به بعد اعلانهای تکلیف اسپانیاییِ ${escapeTelegramHtml(teacherName)} همینجا برات میآید.\n\nهمهٔ کارها دکمه‌ای‌اند — پنل زیر را ببین 👇`,
          await menuKeyboardFor(u.chatId)
        )
      } catch { /* پیام خوش‌آمد اختیاری است */ }
      return { matched: student.name }
    }
    await replyUnknownCode(u, code)
    return { matched: null }
  }

  // ——— دستورهای ربات ———

  // ——— نسخهٔ ۳۲: دستور تیکت — شاگرد تیکت تازه، استاد لیست تیکت‌ها ———
  if (/^\/(ticket|tickets|تیکت)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    dropConversation(u.chatId)
    const tkts = await import('./telegram-tickets')
    const t = await getTelegram()
    if (t?.teacherChatId && u.chatId === t.teacherChatId) await tkts.ticketsScreen(u, 'open')
    else await tkts.ticketStart(u)
    return { matched: null }
  }

  if (/^\/(tareas|tasks|homework|تکلیف|تکالیف)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'tasks')) return { matched: null }
    await handleTasksCommand(u)
    return { matched: null }
  }

  if (/^\/(clase|class|horario|کلاس)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'clase')) return { matched: null }
    await handleClaseCommand(u)
    return { matched: null }
  }

  // ——— دستورهای نسخهٔ ۴ ———
  if (/^\/(cal|calendario|تقویم)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'clase')) return { matched: null }
    // ارقام فارسی هم پذیرفته می‌شوند (مثل «/تقویم ۲»)
    const off = parseInt(
      u.text
        .replace(/^\S+\s*/, '')
        .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        .replace(/[^0-9-]/g, ''),
      10
    )
    await handleCalCommand(u, isNaN(off) ? 0 : Math.max(-6, Math.min(6, off)))
    return { matched: null }
  }

  if (/^\/(progreso|progress|پیشرفت|xp)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleProgresoCommand(u)
    return { matched: null }
  }

  if (/^\/(asistencia|حضور)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleAsistenciaCommand(u)
    return { matched: null }
  }

  if (/^\/(silencio|سکوت)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleSilencioCommand(u)
    return { matched: null }
  }

  if (/^\/(notas|یادداشت‌ها)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'notas')) return { matched: null }
    await handleNotasCommand(u)
    return { matched: null }
  }

  if (/^\/(nota|یادداشت)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'notas')) return { matched: null }
    await handleNotaCommand(u)
    return { matched: null }
  }

  if (/^\/(biblioteca|libros|کتابخانه)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'biblioteca')) return { matched: null }
    await handleBibliotecaCommand(u)
    return { matched: null }
  }

  if (/^\/(entregar|entrega|تحویل)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'tasks')) return { matched: null }
    await handleEntregarCommand(u)
    return { matched: null }
  }

  if (/^\/(grafica|grafico|نمودار)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleGraficaCommand(u)
    return { matched: null }
  }

  if (/^\/(export|خروجی)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleExportCommand(u)
    return { matched: null }
  }

  // ——— دور ۳۱ — /cancel: بستن همهٔ جریان‌های نیمه‌کاره (هسته + v5 + v6) ———
  if (/^\/(cancel|stop|abort|کنسل|لغو)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleCancelCommand(u)
    return { matched: null }
  }

  // ——— /menu — منوی دکمه‌ایِ متناسب با نقش (نسخهٔ ۱۲) ———
  if (/^\/(menu|menú)(\s|$)/i.test(u.text) || /^\/منو(\s|$)/u.test(u.text) || /^منوی من\s*$/i.test(u.text)) {
    await rememberSeenChat(u)
    if (!(await chatAuthorized(u.chatId))) {
      await replyStrangerGate(u)
      return { matched: null }
    }
    // دور ۱: ورود به منو، فلوی نیمه‌کارهٔ قبلی را پاک می‌کند
    dropConversation(u.chatId)
    await sendMenuMessage(u)
    return { matched: null }
  }

  if (/^\/(help|ayuda|راهنما)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleHelpCommand(u)
    return { matched: null }
  }

  // دور ۳۱ — باگ P0: «!u.text» رسانه‌های بی‌کپشن را می‌بلعید! عکس/ویس/فایلِ
  // بدون کپشن (متداول‌ترین حالت، به‌ویژه ویس) هرگز به مسیر تحویل نمی‌رسید و
  // به‌جایش پیام خوش‌آمد می‌آمد. متنِ خالی فقط وقتی /start خالی حساب می‌شود
  // که رسانه‌ای در کار نیست (پیام‌های بدون متن و بدون رسانه: مکان/مخاطب و…).
  if (/^\/(start|link)$/i.test(u.text) || (!u.text && !u.media)) {
    await rememberSeenChat(u)
    await handleStartNoCode(u)
    return { matched: null }
  }

  // ——— دستور ناشناخته ———
  if (isCommand) {
    await rememberSeenChat(u)
    // دور ۳۰ — چه چیزهایی را که کاربران می‌خواستند و نبود، در پنل استاد دیده شود؛
    // مادهٔ خامِ اولویت‌بندیِ ویژگی‌های بعدی است (رویکرد دیباگ).
    void logBotEvent({ kind: 'unknown', title: 'دستور ناشناخته', chatId: u.chatId, detail: u.text.slice(0, 100) })
    await sendTelegramHtml(
      u.chatId,
      [
        'این دستور را نمی‌شناسم 🤔',
        'همهٔ کارها دکمه‌ای‌اند — منوی زیر را ببین.',
        '',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n'),
      { keyboard: await menuKeyboardFor(u.chatId) }
    )
    return { matched: null }
  }

  // ——— رسانهٔ رسیده (عکس/ویس/فایل/ویدئو) — تحویل تکلیف از تلگرام (۱۳) ———
  // دور ۳۶ — رسانه‌های بدون فایل (موقعیت/مخاطب/نظرسنجی) هم همین مسیر را
  // می‌روند: در handleIncomingMedia تبدیل به پیام چت v2 می‌شوند (نه تحویل تکلیف).
  if (u.media || u.meta) {
    // دور ۳۸ — آلبوم: اعضای هم‌گروه (media_group_id) در بافر جمع می‌شوند و
    // «یک» update تجمیعی بعد از بسته‌شدن پنجره از همین مسیر می‌آید. پیام‌های
    // تکی عیناً رد می‌شوند — هیچ تغییر رفتاری برای تک‌رسانه.
    if (u.mediaGroupId) {
      const { absorbAlbum } = await import('./album-buffer')
      const passthrough = absorbAlbum(u, async (merged) => { await processUpdate(merged) })
      if (!passthrough) return { matched: null }
      if (passthrough !== u) u = passthrough
    }
    // نسخهٔ ۵: ویس در حالت «معلم هوشمند» → ارزیابی Speaking
    try {
      const v5m = await import('./telegram-v5')
      if (await v5m.handleV5Media(u)) return { matched: null }
    } catch { /* مسیر عادی ادامه می‌یابد */ }
    await handleIncomingMedia(u)
    return { matched: null }
  }

  // ——— پاسخ به پرسشِ بازِ ربات — جریان‌های تعاملی نسخهٔ ۳ و ۴ ———
  const conv = takeConversation(u.chatId)
  if (conv) {
    // دور ۳۱ — «لغو/بی‌خیال/انصراف» یعنی خروج از همین جریان. گفتگو با take
    // مصرف شده؛ drop صریح برای گفتگوهای بازمانده (teacher_reply) لازم است.
    if (CONV_CANCEL_RE.test(u.text.trim())) {
      dropConversation(u.chatId)
      await sendTelegramHtml(u.chatId, '✅ لغو شد — از 🏠 خانه ادامه بده.', { keyboard: await menuKeyboardFor(u.chatId) })
      return { matched: null }
    }
    if (conv.kind === 'task_time') await handleTaskTimeText(u, conv.refId)
    else if (conv.kind === 'session_time') await handleSessionTimeText(u, conv.refId)
    else if (conv.kind === 'session_propose') await handleSessionProposeText(u, conv.refId)
    else if (conv.kind === 'task_ext') await handleExtRequestText(u, conv.refId)
    else if (conv.kind === 'session_absence') await handleAbsenceText(u, conv.refId)
    else if (conv.kind === 'submit') await handleSubmitText(u, conv.refId)
    else if (conv.kind === 'teacher_reply') await handleTeacherReplyText(u, conv.refId)
    else if (conv.kind === 'pin_check') await handlePinCheckText(u, conv.refId)
    else if (conv.kind === 'session_feedback') await handleSurveyCommentText(u, conv.refId)
    else if (conv.kind === 'course_survey') await handleCourseSurveyCommentText(u, conv.refId)
    else if (conv.kind === 'student_note') await handleStudentNoteText(u)
    else if (conv.kind === 'ticket') {
      const tkts = await import('./telegram-tickets')
      await tkts.handleTicketText(u)
    } else if (conv.kind === 'ticket_reply') {
      const tkts = await import('./telegram-tickets')
      await tkts.handleTicketReplyText(u, conv.refId)
    }
    return { matched: null }
  }

  // ——— پیام آزادِ شاگرد/والدِ وصل‌شده → فوروارد به استاد ———
  const who = await whoIsChat(u.chatId)
  if (who) {
    // ضد-اسپم (۹۰): سقف پیام‌های آزاد هر گفتگو در ساعت
    if (isSpammingChat(u.chatId)) {
      await deliverPanel(u, 'آهسته‌تر 🙏 پیام‌های زیادی در ساعت فرستادی — کمی بعد دوباره بنویس.')
      void logBotEvent({ kind: 'spam', title: 'پیام آزاد بیش از حد', chatId: u.chatId, detail: u.text.slice(0, 120) })
      return { matched: null }
    }
    const label = who.role === 'student' ? who.name : `والدِ ${who.kids.map((k) => k.name).join(' و ')}`
    // گفتگوی پیوسته (۱۲): پیام این شاگرد «گیرندهٔ فعال» استاد می‌شود — جواب استاد بدون دکمه به او می‌رسد
    if (who.role === 'student') await setTeacherReplyTarget(who.id)
    // دور ۳۵ (چت v2) — پیام در تاریخچهٔ ماندگار ثبت می‌شود: اینباکس استاد،
    // شمارندهٔ نخوانده و رسید خواندن («استاد دید ✅») همه از همین ردیف می‌آیند.
    // دور ۳۶ — ریپلای بومی شاگرد: اگر روی پیام استاد ریپلای زده، به همان
    // ChatMessage وصل می‌شود و برای استاد با زمینهٔ «↩️ در جواب…» می‌رود.
    if (who.role === 'student') {
      let replyToId: string | null = null
      if (u.replyToMessageId) {
        const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
        replyToId = src?.id ?? null
      }
      const rec = await recordChatMessage({
        studentId: who.id, sender: 'student', body: u.text.slice(0, 1500), kind: 'text',
        fromRole: 's', delivered: Boolean(t?.teacherChatId), replyToId,
        // دور ۳۷ — ویرایش پیام قبلی: ردیف همان پیام به‌روزرسانی می‌شود
        isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
      })
      // بعد از فوروارد موفق، message_id نسخهٔ استاد مهر می‌خورد تا ریپلای بعدی
      // استاد روی همین فوروارد، به همین ردیف وصل شود (زیر فوروارد stamp می‌شود)
      if (rec.ok && !rec.edited) {
        if (pendingStamp.size >= PENDING_STAMP_MAX) {
          // حذف قدیمی‌ترین کلید (Map ترتیب درج را نگه می‌دارد)
          pendingStamp.delete(pendingStamp.keys().next().value as number)
        }
        pendingStamp.set(u.updateId, rec.id)
      }
    }
    // دکمهٔ «پاسخ به شاگرد» زیر پیام فورواردشده (۵۵) + پاسخ‌های سریع (دور ۳۵)
    const qrStudentId = who.role === 'student' ? who.id : (who.kids[0]?.id ?? '')
    const replyKeyboard: TgKeyboardButton[][] = [
      [{ text: `💬 پاسخ به ${escapeTelegramHtml(label).slice(0, 20)}`, callbackData: `reply:${u.chatId}` }],
      ...(qrStudentId ? quickReplyRows(qrStudentId) : []),
    ]
    // دور ۳۷ — ویرایش پیام: به‌جای فوروارد تکراری، یک اطلاع کوتاه ✏️
    if (u.isEdit && who.role === 'student') {
      if (t?.teacherChatId && (await teacherNotifOn('studentMsg'))) {
        void sendTelegramHtml(
          t.teacherChatId,
          `✏️ <b>${escapeTelegramHtml(who.name)}</b> پیامش را ویرایش کرد:\n\n${escapeTelegramHtml(u.text.slice(0, 800)) || '…'}`
        )
      }
      await rememberSeenChat(u, who.name)
      return { matched: null }
    }
    // دور ۳۶ — زمینهٔ ریپلای: اگر شاگرد روی پیام استاد ریپلای زده، سربرگ
    // فوروارد «↩️ در جواب پیام خودم:» می‌گیرد تا استاد گیج نشود.
    let replyCtx = ''
    if (who.role === 'student' && u.replyToMessageId) {
      const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
      if (src) {
        const full = await db.chatMessage.findUnique({ where: { id: src.id }, select: { body: true, kind: true } })
        if (full && full.kind === 'text' && full.body) {
          replyCtx = `↩️ <i>در جواب پیام خودم: ${escapeTelegramHtml(full.body.slice(0, 80))}${full.body.length > 80 ? '…' : ''}</i>\n`
        } else if (full) {
          replyCtx = `↩️ <i>در جواب ${inboxPreview(full.body, full.kind)}ی خودم</i>\n`
        }
      }
    }
    const forwarded = t?.teacherChatId
      ? // نسخهٔ ۳۲ — ماتریس اعلان استاد: اگر «پیام شاگرد» خاموش است، فوروارد نمی‌رود
        !(await teacherNotifOn('studentMsg'))
        ? { ok: false } as TelegramSendResult
        : await sendTelegramHtml(t.teacherChatId, `💬 <b>پیام از ${escapeTelegramHtml(label)}:</b>\n${replyCtx}\n${escapeTelegramHtml(u.text.slice(0, 1500))}`, { keyboard: replyKeyboard })
      : { ok: false } as TelegramSendResult
    // دور ۳۶ — مُهرِ message_id نسخهٔ استاد روی ردیف همین پیام (ریپلای بعدی استاد)
    if (forwarded.ok && forwarded.messageId) {
      const recId = pendingStamp.get(u.updateId)
      if (recId) {
        pendingStamp.delete(u.updateId)
        void stampChatMsgTgId(recId, 'teacher', forwarded.messageId)
      }
    }
    // دور ۳۵ (چت v2) — رسید خواندن: اگر استاد پیام‌های قبلی را دیده، شاگرد
    // همان لحظه می‌فهمد («دید ✅»)؛ جواب استاد هم دکمهٔ «خواندم» دارد تا
    // readByStudent سمت استاد True شود.
    let seenNote = ''
    if (who.role === 'student') {
      const { studentReadReceipt } = await import('./chat-store')
      const rc = await studentReadReceipt(who.id)
      if (rc.unseen === 0) seenNote = '\nاستاد پیام‌های قبلی‌ت را دیده 👀'
    }
    await deliverPanel(
      u,
      (forwarded.ok
        ? 'پیامت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
        : 'پیامت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏') + seenNote
    )
    await rememberSeenChat(u)
    return { matched: null }
  }

  // ——— پیام آزادِ خودِ استاد — گفتگوی پیوسته با آخرین شاگرد (نسخهٔ ۱۲) ———
  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    // فوروارد از یک کانال؟ پیشنهاد ثبت کانال لاگ
    if (u.forwardFromChatId) {
      const cur = (await getTelegram())?.logChannelId
      if (cur !== u.forwardFromChatId) {
        await sendTelegramHtml(
          u.chatId,
          [
            `این پیام از چنل «<b>${escapeTelegramHtml(u.forwardFromTitle || u.forwardFromChatId)}</b>» فوروارد شد.`,
            'همین چنل را <b>کانال لاگ</b> کنم؟ همهٔ پیام‌های کاربران — حتی یک نقطه — به آن فوروارد می‌شود.',
          ].join('\n'),
          {
            keyboard: [
              [
                { text: '✅ بله، کانال لاگ شود', callbackData: `logchset:${u.forwardFromChatId}` },
                { text: '❌ نه', callbackData: 'logchno' },
              ],
            ],
          }
        )
        await rememberSeenChat(u)
        return { matched: null }
      }
    }
    await handleTeacherFreeText(u)
    await rememberSeenChat(u)
    return { matched: null }
  }

  // ——— ناشناسِ واقعی (شبکهٔ ایمنی — گیتِ ورود معمولاً قبلاً جواب داده) ———
  const last = strangerRepliedAt.get(u.chatId) || 0
  if (Date.now() - last > STRANGER_REPLY_COOLDOWN_MS) {
    strangerRepliedAt.set(u.chatId, Date.now())
    await sendTelegramHtml(
      u.chatId,
      [
        '🔒 این ربات فقط برای شاگردهای کلاس فعال است.',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code> — برای فعال‌سازی به استاد بفرستش.`,
      ].join('\n')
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
let getUpdatesBusy = false // قفل مشترک هر دو مسیر getUpdates — نسخهٔ ۲۷

export async function fetchUpdates(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t || !pollAllowed(t)) return []
  if (await telegramWebhookActiveLive()) return [] // وب‌هوک در تلگرام فعال است — Poll ممنوع (۴۰۹)
  if (getUpdatesBusy) return [] // سینک دیگری/حلقهٔ سریع در حال خواندن است — دو مصرف‌کننده یعنی ۴۰۹ تلگرام
  getUpdatesBusy = true
  try {
    const r = await tg<{ update_id: number; message?: unknown; callback_query?: unknown }[]>('getUpdates', {
      timeout: 0,
      offset: (t.offset ?? 0) + 1,
      allowed_updates: ['message', 'edited_message', 'callback_query'],
      limit: 100,
    })
    if (!r.ok) return []

    const updates = r.result.map(parseTelegramUpdate).filter((x): x is TelegramUpdate => x !== null)
    // دور ۲۲ (P0): آفست فقط «پس از» پردازش موفق ذخیره می‌شود — قبلاً قبل از پردازش
    // ذخیره می‌شد و با کرش/ری‌استارت وسط راه، آپدیت‌ها بی‌پاسخ گم می‌شدند
    await Promise.all(updates.map((u) => processUpdateOrdered(u)))
    if (r.result.length > 0) {
      const maxId = Math.max(...r.result.map((u) => u.update_id))
      await saveTelegram({ offset: maxId })
    }
    return updates
  } finally {
    getUpdatesBusy = false
  }
}

/**
 * اتصال خودکار شاگردها و والدین از روی پیام‌های ربات (حالت Poll).
 * خروجی: matched = چه کسی وصل شد؛ unmatched = گفتگوهای ناشناسِ اخیر
 */
export async function syncStudentChats(): Promise<{ matched: string[]; unmatched: TelegramUpdate[] }> {
  // نسخهٔ ۲۸: fetchUpdates خودش همهٔ آپدیت‌ها را پردازش می‌کند (processUpdateOrdered) —
  // processUpdate این‌جا دیگر دوباره صدا زده نمی‌شود؛ گزارش از نتیجهٔ همان پردازش ساخته
  // می‌شود تا هر آپدیت دقیقاً یک‌بار پردازش شود (قبلاً به dedupe درون‌حافظه‌ای تکیه بود).
  const updates = await fetchUpdates()
  const matched: string[] = []
  const unmatched: TelegramUpdate[] = []
  for (const u of updates) {
    const m = lastSyncMatch.get(u.updateId) ?? null
    if (m) matched.push(m)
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
  if (await telegramWebhookActiveLive()) return // حالت وب‌هوک: سینک خودکار بی‌اثر و بی‌هزینه
  if (Date.now() - lastAutoSyncAt < AUTO_SYNC_MIN_INTERVAL_MS) return
  lastAutoSyncAt = Date.now()
  try {
    await syncStudentChats()
  } catch {
    /* سینک خودکار هرگز نباید مسیری را بپوشد */
  }
}

// ——— لایهٔ ۵: Webhook (حالت آنی و همیشه‌آنلاین) ———

/** ساخت رمز مخفی وب‌هوک */
function generateWebhookSecret(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * وب‌هوک از دید خودِ تلگرام فعال است؟ (کش ۶۰ ثانیه‌ای)
 * اگر آری، هیچ نمونه‌ای حقِ getUpdates ندارد — تلگرام خطای ۴۰۹ می‌دهد.
 * این چکِ زنده مکملِ webhookUrl ذخیره‌شده در DB است (مثلاً اگر کسی دستی
 * وب‌هوک را در تلگرام حذف/اضافه کرده باشد، DB از آن خبر ندارد).
 */
let liveWebhookCache: { at: number; active: boolean } | null = null
export async function telegramWebhookActiveLive(): Promise<boolean> {
  if (liveWebhookCache && Date.now() - liveWebhookCache.at < 60_000) return liveWebhookCache.active
  const t = await getTelegram()
  if (!t?.botToken) return false
  const r = await tg<{ url?: string }>('getWebhookInfo')
  // دور ۱: خطای شبکه ≠ «وب‌هوک خاموش است» — قبلاً هر قطعی لحظه‌ای poll محلی را
  // روشن می‌کرد و با ابر 409 می‌ساخت؛ حالا در ناتوانی شبکه، فرضِ فعال می‌مانیم.
  const active = r.ok ? Boolean(r.result?.url) : true
  liveWebhookCache = { at: Date.now(), active }
  return active
}

export interface WebhookStatus {
  active: boolean
  /** دور ۱: true یعنی تلگرام جواب نداد — «unknown» است نه «خاموش»؛ HA در این حالت اقدام نمی‌کند */
  unknown?: boolean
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
    unknown: !r.ok,
    url: info.url || null,
    pendingCount: info.pending_update_count || 0,
    lastError: info.last_error_message || null,
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
  }
}

/**
 * ثبت وب‌هوک — ستون فقرات حالت «همیشه‌آنلاین»:
 * پیام‌های ربات مستقیم به نسخهٔ منتشرشدهٔ ابری (که همیشه روشن است) می‌رسند؛
 * آنجا اگر نمونهٔ اصلی (سندباکس/پنل استاد) در دسترس باشد، آپدیت با «رله» همان‌جا
 * پردازش می‌شود (پاسخ در دیتابیس زندهٔ استاد ثبت می‌شود) و وگرنه خود نسخهٔ ابری
 * پردازش می‌کند تا ربات هرگز بی‌پاسخ نماند (دیتا در انتشار بعدی ادغام می‌شود).
 */
export async function registerWebhook(baseUrl: string): Promise<{ ok: boolean; description?: string; url?: string }> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, description: 'اول توکن ربات را در تنظیمات ذخیره کن' }
  const origin = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!/^https:\/\//i.test(origin)) {
    return { ok: false, description: 'آدرس عمومی معتبر نیست — تلگرام فقط https می‌پذیرد' }
  }
  const secret = t.webhookSecret || generateWebhookSecret()
  const url = `${origin}/api/telegram/webhook`
  const r = await tg('setWebhook', {
    url,
    secret_token: secret,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
    max_connections: 60,
  })
  if (!r.ok) return { ok: false, description: explainTelegramError(r.description) }
  await saveTelegram({ webhookSecret: secret, webhookUrl: url })
  liveWebhookCache = null
  return { ok: true, url }
}

/** حذف وب‌هوک — برگشت به حالت Poll دوره‌ای (مثلاً وقتی نسخهٔ ابری در دسترس نیست) */
export async function removeWebhook(): Promise<{ ok: boolean; description?: string }> {
  const r = await tg('deleteWebhook', { drop_pending_updates: false })
  if (!r.ok) return { ok: false, description: explainTelegramError(r.description) }
  // دور ۲۲: آفست صفر نمی‌شود — قبلاً ریست آفست باعث بازپخش آپدیت‌های قدیمی و پاسخ‌های تکراری می‌شد.
  // (آپدیت‌های وب‌هوک نیز آفست را جلو می‌برند — مسیر زندهٔ telegram-ha.ts)
  await saveTelegram({ webhookUrl: null })
  liveWebhookCache = null
  return { ok: true }
}

// دور ۲۹: نسخهٔ مردهٔ پردازش وب‌هوک (handleWebhookUpdate) حذف شد — مسیر زندهٔ وب‌هوک
// در telegram-ha.ts:handleIncomingWebhook است که از ابتدا مقایسهٔ زمان-ثابت (secureCompare)
// روی X-Telegram-Bot-Api-Secret-Token دارد؛ پس «یک‌دست‌سازی مقایسهٔ زمان-ثابت» با حذفِ
// کامل پیاده‌سازی قدیمیِ ناامن (!==) محقق شد، نه با وصله روی کد بی‌مصرف.
// ذخیرهٔ آفست در مسیر وب‌هوک/رله → مرحلهٔ ۲۱ نقشهٔ ممیزی (docs/AUDIT-ROADMAP.md).

/** آیا این نمونه، نسخهٔ منتشرشدهٔ عمومی (همیشه‌آنلاین) است؟ */
export function isPublicDeploy(): boolean {
  return process.env.TELEGRAM_POLL_DISABLED === '1'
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
  // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: اگر «کارت تایید کلاس» را خاموش کرده، نمی‌رود
  if (!studentNotifOn(session.student, 'classConfirm')) {
    return { ok: false, errorFa: 'این شاگرد اعلان تایید وقت کلاس را خاموش کرده است' }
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
    await deliverPanel(u, 'این کلاس دیگر در دفتر استاد نیست 🤔')
    return
  }
  // ——— امنیت: پاسخ فقط از گفتگوی خودِ شاگرد یا والدِ او پذیرفته می‌شود ———
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    await deliverPanel(u, '🔒 تایید وقت کلاس فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const when = `${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)}`

  if (action === 'con') {
    if (session.confirmStatus === 'confirmed') {
      await deliverPanel(u, 'قبلاً تایید کرده‌ای ✅ منتظر کلاس هستیم!', backRow())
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
    await deliverPanel(u, 'ثبت شد ✅ تا کلاسِ ' + when.split(' ').slice(0, 3).join(' ') + ' منتظرت هستیم. ¡Hasta pronto! 🌻', backRow())
    void notifyTeacher(
      `✅ <b>${escapeTelegramHtml(session.student.name)}</b> کلاس ${when} (${faDigits(session.durationMin)} دقیقه) را تایید کرد.`,
      { event: 'sessionConfirm' }
    )
    return
  }

  if (action === 'rej') {
    // ——— غیبت با دلیل (۲۷): اول دلیل را می‌پرسیم، بعد جلسه را لغو می‌کنیم ———
    setConversation(u.chatId, 'session_absence', session.id)
    await sendTelegramHtml(
      u.chatId,
      'متاسفم که نمی‌توانی بیایی 🙏\nاگر دوست داری دلیلش را بنویس تا برای استاد ثبت شود (یا «بی‌مورد» بفرست).'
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

/**
 * دور ۵۴ — تایید زمان جبرانیِ پیشنهادی (دکمهٔ mkup).
 * یادآور هوشمند بعد از غیبت، چند زمان خالی پیشنهاد می‌دهد؛ شاگرد یکی را
 * می‌زند → همین‌جا جلسه به همان زمان منتقل و تایید می‌شود.
 * امنیت: فقط از گفتگوی خودِ شاگرد/والد؛ زمان باید آینده و بدون تقاطع باشد.
 */
async function handleMakeupConfirm(u: TelegramUpdate, sessionId: string, isoRaw: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await deliverPanel(u, 'این کلاس دیگر در دفتر استاد نیست 🤔', backRow('clase'))
    return
  }
  // ——— امنیت: فقط گفتگوی خودِ شاگرد یا والدِ او ———
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    await deliverPanel(u, '🔒 تایید زمان جبرانی فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const when = new Date(isoRaw)
  if (isNaN(when.getTime())) {
    await deliverPanel(u, 'زمان پیشنهادی نامعتبر است 🤔 از 🏠 خانه دوباره شروع کن.', backRow('clase'))
    return
  }
  if (when.getTime() < Date.now() + 30 * 60_000) {
    await deliverPanel(u, 'این زمان دیگر در دسترس نیست 🙏 از «🔄 زمان دیگر» استفاده کن یا با استاد هماهنگ کن.', backRow('clase'))
    return
  }
  // تقاطع با کلاس دیگری نداشته باشد (هم‌زمانی استاد)
  const conflict = await db.session.findFirst({
    where: {
      id: { not: session.id },
      status: { not: 'canceled' },
      date: { gte: new Date(when.getTime() - 30 * 60_000), lt: new Date(when.getTime() + session.durationMin * 60_000 + 30 * 60_000) },
    },
    select: { id: true },
  })
  if (conflict) {
    await deliverPanel(u, 'این زمانِ جبرانی در تقاطع با کلاس دیگری است 🙏 یکی دیگر از پیشنهادها را بزن.', backRow('clase'))
    return
  }
  const whenStr = `${escapeTelegramHtml(formatJalaliWithWeekday(when))} ساعت ${hhmm(when)}`
  await db.session.update({
    where: { id: session.id },
    data: {
      date: when,
      status: 'held',
      confirmStatus: 'confirmed',
      confirmAnswerAt: new Date(),
      confirmNote: `Makeup confirmed from proposal`,
    },
  }).catch(() => {})
  await deliverPanel(u, `عالیه ✅ کلاس جبرانی به <b>${whenStr}</b> منتقل و تایید شد.\nتا آن موقع منتظرت هستیم! 🌻`, backRow('clase'))
  void notifyTeacher(
    `🔄 <b>${escapeTelegramHtml(session.student.name)}</b> زمان جبرانی را تایید کرد: <b>${whenStr}</b> (${faDigits(session.durationMin)} دقیقه).`,
    { event: 'sessionConfirm' }
  ).catch(() => {})
  void logBotEvent({ kind: 'info', title: `زمان جبرانی تایید شد: ${session.student.name}`, studentId: session.studentId, detail: `Session ${sessionId} → ${when.toISOString()}` })
}

/** متنِ پیشنهاد زمان شاگرد → ثبت + اطلاع به استاد */
async function handleSessionProposeText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await deliverPanel(u, 'این کلاس دیگر در دفتر استاد نیست 🤔')
    return
  }
  // ——— امنیت: پیشنهاد فقط از گفتگوی خودِ شاگرد یا والدِ او پذیرفته می‌شود ———
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 پیشنهاد وقت کلاس فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const note = u.text.slice(0, 300)
  await db.session.update({
    where: { id: session.id },
    data: { confirmStatus: 'resched', confirmAnswerAt: new Date(), confirmNote: note },
  })
  void notifyTeacher(
    `🔄 <b>${escapeTelegramHtml(session.student.name)}</b> برای کلاس ${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)} پیشنهاد داد:\n«${escapeTelegramHtml(note)}»`,
    { event: 'sessionConfirm' }
  )
  await deliverPanel(u, 'ثبت شد ✅ پیشنهادت به استاد رفت — تا هماهنگ کند کمی صبر کن.', backRow())
}

// ——— زمانِ هر تکلیف ———

const QUICK_MINUTES = [15, 30, 45, 60, 90, 120]

function labelMinutes(m: number): string {
  if (m === 60) return '۱ ساعت'
  if (m === 120) return '۲ ساعت'
  return `${faDigits(m)} دقیقه`
}

/** برچسب سختی آیتم (۱۸) */
function difficultyLabel(d: number | null): string {
  if (d === 1) return ' — آسان'
  if (d === 3) return ' — سخت'
  return d === 2 ? ' — متوسط' : ''
}

/**
 * ارسال کارت تکلیف در تلگرام (۱۸): عنوان + همهٔ آیتم‌ها با درجهٔ سختی + مهلت
 * + دکمه‌های: لینک صفحهٔ شاگرد، تایمر تمرین (۱۶)، تحویل از همین‌جا (۱۳)،
 * درخواست تمدید مهلت (۱۷). اگر تمرین جفتی است هم‌تمرین هم خبردار می‌شود (۲۲).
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
    lines.push('', ...task.items.map((i, idx) => `${faDigits(idx + 1)}. ${escapeTelegramHtml(i.text)}${difficultyLabel(i.difficulty)}`))
  }
  if (task.dueDate) {
    lines.push('', `⏰ مهلت تحویل: <b>${escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate))}</b>`)
  }
  // ——— تمرین جفتی (۲۲): هم‌تمرین‌ها ———
  let partnerNames: string[] = []
  if (task.pairId) {
    const siblings = await db.task.findMany({
      where: { pairId: task.pairId, id: { not: task.id } },
      include: { student: true },
    })
    partnerNames = siblings.map((s) => s.student.name)
    if (partnerNames.length > 0) {
      lines.push('', `🤝 تمرین جفتی است — هم‌تمرین تو: <b>${escapeTelegramHtml(partnerNames.join('، '))}</b>`)
    }
  }
  const keyboard: TgKeyboardButton[][] = []
  if (link) keyboard.push([{ text: '🌐 باز کردن صفحهٔ تکلیف', url: link }])
  keyboard.push(
    [{ text: '⏱ شروع تمرین', callbackData: `ttstart:${task.id}` }],
    [{ text: '📤 تحویل از همین‌جا', callbackData: `ent:${task.id}` }]
  )
  if (task.dueDate) keyboard.push([{ text: '⏳ مهلتم کم است', callbackData: `treqext:${task.id}` }])

  const r = await sendTelegramHtml(task.student.telegramChatId, lines.join('\n'), { keyboard })
  if (!r.ok) return { ok: false, errorFa: r.errorFa }
  await db.task.update({
    where: { id: task.id },
    data: { tgSentAt: new Date(), sentAt: new Date(), sentVia: 'telegram' },
  })
  await db.taskEdit.create({ data: { taskId: task.id, summary: 'کارت تکلیف در تلگرام ارسال شد' } }).catch(() => {})

  // ——— خبردارکردن هم‌تمرین (۲۲) ———
  if (task.pairId && partnerNames.length > 0) {
    const f = await getBotFeatures()
    if (f.pairNotify) {
      const siblings = await db.task.findMany({
        where: { pairId: task.pairId, id: { not: task.id } },
        include: { student: true },
      })
      for (const sib of siblings) {
        if (!sib.student.telegramChatId || sib.tgSentAt) continue // کارت خودش جداگانه می‌رود
        void sendTelegramHtml(
          sib.student.telegramChatId,
          `🤝 تمرین جفتی جدید: «<b>${escapeTelegramHtml(task.title)}</b>»\nهم‌تمرین تو <b>${escapeTelegramHtml(task.student.name)}</b> است — منتظر کارت تکلیفت باش یا از 🏠 خانه ← 📚 تکالیف ببین.`
        )
      }
    }
  }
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

/** ثبت زمانِ اعلام‌شدهٔ شاگرد برای یک تکلیف + اطلاع به استاد + XP/رکورد/والد */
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

  // ——— XP (۴۳): به‌ازای هر ۱۵ دقیقه تمرین ۲ امتیاز (حداکثر ۱۰) ———
  void awardXp(task.studentId, Math.min(10, Math.max(2, Math.round(m / 15)))).catch(() => {})

  // ——— رکورد شخصی تمرین (۳۸/۵۲): پیام تبریک هنگام شکستن رکورد ———
  // دور ۳۱-باقیمانده (مرحلهٔ ۲۲ ممیزی) — read-then-write مسابقه‌ای بود: دو
  // اعلام هم‌زمانِ زمان هر دو «رکورد جدید» می‌گرفتند و مقدارِ کوچک‌تر می‌توانست
  // آخرین بنشیند. CAS با updateMany شرطی: فقط وقتی رکورد قبلی واقعاً شکست،
  // نوشتن و پیام تبریک اتفاق می‌افتد.
  const prevRecord = task.student.recordPracticeMin || 0
  if (m > prevRecord && m >= 10) {
    const won = await db.student
      .updateMany({
        where: { id: task.student.id, recordPracticeMin: prevRecord },
        data: { recordPracticeMin: m },
      })
      .then((r) => r.count === 1)
      .catch(() => false)
    if (won && task.student.telegramChatId) {
      void sendTelegramHtml(
        task.student.telegramChatId,
        [
          '🎉 <b>رکورد جدید!</b>',
          `با <b>${faDigits(m)} دقیقه</b> تمرین، رکورد شخصی‌ات (<i>${faDigits(prevRecord)} دقیقه</i>) را شکستی!`,
          'ادامه بده قهرمان 🏅 — <code>/progreso</code> برای دیدن پیشرفتت.',
        ].join('\n')
      )
    }
    void awardXp(task.studentId, 10).catch(() => {})
    void logBotEvent({ kind: 'info', title: `رکورد تمرین: ${task.student.name} — ${m} دقیقه`, studentId: task.studentId })
  }

  // ——— اطلاع به والد: «امروز تمرین کرد» (۶۴) ———
  if (task.student.parentChatId) {
    const f = await getBotFeatures()
    if (f.parentInstant) {
      void sendTelegramHtml(
        task.student.parentChatId,
        `🎧 <b>${escapeTelegramHtml(task.student.name)}</b> امروز روی «${escapeTelegramHtml(task.title)}» <b>${faDigits(m)} دقیقه</b> تمرین کرد.`
      )
    }
  }
  return { ok: true }
}

/** افزودن XP به شاگرد (۴۳) */
async function awardXp(studentId: string, points: number): Promise<void> {
  if (points <= 0) return
  const f = await getBotFeatures()
  if (!f.xpEnabled) return
  await db.student.update({ where: { id: studentId }, data: { xp: { increment: points } } }).catch(() => {})
}

/** پاسخ به دکمه‌های پرسش زمان (ttime / tmin / tcustom) */
async function handleTaskTimeCallback(u: TelegramUpdate, kind: 'time' | 'min' | 'custom', payload: string): Promise<void> {
  // ——— امنیت: کارتِ تکلیف فقط مالِ گفتگوی خودِ شاگرد/والدِ اوست ———
  // taskId در هر سه نوع موجود است: time/custom مستقیم، min به شکل id:minutes
  const sepIdx = kind === 'min' ? payload.lastIndexOf(':') : -1
  const gateTaskId = kind === 'min' ? payload.slice(0, sepIdx) : payload
  if (gateTaskId) {
    const gateTask = await db.task.findUnique({
      where: { id: gateTaskId },
      select: { student: { select: { id: true, telegramChatId: true } } },
    })
    if (gateTask && !(await isChatAllowedForStudent(u.chatId, gateTask.student))) {
      void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
      await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
      return
    }
  }
  if (kind === 'time') {
    // فاز ۲ (دور ۵۷) — نتیجهٔ askTaskTime دیگر نادیده گرفته نمی‌شود؛ شکست
    // به کاربر می‌رسد نه سکوت مطلق
    const r = await askTaskTime(payload)
    if (!r.ok) await sendTelegramHtml(u.chatId, r.errorFa || 'ثبت زمان الان ممکن نیست — دوباره تلاش کن.', { keyboard: mainKeyboard() })
    return
  }
  if (kind === 'custom') {
    const task = await db.task.findUnique({ where: { id: payload } })
    if (!task) {
      await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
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
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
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
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  // ——— امنیت: پاسخ متنی زمان فقط از گفتگوی خودِ شاگرد/والدِ او ———
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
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

// ————————— فاز ۲ (دور ۵۷) — زمانِ تمرینِ «پس از کلاس» (جلسه) —————————

/** شکلِ سبکِ جلسه برای ثبت زمان — فقط فیلدهایی که این جریان لازم دارد */
interface SessionPracticeTarget {
  id: string
  date: Date
  student: { id: string; name: string; telegramChatId: string | null; recordPracticeMin: number }
}

async function loadSessionPracticeTarget(sessionId: string): Promise<SessionPracticeTarget | null> {
  return db.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      date: true,
      student: { select: { id: true, name: true, telegramChatId: true, recordPracticeMin: true } },
    },
  })
}

/** پرسش زمان جلسه — دکمهٔ «⏱ ثبت زمان تمرین» پیگیری پس از کلاس (stime:<sessionId>) */
async function handleSessionTimeCallback(u: TelegramUpdate, sessionId: string, minutes?: number): Promise<void> {
  const session = await loadSessionPracticeTarget(sessionId)
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 این دکمه مالِ گفتگوی دیگری است')
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  if (minutes == null) {
    setConversation(u.chatId, 'session_time', sessionId)
    const rows: TgKeyboardButton[][] = [
      QUICK_MINUTES.slice(0, 3).map((m) => ({ text: labelMinutes(m), callbackData: `smin:${sessionId}:${m}` })),
      QUICK_MINUTES.slice(3).map((m) => ({ text: labelMinutes(m), callbackData: `smin:${sessionId}:${m}` })),
      [{ text: '✍️ عدد دیگه‌ای می‌نویسم', callbackData: `scustom:${sessionId}` }],
    ]
    await sendTelegramHtml(
      u.chatId,
      '⏱ روی کلاسِ امروز چقدر زمان گذاشتی؟\n(فقط همین جلسه — با دکمه یا عدد خودت)',
      { keyboard: rows }
    )
    return
  }
  await recordSessionPractice(session, minutes, 'دکمهٔ سریع')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> تمرین پس از کلاس — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/** دکمهٔ «عدد دیگه‌ای می‌نویسم» برای زمان جلسه (scustom:<sessionId>) */
async function handleSessionTimeCustomPrompt(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await loadSessionPracticeTarget(sessionId)
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  setConversation(u.chatId, 'session_time', sessionId)
  await sendTelegramHtml(u.chatId, 'چند دقیقه؟ فقط عدد را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
}

/** متنِ عددی شاگرد در پاسخ به پرسش زمان جلسه */
async function handleSessionTimeText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await loadSessionPracticeTarget(sessionId)
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const minutes = parseMinutesInput(u.text)
  if (!minutes) {
    setConversation(u.chatId, 'session_time', sessionId) // هنوز منتظر عدد هستیم
    await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 فقط عدد دقیقه را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
    return
  }
  await recordSessionPractice(session, minutes, 'پیام متنی')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> تمرین پس از کلاس — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/**
 * ثبت زمانِ تمرینِ پس از کلاس — مستقل از تکلیف (جلسه ستونی برای آن ندارد).
 * سندِ ثبت در رخدادهای ربات می‌نشیند (ریتروی/داشبورد استاد)، XP و رکورد شخصی
 * تمرین هم مثل ثبتِ زمانِ تکلیف اعمال می‌شود و استاد خبر می‌گیرد.
 */
async function recordSessionPractice(session: SessionPracticeTarget, minutes: number, via: string): Promise<void> {
  const m = Math.max(1, Math.min(12 * 60, Math.round(minutes)))
  void logBotEvent({
    kind: 'info',
    title: `تمرین پس از کلاس: ${session.student.name} — ${m} دقیقه (${via})`,
    studentId: session.student.id,
    detail: `session:${session.id}`,
  })
  // XP (۴۳) — همان مقیاسِ ثبتِ زمان تکلیف
  void awardXp(session.student.id, Math.min(10, Math.max(2, Math.round(m / 15)))).catch(() => {})
  // رکورد شخصی تمرین با CAS (الگوی دور ۳۱-باقیمانده — دو اعلام هم‌زمان دو «رکورد» نمی‌سازند)
  const prev = session.student.recordPracticeMin || 0
  if (m > prev) {
    const won = await db.student
      .updateMany({
        where: { id: session.student.id, recordPracticeMin: prev },
        data: { recordPracticeMin: m },
      })
      .then((r) => r.count === 1)
      .catch(() => false)
    if (won && session.student.telegramChatId) {
      void sendTelegramHtml(
        session.student.telegramChatId,
        [
          '🎉 <b>رکورد جدید!</b>',
          `با <b>${faDigits(m)} دقیقه</b> تمرین، رکورد شخصی‌ات (<i>${faDigits(prev)} دقیقه</i>) را شکستی!`,
          'ادامه بده قهرمان 🏅 — <code>/progreso</code> برای دیدن پیشرفتت.',
        ].join('\n')
      )
    }
  }
  void notifyTeacher(
    `⏱ <b>${escapeTelegramHtml(session.student.name)}</b> بعد از کلاسِ <b>${formatJalali(session.date)}</b> <b>${faDigits(m)} دقیقه</b> تمرین کرد.`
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

function takeConversation(chatId: string): TgConversation | null {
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
function peekConversation(chatId: string): TgConversation | null {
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

/**
 * دور ۳۱ — /cancel: دکمهٔ قرمزِ همه‌جا. هر جریان نیمه‌کاره‌ای که در هر یک از
 * سه موتور گفتگو (هسته، v5، v6) باز باشد بسته می‌شود و کاربر با اطمینان به
 * منو برمی‌گردد — پیش از این، تنها راه فرار از «بنویس…» دکمهٔ پنل یا ماندن
 * در فلوی نیمه‌کاره تا ۱۰ دقیقه (TTL) بود.
 */
async function handleCancelCommand(u: TelegramUpdate): Promise<void> {
  dropConversation(u.chatId)
  try {
    const v5 = await import('./telegram-v5')
    v5.cancelV5Flow(u.chatId)
  } catch { /* ماژول اختیاری است */ }
  try {
    const v6 = await import('./telegram-v6')
    v6.cancelV6Flow(u.chatId)
  } catch { /* ماژول اختیاری است */ }
  await sendTelegramHtml(
    u.chatId,
    [
      '✅ هر کاری در جریان بود لغو شد.',
      'از 🏠 خانه یا دکمه‌های زیر ادامه بده.',
    ].join('\n'),
    { keyboard: await menuKeyboardFor(u.chatId) }
  )
}

// ——— دستور /clase — کلاس بعدی + تایید ———

async function handleClaseCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    // اینجا فقط استاد/چنل می‌رسد — غریبه‌ها در گیتِ ورود جواب گرفته‌اند
    await deliverPanel(u, 'این بخش برای شاگردها و والدینِ کلاس است 🙏')
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  const blocks: string[] = []
  let pendingId: string | null = null
  for (const kid of kids) {
    const next = await db.session.findFirst({
      where: { studentId: kid.id, date: { gte: new Date() }, status: { not: 'canceled' } },
      orderBy: { date: 'asc' },
    })
    if (!next) {
      blocks.push(`<b>📅 کلاس بعدیِ ${escapeTelegramHtml(kid.name)}</b>\nهنوز ثبت نشده — به‌محض ثبت، همین‌جا خبرت می‌کنم.`)
      continue
    }
    if (next.confirmStatus === 'pending') pendingId = next.id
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
    blocks.push(
      [
        `<b>📅 کلاس بعدیِ ${escapeTelegramHtml(kid.name)}</b>`,
        `زمان: <b>${escapeTelegramHtml(formatJalaliWithWeekday(next.date))} — ساعت ${hhmm(next.date)}</b>`,
        `مدت: ${faDigits(next.durationMin)} دقیقه`,
        `موضوع: ${escapeTelegramHtml(next.topics)}`,
        statusLine,
      ]
        .filter((x) => x !== undefined && x !== '')
        .join('\n')
    )
  }
  // فاز پنل‌ها: همهٔ بچه‌ها در یک کارت + در همان پیام ویرایش
  const keyboard = pendingId ? sessionConfirmKeyboard(pendingId) : backRow()
  await deliverPanel(u, blocks.join('\n\n'), keyboard)
}

// ——— Poll سریع: پاسخ تقریباً آنی بدون وب‌هوک ———

let fastPollTimer: ReturnType<typeof setInterval> | null = null
let pollGeneration = 0
let lastPollBeat = 0

/**
 * اپدیت فوق‌سنگین — حلقهٔ re-poll فوری (به‌جای تیک‌های setInterval):
 * قبلاً هر ۵ ثانیه یک تیک شروع می‌شد؛ بعد از هر بستهٔ آپدیت تا ۵ ثانیه
 * «وقتِ مرده» صبر می‌شد تا تیکِ بعدی بیاید. حالا حلقه بلافاصله بعد از پایانِ
 * هر getUpdates دوباره می‌پرسد — تأخیر پاسخِ ربات از ~۵+ ثانیه به ~۰٫۲ ثانیه
 * می‌رسد. بیکاری همچنان روی long-poll بلندِ ۲۰ ثانیه‌ایِ تلگرام می‌نشیند
 * (ترافیک صفر) و فقط وقتی پیام هست دور می‌زند.
 * دور ۲۹ (واچ‌داگ) — قفل‌های مؤثر: نسل (generation) حلقه؛ اگر fetch تلگرام
 * معلق بماند (۲۰۲۶-۱۵-۱۲ شاهد است)، واچ‌داگ ۹۰ ثانیهٔ بی‌ضربان نسلِ تازه
 * می‌اندازد؛ نسلِ کهنه اگر برگردد خودش کنار می‌رود.
 */
export function startTelegramFastPoll(): void {
  if (fastPollTimer) return
  lastPollBeat = Date.now()
  pollGeneration++
  void fastPollLoop(pollGeneration)
  // واچ‌داگ ۵ ثانیه‌ای: قفل getUpdates (>۹۰ ثانیه) بازنشانی می‌شود تا سینکِ دستی
  // گرسنه نمانَد؛ بی‌ضربانی ۹۰+ ثانیه‌ای حلقه، نسل تازه می‌سازد (لاگ + ری‌استارت)
  let getUpdatesSince = 0
  fastPollTimer = setInterval(() => {
    // (.catch نسخهٔ ۲۷) — یک خطا در setInterval نباید به unhandledRejection سرریز کند
    if (Date.now() - lastPollBeat > 90_000) {
      console.error('[telegram] واچ‌داگ: حلقهٔ سریع ۹۰+ ثانیه بی‌ضربان — نسل تازه')
      lastPollBeat = Date.now()
      pollGeneration++
      void fastPollLoop(pollGeneration).catch((e) => console.error('[telegram] fast poll loop failed', e))
    }
    if (getUpdatesBusy) {
      if (!getUpdatesSince) getUpdatesSince = Date.now()
      else if (Date.now() - getUpdatesSince > 90_000) {
        console.error('[telegram] واچ‌داگ: قفل getUpdates ۹۰+ ثانیه بود — بازنشانی شد')
        getUpdatesBusy = false
        getUpdatesSince = 0
      }
    } else getUpdatesSince = 0
  }, 5_000)
}

async function fastPollLoop(gen: number): Promise<void> {
  for (;;) {
    if (gen !== pollGeneration) return // نسلِ کهنه — جای خود را به نسلِ تازه داده است
    lastPollBeat = Date.now() // ضربان در سرِ هر دور — حتی دُورهای آرام/خطا زنده شمرده شوند
    try {
      const t = await getTelegram()
      if (!pollAllowed(t) || (await telegramWebhookActiveLive())) {
        await sleep(2_500) // بدون توکن / وب‌هوک فعال — دُور آرام
        continue
      }
      const updates = await fetchUpdatesLongPoll()
      if (updates.length > 0) {
        // پردازش موازی مرتب (۹۳): هر گفتگو به‌ترتیب خودش، گفتگوها موازی
        await Promise.all(
          updates.map((u) =>
            processUpdateOrdered(u).catch((e) => {
              console.error('[telegram] fast poll process failed', e)
            })
          )
        )
        // دور ۲۲ (P0): آفست پس از پردازش — نه قبل از آن (آپدیت‌ها وسط راه گم نمی‌شوند)
        const maxId = Math.max(...updates.map((u) => u.updateId))
        await saveTelegram({ offset: maxId }).catch(() => {})
      }
    } catch {
      /* بی‌صدا — تلگرام یا اینترنت لحظه‌ای قطع است */
      await sleep(1_000) // backoff کوتاه — دورِ میلی‌ثانیه‌ای نچرخیم
      continue
    }
    // نفس‌کشیدنِ ۲۰۰ میلی‌ثانیه‌ای بین دورها؛ بیکاری روی long-poll تلگرام می‌نشیند
    await sleep(200)
  }
}

async function fetchUpdatesLongPoll(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t || !pollAllowed(t)) return []
  if (await telegramWebhookActiveLive()) return [] // وب‌هوک فعال — Poll ممنوع (۴۰۹)
  if (getUpdatesBusy) return [] // سینک دوره‌ای/دستی در حال خواندن است (۴۰۹)
  getUpdatesBusy = true
  try {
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
    return updates
    // دور ۲۲ (P0): آفست دیگر اینجا ذخیره نمی‌شود — مصرف‌کننده (fastPoll) بعد از
    // پردازشِ موفق ذخیره می‌کند تا آپدیت وسط راه گم نشود
  } finally {
    getUpdatesBusy = false
  }
}

// ————————————————————————————————————————————————
//  نسخهٔ ۴ — دستورها، تحویل از تلگرام، چک‌لیست، تایمر، تقویم،
//  پیشرفت/XP/نشان، کتابخانه، نظرسنجی جلسه، غیبت، تعویق مهلت،
//  پاسخ سریع استاد، صف اعلان و پیام‌های زمان‌دار
// ————————————————————————————————————————————————

// ——— ضد-اسپم (۹۰): سقف پیام‌های آزاد هر گفتگو در ساعت ———

const spamTimestamps = new Map<string, number[]>()
const SPAM_HOURLY_LIMIT = 6

function isSpammingChat(chatId: string): boolean {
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

// ——— رسانهٔ در انتظارِ انتخاب تکلیف (۱۳) ———

interface PendingMedia {
  fileId: string
  kind: NonNullable<TelegramUpdate['media']>['kind']
  fileName?: string
  mime?: string
  at: number
}
const pendingMedia = new Map<string, PendingMedia>()
const PENDING_MEDIA_TTL_MS = 10 * 60_000

function storePendingMedia(chatId: string, m: NonNullable<TelegramUpdate['media']>): void {
  pendingMedia.set(chatId, { ...m, at: Date.now() })
  if (pendingMedia.size > 200) {
    for (const [k, v] of pendingMedia) {
      if (Date.now() - v.at > PENDING_MEDIA_TTL_MS) pendingMedia.delete(k)
    }
  }
}

function takePendingMedia(chatId: string): PendingMedia | null {
  const p = pendingMedia.get(chatId)
  if (!p) return null
  pendingMedia.delete(chatId)
  if (Date.now() - p.at > PENDING_MEDIA_TTL_MS) return null
  return p
}

// ————————— دور ۳۵ (چت v2): اینباکس گفتگوها، بازکردن گفتگو، پاسخ سریع —————————

/** پیام‌های آزاد استاد چطور شمول خوانده‌شدن بگیرند؟ دکمهٔ chseen زیر پیام‌های
 *  استاد به شاگرد می‌رسد؛ اینجا فقط مهر می‌زنیم — بدون پیام اضافه. */

/** اینباکس استاد — آخرین گفتگوی هر شاگرد + نخوانده‌ها (دور ۳۵) */
async function handleChatInbox(u: TelegramUpdate): Promise<void> {
  const { teacherInbox } = await import('./chat-store')
  const items = await teacherInbox()
  if (items.length === 0) {
    await deliverPanel(u, 'هنوز گفتگویی ثبت نشده — وقتی شاگردی پیام بدهد اینجا می‌آید. 💬')
    return
  }
  const totalUnread = items.reduce((a, b) => a + b.unread, 0)
  const lines: string[] = [
    totalUnread > 0
      ? `💬 <b>گفتگوها</b> — ${faDigits(totalUnread)} پیام نخوانده در ${faDigits(items.filter((x) => x.unread > 0).length)} گفتگو 🟡`
      : '💬 <b>گفتگوها</b> — همه خوانده شده ✅',
  ]
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < items.length && i < 12; i++) {
    const it = items[i]
    const unseen = it.unread > 0 ? ` <b>(${faDigits(it.unread)} نخوانده)</b>` : ''
    lines.push(
      `${it.unread > 0 ? '🟡' : '⚪️'} <b>${escapeTelegramHtml(it.name)}</b>${unseen}\n` +
      `    ${escapeTelegramHtml(inboxPreview(it.lastBody, it.lastKind))} — <i>${formatJalaliWithWeekday(it.lastAt)}</i>`
    )
    rows.push([{ text: `${it.unread > 0 ? '🟡' : '💬'} ${it.name.slice(0, 24)}${it.unread > 0 ? ` (${faDigits(it.unread)})` : ''}`, callbackData: `chopen:${it.studentId}` }])
  }
  if (items.length > 12) lines.push(`… و ${faDigits(items.length - 12)} گفتگوی دیگر`)
  await deliverPanel(u, lines.join('\n'), [...rows, [{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }]])
}

/** بازکردن گفتگوی یک شاگرد: تاریخچهٔ اخیر + گیرندهٔ فعال می‌شود + نخوانده‌ها خوانده */
async function handleChatOpen(u: TelegramUpdate, studentId: string): Promise<void> {
  const { chatHistory } = await import('./chat-store')
  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
  if (!st) {
    await deliverPanel(u, 'این شاگرد پیدا نشد.')
    return
  }
  await markStudentThreadRead(st.id)
  const hist = await chatHistory(st.id, 12)
  const lines = [`💬 <b>گفتگو با ${escapeTelegramHtml(st.name)}</b> — آخرین پیام‌ها:`]
  if (hist.length === 0) {
    lines.push('هنوز پیامی ردوبدل نشده.')
  } else {
    for (const m of hist) {
      const who = m.sender === 'teacher' ? '👤 استاد' : `🧑‍🎓 ${escapeTelegramHtml(st.name)}`
      const body = m.kind === 'text' ? escapeTelegramHtml(m.body.slice(0, 160) || '…') : `[${inboxPreview(m.body, m.kind)}]`
      // دور ۳۶ — زمینهٔ ریپلای در تاریخچه
      const rctx = m.replyTo
        ? `↩️ <i>در جواب ${m.replyTo.sender === 'teacher' ? 'پیام استاد' : 'پیام خودش'}${m.replyTo.kind === 'text' && m.replyTo.body ? `: ${escapeTelegramHtml(m.replyTo.body.slice(0, 40))}${m.replyTo.body.length > 40 ? '…' : ''}` : ''}</i> `
        : ''
      lines.push(`${who}: ${rctx}${body}`)
    }
  }
  // گفتگوی فعال همین شاگرد می‌شود (اگر تلگرامش وصل است)
  if (st.telegramChatId) {
    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
    await setTeacherReplyTarget(st.id)
    lines.push('\n<i>گفتگو باز شد — هر چه بنویسی/بفرستی مستقیم به او می‌رود.</i>')
  } else {
    lines.push('\n⚠️ تلگرام این شاگرد وصل نیست — پاسخ فقط در تاریخچه ثبت می‌شود.')
  }
  await deliverPanel(
    u,
    lines.join('\n'),
    [
      ...quickReplyRows(studentId),
      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
    ]
  )
}

/** ارسال پاسخ سریع — همان مسیر ثبت/رسیدِ پیام متنی استاد */
async function handleQuickReply(u: TelegramUpdate, studentId: string, idx: number): Promise<void> {
  const text = QUICK_REPLIES[idx] ?? QUICK_REPLIES[0]
  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
  if (!st) {
    await deliverPanel(u, 'شاگرد پیدا نشد.')
    return
  }
  let delivered = false
  if (st.telegramChatId) {
    const r = await sendTelegramHtml(st.telegramChatId, `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(text)}`, {
      keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
    })
    delivered = r.ok
  }
  await recordChatMessage({ studentId: st.id, sender: 'teacher', body: text, kind: 'text', fromRole: 't', delivered })
  await markStudentThreadRead(st.id)
  if (st.telegramChatId) {
    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
    await setTeacherReplyTarget(st.id)
  }
  await deliverPanel(
    u,
    delivered
      ? `✅ رسید به ${escapeTelegramHtml(st.name)}\n<i>گفتگو باز است — ادامه بده.</i>`
      : 'ارسال نشد 🙈 تلگرام این شاگرد وصل نیست یا بلاک کرده.',
    [
      ...quickReplyRows(studentId),
      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
    ]
  )
}

/**
 * دور ۳۵ (چت v2) — رسانهٔ استاد در گفتگوی فعال: فورواردِ عینی به چت شاگرد.
 * قبلاً استاد اصلاً نمی‌توانست عکس/ویس بفرستد («از پنل مدیریت» می‌گرفت) و
 * توضیحِ صوتی/تصویری — مهم‌ترین ابزار معلم زبان — در گفتگو غایب بود.
 * ترتیب: فوروارد تلگرامی (ارزان و بی‌افت کیفیت) → بازارسال بافر → خطای روشن.
 */
async function handleTeacherChatMedia(u: TelegramUpdate): Promise<void> {
  // دور ۳۶ — ریپلای بومی استاد بر گیرندهٔ فعال مقدم است (مثل متن)
  let target = await getTeacherReplyTarget()
  let replyToId: string | null = null
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src) {
      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
      if (st?.telegramChatId) {
        target = { studentId: st.id, name: st.name, chatId: st.telegramChatId }
        replyToId = src.id
      }
    }
  }
  const media = u.media
  if (!target) {
    await sendTelegramHtml(
      u.chatId,
      'برای فرستادن فایل، اول گیرنده را انتخاب کن — از «💬 گفتگوها» یا بنویسش تا شاگردها بیایند.',
      { keyboard: teacherMenuButtons() }
    )
    return
  }
  if (!media) {
    await sendTelegramHtml(u.chatId, 'فایلی پیدا نشد — دوباره بفرستش.')
    return
  }
  // پیام مبنا برای ریپلایِ بومی در چت شاگرد
  let nativeReplyId: number | null = null
  if (replyToId) {
    const dst = await db.chatMessage.findUnique({ where: { id: replyToId }, select: { tgMsgIdStudent: true } })
    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
  }
  const kindFa: Record<string, string> = {
    photo: '📷 عکس', voice: '🎙 ویس', audio: '🎵 صدا', video: '🎬 ویدیو',
    document: '📎 فایل', animation: '🎞 گیف', sticker: '🖼 استیکر', video_note: '🎥 ویدیو-پیام',
  }
  let delivered = false
  let sentMsgId: number | undefined
  // دور ۳۸ — آلبوم استاد: «یک» ردیف چت برای کل آلبوم + فوروارد ترتیبی همهٔ
  // اعضا (تلگرام فوروارد پیام‌های هم‌گروه را آلبوم بازسازی می‌کند). ثبت قبل
  // از ارسال تا مُهرِ همهٔ اعضا روی همین ردیف بنشیند و ویرایش کپشن هم همین‌جا.
  const album = u.albumMedia && u.albumMedia.length > 1 ? u.albumMedia : null
  const albumRec = album
    ? await recordChatMessage({
        studentId: target.studentId, sender: 'teacher',
        body: u.text.slice(0, 1000), kind: media.kind,
        fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
        fromRole: 't', delivered: true, replyToId,
        isEdit: u.isEdit, srcMsgId: u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null, srcChatId: u.chatId,
      })
    : null
  if (albumRec && albumRec.ok && albumRec.edited) {
    void sendTelegramHtml(target.chatId, `✏️ <i>استاد کپشن آلبوم را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`)
    return
  }
  if (album && !nativeReplyId) {
    let fwdOk = 0
    const sentIds: number[] = []
    for (const member of album) {
      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: member.messageId })
      if (fr.ok && fr.result?.message_id) {
        fwdOk++
        sentIds.push(fr.result.message_id)
      }
    }
    delivered = fwdOk === album.length
    sentMsgId = sentIds[0]
    // مُهر همهٔ اعضا روی همان ردیفِ واحد آلبوم
    if (fwdOk && albumRec?.ok) for (const mid of sentIds) void stampChatMsgTgId(albumRec.id, 'student', mid)
  } else if (u.messageId && !nativeReplyId) {
    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: u.messageId })
    delivered = fr.ok
    sentMsgId = fr.ok ? fr.result?.message_id : undefined
  }
  // ۲) بازارسال بافر (فوروارد شکست خورد یا ریپلای بومی لازم است)
  if (!delivered) {
    const buffer = await downloadTelegramFile(media.fileId)
    if (buffer) {
      const fileName = media.fileName || `file-${Date.now()}`
      const r = await sendTelegramFile(target.chatId, buffer, fileName, media.mime || 'application/octet-stream', {
        caption: u.text ? `💬 پیام استاد: ${u.text.slice(0, 200)}` : undefined,
        replyToMessageId: nativeReplyId ?? undefined,
      })
      delivered = r.ok
      sentMsgId = r.messageId
    }
  }
  // ۳) فورواردِ موفقِ بدون ریپلای که ریپلای لازم داشت → متن زمینه می‌چسبد
  if (delivered && nativeReplyId && sentMsgId == null) {
    void sendTelegramHtmlWithReply(
      target.chatId,
      `↩️ <i>در جواب پیام شما</i>\n${escapeTelegramHtml(u.text.slice(0, 300)) || '📎 فایل'}`,
      nativeReplyId
    )
  }
  // ثبت در تاریخچهٔ گفتگو (چت v2) + خواندن نخوانده‌ها + نگاشت دو طرف (دور ۳۶)
  // دور ۳۸ — آلبوم همین‌جا بالاتر ثبت شده (یک ردیف برای کل آلبوم)؛ دوباره ثبت نمی‌شود
  if (!albumRec) {
    await recordChatMessage({
      studentId: target.studentId, sender: 'teacher',
      body: u.text.slice(0, 1000), kind: media.kind,
      fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
      fromRole: 't', delivered, replyToId,
      tgMsgIdStudent: delivered && sentMsgId ? BigInt(sentMsgId) : null,
      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
    })
  }
  await markStudentThreadRead(target.studentId)
  setConversation(u.chatId, 'teacher_reply', target.chatId)
  await sendTelegramHtml(
    u.chatId,
    delivered
      ? `✅ ${kindFa[media.kind] || 'فایل'} به ${escapeTelegramHtml(target.name)} رسید\n<i>گفتگو باز است — متن و فایل بعدی هم به او می‌رود.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
  void (await import('./sync')).kickSync()
}

/** رسانهٔ رسیده از شاگرد → جریان تحویل یا انتخاب تکلیف (۱۳) */
async function handleIncomingMedia(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    // دور ۳۵ (چت v2) — رسانهٔ دولطرفه: استاد هم عکس/ویس/فایل در گفتگوی فعال
    // می‌فرستد. اگر گفتگویی باز نباشد، همان راهنمای قبلی می‌آید.
    await handleTeacherChatMedia(u)
    return
  }
  const who = await whoIsChat(u.chatId)
  if (!who) return // غریبه — گیت ورود قبلاً جواب داده
  // دور ۳۶ — رسانهٔ بدون فایل (موقعیت/مخاطب/نظرسنجی): تکلیف نیست، پیام گفتگوست.
  // مستقیم همان مسیر «فایل آزاد» می‌رود: ثبت تاریخچه + فوروارد به استاد.
  if (!u.media && u.meta && who.role === 'student') {
    await sendFreeMediaToTeacher(u, who)
    return
  }
  if (who.role !== 'student') {
    await sendTelegramHtml(u.chatId, 'برای تحویل تکلیف، فایل را از گفتگوی خودِ شاگرد بفرست 🙏', { keyboard: mainKeyboard() })
    return
  }
  const conv = peekConversation(u.chatId)
  if (conv && conv.kind === 'submit') {
    dropConversation(u.chatId)
    await processSubmissionMedia(u, who, conv.refId)
    return
  }
  // تکلیف انتخاب نشده — رسانه را نگه دار و بپرس
  storePendingMedia(u.chatId, u.media!)
  const keyboard = await taskPickerKeyboard(who.id, true)
  if (!keyboard) {
    pendingMedia.delete(u.chatId)
    // نسخهٔ ۳۳ — تکلیف بازی نیست: فایل آزاد مستقیم برای استاد می‌رود (هر محتوایی، نه فقط متن)
    await sendFreeMediaToTeacher(u, who)
    return
  }
  // نسخهٔ ۳۳ — «فایل تکلیف نیست» هم گزینه است: هر فایلی مستقیم به استاد می‌رسد
  const withFree: TgKeyboardButton[][] = [...keyboard]
  withFree.splice(Math.max(0, withFree.length - 1), 0, [
    { text: '📤 فایل تکلیف نیست — بفرست به استاد', callbackData: 'ff:1' },
  ])
  await sendTelegramHtml(
    u.chatId,
    '📤 گرفتمش! این فایل برای <b>کدام تکلیف</b> است؟\n(اگر تکلیف نیست، دکمهٔ آخر را بزن)',
    { keyboard: withFree }
  )
}

/**
 * نسخهٔ ۳۳ — فایل آزاد شاگرد → استاد (هر نوع محتوا، بدون تکلیف).
 * همان حکمِ پیام آزاد متنی: ماتریس اعلان استاد (studentMsg)، ضد-اسپمِ ساعتی،
 * «گیرندهٔ فعال» برای پاسخ استاد و دکمهٔ «پاسخ به شاگرد» زیر فایل.
 * اولویت ارسال: فورواردِ خودِ پیام (بدون دانلود) → دانلود و ارسال مجدد.
 */
async function sendFreeMediaToTeacher(
  u: TelegramUpdate,
  who: { id: string; name: string },
  presetMedia?: PendingMedia | null
): Promise<void> {
  const t = await getTelegram()
  if (isSpammingChat(u.chatId)) {
    await deliverPanel(u, 'آهسته‌تر 🙏 فایل‌های زیادی در ساعت فرستادی — کمی بعد دوباره بفرست.')
    void logBotEvent({ kind: 'spam', title: 'فایل آزاد بیش از حد', chatId: u.chatId })
    return
  }
  if (!t?.teacherChatId) {
    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏', { keyboard: mainKeyboard() })
    return
  }
  if (!(await teacherNotifOn('studentMsg'))) {
    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی استاد اعلان پیام شاگرد را خاموش کرده است 🙏', { keyboard: mainKeyboard() })
    return
  }
  const media = presetMedia || u.media
  // دور ۳۶ — رسانهٔ بدون فایل: meta جایگزین media است؛ فورواردِ خودِ پیام
  // (messageId) موقعیت/مخاطب/نظرسنجی را عیناً به استاد می‌رساند.
  if (!media && !u.meta) {
    await sendTelegramHtml(u.chatId, 'فایلی برای ارسال پیدا نشد — دوباره بفرستش.', { keyboard: mainKeyboard() })
    return
  }
  // گفتگوی پیوسته: پاسخ بعدی استاد بدون دکمه به همین شاگرد می‌رسد
  await setTeacherReplyTarget(who.id)
  const kindFa: Record<string, string> = {
    photo: 'عکس', voice: 'ویس', audio: 'صدا', video: 'ویدیو',
    document: 'فایل', animation: 'گیف', sticker: 'استیکر', video_note: 'ویدیو-پیام',
    // دور ۳۶ — رسانه‌های بدون فایل
    location: '📍 موقعیت', contact: '👤 مخاطب', poll: '📊 نظرسنجی',
  }
  const label = escapeTelegramHtml(who.name)
  // دور ۳۶ — ریپلای بومی شاگرد روی پیام/فایل قبلی استاد → زمینهٔ «↩️ در جواب…»
  let replyCtx = ''
  let replyToId: string | null = null
  if (u.replyToMessageId) {
    const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
    if (src) {
      replyToId = src.id
      const full = await db.chatMessage.findUnique({ where: { id: src.id }, select: { body: true, kind: true } })
      if (full && full.kind === 'text' && full.body) {
        replyCtx = `↩️ <i>در جواب پیام خودم: ${escapeTelegramHtml(full.body.slice(0, 80))}${full.body.length > 80 ? '…' : ''}</i>\n`
      } else if (full) {
        replyCtx = `↩️ <i>در جواب ${inboxPreview(full.body, full.kind)}ی خودم</i>\n`
      }
    }
  }
  // دور ۳۶ — پیش‌ثبت در تاریخچه (رسانهٔ شاگرد هم مثل متن ماندگار است)؛
  // بعد از فوروارد موفق، message_id نسخهٔ استاد مهر می‌خورد.
  // دور ۳۷ — ویرایش کپشن رسانه: ردیف همان پیام به‌روزرسانی می‌شود و به‌جای
  // فوروارد تکراری، اطلاع ✏️ می‌رود (کپشن بدون فایل معنا ندارد — متن کافی است).
  // دور ۳۸ — آلبوم: «یک» ردیف برای کل آلبوم. kind عکس/ویدئوی عضو اول، کپشن
  // متن ردیف، و srcMsgId = پیامِ کپشن‌دار (کلید ویرایش). مُهر همهٔ اعضا بعد
  // از فوروارد روی همین ردیف می‌نشیند.
  const isAlbum = Boolean(u.albumMedia && u.albumMedia.length > 1 && !presetMedia)
  const rec = await recordChatMessage({
    studentId: who.id, sender: 'student',
    body: (u.text || (u.meta ? u.meta.text : '')).slice(0, 1000),
    kind: u.meta ? u.meta.kind : (media ? media.kind : 'text'),
    fileId: media?.fileId ?? null, fileName: media?.fileName ?? null, mime: media?.mime ?? null,
    fromRole: 's', delivered: Boolean(t?.teacherChatId), replyToId,
    isEdit: u.isEdit,
    srcMsgId: isAlbum
      ? (u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null)
      : (u.messageId != null ? BigInt(u.messageId) : null),
    srcChatId: u.chatId,
  })
  if (rec.ok && rec.edited) {
    if (t?.teacherChatId) {
      void sendTelegramHtml(
        t.teacherChatId,
        `✏️ <b>${escapeTelegramHtml(who.name)}</b> کپشن رسانه‌اش را ویرایش کرد:\n\n${escapeTelegramHtml((u.text || u.meta?.text || '…').slice(0, 800))}`
      )
    }
    await deliverPanel(u, 'ویرایشش ثبت شد ✅')
    await rememberSeenChat(u, who.name)
    return
  }
  const album = isAlbum ? u.albumMedia! : null
  const hdr = u.meta
    ? `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}${u.meta.text ? `: ${escapeTelegramHtml(u.meta.text.slice(0, 120))}` : ''}`
    : album
      ? `📤 <b>آلبوم از ${label}</b> (${album.length} رسانه)${u.text ? ` — ${escapeTelegramHtml(u.text.slice(0, 120))}` : ''}`
      : `📤 <b>فایل از ${label}</b> (${kindFa[media?.kind || ''] || 'فایل'}) — تکلیف نیست`
  void sendTelegramHtml(
    t.teacherChatId,
    `${hdr}\n${replyCtx}`,
    // دور ۳۶ — پاسخ سریع زیر فورواردِ رسانه هم (مثل متن)
    {
      keyboard: [
        [{ text: `💬 پاسخ به ${label.slice(0, 20)}`, callbackData: `reply:${u.chatId}` }],
        ...quickReplyRows(who.id),
      ],
    }
  )
  let delivered = false
  // دور ۳۸ — آلبوم: همهٔ اعضا یک‌جا با فوروارد ترتیبی — تلگرام پیام‌های
  // هم‌گروه را در چت مقصد به‌صورت آلبوم بازسازی می‌کند.
  if (album) {
    let fwdOk = 0
    const sentIds: number[] = []
    for (const member of album) {
      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: member.messageId })
      if (fr.ok && fr.result?.message_id) {
        fwdOk++
        sentIds.push(fr.result.message_id)
      }
    }
    delivered = fwdOk === album.length
    // مُهر همهٔ اعضا: ریپلای استاد روی «هر» عکس آلبوم به همین ردیف وصل می‌شود
    if (fwdOk && rec.ok) for (const mid of sentIds) void stampChatMsgTgId(rec.id, 'teacher', mid)
  } else if (!presetMedia && u.messageId) {
    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: u.messageId })
    delivered = fr.ok
    // دور ۳۶ — مُهر message_id فوروارد روی ردیف ثبت‌شده (ریپلای بومی استاد)
    if (fr.ok && rec.ok && fr.result?.message_id) {
      void stampChatMsgTgId(rec.id, 'teacher', fr.result.message_id)
    }
  }
  if (!delivered) {
    if (u.meta && !media) {
      // بازسازی متنی وقتی فوروارد نشد — محتوا از بین نمی‌رود
      const r = await sendTelegramHtml(t.teacherChatId, `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}: ${escapeTelegramHtml(u.meta.text.slice(0, 200))}`)
      delivered = r.ok
      if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
    } else if (media) {
      void sendChatAction(t.teacherChatId, 'upload_document')
      const buffer = await downloadTelegramFile(media.fileId)
      if (buffer) {
        const fileName =
          media.fileName ||
          (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
        const r = await sendTelegramFile(t.teacherChatId, buffer, fileName, media.mime || 'application/octet-stream', {
          caption: `📤 ${label}`,
        })
        delivered = r.ok
        if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
      }
    }
  }
  await deliverPanel(
    u,
    delivered
      ? '📤 فایلت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
      : 'فایل ثبت شد ولی الان به استاد نرسید 🙈 — دوباره بفرستش.'
  )
  await rememberSeenChat(u, who.name)
  void logBotEvent({ kind: 'info', title: `فایل آزاد: ${who.name} (${u.meta ? u.meta.kind : media?.kind || 'text'})`, chatId: u.chatId, studentId: who.id })
}

/** ذخیرهٔ رسانه به‌عنوان تحویل تکلیف — ۱۳ */
async function processSubmissionMedia(
  u: TelegramUpdate,
  who: { id: string; name: string },
  taskId: string,
  presetMedia?: PendingMedia
): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
  if (!task || task.studentId !== who.id) {
    await sendTelegramHtml(u.chatId, 'این تکلیف مالِ تو نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  const gate = await submissionGate(u, task)
  if (!gate) return

  const media = presetMedia || (u.media ? { ...u.media } : null)
  if (!media) {
    setConversation(u.chatId, 'submit', taskId)
    await sendTelegramHtml(u.chatId, 'فایل یا متن تحویلت را بفرست.')
    return
  }
  await sendTelegramHtml(u.chatId, '⏳ دارم فایلت را می‌گیرم…')
  const buffer = await downloadTelegramFile(media.fileId)
  if (!buffer) {
    storePendingMedia(u.chatId, media)
    setConversation(u.chatId, 'submit', taskId)
    await sendTelegramHtml(u.chatId, 'فایل را نتوانستم بگیرم 🙈 دوباره بفرستش (حجمش باید زیر ۲۰ مگابایت باشد).')
    return
  }
  const isAudio = (media.mime || '').startsWith('audio/') || media.kind === 'voice'
  const fileName =
    media.fileName ||
    (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
  const mime = media.mime || 'application/octet-stream'

  const { saveFile, getOrCreateStudentDriveFolder } = await import('./storage')
  const folder = await getOrCreateStudentDriveFolder(task.student)
  let storedKey: string
  try {
    storedKey = await saveFile(buffer, fileName, mime, { compressAudio: true, driveFolderId: folder })
  } catch {
    await sendTelegramHtml(u.chatId, 'ذخیرهٔ فایل ناموفق بود 🙈 دوباره امتحان کن.', { keyboard: mainKeyboard() })
    return
  }

  const subData = {
    driveLink: task.submission?.driveLink ?? null,
    note: u.text ? u.text.slice(0, 500) : task.submission?.note ?? null,
    fileName: isAudio ? (task.submission?.fileName ?? null) : fileName,
    filePath: isAudio ? (task.submission?.filePath ?? null) : storedKey,
    audioPath: isAudio ? storedKey : (task.submission?.audioPath ?? null),
    audioName: isAudio ? fileName : (task.submission?.audioName ?? null),
    submittedAt: new Date(),
  }
  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
  await db.taskEdit.create({ data: { taskId: task.id, summary: `تحویل از تلگرام (${media.kind})` } }).catch(() => {})

  await sendTelegramHtml(
    u.chatId,
    `📤 تحویل «<b>${escapeTelegramHtml(task.title)}</b>» ثبت شد ✅\nممنون! استاد خبردار شد — نتیجهٔ بررسی را همین‌جا می‌فرستم.`,
    { keyboard: mainKeyboard() }
  )
  void logBotEvent({ kind: 'info', title: `تحویل از تلگرام: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })

  // اطلاع به استاد: متن + خودِ فایل (۶۲)
  const t = await getTelegram()
  if (t?.teacherChatId) {
    void sendTelegramHtml(t.teacherChatId, `📥 <b>تحویل از تلگرام</b>\n${escapeTelegramHtml(who.name)} — «${escapeTelegramHtml(task.title)}»`)
    void sendTelegramFile(t.teacherChatId, buffer, fileName, mime, { caption: `📤 ${escapeTelegramHtml(who.name)} — ${escapeTelegramHtml(task.title)}` })
  }

  await runSubmissionSideEffects(task.id)

  // ——— آپلود خودکار در گوگل درایوِ خودِ شاگرد (نسخهٔ ۱۵) ———
  void maybeUploadToStudentDrive(task, buffer, fileName, mime)
}

/**
 * آپلود خودکار تحویل در گوگل درایوِ شخصیِ شاگرد (نسخهٔ ۱۵).
 * اگر شاگرد وصل نباشد، بی‌صدا رد می‌شود — تحویلِ داخل ربات/پنل همیشه کامل است.
 */
async function maybeUploadToStudentDrive(
  task: { id: string; title: string; studentId: string },
  buffer: Buffer,
  fileName: string,
  mime: string
): Promise<void> {
  try {
    const { getStudentDrive, uploadToStudentDrive } = await import('./student-drive')
    const conn = await getStudentDrive(task.studentId)
    if (!conn) return // وصل نیست — بی‌صدا رد شو
    const r = await uploadToStudentDrive(task.studentId, buffer, fileName, mime, task.title)
    if (r.ok && r.link) {
      await db.submission.update({ where: { taskId: task.id }, data: { studentDriveLink: r.link } }).catch(() => {})
      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
      if (s?.telegramChatId) {
        void sendTelegramHtml(
          s.telegramChatId,
          [
            `☁️ فایلت در <b>گوگل درایو خودت</b> هم ذخیره شد ✅`,
            `پوشه: <code>Spanish_Academy_Homework</code> (با تاریخ امروز)`,
            escapeTelegramHtml(r.link),
          ].join('\n')
        ).catch(() => {})
      }
    } else if (r.reason && r.reason !== 'not-connected' && r.reason !== 'drive-not-configured') {
      // خطای واقعی — تحویلِ اصلی سالم است؛ فقط خبر می‌دهیم درایو پایش مشکل دارد
      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
      if (s?.telegramChatId) {
        void sendTelegramHtml(
          s.telegramChatId,
          `☁️ ذخیرهٔ فایل در گوگل درایوت الان نشد (${escapeTelegramHtml(String(r.reason).slice(0, 80))}) — تحویلت داخل ربات کامل ثبت شد. بعداً خودکار دوباره امتحان می‌کنم.`
        ).catch(() => {})
      }
    }
  } catch { /* هرگز نباید مسیرِ اصلیِ تحویل را خراب کند */ }
}

/** متنِ شاگرد در جریان تحویل → ثبت به‌عنوان پیام تحویل (۱۳) */
async function handleSubmitText(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student' || who.id !== task.studentId) {
    await sendTelegramHtml(u.chatId, '🔒 تحویل فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const gate = await submissionGate(u, task)
  if (!gate) return
  const note = u.text.slice(0, 500)
  const subData = {
    driveLink: task.submission?.driveLink ?? null,
    note,
    fileName: task.submission?.fileName ?? null,
    filePath: task.submission?.filePath ?? null,
    audioPath: task.submission?.audioPath ?? null,
    audioName: task.submission?.audioName ?? null,
    submittedAt: new Date(),
  }
  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
  await db.taskEdit.create({ data: { taskId: task.id, summary: 'تحویل متنی از تلگرام' } }).catch(() => {})
  await sendTelegramHtml(
    u.chatId,
    `📤 ثبت شد ✅ پیامِ تحویلت برای «<b>${escapeTelegramHtml(task.title)}</b>» ذخیره شد.\nاگر فایل/عکس/ویس هم داری، همین‌جا بفرست تا اضافه شود.`,
    { keyboard: mainKeyboard() }
  )
  void logBotEvent({ kind: 'info', title: `تحویل متنی: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })
  // نسخهٔ ۳۲ — اعلان تحویل رسانه هم از ماتریس استاد می‌گذرد (قبلاً بی‌دکمه روشن می‌شد)
  void notifyTeacher(`📥 <b>${escapeTelegramHtml(who.name)}</b> «${escapeTelegramHtml(task.title)}» را از تلگرام تحویل داد:\n«${escapeTelegramHtml(note.slice(0, 300))}»`, { event: 'submissions' })
  await runSubmissionSideEffects(task.id)

  // ——— نسخهٔ ۱۵: متنِ تحویل هم در درایوِ خودِ شاگرد ذخیره می‌شود ———
  void maybeUploadToStudentDrive(
    task,
    Buffer.from(`📚 ${task.title}\n\n— پاسخ من —\n\n${note}`, 'utf8'),
    `respuesta-${Date.now()}.txt`,
    'text/plain'
  )
}

/** قفل‌های تحویل (مهلت/بررسی‌شده/وابستگی) — مشابه صفحهٔ شاگرد */
async function submissionGate(u: TelegramUpdate, task: { dueDate: Date | null; status: string; dependsOnTaskId: string | null; title: string }): Promise<boolean> {
  if (task.dueDate && task.dueDate.getTime() < Date.now()) {
    await sendTelegramHtml(
      u.chatId,
      '⏰ مهلت این تکلیف گذشته است. اگر وقت بیشتری لازم داری، دکمهٔ «مهلتم کم است» را در کارت تکلیف بزن تا استاد تمدیدش کند.'
    )
    return false
  }
  if (task.status === 'checked') {
    await sendTelegramHtml(u.chatId, 'این تکلیف بررسی و نمره‌گذاری شده است ✅ برای تغییرش با استاد هماهنگ کن.')
    return false
  }
  if (task.dependsOnTaskId) {
    const dep = await db.task.findUnique({ where: { id: task.dependsOnTaskId } })
    if (dep && dep.status !== 'submitted' && dep.status !== 'checked') {
      await sendTelegramHtml(u.chatId, `🔒 این تکلیف هنوز باز نشده — اول «${escapeTelegramHtml(dep.title)}» را تحویل بده.`)
      return false
    }
  }
  return true
}

/** اثرهای جانبی مشترکِ هر تحویل (وب و تلگرام): XP، نشان، والد، وابسته، جفتی */
export async function runSubmissionSideEffects(taskId: string): Promise<void> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: { student: true, submission: true },
  })
  if (!task || !task.submission) return
  const onTime = task.dueDate ? task.submission.submittedAt.getTime() <= task.dueDate.getTime() : true

  // ——— XP تحویل (۴۳): +۵ پایه، +۵ اگر به‌موقع ———
  const f = await getBotFeatures()
  if (f.xpEnabled) {
    await db.student.update({ where: { id: task.studentId }, data: { xp: { increment: onTime ? 10 : 5 } } }).catch(() => {})
  }

  // ——— نشان‌های تازه (۴۵) ———
  void checkAndNotifyBadges(task.studentId).catch(() => {})

  // ——— والد: اعلان لحظه‌ای تحویل (۶۵) ———
  if (task.student.parentChatId && f.parentInstant) {
    void sendTelegramHtml(
      task.student.parentChatId,
      `📥 <b>${escapeTelegramHtml(task.student.name)}</b> تکلیف «${escapeTelegramHtml(task.title)}» را ${onTime ? '<b>به‌موقع</b>' : ''} تحویل داد ✅`
    )
  }

  // ——— بازشدن تکلیف وابسته (۲۱) ———
  const dependents = await db.task.findMany({
    where: { dependsOnTaskId: taskId, studentId: task.studentId },
    select: { id: true, title: true },
  })
  if (task.student.telegramChatId) {
    for (const dep of dependents) {
      void sendTelegramHtml(task.student.telegramChatId, `🔓 تکلیف بعدی‌ات باز شد: «<b>${escapeTelegramHtml(dep.title)}</b>»`)
    }
  }

  // ——— تمرین جفتی: نتیجهٔ هر دو (۲۲) ———
  if (task.pairId) await notifyPairResults(task.pairId).catch(() => {})
}

/** وقتی هر دو عضو تمرین جفتی تحویل دادند — نتیجه به هر دو (۲۲) */
async function notifyPairResults(pairId: string): Promise<void> {
  const f = await getBotFeatures()
  if (!f.pairNotify) return
  const tasks = await db.task.findMany({
    where: { pairId },
    include: { student: true, submission: true },
  })
  if (tasks.length < 2) return
  const allSubmitted = tasks.every((t) => t.submission)
  if (!allSubmitted) {
    // اطلاع به هنوز-تحویل‌نداده‌ها
    for (const t of tasks) {
      if (t.submission || !t.student.telegramChatId) continue
      const partner = tasks.find((x) => x.id !== t.id)
      if (partner) {
        void sendTelegramHtml(
          t.student.telegramChatId,
          `🤝 هم‌تمرینت <b>${escapeTelegramHtml(partner.student.name)}</b> بخش خودش را تحویل داد — نوبت توست!`
        )
      }
    }
    return
  }
  for (const t of tasks) {
    if (!t.student.telegramChatId) continue
    const partner = tasks.find((x) => x.id !== t.id)
    if (!partner) continue
    const mine = t.timeSpentMin
    const theirs = partner.timeSpentMin
    const timeLine =
      mine && theirs
        ? `\n⏱ زمان‌ها: تو ${faDigits(mine)} دقیقه — ${escapeTelegramHtml(partner.student.name)} ${faDigits(theirs)} دقیقه`
        : ''
    void sendTelegramHtml(
      t.student.telegramChatId,
      `🤝 <b>تمرین جفتی کامل شد!</b>\nتو و <b>${escapeTelegramHtml(partner.student.name)}</b> هر دو «${escapeTelegramHtml(t.title)}» را تحویل دادید ✅${timeLine}`
    )
  }
}

// ——— نشان‌ها (۴۵) ———

/** محاسبهٔ نشان‌های تازه + پیام تبریک به شاگرد */
export async function checkAndNotifyBadges(studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) return
  const tasks = await db.task.findMany({
    where: { studentId, createdAt: { gte: new Date(Date.now() - 365 * 24 * 3600_000) } },
    include: { submission: { select: { submittedAt: true, quality: true } } },
  })
  const { computeGamify } = await import('./gamify')
  const stats = computeGamify(
    tasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
    }))
  )
  const earnedIds = stats.badges.filter((b) => b.earned).map((b) => b.id)
  let prevIds: string[] = []
  try {
    prevIds = student.badges ? (JSON.parse(student.badges) as string[]) : []
  } catch {
    prevIds = []
  }
  const fresh = earnedIds.filter((id) => !prevIds.includes(id))
  await db.student.update({ where: { id: studentId }, data: { badges: JSON.stringify(earnedIds) } }).catch(() => {})
  if (fresh.length > 0 && student.telegramChatId) {
    const all = stats.badges.filter((b) => fresh.includes(b.id))
    void sendTelegramHtml(
      student.telegramChatId,
      [
        '🏅 <b>نشان جدید گرفتی!</b>',
        ...all.map((b) => `${b.icon} <b>${b.label}</b> — ${b.hint}`),
        'آفرین! ادامه بده 🌟',
      ].join('\n')
    )
    void logBotEvent({ kind: 'info', title: `نشان جدید: ${student.name} — ${all.map((b) => b.label).join('، ')}`, studentId })
  }
}

// ——— جزئیات تکلیف + چک‌لیست تعاملی (۱۴/۱۸) ———

function taskDetailHtml(task: {
  title: string
  status: string
  dueDate: Date | null
  items: { id: string; text: string; done: boolean; difficulty: number | null }[]
}): string {
  const lines = [`<b>📚 ${escapeTelegramHtml(task.title)}</b>`]
  const statusLabel = task.status === 'submitted' ? 'تحویل داده — منتظر بررسی' : task.status === 'checked' ? 'بررسی‌شده ✅' : 'باز'
  lines.push(`وضعیت: ${statusLabel}`)
  if (task.dueDate) lines.push(`⏰ مهلت: <b>${escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate))}</b>`)
  if (task.items.length > 0) {
    lines.push('', '<b>موارد:</b>')
    task.items.forEach((i, idx) => {
      lines.push(`${i.done ? '✅' : '⬜'} ${faDigits(idx + 1)}. ${escapeTelegramHtml(i.text)}${difficultyLabel(i.difficulty)}`)
    })
  }
  return lines.join('\n')
}

async function handleTaskDetailCallback(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: { student: { select: { id: true, telegramChatId: true } }, items: { orderBy: { order: 'asc' } } },
  })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    return
  }
  // نسخهٔ ۲۸: کارت جزئیات در همان پیامِ دکمه ویرایش می‌شود؛ در شکست، کارت تازه می‌آید
  const html = taskDetailHtml(task)
  const keyboard = taskActionKeyboard(task)
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, html, { keyboard })) return
  }
  await sendTelegramHtml(u.chatId, html, { keyboard })
}

/** دکمه‌های کارت جزئیات: تیک آیتم‌ها + تایمر + تحویل + تمدید */
function taskActionKeyboard(task: {
  id: string
  timerStartedAt: Date | null
  dueDate: Date | null
  status: string
  items: { id: string; text: string }[]
}): TgKeyboardButton[][] {
  const rows: TgKeyboardButton[][] = []
  // تیک هر آیتم — دو تا در هر ردیف
  for (let i = 0; i < task.items.length; i += 2) {
    rows.push(
      task.items.slice(i, i + 2).map((it) => ({
        text: it.text.length > 24 ? it.text.slice(0, 23) + '…' : it.text,
        callbackData: `tki:${it.id}`,
      }))
    )
  }
  if (task.status !== 'checked') {
    rows.push(
      task.timerStartedAt
        ? [{ text: '⏹ پایان تمرین', callbackData: `ttstop:${task.id}` }]
        : [{ text: '⏱ شروع تمرین', callbackData: `ttstart:${task.id}` }]
    )
    rows.push([{ text: '📤 تحویل از همین‌جا', callbackData: `ent:${task.id}` }])
    if (task.dueDate) rows.push([{ text: '⏳ مهلتم کم است', callbackData: `treqext:${task.id}` }])
  }
  rows.push(...backRow('tasks'))
  return rows
}

/** تیک/برداشتن آیتم چک‌لیست از تلگرام (۱۴) */
async function handleItemToggleCallback(u: TelegramUpdate, itemId: string): Promise<void> {
  const item = await db.taskItem.findUnique({ where: { id: itemId }, include: { task: { include: { student: true, items: { orderBy: { order: 'asc' } } } } } })
  if (!item) {
    void answerCallback(u, 'این مورد دیگر موجود نیست')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, item.task.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    return
  }
  const done = !item.done
  await db.taskItem.update({ where: { id: itemId }, data: { done, doneAt: done ? new Date() : null } })
  void answerCallback(u, done ? 'تیک خورد ✅' : 'برداشته شد')
  // به‌روزکردن پیام کارت (اگر شد) وگرنه کارت تازه
  item.task.items = item.task.items.map((i) => (i.id === itemId ? { ...i, done, difficulty: i.difficulty } : i))
  const fresh = await db.task.findUnique({ where: { id: item.taskId }, include: { items: { orderBy: { order: 'asc' } } } })
  const html = taskDetailHtml({
    title: item.task.title,
    status: item.task.status,
    dueDate: item.task.dueDate,
    items: (fresh?.items || item.task.items).map((i) => ({ id: i.id, text: i.text, done: i.done, difficulty: i.difficulty })),
  })
  const keyboard = taskActionKeyboard({
    id: item.task.id,
    timerStartedAt: fresh?.timerStartedAt ?? null,
    dueDate: item.task.dueDate,
    status: item.task.status,
    items: (fresh?.items || item.task.items).map((i) => ({ id: i.id, text: i.text })),
  })
  // نسخهٔ ۲۸: کارت به‌روزشده در همان پیام ویرایش می‌شود؛ در شکست، کارت تازه
  if (!(u.isCallback && u.messageId && (await editTelegramMessage(u.chatId, u.messageId, html, { keyboard })))) {
    await sendTelegramHtml(u.chatId, html, { keyboard })
  }
  // همهٔ موارد تیک خورد؟ پیشنهاد تحویل
  const allDone = (fresh?.items || []).length > 0 && (fresh?.items || []).every((i) => i.done)
  if (allDone && item.task.status === 'pending' && item.task.student.telegramChatId) {
    void sendTelegramHtml(u.chatId, 'همهٔ موارد را تیک زدی 🎉 حالا «📤 تحویل از همین‌جا» را بزن تا ثبت شود.')
  }
}

// ——— تایمر تمرین (۱۶) ———

async function handleTimerStart(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: { select: { id: true, telegramChatId: true } } } })
  if (!task) return
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  if (task.timerStartedAt) {
    await sendTelegramHtml(u.chatId, 'تایمرت از قبل روشن است ⏱ با «پایان تمرین» تمامش کن.')
    return
  }
  await db.task.update({ where: { id: taskId }, data: { timerStartedAt: new Date() } })
  await sendTelegramHtml(
    u.chatId,
    '⏱ <b>تایمر روشن شد!</b>\nتمرین را شروع کن — وقتی تمام شد، همین‌جا «پایان تمرین» را بزن تا زمانش خودکار ثبت شود.\n(🏠 خانه ← 📚 تکالیف ← پایان تمرین)'
  )
}

async function handleTimerStop(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) return
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  if (!task.timerStartedAt) {
    await sendTelegramHtml(u.chatId, 'تایمری روشن نیست — اول «شروع تمرین» را بزن ⏱')
    return
  }
  const minutes = Math.max(1, Math.round((Date.now() - task.timerStartedAt.getTime()) / 60_000))
  await db.task.update({ where: { id: taskId }, data: { timerStartedAt: null } })
  await recordTaskTime(taskId, minutes, 'تایمر')
  await sendTelegramHtml(
    u.chatId,
    `⏹ <b>تایمر ثبت شد: ${faDigits(minutes)} دقیقه</b> روی «${escapeTelegramHtml(task.title)}» — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

// ——— درخواست تعویق مهلت (۱۷) ———

async function handleExtRequestCallback(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: { select: { id: true, telegramChatId: true } } } })
  if (!task) return
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  setConversation(u.chatId, 'task_ext', taskId)
  await sendTelegramHtml(u.chatId, 'چند روزِ <b>اضافه</b> لازم داری؟ فقط عدد روز را بفرست — مثلاً ۲ یا ۳.')
}

async function handleExtRequestText(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    await sendTelegramHtml(u.chatId, '🔒 درخواست تمدید فقط از گفتگوی خودِ شاگرد.')
    return
  }
  const digits = u.text.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[^0-9]/g, '')
  const days = parseInt(digits, 10)
  if (!days || days < 1 || days > 14) {
    setConversation(u.chatId, 'task_ext', taskId)
    await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 فقط عدد روز را بفرست — بین ۱ تا ۱۴.')
    return
  }
  const note = u.text.replace(digits, '').trim().slice(0, 200)
  await db.task.update({
    where: { id: taskId },
    data: { extReqAt: new Date(), extReqDays: days, extReqNote: note || null, extStatus: 'pending' },
  })
  await sendTelegramHtml(u.chatId, `درخواستِ <b>${faDigits(days)} روز تمدید</b> برای «${escapeTelegramHtml(task.title)}» به استاد رفت ✅`)
  const t2 = await getTelegram()
  if (t2?.teacherChatId) {
    void sendTelegramHtml(
      t2.teacherChatId,
      [
        `⏳ <b>${escapeTelegramHtml(task.student.name)}</b> برای «${escapeTelegramHtml(task.title)}» <b>${faDigits(days)} روز مهلت اضافه</b> می‌خواهد${note ? ` — «${escapeTelegramHtml(note)}»` : ''}`,
        `مهلت فعلی: ${task.dueDate ? escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate)) : 'بدون مهلت'}`,
      ].join('\n'),
      { keyboard: [[
        { text: `✅ تمدید ${days} روز`, callbackData: `extok:${taskId}:${days}` },
        { text: '❌ رد', callbackData: `extno:${taskId}` },
      ]] }
    )
  }
  void logBotEvent({ kind: 'ext', title: `درخواست تمدید: ${task.student.name} — ${task.title} (${days} روز)`, studentId: task.studentId })
}

/** تصمیم استاد به درخواست تمدید (فقط گفتگوی استاد) */
async function handleExtDecision(u: TelegramUpdate, taskId: string, days: number, approve: boolean): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    void answerCallback(u, '🔒 فقط استاد می‌تواند تصمیم بگیرد')
    return
  }
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔')
    return
  }
  if (approve) {
    const base = task.dueDate && task.dueDate.getTime() > Date.now() ? task.dueDate : new Date()
    const newDue = new Date(base.getTime() + days * 24 * 3600_000)
    await db.task.update({
      where: { id: taskId },
      data: { dueDate: newDue, extStatus: 'approved', remindedAt: null, reminderCount: 0 },
    })
    await db.taskEdit.create({ data: { taskId, summary: `مهلت ${days} روز تمدید شد (پاسخ به درخواست شاگرد)` } }).catch(() => {})
    await sendTelegramHtml(u.chatId, `مهلت تمدید شد ✅ مهلتِ جدید: <b>${escapeTelegramHtml(formatJalaliWithWeekday(newDue))}</b>`)
    if (task.student.telegramChatId) {
      void sendTelegramHtml(
        task.student.telegramChatId,
        `✅ استاد مهلت «<b>${escapeTelegramHtml(task.title)}</b>» را <b>${faDigits(days)} روز</b> تمدید کرد.\nمهلت جدید: <b>${escapeTelegramHtml(formatJalaliWithWeekday(newDue))}</b>`
      )
    }
  } else {
    await db.task.update({ where: { id: taskId }, data: { extStatus: 'rejected' } })
    await sendTelegramHtml(u.chatId, 'رد شد ❌ — به شاگرد هم گفته می‌شود.')
    if (task.student.telegramChatId) {
      void sendTelegramHtml(
        task.student.telegramChatId,
        `🙏 استاد مهلت «<b>${escapeTelegramHtml(task.title)}</b>» را تمدید نکرد — هر چقدر ممکن است انجامش بده و همین‌جا تحویل بده.`
      )
    }
  }
}

// ——— انتخاب تکلیف برای تحویل (۱۳) ———

async function handleEntregarCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'تحویل تکلیف از گفتگوی خودِ شاگرد انجام می‌شود 🙏')
    return
  }
  const keyboard = await taskPickerKeyboard(who.id, true)
  if (!keyboard) {
    await deliverPanel(u, 'تکلیف بازی نداری که تحویل بدهی 🎉', backRow('tasks'))
    return
  }
  await deliverPanel(u, '📤 کدام تکلیف را تحویل می‌دهی؟\nبعد از انتخاب، فایل/عکس/ویس یا متن تحویلت را بفرست.', keyboard)
}

async function handleEntregarPick(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 تحویل فقط از گفتگوی خودِ شاگرد')
    return
  }
  const gate = await submissionGate(u, task)
  if (!gate) return
  // اگر رسانه‌ای در انتظار بود، همان را تحویل کن
  const pending = takePendingMedia(u.chatId)
  if (pending) {
    await processSubmissionMedia(u, { id: task.studentId, name: task.student.name }, taskId, pending)
    return
  }
  setConversation(u.chatId, 'submit', taskId)
  // دور ۵۴ — دکمهٔ ورود به ارسال چندفایلی: پیش از این هیچ راهی برای شروعِ
  // ماژول چندفایلی وجود نداشت (کل ماژول یتیم بود). حالا از همین کارت شروع می‌شود.
  await deliverPanel(
    u,
    `خب! تحویلِ «<b>${escapeTelegramHtml(task.title)}</b>»:\nحالا فایل/عکس/ویس تحویلت را بفرست — یا اگر فقط متنی است، متنش را بنویس.\nچند فایل داری؟ «📎 ارسال چندفایلی» را بزن.`,
    [
      [{ text: '📎 ارسال چندفایلی', callbackData: `mn:mfstart:${taskId}` }],
      ...backRow('tasks'),
    ]
  )
}

// ——— کتابخانهٔ منابع (۷۷/۸۱) ———

async function handleBibliotecaCommand(u: TelegramUpdate, queryOverride?: string): Promise<void> {
  if (!(await chatAuthorized(u.chatId))) {
    await deliverPanel(u, '🔒 کتابخانه فقط برای اعضای کلاس فعال است.')
    return
  }
  const query = (queryOverride !== undefined ? queryOverride : u.text.replace(/^\/\S+\s*/, '')).trim().toLowerCase()
  const all = await db.resource.findMany({ orderBy: { createdAt: 'desc' }, take: 60 })
  const filtered = query
    ? all.filter((r) => [r.title, r.description || '', r.tags || ''].join(' ').toLowerCase().includes(query))
    : all
  const top = filtered.slice(0, 8)
  if (top.length === 0) {
    await deliverPanel(u, 'چیزی در کتابخانه پیدا نشد 🤔 از استاد بخواه منبع اضافه کند.', backRow('study'))
    return
  }
  const lines = top.map((r) => `• ${escapeTelegramHtml(r.title)}${r.tags ? ` <i>(${escapeTelegramHtml(r.tags)})</i>` : ''}`)
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < top.length; i += 2) {
    rows.push(
      top.slice(i, i + 2).map((r) => ({
        text: r.title.length > 24 ? r.title.slice(0, 23) + '…' : r.title,
        callbackData: `res:${r.id}`,
      }))
    )
  }
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
  await deliverPanel(u, `<b>📚 کتابخانهٔ کلاس${query ? ` — «${escapeTelegramHtml(query)}»` : ''}</b>\n\n${lines.join('\n')}\n\nروی نام هر منبع بزن تا فایلش همین‌جا بیاید.`, rows)
}

async function handleResourceSend(u: TelegramUpdate, resourceId: string): Promise<void> {
  if (!(await chatAuthorized(u.chatId))) {
    void answerCallback(u, '🔒 فقط برای اعضای کلاس')
    return
  }
  const r = await db.resource.findUnique({ where: { id: resourceId } })
  if (!r) {
    void answerCallback(u, 'این منبع دیگر موجود نیست')
    return
  }
  const res = await sendStoredTelegramFile(u.chatId, r.filePath, r.fileName || r.title, {
    caption: `📚 <b>${escapeTelegramHtml(r.title)}</b>${r.description ? `\n${escapeTelegramHtml(r.description.slice(0, 300))}` : ''}`,
  })
  if (!res.ok) {
    await sendTelegramHtml(u.chatId, `فایل «${escapeTelegramHtml(r.title)}» ارسال نشد 🙈 ${escapeTelegramHtml(res.errorFa || '')}`)
  }
  void logBotEvent({ kind: 'info', title: `منبع ارسال شد: ${r.title}`, chatId: u.chatId })
}

/** اشتراک‌گذاری منبع با شاگرد خاص از پنل (۸۱) */
export async function shareResourceWithStudent(resourceId: string, studentId: string): Promise<TgActionResult> {
  const [r, student] = await Promise.all([
    db.resource.findUnique({ where: { id: resourceId } }),
    db.student.findUnique({ where: { id: studentId } }),
  ])
  if (!r) return { ok: false, errorFa: 'منبع پیدا نشد' }
  if (!student?.telegramChatId) return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }
  const res = await sendStoredTelegramFile(student.telegramChatId, r.filePath, r.fileName || r.title, {
    caption: `📚 <b>${escapeTelegramHtml(r.title)}</b> — از استاد\n${r.description ? escapeTelegramHtml(r.description.slice(0, 300)) : ''}`,
  })
  return res.ok ? { ok: true } : { ok: false, errorFa: res.errorFa }
}

// ——— پاسخ سریع استاد (۵۵) + گفتگوی پیوسته (۱۲) ———

async function handleReplyCallback(u: TelegramUpdate, targetChatId: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  setConversation(u.chatId, 'teacher_reply', targetChatId)
  // گیرندهٔ فعال استاد همین شاگرد می‌شود — پیام‌های بعدی بدون دکمه به او می‌رسد
  const st = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false }, select: { id: true, name: true } })
  if (st) {
    await setTeacherReplyTarget(st.id)
    // دور ۳۵ — استاد گفتگو را باز کرد: نخوانده‌های این شاگرد دیده‌شده
    await markStudentThreadRead(st.id)
  }
  const cur = await getTeacherReplyTarget()
  await sendTelegramHtml(
    u.chatId,
    `✍️ متن پاسخ را بنویس — مستقیم به گفتگوی ${escapeTelegramHtml(st?.name || cur?.name || 'شاگرد')} می‌رود.\n<i>گفتگو باز می‌ماند — هر پیام بعدی‌ات هم به او می‌رسد.</i>`
  )
}

async function handleTeacherReplyText(u: TelegramUpdate, targetChatId: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
  const student = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false } })
  const name = student?.name || null
  // ——— دور ۳۶: ریپلای بومی استاد ———
  // استاد روی پیامِ فورواردشدهٔ شاگرد «Reply» زده: از روی message_id همان
  // فوروارد، ChatMessage اصلی پیدا می‌شود و پیام استاد به آن وصل می‌گردد
  // (replyToId)؛ در چت شاگرد هم با reply_parameters به همان پیام می‌چسبد.
  let replyToId: string | null = null
  let nativeReplyId: number | null = null
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src && src.studentId === student?.id) {
      replyToId = src.id
      // در چت شاگرد، پیام استاد به نسخهٔ تحویل‌شدهٔ همان پیام می‌چسبد
      const dst = await db.chatMessage.findUnique({ where: { id: src.id }, select: { tgMsgIdStudent: true } })
      nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
    }
  }
  const r = nativeReplyId
    ? await sendTelegramHtmlWithReply(
        targetChatId,
        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        nativeReplyId,
        [[{ text: '👁 خواندم', callbackData: 'chseen' }]]
      )
    : await sendTelegramHtml(
        targetChatId,
        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        // دور ۳۵ (چت v2) — شاگرد با «خواندم» رسید خواندن را برمی‌گرداند
        { keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] }
      )
  // دور ۳۵ (چت v2) — پاسخ استاد هم در تاریخچه ثبت می‌شود؛ و چون خودِ استاد
  // این‌جا جواب داده، کل نخوانده‌های این شاگرد «دیده‌شده» علامت می‌خورد.
  // دور ۳۶ — replyToId و tgMsgIdStudent (برای ریپلای بعدی شاگرد) هم می‌نشیند.
  if (student) {
    const rec = await recordChatMessage({
      studentId: student.id, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
      fromRole: 't', delivered: r.ok, replyToId,
      tgMsgIdStudent: r.ok && r.messageId ? BigInt(r.messageId) : null,
      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
    })
    await markStudentThreadRead(student.id)
    // دور ۳۷ — ویرایش پیام استاد: اطلاع ✏️ به شاگرد، نه پیام تازه
    if (rec.ok && rec.edited) {
      void sendTelegramHtml(
        targetChatId,
        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
      )
      return
    }
  }
  // گفتگو ادامه دارد (۱۲): مسلح‌ماندن + گیرندهٔ فعال
  setConversation(u.chatId, 'teacher_reply', targetChatId)
  if (student) await setTeacherReplyTarget(student.id)
  await sendTelegramHtml(
    u.chatId,
    r.ok
      ? `✅ رسید به ${escapeTelegramHtml(name || 'شاگرد')}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر فقط برای تغییر/پایان.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
}

/**
 * دور ۳۶ — مسیر واحدِ پاسخ متنی استاد به یک شاگرد مشخص.
 * replySrcId = ChatMessageای که استاد روی فورواردش ریپلای زده (اگر ریپلای بومی بود).
 */
async function handleTeacherReplyToStudent(
  u: TelegramUpdate,
  studentId: string,
  studentName: string,
  studentChatId: string,
  replySrcId: string | null
): Promise<void> {
  // در چت شاگرد به نسخهٔ تحویل‌شدهٔ پیامِ مبنا می‌چسبد (ریپلای بومی)
  let nativeReplyId: number | null = null
  if (replySrcId) {
    const dst = await db.chatMessage.findUnique({ where: { id: replySrcId }, select: { tgMsgIdStudent: true } })
    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
  }
  // دور ۳۷ — ثبت «قبل از» ارسال: chatMsgId همراه ارسال می‌رود؛ چه مستقیم
  // بروند (مُهر خودکار در sendCoreInner) چه به صف (retry مُهر می‌زند).
  // ترتیب معکوسِ قبلی باعث می‌شد تحویل از صف، بی‌نگاشت بماند.
  const recPre = await recordChatMessage({
    studentId, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
    fromRole: 't', delivered: true, replyToId: replySrcId,
    isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
  })
  if (recPre.ok && recPre.edited) {
    if (u.text.trim()) {
      void sendTelegramHtml(
        studentChatId,
        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
      )
    }
    return
  }
  const sendOpts = recPre.ok
    ? {
        keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] as TgKeyboardButton[][],
        replyToMessageId: nativeReplyId ?? undefined,
        chatMsgId: recPre.id,
      }
    : undefined
  const r = nativeReplyId
    ? await sendTelegramHtmlWithReply(
        studentChatId,
        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        nativeReplyId,
        [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
        sendOpts?.chatMsgId
      )
    : await sendTelegramHtml(
        studentChatId,
        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        sendOpts
      )
  // تحویلِ ناموفق که به صف هم نرفت → ردیف همان‌جا «تحویل‌نشده» می‌ماند
  if (!r.ok && !r.queued && recPre.ok) {
    void db.chatMessage.update({ where: { id: recPre.id }, data: { delivered: false } }).catch(() => {})
  }
  await markStudentThreadRead(studentId)
  setConversation(u.chatId, 'teacher_reply', studentChatId)
  await setTeacherReplyTarget(studentId)
  await sendTeacherChatConfirm(u, studentName, r.ok)
}

/**
 * پیام آزادِ استاد (۱۲): به گیرندهٔ فعال (آخرین شاگردِ در حال گفتگو) می‌رود.
 * اگر گیرنده‌ای نیست — شاگرد وصل‌شده را با دکمه انتخاب می‌کند.
 */
async function handleTeacherFreeText(u: TelegramUpdate): Promise<void> {
  // ——— دور ۳۶: ریپلای بومی استاد بر گیرندهٔ فعال مقدم است ———
  // استاد روی پیامِ فورواردشدهٔ شاگردِ الف ریپلای زده در حالی که گیرندهٔ
  // فعال شاگردِ ب است؟ پیام به «الف» می‌رود — همان چیزی که کاربر تلگرام
  // انتظار دارد. گفتگوی فعال هم به الف سوییچ می‌شود.
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src) {
      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
      if (st?.telegramChatId) {
        await handleTeacherReplyToStudent(u, st.id, st.name, st.telegramChatId, src.id)
        return
      }
    }
  }
  const target = await getTeacherReplyTarget()
  if (target) {
    await handleTeacherReplyToStudent(u, target.studentId, target.name, target.chatId, null)
    return
  }
  // هنوز گیرنده‌ای نیست — شاگردهای وصل‌شده را دکمه‌ای پیشنهاد بده
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    orderBy: { name: 'asc' },
    take: 8,
    select: { id: true, name: true },
  })
  const last = strangerRepliedAt.get(u.chatId) || 0
  const hint =
    Date.now() - last > STRANGER_REPLY_COOLDOWN_MS
      ? 'استاد جان 👋 برای گفتگو با شاگرد، اول گیرنده را انتخاب کن — بعدش پیامت مستقیم به او می‌رود.\n'
      : ''
  if (strangerRepliedAt.size > 200) sweepStrangerMaps()
  if (students.length === 0) {
    await sendTelegramHtml(
      u.chatId,
      `${hint}هنوز شاگردی تلگرامش را وصل نکرده — از «➕ شاگرد جدید» لینک اتصال را برایش بفرست.`,
      { keyboard: teacherMenuButtons() }
    )
    if (hint) strangerRepliedAt.set(u.chatId, Date.now())
    return
  }
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < students.length; i += 2) {
    rows.push(
      students.slice(i, i + 2).map((s) => ({
        text: s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name,
        callbackData: `v6:msgto:${s.id}`,
      }))
    )
  }
  rows.push([{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }])
  await sendTelegramHtml(
    u.chatId,
    `${hint}<b>این پیام برای کدام شاگرد برود؟</b>\n<i>بعد از انتخاب، پیامت را دوباره بفرست — از آن به بعد گفتگو باز می‌ماند.</i>`,
    { keyboard: rows }
  )
  if (hint) strangerRepliedAt.set(u.chatId, Date.now())
}

async function sendTeacherChatConfirm(u: TelegramUpdate, name: string, delivered: boolean): Promise<void> {
  await sendTelegramHtml(
    u.chatId,
    delivered
      ? `✅ رسید به ${escapeTelegramHtml(name)}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر برای تغییر/پایان.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
}

// ——— نظرسنجی پایان جلسه (۳۱) ———

function surveyKeyboard(sessionId: string): TgKeyboardButton[][] {
  return [
    [
      { text: '😠 بد', callbackData: `fb1:${sessionId}` },
      { text: '😐 متوسط', callbackData: `fb3:${sessionId}` },
    ],
    [
      { text: '😊 خوب', callbackData: `fb4:${sessionId}` },
      { text: '😍 عالی', callbackData: `fb5:${sessionId}` },
    ],
    [{ text: '💬 فقط نظر می‌نویسم', callbackData: `fbq:${sessionId}` }],
  ]
}

/** ارسال کارت نظرسنجی پایان جلسه به شاگرد (۳۱) — بعد از ثبت جلسهٔ برگزارشده */
export async function sendSessionSurvey(sessionId: string): Promise<TgActionResult> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true, feedback: true } })
  if (!session) return { ok: false, errorFa: 'جلسه پیدا نشد' }
  if (session.feedback) return { ok: false, errorFa: 'این جلسه قبلاً نظرسنجی شده است' }
  if (!session.student.telegramChatId) return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }
  // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: اگر «نظرسنجی» را خاموش کرده، کارت نمی‌رود
  // (پاسخ از پنل وب همچنان ثبت‌شدنی است)
  if (!studentNotifOn(session.student, 'surveys')) return { ok: false, errorFa: 'این شاگرد اعلان نظرسنجی را خاموش کرده است' }
  const r = await sendTelegramHtml(
    session.student.telegramChatId,
    [
      '🌟 <b>کلاس امروز چطور بود؟</b>',
      '',
      `موضوع: ${escapeTelegramHtml(session.topics.slice(0, 120))}`,
      'نظرت را بزن — به استاد می‌رسد و کلاس‌ها بهتر می‌شوند.',
    ].join('\n'),
    { keyboard: surveyKeyboard(session.id) }
  )
  return r.ok ? { ok: true } : { ok: false, errorFa: r.errorFa }
}

async function handleSurveyRating(u: TelegramUpdate, stars: number, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  await db.sessionFeedback.upsert({
    where: { sessionId },
    update: { rating: stars },
    create: { sessionId, rating: stars },
  })
  const label = stars === 1 ? 'ثبت شد' : `ثبت شد: ${'⭐'.repeat(Math.min(stars, 5))}`
  await sendTelegramHtml(u.chatId, `${label} ✅ ممنون!\nاگر یک نظر کوتاه هم داری، همین‌جا بنویس (اختیاری).`)
  setConversation(u.chatId, 'session_feedback', sessionId)
  void awardXp(session.studentId, 3).catch(() => {})
  void notifyTeacher(`⭐ <b>${escapeTelegramHtml(session.student.name)}</b> به کلاس «${escapeTelegramHtml(session.topics.slice(0, 60))}» از ۵ نمرهٔ <b>${faDigits(stars)}</b> داد.`, { event: 'surveys' })
  void logBotEvent({ kind: 'survey', title: `نظرسنجی: ${session.student.name} — ${stars}/۵`, studentId: session.studentId })
}

async function handleSurveyCommentText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) return
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) return
  const comment = u.text.slice(0, 400)
  await db.sessionFeedback.upsert({
    where: { sessionId },
    update: { comment },
    create: { sessionId, rating: 5, comment },
  })
  await sendTelegramHtml(u.chatId, 'نظرت ثبت شد ✅ ممنون که کمک می‌کنی کلاس بهتر شود 🌻', { keyboard: mainKeyboard() })
  void notifyTeacher(`💬 نظر <b>${escapeTelegramHtml(session.student.name)}</b> دربارهٔ کلاس «${escapeTelegramHtml(session.topics.slice(0, 60))}»:\n«${escapeTelegramHtml(comment)}»`, { event: 'surveys' })
}

// ——— نظرسنجی ثبت‌نام دوره (دور ۴۱) ———

function courseSurveyKeyboard(surveyId: string): TgKeyboardButton[][] {
  return [
    [
      { text: '😐 ۱', callbackData: `csr:1:${surveyId}` },
      { text: '🙂 ۲', callbackData: `csr:2:${surveyId}` },
      { text: '😊 ۳', callbackData: `csr:3:${surveyId}` },
      { text: '😄 ۴', callbackData: `csr:4:${surveyId}` },
      { text: '😍 ۵', callbackData: `csr:5:${surveyId}` },
    ],
  ]
}

/** ارسال کارت نظرسنجی ثبت‌نام به شاگرد — از course-survey.ts صدا زده می‌شود */
export async function sendCourseSurveyCard(
  surveyId: string,
  studentName: string,
  chatId: string,
  refTitle: string
): Promise<{ ok: boolean; reason?: string }> {
  const r = await sendTelegramHtml(
    chatId,
    [
      '🌟 <b>نظرسنجی ثبت‌نام</b>',
      '',
      `ثبت‌نامت در «<b>${escapeTelegramHtml(refTitle)}</b>» انجام شد 🎉`,
      'تجربه‌ات از ثبت‌نام و شروع دوره چطور بود؟ از ۱ تا ۵ امتیاز بده — به استاد می‌رسد و ثبت‌نام‌ها بهتر می‌شوند.',
    ].join('\n'),
    { keyboard: courseSurveyKeyboard(surveyId) }
  )
  void studentName
  return r.ok ? { ok: true } : { ok: false, reason: r.errorFa || r.error }
}

/** شاگرد امتیازش را داد → ثبت + دعوت به نظر کوتاه + خبر به استاد */
async function handleCourseSurveyRating(u: TelegramUpdate, stars: number, surveyId: string): Promise<void> {
  const survey = await db.courseSurvey.findUnique({ where: { id: surveyId }, include: { student: true } })
  if (!survey || !survey.student) {
    void answerCallback(u, 'این نظرسنجی دیگر موجود نیست')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, survey.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  void answerCallback(u)
  const { saveCourseSurveyRating } = await import('./course-survey')
  await saveCourseSurveyRating(surveyId, stars)
  const label = stars === 1 ? 'ثبت شد' : `ثبت شد: ${'⭐'.repeat(Math.min(stars, 5))}`
  await sendTelegramHtml(u.chatId, `${label} ✅ ممنون!\nاگر یک نظر کوتاه هم داری، همین‌جا بنویس (اختیاری).`)
  setConversation(u.chatId, 'course_survey', surveyId)
  void awardXp(survey.studentId, 3).catch(() => {})
  void notifyTeacher(
    `🌟 <b>${escapeTelegramHtml(survey.student.name)}</b> به ثبت‌نام «${escapeTelegramHtml(survey.refTitle || 'دوره')}» از ۵ امتیاز <b>${faDigits(stars)}</b> داد.`,
    { event: 'surveys' }
  )
  void logBotEvent({ kind: 'survey', title: `نظرسنجی ثبت‌نام: ${survey.student.name} — ${stars}/۵`, studentId: survey.studentId })
}

/** نظر متنی نظرسنجی ثبت‌نام */
async function handleCourseSurveyCommentText(u: TelegramUpdate, surveyId: string): Promise<void> {
  const survey = await db.courseSurvey.findUnique({ where: { id: surveyId }, include: { student: true } })
  if (!survey || !survey.student) return
  if (!(await isChatAllowedForStudent(u.chatId, survey.student))) return
  const comment = u.text.slice(0, 400)
  const { saveCourseSurveyComment } = await import('./course-survey')
  await saveCourseSurveyComment(surveyId, comment)
  await sendTelegramHtml(u.chatId, 'نظرت ثبت شد ✅ ممنون که کمک می‌کنی ثبت‌نام‌ها بهتر شود 🌻', { keyboard: mainKeyboard() })
  void notifyTeacher(
    `💬 نظر <b>${escapeTelegramHtml(survey.student.name)}</b> دربارهٔ ثبت‌نام «${escapeTelegramHtml(survey.refTitle || 'دوره')}»:\n«${escapeTelegramHtml(comment)}»`,
    { event: 'surveys' }
  )
}

/** گزارش نظرسنجی‌های ثبت‌نام — فقط استاد (دکمه csmenu در منوی استاد) */
async function handleCourseSurveyReport(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (!(t?.teacherChatId && u.chatId === t.teacherChatId)) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  void answerCallback(u, 'در حال بارگذاری…')
  const { courseSurveyReport } = await import('./course-survey')
  const rep = await courseSurveyReport()
  const lines: string[] = [
    '🌟 <b>نظرسنجی‌های ثبت‌نام</b>',
    '',
    `کل: <b>${faDigits(rep.stats.total)}</b> · پاسخ‌داده: <b>${faDigits(rep.stats.answered)}</b> · در انتظار: <b>${faDigits(rep.stats.pending)}</b>`,
    rep.stats.avgRating != null ? `میانگین امتیاز: <b>${faDigits(rep.stats.avgRating)} از ۵</b>` : 'هنوز امتیازی ثبت نشده',
    '',
  ]
  if (rep.items.length === 0) {
    lines.push('هنوز نظرسنجی ثبت‌نامی نرسیده — با ثبت‌نام شاگرد در گروه یا ساخت پکیج، خودکار می‌رود 🌻')
  } else {
    lines.push('تازه‌ترین‌ها:')
    for (const it of rep.items.slice(0, 10)) {
      const stars = it.rating ? '⭐'.repeat(it.rating) : '—'
      lines.push(
        `• <b>${escapeTelegramHtml(it.studentName)}</b> — «${escapeTelegramHtml(it.refTitle || 'دوره')}» ${stars}${it.comment ? `\n  «${escapeTelegramHtml(it.comment.slice(0, 120))}»` : ''}`
      )
    }
  }
  await deliverPanel(u, lines.join('\n'), [[{ text: '🏠 خانه', callbackData: 'mn:thome' }]])
}

// ——— غیبت با دلیل (۲۷) ———

async function handleAbsenceText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این کلاس دیگر در دفتر استاد نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 اعلام غیبت فقط از گفتگوی خودِ شاگرد.')
    return
  }
  const note = u.text.trim() === 'بی‌مورد' ? '' : u.text.slice(0, 300)
  await db.session.update({
    where: { id: sessionId },
    data: { confirmStatus: 'rejected', confirmAnswerAt: new Date(), confirmNote: note || null, status: 'canceled' },
  })
  if (session.confirmMsgId) {
    void editTelegramMessage(
      u.chatId,
      session.confirmMsgId,
      sessionCardHtml(session, session.student.name) + (note ? `\n\n<b>❌ غیبت با دلیل: «${escapeTelegramHtml(note)}»</b>` : '\n\n<b>❌ شاگرد غیبت را اعلام کرد — جلسه لغو شد.</b>')
    )
  }
  await sendTelegramHtml(
    u.chatId,
    'ثبت شد که نمی‌توانی بیایی 🙏 جلسه در دفتر استاد «لغو» شد.\nبرای وقت جبرانی، 📅 کلاس‌ها را باز کن و «پیشنهاد زمان دیگر» را انتخاب کن.',
    { keyboard: mainKeyboard() }
  )
  void notifyTeacher(
    `❌ <b>${escapeTelegramHtml(session.student.name)}</b> کلاس ${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)} را <b>لغو</b> کرد${note ? ` — دلیل: «${escapeTelegramHtml(note)}»` : ''}`,
    { event: 'absence' }
  )
  void logBotEvent({ kind: 'info', title: `غیبت: ${session.student.name} — ${formatJalali(session.date)}`, studentId: session.studentId })
}

// ——— تقویم ماهانه (۲۵) ———

function jalaliMonthRange(offsetMonths: number): { start: Date; end: Date; label: string } {
  const now = new Date()
  const p = getJalaliParts(now)
  let jy = p.jy
  let jm = p.jm + offsetMonths
  while (jm > 12) { jm -= 12; jy += 1 }
  while (jm < 1) { jm += 12; jy -= 1 }
  const start = jalaliToDate(jy, jm, 1)
  const end = jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1)
  return { start, end, label: `${JALALI_MONTHS[jm - 1]} ${faDigits(jy)}` }
}

async function handleCalCommand(u: TelegramUpdate, offset: number): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await sendTelegramHtml(u.chatId, 'تقویم برای شاگردها و والدین کلاس است 🙏', { keyboard: mainKeyboard() })
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  const range = jalaliMonthRange(offset)
  const lines: string[] = [`<b>📅 کلاس‌های ${range.label}</b>`]
  for (const kid of kids) {
    const sessions = await db.session.findMany({
      where: { studentId: kid.id, date: { gte: range.start, lt: range.end } },
      orderBy: { date: 'asc' },
    })
    if (kids.length > 1) lines.push('', `<b>${escapeTelegramHtml(kid.name)}:</b>`)
    if (sessions.length === 0) {
      lines.push('کلاسی در این ماه ثبت نشده')
      continue
    }
    for (const s of sessions) {
      const status = s.status === 'canceled' ? ' ~~لغو~~' : s.status === 'makeup' ? ' (جبرانی)' : ''
      lines.push(`• ${escapeTelegramHtml(formatJalaliWithWeekday(s.date))} — ${hhmm(s.date)} (${faDigits(s.durationMin)} دقیقه)${status}`)
    }
  }
  const nav: TgKeyboardButton[] = [
    { text: '‹ ماه قبل', callbackData: `cal:${offset - 1}` },
    { text: 'ماه بعد ›', callbackData: `cal:${offset + 1}` },
  ]
  // نسخهٔ ۲۸: ناوبری ماه‌ها در همان پیام ویرایش می‌شود تا تقویم‌ها روی هم انباشته نشوند
  const calKb: TgKeyboardButton[][] = [
    nav,
    [{ text: '🔙 بازگشت', callbackData: 'mn:clase' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
  ]
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, lines.join('\n'), { keyboard: calKb })) return
  }
  await sendTelegramHtml(u.chatId, lines.join('\n'), { keyboard: calKb })
}

// ——— گزارش حضور (۳۳) ———

async function handleAsistenciaCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await sendTelegramHtml(u.chatId, 'این دستور برای شاگردها و والدین کلاس است 🙏', { keyboard: mainKeyboard() })
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  const from = new Date(Date.now() - 90 * 24 * 3600_000)
  const lines: string[] = ['<b>📋 حضور ۳ ماه اخیر</b>']
  for (const kid of kids) {
    const sessions = await db.session.findMany({
      where: { studentId: kid.id, date: { gte: from } },
      orderBy: { date: 'desc' },
    })
    if (kids.length > 1) lines.push('', `<b>${escapeTelegramHtml(kid.name)}:</b>`)
    const held = sessions.filter((s) => s.status === 'held').length
    const makeup = sessions.filter((s) => s.status === 'makeup').length
    const canceled = sessions.filter((s) => s.status === 'canceled').length
    lines.push(`برگزار: ${faDigits(held)} — جبرانی: ${faDigits(makeup)} — لغو/غایب: ${faDigits(canceled)}`)
    const recent = sessions.filter((s) => s.status !== 'canceled').slice(0, 4)
    if (recent.length > 0) {
      lines.push(...recent.map((s) => `• ${escapeTelegramHtml(formatJalali(s.date))} — ${faDigits(s.durationMin)} دقیقه`))
    }
  }
  await deliverPanel(u, lines.join('\n'), backRow('me'))
}

// ——— حالت سکوت (۵۷) ———

async function handleSilencioCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'حالت سکوت برای شاگردهاست 🙏')
    return
  }
  const argRaw = u.text.replace(/^\/\S+\s*/, '').replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
  const hours = parseInt(argRaw.replace(/[^0-9]/g, ''), 10)
  const student = await db.student.findUnique({ where: { id: who.id } })
  const active = student?.silencioUntil && student.silencioUntil.getTime() > Date.now()
  if (!isNaN(hours) && hours === 0) {
    await db.student.update({ where: { id: who.id }, data: { silencioUntil: null } })
    await deliverPanel(u, 'اعلان‌ها دوباره روشن شد ✅', backRow('settings'))
    return
  }
  if (!isNaN(hours) && hours > 0 && hours <= 72) {
    const until = new Date(Date.now() + hours * 3600_000)
    await db.student.update({ where: { id: who.id }, data: { silencioUntil: until } })
    await deliverPanel(
      u,
      `🔕 تا <b>${escapeTelegramHtml(formatJalaliWithWeekday(until))} ساعت ${hhmm(until)}</b> اعلان‌های غیرضروری نمی‌آید.\nیادآوری کلاس و مهلت تکلیف همیشه می‌آید.\nبرای برگشتن: دکمهٔ 🔔 «روشن‌کردن اعلان‌ها»`,
      backRow('settings')
    )
    return
  }
  await deliverPanel(
    u,
    [
      '🔕 <b>حالت سکوت</b>',
      active ? `الان روشن است (تا ${escapeTelegramHtml(formatJalaliWithWeekday(student!.silencioUntil!))} ساعت ${hhmm(student!.silencioUntil!)})` : 'الان خاموش است',
      '',
      'با دکمه‌های زیر روشنش کن:',
      '(یادآوری کلاس و مهلتِ تکلیف حتی در حالت سکوت می‌آید)',
    ].join('\n'),
    [
      [{ text: '🔕 ۸ ساعت سکوت', callbackData: 'silencio:8' }, { text: '🔕 ۲۴ ساعت سکوت', callbackData: 'silencio:24' }],
      [{ text: '🔔 روشن‌کردن اعلان‌ها', callbackData: 'silencio:0' }],
      ...backRow('settings'),
    ]
  )
}

// ——— نکته‌های شخصی (۸۳) ———

async function handleNotaCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'دفترچهٔ نکات برای شاگردهاست 🙏')
    return
  }
  const text = u.text.replace(/^\/\S+\s*/, '').trim()
  if (!text) {
    setConversation(u.chatId, 'student_note', '')
    await deliverPanel(u, '📝 نکته‌ات را همین‌جا بنویس — در دفترچهٔ‌ات ذخیره می‌شود.\nمثال: «گرامر فعل estar با مکان می‌آید»')
    return
  }
  await db.studentNote.create({ data: { studentId: who.id, text: text.slice(0, 500) } })
  await deliverPanel(u, '📝 ثبت شد ✅ همهٔ نکته‌هایت را از «🗒 یادداشت‌ها» می‌بینی.', backRow('me'))
}

/** متن نکتهٔ شاگرد (فاز پنل‌ها: دکمهٔ «➕ نکتهٔ تازه» در صفحهٔ یادداشت‌ها) */
async function handleStudentNoteText(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') return
  const text = u.text.trim()
  if (!text) {
    setConversation(u.chatId, 'student_note', '')
    await deliverPanel(u, 'نکته‌ات را بنویس ✍️')
    return
  }
  await db.studentNote.create({ data: { studentId: who.id, text: text.slice(0, 500) } })
  await deliverPanel(u, '📝 ثبت شد ✅ همهٔ نکته‌هایت را از «🗒 یادداشت‌ها» می‌بینی.', backRow('me'))
}

async function handleNotasCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'دفترچهٔ نکات برای شاگردهاست 🙏')
    return
  }
  if (/پاک|حذف|clear/i.test(u.text)) {
    await db.studentNote.deleteMany({ where: { studentId: who.id } })
    await deliverPanel(u, 'همهٔ نکته‌هایت پاک شد 🧹', backRow('me'))
    return
  }
  const notes = await db.studentNote.findMany({
    where: { studentId: who.id },
    orderBy: { createdAt: 'desc' },
    take: 10,
  })
  if (notes.length === 0) {
    await deliverPanel(u, 'هنوز نکته‌ای نگه نداشتی 📝\nبا «➕ نکتهٔ تازه» اولین‌ات را بنویس.', [
      [{ text: '➕ نکتهٔ تازه', callbackData: 'notanew' }],
      ...backRow('me'),
    ])
    return
  }
  const lines = notes.map((n, i) => `${faDigits(i + 1)}. ${escapeTelegramHtml(n.text)} <i>(${escapeTelegramHtml(formatJalali(n.createdAt))})</i>`)
  await deliverPanel(u, `<b>📝 نکته‌های من</b>\n\n${lines.join('\n')}`, [
    [{ text: '➕ نکتهٔ تازه', callbackData: 'notanew' }, { text: '🧹 پاک‌کردن همه', callbackData: 'notaswipe' }],
    ...backRow('me'),
  ])
}

// ——— پیشرفت (۳۴) + نمودار (۳۵) + مقایسهٔ کلاس (۳۶) + CEFR (۳۹) + آمار تحویل (۱۹) ———

/** دقیقه‌های تمرینِ ثبت‌شدهٔ ماه شمسی جاری */
async function practiceMinutesThisMonth(studentId: string): Promise<number> {
  const { persianMonthStart } = await import('./jalali')
  const from = persianMonthStart(new Date())
  const tasks = await db.task.findMany({
    where: { studentId, timeReportedAt: { gte: from } },
    select: { timeSpentMin: true },
  })
  return tasks.reduce((a, t) => a + (t.timeSpentMin || 0), 0)
}

/** درصدی از کلاس که این شاگرد این ماه بالاترش تمرین کرده (۳۶) — null = کلاس خیلی کوچک است */
async function classPercentile(studentId: string): Promise<number | null> {
  const { persianMonthStart } = await import('./jalali')
  const from = persianMonthStart(new Date())
  const students = await db.student.findMany({
    where: { archived: false, status: 'active' },
    select: { id: true, tasks: { where: { timeReportedAt: { gte: from } }, select: { timeSpentMin: true } } },
  })
  if (students.length < 3) return null
  const minutes = new Map<string, number>()
  for (const s of students) minutes.set(s.id, s.tasks.reduce((a, t) => a + (t.timeSpentMin || 0), 0))
  const mine = minutes.get(studentId) || 0
  const below = [...minutes.values()].filter((v) => v < mine).length
  return Math.round((below / students.length) * 100)
}

/** تخمین سطح CEFR (۳۹) — A1 تا B2 بر اساس کیفیت/تحویل/به‌وقت‌بودن/زنجیره */
async function estimateCefr(studentId: string): Promise<{ label: string; score: number } | null> {
  const from = new Date(Date.now() - 180 * 24 * 3600_000)
  const tasks = await db.task.findMany({
    where: { studentId, createdAt: { gte: from } },
    include: { submission: { select: { submittedAt: true, quality: true } } },
  })
  if (tasks.length < 4) return null
  const submitted = tasks.filter((t) => t.submission)
  if (submitted.length < 2) return null
  const completion = submitted.length / tasks.length
  const qualities = submitted.map((t) => t.submission!.quality).filter((q): q is number => typeof q === 'number')
  const avgQ = qualities.length ? qualities.reduce((a, b) => a + b, 0) / qualities.length / 5 : 0.5
  const withDue = submitted.filter((t) => t.dueDate)
  const onTime = withDue.length
    ? withDue.filter((t) => t.submission!.submittedAt.getTime() <= t.dueDate!.getTime()).length / withDue.length
    : 0.5
  const { computeStreak } = await import('./gamify')
  const streak = computeStreak(
    tasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
    }))
  )
  const streakFactor = Math.min(streak, 14) / 14
  const score = 0.4 * avgQ + 0.3 * completion + 0.2 * onTime + 0.1 * streakFactor
  const label = score >= 0.75 ? 'B2' : score >= 0.55 ? 'B1' : score >= 0.4 ? 'A2' : score >= 0.25 ? 'A1+' : 'A1'
  return { label, score: Math.round(score * 100) }
}

async function handleProgresoCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await deliverPanel(u, 'گزارش پیشرفت برای شاگردها و والدین کلاس است 🙏')
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  for (const kid of kids) {
    const student = await db.student.findUnique({ where: { id: kid.id } })
    if (!student) continue
    const [minutes, percentile, cefr] = await Promise.all([
      practiceMinutesThisMonth(kid.id),
      classPercentile(kid.id),
      estimateCefr(kid.id),
    ])
    // آمار تحویل به‌موقع (۱۹) — ۶ ماه اخیر
    const from = new Date(Date.now() - 180 * 24 * 3600_000)
    const tasks = await db.task.findMany({
      where: { studentId: kid.id, createdAt: { gte: from } },
      include: { submission: { select: { submittedAt: true, quality: true } } },
    })
    const submitted = tasks.filter((t) => t.submission)
    const withDue = submitted.filter((t) => t.dueDate)
    const onTime = withDue.filter((t) => t.submission!.submittedAt.getTime() <= t.dueDate!.getTime())
    const onTimePct = withDue.length > 0 ? Math.round((onTime.length / withDue.length) * 100) : null
    const qualities = submitted.map((t) => t.submission!.quality).filter((q): q is number => typeof q === 'number')
    const avgQ = qualities.length ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10 : null

    const { computeGamify } = await import('./gamify')
    const stats = computeGamify(
      tasks.map((t) => ({
        status: t.status,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
      }))
    )
    const level = Math.floor((student.xp || 0) / 100) + 1
    const toNext = 100 - ((student.xp || 0) % 100)

    const lines = [
      `<b>📊 پیشرفتِ ${escapeTelegramHtml(kid.name)}</b>`,
      '',
      `🏅 امتیاز (XP): <b>${faDigits(student.xp || 0)}</b> — سطح ${faDigits(level)} (تا سطح بعد: ${faDigits(toNext)} امتیاز)`,
      `🔥 زنجیرهٔ روزهای تحویل: <b>${faDigits(stats.streakDays)} روز</b>`,
      `⏱ تمرین این ماه: <b>${faDigits(minutes)} دقیقه</b>${student.monthlyGoalMinutes ? ` (هدف ماهانه: ${faDigits(student.monthlyGoalMinutes)} دقیقه — ${faDigits(Math.min(100, Math.round((minutes / student.monthlyGoalMinutes) * 100)))}٪)` : ''}`,
    ]
    if (onTimePct !== null) lines.push(`✅ تحویل به‌موقع: <b>${faDigits(onTimePct)}٪</b> (${faDigits(onTime.length)} از ${faDigits(withDue.length)})`)
    if (avgQ !== null) lines.push(`⭐ میانگین نمره: <b>${faDigits(avgQ)}/۵</b>`)
    if (student.recordPracticeMin) lines.push(`🏆 رکورد تمرین: <b>${faDigits(student.recordPracticeMin)} دقیقه</b>`)
    if (stats.badges.some((b) => b.earned)) {
      lines.push(`🎖 نشان‌ها: ${stats.badges.filter((b) => b.earned).map((b) => `${b.icon} ${b.label}`).join('، ')}`)
    }
    if (percentile !== null) lines.push(`📈 این ماه بالاتر از <b>${faDigits(percentile)}٪</b> کلاس تمرین کرده‌ای`)
    if (cefr) lines.push(`🎯 سطح تخمینی: <b>${cefr.label}</b> (امتیاز ${faDigits(cefr.score)}/۱۰۰)`)
    lines.push('', 'نمودارش را از 📊 «نمودار تمرین من» ببین.')
    await deliverPanel(u, lines.join('\n'), [
      [{ text: '📊 نمودار تمرین من', callbackData: 'grafica' }, { text: '🗓 تقویم', callbackData: 'cal:0' }],
      ...backRow('me'),
    ])
  }
}

// ——— نمودار (۳۵) ———

/** آمار روزانهٔ تمرین و تحویل برای N روز اخیر */
async function studentDayStats(studentId: string, days: number): Promise<{ label: string; minutes: number; submissions: number }[]> {
  const from = tehranMidnight(new Date(Date.now() - days * 24 * 3600_000))
  const [tasks, submissions] = await Promise.all([
    db.task.findMany({
      where: { studentId, timeReportedAt: { gte: from } },
      select: { timeSpentMin: true, timeReportedAt: true },
    }),
    db.submission.findMany({
      where: { task: { studentId }, submittedAt: { gte: from } },
      select: { submittedAt: true },
    }),
  ])
  const byDay = new Map<string, { minutes: number; submissions: number }>()
  const key = (d: Date) => tehranDayKey(d)
  for (const t of tasks) {
    if (!t.timeReportedAt) continue
    const k = key(t.timeReportedAt)
    const cur = byDay.get(k) || { minutes: 0, submissions: 0 }
    cur.minutes += t.timeSpentMin || 0
    byDay.set(k, cur)
  }
  for (const s of submissions) {
    const k = key(s.submittedAt)
    const cur = byDay.get(k) || { minutes: 0, submissions: 0 }
    cur.submissions += 1
    byDay.set(k, cur)
  }
  const out: { label: string; minutes: number; submissions: number }[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = tehranMidnight(new Date(Date.now() - i * 24 * 3600_000))
    const stat = byDay.get(key(d)) || { minutes: 0, submissions: 0 }
    const wd = getWeekdayName(d).slice(0, 3)
    const p = getJalaliParts(d)
    out.push({ label: `${wd} ${faDigits(p.jd)}`, minutes: stat.minutes, submissions: stat.submissions })
  }
  return out
}

async function handleGraficaCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await sendTelegramHtml(u.chatId, 'نمودار تمرین برای شاگردهاست 🙏', { keyboard: mainKeyboard() })
    return
  }
  const ok = await sendChartToChat(u.chatId, who.id, who.name, 14)
  // نسخهٔ ۲۸: کارت متنی در همان پیامِ دکمه ویرایش می‌شود — عکسِ نمودار پیام تازهٔ خودش را دارد
  // (عکس با ویرایشِ متن قابل بازنویسی نیست) و پیامِ متنیِ تکراری ساخته نمی‌شود.
  const gHtml = ok ? '📊 برای ادامه، دکمه‌ها آماده‌اند:' : 'نمودار الان رسم نشد 🙏 کمی بعد دوباره بزن.'
  const gKb: TgKeyboardButton[][] = [
    [{ text: '🔄 دوباره رسم', callbackData: 'grafica' }, { text: '✅ حضور جلسات', callbackData: 'asistencia' }],
    ...backRow('me'),
  ]
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, gHtml, { keyboard: gKb })) return
  }
  await sendTelegramHtml(u.chatId, gHtml, { keyboard: gKb })
}

/** رسم و ارسال نمودار تمرین به یک گفتگو (۳۵) */
export async function sendChartToChat(chatId: string, studentId: string, studentName: string, days: number): Promise<boolean> {
  const stats = await studentDayStats(studentId, days)
  const total = stats.reduce((a, s) => a + s.minutes, 0)
  const { renderPracticeChart } = await import('./bot-chart')
  const png = await renderPracticeChart(
    stats,
    `نمودار تمرین ${studentName}`,
    `${faDigits(days)} روز اخیر — جمع: ${faDigits(total)} دقیقه`
  )
  if (png) {
    const r = await sendTelegramFile(chatId, png, 'practice-chart.png', 'image/png', {
      caption: `📊 <b>تمرین ${escapeTelegramHtml(studentName)}</b> — ${faDigits(days)} روز اخیر\nجمع: <b>${faDigits(total)} دقیقه</b>`,
    })
    if (r.ok) return true
  }
  // جایگزین متنی اگر رسم ممکن نشد
  const bar = (m: number, max: number) => '█'.repeat(Math.max(m > 0 ? 1 : 0, Math.round((m / Math.max(max, 1)) * 10)))
  const max = Math.max(30, ...stats.map((s) => s.minutes))
  const lines = stats.slice(-10).map((s) => `${s.label}: ${bar(s.minutes, max)} ${faDigits(s.minutes)}`)
  await sendTelegramHtml(chatId, `<b>📊 تمرین ${escapeTelegramHtml(studentName)} — ${faDigits(days)} روز اخیر</b>\n\n<code>${lines.join('\n')}</code>\nجمع: <b>${faDigits(total)} دقیقه</b>`)
  return true
}

// ——— خروجی اکسل در تلگرام استاد (۴۲) + رمز (۸۹) ———

async function handleExportCommand(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    await sendTelegramHtml(u.chatId, '🔒 این دستور فقط برای استاد است.')
    return
  }
  const pinHash = await getBotPinHash()
  if (pinHash) {
    setConversation(u.chatId, 'pin_check', 'export')
    await sendTelegramHtml(u.chatId, '🔐 رمز دستورهای حساس را بفرست (از تنظیمات ربات در پنل).')
    return
  }
  await runTeacherExport(u)
}

async function handlePinCheckText(u: TelegramUpdate, intent: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
  const ok = await verifyBotPin(u.text)
  if (!ok) {
    setConversation(u.chatId, 'pin_check', intent) // دوباره بپرس
    await sendTelegramHtml(u.chatId, 'رمز درست نیست 🙈 دوباره بفرست.')
    return
  }
  if (intent === 'export') await runTeacherExport(u)
}

async function runTeacherExport(u: TelegramUpdate): Promise<void> {
  await sendTelegramHtml(u.chatId, '⏳ دارم فایل اکسل را می‌سازم…')
  try {
    const { buildWorkbookBuffer } = await import('./export-builder')
    const buffer = await buildWorkbookBuffer()
    const r = await sendTelegramFile(
      u.chatId,
      buffer,
      `دفتر-کلاس-${Date.now()}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      { caption: '📊 <b>خروجی کامل دفتر کلاس</b> — شاگردها، جلسات، تکالیف و تحویلی‌ها' }
    )
    if (!r.ok) await sendTelegramHtml(u.chatId, `ساخت فایل ناموفق بود: ${escapeTelegramHtml(r.errorFa || '')}`)
  } catch (e) {
    console.error('[telegram] export failed', e)
    await sendTelegramHtml(u.chatId, 'ساخت فایل اکسل ناموفق بود 🙈')
  }
}

// ——— پردازش موازیِ مرتب (۹۳): هر گفتگو به‌ترتیب، گفتگوها موازی ———

const chatQueues = new Map<string, Promise<void>>()
/** نتیجهٔ پردازش هر آپدیت (بر اساس updateId) — گزارشِ syncStudentChats از همین خوانده می‌شود (نسخهٔ ۲۸) */
const lastSyncMatch = new Map<number, string | null>()

// ————————————————————————————————————————————————
//  دور ۳۰ — تور ایمنی خطا + نشانگر فعالیت (لایهٔ پاسخ‌گویی UX)
// ————————————————————————————————————————————————

/**
 * تور ایمنی خطا (دور ۳۰): پیش از این، اگر هندلری (هر چه: منو، AI، نمودار،
 * ثبت تکلیف، پرداخت…) استثنا می‌داد، فقط console.error می‌شد: کاربر هیچ
 * پاسخی نمی‌گرفت، دکمه‌اش تا تایم‌اوت تلگرام «در حال بارگذاری» می‌ماند و
 * هیچ اثری در پنل استاد نبود («کار نمی‌کند» — بدون هیچ ردی برای دیباگ).
 * اکنون در چنین لحظه‌ای:
 *  ۱) رخدا در BotEvent ثبت می‌شود (قابل دیدن از داشبورد ربات ← جزئیات)؛
 *  ۲) دکمه‌ای بود، توستِ «خطای موقت» می‌گیرد (ساعت‌شنی نمی‌ماند)؛
 *  ۳) کاربر پیام شفاف می‌گیرد — نرخ‌محدود تا در خرابیِ پایدارِ DB، خودِ
 *     پیامِ خطا اسپم نشود (هر گفتگو حداکثر یک خبر در ۲ دقیقه). پیام خطا
 *     وارد صف تحویل مجدد نمی‌شود (noEnqueue): خبرِ دیرهنگامِ چند ساعت
 *     بعد فقط گیج‌کننده است — همان فلسفهٔ دور ۲۹ برای پیام‌های گفتگویی.
 * خودِ تور ایمنی هرگز خطا نمی‌دهد؛ اگر خبررسانی هم ممکن نباشد، فقط رخدا
 * ثبت می‌ماند.
 */
const userErrNotifiedAt = new Map<string, number>()
const USER_ERR_NOTIFY_GAP_MS = 120_000

async function reportUpdateFailure(u: TelegramUpdate, e: unknown): Promise<void> {
  try {
    console.error('[telegram] update failed', e)
    const err = e as Error
    const detail = `${err?.name || 'Error'}: ${String(err?.message || e).slice(0, 180)}`
    void logBotEvent({ kind: 'error', title: 'خطای پردازش پیام/دکمه', chatId: u.chatId, detail })
    if (u.isCallback) await answerCallback(u, '⚠️ خطای موقت — دوباره امتحان کن')
    if (userErrNotifiedAt.size > 200) {
      const cutoff = Date.now() - USER_ERR_NOTIFY_GAP_MS * 4
      for (const [k, v] of userErrNotifiedAt) if (v < cutoff) userErrNotifiedAt.delete(k)
    }
    const last = userErrNotifiedAt.get(u.chatId) || 0
    if (Date.now() - last > USER_ERR_NOTIFY_GAP_MS) {
      userErrNotifiedAt.set(u.chatId, Date.now())
      await sendTelegramHtml(
        u.chatId,
        [
          '⚠️ الان یک خطای کوچک رخ داد و کارت کامل انجام نشد.',
          'یک بار دیگر امتحان کن — معمولاً درست می‌شود.',
          'اگر تکرار شد به استاد خبر بده؛ گزارشِ خطا برای او ثبت شده.',
        ].join('\n'),
        { noEnqueue: true }
      )
    }
  } catch { /* تور ایمنی خودش هرگز خطا نمی‌دهد */ }
}

/** پردازش آپدیت با حفظ ترتیبِ داخلِ هر گفتگو و موازی‌بودنِ بین گفتگوها */
export function processUpdateOrdered(u: TelegramUpdate): Promise<void> {
  const prev = chatQueues.get(u.chatId) || Promise.resolve()
  // نسخهٔ ۲۸: پاسخِ callback پیش از ورود به صف — وقتی کارهای سنگین AI جلوتر در صفِ همین
  // گفتگو هستند، دکمه دیگر تا دقیقه‌ها «در حال بارگذاری» نمی‌ماند.
  // دور ۲۲: فقط وقتی صفِ همین گفتگو واقعاً شلوغ است پیش‌پاسخ می‌رود — وگرنه
  // پاسخِ معنادارِ خودِ هندلر (توست‌ها) با QUERY_ID_INVALID بی‌اثر می‌شد.
  if (u.isCallback && u.callbackId && chatQueues.has(u.chatId)) void answerCallback(u).catch(() => {})
  const next = prev
    .catch(() => {})
    .then(async () => {
      // دور ۳۰ — نشانگر فعالیت برای همین آپدیت: پیام‌ها فوری، دکمه‌ها پس از ۱٫۲ ثانیه؛
      // کارهای سریع نشانگر نمی‌گیرند و کارهای سنگین (AI/نمودار/گزارش) زنده می‌مانند.
      const r = await runWithTyping(u.chatId, Boolean(u.isCallback), () => processUpdate(u))
      if (lastSyncMatch.size > 300) lastSyncMatch.clear()
      lastSyncMatch.set(u.updateId, r.matched)
    })
    // دور ۳۰ — به‌جای لاگِ خامِ کنسول: تور ایمنی کامل (رخدا + توست + خبر به کاربر)
    .catch((e) => reportUpdateFailure(u, e))
    .finally(() => {
      // ——— سینک فوری (نسخهٔ ۱۵/۲۸): حتی اگر هندلر خطا بدهد هم اجرا می‌شود
      // تا تغییر دادهٔ احتمالی به سایت ابری push شود ———
      void (async () => {
        try {
          const { kickSync } = await import('./sync')
          kickSync()
        } catch { /* سینک اختیاری است */ }
      })()
      if (chatQueues.get(u.chatId) === next) chatQueues.delete(u.chatId)
    })
  chatQueues.set(u.chatId, next)
  return next
}

// ——— صف اعلان: تحویل مجدد خودکار (۹۲) ———

// ————————————————————————————————————————————————
//  دور ۱۳ — بهداشت صف اعلان (ضد-اسپم چندلایه)
// ————————————————————————————————————————————————

/** پیشوند ثابت پیام بروفینگ صبح — برای تشخیص و هرس ردیف‌های معلق */
export const MORNING_BRIEF_PREFIX = '☀️ <b>بروفینگ صبح'

/**
 * (۱) ادغام تکرارهای حاضر (دور ۱۳): دو ردیفِ «هم‌متنی برای همان چت» تقریباً
 * هرگز قصد کاربر نیست — یا دو پاسِ موازیِ زمان‌بند همان پیام را دو بار صف
 * کرده‌اند (شاهد: بروفینگ صبح ۲۰۲۶-۱۲-۱۲ که ۴ بار در ۱۱ دقیقه ساخته شد و
 * ۳ نسخه‌اش به گوشی استاد رفت) یا دو فراخوانِ e2e. تازه‌ترین می‌ماند، بقیه
 * حذف — پیش از هر ارسال، هر چرخهٔ صف.
 */
export async function collapseDuplicateOutbox(): Promise<number> {
  const pending = await db.botOutbox.findMany({
    where: { sentAt: null, dead: false },
    orderBy: { createdAt: 'asc' },
    take: 500,
    select: { id: true, chatId: true, kind: true, html: true, createdAt: true },
  })
  const newest = new Map<string, { id: string; createdAt: Date }>()
  const drop: string[] = []
  for (const r of pending) {
    if (r.kind !== 'text' || !r.html) continue
    const k = `${r.chatId}|${createHash('sha1').update(r.html).digest('hex')}`
    const kept = newest.get(k)
    if (!kept) {
      newest.set(k, r)
    } else if (r.createdAt > kept.createdAt) {
      drop.push(kept.id)
      newest.set(k, r)
    } else {
      drop.push(r.id)
    }
  }
  if (!drop.length) return 0
  const res = await db.botOutbox.deleteMany({ where: { id: { in: drop }, sentAt: null, dead: false } })
  if (res.count > 0) console.warn(`[outbox] ${res.count} ردیف تکراریِ صف ادغام شد`)
  return res.count
}

/**
 * (۲) بروفینگ صبحِ خارج از پنجره (دور ۱۳): تولیدش فقط ۸–۱۰ صبح تهران است؛
 * اگر تحویل تا بعدازظهر کش بیاید، پیامِ «صبح» دیگر معنا ندارد و فقط مزاحم
 * است (شاهد: ردیف ۰۵:۵۰ UTC همان روز که قرار بود ۱۸:۵۶ به وقت تهران برسد).
 * قاعده: از ساعت ۱۳ تهران هیچ بروفینگ معلقِ معقولی نمی‌ماند.
 */
export async function expireStaleMorningBriefs(): Promise<number> {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(new Date())
  ) % 24
  if (hour < 13) return 0
  const res = await db.botOutbox.updateMany({
    where: { sentAt: null, dead: false, kind: 'text', html: { startsWith: MORNING_BRIEF_PREFIX } },
    data: { dead: true, deadAt: new Date(), lastError: 'پنجرهٔ بروفینگ صبح گذشته' },
  })
  if (res.count > 0) console.warn(`[outbox] ${res.count} بروفینگ صبحِ معلق منقضی شد`)
  return res.count
}

/**
 * (۳) پاک‌سازی پیش از تولید (دور ۱۳): بروفینگ تازه هر نسخهٔ معلقِ قبلیِ همان
 * چت را حذف می‌کند — نسخهٔ جدید جایگزین کامل است و هیچ کپیِ قدیمیِ گیرکرده
 * نباید بعد از آن تحویل شود.
 */
export async function purgePendingBriefs(chatId: string): Promise<number> {
  const res = await db.botOutbox.deleteMany({
    where: { chatId, sentAt: null, dead: false, kind: 'text', html: { startsWith: MORNING_BRIEF_PREFIX } },
  })
  if (res.count > 0) console.warn(`[outbox] ${res.count} بروفینگ معلقِ قدیمی پیش از نسخهٔ تازه حذف شد`)
  return res.count
}

/**
 * (۴) دور ۲۹ — انقضای پاسخ‌های گفتگوییِ کهنه: هر ردیفِ معلقِ بیش از ۲۴ ساعت
 * (صفِ تحویلِ مجدد، نه پیام‌های زمان‌دارِ برنامه) «مرده» علامت می‌خورد و دیگر
 * هیچ‌وقت ارسال نمی‌شود. پاسخ‌های صفحه/منو/AI خارج از پنجرهٔ گفتگو بی‌معنایند؛
 * فرستادنشان روزها بعد فقط اسپم است (مکملِ سیاست‌های موجود: بروفینگِ بی‌وقت
 * و پیام زمان‌دارِ ۷روزه و جارویِ مردهٔ ۷۲ساعته).
 */
export async function expireStaleConversationalOutbox(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 3600_000)
  const stale = await db.botOutbox.findMany({
    where: { sentAt: null, dead: false, createdAt: { lt: cutoff } },
    select: { id: true },
    take: 100,
  })
  if (!stale.length) return 0
  const res = await db.botOutbox.updateMany({
    where: { id: { in: stale.map((s) => s.id) }, sentAt: null, dead: false },
    data: { dead: true, deadAt: new Date(), lastError: 'منقضی — بیش از ۲۴ ساعت معلق بود (دور ۲۹)' },
  })
  if (res.count > 0) {
    console.warn(`[outbox] ${res.count} پیام گفتگوییِ کهنهٔ صف منقضی شد — ارسال دیرهنگام اسپم بود`)
    void logBotEvent({
      kind: 'outbox',
      title: `${res.count} پیام کهنهٔ صف منقضی شد`,
      detail: 'پیام‌های صفحه/منو/AI که بیش از ۲۴ ساعت در صف مانده‌اند، دیگر معنا ندارند و ارسالشان حذف شد.',
    })
  }
  return res.count
}

export async function retryOutbox(): Promise<number> {
  const { markOutboxDone, markOutboxFailed } = await import('./bot-stats')
  // دور ۵۳ — نبضِ سرور: هر چرخهٔ تخلیهٔ صف یعنی «این نمونه زنده است».
  // بازیابیِ بعدی با مقایسهٔ همین مُهر، مدت خاموشی را حساب می‌کند.
  await setSetting('serverHeartbeatAt', Date.now()).catch(() => {})
  // دور ۱۳ — هرس هر چرخه: تکرارها ادغام و بروفینگ‌های بی‌وقت منقضی می‌شوند
  await collapseDuplicateOutbox().catch(() => {})
  await expireStaleMorningBriefs().catch(() => {})
  // دور ۲۹ — انقضای پاسخ‌های گفتگوییِ کهنه (ضد-اسپمِ دیرهنگام):
  // پیامِ صفحه/منو/پرامپتِ بیش از ۲۴ ساعت معلق دیگر معنا ندارد؛ قبلاً با
  // backoff شش‌ساعته تا روزها در صف می‌ماند و ناگهان به گوشی می‌ریخت
  // (شاهد: ۱۰ ردیفِ ۱۲-۱۲ که در ۱۵-۱۲ در صف انتظار تحویل بودند).
  await expireStaleConversationalOutbox().catch(() => {})
  const due = await db.botOutbox.findMany({
    where: { sentAt: null, dead: false, nextTryAt: { lte: new Date() } },
    orderBy: { createdAt: 'asc' },
    take: 20,
  })
  let sent = 0
  for (const item of due) {
    let ok = false
    let desc = ''
    let sentMsgId: number | undefined
    try {
      if (item.kind === 'file' && item.filePath) {
        // دور ۷ — noEnqueue: خودِ صف نباید در شکست، ردیف تکراری بزند
        const r = await sendStoredTelegramFile(item.chatId, item.filePath, item.fileName || 'file', { caption: item.caption || undefined, noEnqueue: true, replyToMessageId: item.replyToTgId != null ? Number(item.replyToTgId) : undefined })
        ok = r.ok
        desc = r.error || ''
        sentMsgId = r.messageId
      } else if (item.html) {
        // دور ۳۷ — ریپلای بومی از مسیر صف: reply_parameters حفظ می‌شود
        const r = item.replyToTgId != null
          ? await sendTelegramHtmlWithReply(item.chatId, item.html, Number(item.replyToTgId))
          : await sendTelegramHtml(item.chatId, item.html, { noEnqueue: true })
        ok = r.ok
        desc = r.error || ''
        sentMsgId = r.messageId
      }
    } catch {
      ok = false
    }
    if (ok) {
      await markOutboxDone(item.id)
      sent += 1
      // دور ۳۷ — مُهر نگاشت بعد از تحویل از صف: ردیف چت، message_id واقعی می‌گیرد
      if (item.chatMsgId && sentMsgId) {
        void stampChatMsgTgId(item.chatMsgId, item.chatId === (await getTelegram())?.teacherChatId ? 'teacher' : 'student', sentMsgId)
      }
    } else {
      const attempts = item.attempts + 1
      // دور ۷ — بازبینیِ خطایِ تازهٔ همین تلاش: اگر همیشگی بود (چت مرده/بلاک/
      // chat not found) بلافاصله بازنشسته می‌شود؛ قبلاً خطای کهنهٔ ردیف ذخیره
      // می‌شد و «chat not found» تا ۸ تلاش و روزها هر چرخه دوباره شلیک می‌شد
      // (اسپمِ هر ۵ ثانیه در run.log از همین بود).
      if (desc && !isTransientError(desc)) {
        await db.botOutbox
          .update({ where: { id: item.id }, data: { dead: true, deadAt: new Date(), attempts, lastError: desc.slice(0, 300) } })
          .catch(() => {})
        void logBotEvent({
          kind: 'outbox',
          title: 'پیام صف بازنشسته شد — گیرنده از دسترس خارج است',
          chatId: item.chatId,
          detail: explainTelegramError(desc).slice(0, 200),
        })
      } else if (attempts >= 8) {
        await db.botOutbox.delete({ where: { id: item.id } }).catch(() => {})
        void logBotEvent({ kind: 'error', title: 'پیام صف پس از ۸ تلاش رها شد', chatId: item.chatId, detail: item.html?.slice(0, 100) || undefined })
      } else {
        await markOutboxFailed(item.id, attempts, desc || item.lastError || 'retry failed')
      }
    }
  }
  // دور ۵۳ — زنگ صف: اگر با این همه تلاش هنوز صف انباشته است، استاد باید در پنل
  // سلامت ربات ببیند (نه فقط لاگ کنسول).
  if (due.length >= 20) {
    void logBotEvent({
      kind: 'outbox',
      title: 'صف ارسال انباشته است',
      detail: `${faDigits(due.length)} پیام در صفِ تحویل مانده‌اند — شبکهٔ تلگرام یا مقصد اشکال دارد.`,
    }).catch(() => {})
  }
  return sent
}

// ————————————————————————————————————————————————
//  دور ۵۳ — گزارش بازگشت: سرور بعد از قطعی بالا آمد؛ استاد باید بداند.
//  شاهد ۲۰۲۶-۱۲-۱۲: ۹ پیام واقعی تا صبح در صف ماند و هیچ‌کس خبر نداشت.
//  اکنون: اگر نبضِ قبلی بیش از ۶ دقیقه کهنه باشد یعنی خاموشی داشته‌ایم؛
//  تخلیهٔ فوری صف + پیام «من برگشتم» به گفتگوی استاد.
// ————————————————————————————————————————————

export async function bootRecovery(): Promise<void> {
  try {
    const hb = await getSetting<number>('serverHeartbeatAt').catch(() => null)
    const now = Date.now()
    const downtimeMs = hb && hb > 0 ? now - hb : null
    // تخلیهٔ فوری: صفِ مانده از دوران خاموشی همین حالا برود بیرون
    const sent = await retryOutbox().catch(() => 0)
    await sendScheduledMessages().catch(() => {})
    const wasDown = downtimeMs != null && downtimeMs > 6 * 60_000
    if (wasDown || sent > 0) {
      const minutes = downtimeMs ? Math.max(1, Math.round(downtimeMs / 60_000)) : 0
      const detail = `خاموشی حدود ${faDigits(minutes)} دقیقه — ${faDigits(sent)} پیام معقول تحویل شد.`
      void logBotEvent({
        kind: 'ha',
        title: 'سرور بعد از قطعی برگشت',
        detail,
      }).catch(() => {})
      const t = await getTelegram().catch(() => null)
      if (t?.teacherChatId) {
        void sendTelegramHtml(
          t.teacherChatId,
          `⚡ <b>من برگشتم!</b>\n${wasDown ? `برای مدتی خاموش بودم (${faDigits(minutes)} دقیقه) — الان دوباره آنلاین‌ام.` : 'یک بازگشت کوتاه.'}\n${sent > 0 ? `${faDigits(sent)} پیامِ مانده در صف همین حالا تحویل شد.` : 'چیزی در صف نمانده بود.'}`
        ).catch(() => {})
      }
    }
  } catch (e) {
    console.error('[boot-recovery] failed', e)
  }
}

// ——— پیام‌های زمان‌دار (۵۶) ———

/** ارسال پیام‌های زمان‌دارِ سررسیده — توسط زمان‌بند هر ۵ دقیقه صدا زده می‌شود.
 * دور ۱۷ — هشدارِ «به هیچ‌کس نرسید» برای هر پیام فقط یک‌بار در عمرِ پروسه
 *  (چرخهٔ ۵دقیقه‌ای وگرنه ۲۸۸ ردیف لاگ در روز برای یک چتِ مرده می‌ساخت) */
const warnedScheduled = new Set<string>()

export async function sendScheduledMessages(): Promise<number> {
  const due = await db.scheduledMessage.findMany({
    where: { sentAt: null, at: { lte: new Date() } },
    orderBy: { at: 'asc' },
    take: 20,
  })
  let sent = 0
  for (const msg of due) {
    // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — claim اتمیک: دو نمونهٔ هم‌زمان (ابر + سندباکس)
    // قبلاً هر دو ردیفِ sentAt:null را برمی‌داشتند و پیام گروهی را دوبل می‌فرستادند.
    // updateMany با شرط sentAt:null فقط یک بار مالکیت می‌دهد — بازندهٔ مسابقه
    // ردیف را رها می‌کند. sentCount نهایی پس از ارسال واقعی نوشته می‌شود.
    const claim = await db.scheduledMessage
      .updateMany({ where: { id: msg.id, sentAt: null }, data: { sentAt: new Date() } })
      .catch(() => null)
    if (claim === null || claim.count === 0) continue // نمونهٔ دیگر برد — رد
    let targets: { chatId: string; name: string }[] = []
    if (msg.target === 'student' && msg.studentId) {
      const s = await db.student.findUnique({ where: { id: msg.studentId } })
      if (s?.telegramChatId) targets = [{ chatId: s.telegramChatId, name: s.name }]
    } else if (msg.target === 'level' && msg.level) {
      const students = await db.student.findMany({ where: { archived: false, level: msg.level, telegramChatId: { not: null } } })
      targets = students.map((s) => ({ chatId: s.telegramChatId!, name: s.name }))
    } else {
      const students = await db.student.findMany({ where: { archived: false, telegramChatId: { not: null } } })
      targets = students.map((s) => ({ chatId: s.telegramChatId!, name: s.name }))
    }
    const teacherName = await getTeacherName()
    let count = 0
    for (const target of targets) {
      const html = [
        msg.subject ? `<b>✉️ ${escapeTelegramHtml(msg.subject)}</b>` : '<b>✉️ پیام از استاد</b>',
        '',
        escapeTelegramHtml(msg.text),
        '',
        `— ${escapeTelegramHtml(teacherName)}`,
      ].join('\n')
      const r = await sendTelegramHtml(target.chatId, html)
      if (r.ok) count += 1
    }
    const label = msg.subject || msg.text.slice(0, 80)
    if (targets.length > 0 && count === 0) {
      // دور ۱۷ — قبلاً ردیف حتی با تحویلِ صفر «ارسال‌شده» مُهر می‌خورد و برای همیشه
      // گم می‌شد (شاهد: شاگردی که بات را بسته باشد؛ یک خطای گذرا هم پیام را می‌کشت).
      // اکنون مثل صف outbox تا ۷ روز تلاش می‌ماند؛ بعد از ۷ روز با هشدار کنار می‌رود.
      const ageMs = Date.now() - msg.at.getTime()
      if (ageMs < 7 * 24 * 3600 * 1000) {
        if (!warnedScheduled.has(msg.id)) {
          warnedScheduled.add(msg.id)
          void logBotEvent({ kind: 'warn', title: `پیام زمان‌دار به هیچ‌کس نرسید — در صف می‌ماند و تلاش می‌شود`, detail: label })
        }
        // دور ۳۱ — claim پس داده می‌شود تا چرخهٔ بعدی (و نمونهٔ دیگر) دوباره
        // بتواند بگیرد؛ مُهرِ قطعی فقط پس از ۷ روز یا ارسال موفق است.
        await db.scheduledMessage.update({ where: { id: msg.id }, data: { sentAt: null } }).catch(() => {})
        continue // مُهر نمی‌خورد — چرخهٔ بعدی دوباره می‌گیرد
      }
      await db.scheduledMessage.update({ where: { id: msg.id }, data: { sentAt: new Date(), sentCount: 0 } }).catch(() => {})
      sent += 1
      void logBotEvent({ kind: 'warn', title: `پیام زمان‌دار پس از ۷ روز به هیچ‌کس نرسید — از صف کنار رفت`, detail: label })
      continue
    }
    // دور ۲۹ — گیرنده‌ای نبود (سطح/هدف خالی): قبلاً بی‌صدا «ارسال‌شده با ۰ نفر»
    // مُهر می‌خورد و استاد هرگز نمی‌فهمید پیامش به کسی نرسیده بود
    if (targets.length === 0) {
      void logBotEvent({ kind: 'warn', title: 'پیام زمان‌دار گیرنده‌ای نداشت', detail: `«${label}» — سطح/هدف فعلی هیچ شاگردِ وصل‌شده‌ای ندارد.` })
    }
    await db.scheduledMessage.update({ where: { id: msg.id }, data: { sentCount: count } }).catch(() => {})
    sent += 1
    void logBotEvent({ kind: 'info', title: `پیام زمان‌دار ارسال شد (${count} نفر)`, detail: label })
  }
  return sent
}
