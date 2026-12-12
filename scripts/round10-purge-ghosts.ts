/**
 * دور ۱۰ — پاک‌سازی شاگردهای ghost «داور۵ پروبو» از دیتای زنده
 *
 * ریشه: round5-tmin-repro.ts با db.student.delete خام پاک می‌کرد — بدون tombstone.
 * سینک Beacon طی ۵ ثانیهٔ عمرِ شاگردِ تستی، او را به ابر می‌فرستاد؛ حذف اما هرگز
 * به ابر نمی‌رسید → هر deploy/merge بعدی ghost را از ابر برمی‌گرداند.
 * این اسکریپت با entombStudentCascade حذف می‌کند تا سنگ‌مزارش به ابر سینک شود.
 */
import { db } from '@/lib/db'
import { entombStudentCascade } from '@/lib/tombstones'

const ghosts = await db.student.findMany({ where: { telegramChatId: { startsWith: '9900' } } })
console.log(`ghost students: ${ghosts.length}`)
for (const g of ghosts) {
  await entombStudentCascade(g.id)
  await db.student.delete({ where: { id: g.id } }).catch(() => { /* حذف قبلی */ })
  console.log(`— حذف شد + سنگ‌مزار: ${g.name} (${g.id.slice(0, 8)})`)
}

// صف اعلان‌های چت جعلی هم پاک شود
const out = await db.botOutbox.deleteMany({ where: { OR: [{ chatId: { startsWith: '9900' } }, { chatId: '999777888' }] } })
console.log(`ghost outbox rows: ${out.count}`)

// آیا ghost دیگری جایی مانده؟
const leftS = await db.student.count({ where: { telegramChatId: { startsWith: '9900' } } })
console.log(`remaining ghost students: ${leftS}`)
process.exit(0)
