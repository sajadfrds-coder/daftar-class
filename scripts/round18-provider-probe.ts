/**
 * دور ۱۸ (ادامه) — پروب خامِ تکه‌تکه: یک آرگومان می‌گیرد (groq/mistral/hf/pollinations/githubkey)
 * تا هر بخش مستقل اجرا شود و هنگِ یک بخش بقیه را بگیرد نکند.
 * کلید هرگز چاپ نمی‌شود.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()

const T = 11_000

async function post(url: string, key: string | null, body: unknown) {
  const t0 = Date.now()
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (key) headers.authorization = `Bearer ${key}`
    const r = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(T),
      cache: 'no-store',
    })
    const text = (await r.text().catch(() => '')).slice(0, 220).replace(/\s+/g, ' ')
    console.log(`status=${r.status} ${Date.now() - t0}ms «${text}»`)
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    console.log(`NET-ERROR ${Date.now() - t0}ms «${m.slice(0, 160)}»`)
  }
}

async function main() {
  const which = process.argv[2] || ''
  const row = await prisma.setting.findUnique({ where: { key: 'aiFallbackKeys' } })
  const keys = JSON.parse(row?.value || '{}') as Record<string, string>
  const msgs = [{ role: 'user', content: 'hi' }]

  if (which === 'groq' && keys.groq) {
    await post('https://api.groq.com/openai/v1/chat/completions', keys.groq, {
      model: 'llama-3.3-70b-versatile', messages: msgs, max_tokens: 5,
    })
  } else if (which === 'mistral' && keys.mistral) {
    await post('https://api.mistral.ai/v1/chat/completions', keys.mistral, {
      model: 'mistral-small-latest', messages: msgs, max_tokens: 5,
    })
  } else if (which === 'hf' && keys.huggingface) {
    await post('https://router.huggingface.co/v1/chat/completions', keys.huggingface, {
      model: 'meta-llama/Llama-3.1-8B-Instruct', messages: msgs, max_tokens: 5,
    })
  } else if (which === 'hf2' && keys.huggingface) {
    await post('https://router.huggingface.co/v1/chat/completions', keys.huggingface, {
      model: 'openai/gpt-oss-20b', messages: msgs, max_tokens: 5,
    })
  } else if (which === 'pollinations') {
    await post('https://text.pollinations.ai/openai', null, {
      model: 'openai-fast', messages: msgs, max_tokens: 5,
    })
  } else if (which === 'pollinations2') {
    await post('https://text.pollinations.ai/openai', null, {
      model: 'openai', messages: msgs, max_tokens: 5,
    })
  } else if (which === 'githubkey' && keys.github) {
    await post('https://models.github.ai/inference/chat/completions', keys.github, {
      model: 'openai/gpt-4o-mini', messages: msgs, max_tokens: 5,
    })
  } else {
    console.log(`نامعتبر یا کلید ندارد: ${which}`)
  }
  await prisma.$disconnect()
  process.exit(0)
}

main()
