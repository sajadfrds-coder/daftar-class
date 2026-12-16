/**
 * تست ماژول تقویم محتوایی کلاس‌ها
 * اجرا: bun scripts/test-class-calendar.ts
 */
let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

async function testFormatFunctions(): Promise<void> {
  console.log('\n📋 تست توابع فرمت')
  const { formatDayCalendarHtml, formatWeekCalendarHtml } = await import('../src/lib/class-calendar')

  // روز خالی
  const emptyDay = {
    date: new Date().toISOString(),
    jalaliDate: 'امروز',
    weekday: 'شنبه',
    sessions: [],
    stats: { total: 0, held: 0, canceled: 0, makeup: 0, pending: 0 },
  }
  const emptyHtml = formatDayCalendarHtml(emptyDay)
  assert(emptyHtml.includes('کلاسی در این روز نیست'), 'روز خالی → پیام خالی')

  // روز با جلسات
  const dayWithSessions = {
    ...emptyDay,
    sessions: [
      { id: '1', studentId: 's1', studentName: 'علی', level: 'A1', time: '10:00', durationMin: 60, topics: 'گرامر', status: 'held' as const, arrivalStatus: 'on_time' as const, notes: null },
      { id: '2', studentId: 's2', studentName: 'مریم', level: 'A2', time: '14:00', durationMin: 45, topics: 'مذاکره', status: 'canceled' as const, arrivalStatus: null, notes: null },
    ],
    stats: { total: 2, held: 1, canceled: 1, makeup: 0, pending: 0 },
  }
  const dayHtml = formatDayCalendarHtml(dayWithSessions)
  assert(dayHtml.includes('علی'), 'متن روز شامل نام علی')
  assert(dayHtml.includes('مریم'), 'متن روز شامل نام مریم')
  assert(dayHtml.includes('✅'), 'متن روز شامل تیک برگزار')
  assert(dayHtml.includes('❌'), 'متن روز شامل علامت لغو')
}

async function testWeekFormat(): Promise<void> {
  console.log('\n📋 تست فرمت هفته')
  const { formatWeekCalendarHtml } = await import('../src/lib/class-calendar')

  const week = {
    weekStart: new Date().toISOString(),
    weekEnd: new Date().toISOString(),
    jalaliWeekLabel: 'این هفته',
    days: [
      { date: new Date().toISOString(), jalaliDate: 'شنبه', weekday: 'شنبه', sessions: [], stats: { total: 0, held: 0, canceled: 0, makeup: 0, pending: 0 } },
      { date: new Date().toISOString(), jalaliDate: 'یکشنبه', weekday: 'یکشنبه', sessions: [
        { id: '1', studentId: 's1', studentName: 'علی', level: null, time: '10:00', durationMin: 60, topics: '', status: 'held' as const, arrivalStatus: null, notes: null },
      ], stats: { total: 1, held: 1, canceled: 0, makeup: 0, pending: 0 } },
    ],
    totalSessions: 1,
    totalHeld: 1,
    totalCanceled: 0,
  }
  const html = formatWeekCalendarHtml(week)
  assert(html.includes('برنامهٔ هفته'), 'متن هفته شامل عنوان')
  assert(html.includes('علی'), 'متن هفته شامل نام علی')
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست تقویم محتوایی کلاس‌ها')
  console.log('═══════════════════════════════════════')
  try {
    await testFormatFunctions()
    await testWeekFormat()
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
