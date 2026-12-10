import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const keys = JSON.parse((await p.setting.findUnique({ where: { key: 'aiFallbackKeys' } })).value)
await p.$disconnect()
for (const model of ['ministral-14b-latest', 'ministral-3b-latest', 'codestral-latest']) {
  try {
    const t0 = Date.now()
    const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keys.mistral}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'فقط بنویس: تست موفق' }], max_tokens: 20 }),
    })
    const j = await r.json()
    if (r.ok) console.log(`${model}: ✅ OK (${Date.now()-t0}ms) «${(j.choices?.[0]?.message?.content||'').slice(0,40)}»`)
    else console.log(`${model}: ❌ ${r.status} ${JSON.stringify(j).slice(0, 120)}`)
  } catch (e) { console.log(`${model}: ❌ ${e.message}`) }
}
process.exit(0)
