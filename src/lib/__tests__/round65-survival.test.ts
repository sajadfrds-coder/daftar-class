/**
 * دور ۶۵ — بستهٔ «بقا و بازیابی» (شاهد ۲۰۲۶-۱۲-۲۴)
 *
 *  حادثهٔ واقعی که این دور قفل می‌کند: بازیافتِ سندباکس فایل db را به نسخه‌ای
 *  برگرداند که فقط دادهٔ نمونه داشت — ربات بی‌توکن، لینک‌های شاگرد/استاد مُرد و
 *  پینگ فقط با فیلدِ configured (دور ۶۴) صادق بود. اسنپ‌شات‌ها هم روزانه بودند
 *  (گیتِ ۲۰ساعتهٔ JSON اسنپ‌شات را هم می‌بلید) و نسخهٔ /tmp نگهبان هم نیامده بود.
 *
 *  قفل‌ها:
 *   ۱) رفتاری — تصمیمِ بازیابی خالص (shouldAutoRestoreDb): هر عاملِ بازدارنده.
 *   ۲) سورس — سیم‌کشیِ بازیابی در ensureSchema + قرنطینهٔ demo-revert + مهرها.
 *   ۳) سورس — اسنپ‌شات ۳۰دقیقه‌ای دو-مکانی (db/backups + /tmp/daftar-backups).
 *   ۴) سورس — پینگ: freshSeed/backup/restoredFrom + reset: مهرِ lastResetAt.
 *   ۵) سورس — فاز ۳: no-store مسیرِ توکن‌دارِ جاافتاده + timeout فراخوان‌های گوگل.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import {
  shouldAutoRestoreDb,
  AUTO_RESTORE_SNAP_MAX_AGE_DAYS,
  AUTO_RESTORE_RESET_GRACE_MS,
  type FreshSeedFacts,
} from '../db'

const root = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')
const dbSrc = read('src/lib/db.ts')
const autobackupSrc = read('src/lib/autobackup.ts')
const pingSrc = read('src/app/api/ping/route.ts')
const resetSrc = read('src/app/api/reset/route.ts')
const aiSrc = read('src/app/api/ai/route.ts')
const driveSrc = read('src/lib/drive.ts')
const studentDriveSrc = read('src/lib/student-drive.ts')
const ytDailySrc = read('src/lib/yt-daily.ts')

const base = (): FreshSeedFacts => ({
  seeded: true,
  hasBackupActivity: false,
  hasTeacherPassword: false,
  hasBotToken: false,
  lastResetAt: null,
  snapAgeDays: 1,
  snapHasRealMarker: true,
})

// ————————— ۱) رفتاری: تصمیمِ بازیابی —————————

test('round65: شاهد بازیافت سندباکس — بذرِ تازه + اسنپ‌شاتِ واقعیِ تازه = بازیابی', () => {
  const d = shouldAutoRestoreDb(base())
  expect(d.restore).toBe(true)
  expect(d.reason).toBe('fresh-seed-after-sandbox-recycle')
})

test('round65: دیتابیسِ دارای نشانهٔ زندگی واقعی هرگز دست نمی‌خورد', () => {
  expect(shouldAutoRestoreDb({ ...base(), hasBotToken: true }).reason).toBe('db-has-real-life')
  expect(shouldAutoRestoreDb({ ...base(), hasTeacherPassword: true }).reason).toBe('db-has-real-life')
  expect(shouldAutoRestoreDb({ ...base(), hasBackupActivity: true }).reason).toBe('db-has-real-life')
  expect(shouldAutoRestoreDb({ ...base(), hasBotToken: true }).restore).toBe(false)
})

test('round65: resetِ عمدیِ اخیر بازگردانده نمی‌شود (پنجرهٔ ۱۴روزه)', () => {
  expect(shouldAutoRestoreDb({ ...base(), lastResetAt: Date.now() - AUTO_RESTORE_RESET_GRACE_MS / 2 }).reason).toBe(
    'recent-intentional-reset'
  )
  // خارج از پنجره → دیتای نمونه می‌تواند میراثِ بازیافت باشد، بازیابی مجاز است
  expect(shouldAutoRestoreDb({ ...base(), lastResetAt: Date.now() - AUTO_RESTORE_RESET_GRACE_MS - 3_600_000 }).restore).toBe(true)
})

test('round65: اسنپ‌شاتِ نبود/کهنه/بی‌نشانهٔ واقعی رد می‌شود', () => {
  expect(shouldAutoRestoreDb({ ...base(), snapAgeDays: null }).reason).toBe('no-snapshot')
  expect(shouldAutoRestoreDb({ ...base(), snapAgeDays: -1 }).reason).toBe('no-snapshot')
  expect(shouldAutoRestoreDb({ ...base(), snapAgeDays: AUTO_RESTORE_SNAP_MAX_AGE_DAYS + 1 }).reason).toBe('snapshot-too-old')
  expect(shouldAutoRestoreDb({ ...base(), snapHasRealMarker: false }).reason).toBe('snapshot-no-real-marker')
  expect(shouldAutoRestoreDb({ ...base(), snapHasRealMarker: false }).restore).toBe(false)
})

test('round65: دیتابیسِ بدون بذرِ نمونه (نصبِ واقعاً تازه) دست نمی‌خورد', () => {
  expect(shouldAutoRestoreDb({ ...base(), seeded: false }).reason).toBe('not-seeded')
})

// ————————— ۲) سورس: سیم‌کشیِ بازیابیِ خودکار —————————

test('round65: db.ts بازیابیِ بذرِ تازه را در ensureSchema سیم‌کشی کرده', () => {
  expect(dbSrc).toContain('await maybeAutoRestoreAfterRecycle()')
  expect(dbSrc).toContain('export async function maybeAutoRestoreAfterRecycle')
  // قرنطینهٔ نسخهٔ برگشته — جدایی از قرنطینهٔ فایلِ خرابِ دور ۱۰
  expect(dbSrc).toContain('demo-revert-')
  expect(dbSrc).toContain('corrupt-')
})

test('round65: مهرهای lastAutoRestoreAt/From ثبت می‌شوند و اطلاع به استاد می‌رود', () => {
  expect(dbSrc).toContain("key: 'lastAutoRestoreAt'")
  expect(dbSrc).toContain("key: 'lastAutoRestoreFrom'")
  expect(dbSrc).toContain('notifyTeacherOfRestore')
  expect(dbSrc).toContain('بازیابی خودکار')
})

test('round65: نشانهٔ واقعیِ اسنپ‌شات — توکن/رمز/بکاپ؛ sentinel «-» استادِ باز حساب نیست', () => {
  expect(dbSrc).toContain('length(passwordHash) > 8')
  expect(dbSrc).toContain('realMarker')
})

// ————————— ۳) سورس: پشتیبانِ ۳۰دقیقه‌ایِ دو-مکانی —————————

test('round65: اسنپ‌شات ۳۰دقیقه‌ای مستقل از گیتِ ۲۰ساعته + آینهٔ /tmp/daftar-backups', () => {
  expect(autobackupSrc).toContain('SNAP_EVERY_MS = 30 * 60_000')
  expect(autobackupSrc).toContain("TMP_MIRROR_DIR = '/tmp/daftar-backups'")
  expect(autobackupSrc).toContain('mirrorSnapshotToTmp')
  expect(autobackupSrc).toContain('export async function runSnapshotJob')
  // اسنپ‌شات دیگر «بعد از» گیتِ ۲۰ساعته نیست — قبل از ردِ زودهنگام می‌آید
  const snapCall = autobackupSrc.indexOf('await runSnapshotJob(force)')
  const gate = autobackupSrc.indexOf('20 * 3600 * 1000')
  expect(snapCall).toBeGreaterThan(-1)
  expect(gate).toBeGreaterThan(-1)
  expect(snapCall).toBeLessThan(gate)
  // هرسِ دو-مکانی: محلی ۱۶، آینهٔ /tmp هشت (هم‌قاموسِ نگهبانِ بیرونی)
  expect(autobackupSrc).toContain('KEEP_SNAPS = 16')
  expect(autobackupSrc).toContain('TMP_KEEP = 8')
})

// ————————— ۴) سورس: پینگِ صادقِ دور ۶۵ + resetِ مهر‌دار —————————

test('round65: پینگ وضعیتِ بقا را می‌دهد — backup/freshSeed/restoredFrom', () => {
  expect(pingSrc).toContain('freshSeed')
  expect(pingSrc).toContain('restoredFrom')
  expect(pingSrc).toContain('collectDbLifeFacts')
  expect(pingSrc).toContain("readdir('/tmp/daftar-backups')")
  expect(pingSrc).toContain('ageMin')
  // قراردادِ نگهبان‌های بیرونی دست‌نخورده می‌ماند
  expect(pingSrc).toContain("bot: { configured")
  expect(pingSrc).toContain('ok: true')
})

test('round65: reset عمدی مهرِ lastResetAt می‌زند تا بازیابیِ خودکارش نخورد', () => {
  expect(resetSrc).toContain("setSetting('lastResetAt'")
})

// ————————— ۵) سورس: فاز ۳ — no-store و timeout —————————

test('round65: حافظهٔ گفتگوی شاگرد در /api/ai (توکن در URL) no-store می‌گیرد', () => {
  // کلاسِ حفرهٔ دور ۴۲/۴۳ — این مسیر جا مانده بود
  expect(aiSrc).toContain("url.searchParams.get('s')")
  const branch = aiSrc.slice(aiSrc.indexOf("url.searchParams.get('s')"), aiSrc.indexOf('teacherContext(request)'))
  expect(branch).toContain("'cache-control': 'no-store'")
})

test('round65: فراخوان‌های OAuth گوگل سقفِ زمانی دارند (راه‌اندازی‌شده با AbortSignal.timeout)', () => {
  expect(driveSrc).toContain('AbortSignal.timeout(15_000)')
  expect(studentDriveSrc).toContain('AbortSignal.timeout(15_000)')
  expect(studentDriveSrc).toContain('AbortSignal.timeout(10_000)')
  expect(ytDailySrc).toContain('AbortSignal.timeout(15_000)')
})

// ————————— ۶) پارادوکسِ رلهٔ خودی + اسنپ‌شاتِ بی‌گیت —————————

test('round65: پارادوکسِ رلهٔ خودی — مقصدِ رله اگر خودِ ما باشد رهبری پس گرفته می‌شود', () => {
  const haSrc = read('src/lib/telegram-ha.ts')
  // شاهد: autoSnapshotLastAt از ۱۴۰۵/۰۹/۲۵ (۲۰۲۶-۱۲-۱۶) یخ زده — نگهبانِ
  // ۳۰دقیقه‌ای نمونهٔ اصلی برای همیشه به «خودش» ارجاع می‌داد
  expect(haSrc).toContain('پارادوکسِ رلهٔ خودی')
  expect(haSrc).toContain('relayTargetIsSelf')
  expect(haSrc).toContain('instanceFingerprint')
  expect(haSrc).toContain('if (await relayTargetIsSelf()) return true')
})

test('round65: پینگ اثر انگشتِ iid می‌دهد تا نمونهٔ دیگر خودی را بشناسد', () => {
  expect(pingSrc).toContain('iid')
  expect(pingSrc).toContain("getSetting<string>('instanceId')")
  expect(pingSrc).toContain('sha256')
})

test('round65: اسنپ‌شات در شاغل‌های سریعِ بی‌گیت تیک می‌خورد — نه فقط در نگهبانِ ۳۰دقیقه‌ایِ گیت‌شده', () => {
  const schedSrc = read('src/lib/scheduler.ts')
  expect(schedSrc).toContain("import('./autobackup').then(({ runSnapshotJob }) => runSnapshotJob())")
  // هر دو: تیکِ ۵دقیقه‌ای + شاتِ اولیهٔ ۶۰ثانیه‌ای بعد از بوت
  const first = schedSrc.indexOf("runSnapshotJob()", schedSrc.indexOf('setInterval('))
  expect(first).toBeGreaterThan(-1)
})
