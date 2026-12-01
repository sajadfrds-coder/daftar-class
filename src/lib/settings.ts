import { db } from '@/lib/db'
import type { DriveSettings, SmtpSettings } from '@/lib/types'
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
