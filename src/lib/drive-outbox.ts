import { db } from '@/lib/db'
import { readStoredFile, isDriveKey } from '@/lib/storage'
import { getDrive } from '@/lib/settings'

/**
 * ————————————————————————————————————————————————
 *  دور ۷۹ (دی ۱۴۰۵) — صفٔ مقاوم درایو — drive-outbox.ts
 * ————————————————————————————————————————————————
 *
 *  مشکل: هر آپلود «گذرا» شکست‌خوردهٔ درایو تا امروز بی‌صدا گم می‌شد.
 *  دور ۷۳ فقط همان‌جا دو تلاش با فاصلهٔ ۱ ثانیه می‌زد (withDriveRetry)؛ اگر
 *  شبکه/سقف نرخِ گوگل بیش از یک ثانیه خراب بود، آینهٔ درایوی خودِ شاگرد
 *  هرگز ساخته نمی‌شد و شاگرد خبر نداشت — فایلش فقط روی درایو استاد/دیسک
 *  بود. تلگرام همین مشکل را با BotOutbox (دور ۷) حل کرده بود؛ این ماژول
 *  همان معماری را برای درایو می‌سازد:
 *
 *   ۱) جریان تحویل/ارسال، آینهٔ شکست‌خوردهٔ گذرا را enqueueDriveOutbox می‌کند
 *      (جریان اصلی همیشه سالم ادامه می‌یابد — fail-soft مطلق)
 *   ۲) زمان‌بندِ ۵دقیقه‌ایِ سرور drainDriveOutbox را صدا می‌زند
 *   ۳) بایت‌های فایل از کلیدِ ذخیره (drv-<id> درایو استاد یا hex.ext دیسک)
 *      بازیابی می‌شوند — کپی اصلی همیشه امن است
 *   ۴) موفقیت → sentAt + resultLink (+ ترمیم لینکِ دفتر کل دور ۷۸)
 *      خطای گذرا → backoff نمایی تا ۸ تلاش (۱د → ۵د → ۱۵د → ۳۰د → ۱س → ۳س → ۶س → ۱۲س)
 *      خطای همیشگی (توکن منقضی/شاگرد وصل نیست) → dead فوری
 *      بیش از ۷ روز معلق → dead (همان سیاستِ پیام‌های زمان‌دار)
 *
 *  اصول (هم‌قاموس بقیهٔ ماژول‌ها):
 *   • هیچ تابعی هرگز throw نمی‌کند — صفِ درایو جریان اصلی را نمی‌شکند
 *   • مرزِ تصمیمِ گذرا/همیشگی از خودِ پیاده‌سازی‌های آپلود می‌آید
 *     (uploadToStudentDrive/uploadToStudentDriveInbox علت را reason می‌دهند)
 *   • کلاینتِ قابل-تزریق برای تست (…With) — تست‌ها به دیتابیسِ زنده دست نمی‌زنند
 */

// ————————— ثابت‌ها و توابع خالص (قابل تست) —————————

/**
 * Backoff نمایی: ۱ دقیقه، ۵، ۱۵، ۳۰ دقیقه، ۱، ۳، ۶، ۱۲ ساعت.
 * ۸ پله ≈ ۲۳ ساعتِ تلاشِ مجددِ پخشیده — برای عبور از هر قطعیِ شبکه‌ای
 * معقولی کافی است؛ بعدش dead-letter.
 */
export const DRIVE_BACKOFF_MS: readonly number[] = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  3_600_000,
  3 * 3_600_000,
  6 * 3_600_000,
  12 * 3_600_000,
]

export const DRIVE_OUTBOX_MAX_ATTEMPTS = DRIVE_BACKOFF_MS.length

/** تاخیرِ تلاشِ nاُم (۰-مبنا) — null یعنی پله‌ای نیست و باید مرده شود */
export function backoffMsForAttempt(attempt: number): number | null {
  if (attempt < 0 || attempt >= DRIVE_BACKOFF_MS.length) return null
  return DRIVE_BACKOFF_MS[attempt]
}

/** بیشینهٔ عمرِ یک کارِ معلق — همان سیاستِ ۷روزهٔ پیام‌های زمان‌دار (۵۶) */
export const DRIVE_OUTBOX_MAX_AGE_MS = 7 * 24 * 3_600_000

/** علت‌های همیشگیِ آینهٔ درایو — تلاشِ مجدد بی‌فایده است؛ فوری dead */
export function isPermanentMirrorReason(reason?: string | null): boolean {
  return (
    reason === 'not-connected' ||
    reason === 'expired' ||
    reason === 'drive-not-configured'
  )
}

