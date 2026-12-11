import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const row = await db.setting.findUnique({ where: { key: 'aiFallbackKeys' } })
const keys = JSON.parse(String(row?.value ?? '{}')) as Record<string, string>
for (const model of ['Qwen/Qwen2.5-7B-Instruct', 'meta-llama/Llama-3.1-8B-Instruct']) {
  try {
    const r = await fetch('https://router.huggingface.co/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.huggingface}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Di: hola' }], max_tokens: 20 }),
      signal: AbortSignal.timeout(25_000),
    })
    console.log(`hf ${model}: HTTP ${r.status} ${r.status === 200 ? 'OK' : (await r.text()).slice(0, 120)}`)
  } catch (e) { console.log(`hf ${model}: ${e instanceof Error ? e.message : e}`) }
}
await db.$disconnect()
