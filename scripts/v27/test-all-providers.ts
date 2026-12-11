/** تست مستقیم همهٔ کلیدهای ذخیره‌شده — فقط HTTP status و پیام خطا */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const row = await db.setting.findUnique({ where: { key: 'aiFallbackKeys' } })
const keys = JSON.parse(String(row?.value ?? '{}')) as Record<string, string>

// Groq (OpenAI-compatible)
try {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.groq}` },
    body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages: [{ role: 'user', content: 'Di: hola' }], max_tokens: 20 }),
    signal: AbortSignal.timeout(15_000),
  })
  console.log(`groq: HTTP ${r.status} ${r.status === 200 ? 'OK ✓' : (await r.text()).slice(0, 150)}`)
} catch (e) { console.log(`groq: شبکه — ${e instanceof Error ? e.message : e}`) }

// Mistral
try {
  const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.mistral}` },
    body: JSON.stringify({ model: 'mistral-small-latest', messages: [{ role: 'user', content: 'Di: hola' }], max_tokens: 20 }),
    signal: AbortSignal.timeout(15_000),
  })
  console.log(`mistral: HTTP ${r.status} ${r.status === 200 ? 'OK ✓' : (await r.text()).slice(0, 150)}`)
} catch (e) { console.log(`mistral: شبکه — ${e instanceof Error ? e.message : e}`) }

// HuggingFace (router)
try {
  const r = await fetch('https://router.huggingface.co/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.huggingface}` },
    body: JSON.stringify({ model: 'mistralai/Mistral-7B-Instruct-v0.3', messages: [{ role: 'user', content: 'Di: hola' }], max_tokens: 20 }),
    signal: AbortSignal.timeout(20_000),
  })
  console.log(`huggingface: HTTP ${r.status} ${r.status === 200 ? 'OK ✓' : (await r.text()).slice(0, 150)}`)
} catch (e) { console.log(`huggingface: شبکه — ${e instanceof Error ? e.message : e}`) }

await db.$disconnect()
