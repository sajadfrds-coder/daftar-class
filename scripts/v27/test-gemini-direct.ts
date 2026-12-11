/** تست مستقیم Gemini — فقط وضعیت HTTP و پیام خطا چاپ می‌شود، نه کلید */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const row = await db.setting.findUnique({ where: { key: 'aiFallbackKeys' } })
const keys = JSON.parse(String(row?.value ?? '{}')) as Record<string, string>
const gk = String(keys.gemini || '')
console.log(`کلید Gemini: طول=${gk.length}، شروع=${gk.slice(0, 3)}***`)
for (const model of ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash']) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(gk)}`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Di: hola' }] }] }),
      signal: AbortSignal.timeout(15_000),
    })
    const body = await res.text()
    const msg = body.replace(new RegExp(gk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '***')
    console.log(`${model}: HTTP ${res.status} → ${msg.slice(0, 220)}`)
    if (res.ok) break
  } catch (e) {
    console.log(`${model}: خطای شبکه ${e instanceof Error ? e.message : String(e)}`)
  }
}
await db.$disconnect()
