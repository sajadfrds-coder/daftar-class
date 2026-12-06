'use client'

/**
 * پوشش‌های lazy برای نمودارهای recharts — همهٔ importها به همین یک ماژول
 * (@/components/charts) اشاره می‌کنند تا فقط یک چانک مشترک ساخته و
 * دانلود شود (نه چند کپی جدا برای هر صفحه/تب).
 *
 * مصرف‌کنندگان: تحلیل، گزارش‌ها (پنل استاد) و صفحهٔ والد.
 * تب «شاگردها» و صفحهٔ شاگرد اصلاً recharts ندارند.
 */

import dynamic from 'next/dynamic'

const chartLoader = () => import('@/components/charts')

/** جای‌نما هنگام بار شدن چانک نمودارها (یک‌بار در هر مرورگر) */
function ChartFallback({ height = 256 }: { height?: number }) {
  return (
    <div
      className="w-full rounded-xl bg-muted/40 animate-pulse"
      style={{ height }}
      aria-hidden
    />
  )
}

export const ProgressChart = dynamic(() => chartLoader().then((m) => m.ProgressChart), {
  ssr: false,
  loading: () => <ChartFallback height={180} />,
})

export const HoursBarChart = dynamic(() => chartLoader().then((m) => m.HoursBarChart), {
  ssr: false,
  loading: () => <ChartFallback height={256} />,
})

export const StatusPieChart = dynamic(() => chartLoader().then((m) => m.StatusPieChart), {
  ssr: false,
  loading: () => <ChartFallback height={256} />,
})
