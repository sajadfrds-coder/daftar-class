import { db } from '@/lib/db'
import type { Prisma } from '@prisma/client'

/**
 * دور ۳ — سنگ‌مزارِ سینک (tombstone)
 *
 * مشکل: سینک دو-جهته «فقط upsert» است؛ هر چیزی که محلی حذف شود، در DB ابر زنده
 * می‌ماند و echo بعدی آن را دوباره در DB محلی «احیا» می‌کند (۹ شاگرد ghost در
 * بازتولید دور ۳). حذف واقعی باید با سنگ‌مزار بپیچد تا هر دو نمونه بدانند.
 *
 * استفاده: entomb('tasks', [id1, id2]) — قبل یا بعد از حذف محلی.
 */

export async function entomb(table: string, refIds: (string | null | undefined)[]): Promise<void> {
  const ids = [...new Set(refIds.filter((x): x is string => Boolean(x)))]
  if (ids.length === 0) return
  // SQLite از skipDuplicates پشتیبانی نمی‌کند — create تک‌تکی با نادیده‌گرفتنِ تکراری
  await Promise.all(ids.map(async (refId) => {
    try {
      await db.syncTomb.create({ data: { table, refId } })
    } catch { /* تکراری یا جدول نبود — بی‌صدا */ }
  }))
}

/** حذف همهٔ سنگ‌مزارها (فقط /api/reset) */
export async function clearTombs(): Promise<void> {
  try { await db.syncTomb.deleteMany() } catch { /* ignore */ }
}

/**
 * دور ۳ — حذف آبشاری شاگرد: همهٔ فرزندانش (جلسه/تکلیف/آیتم/تحویل/مالی/…)
 * هم سنگ‌مزار می‌شوند تا echo ابر هیچ‌کدام را احیا نکند (FK هم نمی‌زند).
 */
export async function entombStudentCascade(studentId: string): Promise<void> {
  try {
    const [sessions, tasks, items, subs, pays, paks, notes, grades, dailies, handAsg, editsRows, atts, gcs, sfb, mem, vocab, sched] = await Promise.all([
      db.session.findMany({ where: { studentId }, select: { id: true } }),
      db.task.findMany({ where: { studentId }, select: { id: true } }),
      db.taskItem.findMany({ where: { task: { studentId } }, select: { id: true } }),
      db.submission.findMany({ where: { task: { studentId } }, select: { id: true } }),
      db.payment.findMany({ where: { studentId }, select: { id: true } }),
      db.package.findMany({ where: { studentId }, select: { id: true } }),
      db.studentNote.findMany({ where: { studentId }, select: { id: true } }),
      db.gradeEntry.findMany({ where: { studentId }, select: { id: true } }),
      db.dailyText.findMany({ where: { studentId }, select: { id: true } }),
      db.handoutAssignment.findMany({ where: { studentId }, select: { id: true } }),
      db.taskEdit.findMany({ where: { task: { studentId } }, select: { id: true } }),
      // دور ۴ — بقیهٔ فرزندان: پیوست تکلیف، اتصال درایو، نظرسنجی جلسه، عضویت گروه
      db.taskAttachment.findMany({ where: { task: { studentId } }, select: { id: true } }),
      db.googleConnection.findMany({ where: { studentId }, select: { id: true } }),
      db.sessionFeedback.findMany({ where: { session: { studentId } }, select: { id: true } }),
      db.groupMember.findMany({ where: { studentId }, select: { id: true } }),
      // دور ۱۱ — دو فرزندِ جاافتاده: واژگان و پیامِ زمان‌بندی‌شدهٔ شاگرد
      db.vocabCard.findMany({ where: { studentId }, select: { id: true } }),
      db.scheduledMessage.findMany({ where: { studentId }, select: { id: true } }),
    ])
    await Promise.all([
      entomb('students', [studentId]),
      entomb('sessions', sessions.map((r) => r.id)),
      entomb('tasks', tasks.map((r) => r.id)),
      entomb('items', items.map((r) => r.id)),
      entomb('submissions', subs.map((r) => r.id)),
      entomb('payments', pays.map((r) => r.id)),
      entomb('packages', paks.map((r) => r.id)),
      entomb('notes', notes.map((r) => r.id)),
      entomb('grades', grades.map((r) => r.id)),
      entomb('dailyTexts', dailies.map((r) => r.id)),
      entomb('handoutAssignments', handAsg.map((r) => r.id)),
      entomb('edits', editsRows.map((r) => r.id)),
      entomb('attachments', atts.map((r) => r.id)),
      entomb('gconnections', gcs.map((r) => r.id)),
      entomb('sfeedbacks', sfb.map((r) => r.id)),
      entomb('members', mem.map((r) => r.id)),
      // دور ۱۱ — واژگان و پیام‌های زمان‌بندی‌شده هم echo نشوند
      entomb('vocab', vocab.map((r) => r.id)),
      entomb('scheduled', sched.map((r) => r.id)),
    ])
  } catch { /* بی‌صدا */ }
}

