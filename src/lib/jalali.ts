import { toJalaali, toGregorian, isValidJalaaliDate } from 'jalaali-js'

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
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹']
  return String(input).replace(/[0-9]/g, (d) => map[Number(d)])
}

export interface JalaliParts {
  jy: number
  jm: number
  jd: number
}

/** Date -> Jalali parts (local timezone) */
export function getJalaliParts(date: Date): JalaliParts {
  const y = date.getFullYear()
  const m = date.getMonth() + 1
  const d = date.getDate()
  const j = toJalaali(y, m, d)
  return { jy: j.jy, jm: j.jm, jd: j.jd }
}

/** Jalali parts -> Date (local noon, avoids DST/edge issues) */
export function jalaliToDate(jy: number, jm: number, jd: number): Date {
  const g = toGregorian(jy, jm, jd)
  return new Date(g.gy, g.gm - 1, g.gd, 12, 0, 0)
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
  return `${WEEKDAYS[d.getDay()]} ${formatJalaliLong(d)}`
}

export function getWeekdayName(date: Date): string {
  return WEEKDAYS[date.getDay()]
}

// هفتهٔ ایرانی: شنبه تا جمعه — اندیس ۰=شنبه … ۶=جمعه
export const PERSIAN_WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه']

/** اندیس روز در هفتهٔ ایرانی (۰=شنبه … ۶=جمعه) */
export function persianWeekdayIndex(date: Date): number {
  return (date.getDay() + 1) % 7 // getDay: 0=یکشنبه … 5=جمعه 6=شنبه
}

/** شنبهٔ هفتهٔ جاری (شروع هفتهٔ ایرانی) */
export function persianWeekStart(date: Date): Date {
  const idx = persianWeekdayIndex(date)
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - idx, 0, 0, 0, 0)
  return start
}

/** برچسب روز هفته از اندیس ایرانی */
export function persianWeekdayLabel(idx: number): string {
  return PERSIAN_WEEKDAYS[idx] ?? ''
}

/** Parse "۱۴۰۵/۰۹/۰۹" or "1405/09/09" (also with dashes/dots) to Date, or null */
export function parseJalaliInput(text: string): Date | null {
  const normalized = text
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[.\-]/g, '/')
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

/** شروع (نیمه‌شب روز اول) ماه شمسی جاری */
export function persianMonthStart(date: Date): Date {
  const { jy, jm } = getJalaliParts(date)
  const d = jalaliToDate(jy, jm, 1)
  d.setHours(0, 0, 0, 0)
  return d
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

/** Days between two dates (by calendar day) */
export function daysDiff(a: Date, b: Date): number {
  const dayA = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()
  const dayB = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime()
  return Math.round((dayA - dayB) / 86400000)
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
