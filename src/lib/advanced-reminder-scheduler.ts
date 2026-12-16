import { runAdvancedReminders } from './advanced-reminders'

/**
 * زمان‌بند یادآور پیشرفته v2 — هر ۵ دقیقه (پس از کلاس‌های در حال برگزاری سریع‌تر).
 */
let timer: ReturnType<typeof setInterval> | null = null
const g = globalThis as unknown as { __advReminderTimer?: ReturnType<typeof setInterval> | null }

export function startAdvancedReminderScheduler(): void {
  if (timer || g.__advReminderTimer) return
  timer = setInterval(() => {
    runAdvancedReminders().catch((e) =>
      console.warn('[advanced-reminders]', e instanceof Error ? e.message : e)
    )
  }, 5 * 60_000) // هر ۵ دقیقه (no-show detection نیاز به سرعت بیشتر)
  g.__advReminderTimer = timer

  setTimeout(() => {
    runAdvancedReminders().catch(() => {})
  }, 40_000)

  console.log('[advanced-reminders] scheduler started — every 5min')
}
