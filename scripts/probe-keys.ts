/** تست تک‌به‌تک هر ۴ کلید + Pollinations — با زمان پاسخ */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { probeProviders, getProvidersHealth } from '../src/lib/ai-providers'

async function main() {
  const t0 = Date.now()
  await probeProviders()
  const h = await getProvidersHealth()
  for (const p of h) {
    if (!p.configured) { console.log(`— ${p.id}: بدون کلید (غیرفعال)`); continue }
    const st = p.lastOkAt ? 'OK' : `FAIL: ${p.lastError?.slice(0, 80)}`
    console.log(`${p.lastOkAt ? '✓' : '✗'} ${p.id.padEnd(13)} latency=${p.lastLatencyMs ?? '—'}ms  ${st}`)
  }
  console.log(`\nکل پروب: ${Date.now() - t0}ms`)
  process.exit(0)
}
void main()
