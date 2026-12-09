import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
async function main() {
  const rows = await db.dailyText.findMany({ orderBy: { at: 'desc' }, take: 5, include: { student: { select: { name: true } } } })
  for (const r of rows) console.log(`${r.at.toISOString().slice(0, 10)} | ${r.student.name} | وضعیت: ${r.status} | نمره: ${r.aiScore ?? '—'} | فیدبک: ${r.aiFeedback ? r.aiFeedback.length + ' نویسه' : '—'} | یادداشت استاد: ${r.aiTeacherNote ? 'دارد' : '—'}`)
  const stuck = await db.dailyText.count({ where: { status: 'error' } })
  console.log(`\nمتن‌های گیرکرده: ${stuck}`)
  const today = new Date(Date.now() - 24 * 3600_000)
  const jobs = await db.aIJob.findMany({ where: { at: { gte: today } }, orderBy: { at: 'desc' }, take: 10, select: { kind: true, status: true, at: true } })
  console.log('فراخوانی‌های اخیر (۲۴س):')
  for (const j of jobs) console.log(`  ${j.at.toISOString().slice(0, 16)} ${j.kind} ${j.status}`)
}
main().finally(() => db.$disconnect())
