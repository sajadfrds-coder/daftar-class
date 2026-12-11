/**
 * اسکریپت ممیزی — «فقط‌خواندنی»:
 * مقدار کلیدهای تنظیمات مرتبط با زیرساخت ربات را از دیتابیس می‌خواند.
 * هیچ چیزی نمی‌نویسد/تغییر نمی‌دهد. اجرا:
 *   DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/audit-read-settings.ts
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

function mask(s: unknown): string {
  if (typeof s !== 'string') return '(non-string)'
  if (s.length <= 6) return '***'
  return `${s.slice(0, 4)}…(${s.length} chars)…${s.slice(-3)}`
}

function isEnc(v: unknown): boolean {
  return typeof v === 'string' && v.startsWith('enc:v1:')
}

async function main() {
  const keys = await db.setting.findMany({
    where: {
      key: {
        in: [
          'publicBaseUrl',
          'telegram',
          'morningBriefDay',
          'lastBirthdayDay',
          'lastStreakGuardDay',
          'lastWeeklyChartAt',
          'lastWeeklyPlaylistAt',
          'autoBackupLastAt',
          'autoBackupLastInfo',
          'lastDriveHealthAt',
          'lastMonthlyParentReportAt',
          'lastWeeklyParentReportAt',
          'teacherReplyTarget',
        ],
      },
    },
    orderBy: { key: 'asc' },
  })

  for (const row of keys) {
    if (row.key === 'telegram') {
      let t: Record<string, unknown> = {}
      try {
        t = JSON.parse(row.value)
      } catch {
        console.log(`telegram: <unparseable JSON> len=${row.value.length}`)
        continue
      }
      console.log('telegram settings:')
      console.log(`  botToken: ${t.botToken ? `${isEnc(t.botToken) ? 'ENCRYPTED ' : 'PLAINTEXT! '}len=${String(t.botToken).length} masked=${mask(t.botToken)}` : '(empty)'}`)
      console.log(`  teacherChatId: ${t.teacherChatId ?? '(null)'}`)
      console.log(`  logChannelId: ${t.logChannelId ?? '(null)'}`)
      console.log(`  notifySubmissions: ${t.notifySubmissions}, notifyChecks: ${t.notifyChecks}`)
      console.log(`  offset: ${t.offset ?? 0}`)
      console.log(`  pollEnabled: ${t.pollEnabled === undefined ? '(undefined→default true)' : t.pollEnabled}`)
      console.log(`  webhookUrl: ${t.webhookUrl ?? '(null = poll mode)'}`)
      console.log(`  webhookSecret: ${t.webhookSecret ? `present, len=${String(t.webhookSecret).length}` : '(MISSING)'}`)
      console.log(`  relayUrl: ${t.relayUrl ?? '(null→DEFAULT)'}`)
      const extra = Object.keys(t).filter((k) => !['botToken', 'teacherChatId', 'logChannelId', 'notifySubmissions', 'notifyChecks', 'offset', 'pollEnabled', 'webhookUrl', 'webhookSecret', 'relayUrl', 'channelChatId'].includes(k))
      if (extra.length) console.log(`  extra keys: ${extra.join(', ')}`)
      console.log(`  channelChatId: ${t.channelChatId ?? '(null)'}`)
    } else if (row.key === 'publicBaseUrl') {
      console.log(`publicBaseUrl (raw stored): ${row.value}`)
    } else {
      console.log(`${row.key}: ${row.value.slice(0, 200)}`)
    }
  }

  const missing = (await db.setting.findMany({ select: { key: true } })).map((r) => r.key)
  console.log(`\nTotal settings keys in DB: ${missing.length}`)
  console.log(`Contains 'publicBaseUrl' key: ${missing.includes('publicBaseUrl')}`)
  console.log(`Contains 'telegram' key: ${missing.includes('telegram')}`)

  const outbox = await db.botOutbox.count()
  const pending = await db.botOutbox.count({ where: { sentAt: null, dead: false } })
  console.log(`\nBotOutbox total=${outbox}, pending(not sent, not dead)=${pending}`)
  const events = await db.botEvent.count()
  console.log(`BotEvent rows: ${events}`)
  const usage = await db.botUsage.findMany({ orderBy: { day: 'desc' }, take: 3 })
  console.log(`Recent BotUsage days: ${usage.map((u) => `${u.day}(api=${u.apiCalls},sent=${u.sent},fail=${u.failed})`).join(' | ')}`)
}

main()
  .catch((e) => {
    console.error('audit script failed:', e)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
