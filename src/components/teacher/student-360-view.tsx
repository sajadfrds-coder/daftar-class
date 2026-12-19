'use client'

/**
 * پروندهٔ جامع زبان‌آموز (Student 360) — صفحهٔ مستقل /student360.
 * همهٔ ابعاد یک شاگرد در یک پنجره: خلاصهٔ وضعیت آموزشی + نرخ حضور،
 * جلسات + حضور و غیاب، تکالیف + تاریخچهٔ تحویل مجدد، نمرات،
 * پرداخت‌ها و بسته‌ها، گفتگوهای AI و یادداشت‌ها.
 * بالای صفحه: زنگ خطر ریزش کلاس (از /api/analytics).
 */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  Loader2,
  Send,
  TrendingUp,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useAppData, useInvalidate, api, toastError } from '@/lib/client'
import { faDigits, formatDuration, formatJalali, relativeDayLabel } from '@/lib/jalali'
import {
  ATTENDANCE_LABELS,
  ATTENDANCE_COLORS,
} from '@/lib/attendance-shared'
import { SESSION_STATUS_LABELS, SESSION_STATUS_COLORS } from '@/lib/types'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

/** شکل پاسخ /api/students/[id]/dossier — پروندهٔ جامع ۳۶۰ */
interface DossierData {
  student: {
    id: string
    name: string
    level: string | null
    status: string
    notes: string | null
    goal: string | null
    materials: string | null
    tags: string | null
    learningStyle: string | null
    createdAt: string
    telegramChatId: string | null
  }
  stats: {
    sessionCount: number; heldCount: number; canceledCount: number; makeupCount: number
    totalMinutes: number; markedCount: number; presentCount: number; lateCount: number
    absentCount: number; excusedCount: number; attendanceRate: number | null
    lastSessionAt: string | null; daysSinceLastSession: number | null
    taskCount: number; pendingTasks: number; submittedTasks: number; checkedTasks: number
    avgQuality: number | null; gradeCount: number; avgGradePercent: number | null
    totalPaid: number; remainingSessions: number; examCount: number; dailyTextCount: number
  }
  sessions: {
    id: string; date: string; durationMin: number; topics: string; notes: string | null
    status: string; attendance: string | null; lateMin: number | null; attendanceNote: string | null
    substituteName: string | null; makeupForId: string | null; groupId: string | null
    confirmStatus: string | null; confirmNote: string | null; rating: number | null
  }[]
  tasks: {
    id: string; title: string; status: string; dueDate: string | null; createdAt: string
    submission: {
      attemptNo: number; note: string | null; fileName: string | null; driveLink: string | null
      quality: number | null; feedback: string | null; submittedAt: string; checkedAt: string | null
    } | null
    history: { id: string; attemptNo: number; note: string | null; fileName: string | null; driveLink: string | null; audioName: string | null; at: string }[]
  }[]
  grades: { id: string; title: string; score: number; maxScore: number; kindLabel: string; note: string | null; at: string }[]
  payments: { id: string; amount: number; kind: string; method: string | null; status: string; note: string | null; paidAt: string | null; createdAt: string }[]
  packages: { id: string; title: string; sessionsCount: number; usedCount: number; price: number; status: string; purchasedAt: string }[]
  notes: { id: string; text: string; at: string }[]
  conversations: { id: string; role: string; mode: string; content: string; at: string }[]
  dailyTexts: { id: string; content: string; aiScore: number | null; status: string; at: string }[]
  exams: { id: string; title: string; kind: string; score: number | null; autoScore: number | null; suggestedLevel: string | null; finishedAt: string | null }[]
}

interface DropoutRow {
  studentId: string
  studentName: string
  score: number
  level: 'high' | 'medium' | 'low'
  reasons: string[]
}

