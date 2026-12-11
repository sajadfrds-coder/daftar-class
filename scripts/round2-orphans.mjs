// دور ۲ — شمارش ردیف‌های orphan در DB
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const q = async (sql) => (await db.$queryRawUnsafe(sql))[0]
const checks = [
  ['TaskItem بدون Task', `SELECT COUNT(*) c FROM TaskItem ti LEFT JOIN Task t ON ti.taskId=t.id WHERE t.id IS NULL`],
  ['Task بدون Student', `SELECT COUNT(*) c FROM Task t LEFT JOIN Student s ON t.studentId=s.id WHERE s.id IS NULL`],
  ['Session بدون Student', `SELECT COUNT(*) c FROM Session x LEFT JOIN Student s ON x.studentId=s.id WHERE s.id IS NULL`],
  ['Submission بدون Task', `SELECT COUNT(*) c FROM Submission su LEFT JOIN Task t ON su.taskId=t.id WHERE t.id IS NULL`],
  ['Payment بدون Student', `SELECT COUNT(*) c FROM Payment p LEFT JOIN Student s ON p.studentId=s.id WHERE s.id IS NULL`],
  ['StudentNote بدون Student', `SELECT COUNT(*) c FROM StudentNote n LEFT JOIN Student s ON n.studentId=s.id WHERE s.id IS NULL`],
  ['Task بدون dependsOnTask', `SELECT COUNT(*) c FROM Task t LEFT JOIN Task d ON t.dependsOnTaskId=d.id WHERE t.dependsOnTaskId IS NOT NULL AND d.id IS NULL`],
  ['TaskEdit بدون Task', `SELECT COUNT(*) c FROM TaskEdit e LEFT JOIN Task t ON e.taskId=t.id WHERE t.id IS NULL`],
  ['Attachment بدون Task', `SELECT COUNT(*) c FROM TaskAttachment a LEFT JOIN Task t ON a.taskId=t.id WHERE t.id IS NULL`],
  ['GradeEntry بدون Student', `SELECT COUNT(*) c FROM GradeEntry g LEFT JOIN Student s ON g.studentId=s.id WHERE s.id IS NULL`],
  ['ExamAttempt بدون Exam', `SELECT COUNT(*) c FROM ExamAttempt ea LEFT JOIN Exam e ON ea.examId=e.id WHERE e.id IS NULL`],
  ['DailyText بدون Student', `SELECT COUNT(*) c FROM DailyText d LEFT JOIN Student s ON d.studentId=s.id WHERE s.id IS NULL`],
  ['HandoutAssignment بدون Student', `SELECT COUNT(*) c FROM HandoutAssignment ha LEFT JOIN Student s ON ha.studentId=s.id WHERE s.id IS NULL`],
  ['GroupMember بدون Student', `SELECT COUNT(*) c FROM GroupMember gm LEFT JOIN Student s ON gm.studentId=s.id WHERE s.id IS NULL`],
  ['TaskItem دوباره (بعد از پاک‌سازی)', `SELECT COUNT(*) c FROM TaskItem ti LEFT JOIN Task t ON ti.taskId=t.id WHERE t.id IS NULL`],
]
let total = 0
for (const [name, sql] of checks) {
  const r = await q(sql)
  const c = Number(r.c || 0)
  if (c > 0) { console.log(`❌ ${name}: ${c}`); total += c } else console.log(`✅ ${name}: 0`)
}
console.log(total === 0 ? '\nبدون orphan' : `\nکل orphan: ${total}`)
await db.$disconnect()
