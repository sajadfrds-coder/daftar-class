// دور ۲ — پاک‌سازی ردیف‌های orphan
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const r = await db.$executeRawUnsafe(`DELETE FROM TaskItem WHERE taskId NOT IN (SELECT id FROM Task)`)
console.log(`🧹 ${r} TaskItem بی‌والد حذف شد`)
const left = await db.$queryRawUnsafe(`SELECT COUNT(*) c FROM TaskItem ti LEFT JOIN Task t ON ti.taskId=t.id WHERE t.id IS NULL`)
console.log('باقی‌مانده:', Number(left[0].c))
await db.$disconnect()
