/**
 * ابزار زمان «تهران‌محور» — مرجع واحد برای همهٔ محاسبات روز/ساعتِ اپ.
 *
 * پس‌زمینه (مرحلهٔ ۱ نقشهٔ ممیزی — P0): سرور UTC اجرا می‌شد ولی اپ تهران‌محور است؛
 * نیمی از سیستم با ساعت محلیِ پروسه (`getHours`/`setHours`) و نیم دیگر با Intl تهران
 * حساب می‌کرد → همهٔ ساعت‌ها ۳:۳۰ جابجا بود و در بازهٔ ۰۰:۰۰–۰۳:۳۰ تهران تاریخِ
 * یک روز می‌پرید. از این پس هر محاسبهٔ روز/ساعت باید از همین فایل استفاده کند.
 *
 * نکته: ایران از ۱۴۰۱ ساعت تابستانی ندارد؛ آفست فعلی +۳:۳۰ ثابت است، ولی
 * استخراج اجزاء و آفست با Intl انجام می‌شود تا در صورت تغییر قانونی آینده
 * (بازگشت DST) کد دست‌نخورده درست بماند. TZ=Asia/Tehran هم در اسکریپت‌های
 * dev/start ست می‌شود — این ماژول مستقل از env کار می‌کند (بستی دوم).
 */

export const TEHRAN_TZ = 'Asia/Tehran'

export interface TzParts {
  /** سال میلادی */
  y: number
  /** ماه ۱–۱۲ */
  m: number
  /** روز ۱–۳۱ */
  d: number
  /** ساعت ۰–۲۳ */
  h: number
  min: number
  sec: number
  /** ۰=یکشنبه … ۶=شنبه — هم‌اندیس با Date.prototype.getDay */
  weekday: number
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TEHRAN_TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
})

// دور ۷۰ — کشِ فرمتِ ساعت؛ همان گزینه‌های نسخهٔ محلیِ قدیمیِ yt-daily (خروجی یکسان)
const hourFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TEHRAN_TZ,
  hour: '2-digit',
  hour12: false,
})

/** اجزای تقویمِ «دیوارِ» تهران برای یک لحظه — جانشین امنِ getHours/getDate/… */
export function tehranParts(date: Date): TzParts {
  const map: Record<string, string> = {}
  for (const p of partsFmt.formatToParts(date)) map[p.type] = p.value
  const h = Number(map.hour === '24' ? '0' : map.hour)
  return {
    y: Number(map.year),
    m: Number(map.month),
    d: Number(map.day),
    h,
    min: Number(map.minute),
    sec: Number(map.second),
    weekday: WEEKDAY_INDEX[map.weekday ?? ''] ?? date.getUTCDay(),
  }
}

/** آفست تهران (+۳:۳۰) بر حسب ms در لحظهٔ داده‌شده */
export function tehranOffsetMs(at: Date = new Date()): number {
  const p = tehranParts(at)
  const asUTC = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.sec)
  return asUTC - Math.floor(at.getTime() / 1000) * 1000
}

/**
 * ساخت لحظهٔ واقعی از اجزای تقویمِ تهران.
 * جانشین امنِ `new Date(y, m-1, d, h, min)` و `date.setHours(h, min)` —
 * «۱۷:۰۰ تهران» دقیقاً ۱۷:۰۰ تهران ذخیره می‌شود، نه ۱۷:۰۰ سرور UTC.
 * الگوی دو-گذره: با آفست ثابت حدس می‌زنیم، بعد با Intl خوداصلاح می‌کنیم
 * (برای روزهای مرزی DST در آینده هم درست است).
 */
export function tehranInstant(y: number, m: number, d: number, h = 0, min = 0, sec = 0): Date {
  // Date.UTC با مقادیر خارج از بازه (مثلاً d منفی یا بزرگ) خودش نرمال می‌کند
  const targetUTC = Date.UTC(y, m - 1, d, h, min, sec)
  let guess = new Date(targetUTC - tehranOffsetMs(new Date(targetUTC)))
  const p = tehranParts(guess)
  const delta = targetUTC - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.sec)
  if (delta !== 0) guess = new Date(guess.getTime() + delta)
  return guess
}

/** نیمه‌شبِ تهرانِ روزِ حاوی `now` — شروع دقیق «امروز» برای سهمیه‌ها و آمار */
export function tehranMidnight(now: Date = new Date()): Date {
  const p = tehranParts(now)
  const elapsedMs = ((p.h * 60 + p.min) * 60 + p.sec) * 1000 + now.getMilliseconds()
  return new Date(now.getTime() - elapsedMs)
}

/** کلیدِ یکتای روزِ تهرانِ یک لحظه — «YYYY-MM-DD» میلادی؛ برای گروه‌بندی روزانه */
export function tehranDayKey(date: Date): string {
  const p = tehranParts(date)
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** ساعتِ دیوارِ تهران (۰–۲۳) — دور ۷۰ از yt-daily بالا آمد؛ فرمولِ دقیقاً همان نسخه (قفلِ هم‌ارزی در تستِ دور ۷۰) */
export function getTehranHour(now: Date = new Date()): number {
  return Number(hourFmt.format(now)) % 24
}

/**
 * ساعاتِ کاندیدِ پیشنهادِ زمانِ جلسه/جبرانی — دیوارِ تهران؛ مرجعِ واحد (دور ۷۶).
 * پیش‌تر همین آرایه در schedule-conflicts و advanced-reminders تکرار می‌شد و
 * کامنت‌های «ساعات ۹ تا ۲۱/۲۰» با آن نمی‌خواندند؛ حالا فقط همین‌جا تعریف می‌شود.
 */
export const SESSION_WALL_HOUR_CANDIDATES: readonly number[] = [9, 11, 14, 16, 18, 20]

/**
 * کاندیدهای ساعتِ دیوارِ تهران برای روزِ حاویِ `day` — فقطِ آنهایی که هنوز
 * از `now` نگذسته‌اند، مرتبِ صعودی، دقیقه/ثانیه صفر. جایگزینِ الگوی تکراریِ
 * `hours=[…] + tehranParts + tehranInstant` در دو فایلِ پیشنهادِ زمان (دور ۷۶).
 * نیمسازِ مرز: کاندیدی که دقیقاً برابرِ `now` است می‌ماند (همان `if (c < now) continue` قدیمی).
 */
export function tehranWallHourCandidates(day: Date, now: Date = new Date()): Date[] {
  const dp = tehranParts(day)
  const out: Date[] = []
  for (const hour of SESSION_WALL_HOUR_CANDIDATES) {
    const candidate = tehranInstant(dp.y, dp.m, dp.d, hour, 0, 0)
    if (candidate.getTime() >= now.getTime()) out.push(candidate)
  }
  return out
}
