import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const evs = await db.botEvent.findMany({ orderBy: { at: 'desc' }, take: 3, select: { kind: true, title: true, at: true } })
for (const e of evs) console.log(`${e.kind} | ${e.title} | ${e.at.toISOString()}`)
await db.$disconnect()
