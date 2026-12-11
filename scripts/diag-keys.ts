/** تشخیص دقیق کلیدهای کاربر: مدل‌های در دسترس Gemini + وضعیت Groq */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { getFallbackKeys } from '../src/lib/ai-providers'
import { getSetting } from '../src/lib/settings'

async function main() {
  const keys = await getFallbackKeys()
  const mask = (k?: string) => (k ? `•••${k.slice(-6)}` : 'none')

  // ——— Gemini: لیست مدل‌های مجاز این کلید ———
  console.log(`\n[GEMINI] key=${mask(keys.gemini)}`)
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': keys.gemini || '' },
      signal: AbortSignal.timeout(20_000),
    })
    const body = await r.text()
    if (!r.ok) {
      console.log(`  لیست مدل‌ها ناموفق: ${r.status} ${body.slice(0, 200)}`)
    } else {
      const j = JSON.parse(body) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }
      const chat = (j.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace('models/', ''))
      console.log(`  مدل‌های چتِ در دسترس (${chat.length}): ${chat.join(', ')}`)
    }
  } catch (e) { console.log(`  خطا: ${e instanceof Error ? e.message : e}`) }

  // تست چت با چند نام مدل روی نقطهٔ OpenAI-compatible
  for (const model of ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite']) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${keys.gemini}` },
        body: JSON.stringify({ model, max_tokens: 12, messages: [{ role: 'user', content: 'say OK' }] }),
        signal: AbortSignal.timeout(25_000),
      })
      const body = await r.text()
      if (r.ok) {
        const j = JSON.parse(body) as { choices?: { message?: { content?: string } }[] }
        console.log(`  ✓ chat ${model} → ${JSON.stringify(j.choices?.[0]?.message?.content).slice(0, 30)}`)
      } else {
        console.log(`  ✗ chat ${model} → ${r.status} ${body.slice(0, 100).replace(/\n/g, ' ')}`)
      }
    } catch (e) { console.log(`  ✗ chat ${model} → ${e instanceof Error ? e.message : e}`) }
  }

  // ——— Groq: وضعیت کلید ———
  console.log(`\n[GROQ] key=${mask(keys.groq)}`)
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { authorization: `Bearer ${keys.groq}` },
      signal: AbortSignal.timeout(20_000),
    })
    const body = await r.text()
    console.log(`  GET /models → ${r.status}: ${r.ok ? 'کلید سالم' : body.slice(0, 160).replace(/\n/g, ' ')}`)
    if (r.ok) {
      const j = JSON.parse(body) as { data?: { id: string }[] }
      const ids = (j.data || []).map((m) => m.id).filter((id) => /llama-3|-gpt|qwen|kimi/i.test(id))
      console.log(`  مدل‌های شاخص: ${ids.slice(0, 12).join(', ')}`)
    }
  } catch (e) { console.log(`  خطا: ${e instanceof Error ? e.message : e}`) }

  // ——— Mistral: شاید مدل دیگری کار کند؟ ———
  console.log(`\n[MISTRAL] key=${mask(keys.mistral)}`)
  try {
    const r = await fetch('https://api.mistral.ai/v1/models', {
      headers: { authorization: `Bearer ${keys.mistral}` },
      signal: AbortSignal.timeout(20_000),
    })
    const body = await r.text()
    console.log(`  GET /models → ${r.status}: ${r.ok ? 'کلید سالم' : body.slice(0, 120).replace(/\n/g, ' ')}`)
  } catch (e) { console.log(`  خطا: ${e instanceof Error ? e.message : e}`) }

  // ——— HuggingFace router: لیست مدل‌ها ———
  console.log(`\n[HUGGINGFACE] key=${mask(keys.huggingface)}`)
  try {
    const r = await fetch('https://router.huggingface.co/v1/models', {
      headers: { authorization: `Bearer ${keys.huggingface}` },
      signal: AbortSignal.timeout(20_000),
    })
    console.log(`  GET /models → ${r.status}${r.ok ? ' (کلید سالم — ولی چت ۴۰۲ داد؛ شاید نیاز به مدل specific-provider free)' : ''}`)
    if (r.ok) {
      const body = await r.text()
      const j = JSON.parse(body) as { data?: { id: string }[] }
      const free = (j.data || []).map((m) => m.id).filter((id) => /llama-3|qwen|zephyr|phi/i.test(id)).slice(0, 12)
      console.log(`  مدل‌ها (نمونه): ${free.join(', ')}`)
    }
  } catch (e) { console.log(`  خطا: ${e instanceof Error ? e.message : e}`) }

  // ——— تنظیمات تلگرام برای relayUrl (برای سینک) ———
  const tg = await getSetting<{ relayUrl?: string; webhookSecret?: string }>('telegram')
  console.log(`\n[SYNC] relayUrl=${tg?.relayUrl ? 'دارد' : 'ندارد'}  webhookSecret=${tg?.webhookSecret ? 'دارد' : 'ندارت'}`)
  process.exit(0)
}
void main()
