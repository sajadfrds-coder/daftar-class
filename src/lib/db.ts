import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

/**
 * مسیر دیتابیس را در لحظهٔ اجرا پیدا می‌کند تا برنامه در هر محیطی بالا بیاید:
 *
 * ۱. اگر DATABASE_URL ست شده باشد و فایلش واقعاً وجود داشته باشد → همان.
 * ۲. اگر فایلِ env وجود نداشته باشد (مثلاً آدرس مطلقِ محیط توسعهٔ قبلی)،
 *    دنبال `db/custom.db` در پوشهٔ جاری و یک پوشه بالاتر می‌گردیم
 *    (نسخهٔ استندالون برنامه با دیتابیس کنارش بسته‌بندی می‌شود).
 * ۳. اگر هیچ‌جا نبود، پوشهٔ db کنار برنامه ساخته می‌شود و دیتابیس آنجا ساخته خواهد شد.
 *
 * دلیل: آدرس مطلق مثل `file:/home/z/.../custom.db` فقط داخل محیط توسعه معتبر است؛
 * در نسخهٔ منتشرشده (publish) چنین مسیری وجود ندارد و بدون این منطق،
 * هر درخواست دیتابیس با خطا شکست می‌خورد.
 */
function resolveDatabaseUrl(): string {
  const envUrl = process.env.DATABASE_URL
  if (envUrl) {
    const file = envUrl.replace(/^file:/, '')
    if (fs.existsSync(file)) return envUrl
    // دور ۲۱ — مسیرِ env نامعتبر است؛ در نسخهٔ استندالونِ منتشرشده این حالت عادی
    // است (آدرس مطلقِ محیط توسعه) پس به کاندیداهای کنار بسته برمی‌گردیم — با هشدار.
    console.warn(`[db] DATABASE_URL پیدا نشد (${file}) — جست‌وجوی دیتابیس کنار بسته…`)
  }

  const candidates = [
    path.join(process.cwd(), 'db', 'custom.db'),
    path.join(process.cwd(), '..', 'db', 'custom.db'),
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return 'file:' + c
  }

  const fallback = path.join(process.cwd(), 'db', 'custom.db')
  try {
    fs.mkdirSync(path.dirname(fallback), { recursive: true })
  } catch {
    /* دیتابیس ممکن است پیش‌تر توسط پرایما ساخته شود */
  }
  return 'file:' + fallback
}

process.env.DATABASE_URL = resolveDatabaseUrl()

/** مسیر فایل دیتابیسِ در حال استفاده (برای اسنپ‌شات/بازیابی خودکار — دور ۱۰) */
export function databaseFilePath(): string {
  return String(process.env.DATABASE_URL || '').replace(/^file:/, '')
}

/** تازه‌ترین اسنپ‌شات VACUUM INTO در پوشهٔ backups کنار دیتابیس */
function latestSnapshot(): string | null {
  try {
    const dir = path.join(path.dirname(databaseFilePath()), 'backups')
    if (!fs.existsSync(dir)) return null
    const snaps = fs.readdirSync(dir).filter((n) => /^snap-.*\\.db$/.test(n)).sort()
    return snaps.length ? path.join(dir, snaps[snaps.length - 1]) : null
  } catch {
    return null
  }
}

/**
 * دور ۳۲ (مرحلهٔ ۱۹ ممیزی) — سلامت اسنپ‌شات پیش از restore.
 * قبلاً اسنپ‌شاتِ خودشِ خراب (کرش وسط VACUUM INTO / کپی ناقص روی دیسک)
 * بی‌هیچ چکی روی دیتابیس زنده کپی می‌شد: «بازیابی» = جایگزینی یک فایل خراب
 * با فایلِ خرابِ دیگر. یک PrismaClient جدا با datasource به فایل اسنپ‌شات
 * (بدون لمس DB زنده) یک quick_check سبک می‌زند؛ فقط «ok» پذیرفته می‌شود.
 *
 * دور ۶۵ — همان پروب، «نشانهٔ واقعی» را هم می‌خواند: توکن ربات، رمزِ واقعی
 * استاد یا ردیف‌های بکاپ. دیتابیسِ بذریِ نمونه هیچ‌کدام را ندارد؛ همین
 * نشانه‌ها مرزِ «دیتای واقعی» و «بذرِ تازه» برای بازیابیِ خودکارِ دور ۶۵‌اند.
 */
async function snapshotProbe(snapPath: string): Promise<{ healthy: boolean; realMarker: boolean }> {
  const { PrismaClient } = (await import('@prisma/client')) as typeof import('@prisma/client')
  let probe: InstanceType<typeof PrismaClient> | null = null
  try {
    probe = new PrismaClient({
      datasources: { db: { url: `file:${snapPath}?connection_limit=1&socket_timeout=5000` } },
    })
    const res = (await probe.$queryRawUnsafe('PRAGMA quick_check(1)')) as { quick_check?: string }[]
    const verdict = Array.isArray(res) ? String(res[0]?.quick_check ?? '') : ''
    if (verdict !== 'ok') {
      console.error(`[db] اسنپ‌شات ${path.basename(snapPath)} سالم نیست («${verdict}») — رد شد`)
      return { healthy: false, realMarker: false }
    }
    let realMarker = false
    try {
      const keys = (await probe.$queryRawUnsafe('SELECT key FROM Setting')) as { key: string }[]
      const set = new Set(keys.map((r) => String(r.key)))
      if (
        set.has('autoSnapshotLastAt') ||
        set.has('autoBackupLastAt') ||
        set.has('autoBackupLastInfo') ||
        set.has('lastAutoRestoreAt')
      ) {
        realMarker = true
      }
      const tgRow = (await probe.$queryRawUnsafe("SELECT value FROM Setting WHERE key='telegram'")) as { value?: string }[]
      try {
        const t = JSON.parse(String(tgRow[0]?.value ?? '{}')) as { botToken?: unknown }
        if (t && typeof t.botToken === 'string' && t.botToken.length > 0) realMarker = true
      } catch { /* بدون توکن — بی‌اهمیت */ }
      // «-» یعنی استادِ بازِ بی‌رمز (sentinel) — رمزِ واقعی هشِ بلند است
      const pw = (await probe.$queryRawUnsafe(
        "SELECT COUNT(*) AS n FROM Teacher WHERE passwordHash IS NOT NULL AND length(passwordHash) > 8"
      )) as { n?: number }[]
      if (Number(pw[0]?.n ?? 0) > 0) realMarker = true
    } catch { /* اسکیمای ناقص — بدون نشانه */ }
    return { healthy: true, realMarker }
  } catch (e) {
    console.error('[db] کوییک‌چک اسنپ‌شات ناموفق:', e instanceof Error ? e.message : e)
    return { healthy: false, realMarker: false }
  } finally {
    if (probe) await probe.$disconnect().catch(() => {})
  }
}

async function snapshotHealthy(snapPath: string): Promise<boolean> {
  return (await snapshotProbe(snapPath)).healthy
}

// ————— دور ۶۵ — بقا: دیتابیسِ برگشته به «بذرِ نمونه» بعد از بازیافتِ سندباکس —————
// شاهد ۲۰۲۶-۱۲-۲۴: بازیافتِ سندباکس فایل db را به نسخه‌ای برگرداند که فقط دادهٔ
// نمونه داشت؛ ربات بی‌توکن ماند، لینک‌های شاگرد/استاد مُرد و چیزی جز فیلد
// configured (دور ۶۴) آن را نشان نمی‌داد. این مسیر همان الگوی بازیابیِ «فایل
// خراب» (دور ۱۰) را برای حالتِ «بذرِ تازه» باز می‌کند: اگر دیتابیسِ زنده هیچ
// نشانهٔ زندگی واقعی ندارد ولی اسنپ‌شاتِ تازه‌ای با نشانهٔ واقعی موجود است،
// اسنپ‌شات جای دیتابیس می‌نشیند تا سرویس خودش را ترمیم کند.

export const AUTO_RESTORE_SNAP_MAX_AGE_DAYS = 21
export const AUTO_RESTORE_RESET_GRACE_MS = 14 * 24 * 3600 * 1000

export interface DbLifeFacts {
  seeded: boolean
  hasBackupActivity: boolean
  hasTeacherPassword: boolean
  hasBotToken: boolean
  lastResetAt: number | null
}

export interface FreshSeedFacts extends DbLifeFacts {
  snapAgeDays: number | null
  snapHasRealMarker: boolean
}

/** تصمیمِ خالصِ بازیابی — تست‌پذیر و بدون I/O */
export function shouldAutoRestoreDb(f: FreshSeedFacts): { restore: boolean; reason: string } {
  if (!f.seeded) return { restore: false, reason: 'not-seeded' }
  if (f.hasBotToken || f.hasTeacherPassword || f.hasBackupActivity)
    return { restore: false, reason: 'db-has-real-life' }
  // resetِ عمدی (wipe) اخیراً انجام شده — «دیتای نداشتن» خواستهٔ استاد است
  if (f.lastResetAt !== null && Date.now() - f.lastResetAt < AUTO_RESTORE_RESET_GRACE_MS)
    return { restore: false, reason: 'recent-intentional-reset' }
  if (f.snapAgeDays === null || f.snapAgeDays < 0) return { restore: false, reason: 'no-snapshot' }
  if (f.snapAgeDays > AUTO_RESTORE_SNAP_MAX_AGE_DAYS) return { restore: false, reason: 'snapshot-too-old' }
  if (!f.snapHasRealMarker) return { restore: false, reason: 'snapshot-no-real-marker' }
  return { restore: true, reason: 'fresh-seed-after-sandbox-recycle' }
}

