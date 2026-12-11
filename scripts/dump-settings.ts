import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const rows = await db.setting.findMany()
for (const r of rows) {
  let v = r.value
  try {
    const j = JSON.parse(r.value)
    v = JSON.stringify(j)
  } catch {}
  console.log(`KEY=${r.key}`)
  console.log(v.length > 400 ? v.slice(0, 400) + ` …(+${v.length - 400})` : v)
  console.log('---')
}
console.log('TEACHERS:', await db.teacher.count())
console.log('STUDENTS:', await db.student.count())
await db.$disconnect()
