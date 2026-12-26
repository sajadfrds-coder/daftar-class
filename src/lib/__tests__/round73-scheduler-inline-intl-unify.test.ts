/**
 * دور ۷۳ — یکدست‌سازیِ Intlهای درون‌خطیِ scheduler به مرجعِ tz
 *
 * پس‌زمینه: شش نقطهٔ scheduler هنوز Intlِ درون‌خطیِ تهران می‌ساختند (چهار گیتِ
 * ساعت در ۷۸۹/۹۷۶/۱۰۶۷ و پنجرهٔ ۱۷ در ۱۰۱۲، گیتِ شنبه در ۹۷۴، نمایشِ faTime در
 * ۸۶۴ و قطعهٔ formatToParts + setMinutes در ۱۰۱۲-۱۰۲۲). از قبل درست کار می‌کردند
 * (صریحِ تهران، مستقل از env) — این دور صرفاً همه را به مرجعِ واحدِ tz یکدست
 * می‌کند تا منطقِ «ساعتِ دیوار» فقط یک‌جا زندگی کند؛ به‌جز یک بهبودِ واقعی:
 *  ۱) نمایشِ نیمه‌شب: faTime قدیمی در ICUهایی که hour12:false را سیکلِ h24
 *     می‌گیرند ساعتِ صفر را «۲۴:xx» چاپ می‌کند (نکتهٔ ثبت‌شدهٔ سندِ دور ۷۱؛
 *     در JSC/bun فعلی هر دو «۰۰:xx» می‌دهند). نسخهٔ تازه با tehranParts
 *     در هر runtime «۰۰:xx» می‌دهد — ضربهٔ بیمه‌ای مستند.
 *  ۲) dayStart یادآورِ متنِ روزانه: کسرِ دستی + صفرکردنِ دقیقهٔ محلیِ پروسه در
 *     UTC ۳۰ دقیقه عقب می‌افتاد (setMinutes روی دیوارِ UTC صفر می‌شد)؛ حالا
 *     tehranMidnight در هر محیطی نیمه‌شبِ دقیقِ تهران است.
 *
 * قفل‌ها:
 *  ۱) رفتاری: faTime جدید هم‌ارزِ Intlِ قدیمی است؛ در نیمه‌شب همیشه «۰۰:xx»
 *     می‌دهد حتی جایی که Intlِ h24 قدیمی «۲۴:xx» می‌داد (قفلِ portable)
 *  ۲) رفتاری: تصمیمِ هر چهار گیتِ ساعت (۸-۱۰، ۸-۱۱، ۱۷-۲۰، ==۱۷) بینِ
 *     Intlِ خامِ قدیمی و getTehranHour یکسان است — جاروب با پوششِ نیمه‌شب
 *  ۳) رفتاری: گیتِ شنبه — tehranParts.weekday===6 دقیقاً هم‌زمان با
 *     Intl «Sat» فعال می‌شود (۷ روز × ۵ ساعت × ۳ دقیقه)
 *  ۴) رفتاری: dayStart = tehranMidnight — هم‌ارزِ مسیرِ قدیمی (بازسازیِ
 *     TZ-مستقل) و نیمه‌شبِ دقیقِ روزِ دیوار؛ dayStamp هم‌ارز
 *  ۵) گاردِ منبع: scheduler دیگر هیچ Intl.DateTimeFormat ندارد؛ الگوهای
 *     جدید حاضرند و setMinutesِ محلی حذف شده
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { getTehranHour, tehranMidnight, tehranParts } from '@/lib/tz'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

const pad = (n: number): string => String(n).padStart(2, '0')

// ————— شاهدانِ مستقلِ «نسخهٔ قدیمی» — همه با Intlِ صریح، مستقل از env —————

/** ساعتِ خامِ h24 قدیمی — بدونِ باقیمانده‌گیری (همان چیزی که Number(...) می‌گرفت) */
function legacyRawHour(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(d))
}

/** نمایشِ hh:mm قدیمیِ faTime — سیکلِ h24، نیمه‌شب = ۲۴ در برخی ICUها */
function legacyFaTime(d: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

/** روزِ هفتهٔ نامیِ قدیمی — مسیرِ مستقل از weekdayِ tehranParts */
function legacyWeekdayName(d: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', weekday: 'short' }).format(d)
}

/** اجزای دیوارِ تهران — مسیرِ مستقل از tehranParts (فرمتِ خودش) */
function legacyStamp(d: Date): { y: number; m: number; d: number; h: number; min: number } {
  const map: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d)) map[p.type] = p.value
  return { y: Number(map.year), m: Number(map.month), d: Number(map.day), h: Number(map.hour === '24' ? '0' : map.hour), min: Number(map.minute) }
}

/** نیمه‌شبِ تهرانِ روزِ (y, m, day) — شاهدِ دو-گذره، مستقل از tehranMidnight/tehranInstant */
function legacyMidnight(y: number, m: number, day: number): Date {
  const wall = Date.UTC(y, m - 1, day, 0, 0, 0)
  const s1 = legacyStamp(new Date(wall))
  const offset = Date.UTC(s1.y, s1.m - 1, s1.d, s1.h, s1.min, 0) - Math.floor(new Date(wall).getTime() / 1000) * 1000
  let t = wall - offset
  const s2 = legacyStamp(new Date(t))
  const delta = wall - Date.UTC(s2.y, s2.m - 1, s2.d, s2.h, s2.min, 0)
  if (delta !== 0) t += delta
  return new Date(t)
}

// ————— ۱) faTime — هم‌ارزی کامل به‌جز نیمه‌شب که ضربهٔ بیمه‌ای گرفت —————