export default function Student360View() {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const [studentId, setStudentId] = useState('')
  const [tab, setTab] = useState('summary')
  const [confirmSending, setConfirmSending] = useState<string | null>(null)
  const [marking, setMarking] = useState<string | null>(null)
  /** ویرایشگر حضور: جلسه + نوع + مقدار (دقیقهٔ تأخیر یا دلیل غیبت موجه) */
  const [attEditor, setAttEditor] = useState<{ sessionId: string; mode: 'late' | 'excused'; value: string } | null>(null)

  // انتخاب اولین شاگرد به‌صورت پیش‌فرض
  const [defaultPicked, setDefaultPicked] = useState(false)
  if (!defaultPicked && data?.students?.length) {
    setDefaultPicked(true)
    setStudentId(data.students[0].id)
  }

  // ——— زنگ خطر ریزش کلاس ———
  const dropoutQuery = useQuery<{ dropout: DropoutRow[] }>({
    queryKey: ['analytics-overview'],
    queryFn: async () => {
      const r = await fetch('/api/analytics')
      if (!r.ok) throw new Error('دریافت تحلیل ناموفق بود')
      return r.json()
    },
    staleTime: 60_000,
  })

  // ——— پروندهٔ جامع شاگرد انتخاب‌شده ———
  const dossierQuery = useQuery<DossierData>({
    queryKey: ['student-dossier', studentId],
    queryFn: async () => {
      const r = await fetch(`/api/students/${studentId}/dossier`)
      if (!r.ok) throw new Error('دریافت پروندهٔ جامع ناموفق بود')
      return r.json()
    },
    enabled: Boolean(studentId),
  })
  const d = dossierQuery.data
  const tasks = useMemo(
    () => (data?.tasks || []).filter((t) => t.studentId === studentId),
    [data, studentId]
  )
  const studentName = d?.student.name || data?.students.find((s) => s.id === studentId)?.name || ''

  /** ثبت حضور یک جلسه — تأخیر/غیبت موجه با مقدار اضافه */
  const applyAttendance = async (sessionId: string, attendance: string, extra?: { lateMin?: number | null; attendanceNote?: string | null }) => {
    setMarking(sessionId)
    try {
      await api('/api/attendance', {
        body: { items: [{ sessionId, attendance, lateMin: extra?.lateMin ?? null, attendanceNote: extra?.attendanceNote ?? null }] },
      })
      toast({ title: `حضور ثبت شد: ${ATTENDANCE_LABELS[attendance]}` })
      setAttEditor(null)
      await invalidate()
      await dossierQuery.refetch()
    } catch (e) {
      toast(toastError(e, 'ثبت حضور ناموفق بود'))
    } finally {
      setMarking(null)
    }
  }

  const submitAttEditor = async (sessionId: string) => {
    if (!attEditor) return
    if (attEditor.mode === 'late') {
      const min = Math.max(0, parseInt(attEditor.value, 10) || 0)
      await applyAttendance(sessionId, 'late', { lateMin: min })
    } else {
      await applyAttendance(sessionId, 'excused', { attendanceNote: attEditor.value.trim() || null })
    }
  }

  /** تغییر وضعیت جلسه: برگزار ← لغو ← جبرانی ← برگزار */
  const cycleSessionStatus = async (sessionId: string, status: string) => {
    const next = status === 'held' ? 'canceled' : status === 'canceled' ? 'makeup' : 'held'
    try {
      await api(`/api/sessions/${sessionId}`, { method: 'PATCH', body: { status: next } })
      toast({ title: `وضعیت جلسه: ${SESSION_STATUS_LABELS[next]}` })
      await invalidate()
      await dossierQuery.refetch()
    } catch (e) {
      toast(toastError(e, 'تغییر وضعیت ناموفق بود'))
    }
  }

  /** ارسال درخواست تایید وقت کلاس به تلگرام شاگرد */
  const sendConfirmRequest = async (sessionId: string) => {
    setConfirmSending(sessionId)
    try {
      await api(`/api/sessions/${sessionId}/confirm`, { body: { action: 'send' } })
      toast({ title: 'کارت تایید در تلگرام فرستاده شد', description: 'پاسخ شاگرد در همین پرونده ثبت می‌شود.' })
      await invalidate()
      await dossierQuery.refetch()
    } catch (e) {
      toast(toastError(e, 'ارسال ناموفق بود'))
    } finally {
      setConfirmSending(null)
    }
  }

  const st = d?.stats

  return (
    <div className="min-h-screen bg-background" dir="rtl">
      <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-primary" />
            <h1 className="font-bold text-sm">پروندهٔ جامع زبان‌آموز (۳۶۰)</h1>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Link href="/schedule" className="text-muted-foreground hover:text-primary">برنامه هفتگی</Link>
            <Link href="/" className="text-muted-foreground hover:text-primary flex items-center gap-1">
              <ArrowRight className="w-3.5 h-3.5" /> بازگشت به پنل
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-5 space-y-4">
        {/* انتخابگر شاگرد */}
        <Select value={studentId} onValueChange={setStudentId}>
          <SelectTrigger className="w-full sm:w-72">
            <SelectValue placeholder="انتخاب شاگرد" />
          </SelectTrigger>
          <SelectContent>
            {data?.students.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name} {s.level ? `(${s.level})` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* ——— زنگ خطر ریزش کلاس ——— */}
        {dropoutQuery.data && dropoutQuery.data.dropout.length > 0 && (
          <Card className="rounded-xl border-rose-200 dark:border-rose-900">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500" />
                زنگ خطر ریزش کلاس
                <span className="text-xs font-normal text-muted-foreground">— بر اساس فاصله از آخرین کلاس، نرخ حضور و تکالیف باز</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {dropoutQuery.data.dropout.map((r) => (
                <button
                  key={r.studentId}
                  onClick={() => setStudentId(r.studentId)}
                  className="w-full rounded-lg border px-3 py-2 text-right flex items-center gap-3 hover:bg-accent/60 transition-colors"
                >
                  <span
                    className={cn(
                      'text-[10px] font-bold rounded-full px-2 py-1 shrink-0 num',
                      r.level === 'high'
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    )}
                  >
                    {r.level === 'high' ? 'خطر بالا' : 'هشدار'} · {faDigits(r.score)}
                  </span>
                  <span className="text-sm font-medium shrink-0">{r.studentName}</span>
                  <span className="text-[11px] text-muted-foreground truncate">{r.reasons.join(' · ')}</span>
                </button>
              ))}
            </CardContent>
          </Card>
        )}

        {!studentId && (
          <p className="text-sm text-muted-foreground py-10 text-center">اول یک شاگرد انتخاب کن.</p>
        )}

        {studentId && dossierQuery.isLoading && (
          <p className="text-sm text-muted-foreground py-10 text-center flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> در حال بارگذاری پرونده…
          </p>
        )}

        {studentId && dossierQuery.isError && (
          <Card className="rounded-xl">
            <CardContent className="py-8 text-center text-sm text-muted-foreground space-y-3">
              <p>{dossierQuery.error instanceof Error ? dossierQuery.error.message : 'خطا در دریافت پرونده'}</p>
              <Button size="sm" variant="outline" onClick={() => dossierQuery.refetch()}>تلاش دوباره</Button>
            </CardContent>
          </Card>
        )}

        {studentId && d && (
          <Card className="rounded-xl">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                {d.student.name}
                {d.student.level && <Badge variant="secondary">{d.student.level}</Badge>}
                {d.student.status !== 'active' && (
                  <Badge variant="outline">
                    {d.student.status === 'paused' ? 'معلق' : 'تمام‌شده'}
                  </Badge>
                )}
              </CardTitle>
              <p className="text-xs text-muted-foreground num">
                ثبت‌نام {formatJalali(d.student.createdAt)}
                {st && ` · ${formatDuration(st.totalMinutes)} تدریس در ${faDigits(st.heldCount)} جلسه برگزارشده`}
                {st?.attendanceRate != null && ` · حضور ${faDigits(st.attendanceRate)}٪`}
              </p>
            </CardHeader>
            <CardContent className="pt-0">
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className="w-full justify-start flex-wrap h-auto gap-1 mb-3">
                  <TabsTrigger value="summary" className="text-xs">خلاصه</TabsTrigger>
                  <TabsTrigger value="sessions" className="text-xs">جلسات و حضور</TabsTrigger>
                  <TabsTrigger value="tasks" className="text-xs">تکالیف</TabsTrigger>
                  <TabsTrigger value="grades" className="text-xs">نمرات</TabsTrigger>
                  <TabsTrigger value="finance" className="text-xs">مالی</TabsTrigger>
                  <TabsTrigger value="talks" className="text-xs">گفتگوها</TabsTrigger>
                </TabsList>

                <ScrollArea className="max-h-[70vh]">
                  <div className="space-y-4 pr-1">

                    {/* ———————— خلاصه ———————— */}
                    {tab === 'summary' && (
                      <>
                        {d.student.notes && (
                          <p className="text-xs text-muted-foreground bg-muted/60 rounded-lg p-3">{d.student.notes}</p>
                        )}
                        {st && (
                          <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-1.5">
                            <p className="text-xs font-bold flex items-center gap-1.5"><TrendingUp className="w-3.5 h-3.5" /> وضعیت آموزشی</p>
                            <p className="text-xs leading-6 text-muted-foreground">
                              {st.heldCount > 0 ? (
                                <>
                                  تا امروز {formatDuration(st.totalMinutes)} کلاس در {faDigits(st.heldCount)} جلسه ثبت شده
                                  {st.lastSessionAt
                                    ? (st.daysSinceLastSession !== null && st.daysSinceLastSession <= 7
                                      ? ' — آخرین کلاس همین هفته بوده و روند خوب است.'
                                      : ` — ${faDigits(st.daysSinceLastSession ?? 0)} روز از آخرین کلاس گذشته است.`)
                                    : null}
                                  {st.pendingTasks > 0 && ` ${faDigits(st.pendingTasks)} تکلیف باز مانده.`}
                                </>
                              ) : (
                                <>هنوز جلسه‌ای برگزار نشده — با ثبت اولین کلاس، روند پیشرفت اینجا شکل می‌گیرد.</>
                              )}
                            </p>
                          </div>
                        )}

                        {st && st.markedCount > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold">نرخ حضور مؤثر</span>
                              <span className="num">{st.attendanceRate != null ? `${faDigits(st.attendanceRate)}٪` : 'ثبت‌نشده'}</span>
                            </div>
                            {st.attendanceRate != null && <Progress value={st.attendanceRate} className="h-2" />}
                            <p className="text-[11px] text-muted-foreground">
                              از {faDigits(st.markedCount)} جلسهٔ ثبت‌شده: حاضر {faDigits(st.presentCount)} · تأخیر {faDigits(st.lateCount)} · غیبت {faDigits(st.absentCount)} · موجه {faDigits(st.excusedCount)}
                            </p>
                          </div>
                        )}

                        {st && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {[
                              { label: 'ساعت تدریس', value: formatDuration(st.totalMinutes) },
                              { label: 'لغو / جبرانی', value: `${faDigits(st.canceledCount)} / ${faDigits(st.makeupCount)}` },
                              { label: 'تکالیف باز', value: faDigits(st.pendingTasks) },
                              { label: 'میانگین کیفیت تکلیف', value: st.avgQuality != null ? `${faDigits(st.avgQuality)} از ۵` : '—' },
                              { label: 'میانگین نمرات', value: st.avgGradePercent != null ? `${faDigits(st.avgGradePercent)}٪` : '—' },
                              { label: 'جلسهٔ باقی‌ماندهٔ پکیج', value: faDigits(st.remainingSessions) },
                              { label: 'مجموع پرداخت', value: `${faDigits(st.totalPaid.toLocaleString('fa-IR'))} تومان` },
                              { label: 'آزمون‌های داده‌شده', value: faDigits(st.examCount) },
                            ].map((tile) => (
                              <div key={tile.label} className="rounded-lg border p-2.5">
                                <p className="text-[10px] text-muted-foreground">{tile.label}</p>
                                <p className="text-sm font-bold mt-0.5">{tile.value}</p>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="space-y-1.5 text-xs">
                          {d.student.goal && <p><b>هدف:</b> {d.student.goal}</p>}
                          {d.student.materials && <p><b>منابع:</b> {d.student.materials}</p>}
                          {d.student.tags && <p><b>برچسب‌ها:</b> {d.student.tags}</p>}
                          {d.student.learningStyle && (
                            <p>
                              <b>سبک یادگیری:</b>{' '}
                              {{ visual: 'دیداری', auditory: 'شنیداری', reading: 'خواندنی', kinesthetic: 'حرکتی' }[d.student.learningStyle] || d.student.learningStyle}
                            </p>
                          )}
                        </div>
                      </>
                    )}

                    {/* ———————— جلسات و حضور ———————— */}
                    {tab === 'sessions' && (
                      <section className="space-y-2">
                        {d.sessions.length === 0 && <p className="text-xs text-muted-foreground">جلسه‌ای ثبت نشده</p>}
                        {d.sessions.map((s) => {
                          const isFuture = new Date(s.date).getTime() > Date.now()
                          const canAskConfirm = isFuture && Boolean(d.student.telegramChatId) && data?.settings.telegramConfigured
                          const editor = attEditor?.sessionId === s.id ? attEditor : null
                          return (
                            <div key={s.id} className="rounded-lg border p-3">
                              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span>{formatJalali(s.date)} — {relativeDayLabel(s.date)}</span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => cycleSessionStatus(s.id, s.status)}
                                    title="تغییر وضعیت جلسه (برگزار/لغو/جبرانی)"
                                    className={cn('text-[11px] rounded-full px-2 py-0.5 transition-colors hover:opacity-80', SESSION_STATUS_COLORS[s.status] || '')}
                                  >
                                    {SESSION_STATUS_LABELS[s.status] || s.status} — تغییر
                                  </button>
                                  {s.status !== 'canceled' && (
                                    <span className="text-primary font-medium">{formatDuration(s.durationMin)}</span>
                                  )}
                                </div>
                              </div>
                              <p className="text-sm mt-1.5">{s.topics}</p>
                              {s.notes && <p className="text-xs text-muted-foreground mt-1">{s.notes}</p>}
                              {s.substituteName && (
                                <p className="text-xs text-sky-600 dark:text-sky-400 mt-1">استاد جایگزین: {s.substituteName}</p>
                              )}
                              {s.rating != null && <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">رضایت شاگرد: {'★'.repeat(s.rating)}</p>}

                              {/* حضور و غیاب این جلسه */}
                              {s.status !== 'canceled' && !isFuture && (
                                <div className="mt-2 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] text-muted-foreground">حضور:</span>
                                    {(['present', 'late', 'absent', 'excused'] as const).map((a) => (
                                      <button
                                        key={a}
                                        type="button"
                                        disabled={marking === s.id}
                                        onClick={() => {
                                          if (a === 'late' || a === 'excused') setAttEditor({ sessionId: s.id, mode: a, value: '' })
                                          else void applyAttendance(s.id, a)
                                        }}
                                        className={cn(
                                          'text-[10px] rounded-full px-2 py-0.5 border transition-colors hover:opacity-80',
                                          s.attendance === a ? ATTENDANCE_COLORS[a] : 'border-input text-muted-foreground'
                                        )}
                                      >
                                        {ATTENDANCE_LABELS[a]}
                                      </button>
                                    ))}
                                    {marking === s.id && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
                                  </div>
                                  {s.attendance === 'late' && s.lateMin != null && s.lateMin > 0 && !editor && (
                                    <p className="text-[11px] text-amber-700 dark:text-amber-400">تأخیر {faDigits(s.lateMin)} دقیقه</p>
                                  )}
                                  {s.attendanceNote && !editor && (
                                    <p className="text-[11px] text-muted-foreground">دلیل: {s.attendanceNote}</p>
                                  )}
                                  {editor && (
                                    <div className="flex items-center gap-1.5">
                                      <Input
                                        className="h-7 text-xs num"
                                        type={editor.mode === 'late' ? 'number' : 'text'}
                                        value={editor.value}
                                        onChange={(e) => setAttEditor({ ...editor, value: e.target.value })}
                                        placeholder={editor.mode === 'late' ? 'دقایق تأخیر' : 'دلیل غیبت موجه'}
                                        autoFocus
                                      />
                                      <Button size="sm" className="h-7 text-xs" onClick={() => submitAttEditor(s.id)} disabled={marking === s.id}>ثبت</Button>
                                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setAttEditor(null)}>انصراف</Button>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* تایید وقت کلاس از تلگرام */}
                              {s.confirmStatus && (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      'text-[10px] gap-1',
                                      s.confirmStatus === 'confirmed' ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                        : s.confirmStatus === 'pending' ? 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                          : s.confirmStatus === 'rejected' ? 'border-rose-200 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                            : 'border-sky-200 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                                    )}
                                  >
                                    {s.confirmStatus === 'confirmed' ? '✅ تاییدِ شاگرد'
                                      : s.confirmStatus === 'pending' ? '⏳ منتظر تایید شاگرد'
                                        : s.confirmStatus === 'rejected' ? '❌ شاگرد نمی‌تواند بیاید'
                                          : '🔄 پیشنهاد زمان دیگر'}
                                  </Badge>
                                  {s.confirmStatus === 'resched' && s.confirmNote && (
                                    <span className="text-[11px] text-muted-foreground">«{s.confirmNote}»</span>
                                  )}
                                </div>
                              )}
                              {canAskConfirm && (
                                <Button
                                  size="sm"
                                  variant={s.confirmStatus ? 'outline' : 'secondary'}
                                  className="mt-2 h-7 gap-1.5 text-xs"
                                  onClick={() => sendConfirmRequest(s.id)}
                                  disabled={confirmSending === s.id}
                                >
                                  {confirmSending === s.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                                  {s.confirmStatus ? 'ارسال دوباره برای تایید' : 'تایید وقت از شاگرد (ربات)'}
                                </Button>
                              )}
                            </div>
                          )
                        })}
                      </section>
                    )}

                    {/* ———————— تکالیف ———————— */}
                    {tab === 'tasks' && (
                      <section className="space-y-2">
                        {tasks.length === 0 && <p className="text-xs text-muted-foreground">تکلیفی ثبت نشده</p>}
                        {tasks.map((t) => {
                          const dt = d.tasks.find((x) => x.id === t.id)
                          return (
                            <div key={t.id} className="rounded-lg border p-3">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-medium">{t.title}</p>
                                <div className="flex items-center gap-1.5">
                                  {dt?.submission?.quality != null && (
                                    <Badge variant="outline" className="text-[10px]">⭐ {faDigits(dt.submission.quality)}/۵</Badge>
                                  )}
                                  <Badge
                                    variant="outline"
                                    className={
                                      t.status === 'checked'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                        : t.status === 'submitted'
                                          ? 'border-teal-200 bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300'
                                          : 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                    }
                                  >
                                    {t.status === 'checked' ? 'بررسی شد' : t.status === 'submitted' ? 'تحویل داده' : 'در انتظار'}
                                  </Badge>
                                </div>
                              </div>
                              <ul className="mt-2 space-y-1">
                                {t.items.map((i) => (
                                  <li key={i.id} className={cn('text-xs flex items-center gap-1.5', i.done ? 'text-muted-foreground line-through' : '')}>
                                    <span className={cn('w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px]', i.done ? 'bg-primary text-primary-foreground border-primary' : 'border-input')}>
                                      {i.done ? '✓' : ''}
                                    </span>
                                    {i.text}
                                  </li>
                                ))}
                              </ul>
                              {dt?.submission?.feedback && (
                                <p className="mt-2 text-xs rounded-md bg-muted/60 p-2 leading-5">
                                  <b>بازخورد استاد:</b> {dt.submission.feedback}
                                </p>
                              )}
                              {/* تاریخچهٔ ارسال مجدد */}
                              {dt && dt.history.length > 0 && (
                                <details className="mt-2">
                                  <summary className="text-[11px] text-muted-foreground cursor-pointer">
                                    تاریخچهٔ تحویل‌های قبلی ({faDigits(dt.history.length)} نوبت)
                                  </summary>
                                  <div className="mt-1.5 space-y-1">
                                    {dt.history.map((h) => (
                                      <p key={h.id} className="text-[11px] text-muted-foreground num">
                                        نوبت {faDigits(h.attemptNo)} — {formatJalali(h.at)}
                                        {h.fileName ? ` · ${h.fileName}` : ''}
                                        {h.note ? ` · «${h.note.slice(0, 40)}»` : ''}
                                      </p>
                                    ))}
                                  </div>
                                </details>
                              )}
                            </div>
                          )
                        })}
                      </section>
                    )}

                    {/* ———————— نمرات ———————— */}
                    {tab === 'grades' && (
                      <section className="space-y-2">
                        {d.grades.length === 0 && (
                          <p className="text-xs text-muted-foreground">نمره‌ای ثبت نشده — نمرات آزمون‌ها و دفتر نمرات اینجا می‌آیند.</p>
                        )}
                        {d.grades.map((g) => {
                          const pct = g.maxScore > 0 ? Math.round((g.score / g.maxScore) * 100) : 0
                          return (
                            <div key={g.id} className="rounded-lg border p-3 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-medium truncate">{g.title}</p>
                                <p className="text-[11px] text-muted-foreground num">
                                  {g.kindLabel} · {formatJalali(g.at)}
                                  {g.note ? ` · ${g.note}` : ''}
                                </p>
                              </div>
                              <div className="text-left shrink-0">
                                <p className="text-sm font-bold num">{faDigits(String(g.score))} از {faDigits(String(g.maxScore))}</p>
                                <p className={cn('text-[11px] num', pct >= 75 ? 'text-emerald-600 dark:text-emerald-400' : pct >= 50 ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400')}>
                                  {faDigits(pct)}٪
                                </p>
                              </div>
                            </div>
                          )
                        })}
                        {d.exams.length > 0 && (
                          <div className="pt-2 space-y-1">
                            <h4 className="text-xs font-bold text-muted-foreground">آزمون‌های اخیر</h4>
                            {d.exams.slice(0, 6).map((x) => (
                              <p key={x.id} className="text-[11px] text-muted-foreground num">
                                {x.title} — نمره: {faDigits(String(x.score ?? x.autoScore ?? 0))}{x.suggestedLevel ? ` · سطح پیشنهادی: ${x.suggestedLevel}` : ''}
                              </p>
                            ))}
                          </div>
                        )}
                      </section>
                    )}

                    {/* ———————— مالی ———————— */}
                    {tab === 'finance' && (
                      <section className="space-y-3">
                        {st && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="rounded-lg border p-2.5">
                              <p className="text-[10px] text-muted-foreground">مجموع پرداخت تاییدشده</p>
                              <p className="text-sm font-bold num">{faDigits(st.totalPaid.toLocaleString('fa-IR'))} تومان</p>
                            </div>
                            <div className="rounded-lg border p-2.5">
                              <p className="text-[10px] text-muted-foreground">جلسهٔ باقی‌ماندهٔ پکیج‌ها</p>
                              <p className="text-sm font-bold num">{faDigits(st.remainingSessions)} جلسه</p>
                            </div>
                          </div>
                        )}
                        <div className="space-y-1.5">
                          <h4 className="text-sm font-bold">بسته‌ها</h4>
                          {d.packages.length === 0 && <p className="text-xs text-muted-foreground">بسته‌ای ثبت نشده</p>}
                          {d.packages.map((p) => (
                            <div key={p.id} className="rounded-lg border p-2.5 text-xs space-y-1">
                              <div className="flex items-center justify-between">
                                <p className="font-medium">{p.title}</p>
                                <Badge variant="outline" className="text-[10px]">
                                  {p.status === 'active' ? 'فعال' : p.status === 'finished' ? 'تمام‌شده' : 'منقضی'}
                                </Badge>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-muted-foreground num">
                                <span>مصرف: {faDigits(p.usedCount)} از {faDigits(p.sessionsCount)} جلسه</span>
                                <span>{formatJalali(p.purchasedAt)}</span>
                              </div>
                              <Progress value={p.sessionsCount > 0 ? (p.usedCount / p.sessionsCount) * 100 : 0} className="h-1.5" />
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1.5">
                          <h4 className="text-sm font-bold">پرداخت‌ها</h4>
                          {d.payments.length === 0 && <p className="text-xs text-muted-foreground">پرداختی ثبت نشده</p>}
                          {d.payments.map((p) => (
                            <div key={p.id} className="rounded-lg border p-2.5 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-bold num">{faDigits(p.amount.toLocaleString('fa-IR'))} تومان</p>
                                <p className="text-[11px] text-muted-foreground num">
                                  {formatJalali(p.paidAt || p.createdAt)}
                                  {p.note ? ` · ${p.note}` : ''}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                className={cn(
                                  'text-[10px]',
                                  p.status === 'approved' ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                    : p.status === 'pending' ? 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                      : 'border-rose-200 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                )}
                              >
                                {p.status === 'approved' ? 'تایید شده' : p.status === 'pending' ? 'در انتظار' : 'رد شده'}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}

                    {/* ———————— گفتگوها ———————— */}
                    {tab === 'talks' && (
                      <section className="space-y-3">
                        <div className="space-y-1.5">
                          <h4 className="text-sm font-bold">یادداشت‌های ربات (/nota)</h4>
                          {d.notes.length === 0 && <p className="text-xs text-muted-foreground">یادداشتی ثبت نشده</p>}
                          {d.notes.map((n) => (
                            <div key={n.id} className="rounded-lg border p-2.5 text-xs">
                              <p className="leading-5">{n.text}</p>
                              <p className="text-[10px] text-muted-foreground num mt-1">{formatJalali(n.at)}</p>
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1.5">
                          <h4 className="text-sm font-bold">متن‌های روزانه (AI)</h4>
                          {d.dailyTexts.length === 0 && <p className="text-xs text-muted-foreground">متن روزانه‌ای ثبت نشده</p>}
                          {d.dailyTexts.map((dt) => (
                            <div key={dt.id} className="rounded-lg border p-2.5 text-xs">
                              <p className="leading-5 line-clamp-3">{dt.content}</p>
                              <p className="text-[10px] text-muted-foreground num mt-1">
                                {formatJalali(dt.at)}
                                {dt.aiScore != null ? ` · نمرهٔ AI: ${faDigits(dt.aiScore)}/۲۰` : ''}
                              </p>
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1.5">
                          <h4 className="text-sm font-bold">گفتگوی اخیر با دستیار AI</h4>
                          {d.conversations.length === 0 && <p className="text-xs text-muted-foreground">گفتگویی ثبت نشده</p>}
                          {d.conversations.slice(-12).map((c) => (
                            <div
                              key={c.id}
                              className={cn(
                                'rounded-lg p-2.5 text-xs leading-5',
                                c.role === 'user' ? 'bg-muted/70 border' : 'bg-primary/5 border border-primary/20'
                              )}
                            >
                              <p className="text-[10px] text-muted-foreground mb-1 num">
                                {c.role === 'user' ? 'شاگرد' : 'دستیار'} · {formatJalali(c.at)}
                              </p>
                              <p className="line-clamp-4">{c.content}</p>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                </ScrollArea>
              </Tabs>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  )
}
