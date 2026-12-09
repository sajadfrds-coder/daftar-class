import { PrismaClient } from '@prisma/client'
import { writeFileSync } from 'fs'
const db = new PrismaClient()
async function main() {
  const jobs = await db.aIJob.findMany({
    where: { kind: 'daily_text', status: 'done', at: { gte: new Date('2026-12-09T00:00:00Z') } },
    orderBy: { at: 'desc' }, take: 2, select: { at: true, output: true },
  })
  jobs.forEach((j, i) => writeFileSync(`/tmp/rd-broken-${i}.txt`, j.output || ''))
  console.log('dumped')
}
main().finally(() => db.$disconnect())
