/**
 * Acceptance test — AUDIT-ROADMAP مرحلهٔ ۳ (نشت اسرار در بکاپ — ۲×P0)
 * معیار پذیرش: «خروجی بکاپ بدون هیچ secret؛ restore فایل حاوی کلید حیاتی را رد می‌کند»
 * اجرا: DATABASE_URL="file:/tmp/backup-test.db" bun .tmp-test/test_backup_stage3.ts
 */
import { PrismaClient } from '@prisma/client'
import { buildBackupPayload, SECRET_SETTING_KEYS, findSecretKeys } from '../src/lib/backup-data'

const db = new PrismaClient({ log: ['error'] })
let failed = 0
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) {
    failed++
    console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)
  } else {
    console.log(`ok   ${name}`)
  }
}

async function main() {
  const owner = await db.teacher.create({ data: { name: 'owner-' + Date.now(), passwordHash: 'HASH-MUST-LEAK-NOT', role: 'owner' } })
  await db.teacher.create({ data: { name: 't2-' + Date.now(), passwordHash: 'HASH-T2' } })
  await db.setting.createMany({
    data: [
      { key: 'dk_session_secret', value: 'COOKIE-FORGE-KEY' },
      { key: 'telegram', value: JSON.stringify({ botToken: 'SECRET-TOKEN', webhookSecret: 'SECRET' }) },
      { key: 'smtp', value: JSON.stringify({ pass: 'SMTP-PASS' }) },
      { key: 'drive', value: JSON.stringify({ refreshToken: 'DRIVE-RT' }) },
      { key: 'vapidKeys', value: JSON.stringify({ privateKey: 'VAPID-PRIV' }) },
      { key: 'aiFallbackKeys', value: 'AI-API-KEY' },
      { key: 'publicBaseUrl', value: 'https://example.com' },
      { key: 'defaultHourlyRate', value: '900000' },
    ],
  })

  const payload = await buildBackupPayload()
  const settings = payload.settings as { key: string; value: string }[]
  const keys = settings.map((s) => s.key)

  // ۱) هیچ کلید حیاتی در خروجی بکاپ نیست
  const leaked = [...SECRET_SETTING_KEYS].filter((k) => keys.includes(k))
  eq('no secret setting keys in backup payload', leaked, [])
  // ۲) تنظیماتِ غیرِمحرمانه بازیابی‌پذیر می‌مانند
  eq('non-secret settings kept', keys.includes('publicBaseUrl') && keys.includes('defaultHourlyRate'), true)
  // ۳) passwordHash استادها در payload نیست
  const raw = JSON.stringify(payload)
  eq('no passwordHash in payload', raw.includes('HASH-MUST-LEAK-NOT') || raw.includes('HASH-T2'), false)
  eq('no cookie key value in payload', raw.includes('COOKIE-FORGE-KEY'), false)

  // ۴) restoreِ فایلِ حاوی کلید حیاتی — فهرستِ رد می‌شود
  const malicious = [
    { key: 'dk_session_secret', value: 'ATTACKER-KNOWS-THIS' },
    { key: 'students_dummy', value: 'x' },
  ]
  eq('restore blocklist catches forgery key', findSecretKeys(malicious), ['dk_session_secret'])
  eq('restore of clean file passes', findSecretKeys([{ key: 'publicBaseUrl', value: 'x' }]), [])
  eq('restore of undefined settings passes', findSecretKeys(undefined), [])
}

main()
  .catch((e) => {
    console.error('TEST ERROR', e)
    process.exitCode = 2
  })
  .finally(async () => {
    await db.$disconnect()
    if (failed > 0) process.exitCode = 1
  })
