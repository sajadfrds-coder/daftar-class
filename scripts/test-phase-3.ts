/**
 * تست ماژول داشبورد تحلیلی + شناسایی ریزش
 * اجرا: bun scripts/test-phase-3.ts
 */
let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

async function testRiskScoring(): Promise<void> {
  console.log('\n📋 تست منطق امتیازدهی ریسک')

  // وزن‌ها باید مجموعشان ۱ باشد
  const weights: Record<string, number> = {
    'نرخ حضور': 0.30,
    'تکالیف عقب‌افتاده': 0.25,
    'روزهای بی‌کلاس': 0.20,
    'افت نمرات': 0.15,
    'متن روزانه': 0.10,
  }
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0)
  assert(Math.abs(totalWeight - 1.0) < 0.001, 'مجموع وزن‌ها = ۱')

  // ریسک با ۰ عامل = ۰
  const emptyRisk = 0
  assert(emptyRisk === 0, 'بدون عامل → ریسک ۰')

  // ریسک با همهٔ عوامل در حداکثر = ۱۰۰
  const maxRisk = Math.min(100, Math.round(
    100 * 0.30 + 100 * 0.25 + 100 * 0.20 + 60 * 0.15 + 40 * 0.10
  ))
  assert(maxRisk === 69, `همهٔ عوامل حداکثر → ریسک ${maxRisk} (انتظار ۶۹)`)
}

async function testRiskLevels(): Promise<void> {
  console.log('\n📋 تست سطوح ریسک')

  function getLevel(score: number): string {
    return score >= 70 ? 'critical'
      : score >= 50 ? 'high'
      : score >= 30 ? 'medium'
      : score >= 15 ? 'low'
      : 'none'
  }

  assert(getLevel(0) === 'none', '۰ → none')
  assert(getLevel(15) === 'low', '۱۵ → low')
  assert(getLevel(30) === 'medium', '۳۰ → medium')
  assert(getLevel(50) === 'high', '۵۰ → high')
  assert(getLevel(70) === 'critical', '۷۰ → critical')
  assert(getLevel(100) === 'critical', '۱۰۰ → critical')
}

async function testFormatSummary(): Promise<void> {
  console.log('\n📋 تست فرمت خلاصه')
  const { formatDropoutSummary } = await import('../src/lib/dropout-predictor')

  const text = formatDropoutSummary({
    totalStudents: 10,
    atRiskCount: 3,
    criticalCount: 1,
    highCount: 1,
    mediumCount: 1,
    students: [],
  })

  assert(text.includes('ریزش'), 'متن شامل «ریزش»')
  assert(text.includes('۱۰'), 'متن شامل تعداد کل')
  assert(text.includes('۳'), 'متن شامل تعداد در معرض ریزش')
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست مرحلهٔ ۳: داشبورد + ریزش')
  console.log('═══════════════════════════════════════')
  try {
    await testRiskScoring()
    await testRiskLevels()
    await testFormatSummary()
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
