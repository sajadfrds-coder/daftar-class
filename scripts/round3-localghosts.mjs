import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const ghosts = await db.student.findMany({ where: { OR: [{ name: { contains: 'داور۳' } }, { name: { contains: '[دور۲-تست]' } }] }, select: { id: true, name: true, createdAt: true } })
console.log('ghost محلی:', ghosts.length)
for (const g of ghosts.slice(0, 5)) console.log('  ', g.name, '|', g.createdAt)
await db.$disconnect()
