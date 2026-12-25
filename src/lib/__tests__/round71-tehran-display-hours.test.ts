/**
 * دور ۷۱ — نمایش‌های ساعت/دقیقهٔ سمتِ سرور روی دیوارِ تهران
 *
 * پس‌زمینه: نقطه‌های نمایشِ hh:mm از تاریخِ ذخیره‌شده (یادآوریِ جلسه در scheduler،
 * «کلاس بعدی» و تقویمِ هفته در bot-menu، جلساتِ ۳۶۰ و کارتِ وضعیت در
 * bot-dashboard، ایمیلِ تحویلِ تکلیف در email، پیامِ موفقیتِ ارسال در
 * submission-multi) و مُهرِ نامِ بکاپ‌ها در autobackup هنوز ساعت/دقیقه/روز را
 * از ساعتِ محلیِ پروسه می‌خواندند. در محیطِ تولید (TZ=تهران) درست بودند؛ در
 * سرورِ UTC خطای ۳:۳۰ داشتند. این دور همه را به tehranParts مهاجرت داد —
 * رفتار-حافظ در تولید، مستقل از env بیرونِ آن. همچنین گیتِ «پنجشنبه»یِ
 * گزارشِ هوشمندِ والدین (getDayِ محلی — نقطهٔ تازه‌یافتهٔ جاروبِ همین دور) به
 * weekdayِ دیوارِ تهران رفت؛ خواهرِ آن (هضمِ شنبه) از قبل Intlِ تهران می‌خواند.
 *
 * قفل‌ها:
 *  ۱) رفتاری: نمایشِ hh:mm هم‌ارزِ بایت‌به‌بایتِ نسخهٔ قدیمیِ TZ=تهران (جاروبِ ۶روز×۲۴ساعت×۴دقیقه)
 *  ۲) رفتاری: مُهرِ بکاپِ JSON و نامِ اسنپ‌شات هم‌ارزِ بایت‌به‌بایتِ نسخهٔ قدیمیِ TZ=تهران
 *  ۳) رفتاری: weekdayِ tehranParts با روزِ هفتهٔ Intlِ نامی هم‌روزی می‌کند (گیتِ پنجشنبه از دو مسیرِ مستقل)
 *  ۴) گاردِ منبع: شش فایلِ نمایشگر دیگر هیچ ساعت/دقیقه/روزِ محلیِ پروسه ندارند
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { tehranParts } from '@/lib/tz'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

/** نمایشِ hh:mmِ قدیمی — «ساعتِ محلیِ پروسه» که در تولید (TZ=تهران) همیشه تهران بود؛ بازسازیِ TZ-مستقل با Intlِ تهران */
function legacyHour(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(d)) % 24
}
function legacyMinute(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', minute: '2-digit' }).format(d))
}

/** مُهرِ y/m/dِ قدیمی — getFullYear/getMonth()+1/getDate در TZ=تهران */
function legacyStamp(d: Date): { y: number; m: number; d: number } {
  const map: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)) {
    map[p.type] = p.value
  }
  return { y: Number(map.year), m: Number(map.month), d: Number(map.day) }
}

/** روزِ هفتهٔ قدیمی — getDay در TZ=تهران؛ از مسیرِ نامیِ Intl (مستقل از پیاده‌سازیِ weekdayِ tehranParts) */
function legacyWeekday(d: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', weekday: 'short' }).format(d)
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name)
}

const pad = (n: number): string => String(n).padStart(2, '0')

// ————— ۱) hh:mm — جابه‌جاییِ بدونِ تغییرِ خروجی —————

test('round71: نمایشِ hh:mm هم‌ارزِ بایت‌به‌بایتِ نسخهٔ قدیمیِ TZ=تهران (جاروبِ ۶روز×۲۴ساعت×۴دقیقه)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const p = tehranParts(d)
        expect(p.h).toBe(legacyHour(d))
        expect(p.min).toBe(legacyMinute(d))
        expect(`${pad(p.h)}:${pad(p.min)}`).toBe(`${pad(legacyHour(d))}:${pad(legacyMinute(d))}`)
      }
    }
  }
})

// ————— ۲) مُهرِ بکاپ — همان بایت‌های نامِ فایل —————

test('round71: مُهرِ بکاپِ JSON و نامِ اسنپ‌شات هم‌ارزِ بایت‌به‌بایتِ نسخهٔ قدیمیِ TZ=تهران', () => {
  for (let day = 0; day < 4; day++) {
    for (const h of [0, 3, 12, 20]) {
      for (const min of [0, 29, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const p = tehranParts(d)
        const s = legacyStamp(d)
        // مُهرِ JSON: «auto-<y>-<m>-<d>.json» — ماهِ یک-مبنای tehranParts همان getMonth()+1 قدیمی است
        expect(`${p.y}-${pad(p.m)}-${pad(p.d)}`).toBe(`${s.y}-${pad(s.m)}-${pad(s.d)}`)
        // نامِ اسنپ‌شات: «snap-<yyyymmdd>-<hhmm>.db»
        expect(`snap-${p.y}${pad(p.m)}${pad(p.d)}-${pad(p.h)}${pad(p.min)}`).toBe(
          `snap-${s.y}${pad(s.m)}${pad(s.d)}-${pad(legacyHour(d))}${pad(legacyMinute(d))}`
        )
      }
    }
  }
})

// ————— ۳) گیتِ روزِ هفته — دو مسیرِ مستقلِ tz —————

test('round71: weekdayِ tehranParts با روزِ هفتهٔ Intlِ نامی هم‌روزی می‌کند (گیتِ پنجشنبه از دو مسیر)', () => {
  for (let day = 0; day < 7; day++) {
    for (const h of [0, 3, 12, 20, 23]) {
      for (const min of [0, 29, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        expect(tehranParts(d).weekday).toBe(legacyWeekday(d))
        // گیتِ «پنجشنبه» در هر دو مسیر دقیقاً هم‌زمان فعال می‌شود
        expect(tehranParts(d).weekday === 4).toBe(legacyWeekday(d) === 4)
      }
    }
  }
})

// ————— ۴) گاردهای منبع — بازگشتِ باگ قرمز می‌شود —————

test('round71: گاردِ منبع — شش فایلِ نمایشگر ساعت/دقیقه/روز را فقط از دیوارِ تهران می‌خوانند', () => {
  for (const rel of [
    'src/lib/scheduler.ts',
    'src/lib/bot-menu.ts',
    'src/lib/bot-dashboard.ts',
    'src/lib/email.ts',
    'src/lib/submission-multi.ts',
    'src/lib/autobackup.ts',
  ]) {
    const src = read(rel)
    expect(src).toContain("from '@/lib/tz'")
    expect(src).not.toContain('getHours')
    expect(src).not.toContain('getMinutes')
  }
  // گیتِ روزِ هفتهٔ scheduler — دیگر getDayِ محلیِ پروسه نیست (نقطهٔ تازه‌یافتهٔ دور ۷۱)
  expect(read('src/lib/scheduler.ts')).not.toContain('new Date().getDay()')
  // مُهرِ بکاپ — دیگر اجزای محلیِ y/m/d نیست
  const ab = read('src/lib/autobackup.ts')
  expect(ab).not.toContain('getFullYear')
  expect(ab).not.toContain('getMonth')
  expect(ab).not.toContain('getDate')
  // importِ bot-menu به‌روز شد (گاردِ دقیقِ رشتهٔ import در تستِ دور ۷۰ هم به‌روز شد)
  expect(read('src/lib/bot-menu.ts')).toContain("import { tehranMidnight, tehranParts } from '@/lib/tz'")
})
