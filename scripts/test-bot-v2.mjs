/**
 * تست موتور جدید ربات تلگرام — شبیه‌سازی آپدیت‌ها بدون نیاز به تلگرام واقعی.
 * جریان‌ها: /start با کد، /myid، /tareas، دکمهٔ شیشه‌ای (callback)، دستور ناشناخته.
 * ارسال واقعی به آیدی جعلی شکست می‌خورد (Chat not found) — منطقی و بی‌خطر است؛
 * هدف، سنجشِ صحت منطق و پای 数据‌دیتاست است.
 */
import { createJiti } from 'jiti'

const jiti = createJiti(import.meta.url, {
  alias: { '@': '/home/z/my-project/src' },
  interopDefault: true,
})
const tg = await jiti.import('/home/z/my-project/src/lib/telegram.ts')
const dbMod = await jiti.import('/home/z/my-project/src/lib/db.ts')
const db = dbMod.db

const FAKE_CHAT = '999111222'
let updateId = 1

async function sim(raw) {
  const parsed = tg.parseTelegramUpdate(raw)
  if (!parsed) {
    console.log(`  ↯ parse → null (قابل پردازش نیست)`)
    return null
  }
  const r = await tg.processUpdate(parsed)
  console.log(`  → matched: ${JSON.stringify(r.matched)}`)
  return r
}

function msg(text, chatId = FAKE_CHAT, name = 'تست کاربر') {
  updateId += 1
  return { update_id: updateId, message: { text, chat: { id: Number(chatId), first_name: name } } }
}
function cb(data) {
  updateId += 1
  return { update_id: updateId, callback_query: { id: String(updateId), data, message: { chat: { id: Number(FAKE_CHAT) } }, from: { first_name: 'تست کاربر' } } }
}

// ——— خواندن تنظیمات برای اطمینان ———
const settings = await tg.getTelegram()
console.log(`[۱] توکن ربات: ${settings?.botToken ? 'ثبت‌شده ✓' : 'ناپسند ✗'} | گفتگوی استاد: ${settings?.teacherChatId ?? '-'}`)

// ——— شاگرد آزمایشی ———
const student = await db.student.create({
  data: { name: 'تست ربات موقت', token: 'test-bot-token-xyz', level: 'A1' },
})
console.log(`[۲] شاگرد آزمایشی ساخته شد: ${student.id}`)

// تسک آزمایشی برای /tareas
const task = await db.task.create({
  data: {
    studentId: student.id,
    title: 'تمرین فعل ser',
    status: 'pending',
    dueDate: new Date(Date.now() + 3 * 24 * 3600 * 1000),
    items: { create: [{ text: 'صرف کامل فعل ser', order: 0 }] },
  },
})
console.log(`[۳] تکلیف آزمایشی ساخته شد: ${task.id}`)

console.log(`\n[۴] /start با کد اتصال شاگرد:`)
await sim(msg(`/start test-bot-token-xyz`))
const linked = await db.student.findUnique({ where: { id: student.id } })
console.log(`  telegramChatId شاگرد: ${linked.telegramChatId} ${linked.telegramChatId === FAKE_CHAT ? '✓ وصل شد' : '✗ نشد!'}`)

console.log(`\n[۵] /myid:`)
await sim(msg('/myid'))

console.log(`\n[۶] /tareas (شاگردِ وصل‌شده با یک تکلیف باز):`)
await sim(msg('/tareas'))

console.log(`\n[۷] دکمهٔ شیشه‌ای callback=myid:`)
await sim(cb('myid'))

console.log(`\n[۸] دکمهٔ شیشه‌ای callback=tasks:`)
await sim(cb('tasks'))

console.log(`\n[۹] دستور ناشناخته /foo:`)
await sim(msg('/foo'))

console.log(`\n[۱۰] /help:`)
await sim(msg('/help'))

console.log(`\n[۱۱] پیام آزاد از ناشناس:`)
await sim(msg('سلام ربات'))

console.log(`\n[۱۲] آپدیت خراب (بدنهٔ نامعتبر):`)
await sim({ update_id: 999, message: {} })

// ——— والد با کد p- ———
const parent = await db.student.update({
  where: { id: student.id },
  data: { parentToken: 'test-parent-token-abc' },
})
console.log(`\n[۱۳] /start p-کد والد:`)
await sim(msg('/start p-test-parent-token-abc'))
const withParent = await db.student.findUnique({ where: { id: student.id } })
console.log(`  parentChatId: ${withParent.parentChatId} ${withParent.parentChatId === FAKE_CHAT ? '✓ والد وصل شد' : '✗ نشد!'}`)

console.log(`\n[۱۴] /tareas بعد از اتصال والد:`)
await sim(msg('/tareas'))

// ——— پاک‌سازی ———
await db.student.delete({ where: { id: student.id } })
console.log(`\n[۱۵] شاگرد آزمایشی و تکالیفش حذف شدند ✓`)

console.log('\n════ همهٔ تست‌ها انجام شد ════')
process.exit(0)
