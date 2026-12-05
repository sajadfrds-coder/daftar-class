/**
 * نقطهٔ شروع سرور Next.js — یک‌بار با بالا آمدن سرور اجرا می‌شود.
 * زمان‌بند تکالیف هفتگی و یادآوری‌های خودکار را روشن می‌کند
 * و حلقهٔ سریعِ ربات تلگرام (دریافت پیام‌ها هر چند ثانیه) را فعال می‌کند.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  try {
    const { startScheduler } = await import('@/lib/scheduler')
    startScheduler()
  } catch (e) {
    console.error('instrumentation register failed', e)
  }
  try {
    const { startTelegramFastPoll } = await import('@/lib/telegram')
    startTelegramFastPoll()
    console.log('[telegram] fast poll started')
  } catch (e) {
    console.error('telegram fast poll start failed', e)
  }
}
