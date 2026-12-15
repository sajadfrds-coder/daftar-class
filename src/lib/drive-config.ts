/**
 * ————————————————————————————————————————————————
 *  تنظیمات گوگل درایو — مستقیم داخل کد (دور ۴۱)
 * ————————————————————————————————————————————————
 *  درخواست صریح استاد: «خودت قرار بده تو کد» — کلیدهای گوگل داخل سورس
 *  قرار گرفته‌اند تا حتی اگر رکورد تنظیمات دیتابیس پاک/خراب شود،
 *  ساخت لینک اتصال و کل جریان درایو کار کند.
 *  قاعدهٔ اولویت: مقدار دیتابیس (اگر پر باشد) بر این مقادیر مقدم است؛
 *  این‌ها فقط جای خالی را پر می‌کنند (fallback).
 *  کلاینت‌آیدی و آدرس بازگشتِ این کلاینت در گوگل ثبت و تایید شده‌اند:
 *    redirect_uri = <publicBaseUrl>/?drive_callback=1
 */
export const DRIVE_CODE_CONFIG = {
  // دور ۴۳ — کلاینت جدید پروژهٔ «daftar-e-kelas» (فایل client_secret.json استاد)
  clientId: '901838863893-7898k2m0e57k3or3ggmg3p2mbakgbsc4.apps.googleusercontent.com',
  clientSecret:'[REDACTED]',
  teacherEmail: 'sajgemi@gmail.com',
}

/** آیا کلیدهای داخل کد معتبر به‌نظر می‌رسند؟ (برای پیام‌های راهنما) */
export function driveCodeConfigured(): boolean {
  return Boolean(
    DRIVE_CODE_CONFIG.clientId &&
    DRIVE_CODE_CONFIG.clientId.includes('apps.googleusercontent.com') &&
    DRIVE_CODE_CONFIG.clientSecret
  )
}
