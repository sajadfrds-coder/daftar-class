import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'

/**
 * دور ۱۱ — ممیزی و خوددرمانیِ یکپارچگی ارجاعی (heal یتیم‌ها)
 *
 * حادثهٔ زنده: ۳ تکلیف ghost دور۵ («پروبو دور۵») که merge ابر احیا کرده بود
 * (بدون سنگ‌مزار) + ۱۲ پرداخت و ۶ بستهٔ e2e مالی که با حذف خام شاگرد یتیم
 * شده بودند — چون فایلِ بازیابی‌شدهٔ DB محدودیت‌های FK جدول‌های مالی را گم
 * کرده بود (PRAGMA foreign_key_list ⇒ صفر). اولین کوئریِ include { student }
 * در نگهبانِ نگهداری با «Inconsistent query result: Field student is required»
 * می‌ترکید و چون فازهای maintenance بدون catch بودند، کل زنجیرهٔ
 * تمدیدِ خودکار/یادآوری‌ها از همان لحظه خاموش شد.
 *
 * اینجا هر رابطهٔ ارجاعی (رابطه‌های تعریف‌شدهٔ schema و ستون‌های
 * studentId/taskId بدون relation) ممیزی می‌شود؛ ردیف یتیم اول سنگ‌مزار
 * می‌گیرد (تا echo ابر و merge بعدی احیایش نکند) و بعد حذف می‌شود.
 * ترتیب: فرزندان قبل از والدان — هرچند هر رابطه مستقل ممیزی می‌شود،
 * این ترتیب مطمئن می‌سود حذفِ والدِ یتیم، فرزندِ سالم را یتیم نکند.
 */

export type FkRelation = {
  /** نام جدول در SQLite */
  table: string
  /** ستون ارجاع‌دهنده */
  col: string
  /** جدول والد */
  parent: string
  /** کلید سنگ‌مزار در واژگان سینک (همان کلید payload) */
  tomb: string
  /** دور ۲۰ — ستونِ نال‌پذیر: NULL یتیم نیست (پیام همگانیِ زمان‌دار studentId=null دارد)؛
   * فقط مقدارِ غیر-null که والدش نیست یتیم است. heal تا این دور پیام‌های
   * همگانی را دفن و حذف می‌کرد — ۲۰ ردیف واقعی امروز. */
  nullable?: boolean
}

export const FK_RELATIONS: FkRelation[] = [
  { table: 'TaskItem', col: 'taskId', parent: 'Task', tomb: 'items' },
  { table: 'TaskAttachment', col: 'taskId', parent: 'Task', tomb: 'attachments' },
  { table: 'TaskEdit', col: 'taskId', parent: 'Task', tomb: 'edits' },
  { table: 'Submission', col: 'taskId', parent: 'Task', tomb: 'submissions' },
  { table: 'SessionFeedback', col: 'sessionId', parent: 'Session', tomb: 'sfeedbacks' },
  { table: 'ExamAttempt', col: 'examId', parent: 'Exam', tomb: 'attempts' },
  { table: 'HandoutAssignment', col: 'handoutId', parent: 'Handout', tomb: 'handoutAssignments' },
  { table: 'Task', col: 'studentId', parent: 'Student', tomb: 'tasks' },
  { table: 'Session', col: 'studentId', parent: 'Student', tomb: 'sessions' },
  { table: 'Payment', col: 'studentId', parent: 'Student', tomb: 'payments' },
  { table: 'Package', col: 'studentId', parent: 'Student', tomb: 'packages' },
  { table: 'StudentNote', col: 'studentId', parent: 'Student', tomb: 'notes' },
  { table: 'GradeEntry', col: 'studentId', parent: 'Student', tomb: 'grades' },
  { table: 'DailyText', col: 'studentId', parent: 'Student', tomb: 'dailyTexts' },
  { table: 'GoogleConnection', col: 'studentId', parent: 'Student', tomb: 'gconnections' },
  { table: 'HandoutAssignment', col: 'studentId', parent: 'Student', tomb: 'handoutAssignments' },
  { table: 'GroupMember', col: 'groupId', parent: 'StudentGroup', tomb: 'members' },
  { table: 'GroupMember', col: 'studentId', parent: 'Student', tomb: 'members' },
  { table: 'VocabCard', col: 'studentId', parent: 'Student', tomb: 'vocab' },
  { table: 'ScheduledMessage', col: 'studentId', parent: 'Student', tomb: 'scheduled', nullable: true },
  // مرحلهٔ ۱۶ ممیزی — رابطه‌های نال‌پذیر که heal تا پیش از این نمی‌دید:
  // آزمون‌ها/تلاش‌ها/جلسه‌های گروهی/جبرانی/زنجیرهٔ تکلیف/کارهای استاد
  { table: 'ExamAttempt', col: 'studentId', parent: 'Student', tomb: 'attempts' },
  { table: 'Exam', col: 'studentId', parent: 'Student', tomb: 'exams', nullable: true },
  { table: 'Exam', col: 'groupId', parent: 'StudentGroup', tomb: 'exams', nullable: true },
  { table: 'Session', col: 'groupId', parent: 'StudentGroup', tomb: 'sessions', nullable: true },
  { table: 'Session', col: 'makeupForId', parent: 'Session', tomb: 'sessions', nullable: true },
  { table: 'Task', col: 'parentTaskId', parent: 'Task', tomb: 'tasks', nullable: true },
  { table: 'Task', col: 'dependsOnTaskId', parent: 'Task', tomb: 'tasks', nullable: true },
  { table: 'TeacherTodo', col: 'sessionId', parent: 'Session', tomb: 'todos', nullable: true },
  { table: 'TeacherTodo', col: 'studentId', parent: 'Student', tomb: 'todos', nullable: true },
]

