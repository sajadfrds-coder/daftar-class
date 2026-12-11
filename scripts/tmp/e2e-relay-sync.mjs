// شبیه‌سازی آپدیت واقعی: از ابر (webhook) → رله → سندباکس → سینک فوری برگشت به ابر
import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const tg = JSON.parse((await p.setting.findUnique({ where: { key: 'telegram' } })).value)
await p.$disconnect()

const stranger = String(Date.now()).slice(-9)
const r = await fetch('https://daftar-kelas-md6f.zai-ai.site/api/telegram/relay', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-relay-secret': tg.webhookSecret },
  body: JSON.stringify({
    update_id: Math.floor(Date.now() / 1000),
    message: { chat: { id: Number(stranger) }, text: '/myid' },
  }),
})
console.log('cloud relay →', r.status)
