import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const tg = JSON.parse((await p.setting.findUnique({ where: { key: 'telegram' } })).value)
// توکن رمز است؟ (enc:v1:) — مثل برنامه با TELEGRAM_ENC_KEY رمزگشایی می‌کنیم
import { createDecipheriv, createHash } from 'crypto'
let token = tg.botToken
if (token && token.startsWith('enc:v1:')) {
  const key = createHash('sha256').update(process.env.TELEGRAM_ENC_KEY || 'daftar-kelas-bot-enc-default-v1').digest()
  const [ivS, tagS, dataS] = token.slice('enc:v1:'.length).split('.')
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(ivS, 'base64url'))
  d.setAuthTag(Buffer.from(tagS, 'base64url'))
  token = Buffer.concat([d.update(Buffer.from(dataS, 'base64url')), d.final()]).toString('utf8')
}
const r = await fetch(`https://api.telegram.org/bot${token}/getMyCommands`).then(r => r.json())
console.log('default scope commands:', r.ok ? r.result.map(c => c.command).join(', ') : 'FAIL')
const t2 = await fetch(`https://api.telegram.org/bot${token}/getMyCommands?scope=${encodeURIComponent('{"type":"chat","chat_id":' + tg.teacherChatId + '}')}`).then(r => r.json())
console.log('teacher scope commands:', t2.ok ? t2.result.map(c => c.command).join(', ') : 'FAIL')
await p.$disconnect()
process.exit(0)
