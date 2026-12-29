'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import { fetchWithTimeout } from '@/lib/client'
import { computeGamify } from '@/lib/gamify'
import { makeT, type StudentLang } from '@/lib/student-i18n'
import { ChatLinkify } from '@/components/teacher/chat-dialog'
import StudentExtras from './student-extras'
import {
  flushPendingSubmissions,
  savePendingSubmission,
  removePendingSubmission,
  saveChecks,
  loadChecks,
  clearChecks,
  listPendingCount,
} from '@/lib/offline-queue'
import {
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  Check,
  ChevronDown,
  Clock,
  Download,
  Flame,
  Languages,
  Library,
  Link2,
  Loader2,
  Lock,
  MessageSquareHeart,
  Mic,
  Moon,
  Paperclip,
  Search,
  Send,
  Smartphone,
  Square,
  Star,
  Timer,
  Trash2,
  Trophy,
  Undo2,
  UsersRound,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useToast } from '@/hooks/use-toast'
import { dueCountdownLabel, faDigits, formatJalali, relativeDayLabel } from '@/lib/jalali'
import { formatBytes } from '@/lib/drive-bulk-core'
import { webSubmitFileError, WEB_SUBMIT_MAX_FILES } from '@/lib/web-submit-core'
import { cn } from '@/lib/utils'
import type { ResourceDTO, StudentViewData } from '@/lib/types'

interface Props {
  token: string
}