/** کلید یکتای کار — برای ضدتکرار در enqueue */
export function jobFingerprint(target: string, studentId?: string | null, filePath?: string | null): string {
  return `${target}|${studentId ?? ''}|${filePath ?? ''}`
}

// ————————— انواع ورودی/خروجی —————————

export type DriveOutboxTarget = 'studentMirror' | 'studentInbox'

export interface EnqueueDriveJob {
  target: DriveOutboxTarget
  studentId?: string | null
  taskId?: string | null
  /** ردیف DriveExchange که بعد از موفقیت لینکش ترمیم می‌شود (studentInbox) */
  exchangeId?: string | null
  /** کلید ذخیرهٔ برنامه — منبع بازیابی بایت‌ها (drv-… یا hex.ext) */
  filePath: string
  fileName: string
  mimeType?: string | null
  fileSize?: number | null
  /** عنوان تکلیف برای ساخت پوشهٔ تکلیف در درایو شاگرد (studentMirror) */
  taskTitle?: string | null
}

export interface DriveOutboxJobResult {
  ok: boolean
  link?: string
  folderLink?: string
  reason?: string
}

/** اجراکننده‌های قابل-تزریق (تست) — پیش‌فرض: خطوط لولهٔ واقعی */
export interface DriveOutboxExecutors {
  mirror: (
    studentId: string,
    buffer: Buffer,
    fileName: string,
    mime: string,
    taskTitle?: string | null
  ) => Promise<DriveOutboxJobResult>
  inbox: (
    studentId: string,
    buffer: Buffer,
    fileName: string,
    mime: string
  ) => Promise<DriveOutboxJobResult>
}

export interface DrainOutcome {
  considered: number
  sent: number
  scheduled: number
  dead: number
}

export interface DriveOutboxStats {
  pending: number
  dead: number
  sentLast7d: number
  oldestPendingMin: number | null
}

// ————————— کلاینتِ ساختاری (قابل-تزریق برای تست) —————————
// PrismaClient واقعی این شکل را ارضا می‌کند؛ تست‌ها یک stub کوچک همین
// قرارداد را می‌سازند — بدون هر گونه `any`.

/** شکلِ ردیفِ صف — هم‌قاموسِ جدول دور ۷۹ */
export interface DriveOutboxRow {
  id: string
  target: string
  studentId: string | null
  taskId: string | null
  exchangeId: string | null
  filePath: string
  fileName: string
  mimeType: string
  fileSize: number
  taskTitle: string | null
  attempts: number
  nextTryAt: Date
  lastError: string | null
  createdAt: Date
  sentAt: Date | null
  dead: boolean
  deadAt: Date | null
  resultLink: string | null
}

export interface DriveOutboxDelegate {
  findFirst(args: Record<string, unknown>): Promise<{ id: string } | null>
  create(args: Record<string, unknown>): Promise<{ id: string }>
  findMany(args: Record<string, unknown>): Promise<DriveOutboxRow[]>
  update(args: Record<string, unknown>): Promise<unknown>
  updateMany(args: Record<string, unknown>): Promise<unknown>
}

interface DriveExchangeDelegate {
  update(args: Record<string, unknown>): Promise<unknown>
}

export interface OutboxClient {
  driveOutbox: DriveOutboxDelegate
  driveExchange?: DriveExchangeDelegate
}

// ————————— enqueue (با کلاینت قابل-تزریق) —————————

/**
 * کارِ شکست‌خوردهٔ گذرا را به صف بگذار — هرگز throw نمی‌کند و هیچ‌وقت
 * ردیفِ تکراری نمی‌سازد (فینگرپرینت: target+student+filePath در حالتِ معلق).
 */
export async function enqueueDriveOutboxWith(
  client: OutboxClient,
  job: EnqueueDriveJob
): Promise<string | null> {
  try {
    if (!job.filePath) return null
    // ضدتکرار: کارِ معلقِ هم‌قاموس که هست، دوباره ساخته نمی‌شود
    const existing = await client.driveOutbox.findFirst({
      where: {
        target: job.target,
        studentId: job.studentId ?? null,
        filePath: job.filePath,
        sentAt: null,
        dead: false,
      },
      select: { id: true },
    })
    if (existing) return existing.id
    const row = await client.driveOutbox.create({
      data: {
        target: job.target,
        studentId: job.studentId ?? null,
        taskId: job.taskId ?? null,
        exchangeId: job.exchangeId ?? null,
        filePath: job.filePath,
        fileName: job.fileName,
        mimeType: job.mimeType || '',
        fileSize: job.fileSize || 0,
        taskTitle: job.taskTitle ?? null,
        nextTryAt: new Date(Date.now() + (backoffMsForAttempt(0) ?? 60_000)),
      },
    })
    return row.id
  } catch (e) {
    console.warn('[drive-outbox] enqueue ناموفق (fail-soft):', e instanceof Error ? e.message : e)
    return null
  }
}

