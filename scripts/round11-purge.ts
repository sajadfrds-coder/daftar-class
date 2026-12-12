/**
 * دور ۱۱ — پاک‌سازی یک‌بارهٔ زبالهٔ ۱۷ اجرای regression قبلی:
 *   ۱۷ گروه + ۱۷ الگو + ۱۶ کار + ۱۵ سؤال + ۱۷ هزینه + ۱۵ آزمون «دور۲»
 * که در پنل واقعی استاد جا مانده بودند + یتیم‌های ارجاعی (heal).
 * همهٔ حذف‌ها با سنگ‌مزارِ کلیدِ payload تا echo ابر و merge برگرداندشان نکند.
 */
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { healOrphans, auditOrphans } from '@/lib/integrity'

const MARK = 'دور۲'

async function main() {
  // بوتِ خودِ پروسه (DDL + heal + تعمیر FK) باید اول کامل شود — وگرنه
  // $disconnect پایانیِ اسکریپت موتور را زیرِ پایِ ensureSchema می‌بندد
  await schemaReady
  // ۱) گروه‌ها و اعضایشان (FK سطح فایل الان cascade است ولی برای اطمینان صریح)
  const groups = await db.studentGroup.findMany({ where: { name: { contains: MARK } }, select: { id: true } })
  if (groups.length) {
    const members = await db.groupMember.findMany({ where: { groupId: { in: groups.map((g) => g.id) } }, select: { id: true } })
    await entomb('groups', groups.map((g) => g.id))
    await entomb('members', members.map((m) => m.id))
    await db.groupMember.deleteMany({ where: { groupId: { in: groups.map((g) => g.id) } } })
    await db.studentGroup.deleteMany({ where: { id: { in: groups.map((g) => g.id) } } })
  }
  console.log(`گروه «${MARK}»: ${groups.length} حذف شد`)

  // ۲) الگوها
  const templates = await db.taskTemplate.findMany({ where: { name: { contains: MARK } }, select: { id: true } })
  if (templates.length) {
    await entomb('templates', templates.map((t) => t.id))
    await db.taskTemplate.deleteMany({ where: { id: { in: templates.map((t) => t.id) } } })
  }
  console.log(`الگو: ${templates.length} حذف شد`)

  // ۳) کارهای استاد
  const todos = await db.teacherTodo.findMany({ where: { title: { contains: MARK } }, select: { id: true } })
  if (todos.length) {
    await db.teacherTodo.deleteMany({ where: { id: { in: todos.map((t) => t.id) } } })
  }
  console.log(`کار: ${todos.length} حذف شد`)

  // ۴) سؤال‌ها
  const questions = await db.question.findMany({ where: { text: { contains: MARK } }, select: { id: true } })
  if (questions.length) {
    await entomb('questions', questions.map((q) => q.id))
    await db.question.deleteMany({ where: { id: { in: questions.map((q) => q.id) } } })
  }
  console.log(`سؤال: ${questions.length} حذف شد`)

  // ۵) هزینه‌ها
  const expenses = await db.expense.findMany({ where: { title: { contains: MARK } }, select: { id: true } })
  if (expenses.length) {
    await entomb('expenses', expenses.map((e) => e.id))
    await db.expense.deleteMany({ where: { id: { in: expenses.map((e) => e.id) } } })
  }
  console.log(`هزینه: ${expenses.length} حذف شد`)

  // ۶) آزمون‌ها (تلاش‌ها با FK سطح فایل cascade می‌شوند)
  const exams = await db.exam.findMany({ where: { title: { contains: MARK } }, select: { id: true } })
  if (exams.length) {
    await entomb('exams', exams.map((e) => e.id))
    await db.exam.deleteMany({ where: { id: { in: exams.map((e) => e.id) } } })
  }
  console.log(`آزمون: ${exams.length} حذف شد`)

  // ۷) یتیم‌های ارجاعی: ۳ تکلیف ghost دور۵ + ۱۲ پرداخت + ۶ بستهٔ e2e
  const healed = await healOrphans()
  console.log(`یتیم‌های ارجاعی: ${healed.removed} حذف شد — ${healed.perRelation.join(' | ')}`)

  // ۸) ممیزی نهایی
  const audit = await auditOrphans()
  const bad = audit.filter((a) => a.count !== 0)
  console.log(bad.length === 0 ? 'ممیزی نهایی: همه سبز ✓' : `ممیزی نهایی: ${bad.map((b) => `${b.rel.table}.${b.rel.col}=${b.count}`).join(' ')}`)

  // ۹) بازبینی مصنوع‌های باقی‌مانده
  const leftGroups = await db.studentGroup.count({ where: { name: { contains: MARK } } })
  const leftTemplates = await db.taskTemplate.count({ where: { name: { contains: MARK } } })
  const leftTodos = await db.teacherTodo.count({ where: { title: { contains: MARK } } })
  const leftQuestions = await db.question.count({ where: { text: { contains: MARK } } })
  const leftExpenses = await db.expense.count({ where: { title: { contains: MARK } } })
  const leftExams = await db.exam.count({ where: { title: { contains: MARK } } })
  console.log(`باقی‌مانده: گروه=${leftGroups} الگو=${leftTemplates} کار=${leftTodos} سؤال=${leftQuestions} هزینه=${leftExpenses} آزمون=${leftExams}`)
}

main()
  .catch((e) => { console.error('purge failed:', e?.message || e); process.exitCode = 1 })
  .finally(() => db.$disconnect())
