'use client'

/**
 * تب «تحلیل» پنل استاد — آمار کلاس، جدول قهرمانی ماه، نظرسنجی‌ها،
 * نمودار پیشرفت و نقشهٔ حرارتی هر شاگرد، سطح CEFR و پیشنهاد تکلیف.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  Award,
  BarChart3,
  Flame,
  Lightbulb,
  Loader2,
  Medal,
  MessageSquareHeart,
  Star,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ProgressChart, ActivityHeatmap } from '@/components/analytics-charts'
import { api } from '@/lib/client'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { WeekPoint, HeatDay, TaskSuggestion, HardItem } from '@/lib/analytics'

// ——— پاسخ /api/analytics ———

interface StudentSummary {
  id: string
  name: string
  level: string | null
  suggestedCefr: string | null
  cefrReason: string
  streakDays: number
  submitted: number
  taskCount: number
}

interface ClassOverview {
  stats: {
    studentCount: number
    taskCount: number
    submissionRate: number | null
    avgDelayDays: number | null
    avgQuality: number | null
    hardest: HardItem[]
  }
  leaderboard: { studentId: string; studentName: string; points: number; submitted: number; streakDays: number }[]
  recentFeedback: { studentName: string; date: string; topics: string; rating: number; comment: string | null }[]
  surveyStats?: { sessions: number; responded: number; responseRate: number; avg: number | null; distribution: number[]; comments: number }
  students: StudentSummary[]
}

interface StudentDetail {
  student: { id: string; name: string; level: string | null }
  progress: WeekPoint[]
  heatmap: HeatDay[]
  cefr: { level: string | null; reason: string }
  suggestions: TaskSuggestion[]
  sessionFeedbacks: { date: string; topics: string; rating: number; comment: string | null }[]
}

function StatCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint?: string
}) {
  return (
    <Card className="rounded-xl">
      <CardContent className="py-4 flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-lg font-bold leading-tight num">{value}</p>
          <p className="text-xs text-muted-foreground truncate">{label}</p>
          {hint && <p className="text-[10px] text-muted-foreground/70 truncate">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  )
}

const RANK_STYLES = [
  'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
]

export default function AnalyticsView() {
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const overview = useQuery<ClassOverview>({
    queryKey: ['analytics-overview'],
    queryFn: async () => {
      const r = await api<ClassOverview>('/api/analytics')
      return r
    },
    staleTime: 60_000,
  })

  const detail = useQuery<StudentDetail>({
    queryKey: ['analytics-student', selectedId],
    queryFn: async () => {
      const r = await api<StudentDetail>(`/api/analytics?student=${selectedId}`)
      return r
    },
    enabled: Boolean(selectedId),
    staleTime: 30_000,
  })

  if (overview.isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </div>
    )
  }

  if (overview.isError || !overview.data) {
    return (
      <Card className="rounded-xl">
        <CardContent className="py-10 text-center text-muted-foreground text-sm">
          تحلیل در دسترس نیست — دوباره تلاش کن
        </CardContent>
      </Card>
    )
  }

  const o = overview.data

  return (
    <div className="space-y-5">
      {/* ——— آمار کلی کلاس ——— */}
      <div>
        <h2 className="font-bold text-base mb-2 flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-primary" />
          آمار کلاس
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <StatCard icon={<Users className="w-4 h-4" />} label="شاگرد فعال" value={faDigits(o.stats.studentCount)} />
          <StatCard icon={<Trophy className="w-4 h-4" />} label="تکلیف ثبت‌شده" value={faDigits(o.stats.taskCount)} />
          <StatCard
            icon={<TrendingUp className="w-4 h-4" />}
            label="نرخ تحویل"
            value={o.stats.submissionRate !== null ? `${faDigits(Math.round(o.stats.submissionRate * 100))}٪` : '—'}
          />
          <StatCard
            icon={<Activity className="w-4 h-4" />}
            label="میانگین تأخیر تحویل"
            value={o.stats.avgDelayDays !== null ? `${faDigits(o.stats.avgDelayDays)} روز` : '—'}
            hint="بعد از مهلت"
          />
          <StatCard
            icon={<Star className="w-4 h-4" />}
            label="میانگین نمره"
            value={o.stats.avgQuality !== null ? `${faDigits(o.stats.avgQuality)}/۵` : '—'}
          />
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        {/* ——— جدول قهرمانی ماه ——— */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Medal className="w-4 h-4 text-amber-500" />
              قهرمان ماه
              <span className="text-xs font-normal text-muted-foreground">— امتیازهای همین ماه</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {o.leaderboard.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-6">هنوز داده‌ای نیست</p>
            )}
            {o.leaderboard.map((row, i) => (
              <button
                key={row.studentId}
                onClick={() => setSelectedId(row.studentId)}
                className={cn(
                  'w-full flex items-center gap-3 rounded-lg px-3 py-2 text-right transition-colors',
                  selectedId === row.studentId ? 'bg-accent' : 'hover:bg-accent/60'
                )}
              >
                <span
                  className={cn(
                    'w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 num',
                    RANK_STYLES[i] || 'bg-muted text-muted-foreground'
                  )}
                >
                  {faDigits(i + 1)}
                </span>
                <span className="text-sm font-medium truncate flex-1">{row.studentName}</span>
                {row.streakDays >= 3 && (
                  <Badge variant="secondary" className="gap-1 shrink-0 text-[10px]">
                    <Flame className="w-3 h-3 text-orange-500" />
                    {faDigits(row.streakDays)} روز
                  </Badge>
                )}
                <span className="text-sm font-bold num shrink-0">{faDigits(row.points)}</span>
                <span className="text-[10px] text-muted-foreground shrink-0">امتیاز</span>
              </button>
            ))}
          </CardContent>
        </Card>

        {/* ——— سخت‌ترین تمرین‌ها ——— */}
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Activity className="w-4 h-4 text-rose-500" />
              سخت‌ترین تمرین‌های کلاس
              <span className="text-xs font-normal text-muted-foreground">— کجاها گیر می‌کنند؟</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {o.stats.hardest.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-6">
                هنوز الگویی پیدا نشده — بعد از چند تکلیف دوباره ببین
              </p>
            )}
            {o.stats.hardest.map((h, i) => (
              <div key={i} className="rounded-lg border px-3 py-2 space-y-1">
                <p className="text-xs font-medium leading-5">{h.text}</p>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="secondary" className="text-[10px]">
                    {h.studentNames.slice(0, 3).join('، ')}
                    {h.studentNames.length > 3 ? '…' : ''}
                  </Badge>
                  <span className="text-[10px] text-muted-foreground num">
                    {faDigits(Math.round(h.missRate * 100))}٪ انجام‌نشده
                  </span>
                  {h.difficulty >= 2.5 && (
                    <span className="text-[10px] text-rose-600 dark:text-rose-400">سختی: {faDigits(h.difficulty)}</span>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* ——— گزارش جامع نظرسنجی (نسخهٔ ۳۲) ——— */}
      {o.surveyStats && (o.surveyStats.sessions > 0 || o.surveyStats.responded > 0) && (
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500" />
              گزارش نظرسنجی کلاس‌ها — نرخ پاسخ {faDigits(o.surveyStats.responseRate)}٪
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-lg border px-3 py-2 text-center">
                <p className="text-[11px] text-muted-foreground">کلاس‌های برگزارشده</p>
                <p className="text-lg font-bold">{faDigits(o.surveyStats.sessions)}</p>
              </div>
              <div className="rounded-lg border px-3 py-2 text-center">
                <p className="text-[11px] text-muted-foreground">پاسخ داده</p>
                <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{faDigits(o.surveyStats.responded)}</p>
              </div>
              <div className="rounded-lg border px-3 py-2 text-center">
                <p className="text-[11px] text-muted-foreground">میانگین امتیاز</p>
                <p className="text-lg font-bold text-amber-600 dark:text-amber-400">{o.surveyStats.avg != null ? faDigits(String(o.surveyStats.avg).replace('.', '/')) + ' / ۵' : '—'}</p>
              </div>
              <div className="rounded-lg border px-3 py-2 text-center">
                <p className="text-[11px] text-muted-foreground">نظر کتبی</p>
                <p className="text-lg font-bold">{faDigits(o.surveyStats.comments)}</p>
              </div>
            </div>
            <div className="space-y-1.5">
              {['😠 بد', '😐 ضعیف', '😐 متوسط', '😊 خوب', '😍 عالی'].map((label, i) => {
                const total = o.surveyStats!.distribution.reduce((a, b) => a + b, 0) || 1
                const count = o.surveyStats!.distribution[i] || 0
                const pct = Math.round((count / total) * 100)
                return (
                  <div key={i} className="flex items-center gap-2">
                    <p className="text-[11px] w-20 shrink-0 text-muted-foreground">{label}</p>
                    <div className="h-2.5 flex-1 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full bg-amber-400" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="text-[11px] w-14 shrink-0 text-end">{faDigits(count)} ({faDigits(pct)}٪)</p>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ——— نظرسنجی‌های جلسات ——— */}
      {o.recentFeedback.length > 0 && (
        <Card className="rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <MessageSquareHeart className="w-4 h-4 text-pink-500" />
              نظرسنجی جلسات — چه چیزهایی شاگردها راضی‌ترند؟
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid sm:grid-cols-2 gap-2">
              {o.recentFeedback.map((f, i) => (
                <div key={i} className="rounded-lg border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium">{f.studentName} — {formatJalali(f.date)}</p>
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">{'★'.repeat(f.rating)}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">{f.topics}</p>
                  {f.comment && (
                    <p className="text-[11px] leading-5 mt-1 bg-muted/60 rounded-md p-1.5">«{f.comment}»</p>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ——— نظرسنجی ثبت‌نام دوره (دور ۴۱) ——— */}
      <CourseSurveyCard />

      {/* ——— انتخابگر شاگرد ——— */}
      <div>
        <h2 className="font-bold text-base mb-2 flex items-center gap-2">
          <Users className="w-4 h-4 text-primary" />
          کادر شاگردها
          <span className="text-xs font-normal text-muted-foreground">— برای جزئیات روی هر کدام بزن</span>
        </h2>
        <div className="flex flex-wrap gap-1.5">
          {o.students.map((s) => (
            <button
              key={s.id}
              onClick={() => setSelectedId(selectedId === s.id ? null : s.id)}
              className={cn(
                'px-3 h-9 rounded-full text-xs font-medium border transition-colors flex items-center gap-1.5',
                selectedId === s.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border text-muted-foreground hover:bg-accent'
              )}
            >
              {s.name}
              {s.suggestedCefr && (
                <span
                  className={cn(
                    'text-[10px] rounded-full px-1.5 py-0.5',
                    selectedId === s.id ? 'bg-white/20' : 'bg-muted'
                  )}
                >
                  {s.suggestedCefr}
                </span>
              )}
              {s.streakDays >= 3 && <Flame className="w-3 h-3 text-orange-500" />}
            </button>
          ))}
        </div>
      </div>

      {/* ——— جزئیات شاگرد انتخاب‌شده ——— */}
      {selectedId && (
        <Card className="rounded-xl">
          {detail.isLoading ? (
            <CardContent className="py-10 flex justify-center">
              <Loader2 className="w-6 h-6 text-primary animate-spin" />
            </CardContent>
          ) : detail.data ? (
            <>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-wrap gap-2">
                  {detail.data.student.name}
                  {detail.data.cefr.level && (
                    <Badge className="gap-1" variant="secondary">
                      سطح پیشنهادی: {detail.data.cefr.level}
                      <span className="text-[10px] font-normal text-muted-foreground" title={detail.data.cefr.reason}>
                        (چرا؟)
                      </span>
                    </Badge>
                  )}
                </CardTitle>
                <p className="text-[11px] text-muted-foreground leading-5">{detail.data.cefr.reason}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-xs font-medium mb-1.5 text-muted-foreground">روند پیشرفت (۱۲ هفتهٔ اخیر)</p>
                  <ProgressChart data={detail.data.progress} />
                </div>
                <div>
                  <p className="text-xs font-medium mb-1.5 text-muted-foreground">نقشهٔ فعالیت (۳ ماه اخیر)</p>
                  <ActivityHeatmap days={detail.data.heatmap} />
                </div>

                {detail.data.sessionFeedbacks.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">نظراتش دربارهٔ جلسات</p>
                    {detail.data.sessionFeedbacks.slice(0, 4).map((f, i) => (
                      <p key={i} className="text-[11px] text-muted-foreground leading-5">
                        {formatJalali(f.date)} — {'★'.repeat(f.rating)}
                        {f.comment ? ` «${f.comment}»` : ''}
                      </p>
                    ))}
                  </div>
                )}

                <div>
                  <p className="text-xs font-medium mb-2 text-muted-foreground flex items-center gap-1.5">
                    <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                    پیشنهاد تکلیف بعدی از نقاط ضعف
                  </p>
                  {detail.data.suggestions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">فعلاً نقطهٔ ضعف مشخصی پیدا نشد — عالی است!</p>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.data.suggestions.map((s, i) => (
                        <div
                          key={i}
                          className="rounded-lg border px-3 py-2 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs leading-5">{s.text}</p>
                            <p className="text-[10px] text-muted-foreground mt-0.5">{s.why}</p>
                          </div>
                          <SuggestionCreateButton studentId={selectedId} suggestion={s} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </>
          ) : (
            <CardContent className="py-10 text-center text-muted-foreground text-sm">
              تحلیل این شاگرد در دسترس نیست
            </CardContent>
          )}
        </Card>
      )}
    </div>
  )
}

/** ساخت تکلیف پیشنهادی با یک کلیک */
function SuggestionCreateButton({
  studentId,
  suggestion,
}: {
  studentId: string
  suggestion: TaskSuggestion
}) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  const create = async () => {
    if (busy || done) return
    setBusy(true)
    try {
      // مهلت: ۳ روز بعد
      const due = new Date()
      due.setDate(due.getDate() + 3)
      due.setHours(23, 59, 0, 0)
      await api('/api/tasks', {
        body: {
          studentIds: [studentId],
          title: 'تکلیف پیشنهادی — تمرین نقاط ضعف',
          items: [{ text: suggestion.text, difficulty: suggestion.difficulty }],
          dueDate: due.toISOString(),
        },
      })
      setDone(true)
    } catch {
      // خطا نمایش داده نمی‌شود — دکمه دوباره قابل کلیک است
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button size="sm" variant={done ? 'secondary' : 'outline'} onClick={create} disabled={busy || done} className="shrink-0 gap-1 h-7 text-[11px]">
      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : done ? <Award className="w-3 h-3" /> : <Trophy className="w-3 h-3" />}
      {done ? 'ساخته شد' : 'بساز'}
    </Button>
  )
}

// ——— نظرسنجی ثبت‌نام دوره (دور ۴۱) — گزارش پنل استاد ———

interface CourseSurveyItem {
  id: string
  studentName: string
  context: string
  refTitle: string | null
  rating: number | null
  comment: string | null
  createdAt: string
  answeredAt: string | null
}

function CourseSurveyCard() {
  const { data, isLoading } = useQuery({
    queryKey: ['course-surveys'],
    queryFn: async () => {
      const r = await fetch('/api/course-surveys', { cache: 'no-store' })
      if (!r.ok) throw new Error('خطا')
      return (await r.json()) as { stats: { total: number; answered: number; pending: number; avgRating: number | null }; items: CourseSurveyItem[] }
    },
    staleTime: 60_000,
  })

  if (isLoading) {
    return (
      <Card className="rounded-xl">
        <CardContent className="py-6 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          در حال دریافت نظرسنجی‌های ثبت‌نام…
        </CardContent>
      </Card>
    )
  }
  if (!data || data.stats.total === 0) return null

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Star className="w-4 h-4 text-emerald-500" />
          نظرسنجی ثبت‌نام دوره‌ها
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-lg border px-3 py-2 text-center">
            <p className="text-[11px] text-muted-foreground">ثبت‌نام‌ها</p>
            <p className="text-lg font-bold">{faDigits(data.stats.total)}</p>
          </div>
          <div className="rounded-lg border px-3 py-2 text-center">
            <p className="text-[11px] text-muted-foreground">پاسخ داده</p>
            <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{faDigits(data.stats.answered)}</p>
          </div>
          <div className="rounded-lg border px-3 py-2 text-center">
            <p className="text-[11px] text-muted-foreground">در انتظار</p>
            <p className="text-lg font-bold">{faDigits(data.stats.pending)}</p>
          </div>
          <div className="rounded-lg border px-3 py-2 text-center">
            <p className="text-[11px] text-muted-foreground">میانگین امتیاز</p>
            <p className="text-lg font-bold text-amber-600 dark:text-amber-400">
              {data.stats.avgRating != null ? faDigits(String(data.stats.avgRating).replace('.', '/')) + ' / ۵' : '—'}
            </p>
          </div>
        </div>
        {data.items.filter((x) => x.rating != null || x.comment).length > 0 && (
          <div className="grid sm:grid-cols-2 gap-2">
            {data.items
              .filter((x) => x.rating != null || x.comment)
              .slice(0, 8)
              .map((x) => (
                <div key={x.id} className="rounded-lg border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium">
                      {x.studentName} — {x.refTitle || 'دوره'} ({x.context === 'package' ? 'پکیج' : 'گروه'})
                    </p>
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">{x.rating ? '★'.repeat(x.rating) : '—'}</span>
                  </div>
                  {x.comment && <p className="text-[11px] leading-5 mt-1 bg-muted/60 rounded-md p-1.5">«{x.comment}»</p>}
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
