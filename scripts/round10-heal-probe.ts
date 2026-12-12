/**
 * دور ۱۰ — پروب بوت: مثل سرور واقعی با DATABASE_URL داده‌شده بالا می‌آید.
 * استفاده: bun scripts/round10-heal-probe.ts <db-file> [--count-only]
 * خروجی: STUDENTS=<n> | SNAPS=<list> | READY
 */
const target = process.argv[2]
if (!target) { console.error('db-file لازم است'); process.exit(2) }
process.env.DATABASE_URL = 'file:' + target

const { db, schemaReady } = await import('@/lib/db')
await schemaReady
console.log('READY')

const n = await db.student.count()
console.log('STUDENTS=' + n)

if (process.argv[3] === '--autobackup') {
  const { runAutoBackup } = await import('@/lib/autobackup')
  const info = await runAutoBackup(true)
  console.log('AUTOBACKUP=' + JSON.stringify(info))
  const { readdirSync } = await import('fs')
  const path = await import('path')
  const dir = path.join(path.dirname(target), 'backups')
  try {
    console.log('SNAPS=' + readdirSync(dir).filter((x) => /^snap-.*\.db$/.test(x)).sort().join(','))
  } catch { console.log('SNAPS=') }
}
process.exit(0)