test('round73: faTime جدید هم‌ارزِ Intlِ قدیمی است؛ نیمه‌شب همیشه «۰۰:xx» (ضربهٔ بیمه‌ای portable در برابرِ سیکلِ h24)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const p = tehranParts(d)
        const neu = `${pad(p.h)}:${pad(p.min)}`
        const old = legacyFaTime(d)
        if (p.h === 0) {
          // نمایشِ تازه در هر runtime «۰۰:xx» است — حتی جایی که Intlِ قدیمی «۲۴:xx» می‌داد
          expect(neu).toBe(`00:${pad(p.min)}`)
          expect(neu).not.toBe(`24:${pad(p.min)}`)
          // قدیمی یا «۰۰:xx» بود (JSC/bun) یا «۲۴:xx» (ICUهای h24) — هر دو از ساعتِ دیوار خبر می‌دادند
          expect([`00:${pad(p.min)}`, `24:${pad(p.min)}`]).toContain(old)
        } else {
          expect(neu).toBe(old) // بایت‌به‌بایت مثل قبل
        }
      }
    }
  }
})

// ————— ۲) گیت‌های ساعت — تصمیمِ پنجره‌ها یکسان، با پوششِ نیمه‌شب —————

test('round73: تصمیمِ چهار گیتِ ساعت بینِ Intlِ خامِ قدیمی و getTehranHour یکسان است (جاروب با نیمه‌شب)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const raw = legacyRawHour(d)
        const neu = getTehranHour(d)
        // بیرون از نیمه‌شب سخت‌گیرانه؛ در نیمه‌شب قدیمی ۲۴ می‌داد و جدید ۰
        if (neu !== 0) expect(neu).toBe(raw)
        // تصمیمِ هر چهار پنجرهٔ واقعی در scheduler:
        expect(raw < 8 || raw > 10).toBe(neu < 8 || neu > 10) // بروفینگ صبح ۸-۱۰
        expect(raw < 8 || raw > 11).toBe(neu < 8 || neu > 11) // هضمِ هفتگی ۸-۱۱
        expect(raw < 17 || raw > 20).toBe(neu < 17 || neu > 20) // کوئیز ۱۷-۲۰
        expect(raw % 24 !== 17).toBe(neu !== 17) // یادآورِ متن ==۱۷ (قدیمی خودش %۲۴ داشت)
      }
    }
  }
})

// ————— ۳) گیتِ شنبه — دو مسیرِ مستقل هم‌زمان —————

test('round73: گیتِ شنبه — tehranParts.weekday===6 دقیقاً هم‌زمانِ Intl «Sat» (۷روز×۵ساعت×۳دقیقه)', () => {
  for (let day = 0; day < 7; day++) {
    for (const h of [0, 3, 12, 20, 23]) {
      for (const min of [0, 29, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21)) // ۲۰–۲۶ دسامبر: همهٔ روزهای هفته
        const isSatNew = tehranParts(d).weekday === 6
        expect(isSatNew).toBe(legacyWeekdayName(d) === 'Sat')
      }
    }
  }
})

// ————— ۴) dayStart — هم‌ارزیِ مسیرِ قدیمی + نیمه‌شبِ دقیق + dayStamp —————

test('round73: dayStart = tehranMidnight — هم‌ارزِ کسرِ دستیِ قدیمی (در TZ=تهران) و نیمه‌شبِ دقیقِ روزِ دیوار', () => {
  for (let day = 0; day < 6; day++) {
    for (const h of [0, 3, 12, 17, 20, 23]) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const s = legacyStamp(d)
        const neu = tehranMidnight(d)
        // نیمه‌شبِ دقیقِ روزِ دیوار از مسیرِ مستقل
        expect(neu.getTime()).toBe(legacyMidnight(s.y, s.m, s.d).getTime())
        // مسیرِ قدیمی در تولید: کسرِ ساعت/دقیقه + صفرکردنِ اجزای محلی — همان نیمه‌شب
        const legacySub = new Date(d.getTime() - (s.h * 3600 + s.min * 60) * 1000)
        const ls = legacyStamp(legacySub)
        expect(`${pad(ls.h)}:${pad(ls.min)}`).toBe('00:00')
        // مُهرِ روزِ هم‌ارز → مُهرِ ثبت‌شدهٔ قدیمی معتبر می‌ماند
        expect(Math.floor(neu.getTime() / 86400_000)).toBe(Math.floor(legacyMidnight(s.y, s.m, s.d).getTime() / 86400_000))
      }
    }
  }
})

// ————— ۵) گاردِ منبع — یکدست‌سازیِ کامل —————

test('round73: گاردِ منبع — scheduler هیچ Intl.DateTimeFormat ندارد و الگوهای تازه حاضرند', () => {
  const src = read('src/lib/scheduler.ts')
  expect(src).not.toContain('Intl.DateTimeFormat')
  expect(src).toContain('const hour = getTehranHour(now)')
  expect(src).toContain('const hour = getTehranHour(new Date())')
  expect(src).toContain('tehranParts(now).weekday !== 6')
  expect(src).toContain('const dayStart = tehranMidnight(now)')
  expect(src).toContain("String(p.h).padStart(2, '0')")
  expect(src).not.toContain('setMinutes(0, 0, 0)')
  // گاردهای قدیمی زنده‌اند — دور ۷۵: tehranInstant به همان importِ واحد اضافه شد (جاروبِ setHours)؛ نیتِ گارد همان است
  expect(src).toContain("import { tehranInstant, tehranMidnight, tehranDayKey, tehranParts, getTehranHour } from '@/lib/tz'")
})