/** نشانه‌های «زندگی واقعی» در دیتابیسِ زنده — با کلاینتِ دورانداخت (پروب):
 * کلاینتِ مشترک db صفحه‌های فایلِ قبلی را در کش دارد؛ اگر فایل عوض شود،
 * خواندنِ از همان اتصال دادهٔ کهنه می‌دهد (شاهدِ آزمونِ دودِ دور ۶۵). پینگ که
 * فایلی عوض نمی‌کند کلاینتِ مشترک را می‌دهد تا اتصالِ تازه نسازیم. */
export async function collectDbLifeFacts(client?: PrismaClient): Promise<DbLifeFacts> {
  const out: DbLifeFacts = {
    seeded: false,
    hasBackupActivity: false,
    hasTeacherPassword: false,
    hasBotToken: false,
    lastResetAt: null,
  }
  let probe: PrismaClient | null = null
  if (!client) {
    probe = new PrismaClient({ datasources: { db: { url: `file:${databaseFilePath()}?connection_limit=1` } } })
  }
  const c = client ?? (probe as PrismaClient)
  try {
    const keys = (await c.$queryRawUnsafe('SELECT key FROM Setting')) as { key: string }[]
    const set = new Set(keys.map((r) => String(r.key)))
    out.seeded = set.has('seeded')
    out.hasBackupActivity =
      set.has('autoSnapshotLastAt') || set.has('autoBackupLastAt') || set.has('autoBackupLastInfo')
    const tgRow = (await c.$queryRawUnsafe("SELECT value FROM Setting WHERE key='telegram'")) as { value?: string }[]
    try {
      const t = JSON.parse(String(tgRow[0]?.value ?? '{}')) as { botToken?: unknown }
      out.hasBotToken = Boolean(t && typeof t.botToken === 'string' && t.botToken.length > 0)
    } catch { /* تلگرامِ خراب = توکن نیست */ }
    const pw = (await c.$queryRawUnsafe(
      "SELECT COUNT(*) AS n FROM Teacher WHERE passwordHash IS NOT NULL AND length(passwordHash) > 8"
    )) as { n?: number }[]
    out.hasTeacherPassword = Number(pw[0]?.n ?? 0) > 0
    const resetRow = (await c.$queryRawUnsafe("SELECT value FROM Setting WHERE key='lastResetAt'")) as { value?: string }[]
    const at = resetRow[0]?.value ? Date.parse(String(resetRow[0].value)) : NaN
    if (!isNaN(at)) out.lastResetAt = at
  } catch { /* جدول/اسکیما نبود — بذرِ واقعی هم نیست */ } finally {
    if (probe) await probe.$disconnect().catch(() => {})
  }
  return out
}

/** سنِ فایل بر حسب روز (برای مهلتِ بازیابیِ دور ۶۵) */
function fileAgeDays(p: string): number | null {
  try {
    return (Date.now() - fs.statSync(p).mtimeMs) / 86_400_000
  } catch {
    return null
  }
}

/** جای‌گذاریِ اسنپ‌شات روی دیتابیس زنده — قرنطینهٔ نسخهٔ قبلی + پاک‌کردن WAL/SHM */
async function applySnapshotFile(snap: string, dbFile: string, quarantineSuffix: string): Promise<boolean> {
  try {
    fs.copyFileSync(dbFile, `${dbFile}.${quarantineSuffix}`)
  } catch { /* فایل شاید باز/قفل است — بی‌اهمیت */ }
  try {
    // WAL/SHM قدیمی باید قبل از جایگزینی پاک شوند وگرنه روی فایل تازه replay می‌شوند
    for (const side of ['-wal', '-shm']) {
      try { fs.unlinkSync(dbFile + side) } catch { /* نبود — خوب */ }
    }
    fs.copyFileSync(snap, dbFile)
    return true
  } catch (e) {
    console.error('[db] بازیابی از اسنپ‌شات شکست خورد:', e)
    return false
  }
}

/** اطلاعِ بازیابی به گفتگوی استاد — با تأخیرِ بوت، fail-soft و بی‌صدا */
function notifyTeacherOfRestore(snapName: string): void {
  const t = setTimeout(() => {
    void (async () => {
      try {
        const { getTelegram, sendTelegramMessage } = await import('./telegram')
        const tg = await getTelegram()
        if (!tg?.botToken || !tg?.teacherChatId) return
        await sendTelegramMessage(
          tg.teacherChatId,
          `♻️ بازیابی خودکار: دیتابیس پس از بازیافتِ سندباکس از پشتیبان «${snapName}» ترمیم شد. اگر داده‌ای بعد از همین پشتیبان ثبت شده بود، از پنل بررسی/ثبتِ مجدد کن.`
        )
      } catch { /* بی‌صدا — بوت ادامه می‌دهد */ }
    })()
  }, 15_000)
  t.unref?.()
}

/** دور ۶۵ — آیا سندباکس برگشته و دیتابیسْ بذرِ تازه شده؟ اسنپ‌شات واقعی جایگزین کن
 * (تک‌پرواز: فراخوانی هم‌زمان دوم به همان محاسبهٔ در جریان می‌پیوندد — آزمونِ
 * دود همین دور نشان داد دو فراخوانِ هم‌زمان دو بار فایل را عوض می‌کنند) */
export async function maybeAutoRestoreAfterRecycle(): Promise<{ restored: boolean; from?: string; reason?: string }> {
  const g = globalThis as unknown as { __dkAutoRestoreOnce?: Promise<{ restored: boolean; from?: string; reason?: string }> }
  if (!g.__dkAutoRestoreOnce) g.__dkAutoRestoreOnce = maybeAutoRestoreAfterRecycleInner()
  return g.__dkAutoRestoreOnce
}

async function maybeAutoRestoreAfterRecycleInner(): Promise<{ restored: boolean; from?: string; reason?: string }> {
  try {
    // خواندن با کلاینتِ دورانداخت — کلاینتِ مشترک ممکن است صفحه‌های فایلِ قبلی را
    // در کش داشته باشد و دادهٔ کهنه ببیند (شاهدِ آزمونِ دودِ همین دور).
    const life = await collectDbLifeFacts()
    const snap = latestSnapshot()
    const facts: FreshSeedFacts = { ...life, snapAgeDays: null, snapHasRealMarker: false }
    if (snap) {
      facts.snapAgeDays = fileAgeDays(snap)
      if (facts.snapAgeDays !== null && facts.snapAgeDays <= AUTO_RESTORE_SNAP_MAX_AGE_DAYS) {
        facts.snapHasRealMarker = (await snapshotProbe(snap)).realMarker
      }
    }
    const decision = shouldAutoRestoreDb(facts)
    if (!decision.restore || !snap) return { restored: false, reason: decision.restore ? 'no-snapshot' : decision.reason }
    const dbFile = databaseFilePath()
    const ok = await applySnapshotFile(snap, dbFile, `demo-revert-${Date.now()}`)
    if (!ok) return { restored: false, reason: 'apply-failed' }
    console.warn(
      `[db] دور ۶۵ — شاهدِ بازیافت سندباکس: دیتابیسِ بی‌نشانهٔ واقعی با اسنپ‌شات جایگزین شد: ${path.basename(snap)}`
    )
    const snapName = path.basename(snap)
    // مهرها با کلاینتِ دورانداخت روی «فایلِ تازه» — و عمداً بدونِ قطعِ اتصالِ
    // مشترک: این مسیر «قبل از» اولین کوئریِ مشترک اجرا می‌شود و $disconnect روی
    // موتورِ هنوز-وصل-نشده در Prisma ۶ موتور را خراب می‌کند (Engine is not yet
    // connected) — کوئریِ بعدی ensureSchema به همین فایلِ تازه وصل می‌شود.
    let marker: PrismaClient | null = null
    try {
      marker = new PrismaClient({ datasources: { db: { url: `file:${dbFile}?connection_limit=1` } } })
      const iso = new Date().toISOString()
      await marker.setting.upsert({
        where: { key: 'lastAutoRestoreAt' },
        create: { key: 'lastAutoRestoreAt', value: iso },
        update: { value: iso },
      })
      await marker.setting.upsert({
        where: { key: 'lastAutoRestoreFrom' },
        create: { key: 'lastAutoRestoreFrom', value: snapName },
        update: { value: snapName },
      })
    } catch { /* ثبتِ ماژول نشد — بی‌اهمیت */ } finally {
      if (marker) await marker.$disconnect().catch(() => {})
    }
    notifyTeacherOfRestore(snapName)
    return { restored: true, from: snapName, reason: decision.reason }
  } catch (e) {
    console.error('[db] دور ۶۵ — بررسیِ بازیابیِ خودکار شکست خورد (fail-soft):', e instanceof Error ? e.message : e)
    return { restored: false, reason: 'error' }
  }
}

