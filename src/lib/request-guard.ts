import { HttpError } from '@/lib/rbac'

/**
 * مرحلهٔ ۱ (امنیت) — سقف حجم بدنهٔ JSON درخواست‌های عمومی.
 *
 * چرا: هر مسیر POST بدون سقف، بدنهٔ دلخواه کلاینت را کامل می‌خواند؛
 * بدنهٔ چندصد-مگابایتی حافظه/CPU سرور را می‌بلعد (DoS ارزان).
 *
 * طراحی:
 *  - اول Content-Length سرصفحه چک می‌شود (ارزان، پیش از خواندن)
 *  - بعد متن کامل خوانده و طولش دوباره سنجیده می‌شود (برای chunked بدون CL)
 *  - JSON خراب → ۴۰۰؛ عبور از سقف → ۴۱۳ با پیام فارسی
 */
export async function safeJson<T = Record<string, unknown>>(
  request: Request,
  maxBytes = 256_000
): Promise<T> {
  const len = Number(request.headers.get('content-length') || '0')
  if (Number.isFinite(len) && len > maxBytes) {
    throw new HttpError(413, 'حجم درخواست بیش از حد مجاز است')
  }
  const text = await request.text()
  if (text.length > maxBytes) {
    throw new HttpError(413, 'حجم درخواست بیش از حد مجاز است')
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new HttpError(400, 'بدنهٔ درخواست JSON معتبر نیست')
  }
}
