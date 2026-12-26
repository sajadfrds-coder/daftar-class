/**
 * دور ۷۰ — گیت‌های ساعت/نیمه‌شب روی مرجعِ واحدِ tz
 *
 * پس‌زمینه: آخرین نقاطی که ساعت/نیمه‌شب را از ساعتِ محلیِ پروسه می‌خواندند:
 * سه گیتِ ساعت + مرزِ «امروز» در scheduler، دو گیتِ نیمه‌شبِ «امروز/هفته» در
 * bot-menu، مرزِ ماهِ شمسیِ صورت‌حساب در finance و ساعتِ محلیِ yt-daily که
 * حالا به tz بالا آمده. در محیطِ تولید (TZ=تهران) رفتار بایت‌به‌بایت همان
 * است — پرچم‌های CAS و پنجره‌های صورت‌حساب معتبر می‌مانند؛ در سرورِ UTC
 * خطای ۳:۳۰ حذف می‌شود.
 *
 * قفل‌ها:
 *  ۱) رفتاری: نسخهٔ محلیِ قدیمیِ yt-daily (کپیِ عینی) هم‌ارزِ دقیقِ getTehranHour
 *  ۲) رفتاری: getTehranHour با tehranParts سازگار است (سازگاریِ درونیِ tz)
 *  ۳) رفتاری: tehranMidnight با tehranInstantِ همان روزِ تهران یکی است (دو مسیرِ مستقلِ tz)
 *  ۴) رفتاری: مرزِ ماهِ شمسیِ صورت‌حساب — نیمه‌شبِ تهرانِ روز اولِ ماهِ بعد، ۱۴ ماه
 *  ۵) رفتاری: کلیدِ CASِ scheduler همان قالبِ قدیمی (ماهِ صفر-مبنا) را از دیوارِ تهران می‌سازد
 *  ۶) گاردِ منبع: هیچ گیتِ ساعت/نیمه‌شبِ محلی در پنج فایل نمانده
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { getTehranHour, tehranParts, tehranMidnight, tehranInstant, tehranDayKey } from '@/lib/tz'
import { getJalaliParts, jalaliToDate, persianMonthStart } from '@/lib/jalali'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

/** کپیِ عینیِ نسخهٔ محلیِ قدیمیِ yt-daily — فقط برای اثباتِ هم‌ارزی (مرجعِ قدیمی) */
function legacyTehranHour(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(now)) % 24
}

/** نمونه‌های ماه: ۱۴ ماهِ شمسیِ پیاپی (شاملِ مرزِ اسفند/فروردین) × سه روز از هر ماه */
function monthSamples(): Date[] {
  const out: Date[] = []
  let { jy, jm } = getJalaliParts(new Date(Date.UTC(2026, 5, 15)))
  for (let i = 0; i < 14; i++) {
    for (const jd of [1, 15, 28]) out.push(jalaliToDate(jy, jm, jd))
    jm -= 1
    if (jm === 0) {
      jm = 12
      jy -= 1
    }
  }
  return out
}

// ————— ۱) هم‌ارزیِ دقیقِ جابه‌جایی: نسخهٔ قدیمیِ yt-daily در برابر مرجعِ واحد —————

test('round70: getTehranHour هم‌ارزِ دقیقِ نسخهٔ محلیِ قدیمیِ yt-daily (جابه‌جایی بدون تغییرِ رفتار)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        expect(getTehranHour(d)).toBe(legacyTehranHour(d))
      }
    }
  }
})

// ————— ۲) سازگاریِ درونیِ tz: ساعت از دو مسیر —————

test('round70: getTehranHour با tehranParts سازگار است (ساعتِ دیوارِ تهران از دو مسیرِ tz)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 30]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        expect(getTehranHour(d)).toBe(tehranParts(d).h)
      }
    }
  }
})

// ————— ۳) نیمه‌شبِ مرجعِ واحد: دو مسیرِ مستقلِ tz یک خروجی می‌دهند —————

