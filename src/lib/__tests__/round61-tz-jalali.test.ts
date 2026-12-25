/**
 * دور ۶۱ — قفل‌های رفتاریِ ریاضیاتِ «تهران/جلالی» (فاز ۴)
 *
 * همهٔ نمونه‌ها لحظهٔ ثابت‌اند (بدون ساعتِ واقعی) تا در هیچ CI و در هیچ ساعتی
 * از شبانه‌روز نوسان نکنند. حقایقِ تقویم با خودِ jalaali-js صحت‌سنجی شدند:
 * ۲۰۲۶-۱۲-۲۱ = ۱۴۰۵/۰۹/۳۰ دوشنبه · کبیسه: ۱۴۰۳ ✓ / ۱۴۰۴ و ۱۴۰۵ ✗
 */
import { test, expect } from 'bun:test'
import {
  tehranParts,
  tehranOffsetMs,
  tehranInstant,
  tehranMidnight,
  tehranDayKey,
} from '@/lib/tz'
import {
  getJalaliParts,
  formatJalali,
  formatJalaliLong,
  formatJalaliWithWeekday,
  persianWeekdayIndex,
  persianWeekStart,
  persianWeekdayLabel,
  PERSIAN_WEEKDAYS,
  parseJalaliInput,
  jalaliMonthKey,
  lastJalaliMonths,
  persianMonthStart,
  formatDuration,
  formatHours,
  faDigits,
  daysDiff,
  relativeDayLabel,
  dueCountdownLabel,
} from '@/lib/jalali'

// ————— tehranParts: مرزِ ۰۰:۰۰–۰۳:۳۰ که تاریخ را جابه‌جا می‌کند —————

test('round61: tehranParts — نیمه‌شبِ UTC = ۰۳:۳۰ تهرانِ همان روز (پنج‌شنبه)', () => {
  const p = tehranParts(new Date('2026-01-15T00:00:00Z'))
  expect(p).toEqual({ y: 2026, m: 1, d: 15, h: 3, min: 30, sec: 0, weekday: 4 })
})

test('round61: tehranParts — ۲۰:۳۰ UTC = نیمه‌شبِ روزِ بعدِ تهران', () => {
  const p = tehranParts(new Date('2026-01-15T20:30:00Z'))
  expect(p.y).toBe(2026)
  expect(p.m).toBe(1)
  expect(p.d).toBe(16) // پرشِ روز
  expect(p.h).toBe(0)
  expect(p.min).toBe(0)
  expect(p.weekday).toBe(5) // جمعه
})

test('round61: tehranOffsetMs — آفستِ ثابتِ +۳:۳۰ (ایران بدون DST از ۱۴۰۱)', () => {
  expect(tehranOffsetMs(new Date('2026-01-15T00:00:00Z'))).toBe(12_600_000)
  expect(tehranOffsetMs(new Date('2026-07-15T12:00:00Z'))).toBe(12_600_000)
})

// ————— tehranInstant: رفت‌وبرگشتِ دقیقِ اجزا —————

test('round61: tehranInstant — «۱۷:۴۵ تهران» عیناً همان اجزا را برمی‌گرداند (UTC 14:15)', () => {
  const d = tehranInstant(2026, 12, 21, 17, 45, 0)
  expect(d.getTime()).toBe(Date.UTC(2026, 11, 21, 14, 15, 0))
  const p = tehranParts(d)
  expect([p.y, p.m, p.d, p.h, p.min]).toEqual([2026, 12, 21, 17, 45])
})

test('round61: tehranInstant — نیمه‌شبِ تهران دقیق می‌نشیند (پرشِ مرزِ روز نیست)', () => {
  const d = tehranInstant(2026, 12, 21, 0, 0, 0)
  expect(d.getTime()).toBe(Date.UTC(2026, 11, 20, 20, 30, 0))
  const p = tehranParts(d)
  expect(p.h).toBe(0)
  expect(p.d).toBe(21)
})

// ————— tehranMidnight / tehranDayKey —————

