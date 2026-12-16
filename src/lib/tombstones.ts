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
 * فاز ۲ (۱۲): داخل تراکنش هم می‌شود — entomb('tasks', ids, tx)
 */

type TxClient = Prisma.TransactionClient

export async function entomb(table: string, refIds: (string | null | undefined)[], tx?: TxClient): Promise<void> {
  const ids = [...new Set(refIds.filter((x): x is string => Boolean(x)))]
  if (ids.length === 0) return
  // SQLite از skipDuplicates پشتیبانی نمی‌کند — create تک‌تکی با نادیده‌گرفتنِ تکراری
  const client = tx ?? db
  await Promise.all(ids.map(async (refId) => {
    try {
      await client.syncTomb.create({ data: { table, refId } })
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
 * فاز ۲ (۱۷) — پاک‌سازی فرزندانِ «بدونِ FK» شاگرد.
 *
 * این جداول فقط ستونِ studentId خام دارند و رابطهٔ Prisma ندارند؛ حذفِ
 * آبشاریِ دیتابیس شاملشان نمی‌شود و بعد از حذفِ شاگرد یتیم می‌مانند.
 * بدترین حالت پیامِ زمان‌بندی‌شده است: برای شاگردِ حذف‌شده هنوز شلیک می‌شود!
 * رکوردها اول سنگ‌مزار می‌شوند (کلیدها با payload سینک هم‌نام است) و بعد حذف.
 */
export async function purgeStudentNonFkChildren(studentId: string): Promise<void> {
  try {
    const [attempts, exams, grades, vocab, sched, todos, convs, members] = await Promise.all([
      db.examAttempt.findMany({ where: { studentId }, select: { id: true } }),
      db.exam.findMany({ where: { studentId }, select: { id: true } }),
      db.gradeEntry.findMany({ where: { studentId }, select: { id: true } }),
      db.vocabCard.findMany({ where: { studentId }, select: { id: true } }),
      db.scheduledMessage.findMany({ where: { studentId }, select: { id: true } }),
      db.teacherTodo.findMany({ where: { studentId }, select: { id: true } }),
      db.aIConversation.findMany({ where: { studentId }, select: { id: true } }),
      db.groupMember.findMany({ where: { studentId }, select: { id: true } }),
    ])
    await Promise.all([
      entomb('attempts', attempts.map((r) => r.id)),
      entomb('exams', exams.map((r) => r.id)),
      entomb('grades', grades.map((r) => r.id)),
      entomb('vocab', vocab.map((r) => r.id)),
      entomb('scheduled', sched.map((r) => r.id)),
      entomb('todos', todos.map((r) => r.id)),
      entomb('conversations', convs.map((r) => r.id)),
      entomb('members', members.map((r) => r.id)),
    ])
    await Promise.all([
      db.examAttempt.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.exam.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.gradeEntry.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.vocabCard.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.scheduledMessage.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.teacherTodo.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.aIConversation.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
      db.groupMember.deleteMany({ where: { studentId } }).catch(() => { /* ignore */ }),
    ])
  } catch { /* بی‌صدا — حذف شاگرد نباید به‌خاطر پاک‌سازی ثانویه بشکند */ }
}

/** همهٔ سنگ‌مزارها به‌صورت «table:refId» — برای فیلتر payload ورودی */
let lastTombPrune = 0
const TOMB_TTL_MS = 180 * 24 * 3600_000 // ۱۸۰ روز
const TOMB_PRUNE_INTERVAL_MS = 6 * 3600_000 // هر ۶ ساعت یک‌بار

export async function tombSet(): Promise<Set<string>> {
  try {
    // فاز ۲ (۱۶) — هرس سنگ‌مزارهای قدیمی: SyncTomb هرگز کوچک نمی‌شد و این تابع
    // در «هر» پوشِ سینک اسکنِ کامل جدول می‌کرد. سنگ‌مزارِ ۱۸۰ روز قدیمی‌تر معنا
    // ندارد (نمونه‌ای آن‌قدری آفلاین هرگز نیست) — حذفش بی‌خطر است.
    if (Date.now() - lastTombPrune > TOMB_PRUNE_INTERVAL_MS) {
      lastTombPrune = Date.now()
      await db.syncTomb
        .deleteMany({ where: { deletedAt: { lt: new Date(Date.now() - TOMB_TTL_MS) } } })
        .catch(() => { /* ignore */ })
    }
    const rows = await db.syncTomb.findMany({ select: { table: true, refId: true } })
    return new Set(rows.map((r) => `${r.table}:${r.refId}`))
  } catch { return new Set() }
}
