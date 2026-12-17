'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Clock,
  Hourglass,
  Plus,
  SettingsIcon,
  TrendingUp,
  Users,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useAppData } from '@/lib/client'
import { faDigits, formatDuration, formatHours, formatJalali, relativeDayLabel } from '@/lib/jalali'
import { STATUS_LABELS } from '@/lib/types'
import type { TabId } from '@/components/teacher/teacher-app'

interface Props {
  onNavigate: (tab: TabId) => void
}

export default function Dashboard({ onNavigate }: Props) {
  const { data, isLoading } = useAppData()

  // همهٔ فیلتر/جمع/برش‌ها فقط با تغییر دادهٔ واقعی دوباره محاسبه می‌شوند، نه با هر رندر
  const model = useMemo(() => {
    if (!data) return null
    const now = new Date()
    const thisWeekStart = new Date(now)
    thisWeekStart.setDate(now.getDate() - 6)

    const weekSessions = data.sessions.filter((s) => {
      // دور ۳۲ (مرحلهٔ ۲۴ ممیزی) — «ساعت تدریس این هفته» فقط جلساتِ واقعاً
      // برگزارشده را می‌شمارد: قبلاً جلسات آیندهٔ ثبت‌شده و حتی لغوها هم
      // با durationMin پیش‌فرض‌شان جمع می‌شدند و عددِ هفته غلط بود.
      if (s.status === 'canceled') return false
      const d = new Date(s.date)
      if (d < thisWeekStart) return false
      if (d > now) return false // هنوز برگزار نشده — «تدریس» نیست
      return s.status === 'held' || s.status === 'makeup'
    })
    const weekMinutes = weekSessions.reduce((sum, s) => sum + s.durationMin, 0)
    const monthSessions = data.sessions.filter(
      (s) =>
        new Date(s.date).getMonth() === now.getMonth() &&
        new Date(s.date).getFullYear() === now.getFullYear()
    )

    const pendingTasks = data.tasks.filter((t) => t.status === 'pending')
    const awaitingCheck = data.tasks.filter((t) => t.status === 'submitted')
    const overdue = pendingTasks.filter((t) => t.dueDate && new Date(t.dueDate) < now)

    const recentSessions = data.sessions.slice(0, 5)
    const activeTasks = [...awaitingCheck, ...pendingTasks].slice(0, 6)

    const stats = [
      {
        label: 'ساعت تدریس این هفته',
        value: formatHours(weekMinutes / 60),
        sub: `${faDigits(weekSessions.length)} جلسه`,
        icon: Clock,
        color: 'bg-primary/10 text-primary',
      },
      {
        label: 'جلسات این ماه',
        value: faDigits(monthSessions.length),
        sub: `${faDigits(data.students.length)} شاگرد فعال`,
        icon: CalendarClock,
        color: 'bg-teal-500/10 text-teal-700 dark:text-teal-400',
      },
      {
        label: 'منتظر تحویل',
        value: faDigits(pendingTasks.length),
        sub: overdue.length ? `${faDigits(overdue.length)} مورد عقب‌افتاده` : 'همه در مهلت',
        icon: Hourglass,
        color: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
      },
      {
        label: 'منتظر بررسی تو',
        value: faDigits(awaitingCheck.length),
        sub: 'تکالیف تحویل‌شده',
        icon: CheckCircle2,
        color: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
      },
    ]

    return { stats, overdue, recentSessions, activeTasks }
  }, [data])

  if (isLoading || !data || !model) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    )
  }

  const { stats, overdue, recentSessions, activeTasks } = model

  return (
    <div className="space-y-6">
      {/* دکمه سریع ثبت کلاس */}
      <div className="rounded-2xl bg-gradient-to-l from-primary to-primary/80 text-primary-foreground p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold">کلاس داشتی؟ همینجا ثبتش کن</h2>
          <p className="text-sm opacity-90 mt-1">مدت، درس‌های تدریس‌شده و تکالیف — همه در یک فرم ساده</p>
        </div>
        <Button
          size="lg"
          variant="secondary"
          className="gap-2 shrink-0"
          onClick={() => onNavigate('new-session')}
        >
          <Plus className="w-4 h-4" />
          ثبت جلسه جدید
        </Button>
      </div>

      {/* دسترسی سریع نسخهٔ مدیریت آموزشی: برنامه هفتگی + پروندهٔ ۳۶۰ */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Link href="/schedule" className="group">
          <Card className="rounded-xl h-full transition-colors group-hover:border-primary/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-sky-500/10 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
                <CalendarRange className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold">برنامه هفتگی کلاس‌ها</p>
                <p className="text-xs text-muted-foreground">جدول هفتگی، ثبت حضور، ویرایش جلسه، جلسهٔ جبرانی و استاد جایگزین</p>
              </div>
            </CardContent>
          </Card>
        </Link>
        <Link href="/student360" className="group">
          <Card className="rounded-xl h-full transition-colors group-hover:border-primary/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-violet-500/10 text-violet-700 dark:text-violet-400 flex items-center justify-center shrink-0">
                <TrendingUp className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold">پروندهٔ جامع زبان‌آموز (۳۶۰)</p>
                <p className="text-xs text-muted-foreground">ثبت‌نام، سطح، حضور، تکالیف، نمرات، پرداخت‌ها و گفتگوها در یک پرونده</p>
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* آمار */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((s) => (
          <Card key={s.label} className="rounded-xl">
            <CardContent className="p-4">
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-3 ${s.color}`}>
                <s.icon className="w-4.5 h-4.5" />
              </div>
              <p className="text-2xl font-bold num">{s.value}</p>
              <p className="text-xs text-muted-foreground mt-1">{s.label}</p>
              <p className="text-[11px] text-muted-foreground/70 mt-0.5">{s.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* آخرین جلسات */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-primary" />
              آخرین جلسات
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {recentSessions.length === 0 && (
              <p className="text-sm text-muted-foreground py-6 text-center">هنوز جلسه‌ای ثبت نشده</p>
            )}
            {recentSessions.map((s) => (
              <div
                key={s.id}
                className="flex items-start justify-between gap-3 rounded-lg p-2.5 hover:bg-muted/60 transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-medium text-sm">{s.studentName}</p>
                  <p className="text-xs text-muted-foreground truncate">{s.topics}</p>
                </div>
                <div className="text-left shrink-0">
                  <p className="text-xs text-muted-foreground">{relativeDayLabel(s.date)}</p>
                  <p className="text-xs font-medium text-primary">{formatDuration(s.durationMin)}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* تکالیف در جریان */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-primary" />
              تکالیف در جریان
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {activeTasks.length === 0 && (
              <p className="text-sm text-muted-foreground py-6 text-center">تکلیف بازی در جریان نیست</p>
            )}
            {activeTasks.map((t) => {
              const doneCount = t.items.filter((i) => i.done).length
              return (
                <button
                  key={t.id}
                  onClick={() => onNavigate('tasks')}
                  className="w-full text-right flex items-center justify-between gap-3 rounded-lg p-2.5 hover:bg-muted/60 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-sm truncate">
                      {t.studentName} — <span className="text-muted-foreground">{t.title}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {faDigits(doneCount)} از {faDigits(t.items.length)} مورد انجام شده
                      {t.dueDate ? ` · مهلت: ${formatJalali(t.dueDate)}` : ''}
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      t.status === 'submitted'
                        ? 'border-teal-300 bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-800'
                        : overdue.includes(t)
                          ? 'border-red-200 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300 dark:border-red-800'
                          : ''
                    }
                  >
                    {t.status === 'submitted' ? 'منتظر بررسی' : overdue.includes(t) ? 'عقب‌افتاده' : STATUS_LABELS[t.status]}
                  </Badge>
                </button>
              )
            })}
          </CardContent>
        </Card>
      </div>

      {/* میان‌برها */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Button variant="outline" className="h-20 flex-col gap-2 rounded-xl" onClick={() => onNavigate('students')}>
          <Users className="w-5 h-5" />
          <span className="text-xs">شاگردها و لینک‌ها</span>
        </Button>
        <Button variant="outline" className="h-20 flex-col gap-2 rounded-xl" onClick={() => onNavigate('tasks')}>
          <ClipboardList className="w-5 h-5" />
          <span className="text-xs">مدیریت تکالیف</span>
        </Button>
        <Button variant="outline" className="h-20 flex-col gap-2 rounded-xl" onClick={() => onNavigate('reports')}>
          <ArrowLeft className="w-5 h-5" />
          <span className="text-xs">گزارش‌ها و تحلیل</span>
        </Button>
        <Button variant="outline" className="h-20 flex-col gap-2 rounded-xl" onClick={() => onNavigate('settings')}>
          <SettingsIcon className="w-5 h-5" />
          <span className="text-xs">ایمیل و درایو</span>
        </Button>
      </div>
    </div>
  )
}
