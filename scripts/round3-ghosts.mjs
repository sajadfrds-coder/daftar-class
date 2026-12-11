// شمارش شاگردهای تکراری با chatId های تستی (بازگشته از ابر = ghost)
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const rows = await db.$queryRawUnsafe(`SELECT id, name, telegramChatId, archived FROM Student WHERE telegramChatId LIKE '9900%' ORDER BY createdAt`)
console.log('شاگردهای ghost با chatId تستی:', rows.length)
for (const r of rows) console.log(`  ${r.id.slice(0, 10)} | ${r.name} | chat=${r.telegramChatId} | archived=${r.archived}`)
const subs = await db.$queryRawUnsafe(`SELECT COUNT(*) c FROM Submission`)
console.log('کل Submission:', subs[0].c)
await db.$disconnect()
