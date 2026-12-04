'use client'

import { useState } from 'react'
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
import { AlertTriangle, BookOpenCheck, ClipboardList, Clock, TrendingUp } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAppData } from '@/lib/client'
import { computeGamify } from '@/lib/gamify'
import {
  faDigits,
  formatHours,
  formatJalali,
  jalaliMonthKey,
  jalaliMonthLabel,
  lastJalaliMonths,
  PERSIAN_WEEKDAYS,
  persianWeekdayIndex,
} from '@/lib/jalali'
import { SESSION_STATUS_COLORS, SESSION_STATUS_LABELS } from '@/lib/types'

const CHART_COLORS = ['#b3542e', '#0f8a6d', '#d9a441', '#7a6bb5']

const DAY_MS = 86_400_000

/** عدد با یک رقم اعشار و ارقام فارسی */
const faNum = (n: number): string => faDigits(String(Math.round(n * 10) / 10).replace('.', '٫'))

/** سطل‌های زمانی تمرین بر اساس ساعت محلی تحویل */
const TIME_BUCKETS: { label: string; match: (hour: number) => boolean }[] = [
  { label: 'صبح ۶–۱۲', match: (h) => h >= 6 && h < 12 },
  { label: 'ظهر ۱۲–۱۸', match: (h) => h >= 12 && h < 18 },
  { label: 'عصر ۱۸–۲۴', match: (h) => h >= 18 },
  { label: 'شب ۰–۶', match: (h) => h < 6 },
]

/** ردیف جدول مقایسهٔ شاگردها */
interface CompareRow {
  id: string
  name: string
  submitted: number
  onTime: number
  rate: number | null
  avgQuality: number | null
  points: number
  streak: number
}

type SortKey = 'rate' | 'name' | 'submitted' | 'onTime' | 'avgQuality' | 'points' | 'streak'

