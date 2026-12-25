import { runDailyYtAssignment } from '@/lib/yt-daily'
import { bootScheduler, stopScheduler } from './sched-boot'

/**
 * زمان‌بند ماژول تکلیف روزانه یوتیوب.
 *
 * هر ۳۰ دقیقه runDailyYtAssignment را صدا می‌زند — خود ارکستراتور
 * بررسی می‌کند که آیا امروز روز ارسال است، ساعت رسیده، و قبلاً ارسال
 * نشده (idempotency سه‌لایه‌ای). پس فراخوانی هر ۳۰ دقیقه بی‌ضرر است.
 *
 * از instrumentation.ts در کنار startScheduler اصلی بالا می‌آید —
 * کاملاً مستقل: اگر yt-daily خراب شود، زمان‌بند اصلی متوقف نمی‌شود.
 *
 * مقاوم در برابر هات‌ریلودِ dev: رجیستری روی globalThis نگه‌داری می‌شود
 * تا دو نسخهٔ موازی بالا نیاید.
 *
 * دور ۶۱ (فاز ۴) — الگوی بوت به sched-boot سپرده شد؛ فاصله/تأخیر/پیام ۱:۱ همانِ قبل.
 */

export function startYtDailyScheduler(): void {
  bootScheduler({
    name: 'yt-daily',
    everyMs: 30 * 60_000,
    run: () => runDailyYtAssignment(),
    warmupDelayMs: 20_000,
    log: '[yt-daily] scheduler started — checks every 30min',
    warnPrefix: '[yt-daily scheduler]',
  })
}

/** خاموشیِ آزمایشی/اداری — تا دور ۶۱ راهی برای متوقف‌کردن این زمان‌بند نبود */
export function stopYtDailyScheduler(): void {
  stopScheduler('yt-daily')
}
