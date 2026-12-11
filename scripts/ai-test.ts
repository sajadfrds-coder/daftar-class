/**
 * تست آفلاین موتور AI — هیچ پیامی به تلگرام نمی‌رود
 */
import { aiComplete } from '@/lib/ai'
import { getFallbackKeys, probeProviders, getProvidersHealth } from '@/lib/ai-providers'

async function main() {
  console.log('— تست ۱: موتور اصلی (z-ai + fallback chain) —')
  try {
    const t0 = Date.now()
    const out = await aiComplete([
      { role: 'user', content: 'فقط یک کلمه بنویس: سلام' }
    ], { maxTokens: 50 })
    console.log(`✅ AI پاسخ داد در ${Date.now() - t0}ms →`, JSON.stringify(out.slice(0, 80)))
  } catch (e) {
    console.log(`❌ AI شکست خورد (${Date.now()}):`, (e as Error).message.slice(0, 200))
  }

  console.log('— تست ۲: کلیدهای پشتیبان ذخیره‌شده —')
  const keys = await getFallbackKeys()
  for (const [k, v] of Object.entries(keys)) {
    console.log(`  ${k}: ${v ? '✅ ' + String(v).slice(0, 4) + '••• (len ' + String(v).length + ')' : '—'}`)
  }

  console.log('— تست ۳: سلامت سرویس‌ها (probe) —')
  try {
    await probeProviders()
    const health = await getProvidersHealth()
    for (const h of health) {
      console.log(`  ${h.provider}: ${h.ok ? '✅' : '❌'} ${h.latencyMs ?? '-'}ms ${h.ok ? '' : (h.error || '').slice(0, 60)}`)
    }
  } catch (e) {
    console.log('  probe error:', (e as Error).message.slice(0, 150))
  }
  process.exit(0)
}
main()
