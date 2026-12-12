/**
 * دور ۱۱ — سوئیت یکپارچگی ارجاعی و خوددرمانی یتیم‌ها (۱۶ چک)
 *
 * حادثهٔ مبنا: ۳ تکلیف ghost دور۵ (احیاشده توسط merge) + ۱۲ پرداخت و ۶ بستهٔ
 * یتیم e2e → کوئریِ include { student } با «Inconsistent query result» شکست و
 * کل زنجیرهٔ maintenance خاموش شد. این سوئیت لایه‌های دفاعی جدید را می‌آزماید.
 */
import { randomBytes } from 'crypto'
import { Database } from 'bun:sqlite'
import { db, schemaReady } from '@/lib/db'
import { entomb, entombStudentCascade } from '@/lib/tombstones'
import { auditOrphans, healOrphans } from '@/lib/integrity'

// بوت پروسه (DDL + heal + تعمیر FK) اول کامل شود
await schemaReady

let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(`${name} ${detail}`); console.log(`❌ ${name} — ${detail}`) }
}

async function fkOf(table: string): Promise<Set<string>> {
  const rows = (await db.$queryRawUnsafe(`PRAGMA foreign_key_list(\`${table}\`)`)) as
    Array<{ from: string; table: string }>
  return new Set((rows ?? []).map((r) => `${r.from}->${r.table}`))
}

// ——— ۱) ممیزی ارجاعی: هیچ رابطه‌ای یتیم ندارد ———
{
  const audit = await auditOrphans()
  const bad = audit.filter((a) => a.count !== 0)
  check(bad.length === 0, 'ممیزی ارجاعی اولیه: همهٔ رابطه‌ها بدون یتیم',
    bad.map((b) => `${b.rel.table}.${b.rel.col}=${b.count}`).join(' ') || 'clean')
}

// ——— ۲) محدودیت‌های FK در فایل DB بازگردانده شده‌اند ———
{
  for (const t of ['Payment', 'Package', 'GradeEntry', 'VocabCard', 'ScheduledMessage']) {
    const fks = await fkOf(t)
    check(fks.has('studentId->Student'), `FK ${t}.studentId→Student`, [...fks].join(' ') || 'none')
  }
  const gm = await fkOf('GroupMember')
  check(gm.has('studentId->Student') && gm.has('groupId->StudentGroup'), 'FK GroupMember (studentId + groupId)', [...gm].join(' ') || 'none')
}

// ——— ۳) cascade واقعی + entombStudentCascade با پوششِ دو فرزندِ تازه ———
{
  const s = await db.student.create({
    data: {
      name: 'داور۱۱ آبشار', email: `r11casc${Date.now()}@x.com`, level: 'A1',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
    },
  })
  await db.payment.create({ data: { studentId: s.id, amount: 1000 } })
  await db.package.create({ data: { studentId: s.id, title: 'بستهٔ د۱۱', sessionsCount: 2, price: 100 } })
  await db.gradeEntry.create({ data: { studentId: s.id, title: 'نمرهٔ د۱۱', score: 10 } })
  await db.vocabCard.create({ data: { studentId: s.id, front: 'a', back: 'ب' } })
  await db.scheduledMessage.create({ data: { text: 'پیام د۱۱', at: new Date(Date.now() + 3_600_000), studentId: s.id } })
  const vocabTombBefore = await db.syncTomb.count({ where: { table: 'vocab' } })
  await entombStudentCascade(s.id)
  const vocabTombAfter = await db.syncTomb.count({ where: { table: 'vocab' } })
  const schedTomb = await db.syncTomb.count({ where: { table: 'scheduled' } })
  check(vocabTombAfter === vocabTombBefore + 1, 'entombStudentCascade: سنگ‌مزار واژگان', `before=${vocabTombBefore} after=${vocabTombAfter}`)
  check(schedTomb >= 1, 'entombStudentCascade: سنگ‌مزار پیام زمان‌بندی‌شده', `count=${schedTomb}`)
  // حذف با cascade واقعی فایل — همهٔ فرزندان باید بروند
  await db.student.delete({ where: { id: s.id } })
  const left =
    (await db.payment.count({ where: { studentId: s.id } })) +
    (await db.package.count({ where: { studentId: s.id } })) +
    (await db.gradeEntry.count({ where: { studentId: s.id } })) +
    (await db.vocabCard.count({ where: { studentId: s.id } })) +
    (await db.scheduledMessage.count({ where: { studentId: s.id } }))
  check(left === 0, 'cascade فایل: حذف شاگرد همهٔ فرزندان را برد', `left=${left}`)
}

