/**
 * نقطهٔ شروع سرور Next.js — یک‌بار با بالا آمدن سرور اجرا می‌شود.
 * زمان‌بند تکالیف هفتگی و یادآوری‌های خودکار را روشن می‌کند،
 * حلقهٔ سریعِ ربات تلگرام (فقط وقتی وب‌هوک فعال نیست) را فعال می‌کند
 * و نگهبان «همیشه‌آنلاین» ربات را روشن می‌کند: ترمیم خودکار وب‌هوک،
 * رلهٔ آپدیت‌ها به همین نمونهٔ اصلی و سنجش سلامت نسخهٔ ابری.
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
    console.log('[telegram] fast poll standby started (فقط وقتی وب‌هوک خاموش باشد)')
  } catch (e) {
    console.error('telegram fast poll start failed', e)
  }
  try {
    const { startBotHaGuard } = await import('@/lib/telegram-ha')
    startBotHaGuard()
  } catch (e) {
    console.error('bot-ha guard start failed', e)
  }
  // ربات نسخهٔ ۴: فلوش آمار مصرف API (۹۴)
  try {
    const { startUsageFlusher } = await import('@/lib/bot-stats')
    startUsageFlusher()
  } catch (e) {
    console.error('usage flusher start failed', e)
  }
  // نسخهٔ ۱۴: بیکن سینک لحظه‌ای دو-جهتهٔ ربات ↔ سایت
  try {
    const { startSyncBeacon } = await import('@/lib/sync')
    startSyncBeacon()
  } catch (e) {
    console.error('sync beacon start failed', e)
  }
  // نسخهٔ ۱۵: منوی «/» تلگرام همیشه تازه است (دستورهای مشترک + ویژهٔ استاد)
  try {
    const { setupBotMenu } = await import('@/lib/telegram')
    void setupBotMenu().catch(() => {})
  } catch { /* اختیاری */ }
}
