/**
 * ————————————————————————————————————————————————
 *  دور ۷۸ (گام ۵) — DDL دفتر کل مبادلهٔ اسناد — drive-exchange-schema.ts
 * ————————————————————————————————————————————————
 *  الگوی دور ۳۶/۶۹/۷۴ (SyncTomb/ChatMessage/priority): مدلِ گام ۲ به
 *  schema.prisma اضافه شد ولی دیتابیسِ نمونهٔ ابریِ بدونِ db push جدول را
 *  نمی‌سازد و هر ارسال/فهرست با prisma:error «DriveExchange does not exist»
 *  بی‌صدا می‌مُرد. این ماژول «پلِ زمانِ اجرا» است:
 *
 *   • تک‌منبعِ DDL: DRIVE_EXCHANGE_DDL — پچِ db.ts همین را در آرایهٔ DDLِ
 *     بوت اسپرد می‌کند (نه کپی)؛ پس از اعمالِ پچ، جدول در بوت ساخته می‌شود
 *     و ensureExchangeSchema به no-op بی‌اثر بدل می‌شود (IF NOT EXISTS).
 *   • مسیرهای ارسال/فهرست پیش از کار ensureExchangeSchema را صدا می‌زنند —
 *     جدول روی هر نمونه‌ای، حتی بدونِ پچ، در اولین استفاده ساخته می‌شود.
 *   • telegramMsgId عمداً TEXT است (نه BIGINT): سریال‌سازی JSON سینک.
 *   • این فایل عمداً هیچ import ایستایی ندارد — db با import پویا و در
 *     زمانِ فراخوانی گرفته می‌شود تا حلقهٔ import با db.ts (که این ثابت را
 *     اسپرد می‌کند) هرگز در زمانِ ارزیابیِ ماژول رخ ندهد.
 */

export const DRIVE_EXCHANGE_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS \`DriveExchange\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`taskId\` TEXT,
    \`direction\` TEXT NOT NULL,
    \`kind\` TEXT NOT NULL DEFAULT 'document',
    \`fileName\` TEXT NOT NULL,
    \`filePath\` TEXT NOT NULL,
    \`mimeType\` TEXT NOT NULL DEFAULT '',
    \`fileSize\` INTEGER NOT NULL DEFAULT 0,
    \`caption\` TEXT,
    \`teacherDriveLink\` TEXT,
    \`studentDriveLink\` TEXT,
    \`studentFolderLink\` TEXT,
    \`telegramMsgId\` TEXT,
    \`source\` TEXT NOT NULL DEFAULT 'panel',
    \`deliveredAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`updatedAt\` DATETIME NOT NULL,
    CONSTRAINT \`DriveExchange_studentId_fkey\` FOREIGN KEY (\`studentId\`) REFERENCES \`Student\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT \`DriveExchange_taskId_fkey\` FOREIGN KEY (\`taskId\`) REFERENCES \`Task\`(\`id\`) ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \`DriveExchange_studentId_createdAt_idx\` ON \`DriveExchange\` (\`studentId\`, \`createdAt\`)`,
  `CREATE INDEX IF NOT EXISTS \`DriveExchange_direction_createdAt_idx\` ON \`DriveExchange\` (\`direction\`, \`createdAt\`)`,
  `CREATE INDEX IF NOT EXISTS \`DriveExchange_taskId_idx\` ON \`DriveExchange\` (\`taskId\`)`,
]

/** مِموی پروسه‌ای — موفقیت فقط بارِ اولِ هر پروسه به SQLite می‌رود */
let ensurePromise: Promise<boolean> | null = null

/**
 * ساختِ idempotent جدولِ دفتر کل — fail-soft و بازتلاش‌پذیر:
 * شکست (مثلاً خطای گذرای دیسک) مِمو را نمی‌سوزاند؛ فراخوانیِ بعدی دوباره
 * می‌رود. «already exists» بلعیده می‌شود (رقیبِ بوتِ db.ts پس از پچ).
 */
export function ensureExchangeSchema(): Promise<boolean> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const { db } = await import('./db')
      let ok = true
      for (const stmt of DRIVE_EXCHANGE_DDL) {
        try {
          await db.$executeRawUnsafe(stmt)
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          if (!/already exists/i.test(msg)) {
            console.error('[drive-exchange-schema] DDL ناموفق (fail-soft):', msg.slice(0, 160))
            ok = false
          }
        }
      }
      // دور ۸۲ (گام ۳) — ستون‌های بستهٔ تصحیح هم‌زمانِ همین جدول می‌رسند:
      // کلاینتِ Prisma که ستونِ archived را می‌شناسد، روی نمونه‌های قدیمیِ
      // بدونِ آن می‌شکند؛ اینجا (پیش از مسیرها) ترمیم می‌شود. فایلِ خواهر
      // هیچ import ایستایی ندارد — حلقه نمی‌سازد.
      const { ensureExchangeArchiveSchema } = await import('./drive-exchange-archive-schema')
      const archiveOk = await ensureExchangeArchiveSchema()
      if (!archiveOk) ok = false
      // شکست → مِمو خالی می‌ماند تا فراخوانیِ بعدی دوباره تلاش کند
      if (!ok) ensurePromise = null
      return ok
    })()
  }
  return ensurePromise
}
