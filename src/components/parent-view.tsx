'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchWithTimeout } from '@/lib/client'
import { BookOpenCheck, CalendarDays, ClipboardList, Loader2, Flame, Star } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { SESSION_STATUS_LABELS, SESSION_STATUS_COLORS, STATUS_LABELS, STATUS_COLORS } from '@/lib/types'
import { faDigits, formatJalali, formatJalaliWithWeekday, formatHours } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { ParentChildData, ParentViewData } from '@/lib/types'

interface Props {
  token: string
  mode?: 'single' | 'family'
}

/** صفحهٔ والدین — فقط‌خواندنی؛ تک‌فرزند (?p=) یا کل خانواده (?f=) */
export default function ParentView({ token, mode = 'single' }: Props) {
  const isFamily = mode === 'family'
  const [tab, setTab] = useState<'tasks' | 'sessions'>('tasks')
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

  if (q.isLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </main>
    )
  }

  if (!q.data) {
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
  const active = children[Math.min(childIdx, children.length - 1)]

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="bg-primary text-primary-foreground">
        <div className="max-w-xl mx-auto px-4 py-8 text-center">
          <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center mx-auto mb-3">
            <BookOpenCheck className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">گزارش کلاس اسپانیایی</h1>

          {/* حالت خانواده — انتخاب فرزند */}
          {children.length > 1 ? (
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {children.map((c, i) => (
                <button
                  key={i}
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
                <div key={i} className="rounded-xl border bg-card p-3.5 space-y-1.5">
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
                <div key={i} className="rounded-xl border bg-card p-3.5 space-y-1.5">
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

        <p className="text-center text-xs text-muted-foreground pt-4 pb-8 leading-6">
          این صفحه فقط برای مشاهده است — تحویل تکلیف از طریق لینک شخصی خود شاگرد انجام می‌شود.
        </p>
      </main>
    </div>
  )
}
