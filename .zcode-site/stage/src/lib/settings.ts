import { db } from '@/lib/db'
import type { DriveSettings, SmtpSettings } from '@/lib/types'
import { getRequestOrigin, isInternalUrl } from './url'
import { resolvePublicBaseUrl } from './public-url'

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
  const value = !row ? null : (() => { try { return JSON.parse(row.value) as T } catch { return null } })()
  settingsCache.set(key, { value, expiresAt: Date.now() + SETTINGS_TTL_MS })
  return value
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

export async function getDrive(): Promise<DriveSettings | null> {
  return getSetting<DriveSettings>('drive')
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
