import { createHmac, timingSafeEqual } from 'crypto'
import { getSetting } from '@/lib/settings'

/**
 * شناسهٔ عمومی خانواده — دور ۱۴.
 *
 * برچسب خانواده («ahmadi») چیزی است که استاد برای گروه‌بندی تایپ می‌کند؛
 * انسانی، کوتاه و قابل حدس است و به‌تنهایی بِرِر معتبر نیست: هرکسی که نام
 * خانواده را حدس بزند می‌توانست با `/start f-ahmadi` چتِ خودش را والدِ
 * همهٔ فرزندان خانواده وصل کند و گزارش‌ها/نمره‌ها/بدهی‌ها را برای همیشه
 * دریافت کند (و والدین واقعی را هم بی‌صدا جابه‌جا کند).
 *
 * از این پس هر جا کلید خانواده از مرز بیرون می‌گذرد (لینک گزارش، پنل والد،
 * اعلان مالی، کد /start) فقط با مُهر HMAC معتبر می‌گذرد: «ahmadi-a1b2c3d4e5».
 *
 * مُهر از `telegram.webhookSecret` ساخته می‌شود — رازی که با تنظیمات بین
 * سندباکس و ابر سینک می‌شود؛ پس لینک روی هر دو نمونه یکی است و بدون
 * دانستن راز قابل جعل نیست. مقایسه زمان-ثابت انجام می‌شود و کلیدِ خامِ
 * بدون مُهر (فشردگی قبلی) «fail-closed» رد می‌شود.
 */

const MAC_LEN = 32 // نویسهٔ هگز — مُهر مؤثر ۱۲۸ بیتی (دور ۲۱؛ قبلاً فقط ۴۰ بیت بود)

// مرحلهٔ ۱۳ ممیزی — کشِ secret با TTL: قبلاً تا ری‌استارت هرگز تازه نمی‌شد و
// چرخشِ webhookSecret (مثلاً بعد از نشت) عملاً بی‌اثر می‌ماند.
let cachedSecret: string | null = null
let cachedSecretAt = 0
const SECRET_TTL_MS = 60_000
async function macKey(): Promise<string | null> {
  if (cachedSecret && Date.now() - cachedSecretAt < SECRET_TTL_MS) return cachedSecret
  const t = await getSetting<{ webhookSecret?: string | null }>('telegram')
  cachedSecret = t?.webhookSecret || null
  cachedSecretAt = Date.now()
  return cachedSecret
}

function mac(label: string, key: string): string {
  // هگز (نه base64url) — الفبای [0-9a-f] هیچ «-» ندارد؛ برچسب می‌تواند «-» داشته باشد
  return createHmac('sha256', key).update(`family:${label}`).digest('hex').slice(0, MAC_LEN)
}

/** برچسب داخلی → شناسهٔ عمومی «<label>-<mac>» برای لینک‌ها و کد /start
 *  دور ۲۱ — fail-closed: بدون رازِ امن، صدور لینک خانواده متوقف می‌شود. */
export async function familyPublicId(label: string): Promise<string> {
  const key = await macKey()
  if (!key) throw new Error('امنیت لینک خانواده تنظیم نیست — ابتدا ربات/وب‌هوک را پیکربندی کن')
  return `${label}-${mac(label, key)}`
}

/**
 * شناسهٔ عمومی → برچسب داخلی، یا null اگر مُهر غلط/گم باشد.
 * کلید خام («فقط ahmadi» بدون مُهر) پذیرفته نمی‌شود.
 */
export async function verifyFamilyPublicId(publicId: string): Promise<string | null> {
  const idx = publicId.lastIndexOf('-')
  if (idx <= 0) return null
  const label = publicId.slice(0, idx)
  const given = publicId.slice(idx + 1)
  if (!label || given.length !== MAC_LEN) return null
  const key = await macKey()
  if (!key) return null // دور ۲۱ — بدون راز، هیچ لینکی پذیرفته نمی‌شود
  const expect = mac(label, key)
  // مقایسهٔ زمان-ثابت — مساوی بودن طول قبلاً چک شده
  return timingSafeEqual(Buffer.from(given, 'utf8'), Buffer.from(expect, 'utf8')) ? label : null
}
