import { db } from '@/lib/db'
async function main() {
  const since = new Date(Date.now() - 7 * 24 * 3600_000)
  const jobs = await db.aIJob.findMany({
    where: { at: { gte: since } },
    select: { kind: true, status: true, error: true, durationMs: true, at: true },
    orderBy: { at: 'desc' },
    take: 100,
  })
  console.log(`AIJob rows (7d): ${jobs.length}`)
  const byStatus = new Map<string, number>()
  for (const j of jobs) byStatus.set(j.status, (byStatus.get(j.status) || 0) + 1)
  console.log('by status:', JSON.stringify([...byStatus]))
  const errs = jobs.filter(j => j.status === 'error').slice(0, 12)
  for (const e of errs) console.log(`  ✗ [${e.kind}] ${e.at.toISOString().slice(0, 16)} ${(e.error || '').slice(0, 110)}`)
  const oks = jobs.filter(j => j.status === 'done').slice(0, 5)
  for (const o of oks) console.log(`  ✓ [${o.kind}] ${o.durationMs}ms`)
  // خطاهای AIConversation شاگرد
  const convs = await db.aIConversation.count({ where: { at: { gte: since } } })
  console.log('AIConversation count 7d:', convs)
  process.exit(0)
}
main()
