import { writeFile, readdir, unlink, stat, mkdir, rename } from 'fs/promises'
import path from 'path'
import { buildBackupPayload } from '@/lib/backup-data'
import { getDrive } from '@/lib/settings'
import { uploadBackup } from '@/lib/drive'
import { db, databaseFilePath } from '@/lib/db'
import { tehranParts } from '@/lib/tz'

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
const KEEP_SNAPS = 8

/**
 * دور ۱۰ — اسنپ‌شات کامل sqlite در کنار JSON:
 * VACUUM INTO یک کپیِ سالمِ آنلاین از فایل دیتابیس می‌سازد (حتی وقتی سرور
 * در حال نوشتن است)؛ بازیابیِ خودکار db.ts (چک سلامتِ موقع بوت) از همین
 * اسنپ‌شات‌ها استفاده می‌کند. JSON بکاپ فقط ۱۰ جدول اصلی را دارد؛ اسنپ‌شات
 * همه‌چیز را دارد (پرداخت‌ها، آزمون‌ها، صف تلگرام و…).
 */
async function snapshotSqlite(): Promise<string | null> {
  try {
    const dir = path.dirname(databaseFilePath())
    const backupsDir = path.join(dir, 'backups')
    await mkdir(backupsDir, { recursive: true })
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    // دور ۷۱ — مُهرِ نامِ اسنپ‌شات از دیوارِ تهران (رفتار-حافظ در TZ=تهران؛ ماهِ یک-مبنای tehranParts معادلِ همان «ماهِ +۱ی» نسخهٔ قدیمی است)
    const np = tehranParts(now)
    const name = `snap-${np.y}${pad(np.m)}${pad(np.d)}-${pad(np.h)}${pad(np.min)}.db`
    const target = path.join(backupsDir, name)
    try { await unlink(target) } catch { /* نبود — خوب */ }
    await db.$executeRawUnsafe(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
    // هرس اسنپ‌شات‌های قدیمی
    try {
      const snaps = (await readdir(backupsDir)).filter((n) => /^snap-.*\.db$/.test(n)).sort()
      for (const old of snaps.slice(0, Math.max(0, snaps.length - KEEP_SNAPS))) {
        await unlink(path.join(backupsDir, old)).catch(() => {})
      }
    } catch { /* هرس بهترین‌حالت است */ }
    return name
  } catch (e) {
    console.error('[autobackup] اسنپ‌شات sqlite ناموفق:', e instanceof Error ? e.message : e)
    return null
  }
}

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
  // دور ۳۲ (مرحلهٔ ۱۹ ممیزی) — قفل بین-پروسه‌ای: runAutoBackup از دو مسیر
  // صدا می‌شود (زمان‌بند ۳۰ دقیقه‌ای + /api/data موقع باز شدن پنل). قبلاً
  // دو اجرای هم‌زمان روی یک فایلِ روز writeFile می‌زدند و یکی می‌توانست
  // نسخهٔ نیمهٔ دیگری را بپوشاند. گارد ۲۰-ساعتهٔ autoBackupLastAt فقط «شروعِ»
  // دومی را عقب می‌اندازد؛ اگر اولی هنوز در حال اجراست، دومِی فوراً خارج می‌شود.
  const gLock = globalThis as unknown as { __dkAutoBackupRunning?: boolean }
  if (gLock.__dkAutoBackupRunning) {
    console.warn('[autobackup] اجرای دیگری در جریان است — رد شد')
    return null
  }
  gLock.__dkAutoBackupRunning = true
  try {
    return await runAutoBackupInner(force)
  } finally {
    gLock.__dkAutoBackupRunning = false
  }
}

async function runAutoBackupInner(force: boolean): Promise<AutoBackupInfo | null> {
  const { getSetting, setSetting } = await import('@/lib/settings')
  const last = await getSetting<string>('autoBackupLastAt')
  if (!force && last) {
    const lastAt = new Date(last)
    if (!isNaN(lastAt.getTime()) && Date.now() - lastAt.getTime() < 20 * 3600 * 1000) return null
  }

  // دور ۲۰ — اسنپ‌شات sqlite هر ۶ ساعت (مستقل از JSON): قبلاً اسنپ‌شات فقط
  // همراهِ بکاپِ ۲۰-ساعته می‌آمد و ردیف‌هایِ ساخته‌شده در میانهٔ فاصله هیچ
  // نسخه‌ای نداشتند — ۲۰ پیام زمان‌دار واقعی همین‌طور نابود شد. JSON روزانه
  // می‌ماند؛ اسنپ‌شاتِ کاملِ ۶-ساعته پنجرهٔ از دست‌رفتن داده را کوچک می‌کند.
  const lastSnap = await getSetting<string>('autoSnapshotLastAt')
  const snapFresh = lastSnap && !isNaN(new Date(lastSnap).getTime()) && Date.now() - new Date(lastSnap).getTime() < 6 * 3600 * 1000
  if (force || !snapFresh) {
    const n = await snapshotSqlite()
    if (n) {
      console.log(`[autobackup] snapshot ${n} (کادنس ۶-ساعتهٔ دور ۲۰)`)
      await setSetting('autoSnapshotLastAt', new Date().toISOString()).catch(() => {})
    }
  }

  try {
    const payload = await buildBackupPayload()
    const json = JSON.stringify(payload, null, 1)

    const day = new Date()
    // دور ۷۱ — مُهرِ نامِ بکاپِ JSON از دیوارِ تهران (رفتار-حافظ در TZ=تهران)
    const dp = tehranParts(day)
    const stamp = `${dp.y}-${String(dp.m).padStart(2, '0')}-${String(dp.d).padStart(2, '0')}`
    const fileName = `auto-${stamp}.json`

    await mkdir(BACKUP_DIR, { recursive: true })
    // دور ۳۲ (مرحلهٔ ۱۹ ممیزی) — نوشتن اتمیک: قبلاً writeFile مستقیم روی
    // فایل نهایی بود؛ کرش/قطع برق وسط نوشتن فایلِ روز را نیمه‌کاره می‌گذاشت و
    // restore بعدی روی همان JSON خراب می‌ایستاد. الگوی استاندارد: temp + rename
    // (rename روی یک filesystem اتمیک است — فایل یا کامل قدیمی است یا کامل جدید).
    const finalPath = path.join(BACKUP_DIR, fileName)
    const tmpPath = `${finalPath}.tmp-${Date.now()}`
    await writeFile(tmpPath, json, 'utf-8')
    await rename(tmpPath, finalPath)

    // دور ۱۰ — اسنپ‌شات کامل sqlite (برای بازیابی خودکار خرابی فایل)
    const snapName = await snapshotSqlite()
    if (snapName) console.log(`[autobackup] snapshot ${snapName}`)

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
