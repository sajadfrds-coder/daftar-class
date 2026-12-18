/**
 * ابزار «آدرس عمومی برنامه» — تنها آدرسی که روی گوشی شاگرد (اینترنت عمومی) باز می‌شود.
 *
 * چرا لازم است: آدرس‌هایی مثل `…-vpc.fcapp.run` فقط داخل شبکهٔ سرور باز می‌شوند
 * (به IP داخلی 100.64.x.x اشاره می‌کنند)؛ اگر استاد برنامه را از پنل پلتفرم باز کند،
 * مبدأ درخواست همان آدرس داخلی است و لینکی که برای شاگرد می‌رود روی گوشی او باز نمی‌شود.
 * پس لینک‌های شاگرد همیشه از این آدرس عمومی ساخته می‌شوند، فارغ از اینکه برنامه
 * از کجا باز شده است.
 */
import { isInternalUrl, isValidHttpUrl, normalizeBaseUrl } from './url'

/** آدرس عمومی این دیپلوی — نسخهٔ منتشرشدهٔ دائمی.
 *  دور ۴۳: دامنهٔ قدیمی daftar-kelas-md6f.zai-ai.site یک نمونهٔ ابریِ جدا با
 *  دیتای کهنه بود (همان که «لینک پیدا نشد» می‌داد). آدرس واقعی فعلی همین
 *  preview دائمی این گفتگوست — دیتابیس زندهٔ استاد اینجاست و وب‌هوک تلگرام
 *  هم باید به همین‌جا بیاید. طبق قاعدهٔ «کلیدها داخل کد» هاردکد شد تا با
 *  پاک‌شدن رکورد تنظیمات هم از دست نرود. */
export const DEFAULT_PUBLIC_BASE_URL =
  'https://preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai'

/**
 * مقدار مؤثر «آدرس عمومی لینک شاگردها»:
 * - تنظیم نشده (null/undefined) → آدرس عمومی پیش‌فرض این دیپلوی
 * - خالی (خودکار) → null یعنی «همان آدرسی که برنامه از آن باز شده»
 * - آدرس معتبر و عمومی → همان آدرس (http به https ارتقا می‌یابد)
 * - آدرس داخلی/خراب → null (رابط کاربری خودش خطا نشان می‌دهد)
 */
export function resolvePublicBaseUrl(configured: string | null | undefined): string | null {
  if (configured === null || configured === undefined) {
    return normalizeBaseUrl(DEFAULT_PUBLIC_BASE_URL)
  }
  const v = String(configured).trim()
  if (!v) return null
  if (!isValidHttpUrl(v) || isInternalUrl(v)) return null
  // لینک‌های شاگرد همیشه امن (https) باشند تا مرورگر و جیمیل سدش نکنند
  return normalizeBaseUrl(v.replace(/^http:\/\//i, 'https://'))
}
