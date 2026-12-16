import { runSmartReminders } from './smart-reminders'

/**
 * زمان‌بند یادآور هوشمند — هر ۳۰ دقیقه.
 * از instrumentation.ts بالا می‌آید.
 * خود runSmartReminders داخلی کنترل می‌کند کدام بخش در کدام ساعت فعال است.
 */
let timer: ReturnType<typeof setInterval> | null = null
const g = globalThis as unknown as { __smartReminderTimer?: ReturnType<typeof setInterval> | null }

export function startSmartReminderScheduler(): void {
  if (timer || g.__smartReminderTimer) return
  timer = setInterval(() => {
    runSmartReminders().catch((e) =>
      console.warn('[smart-reminders scheduler]', e instanceof Error ? e.message : e)
    )
  }, 30 * 60_000)
  g.__smartReminderTimer = timer

  // اجرای یک‌بار پس از شروع
  setTimeout(() => {
    runSmartReminders().catch(() => {})
  }, 30_000)

  console.log('[smart-reminders] scheduler started — every 30min')
}
