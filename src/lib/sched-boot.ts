/**
 * بوت‌استرپِ مشترکِ زمان‌بندها — دور ۶۱ (فاز ۴)
 *
 * تا این دور، هر یک از زمان‌بندهای سبک (یادآور هوشمند/پیشرفته، تکلیف روزانهٔ
 * یوتیوب) الگوی تکراریِ «متغیر ماژول + نگهبانِ globalThis + setInterval + گرم‌کردنِ
 * یک‌باره» را خودش کپی می‌کرد — سه نسخهٔ موازی از همان منطق، بدون هیچ stop()،
 * و در نتیجه هیچ راهِ تمیزی برای تستِ رفتاریِ آن‌ها نبود.
 *
 * این ماژول همان قرارداد را یک‌جا تعریف می‌کند:
 *  - تک‌نمونه با رجیستری روی globalThis (مقاوم به هات‌ریلودِ dev — دو نسخهٔ
 *    موازی از یک تایمر بالا نمی‌آیند)
 *  - warmup اختیاریِ یک‌باره (همان اجرای جبرانیِ بعد از boot)
 *  - stop() مشخص — برای تست‌ها و خاموشیِ تمیز
 * رفتارِ هر فراخوان (فاصله، تأخیر گرم‌کردن، متن لاگ/هشدار) ۱:۱ با نسخهٔ
 * قدیمیِ هر زمان‌بند توسط خودِ زمان‌بند تنظیم می‌شود.
 */

export interface SchedBootOpts {
  /** نام یکتا در رجیستری (مثلاً 'smart-reminders') */
  name: string
  /** فاصلهٔ چرخهٔ اصلی بر حسب ms */
  everyMs: number
  /** کارِ هر چرخه — شکستش فقط هشدار می‌دهد و چرخهٔ بعدی را نمی‌کِشد */
  run: () => Promise<unknown>
  /** اجرای یک‌باره پس از شروع (جبرانِ ساعتِ رفته در زمانِ خاموشی) */
  warmupDelayMs?: number
  /** متنِ console.log پس از استارتِ موفق — عیناً همان متنِ قبل */
  log?: string
  /** پیشوندِ console.warn هنگام شکستِ چرخه */
  warnPrefix?: string
}

export interface SchedHandle {
  readonly name: string
  /** false یعنی از قبل روشن بود و این فراخوان چرخهٔ جدیدی نساخت */
  readonly started: boolean
  stop(): void
}

interface Boot {
  timer: ReturnType<typeof setInterval>
  warmup: ReturnType<typeof setTimeout> | null
}

const g = globalThis as unknown as { __daftarSchedBoots?: Map<string, Boot> }

function registry(): Map<string, Boot> {
  if (!g.__daftarSchedBoots) g.__daftarSchedBoots = new Map()
  return g.__daftarSchedBoots
}

/** آیا زمان‌بندی با این نام الان روشن است؟ */
export function schedulerRunning(name: string): boolean {
  return registry().has(name)
}

/** خاموشیِ تمیز — تایمرِ اصلی و warmup هر دو پاک می‌شوند */
export function stopScheduler(name: string): boolean {
  const boot = registry().get(name)
  if (!boot) return false
  clearInterval(boot.timer)
  if (boot.warmup) clearTimeout(boot.warmup)
  registry().delete(name)
  return true
}

/**
 * روشن‌کردنِ (یا پیوستن به) زمان‌بندیِ نام‌دار.
 * اگر از قبل روشن باشد چیزی نمی‌سازد (started=false) — همان گاردهای
 * تک‌نمونهٔ قبل، حالا یک‌جا و قابلِ تست.
 */
export function bootScheduler(opts: SchedBootOpts): SchedHandle {
  const warnPrefix = opts.warnPrefix ?? `[${opts.name}]`
  if (schedulerRunning(opts.name)) {
    return { name: opts.name, started: false, stop: () => { stopScheduler(opts.name) } }
  }
  const timer = setInterval(() => {
    void opts.run().catch((e) =>
      console.warn(warnPrefix, e instanceof Error ? e.message : e)
    )
  }, opts.everyMs)

  let warmup: ReturnType<typeof setTimeout> | null = null
  if (opts.warmupDelayMs !== undefined) {
    warmup = setTimeout(() => {
      void opts.run().catch(() => {})
    }, opts.warmupDelayMs)
  }

  registry().set(opts.name, { timer, warmup })
  if (opts.log) console.log(opts.log)
  return { name: opts.name, started: true, stop: () => { stopScheduler(opts.name) } }
}
