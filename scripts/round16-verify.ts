/**
 * دور ۱۶ — بازبینی نهاییِ جمینای: هر سه مسیر با کلیدِ داخل DB (هرگز کلید چاپ نمی‌شود).
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/round16-verify.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { getFallbackKeys, GEMINI_MODEL_CANDIDATES } from '../src/lib/ai-providers'

const mask = (k: string) => `•••${k.slice(-4)}`

async function call(url: string, headers: Record<string, string>, body: unknown, ms = 40_000) {
  const t0 = Date.now()
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    })
    const raw = (await r.text()).slice(0, 400)
    let msg = raw
    try { msg = (JSON.parse(raw) as { error?: { message?: string } }).error?.message || raw } catch { /* raw */ }
    return { ok: r.ok, status: r.status, msg: msg.replace(/\s+/g, ' ').slice(0, 220), ms: Date.now() - t0 }
  } catch (e) {
    return { ok: false, status: 0, msg: `شبکه: ${e instanceof Error ? e.message : e}`.slice(0, 220), ms: Date.now() - t0 }
  }
}

async function main() {
  const keys = await getFallbackKeys()
  const key = (keys.gemini || '').trim()
  const or = (keys.openrouter || '').trim()
  if (!key) { console.log('✗ کلید Gemini در DB نیست'); process.exit(1) }
  console.log(`کلید Gemini: ${mask(key)} (${key.startsWith('AQ.') ? 'فرمت تازه AQ.Ab' : key.startsWith('AIza') ? 'فرمت قدیمی AIza' : 'ناشناس'}) — کلید OpenRouter: ${or ? mask(or) : 'ثبت نشده'}\n`)

  const msgs = [{ role: 'user', content: 'سلام' }]

  console.log('۱) مسیر مستقیم generativelanguage:')
  const d = await call(
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    { authorization: `Bearer ${key}` },
    { model: GEMINI_MODEL_CANDIDATES[0], max_tokens: 12, messages: msgs }
  )
  console.log(`   ${d.ok ? '✅' : '✗'} ${d.status} (${d.ms}ms) ${d.msg}\n`)

  console.log('۲) مسیر دوم Vertex express (aiplatform، همان کلید):')
  const v = await call(
    `https://aiplatform.googleapis.com/v1/publishers/google/models/${GEMINI_MODEL_CANDIDATES[0]}:generateContent`,
    { 'x-goog-api-key': key },
    { contents: [{ role: 'user', parts: [{ text: 'سلام' }] }], generationConfig: { maxOutputTokens: 12 } }
  )
  console.log(`   ${v.ok ? '✅' : '✗'} ${v.status} (${v.ms}ms) ${v.msg}\n`)

  if (or) {
    console.log('۳) مسیر سوم OpenRouter (google/gemini-flash-1.5):')
    const o = await call(
      'https://openrouter.ai/api/v1/chat/completions',
      { authorization: `Bearer ${or}`, 'HTTP-Referer': 'https://daftar-kelas-md6f.zai-ai.site', 'X-Title': 'Daftar Kelas' },
      { model: 'google/gemini-flash-1.5', max_tokens: 12, messages: msgs }
    )
    console.log(`   ${o.ok ? '✅' : '✗'} ${o.status} (${o.ms}ms) ${o.msg}\n`)
  } else {
    console.log('۳) مسیر سوم OpenRouter: بدون کلید — غیرفعال\n')
  }

  const verdict = d.ok || v.ok ? '✅ Gemini از این سرور پاسخ می‌دهد' : '⚠️ Gemini هنوز از این سرور پاسخ نمی‌دهد (فقط زنجیرهٔ پشتیبان)'
  console.log('نتیجه:', verdict)
  process.exit(0)
}
void main()
