/** کدام مدل‌های Mistral/HF واقعاً رایگانِ قابل‌چت‌اند؟ */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { getFallbackKeys } from '../src/lib/ai-providers'

async function chat(url: string, key: string, model: string, extraHeaders?: Record<string, string>) {
  const t0 = Date.now()
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...(extraHeaders || {}) },
      body: JSON.stringify({ model, max_tokens: 15, messages: [{ role: 'user', content: 'Di: OK' }] }),
      signal: AbortSignal.timeout(30_000),
    })
    const body = await r.text()
    if (r.ok) {
      const j = JSON.parse(body) as { choices?: { message?: { content?: string } }[] }
      return `OK (${Date.now() - t0}ms) → ${JSON.stringify(j.choices?.[0]?.message?.content || '').slice(0, 40)}`
    }
    return `✗ ${r.status}: ${body.slice(0, 90).replace(/\n/g, ' ')}`
  } catch (e) { return `✗ ${e instanceof Error ? e.message.slice(0, 60) : e}` }
}

async function main() {
  const keys = await getFallbackKeys()

  console.log('=== MISTRAL (کلید سالم است — مدل رایگان پیدا کن) ===')
  // اول لیست کامل مدل‌ها
  try {
    const r = await fetch('https://api.mistral.ai/v1/models', { headers: { authorization: `Bearer ${keys.mistral}` }, signal: AbortSignal.timeout(15_000) })
    if (r.ok) {
      const j = (await r.json()) as { data?: { id: string }[] }
      console.log('  همهٔ مدل‌ها:', (j.data || []).map((m) => m.id).join(', '))
    }
  } catch { /* ادامه */ }
  for (const m of ['open-mistral-nemo', 'ministral-3b-latest', 'ministral-8b-latest', 'mistral-small-latest', 'mistral-medium-latest', 'magistral-small-latest', 'open-mistral-7b']) {
    console.log(`  ${m.padEnd(22)} ${await chat('https://api.mistral.ai/v1/chat/completions', keys.mistral || '', m)}`)
  }

  console.log('\n=== HUGGINGFACE (مدل‌های کوچک — شاید free tier) ===')
  for (const m of ['meta-llama/Llama-3.1-8B-Instruct', 'meta-llama/Llama-3.2-3B-Instruct', 'Qwen/Qwen3.5-9B', 'HuggingFaceH4/zephyr-7b-beta', 'microsoft/Phi-3.5-mini-instruct']) {
    console.log(`  ${m.padEnd(42)} ${await chat('https://router.huggingface.co/v1/chat/completions', keys.huggingface || '', m)}`)
  }

  console.log('\n=== POLLINATIONS مدل‌های مختلف ===')
  for (const m of ['openai', 'mistral', 'llama', 'openai-large']) {
    console.log(`  ${m.padEnd(14)} ${await chat('https://text.pollinations.ai/openai', '', m, { 'x-referrer': 'daftar-kelas' })}`)
  }
  process.exit(0)
}
void main()
