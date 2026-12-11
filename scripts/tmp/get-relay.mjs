import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const s = await p.setting.findUnique({ where: { key: 'telegram' } })
const v = JSON.parse(s.value)
console.log('relayUrl:', v.relayUrl)
console.log('webhookSecret:', v.webhookSecret ? 'SET' : 'NULL')
console.log('pollEnabled:', v.pollEnabled)
await p.$disconnect()
