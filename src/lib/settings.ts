import { db } from '@/lib/db'
import type { DriveSettings, SmtpSettings } from '@/lib/types'
import { getRequestOrigin, isInternalUrl } from './url'
import { resolvePublicBaseUrl } from './public-url'
// مرحلهٔ ۱۳ ممیزی: refresh_token درایوِ استاد در Setting دیگر plaintext نمی‌ماند —
// در نوشتن رمز و در خواندن بازرمز می‌شود (مقدارِ legacy با اولین ذخیره مهاجرت می‌کند)
import { encryptAppSecret, decryptAppSecret } from './app-crypto'
import { DRIVE_CODE_CONFIG } from './drive-config'

/**
 * کش کوچک درون‌حافظه‌ای برای تنظیمات — خواندن تنظیمات در هر درخواست
 * (مثل /api/data که هر ۳۰ ثانیه صدا زده می‌شود) دیگر به دیتابیس نمی‌خورد.
 * با هر setSetting بلافاصله بی‌اعتبار می‌شود.
 */
const SETTINGS_TTL_MS = 60_000
const settingsCache = new Map<string, { value: unknown; expiresAt: number }>()

export async function getSetting<T>(key: string): Promise<T | null> {
  const hit = settingsCache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.value as T | null
  const row = await db.setting.findUnique({ where: { key } })
  // دور ۳۳ (مرحلهٔ ۲۷ ممیزی) — مقدارِ JSONِ خراب قبلاً بی‌صدا null می‌شد و
  // همان null در کش ۶۰ثانیه‌ای می‌نشست: همهٔ خواننده‌ها تا یک دقیقه تنظیمِ
  // موجود را «نبود» می‌پنداشتند (مثلاً بات بدون توکن!). حالا: لاگ بلند و
  // بدون کش تا خواندن بعدی مقدار تازه/اصلاح‌شده را ببیند.
  if (!row) {
    settingsCache.set(key, { value: null, expiresAt: Date.now() + SETTINGS_TTL_MS })
    return null
  }
  try {
    const value = JSON.parse(row.value) as T
    settingsCache.set(key, { value, expiresAt: Date.now() + SETTINGS_TTL_MS })
    return value
  } catch (e) {
    console.error(`[settings] مقدار JSON کلید «${key}» خراب است — کش نمی‌شود:`, e instanceof Error ? e.message : e)
    return null
  }
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value)
  await db.setting.upsert({
    where: { key },
    update: { value: json },
    create: { key, value: json },
  })
  settingsCache.delete(key)
}

/**
 * فاز ۲ (دور ۵۷) — درجِ اتمیکِ بی‌سروصدا: INSERT OR IGNORE.
 * الگوی رایجِ «create بگیر و P2002 را catch کن» برای claim/بوت گرچه درست است، هر
 * بازنده یک prisma:error در لاگ چاپ می‌کند و لاگِ بوت را کثیف می‌کند (شاهد:
 * «Invalid prisma.setting.create() invocation … Unique constraint failed» در
 * هر بوت). INSERT OR IGNORE سطحِ SQLite است — هم‌زمانی امن، بدون هیچ خطای چاپ‌شده.
 * true یعنی این نویسنده ردیف را ساخت (برندهٔ claim)؛ false یعنی قبلاً بود.
 */
export async function insertSettingIgnore(key: string, value: unknown): Promise<boolean> {
  const json = JSON.stringify(value)
  const n = await db.$executeRaw`INSERT OR IGNORE INTO Setting (key, value) VALUES (${key}, ${json})`
  if (n === 1) settingsCache.delete(key)
  return n === 1
}

