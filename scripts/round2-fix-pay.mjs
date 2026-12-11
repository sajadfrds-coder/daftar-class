import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const p = await db.$executeRawUnsafe(`DELETE FROM Payment WHERE studentId NOT IN (SELECT id FROM Student)`)
console.log(`🧹 ${p} Payment بی‌والد حذف شد`)
const pk = await db.$executeRawUnsafe(`DELETE FROM Package WHERE studentId NOT IN (SELECT id FROM Student)`)
console.log(`🧹 ${pk} Package بی‌والد حذف شد`)
await db.$disconnect()
