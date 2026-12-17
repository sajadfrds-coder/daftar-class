'use client'

/**
 * ماژول سنگین نمودارها — تنها جایی که recharts ایمپورت می‌شود.
 *
 * چرا؟ قبلاً recharts در چند مرز بارگذاری جدا (تحلیل، گزارش‌ها، والد) کپی
 * می‌شد و در بیلد ~۳ نسخهٔ کامل ۳۸۸KB داشت؛ یعنی با جابه‌جایی بین تب‌ها
 * معلم بارها همان کد را دانلود می‌کرد. حالا همهٔ نمودارها از همین یک
 * ماژول می‌آیند و از طریق lazy-charts فقط در یک چانکِ مشترک بارگذاری
 * می‌شوند — یک دانلود، استفاده در همه‌جا.
 *
 * توجه: این فایل را فقط از طریق dynamic import (lazy-charts.tsx) مصرف کنید.
 */

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { faDigits } from '@/lib/jalali'
import type { WeekPoint } from '@/lib/analytics'

/** نمودار روند پیشرفت — تحویل‌ها و تکالیف داده‌شده به تفکیک هفته */
export function ProgressChart({ data, height = 180 }: { data: WeekPoint[]; height?: number }) {
  if (data.length === 0) return null
  return (
    <div dir="ltr" className="w-full" style={{ height }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <defs>
            <linearGradient id="pgSub" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0d9488" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#0d9488" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id="pgOn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.12} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 10 }}
            interval="preserveStartEnd"
            stroke="currentColor"
            opacity={0.6}
          />
          <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.6} />
          <Tooltip
            contentStyle={{
              direction: 'rtl',
              borderRadius: 12,
              border: '1px solid #e7e1d8',
              fontSize: 12,
              fontFamily: 'inherit',
            }}
            formatter={(value: number, name: string) => [
              faDigits(value),
              name === 'submitted' ? 'تحویل' : name === 'onTime' ? 'به‌موقع' : 'تکلیف داده‌شده',
            ]}
          />
          <Area type="monotone" dataKey="assigned" stroke="#a8a29e" fill="none" strokeWidth={1.5} strokeDasharray="4 3" />
          <Area type="monotone" dataKey="submitted" stroke="#0d9488" fill="url(#pgSub)" strokeWidth={2} />
          <Area type="monotone" dataKey="onTime" stroke="#f59e0b" fill="url(#pgOn)" strokeWidth={1.5} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/** نمودار میله‌ای ساعت تدریس در ماه‌های اخیر (گزارش‌ها) */
export function HoursBarChart({
  data,
  height = 256,
}: {
  data: { name: string; ساعت: number }[]
  height?: number
}) {
  const faTick = (v: number | string) => faDigits(v)
  return (
    <div dir="ltr" className="w-full" style={{ height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,100,80,0.15)" />
          <XAxis dataKey="name" tick={{ fontSize: 12, fontFamily: 'inherit' }} tickFormatter={faTick} />
          <YAxis tick={{ fontSize: 12 }} tickFormatter={faTick} width={36} />
          <Tooltip
            formatter={(v: number | string) => [`${faDigits(v)} ساعت`, 'ساعت تدریس']}
            contentStyle={{ direction: 'rtl', borderRadius: 12, border: '1px solid rgba(128,100,80,0.2)', fontFamily: 'inherit' }}
          />
          <Bar dataKey="ساعت" fill="#b3542e" radius={[6, 6, 0, 0]} maxBarSize={48} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** نمودار دایره‌ای وضعیت تکالیف (گزارش‌ها) */
export function StatusPieChart({
  data,
  colors,
  height = 256,
}: {
  data: { name: string; value: number }[]
  colors: string[]
  height?: number
}) {
  // دور ۳۲ (مرحلهٔ ۲۴ ممیزی) — یک‌بار فیلتر، همه‌جا همان: قبلاً Pie از
  // data.filter می‌خورد ولی Cellها از data کامل — با یک دستهٔ صفرِ اول، همهٔ
  // رنگ‌ها نسبت به برش‌ها جابه‌جا می‌شدند و legend با فِیل اشتباه می‌گفت.
  const visible = data.filter((s) => s.value > 0)
  return (
    <div dir="ltr" className="w-full" style={{ height }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie
            data={visible}
            dataKey="value"
            nameKey="name"
            innerRadius={55}
            outerRadius={85}
            paddingAngle={3}
          >
            {visible.map((s, i) => (
              <Cell key={s.name} fill={colors[i % colors.length]} />
            ))}
          </Pie>
          <Tooltip
            formatter={(v: number | string, n: string) => [`${faDigits(v)} تکلیف`, n]}
            contentStyle={{ direction: 'rtl', borderRadius: 12, border: '1px solid rgba(128,100,80,0.2)', fontFamily: 'inherit' }}
          />
          <Legend
            formatter={(v: string) => <span style={{ fontSize: 12, fontFamily: 'inherit' }}>{v}</span>}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  )
}
