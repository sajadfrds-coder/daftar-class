import { toJalaali, toGregorian, isValidJalaaliDate } from 'jalaali-js'
import { tehranInstant, tehranMidnight, tehranParts } from './tz'

// دور ۶۱ (فاز ۴) — ثابت‌های داغ به دامنهٔ ماژول برداشته شدند؛ تا این دور
// هر فراخوانِ faDigits/parseJalaliInput آرایه/رشتهٔ جست‌وجوی خود را از نو
// می‌ساخت (فقط تخصیص، بدون تغییرِ رفتار).
const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹']
const FA_DIGIT_LOOKUP = '۰۱۲۳۴۵۶۷۸۹'
const RE_LATIN_DIGIT = /[0-9]/g
const RE_PERSIAN_DIGIT = /[۰-۹]/g
const RE_INPUT_SEPARATORS = /[.\-]/g

export const JALALI_MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
]

// getDay() index: 0=Sunday ... 6=Saturday
const WEEKDAYS = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه', 'شنبه']

/** Convert Latin digits in a string/number to Persian digits */
export function faDigits(input: string | number): string {
  return String(input).replace(RE_LATIN_DIGIT, (d) => FA_DIGITS[Number(d)])
}

export interface JalaliParts {
  jy: number
  jm: number
  jd: number
}

/** Date -> Jalali parts — اجزای تقویمِ تهران (نه ساعت محلیِ پروسه) — مرحلهٔ ۱ ممیزی */
export function getJalaliParts(date: Date): JalaliParts {
  const p = tehranParts(date)
  const j = toJalaali(p.y, p.m, p.d)
  return { jy: j.jy, jm: j.jm, jd: j.jd }
}

/** Jalali parts -> Date (ظهرِ تهران — عمداً میانهٔ روز تا پرشِ مرزِ روز رخ ندهد) */
export function jalaliToDate(jy: number, jm: number, jd: number): Date {
  const g = toGregorian(jy, jm, jd)
  return tehranInstant(g.gy, g.gm, g.gd, 12, 0, 0)
}

/** e.g. ۱۴۰۵/۰۹/۰۹ */
export function formatJalali(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  if (isNaN(d.getTime())) return ''
  const { jy, jm, jd } = getJalaliParts(d)
  return faDigits(
    `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`
  )
}

/** e.g. ۹ آذر ۱۴۰۵ */
export function formatJalaliLong(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  if (isNaN(d.getTime())) return ''
  const { jy, jm, jd } = getJalaliParts(d)
  return `${faDigits(jd)} ${JALALI_MONTHS[jm - 1]} ${faDigits(jy)}`
}

/** e.g. شنبه ۹ آذر */
export function formatJalaliWithWeekday(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  if (isNaN(d.getTime())) return ''
  return `${WEEKDAYS[tehranParts(d).weekday]} ${formatJalaliLong(d)}`
}

export function getWeekdayName(date: Date): string {
  return WEEKDAYS[tehranParts(date).weekday]
}

// هفتهٔ ایرانی: شنبه تا جمعه — اندیس ۰=شنبه … ۶=جمعه
export const PERSIAN_WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه']

/** اندیس روز در هفتهٔ ایرانی (۰=شنبه … ۶=جمعه) */
export function persianWeekdayIndex(date: Date): number {
  return (tehranParts(date).weekday + 1) % 7 // weekday: 0=یکشنبه … 5=جمعه 6=شنبه
}

/** شنبهٔ هفتهٔ جاری (شروع هفتهٔ ایرانی — به وقت تهران) */
export function persianWeekStart(date: Date): Date {
  const p = tehranParts(date)
  return tehranInstant(p.y, p.m, p.d - persianWeekdayIndex(date), 0, 0, 0)
}

/** برچسب روز هفته از اندیس ایرانی */
export function persianWeekdayLabel(idx: number): string {
  return PERSIAN_WEEKDAYS[idx] ?? ''
}

