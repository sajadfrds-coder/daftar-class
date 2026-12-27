/**
 * ————————————————————————————————————————————————
 *  دور ۸۲ (گام ۲) — DDL ستون‌های آرشیو دفتر کل — drive-exchange-archive-schema.ts
 * ————————————————————————————————————————————————
 *  الگوی دور ۷۸: جدولِ موجود با CREATE TABLE IF NOT EXISTS ساخته نمی‌شود
 *  (رقیب از قبل هست) پس ستون‌های جدیدِ دور ۸۲ (archived/archivedAt) با
 *  ALTER TABLE خودشان را به نمونه‌های قدیمی می‌رسانند.
 *
 *  • تک‌منبعِ DDL ستون‌ها: DRIVE_EXCHANGE_ARCHIVE_DDL
 *  • idempotent: PRAGMA table_info اول چک می‌کند؛ ستونِ هست ALTER نمی‌خورد
 *  • fail-soft: شکست DDL مسیرهای اصلی را نمی‌شکند؛ مِمو می‌سوزد و دوباره می‌رود
 */

export const DRIVE_EXCHANGE_ARCHIVE_DDL: { stmt: string; column: string }[] = [
  {
    column: 'archived',
    stmt: 'ALTER TABLE `DriveExchange` ADD COLUMN `archived` INTEGER NOT NULL DEFAULT 0',
  },
  {
    column: 'archivedAt',
    stmt: 'ALTER TABLE `DriveExchange` ADD COLUMN `archivedAt` DATETIME',
  },
]

export const DRIVE_EXCHANGE_ARCHIVE_INDEX_DDL: string[] = [
  'CREATE INDEX IF NOT EXISTS `DriveExchange_archived_createdAt_idx` ON `DriveExchange` (`archived`, `createdAt`)',
]

/** مِموی پروسه‌ای — موفقیت فقط بارِ اولِ هر پروسه */
let archivePromise: Promise<boolean> | null = null

/**
 * رساندنِ ستون‌های آرشیو به جدولِ موجود — idempotent + fail-soft.
 * شکست مِمو را می‌سوزاند تا فراخوانیِ بعدی دوباره تلاش کند.
 */
export function ensureExchangeArchiveSchema(): Promise<boolean> {
  if (!archivePromise) {
    archivePromise = (async () => {
      const { db } = await import('./db')
      let ok = true
      try {
        const cols = (await db.$queryRawUnsafe(
          'PRAGMA table_info(`DriveExchange`)'
        )) as { name: string }[]
        const existing = new Set(cols.map((c) => String(c.name)))
        for (const ddl of DRIVE_EXCHANGE_ARCHIVE_DDL) {
          if (existing.has(ddl.column)) continue
          try {
            await db.$executeRawUnsafe(ddl.stmt)
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            // «duplicate column» یعنی رقیبِ هم‌زمان زودتر زد — بی‌خطر
            if (!/duplicate column/i.test(msg)) {
              console.error('[drive-exchange-archive] DDL ناموفق (fail-soft):', msg.slice(0, 160))
              ok = false
            }
          }
        }
        for (const idx of DRIVE_EXCHANGE_ARCHIVE_INDEX_DDL) {
          try {
            await db.$executeRawUnsafe(idx)
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            if (!/already exists/i.test(msg)) {
              console.error('[drive-exchange-archive] index ناموفق (fail-soft):', msg.slice(0, 160))
              ok = false
            }
          }
        }
      } catch (e) {
        console.error(
          '[drive-exchange-archive] PRAGMA ناموفق (fail-soft):',
          e instanceof Error ? e.message.slice(0, 160) : e
        )
        ok = false
      }
      if (!ok) archivePromise = null
      return ok
    })()
  }
  return archivePromise
}