test('round61: tehranMidnight — نیمه‌شبِ تهرانِ «امروزِ تهران» (حتی در پنجرهٔ ۰۰:۰۰–۰۳:۳۰ UTC)', () => {
  const now = new Date('2026-12-21T20:45:00Z') // تهران: ۲۰۲۶-۱۲-۲۲ ساعت ۰۰:۱۵
  const mid = tehranMidnight(now)
  const p = tehranParts(mid)
  expect([p.h, p.min, p.sec]).toEqual([0, 0, 0])
  expect(tehranDayKey(mid)).toBe('2026-12-22')
})

test('round61: tehranMidnight — میانهٔ روزِ تهران همان روز می‌ماند', () => {
  const now = new Date('2026-12-21T09:00:00Z') // تهران ۱۲:۳۰
  expect(tehranDayKey(tehranMidnight(now))).toBe('2026-12-21')
})

test('round61: tehranDayKey — صفرِ پیش‌رو و فرمتِ YYYY-MM-DD', () => {
  expect(tehranDayKey(new Date('2026-03-05T10:00:00Z'))).toBe('2026-03-05')
})

// ————— جلالی: اجزا و فرم‌ها —————

test('round61: getJalaliParts — ۲۰۲۶-۱۲-۲۱ = ۳۰ آذر ۱۴۰۵', () => {
  expect(getJalaliParts(new Date('2026-12-21T12:00:00Z'))).toEqual({ jy: 1405, jm: 9, jd: 30 })
})

test('round61: فرم‌های نمایش جلالی — کوتاه/بلند/با روزِ هفته', () => {
  const d = new Date('2026-12-21T12:00:00Z')
  expect(formatJalali(d)).toBe('۱۴۰۵/۰۹/۳۰')
  expect(formatJalaliLong(d)).toBe('۳۰ آذر ۱۴۰۵')
  expect(formatJalaliWithWeekday(d)).toBe('دوشنبه ۳۰ آذر ۱۴۰۵')
})

test('round61: فرم‌های نمایش با ورودیِ خراب — رشتهٔ خالی، نه NaN', () => {
  expect(formatJalali('not-a-date')).toBe('')
  expect(formatJalaliLong('not-a-date')).toBe('')
  expect(formatJalaliWithWeekday('not-a-date')).toBe('')
})

// ————— هفتهٔ ایرانی —————

test('round61: هفتهٔ ایرانی — دوشنبه = اندیس ۲؛ شنبهٔ همان هفته ۲۰۲۶-۱۲-۱۹', () => {
  const d = new Date('2026-12-21T12:00:00Z') // دوشنبه
  expect(persianWeekdayIndex(d)).toBe(2)
  expect(PERSIAN_WEEKDAYS[2]).toBe('دوشنبه')
  expect(persianWeekdayLabel(0)).toBe('شنبه')
  expect(tehranDayKey(persianWeekStart(d))).toBe('2026-12-19')
})

// ————— parseJalaliInput: دروازهٔ ورودی کاربر —————

test('round61: parseJalaliInput — ارقامِ فارسی/لاتین/نقطه/خط تیره همه قبول', () => {
  for (const input of ['۱۴۰۵/۰۹/۳۰', '1405/09/30', '1405.9.30', '1405-9-30']) {
    const d = parseJalaliInput(input)
    expect(d).not.toBeNull()
    expect(formatJalali(d as Date)).toBe('۱۴۰۵/۰۹/۳۰')
  }
})

test('round61: parseJalaliInput — اسفندِ سالِ کبیسهٔ ۱۴۰۳ ۳۰ روزه است؛ ۱۴۰۴ و ۱۴۰۵ نه', () => {
  expect(parseJalaliInput('1403/12/30')).not.toBeNull()
  expect(formatJalali(parseJalaliInput('1403/12/30') as Date)).toBe('۱۴۰۳/۱۲/۳۰')
  expect(parseJalaliInput('1404/12/30')).toBeNull()
  expect(parseJalaliInput('۱۴۰۵/۱۲/۳۰')).toBeNull()
})

test('round61: parseJalaliInput — ورودی‌های خراب و بیرونِ بازه null', () => {
  for (const bad of [
    '1405/13/01', '1405/09/32', '1405/00/10', '1405/09', '',
    'x/y/z', '1299/01/01', '1501/01/01', '1405/09/00',
  ]) {
    expect(parseJalaliInput(bad)).toBeNull()
  }
})

