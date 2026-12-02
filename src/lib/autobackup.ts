import { writeFile, readdir, unlink, stat, mkdir } from 'fs/promises'
import path from 'path'
import { buildBackupPayload } from '@/lib/backup-data'
import { getDrive } from '@/lib/settings'
import { uploadBackup } from '@/lib/drive'

/**
 * بکاپ خودکار شبانه:
 *  - JSON کامل داده‌ها در db/backups/auto-<yyyy-mm-dd>.json
 *  - فقط ۳۰ نسخهٔ آخر نگه داشته می‌شود (بقیه حذف)
 *  - اگر گوگل درایو وصل باشد، نسخه روی درایو هم آپلود می‌شود
 *
 * از زمان‌بند سرور هر ۳۰ دقیقه صدا زده می‌شود؛ خودش تشخیص می‌دهد ۲۴ ساعت
 * گذشته یا نه (تنظیم autoBackupLastAt).
 */

const BACKUP_DIR = path.join(process.cwd(), 'db', 'backups')
const KEEP_DAYS = 30

export interface AutoBackupInfo {
  at: string
  fileName: string | null
  uploadedToDrive: boolean
  keptCount: number
}

export async function loadAutoBackupInfo(): Promise<AutoBackupInfo | null> {
  const { getSetting } = await import('@/lib/settings')
  return getSetting<AutoBackupInfo>('autoBackupLastInfo')
}

async function pruneOldBackups(): Promise<number> {
  try {
    const names = (await readdir(BACKUP_DIR)).filter((n) => n.startsWith('auto-'))
    if (names.length <= KEEP_DAYS) return names.length
    // نام‌ها تاریخ دارند — مرتب‌سازی نامی همان مرتب‌سازی زمانی است
    const sorted = names.sort()
    const excess = sorted.slice(0, sorted.length - KEEP_DAYS)
    await Promise.all(excess.map((n) => unlink(path.join(BACKUP_DIR, n)).catch(() => {})))
    return names.length - excess.length
  } catch {
    return 0
  }
}

/** اجرای بکاپ اگر ۲۰ ساعت از آخرین بار گذشته باشد */
export async function runAutoBackup(force = false): Promise<AutoBackupInfo | null> {
  const { getSetting, setSetting } = await import('@/lib/settings')
  const last = await getSetting<string>('autoBackupLastAt')
  if (!force && last) {
    const lastAt = new Date(last)
    if (!isNaN(lastAt.getTime()) && Date.now() - lastAt.getTime() < 20 * 3600 * 1000) return null
  }

  try {
    const payload = await buildBackupPayload()
    const json = JSON.stringify(payload, null, 1)

    const day = new Date()
    const stamp = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    const fileName = `auto-${stamp}.json`

    await mkdir(BACKUP_DIR, { recursive: true })
    await writeFile(path.join(BACKUP_DIR, fileName), json, 'utf-8')

    // حذف نسخه‌های قدیمی
    const keptCount = await pruneOldBackups()

    // آپلود روی درایو (اگر وصل است)
    let uploadedToDrive = false
    try {
      const drive = await getDrive()
      if (drive?.refreshToken) {
        await uploadBackup(drive, `daftar-kelas-backup-${fileName}`, json)
        uploadedToDrive = true
      }
    } catch (e) {
      console.error('auto backup drive upload failed', e)
    }

    const info: AutoBackupInfo = {
      at: new Date().toISOString(),
      fileName,
      uploadedToDrive,
      keptCount,
    }
    await setSetting('autoBackupLastAt', new Date().toISOString())
    await setSetting('autoBackupLastInfo', info)
    console.log(`[autobackup] saved ${fileName} (kept=${keptCount}, drive=${uploadedToDrive})`)
    return info
  } catch (e) {
    console.error('auto backup failed', e)
    return null
  }
}

/** آمار پوشهٔ بکاپ برای صفحهٔ وضعیت سیستم */
export async function backupStats(): Promise<{ count: number; totalBytes: number; lastAt: string | null }> {
  try {
    const names = (await readdir(BACKUP_DIR)).filter((n) => n.startsWith('auto-'))
    let totalBytes = 0
    let lastMtime = 0
    for (const n of names) {
      try {
        const s = await stat(path.join(BACKUP_DIR, n))
        totalBytes += s.size
        if (s.mtimeMs > lastMtime) lastMtime = s.mtimeMs
      } catch { /* بی‌اهمیت */ }
    }
    return {
      count: names.length,
      totalBytes,
      lastAt: lastMtime ? new Date(lastMtime).toISOString() : null,
    }
  } catch {
    return { count: 0, totalBytes: 0, lastAt: null }
  }
}
