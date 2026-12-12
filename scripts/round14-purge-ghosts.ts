/**
 * دور ۱۴ — پاک‌سازی ghostهای تجمیعی سوئیت‌های رگرسیون
 *
 * ریشه: round14-e2e و test-v6-e2e با delete خام پاک می‌کردند؛ در ۵ ثانیهٔ عمرِ
 * شاگرد تستی، beacon او را به ابر پوش می‌کرد، حذف اما بدون سنگ‌مزار به ابر
 * نمی‌رسید → pull بعدی ghost را زنده برمی‌گرداند (همان مکانیزم دور ۱۰).
 * شواهد: ۳ شاگرد «تست موقت v6» از دورهای قبل + ۳ شاگرد دور ۱۴ این نشست.
 *
 * این اجرا: entombStudentCascade (سنگ‌مزار همهٔ فرزندان) + حذف؛
 * beacon سنگ‌مزارها را به ابر می‌برد و apply دو-سویی (دور ۱۲) هر دو سو را پاک می‌کند.
 */
import { db } from '@/lib/db'
import { entombStudentCascade } from '@/lib/tombstones'

const targets = await db.student.findMany({
  where: { OR: [{ name: { startsWith: 'داور۱۴' } }, { name: 'تست موقت v6' }, { familyKey: { startsWith: 'r14khanevade' } }] },
  select: { id: true, name: true },
})
console.log(`ghost students: ${targets.length}`)
for (const g of targets) {
  await entombStudentCascade(g.id)
  await db.student.delete({ where: { id: g.id } }).catch(() => {})
  console.log(`— حذف شد + سنگ‌مزار: ${g.name} (${g.id.slice(0, 8)})`)
}

// نمره‌های یتیم نشده هم اگر جا مانده باشد (FK cascade باید برده باشد)
const grades = await db.gradeEntry.deleteMany({ where: { OR: [{ note: { contains: 'r14att' } }, { note: { contains: 'r14long' } }] } })
console.log(`grade rows scrubbed: ${grades.count}`)

// ردیف صف معلق باقی‌مانده از سوئیت‌های قبلی (چت منفی ساختگی)
const out = await db.botOutbox.deleteMany({ where: { OR: [{ chatId: { startsWith: '9900' } }, { chatId: { startsWith: '-999' } }, { chatId: '999777888' }] } })
console.log(`outbox rows scrubbed: ${out.count}`)

const left = await db.student.count({ where: { OR: [{ name: { startsWith: 'داور۱۴' } }, { name: 'تست موقت v6' }] } })
console.log(`remaining ghosts: ${left}`)
process.exit(0)
