/** تست دقیق پول کلیدها — همهٔ خطاها redact شده؛ هیچ کلیدی چاپ نمی‌شود */
import { PrismaClient } from '@prisma/client'
import { fallbackChat, getFallbackKeys, getProvidersHealth } from '../../src/lib/ai-providers'
const db = new PrismaClient()
const keys = await getFallbackKeys()
console.log('=== کلیدها (تعداد به تفکیک سرویس) ===')
for (const [f, v] of Object.entries(keys)) {
  const pool = String(v || '').split(/[\s,;،؛]+/).filter((k) => k.length >= 8)
  console.log(`  ${f}: ${pool.length} کلید (طول ${pool.map((k) => k.length).join('/')})`)
}
console.log('\n=== تست واقعی Gemini با کلید ذخیره‌شده ===')
try {
  const r = await fallbackChat([{ role: 'user', content: 'Di: hola' }], { maxTokens: 20 })
  console.log(`  ✓ ${r.provider} جواب داد: ${String(r.text).slice(0, 80)}`)
} catch (e) {
  console.log(`  ✗ خطا: ${e instanceof Error ? e.message : String(e)}`)
}
console.log('\n=== سلامت همهٔ پرووایدرها ===')
for (const p of await getProvidersHealth()) {
  console.log(`  ${JSON.stringify(p).slice(0, 200)}`)
}
await db.$disconnect()