/**
 * ادعای اتمیکِ پرچم‌های «یک‌بار در روز/هفته» (دور ۱۳) — جایگزین الگوی
 * «خواندن ← مقایسه ← نوشتن» که TOCTOU بود:
 *  • دو پاسِ موازی نگهداری (بوتِ زمان‌بند + پنل استاد، یا دو پروسهٔ هم‌زمان)
 *    هر دو مقدارِ کهنه می‌خواندند، هر دو «نبرده» می‌دیدند و هر دو کارِ روز را
 *    دوبار اجرا می‌کردند (شاهد: ۴ بروفینگ صبح در ۱۱ دقیقهٔ ۲۰۲۶-۱۲-۱۲).
 *  • ضمناً خطای setSetting (مثل SQLITE_BUSY در ازدحامِ بوت) بالادست بی‌صدا
 *    قورت داده می‌شد → پرچم هرگز نوشته نمی‌شد و هر پاس بعدی دوباره تولید می‌کرد.
 *
 * این‌جا CAS واقعی است: UPDATE ... WHERE value=<مقدارِ خوانده‌شده> — فقط
 * اولین نویسنده برنده است؛ بازنده count=۰ می‌گیرد و رد می‌شود. سه تلاش
 * با فاصله برای قفلِ گذرای SQLite. خطای نهایی → false (تولید رد می‌شود؛
 * پاسِ بعدیِ ۳۰ دقیقه‌ای دوباره تلاش می‌کند — پنجرهٔ صبح ۲ ساعت است).
 */
export async function claimSettingFlag(key: string, value: unknown): Promise<boolean> {
  const json = JSON.stringify(value)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const cur = await db.setting.findUnique({ where: { key } })
      if (cur) {
        if (cur.value === json) return false // همین دوره قبلاً گرفته شده
        const flipped = await db.setting.updateMany({
          where: { key, value: cur.value }, // CAS روی مقدار دقیق خوانده‌شده
          data: { value: json },
        })
        if (flipped.count === 1) {
          settingsCache.delete(key)
          return true
        }
        // count=۰ → نویسندهٔ دیگری زودتر برد؛ دوباره بخوان (مقدار تازه شاید همان هدف باشد)
        const nowRow = await db.setting.findUnique({ where: { key } })
        if (nowRow?.value === json) return false
        continue // مقدار دیگری نوشته شده — چرخهٔ بعدی دوباره CAS می‌زند
      }
      // ردیف نیست — درجِ claim بی‌سروصدا (فاز ۲/دور ۵۷): INSERT OR IGNORE به‌جای
      // create + P2002 که هر بار prisma:error در لاگ چاپ می‌کرد
      // دور ۶۲ — قبلاً «json» پاس داده می‌شد و insertSettingIgnore خودش یک‌بار
      // دیگر JSON.stringify می‌زد: مقدارِ ذخیره‌شدهٔ ردیفِ تازه دونقص بود و
      // ادعای دومِ همان مقدار (تیکِ بعدی همان روز!) CAS را ورق می‌زد → اجرای
      // دوبلِ هر پرچمِ تازه (یادآور/بروفینگ/claim بذر). حالا مقدارِ خام
      // می‌رود — یک stringify، همان بایت‌هایی که مسیرِ CAS می‌نویسد.
      const created = await insertSettingIgnore(key, value)
      if (created) return true
      // ردیف تازه توسط نویسندهٔ دیگر ساخته شد — همان مقدار هدف؟
      const nowRow = await db.setting.findUnique({ where: { key } })
      if (nowRow?.value === json) return false
      continue // مقدار دیگری نوشته شده — چرخهٔ بعدی دوباره CAS می‌زند
    } catch (e) {
      if (attempt === 2) {
        console.warn(`[settings] claim '${key}' ناکام:`, (e as Error).message?.slice(0, 80))
        return false
      }
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  return false
}

/** پاک‌کردن کل کش تنظیمات (پس از بازیابی بک‌اپ و… ) */
export function clearSettingsCache(): void {
  settingsCache.clear()
}

export async function getTeacherName(): Promise<string> {
  const v = await getSetting<string>('teacherName')
  return v || 'استاد'
}

export async function getSmtp(): Promise<SmtpSettings | null> {
  return getSetting<SmtpSettings>('smtp')
}

/**
 * مرحلهٔ ۱۳ ممیزی — getDrive همیشه refresh_tokenِ بازرمز‌شده می‌دهد.
 * مقدار legacy (plaintext یا کلید قدیمی) در پس‌زمینه با کلید جدید بازرمز و
 * ذخیره می‌شود (مهاجرت خودکار — همان الگوی getTelegram).
 */