/** پوشِ عمومی enqueue روی دیتابیس اصلی */
export async function enqueueDriveOutbox(job: EnqueueDriveJob): Promise<string | null> {
  return enqueueDriveOutboxWith(db as unknown as OutboxClient, job)
}

// ————————— بازیابی بایت‌ها —————————

/**
 * بایت‌های کار را از کلیدِ ذخیره بازیابی کن.
 *   hex.ext (لوکال) → خواندن از دیسک؛ نبود = همیشگی (فایل پاک شده)
 *   drv-… (درایو استاد) → دانلود؛ شکست = گذرا (شبکه) — درایو بعداً برمی‌گردد
 * درایوِ استاد وصل نیست → گذرا (نه dead) — با اتصالِ دوباره ادامه می‌یابد.
 */
async function loadJobBytes(filePath: string): Promise<{ buf: Buffer | null; permanentMissing: boolean }> {
  if (!isDriveKey(filePath)) {
    const f = await readStoredFile(filePath)
    // فایل لوکال نبود → برای همیشه نیست (دیسک پاک/بازیافت سندباکس) → dead
    return { buf: f?.buffer ?? null, permanentMissing: !f }
  }
  // کلید درایو: بدونِ اتصالِ درایوِ استاد نمی‌شود دانلود کرد → گذرا
  const drive = await getDrive()
  if (!drive?.refreshToken) return { buf: null, permanentMissing: false }
  try {
    const f = await readStoredFile(filePath)
    // دانلود ناموفق = موقت (شبکه)؛ فایلِ واقعاً حذف‌شده با انقضای ۷روزه می‌میرد
    return { buf: f?.buffer ?? null, permanentMissing: false }
  } catch {
    return { buf: null, permanentMissing: false }
  }
}

// ————————— drain (با کلاینت و اجراکنندهٔ قابل-تزریق) —————————

const DEFAULT_EXECUTORS: DriveOutboxExecutors = {
  async mirror(studentId, buffer, fileName, mime, taskTitle) {
    const { uploadToStudentDrive } = await import('@/lib/student-drive')
    const r = await uploadToStudentDrive(studentId, buffer, fileName, mime, taskTitle || 'tarea')
    return { ok: r.ok, link: r.link, folderLink: r.folderLink, reason: r.reason }
  },
  async inbox(studentId, buffer, fileName, mime) {
    const { uploadToStudentDriveInbox } = await import('@/lib/drive-exchange')
    const r = await uploadToStudentDriveInbox(studentId, buffer, fileName, mime)
    return { ok: r.ok, link: r.link, folderLink: r.folderLink, reason: r.reason }
  },
}

/** ترمیم لینک آینهٔ دفتر کل بعد از موفقیت studentInbox — fail-soft */
async function repairExchangeMirror(
  client: OutboxClient,
  exchangeId: string,
  link: string,
  folderLink?: string
): Promise<void> {
  try {
    if (!client.driveExchange) return
    await client.driveExchange.update({
      where: { id: exchangeId },
      data: {
        studentDriveLink: link,
        ...(folderLink ? { studentFolderLink: folderLink } : {}),
      },
    })
  } catch {
    /* دفتر کل ترمیم نشد — بی‌اهمیت؛ خودِ صف موفق بوده */
  }
}

/**
 * تخلیهٔ صف: کارهای سررسیده را اجرا می‌کند.
 * ترتیب: (۱) جاروی انقضای ۷روزه (۲) کارهای due (۳) اجرای تک‌تک با
 * به‌روزرسانیِ sent/dead/nextTryAt. همیشه صفر-exception — زمان‌بند با
 * .catch صدا می‌زند ولی خودِ تابع هم مقاوم است.
 *
 * opts.loadBytes — بارگذارِ قابل-تزریق برای تست: null یعنی «منبع همیشه رفته»
 * (در مسیر واقعی تفکیکِ گذرا/همیشگی را loadJobBytes می‌کند).
 */
