import { db } from '@/lib/db'
import { faDigits } from '@/lib/jalali'
import { notifyStudentTaskResult } from '@/lib/homework-notify'  // دور ۸۴ — قیفِ مقاومِ نتیجه
import { tehranDayKey } from '@/lib/tz'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۱ — صفٔ بازبینی استاد — grading-queue.ts
 * ————————————————————————————————————————————————
 *
 *  مشکلِ پایه: تحویل‌های «منتظر بررسی» فقط در فهرستِ بزرگِ تکالیف دیده می‌شدند؛
 *  استاد باید بین همهٔ تکالیف همهٔ شاگردها می‌گشت و تک‌تک باز می‌کرد. با چند
 *  شاگردِ فعال، قدیمی‌ترین تحویل‌ها زیرِ تازه‌ها دفن می‌شدند و پاسخِ استاد
 *  کند می‌شد — و هیچ ابزاری برای «بررسی گروهی» یا «برگشت برای اصلاح» نبود.
 *
 *  این ماژول سه چیز می‌دهد:
 *   ۱) listGradingQueue — تحویل‌های بی‌بازبینی، قدیمی‌ترین اول، با سنِ انتظار،
 *      شمار فایل‌ها، نشانِ برگشتیِ قبلی و لینک‌های درایو (استاد + آینهٔ شاگرد)
 *   ۲) bulkCheck — علامت‌زدنِ گروهیِ «بررسی شد» (بدون نمره؛ نمره‌گذاری فردی
 *      در دیالوگ بررسی می‌ماند) + اعلان تلگرامِ شاگرد (fail-soft، همان ماتریس
 *      اطلاع‌رسانیِ مسیرِ تک‌تکی در api/tasks/[id])
 *   ۳) bulkReturn — «بازگشت برای اصلاح»: وضعیت به pending برمی‌گردد،
 *      submission.returnedAt/revisionNote ثبت می‌شود، شاگرد با تلگرام و
 *      بنرِ کارتِ وب خبر می‌شود، TaskEdit لاگ می‌شود. هیچ فایلی حذف نمی‌شود.
 *
 *  اصول:
 *   • کمکی‌های نمایشیِ خالص (queueAgeMin/agingLabel/…) — قابل تست بدون DB
 *   • هر کنشِ گروهی مالکیتِ شاگردِ استادِ غیرمالک را رعایت می‌کند
 *   • شکستِ اعلان هرگز خودِ کنش را نمی‌شکند (هم‌قاموس بقیهٔ ماژول‌ها)
 */

// ————————— کمکی‌های خالصِ نمایش —————————

/** سنِ انتظار به دقیقه (حداقل ۰) */
export function queueAgeMin(submittedAt: Date | string, now: Date = new Date()): number {
  const t = typeof submittedAt === 'string' ? new Date(submittedAt) : submittedAt
  const ms = now.getTime() - t.getTime()
  return Math.max(0, Math.floor(ms / 60_000))
}

