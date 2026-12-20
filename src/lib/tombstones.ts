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
    const [sessions, tasks, items, subs, pays, paks, notes, grades, dailies, handAsg, editsRows, atts, gcs, sfb, mem, vocab, sched, chat, surveys] = await Promise.all([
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
      // دور ۳۶ — چت v2: بدون این، پیام‌های شاگردِ حذف‌شده با echo نمونهٔ
      // مقابل احیا می‌شدند و دریتابیس یتیم (cascade محلی ولی echo باز-درج) می‌ماند
      db.chatMessage.findMany({ where: { studentId }, select: { id: true } }).catch(() => [] as { id: string }[]),
      // دور ۴۰ — نظرسنجی‌های ثبت‌نام: از دور ۴۰ در مسیر سینک است؛ بدون سنگ‌مزار،
      // نظرسنجیِ شاگردِ حذف‌شده با echo باز-درج می‌شد (و خطای FK در پاسخِ سینک)
      db.courseSurvey.findMany({ where: { studentId }, select: { id: true } }).catch(() => [] as { id: string }[]),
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
      entomb('chatMsgs', chat.map((r) => r.id)),
      // دور ۴۰ — نظرسنجی‌ها هم echo نشوند
      entomb('surveys', surveys.map((r) => r.id)),
    ])
  } catch { /* بی‌صدا */ }
}

/**
 * دور ۲۳ (P0-4) — نسخهٔ تراکنشیِ حذف آبشاری شاگرد (ادغام با فاز ۲):
 * داخل db.$transaction صدا می‌شود؛ سنگ‌مزارِ شاگرد + همهٔ فرزندانش را «با tx»
 * ثبت می‌کند و هر خطایی را throw می‌کند تا rollback کامل رخ دهد — یا همه یا هیچ.
 */
export async function entombStudentCascadeTx(tx: Prisma.TransactionClient, studentId: string): Promise<void> {
  // دور ۴۰ — حفرهٔ chatMsgs: نسخهٔ غیرتراکنشی از دور ۳۶ chatMessage را سنگ‌مزار می‌کرد
  // ولی این نسخه (که هر دو مسیر حذفِ زنده از آن استفاده می‌کنند — وب و ربات) جا مانده
  // بود؛ بعد از حذفِ سخت، پیام‌های چتِ شاگرد سنگ‌مزار نداشتند و هر پوشِ همتا تلاشِ
  // باز-درج می‌کرد (خطای FK P2003 در failures هر چرخهٔ سینک). + نظرسنجی‌های دور ۴۰.
  const [sessions, tasks, items, subs, pays, paks, notes, grades, dailies, handAsg, editsRows, atts, gcs, sfb, mem, vocab, sched, chat, surveys] = await Promise.all([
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
    tx.chatMessage.findMany({ where: { studentId }, select: { id: true } }),
    tx.courseSurvey.findMany({ where: { studentId }, select: { id: true } }),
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
    ['chatMsgs', chat.map((r) => r.id)],
    ['surveys', surveys.map((r) => r.id)],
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
    // آپدیت بزرگ — سنگ‌مزار + حذف داخل «یک تراکنش»: قبلاً دو Promise.all جدا بود
    // و شکستِ deleteMany بعد از entomb، ردیف را زنده ولی مُرده‌نما می‌گذاشت
    await db.$transaction(async (tx) => {
      const [attempts, exams, grades, vocab, sched, todos, convs, members, tickets, aiJobs] = await Promise.all([
        tx.examAttempt.findMany({ where: { studentId }, select: { id: true } }),
        tx.exam.findMany({ where: { studentId }, select: { id: true } }),
        tx.gradeEntry.findMany({ where: { studentId }, select: { id: true } }),
        tx.vocabCard.findMany({ where: { studentId }, select: { id: true } }),
        tx.scheduledMessage.findMany({ where: { studentId }, select: { id: true } }),
        tx.teacherTodo.findMany({ where: { studentId }, select: { id: true } }),
        tx.aIConversation.findMany({ where: { studentId }, select: { id: true } }),
        tx.groupMember.findMany({ where: { studentId }, select: { id: true } }),
        // اپدیت فوق‌سنگین — تیکت‌ها هم studentId خام دارند؛ قبلاً شاگرد حذف می‌شد
        // ولی تیکت‌هایش یتیم می‌ماندند: در فهرست استاد دیده می‌شدند و «پاسخ» به
        // چتِ شاگردِ حذف‌شده تلاش می‌کرد پیام بفرستد
        tx.ticket.findMany({ where: { studentId }, select: { id: true } }),
        // دور ۴۰ — کارهای AI هم studentId خام دارند؛ بدون آن کارهای AIِ شاگردِ
        // حذف‌شده برای همیشه می‌ماندند و چون aiJobs سینک می‌شود، با echo روی
        // نمونهٔ مقابل هم برمی‌گشتند (همان الگوی tickets)
        tx.aIJob.findMany({ where: { studentId }, select: { id: true } }),
      ])
      const groups: [string, string[]][] = [
        ['attempts', attempts.map((r) => r.id)],
        ['exams', exams.map((r) => r.id)],
        ['grades', grades.map((r) => r.id)],
        ['vocab', vocab.map((r) => r.id)],
        ['scheduled', sched.map((r) => r.id)],
        ['todos', todos.map((r) => r.id)],
        ['conversations', convs.map((r) => r.id)],
        ['members', members.map((r) => r.id)],
        ['tickets', tickets.map((r) => r.id)],
        ['aiJobs', aiJobs.map((r) => r.id)],
      ]
      for (const [table, ids] of groups) {
        const unique = [...new Set(ids)]
        if (unique.length === 0) continue
        const existing = await tx.syncTomb.findMany({ where: { table, refId: { in: unique } }, select: { refId: true } })
        const have = new Set(existing.map((r) => r.refId))
        const fresh = unique.filter((x) => !have.has(x))
        if (fresh.length > 0) await tx.syncTomb.createMany({ data: fresh.map((refId) => ({ table, refId })) })
      }
      await Promise.all([
        tx.examAttempt.deleteMany({ where: { studentId } }),
        tx.exam.deleteMany({ where: { studentId } }),
        tx.gradeEntry.deleteMany({ where: { studentId } }),
        tx.vocabCard.deleteMany({ where: { studentId } }),
        tx.scheduledMessage.deleteMany({ where: { studentId } }),
        tx.teacherTodo.deleteMany({ where: { studentId } }),
        tx.aIConversation.deleteMany({ where: { studentId } }),
        tx.groupMember.deleteMany({ where: { studentId } }),
        tx.ticket.deleteMany({ where: { studentId } }),
        tx.aIJob.deleteMany({ where: { studentId } }),
      ])
    }, { timeout: 30_000 })
  } catch (e) {
    // دور ۴۱ — بی‌صدا نه: شکستِ سنگ‌مزار/حذفِ ثانویه یعنی ردیف‌های شاگردِ حذف‌شده
    // زنده می‌مانند و با echo سینک روی نمونهٔ مقابل برمی‌گردند — حذف شاگرد همچنان
    // ادامه می‌یابد (طبق تصمیم قبلی) ولی خطا در لاگ باید دیده شود
    console.warn('[tombstones] purgeStudentNonFkChildren failed:', (e as Error).message?.slice(0, 120))
  }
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
