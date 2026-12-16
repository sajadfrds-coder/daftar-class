'use client'

import { memo, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchWithTimeout } from '@/lib/client'
import { ProgressChart, ActivityHeatmap } from '@/components/analytics-charts'
import { weeklyProgress, activityHeatmap, type AnalyticsTask } from '@/lib/analytics'
import { jalaaliMonthLength } from 'jalaali-js'
import { BookOpenCheck, CalendarDays, ClipboardList, Flame, Printer, Send, Star, Wallet } from 'lucide-react'
import ParentFinance from './parent-finance'
import { Card, CardContent } from '@/components/ui/card'
import { SESSION_STATUS_LABELS, SESSION_STATUS_COLORS, STATUS_LABELS, STATUS_COLORS } from '@/lib/types'
import { faDigits, formatJalali, formatJalaliWithWeekday, formatHours, getJalaliParts, jalaliToDate, JALALI_MONTHS } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { ParentChildData, ParentViewData } from '@/lib/types'

interface Props {
  token: string
  mode?: 'single' | 'family'
}

/** صفحهٔ والدین — فقط‌خواندنی؛ تک‌فرزند (?p=) یا کل خانواده (?f=) */
export default memo(function ParentView({ token, mode = 'single' }: Props) {
  const isFamily = mode === 'family'
  const [tab, setTab] = useState<'tasks' | 'sessions' | 'finance'>('tasks')
  const [childIdx, setChildIdx] = useState(0)

  const q = useQuery<ParentViewData>({
    queryKey: ['parent-view', token],
    queryFn: async () => {
      const r = await fetchWithTimeout(`/api/parent-view?${isFamily ? 'f' : 'p'}=${token}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا در دریافت اطلاعات')
      return j as ParentViewData
    },
    retry: 2,
    retryDelay: (attempt) => Math.min(1500 * 2 ** attempt, 8000),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })

  // همهٔ hookها قبل از هر returnِ شرطی — قانون Hooks.
  // (قبلاً این دو useMemo بعد از returnهای لودینگ بودند و بعد از رسیدن
  // داده، شمار hookها عوض می‌شد و کل صفحهٔ والد کرش می‌کرد.)
  const active = useMemo(() => {
    const children = q.data?.children
    if (!children || children.length === 0) return null
    return children[Math.min(childIdx, children.length - 1)]
  }, [q.data, childIdx])

  // تحلیل این فرزند — از همان دادهٔ موجود (بدون درخواست اضافه)
  const analytics = useMemo(() => {
    if (!active) return null
    const tasks: AnalyticsTask[] = active.tasks.map((t) => ({
      id: t.title,
      studentId: 'me',
      studentName: active.name,
      title: t.title,
      status: t.status,
      dueDate: t.dueDate,
      createdAt: t.dueDate || t.submittedAt || new Date().toISOString(),
      items: [],
      submission: t.submittedAt ? { submittedAt: t.submittedAt, quality: t.quality } : null,
    }))
    const sessions = active.sessions.map((s) => ({ date: s.date, status: s.status }))
    return {
      progress: weeklyProgress(tasks, 12),
      heatmap: activityHeatmap(tasks, sessions, 91),
    }
  }, [active])

  // تقویم شمسی این ماه — جلسات و مهلت‌ها
  const monthCalendar = useMemo(() => (active ? makeMonthCalendar(active) : null), [active])

  if (q.isLoading) {
    // اسکلت صفحه — روی اینترنت کند ساختار صفحه دیده می‌شود، نه فقط یک چرخنده
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <header className="h-64 bg-primary/80" />
        <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
          <div className="h-40 rounded-2xl bg-muted animate-pulse" />
          <div className="h-36 rounded-2xl bg-muted animate-pulse" />
          <div className="h-40 rounded-2xl bg-muted animate-pulse" />
        </main>
      </div>
    )
  }

  if (!q.data || !active || !analytics || !monthCalendar) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="text-center space-y-3">
          <BookOpenCheck className="w-10 h-10 text-muted-foreground/40 mx-auto" />
          <p className="text-muted-foreground">
            {q.error instanceof Error ? q.error.message : 'لینک نامعتبر است'}
          </p>
        </div>
      </main>
    )
  }

  const children = q.data.children

  const parentPrintHref = isFamily
    ? `/api/parent-report?f=${encodeURIComponent(token)}`
    : `/api/parent-report?p=${encodeURIComponent(token)}`

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="bg-primary text-primary-foreground">
        <div className="max-w-xl mx-auto px-4 py-8 text-center">
          <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center mx-auto mb-3">
            <BookOpenCheck className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">گزارش کلاس اسپانیایی</h1>

          {/* لینک گزارش چاپی ماهانه */}
          <a
            href={parentPrintHref}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 transition-colors px-4 py-2 text-xs"
          >
            <Printer className="w-3.5 h-3.5" />
            گزارش چاپی این ماه (PDF)
          </a>

          {/* اتصال تلگرام والد — اعلان نمره و گزارش هفتگی همانجا می‌آید */}
          {q.data.telegram?.botUsername && q.data.telegram.connectCode && !q.data.telegram.connected && (
            <a
              href={`https://t.me/${q.data.telegram.botUsername}?start=${q.data.telegram.connectCode}`}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 transition-colors px-4 py-2 text-xs"
            >
              <Send className="w-3.5 h-3.5 -rotate-45" />
              فعال‌کردن اعلانهای تلگرام
            </a>
          )}
          {q.data.telegram?.connected && (
            <p className="mt-2 text-xs opacity-80">
              اعلانهای تلگرام برای شما فعال است ✓ — با دستور /tareas تکالیف بازِ فرزندتان را ببینید.
            </p>
          )}

          {/* حالت خانواده — انتخاب فرزند */}
          {children.length > 1 ? (
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {children.map((c, i) => (
                <button
                  key={c.name}
                  onClick={() => setChildIdx(i)}
                  className={cn(
                    'text-xs px-3 py-1.5 rounded-full border transition-colors',
                    i === childIdx
                      ? 'bg-white text-primary border-white font-semibold'
                      : 'bg-white/10 border-white/20 hover:bg-white/20'
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>
          ) : null}

          <p className="text-sm opacity-90 mt-2">
            {active.name}
            {active.level ? ` — سطح ${active.level}` : ''} · استاد {active.teacherName}
          </p>

          <div className="mt-4 grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-white/10 py-2">
              <p className="text-sm font-bold num">{faDigits(active.stats.sessionCount)}</p>
              <p className="text-[10px] opacity-80">جلسه</p>
            </div>
            <div className="rounded-xl bg-white/10 py-2">
              <p className="text-sm font-bold num">{faDigits(active.stats.totalHours)}</p>
              <p className="text-[10px] opacity-80">ساعت کلاس</p>
            </div>
            <div className="rounded-xl bg-white/10 py-2">
              <p className="text-sm font-bold num">
                {active.stats.avgQuality !== null ? `${faDigits(active.stats.avgQuality)}/۵` : '—'}
              </p>
              <p className="text-[10px] opacity-80">میانگین نمره</p>
            </div>
            <div className="rounded-xl bg-white/10 py-2">
              <p className="text-sm font-bold num">
                {faDigits(active.stats.submittedCount)}/{faDigits(active.stats.taskCount)}
              </p>
              <p className="text-[10px] opacity-80">تکلیف تحویل</p>
            </div>
          </div>

          {/* امتیاز و زنجیرهٔ تمرین */}
          <div className="mt-2 flex justify-center gap-2 text-[11px]">
            <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
              <Star className="w-3 h-3" /> {faDigits(active.stats.points)} امتیاز
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
              <Flame className="w-3 h-3" /> {faDigits(active.stats.streakDays)} روز پیوسته
            </span>
            {active.stats.monthlyGoalMinutes ? (
              <span className="rounded-full bg-white/10 px-2.5 py-1">
                {faDigits(active.stats.monthPracticeMinutes)}/{faDigits(active.stats.monthlyGoalMinutes)} دقیقهٔ تمرین این ماه
              </span>
            ) : null}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
        {/* روند پیشرفت + نقشهٔ فعالیت */}
        <Card className="rounded-xl">
          <CardContent className="space-y-4 py-4">
            <div>
              <p className="text-xs font-medium mb-1.5 text-muted-foreground">روند پیشرفت (۱۲ هفتهٔ اخیر)</p>
              <ProgressChart data={analytics.progress} height={150} />
            </div>
            <div>
              <p className="text-xs font-medium mb-1.5 text-muted-foreground">نقشهٔ فعالیت (۳ ماه اخیر)</p>
              <ActivityHeatmap days={analytics.heatmap} compact />
            </div>
          </CardContent>
        </Card>

        {/* تقویم این ماه */}
        <Card className="rounded-xl">
          <CardContent className="py-4">
            <p className="text-xs font-medium mb-2 text-muted-foreground flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5" />
              تقویم {JALALI_MONTHS[getJalaliParts(new Date()).jm - 1]} — جلسات و مهلت‌ها
            </p>
            <div dir="rtl" className="grid grid-cols-7 gap-1">
              {['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'].map((d) => (
                <p key={d} className="text-[10px] text-muted-foreground text-center">{d}</p>
              ))}
              {monthCalendar.leading.map((n) => (
                <div key={`l-${n}`} className="h-8" />
              ))}
              {monthCalendar.days.map((d) => (
                <div
                  key={d.jd}
                  title={d.titles.join(' — ') || undefined}
                  className={cn(
                    'h-8 rounded-lg flex flex-col items-center justify-center text-xs relative',
                    d.hasSession
                      ? 'bg-primary text-primary-foreground font-bold'
                      : d.hasDue
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        : d.submitted
                          ? 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300'
                          : 'bg-muted/50'
                  )}
                >
                  <span className="num">{faDigits(d.jd)}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3 mt-2 text-[10px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-primary inline-block" /> کلاس
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-amber-200 inline-block" /> مهلت تکلیف
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-teal-200 inline-block" /> تحویل
              </span>
            </div>
          </CardContent>
        </Card>

        {/* تب‌ها */}
        <div className="flex gap-1.5">
          <button
            onClick={() => setTab('tasks')}
            className={cn(
              'flex-1 h-10 rounded-xl text-sm font-medium border transition-colors flex items-center justify-center gap-1.5',
              tab === 'tasks' ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:bg-accent'
            )}
          >
            <ClipboardList className="w-4 h-4" />
            تکالیف
          </button>
          <button
            onClick={() => setTab('sessions')}
            className={cn(
              'flex-1 h-10 rounded-xl text-sm font-medium border transition-colors flex items-center justify-center gap-1.5',
              tab === 'sessions' ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:bg-accent'
            )}
          >
            <CalendarDays className="w-4 h-4" />
            جلسات
          </button>
          <button
            onClick={() => setTab('finance')}
            className={cn(
              'flex-1 h-10 rounded-xl text-sm font-medium border transition-colors flex items-center justify-center gap-1.5',
              tab === 'finance' ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:bg-accent'
            )}
          >
            <Wallet className="w-4 h-4" />
            مالی و کارنامه
          </button>
        </div>

        {tab === 'tasks' ? (
          active.tasks.length === 0 ? (
            <Card className="rounded-xl">
              <CardContent className="py-10 text-center text-muted-foreground text-sm">
                هنوز تکلیفی ثبت نشده است
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {active.tasks.map((t, i) => (
                <div key={`${t.title}|${t.dueDate ?? ''}|${i}`} className="rounded-xl border bg-card p-3.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-sm leading-6">{t.title}</p>
                    <span className={cn('text-[11px] rounded-full px-2 py-0.5 shrink-0', STATUS_COLORS[t.status])}>
                      {STATUS_LABELS[t.status]}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t.dueDate ? `مهلت: ${formatJalali(t.dueDate)}` : 'بدون مهلت'}
                    {t.submittedAt && ` · تحویل: ${formatJalali(t.submittedAt)}`}
                  </p>
                  {t.quality != null && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">نمره: {faDigits(t.quality)}/۵</p>
                  )}
                  {t.feedback && (
                    <p className="text-xs text-muted-foreground bg-muted/60 rounded-lg p-2 leading-6">
                      بازخورد استاد: «{t.feedback}»
                    </p>
                  )}
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="space-y-2.5">
            {active.sessions.length === 0 ? (
              <Card className="rounded-xl">
                <CardContent className="py-10 text-center text-muted-foreground text-sm">
                  هنوز جلسه‌ای ثبت نشده است
                </CardContent>
              </Card>
            ) : (
              active.sessions.map((s, i) => (
                <div key={`${s.date}|${i}`} className="rounded-xl border bg-card p-3.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium">{formatJalaliWithWeekday(s.date)}</p>
                    <span className={cn('text-[11px] rounded-full px-2 py-0.5 shrink-0', SESSION_STATUS_COLORS[s.status] || '')}>
                      {SESSION_STATUS_LABELS[s.status] || s.status}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{s.topics}</p>
                  <p className="text-xs text-muted-foreground/80">مدت: {formatHours(s.durationMin / 60)}</p>
                </div>
              ))
            )}
            {active.stats.canceledCount > 0 && (
              <p className="text-xs text-muted-foreground text-center pt-2">
                {faDigits(active.stats.canceledCount)} جلسهٔ لغوشده (در ساعت‌های بالا حساب نشده)
              </p>
            )}
          </div>
        )}

        {tab === 'finance' && <ParentFinance token={token} mode={isFamily ? 'family' : 'single'} />}

        <p className="text-center text-xs text-muted-foreground pt-4 pb-8 leading-6">
          این صفحه فقط برای مشاهده است — تحویل تکلیف از طریق لینک شخصی خود شاگرد انجام می‌شود.
        </p>
      </main>
    </div>
  )
})

/** تقویم شمسی ماه جاری — کلاس‌ها، مهلت‌ها و تحویل‌های هر روز */
function makeMonthCalendar(child: ParentChildData): {
  leading: number[]
  days: { jd: number; hasSession: boolean; hasDue: boolean; submitted: boolean; titles: string[] }[]
} {
  const now = new Date()
  const { jy, jm } = getJalaliParts(now)
  // طول دقیق ماه شمسی — با کتابخانهٔ تقویم، نه فرمول دستی (اسفندِ سال کبیسه ۳۰ روز است)
  const monthLen = jalaaliMonthLength(jy, jm)
  // روز هفتهٔ اول ماه (شنبه=0)
  const first = jalaliToDate(jy, jm, 1)
  // خانه‌های خالی ابتدای ماه (تا اولین روز روی ستون درست بیفتد) — آرایه،
  // چون در JSX با .map رندر می‌شود (قبلاً عدد بود و تقویم والد را کرش می‌داد)
  const leadingCount = (first.getDay() + 1) % 7
  const leading: number[] = Array.from({ length: leadingCount }, (_, i) => i)

  interface DayInfo {
    jd: number
    hasSession: boolean
    hasDue: boolean
    submitted: boolean
    titles: string[]
  }
  const days: DayInfo[] = []
  for (let jd = 1; jd <= monthLen; jd++) {
    const d = jalaliToDate(jy, jm, jd)
    d.setHours(23, 59, 59, 999)
    const dayStart = new Date(d)
    dayStart.setHours(0, 0, 0, 0)
    const titles: string[] = []
    let hasSession = false
    for (const s of child.sessions) {
      const sd = new Date(s.date)
      if (sd >= dayStart && sd < d) {
        hasSession = true
        titles.push('کلاس')
        break
      }
    }
    let hasDue = false
    let submitted = false
    for (const t of child.tasks) {
      if (t.dueDate) {
        const dd = new Date(t.dueDate)
        if (dd >= dayStart && dd < d) {
          hasDue = true
          titles.push(`مهلت: ${t.title}`)
        }
      }
      if (t.submittedAt) {
        const sd = new Date(t.submittedAt)
        if (sd >= dayStart && sd < d) {
          submitted = true
        }
      }
    }
    days.push({ jd, hasSession, hasDue, submitted, titles: [...new Set(titles)].slice(0, 4) })
  }
  return { leading, days }
}
