import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const s = await db.student.findFirst({ where: { archived: false }, select: { token: true } })
if (s?.token) {
  const r = await fetch(`http://localhost:3000/api/student-view?s=${s.token}`, { signal: AbortSignal.timeout(20000) })
  const j: any = await r.json().catch(() => ({}))
  console.log(`student-view API: ${r.status} bytes=${JSON.stringify(j).length} tasks=${j?.tasks?.length ?? 'n/a'}`)
  const r2 = await fetch(`http://localhost:3000/?s=${s.token}`, { signal: AbortSignal.timeout(20000) })
  console.log(`student page: ${r2.status}`)
  const p = await db.student.findFirst({ where: { archived: false, parentToken: { not: null } }, select: { parentToken: true } })
  if (p?.parentToken) {
    const r3 = await fetch(`http://localhost:3000/api/parent-view?p=${p.parentToken}`, { signal: AbortSignal.timeout(20000) })
    console.log(`parent-view API: ${r3.status}`)
  }
} else console.log('no student')
await db.$disconnect()
