/**
 * مرحلهٔ ۱ (توسعه/امنیت) — محدودکنندهٔ نرخ درون-حافظه برای مسیرهای عمومیِ توکن‌دار.
 *
 * چرا: مسیرهایی مثل «پیام والدین» یا «اعلام پرداخت» با توکن معتبر می‌توانند
 * بی‌نهایت بار فراخوانی شوند و اعلان تلگرام استاد را غرق کنند (اسپم).
 *
 * طراحی: همان الگوی دروازهٔ ورود (auth/route.ts) — Map کوچک + پنجرهٔ زمانی؛
 * با عبور از سقف، پنجره تازه نمی‌شود تا حملهٔ «هر بار یک تلاش» بی‌اثر بماند.
 * سقف اندازهٔ Map هم برای جلوگیری از نشت حافظه پاک‌سازی می‌شود.
 */

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 5000

function gc(): void {
  const now = Date.now()
  for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k)
  if (buckets.size > MAX_BUCKETS) buckets.clear()
}

/**
 * آیا این کلید (توکن/آی‌پی) اجازهٔ یک فراخوانی دیگر دارد؟
 * true → اجازه هست؛ false → سقف پر شده تا resetAt.
 */
export function allowRate(key: string, limit: number, windowMs: number): boolean {
  if (!key) return true // بی‌کلید = بی‌سهم؛ گاردهای بعدی خودش رد می‌کنند
  const now = Date.now()
  const rec = buckets.get(key)
  if (!rec || rec.resetAt <= now) {
    // پنجرهٔ تازه فقط وقتی باز می‌شود که پنجرهٔ قبلی واقعاً تمام شده باشد
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    if (buckets.size > MAX_BUCKETS) gc()
    return true
  }
  if (rec.count >= limit) return false
  rec.count += 1
  return true
}

/** زمان باقی‌ماندهٔ پنجرهٔ مسدود (ثانیه) — برای هدر Retry-After */
export function retryAfterSeconds(key: string): number {
  const rec = buckets.get(key)
  if (!rec) return 0
  return Math.max(1, Math.ceil((rec.resetAt - Date.now()) / 1000))
}
