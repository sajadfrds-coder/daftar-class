// پاک‌سازی نهایی ghost ها — این‌بار با سنگ‌مزار ماندگار
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const ghosts = await db.student.findMany({ where: { OR: [{ name: { contains: 'داور۳' } }, { name: { contains: '[دور۲-تست]' } }] }, select: { id: true, name: true } })
console.log('ghost:', ghosts.length)
for (const g of ghosts) {
  // آبشاری: همهٔ فرزندان
  const [sessions, tasks, items, subs, pays, paks, notes, grades, dailies, handAsg] = await Promise.all([
    db.session.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.task.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.taskItem.findMany({ where: { task: { studentId: g.id } }, select: { id: true } }),
    db.submission.findMany({ where: { task: { studentId: g.id } }, select: { id: true } }),
    db.payment.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.package.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.studentNote.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.gradeEntry.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.dailyText.findMany({ where: { studentId: g.id }, select: { id: true } }),
    db.handoutAssignment.findMany({ where: { studentId: g.id }, select: { id: true } }),
  ])
  const all = [
    ['students', [g.id]], ['sessions', sessions.map(r => r.id)], ['tasks', tasks.map(r => r.id)],
    ['items', items.map(r => r.id)], ['submissions', subs.map(r => r.id)], ['payments', pays.map(r => r.id)],
    ['packages', paks.map(r => r.id)], ['notes', notes.map(r => r.id)], ['grades', grades.map(r => r.id)],
    ['dailyTexts', dailies.map(r => r.id)], ['handoutAssignments', handAsg.map(r => r.id)],
  ]
  for (const [table, ids] of all) {
    for (const refId of ids) {
      await db.$executeRawUnsafe(`INSERT OR IGNORE INTO SyncTomb (id, "table", refId, deletedAt) VALUES (?, ?, ?, CURRENT_TIMESTAMP)`, `tb-${table}-${refId}`, table, refId)
    }
  }
  try { await db.student.delete({ where: { id: g.id } }) } catch (e) { console.log('  del err:', e.message.slice(0, 50)) }
}
console.log('انجام شد — سنگ‌مزارها ماندگارند')
const tombs = await db.syncTomb.count()
console.log('کل سنگ‌مزارها:', tombs)
await db.$disconnect()
