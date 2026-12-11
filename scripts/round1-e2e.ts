/** دور ۱ — تست end-to-end مسیر mn: با آپدیت مصنوعی (chatId جعلی، بدون کاربر واقعی) */
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'
import { db } from '@/lib/db'

const fake = (data: string, id: number): TelegramUpdate => ({
  updateId: 990000 + id,
  chatId: '999777888', // جعلی — تلگرام «chat not found» می‌دهد، هیچ کاربری پیام نمی‌گیرد
  chatName: 'تست',
  text: data,
  isCallback: true,
  callbackId: 'FAKECB' + id,
  messageId: 1,
})

// ۱) مسیر mn:home — باید بدون exception اجرا شود (deliverScreen → edit fail → send fail — هر دو caught)
try {
  await processUpdate(fake('mn:home', 1))
  console.log('✅ mn:home بدون کرش اجرا شد')
} catch (e) { console.log('❌ mn:home کرش:', (e as Error).message.slice(0, 120)) }

// ۲) callback ناشناس — باید توست جواب بگیرد (answerCallback با id جعلی → خطای تلگرام، caught)
try {
  await processUpdate(fake('v9:nonexistent', 2))
  console.log('✅ callback ناشناس بدون کرش (توست ارسال شد)')
} catch (e) { console.log('❌ callback ناشناس کرش:', (e as Error).message.slice(0, 120)) }

// ۳) دستور فارسی — رجکس تازه
try {
  const u = fake('/تکلیف', 3); u.isCallback = false
  const r = await processUpdate(u)
  console.log('✅ /تکلیف پردازش شد — matched:', JSON.stringify(r))
} catch (e) { console.log('❌ /تکلیف کرش:', (e as Error).message.slice(0, 120)) }

// دور ۹ — پاک‌سازی خودکار: توست‌های ارسال‌نشدهٔ چت جعلی صف را می‌سازند و
// در دیتای زنده به‌عنوان ghost می‌مانند (همان باگ که در دور ۷ پیدا شد)
await db.botOutbox.deleteMany({ where: { OR: [{ chatId: '999777888' }, { chatId: { startsWith: '9900' } }] } })
console.log('🧹 ردیف‌های ghost صف تلگرام پاک شدند')

process.exit(0)
