/**
 * ————————————————————————————————————————————————
 *  telegram-core — لایهٔ حمل‌ونقل ربات تلگرام «دفتر کلاس»
 *  (فاز ۴ / دور ۵۹ — برشِ اولِ شکستن telegram.ts به ماژول‌ها)
 * ————————————————————————————————————————————————
 *
 *  این ماژول «کفِ» معماری ربات است و فقط به ابزارهای مشترک وابسته است
 *  (db/settings/bot-stats/chat-store) — هرگز به telegram.ts وابسته نیست
 *  (یک‌طرفه: telegram.ts ← core). ساکن/حافظهٔ ماژول (کش‌ها، صفِ ضد-فلود،
 *  دفترچهٔ آیدی‌ها، حافظهٔ پنل) همین‌جا تک‌نمونه می‌مانند و همه از همان
 *  یک نمونه استفاده می‌کنند؛ telegram.ts این نمادها را دوباره صادر می‌کند
 *  (فاساد) تا هیچ فراخوانی‌ای نشکند.
 *
 *  ساکن‌های اینجا: navKbCache، panelMsgIds، botInfoCache، gNetHealth،
 *  seenChatChain، globalNextSendAt.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { getSetting, setSetting, getPublicBaseUrl } from '@/lib/settings'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import {
  bumpApiCall,
  bumpFailed,
  bumpSent,
  enqueueOutbox,
  logBotEvent,
} from './bot-stats'
import { stampChatMsgTgId } from './chat-store'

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
  // ——— دور ۶۴ — آلارمِ «توکن نیست؛ ربات خاموش است» ———
  // شاهد حادثهٔ ۲۰۲۶-۱۲-۲۱: بازیابی DB (فایل خراب + بدون اسنپ‌شات سالم) دیتابیس را
  // تازه ساخت؛ سینک دو-جهته همه‌چیز را برمی‌گرداند «جز» کلیدهای فرّار — و «telegram»
  // فرّار است. ردیف با فقط encKey بازساخته شد و ربات روزها بی‌توکنِ «بی‌صدا» ماند:
  // پینگ سبز (بدون توکن هیچ فراخوانی نمی‌شود تا شمرده شود)، نگهبان HA بی‌سروصدا
  // برمی‌گشت و /debug بی‌پاسخ بود. حالا همین حالت در هر getTelegram (که همهٔ مسیرها
  // از آن می‌گذرند) یک خطای لاگ + یک رخداد پنل می‌سازد — حداکثر یک‌بار در ساعت.
  if (t && !t.botToken) {
    const gNoTok = globalThis as unknown as { __dkNoTokenAlarmAt?: number }
    if (!gNoTok.__dkNoTokenAlarmAt || Date.now() - gNoTok.__dkNoTokenAlarmAt > 3600_000) {
      gNoTok.__dkNoTokenAlarmAt = Date.now()
      console.error('[telegram] توکن ربات در تنظیمات نیست — ربات خاموش است (از پنل، توکن را دوباره ذخیره کن)')
      void logBotEvent({
        kind: 'error',
        title: 'توکن ربات در تنظیمات نیست — ربات خاموش است',
        detail: 'ردیف تلگرام بدون botToken است (شاهد ۲۰۲۶-۱۲-۲۱: بازیابی DB بدون اسنپ‌شات، کلید فرّار هرگز سینک نمی‌شود). ربات نه دریافت دارد نه ارسال؛ از پنل تنظیمات تلگرام توکن را دوباره ذخیره کنید.',
      })
    }
  }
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

// ——— دور ۵۹ / فاز ۴: وارونگیِ وابستگی ———
// هسته پس از بازگشت اتصال، تخلیهٔ صفِ معلق را «هوک» می‌زند؛ retryOutbox
// (در telegram.ts) خودش را تازه اولِ بار وصل می‌کند. هسته از دیتای صف
// هیچ نمی‌داند — لایه‌ها یک‌طرفه می‌مانند.
let netRecoveryHook: (() => void) | null = null
export function setNetRecoveryHook(fn: () => void): void {
  netRecoveryHook = fn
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
      netRecoveryHook?.()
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
export async function tg<T = unknown>(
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
/** آیا این نمونه، نسخهٔ منتشرشدهٔ عمومی (همیشه‌آنلاین) است؟ (هسته) */
export function isPublicDeploy(): boolean {
  return process.env.TELEGRAM_POLL_DISABLED === '1'
}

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

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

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
export function isTransientError(desc?: string): boolean {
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
  // دور ۶۳ — شمارشِ فراخوانِ API فقط داخل tg() (فراخوان دوبل قبلاً آمار را باد می‌کرد)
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

export async function sendCoreInner(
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
      //
      // ——— دور ۶۳ (رفع باگ چندتکه‌ای) ———
      // تکه‌های ۰..i-1 همین پیام «قبلاً رسیده‌اند»؛ ردیفِ صف باید فقط
      // «باقی‌ماندهٔ تکه‌ها» را حمل کند، نه کل متن. قبلاً کلِ html صف می‌شد:
      // اگر تکهٔ دوم در فلود می‌افتاد، بعد از بازیابی، همان پیامِ بلند یک‌بارِ دیگر
      // از اول می‌رفت → کاربر تکهٔ اول را دوبار می‌دید (تکرار واقعی، نه نادر).
      if (!opts?.noEnqueue && isTransientError(r.description)) {
        // دور ۳۷ — لنگر ریپلای و ردیف چت همراه صف می‌روند تا retry بچسباند و مُهر بزند
        const htmlRemaining = chunks.slice(i).join('\n')
        await enqueueOutbox({
          chatId, kind: 'text', html: htmlRemaining, lastError: r.description,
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
 *
 * دور ۶۳ (رفع باگ گم‌شدن ریپلای): خطایِ گذرا قبلاً «بی‌صدا» قورت می‌خورد و
 * پاسخِ استاد/شاگرد برای همیشه گم می‌شد (این مسیر صف نمی‌رفت — برخلاف
 * sendCoreInner). حالا مثل بقیهٔ ارسال‌ها: خطای گذرا → صف با لنگرِ ریپلای؛
 * retryOutbox خودش noEnqueue می‌دهد تا ردیف تکراری نسازد.
 */
export async function sendTelegramHtmlWithReply(
  chatId: string,
  html: string,
  replyToMessageId: number,
  keyboard?: TgKeyboardButton[][],
  /** دور ۳۷ — ردیف چت برای مُهر خودکار message_id (مستقیم یا از صف) */
  chatMsgId?: string,
  /** دور ۶۳ — خودِ صف تحویل مجدد ردیفِ تازه نسازد */
  opts?: { noEnqueue?: boolean }
): Promise<TelegramSendResult> {
  try {
    const t = await getTelegram()
    if (!t?.botToken) return { ok: false, errorFa: 'ربات تلگرام تنظیم نشده است' }
    const r = await tg<{ message_id?: number }>('sendMessage', {
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true },
      ...(keyboard && keyboard.length > 0
        ? { reply_markup: { inline_keyboard: keyboard.map((row) => row.map((b) => ({ text: b.text, callback_data: b.callbackData }))) } }
        : {}),
    })
    if (!r.ok) {
      // دور ۶۳ — خطای گذرا: تحویلِ تضمین‌شده از صف (لنگر ریپلای همراه می‌رود)
      if (!opts?.noEnqueue && isTransientError(r.description)) {
        await enqueueOutbox({
          chatId, kind: 'text', html, lastError: r.description,
          replyToTgId: replyToMessageId,
          chatMsgId,
        })
        return { ok: true, queued: true, error: r.description }
      }
      return { ok: false, error: r.description, errorFa: explainTelegramError(r.description) }
    }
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

export function invalidateProcessedUpdates(): void {
  processedIds.clear()
}

export function markProcessed(updateId: number): boolean {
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

/** مرحلهٔ ۱۵ ممیزی — شمارهٔ تلفن/موبایل در متن‌های لاگ ماسک می‌شود */
export function maskPhones(s: string): string {
  return s.replace(/(\+?\d)[0-9]{5,}(\d)/g, '$1•••••$2')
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
export async function permGateChat(u: TelegramUpdate, key: string): Promise<boolean> {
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
  schedulePanelsPersist()
}

// ——— دور ۶۳ (بهینه‌سازی مسیر داغ): هر کلیکِ منو قبلاً یک upsert کاملِ Setting
// می‌زد (نوشتنِ JSON کل دفترچه + بی‌اعتبارسازی کش) — در پیمایشِ پرسرعت منو
// این پرهزینه‌ترین نوشتنِ بی‌فایده بود. حالا نقشهٔ درون‌حافظه همان لحظه تازه
// است و نوشتنِ پایدار حداکثر هر ۵ ثانیه می‌رود (دفترچهٔ پنل فقط برای بازیابیِ
// ری‌استارت است؛ چند ثانیه کهنگی‌اش فقط یعنی پنلِ کهنه‌ترِ یک گفتگو پاک نمی‌شود). ———
const PANELS_WRITE_GAP_MS = 5_000
let panelsDirty = false
let panelsLastWriteAt = 0
let panelsFlushTimer: ReturnType<typeof setTimeout> | null = null

async function persistPanelIds(): Promise<void> {
  const raw: Record<string, number> = {}
  for (const [k, v] of panelMsgIds) raw[k] = v
  await setSetting('telegramPanels', raw)
}

function schedulePanelsPersist(): void {
  const now = Date.now()
  if (now - panelsLastWriteAt >= PANELS_WRITE_GAP_MS) {
    panelsLastWriteAt = now
    panelsDirty = false
    void persistPanelIds().catch(() => { /* دفترچهٔ پنل اختیاری است */ })
    return
  }
  // تازه‌تر از پنجره — با یک فلاشِ تعقیبی بعد از پایان پنجره بنویس (نه هر بار)
  panelsDirty = true
  if (!panelsFlushTimer) {
    panelsFlushTimer = setTimeout(() => {
      panelsFlushTimer = null
      if (!panelsDirty) return
      panelsDirty = false
      panelsLastWriteAt = Date.now()
      void persistPanelIds().catch(() => { /* دفترچهٔ پنل اختیاری است */ })
    }, PANELS_WRITE_GAP_MS + 100)
    // تایمر نباید خروجِ پروسه را به‌خاطر یک دفترچهٔ آرایشی نگه دارد
    ;(panelsFlushTimer as unknown as { unref?: () => void }).unref?.()
  }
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