export async function drainDriveOutboxWith(
  client: OutboxClient,
  opts?: {
    limit?: number
    exec?: DriveOutboxExecutors
    loadBytes?: (filePath: string) => Promise<Buffer | null>
  }
): Promise<DrainOutcome> {
  const out: DrainOutcome = { considered: 0, sent: 0, scheduled: 0, dead: 0 }
  try {
    // (۱) جاروی انقضا — معلقِ بیش از ۷ روز مرده می‌شود (ضد-زامبی)
    const ageCutoff = new Date(Date.now() - DRIVE_OUTBOX_MAX_AGE_MS)
    const sweep = (await client.driveOutbox.updateMany({
      where: { sentAt: null, dead: false, createdAt: { lt: ageCutoff } },
      data: { dead: true, deadAt: new Date(), lastError: 'منقضی — بیش از ۷ روز معلق بود (دور ۷۹)' },
    })) as { count: number }
    out.dead += sweep?.count ?? 0

    // (۲) کارهای سررسیده — قدیمی‌ها اول
    const due = await client.driveOutbox.findMany({
      where: { sentAt: null, dead: false, nextTryAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: opts?.limit ?? 10,
    })
    out.considered = due.length
    if (due.length === 0) return out

    const exec = { ...DEFAULT_EXECUTORS, ...(opts?.exec ?? {}) }

    /** شکستِ گذرا → پلهٔ بعدی backoff یا dead-letter */
    const markTransient = async (row: DriveOutboxRow, reason: string): Promise<void> => {
      const attempts = row.attempts + 1
      // پلهٔ بعدی با شمارِ شکست‌های کامل‌شده جلو می‌رود: شکستِ اول → پلهٔ ۱ (۵د)
      // ... شکستِ هشتم → پله‌ای نیست → dead-letter (جمعاً ۸ تلاش، همان BotOutbox)
      const backoff = backoffMsForAttempt(attempts)
      if (backoff === null) {
        await client.driveOutbox
          .update({
            where: { id: row.id },
            data: {
              dead: true,
              deadAt: new Date(),
              attempts,
              lastError: `پایان تلاش‌ها (${attempts}): ${reason.slice(0, 120)}`,
            },
          })
          .catch(() => {})
        out.dead += 1
        return
      }
      await client.driveOutbox
        .update({
          where: { id: row.id },
          data: { attempts, nextTryAt: new Date(Date.now() + backoff), lastError: reason.slice(0, 200) },
        })
        .catch(() => {})
      out.scheduled += 1
    }

    for (const row of due) {
      // بایت‌ها — منبعِ همیشگی-رفته همین‌جا دفن می‌شود؛ در دسترس‌نبودنِ
      // موقت (درایو استاد وصل نیست/شبکه) «گذرا» است و backoff می‌خورد
      let buf: Buffer | null
      let permanentMissing = false
      if (opts?.loadBytes) {
        buf = await opts.loadBytes(row.filePath).catch(() => null)
        permanentMissing = buf === null
      } else {
        const r = await loadJobBytes(row.filePath)
        buf = r.buf
        permanentMissing = r.permanentMissing
      }
      if (permanentMissing) {
        await client.driveOutbox
          .update({
            where: { id: row.id },
            data: {
              dead: true,
              deadAt: new Date(),
              attempts: row.attempts + 1,
              lastError: 'فایل منبع پیدا نشد (حذف/بازیافت)',
            },
          })
          .catch(() => {})
        out.dead += 1
        continue
      }
      if (!buf) {
        await markTransient(row, 'منبع بایت در دسترس نیست (درایو استاد/شبکه)')
        continue
      }

      // اجرا بر اساس هدف
      let r: DriveOutboxJobResult
      try {
        r =
          row.target === 'studentInbox'
            ? await exec.inbox(row.studentId || '', buf, row.fileName, row.mimeType)
            : await exec.mirror(row.studentId || '', buf, row.fileName, row.mimeType, row.taskTitle)
      } catch (e) {
        r = { ok: false, reason: e instanceof Error ? e.message : 'خطای اجرا' }
      }

      // موفقیت
      if (r.ok) {
        await client.driveOutbox
          .update({
            where: { id: row.id },
            data: {
              sentAt: new Date(),
              attempts: row.attempts + 1,
              lastError: null,
              resultLink: r.link ?? null,
            },
          })
          .catch(() => {})
        out.sent += 1
        // studentInbox موفق → ترمیم لینک‌های دفتر کل (دور ۷۸) — fail-soft
        if (row.target === 'studentInbox' && row.exchangeId && r.link) {
          await repairExchangeMirror(client, row.exchangeId, r.link, r.folderLink)
        }
        continue
      }

      // شکستِ همیشگی → dead فوری (توکن مرده: شاگرد باید دوباره وصل شود)
      if (isPermanentMirrorReason(r.reason)) {
        await client.driveOutbox
          .update({
            where: { id: row.id },
            data: {
              dead: true,
              deadAt: new Date(),
              attempts: row.attempts + 1,
              lastError: `همیشگی: ${r.reason}`,
            },
          })
          .catch(() => {})
        out.dead += 1
        continue
      }

      // شکستِ گذرا → پلهٔ بعدی backoff یا dead-letter
      await markTransient(row, r.reason || 'نامشخص')
    }
    if (out.sent + out.dead + out.scheduled > 0) {
      console.log(`[drive-outbox] drain: ${out.sent} رسیده، ${out.scheduled} زمان‌بندی‌شده، ${out.dead} مرده`)
    }
    return out
  } catch (e) {
    console.warn('[drive-outbox] drain شکست خورد (fail-soft):', e instanceof Error ? e.message : e)
    return out
  }
}

/** پوشِ عمومی drain روی دیتابیس اصلی (زمان‌بند هر ۵ دقیقه) */
export async function drainDriveOutbox(limit = 10): Promise<DrainOutcome> {
  return drainDriveOutboxWith(db as unknown as OutboxClient, { limit })
}

// ————————— آمار و فهرست (مسیر /api/drive-outbox) —————————

export async function driveOutboxStatsWith(client: OutboxClient): Promise<DriveOutboxStats> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3_600_000)
  const [pending, dead, sentRecent, oldest] = await Promise.all([
    client.driveOutbox.findMany({ where: { sentAt: null, dead: false }, select: { createdAt: true } }),
    client.driveOutbox.findMany({ where: { dead: true }, select: { id: true } }),
    client.driveOutbox.findMany({ where: { sentAt: { gte: weekAgo } }, select: { id: true } }),
    client.driveOutbox.findMany({
      where: { sentAt: null, dead: false },
      orderBy: { createdAt: 'asc' },
      take: 1,
    }),
  ])
  const oldestPendingMin =
    oldest.length > 0
      ? Math.max(0, Math.round((Date.now() - new Date(oldest[0].createdAt).getTime()) / 60_000))
      : null
  return { pending: pending.length, dead: dead.length, sentLast7d: sentRecent.length, oldestPendingMin }
}

