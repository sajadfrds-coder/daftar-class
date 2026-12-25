import { runSmartReminders } from './smart-reminders'
import { bootScheduler, stopScheduler } from './sched-boot'

/**
 * زمان‌بند یادآور هوشمند — هر ۳۰ دقیقه.
 * از instrumentation.ts بالا می‌آید.
 * خود runSmartReminders داخلی کنترل می‌کند کدام بخش در کدام ساعت فعال است.
 *
 * دور ۶۱ (فاز ۴) — الگوی بوت به sched-boot سپرده شد؛ فاصله/تأخیر/پیام ۱:۱ همانِ قبل.
 */
export function startSmartReminderScheduler(): void {
  bootScheduler({
    name: 'smart-reminders',
    everyMs: 30 * 60_000,
    run: () => runSmartReminders(),
    warmupDelayMs: 30_000,
    log: '[smart-reminders] scheduler started — every 30min',
    warnPrefix: '[smart-reminders]',
  })
}

/** خاموشیِ آزمایشی/اداری — تا دور ۶۱ راهی برای متوقف‌کردن این زمان‌بند نبود */
export function stopSmartReminderScheduler(): void {
  stopScheduler('smart-reminders')
}