/** Parse "۱۴۰۵/۰۹/۰۹" or "1405/09/09" (also with dashes/dots) to Date, or null */
export function parseJalaliInput(text: string): Date | null {
  const normalized = text
    .replace(RE_PERSIAN_DIGIT, (c) => String(FA_DIGIT_LOOKUP.indexOf(c)))
    .replace(RE_INPUT_SEPARATORS, '/')
  const parts = normalized.split('/').map((p) => parseInt(p, 10))
  if (parts.length !== 3 || parts.some((p) => isNaN(p))) return null
  const [jy, jm, jd] = parts
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31 || jy < 1300 || jy > 1500) return null
  // اعتبار روزِ ماه شمسی (اسفندِ سال کبیسه‌ناپذیر ۲۹ روز است و…) — بدون این،
  // «۱۴۰۵/۱۲/۳۰» بی‌صدا به اول فروردین سال بعد لغزانده می‌شد
  if (!isValidJalaaliDate(jy, jm, jd)) return null
  const date = jalaliToDate(jy, jm, jd)
  return isNaN(date.getTime()) ? null : date
}

/** Jalali month key like "1405/09" (Latin digits, for grouping/sorting) */
export function jalaliMonthKey(date: Date): string {
  const { jy, jm } = getJalaliParts(date)
  return `${jy}/${String(jm).padStart(2, '0')}`
}

/** شروع (نیمه‌شب تهرانِ روز اول) ماه شمسی جاری */
export function persianMonthStart(date: Date): Date {
  const { jy, jm } = getJalaliParts(date)
  const g = toGregorian(jy, jm, 1)
  return tehranInstant(g.gy, g.gm, g.gd, 0, 0, 0)
}

/** Jalali month label like "آذر ۱۴۰۵" */
export function jalaliMonthLabel(key: string): string {
  const [jy, jm] = key.split('/').map((p) => parseInt(p, 10))
  return `${JALALI_MONTHS[jm - 1]} ${faDigits(jy)}`
}

/** List of last n Jalali month keys ending with the month of `date` */
export function lastJalaliMonths(n: number, end: Date = new Date()): string[] {
  const { jy, jm } = getJalaliParts(end)
  const keys: string[] = []
  let y = jy
  let m = jm
  for (let i = 0; i < n; i++) {
    keys.unshift(`${y}/${String(m).padStart(2, '0')}`)
    m -= 1
    if (m === 0) {
      m = 12
      y -= 1
    }
  }
  return keys
}

/** Format minutes as "۲ ساعت و ۳۰ دقیقه" or "۴۵ دقیقه" */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${faDigits(m)} دقیقه`
  if (m === 0) return `${faDigits(h)} ساعت`
  return `${faDigits(h)} ساعت و ${faDigits(m)} دقیقه`
}

/** Format hours like ۲٫۵ */
export function formatHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10
  return faDigits(String(rounded).replace('.', '٫'))
}

/** Days between two dates (by Tehran calendar day) */
export function daysDiff(a: Date, b: Date): number {
  return Math.round((tehranMidnight(a).getTime() - tehranMidnight(b).getTime()) / 86400000)
}

/** Relative label: امروز / دیروز / n روز پیش / n روز بعد */
export function relativeDayLabel(date: Date | string, now: Date = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date
  // diff مثبت یعنی آینده (d بعد از now)، منفی یعنی گذشته
  const diff = daysDiff(d, now)
  if (diff === 0) return 'امروز'
  if (diff === 1) return 'فردا'
  if (diff === -1) return 'دیروز'
  if (diff < 0) return `${faDigits(-diff)} روز پیش`
  return `${faDigits(diff)} روز دیگر`
}

/**
 * برچسب شمارش معکوس مهلت:
 * برای زمان‌های کمتر از ۲۴ ساعت دقیقه/ساعت می‌شمارد تا شاگرد فوریت را ببیند.
 */
export function dueCountdownLabel(date: Date | string, now: Date = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date
  const ms = d.getTime() - now.getTime()
  if (ms <= 0) return 'مهلت تمام شد'
  if (ms < 60 * 60_000) {
    const minutes = Math.max(1, Math.floor(ms / 60_000))
    return `فقط ${faDigits(minutes)} دقیقه مانده!`
  }
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 24) return `فقط ${faDigits(hours)} ساعت مانده`
  return relativeDayLabel(d, now)
}
