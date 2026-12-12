/**
 * دور ۱۷ — تست: آیا GitHub Models مدل Gemini دارد و از این سرور (HK) جواب می‌دهد؟
 * PAT گیت‌هاب از دیتابیس خوانده می‌شود (هرگز چاپ نمی‌شود).
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()

async function main() {
  const row = await prisma.setting.findUnique({ where: { key: 'aiFallbackKeys' } })
  const keys = JSON.parse(row?.value || '{}') as Record<string, string>
  const pat = keys.github
  if (!pat) { console.log('✗ PAT گیت‌هاب در دیتابیس نیست'); process.exit(1) }
  console.log('✓ PAT گیت‌هاب موجود (ماسک: ' + pat.slice(0, 10) + '•••••' + pat.slice(-4) + ')')

  // ۱) کاتالوگ مدل‌ها — دنبال google/gemini
  try {
    const res = await fetch('https://models.github.ai/catalog/models', {
      headers: { authorization: `Bearer ${pat}`, accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    })
    console.log('کاتالوگ:', res.status)
    if (res.ok) {
      const j = (await res.json()) as Array<{ id?: string; name?: string; summary?: string }>
      const goog = j.filter((m) => /gemini|gemma/i.test(m.id || m.name || ''))
      console.log('مدل‌های Google در کاتالوگ:', goog.length)
      for (const m of goog.slice(0, 12)) console.log('  -', m.id, '|', (m.name || '').slice(0, 40))
      console.log('کل مدل‌ها:', j.length)
    } else {
      console.log('متن خطا:', (await res.text()).slice(0, 200))
    }
  } catch (e) {
    console.log('✗ خطای کاتالوگ:', e instanceof Error ? e.message : e)
  }

  // ۲) تست چت واقعی با یک مدل Gemini (اگر در کاتالوگ بود)
  const geminiIds = ['google/gemini-2.5-flash', 'google/gemini-2.5-flash-lite', 'google/gemini-flash-2.0', 'google/gemini-2.0-flash-001']
  for (const model of geminiIds) {
    try {
      const t0 = Date.now()
      const res = await fetch('https://models.github.ai/inference/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${pat}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'فقط بنویس: تست موفق' }],
          max_tokens: 20,
        }),
        signal: AbortSignal.timeout(30_000),
      })
      const ms = Date.now() - t0
      if (res.ok) {
        const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
        const txt = j.choices?.[0]?.message?.content || ''
        console.log(`✓ ${model} → ${res.status} (${ms}ms) پاسخ: "${txt.slice(0, 40)}"`)
        process.exit(0)
      } else {
        const errTxt = (await res.text()).slice(0, 160)
        console.log(`✗ ${model} → ${res.status} (${ms}ms) ${errTxt}`)
      }
    } catch (e) {
      console.log(`✗ ${model} → استثنا:`, e instanceof Error ? e.message : e)
    }
  }
}

main().finally(() => prisma.$disconnect())
