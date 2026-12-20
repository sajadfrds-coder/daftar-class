'use client'

/**
 * «برنامه هفتگی» — مدیریت هوشمند کلاس‌ها (صفحهٔ مستقل /schedule):
 *  جدول هفتگی (شنبه تا جمعه) با ناوبری هفته، ثبت سریع حضور هر جلسه،
 *  ویرایش کامل جلسه (تاریخ/مدت/موضوع/استاد جایگزین)، ثبت جلسهٔ جبرانی
 *  متصل به جلسهٔ لغوشده، هشدار تداخل زمانی و تاریخچهٔ تغییرات هر جلسه.
 * داده از /api/schedule می‌آید (فیلدهای حضور + نام شاگرد).
 */

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  History,
  Loader2,
  Pencil,
  PlusCircle,
  UserCheck,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { JalaliDateInput } from '@/components/jalali-date-input'
import { api, toastError } from '@/lib/client'
import {
  faDigits,
  formatDuration,
  formatJalali,
  formatJalaliLong,
  PERSIAN_WEEKDAYS,
  persianWeekStart,
} from '@/lib/jalali'
import {
  ATTENDANCE_LABELS,
  ATTENDANCE_COLORS,
  type Session360DTO,
} from '@/lib/attendance-shared'
import { SESSION_STATUS_LABELS, SESSION_STATUS_COLORS } from '@/lib/types'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const MIN = 60 * 1000
/** یک روز واقعی = ۲۴ ساعت — دور ۵۸: قبلاً ۲۴×MIN (۲۴ دقیقه!) بود و کل هفته را ۲.۸ ساعت کرده بود */
const DAY = 24 * 60 * MIN

