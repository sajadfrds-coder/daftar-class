import { db } from '@/lib/db'
import type { DriveSettings, SmtpSettings } from '@/lib/types'
import { getRequestOrigin, isInternalUrl } from './url'
import { resolvePublicBaseUrl } from './public-url'

export async function getSetting<T>(key: string): Promise<T | null> {
  const row = await db.setting.findUnique({ where: { key } })
  if (!row) return null
  try {
    return JSON.parse(row.value) as T
  } catch {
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
