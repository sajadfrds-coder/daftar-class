import { runAdvancedReminders } from './advanced-reminders'
import { bootScheduler, stopScheduler } from './sched-boot'

/**
 * زمان‌بند یادآور پیشرفته v2 — هر ۵ دقیقه (پس از کلاس‌های در حال برگزاری سریع‌تر).
 *
 * دور ۶۱ (فاز ۴) — الگوی بوتِ تکراری (متغیر ماژول + globalThis + setInterval +
 * warmup) به sched-boot سپرده شد. فاصله‌ها، تأخیرها و پیام‌ها ۱:۱ همانِ قبل؛
 * تازه: stop() برای تست/اداره.
 */
export function startAdvancedReminderScheduler(): void {
  bootScheduler({
    name: 'advanced-reminders',
    everyMs: 5 * 60_000, // هر ۵ دقیقه (no-show detection نیاز به سرعت بیشتر)
    run: () => runAdvancedReminders(),
    warmupDelayMs: 40_000,
    log: '[advanced-reminders] scheduler started — every 5min',
    warnPrefix: '[advanced-reminders]',
  })
}

/** خاموشیِ آزمایشی/اداری — تا دور ۶۱ راهی برای متوقف‌کردن این زمان‌بند نبود */
export function stopAdvancedReminderScheduler(): void {
  stopScheduler('advanced-reminders')
}
