/**
 * دور ۱۶ — دیباگ متمرکز: پروب همهٔ سرویس‌ها + خطای هر کدام (رداکت‌شده).
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/round16-debug-probe.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { probeProviders } from '../src/lib/ai-providers'

async function main() {
  const probed = await probeProviders()
  for (const p of probed) {
    const state = p.lastOkAt ? '✓' : p.lastError ? '✗' : '—'
    console.log(`${p.id.padEnd(12)} ${state}  configured=${p.configured}  breaker=${p.breakerOpen ? `باز(${p.breakerSeconds}s)` : 'بسته'}`)
    if (p.lastError) console.log(`             خطا: ${p.lastError}`)
    if (p.hint) console.log(`             راهنما: ${p.hint}`)
  }
  process.exit(0)
}
void main()