/** دقیقه → متن فارسیِ خوانا: «۳۲ دقیقه»، «۵ ساعت»، «۲ روز» */
export function agingLabel(min: number): string {
  if (min < 60) return `${faDigits(min)} دقیقه`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${faDigits(hours)} ساعت`
  const days = Math.floor(hours / 24)
  return `${faDigits(days)} روز`
}

/**
 * شدتِ انتظار برای رنگِ ردیف: fresh (<۲س)، warm (<۱۲س)، aging (<۲۴س)، stale (≥۲۴س)
 */
export type AgingLevel = 'fresh' | 'warm' | 'aging' | 'stale'

export function agingLevel(min: number): AgingLevel {
  if (min < 120) return 'fresh'
  if (min < 720) return 'warm'
  if (min < 1440) return 'aging'
  return 'stale'
}

/**
 * متن تلگرامِ «بازگشت برای اصلاح» به شاگرد — هم‌قاموسِ لحنِ ربات.
 * اگر یادداشت باشد داخل نقل‌قول می‌آید.
 */
export function buildReturnTelegramText(
  studentName: string,
  taskTitle: string,
  note: string | null
): string {
  const lines = [
    `سلام ${studentName}!`,
    '',
    `تکلیف «${taskTitle}» برای اصلاح به تو برگشت داده شد.`,
  ]
  if (note && note.trim()) {
    lines.push('', `📝 یادداشت استاد: «${note.trim()}»`)
  }
  lines.push(
    '',
    'می‌توانی نسخهٔ اصلاح‌شده را از همان کارتِ تکلیف (وب یا ربات) دوباره بفرستی.'
  )
  return lines.join('\n')
}

/** متن تلگرامِ «بررسی شد» برای کنشِ گروهی (بدون نمرهٔ فردی) */
export function buildBulkCheckedTelegramText(studentName: string, taskTitle: string): string {
  return [
    `سلام ${studentName}!`,
    '',
    `✅ تکلیف «${taskTitle}» بررسی شد.`,
    'برای دیدن بازخورد کامل، کارتِ تکلیف را در پنل باز کن.',
  ].join('\n')
}

/** سقف یادداشت اصلاحی — هم‌قاموسِ سقفِ feedback در بررسیِ تکی */
export const REVISION_NOTE_MAX = 2000

export function sanitizeRevisionNote(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return null
  return s.slice(0, REVISION_NOTE_MAX)
}

// ————————— دور ۹۱: بستهٔ تصحیح صف (ZIP) —————————

/** سقف تکلیف‌های هر بستهٔ صف — هم‌قاموسِ کنش‌های گروهیِ parseQueueAction */
export const QUEUE_ARCHIVE_MAX_TASKS = 50

/** نامِ مدخلِ فهرست داخل ZIP — CSV با BOM تا اکسلِ فارسی درست باز کند */
export const QUEUE_MANIFEST_NAME = 'فهرست-بسته.csv'

/** ستون‌های فهرست — ترتیبِ خواندنی برای استاد */
export const QUEUE_MANIFEST_HEADERS: readonly string[] = [
  'شاگرد',
  'تکلیف',
  'نوبت',
  'زمان تحویل',
  'شمار فایل',
  'حجم کل',
  'منتظر مانده',
  'یادداشت شاگرد',
]

/** یک ردیفِ فهرست — همهٔ فیلدها متن/عددِ نهایی (خالص و قابل تست) */
export interface QueueManifestRow {
  studentName: string
  taskTitle: string
  attemptNo: number
  submittedAtLabel: string
  fileCount: number
  totalBytesLabel: string
  ageLabel: string
  note: string | null
}

/**
 * نامِ مدخلِ ZIP یک فایلِ تحویل — «شاگرد/تکلیف/فایل» (پوشه به ازای هر
 * تکلیف؛ تحویلِ چندفایلیِ یک تکلیف کنارِ هم می‌مانند). قطعه‌های تهی
 * fallback می‌گیرند؛ پاک‌سازیِ نهایی (پیمایش مسیر/کنترل‌کاراکتر) در
 * buildZip با cleanSegment قطعه‌به‌قطعه انجام می‌شود.
 */
export function queueZipEntryPath(studentName: string, taskTitle: string, fileName: string): string {
  const student = (studentName || '').trim() || 'شاگرد'
  const task = (taskTitle || '').trim() || 'تکلیف'
  const file = (fileName || '').trim() || 'documento'
  return `${student}/${task}/${file}`
}

/** یک خانهٔ CSV به قاعدهٔ RFC 4180 — نقل‌قول فقط وقتی لازم است */
export function csvCell(v: string | number | null): string {
  const s = v == null ? '' : String(v)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/** متنِ CSV فهرستِ بسته — سرصفحه + یک ردیف به ازای هر تحویلِ نشسته (CRLF) */
export function manifestCsv(rows: readonly QueueManifestRow[]): string {
  const lines = [QUEUE_MANIFEST_HEADERS.join(',')]
  for (const r of rows) {
    lines.push(
      [
        csvCell(r.studentName),
        csvCell(r.taskTitle),
        csvCell(faDigits(r.attemptNo)),
        csvCell(r.submittedAtLabel),
        csvCell(faDigits(r.fileCount)),
        csvCell(r.totalBytesLabel),
        csvCell(r.ageLabel),
        csvCell(r.note ?? ''),
      ].join(',')
    )
  }
  return lines.join('\r\n') + '\r\n'
}

/** نامِ فارسی بستهٔ صف — «بستهٔ-صف-YYYY-MM-DD.zip» از دیوارِ تهران */
export function queueZipName(now: Date = new Date()): string {
  return `بستهٔ-صف-${tehranDayKey(now)}.zip`
}

/** پارس/اعتبارسنجیِ شناسه‌های بستهٔ صف — هم‌قاعدهٔ کنش‌های گروهی صف */
export function parseQueueArchiveIds(raw: unknown): { ids: string[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ids: [], error: 'فهرست تکالیف خالی است' }
  if (raw.length > QUEUE_ARCHIVE_MAX_TASKS) {
    return { ids: [], error: 'حداکثر ۵۰ تکلیف در هر بسته' }
  }
  const ids = raw.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 64)
  if (ids.length === 0) return { ids: [], error: 'شناسه‌های تکلیف نامعتبر است' }
  return { ids }
}

// ————————— انواعِ ردیفِ صف —————————

export interface QueueRow {
  taskId: string
  taskTitle: string
  studentId: string
  studentName: string
  submittedAt: string
  ageMin: number
  ageLabel: string
  ageLevel: AgingLevel
  attemptNo: number
  everReturned: boolean
  lastReturnedAt: string | null
  revisionNote: string | null
  fileCount: number
  fileNames: string[]
  hasFeedbackAudio: boolean
  driveLink: string | null
  studentDriveLink: string | null
  note: string | null
  quality: number | null
  // دور ۸۳ — وضعیت آینهٔ درایو: شمار کارهای معلق/مردهٔ صف مقاوم برای همین تکلیف
  drivePending: number
  driveDead: number
  driveStatus: DriveMirrorStatus
}

/** دور ۸۳ — وضعیت آینهٔ درایوِ یک تحویل */
export type DriveMirrorStatus = 'none' | 'ok' | 'pending' | 'dead'

/** خالص — از ردیف‌های خامِ درایو-اوت‌باکس، وضعیت هر تکلیف را درمی‌آورد (قابل تست) */
export function driveMirrorStatusOf(
  dead: number,
  pending: number,
  hasTeacherLink: boolean
): DriveMirrorStatus {
  if (dead > 0) return 'dead'
  if (pending > 0) return 'pending'
  return hasTeacherLink ? 'ok' : 'none'
}

export interface QueueStats {
  total: number
  staleCount: number
  oldestAgeMin: number | null
  oldestAgeLabel: string | null
  returnedCount: number
}

// ————————— لیست صف —————————

export async function listGradingQueue(now: Date = new Date()): Promise<{
  rows: QueueRow[]
  stats: QueueStats
}> {
  const tasks = await db.task.findMany({
    where: { status: 'submitted' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      studentId: true,
      student: { select: { name: true } },
      submission: {
        select: {
          submittedAt: true,
          attemptNo: true,
          returnedAt: true,
          revisionNote: true,
          note: true,
          quality: true,
          driveLink: true,
          studentDriveLink: true,
          files: { orderBy: { fileNumber: 'asc' }, select: { fileName: true } },
        },
      },
    },
  })

  const rows: QueueRow[] = []
  for (const t of tasks) {
    const sub = t.submission
    if (!sub?.submittedAt) continue
    const age = queueAgeMin(sub.submittedAt, now)
    rows.push({
      taskId: t.id,
      taskTitle: t.title,
      studentId: t.studentId,
      studentName: t.student.name,
      submittedAt: sub.submittedAt.toISOString(),
      ageMin: age,
      ageLabel: agingLabel(age),
      ageLevel: agingLevel(age),
      attemptNo: sub.attemptNo ?? 1,
      everReturned: Boolean(sub.returnedAt),
      lastReturnedAt: sub.returnedAt?.toISOString() ?? null,
      revisionNote: sub.revisionNote ?? null,
      fileCount: sub.files.length,
      fileNames: sub.files.map((f) => f.fileName),
      hasFeedbackAudio: false,
      driveLink: sub.driveLink ?? null,
      studentDriveLink: sub.studentDriveLink ?? null,
      note: sub.note ?? null,
      quality: sub.quality ?? null,
      drivePending: 0,
      driveDead: 0,
      driveStatus: 'none',
    })
  }
  // قدیمی‌ترین اول — هدفِ اصلیِ صف
  rows.sort((a, b) => b.ageMin - a.ageMin)

  // دور ۸۳ — وضعیت آینهٔ درایو برای هر تحویل: از صفٔ مقاوم (در صف / مرده / رسیده)
  const taskIds = rows.map((r) => r.taskId)
  const driveByTask = new Map<string, { pending: number; dead: number }>()
  if (taskIds.length > 0) {
    const outs = await db.driveOutbox.findMany({
      where: { taskId: { in: taskIds } },
      select: { taskId: true, dead: true, sentAt: true },
    })
    for (const o of outs) {
      if (!o.taskId) continue // کارِ بی‌تکلیف (لینک مستقیم) — به صف بازبینی تعلق ندارد
      const agg = driveByTask.get(o.taskId) ?? { pending: 0, dead: 0 }
      if (!o.sentAt) {
        if (o.dead) agg.dead++
        else agg.pending++
      }
      driveByTask.set(o.taskId, agg)
    }
  }
  for (const r of rows) {
    const agg = driveByTask.get(r.taskId) ?? { pending: 0, dead: 0 }
    r.drivePending = agg.pending
    r.driveDead = agg.dead
    r.driveStatus = driveMirrorStatusOf(agg.dead, agg.pending, Boolean(r.driveLink))
  }

  const oldest = rows.length > 0 ? rows[0].ageMin : null
  const stats: QueueStats = {
    total: rows.length,
    staleCount: rows.filter((r) => r.ageLevel === 'stale').length,
    oldestAgeMin: oldest,
    oldestAgeLabel: oldest !== null ? agingLabel(oldest) : null,
    returnedCount: rows.filter((r) => r.everReturned).length,
  }
  return { rows, stats }
}

// ————————— کنش‌های گروهی —————————

export interface BulkResult {
  done: string[]
  skipped: { taskId: string; reason: string }[]
}

/**
 * مالکیت — استادِ غیرمالک فقط شاگردِ خودش. خروجی: مجموعهٔ شناسه‌های مجاز
 * (شاگردِ بی‌استاد مشترک است و برای همه دیده می‌شود — هم‌قاموسِ drive-outbox).
 */
export async function allowedStudentIdsFor(teacherId: string | null): Promise<Set<string> | null> {
  if (!teacherId) return null // مالک — همه
  const rows = await db.student.findMany({
    where: { OR: [{ teacherId: null }, { teacherId }] },
    select: { id: true },
  })
  return new Set(rows.map((r) => r.id))
}

export async function bulkCheckTasks(
  taskIds: string[],
  allowed: Set<string> | null,
  notify: boolean
): Promise<BulkResult> {
  const done: string[] = []
  const skipped: BulkResult['skipped'] = []
  for (const id of taskIds) {
    const task = await db.task.findUnique({
      where: { id },
      select: {
        id: true, status: true, title: true, studentId: true,
        student: { select: { name: true, telegramChatId: true, permissions: true, notifPrefs: true } },
        submission: { select: { submittedAt: true } },
      },
    })
    if (!task) {
      skipped.push({ taskId: id, reason: 'پیدا نشد' })
      continue
    }
    if (allowed && !allowed.has(task.studentId)) {
      skipped.push({ taskId: id, reason: 'شاگردِ تو نیست' })
      continue
    }
    if (task.status !== 'submitted' || !task.submission?.submittedAt) {
      skipped.push({ taskId: id, reason: 'تحویلی در انتظار بررسی نیست' })
      continue
    }
    await db.task.update({ where: { id }, data: { status: 'checked' } })
    await db.submission.update({
      where: { taskId: id },
      data: { checkedAt: new Date() },
    }).catch(() => {})
    await db.taskEdit.create({
      data: { taskId: id, summary: 'بررسی شد (صفٔ بازبینی — گروهی)' },
    }).catch(() => {})

    if (notify) {
      const s = task.student
      // دور ۸۴ — قیفِ مقاوم: گیتِ ماتریس داخلِ قیف است و شکستِ مستقیم به صفِ BotOutbox می‌رود
      void notifyStudentTaskResult(
        { telegramChatId: s.telegramChatId, notifPrefs: s.notifPrefs },
        { studentName: s.name, taskTitle: task.title, kind: 'checked-bulk' }
      )
    }
    done.push(id)
  }
  return { done, skipped }
}

export async function bulkReturnTasks(
  taskIds: string[],
  note: string | null,
  allowed: Set<string> | null,
  notify: boolean
): Promise<BulkResult> {
  const done: string[] = []
  const skipped: BulkResult['skipped'] = []
  const now = new Date()
  for (const id of taskIds) {
    const task = await db.task.findUnique({
      where: { id },
      select: {
        id: true, status: true, title: true, studentId: true,
        student: { select: { name: true, telegramChatId: true, permissions: true, notifPrefs: true } },
        submission: { select: { submittedAt: true } },
      },
    })
    if (!task) {
      skipped.push({ taskId: id, reason: 'پیدا نشد' })
      continue
    }
    if (allowed && !allowed.has(task.studentId)) {
      skipped.push({ taskId: id, reason: 'شاگردِ تو نیست' })
      continue
    }
    if (task.status !== 'submitted' || !task.submission?.submittedAt) {
      skipped.push({ taskId: id, reason: 'تحویلی در انتظار بررسی نیست' })
      continue
    }

    await db.task.update({ where: { id }, data: { status: 'pending' } })
    await db.submission.update({
      where: { taskId: id },
      data: { returnedAt: now, revisionNote: note },
    }).catch(() => {})
    await db.taskEdit.create({
      data: { taskId: id, summary: note ? `برگشت برای اصلاح — «${note}»` : 'برگشت برای اصلاح' },
    }).catch(() => {})

    if (notify) {
      const s = task.student
      // دور ۸۴ — قیفِ مقاومِ برگشت: هم‌متنِ buildReturnTelegramText ولی با fallback صف
      void notifyStudentTaskResult(
        { telegramChatId: s.telegramChatId, notifPrefs: s.notifPrefs },
        { studentName: s.name, taskTitle: task.title, kind: 'returned', revisionNote: note }
      )
    }
    done.push(id)
  }
  return { done, skipped }
}

// دور ۸۴ — گاردِ اطلاع‌رسانیِ شاگرد به قیفِ مشترکِ homework-notify منتقل شد
// (studentResultGateAllowed) — یک گیت برای همهٔ مسیرها تا دوباره از هم جدا نشوند.

// ————————— خط زمانی تکلیف (ادغام‌گرِ خالص + کوئری) —————————

export type TimelineKind =
  | 'submitted'
  | 'checked'
  | 'returned'
  | 'history'
  | 'edit'
  | 'exchange-in'
  | 'exchange-out'
  | 'mirror-pending'

export interface TimelineEvent {
  id: string
  kind: TimelineKind
  at: string
  title: string
  detail: string | null
  link: string | null
}

/** ادغامِ خالصِ رویدادها — مرتبِ نزولی بر اساس زمان؛ تکراری‌ها نه */
export function mergeTimelineEvents(
  events: TimelineEvent[],
  now: Date = new Date()
): TimelineEvent[] {
  const valid = events.filter((e) => {
    const t = new Date(e.at)
    return !isNaN(t.getTime()) && t.getTime() <= now.getTime() + 60_000
  })
  valid.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  return valid
}

export async function buildTaskTimeline(taskId: string): Promise<TimelineEvent[] | null> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
      submission: {
        select: {
          submittedAt: true,
          checkedAt: true,
          returnedAt: true,
          revisionNote: true,
          attemptNo: true,
          quality: true,
          driveLink: true,
          studentDriveLink: true,
        },
      },
      edits: { select: { id: true, summary: true, at: true } },
      history: {
        select: { id: true, attemptNo: true, fileName: true, driveLink: true, createdAt: true, note: true },
      },
      driveExchanges: {
        select: { id: true, direction: true, fileName: true, createdAt: true, teacherDriveLink: true, studentDriveLink: true, mimeType: true },
      },
      driveOutbox: {
        select: { id: true, fileName: true, createdAt: true, dead: true, sentAt: true, attempts: true },
      },
    },
  })
  if (!task) return null

  const events: TimelineEvent[] = []

  events.push({
    id: 'created',
    kind: 'edit',
    at: task.createdAt.toISOString(),
    title: 'تکلیف ساخته شد',
    detail: task.title,
    link: null,
  })

  const sub = task.submission
  if (sub?.submittedAt) {
    events.push({
      id: 'sub',
      kind: 'submitted',
      at: sub.submittedAt.toISOString(),
      title: `تحویل شمارهٔ ${faDigits(sub.attemptNo ?? 1)} ثبت شد`,
      detail: sub.driveLink ? 'فایل روی درایو استاد' : null,
      link: sub.driveLink ?? null,
    })
  }
  if (sub?.returnedAt) {
    events.push({
      id: 'returned',
      kind: 'returned',
      at: sub.returnedAt.toISOString(),
      title: 'برگشت برای اصلاح',
      detail: sub.revisionNote ?? null,
      link: null,
    })
  }
  if (sub?.checkedAt) {
    events.push({
      id: 'checked',
      kind: 'checked',
      at: sub.checkedAt.toISOString(),
      title: `بررسی شد${sub.quality != null ? ` — کیفیت ${faDigits(sub.quality)}/۵` : ''}`,
      detail: null,
      link: null,
    })
  }
  for (const h of task.history) {
    events.push({
      id: h.id,
      kind: 'history',
      at: h.createdAt.toISOString(),
      title: `بایگانیِ نوبت ${faDigits(h.attemptNo ?? 1)}`,
      detail: h.fileName ?? null,
      link: h.driveLink ?? null,
    })
  }
  for (const e of task.edits) {
    if (e.at.getTime() === task.createdAt.getTime()) continue
    events.push({
      id: e.id,
      kind: 'edit',
      at: e.at.toISOString(),
      title: 'یادداشتِ تغییرات',
      detail: e.summary,
      link: null,
    })
  }
  for (const x of task.driveExchanges) {
    events.push({
      id: x.id,
      kind: x.direction === 'outbound' ? 'exchange-out' : 'exchange-in',
      at: x.createdAt.toISOString(),
      title: x.direction === 'outbound' ? 'سندِ ارسالی به شاگرد (درایو)' : 'دریافتِ فایل تحویل (درایو)',
      detail: x.fileName,
      link: x.teacherDriveLink ?? x.studentDriveLink ?? null,
    })
  }
  for (const o of task.driveOutbox) {
    if (o.sentAt) continue // رسیده‌ها در دفتر کل نشان داده شده‌اند
    events.push({
      id: o.id,
      kind: 'mirror-pending',
      at: o.createdAt.toISOString(),
      title: o.dead ? 'آینهٔ درایو: مرده (نیاز به تلاشِ دستی)' : `آینهٔ درایو: معلق (تلاشِ ${faDigits(o.attempts ?? 0)} بار)`,
      detail: o.fileName,
      link: null,
    })
  }

  return mergeTimelineEvents(events)
}

// ————————— اعتبارسنجیِ بدنهٔ کنش گروهی —————————

export interface QueueActionInput {
  ok: boolean
  error?: string
  action?: 'check' | 'return'
  taskIds?: string[]
  note?: string | null
  notify?: boolean
}

export function parseQueueAction(body: Record<string, unknown>): QueueActionInput {
  const action = body.action
  if (action !== 'check' && action !== 'return') {
    return { ok: false, error: 'کنش نامعتبر — فقط check یا return' }
  }
  const rawIds = body.taskIds
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return { ok: false, error: 'فهرست تکالیف خالی است' }
  }
  if (rawIds.length > 50) {
    return { ok: false, error: 'حداکثر ۵۰ تکلیف در هر کنش گروهی' }
  }
  const ids = rawIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 64)
  if (ids.length === 0) {
    return { ok: false, error: 'شناسه‌های تکلیف نامعتبر است' }
  }
  const note = action === 'return' ? sanitizeRevisionNote(body.note) : null
  const notify = body.notify === undefined ? true : Boolean(body.notify)
  return { ok: true, action, taskIds: ids, note, notify }
}
