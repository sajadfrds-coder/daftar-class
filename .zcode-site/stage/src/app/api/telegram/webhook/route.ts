import { NextResponse } from 'next/server'
import { handleWebhookUpdate } from '@/lib/telegram'

/**
 * اندپوینت وب‌هوک تلگرام — تلگرام هر پیامِ ربات را همین‌جا می‌فرستد.
 *
 * امنیت: تلگرام هدر X-Telegram-Bot-Api-Secret-Token را با رمزِ ثبت‌شده
 * هنگام فعال‌سازی می‌فرستد؛ درخواستِ بدون رمز درست (۴۰۱) نادیده گرفته می‌شود.
 *
 * پاسخ همیشه سریع و ۲۰۰ است (به‌جز ۴۰۱/۴۰۳) تا تلگرام آپدیت را دوباره نفرستد؛
 * پردازشِ واقعی (وصل‌کردن شاگرد، پاسخ خودکار آیدی و…) در پس‌زمینه انجام می‌شود.
 *
 * POST /api/telegram/webhook  ← فقط سرورهای تلگرام
 */
export async function POST(request: Request) {
  try {
    const { status } = await handleWebhookUpdate(request)
    return new NextResponse(null, { status })
  } catch (e) {
    console.error('POST /api/telegram/webhook error', e)
    // حتی در خطا ۲۰۰ برمی‌گردانیم — تلگرام در غیر این صورت مدام تکرار می‌کند
    return new NextResponse(null, { status: 200 })
  }
}
