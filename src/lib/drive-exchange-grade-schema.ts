/**
 * ————————————————————————————————————————————————
 *  دور ۸۵ — DDL ستون‌های نمرهٔ سند — drive-exchange-grade-schema.ts
 * ————————————————————————————————————————————————
 *  الگوی دور ۸۲ (archived/archivedAt): جدولِ DriveExchange از قبل موجود است،
 *  پس ستون‌های نمرهٔ سند (grade/gradedAt/gradedBy/feedback) با ALTER TABLE
 *  خودشان را به دیتابیس‌های قدیمی می‌رسانند.
 *
 *  • تک‌منبعِ DDL ستون‌ها: DRIVE_EXCHANGE_GRADE_DDL
 *  • idempotent: PRAGMA table_info اول چک می‌کند؛ ستونِ هست ALTER نمی‌خورد
 *  • fail-soft: شکست DDL مسیرهای اصلی را نمی‌شکند؛ مِمو می‌سوزد و دوباره می‌رود
 */

export const DRIVE_EXCHANGE_GRADE_DDL: { stmt: string; column: string }[] = [
  {
    column: 'grade',
    stmt: 'ALTER TABLE `DriveExchange` ADD COLUMN `grade` INTEGER',
  },
  {
    column: 'gradedAt',
    stmt: 'ALTER TABLE `DriveExchange` ADD COLUMN `gradedAt` DATETIME',
  },
  {
    column: 'gradedBy',
    stmt: 'ALTER TABLE `DriveExchange` ADD COLUMN `gradedBy` TEXT',
  },
  {
    column: 'feedback',
    stmt: 'ALTER TABLE `DriveExchange` ADD COLUMN `feedback` TEXT',
  },
]

/** مِموی پروسه‌ای — موفقیت فقط بارِ اولِ هر پروسه */
let gradePromise: Promise<boolean> | null = null

/**
 * رساندنِ ستون‌های نمرهٔ سند به جدولِ موجود — idempotent + fail-soft.
 * شکست مِمو را می‌سوزاند تا فراخوانیِ بعدی دوباره تلاش کند.
 */
export function ensureExchangeGradeSchema(): Promise<boolean> {
  if (!gradePromise) {
    gradePromise = (async () => {
      const { db } = await import('./db')
      let ok = true
      try {
        const cols = (await db.$queryRawUnsafe(
          'PRAGMA table_info(`DriveExchange`)'
        )) as { name: string }[]
        const existing = new Set(cols.map((c) => String(c.name)))
        for (const ddl of DRIVE_EXCHANGE_GRADE_DDL) {
          if (existing.has(ddl.column)) continue
          try {
            await db.$executeRawUnsafe(ddl.stmt)
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            // «duplicate column» یعنی رقیبِ هم‌زمان زودتر زد — بی‌خطر
            if (!/duplicate column/i.test(msg)) {
              console.error('[drive-exchange-grade] DDL ناموفق (fail-soft):', msg.slice(0, 160))
              ok = false
            }
          }
        }
      } catch (e) {
        console.error(
          '[drive-exchange-grade] PRAGMA ناموفق (fail-soft):',
          e instanceof Error ? e.message.slice(0, 160) : e
        )
        ok = false
      }
      if (!ok) gradePromise = null
      return ok
    })()
  }
  return gradePromise
}
