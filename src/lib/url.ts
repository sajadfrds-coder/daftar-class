/**
 * ابزارهای مشترک تشخیص آدرس عمومی/داخلی — قابل استفاده در سرور و کلاینت
 * (بدون وابستگی به کد سرور تا بتوان در کامپوننت‌ها هم import کرد)
 *
 * دور ۶۱ (فاز ۴) — پنج regexِ داغ به دامنهٔ ماژول رفتند؛ تا این دور با هر
 * فراخوانِ isInternalUrl از نو کامپایل می‌شدند (فقط تخصیص، بدون تغییرِ رفتار).
 */

/** حذف اسلش انتهایی و فاصله‌های اضافه */
export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/** آیا آدرس یک http/https معتبر است؟ */
export function isValidHttpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

const RE_PRIVATE_10 = /^10\./
const RE_PRIVATE_192 = /^192\.168\./
const RE_PRIVATE_172 = /^172\.(1[6-9]|2\d|3[01])\./
const RE_CGNAT = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./

/**
 * آدرس‌هایی که فقط داخل شبکهٔ سرور باز می‌شوند و روی گوشی شاگرد کار نمی‌کنند:
 * آدرس‌های داخلی VPC (مثل ...-vpc.fcapp.run)، localhost، IPهای خصوصی و CGNAT
 */
export function isInternalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    // دور ۶۱ — hostnameِ IPv6 در WHATWG با براکت برمی‌گردد ('[::1]')؛ بدون این
    // لوکال‌هاستِ IPv6 «عمومی» حساب می‌شد و به لینکِ شاگرد راه می‌یافت
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local')
    )
      return true
    if (host.includes('-vpc.') || host.endsWith('.aliyuncs.com') || host.endsWith('.internal'))
      return true
    // شبکه‌های خصوصی: 10.x ،192.168.x ،172.16-31.x
    if (RE_PRIVATE_10.test(host)) return true
    if (RE_PRIVATE_192.test(host)) return true
    if (RE_PRIVATE_172.test(host)) return true
    // محدودهٔ CGNAT: 100.64.x تا 100.127.x
    if (RE_CGNAT.test(host)) return true
    return false
  } catch {
    return true
  }
}

/** مبدأ (origin) درخواست ورودی — با احترام به هدرهای پروکسی */
export function getRequestOrigin(req: Request): string {
  const h = req.headers
  const host = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000'
  const isLocal = host.includes('localhost') || host.includes('127.0.0.1')
  let proto = h.get('x-forwarded-proto') || (isLocal ? 'http' : 'https')
  // لینک‌های ایمیل همیشه امن (https) باشند تا مرورگرها و جیمیل سدش نکنند
  if (proto === 'http' && !isLocal) proto = 'https'
  return `${proto}://${host}`
}
