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
  `ALTER TABLE \`Student\` ADD COLUMN \`driveFolderId\` TEXT`,
  `ALTER TABLE \`Task\` ADD COLUMN \`pairId\` TEXT`,
  `ALTER TABLE \`Task\` ADD COLUMN \`parentAlertedAt\` DATETIME`,
  `CREATE INDEX IF NOT EXISTS \`Task_pairId\` ON \`Task\` (\`pairId\`)`,
  // ——— ربات تلگرام نسخهٔ ۴ ———
  `ALTER TABLE \`Student\` ADD COLUMN \`birthday\` TEXT`,
  `ALTER TABLE \`Student\` ADD COLUMN \`xp\` INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE \`Student\` ADD COLUMN \`recordPracticeMin\` INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE \`Student\` ADD COLUMN \`badges\` TEXT`,
  `ALTER TABLE \`Student\` ADD COLUMN \`silencioUntil\` DATETIME`,
  `ALTER TABLE \`Task\` ADD COLUMN \`timerStartedAt\` DATETIME`,
  `ALTER TABLE \`Task\` ADD COLUMN \`extReqAt\` DATETIME`,
  `ALTER TABLE \`Task\` ADD COLUMN \`extReqDays\` INTEGER`,
  `ALTER TABLE \`Task\` ADD COLUMN \`extReqNote\` TEXT`,
  `ALTER TABLE \`Task\` ADD COLUMN \`extStatus\` TEXT`,
  `CREATE TABLE IF NOT EXISTS \`BotEvent\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`kind\` TEXT NOT NULL,
    \`chatId\` TEXT,
    \`studentId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`detail\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`BotEvent_kind_at_idx\` ON \`BotEvent\` (\`kind\`, \`at\`)`,
  `CREATE INDEX IF NOT EXISTS \`BotEvent_at_idx\` ON \`BotEvent\` (\`at\`)`,
  `CREATE TABLE IF NOT EXISTS \`BotOutbox\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`chatId\` TEXT NOT NULL,
    \`kind\` TEXT NOT NULL DEFAULT 'text',
    \`html\` TEXT,
    \`filePath\` TEXT,
    \`caption\` TEXT,
    \`fileName\` TEXT,
    \`attempts\` INTEGER NOT NULL DEFAULT 0,
    \`nextTryAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`lastError\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`sentAt\` DATETIME
  )`,
  `CREATE INDEX IF NOT EXISTS \`BotOutbox_nextTryAt_idx\` ON \`BotOutbox\` (\`nextTryAt\`)`,
  `CREATE TABLE IF NOT EXISTS \`BotUsage\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`day\` TEXT NOT NULL,
    \`apiCalls\` INTEGER NOT NULL DEFAULT 0,
    \`sent\` INTEGER NOT NULL DEFAULT 0,
    \`failed\` INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \`BotUsage_day_key\` ON \`BotUsage\` (\`day\`)`,
  `CREATE TABLE IF NOT EXISTS \`StudentNote\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`text\` TEXT NOT NULL,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \`StudentNote_studentId_fkey\` FOREIGN KEY (\`studentId\`) REFERENCES \`Student\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \`StudentNote_studentId_idx\` ON \`StudentNote\` (\`studentId\`)`,
  `CREATE TABLE IF NOT EXISTS \`ScheduledMessage\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`subject\` TEXT,
    \`text\` TEXT NOT NULL,
    \`at\` DATETIME NOT NULL,
    \`target\` TEXT NOT NULL DEFAULT 'all',
    \`studentId\` TEXT,
    \`level\` TEXT,
    \`sentAt\` DATETIME,
    \`sentCount\` INTEGER NOT NULL DEFAULT 0,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`ScheduledMessage_at_idx\` ON \`ScheduledMessage\` (\`at\`)`,
  // برای کوئری رتبه‌بندی ماهانه و گزارش‌ها — روی دیتابیس‌های قدیمی هم idempotent ساخته می‌شود
  `CREATE INDEX IF NOT EXISTS \`Submission_submittedAt_idx\` ON \`Submission\` (\`submittedAt\`)`,
  `CREATE TABLE IF NOT EXISTS \`SessionFeedback\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`sessionId\` TEXT NOT NULL,
    \`rating\` INTEGER NOT NULL,
    \`comment\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \`SessionFeedback_sessionId_fkey\` FOREIGN KEY (\`sessionId\`) REFERENCES \`Session\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \`SessionFeedback_sessionId_key\` ON \`SessionFeedback\` (\`sessionId\`)`,
  `CREATE TABLE IF NOT EXISTS \`Resource\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`title\` TEXT NOT NULL,
    \`description\` TEXT,
    \`tags\` TEXT,
    \`fileName\` TEXT NOT NULL,
    \`filePath\` TEXT NOT NULL,
    \`sizeBytes\` INTEGER NOT NULL DEFAULT 0,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`Resource_title\` ON \`Resource\` (\`title\`)`,
]

async function ensureSchema(): Promise<void> {
  for (const stmt of DDL) {
    try {
      // برای ALTER TABLE ADD COLUMN اول وجود ستون را بررسی می‌کنیم تا
      // «duplicate column» تولید نشود و لاگِ خطای Prisma شلوغ نماند
      // (خطاهای واقعی راحت‌تر دیده شوند).
      const alter = /^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(stmt)
      if (alter) {
        const [, table, column] = alter
        const cols = (await db.$queryRawUnsafe(`PRAGMA table_info(\`${table}\`)`)) as { name: string }[]
        if (Array.isArray(cols) && cols.some((c) => c.name === column)) continue
      }
      await db.$executeRawUnsafe(stmt)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // «duplicate column name» یعنی از قبل هست — بقیهٔ خطاها فقط لاگ می‌شوند
      if (!/duplicate column|already exists/i.test(msg)) {
        console.warn('[migrate] skipped:', msg.slice(0, 120))
      }
    }
  }
}

// یک‌بار در طول عمر پروسه اجرا می‌شود؛ خطا برنامه را زمین نمی‌زند
const globalForMigrate = globalThis as unknown as { __dkSchemaReady?: Promise<void> }
globalForMigrate.__dkSchemaReady ??= ensureSchema().catch((e) => {
  console.error('[migrate] failed', e)
})
export const schemaReady = globalForMigrate.__dkSchemaReady
