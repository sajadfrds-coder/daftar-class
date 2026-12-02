'use client'

import {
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
import { BookOpenCheck, ClipboardList, Clock, TrendingUp } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useAppData } from '@/lib/client'
import { faDigits, formatHours, jalaliMonthKey, jalaliMonthLabel, lastJalaliMonths } from '@/lib/jalali'

const CHART_COLORS = ['#b3542e', '#0f8a6d', '#d9a441', '#7a6bb5']

export default function ReportsView() {
  const { data, isLoading } = useAppData()

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    )
  }

  // ——— ساعت تدریس در ۶ ماه شمسی اخیر (جلسات لغوشده حساب نمی‌شوند) ———
  const heldSessions = data.sessions.filter((s) => s.status !== 'canceled')
  const canceledCount = data.sessions.length - heldSessions.length
  const monthKeys = lastJalaliMonths(6)
  const monthHours = monthKeys.map((key) => {
    const minutes = heldSessions
      .filter((s) => jalaliMonthKey(new Date(s.date)) === key)
      .reduce((sum, s) => sum + s.durationMin, 0)
    return {
      name: jalaliMonthLabel(key).split(' ')[0],
      ساعت: Math.round((minutes / 60) * 10) / 10,
    }
  })

  // ——— وضعیت تکالیف ———
  const statusCounts = [
    { name: 'در انتظار تحویل', value: data.tasks.filter((t) => t.status === 'pending').length },
    { name: 'تحویل داده (منتظر بررسی)', value: data.tasks.filter((t) => t.status === 'submitted').length },
    { name: 'بررسی‌شده', value: data.tasks.filter((t) => t.status === 'checked').length },
  ]
  const totalTasks = data.tasks.length
  const checkedTasks = statusCounts[2].value
  const onTimeItems = data.tasks
    .flatMap((t) => t.items)
    .filter((i) => i.done).length
  const totalItems = data.tasks.flatMap((t) => t.items).length
  const completionRate = totalItems > 0 ? Math.round((onTimeItems / totalItems) * 100) : 0

  const faTick = (v: number | string) => faDigits(v)

  return (
    <div className="space-y-4">
      {/* خلاصه */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard
          icon={<Clock className="w-4 h-4" />}
          label="مجموع ساعت تدریس"
          value={`${formatHours(heldSessions.reduce((s, x) => s + x.durationMin, 0) / 60)} ساعت`}
        />
        <SummaryCard
          icon={<BookOpenCheck className="w-4 h-4" />}
          label="کل جلسات"
          value={`${faDigits(heldSessions.length)} جلسه${canceledCount > 0 ? ` (${faDigits(canceledCount)} لغو)` : ''}`}
        />
        <SummaryCard
          icon={<ClipboardList className="w-4 h-4" />}
          label="نرخ تکمیل چک‌لیست‌ها"
          value={`${faDigits(completionRate)}٪`}
        />
        <SummaryCard
          icon={<TrendingUp className="w-4 h-4" />}
          label="تکالیف بررسی‌شده"
          value={`${faDigits(checkedTasks)} از ${faDigits(totalTasks)}`}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* ساعت تدریس ماهانه */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">ساعت تدریس در ماه‌های اخیر</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthHours} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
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
          </CardContent>
        </Card>

        {/* وضعیت تکالیف */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">وضعیت تکالیف</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={statusCounts.filter((s) => s.value > 0)}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={3}
                  >
                    {statusCounts.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i]} />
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
          </CardContent>
        </Card>
      </div>

      {/* جدول پیشرفت شاگردها */}
      <Card className="rounded-xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">پیشرفت شاگردها</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr className="text-xs text-muted-foreground border-b">
                  <th className="text-right font-medium py-2.5 px-2">شاگرد</th>
                  <th className="text-center font-medium py-2.5 px-2">ساعت تدریس</th>
                  <th className="text-center font-medium py-2.5 px-2">جلسات</th>
                  <th className="text-center font-medium py-2.5 px-2">تکمیل چک‌لیست</th>
                  <th className="text-center font-medium py-2.5 px-2">میانگین کیفیت</th>
                </tr>
              </thead>
              <tbody>
                {data.students.map((s) => {
                  const studentTasks = data.tasks.filter((t) => t.studentId === s.id)
                  const items = studentTasks.flatMap((t) => t.items)
                  const doneItems = items.filter((i) => i.done).length
                  const completion = items.length > 0 ? Math.round((doneItems / items.length) * 100) : null
                  return (
                    <tr key={s.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors">
                      <td className="py-3 px-2 font-medium">
                        {s.name}
                        {s.level && <span className="text-xs text-muted-foreground font-normal mr-1">({s.level})</span>}
                      </td>
                      <td className="py-3 px-2 text-center num">{formatHours(s.stats.totalMin / 60)}</td>
                      <td className="py-3 px-2 text-center num">{faDigits(s.stats.sessionCount)}</td>
                      <td className="py-3 px-2">
                        <div className="flex items-center gap-2 justify-center">
                          <div className="w-20 h-1.5 rounded-full bg-muted overflow-hidden" dir="ltr">
                            <div
                              className="h-full rounded-full bg-primary transition-all"
                              style={{ width: `${completion ?? 0}%` }}
                            />
                          </div>
                          <span className="text-xs num text-muted-foreground">
                            {completion === null ? '—' : `${faDigits(completion)}٪`}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-center num">
                        {s.stats.avgQuality === null ? '—' : `${faDigits(s.stats.avgQuality)} از ۵`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function SummaryCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <Card className="rounded-xl">
      <CardContent className="p-4">
        <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center mb-2">
          {icon}
        </div>
        <p className="text-lg font-bold num">{value}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
      </CardContent>
    </Card>
  )
}
