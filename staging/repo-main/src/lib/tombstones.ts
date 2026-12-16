import { db } from '@/lib/db'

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

/** همهٔ سنگ‌مزارها به‌صورت «table:refId» — برای فیلتر payload ورودی */
export async function tombSet(): Promise<Set<string>> {
  try {
    const rows = await db.syncTomb.findMany({ select: { table: true, refId: true } })
    return new Set(rows.map((r) => `${r.table}:${r.refId}`))
  } catch { return new Set() }
}