/**
 * دور ۲۳ (P0-4) — نسخهٔ تراکنشیِ حذف آبشاری شاگرد:
 * داخل db.$transaction صدا می‌شود؛ سنگ‌مزارِ شاگرد + همهٔ فرزندانش را «با tx»
 * ثبت می‌کند و هر خطایی را throw می‌کند (نه بی‌صدا) تا rollback کامل رخ دهد.
 * حذفِ محلی در همان تراکنش بعد از این تابع می‌آید — یا همه یا هیچ.
 */
export async function entombStudentCascadeTx(tx: Prisma.TransactionClient, studentId: string): Promise<void> {
  const [sessions, tasks, items, subs, pays, paks, notes, grades, dailies, handAsg, editsRows, atts, gcs, sfb, mem, vocab, sched] = await Promise.all([
    tx.session.findMany({ where: { studentId }, select: { id: true } }),
    tx.task.findMany({ where: { studentId }, select: { id: true } }),
    tx.taskItem.findMany({ where: { task: { studentId } }, select: { id: true } }),
    tx.submission.findMany({ where: { task: { studentId } }, select: { id: true } }),
    tx.payment.findMany({ where: { studentId }, select: { id: true } }),
    tx.package.findMany({ where: { studentId }, select: { id: true } }),
    tx.studentNote.findMany({ where: { studentId }, select: { id: true } }),
    tx.gradeEntry.findMany({ where: { studentId }, select: { id: true } }),
    tx.dailyText.findMany({ where: { studentId }, select: { id: true } }),
    tx.handoutAssignment.findMany({ where: { studentId }, select: { id: true } }),
    tx.taskEdit.findMany({ where: { task: { studentId } }, select: { id: true } }),
    tx.taskAttachment.findMany({ where: { task: { studentId } }, select: { id: true } }),
    tx.googleConnection.findMany({ where: { studentId }, select: { id: true } }),
    tx.sessionFeedback.findMany({ where: { session: { studentId } }, select: { id: true } }),
    tx.groupMember.findMany({ where: { studentId }, select: { id: true } }),
    tx.vocabCard.findMany({ where: { studentId }, select: { id: true } }),
    tx.scheduledMessage.findMany({ where: { studentId }, select: { id: true } }),
  ])
  const groups: [string, string[]][] = [
    ['students', [studentId]],
    ['sessions', sessions.map((r) => r.id)],
    ['tasks', tasks.map((r) => r.id)],
    ['items', items.map((r) => r.id)],
    ['submissions', subs.map((r) => r.id)],
    ['payments', pays.map((r) => r.id)],
    ['packages', paks.map((r) => r.id)],
    ['notes', notes.map((r) => r.id)],
    ['grades', grades.map((r) => r.id)],
    ['dailyTexts', dailies.map((r) => r.id)],
    ['handoutAssignments', handAsg.map((r) => r.id)],
    ['edits', editsRows.map((r) => r.id)],
    ['attachments', atts.map((r) => r.id)],
    ['gconnections', gcs.map((r) => r.id)],
    ['sfeedbacks', sfb.map((r) => r.id)],
    ['members', mem.map((r) => r.id)],
    ['vocab', vocab.map((r) => r.id)],
    ['scheduled', sched.map((r) => r.id)],
  ]
  for (const [table, ids] of groups) {
    const unique = [...new Set(ids)]
    if (unique.length === 0) continue
    // سنگ‌مزار موجود را نمی‌نویسیم (کلید یتیم table_refId) — batch و بی‌صدا نه؛
    // خوانده و فقط تازه‌ها درج می‌شوند؛ خطا throw می‌شود تا تراکنش برگردد.
    const existing = await tx.syncTomb.findMany({ where: { table, refId: { in: unique } }, select: { refId: true } })
    const have = new Set(existing.map((r) => r.refId))
    const fresh = unique.filter((x) => !have.has(x))
    if (fresh.length > 0) {
      await tx.syncTomb.createMany({ data: fresh.map((refId) => ({ table, refId })) })
    }
  }
}

/** همهٔ سنگ‌مزارها به‌صورت «table:refId» — برای فیلتر payload ورودی */
export async function tombSet(): Promise<Set<string>> {
  try {
    const rows = await db.syncTomb.findMany({ select: { table: true, refId: true } })
    return new Set(rows.map((r) => `${r.table}:${r.refId}`))
  } catch { return new Set() }
}
