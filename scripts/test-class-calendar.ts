import { db } from '../src/lib/db'
import { getDayCalendar, getWeekCalendar, getMonthCalendar, copyWeekSchedule, setSessionStatus, bulkAction, formatWeekCalendarHtml, formatDayCalendarHtml } from '../src/lib/class-calendar'
import { getJalaliParts, jalaliToDate, JALALI_MONTHS, faDigits } from '../src/lib/jalali'
function jalaliMonthRange(offsetMonths: number): { start: Date; end: Date; label: string } {
  const now = new Date()
  const p = getJalaliParts(now)
  let jy = p.jy
  let jm = p.jm + offsetMonths
  while (jm > 12) { jm -= 12; jy += 1 }
  while (jm < 1) { jm += 12; jy -= 1 }
  const start = jalaliToDate(jy, jm, 1)
  const end = jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1)
  return { start, end, label: `${JALALI_MONTHS[jm - 1]} ${faDigits(jy)}` }
}

async function main() {
  // — 1) jalali month range sanity —
  const now = new Date()
  for (const off of [-2, -1, 0, 1, 2]) {
    const r = jalaliMonthRange(off)
    const len = (r.end.getTime() - r.start.getTime()) / (24 * 3600e3)
    const sjp = getJalaliParts(r.start)
    const ejp = getJalaliParts(new Date(r.end.getTime() - 24 * 3600e3))
    const consistent = sjp.jm === ejp.jm && sjp.jy === ejp.jy
    console.log(`offset ${off}: label=${r.label} days=${len.toFixed(0)} jalaliSameMonth=${consistent} ${r.start.toISOString().slice(0, 10)}..${r.end.toISOString().slice(0, 10)}`)
    if (!consistent) console.log('  !! BUG: month range leaks into another jalali month')
  }

  // — 2) week calendar boundaries —
  const w = await getWeekCalendar(now)
  const wStart = new Date(w.weekStart)
  const wEnd = new Date(w.weekEnd)
  const daysCovered = (wEnd.getTime() - wStart.getTime()) / (24 * 3600e3)
  console.log('week days covered:', daysCovered, '(expect 7)')
  const wdName = w.days.map((d) => d.weekday).join(',')
  console.log('week days names:', wdName)
  if (daysCovered !== 7 || w.days.length !== 7) console.log('  !! BUG: week length wrong')

  // — 3) month coverage —
  const m = await getMonthCalendar(now)
  const firstDay = m.weeks[0]?.days[0]
  const lastDay = m.weeks[m.weeks.length - 1]?.days[6]
  const coveredDays = m.weeks.reduce((a, wk) => a + wk.days.length, 0)
  const monthLenDays = (jalaliMonthRange(0).end.getTime() - jalaliMonthRange(0).start.getTime()) / (24 * 3600e3)
  const fromStart = jalaliMonthRange(0).start.getTime()
  const coveredFrom = new Date(firstDay!.date).getTime()
  const coveredTo = new Date(lastDay!.date).getTime()
  console.log('month: label=', m.monthLabel, 'jalali=', m.jalaliMonth, 'coveredDays=', coveredDays, 'monthLen=', monthLenDays)
  console.log('  starts before month start?', coveredFrom <= fromStart, '— covers month end?', coveredTo >= fromStart + (monthLenDays - 1) * 24 * 3600e3)
  if (coveredTo < fromStart + (monthLenDays - 1) * 24 * 3600e3) console.log('  !! BUG: month calendar does NOT cover last days of month')

  // — 4) live lifecycle test with a temp session —
  const s = await db.student.findFirst({ where: { archived: false } })
  if (!s) throw new Error('no student')
  const base = new Date(); base.setHours(17, 30, 0, 0)
  const t1 = await db.session.create({ data: { studentId: s.id, date: base, durationMin: 60, topics: 'TEST-CAL', status: 'held' } })
  const day = await getDayCalendar(base)
  const found = day.sessions.find((x) => x.id === t1.id)
  console.log('day calendar finds session:', Boolean(found), 'time field:', found?.time)
  if (found?.time !== '17:30') console.log('  !! BUG: time rendering wrong:', found?.time)
  const st = await setSessionStatus(t1.id, 'canceled')
  console.log('setSessionStatus canceled:', st.ok)
  const ba = await bulkAction([t1.id], 'mark_held')
  console.log('bulkAction mark_held:', ba.updated)
  const html = formatDayCalendarHtml(await getDayCalendar(base))
  console.log('day html has session:', html.includes('TEST-CAL') || html.includes('17:30'))

  // — 5) copyWeekSchedule (dry: creates then deletes) —
  const before = await db.session.count()
  const cp = await copyWeekSchedule(base)
  const after = await db.session.count()
  console.log('copyWeek created:', cp.created, 'count delta:', after - before, 'errors:', cp.errors.slice(0, 3))
  if (cp.created !== after - before) console.log('  !! BUG: copy count mismatch')
  // cleanup: delete the copies + original
  const copies = await db.session.findMany({ where: { topics: 'TEST-CAL' } })
  for (const c of copies) await db.session.delete({ where: { id: c.id } })
  console.log('cleanup:', copies.length, 'test sessions deleted')

  console.log('ALL DONE')
  await db.$disconnect()
}
main().catch((e) => { console.error('TEST FAIL:', e); process.exit(1) })