// ————— ماه و شمارش —————

test('round61: کلید و برچسبِ ماه — آذرِ ۱۴۰۵ و سه ماهِ اخیر', () => {
  const d = new Date('2026-12-21T12:00:00Z')
  expect(jalaliMonthKey(d)).toBe('1405/09')
  expect(lastJalaliMonths(3, d)).toEqual(['1405/07', '1405/08', '1405/09'])
})

test('round61: lastJalaliMonths از فروردین به اسفندِ سالِ قبل می‌پیچد', () => {
  const d = new Date('2026-03-25T12:00:00Z') // ۱۴۰۵/۰۱/۰۵
  expect(lastJalaliMonths(2, d)).toEqual(['1404/12', '1405/01'])
})

test('round61: persianMonthStart — اولِ آذرِ ۱۴۰۵ = ۲۰۲۶-۱۱-۲۲', () => {
  const d = new Date('2026-12-21T12:00:00Z')
  expect(tehranDayKey(persianMonthStart(d))).toBe('2026-11-22')
})

// ————— فرمت‌های عددی —————

test('round61: formatDuration — دقیقه/ساعت/ترکیبی با ارقام فارسی', () => {
  expect(formatDuration(0)).toBe('۰ دقیقه')
  expect(formatDuration(45)).toBe('۴۵ دقیقه')
  expect(formatDuration(120)).toBe('۲ ساعت')
  expect(formatDuration(150)).toBe('۲ ساعت و ۳۰ دقیقه')
})

test('round61: formatHours و faDigits', () => {
  expect(formatHours(2.5)).toBe('۲٫۵')
  expect(formatHours(2)).toBe('۲')
  expect(faDigits(1405)).toBe('۱۴۰۵')
  expect(faDigits('12a3')).toBe('۱۲a۳')
})

// ————— برچسب‌های نسبی —————

test('round61: daysDiff و relativeDayLabel — امروز/فردا/دیروز/n روز', () => {
  const now = new Date('2026-12-21T09:00:00Z') // تهران ۱۲:۳۰
  const same = new Date('2026-12-21T15:00:00Z') // تهران ۱۸:۳۰ — همان روز
  expect(daysDiff(same, now)).toBe(0)
  expect(relativeDayLabel(same, now)).toBe('امروز')
  expect(relativeDayLabel(new Date('2026-12-22T09:00:00Z'), now)).toBe('فردا')
  expect(relativeDayLabel(new Date('2026-12-20T09:00:00Z'), now)).toBe('دیروز')
  expect(relativeDayLabel(new Date('2026-12-24T09:00:00Z'), now)).toBe('۳ روز دیگر')
  expect(relativeDayLabel(new Date('2026-12-18T09:00:00Z'), now)).toBe('۳ روز پیش')
})

test('round61: dueCountdownLabel — تمام‌شده/دقیقه/ساعت/روز با now ثابت', () => {
  const now = new Date('2026-12-21T09:00:00Z') // تهران ۱۲:۳۰
  expect(dueCountdownLabel(new Date('2026-12-21T08:00:00Z'), now)).toBe('مهلت تمام شد')
  expect(dueCountdownLabel(new Date('2026-12-21T09:30:00Z'), now)).toBe('فقط ۳۰ دقیقه مانده!')
  expect(dueCountdownLabel(new Date('2026-12-21T19:00:00Z'), now)).toBe('فقط ۱۰ ساعت مانده')
  // ۴۶٫۵ ساعت بعد = ۱۱:۰۰ تهرانِ روزِ ۲۳ → دو روزِ تقویمیِ تهران بعد
  expect(dueCountdownLabel(new Date('2026-12-23T07:30:00Z'), now)).toBe('۲ روز دیگر')
})

test('round61: dueCountdownLabel — کمتر از یک دقیقه، حداقلِ «۱ دقیقه» را می‌گوید', () => {
  const now = new Date('2026-12-21T09:00:00Z')
  expect(dueCountdownLabel(new Date('2026-12-21T09:00:20Z'), now)).toBe('فقط ۱ دقیقه مانده!')
})
