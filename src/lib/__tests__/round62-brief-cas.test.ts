/**
 * دور ۶۲ — قفل‌های رفتاریِ بستنِ CAS بروفینگ صبح + پاک‌سازی‌ها
 *
 * باگِ این دور: دو تولیدکنندهٔ خلاصهٔ صبح (dailyMorningBrief در scheduler.ts و
 * sendMorningBrief در smart-reminders.ts) روی یک پرچمِ مشترکِ «morningBriefDay»
 * ادعا می‌کنند؛ ادعای اتمیک (claimSettingFlag) فقط وقتی جلوی دومی را می‌گیرد
 * که «مقدارِ» ادعا بایت‌به‌بایت یکسان باشد. اما مقدارِ scheduler ناپایدار بود
 * (brief-<ms> — با ثانیه/میلی‌ثانیهٔ «الان» داخلش، از یک tehranMidnightِ محلیِ
 * تکراری که فقط ساعت و دقیقه کم می‌کرد). نتیجه:
 *  ۱) هر تیکِ ۳۰ دقیقه‌ای در پنجرهٔ ۸–۱۰ صبح دوباره برنده می‌شد → تا ~۶ بروفینگ
 *     تکراری برای استاد (همان حادثه‌ای که ادعای اتمیکِ دور ۱۳ قرار بود ببندد)
 *  ۲) ادعای مقدارِ پایدارِ sendMorningBrief هر بار ورق می‌خورد → دو خلاصهٔ
 *     متفاوتِ صبح، هر روز
 *  ۳) ادعای تکرارِ هفتگی هم با مُهرِ at: Date.now() ناپایدار بود → «تک‌بارمصرف»
 *     فقط روی کاغذ بود و زیرِ مسابقهٔ دو نمونه، تکلیفِ هفته دوبل
 *  ۴) ریشهٔ چهارم (سنگین‌ترین): مسیرِ درجِ claim باگ داشت — claimSettingFlag
 *     «json»ی ازپیش‌ساخته را به insertSettingIgnore می‌داد و آن هم یک
 *     JSON.stringify دیگر می‌زد: ردیفِ تازهِ هر پرچم دونقص ذخیره می‌شد و
 *     ادعای دومِ همان مقدار (تیکِ بعدی!) CAS را ورق می‌زد → تکرارِ دوبلِ
 *     هر پرچمِ تازه در همان روز (یادآور/بروفینگ/claim بذر) — دقیقاً همان
 *     اسپمی که سال‌ها دورهاش را می‌جنگیدند؛ حتی گاردِ ۱۰ثانیه‌ای بوتِ بعدی
 *     (claimSeed در teachers.ts) با NaN شدنِ timestamp از کار افتاده بود
 *
 * این فایل قفل می‌کند:
 *  ۱) مرجعِ واحدِ tz: tehranMidnight دقیقاً نیمه‌شب است (۰۰:۰۰:۰۰.۰۰۰ تهران)
 *  ۲) tehranDayKey درونِ روز پایدار است و فقط در نیمه‌شبِ واقعی می‌پرد (پایهٔ CAS)
 *  ۳) tehranDayKey هم‌ارزِ بایت‌به‌بایتِ قالبِ en-CA قدیمی است (سازگاریِ پرچم)
 *  ۴) خودِ CAS: مقدارِ پایدار دومی را رد می‌کند، مقدارِ تازه را می‌پذیرد —
 *     و مستند می‌کند چرا مقدارِ ناپایدار ممنوع است
 *  ۵) گاردهای منبع (به سبکِ دور ۵۴): بازگشتِ مُهرِ ناپایدار، tehranMidnightِ
 *     محلی، N+1 چک‌لیست‌ها، شمارندهٔ مردهٔ درایو و درجِ دونقصِ claim هرگز
 *     قرمز نشوند
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { tehranMidnight, tehranDayKey, tehranParts } from '@/lib/tz'
import { claimSettingFlag } from '@/lib/settings'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————— ۱) مرجعِ واحد: نیمه‌شبِ دقیق —————

test('round62: tehranMidnight — صفرِ مطلق: ساعت/دقیقه/ثانیه/میلی‌ثانیه (کپیِ محلیِ قدیمی ثانیه را نگه می‌داشت)', () => {
  const samples = [
    new Date('2026-12-21T04:17:33.917Z'), // ۰۷:۴۷:۳۳.۹۱۷ تهران
    new Date('2026-12-21T20:29:59.999Z'), // ۲۳:۵۹:۵۹.۹۹۹ تهران — مرزِ پرش
    new Date('2026-06-14T23:00:15.007Z'), // ۰۲:۳۰:۱۵.۰۰۷ تهران — پنجرهٔ ۰۰–۰۳:۳۰ UTC
    new Date('2028-02-29T12:00:00.500Z'), // ۲۹ فوریهٔ کبیسهٔ میلادی
  ]
  for (const now of samples) {
    const mid = tehranMidnight(now)
    const p = tehranParts(mid)
    expect([p.h, p.min, p.sec]).toEqual([0, 0, 0])
    // نیمه‌شبِ واقعی — نه «ساعتِ صفرِ همان لحظه» که کپیِ محلیِ حذف‌شده می‌ساخت
    expect(mid.getMilliseconds()).toBe(0)
    expect(mid.getTime()).toBeLessThanOrEqual(now.getTime())
    expect(now.getTime() - mid.getTime()).toBeLessThan(24 * 3600_000)
  }
})

// ————— ۲) پایداریِ درونِ روز — پایهٔ ضد-تکرارِ CAS —————

test('round62: tehranDayKey — کلیدِ یکسان برای کلِ روزِ تهران؛ پرش فقط در نیمه‌شبِ واقعی', () => {
  const a = new Date('2026-12-21T20:29:59.999Z') // ۲۳:۵۹:۵۹.۹۹۹ تهران
  const early = new Date('2026-12-21T02:31:00.001Z') // ۰۶:۰۱:۰۰.۰۰۱ تهرانِ همان روز
  const b = new Date('2026-12-21T20:31:00.100Z') // ۰۰:۰۱:۰۰.۱۰۰ تهرانِ روزِ بعد
  // کلِ روزِ تهران یک کلید → دو تیکِ زمان‌بند در یک روز همان مقدار را ادعا می‌کنند
  expect(tehranDayKey(a)).toBe(tehranDayKey(early))
  expect(tehranDayKey(a)).toBe('2026-12-21')
  // یک ثانیه بعد از نیمه‌شب → کلیدِ فردا
  expect(tehranDayKey(b)).toBe('2026-12-22')
  expect(tehranDayKey(a)).not.toBe(tehranDayKey(b))
})

// ————— ۳) سازگاریِ قالب با پرچمِ ذخیره‌شدهٔ قبلی —————

test('round62: tehranDayKey — هم‌ارزِ بایت‌به‌بایتِ قالبِ en-CA قدیمی (پرچم‌های قبلی معتبر می‌مانند)', () => {
  const samples = [
    new Date('2026-12-21T04:17:33.917Z'),
    new Date('2026-01-01T00:00:00.000Z'), // ۰۳:۳۰ تهرانِ اولِ سال
    new Date('2026-12-31T20:29:59.999Z'), // آخرین لحظهٔ سال
    new Date('2026-09-15T15:30:00.000Z'),
  ]
  const legacy = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  for (const d of samples) expect(tehranDayKey(d)).toBe(legacy(d))
  expect(tehranDayKey(samples[0])).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

// ————— ۴) خودِ CAS — قلبِ ضد-تکرار —————

test('round62: claimSettingFlag — مقدارِ پایدار دومی را رد می‌کند؛ مقدارِ تازه را می‌پذیرد (چرخهٔ روز/هفته)', async () => {
  const key = `r62-cas-${Date.now()}`
  expect(await claimSettingFlag(key, '2026-12-21')).toBe(true) // اولی برنده
  expect(await claimSettingFlag(key, '2026-12-21')).toBe(false) // همان مقدار → همان دوره → رد
  expect(await claimSettingFlag(key, '2026-12-22')).toBe(true) // دورهٔ تازه → می‌پذیرد
  expect(await claimSettingFlag(key, '2026-12-22')).toBe(false)
})

test('round62: claimSettingFlag — مقدارِ ناپایدار (مُهرِ ms) هر بار برنده می‌شود — مستندِ نقصِ الگوی قدیمی', async () => {
  const key = `r62-unstable-${Date.now()}`
  expect(await claimSettingFlag(key, `brief-${Date.now()}`)).toBe(true)
  await new Promise((r) => setTimeout(r, 5))
  // CAS با مقدارِ متفاوت ورق می‌خورد — همین ویژگی است که مُهرِ ناپایدارِ
  // بروفینگ/تکرارِ هفتگی را ممنوع می‌کند: «تک‌بارمصرف» فقط با مقدارِ پایدار است
  expect(await claimSettingFlag(key, `brief-${Date.now()}`)).toBe(true)
})

// ————— ۵) گاردهای منبع — بازگشتِ باگ را قرمز می‌کنند (به سبکِ دور ۵۴) —————

test('round62: scheduler — ادعای بروفینگ با tehranDayKey پایدار (نه مُهرِ ناپایدارِ ms و نه tehranMidnight محلی)', () => {
  const src = read('src/lib/scheduler.ts')
  // دور ۷۰ — دو نمادِ تازه (tehranParts/getTehranHour) به importِ مرجعِ واحدِ tz اضافه شد؛ نیتِ گارد همان است
  // دور ۷۵ — tehranInstant هم به همان importِ واحد آمد (جاروبِ setHours)؛ نیتِ گارد همان است
  expect(src).toContain("import { tehranInstant, tehranMidnight, tehranDayKey, tehranParts, getTehranHour } from '@/lib/tz'")
  expect(src).toContain('const dayKey = tehranDayKey(now)')
  expect(src).toContain("claimSettingFlag('morningBriefDay', dayKey)")
  expect(src).not.toContain('`brief-${midnight.getTime()}`')
  expect(src).not.toContain('function tehranMidnight') // کپیِ محلیِ تکراری ممنوع
})

test('round62: scheduler — ادعای تکرارِ هفتگی با مقدارِ پایدارِ وقوع (تک‌بارمصرفِ واقعی)', () => {
  const src = read('src/lib/scheduler.ts')
  expect(src).toContain(
    'claimSettingFlag(`recurring:${master.id}:${formatJalali(occurrence)}`, formatJalali(occurrence))'
  )
  expect(src).not.toContain('{ at: Date.now() }')
})

test('round62: settings — درجِ claim با مقدارِ خام (یک stringify)؛ پاس‌دادنِ jsonِ ازپیش‌ساخته = ردیفِ دونقص و تکرارِ دوبل', () => {
  const src = read('src/lib/settings.ts')
  expect(src).toContain('await insertSettingIgnore(key, value)')
  expect(src).not.toContain('await insertSettingIgnore(key, json)')
})

test('round62: smart-reminders — خلاصهٔ صبح از همان tehranDayKey مشترک ادعا می‌کند (یک مقدار، یک روز، حداکثر یک پیام)', () => {
  const src = read('src/lib/smart-reminders.ts')
  expect(src).toContain('const dayKey = tehranDayKey(new Date())')
  expect(src).toContain("claimSettingFlag('morningBriefDay', dayKey)")
  expect(src).not.toContain("new Intl.DateTimeFormat('en-CA'")
})

test('round62: storage — خروجیِ مردهٔ driveFileCount (دو کوئریِ مرده + void-silencer) برنگردد', () => {
  const src = read('src/lib/storage.ts')
  expect(src).not.toContain('driveFileCount')
})

test('round62: scheduler — چک‌لیست‌ها دسته‌ای خوانده می‌شوند (N+1 بسته؛ findFirstِ هرجلسه ممنوع)', () => {
  const src = read('src/lib/scheduler.ts')
  expect(src).toContain("kind: 'pre_check', sessionId: { in:")
  expect(src).toContain("kind: 'post_check', sessionId: { in:")
  expect(src).not.toContain('teacherTodo.findFirst')
})
