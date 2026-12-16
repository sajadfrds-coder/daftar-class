/**
 * تست ماژول تشخیص تداخل + گزارش استاد
 * اجرا: bun scripts/test-phase-2.ts
 */
let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

async function testConflictLogic(): Promise<void> {
  console.log('\n📋 تست منطق تداخل زمانی')

  // تست محاسبهٔ هم‌پوشانی
  // جلسه A: ۱۰:۰۰ تا ۱۱:۰۰ (۶۰ دقیقه)
  // جلسه B: ۱۰:۳۰ تا ۱۱:۳۰ (۶۰ دقیقه)
  // هم‌پوشانی: ۳۰ دقیقه
  const aStart = new Date('2026-01-15T10:00:00Z').getTime()
  const aEnd = aStart + 60 * 60_000
  const bStart = new Date('2026-01-15T10:30:00Z').getTime()
  const bEnd = bStart + 60 * 60_000
  const overlap = Math.min(aEnd, bEnd) - Math.max(aStart, bStart)
  assert(overlap === 30 * 60_000, 'هم‌پوشانی ۳۰ دقیقه')

  // جلسه بدون هم‌پوشانی
  const cStart = new Date('2026-01-15T12:00:00Z').getTime()
  const cEnd = cStart + 60 * 60_000
  const overlap2 = Math.min(aEnd, cEnd) - Math.max(aStart, cStart)
  assert(overlap2 <= 0, 'بدون هم‌پوشانی (بعد از پایان)')

  // جلسه کاملاً هم‌پوشان
  const overlap3 = Math.min(aEnd, aEnd) - Math.max(aStart, aStart)
  assert(overlap3 === 60 * 60_000, 'هم‌پوشانی کامل ۶۰ دقیقه')
}

async function testFormatConflictWarning(): Promise<void> {
  console.log('\n📋 تست formatConflictWarning')
  const { formatConflictWarning } = await import('../src/lib/schedule-conflicts')

  const empty = formatConflictWarning({ hasConflict: false, conflicts: [] })
  assert(empty === '', 'بدون تداخل → متن خالی')

  const withConflict = formatConflictWarning({
    hasConflict: true,
    conflicts: [{
      type: 'student',
      sessionId: 'test',
      studentName: 'علی',
      teacherId: 't1',
      date: new Date().toISOString(),
      durationMin: 60,
      topics: 'گرامر',
      overlapMinutes: 30,
    }],
  })
  assert(withConflict.includes('تداخل'), 'متن هشدار شامل «تداخل»')
  assert(withConflict.includes('علی'), 'متن هشدار شامل نام شاگرد')
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست مرحلهٔ ۲: تداخل + گزارش استاد')
  console.log('═══════════════════════════════════════')
  try {
    await testConflictLogic()
    await testFormatConflictWarning()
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
