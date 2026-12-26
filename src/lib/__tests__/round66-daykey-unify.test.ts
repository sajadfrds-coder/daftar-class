/**
 * دور ۶۶ — یکدست‌سازیِ dayKey در advanced-reminders + حذفِ وابستگیِ مردهٔ extractJson در scheduler
 *
 *  پس‌زمینه: کلیدِ ضدتکرارِ Streak Protection با «setHours(0,0,0,0) + en-CA تهران»
 *  ساخته می‌شد — همان الگوی ناپایداری که دور ۶۱/۶۲ در بروفینگ صبح بست: کلید
 *  وابسته به TZِ پروسه است و «نیمه‌شبِ محلی»، نه نیمه‌شبِ تهران. حالا از
 *  tehranDayKeyِ مرجعِ واحد (src/lib/tz.ts) می‌آید.
 *
 *  قفل‌ها:
 *   ۱) رفتاری: tehranDayKey هم‌ارزِ بایت‌به‌بایتِ قالبِ پیش‌فرضِ en-CA تهران است —
 *      کلیدهای «streakProt:YYYY-MM-DD» که با قالبِ قدیمی ثبت شده‌اند معتبر
 *      می‌مانند (جاروبِ ۴ روز × ۲۴ ساعت × ۴ دقیقه — مرزهای نیمه‌شبِ تهران +
 *      پنجرهٔ مؤثرِ ۱۸–۲۱)
 *   ۲) رفتاری: ترکیبِ «نیمه‌شبِ تهرانِ مرجعِ واحد + en-CA» هم همان کلیدِ
 *      tehranDayKey را می‌سازد — منطقِ قدیم روی فرایندِ تهران‌محور عیناً بازتولید می‌شود
 *   ۳) گاردِ منبع: advanced-reminders از مرجعِ واحدِ tz می‌خواند و en-CA ندارد؛
 *      scheduler دیگر extractJsonِ مرده را destructure یا void نمی‌کند
 *      (کاربرانِ واقعیِ extractJson در ai/providers و ai/generators دست‌نخورده)
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { tehranMidnight, tehranDayKey } from '@/lib/tz'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————— ۱) هم‌ارزیِ بایتی: قالبِ پیش‌فرضِ en-CA در برابر tehranDayKey —————

test('round66: tehranDayKey هم‌ارزِ بایت‌به‌بایتِ قالبِ پیش‌فرضِ en-CA تهران (پرچم‌های streakProt قدیمی معتبر می‌مانند)', () => {
  const legacyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' })
  for (let day = 0; day < 4; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        expect(tehranDayKey(d)).toBe(legacyFmt.format(d))
      }
    }
  }
})

// ————— ۲) بازتولیدِ منطقِ قدیم با مرجعِ واحد —————

test('round66: منطقِ قدیمیِ streakProt (نیمه‌شبِ تهران + en-CA) همان کلیدِ tehranDayKey را می‌سازد', () => {
  const legacyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' })
  for (let day = 0; day < 4; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 30]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        const legacyKey = `streakProt:${legacyFmt.format(tehranMidnight(d))}`
        expect(legacyKey).toBe(`streakProt:${tehranDayKey(d)}`)
      }
    }
  }
})

// ————— ۳) گاردهای منبع — بازگشتِ باگ قرمز می‌شود —————

test('round66: گاردِ منبع — advanced-reminders از مرجعِ واحد می‌خواند و en-CA ندارد؛ scheduler بدون extractJsonِ مرده', () => {
  const adv = read('src/lib/advanced-reminders.ts')
  // دور ۷۵ — tehranInstant/tehranParts به همان importِ مرجعِ واحد اضافه شد (جاروبِ setHours)؛ نیتِ گارد همان است
  expect(adv).toContain("import { tehranDayKey, tehranInstant, tehranParts } from '@/lib/tz'")
  expect(adv).toContain('`streakProt:${tehranDayKey(today)}`')
  expect(adv).not.toContain('en-CA')
  const sched = read('src/lib/scheduler.ts')
  expect(sched).not.toContain('extractJson')
})
