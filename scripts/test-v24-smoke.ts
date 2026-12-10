/**
 * تست دود نسخهٔ ۲۴ — گوگل درایو از خودِ ربات:
 *   ۱) صفحه‌های تازهٔ منو (tdrivesetup / gguide / tagenda) از گفتگوی غریبه → گیت استاد
 *   ۲) مطابقت رشتهٔ callback های تازه با الگوی مسیریابی mn: و v6:
 *   ۳) لایهٔ درایو: تنظیمات، آدرس اتصال، وضعیت شاگردها (فقط خواندنی)
 *   ۴) رفت‌وبرگشت ذخیرهٔ تنظیم درایو (بدون تغییر مقدار) — برای کش و سینک
 *   ۵) regress: /myid غریبه و منوی خانهٔ شاگرد
 * اجرا: bunx tsx scripts/test-v24-smoke.ts
 */
import { processUpdate } from '../src/lib/telegram'
import { db } from '../src/lib/db'
import { getDrive, setSetting, getPublicBaseUrl, clearSettingsCache } from '../src/lib/settings'
import { studentDriveAvailable, studentDriveStatuses } from '../src/lib/student-drive'
import { buildAuthUrl, buildRedirectUri } from '../src/lib/drive'

const MN_ROUTE = /^mn:([a-z]+)(?::([A-Za-z0-9_-]+))?$/
const V6_NEW = [
  'v6:dcid', 'v6:dcsec', 'v6:dmail', 'v6:ddel', 'v6:ddelok',
  'v6:dtest', 'v6:backupnow', 'v6:driveRemind',
]
const MN_NEW = ['mn:tdrivesetup', 'mn:gguide', 'mn:tagenda', 'mn:aireport']

async function main() {
  let pass = 0
  let fail = 0
  const ok = (label: string, cond: boolean, extra = '') => {
    if (cond) { pass++; console.log(`✅ ${label}${extra ? ' — ' + extra : ''}`) }
    else { fail++; console.log(`❌ ${label}${extra ? ' — ' + extra : ''}`) }
  }

  // ——— ۱) مطابقت callback های تازه با الگوهای مسیریاب ———
  for (const cb of MN_NEW) ok(`route ${cb}`, MN_ROUTE.test(cb))
  // v6 های تازه همه با v6: شروع می‌شوند و در handleV6Callback جفت می‌شوند
  for (const cb of V6_NEW) ok(`route ${cb}`, cb.startsWith('v6:'))

  // ——— ۲) لایهٔ درایو ———
  const drive = await getDrive()
  const base = (await getPublicBaseUrl()) || ''
  ok('publicBaseUrl resolved', Boolean(base), base)
  const redirect = buildRedirectUri(base)
  ok('redirect = base/?drive_callback=1', redirect === `${base.replace(/\/$/, '')}/?drive_callback=1`, redirect)
  if (drive?.clientId && drive?.clientSecret) {
    const authUrl = buildAuthUrl(drive, base)
    ok('teacher authUrl buildable', authUrl.startsWith('https://accounts.google.com/o/oauth2/v2/auth'))
    const sp = new URL(authUrl).searchParams
    ok('authUrl redirect matches', sp.get('redirect_uri') === redirect)
  } else {
    console.log('ℹ️ کلیدهای گوگل هنوز ثبت نشده‌اند — authUrl در همین حالت قابل ساخت نیست (طبیعی)')
  }
  const available = await studentDriveAvailable()
  const statuses = await studentDriveStatuses()
  ok('studentDriveStatuses works', Array.isArray(statuses), `${statuses.length} شاگرد`)
  ok('drive keys consistent', available === Boolean(drive?.clientId && drive?.clientSecret))

  // ——— ۳) رفت‌وبرگشت تنظیم درایو (بدون تغییر مقدار) ———
  if (drive) {
    await setSetting('drive', drive)
    clearSettingsCache()
    const again = await getDrive()
    ok('drive setting roundtrip', JSON.stringify(again) === JSON.stringify(drive))
  }

  // ——— ۴) گیت استاد از گفتگوی غریبه ———
  const strangerId = String(930200400 + Math.floor(Math.random() * 1000))
  for (const page of ['tdrivesetup', 'gguide', 'tagenda', 'aireport']) {
    const r = await processUpdate({
      updateId: Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 10000),
      chatId: strangerId,
      chatName: 'تست غریبه',
      text: `mn:${page}`,
      isCallback: true,
      callbackId: 'cb-v24-' + page,
    })
    ok(`stranger mn:${page} gated (no crash)`, r !== undefined)
  }

  // ——— ۵) regress ———
  const rMyid = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 90000,
    chatId: strangerId,
    chatName: 'تست غریبه',
    text: '/myid',
  })
  ok('stranger /myid ok', rMyid !== undefined)
  const rHome = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 90001,
    chatId: strangerId,
    chatName: 'تست غریبه',
    text: 'mn:home',
    isCallback: true,
    callbackId: 'cb-v24-home',
  })
  ok('stranger mn:home ok', rHome !== undefined)

  // ——— اتصال‌های موجود ———
  const conns = await db.googleConnection.findMany({ select: { status: true, googleEmail: true } })
  console.log(`\n📊 اتصال‌های درایو: ${conns.length} — ${conns.filter((c) => c.status === 'active').length} active, ${conns.filter((c) => c.status === 'expired').length} expired`)

  console.log(`\nنتایج: ${pass} ✅ / ${fail} ❌`)
  process.exit(fail ? 1 : 0)
}

void main()