export async function getDrive(): Promise<DriveSettings | null> {
  // دور ۴۱ + فاز ۲: دیتابیس + کلیدهای داخل کد ادغام می‌شوند — مقادیر پرشدهٔ
  // دیتابیس مقدم‌اند و جای خالی از DRIVE_CODE_CONFIG پر می‌شود؛ در نتیجه
  // پاک‌شدن رکورد تنظیمات دیگر اتصال را نمی‌شکند. فقط refreshToken از دیتابیس.
  const fromDb = await getSetting<DriveSettings>('drive')
  const drive: DriveSettings | null = fromDb
    ? {
        ...fromDb,
        clientId: fromDb.clientId?.trim() || DRIVE_CODE_CONFIG.clientId,
        clientSecret: fromDb.clientSecret?.trim() || DRIVE_CODE_CONFIG.clientSecret,
        teacherEmail: fromDb.teacherEmail?.trim() || DRIVE_CODE_CONFIG.teacherEmail,
      }
    : { ...DRIVE_CODE_CONFIG }
  if (!drive?.refreshToken) return drive
  const dec = await decryptAppSecret(drive.refreshToken)
  if (dec.legacy && dec.value) {
    void (async () => {
      try {
        const enc = await encryptAppSecret(dec.value)
        await setSetting('drive', { ...drive, refreshToken: enc })
      } catch { /* مهاجرت اختیاری است — خوانش سالم ادامه دارد */ }
    })()
  }
  return { ...drive, refreshToken: dec.value }
}

/**
 * مرحلهٔ ۱۳ ممیزی — نقطهٔ واحدِ نوشتن تنظیمات درایو: refreshToken این‌جا
 * رمز می‌شود؛ همهٔ مسیرها (پنل/ربات) از همین تابع می‌گذرند تا plaintext
 * هرگز روی دیسک ننشیند. مقدارِ قبلاً-رمزشده دوباره رمز نمی‌شود.
 */
export async function setDriveSettings(drive: DriveSettings): Promise<void> {
  const rt = drive.refreshToken
  const enc = rt
    ? (rt.startsWith('enc:v1:') ? rt : await encryptAppSecret(rt))
    : undefined
  await setSetting('drive', { ...drive, refreshToken: enc })
}

/**
 * آدرس عمومی که لینک‌های شاگرد از آن ساخته می‌شود.
 * null یعنی «همان آدرس جاری برنامه» (حالت خودکار).
 * اگر هرگز تنظیم نشده باشد، آدرس عمومی پیش‌فرض این دیپلوی برمی‌گردد.
 */
export async function getPublicBaseUrl(): Promise<string | null> {
  const v = await getSetting<string | null>('publicBaseUrl')
  return resolvePublicBaseUrl(v)
}

/**
 * آدرس مؤثر لینک‌های شاگرد — با توجه به اینکه برنامه از کجا باز شده است:
 *
 * ۱. اگر استاد در تنظیمات آدرس عمومی وارد کرده باشد → همان آدرس.
 * ۲. اگر تنظیم نشده باشد و برنامه روی یک آدرس عمومیِ معتبر باز شده باشد
 *    (مثل آدرس نسخهٔ منتشرشده) → همان آدرس جاری.
 * ۳. در غیر این صورت (باز شدن از پنل داخلی پلتفرم) → آدرس عمومی پیش‌فرض این دیپلوی.
 *
 * این ترتیب تضمین می‌کند بعد از publish روی دامنهٔ جدید، لینک‌ها خودبه‌خود
 * از دامنهٔ جدید ساخته شوند و به آدرس قدیمی وابسته نمانند.
 */
export async function effectivePublicBaseUrl(req: Request): Promise<string> {
  const raw = await getSetting<string | null>('publicBaseUrl')
  if (raw !== null && raw !== undefined) {
    const configured = resolvePublicBaseUrl(raw)
    if (configured) return configured
    // مقدار خالی (حالت «خودکار») → ادامه با مبدأ درخواست
  }
  const origin = getRequestOrigin(req)
  if (!isInternalUrl(origin)) return origin
  const resolved = resolvePublicBaseUrl(null)
  return resolved || origin
}

/** مقدار خام تنظیم «آدرس عمومی» — برای نمایش در فرم تنظیمات (بدون پیش‌فرض) */
export async function getPublicBaseUrlRaw(): Promise<string | null> {
  return getSetting<string | null>('publicBaseUrl')
}
