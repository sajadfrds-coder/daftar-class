/**
 * دور ۵ — repro رگرسیون tmin: آیا timeSpentMin بعد از callback ثبت می‌شود؟
 * و آیا beacon سینک production آن را برمی‌گرداند؟
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { entombStudentCascade } from '@/lib/tombstones'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'

const FAKE_CHAT = '9900770055'
let uid = 0
const cb = (data: string): TelegramUpdate => ({ updateId: 990700 + uid++, chatId: FAKE_CHAT, chatName: 'ت', text: data, isCallback: true, callbackId: 'R5' + uid, messageId: 999000 + uid })

const s = await db.student.create({
  data: {
    name: 'داور۵ پروبو', email: 'r5tmin@example.com', level: 'B1',
    token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
    telegramChatId: FAKE_CHAT,
  },
})
const t = await db.task.create({
  data: {
    studentId: s.id, title: 'پروبو دور۵', dueDate: new Date(Date.now() + 86_400_000),
    items: { create: [{ text: 'آیتم', order: 0 }] },
  },
})
console.log('task:', t.id.slice(0, 8), '| student:', s.id.slice(0, 8))

try {
  await processUpdate(cb(`tmin:${t.id}:45`))
  const r1 = await db.task.findUnique({ where: { id: t.id }, select: { timeSpentMin: true, timeReportedAt: true, updatedAt: true } })
  console.log('بلافاصله پس از tmin:', JSON.stringify(r1))

  // صبر برای یک چرخهٔ beacon سینک production (هر ۵ ثانیه)
  await new Promise((r) => setTimeout(r, 6_500))
  const r2 = await db.task.findUnique({ where: { id: t.id }, select: { timeSpentMin: true, timeReportedAt: true, updatedAt: true } })
  console.log('پس از ۶.۵ ثانیه (یک چرخه beacon):', JSON.stringify(r2))

  await new Promise((r) => setTimeout(r, 6_500))
  const r3 = await db.task.findUnique({ where: { id: t.id }, select: { timeSpentMin: true, timeReportedAt: true, updatedAt: true } })
  console.log('پس از ۱۳ ثانیه (دو چرخه beacon):', JSON.stringify(r3))
} finally {
  // دور ۱۰ — حذف باید با سنگ‌مزار بپیچد: حذف خام از سینک پنهان می‌ماند؛
  // بیکن طی ۵ ثانیهٔ عمرِ شاگردِ تستی او را به ابر فرستاده بود و ghost
  // در هر deploy بعدی از ابر برمی‌گشت (۳ شاگرد «داور۵ پروبو» در دیتای زنده).
  try {
    await entombStudentCascade(s.id)
    await db.student.delete({ where: { id: s.id } })
  } catch { /* بی‌اهمیت */ }
  // دور ۷ — ردیف‌های صف اعلانِ چت ساختگی را پاک کن تا در دیتابیس زنده نمانند
  try { await db.botOutbox.deleteMany({ where: { chatId: FAKE_CHAT } }) } catch { /* بی‌اهمیت */ }
  await db.$disconnect()
}
