'use client'

/**
 * کامپوننت‌های نمایش تحلیل — سبک و بدون recharts.
 *
 * ProgressChart (که recharts لازم دارد) از طریق lazy-charts بارگذاری می‌شود؛
 * در یک چانک مشترک با نمودارهای گزارش‌ها تا فقط یک‌بار در هر مرورگر
 * دانلود شود. ActivityHeatmap کاملاً سبک است (بدون کتابخانهٔ نمودار).
 */

import { faDigits, getJalaliParts, getWeekdayName } from '@/lib/jalali'
import type { HeatDay } from '@/lib/analytics'

export { ProgressChart } from '@/components/lazy-charts'

/** نقشهٔ حرارتی فعالیت — مثل تقویم گیت‌هاب؛ هر خانه یک روز */
export function ActivityHeatmap({ days, compact = false }: { days: HeatDay[]; compact?: boolean }) {
  if (days.length === 0) return null
  // گروه‌بندی هفتگی (شنبه تا جمعه — ۷ ستون)
  const weeks: HeatDay[][] = []
  let current: HeatDay[] = []
  // شروع از ابتدای هفتهٔ شمسی
  const first = new Date(days[0].date)
  const shift = (first.getDay() + 1) % 7 // شنبه=0 در تقویم شمسی
  for (let i = 0; i < shift; i++) current.push({ date: '', count: -1 })
  for (const d of days) {
    current.push(d)
    if (current.length === 7) {
      weeks.push(current)
      current = []
    }
  }
  if (current.length > 0) weeks.push(current)

  const max = Math.max(1, ...days.map((d) => d.count))
  const color = (c: number) => {
    if (c < 0) return 'transparent'
    if (c === 0) return 'bg-muted'
    const r = c / max
    if (r <= 0.25) return 'bg-teal-200 dark:bg-teal-900'
    if (r <= 0.5) return 'bg-teal-400 dark:bg-teal-700'
    if (r <= 0.75) return 'bg-teal-500 dark:bg-teal-500'
    return 'bg-teal-600 dark:bg-teal-400'
  }

  const tooltipOf = (d: HeatDay) => {
    if (d.count < 0 || !d.date) return ''
    const j = new Date(d.date)
    return `${getWeekdayName(j)} ${formatShort(j)} — ${faDigits(d.count)} فعالیت`
  }

  return (
    <div className={compact ? 'space-y-1' : 'space-y-2'}>
      <div dir="rtl" className="flex gap-[3px] overflow-x-auto pb-1 scrollbar-none justify-end">
        {weeks.map((w, wi) => (
          <div key={wi} className="flex flex-col gap-[3px]">
            {w.map((d, di) => (
              <div
                key={di}
                title={tooltipOf(d)}
                className={`${compact ? 'w-[9px] h-[9px]' : 'w-3 h-3'} rounded-[3px] ${color(d.count)} ${
                  d.count < 0 ? 'invisible' : ''
                } transition-colors`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1.5 justify-end text-[10px] text-muted-foreground">
        <span>کمتر</span>
        <span className="w-2.5 h-2.5 rounded-[3px] bg-muted" />
        <span className="w-2.5 h-2.5 rounded-[3px] bg-teal-200 dark:bg-teal-900" />
        <span className="w-2.5 h-2.5 rounded-[3px] bg-teal-400 dark:bg-teal-700" />
        <span className="w-2.5 h-2.5 rounded-[3px] bg-teal-600 dark:bg-teal-400" />
        <span>بیشتر</span>
      </div>
    </div>
  )
}

function formatShort(d: Date): string {
  const { jm, jd } = getJalaliParts(d)
  return `${jd}/${jm}`
}
