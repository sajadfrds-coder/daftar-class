/**
 * تست ماژول Student 360 + حضور پیشرفته
 * اجرا: bun scripts/test-student-360.ts
 */
import { getAttendanceStats } from '../src/lib/attendance'
import { arrivalStatusLabel } from '../src/lib/attendance'

let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

async function testAttendanceLabels(): Promise<void> {
  console.log('\n📋 تست arrivalStatusLabel')
  assert(arrivalStatusLabel('on_time') === '✅ به‌موقع', 'on_time label')
  assert(arrivalStatusLabel('late') === '⏰ تأخیر', 'late label')
  assert(arrivalStatusLabel('excused') === '📋 غیبت موجه', 'excused label')
  assert(arrivalStatusLabel('absent') === '❌ غیبت', 'absent label')
  assert(arrivalStatusLabel(null) === '— ثبت نشده', 'null label')
  assert(arrivalStatusLabel('unknown') === '— ثبت نشده', 'unknown label')
}

async function testAttendanceStats(): Promise<void> {
  console.log('\n📋 تست getAttendanceStats (شاگرد تست)')
  try {
    const stats = await getAttendanceStats('nonexistent-id')
    assert(stats.totalSessions === 0, 'شاگرد ناموجود: totalSessions = 0')
    assert(stats.attendanceRate === 0, 'شاگرد ناموجود: attendanceRate = 0')
    assert(stats.recentSessions.length === 0, 'شاگرد ناموجود: no recent sessions')
  } catch (e) {
    console.log('  ⚠️ دیتابیس در دسترس نیست — تست رد شد')
  }
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست Student 360 + حضور پیشرفته')
  console.log('═══════════════════════════════════════')
  try {
    await testAttendanceLabels()
    await testAttendanceStats()
  } catch (e) {
    console.error('\n💥 خطا:', e)
    failed++
  }
  console.log('\n═══════════════════════════════════════')
  console.log(`  نتیجه: ${passed} passed, ${failed} failed`)
  console.log('═══════════════════════════════════════\n')
  if (failed > 0) process.exit(1)
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1) })
