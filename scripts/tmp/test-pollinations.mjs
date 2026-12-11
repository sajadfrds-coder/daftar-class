// تست زنده: Pollinations بدون کلید (پشتیبان همیشه‌فعال)
try {
  const t0 = Date.now()
  const r = await fetch('https://text.pollinations.ai/openai', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-referrer': 'daftar-kelas' },
    body: JSON.stringify({ model: 'openai', messages: [{ role: 'user', content: 'فقط بنویس: تست موفق' }], max_tokens: 20 }),
  })
  const j = await r.json()
  if (r.ok) console.log(`POLLINATIONS: ✅ OK (${Date.now()-t0}ms) «${(j.choices?.[0]?.message?.content||'').slice(0,50)}»`)
  else console.log(`POLLINATIONS: ❌ ${r.status} ${JSON.stringify(j).slice(0,150)}`)
} catch (e) { console.log('POLLINATIONS error:', e.message) }
process.exit(0)
