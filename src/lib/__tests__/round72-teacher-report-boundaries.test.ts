/**
 * دور ۷۲ — مرزهای ماه/هفتهٔ گزارشِ استاد روی دیوارِ تهران
 *
 * پس‌زمینه: در getTeacherReport مرزِ «این ماه» با اجزای محلیِ پروسه ساخته می‌شد
 * (نیمه‌شبِ اولِ ماهِ محلی) و مرزِ «این هفته» با جابه‌جاییِ محلیِ روز تا یکشنبهٔ
 * شروعِ هفته + نیمه‌شبِ محلی. در محیطِ تولید (TZ=تهران) هر دو درست بودند؛ در
 * سرورِ UTC نیمه‌شبِ ماه ۳:۳۰ می‌لغزید و آستانهٔ هفته در ساعت‌های ۰۰:۰۰–۰۳:۳۰
 * تهران یک روز می‌پرید (روزِ هفتهٔ محلیِ پروسه در آن پنجره، روزِ قبلِ تهران است).
 * خواهرِ این باگ — مرزِ ماهِ finance — در دور ۷۰ بسته شد؛ این دور هم‌کلاسِ آن را
 * در teacher-report می‌بندد. فقط پنجرهٔ کوئریِ آمار است؛ هیچ داده‌ای مهاجرت نمی‌کند.
 *
 * قفل‌ها:
 *  ۱) رفتاری: monthStart/weekStart هم‌ارزِ بایت‌به‌بایتِ نسخهٔ قدیمیِ TZ=تهران
 *     (جاروبِ ۶روز×۲۴ساعت×۴دقیقه — پنجرهٔ عمداً روی مرزِ ماه تا نرمال‌سازیِ
 *     «روزِ منفی» آستانهٔ هفته هم پوشیده شود)
 *  ۲) رفتاری: آستانهٔ هفته دقیقاً نیمه‌شبِ تهران است و روزِ هفته‌اش از دو مسیرِ
 *     مستقلِ tz یکشنبه (۰) می‌آید — هم‌اندیسِ رفتارِ قدیمیِ یکشنبه‌شروع
 *  ۳) رفتاری: افقِ ۱۴ماهِ میلادی (شاملِ اسفندِ کبیسهٔ ۲۰۲۸) — ماه‌های ۲۸/۲۹/۳۰/۳۱روزه
 *  ۴) گاردِ منبع: teacher-report دیگر هیچ جزءِ محلیِ پروسه ندارد و مرزها را فقط
 *     با tehranInstant/tehranParts از '@/lib/tz' می‌سازد
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { tehranInstant, tehranParts } from '@/lib/tz'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

const pad = (n: number): string => String(n).padStart(2, '0')

// ————— شاهدانِ مستقلِ «نسخهٔ قدیمی در TZ=تهران» — همه با Intlِ صریح، مستقل از env —————

/** اجزای دیوارِ تهرانِ یک لحظه — مسیرِ مستقل از tehranParts (فرمتِ خودش) */
function legacyStamp(d: Date): { y: number; m: number; d: number; h: number; min: number; sec: number } {
  const map: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d)) map[p.type] = p.value
  return {
    y: Number(map.year),
    m: Number(map.month),
    d: Number(map.day),
    h: Number(map.hour === '24' ? '0' : map.hour),
    min: Number(map.minute),
    sec: Number(map.second),
  }
}

/** روزِ هفتهٔ تهران — مسیرِ نامیِ Intl، مستقل از weekdayِ tehranParts */
function legacyWeekday(d: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', weekday: 'short' }).format(d)
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name)
}

/**
 * نیمه‌شبِ تهرانِ روزِ (y, m, day) — بازسازیِ TZ-مستقلِ «تاریخِ محلیِ نیمه‌شب»یِ
 * نسخهٔ قدیمی در TZ=تهران (new Date(y, m, day) با مینِ صفر). دو-گذره با آفستِ
 * اندازه‌گیری‌شده — مسیرِ مستقل از tehranInstant تا هم‌ارزی از مسیری مستقل اثبات شود.
 * day می‌تواند صفر یا منفی باشد (نرمال‌سازیِ همانِ قدیمیِ تاریخِ محلی).
 */
function legacyMidnight(y: number, m: number, day: number): Date {
  const wall = Date.UTC(y, m - 1, day, 0, 0, 0)
  const s1 = legacyStamp(new Date(wall))
  const offset = Date.UTC(s1.y, s1.m - 1, s1.d, s1.h, s1.min, s1.sec) - Math.floor(new Date(wall).getTime() / 1000) * 1000
  let t = wall - offset
  const s2 = legacyStamp(new Date(t))
  const delta = wall - Date.UTC(s2.y, s2.m - 1, s2.d, s2.h, s2.min, s2.sec)
  if (delta !== 0) t += delta
  return new Date(t)
}

