/**
 * تست زندهٔ هوش مصنوعی (نسخهٔ ۲۸) — پاسخ به «هوش مصنوعی خرابه»:
 *  ۱) وضعیت بودجه و تعداد کلیدهای پول failover (ماسک‌شده)
 *  ۲) فراخوانی واقعی aiComplete (کانال اصلی + پشتیبان‌ها)
 *  ۳) سلامت پرووایدرها
 * هیچ کلید/توکنی چاپ نمی‌شود.
 */
import { PrismaClient } from '@prisma/client'
import { aiComplete, stats7d } from '../../src/lib/ai'
import { getProvidersHealth, getFallbackKeys } from '../../src/lib/ai-providers'

const db = new PrismaClient()

async function main() {
  console.log('=== ۱) بودجه و کلیدها (ماسک‌شده) ===')
  const keys = await getFallbackKeys()
  for (const [field, arr] of Object.entries(keys)) {
    const n = Array.isArray(arr) ? arr.length : 0
    console.log(`  ${field}: ${n} کلید`)
  }
  const st = await stats7d()
  console.log(`  مصرف ۷ روز: ${st.days.map((d) => `${d.day}=${d.count}`).join(', ')}`)
  console.log(`  خطا: ${(st.errorRate * 100).toFixed(0)}% | میانگین: ${st.avgMs}ms`)

  console.log('\n=== ۲) فراخوانی واقعی AI ===')
  try {
    const t0 = Date.now()
    const out = await aiComplete(
      [
        { role: 'system', content: 'Tu eres un profesor de español. Responde en una sola frase corta.' },
        { role: 'user', content: 'Di hola a Sara en una frase.' },
      ],
      { temperature: 0, maxTokens: 60, userId: 'test-v28' }
    )
    console.log(`  ✓ موفق در ${Date.now() - t0}ms: ${out.slice(0, 120)}`)
  } catch (e) {
    console.log(`  ✗ خطا: ${e instanceof Error ? e.message : String(e)}`)
  }

  console.log('\n=== ۳) سلامت پرووایدرها ===')
  try {
    const h = await getProvidersHealth()
    for (const p of h) console.log(`  ${p.name}: ${p.ok ? 'OK' : 'خراب'}${p.keyCount ? ` (${p.keyCount} کلید${p.cooledKeys ? `، ${p.cooledKeys} سرد` : ''})` : ''}${p.detail ? ` — ${String(p.detail).slice(0, 80)}` : ''}`)
  } catch (e) {
    console.log(`  خطا در سلامت: ${e instanceof Error ? e.message : String(e)}`)
  }

  await db.$disconnect()
}

main().catch((e) => {
  console.error('test crashed:', e)
  process.exit(1)
})
