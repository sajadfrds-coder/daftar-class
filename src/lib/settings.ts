import { db } from '@/lib/db'
import type { DriveSettings, SmtpSettings } from '@/lib/types'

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
