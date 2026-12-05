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
