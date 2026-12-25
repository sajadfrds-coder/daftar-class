import { writeFile, readdir, unlink, stat, mkdir, rename, copyFile } from 'fs/promises'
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
 *
 * دور ۶۵ — اسنپ‌شاتِ ۳۰دقیقه‌ایِ دو-مکانی: پیش از این، اسنپ‌شات sqlite فقط
 * با گیتِ ۲۰ساعتهٔ JSON می‌آمد (یعنی عملاً روزی یک بار) و با بازیافتِ سندباکس
 * تا یک روز داده بدون نسخه می‌ماند — شاهد ۲۰۲۶-۱۲-۲۴: کل توکن/شاگردها تا
 * آخرین اسنپ‌شاتِ موجود برگشت. حالا runSnapshotJob هر ۳۰ دقیقه، مستقل از آن
 * گیت، دو نسخه می‌سازد: db/backups/ (محلی) + آینه در /tmp/daftar-backups
 * (مکانِ شناخته‌شدهٔ نگهبان‌های بیرونی — دو مکان، دو سرنوشت در بازیافت‌ها).
 */

// دور ۶۶ — BACKUP_DIR دنبال مسیرِ واقعیِ دیتابیس می‌رود، نه cwd: شاهد ۲۰۲۶-۱۲-۲۳ —
// استقرارِ استندالون با cwd=.next/standalone باعث شد JSON-های auto-*.json داخل
// بیلدآرتیفکت (.next/standalone/db/backups) بنشینند و هر rebuild پاکشان کند؛
// نسخهٔ auto-2026-12-23.json همان روز عملاً زائل شد. حالا هم‌قاموسِ snapshotSqlite:
// پوشهٔ backups کنار فایلِ دیتابیس.
const BACKUP_DIR = path.join(path.dirname(databaseFilePath()), 'backups')
const KEEP_DAYS = 30
const KEEP_SNAPS = 16
const SNAP_EVERY_MS = 30 * 60_000
const SNAP_SLACK_MS = 120_000
const TMP_MIRROR_DIR = '/tmp/daftar-backups'
const TMP_KEEP = 8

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

/** دور ۶۵ — آینهٔ اسنپ‌شات تازه در /tmp/daftar-backups (مکانِ نگهبان‌های بیرونی) */
async function mirrorSnapshotToTmp(): Promise<void> {
  try {
    const dir = path.join(path.dirname(databaseFilePath()), 'backups')
    const names = (await readdir(dir)).filter((n) => /^snap-.*\.db$/.test(n)).sort()
    if (!names.length) return
    const newest = names[names.length - 1]
    await mkdir(TMP_MIRROR_DIR, { recursive: true })
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    // دور ۷۱ — مُهرِ نامِ آینهٔ /tmp هم از دیوارِ تهران (هم‌قاموسِ snapshotSqlite؛
    // رفتار-حافظ در TZ=تهران) — گیتِ منبعِ «شش فایل» دیگر اجزای محلی نمی‌بیند.
    const np = tehranParts(now)
    const mirrorName = `custom-${np.y}${pad(np.m)}${pad(np.d)}-${pad(np.h)}${pad(np.min)}.db`
    await copyFile(path.join(dir, newest), path.join(TMP_MIRROR_DIR, mirrorName)).catch(() => {})
    // هرسِ آینه‌های قدیمی — هم‌قاموسِ نگهبانِ بیرونی (۸ نسخه)
    const mirrors = (await readdir(TMP_MIRROR_DIR)).filter((n) => /^custom-.*\.db$/.test(n)).sort()
    for (const old of mirrors.slice(0, Math.max(0, mirrors.length - TMP_KEEP))) {
      await unlink(path.join(TMP_MIRROR_DIR, old)).catch(() => {})
    }
  } catch { /* آینه اختیاری است — بی‌صدا */ }
}

/**
 * دور ۶۵ — کارِ اسنپ‌شاتِ ۳۰دقیقه‌ای (مستقل از گیتِ ۲۰ساعتهٔ JSON):
 * VACUUM INTO محلی + آینهٔ /tmp + مهرِ autoSnapshotLastAt. از زمان‌بند و از
 * خودِ runAutoBackup صدا می‌شود؛ force برای بکاپِ دستی است.
 */
export async function runSnapshotJob(force = false): Promise<string | null> {
  const { getSetting, setSetting } = await import('@/lib/settings')
  try {
    const last = await getSetting<string>('autoSnapshotLastAt')
    if (!force && last) {
      const at = new Date(last)
      if (!isNaN(at.getTime()) && Date.now() - at.getTime() < SNAP_EVERY_MS - SNAP_SLACK_MS) return null
    }
  } catch { /* تنظیمات نیست — ادامه */ }
  const name = await snapshotSqlite()
  if (!name) return null
  await mirrorSnapshotToTmp().catch(() => {})
  await setSetting('autoSnapshotLastAt', new Date().toISOString()).catch(() => {})
  console.log(`[autobackup] snapshot ${name} + آینهٔ /tmp (کادنس ۳۰دقیقه‌ایِ دور ۶۵)`)
  return name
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
  // دور ۶۵ — اسنپ‌شاتِ ۳۰دقیقه‌ای اول و مستقل از گیتِ ۲۰ساعته: قبلاً این
  // بلوک «بعد از» گیت بود و با ردِ زودهنگامِ آن، اسنپ‌شات هم عملاً روزی یک بار
  // می‌آمد — پنجرهٔ بی‌نسخهٔ داده در بازیافت‌ها تا یک روز بود. حالا هر تیکِ
  // زمان‌بند، اسنپ‌شاتِ تازه می‌سازد (اگر ۳۰ دقیقه از قبلی گذشته باشد).
  await runSnapshotJob(force).catch(() => null)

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
