import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const s = await p.setting.findUnique({ where: { key: 'publicBaseUrl' } })
console.log('sandbox publicBaseUrl:', s ? s.value : '(unset)')
await p.$disconnect()
