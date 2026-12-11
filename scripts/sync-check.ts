import { db } from '@/lib/db'
async function main() {
  for (const k of ['syncLastError', 'syncLastPullAt', 'syncLastPushAt', 'syncPulledCount', 'syncPushedCount']) {
    const s = await db.setting.findUnique({ where: { key: k } })
    console.log(`${k}:`, s ? String(s.value).slice(0, 220) : '(none)')
  }
  process.exit(0)
}
main()
