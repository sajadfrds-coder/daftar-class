import { runDailyYtAssignment } from '@/lib/yt-daily'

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
 * مقاوم در برابر هات‌ریلودِ dev: تایمر روی globalThis نگه‌داری می‌شود
 * تا دو نسخهٔ موازی بالا نیاید.
 */

let timer: ReturnType<typeof setInterval> | null = null
const g = globalThis as unknown as { __ytDailyTimer?: ReturnType<typeof setInterval> | null }

export function startYtDailyScheduler(): void {
  if (timer || g.__ytDailyTimer) return
  timer = setInterval(() => {
    runDailyYtAssignment().catch((e) =>
      console.warn('[yt-daily scheduler]', e instanceof Error ? e.message : e)
    )
  }, 30 * 60_000) // هر ۳۰ دقیقه
  g.__ytDailyTimer = timer

  // اجرای یک‌بار ۲۰ ثانیه پس از شروع سرور — برای جبران اگر ساعت ارسال
  // در زمان restart گذشته باشد (چون runDailyYtAssignment idempotent است،
  // اگر امروز قبلاً ارسال شده باشد، دوباره ارسال نمی‌کند).
  setTimeout(() => {
    runDailyYtAssignment().catch(() => {})
  }, 20_000)

  console.log('[yt-daily] scheduler started — checks every 30min')
}
