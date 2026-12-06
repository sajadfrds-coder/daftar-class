/**
 * تست دود ربات نسخهٔ ۴ — شبیه‌سازی آپدیت‌های تلگرام بدون تلگرامِ واقعی:
 *  ۱) غریبه → باید رویداد stranger ثبت شود (۸۵)
 *  ۲) /myid از غریبه → پاسخ (پیام به آیدی غیرواقعی خطای chat-not-found می‌دهد — طبیعی است)
 *  ۳) دستور ناشناخته از گفتگوی استاد
 * اجرا: bunx tsx scripts/smoke-bot.ts
 */
import { processUpdate, parseTelegramUpdate } from '../src/lib/telegram'
import { listBotEvents, getBotFeatures, verifyBotPin, setBotPin } from '../src/lib/bot-stats'
import { db } from '../src/lib/db'

async function main() {
  const strangerId = String(900100200 + Math.floor(Math.random() * 1000))
  // ۱) غریبه /myid — همیشه پاسخ می‌گیرد + رویداد ثبت می‌شود
  const r1 = await processUpdate({
    updateId: Math.floor(Date.now() / 1000),
    chatId: strangerId,
    chatName: 'تست غریبه',
    text: '/myid',
  })
  console.log('1) stranger /myid →', r1)

  // ۲) پیام آزاد غریبه → گیت لیست‌سفید + رویداد
  const r2 = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 1,
    chatId: strangerId,
    chatName: 'تست غریبه',
    text: 'سلام',
  })
  console.log('2) stranger free message →', r2)

  // ۳) callback ناشناس (دکمه tasks) → توست رد
  const r3 = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 2,
    chatId: strangerId,
    chatName: 'تست غریبه',
    text: 'tasks',
    isCallback: true,
    callbackId: 'cb-test-1',
  })
  console.log('3) stranger callback →', r3)

  // ۴) پارس آپدیت رسانه‌ای
  const parsed = parseTelegramUpdate({
    update_id: 1,
    message: {
      text: '',
      caption: 'تحویل تکلیف فعل‌ها',
      photo: [{ file_id: 'photo-123', file_size: 1000 }],
      chat: { id: Number(strangerId), first_name: 'تست' },
    },
  })
  console.log('4) media parse →', parsed ? { kind: parsed.media?.kind, text: parsed.text, chatId: parsed.chatId } : null)

  // ۵) رویدادهای غریبه از دیتابیس
  const events = await listBotEvents({ kind: 'stranger', take: 5 })
  console.log('5) stranger events →', events.length, events[0]?.title || '(none)')

  // ۶) قابلیت‌ها + PIN
  const f = await getBotFeatures()
  console.log('6) features →', Object.keys(f).length, 'کلید')
  await setBotPin('12345')
  console.log('7) pin verify →', await verifyBotPin('12345'), '(wrong:', await verifyBotPin('9999'), ')')
  await setBotPin(null)

  // ۸) پاک‌سازی رویدادهای تست
  await db.botEvent.deleteMany({ where: { chatId: strangerId } })
  console.log('8) cleanup done')
}

main().catch((e) => {
  console.error('SMOKE FAIL:', e?.message || e)
  process.exit(1)
})
