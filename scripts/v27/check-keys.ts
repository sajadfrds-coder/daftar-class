import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const rows = await db.setting.findMany({ where: { key: { contains: 'ai' } }, select: { key: true, value: true } })
for (const r of rows) {
  const v = String(r.value ?? '')
  const preview = v.length > 80 ? `${v.slice(0, 40)}…` : v.replace(/[A-Za-z0-9_\-]{20,}/g, m => `${m.slice(0,4)}***(${m.length}ch)`)
  console.log(`${r.key} = ${preview} (len=${v.length})`)
}
await db.$disconnect()