/**
 * دور ۱۰ — بازیابی خودکار از اسنپ‌شات وقتی فایل دیتابیس خراب است.
 * بازیافت سندباکس (ری‌استارت کانتینر وسطِ checkpoint) فایل را خراب کرد؛ سرور
 * «بالای» می‌آمد ولی همهٔ کوئری‌ها ۱۷ ساعت fail می‌شدند و مانیتورینگ سبز بود.
 * فایل خراب کنار گذاشته می‌شود (برای بررسی بعدی) و اسنپ‌شات تازه جایگزینش می‌شود.
 */
async function restoreFromSnapshot(): Promise<boolean> {
  const snap = latestSnapshot()
  const dbFile = databaseFilePath()
  if (!snap) {
    console.error('[db] هیچ اسنپ‌شاتی برای بازیابی نیست — دیتابیس تازه ساخته خواهد شد')
    return false
  }
  // دور ۳۲ — اسنپ‌شاتِ ناسالم جایگزین نمی‌شود (شرح در snapshotProbe)
  if (!(await snapshotHealthy(snap))) return false
  const ok = await applySnapshotFile(snap, dbFile, `corrupt-${Date.now()}`)
  if (ok) console.error(`[db] بازیابی شد از اسنپ‌شات: ${path.basename(snap)}`)
  return ok
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // لاگ کوئری فقط در توسعه؛ در نسخهٔ منتشرشده فقط خطاها
    log: process.env.NODE_ENV === 'production' ? ['error'] : ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

/**
 * مهاجرت سبک و خودکار — برای دیتابیس‌های قدیمی (مثل نسخهٔ منتشرشدهٔ قبلی)
 * ستون‌ها/جدول‌های جدید را idempotent اضافه می‌کند تا کد جدید روی دادهٔ قدیمی هم کار کند.
 * هر عبارت در try جدا اجرا می‌شود؛ خطای «ستون/جدول موجود» نادیده گرفته می‌شود.
 */
const DDL: string[] = [
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`driveFolderId\\` TEXT`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`pairId\\` TEXT`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`parentAlertedAt\\` DATETIME`,
  `CREATE INDEX IF NOT EXISTS \\`Task_pairId\\` ON \\`Task\\` (\\`pairId\\`)`,
  // ——— ربات تلگرام نسخهٔ ۴ ———
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`birthday\\` TEXT`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`xp\\` INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`recordPracticeMin\\` INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`badges\\` TEXT`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`silencioUntil\\` DATETIME`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`timerStartedAt\\` DATETIME`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`extReqAt\\` DATETIME`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`extReqDays\\` INTEGER`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`extReqNote\\` TEXT`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`extStatus\\` TEXT`,
  `CREATE TABLE IF NOT EXISTS \\`BotEvent\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`kind\\` TEXT NOT NULL,
    \\`chatId\\` TEXT,
    \\`studentId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`detail\\` TEXT,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`BotEvent_kind_at_idx\\` ON \\`BotEvent\\` (\\`kind\\`, \\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`BotEvent_at_idx\\` ON \\`BotEvent\\` (\\`at\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`BotOutbox\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`chatId\\` TEXT NOT NULL,
    \\`kind\\` TEXT NOT NULL DEFAULT 'text',
    \\`html\\` TEXT,
    \\`filePath\\` TEXT,
    \\`caption\\` TEXT,
    \\`fileName\\` TEXT,
    \\`attempts\\` INTEGER NOT NULL DEFAULT 0,
    \\`nextTryAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`lastError\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`sentAt\\` DATETIME,
    \\`dead\\` BOOLEAN NOT NULL DEFAULT false,
    \\`deadAt\\` DATETIME,
    \\`replyToTgId\\` BIGINT,
    \\`chatMsgId\\` TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS \\`BotOutbox_nextTryAt_idx\\` ON \\`BotOutbox\\` (\\`nextTryAt\\`)`,
  // ————— دور ۳۹: جداول کامیت فوق‌سنگین که در DDL جا ماندند —————
  // همان الگوی SyncTomb دور ۳ / ChatMessage دور ۳۶: مدل به schema اضافه شد ولی
  // این DDL خودکار را یادش رفت؛ روی نمونه‌های بدون db push جدول هرگز ساخته
  // نمی‌شود → sendCourseSurvey بی‌صدا fail و «پاسخ به نظرسنجی پایان دوره»
  // (قابلیت همین کامیت) با prisma:error «CourseSurvey does not exist» می‌میرد.
  `CREATE TABLE IF NOT EXISTS \\`CourseSurvey\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`context\\` TEXT NOT NULL DEFAULT 'group',
    \\`refId\\` TEXT,
    \\`refTitle\\` TEXT,
    \\`rating\\` INTEGER,
    \\`comment\\` TEXT,
    \\`answeredAt\\` DATETIME,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME,
    CONSTRAINT \\`CourseSurvey_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`CourseSurvey_studentId_refId_key\\` ON \\`CourseSurvey\\` (\\`studentId\\`, \\`refId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`CourseSurvey_studentId_idx\\` ON \\`CourseSurvey\\` (\\`studentId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`CourseSurvey_answeredAt_idx\\` ON \\`CourseSurvey\\` (\\`answeredAt\\`)`,
  // PushSubscription — Web Push ماتریس اطلاع‌رسانی (قابلیت همین کامیت):
  // بدون جدول، subscribe پنل ۵۰۰ می‌دهد و push اعلان‌ها برای همیشه خاموش است.
  `CREATE TABLE IF NOT EXISTS \\`PushSubscription\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`endpoint\\` TEXT NOT NULL,
    \\`p256dh\\` TEXT NOT NULL,
    \\`auth\\` TEXT NOT NULL,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`PushSubscription_endpoint_key\\` ON \\`PushSubscription\\` (\\`endpoint\\`)`,
  // SubmissionHistory — تاریخچهٔ تحویل مجدد: بدون جدول، درج تاریخچه بعد از هر
  // ارسال مجدد بی‌صدا fail و payload سینک (که subHistory را می‌فرستد) خطا می‌خورد
  `CREATE TABLE IF NOT EXISTS \\`SubmissionHistory\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`taskId\\` TEXT NOT NULL,
    \\`attemptNo\\` INTEGER NOT NULL DEFAULT 1,
    \\`note\\` TEXT,
    \\`fileName\\` TEXT,
    \\`filePath\\` TEXT,
    \\`driveLink\\` TEXT,
    \\`audioName\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`SubmissionHistory_taskId_fkey\\` FOREIGN KEY (\\`taskId\\`) REFERENCES \\`Task\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`SubmissionHistory_taskId_idx\\` ON \\`SubmissionHistory\\` (\\`taskId\\`)`,
  `ALTER TABLE \\`BotOutbox\\` ADD COLUMN \\`dead\\` BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE \\`BotOutbox\\` ADD COLUMN \\`deadAt\\` DATETIME`,
  `ALTER TABLE \\`BotOutbox\\` ADD COLUMN \\`chatMsgId\\` TEXT`,
  `CREATE TABLE IF NOT EXISTS \\`BotUsage\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`day\\` TEXT NOT NULL,
    \\`apiCalls\\` INTEGER NOT NULL DEFAULT 0,
    \\`sent\\` INTEGER NOT NULL DEFAULT 0,
    \\`failed\\` INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`BotUsage_day_key\\` ON \\`BotUsage\\` (\\`day\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`StudentNote\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`text\\` TEXT NOT NULL,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`StudentNote_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`StudentNote_studentId_idx\\` ON \\`StudentNote\\` (\\`studentId\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`ScheduledMessage\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`subject\\` TEXT,
    \\`text\\` TEXT NOT NULL,
    \\`at\\` DATETIME NOT NULL,
    \\`target\\` TEXT NOT NULL DEFAULT 'all',
    \\`studentId\\` TEXT,
    \\`level\\` TEXT,
    \\`sentAt\\` DATETIME,
    \\`sentCount\\` INTEGER NOT NULL DEFAULT 0,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`ScheduledMessage_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`ScheduledMessage_at_idx\\` ON \\`ScheduledMessage\\` (\\`at\\`)`,
  // برای کوئری رتبه‌بندی ماهانه و گزارش‌ها — روی دیتابیس‌های قدیمی هم idempotent ساخته می‌شود
  `CREATE INDEX IF NOT EXISTS \\`Submission_submittedAt_idx\\` ON \\`Submission\\` (\\`submittedAt\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`SessionFeedback\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`sessionId\\` TEXT NOT NULL,
    \\`rating\\` INTEGER NOT NULL,
    \\`comment\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`SessionFeedback_sessionId_fkey\\` FOREIGN KEY (\\`sessionId\\`) REFERENCES \\`Session\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`SessionFeedback_sessionId_key\\` ON \\`SessionFeedback\\` (\\`sessionId\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Resource\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`title\\` TEXT NOT NULL,
    \\`description\\` TEXT,
    \\`tags\\` TEXT,
    \\`fileName\\` TEXT NOT NULL,
    \\`filePath\\` TEXT NOT NULL,
    \\`sizeBytes\\` INTEGER NOT NULL DEFAULT 0,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`Resource_title\\` ON \\`Resource\\` (\\`title\\`)`,
  // ————— نسخهٔ ۵: فازهای ۰ تا ۴ (سازمان، مالی، آزمون، AI، تجاری) —————
  `ALTER TABLE \\`Teacher\\` ADD COLUMN \\`role\\` TEXT NOT NULL DEFAULT 'owner'`,
  `ALTER TABLE \\`Teacher\\` ADD COLUMN \\`orgId\\` TEXT`,
  // دور ۲۰ — مُهر LWW استادها؛ SQLite به ADD COLUMN با DEFAULT غیر-ثابت گیر می‌دهد
  // پس ستون نال‌پذیر اضافه و بلافاصله با createdAt بک‌فیل می‌شود
  `ALTER TABLE \\`Teacher\\` ADD COLUMN \\`updatedAt\\` DATETIME`,
  // دور ۲۲ — نسخهٔ نشست استاد (ابطال کوکی با تغییر رمز)
  `ALTER TABLE \\`Teacher\\` ADD COLUMN \\`sessionVersion\\` INTEGER NOT NULL DEFAULT 0`,
  `UPDATE \\`Teacher\\` SET \\`updatedAt\\` = \\`createdAt\\` WHERE \\`updatedAt\\` IS NULL`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`hourlyRate\\` INTEGER`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`discountPercent\\` INTEGER`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`billingStart\\` DATETIME`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`debtRemindedAt\\` DATETIME`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`tags\\` TEXT`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`learningStyle\\` TEXT`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`analysis\\` TEXT`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`aiMode\\` BOOLEAN NOT NULL DEFAULT 0`,
  `ALTER TABLE \\`Student\\` ADD COLUMN \\`referredBy\\` TEXT`,
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`groupId\\` TEXT`,
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`billable\\` BOOLEAN NOT NULL DEFAULT 1`,
  `CREATE INDEX IF NOT EXISTS \\`Session_groupId_idx\\` ON \\`Session\\` (\\`groupId\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Organization\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`name\\` TEXT NOT NULL,
    \\`plan\\` TEXT NOT NULL DEFAULT 'solo',
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS \\`AuditLog\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`actorId\\` TEXT,
    \\`actorName\\` TEXT,
    \\`action\\` TEXT NOT NULL,
    \\`entity\\` TEXT NOT NULL,
    \\`entityId\\` TEXT,
    \\`detail\\` TEXT,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`AuditLog_at_idx\\` ON \\`AuditLog\\` (\\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`AuditLog_entity_idx\\` ON \\`AuditLog\\` (\\`entity\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Payment\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`teacherId\\` TEXT,
    \\`amount\\` INTEGER NOT NULL,
    \\`kind\\` TEXT NOT NULL DEFAULT 'tuition',
    \\`method\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'approved',
    \\`source\\` TEXT NOT NULL DEFAULT 'panel',
    \\`receiptPath\\` TEXT,
    \\`note\\` TEXT,
    \\`dueAt\\` DATETIME,
    \\`paidAt\\` DATETIME,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`Payment_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`Payment_studentId_paidAt_idx\\` ON \\`Payment\\` (\\`studentId\\`, \\`paidAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`Payment_status_idx\\` ON \\`Payment\\` (\\`status\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Package\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`teacherId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`sessionsCount\\` INTEGER NOT NULL,
    \\`price\\` INTEGER NOT NULL DEFAULT 0,
    \\`usedCount\\` INTEGER NOT NULL DEFAULT 0,
    \\`usedSessionIds\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'active',
    \\`note\\` TEXT,
    \\`alertedAt\\` DATETIME,
    \\`purchasedAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`expiresAt\\` DATETIME,
    CONSTRAINT \\`Package_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`Package_studentId_status_idx\\` ON \\`Package\\` (\\`studentId\\`, \\`status\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Expense\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`amount\\` INTEGER NOT NULL,
    \\`category\\` TEXT,
    \\`note\\` TEXT,
    \\`spentAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`Expense_spentAt_idx\\` ON \\`Expense\\` (\\`spentAt\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Question\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`category\\` TEXT NOT NULL DEFAULT 'mixed',
    \\`level\\` TEXT,
    \\`type\\` TEXT NOT NULL DEFAULT 'mc',
    \\`text\\` TEXT NOT NULL,
    \\`options\\` TEXT,
    \\`answer\\` TEXT,
    \\`explanation\\` TEXT,
    \\`audioPath\\` TEXT,
    \\`tags\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`Question_category_level_idx\\` ON \\`Question\\` (\\`category\\`, \\`level\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`Exam\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`studentId\\` TEXT,
    \\`groupId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`kind\\` TEXT NOT NULL DEFAULT 'quiz',
    \\`level\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'open',
    \\`durationMin\\` INTEGER,
    \\`shuffle\\` BOOLEAN NOT NULL DEFAULT 0,
    \\`showAnswers\\` BOOLEAN NOT NULL DEFAULT 1,
    \\`questionIds\\` TEXT NOT NULL,
    \\`levelBands\\` TEXT,
    \\`token\\` TEXT NOT NULL,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`Exam_token_key\\` ON \\`Exam\\` (\\`token\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`Exam_status_idx\\` ON \\`Exam\\` (\\`status\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`ExamAttempt\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`examId\\` TEXT NOT NULL,
    \\`studentId\\` TEXT NOT NULL,
    \\`answers\\` TEXT,
    \\`score\\` REAL,
    \\`autoScore\\` REAL,
    \\`suggestedLevel\\` TEXT,
    \\`feedback\\` TEXT,
    \\`startedAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`finishedAt\\` DATETIME,
    CONSTRAINT \\`ExamAttempt_examId_fkey\\` FOREIGN KEY (\\`examId\\`) REFERENCES \\`Exam\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`ExamAttempt_examId_idx\\` ON \\`ExamAttempt\\` (\\`examId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`ExamAttempt_studentId_idx\\` ON \\`ExamAttempt\\` (\\`studentId\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`GradeEntry\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`title\\` TEXT NOT NULL,
    \\`score\\` REAL NOT NULL,
    \\`maxScore\\` REAL NOT NULL DEFAULT 20,
    \\`kind\\` TEXT NOT NULL DEFAULT 'exam',
    \\`note\\` TEXT,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME NOT NULL,
    CONSTRAINT \\`GradeEntry_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`GradeEntry_studentId_at_idx\\` ON \\`GradeEntry\\` (\\`studentId\\`, \\`at\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`VocabCard\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`front\\` TEXT NOT NULL,
    \\`back\\` TEXT NOT NULL,
    \\`example\\` TEXT,
    \\`box\\` INTEGER NOT NULL DEFAULT 0,
    \\`streak\\` INTEGER NOT NULL DEFAULT 0,
    \\`nextReviewAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`source\\` TEXT NOT NULL DEFAULT 'manual',
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME NOT NULL,
    CONSTRAINT \\`VocabCard_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`VocabCard_studentId_nextReviewAt_idx\\` ON \\`VocabCard\\` (\\`studentId\\`, \\`nextReviewAt\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`AIJob\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`studentId\\` TEXT,
    \\`chatId\\` TEXT,
    \\`kind\\` TEXT NOT NULL,
    \\`prompt\\` TEXT NOT NULL,
    \\`output\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'pending',
    \\`action\\` TEXT,
    \\`applied\\` TEXT,
    \\`cost\\` INTEGER NOT NULL DEFAULT 1,
    \\`error\\` TEXT,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`AIJob_status_at_idx\\` ON \\`AIJob\\` (\\`status\\`, \\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`AIJob_kind_at_idx\\` ON \\`AIJob\\` (\\`kind\\`, \\`at\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`WaitlistEntry\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`name\\` TEXT NOT NULL,
    \\`phone\\` TEXT,
    \\`level\\` TEXT,
    \\`source\\` TEXT NOT NULL DEFAULT 'manual',
    \\`status\\` TEXT NOT NULL DEFAULT 'waitlist',
    \\`trialAt\\` DATETIME,
    \\`note\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`WaitlistEntry_status_idx\\` ON \\`WaitlistEntry\\` (\\`status\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`TeacherTodo\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`done\\` BOOLEAN NOT NULL DEFAULT 0,
    \\`kind\\` TEXT NOT NULL DEFAULT 'todo',
    \\`dueAt\\` DATETIME,
    \\`sessionId\\` TEXT,
    \\`studentId\\` TEXT,
    \\`note\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`TeacherTodo_teacherId_done_idx\\` ON \\`TeacherTodo\\` (\\`teacherId\\`, \\`done\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`StudentGroup\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`name\\` TEXT NOT NULL,
    \\`level\\` TEXT,
    \\`capacity\\` INTEGER NOT NULL DEFAULT 6,
    \\`note\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS \\`GroupMember\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`groupId\\` TEXT NOT NULL,
    \\`studentId\\` TEXT NOT NULL,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`GroupMember_groupId_fkey\\` FOREIGN KEY (\\`groupId\\`) REFERENCES \\`StudentGroup\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT \\`GroupMember_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`GroupMember_groupId_idx\\` ON \\`GroupMember\\` (\\`groupId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`GroupMember_studentId_idx\\` ON \\`GroupMember\\` (\\`studentId\\`)`,
  // ————— نسخهٔ ۶: لایهٔ AI پیشرفته (حافظهٔ گفتگو + ردیابی دقیق) —————
  `ALTER TABLE \\`AIJob\\` ADD COLUMN \\`durationMs\\` INTEGER`,
  `ALTER TABLE \\`AIJob\\` ADD COLUMN \\`retries\\` INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE \\`AIJob\\` ADD COLUMN \\`tokensIn\\` INTEGER`,
  `ALTER TABLE \\`AIJob\\` ADD COLUMN \\`tokensOut\\` INTEGER`,
  `ALTER TABLE \\`AIJob\\` ADD COLUMN \\`feedback\\` INTEGER`,
  `CREATE TABLE IF NOT EXISTS \\`AIConversation\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT,
    \\`teacherId\\` TEXT,
    \\`chatId\\` TEXT,
    \\`role\\` TEXT NOT NULL,
    \\`mode\\` TEXT NOT NULL DEFAULT 'tutor',
    \\`content\\` TEXT NOT NULL,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`AIConversation_studentId_at_idx\\` ON \\`AIConversation\\` (\\`studentId\\`, \\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`AIConversation_teacherId_at_idx\\` ON \\`AIConversation\\` (\\`teacherId\\`, \\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`AIConversation_chatId_at_idx\\` ON \\`AIConversation\\` (\\`chatId\\`, \\`at\\`)`,
  // ————— نسخهٔ ۷: جزوات استاد + متن روزانهٔ شاگرد (diario) —————
  `CREATE TABLE IF NOT EXISTS \\`Handout\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`teacherId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`level\\` TEXT,
    \\`tags\\` TEXT,
    \\`content\\` TEXT NOT NULL,
    \\`analysis\\` TEXT,
    \\`analyzedAt\\` DATETIME,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \\`Handout_teacherId_createdAt_idx\\` ON \\`Handout\\` (\\`teacherId\\`, \\`createdAt\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`DailyText\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`content\\` TEXT NOT NULL,
    \\`source\\` TEXT NOT NULL DEFAULT 'panel',
    \\`aiFeedback\\` TEXT,
    \\`aiScore\\` INTEGER,
    \\`aiJobId\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'pending',
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`DailyText_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`DailyText_studentId_at_idx\\` ON \\`DailyText\\` (\\`studentId\\`, \\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`DailyText_at_idx\\` ON \\`DailyText\\` (\\`at\\`)`,
  // ————— نسخهٔ ۹: تخصیص جزوه به شاگرد + فیلدهای جدید متن روزانه —————
  `ALTER TABLE \\`DailyText\\` ADD COLUMN \\`aiTeacherNote\\` TEXT`,
  `ALTER TABLE \\`DailyText\\` ADD COLUMN \\`aiMeta\\` TEXT`,
  `CREATE TABLE IF NOT EXISTS \\`HandoutAssignment\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`handoutId\\` TEXT NOT NULL,
    \\`status\\` TEXT NOT NULL DEFAULT 'active',
    \\`source\\` TEXT NOT NULL DEFAULT 'teacher',
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`HandoutAssignment_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT \\`HandoutAssignment_handoutId_fkey\\` FOREIGN KEY (\\`handoutId\\`) REFERENCES \\`Handout\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`HandoutAssignment_studentId_handoutId_key\\` ON \\`HandoutAssignment\\` (\\`studentId\\`, \\`handoutId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`HandoutAssignment_studentId_idx\\` ON \\`HandoutAssignment\\` (\\`studentId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`HandoutAssignment_handoutId_idx\\` ON \\`HandoutAssignment\\` (\\`handoutId\\`)`,
  // ————— دور ۶: جدول سنگ‌مزار سینک —————
  // دور ۳ مدل SyncTomb را به schema افزود ولی این DDL خودکار را یادش رفت؛ روی
  // دیتابیس‌های بدون db push جدول هرگز ساخته نمی‌شد → entomb بی‌صدا شکست
  // می‌خورد، tombSet خالی می‌ماند و حذف‌های واقعی با echo نمونهٔ مقابل احیا
  // می‌شدند (و لاگ هر ۵ ثانیه از prisma:error «SyncTomb does not exist» پر می‌شد).
  `CREATE TABLE IF NOT EXISTS \\`SyncTomb\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`table\\` TEXT NOT NULL,
    \\`refId\\` TEXT NOT NULL,
    \\`deletedAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`SyncTomb_table_refId_key\\` ON \\`SyncTomb\\` (\\`table\\`, \\`refId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`SyncTomb_table_idx\\` ON \\`SyncTomb\\` (\\`table\\`)`,
  // ————— دور ۳۶: جدول چت v2 —————
  // دور ۳۵ مدل ChatMessage را به schema/کلاینت افزود ولی این DDL خودکار را یادش
  // رفت (الگوی SyncTomb دور ۳)؛ روی نمونه‌های بدون db push (ابر) جدول هرگز
  // ساخته نمی‌شد → recordChatMessage بی‌صدا fail و sync push هر ۵ ثانیه
  // از prisma:error «ChatMessage does not exist» پر می‌شد و گفتگو بی‌جواب می‌ماند.
  `CREATE TABLE IF NOT EXISTS \\`ChatMessage\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`sender\\` TEXT NOT NULL DEFAULT 'student',
    \\`body\\` TEXT NOT NULL DEFAULT '',
    \\`kind\\` TEXT NOT NULL DEFAULT 'text',
    \\`fileId\\` TEXT,
    \\`fileName\\` TEXT,
    \\`mime\\` TEXT,
    \\`fromRole\\` TEXT NOT NULL DEFAULT 's',
    \\`delivered\\` BOOLEAN NOT NULL DEFAULT false,
    \\`readByTeacher\\` BOOLEAN NOT NULL DEFAULT false,
    \\`readByStudent\\` BOOLEAN NOT NULL DEFAULT false,
    \\`readAt\\` DATETIME,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME,
        \\`replyToId\\` TEXT,
    \\`tgMsgIdTeacher\\` BIGINT,
    \\`tgMsgIdStudent\\` BIGINT,
    \\`srcMsgId\\` BIGINT,
    \\`srcChatId\\` TEXT,
    CONSTRAINT \\`ChatMessage_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`ChatMessage_studentId_createdAt_idx\\` ON \\`ChatMessage\\` (\\`studentId\\`, \\`createdAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`ChatMessage_readByTeacher_createdAt_idx\\` ON \\`ChatMessage\\` (\\`readByTeacher\\`, \\`createdAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`ChatMessage_updatedAt_idx\\` ON \\`ChatMessage\\` (\\`updatedAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`ChatMessage_tgMsgIdTeacher_idx\\` ON \\`ChatMessage\\` (\\`tgMsgIdTeacher\\`)`,
  // dbهایی که جدول را با DDL نسخهٔ اولِ همین دور گرفتند:
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`replyToId\\` TEXT`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`tgMsgIdTeacher\\` BIGINT`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`tgMsgIdStudent\\` BIGINT`,
  // دور ۳۷ — ویرایش پیام/ریپلای صف‌پذیر: ستون‌های جدید همان الگو
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`srcMsgId\\` BIGINT`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`srcChatId\\` TEXT`,
  `ALTER TABLE \\`BotOutbox\\` ADD COLUMN \\`replyToTgId\\` BIGINT`,
  // مرحلهٔ ۲ ممیزی (P0) — backfill مالی: پرداخت‌های تأییدشدهٔ بی‌paidAt (مثل خریدِ
  // خودکارِ پکیج در نسخه‌های قبلی) هرگز در paid/درآمد ماه حساب نمی‌شدند. تأییدشده
  // یعنی پول رسیده؛ بهترین برآوردِ زمانِ پرداخت، createdAt خود ردیف است.
  // Idempotent: اجرای دوباره صفر ردیف می‌گیرد.
  "UPDATE `Payment` SET `paidAt` = `createdAt` WHERE `status` = 'approved' AND `paidAt` IS NULL",
  // ——— جدول‌های ماژول‌های تازه (بازسازی بعد از ادغام‌های برنچ‌های orphan که
  // schema را عقب می‌بردند — DDL باید با schema فعلی هم‌سو باشد) ———
  // Daily YouTube Assignment
  `CREATE TABLE IF NOT EXISTS \\`YoutubePlaylistVideo\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`playlistId\\` TEXT NOT NULL,
    \\`position\\` INTEGER NOT NULL,
    \\`videoId\\` TEXT NOT NULL,
    \\`title\\` TEXT NOT NULL,
    \\`thumbnail\\` TEXT,
    \\`durationSec\\` INTEGER,
    \\`publishedAt\\` DATETIME,
    \\`fetchedAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`deleted\\` BOOLEAN NOT NULL DEFAULT 0,
    \\`updatedAt\\` DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`YoutubePlaylistVideo_playlistId_videoId_key\\` ON \\`YoutubePlaylistVideo\\` (\\`playlistId\\`, \\`videoId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`YoutubePlaylistVideo_playlistId_position_idx\\` ON \\`YoutubePlaylistVideo\\` (\\`playlistId\\`, \\`position\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`YoutubePlaylistVideo_playlistId_deleted_idx\\` ON \\`YoutubePlaylistVideo\\` (\\`playlistId\\`, \\`deleted\\`)`,
  `CREATE TABLE IF NOT EXISTS \\`YoutubeDailyLog\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`dayKey\\` TEXT NOT NULL,
    \\`playlistId\\` TEXT NOT NULL,
    \\`videoPosition\\` INTEGER NOT NULL,
    \\`videoId\\` TEXT NOT NULL,
    \\`videoTitle\\` TEXT NOT NULL,
    \\`studentsTargeted\\` INTEGER NOT NULL DEFAULT 0,
    \\`studentsCreated\\` INTEGER NOT NULL DEFAULT 0,
    \\`studentsNotified\\` INTEGER NOT NULL DEFAULT 0,
    \\`status\\` TEXT NOT NULL,
    \\`error\\` TEXT,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \\`YoutubeDailyLog_dayKey_playlistId_key\\` ON \\`YoutubeDailyLog\\` (\\`dayKey\\`, \\`playlistId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`YoutubeDailyLog_at_idx\\` ON \\`YoutubeDailyLog\\` (\\`at\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`YoutubeDailyLog_status_idx\\` ON \\`YoutubeDailyLog\\` (\\`status\\`)`,
  // تحویل چندفایلی (SubmissionFile) + نام پایهٔ فایل تکلیف
  `CREATE TABLE IF NOT EXISTS \\`SubmissionFile\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`submissionId\\` TEXT NOT NULL,
    \\`fileName\\` TEXT NOT NULL,
    \\`filePath\\` TEXT NOT NULL,
    \\`fileSize\\` INTEGER NOT NULL DEFAULT 0,
    \\`mimeType\\` TEXT NOT NULL DEFAULT '',
    \\`telegramFileId\\` TEXT,
    \\`driveFileId\\` TEXT,
    \\`driveLink\\` TEXT,
    \\`fileNumber\\` INTEGER NOT NULL,
    \\`uploadedAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME NOT NULL,
    CONSTRAINT \\`SubmissionFile_submissionId_fkey\\` FOREIGN KEY (\\`submissionId\\`) REFERENCES \\`Submission\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`SubmissionFile_submissionId_idx\\` ON \\`SubmissionFile\\` (\\`submissionId\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`SubmissionFile_fileName_idx\\` ON \\`SubmissionFile\\` (\\`fileName\\`)`,
  `ALTER TABLE \\`Task\\` ADD COLUMN \\`baseFileName\\` TEXT`,
  // حضور و غیاب (ستون‌های مرجع — اگر دیتابیس قدیمی نباشد، idempotent رد می‌شود)
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`attendance\\` TEXT`,
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`lateMin\\` INTEGER`,
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`attendanceNote\\` TEXT`,
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`substituteName\\` TEXT`,
  `ALTER TABLE \\`Session\\` ADD COLUMN \\`makeupForId\\` TEXT`,
  // نوبت تحویل مجدد
  `ALTER TABLE \\`Submission\\` ADD COLUMN \\`attemptNo\\` INTEGER NOT NULL DEFAULT 1`,
  // ————— دور ۶۹: چت — پین پیام‌های مهم + حذف نرم —————
  // الگوی تکراری دور ۳۶/۳۹: مدل به schema اضافه شد ولی اگر DDL هم اینجا نباشد،
  // روی نمونه‌های بدون db push ستون هرگز ساخته نمی‌شود و APIهای تازه با
  // prisma:error «column does not exist» بی‌صدا می‌میرند. idempotent:
  // «duplicate column» توسط نگهبان پایین‌تر بلعیده می‌شود.
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`pinned\\` BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`pinnedAt\\` DATETIME`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`deletedAt\\` DATETIME`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`deletedBy\\` TEXT`,
  `CREATE INDEX IF NOT EXISTS \\`ChatMessage_studentId_pinned_idx\\` ON \\`ChatMessage\\` (\\`studentId\\`, \\`pinned\\`)`,
  // ————— دور ۷۴: پیام‌رسانی فوق‌قوی — اولویت/وضعیت پیام + رشتهٔ گفتگوی تیکت —————
  // کدِ پنلِ پیام‌ها (api/messages/list + api/messages/send + api/tickets/messages)
  // این سه ستون را می‌خواند؛ schema.prisma همین دور جفت شد. بدونِ این DDL،
  // دیتابیسِ ابریِ بدونِ db push ستون‌ها را نمی‌گرفت و هر ارسال/فهرست با
  // «no such column» می‌شکست (همان الگوی چتِ دور ۳۵/۶۹ که یادش می‌رفت).
  // idempotent — «duplicate column» توسط نگهبان پایین‌تر بلعیده می‌شود.
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`priority\\` TEXT NOT NULL DEFAULT 'normal'`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`status\\` TEXT NOT NULL DEFAULT 'sent'`,
  `ALTER TABLE \\`ChatMessage\\` ADD COLUMN \\`ticketId\\` TEXT`,
  `CREATE INDEX IF NOT EXISTS \\`ChatMessage_ticketId_idx\\` ON \\`ChatMessage\\` (\\`ticketId\\`)`,
  // ————— دور ۷۸: دفتر کل مبادلهٔ اسناد — جدول DriveExchange —————
  // مدلِ گام ۲ِ همین دور در schema.prisma جفت شد؛ بدونِ این DDL، نمونهٔ
  // ابریِ بدونِ db push جدول را نمی‌گرفت و هر ارسال/فهرستِ دفتر کل با
  // prisma:error «DriveExchange does not exist» بی‌صدا می‌مُرد (همان
  // الگوی CourseSurvey دور ۳۹ و ChatMessage دور ۳۶/۷۴ که جفتش یاد می‌رفت).
  // telegramMsgId عمداً TEXT — رسیدِ تحویل فقط برای نمایش است (BigInt
  // سریال‌سازیِ JSON سینک را می‌شکند). ستون‌ها بایت‌به‌بایت همان DDLِ
  // خودِ Prisma از schema.prisma — idempotent با CREATE IF NOT EXISTS.
  `CREATE TABLE IF NOT EXISTS \\`DriveExchange\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`taskId\\` TEXT,
    \\`direction\\` TEXT NOT NULL,
    \\`kind\\` TEXT NOT NULL DEFAULT 'document',
    \\`fileName\\` TEXT NOT NULL,
    \\`filePath\\` TEXT NOT NULL,
    \\`mimeType\\` TEXT NOT NULL DEFAULT '',
    \\`fileSize\\` INTEGER NOT NULL DEFAULT 0,
    \\`caption\\` TEXT,
    \\`teacherDriveLink\\` TEXT,
    \\`studentDriveLink\\` TEXT,
    \\`studentFolderLink\\` TEXT,
    \\`telegramMsgId\\` TEXT,
    \\`source\\` TEXT NOT NULL DEFAULT 'panel',
    \\`deliveredAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME NOT NULL,
    CONSTRAINT \\`DriveExchange_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT \\`DriveExchange_taskId_fkey\\` FOREIGN KEY (\\`taskId\\`) REFERENCES \\`Task\\`(\\`id\\`) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`DriveExchange_studentId_createdAt_idx\\` ON \\`DriveExchange\\` (\\`studentId\\`, \\`createdAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`DriveExchange_direction_createdAt_idx\\` ON \\`DriveExchange\\` (\\`direction\\`, \\`createdAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`DriveExchange_taskId_idx\\` ON \\`DriveExchange\\` (\\`taskId\\`)`,
  // ————— دور ۷۹: صفٔ مقاوم درایو — جدول DriveOutbox —————
  // آپلودِ درایوِ گذرا-شکست‌خورده (شبکه/سقف نرخ) به‌جای گم‌شدنِ بی‌صدا به این
  // صف می‌رود و زمان‌بندِ ۵دقیقه‌ای با backoff نمایی (تا ۸ تلاش) دوباره
  // می‌زند — الگوی BotOutbox دور ۷ برای درایو. بایت‌ها از filePath (drv-/hex)
  // بازیابی می‌شوند. idempotent با CREATE IF NOT EXISTS (همان جفتِ دور ۷۸).
  `CREATE TABLE IF NOT EXISTS \\`DriveOutbox\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`target\\` TEXT NOT NULL,
    \\`studentId\\` TEXT,
    \\`taskId\\` TEXT,
    \\`exchangeId\\` TEXT,
    \\`filePath\\` TEXT NOT NULL,
    \\`fileName\\` TEXT NOT NULL,
    \\`mimeType\\` TEXT NOT NULL DEFAULT '',
    \\`fileSize\\` INTEGER NOT NULL DEFAULT 0,
    \\`taskTitle\\` TEXT,
    \\`attempts\\` INTEGER NOT NULL DEFAULT 0,
    \\`nextTryAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`lastError\\` TEXT,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`sentAt\\` DATETIME,
    \\`dead\\` BOOLEAN NOT NULL DEFAULT false,
    \\`deadAt\\` DATETIME,
    \\`resultLink\\` TEXT,
    \\`updatedAt\\` DATETIME NOT NULL,
    CONSTRAINT \\`DriveOutbox_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT \\`DriveOutbox_taskId_fkey\\` FOREIGN KEY (\\`taskId\\`) REFERENCES \\`Task\\`(\\`id\\`) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \\`DriveOutbox_nextTryAt_idx\\` ON \\`DriveOutbox\\` (\\`nextTryAt\\`)`,
  `CREATE INDEX IF NOT EXISTS \\`DriveOutbox_studentId_createdAt_idx\\` ON \\`DriveOutbox\\` (\\`studentId\\`, \\`createdAt\\`)`,
]

// ——— دور ۱ (۲۰۲۶-۱۲-۱۱): سینک دو-جهته — ستون updatedAt برای جدول‌های قابل‌ویرایش ———
// برای دیتابیس‌های قدیمی (نسخهٔ ابری که db push نمی‌گیرد) idempotent اضافه می‌شود.
// SQLite در ADD COLUMN فقط default ثابت می‌پذیرد → ستون nullable اضافه و بلافاصله
// با CURRENT_TIMESTAMP پر می‌شود؛ Prisma با @updatedAt از این به بعد خودش مقدار می‌گذارد.
const SYNC_UPDATED_AT_TABLES: string[] = [
  'Student', 'Session', 'SessionFeedback', 'Task', 'Resource', 'TaskItem', 'Submission',
  'Payment', 'Package', 'Expense', 'Question', 'Exam', 'ExamAttempt', 'GradeEntry',
  'VocabCard', 'Handout', 'HandoutAssignment', 'DailyText', 'WaitlistEntry',
  'TeacherTodo', 'ScheduledMessage',
  // مرحلهٔ ۱۷ ممیزی — جداولی که fw([]) می‌رفتند و LWW نداشتند (ویرایش‌شان
  // بین دو نمونه همگرا نمی‌شد؛ refresh_token گوگل می‌توانست به عقب برگردد)
  'StudentGroup', 'GroupMember', 'StudentNote', 'TaskAttachment', 'TaskTemplate',
  'TaskEdit', 'AIConversation',
]
for (const t of SYNC_UPDATED_AT_TABLES) {
  DDL.push(`ALTER TABLE \\`${t}\\` ADD COLUMN \\`updatedAt\\` DATETIME`)
  // فرمتِ ذخیرهٔ Prisma در SQLite = INTEGER میلی‌ثانیه از epoch — نه CURRENT_TIMESTAMPِ
  // متنی! (SQLite همیشه INTEGER < TEXT را مرتب می‌کند و MAX ترکیبی بی‌معنا می‌شد)
  DDL.push(`UPDATE \\`${t}\\` SET \\`updatedAt\\` = CAST((julianday(\\`updatedAt\\`) - 2440587.5) * 86400000 AS INTEGER) WHERE typeof(\\`updatedAt\\`) = 'text'`)
  DDL.push(`UPDATE \\`${t}\\` SET \\`updatedAt\\` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE \\`updatedAt\\` IS NULL`)
}

async function ensureSchema(): Promise<void> {
  // دور ۲۲ (P1): خطاهای DDL جمع می‌شوند — در پایان ensureSchema اگر > 0 باشد استثنا می‌پراند
  const ddlFailures: string[] = []
  // ——— دور ۶۵ — بازیافتِ سندباکس: بذرِ تازه + اسنپ‌شاتِ واقعی = ترمیم خودکار ———
  // شاهد ۲۰۲۶-۱۲-۲۴: بازیافت سندباکس فایل db را به نسخهٔ «فقط دادهٔ نمونه»
  // برگرداند؛ ربات بی‌توکن ماند و لینک‌های شاگرد/استاد مُرد. این بررسی «قبل از
  // هر چیز» (قبل از کوئریِ مشترک و quick_check) اجرا می‌شود تا اتصالِ مشترکِ
  // Prisma هنوز به فایلِ قبلی وصل نشده باشد و کشِ صفحهٔ کهنه نداشته باشد؛
  // fail-soft است و روی دیتابیسِ دارایِ نشانهٔ واقعی هیچ‌کاری نمی‌کند.
  await maybeAutoRestoreAfterRecycle()
  // ——— دور ۱۰ — چک سلامت پیش از هر چیز: فایل خراب = بازیابی خودکار ———
  // بدون این چک، سرور روی دیتابیسِ مرده «سبز» بالا می‌آمد و مانیتورینگ
  // (ping بدون DB) هیچ چیزی نمی‌دید؛ الان ping هم DB را لمس می‌کند.
  try {
    const res = (await db.$queryRawUnsafe('PRAGMA quick_check(1)')) as { quick_check?: string }[]
    const verdict = Array.isArray(res) ? String(res[0]?.quick_check ?? '') : ''
    if (verdict !== 'ok') throw new Error(verdict || 'پاسخ نامعتبر')
  } catch (e) {
    console.error('[db] فایل دیتابیس سالم نیست:', e instanceof Error ? e.message : e)
    const ok = await restoreFromSnapshot()
    if (!ok) {
      // بدون اسنپ‌شات: فایل خراب کنار می‌رود تا DDL دیتابیس تازه بسازد؛
      // سینک دو-جهته بعداً دیتای ابر را پایین می‌کشد.
      // دور ۶۴ — هشدارِ صریحِ عواقب: سینک کلیدهای فرّار را «هرگز» برنمی‌گرداند؛
      // «telegram» (توکن/رمز وب‌هوک) فرّار است و با بکاپ JSON هم خارج نمی‌شود.
      // شاهد حادثهٔ ۲۰۲۶-۱۲-۲۱: بعد از همین مسیر ربات روزها بی‌توکن و بی‌پاسخ
      // ماند و پینگ همچنان «سبز» بود. توکن را باید دستی از پنل دوباره گذاشت.
      console.error(
        '[db] دیتابیس تازه ساخته می‌شود — توجه: تنظیمات فرّار (از جمله توکن ربات تلگرام) باز نمی‌گردند؛ توکن را از پنل دوباره ذخیره کن و اسنپ‌شات‌های backups/ را بررسی کن'
      )
      try { fs.copyFileSync(databaseFilePath(), `${databaseFilePath()}.corrupt-${Date.now()}`) } catch { /* بی‌اهمیت */ }
      try {
        fs.unlinkSync(databaseFilePath())
        for (const side of ['-wal', '-shm']) {
          try { fs.unlinkSync(databaseFilePath() + side) } catch { /* نبود — خوب */ }
        }
      } catch { /* اگر پاک نشد، ادامه با همان فایل */ }
    }
    // پرایما باید دوباره وصل شود — اتصال قبلی به فایل مرده/جایگزین‌شده است
    await db.$disconnect().catch(() => {})
  }

  // ——— دور ۱: WAL + busy_timeout — هم‌نویسی هم‌زمان (پنل + ربات + سینک) بدون قفل‌شدن ———
  // WAL: خواننده‌ها نویسنده را نمی‌بندند؛ checkpoint خودکار انجام می‌شود.
  // busy_timeout: به‌جای خطای SQLITE_BUSY فوراً تا ۵ ثانیه صبر می‌کند.
  try {
    await db.$queryRawUnsafe('PRAGMA journal_mode=WAL')
    await db.$queryRawUnsafe('PRAGMA busy_timeout=5000')
    await db.$queryRawUnsafe('PRAGMA synchronous=NORMAL')
  } catch { /* محیط‌های فقط‌خواندنی بی‌صدا رد می‌شوند */ }
  for (const stmt of DDL) {
    try {
      // برای ALTER TABLE ADD COLUMN اول وجود ستون را بررسی می‌کنیم تا
      // «duplicate column» تولید نشود و لاگِ خطای Prisma شلوغ نماند
      // (خطاهای واقعی راحت‌تر دیده شوند).
      const alter = /^ALTER TABLE `(\\w+)` ADD COLUMN `(\\w+)`/.exec(stmt)
      if (alter) {
        const [, table, column] = alter
        const cols = (await db.$queryRawUnsafe(`PRAGMA table_info(\\`${table}\\`)`)) as { name: string }[]
        if (Array.isArray(cols) && cols.some((c) => c.name === column)) continue
      }
      await db.$executeRawUnsafe(stmt)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // «duplicate column name» یعنی از قبل هست — بقیهٔ خطاها دیگر بلعیده نمی‌شوند:
      // دور ۲۲ (P1): شکستِ DDL یعنی اسکیمای ناقص — APIهای وابسته باید fail-closed شوند
      if (!/duplicate column|already exists/i.test(msg)) {
        console.error('[migrate] DDL failed:', msg.slice(0, 160))
        ddlFailures.push(msg.slice(0, 160))
      }
    }
  }
  if (ddlFailures.length > 0) {
    throw new Error(`schema incomplete — ${ddlFailures.length} DDL failure(s)`)
  }

  // ——— دور ۱۱ — پاک‌سازی یتیم‌ها و تعمیر محدودیت‌های FK گم‌شده ———
  // فایلِ بازیابی‌شدهٔ دور ۱۰ جدول‌های مالی را بدون CONSTRAINT داشت؛ حذف شاگرد
  // بی‌صدا ردیف‌های مالی را یتیم می‌کرد و اولین include هم کل نگهبان نگهداری
  // را می‌کشت. اول یتیم‌ها سنگ‌مزار+حذف می‌شوند (مرحلهٔ بالا در integrity)،
  // بعد جدولِ بدونِ FK با کپیِ ستونی و تراکنشِ واحد بازسازی می‌شود.
  try {
    const { healOrphans } = await import('./integrity')
    await healOrphans()
  } catch { /* در لاگ boot دیده شد */ }
  await repairMissingForeignKeys().catch((e) => {
    console.error('[migrate] دور ۱۱ — تعمیر FK شکست خورد:', e instanceof Error ? e.message : e)
  })
}

// ——— دور ۱۱ — بازسازی جدول‌هایی که محدودیت FK شان در فایل از دست رفته ———
// ترتیب مهم است: heal یتیم‌ها قبل از این کار اجرا می‌شود وگرنه INSERT داخل
// جدولِ تازهٔ مقیدشده روی همان ردیفِ یتیم می‌شکند (و کل تراکنش برمی‌گردد).
const FK_REPAIR: Record<string, { create: string; indexes: string[] }> = {
  Payment: {
    create: `CREATE TABLE IF NOT EXISTS \\`Payment\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`teacherId\\` TEXT,
    \\`amount\\` INTEGER NOT NULL,
    \\`kind\\` TEXT NOT NULL DEFAULT 'tuition',
    \\`method\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'approved',
    \\`source\\` TEXT NOT NULL DEFAULT 'panel',
    \\`receiptPath\\` TEXT,
    \\`note\\` TEXT,
    \\`dueAt\\` DATETIME,
    \\`paidAt\\` DATETIME,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME,
    CONSTRAINT \\`Payment_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
    indexes: [
      'CREATE INDEX IF NOT EXISTS `Payment_studentId_paidAt_idx` ON `Payment` (`studentId`, `paidAt`)',
      'CREATE INDEX IF NOT EXISTS `Payment_status_idx` ON `Payment` (`status`)',
    ],
  },
  Package: {
    create: `CREATE TABLE IF NOT EXISTS \\`Package\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`teacherId\\` TEXT,
    \\`title\\` TEXT NOT NULL,
    \\`sessionsCount\\` INTEGER NOT NULL,
    \\`price\\` INTEGER NOT NULL DEFAULT 0,
    \\`usedCount\\` INTEGER NOT NULL DEFAULT 0,
    \\`usedSessionIds\\` TEXT,
    \\`status\\` TEXT NOT NULL DEFAULT 'active',
    \\`note\\` TEXT,
    \\`alertedAt\\` DATETIME,
    \\`purchasedAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`expiresAt\\` DATETIME,
    \\`updatedAt\\` DATETIME,
    CONSTRAINT \\`Package_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
    indexes: [
      'CREATE INDEX IF NOT EXISTS `Package_studentId_status_idx` ON `Package` (`studentId`, `status`)',
    ],
  },
  GradeEntry: {
    create: `CREATE TABLE IF NOT EXISTS \\`GradeEntry\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`title\\` TEXT NOT NULL,
    \\`score\\` REAL NOT NULL,
    \\`maxScore\\` REAL NOT NULL DEFAULT 20,
    \\`kind\\` TEXT NOT NULL DEFAULT 'exam',
    \\`note\\` TEXT,
    \\`at\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME,
    CONSTRAINT \\`GradeEntry_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
    indexes: [
      'CREATE INDEX IF NOT EXISTS `GradeEntry_studentId_at_idx` ON `GradeEntry` (`studentId`, `at`)',
    ],
  },
  VocabCard: {
    create: `CREATE TABLE IF NOT EXISTS \\`VocabCard\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`studentId\\` TEXT NOT NULL,
    \\`front\\` TEXT NOT NULL,
    \\`back\\` TEXT NOT NULL,
    \\`example\\` TEXT,
    \\`box\\` INTEGER NOT NULL DEFAULT 0,
    \\`streak\\` INTEGER NOT NULL DEFAULT 0,
    \\`nextReviewAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`source\\` TEXT NOT NULL DEFAULT 'manual',
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME,
    CONSTRAINT \\`VocabCard_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
    indexes: [
      'CREATE INDEX IF NOT EXISTS `VocabCard_studentId_nextReviewAt_idx` ON `VocabCard` (`studentId`, `nextReviewAt`)',
    ],
  },
  ScheduledMessage: {
    create: `CREATE TABLE IF NOT EXISTS \\`ScheduledMessage\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`subject\\` TEXT,
    \\`text\\` TEXT NOT NULL,
    \\`at\\` DATETIME NOT NULL,
    \\`target\\` TEXT NOT NULL DEFAULT 'all',
    \\`studentId\\` TEXT,
    \\`level\\` TEXT,
    \\`sentAt\\` DATETIME,
    \\`sentCount\\` INTEGER NOT NULL DEFAULT 0,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \\`updatedAt\\` DATETIME,
    CONSTRAINT \\`ScheduledMessage_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
    indexes: [
      'CREATE INDEX IF NOT EXISTS `ScheduledMessage_at_idx` ON `ScheduledMessage` (`at`)',
    ],
  },
  GroupMember: {
    create: `CREATE TABLE IF NOT EXISTS \\`GroupMember\\` (
    \\`id\\` TEXT NOT NULL PRIMARY KEY,
    \\`groupId\\` TEXT NOT NULL,
    \\`studentId\\` TEXT NOT NULL,
    \\`createdAt\\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \\`GroupMember_groupId_fkey\\` FOREIGN KEY (\\`groupId\\`) REFERENCES \\`StudentGroup\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT \\`GroupMember_studentId_fkey\\` FOREIGN KEY (\\`studentId\\`) REFERENCES \\`Student\\`(\\`id\\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
    indexes: [
      // مرحلهٔ ۱۶ ممیزی — هم‌ترازی با @@unique schema: عضویت تکراری در DB رد می‌شود
      'CREATE UNIQUE INDEX IF NOT EXISTS `GroupMember_groupId_studentId_key` ON `GroupMember` (`groupId`, `studentId`)',
      'CREATE INDEX IF NOT EXISTS `GroupMember_groupId_idx` ON `GroupMember` (`groupId`)',
      'CREATE INDEX IF NOT EXISTS `GroupMember_studentId_idx` ON `GroupMember` (`studentId`)',
    ],
  },
}

const EXPECTED_FK: Record<string, Array<[string, string]>> = {
  Payment: [['studentId', 'Student']],
  Package: [['studentId', 'Student']],
  GradeEntry: [['studentId', 'Student']],
  VocabCard: [['studentId', 'Student']],
  ScheduledMessage: [['studentId', 'Student']],
  GroupMember: [
    ['groupId', 'StudentGroup'],
    ['studentId', 'Student'],
  ],
}

async function repairMissingForeignKeys(): Promise<void> {
  for (const [table, expect] of Object.entries(EXPECTED_FK)) {
    try {
      const fks = (await db.$queryRawUnsafe(`PRAGMA foreign_key_list(\\`${table}\\`)`)) as
        Array<{ from?: string; table?: string }>
      const have = new Set((fks ?? []).map((f) => `${f.from}->${f.table}`))
      const missing = expect.filter(([c, p]) => !have.has(`${c}->${p}`))
      if (missing.length === 0) continue
      const spec = FK_REPAIR[table]
      if (!spec) continue
      console.warn(
        `[db] دور ۱۱ — FK مفقود روی ${table} (${missing.map(([c, p]) => `${c}→${p}`).join(', ')}) — بازسازی جدول`
      )
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS \\`${table}_r11old\\``)
        await tx.$executeRawUnsafe(`ALTER TABLE \\`${table}\\` RENAME TO \\`${table}_r11old\\``)
        await tx.$executeRawUnsafe(spec.create)
        const newCols = (await tx.$queryRawUnsafe(`PRAGMA table_info(\\`${table}\\`)`)) as Array<{ name: string }>
        const oldCols = new Set(
          ((await tx.$queryRawUnsafe(`PRAGMA table_info(\\`${table}_r11old\\`)`)) as Array<{ name: string }>).map((c) => c.name)
        )
        // فقط ستون‌های مشترک — تفاوتِ ترتیب/ستون‌های تازه دیگر مشکلی نیست
        const shared = newCols.map((c) => c.name).filter((n) => oldCols.has(n))
        const colList = shared.map((n) => `\\`${n}\\``).join(', ')
        await tx.$executeRawUnsafe(`INSERT INTO \\`${table}\\` (${colList}) SELECT ${colList} FROM \\`${table}_r11old\\``)
        if (shared.includes('updatedAt')) {
          await tx.$executeRawUnsafe(
            `UPDATE \\`${table}\\` SET \\`updatedAt\\` = COALESCE(\\`updatedAt\\`, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))`
          )
        }
        await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS \\`${table}_r11old\\``)
        for (const idx of spec.indexes) await tx.$executeRawUnsafe(idx)
      })
      console.warn(`[db] دور ۱۱ — بازسازی ${table} با FK انجام شد`)
    } catch (e) {
      // شکست تراکنش = برگشتِ کامل؛ فایل دست‌نخورده می‌ماند و بوت بعدی دوباره تلاش می‌کند
      console.error(`[db] دور ۱۱ — تعمیر FKِ ${table} شکست خورد:`, e instanceof Error ? e.message : e)
    }
  }
}

// یک‌بار در طول عمر پروسه اجرا می‌شود؛ خطا برنامه را زمین نمی‌زند
const globalForMigrate = globalThis as unknown as { __dkSchemaReady?: Promise<void> }
if (!globalForMigrate.__dkSchemaReady) {
  const boot = ensureSchema()
  const tracked = boot.then(
    () => {},
    (e) => {
      // دور ۲۲ (P1): شکست Migration دیگر «موفقیت‌آمیز» تمام نمی‌شود — هر مسیری که
      // schemaReady را await کند خطا می‌گیرد و fail-closed جواب می‌دهد (۵۰۰ شفاف، نه دادهٔ ناقص)
      console.error('[migrate] failed — APIهای وابسته تا رفع مشکل آماده نیستند:', e instanceof Error ? e.message : e)
      throw e
    }
  )
  // جلوگیری از unhandledRejection (فراخوانی‌نشده بودن قبل از اولین await)
  tracked.catch(() => {})
  globalForMigrate.__dkSchemaReady = tracked
}
export const schemaReady = globalForMigrate.__dkSchemaReady
