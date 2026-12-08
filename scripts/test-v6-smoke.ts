/**
 * تست دودِ نسخهٔ ۶ — بدون تغییر داده:
 *  • handleV6Text با آپدیت جعلی (غریبه/شاگرد نبودن) — نباید crash کند
 *  • handleV6Callback با دکمهٔ پنل از چت غیر استاد — باید «فقط استاد» بگوید
 * آیدی چت جعلی است؛ ارسال تلگرام اگر انجام شود به «chat not found» می‌خورد و بی‌اثر است.
 */
import { handleV6Text, handleV6Callback } from '../src/lib/telegram-v6'
import type { TelegramUpdate } from '../src/lib/telegram'

const fake: TelegramUpdate = {
  updateId: Math.floor(Math.random() * 1_000_000),
  chatId: '-999999001',
  chatName: 'تست',
  text: '/panel',
}

async function main() {
  console.log('--- handleV6Text /panel (غریبه) ---')
  const r1 = await handleV6Text(fake)
  console.log('handled =', r1)

  console.log('--- handleV6Text /finanzas (شاگرد نیست) ---')
  const r2 = await handleV6Text({ ...fake, text: '/finanzas' })
  console.log('handled =', r2)

  console.log('--- handleV6Text پیام آزاد (هیچ جریانی نیست) ---')
  const r3 = await handleV6Text({ ...fake, text: 'سلام' })
  console.log('handled =', r3)

  console.log('--- handleV6Callback v6:menu از چت غیر استاد ---')
  const r4 = await handleV6Callback({ ...fake, isCallback: true, callbackId: 'cb1' }, 'v6:menu')
  console.log('handled =', r4)

  console.log('--- handleV6Callback دکمهٔ ناشناخته v6:xxx ---')
  const r5 = await handleV6Callback({ ...fake, isCallback: true, callbackId: 'cb2' }, 'v6:xyz')
  console.log('handled =', r5)

  console.log('\nهمهٔ تست‌ها بدون خطا اجرا شد ✅')
  process.exit(0)
}

main().catch((e) => {
  console.error('خطا:', e)
  process.exit(1)
})
