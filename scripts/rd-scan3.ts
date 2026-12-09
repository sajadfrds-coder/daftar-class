import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
async function main() {
  const settings = await db.setting.findMany()
  console.log('== تنظیمات ==')
  for (const s of settings) console.log(`${s.key} = ${s.value.slice(0, 120)}`)
  const errs = await db.dailyText.findMany({ where: { status: 'error' }, select: { id: true, studentId: true, content: true, at: true } })
  console.log('\n== متن‌های خطادار ==')
  for (const e of errs) console.log(`${e.id} | ${e.studentId.slice(0,8)} | ${e.content.slice(0,60)}`)
  const errJobs = await db.aIJob.findMany({ where: { status: 'error' }, orderBy: { at: 'desc' }, take: 8, select: { kind: true, at: true, error: true } })
  console.log('\n== خطاهای اخیر AIJob ==')
  for (const j of errJobs) console.log(`${j.at.toISOString().slice(0,16)} | ${j.kind} | ${(j.error||'').slice(0,140)}`)
  // چند job موفق recent با kind daily_text — برای دیدن آیا خروجی JSON سالم بوده (output طول)
  const okJobs = await db.aIJob.findMany({ where: { kind: 'daily_text', status: 'done' }, orderBy: { at: 'desc' }, take: 5, select: { at: true, output: true, tokensOut: true, retries: true } })
  console.log('\n== خروجی daily_text های اخیر (طول/توکن) ==')
  for (const j of okJobs) console.log(`${j.at.toISOString().slice(0,16)} | len:${j.output.length} | tok:${j.tokensOut} | retries:${j.retries} | پايان: ${JSON.stringify(j.output.slice(-60))}`)
}
main().finally(() => db.$disconnect())
