import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const s = await db.student.findFirst({ where: { archived: false }, select: { token: true } })
process.stdout.write('TOKEN=' + (s?.token ?? 'none') + '\n')
await db.$disconnect()