export default function StudentView({ token }: Props) {
  const qc = useQueryClient()
  const { theme, setTheme } = useTheme()

  // دکمهٔ نصب اپ (PWA) — وقتی مرورگر آمادهٔ نصب باشد
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void> } | null>(null)
  // تعداد تحویلهای در صف آفلاین
  const [pendingCount, setPendingCount] = useState(0)

  // زبان صفحهٔ شاگرد — فارسی (پیش‌فرض) یا اسپانیایی
  const [lang, setLang] = useState<StudentLang>('fa')
  useEffect(() => {
    const saved = localStorage.getItem('dk-student-lang')
    // دور ۵۱ — زبانِ ذخیره‌شده پس از mount خوانده می‌شود تا با HTML سرور ناسازگار نشود
    // eslint-disable-next-line react-hooks/set-state-in-effect -- خواندن زبان ذخیره‌شده پس از mount؛ lazy-initializer با SSR ناسازگار است
    if (saved === 'es' || saved === 'fa') setLang(saved)
  }, [])
  const t = useMemo(() => makeT(lang), [lang])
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

  const refresh = useCallback(
    () => qc.invalidateQueries({ queryKey: ['student-view', token] }),
    [qc, token]
  )

  // ——— PWA: رویداد «نصب اپ» مرورگر را می‌گیریم تا دکمه نشان دهیم ———
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      try {
        setInstallPrompt(e as unknown as { prompt: () => Promise<void> })
      } catch { /* بی‌اهمیت */ }
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  // ——— آفلاین: به‌محض وصل شدن اینترنت، تحویل‌های در صف خودکار می‌روند ———
  useEffect(() => {
    const flush = async () => {
      const sent = await flushPendingSubmissions()
      if (sent > 0) refresh()
      setPendingCount(0)
    }
    if (navigator.onLine) flush().catch(() => {})
    else {
      // دور ۵۱ — شمار صف آفلاین پس از mount از IndexedDB خوانده می‌شود
      // eslint-disable-next-line react-hooks/set-state-in-effect -- شمار صف آفلاین فقط پس از mount از IndexedDB معلوم می‌شود
      setPendingCount(listPendingCount())
    }
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
  }, [])

  const doInstall = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
    } catch { /* بی‌اهمیت */ }
    setInstallPrompt(null)
  }

  // محاسبات سنگین صفحه فقط با تغییر دادهٔ سرور دوباره اجرا می‌شوند —
  // نه با هر رندر (ورودی زدن، تیک‌ها، رفرش‌های پس‌زمینهٔ ۶۰ ثانیه‌ای)
  const derived = useMemo(() => {
    const data = q.data
    if (!data) return null
    // ——— گیت دسترسی‌های تفصیلی (نسخهٔ ۱۴) — بخشِ خاموش‌شدهٔ استاد نمایش داده نمی‌شود ———
    const can = (key: string) => !data.permissions || data.permissions[key] !== false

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

    return { can, gamify, submittedCount, feedbackCount, avgQuality, activeTasks, checkedTasks, goalPct }
  }, [q.data])

  if (q.isLoading) {
    // اسکلت صفحه — روی اینترنت کند ساختار صفحه دیده می‌شود، نه فقط یک چرخنده
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <header className="h-56 bg-primary/80" />
        <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
          <div className="h-24 rounded-2xl bg-muted animate-pulse" />
          <div className="h-56 rounded-2xl bg-muted animate-pulse" />
          <div className="h-56 rounded-2xl bg-muted animate-pulse" />
        </main>
      </div>
    )
  }

  // فقط وقتی هیچ داده‌ای نداریم صفحهٔ خطا نشان بده؛
  // اگر رفرش پس‌زمینه روی اینترنت ضعیف شکست بخورد ولی دادهٔ قبلی داریم،
  // کار شاگرد (تیک‌ها و لینکی که نوشته) نباید پاک شود.
  if (!q.data || !derived) {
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
  const { can, gamify, submittedCount, feedbackCount, avgQuality, activeTasks, checkedTasks, goalPct } = derived

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="bg-primary text-primary-foreground">
        <div className="max-w-xl mx-auto px-4 py-8 text-center relative">
          {/* تغییر زبان + حالت شب */}
          <div className="absolute top-0 left-0 flex gap-1.5">
            <button
              onClick={toggleLang}
              className="inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs transition-colors"
              aria-label="language"
            >
              <Languages className="w-3.5 h-3.5" />
              {t('langToggle')}
            </button>
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 transition-colors"
              aria-label="حالت شب"
              title={lang === 'es' ? 'Modo noche' : 'حالت شب'}
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* نصب اپ روی گوشی */}
          {installPrompt && (
            <button
              onClick={doInstall}
              className="absolute top-0 right-0 inline-flex items-center gap-1 rounded-full bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5" />
              {lang === 'es' ? 'Instalar app' : 'نصب اپ'}
            </button>
          )}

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

          {/* امتیاز، سطح، زنجیره و رتبهٔ ماه */}
          <div className="mt-2 flex flex-wrap justify-center gap-1.5 text-[11px]">
            {can('progreso') && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
                <Star className="w-3 h-3 fill-amber-300 text-amber-300" />
                {faDigits(gamify.points)} {t('yourPoints')} · {t('level')} {faDigits(gamify.level)}
              </span>
            )}
            {can('progreso') && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
                <Flame className="w-3 h-3" />
                {faDigits(gamify.streakDays)} {t('days')} {t('streak')}
              </span>
            )}
            {can('progreso') && data.monthRank && data.monthRank.total > 1 && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 flex items-center gap-1">
                <Trophy className="w-3 h-3" />
                {lang === 'es' ? 'Puesto' : 'رتبهٔ'} {faDigits(data.monthRank.rank)} {lang === 'es' ? 'de' : 'از'}{' '}
                {faDigits(data.monthRank.total)} {lang === 'es' ? 'este mes' : 'این ماه'}
              </span>
            )}
          </div>

          {/* نشان‌ها */}
          {can('progreso') && gamify.badges.filter((b) => b.earned).length > 0 && (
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
          {can('progreso') && goalPct !== null && (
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
              {lang === 'es' ? 'Los avisos llegan a tu Telegram ✓ — envía /tareas para ver tus tareas' : 'اعلانهای تکلیف به تلگرامت میآید ✓ — دستور /tareas را هم بفرست تا تکالیفت را همانجا ببینی.'}
            </p>
          )}

          {data.googleDrive?.connected && (
            <p className="mt-1.5 text-xs opacity-80">
              {lang === 'es'
                ? `Google Drive conectado ✓ — tus entregas se guardan también en tu Drive (${data.googleDrive.filesCount})`
                : `گوگل درایو وصل است ✓ — هر تحویلت خودکار در درایو خودت هم ذخیره می‌شود (${data.googleDrive.filesCount} فایل تا الان)`}
            </p>
          )}
          {data.googleDrive && !data.googleDrive.connected && data.telegramConnected && (
            <p className="mt-1.5 text-xs opacity-70">
              {lang === 'es'
                ? 'Puedes conectar tu Google Drive desde el bot (Ajustes → Google Drive) para guardar tus entregas también allí.'
                : 'می‌توانی گوگل درایو خودت را از ربات وصل کنی (تنظیمات ← گوگل درایو) تا تکالیفت هم در درایوی خودت بماند.'}
            </p>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
        {/* ——— گیت دسترسی‌ها (نسخهٔ ۱۴) — استاد می‌تواند بخش‌ها را برای این شاگرد خاموش کند ——— */}
        {can('clase') && (data.upcomingSessions?.length ?? 0) > 0 && (
          <div className="rounded-2xl border bg-card p-4 space-y-3">
            <p className="text-sm font-semibold flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-primary" />
              {lang === 'es' ? 'Próximas clases' : 'کلاس‌های پیشِ رو'}
            </p>
            <div className="space-y-2.5">
              {data.upcomingSessions!.map((s) => {
                const d = new Date(s.date)
                const status =
                  s.confirmStatus === 'confirmed'
                    ? { cls: 'text-emerald-600 dark:text-emerald-400', label: lang === 'es' ? 'Confirmado ✓' : 'تایید شد ✓' }
                    : s.confirmStatus === 'pending'
                      ? { cls: 'text-amber-600 dark:text-amber-400', label: lang === 'es' ? 'Esperando tu confirmación' : 'در انتظار تایید تو' }
                      : s.confirmStatus === 'resched'
                        ? { cls: 'text-sky-600 dark:text-sky-400', label: lang === 'es' ? 'Propuesta enviada' : 'پیشنهاد زمان ثبت شد' }
                        : { cls: 'text-muted-foreground', label: '' }
                return (
                  <div key={s.id} className="rounded-xl border bg-background/60 px-3.5 py-2.5 text-sm">
                    <p className="font-medium">
                      {relativeDayLabel(d)} — {formatJalali(d)} · {faDigits(String(d.getHours()).padStart(2, '0'))}:{faDigits(String(d.getMinutes()).padStart(2, '0'))}
                      <span className="text-muted-foreground font-normal"> ({faDigits(s.durationMin)} دقیقه)</span>
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">{s.topics}</p>
                    {status.label && <p className={`text-xs mt-1 font-medium ${status.cls}`}>{status.label}</p>}
                  </div>
                )
              })}
            </div>
            {(data.upcomingSessions?.some((s) => s.confirmStatus === 'pending') ?? false) && (
              <p className="text-[11px] text-muted-foreground leading-5">
                {lang === 'es'
                  ? 'Confirma desde el bot de Telegram (comando /clase) para que la clase quede registrada en tu perfil.'
                  : 'برای نهایی‌شدن کلاس در پروفایلت، از ربات تلگرام (دستور /clase) تاییدش کن.'}
              </p>
            )}
          </div>
        )}

        {/* بخش‌های جدید: آزمون، فلش‌کارت، مالی، دستیار AI */}
        <StudentExtras token={token} name={data.name} level={data.level} perms={data.permissions} />

        {/* نظرسنجی جلسهٔ اخیر — فقط ۱۰ روز بعد کلاس */}
        {can('clase') && data.feedbackRequest && (
          <SessionSurvey token={token} request={data.feedbackRequest} lang={lang} onDone={refresh} />
        )}

        {/* تحویلهای در صف آفلاین */}
        {pendingCount > 0 && (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <Clock className="w-4 h-4 shrink-0" />
            {lang === 'es'
              ? `${pendingCount} entrega(s) guardada(s) — se enviarán cuando haya internet.`
              : `${faDigits(pendingCount)} تحویل در صف ذخیره شده — به‌محض وصل شدن اینترنت خودکار ارسال می‌شود.`}
          </div>
        )}

        {!can('tasks') && (
          <div className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground text-center">
            بخش تکالیف فعلاً برای تو فعال نیست — از استادت بخواه بازش کند.
          </div>
        )}
        {can('tasks') && data.tasks.length === 0 && (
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
                  lang={lang}
                  t={t}
                  onSaved={refresh}
                />
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}

        {/* کتابخانهٔ منابع کلاس — جست‌وجو و دانلود */}
        <ResourceLibrary lang={lang} token={token} />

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
  lang: StudentLang
  t: (key: string) => string
  onSaved: () => Promise<unknown>
}

/** نظرسنجی کوتاه جلسهٔ اخیر — امتیاز ۱-۵ و توضیح اختیاری */
const SessionSurvey = memo(function SessionSurvey({
  token,
  request,
  lang,
  onDone,
}: {
  token: string
  request: { sessionId: string; date: string; topics: string }
  lang: StudentLang
  onDone: () => Promise<unknown>
}) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const { toast } = useToast()

  const send = async () => {
    if (rating < 1 || sending) return
    setSending(true)
    try {
      const r = await fetch('/api/session-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, sessionId: request.sessionId, rating, comment: comment.trim() || undefined }),
      })
      const j = (await r.json()) as { ok?: boolean; error?: string }
      if (!r.ok || !j.ok) throw new Error(j.error || 'ثبت نظر ناموفق بود')
      toast({
        title: lang === 'es' ? '¡Gracias!' : 'ممنون از نظریت!',
        description: lang === 'es' ? 'Tu profe lo verá.' : 'استادت می‌بیندش.',
      })
      await onDone()
    } catch (e) {
      toast({
        title: lang === 'es' ? 'No se guardó' : 'ثبت نشد',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="rounded-2xl border border-pink-200 dark:border-pink-900 bg-pink-50/60 dark:bg-pink-950/30 p-4 space-y-3">
      <p className="text-sm font-medium flex items-center gap-2 text-pink-800 dark:text-pink-300">
        <MessageSquareHeart className="w-4 h-4" />
        {lang === 'es' ? '¿Cómo estuvo la última clase?' : 'کلاس آخر چطور بود؟'}
      </p>
      <p className="text-xs text-muted-foreground">{request.topics} — {formatJalali(request.date)}</p>
      <div className="flex items-center justify-center gap-1.5" dir="ltr">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setRating(n)}
            className="transition-transform hover:scale-110"
            aria-label={`${n} از ۵`}
          >
            <Star
              className={cn(
                'w-7 h-7',
                n <= rating ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/30'
              )}
            />
          </button>
        ))}
      </div>
      {rating >= 4 && (
        <Input
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={lang === 'es' ? '¿Qué te gustó más? (opcional)' : 'چه چیزی بیشتر خوشت آمد؟ (اختیاری)'}
          maxLength={300}
          className="text-sm"
        />
      )}
      {rating > 0 && rating <= 3 && (
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={lang === 'es' ? '¿Qué podemos mejorar? (opcional)' : 'چی را بهتر کنیم؟ (اختیاری)'}
          rows={2}
          maxLength={500}
          className="text-sm"
        />
      )}
      <Button onClick={send} disabled={sending || rating < 1} className="w-full gap-1.5">
        {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        {lang === 'es' ? 'Enviar opinión' : 'ثبت نظر'}
      </Button>
    </div>
  )
})

/** کتابخانهٔ منابع کلاس — جست‌وجو و دانلود برای شاگرد */
const ResourceLibrary = memo(function ResourceLibrary({ lang, token }: { lang: StudentLang; token: string }) {
  const [q, setQ] = useState('')
  // جست‌وجو با تأخیر ۳۰۰ میلی‌ثانیه — نه یک درخواست تازه به ازای هر کلید
  const [debouncedQ, setDebouncedQ] = useState('')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q.trim()), 300)
    return () => clearTimeout(id)
  }, [q])

  const query = useQuery<{ resources: ResourceDTO[] }>({
    queryKey: ['student-resources', debouncedQ],
    queryFn: async () => {
      const r = await fetchWithTimeout(`/api/resources${debouncedQ ? `?q=${encodeURIComponent(debouncedQ)}` : ''}`)
      if (!r.ok) throw new Error('خطا')
      return (await r.json()) as { resources: ResourceDTO[] }
    },
    enabled: open,
    staleTime: 60_000,
    retry: 1,
  })

  const resources = query.data?.resources ?? []

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="w-full group">
        <span className="flex items-center justify-center gap-1.5 h-11 rounded-2xl border bg-card text-sm text-muted-foreground hover:bg-muted/60 transition-colors">
          <Library className="w-4 h-4" />
          {lang === 'es' ? 'Biblioteca de la clase' : 'کتابخانهٔ کلاس'}
          <ChevronDown className="w-4 h-4 transition-transform group-data-[state=open]:rotate-180" />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2.5 pt-3">
        <div className="relative">
          <Search className="w-4 h-4 text-muted-foreground absolute right-3 top-1/2 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={lang === 'es' ? 'Buscar…' : 'جست‌وجو در جزوه‌ها…'}
            className="pr-9 text-sm"
          />
        </div>
        {query.isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="w-5 h-5 text-primary animate-spin" />
          </div>
        ) : query.isError ? (
          // خطای شبکه — به‌جای «چیزی پیدا نشد» دکمهٔ تلاش دوباره نشان بده
          <div className="text-center py-4 space-y-2">
            <p className="text-xs text-muted-foreground">
              {lang === 'es' ? 'No se pudo cargar la biblioteca.' : 'کتابخانه بارگذاری نشد — اینترنت را چک کن.'}
            </p>
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>
              {lang === 'es' ? 'Reintentar' : 'تلاش دوباره'}
            </Button>
          </div>
        ) : resources.length === 0 ? (
          <p className="text-xs text-muted-foreground text-center py-4">
            {q
              ? lang === 'es' ? 'No hay resultados' : 'چیزی پیدا نشد'
              : lang === 'es' ? 'Aún no hay materiales' : 'هنوز منبعی منتشر نشده'}
          </p>
        ) : (
          resources.map((r) => (
            <div key={r.id} className="rounded-xl border bg-card p-3 flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                <BookOpen className="w-4 h-4 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate" title={r.title}>{r.title}</p>
                {r.description && (
                  <p className="text-xs text-muted-foreground leading-5 line-clamp-2">{r.description}</p>
                )}
              </div>
              <a
                href={`/api/files/${r.filePath}?download=1&s=${token}`}
                download
                className="w-8 h-8 rounded-lg border flex items-center justify-center text-muted-foreground hover:bg-accent transition-colors shrink-0"
                title={lang === 'es' ? 'Descargar' : 'دانلود'}
              >
                <Download className="w-4 h-4" />
              </a>
            </div>
          ))
        )}
      </CollapsibleContent>
    </Collapsible>
  )
})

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