export default function ReportsView() {
  const { data, isLoading } = useAppData()

  // مرتب‌سازی جدول مقایسهٔ شاگردها (پیش‌فرض: نرخ تحویل به‌موقع، نزولی)
  const [sortKey, setSortKey] = useState<SortKey>('rate')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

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

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortKey(key)
      setSortDir(key === 'name' ? 'asc' : 'desc')
    }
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

  // ——— هشدار افت عملکرد: میانگین نمرهٔ ۱۴ روز اخیر در برابر ۱۴ روز قبلش ———
  const now = Date.now()
  const qualityDeclines: { name: string; previous: number; recent: number }[] = []
  for (const s of data.students) {
    const subs = data.tasks
      .filter((t) => t.studentId === s.id && t.submission && t.submission.quality !== null)
      .map((t) => t.submission!)
    const inWindow = (from: number, to: number) =>
      subs.filter((sub) => {
        const ts = new Date(sub.submittedAt).getTime()
        return ts >= from && ts < to
      })
    const recentSubs = inWindow(now - 14 * DAY_MS, now + DAY_MS)
    const previousSubs = inWindow(now - 28 * DAY_MS, now - 14 * DAY_MS)
    if (recentSubs.length === 0 || previousSubs.length === 0) continue
    const avgOf = (list: typeof subs) => list.reduce((sum, sub) => sum + (sub.quality ?? 0), 0) / list.length
    const recentAvg = avgOf(recentSubs)
    const previousAvg = avgOf(previousSubs)
    if (recentAvg < previousAvg - 1) {
      qualityDeclines.push({ name: s.name, previous: previousAvg, recent: recentAvg })
    }
  }

  // ——— جدول مقایسهٔ شاگردها: نرخ تحویل به‌موقع ———
  const compareRows: CompareRow[] = data.students.map((s) => {
    const tasks = data.tasks.filter((t) => t.studentId === s.id)
    const submittedTasks = tasks.filter((t) => t.submission)
    // به‌موقع = تحویل قبل از مهلت (تکلیف بدون مهلت هم به‌موقع شمرده می‌شود)
    const onTime = submittedTasks.filter((t) => {
      const sub = t.submission!
      if (!t.dueDate) return true
      return new Date(sub.submittedAt).getTime() <= new Date(t.dueDate).getTime()
    }).length
    const gamify = computeGamify(tasks)
    return {
      id: s.id,
      name: s.name,
      submitted: submittedTasks.length,
      onTime,
      rate: submittedTasks.length > 0 ? onTime / submittedTasks.length : null,
      avgQuality: s.stats.avgQuality,
      points: gamify.points,
      streak: gamify.streakDays,
    }
  })

  // رتبهٔ ثابت بر اساس نرخ تحویل به‌موقع (مستقل از ستونی که کاربر مرتب کرده)
  const rateRank = new Map<string, number>()
  ;[...compareRows]
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1))
    .forEach((row, i) => rateRank.set(row.id, i + 1))

  const sortedRows = [...compareRows].sort((a, b) => {
    const dir = sortDir === 'desc' ? -1 : 1
    const va: string | number | null = a[sortKey]
    const vb: string | number | null = b[sortKey]
    if (va === null && vb === null) return 0
    if (va === null) return 1
    if (vb === null) return -1
    if (typeof va === 'string' || typeof vb === 'string') {
      return String(va).localeCompare(String(vb), 'fa') * dir
    }
    return (va - vb) * dir
  })

  // ——— بهترین زمان تمرین: روز هفتهٔ ایرانی × سطل ساعت تحویل ———
  const heat: number[][] = Array.from({ length: 7 }, () => Array<number>(TIME_BUCKETS.length).fill(0))
  let totalSubmissions = 0
  for (const t of data.tasks) {
    const sub = t.submission
    if (!sub) continue
    const d = new Date(sub.submittedAt)
    if (isNaN(d.getTime())) continue
    totalSubmissions += 1
    const bucket = TIME_BUCKETS.findIndex((b) => b.match(d.getHours()))
    if (bucket >= 0) heat[persianWeekdayIndex(d)][bucket] += 1
  }
  const maxHeat = Math.max(1, ...heat.flat())
  let best = { weekday: 0, bucket: 0, count: 0 }
  heat.forEach((row, weekday) =>
    row.forEach((count, bucket) => {
      if (count > best.count) best = { weekday, bucket, count }
    })
  )

  // ——— گزارش غیبت‌ها: جلسات لغو و جبرانی ———
  const absenceRows = data.students
    .map((s) => {
      const own = data.sessions.filter((x) => x.studentId === s.id)
      return {
        id: s.id,
        name: s.name,
        canceled: own.filter((x) => x.status === 'canceled').length,
        makeup: own.filter((x) => x.status === 'makeup').length,
      }
    })
    .filter((row) => row.canceled > 0 || row.makeup > 0)
    .sort((a, b) => b.canceled + b.makeup - (a.canceled + a.makeup))

  const recentSpecialSessions = data.sessions
    .filter((s) => s.status === 'canceled' || s.status === 'makeup')
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 10)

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

      {/* هشدار افت عملکرد: مقایسهٔ ۱۴ روز اخیر با ۱۴ روز قبل */}
      <Card className="rounded-xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            هشدار افت عملکرد
          </CardTitle>
        </CardHeader>
        <CardContent>
          {qualityDeclines.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              افت عملکردی دیده نمی‌شود — میانگین نمرهٔ ۱۴ روز اخیرِ هیچ شاگردی بیش از یک نمره پایین‌تر از ۱۴ روز قبلش نیست.
            </p>
          ) : (
            <div className="space-y-2">
              {qualityDeclines.map((w) => (
                <div
                  key={w.name}
                  className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 px-3 py-2 text-sm dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {w.name}: میانگین نمره از {faNum(w.previous)} به {faNum(w.recent)} رسیده
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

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

      {/* جدول مقایسهٔ شاگردها — نرخ تحویل به‌موقع (قابل مرتب‌سازی) */}
      <Card className="rounded-xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">مقایسهٔ شاگردها</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-2">
            رتبه بر اساس نرخ تحویل به‌موقع است — برای مرتب‌سازی بر اساس ستون دیگر، روی سرستون کلیک کن.
          </p>
          <Table>
            <TableHeader>
              <TableRow className="text-xs text-muted-foreground">
                <TableHead className="text-center">رتبه</TableHead>
                <SortableTh label="شاگرد" sortKey="name" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
                <SortableTh label="تعداد تحویل" sortKey="submitted" activeKey={sortKey} dir={sortDir} onSort={toggleSort} className="text-center" />
                <SortableTh label="تحویل به‌موقع" sortKey="onTime" activeKey={sortKey} dir={sortDir} onSort={toggleSort} className="text-center" />
                <SortableTh label="نرخ" sortKey="rate" activeKey={sortKey} dir={sortDir} onSort={toggleSort} className="text-center" />
                <SortableTh label="میانگین نمره" sortKey="avgQuality" activeKey={sortKey} dir={sortDir} onSort={toggleSort} className="text-center" />
                <SortableTh label="امتیاز" sortKey="points" activeKey={sortKey} dir={sortDir} onSort={toggleSort} className="text-center" />
                <SortableTh label="زنجیره" sortKey="streak" activeKey={sortKey} dir={sortDir} onSort={toggleSort} className="text-center" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedRows.map((row, i) => (
                <TableRow key={row.id}>
                  <TableCell className="text-center num">{faDigits(rateRank.get(row.id) ?? i + 1)}</TableCell>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell className="text-center num">{faDigits(row.submitted)}</TableCell>
                  <TableCell className="text-center num">{faDigits(row.onTime)}</TableCell>
                  <TableCell className="text-center">
                    {row.rate === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <div className="flex items-center gap-2 justify-center">
                        <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden" dir="ltr">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${Math.round(row.rate * 100)}%` }}
                          />
                        </div>
                        <span className="text-xs num text-muted-foreground">{faDigits(Math.round(row.rate * 100))}٪</span>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-center num">
                    {row.avgQuality === null ? '—' : `${faNum(row.avgQuality)} از ۵`}
                  </TableCell>
                  <TableCell className="text-center num">{faDigits(row.points)}</TableCell>
                  <TableCell className="text-center num">{faDigits(row.streak)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* بهترین زمان تمرین: نقشهٔ حرارتی روز هفته × سطل ساعت */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">بهترین زمان تمرین</CardTitle>
          </CardHeader>
          <CardContent>
            {totalSubmissions === 0 ? (
              <p className="text-sm text-muted-foreground">هنوز تحویلی ثبت نشده است.</p>
            ) : (
              <>
                <div className="grid grid-cols-[auto_repeat(4,minmax(0,1fr))] gap-1">
                  <div />
                  {TIME_BUCKETS.map((b) => (
                    <div key={b.label} className="text-[10px] text-muted-foreground text-center pb-1">
                      {b.label}
                    </div>
                  ))}
                  {PERSIAN_WEEKDAYS.map((weekday, wi) => (
                    <div key={weekday} className="contents">
                      <div className="flex items-center text-[10px] text-muted-foreground pl-1">{weekday}</div>
                      {heat[wi].map((count, bi) => {
                        const alpha = count === 0 ? 0.04 : 0.12 + 0.75 * (count / maxHeat)
                        return (
                          <div
                            key={bi}
                            title={`${faDigits(count)} تحویل`}
                            className="h-8 rounded-md flex items-center justify-center"
                            style={{ backgroundColor: `rgba(124,58,237,${alpha.toFixed(2)})` }}
                          >
                            {count > 0 && (
                              <span className={`text-[10px] num ${count / maxHeat > 0.5 ? 'text-white' : 'text-violet-700 dark:text-violet-200'}`}>
                                {faDigits(count)}
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-3">
                  بیشترین تحویل‌ها: {PERSIAN_WEEKDAYS[best.weekday]} {TIME_BUCKETS[best.bucket].label}
                </p>
              </>
            )}
          </CardContent>
        </Card>

        {/* گزارش غیبت‌ها: جلسات لغو و جبرانی */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">گزارش غیبت‌ها</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {absenceRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">جلسهٔ لغو یا جبرانی ثبت نشده است.</p>
            ) : (
              <div className="space-y-1.5">
                {absenceRows.map((row) => (
                  <p key={row.id} className="text-sm">
                    <span className="font-medium">{row.name}:</span>{' '}
                    <span className="text-muted-foreground num">
                      {faDigits(row.canceled)} جلسهٔ لغو، {faDigits(row.makeup)} جبرانی
                    </span>
                  </p>
                ))}
              </div>
            )}
            {recentSpecialSessions.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow className="text-xs text-muted-foreground">
                    <TableHead className="text-right">شاگرد</TableHead>
                    <TableHead className="text-center">وضعیت</TableHead>
                    <TableHead className="text-center">تاریخ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentSpecialSessions.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="text-sm font-medium">{s.studentName}</TableCell>
                      <TableCell className="text-center">
                        <span className={`text-[11px] rounded-full px-2 py-0.5 ${SESSION_STATUS_COLORS[s.status] || ''}`}>
                          {SESSION_STATUS_LABELS[s.status] || s.status}
                        </span>
                      </TableCell>
                      <TableCell className="text-center text-sm num">{formatJalali(s.date)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

/** سرستون قابل مرتب‌سازی جدول مقایسه */
function SortableTh({
  label,
  sortKey: key,
  activeKey,
  dir,
  onSort,
  className,
}: {
  label: string
  sortKey: SortKey
  activeKey: SortKey
  dir: 'asc' | 'desc'
  onSort: (k: SortKey) => void
  className?: string
}) {
  const active = key === activeKey
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(key)}
        className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
      >
        {label}
        <span className="text-[9px]" aria-hidden>
          {active ? (dir === 'desc' ? '▼' : '▲') : '↕'}
        </span>
      </button>
    </TableHead>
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
