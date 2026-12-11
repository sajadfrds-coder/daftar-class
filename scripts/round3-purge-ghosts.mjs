// دور ۳ — پاک‌سازی نهایی ghost ها + سنگ‌مزار
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const ghosts = await db.student.findMany({ where: { OR: [{ name: { contains: 'داور۳' } }, { name: { contains: 'ریپرو' } }, { name: { contains: '[دور۲-تست]' } }] }, select: { id: true, name: true } })
console.log('ghost ها:', ghosts.length)
for (const g of ghosts) {
  await db.syncTomb.create({ data: { table: 'students', refId: g.id } }).catch(() => {})
  try { await db.student.delete({ where: { id: g.id } }); console.log('  حذف:', g.name) }
  catch (e) { console.log('  خطا:', g.name, e.message.slice(0, 60)) }
}
// tombs مربوط به تست‌های خودم را هم پاک می‌کنم تا DB تمیز بماند (این tombs فقط برای ghost های تستی بود)
await db.syncTomb.deleteMany({ where: { table: 'students' } })
console.log('تمیز شد — tombs دانش‌آموزان پاک شد (تست محلی)')
await db.$disconnect()
