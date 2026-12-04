/**
 * ابزارهای مشترک تشخیص آدرس عمومی/داخلی — قابل استفاده در سرور و کلاینت
 * (بدون وابستگی به کد سرور تا بتوان در کامپوننت‌ها هم import کرد)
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

/**
 * آدرس‌هایی که فقط داخل شبکهٔ سرور باز می‌شوند و روی گوشی شاگرد کار نمی‌کنند:
 * آدرس‌های داخلی VPC (مثل ...-vpc.fcapp.run)، localhost، IPهای خصوصی و CGNAT
 */
export function isInternalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local'))
      return true
    if (host.includes('-vpc.') || host.endsWith('.aliyuncs.com') || host.endsWith('.internal'))
      return true
    // شبکه‌های خصوصی: 10.x ،192.168.x ،172.16-31.x
    if (/^10\./.test(host)) return true
    if (/^192\.168\./.test(host)) return true
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
    // محدودهٔ CGNAT: 100.64.x تا 100.127.x
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true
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