// با memo، رفرش‌های ۶۰ثانیه‌ای که داده را عوض نکرده‌اند کارت‌ها را دوباره رندر نمی‌کنند
const TaskCard = memo(function TaskCard({ task, token, lang, t, onSaved }: TaskCardProps) {
  const { toast } = useToast()
  // زمان فعلی فقط وقتی کارت واقعاً رندر می‌شود تازه می‌شود
  const now = new Date()
  // تیک‌ها — اول از آخرین دادهٔ سرور؛ اگر لوکال جدیدتر باشد (آفلاین)، همان
  const [checked, setChecked] = useState<Set<string>>(() => {
    const local = loadChecks(task.id)
    const fromServer = new Set(task.items.filter((i) => i.done).map((i) => i.id))
    if (local && !task.submission) {
      // تیک‌های آفلاین: فقط آیتم‌های همین تکلیف
      return new Set(local.itemIds.filter((id) => task.items.some((i) => i.id === id)))
    }
    return fromServer
  })
  // خودارزیابی هر آیتم: 1=راحت 2=متوسط 3=سخت — از آخرین تحویل بازیابی می‌شود
  const [confidences, setConfidences] = useState<Record<string, number>>(() => {
    const local = loadChecks(task.id)
    if (local && !task.submission && local.confidences) return local.confidences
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
  // دور ۸۷ — تحویلِ چندفایلی: تا ۱۰ فایل همزمان؛ مرزِ هر فایل (۱۰MB + فهرستِ
  // انواع) سمتِ مرورگر همان سرور است تا خطا فوری و فارسی باشد
  const [files, setFiles] = useState<File[]>([])
  const [fileErr, setFileErr] = useState<string | null>(null)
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
      // ذخیرهٔ محلی — با قطع اینترنت/رفرش پاک نمی‌شود
      if (!task.submission) saveChecks(task.id, [...next], confidences)
      return next
    })
  }

  const setConfidence = (id: string, level: number) => {
    setConfidences((prev) => {
      const next = { ...prev }
      if (next[id] === level) delete next[id]
      else next[id] = level
      if (!task.submission) saveChecks(task.id, [...checked], next)
      return next
    })
  }

  // دور ۸۷ — افزودنِ فایل‌ها به دسته: سقفِ تعداد + مرزِ حجم/نوع (هستهٔ خالص،
  // همان پیام‌های فارسیِ سرور)؛ فایلِ نامعتبر رد می‌شود و بقیه می‌مانند
  const addFiles = (picked: File[]) => {
    if (picked.length === 0) return
    setFileErr(null)
    const next = [...files]
    for (const f of picked) {
      if (next.length >= WEB_SUBMIT_MAX_FILES) {
        setFileErr(`حداکثر ${faDigits(WEB_SUBMIT_MAX_FILES)} فایل در هر تحویل می‌شود فرستاد`)
        break
      }
      const err = webSubmitFileError(f.size, f.type || '')
      if (err) {
        setFileErr(`${f.name || 'فایل'}: ${err}`)
        continue
      }
      next.push(f)
    }
    setFiles(next)
  }

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx))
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
      // دور ۸۷ — همهٔ فایل‌های دسته با کلیدِ «files» (چندتایی)؛ کلیدِ قدیمیِ
      // «file» هم سمتِ سرور هنوز پذیرفته می‌شود (کلاینت‌های کش‌شده)
      for (const f of files) form.append('files', f)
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
      setFiles([])
      setFileErr(null)
      setAudioFile(null)
      // تحویل شد — پیش‌نویس لوکال و تیک‌های ذخیره‌شده پاک می‌شوند
      try { localStorage.removeItem(noteKey) } catch { /* بی‌اهمیت */ }
      removePendingSubmission(task.id)
      clearChecks(task.id)
      await onSaved()
    } catch (e) {
      // ★ آفلاین: تحویل محلی ذخیره می‌شود — با وصل شدن اینترنت خودکار می‌رود
      const offline = typeof navigator !== 'undefined' && !navigator.onLine
      if (offline && files.length === 0 && !audioFile) {
        savePendingSubmission({
          token,
          taskId: task.id,
          itemIds: Array.from(checked),
          driveLink: driveLink.trim(),
          note: note.trim(),
          practiceMinutes: practiceMinutes ? Number(practiceMinutes) : undefined,
          confidences,
        })
        toast({
          title: lang === 'es' ? 'Sin internet — guardado' : 'اینترنت نیست — ذخیره شد',
          description:
            lang === 'es'
              ? 'Se enviará automáticamente cuando vuelvas a tener conexión.'
              : 'به‌محض وصل شدن اینترنت، خودکار برای استادت ارسال می‌شود.',
        })
      } else {
        toast({
          title: lang === 'es' ? 'No se envió' : 'ارسال نشد',
          description: e instanceof Error ? e.message : undefined,
          variant: 'destructive',
        })
      }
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
    // دور ۸۱ — تحویلِ برگشتی برای اصلاح: نشانِ مجزا تا شاگرد بداند دوباره باید بفرستد
    if (task.submission?.returnedAt) {
      return (
        <Badge className="bg-amber-100 text-amber-800 shrink-0 hover:bg-amber-100 gap-1">
          <Undo2 className="w-3 h-3" />
          {lang === 'es' ? 'Para corregir' : 'برگشت برای اصلاح'}
        </Badge>
      )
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
        {/* هم‌تمرینی‌های تمرین جفتی */}
        {task.pairPartners && task.pairPartners.length > 0 && (
          <div className="mt-1.5 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-900 px-2.5 py-1.5 text-xs text-violet-800 dark:text-violet-300 flex items-center gap-1.5">
            <UsersRound className="w-3.5 h-3.5 shrink-0" />
            {lang === 'es' ? 'Compañero(s): ' : 'هم‌تمرینی: '}
            {task.pairPartners.join(' و ')}
            {lang === 'es' ? ' — practicad juntos y grabad la conversación' : ' — با هم تمرین کنید و مکالمه را ضبط کنید'}
          </div>
        )}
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

        {/* دور ۸۱ — بنرِ «برگشت برای اصلاح»: استاد تحویل را کافی ندانسته؛ نسخهٔ جدید لازم است */}
        {task.submission?.returnedAt && task.status !== 'checked' && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 text-sm leading-7 text-amber-800 dark:text-amber-300 flex items-start gap-2">
            <Undo2 className="w-4 h-4 shrink-0 mt-1" />
            <div className="min-w-0">
              <p className="font-medium">
                {lang === 'es'
                  ? 'Tu entrega fue devuelta para corrección'
                  : 'استاد این تحویل را برای اصلاح برگشت داده'}
                {task.submission.attemptNo != null && task.submission.attemptNo > 1 && (
                  <span className="font-normal"> (نوبتِ {faDigits(task.submission.attemptNo)})</span>
                )}
              </p>
              {task.submission.revisionNote && (
                <p className="mt-1 text-amber-900 dark:text-amber-200">
                  {lang === 'es' ? 'Nota del profesor: ' : 'یادداشت استاد: '}
                  «{task.submission.revisionNote}»
                </p>
              )}
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                {lang === 'es'
                  ? 'Envía la versión corregida desde esta misma tarjeta — tus archivos anteriores no se borran.'
                  : 'نسخهٔ اصلاح‌شده را از همین کارت دوباره بفرست — فایل‌های قبلی حذف نمی‌شوند.'}
              </p>
            </div>
          </div>
        )}

        {/* دور ۸۳ — وضعیت آینهٔ درایوِ خودِ شاگرد: فایل تحویل کجاست */}
        {task.submission?.studentDriveLink && (
          <a
            href={task.submission.studentDriveLink}
            target="_blank"
            rel="noreferrer"
            className="block rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-3 text-sm leading-7 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/70 transition-colors"
          >
            ☁️ {lang === 'es' ? 'Tu entrega también se guardó en tu Google Drive — ver carpeta' : 'تحویل تو در گوگل درایو خودت هم ذخیره شد — مشاهدهٔ فایل'}
          </a>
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
                  href={`/api/files/${a.filePath}?download=1&s=${token}`}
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
                <div
                  role={itemDisabled ? undefined : 'button'}
                  tabIndex={itemDisabled ? -1 : 0}
                  onClick={itemDisabled ? undefined : () => toggle(item.id)}
                  onKeyDown={itemDisabled ? undefined : (e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(item.id) }
                  }}
                  aria-pressed={itemDisabled ? undefined : isChecked}
                  className={cn(
                    'flex-1 flex items-center gap-3 p-3 text-right rounded-xl transition-colors',
                    itemDisabled ? 'opacity-60' : 'cursor-pointer',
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
                      <ChatLinkify text={item.text} />
                    </span>
                    {item.difficulty ? <span className="ms-2"><DifficultyStars level={item.difficulty} /></span> : null}
                  </span>
                </div>

                {/* خودارزیابی: این مورد چطور بود؟ 😊😐mittbewohner */}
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
                        aria-label={lvl === 1 ? t('confEasy') : lvl === 2 ? t('confOk') : lvl === 3 ? t('confHard') : ''}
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
            <audio controls preload="metadata" src={`/api/files/${task.submission.feedbackAudioPath}?s=${token}`} className="w-full" dir="ltr" />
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
              {/* دور ۸۷ — فایل‌های تحویلِ چندفایلی در نمایِ بررسی‌شده هم دیده می‌شوند */}
              {(task.submission.files?.length ?? 0) > 0 && (
                <div className="space-y-1 pt-1">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Paperclip className="w-3 h-3" />
                    {lang === 'es' ? 'Archivos enviados' : 'فایل‌های ارسال‌شده'}
                  </p>
                  {task.submission.files!.map((f) => (
                    <div key={f.fileNumber} className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground shrink-0 num">{faDigits(f.fileNumber)}.</span>
                      <span className="flex-1 min-w-0 truncate" dir="auto" title={f.fileName}>{f.fileName}</span>
                      <span className="text-muted-foreground shrink-0">{formatBytes(f.fileSize)}</span>
                      <a
                        href={`/api/files/${f.filePath}?download=1&s=${token}`}
                        download
                        className="text-primary hover:underline shrink-0"
                      >
                        {lang === 'es' ? 'descargar' : 'دانلود'}
                      </a>
                      {f.driveLink && (
                        <a
                          href={f.driveLink}
                          target="_blank"
                          rel="noreferrer"
                          className="text-muted-foreground hover:text-foreground shrink-0"
                          title={lang === 'es' ? 'Ver en Drive' : 'مشاهده در درایو'}
                        >
                          <Link2 className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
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
                  <audio controls preload="metadata" src={`/api/files/${task.submission.audioPath}?s=${token}`} className="w-full" dir="ltr" />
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
              maxLength={600}
            />
          </div>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('notePh')}
            rows={2}
            maxLength={2000}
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

          {/* دور ۸۷ — تحویلِ چندفایلی: تا ۱۰ فایل همزمان؛ مرزِ هر فایل (۱۰MB + فهرستِ
              انواعِ مجاز) سمتِ مرورگر همان سرور است — خطای فارسی و فوری */}
          <div className="flex gap-2">
            <label className="flex-1">
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  addFiles(Array.from(e.target.files || []))
                  e.target.value = '' // انتخابِ دوبارهٔ همان فایل ممکن بماند
                }}
                accept=".jpg,.jpeg,.png,.webp,.heic,.gif,.pdf,.mp3,.m4a,.webm,.ogg,.mp4,.txt,.docx,.xlsx,.zip"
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
                <Paperclip className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {files.length > 0
                    ? lang === 'es'
                      ? `${files.length} archivo(s) — ${formatBytes(files.reduce((s, f) => s + f.size, 0))}`
                      : `${faDigits(files.length)} فایل انتخاب شد (${formatBytes(files.reduce((s, f) => s + f.size, 0))})`
                    : (task.submission?.files?.length ?? 0) > 0
                      ? lang === 'es'
                        ? `${task.submission!.files!.length} archivo(s) enviado(s) — reemplazar`
                        : `${faDigits(task.submission!.files!.length)} فایل ارسال‌شده — می‌توانی جایگزین کنی`
                      : task.submission?.fileName || (lang === 'es' ? 'o envía hasta 10 archivos' : 'یا تا ۱۰ فایل مستقیم بفرست')}
                </span>
              </span>
            </label>
            <Button onClick={submit} disabled={sending} className="gap-1.5 px-6">
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {task.submission ? (lang === 'es' ? 'Actualizar' : 'به‌روزرسانی') : t('submit')}
            </Button>
          </div>

          {/* چیپ‌های فایل‌های انتخاب‌شده — نام + حجم + حذف (الگوی پیوستِ گفتگوی دور ۸۶) */}
          {files.length > 0 && (
            <div className="space-y-1.5">
              {files.map((f, i) => (
                <div
                  key={`${f.name}-${f.size}-${i}`}
                  className="rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <p className="text-[11px] leading-5 text-muted-foreground min-w-0 truncate" dir="auto">
                    📎 <span className="font-medium text-foreground">{f.name}</span>
                    <span className="opacity-70"> · {formatBytes(f.size)}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => removeFile(i)}
                    className="text-muted-foreground hover:text-destructive shrink-0"
                    aria-label={lang === 'es' ? 'Quitar archivo' : 'حذف فایل'}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <p className="text-[10px] text-muted-foreground leading-5">
                {lang === 'es'
                  ? `Hasta ${WEB_SUBMIT_MAX_FILES} archivos de 10 MB — se numeran igual que en Telegram.`
                  : `تا ${faDigits(WEB_SUBMIT_MAX_FILES)} فایل، هرکدام تا ۱۰ مگابایت — مثل تلگرام شماره‌گذاری می‌شوند.`}
              </p>
            </div>
          )}
          {fileErr && <p className="text-xs text-destructive">{fileErr}</p>}

          {/* دور ۸۷ — فایل‌های تحویلِ ثبت‌شدهٔ قبلی: دانلود + مشاهده در درایو؛
              با انتخابِ دستهٔ تازه پنهان می‌شود (جایگزینی شفاف است) */}
          {files.length === 0 && (task.submission?.files?.length ?? 0) > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <Paperclip className="w-3 h-3" />
                {lang === 'es' ? 'Archivos enviados' : 'فایل‌های ارسال‌شده'}
              </p>
              {task.submission!.files!.map((f) => (
                <div key={f.fileNumber} className="flex items-center gap-2 text-xs">
                  <span className="text-muted-foreground shrink-0 num">{faDigits(f.fileNumber)}.</span>
                  <span className="flex-1 min-w-0 truncate" dir="auto" title={f.fileName}>{f.fileName}</span>
                  <span className="text-muted-foreground shrink-0">{formatBytes(f.fileSize)}</span>
                  <a
                    href={`/api/files/${f.filePath}?download=1&s=${token}`}
                    download
                    className="text-primary hover:underline shrink-0"
                  >
                    {lang === 'es' ? 'descargar' : 'دانلود'}
                  </a>
                  {f.driveLink && (
                    <a
                      href={f.driveLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-muted-foreground hover:text-foreground shrink-0"
                      title={lang === 'es' ? 'Ver en Drive' : 'مشاهده در درایو'}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ضبط صدا — تمرین تلفظ با نمایش موج صدا */}
          <AudioRecorder
            value={audioFile}
            onChange={setAudioFile}
            existingAudio={task.submission?.audioPath || null}
            token={token}
            lang={lang}
          />
          </div>
        )}
      </div>
    </div>
  )
})

/** ضبط صدای تمرین تلفظ با نمایش موج صدا (شاگرد میکروفن را روشن میکند، میخواند و میفرستد) */
const AudioRecorder = memo(function AudioRecorder({
  value,
  onChange,
  existingAudio,
  token,
  lang,
}: {
  value: File | null
  onChange: (f: File | null) => void
  existingAudio: string | null
  token: string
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

  // دور ۳ — هوک‌ها باید همیشه به همان تعداد اجرا شوند؛ پاک‌سازیِ میکروفن/تایمر
  // قبل از هر return زودهنگام ثبت می‌شود تا ترتیب هوک‌ها هرگز نشکند.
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
          <audio controls preload="metadata" src={`/api/files/${existingAudio}?s=${token}`} className="w-full" dir="ltr" />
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
})
