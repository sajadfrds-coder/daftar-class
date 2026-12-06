import { NextResponse } from 'next/server'
import { handleIncomingWebhook } from '@/lib/telegram-ha'

/**
 * اندپوینت وب‌هوک تلگرام — تلگرام هر پیامِ ربات را همین‌جا می‌فرستد.
 * این روت روی نسخهٔ ابری (همیشه‌آنلاین) فعال است: آپدیت ابتدا با «رله»
 * به نمونهٔ اصلی (پنل استاد، دیتابیس زنده) فرستاده می‌شود و اگر آن
 * نمونه در دسترس نبود، همین‌جا پردازش می‌شود تا ربات هرگز بی‌پاسخ نماند.
 *
 * امنیت: تلگرام هدر X-Telegram-Bot-Api-Secret-Token را با رمزِ ثبت‌شده
 * هنگام فعال‌سازی می‌فرستد؛ درخواستِ بدون رمز درست (۴۰۱) نادیده گرفته می‌شود.
 *
 * پاسخ همیشه سریع و ۲۰۰ است (به‌جز ۴۰۱/۵۰۳) تا تلگرام آپدیت را دوباره نفرستد.
 *
 * POST /api/telegram/webhook  ← فقط سرورهای تلگرام
 */
export async function POST(request: Request) {
  try {
    const { status } = await handleIncomingWebhook(request)
    return new NextResponse(null, { status })
  } catch (e) {
    console.error('POST /api/telegram/webhook error', e)
    // حتی در خطا ۲۰۰ برمی‌گردانیم — تلگرام در غیر این صورت مدام تکرار می‌کند
    return new NextResponse(null, { status: 200 })
  }
}
