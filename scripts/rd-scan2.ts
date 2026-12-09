import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
async function main() {
  const students = await db.student.findMany({ where: { archived: false }, select: { id: true, name: true, level: true, goal: true, notes: true } })
  for (const s of students) {
    const sessions = await db.session.findMany({ where: { studentId: s.id, status: { in: ['held','makeup'] } }, orderBy: { date: 'desc' }, take: 30, select: { date: true, topics: true, notes: true, durationMin: true } })
    if (!sessions.length) continue
    console.log(`\n=== ${s.name} (سطح ${s.level ?? '—'}) — ${sessions.length} جلسه ===`)
    for (const x of sessions) console.log(`  ${x.date.toISOString().slice(0,10)} (${x.durationMin}د): «${x.topics}»${x.notes ? ` | یادداشت: ${x.notes.slice(0,60)}` : ''}`)
  }
}
main().finally(() => db.$disconnect())
