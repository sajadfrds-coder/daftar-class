import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const keys = await p.setting.findMany({ where: { key: { contains: 'ey' } } })
for (const k of keys) {
  console.log('KEY:', k.key)
  try {
    const v = JSON.parse(k.value)
    for (const [f, val] of Object.entries(v)) {
      console.log(`  ${f}: ${String(val).slice(0, 6)}...${String(val).slice(-4)} (len=${String(val).length})`)
    }
  } catch { console.log('  raw:', String(k.value).slice(0, 100)) }
}
const count = await p.setting.count()
console.log('total settings:', count)
await p.$disconnect()
