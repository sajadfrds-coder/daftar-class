import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const s = await p.setting.findUnique({ where: { key: 'drive' } })
if (s) {
  const v = JSON.parse(s.value)
  for (const [k, val] of Object.entries(v)) {
    const str = String(val)
    console.log(`${k}: ${str ? str.slice(0, 8) + '...(len ' + str.length + ')' : 'EMPTY'}`)
  }
} else console.log('NO drive setting')
await p.$disconnect()
