/**
 * دور ۶۷ — یکدست‌سازیِ dayKey در ai/memory + ai/core + yt-daily (مرجعِ واحدِ tz)
 *
 *  پس‌زمینه: سه نقطهٔ باقی‌مانده کلیدِ روز را خودشان می‌ساختند — lambdaِ en-CA در
 *  memory (streak دیاری)، دو فراخوانیِ قالبِ en-CA در core.stats7d (داشبوردِ AI)
 *  و تابعِ محلیِ formatToParts در yt-daily. حالا همه از tehranDayKeyِ src/lib/tz.ts
 *  می‌خوانند. yt-daily تنها نقطهٔ «ماندگار» است: پرچمِ CAS «ytDailyDayKey» و
 *  ردیف‌های YoutubeDailyLog (@@unique [dayKey, playlistId]) با قالبِ قدیمی ثبت
 *  شده‌اند — قفلِ ۱ هم‌ارزیِ بایتی را تضمین می‌کند تا هیچ مهاجرتِ داده لازم نباشد.
 *
 *  قفل‌ها:
 *   ۱) رفتاری: تابعِ محلیِ قدیمیِ yt-daily (کپیِ عینی — formatToParts با en-CAِ
 *      سالِ numeric و ماه/روزِ دو-رقمی) هم‌ارزِ بایت‌به‌بایتِ tehranDayKey است —
 *      جاروبِ ۶ روز × ۲۴ ساعت × ۴ دقیقه (مرزهای نیمه‌شبِ تهران = ۲۰:۳۰ UTC)
 *   ۲) رفتاری: toLocaleDateString با «en-CA» و تهران — الگویِ قدیمیِ memory/core —
 *      هم همان کلیدِ tehranDayKey را می‌سازد
 *   ۳) گاردِ منبع: هر سه فایل از tzِ واحد import می‌کنند و هیچ Literalِ
 *      «'en-CA'» و هیچ تعریفِ dayKey محلی در آن‌ها نیست — بازگشتِ باگ قرمز می‌شود
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { tehranDayKey } from '@/lib/tz'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

/** کپیِ عینیِ تابعِ حذف‌شدهٔ yt-daily — فقط برای اثباتِ هم‌ارزی (مرجعِ قدیمی) */
function legacyYtDateKey(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = parts.find((p) => p.type === 'year')?.value || '1970'
  const m = parts.find((p) => p.type === 'month')?.value || '01'
  const d = parts.find((p) => p.type === 'day')?.value || '01'
  return `${y}-${m}-${d}`
}

// ————— ۱) هم‌ارزیِ بایتی: کلیدِ قدیمیِ yt-daily در برابر tehranDayKey —————

test('round67: tehranDayKey هم‌ارزِ بایت‌به‌بایتِ کلیدِ قدیمیِ yt-daily (پرچمِ ytDailyDayKey و ردیف‌های YoutubeDailyLog معتبر می‌مانند)', () => {
  for (let day = 0; day < 6; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 16, 30, 44]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        expect(tehranDayKey(d)).toBe(legacyYtDateKey(d))
      }
    }
  }
})

// ————— ۲) هم‌ارزیِ الگویِ memory/core: toLocaleDateString با en-CA —————

test('round67: toLocaleDateString با «en-CA» و تهران — الگویِ قدیمیِ memory/core — همان کلیدِ tehranDayKey را می‌سازد', () => {
  for (let day = 0; day < 4; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 30]) {
        const d = new Date(Date.UTC(2026, 11, 20 + day, h, min, 21))
        expect(tehranDayKey(d)).toBe(d.toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' }))
      }
    }
  }
})

// ————— ۳) گاردهای منبع — بازگشتِ باگ قرمز می‌شود —————

test('round67: گاردِ منبع — memory/core/yt-daily از مرجعِ واحد می‌خوانند و هیچ کلیدِ روزِ محلیِ en-CA ندارند', () => {
  const mem = read('src/lib/ai/memory.ts')
  expect(mem).toContain("import { tehranDayKey } from '@/lib/tz'")
  expect(mem).not.toContain("'en-CA'")
  expect(mem).not.toContain('const dayKey')
  const core = read('src/lib/ai/core.ts')
  expect(core).toContain("import { tehranDayKey, tehranMidnight } from '../tz'")
  expect(core).not.toContain("'en-CA'")
  expect(core).not.toContain('toLocaleDateString')
  const yt = read('src/lib/yt-daily.ts')
  // دور ۷۰ — getTehranHour هم به importِ tz اضافه شد؛ نیتِ گارد (کلیدِ روز از مرجعِ واحد) همان است
  expect(yt).toContain("import { tehranDayKey, getTehranHour } from '@/lib/tz'")
  expect(yt).not.toContain("'en-CA'")
  expect(yt).not.toContain('tehranDateKey')
})
