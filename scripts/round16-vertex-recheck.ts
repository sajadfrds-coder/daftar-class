/**
 * دور ۱۶ — پس از فعال‌سازی کنسول: بازآزمایی Vertex express با چند فرمت، هر ۳۰ ثانیه.
 * کلید از DB — هرگز چاپ نمی‌شود.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { getFallbackKeys } from '../src/lib/ai-providers'

async function tryOnce(key: string, tag: string, url: string, headers: Record<string, string>, body?: unknown) {
  const t0 = Date.now()
  try {
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json', ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
    const raw = (await r.text()).slice(0, 260)
    let msg: string = raw
    try { const j = JSON.parse(raw) as { error?: { message?: string } }; msg = j.error?.message || raw } catch { /* raw */ }
    const state = r.ok ? '✅' : '✗'
    console.log(`  ${state} [${tag}] ${r.status} (${Date.now() - t0}ms) ${msg.replace(/\s+/g, ' ').slice(0, 170)}`)
    return r.ok
  } catch (e) {
    console.log(`  ✗ [${tag}] شبکه: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)} (${Date.now() - t0}ms)`)
    return false
  }
}

async function main() {
  const key = ((await getFallbackKeys()).gemini || '').trim()
  if (!key) { console.log('کلید نیست'); process.exit(1) }

  const genBody = (model: string) => ({
    contents: [{ role: 'user', parts: [{ text: 'سلام' }] }],
    generationConfig: { maxOutputTokens: 12 },
  })

  for (let round = 1; round <= 5; round++) {
    console.log(`\n— نوبت ${round} (${new Date().toISOString().slice(11, 19)}Z) —`)
    // الف) POST جهانی v1 با هدر
    const a = await tryOnce(key, 'v1-header',
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent',
      { 'x-goog-api-key': key }, genBody('gemini-3.5-flash-lite'))
    // ب) POST جهانی v1 با ?key=
    const b = await tryOnce(key, 'v1-query',
      `https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(key)}`,
      { 'content-type': 'application/json' }, genBody('gemini-3.5-flash-lite'))
    // ج) GET فهرست مدل‌ها (سنجشِ روشن‌بودن API بدون مدل خاص)
    const c = await tryOnce(key, 'v1beta1-models',
      'https://aiplatform.googleapis.com/v1beta1/publishers/google/models',
      { 'x-goog-api-key': key })
    if (a || b || c) { console.log('✅ یکی از مسیرها جواب داد — فعال شد'); process.exit(0) }
    if (round < 5) await new Promise((r) => setTimeout(r, 35_000))
  }
  console.log('\nهنوز 403 — یا در پروژهٔ دیگری فعال شده، یا هنوز شعله‌ور نشده.')
  process.exit(0)
}
void main()
