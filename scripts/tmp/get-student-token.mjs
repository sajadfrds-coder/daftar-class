import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const s = await p.student.findFirst({ where: { archived: false }, select: { token: true, name: true } })
console.log(s ? s.token : 'NONE')
await p.$disconnect()
