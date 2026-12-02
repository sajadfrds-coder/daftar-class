'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithTimeout } from '@/lib/client'
import { computeGamify } from '@/lib/gamify'
import { makeT, type StudentLang } from '@/lib/student-i18n'
import {
  BookOpenCheck,
  Check,
  ChevronDown,
  Clock,
  Flame,
  Languages,
  Link2,
  Loader2,
  Lock,
  Mic,
  Paperclip,
  Send,
  Square,
  Star,
  Timer,
  Trash2,
  Trophy,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useToast } from '@/hooks/use-toast'
import { dueCountdownLabel, faDigits, formatJalali, relativeDayLabel } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { StudentViewData } from '@/lib/types'

interface Props {
  token: string
}

export default function StudentView({ token }: Props) {
  const qc = useQueryClient()

  // زبان صفحهٔ شاگرد — فارسی (پیش‌فرض) یا اسپانیایی
  const [lang, setLang] = useState<StudentLang>('fa')
  useEffect(() => {
    const saved = localStorage.getItem('dk-student-lang')
    if (saved === 'es' || saved === 'fa') setLang(saved)
  }, [])
  const t = makeT(lang)
  const toggleLang = () => {
    const next: StudentLang = lang === 'fa' ? 'es' : 'fa'
    setLang(next)
    localStorage.setItem('dk-student-lang', next)
  }

  const q = useQuery<StudentViewData>({
    queryKey: ['student-view', token],
    queryFn: async () => {
      const r = await fetchWithTimeout(`/api/student-view?s=${token}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || t('error'))
      return j as StudentViewData
    },
    retry: 2,
    // تلاش دوباره با فاصلهٔ بیشتر — قطعیهای لحظهای شبکه را خودکار پشت سر می‌گذارد
    retryDelay: (attempt) => Math.min(1500 * 2 ** attempt, 8000),
    staleTime: 30_000,
    // بازخورد استاد بدون رفرش دستی دیده شود:
    // هر بار که شاگرد به تب برگردد و هر ۶۰ ثانیه، دادهٔ تازه می‌آید
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ['student-view', token] })

  if (q.isLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </main>
    )
  }

  // فقط وقتی هیچ داده‌ای نداریم صفحهٔ خطا نشان بده؛
  // اگر رفرش پس‌زمینه روی اینترنت ضعیف شکست بخورد ولی دادهٔ قبلی داریم،
  // کار شاگرد (تیک‌ها و لینکی که نوشته) نباید پاک شود.
  if (!q.data) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="text-center space-y-3">
          <BookOpenCheck className="w-10 h-10 text-muted-foreground/40 mx-auto" />
          <p className="text-muted-foreground">
            {q.error instanceof Error ? q.error.message : lang === 'es' ? 'Enlace no válido' : 'لینک نامعتبر است'}
          </p>
          <p className="text-xs text-muted-foreground/70 leading-6">
            {lang === 'es' ? 'Si cambiaste la conexión, inténtalo otra vez.' : 'اگر اینترنت یا فیلترشکن‌ات را عوض کردی، دوباره تلاش کن.'}
          </p>
          <Button variant="outline" onClick={() => q.refetch()} className="gap-1.5">
            <Loader2 className="w-4 h-4" />
            {lang === 'es' ? 'Reintentar' : 'تلاش دوباره'}
          </Button>
        </div>
      </main>
    )
  }

  const data = q.data
  const now = new Date()

  // ——— امتیاز، سطح، زنجیره و نشان‌ها (گیمیفیکیشن) ———
  const gamify = computeGamify(
    data.tasks.map((task) => ({
      status: task.status,
      dueDate: task.dueDate,
      submission: task.submission
        ? { submittedAt: task.submission.submittedAt, quality: task.submission.quality }
        : null,
    }))
  )

  const submittedCount = data.tasks.filter((task) => task.submission).length
  const feedbackCount = data.tasks.filter((task) => task.submission?.feedback).length
  const qualities = data.tasks
    .map((task) => task.submission?.quality)
    .filter((qv): qv is number => typeof qv === 'number' && qv > 0)
  const avgQuality =
    qualities.length > 0
      ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
      : null

  // تکالیف فعال بالا می‌مانند؛ بررسی‌شده‌ها جمع می‌شوند تا صفحه کوتاه بماند
  const activeTasks = data.tasks.filter((task) => task.status !== 'checked')
  const checkedTasks = data.tasks.filter((task) => task.status === 'checked')

  const goalPct =
    data.monthlyGoalMinutes && data.monthlyGoalMinutes > 0
      ? Math.min(100, Math.round((data.monthPracticeMinutes / data.monthlyGoalMinutes) * 100))
      : null

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="bg-primary text-primary-foreground">
        <div className="max-w-xl mx-auto px-4 py-8 text-center relative">
          {/* تغییر زبان فارسی/اسپانیایی */}
          <button
            onClick={toggleLang}
            className="absolute top-0 left-0 inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs transition-colors"
            aria-label="language"
          >
            <Languages className="w-3.5 h-3.5" />
            {t('langToggle')}
          </button>

          <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center mx-auto mb-3">
            <BookOpenCheck className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">
            {t('welcome')} {data.name}!
          </h1>
          <p className="text-sm opacity-90 mt-1">
            {lang === 'es' ? 'Clase de español' : 'کلاس اسپانیایی'} {data.teacherName}
            {data.level ? ` — ${lang === 'es' ? 'nivel' : 'سطح'} ${data.level}` : ''}
          </p>

          {data.tasks.length > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/10 py-2">
                <p className="text-sm font-bold num">
                  {faDigits(submittedCount)}/{faDigits(data.tasks.length)}
                </p>
                <p className="text-[10px] opacity-80">{lang === 'es' ? 'entregadas' : 'تکلیف تحویل داده'}</p>
              </div>
              <div className="rounded-xl bg-white/10 py-2">
                <p className="text-sm font-bold num">{faDigits(feedbackCount)}</p>
                <p className="text-[10px] opacity-80">{lang === 'es' ? 'corregidas' : 'بازخورد استاد'}</p>
              </div>
              <div className="rounded-xl bg-white/10 py-2">
                <p className="text-sm font-bold num">{avgQuality !== null ? `${faDigits(avgQuality)}/۵` : '—'}</p>
                <p className="text-[10px] opacity-80">{lang === 'es' ? 'nota media' : 'میانگین کیفیت'}</p>
              </div>
            </div>
          )}

          {/* امتیاز، سطح و زنجیرهٔ تمرین */}
          <div className="mt-2 flex flex-wrap justify-center gap-1.5 text-[11px]">
            <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
              <Star className="w-3 h-3 fill-amber-300 text-amber-300" />
              {faDigits(gamify.points)} {t('yourPoints')} · {t('level')} {faDigits(gamify.level)}
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
              <Flame className="w-3 h-3" />
              {faDigits(gamify.streakDays)} {t('days')} {t('streak')}
            </span>
          </div>

          {/* نشان‌ها */}
          {gamify.badges.filter((b) => b.earned).length > 0 && (
            <div className="mt-2 flex flex-wrap justify-center gap-1">
              {gamify.badges
                .filter((b) => b.earned)
                .map((b) => (
                  <span
                    key={b.id}
                    title={b.label}
                    className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center text-sm"
                  >
                    {b.icon}
                  </span>
                ))}
            </div>
          )}

          {/* هدف تمرین ماهانه */}
          {goalPct !== null && (
            <div className="mt-3 max-w-xs mx-auto text-right">
              <p className="text-[11px] opacity-90 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Timer className="w-3 h-3" />
                  {t('monthlyGoal')}
                </span>
                <span className="num">
                  {faDigits(data.monthPracticeMinutes)}/{faDigits(data.monthlyGoalMinutes!)} {t('minutesDone')}
                </span>
              </p>
              <div className="h-1.5 rounded-full bg-white/20 overflow-hidden">
                <div className="h-full bg-white/80 rounded-full transition-all" style={{ width: `${goalPct}%` }} />
              </div>
            </div>
          )}

          {/* اتصال تلگرام: اعلانهای تکلیف، یادآوری و نمره همانجا میآید */}
          {data.telegramBotUsername && !data.telegramConnected && (
            <a
              href={`https://t.me/${data.telegramBotUsername}?start=${token}`}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/15 hover:bg-white/25 transition-colors px-4 py-2 text-sm"
            >
              <Send className="w-4 h-4 -rotate-45" />
              {lang === 'es' ? 'Activar avisos de Telegram' : 'فعال‌کردن اعلانهای تلگرام'}
            </a>
          )}
          {data.telegramConnected && (
            <p className="mt-3 text-xs opacity-80">
              {lang === 'es' ? 'Los avisos llegan a tu Telegram ✓' : 'اعلانهای تکلیف به تلگرامت میآید ✓'}
            </p>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
        {data.tasks.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">{t('noTasks')}</div>
        )}

        {activeTasks.map((task) => (
          <TaskCard
            // کلید بر اساس وضعیت واقعیِ سرور است نه «زمان رفرش»؛
            // این‌طوری رفرش پس‌زمینه چیزی که شاگرد تیک زده/نوشته را پاک نمی‌کند
            // و فقط بعد از تحویل موفق، کارت با دادهٔ تازه دوباره ساخته می‌شود.
            key={`${task.id}|${task.status}|${task.items.map((i) => (i.done ? 1 : 0)).join('')}|${task.submission?.submittedAt ?? '-'}`}
            task={task}
            token={token}
            now={now}
            lang={lang}
            t={t}
            onSaved={refresh}
          />
        ))}

        {checkedTasks.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger className="w-full group">
              <span className="flex items-center justify-center gap-1.5 h-11 rounded-2xl border bg-card text-sm text-muted-foreground hover:bg-muted/60 transition-colors">
                <ChevronDown className="w-4 h-4 transition-transform group-data-[state=open]:rotate-180" />
                {lang === 'es' ? 'Tareas corregidas' : 'تکالیف بررسی‌شده'} ({faDigits(checkedTasks.length)})
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 pt-3">
              {checkedTasks.map((task) => (
                <TaskCard
                  key={`${task.id}|checked|${task.items.map((i) => (i.done ? 1 : 0)).join('')}|${task.submission?.submittedAt ?? '-'}`}
                  task={task}
                  token={token}
                  now={now}
                  lang={lang}
                  t={t}
                  onSaved={refresh}
                />
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}

        <p className="text-center text-xs text-muted-foreground pt-4 pb-8 leading-6">
          {lang === 'es'
            ? 'Sube tus ejercicios a tu Google Drive y pega el enlace en la tarjeta.'
            : 'تکلیف‌ها را در گوگل درایو خودت آپلود کن و لینکش را در کارت تکلیف بگذار.'}
          <br />
          {lang === 'es' ? `${data.teacherName} los revisará.` : `${data.teacherName} همانجا بررسی‌اش می‌کند.`}
        </p>
      </main>
    </div>
  )
}

interface TaskCardProps {
  task: StudentViewData['tasks'][number]
  token: string
  now: Date
  lang: StudentLang
  t: (key: string) => string
  onSaved: () => Promise<unknown>
}

/** سختی آیتم به ستاره */
function DifficultyStars({ level }: { level: number }) {
  return (
    <span className="inline-flex gap-0.5 shrink-0" title="سختی">
      {[1, 2, 3].slice(0, level).map((i) => (
        <Star key={i} className="w-3 h-3 fill-amber-400 text-amber-400" />
      ))}
    </span>
  )
}

function TaskCard({ task, token, now, lang, t, onSaved }: TaskCardProps) {
  const { toast } = useToast()
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set(task.items.filter((i) => i.done).map((i) => i.id))
  )
  // خودارزیابی هر آیتم: 1=راحت 2=متوسط 3=سخت — از آخرین تحویل بازیابی می‌شود
  const [confidences, setConfidences] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {}
    for (const item of task.items) {
      if (item.confidence) initial[item.id] = item.confidence
    }
    return initial
  })
  const noteKey = `dk-note-${task.id}`
  // یادداشت شاگرد با قطع اینترنت پاک نمی‌شود — ذخیرهٔ خودکار لوکال
  const [note, setNote] = useState(() => {
    try {
      const saved = localStorage.getItem(noteKey)
      if (saved !== null && task.submission?.note !== saved) return saved
    } catch { /* لوکال‌استوریج پر است */ }
    return task.submission?.note || ''
  })
  const [driveLink, setDriveLink] = useState(task.submission?.driveLink || '')
  const [file, setFile] = useState<File | null>(null)
  const [audioFile, setAudioFile] = useState<File | null>(null)
  // زمان تمرین (دقیقه) — از تحویل قبلی بازیابی می‌شود
  const [practiceMinutes, setPracticeMinutes] = useState<string>(() =>
    task.submission?.practiceSeconds ? String(Math.round(task.submission.practiceSeconds / 60)) : ''
  )
  const [sending, setSending] = useState(false)

  // ذخیرهٔ خودکار یادداشت
  useEffect(() => {
    try {
      if (note) localStorage.setItem(noteKey, note)
      else localStorage.removeItem(noteKey)
    } catch { /* بی‌اهمیت */ }
  }, [note, noteKey])

  const dueDate = task.dueDate ? new Date(task.dueDate) : null
  // ★ انقضای مهلت: بعد از زمان تعیین‌شده توسط استاد، کارت قفل می‌شود
  // ★ تکلیف بررسی‌شده هم قفل است — نمره داده شده، تغییری پذیرفتنی نیست
  const locked = task.status === 'checked'
  // ★ تکلیف وابسته: تا تحویل تکلیف قبلی باز نمی‌شود
  const blocked = task.locked
  const expired = Boolean(dueDate && dueDate < now)
  const doneCount = checked.size

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const setConfidence = (id: string, level: number) => {
    setConfidences((prev) => {
      const next = { ...prev }
      if (next[id] === level) delete next[id]
      else next[id] = level
      return next
    })
  }

  const submit = async () => {
    setSending(true)
    try {
      const form = new FormData()
      form.append('token', token)
      form.append('taskId', task.id)
      form.append('itemIds', Array.from(checked).join(','))
      form.append('driveLink', driveLink.trim())
      form.append('note', note.trim())
      if (practiceMinutes && Number(practiceMinutes) > 0) {
        form.append('practiceMinutes', String(Math.min(600, Math.round(Number(practiceMinutes)))))
      }
      if (Object.keys(confidences).length > 0) {
        form.append('confidences', JSON.stringify(confidences))
      }
      if (file) form.append('file', file)
      if (audioFile) form.append('audio', audioFile)

      const r = await fetch('/api/student-view/submit', { method: 'POST', body: form })
      const j = (await r.json()) as { ok?: boolean; notified?: boolean; error?: string }
      if (!r.ok || !j.ok) throw new Error(j.error || (lang === 'es' ? 'No se pudo enviar' : 'ارسال ناموفق بود'))

      toast({
        title: task.submission ? (lang === 'es' ? '¡Actualizada!' : 'به‌روزرسانی شد!') : t('submittedOk'),
        description: j.notified
          ? lang === 'es' ? 'Tu profesor recibió un correo.' : 'به استادت ایمیل شد — منتظر بررسی‌اش باش.'
          : lang === 'es' ? 'Registrado para tu profesor.' : 'برای استادت ثبت شد — در دفتر کلاسش می‌بیندش.',
      })
      setFile(null)
      setAudioFile(null)
      // یادداشت تحویل شد — پیش‌نویس لوکال پاک شود
      try { localStorage.removeItem(noteKey) } catch { /* بی‌اهمیت */ }
      await onSaved()
    } catch (e) {
      toast({
        title: lang === 'es' ? 'No se envió' : 'ارسال نشد',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSending(false)
    }
  }

  const statusBadge = () => {
    if (blocked) {
      return (
        <Badge className="bg-amber-100 text-amber-800 shrink-0 hover:bg-amber-100 gap-1">
          <Lock className="w-3 h-3" />
          {t('statusLocked')}
        </Badge>
      )
    }
    if (task.status === 'checked') {
      return <Badge className="bg-emerald-100 text-emerald-800 shrink-0 hover:bg-emerald-100">{t('statusChecked')}</Badge>
    }
    if (task.submission) {
      return <Badge className="bg-teal-100 text-teal-800 shrink-0 hover:bg-teal-100">{t('statusSubmitted')}</Badge>
    }
    if (expired) {
      return <Badge className="bg-red-100 text-red-800 shrink-0 hover:bg-red-100">{lang === 'es' ? 'Vencida' : 'مهلت تمام شد'}</Badge>
    }
    return <Badge variant="secondary" className="shrink-0">{t('statusPending')}</Badge>
  }

  return (
    <div className="rounded-2xl border bg-card shadow-sm overflow-hidden">
      <div className="p-4 border-b bg-muted/40">
        <div className="flex items-start justify-between gap-2">
          <h2 className="font-bold leading-7">{task.title}</h2>
          {statusBadge()}
        </div>
        {dueDate && (
          <p
            className={cn(
              'text-xs mt-1 flex items-center gap-1',
              expired && task.status !== 'checked' ? 'text-destructive font-medium' : 'text-muted-foreground'
            )}
          >
            <Clock className="w-3 h-3" />
            {t('dueIn')}: {formatJalali(dueDate)} ({locked || task.submission ? relativeDayLabel(dueDate) : dueCountdownLabel(dueDate, now)})
          </p>
        )}
        <p className="text-xs text-muted-foreground mt-1 num">
          {faDigits(doneCount)} / {faDigits(task.items.length)} {lang === 'es' ? 'hechos' : 'مورد انجام شده'}
        </p>
      </div>

      <div className="p-4 space-y-4">
        {/* تکلیف وابسته — قفل تا تحویل تکلیف قبلی */}
        {blocked && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 text-sm leading-7 text-amber-800 dark:text-amber-300 flex items-start gap-2">
            <Lock className="w-4 h-4 shrink-0 mt-1" />
            <span>
              {t('lockedHint')}
              {task.lockedByTitle ? ` — «${task.lockedByTitle}»` : ''}
            </span>
          </div>
        )}

        {/* پیوستهای تمرین از استاد — حتی بعد از قفل شدن قابل دانلود */}
        {task.attachments.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Paperclip className="w-3 h-3" />
              {t('attach')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {task.attachments.map((a) => (
                <a
                  key={a.id}
                  href={`/api/files/${a.filePath}?download=1`}
                  download
                  className="h-8 px-3 rounded-full border border-dashed inline-flex items-center gap-1.5 text-xs hover:bg-accent transition-colors"
                >
                  <Paperclip className="w-3 h-3 shrink-0" />
                  {a.fileName}
                </a>
              ))}
            </div>
          </div>
        )}

        {/* چک‌لیست + خودارزیابی هر آیتم */}
        <div className="space-y-1.5">
          {task.items.map((item) => {
            const isChecked = checked.has(item.id)
            const itemDisabled = expired || locked || blocked
            const conf = confidences[item.id]
            return (
              <div
                key={item.id}
                className={cn(
                  'flex items-stretch rounded-xl border transition-colors',
                  isChecked ? 'bg-primary/10 border-primary/40' : 'border-transparent',
                  !itemDisabled && 'hover:bg-muted/40'
                )}
              >
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  disabled={itemDisabled}
                  aria-pressed={isChecked}
                  className={cn(
                    'flex-1 flex items-center gap-3 p-3 text-right rounded-xl transition-colors',
                    itemDisabled && 'opacity-60 cursor-not-allowed',
                    isChecked ? '' : 'hover:bg-muted/60 active:bg-muted'
                  )}
                >
                  <span
                    className={cn(
                      'w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors',
                      isChecked ? 'bg-primary border-primary text-primary-foreground' : 'border-input'
                    )}
                  >
                    {isChecked && <Check className="w-3.5 h-3.5" />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className={cn('text-sm leading-6 break-words', isChecked && 'text-muted-foreground line-through')}>
                      {item.text}
                    </span>
                    {item.difficulty ? <span className="ms-2"><DifficultyStars level={item.difficulty} /></span> : null}
                  </span>
                </button>

                {/* خودارزیابی: این مورد چطور بود؟ 😊😐😟 */}
                {!locked && !blocked && (
                  <div className="flex items-center gap-0.5 px-2 border-s border-dashed" title={t('confidence')}>
                    {([1, 2, 3] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setConfidence(item.id, lvl)}
                        className={cn(
                          'w-7 h-7 rounded-md text-base leading-none transition-transform',
                          conf === lvl ? 'bg-primary/15 scale-110' : 'opacity-40 hover:opacity-90'
                        )}
                        aria-label={lvl === 1 ? t('confEasy') : lvl === 2 ? t('confOk') : t('confHard')}
                      >
                        {lvl === 1 ? '😊' : lvl === 2 ? '😐' : '😟'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* بازخورد استاد + پاسخ صوتی */}
        {task.submission?.feedback && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 p-3 space-y-1">
            <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              {t('feedback')}
              {task.submission.quality ? (
                <span className="inline-flex gap-0.5">
                  {[1, 2, 3, 4, 5].map((qn) => (
                    <Star
                      key={qn}
                      className={cn(
                        'w-3 h-3',
                        qn <= (task.submission?.quality ?? 0)
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-muted-foreground/30'
                      )}
                    />
                  ))}
                </span>
              ) : null}
            </p>
            <p className="text-sm text-emerald-900 dark:text-emerald-200">{task.submission.feedback}</p>
          </div>
        )}
        {task.submission?.feedbackAudioPath && (
          <div className="rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-900 p-3 space-y-1">
            <p className="text-xs font-medium text-violet-800 dark:text-violet-300 flex items-center gap-2">
              <Mic className="w-3.5 h-3.5" />
              {t('feedbackAudio')}
            </p>
            <audio controls preload="metadata" src={`/api/files/${task.submission.feedbackAudioPath}`} className="w-full" dir="ltr" />
          </div>
        )}

        {/* تحویل — بعد از مهلت یا بررسی قفل است */}
        {expired ? (
          <div
            className={cn(
              'rounded-xl p-3 text-sm leading-7',
              task.submission
                ? 'bg-muted/60 border text-muted-foreground'
                : 'bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
            )}
          >
            {task.submission
              ? lang === 'es'
                ? 'La fecha límite pasó — tu entrega se muestra pero ya no se puede cambiar.'
                : 'مهلت این تکلیف گذشته است — تحویل ثبت‌شده‌ات نمایش داده می‌شود و دیگر قابل تغییر نیست.'
              : lang === 'es'
                ? 'La fecha límite terminó. Pide más tiempo a tu profesor.'
                : 'مهلت این تکلیف تمام شد و دیگر قابل تحویل نیست. اگر وقت بیشتری لازم داری، از استادت بخواه مهلت را تمدید کند.'}
          </div>
        ) : locked ? (
          task.submission && (
            <div className="rounded-xl bg-muted/60 border p-3 space-y-1.5">
              <p className="text-xs text-muted-foreground">
                {lang === 'es' ? 'Entregada' : 'تحویل ثبت‌شده'} {relativeDayLabel(task.submission.submittedAt)} —{' '}
                {lang === 'es' ? 'corregida por tu profesor' : 'این تکلیف بررسی و نمره‌گذاری شده'}
              </p>
              {task.submission.practiceSeconds ? (
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Timer className="w-3 h-3" />
                  {t('practiceMin')}: {faDigits(Math.round(task.submission.practiceSeconds / 60))} {t('minutes')}
                </p>
              ) : null}
              {task.submission.driveLink && (
                <a
                  href={task.submission.driveLink}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline underline-offset-4 flex items-center gap-1.5 break-all text-sm"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  {lang === 'es' ? 'Tu enlace de Drive' : 'لینک درایو تکلیفت'}
                </a>
              )}
              {task.submission.note && (
                <p className="text-sm text-muted-foreground">«{task.submission.note}»</p>
              )}
              {task.submission.audioPath && (
                <div className="pt-1">
                  <p className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                    <Mic className="w-3 h-3" />
                    {lang === 'es' ? 'Tu grabación' : 'صدای ضبط‌شدهٔ تو'}
                  </p>
                  <audio controls preload="metadata" src={`/api/files/${task.submission.audioPath}`} className="w-full" dir="ltr" />
                </div>
              )}
            </div>
          )
        ) : blocked ? null : (
          <div className="space-y-2.5">
          <div className="relative">
            <Link2 className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              dir="ltr"
              className="text-left pr-9 text-sm"
              value={driveLink}
              onChange={(e) => setDriveLink(e.target.value)}
              placeholder={t('driveLinkPh')}
            />
          </div>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('notePh')}
            rows={2}
            className="text-sm"
          />
          <p className="text-[10px] text-muted-foreground/70 -mt-1">
            {lang === 'es' ? '⌨ se guarda automáticamente' : 'ذخیرهٔ خودکار فعال است — با قطعی اینترنت پاک نمی‌شود'}
          </p>

          {/* زمان تمرین */}
          <div className="flex items-center gap-2">
            <Timer className="w-4 h-4 text-muted-foreground shrink-0" />
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              max={600}
              value={practiceMinutes}
              onChange={(e) => setPracticeMinutes(e.target.value)}
              placeholder={t('practiceMin')}
              className="text-sm w-32"
            />
            <span className="text-xs text-muted-foreground">{t('minutes')}</span>
            <div className="flex gap-1 ms-auto">
              {[10, 20, 30].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPracticeMinutes(String(m))}
                  className="h-8 px-2.5 rounded-lg border text-xs text-muted-foreground hover:bg-accent transition-colors"
                >
                  {faDigits(m)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <label className="flex-1">
              <input
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                accept="image/*,application/pdf,audio/*,.docx,.xlsx,.zip,.txt"
              />
              <span
                className="h-10 rounded-lg border flex items-center justify-center gap-2 text-sm text-muted-foreground cursor-pointer hover:bg-accent transition-colors"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const input = (e.currentTarget.parentElement as HTMLElement)?.querySelector('input')
                    input?.click()
                  }
                }}
              >
                <Paperclip className="w-4 h-4" />
                <span className="truncate max-w-40">
                  {file ? file.name : task.submission?.fileName || (lang === 'es' ? 'o envía el archivo' : 'یا فایل را مستقیم بفرست')}
                </span>
              </span>
            </label>
            <Button onClick={submit} disabled={sending} className="gap-1.5 px-6">
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {task.submission ? (lang === 'es' ? 'Actualizar' : 'به‌روزرسانی') : t('submit')}
            </Button>
          </div>

          {/* ضبط صدا — تمرین تلفظ با نمایش موج صدا */}
          <AudioRecorder
            value={audioFile}
            onChange={setAudioFile}
            existingAudio={task.submission?.audioPath || null}
            lang={lang}
          />
          </div>
        )}
      </div>
    </div>
  )
}

/** ضبط صدای تمرین تلفظ با نمایش موج صدا (شاگرد میکروفن را روشن میکند، میخواند و میفرستد) */
function AudioRecorder({
  value,
  onChange,
  existingAudio,
  lang,
}: {
  value: File | null
  onChange: (f: File | null) => void
  existingAudio: string | null
  lang: StudentLang
}) {
  const [recording, setRecording] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const supported =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    (navigator.mediaDevices?.getUserMedia != null)

  if (!supported) return null

  /** رسم موج صدا روی کانواس — بازخورد زندهٔ میکروفن */
  const drawWave = () => {
    const canvas = canvasRef.current
    const analyser = analyserRef.current
    if (!canvas || !analyser) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const data = new Uint8Array(analyser.frequencyBinCount)
    const loop = () => {
      analyser.getByteTimeDomainData(data)
      const w = canvas.width
      const h = canvas.height
      ctx.clearRect(0, 0, w, h)
      // خط وسط
      ctx.strokeStyle = 'rgba(124,58,237,0.25)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, h / 2)
      ctx.lineTo(w, h / 2)
      ctx.stroke()
      // موج
      ctx.strokeStyle = '#7c3aed'
      ctx.lineWidth = 2
      ctx.beginPath()
      const step = w / data.length
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128
        const y = (h / 2) + v * (h / 2 - 2)
        if (i === 0) ctx.moveTo(0, y)
        else ctx.lineTo(i * step, y)
      }
      ctx.stroke()
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
  }

  const cleanup = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    analyserRef.current = null
    try { audioCtxRef.current?.close() } catch { /* بی‌اهمیت */ }
    audioCtxRef.current = null
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
  }

  useEffect(() => cleanup, [])

  const start = async () => {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      const chunks: Blob[] = []
      mediaRecorderRef.current = rec
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        cleanup()
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
        const url = URL.createObjectURL(blob)
        setPreviewUrl(url)
        onChange(new File([blob], 'voice-practice.webm', { type: blob.type }))
      }
      rec.start()
      setRecording(true)
      setElapsed(0)
      timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000)

      // آنالایزر برای نمایش موج
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        const audioCtx = new AudioCtx()
        audioCtxRef.current = audioCtx
        const source = audioCtx.createMediaStreamSource(stream)
        const analyser = audioCtx.createAnalyser()
        analyser.fftSize = 512
        source.connect(analyser)
        analyserRef.current = analyser
        // تنظیم ابعاد کانواس بعد از رندر
        requestAnimationFrame(() => {
          const canvas = canvasRef.current
          if (canvas) {
            canvas.width = canvas.offsetWidth * 2
            canvas.height = 80
          }
          drawWave()
        })
      } catch { /* نمایش موج اختیاری است — ضبط ادامه دارد */ }
    } catch {
      setError(lang === 'es' ? 'No hay acceso al micrófono.' : 'میکروفن در دسترس نیست — اجازهٔ میکروفن را در مرورگر بده.')
    }
  }

  const stop = () => {
    mediaRecorderRef.current?.stop()
    setRecording(false)
  }

  const discard = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)
    setElapsed(0)
    onChange(null)
  }

  return (
    <div className="rounded-xl border border-dashed p-3 space-y-2">
      <p className="text-xs text-muted-foreground flex items-center gap-1">
        <Mic className="w-3.5 h-3.5" />
        {lang === 'es' ? 'Pronunciación: graba y envía (opcional)' : 'تمرین تلفظ: صدا بگیر و بفرست (اختیاری)'}
      </p>

      {/* نمایش موج صدا حین ضبط */}
      {recording && (
        <div className="space-y-1">
          <canvas ref={canvasRef} className="w-full h-10 rounded-lg bg-muted/50" />
          <p className="text-[11px] text-red-600 dark:text-red-400 text-center num">
            ● {String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}
          </p>
        </div>
      )}

      {previewUrl || value ? (
        <div className="space-y-2">
          <audio controls src={previewUrl || undefined} className="w-full" dir="ltr" />
          <button
            type="button"
            onClick={discard}
            className="text-xs text-muted-foreground hover:text-destructive flex items-center gap-1"
          >
            <Trash2 className="w-3 h-3" />
            {lang === 'es' ? 'Borrar grabación' : 'حذف ضبط'}
          </button>
        </div>
      ) : existingAudio && !recording ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {lang === 'es' ? 'Grabación anterior (graba otra vez para reemplazar):' : 'ضبط قبلی (برای جایگزینی، دوباره ضبط کن):'}
          </p>
          <audio controls preload="metadata" src={`/api/files/${existingAudio}`} className="w-full" dir="ltr" />
        </div>
      ) : null}

      {!previewUrl && !value && !recording && (
        <button
          type="button"
          onClick={start}
          className="h-10 rounded-lg border flex items-center justify-center gap-2 text-sm w-full transition-colors text-muted-foreground hover:bg-accent"
        >
          <Mic className="w-4 h-4" />
          {lang === 'es' ? 'Grabar' : 'شروع ضبط'}
        </button>
      )}
      {recording && (
        <button
          type="button"
          onClick={stop}
          className="h-10 rounded-lg border flex items-center justify-center gap-2 text-sm w-full transition-colors bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300"
        >
          <Square className="w-4 h-4 fill-current" />
          {lang === 'es' ? 'Parar y adjuntar' : 'توقف و ضمیمه‌کردن'}
        </button>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