// ——— ۴) heal یتیم‌های خام‌حذف‌شده (شبیه‌سازی حادثه: DELETE خام والد) ———
{
  const s = await db.student.create({
    data: {
      name: 'داور۱۱ یتیم', email: `r11orph${Date.now()}@x.com`, level: 'A2',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
    },
  })
  const pay = await db.payment.create({ data: { studentId: s.id, amount: 2000 } })
  const tsk = await db.task.create({ data: { studentId: s.id, title: 'تکلیف یتیم د۱۱' } })
  // حذف خام والد از اتصال بدون FK (مثل حذف‌های تاریخی) → دو یتیم
  const raw = new Database('/home/z/my-project/db/custom.db')
  raw.run('DELETE FROM Student WHERE id = ?', [s.id])
  raw.close()
  const auditMid = await auditOrphans()
  const taskOrphan = auditMid.find((a) => a.rel.table === 'Task' && a.rel.col === 'studentId')
  const payOrphan = auditMid.find((a) => a.rel.table === 'Payment' && a.rel.col === 'studentId')
  check((taskOrphan?.count ?? 0) >= 1 && (payOrphan?.count ?? 0) >= 1, 'ممیزی یتیم را دید بعد از حذف خام',
    `task=${taskOrphan?.count} pay=${payOrphan?.count}`)
  const healed = await healOrphans()
  check(healed.removed >= 2, 'heal یتیم‌ها را پاک کرد', `removed=${healed.removed}`)
  const payGone = await db.payment.count({ where: { id: pay.id } })
  const taskGone = await db.task.count({ where: { id: tsk.id } })
  check(payGone === 0 && taskGone === 0, 'ردیف‌های یتیم واقعاً حذف شدند', `pay=${payGone} task=${taskGone}`)
  const payTomb = await db.syncTomb.count({ where: { table: 'payments', refId: pay.id } })
  const taskTomb = await db.syncTomb.count({ where: { table: 'tasks', refId: tsk.id } })
  check(payTomb === 1 && taskTomb === 1, 'یتیم‌های healشده سنگ‌مزار گرفتند (ضد احیا)', `payTomb=${payTomb} taskTomb=${taskTomb}`)
}

// ——— ۵) کوئری قاتلِ حادثه دیگر نمی‌شکند ———
{
  let ok = true, msg = ''
  try {
    await db.task.findMany({ include: { student: true, items: true }, take: 500 })
  } catch (e) { ok = false; msg = e instanceof Error ? e.message.slice(0, 80) : String(e) }
  check(ok, 'task.findMany با include student (قاتلِ دور ۱۰) سالم', msg || 'ok')
}

// ——— ۶) زبالهٔ regression قبلی: صفر ———
{
  const MARK = 'دور۲'
  const counts = {
    group: await db.studentGroup.count({ where: { name: { contains: MARK } } }),
    template: await db.taskTemplate.count({ where: { name: { contains: MARK } } }),
    todo: await db.teacherTodo.count({ where: { title: { contains: MARK } } }),
    question: await db.question.count({ where: { text: { contains: MARK } } }),
    expense: await db.expense.count({ where: { title: { contains: MARK } } }),
    exam: await db.exam.count({ where: { title: { contains: MARK } } }),
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  check(total === 0, 'مصنوع‌های «دور۲» از دیتای زنده پاک شدند', JSON.stringify(counts))
}

// ——— ۷) heal دوم: idempotent ———
{
  const second = await healOrphans()
  check(second.removed === 0, 'heal دوم هیچ چیزی نمی‌بیند (idempotent)', `removed=${second.removed}`)
}

// ——— ۸) ممیزی پایانی: سبز ———
{
  const audit = await auditOrphans()
  const bad = audit.filter((a) => a.count !== 0)
  check(bad.length === 0, 'ممیزی پایانی: همهٔ رابطه‌ها سبز',
    bad.map((b) => `${b.rel.table}.${b.rel.col}=${b.count}`).join(' ') || 'clean')
  // جدول‌های _r11old نمانده باشند (نشانهٔ تراکنش ناتمام)
  const tables = (await db.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%_r11old%'`
  )) as Array<{ name: string }>
  check(tables.length === 0, 'هیچ جدول موقت _r11old باقی نماند', tables.map((t) => t.name).join(',') || 'ok')
}

console.log(`\n===== دور ۱۱: ${pass} موفق | ${fail} خطا =====`)
if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 130)))
process.exit(fail === 0 ? 0 : 1)
