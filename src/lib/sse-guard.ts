/**
 * دور ۵۰ — سقف اتصالِ هم‌زمانِ SSE در /api/realtime
 *
 * چرا: آن مسیر عمداً بی‌احراز هویت است (صفحات عمومی شاگرد/والد هم به آن گوش
 * می‌دهند) و هر اتصال تا ۱۰ دقیقه یک تایمرِ ۱.۵ثانیه‌ای + استریمِ باز نگه
 * می‌دارد. بدون سقف، یک اسکریپت با صدها اتصالِ نیمه‌باز تایمرها و حافظهٔ
 * پروسه را فرسایش می‌دهد و سینکِ لحظه‌ای برای همهٔ کاربران می‌میرد.
 *
 * طراحی: سهمیهٔ سخاوتمندانهٔ هر IP (کلاسِ پشتِ NATِ آموزشگاه واد نمی‌شود)
 * + سقف کلِ پروسه؛ آزادسازی با lease یک‌بارمصرف تا فراخوانِ دوباره
 * (abort و cancel و قاتلِ عمر که هر سه ممکن است صدا بزنند) شمارنده را
 * نپوساند. شمارنده درون-حافظه است — هر پروسهٔ در حال اجرا مستقل
 * اعمالش می‌کند که برای این اپ تک-پروسه‌ای کافی است.
 */

const MAX_TOTAL_STREAMS = 200
const MAX_PER_IP = 20
const RETRY_AFTER_SECONDS = 15

/** سقف‌ها پارامتر امنیتی‌اند — تست‌های دور ۵۰ همین مقادیر را قفل می‌کنند */
export const SSE_LIMITS = {
  MAX_TOTAL_STREAMS,
  MAX_PER_IP,
  RETRY_AFTER_SECONDS,
} as const

let total = 0
const perIp = new Map<string, number>()

export interface SseStreamLease {
  ok: boolean
  /** برای هدر Retry-After — فقط وقتی ok=false معنا دارد */
  retryAfterSeconds: number
  /** آزادکردن جای اتصال؛ فراخوانِ چندباره امن است (idempotent) */
  release: () => void
}

/**
 * گرفتن جای یک اتصال، پیش از ساخت استریم. اگر سقفِ کل یا سهمیهٔ IP پُر باشد
 * ok=false برمی‌گردد و مسیر باید ۴۲۹ با Retry-After بدهد؛ در غیر این صورت
 * release() باید در هر دو مسیرِ بسته‌شدن (cleanup روی abort/قاتل و cancel)
 * صدا زده شود.
 */
export function acquireSseStream(ip: string): SseStreamLease {
  const mine = perIp.get(ip) ?? 0
  if (total >= MAX_TOTAL_STREAMS || mine >= MAX_PER_IP) {
    return { ok: false, retryAfterSeconds: RETRY_AFTER_SECONDS, release: () => {} }
  }
  total += 1
  perIp.set(ip, mine + 1)
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    const n = perIp.get(ip)
    if (n === undefined) return
    if (n <= 1) perIp.delete(ip)
    else perIp.set(ip, n - 1)
    total = Math.max(0, total - 1)
  }
  return { ok: true, retryAfterSeconds: 0, release }
}

/** فقط برای تست و پایش — وضعیت شمارنده‌ها */
export function sseStreamStats(): { total: number; ips: number } {
  return { total, ips: perIp.size }
}

/** فقط برای تست */
export function resetSseStreamsForTest(): void {
  total = 0
  perIp.clear()
}
