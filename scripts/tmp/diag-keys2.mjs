// تشخیص دقیق: کلید Groq معتبر است؟ مدل‌های موجود؟
import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const keys = JSON.parse((await p.setting.findUnique({ where: { key: 'aiFallbackKeys' } })).value)
await p.$disconnect()

// GROQ: لیست مدل‌ها با همین کلید
try {
  const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { authorization: `Bearer ${keys.groq}` } })
  const j = await r.json()
  if (r.ok) {
    const ids = (j.data || []).map(m => m.id).filter(id => /llama|openai|gpt|qwen|kim/i.test(id))
    console.log('GROQ models OK:', ids.slice(0, 12).join(', '))
  } else console.log('GROQ models FAIL:', r.status, JSON.stringify(j).slice(0, 200))
} catch (e) { console.log('GROQ error', e.message) }

// MISTRAL: لیست مدل‌ها
try {
  const r = await fetch('https://api.mistral.ai/v1/models', { headers: { authorization: `Bearer ${keys.mistral}` } })
  const j = await r.json()
  if (r.ok) console.log('MISTRAL models OK:', (j.data || []).map(m => m.id).slice(0, 8).join(', '))
  else console.log('MISTRAL models FAIL:', r.status, JSON.stringify(j).slice(0, 150))
} catch (e) { console.log('MISTRAL error', e.message) }

// GEMINI: به‌جای openai-compat، REST مستقیم generateContent
try {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${keys.gemini}`, {})
  const j = await r.json()
  console.log('GEMINI models:', r.ok ? 'OK ' + (j.models || []).length : 'FAIL ' + r.status + ' ' + JSON.stringify(j).slice(0, 120))
} catch (e) { console.log('GEMINI error', e.message) }

// HUGGINGFACE: whoami
try {
  const r = await fetch('https://huggingface.co/api/whoami-v2', { headers: { authorization: `Bearer ${keys.huggingface}` } })
  const j = await r.json()
  console.log('HF whoami:', r.ok ? 'OK ' + (j.name || '') : 'FAIL ' + r.status)
} catch (e) { console.log('HF error', e.message) }
process.exit(0)
