/**
 * تست ماژول Daily YouTube Assignment
 * اجرا: bun scripts/test-yt-daily.ts
 *
 * تست‌ها:
 *  ۱) parsePlaylistId — استخراج شناسه پلی‌لیست از URLهای مختلف
 *  ۲) getConfig — مقادیر پیش‌فرض پیکربندی
 *  ۳) runDailyYtAssignment — وضعیت disabled وقتی سیستم خاموش است
 *  ۴) Idempotency — روزانه فقط یک بار اجرا می‌شود
 */

import { parsePlaylistId, getConfig, runDailyYtAssignment, setConfig } from '../src/lib/yt-daily'

let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) {
    console.log(`  ✅ ${name}`)
    passed++
  } else {
    console.error(`  ❌ ${name}`)
    failed++
  }
}

async function testParsePlaylistId(): Promise<void> {
  console.log('\n📋 تست parsePlaylistId')

  // شناسه خام
  assert(parsePlaylistId('PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr') === 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr', 'شناسه خام PL...')

  // URL کامل پلی‌لیست
  assert(
    parsePlaylistId('https://youtube.com/playlist?list=PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr') === 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr',
    'URL کامل پلی‌لیست youtube.com/playlist'
  )

  // URL با www
  assert(
    parsePlaylistId('https://www.youtube.com/playlist?list=PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr') === 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr',
    'URL با www'
  )

  // URL ویدیو با list
  assert(
    parsePlaylistId('https://www.youtube.com/watch?v=abc123&list=PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr') === 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr',
    'URL ویدیو با list param'
  )

  // URL youtu.be با list
  assert(
    parsePlaylistId('https://youtu.be/abc123?list=PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr') === 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr',
    'URL youtu.be با list param'
  )

  // ورودی نامعتبر
  assert(parsePlaylistId('') === null, 'ورودی خالی → null')
  assert(parsePlaylistId('not-a-url') === null, 'متن نامعتبر → null')
  assert(parsePlaylistId('https://youtube.com/watch?v=abc') === null, 'URL بدون list → null')
  assert(parsePlaylistId('PLshort') === null, 'شناسه خیلی کوتاه → null')
}

async function testConfigDefaults(): Promise<void> {
  console.log('\n📋 تست getConfig — مقادیر پیش‌فرض')

  const config = await getConfig()

  assert(config.enabled === false, 'پیش‌فرض enabled = false')
  assert(config.sendHour === 9, 'پیش‌فرض sendHour = 9')
  assert(config.sendMinute === 0, 'پیش‌فرض sendMinute = 0')
  assert(Array.isArray(config.sendDays) && config.sendDays.length === 6, 'پیش‌فرض sendDays = ۶ روز')
  assert(!config.sendDays.includes(6), 'جمعه (۶) در روزهای پیش‌فرض نیست')
  assert(config.sendDays.includes(0), 'شنبه (۰) در روزهای پیش‌فرض هست')
  assert(config.playlistId === 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr', 'پیش‌فرض playlistId = پلی‌لیست کاربر')
}

async function testRunDailyDisabled(): Promise<void> {
  console.log('\n📋 تست runDailyYtAssignment — سیستم خاموش')

  // مطمئن شو سیستم خاموش است
  await setConfig({ enabled: false })

  const result = await runDailyYtAssignment()
  assert(result.status === 'disabled', 'وقتی enabled=false، status=disabled')
}

async function testIdempotency(): Promise<void> {
  console.log('\n📋 تست Idempotency — دو بار اجرا')

  // سیستم خاموش است — دو بار اجرا باید هر بار disabled برگرداند
  // (نه خطا یا ارسال دوبل)
  const r1 = await runDailyYtAssignment()
  const r2 = await runDailyYtAssignment()

  assert(r1.status === 'disabled', 'اجرای اول: disabled')
  assert(r2.status === 'disabled', 'اجرای دوم: disabled (نه خطا)')
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست ماژول Daily YouTube Assignment')
  console.log('═══════════════════════════════════════')

  try {
    await testParsePlaylistId()
    await testConfigDefaults()
    await testRunDailyDisabled()
    await testIdempotency()
  } catch (e) {
    console.error('\n💥 خطای غیرمنتظره:', e)
    failed++
  }

  console.log('\n═══════════════════════════════════════')
  console.log(`  نتیجه: ${passed} passed, ${failed} failed`)
  console.log('═══════════════════════════════════════\n')

  if (failed > 0) {
    process.exit(1)
  }
}

main().catch((e) => {
  console.error('Fatal:', e)
  process.exit(1)
})