test('round70: tehranMidnight با tehranInstantِ همان روزِ تهران یکی است', () => {
  for (let day = 0; day < 4; day++) {
    for (const h of [0, 3, 12, 20]) {
      for (const min of [0, 29, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const p = tehranParts(d)
        expect(tehranMidnight(d).getTime()).toBe(tehranInstant(p.y, p.m, p.d, 0, 0, 0).getTime())
        expect(tehranDayKey(tehranMidnight(d))).toBe(tehranDayKey(d))
        const mp = tehranParts(tehranMidnight(d))
        expect(mp.h).toBe(0)
        expect(mp.min).toBe(0)
        expect(mp.sec).toBe(0)
      }
    }
  }
})

// ————— ۴) مرزِ ماهِ شمسیِ صورت‌حساب — نیمه‌شبِ تهرانِ روز اولِ ماهِ بعد —————

test('round70: مرزِ ماهِ شمسیِ صورت‌حساب — نیمه‌شبِ تهرانِ روز اولِ ماهِ بعد (پنجرهٔ ۲۸-۳۲ روز)', () => {
  for (const n of monthSamples()) {
    const { jy, jm } = getJalaliParts(n)
    const monthEnd = tehranMidnight(jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1))
    const p = tehranParts(monthEnd)
    expect(p.h).toBe(0)
    expect(p.min).toBe(0)
    expect(p.sec).toBe(0)
    const j = getJalaliParts(monthEnd)
    expect(j.jd).toBe(1)
    if (jm === 12) {
      expect(j.jy).toBe(jy + 1)
      expect(j.jm).toBe(1)
    } else {
      expect(j.jy).toBe(jy)
      expect(j.jm).toBe(jm + 1)
    }
    const days = (monthEnd.getTime() - persianMonthStart(n).getTime()) / 86_400_000
    expect(days).toBeGreaterThanOrEqual(28)
    expect(days).toBeLessThanOrEqual(32)
  }
})

// ————— ۵) کلیدِ CASِ scheduler — همان بایت‌های قدیمی از دیوارِ تهران —————

test('round70: کلیدِ CASِ scheduler همان قالبِ قدیمی را از tehranDayKey می‌سازد (پرچم‌های ثبت‌شده معتبر می‌مانند)', () => {
  for (let day = 0; day < 4; day++) {
    for (const h of [0, 5, 14, 21]) {
      const d = new Date(Date.UTC(2026, 11, 20 + day, h, 17, 21))
      const [y, m, dd] = tehranDayKey(d).split('-')
      // فرمولِ جدیدِ dayKey — ماهِ صفر-مبنا و بدونِ پدینگ روز؛ همان بایت‌های محیطِ تولید
      const p = tehranParts(d)
      expect(`${p.y}-${p.m - 1}-${p.d}`).toBe(`${y}-${Number(m) - 1}-${Number(dd)}`)
    }
  }
})

// ————— ۶) گاردهای منبع — بازگشتِ باگ قرمز می‌شود —————

test('round70: گاردِ منبع — هر پنج فایل ساعت/نیمه‌شب را از مرجعِ واحدِ tz می‌خوانند', () => {
  const tz = read('src/lib/tz.ts')
  expect(tz).toContain('export function getTehranHour')
  const sched = read('src/lib/scheduler.ts')
  // دور ۷۵ — tehranInstant به همان importِ مرجعِ واحد اضافه شد (جاروبِ setHours)؛ نیتِ گارد همان است
  expect(sched).toContain("import { tehranInstant, tehranMidnight, tehranDayKey, tehranParts, getTehranHour } from '@/lib/tz'")
  expect(sched).not.toContain('now.getHours()')
  expect(sched).not.toContain('new Date(now.getFullYear()')
  expect(sched).not.toContain('${d.getFullYear()}-${d.getMonth()}-${d.getDate()}')
  const bot = read('src/lib/bot-menu.ts')
  // دور ۷۱ — tehranParts برای نمایش‌های ساعتِ جلسه به import اضافه شد؛ نیتِ گارد همان است
  expect(bot).toContain("import { tehranMidnight, tehranParts } from '@/lib/tz'")
  expect(bot).not.toContain('setHours')
  const fin = read('src/lib/finance.ts')
  expect(fin).toContain("import { tehranMidnight } from '@/lib/tz'")
  expect(fin).not.toContain('setHours')
  const yt = read('src/lib/yt-daily.ts')
  expect(yt).toContain("import { tehranDayKey, getTehranHour } from '@/lib/tz'")
  expect(yt).not.toContain('function getTehranHour')
})