export async function driveOutboxStats(): Promise<DriveOutboxStats> {
  return driveOutboxStatsWith(db as unknown as OutboxClient)
}

export interface DriveOutboxListItem {
  id: string
  target: string
  studentId: string | null
  studentName: string | null
  taskId: string | null
  exchangeId: string | null
  fileName: string
  filePath: string
  fileSize: number
  attempts: number
  nextTryAt: string
  lastError: string | null
  createdAt: string
  sentAt: string | null
  dead: boolean
  resultLink: string | null
}

export async function listDriveOutboxWith(
  client: OutboxClient,
  opts?: { state?: 'pending' | 'dead' | 'sent'; limit?: number }
): Promise<DriveOutboxListItem[]> {
  const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 300)
  const where =
    opts?.state === 'pending'
      ? { sentAt: null, dead: false }
      : opts?.state === 'dead'
        ? { dead: true }
        : opts?.state === 'sent'
          ? { sentAt: { not: null } }
          : {}
  const rows = await client.driveOutbox.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit,
  })
  return rows.map((r) => ({
    id: r.id,
    target: r.target,
    studentId: r.studentId,
    studentName: null, // در مسیر API با join پر می‌شود
    taskId: r.taskId,
    exchangeId: r.exchangeId,
    fileName: r.fileName,
    filePath: r.filePath,
    fileSize: r.fileSize,
    attempts: r.attempts,
    nextTryAt: new Date(r.nextTryAt).toISOString(),
    lastError: r.lastError,
    createdAt: new Date(r.createdAt).toISOString(),
    sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null,
    dead: r.dead,
    resultLink: r.resultLink,
  }))
}

export async function listDriveOutbox(opts?: { state?: 'pending' | 'dead' | 'sent'; limit?: number }): Promise<DriveOutboxListItem[]> {
  return listDriveOutboxWith(db as unknown as OutboxClient, opts)
}