const orphanWhere = (r: FkRelation): string =>
  // دور ۲۰ — برای ستونِ نال‌پذیر NULL یتیم نیست؛ برای ستون اجباری NULL
  // همان فساد داده است و پاک می‌شود.
  r.nullable
    ? `\`${r.col}\` IS NOT NULL AND \`${r.col}\` NOT IN (SELECT \`id\` FROM \`${r.parent}\`)`
    : `\`${r.col}\` IS NULL OR \`${r.col}\` NOT IN (SELECT \`id\` FROM \`${r.parent}\`)`

/** شمارش یتیم‌های هر رابطه — برای ممیزی/گزارش (count=-1 یعنی جدول/ستون غایب) */
export async function auditOrphans(): Promise<Array<{ rel: FkRelation; count: number }>> {
  const out: Array<{ rel: FkRelation; count: number }> = []
  for (const rel of FK_RELATIONS) {
    try {
      const rows = (await db.$queryRawUnsafe(
        `SELECT COUNT(*) AS c FROM \`${rel.table}\` WHERE ${orphanWhere(rel)}`
      )) as Array<{ c: number | bigint }>
      out.push({ rel, count: Number(rows[0]?.c ?? 0) })
    } catch {
      out.push({ rel, count: -1 })
    }
  }
  return out
}

/**
 * حذف یتیم‌ها با سنگ‌مزار — امن، idempotent و مقاوم: خطای یک رابطه
 * بقیهٔ رابطه‌ها را متوقف نمی‌کند. در بوت (پس از ensureSchema)، هر چرخهٔ
 * نگهداری و پایان merge ابر فراخوانی می‌شود.
 */
export async function healOrphans(): Promise<{ removed: number; perRelation: string[] }> {
  let removed = 0
  const perRelation: string[] = []
  for (const rel of FK_RELATIONS) {
    try {
      const rows = (await db.$queryRawUnsafe(
        `SELECT \`id\` FROM \`${rel.table}\` WHERE ${orphanWhere(rel)}`
      )) as Array<{ id: string }>
      if (!rows?.length) continue
      const ids = rows.map((r) => r.id)
      await entomb(rel.tomb, ids)
      const n = await db.$executeRawUnsafe(`DELETE FROM \`${rel.table}\` WHERE ${orphanWhere(rel)}`)
      removed += n
      perRelation.push(`${rel.table}.${rel.col}=${n}`)
    } catch (e) {
      console.warn(
        `[integrity] heal ${rel.table}.${rel.col} skipped:`,
        e instanceof Error ? e.message : e
      )
    }
  }
  if (removed > 0) {
    console.warn(`[integrity] دور ۱۱ — ${removed} ردیف یتیم پاک و سنگ‌مزار شد:`, perRelation.join(' | '))
  }
  return { removed, perRelation }
}
