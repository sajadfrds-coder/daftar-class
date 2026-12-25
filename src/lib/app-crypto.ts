import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import { db } from '@/lib/db'

/**
 * مرحلهٔ ۱۳ ممیزی — رمزنگاری اپلیکیشن‌محور با کلیدِ مدیریت‌شده:
 *
 * تا دیروز refresh_token گوگلِ شاگرد با کلید هاردکدِ سورس
 * («daftar-kelas-bot-enc-default-v1») یا env رمز می‌شد — کلیدی که هر کسی
 * سورس را بخواند دارد، و fallbackِ «رمز نشد؟ خام ذخیره کن» هم حفرهٔ دوم بود.
 *
 * از این پس:
 *  ۱) env APP_ENC_KEY (راز محیط اجرا) — اولویت اول
 *  ۲) وگرنه کلید ۲۵۶بیتیِ خودکار که یک‌بار ساخته و در DB (Setting «dk_enc_key»)
 *     نگه داشته می‌شود — مقاوم به ری‌استارت، بدون fallbackِ ثابتِ سورس.
 *
 * مقادیر قدیمی (کلید هاردکد/env/plaintext) همچنان خوانده می‌شوند (legacy) و
 * با اولین ذخیرهٔ بعدی با کلید جدید بازرمز می‌شوند (مهاجرت خودکار).
 *
 * شکستِ رمزگذاری هرگز به «ذخیرهٔ خام» نمی‌رسد — عملیاتِ ذخیره متوقف می‌شود.
 *
 * دور ۶۱ (فاز ۴) — باگ چرخهٔ import بسته شد: این فایل قبلاً getTelegramEncKey را
 * «ایستا» از فاساد (telegram.ts) می‌گرفت؛ زنجیرهٔ «هسته→settings→app-crypto→فاساد→هسته»
 * با ترتیبِ بارگذاریِ نامناسبِ فایل‌ها، بدنهٔ فاساد را پیش از پایانِ init هسته اجرا
 * می‌کرد و کل مجموعهٔ تست با «Cannot access 'netRecoveryHook' before initialization»
 * می‌مُرد (جزئیات در سند دور ۶۱). حالا کلیدِ تلگرام فقط در مسیرِ legacy و به‌صورت
 * dynamic از هسته خوانده می‌شود — یالِ چرخه قطع است و ترتیب بارگذاری دیگر مهم نیست.
 */

const ENC_PREFIX = 'enc:v1:'

/** کلیدهای قدیمی فقط برای «رمزگشایی» مقادیر تاریخی — هرگز برای رمزگذاری جدید */
const LEGACY_SECRETS = ['daftar-kelas-bot-enc-default-v1']

let cachedKey: string | null = null

/** کلید مؤثر رمزنگاری: env، وگرنه کلیدِ خودکارِ DB (یک‌بار ساخته می‌شود) */
export async function appEncryptionSecret(): Promise<string> {
  if (process.env.APP_ENC_KEY) return process.env.APP_ENC_KEY
  if (cachedKey) return cachedKey
  // نوشتن مستقیم با Prisma — نه setSetting — تا سینکِ تنظیمات کلید را جابه‌جا نکند
  const rows = await db.setting.findMany({ where: { key: 'dk_enc_key' } })
  const existing = rows[0]?.value ? JSON.parse(rows[0].value) : null
  if (existing?.key) {
    cachedKey = String(existing.key)
    return cachedKey
  }
  const key = randomBytes(32).toString('hex')
  await db.setting.upsert({
    where: { key: 'dk_enc_key' },
    update: { value: JSON.stringify({ key }) },
    create: { key: 'dk_enc_key', value: JSON.stringify({ key }) },
  })
  cachedKey = key
  return key
}

function derive(secret: string): Buffer {
  return createHash('sha256').update(`app:${secret}`).digest()
}

/**
 * ادغام دور ۴۱ — درایوِ شخصیِ شاگرد قبلاً با sha256(secret) «بدون پیشوند»
 * رمز می‌شد؛ مقادیر تاریخیِ درایو فقط با این مشتقِ خام باز می‌شوند.
 */
function deriveRaw(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

/** رمزگذاری AES-256-GCM — شکست = throw (هیچ‌وقت خام ذخیره نمی‌شود) */
export async function encryptAppSecret(plain: string): Promise<string> {
  const secret = await appEncryptionSecret()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(secret), iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ENC_PREFIX + [iv, tag, enc].map((b) => b.toString('base64url')).join('.')
}

function tryDecrypt(stored: string, secret: string): string | null {
  for (const der of [derive, deriveRaw]) {
    try {
      const [ivS, tagS, dataS] = stored.slice(ENC_PREFIX.length).split('.')
      const decipher = createDecipheriv('aes-256-gcm', der(secret), Buffer.from(ivS, 'base64url'))
      decipher.setAuthTag(Buffer.from(tagS, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(dataS, 'base64url')), decipher.final()]).toString('utf8')
    } catch {
      /* مشتق بعدی */
    }
  }
  return null
}

/**
 * رمزگشایی با کلید اصلی؛ اگر باز نشد کلیدهای قدیمی (legacy) امتحان می‌شوند.
 * مقدار بدون پیشوند (plaintext تاریخی) هم بی‌صدا عبور می‌کند ولی legacy=true
 * برمی‌گرداند تا خواننده با اولین ذخیره، مقدار را بازرمز کند.
 * باز شدن نشد → value خالی (هرگز مقدار خراب برنمی‌گردد).
 */
export async function decryptAppSecret(stored: string | null | undefined): Promise<{ value: string; legacy: boolean }> {
  if (!stored) return { value: '', legacy: false }
  if (!stored.startsWith(ENC_PREFIX)) return { value: stored, legacy: Boolean(stored) }
  const secret = await appEncryptionSecret().catch(() => null)
  if (secret) {
    const v = tryDecrypt(stored, secret)
    if (v !== null) return { value: v, legacy: false }
  }
  // ادغام دور ۴۱ — کلیدِ تلگرام ممکن است در DB باشد (نه env)؛ همان را هم امتحان کن.
  // دور ۶۱ — این فراخوان dynamic است (چرخهٔ import نبندد؛ ریشه‌یابی در سند دور ۶۱)
  let tgKey: string | null = null
  try {
    const core = await import('./telegram-core')
    tgKey = (await core.getTelegramEncKey().catch(() => null)) as string | null
  } catch {
    /* بدون کلید تلگرام — مسیر legacy با همان env/هاردکد ادامه می‌دهد */
  }
  const candidates = [...LEGACY_SECRETS, process.env.TELEGRAM_ENC_KEY, tgKey].filter(Boolean) as string[]
  const seen = new Set(candidates)
  for (const legacy of seen) {
    const v = tryDecrypt(stored, legacy)
    if (v !== null) return { value: v, legacy: true }
  }
  return { value: '', legacy: false }
}
