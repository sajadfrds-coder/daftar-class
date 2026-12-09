import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
async function main() {
  const students = await db.student.findMany({ where: { archived: false }, select: { id: true, name: true, level: true, teacherId: true } })
  console.log('== شاگردها ==')
  for (const s of students) console.log(`${s.name} | سطح: ${s.level ?? '—'} | id: ${s.id.slice(0, 8)}`)
  const [sess, hand, asg, dts, jobs, conv] = await Promise.all([
    db.session.count(), db.handout.count(), db.handoutAssignment.count(),
    db.dailyText.count(), db.aIJob.count(), db.aIConversation.count(),
  ])
  console.log(`\nجلسات: ${sess} | جزوه‌ها: ${hand} | تخصیص‌ها: ${asg} | متن‌های روزانه: ${dts} | AIJob: ${jobs} | گفتگو: ${conv}`)
  const recentJobs = await db.aIJob.findMany({ orderBy: { at: 'desc' }, take: 15, select: { kind: true, status: true, at: true, feedback: true, error: true, durationMs: true } })
  console.log('\n== ۱۵ فراخوانی اخیر AI ==')
  for (const j of recentJobs) console.log(`${j.at.toISOString().slice(0, 16)} | ${j.kind} | ${j.status} | fb:${j.feedback ?? '-'} | ${j.durationMs ?? 0}ms | ${(j.error || '').slice(0, 80)}`)
  const lastDts = await db.dailyText.findMany({ orderBy: { at: 'desc' }, take: 6, select: { at: true, status: true, aiScore: true, aiTeacherNote: true, student: { select: { name: true } }, content: true } })
  console.log('\n== متن‌های روزانهٔ اخیر ==')
  for (const d of lastDts) console.log(`${d.at.toISOString().slice(0, 10)} | ${d.student.name} | ${d.status} | نمره: ${d.aiScore ?? '—'} | ${d.content.replace(/\s+/g,' ').slice(0, 80)}`)
  // جزوه‌ها و تخصیص‌ها
  const handouts = await db.handout.findMany({ orderBy: { createdAt: 'desc' }, take: 10, select: { title: true, level: true, tags: true, analysis: true, createdAt: true, _count: { select: { assignments: true } } } })
  console.log('\n== جزوه‌ها ==')
  for (const h of handouts) console.log(`«${h.title}» سطح:${h.level ?? '—'} برچسب:${h.tags ?? '—'} تخصیص:${h._count.assignments} تحلیل:${h.analysis ? 'دارد' : 'ندارد'}`)
}
main().finally(() => db.$disconnect())
