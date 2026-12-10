/**
 * تست ۴ کلیدی که استاد اضافه کرد: gemini / mistral / huggingface / groq
 * هر کدام مستقیم (بی‌واسطهٔ زنجیره) صدا می‌شود تا معلوم شود از این سرور جواب می‌دهند.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { getFallbackKeys, getProvidersHealth, probeProviders } from '../../src/lib/ai-providers'

async function main() {
  await probeProviders()
  const health = await getProvidersHealth()
  const keys = await getFallbackKeys()
  const targets = ['groq', 'gemini', 'mistral', 'huggingface']
  for (const h of health) {
    if (!targets.includes(h.id)) continue
    const hasKey = Boolean((keys as any)[h.id])
    if (h.lastOkAt && h.lastError === null && h.okCount > 0 && h.failCount === 0) {
      console.log(`${h.id}: ✅ OK (${h.lastLatencyMs}ms)`)
    } else if (h.lastOkAt && h.okCount > 0) {
      console.log(`${h.id}: ✅ OK بعد از ${h.failCount} شکست اولیه (${h.lastLatencyMs}ms) — ${h.lastError || ''}`)
    } else {
      console.log(`${h.id}: ${hasKey ? '🔑 کلید هست ولی' : '❌'} ${h.lastError ? '❌ ' + h.lastError.slice(0, 140) : 'تست نشده'} ${h.hint ? '— ' + h.hint : ''}`)
    }
  }
  process.exit(0)
}
main()