// ————— ۱) هم‌ارزیِ بایت‌به‌بایت روی جاروبِ مرزِ ماه —————

test('round72: monthStart/weekStart هم‌ارزِ بایت‌به‌بایتِ نسخهٔ قدیمیِ TZ=تهران (۶روز×۲۴ساعت×۴دقیقه، مرزِ ماه)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 10, 27 + day, h, min, 21)) // ۲۷–۳۰ نوامبر + ۱–۲ دسامبر → عبور از مرزِ ماه
        const tp = tehranParts(d)
        // فرمولِ جدید — دقیقاً همان دو سطرِ داخلِ getTeacherReport
        const monthStart = tehranInstant(tp.y, tp.m, 1)
        const weekStart = tehranInstant(tp.y, tp.m, tp.d - tp.weekday)
        // نسخهٔ قدیمی در TZ=تهران: نیمه‌شبِ اولِ ماهِ دیوار + نیمه‌شبِ (امروز − روزِ هفتهٔ دیوار)
        const s = legacyStamp(d)
        expect(monthStart.getTime()).toBe(legacyMidnight(s.y, s.m, 1).getTime())
        expect(weekStart.getTime()).toBe(legacyMidnight(s.y, s.m, s.d - legacyWeekday(d)).getTime())
      }
    }
  }
})

// ————— ۲) گیتِ یکشنبه — نیمه‌شبِ دقیق از دو مسیرِ مستقل —————

test('round72: آستانهٔ هفته دقیقاً نیمه‌شبِ تهران است و روزِ هفته‌اش از دو مسیرِ مستقل یکشنبه (۰) می‌آید', () => {
  for (let day = 0; day < 7; day++) {
    for (const h of [0, 3, 12, 20, 23]) {
      for (const min of [0, 29, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const tp = tehranParts(d)
        const weekStart = tehranInstant(tp.y, tp.m, tp.d - tp.weekday)
        const s = legacyStamp(weekStart)
        expect(`${pad(s.h)}:${pad(s.min)}:${pad(s.sec)}`).toBe('00:00:00')
        expect(legacyWeekday(weekStart)).toBe(0) // مسیرِ نامیِ Intl — یکشنبه مثلِ رفتارِ قدیمی
        expect(tehranParts(weekStart).weekday).toBe(0) // مسیرِ tehranParts — هم‌روزیِ دو مسیر
      }
    }
  }
})

// ————— ۳) افقِ ۱۴ماه — ماه‌های ۲۸/۲۹/۳۰/۳۱روزه + اسفندِ کبیسه —————

test('round72: افقِ ۱۴ماهِ میلادی (۲۰۲۷–۲۰۲۸ با اسفندِ کبیسهٔ ۲۰۲۸) — مرزِ ماه همیشه نیمه‌شبِ اولِ ماهِ دیوارِ تهران', () => {
  for (let mi = 0; mi < 14; mi++) {
    for (const day of [1, 27, 28, 29]) {
      for (const h of [0, 3, 12, 20, 23]) {
        const d = new Date(Date.UTC(2027, 0 + mi, day, h, 15, 21)) // ژانویهٔ ۲۰۲۷ تا فوریهٔ ۲۰۲۸ (کبیسه)
        const tp = tehranParts(d)
        const monthStart = tehranInstant(tp.y, tp.m, 1)
        expect(monthStart.getTime()).toBe(legacyMidnight(tp.y, tp.m, 1).getTime())
        const s = legacyStamp(monthStart)
        expect(`${s.y}-${pad(s.m)}-${pad(s.d)} ${pad(s.h)}:${pad(s.min)}:${pad(s.sec)}`).toBe(
          `${tp.y}-${pad(tp.m)}-01 00:00:00`
        )
      }
    }
  }
})

// ————— ۴) گاردِ منبع — بازگشتِ باگ قرمز می‌شود —————

test('round72: گاردِ منبع — teacher-report مرزها را فقط با دیوارِ تهران می‌سازد', () => {
  const src = read('src/lib/teacher-report.ts')
  expect(src).toContain("import { tehranInstant, tehranParts } from '@/lib/tz'")
  expect(src).toContain('tehranInstant(tp.y, tp.m, 1)')
  expect(src).toContain('tehranInstant(tp.y, tp.m, tp.d - tp.weekday)')
  expect(src).not.toContain('getFullYear')
  expect(src).not.toContain('getMonth')
  expect(src).not.toContain('getDate')
  expect(src).not.toContain('setDate')
  expect(src).not.toContain('setHours')
  expect(src).not.toContain('getDay')
})
