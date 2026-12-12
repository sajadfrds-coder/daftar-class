/**
 * دور ۱۶ — ابزار پایدار: تست مدل‌های روزِ Gemini روی نقطهٔ OpenAI-compatible.
 * کلید را از DB می‌خواند (Setting.aiFallbackKeys.gemini) — هرگز در فایل نمی‌نشیند.
 * کاربرد: اگر روزی سرور به منطقهٔ مجاز Google AI رفت (یا برای مقایسه از ماشین آزاد)،
 * با این ابزار ببین کدام نامزد جواب می‌دهد.
 *
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/round16-model-hunt.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { getFallbackKeys, GEMINI_MODEL_CANDIDATES } from '../src/lib/ai-providers'

const URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'

async function testModel(key: string, model: string): Promise<boolean> {
  const t0 = Date.now()
  try {
    const r = await fetch(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: 12, messages: [{ role: 'user', content: 'say OK' }] }),
      signal: AbortSignal.timeout(30_000),
    })
    const body = (await r.text()).slice(0, 300).replaceAll(key, '«کلید»')
    if (r.ok) {
      const j = JSON.parse(body) as { choices?: { message?: { content?: string } }[] }
      console.log(`✓ ${model} → 200 (${Date.now() - t0}ms): ${JSON.stringify(j.choices?.[0]?.message?.content).slice(0, 50)}`)
      return true
    }
    let hint = ''
    try { hint = (JSON.parse(body) as { error?: { message?: string } }).error?.message?.slice(0, 140) || '' } catch { hint = body.slice(0, 110) }
    console.log(`✗ ${model} → ${r.status} (${Date.now() - t0}ms): ${hint.replace(/\n/g, ' ')}`)
    return false
  } catch (e) {
    console.log(`✗ ${model} → شبکه: ${e instanceof Error ? e.message : e} (${Date.now() - t0}ms)`)
    return false
  }
}

async function main() {
  const key = ((await getFallbackKeys()).gemini || '').trim()
  if (!key) { console.log('کلید Gemini در DB ثبت نشده — اول از پنل استاد بگذار.'); process.exit(1) }
  console.log(`کلید: •••${key.slice(-4)} — ${key.startsWith('AQ.') ? 'فرمت تازهٔ گوگل' : key.startsWith('AIza') ? 'فرمت قدیمی' : 'فرمت ناشناس'}\n`)
  const winners: string[] = []
  for (const m of GEMINI_MODEL_CANDIDATES) if (await testModel(key, m)) winners.push(m)
  console.log(`\n=== برنده‌ها: ${winners.length ? winners.join(', ') : 'هیچ (احتمالاً منطقهٔ سرور محدود است — مسیر Vertex/OpenRouter در اپ خودکار جایگزین می‌شود)'} ===`)
  process.exit(0)
}
void main()
