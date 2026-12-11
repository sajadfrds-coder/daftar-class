/**
 * تست زنجیرهٔ کامل: webhook عمومی → رله → سندباکس
 * آپدیت ساختگی از چتِ غیرواقعی — هیچ پیامی به کاربر واقعی نمی‌رسد.
 */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const tgRow = await db.setting.findUnique({ where: { key: 'telegram' } })
const t = JSON.parse(String(tgRow?.value ?? '{}')) as { webhookSecret?: string }
const secret = t.webhookSecret
if (!secret) { console.log('no secret — abort'); process.exit(1) }
const updateId = Math.floor(Date.now() / 1000) // یکتا و بزرگ
const body = {
  update_id: updateId,
  message: {
    message_id: 1,
    from: { id: 429999999, is_bot: false, first_name: 'ChainTest', username: 'chain_test_x' },
    chat: { id: 429999999, type: 'private' },
    date: Math.floor(Date.now() / 1000),
    text: '/myid',
  },
}
const r = await fetch('https://daftar-kelas-md6f.zai-ai.site/api/telegram/webhook', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(15_000),
})
console.log(`webhook → HTTP ${r.status}`)
await db.$disconnect()