function hhmm(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

interface HistoryRow {
  id: string
  actorName: string | null
  action: string
  detail: string | null
  at: string
}

export default function ScheduleView() {
  const qc = useQueryClient()
  const { toast } = useToast()

  // شروع هفتهٔ جاری (شنبه)
  const [weekOffset, setWeekOffset] = useState(0)
  const weekStart = useMemo(
    () => new Date(persianWeekStart(new Date()).getTime() + weekOffset * 7 * DAY),
    [weekOffset]
  )
  const weekEnd = useMemo(() => new Date(weekStart.getTime() + 7 * DAY), [weekStart])

  const weekQuery = useQuery<{ from: string; to: string; sessions: Session360DTO[] }>({
    queryKey: ['schedule-week', weekOffset],
    queryFn: async () => {
      const r = await fetch(`/api/schedule?from=${weekStart.toISOString()}&to=${weekEnd.toISOString()}`)
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j.error || 'دریافت برنامه ناموفق بود')
      }
      return r.json()
    },
  })
  const sessions = useMemo(() => weekQuery.data?.sessions || [], [weekQuery.data])

  const byDay = useMemo(() => {
    const buckets: Session360DTO[][] = PERSIAN_WEEKDAYS.map(() => [])
    for (const s of sessions) {
      const idx = (new Date(s.date).getDay() + 1) % 7 // شنبه = ۶ در JS → (6+1)%7 = 0
      buckets[idx].push(s)
    }
    return buckets
  }, [sessions])

  // ——— تداخل زمانی داخل هفته: هم‌پوشانی بازهٔ دو جلسهٔ یک شاگرد ———
  const conflictIds = useMemo(() => {
    const set = new Set<string>()
    for (let i = 0; i < sessions.length; i++) {
      for (let j = i + 1; j < sessions.length; j++) {
        const a = sessions[i]
        const b = sessions[j]
        if (a.studentId !== b.studentId) continue
        if (a.status === 'canceled' || b.status === 'canceled') continue
        const aS = new Date(a.date).getTime()
        const aE = aS + a.durationMin * MIN
        const bS = new Date(b.date).getTime()
        const bE = bS + b.durationMin * MIN
        if (aS < bE && bS < aE) {
          set.add(a.id)
          set.add(b.id)
        }
      }
    }
    return set
  }, [sessions])

  const weekSummary = useMemo(() => {
    const held = sessions.filter((s) => s.status !== 'canceled')
    return {
      count: sessions.length,
      minutes: held.reduce((sum, s) => sum + s.durationMin, 0),
      canceled: sessions.filter((s) => s.status === 'canceled').length,
    }
  }, [sessions])

  const refresh = () => qc.invalidateQueries({ queryKey: ['schedule-week', weekOffset] })

  // ——— ثبت سریع حضور ———
  const [marking, setMarking] = useState<string | null>(null)
  const markAttendance = async (s: Session360DTO, attendance: string) => {
    setMarking(s.id)
    try {
      await api('/api/attendance', { body: { items: [{ sessionId: s.id, attendance }] } })
      toast({ title: `حضور ثبت شد: ${ATTENDANCE_LABELS[attendance]} — ${formatJalali(s.date)}` })
      await refresh()
    } catch (e) {
      toast(toastError(e, 'ثبت حضور ناموفق بود'))
    } finally {
      setMarking(null)
    }
  }

  // ——— دیالوگ ویرایش جلسه ———
  const [editing, setEditing] = useState<Session360DTO | null>(null)
  const [editDate, setEditDate] = useState<Date>(new Date())
  const [editTime, setEditTime] = useState('18:00')
  const [editDuration, setEditDuration] = useState(60)
  const [editTopics, setEditTopics] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editStatus, setEditStatus] = useState('held')
  const [editSub, setEditSub] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  const openEdit = (s: Session360DTO) => {
    const d = new Date(s.date)
    setEditing(s)
    setEditDate(d)
    setEditTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)
    setEditDuration(s.durationMin)
    setEditTopics(s.topics)
    setEditNotes(s.notes || '')
    setEditStatus(s.status)
    setEditSub(s.substituteName || '')
  }

  const saveEdit = async () => {
    if (!editing) return
    const [h, m] = editTime.split(':').map((x) => parseInt(x, 10))
    const d = new Date(editDate)
    if (!isNaN(h) && !isNaN(m)) d.setHours(h, m, 0, 0)
    setSavingEdit(true)
    try {
      await api(`/api/sessions/${editing.id}`, {
        method: 'PATCH',
        body: {
          date: d.toISOString(),
          durationMin: editDuration,
          topics: editTopics,
          notes: editNotes || null,
          status: editStatus,
          substituteName: editSub || null,
        },
      })
      toast({ title: 'جلسه به‌روزرسانی شد', description: formatJalaliLong(d) })
      setEditing(null)
      await refresh()
    } catch (e) {
      toast(toastError(e, 'ویرایش جلسه ناموفق بود'))
    } finally {
      setSavingEdit(false)
    }
  }

  // ——— دیالوگ جلسهٔ جبرانی ———
  const [makeupFor, setMakeupFor] = useState<Session360DTO | null>(null)
  const [makeupDate, setMakeupDate] = useState<Date>(new Date(Date.now() + 7 * DAY))
  const [makeupTime, setMakeupTime] = useState('18:00')
  const [makeupTopics, setMakeupTopics] = useState('')
  const [savingMakeup, setSavingMakeup] = useState(false)

  const openMakeup = (s: Session360DTO) => {
    setMakeupFor(s)
    const d = new Date(s.date)
    d.setDate(d.getDate() + 7)
    setMakeupDate(d)
    setMakeupTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)
    setMakeupTopics(s.topics)
  }

  const saveMakeup = async () => {
    if (!makeupFor) return
    const [h, m] = makeupTime.split(':').map((x) => parseInt(x, 10))
    const d = new Date(makeupDate)
    if (!isNaN(h) && !isNaN(m)) d.setHours(h, m, 0, 0)
    setSavingMakeup(true)
    try {
      await api('/api/sessions', {
        body: {
          studentId: makeupFor.studentId,
          date: d.toISOString(),
          durationMin: makeupFor.durationMin,
          topics: makeupTopics || makeupFor.topics,
          status: 'makeup',
          makeupForId: makeupFor.id,
          notes: `جبرانی جلسهٔ ${formatJalali(makeupFor.date)}`,
        },
      })
      toast({ title: 'جلسهٔ جبرانی ثبت شد', description: formatJalaliLong(d) })
      setMakeupFor(null)
      await refresh()
    } catch (e) {
      toast(toastError(e, 'ثبت جبرانی ناموفق بود'))
    } finally {
      setSavingMakeup(false)
    }
  }

  // ——— دیالوگ تاریخچهٔ جلسه ———
  const [historyFor, setHistoryFor] = useState<Session360DTO | null>(null)
  const historyQuery = useQuery<{ session: { id: string }; history: HistoryRow[] }>({
    queryKey: ['session-detail', historyFor?.id],
    queryFn: async () => {
      const r = await fetch(`/api/sessions/${historyFor?.id}`)
      if (!r.ok) throw new Error('دریافت تاریخچه ناموفق بود')
      return r.json()
    },
    enabled: Boolean(historyFor),
  })

  const weekLabel = `${formatJalali(weekStart)} تا ${formatJalali(new Date(weekEnd.getTime() - DAY))}`
  const loading = weekQuery.isLoading
  const failed = weekQuery.isError

  return (
    <div className="min-h-screen bg-background" dir="rtl">
      <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-primary" />
            <h1 className="font-bold text-sm">برنامه هفتگی کلاس‌ها</h1>
            <Link href="/" className="text-xs text-muted-foreground hover:text-primary flex items-center gap-1">
              <ArrowRight className="w-3.5 h-3.5" /> بازگشت به پنل
            </Link>
          </div>
          <Link
            href="/student360"
            className="text-xs font-medium rounded-lg border px-3 py-1.5 hover:bg-accent transition-colors"
          >
            پروندهٔ جامع زبان‌آموز (۳۶۰) →
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-5 space-y-4">
        {loading && (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin ml-2" /> در حال بارگذاری…
          </div>
        )}
        {failed && (
          <Card className="rounded-xl">
            <CardContent className="py-8 text-center text-sm text-muted-foreground space-y-3">
              <p>{weekQuery.error instanceof Error ? weekQuery.error.message : 'دریافت برنامه ناموفق بود'}</p>
              <Button size="sm" variant="outline" onClick={() => weekQuery.refetch()}>تلاش دوباره</Button>
            </CardContent>
          </Card>
        )}

        {!loading && !failed && (
          <>
            {/* سربرگ هفته */}
            <Card className="rounded-xl">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{weekLabel}</CardTitle>
                  <div className="flex items-center gap-1.5">
                    <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => setWeekOffset((w) => w - 1)} aria-label="هفتهٔ قبل">
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                    <Button size="sm" variant={weekOffset === 0 ? 'default' : 'outline'} className="h-8 text-xs" onClick={() => setWeekOffset(0)}>
                      این هفته
                    </Button>
                    <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => setWeekOffset((w) => w + 1)} aria-label="هفتهٔ بعد">
                      <ChevronLeft className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground pt-1">
                  <span>{faDigits(weekSummary.count)} جلسه</span>
                  <span>·</span>
                  <span>{formatDuration(weekSummary.minutes)} تدریس</span>
                  {weekSummary.canceled > 0 && <span className="text-rose-500">· {faDigits(weekSummary.canceled)} لغو</span>}
                  {conflictIds.size > 0 && (
                    <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      {faDigits(conflictIds.size)} جلسه با تداخل زمانی
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                {/* جدول ۷ روزه */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                  {PERSIAN_WEEKDAYS.map((dayName, idx) => {
                    const daySessions = byDay[idx]
                    const isToday = (() => {
                      const now = new Date()
                      const sIdx = (now.getDay() + 1) % 7
                      return sIdx === idx && weekOffset === 0
                    })()
                    return (
                      <div
                        key={dayName}
                        className={cn(
                          'rounded-lg border min-h-32',
                          isToday ? 'border-primary bg-primary/5' : 'bg-muted/30'
                        )}
                      >
                        <div className={cn('text-xs font-bold text-center py-1.5 border-b', isToday ? 'text-primary border-primary/30' : 'text-muted-foreground')}>
                          {dayName}
                        </div>
                        <div className="p-1.5 space-y-1.5">
                          {daySessions.length === 0 && (
                            <p className="text-[10px] text-muted-foreground/60 text-center pt-3">—</p>
                          )}
                          {daySessions.map((s) => {
                            const past = new Date(s.date).getTime() <= Date.now()
                            const hasConflict = conflictIds.has(s.id)
                            return (
                              <div
                                key={s.id}
                                className={cn(
                                  'rounded-md border p-2 text-xs space-y-1 bg-card',
                                  hasConflict && 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30'
                                )}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-medium num">{hhmm(s.date)}</span>
                                  <span className={cn('text-[10px] rounded-full px-1.5 py-0.5', SESSION_STATUS_COLORS[s.status] || '')}>
                                    {SESSION_STATUS_LABELS[s.status] || s.status}
                                  </span>
                                </div>
                                <p className="font-medium truncate" title={s.studentName}>{s.studentName}</p>
                                <p className="text-[10px] text-muted-foreground truncate" title={s.topics}>{s.topics}</p>
                                <p className="text-[10px] text-muted-foreground">{formatDuration(s.durationMin)}</p>
                                {(s.status === 'makeup' || s.makeupForId) && <Badge variant="outline" className="text-[9px] px-1 py-0">جبرانی</Badge>}
                                {hasConflict && (
                                  <p className="text-[10px] text-amber-700 dark:text-amber-400 flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3" /> تداخل زمانی
                                  </p>
                                )}
                                {s.substituteName && (
                                  <p className="text-[10px] text-sky-700 dark:text-sky-400">استاد جایگزین: {s.substituteName}</p>
                                )}

                                {/* ثبت سریع حضور — برای جلسات گذشته یا امروز */}
                                {s.status !== 'canceled' && (
                                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                    {past ? (
                                      <>
                                        {(['present', 'late', 'absent', 'excused'] as const).map((st) => (
                                          <button
                                            key={st}
                                            type="button"
                                            disabled={marking === s.id}
                                            onClick={() => markAttendance(s, st)}
                                            title={`ثبت ${ATTENDANCE_LABELS[st]}`}
                                            className={cn(
                                              'text-[9px] rounded px-1.5 py-0.5 border transition-colors hover:opacity-80',
                                              s.attendance === st
                                                ? ATTENDANCE_COLORS[st]
                                                : 'border-input text-muted-foreground'
                                            )}
                                          >
                                            {ATTENDANCE_LABELS[st]}
                                          </button>
                                        ))}
                                        {s.attendance === 'late' && s.lateMin ? (
                                          <span className="text-[9px] text-amber-700 dark:text-amber-400">{faDigits(s.lateMin)}د تأخیر</span>
                                        ) : null}
                                      </>
                                    ) : (
                                      <span className="text-[9px] text-muted-foreground/60">حضور پس از کلاس</span>
                                    )}
                                  </div>
                                )}

                                {/* ابزارهای جلسه */}
                                <div className="flex items-center gap-1 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => openEdit(s)}
                                    className="text-[10px] text-muted-foreground hover:text-primary flex items-center gap-0.5"
                                    title="ویرایش جلسه"
                                  >
                                    <Pencil className="w-3 h-3" /> ویرایش
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setHistoryFor(s)}
                                    className="text-[10px] text-muted-foreground hover:text-primary flex items-center gap-0.5"
                                    title="تاریخچهٔ تغییرات"
                                  >
                                    <History className="w-3 h-3" /> تاریخچه
                                  </button>
                                  {s.status === 'canceled' && (
                                    <button
                                      type="button"
                                      onClick={() => openMakeup(s)}
                                      className="text-[10px] text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-0.5"
                                      title="ثبت جلسهٔ جبرانی"
                                    >
                                      <PlusCircle className="w-3 h-3" /> جبرانی
                                    </button>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </main>

      {/* ——— دیالوگ ویرایش جلسه ——— */}
      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>ویرایش جلسه</DialogTitle>
            <DialogDescription>
              {editing && `${editing.studentName} — ${formatJalaliLong(editing.date)}`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <JalaliDateInput value={editDate} onChange={setEditDate} label="تاریخ جلسه" />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-time">ساعت</Label>
                <Input id="edit-time" type="time" value={editTime} onChange={(e) => setEditTime(e.target.value)} className="num" />
              </div>
              <div className="space-y-1.5">
                <Label>مدت (دقیقه)</Label>
                <Select value={String(editDuration)} onValueChange={(v) => setEditDuration(parseInt(v, 10))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[45, 60, 90, 120].map((d) => (
                      <SelectItem key={d} value={String(d)}>{faDigits(d)} دقیقه</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-topics">موضوع</Label>
              <Textarea id="edit-topics" value={editTopics} onChange={(e) => setEditTopics(e.target.value)} rows={2} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-notes">یادداشت</Label>
              <Input id="edit-notes" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>وضعیت</Label>
                <Select value={editStatus} onValueChange={setEditStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="held">برگزار شد</SelectItem>
                    <SelectItem value="canceled">لغو</SelectItem>
                    <SelectItem value="makeup">جبرانی</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-sub">استاد جایگزین</Label>
                <Input id="edit-sub" value={editSub} onChange={(e) => setEditSub(e.target.value)} placeholder="خالی = استاد اصلی" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>انصراف</Button>
            <Button onClick={saveEdit} disabled={savingEdit} className="gap-1.5">
              {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
              ذخیره
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ——— دیالوگ جلسهٔ جبرانی ——— */}
      <Dialog open={Boolean(makeupFor)} onOpenChange={(open) => !open && setMakeupFor(null)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>ثبت جلسهٔ جبرانی</DialogTitle>
            <DialogDescription>
              {makeupFor && (
                <>
                  جبرانِ جلسهٔ لغوشدهٔ {formatJalali(makeupFor.date)} برای {makeupFor.studentName} — پیوند دو جلسه در گزارش‌ها حفظ می‌شود.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <JalaliDateInput value={makeupDate} onChange={setMakeupDate} label="تاریخ جبرانی" />
            <div className="space-y-1.5">
              <Label htmlFor="makeup-time">ساعت</Label>
              <Input id="makeup-time" type="time" value={makeupTime} onChange={(e) => setMakeupTime(e.target.value)} className="num" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="makeup-topics">موضوع</Label>
              <Textarea id="makeup-topics" value={makeupTopics} onChange={(e) => setMakeupTopics(e.target.value)} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMakeupFor(null)}>انصراف</Button>
            <Button onClick={saveMakeup} disabled={savingMakeup} className="gap-1.5">
              {savingMakeup ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlusCircle className="w-4 h-4" />}
              ثبت جبرانی
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ——— دیالوگ تاریخچهٔ جلسه ——— */}
      <Dialog open={Boolean(historyFor)} onOpenChange={(open) => !open && setHistoryFor(null)}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="w-4 h-4" />
              تاریخچهٔ تغییرات جلسه
            </DialogTitle>
            <DialogDescription>
              {historyFor && `${formatJalaliLong(historyFor.date)} — ${historyFor.studentName}`}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-80">
            {historyQuery.isLoading ? (
              <p className="text-sm text-muted-foreground py-4 text-center"><Loader2 className="w-4 h-4 animate-spin inline ml-1" /> در حال بارگذاری…</p>
            ) : (historyQuery.data?.history?.length || 0) === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">تغییری ثبت نشده — از وقتی این نسخه فعال شده، هر ویرایش اینجا می‌آید.</p>
            ) : (
              <div className="space-y-2">
                {historyQuery.data?.history.map((h) => (
                  <div key={h.id} className="rounded-lg border p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="outline" className="text-[10px]">{h.action}</Badge>
                      <span className="text-muted-foreground num">{formatJalali(h.at)}</span>
                    </div>
                    {h.detail && <p className="mt-1.5 leading-5">{h.detail}</p>}
                    {h.actorName && <p className="mt-0.5 text-muted-foreground">توسط {h.actorName}</p>}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  )
}
