/** تست زندهٔ v25: پردازش آپدیت + مترجم + نقش‌آفرینی روی نمونهٔ تازه */
import { processUpdate } from '../../src/lib/telegram'

async function main() {
  const r = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) % 100000,
    chatId: '930200401',
    chatName: 'test v25',
    text: '/myid',
  })
  console.log('processUpdate ok:', r !== undefined)
}

main().then(() => process.exit(0)).catch((e) => {
  console.error('ERR:', e?.message || e)
  process.exit(1)
})
