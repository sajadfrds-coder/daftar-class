'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BookmarkPlus,
  Bot,
  Check,
  ChevronDown,
  ChevronsUpDown,
  ClipboardList,
  Clock,
  CloudUpload,
  Copy,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Lock,
  Mic,
  Paperclip,
  Plus,
  Repeat,
  Send,
  Star,
  Trash2,
  Undo2,
  Upload,
  UsersRound,
  ClipboardCheck,
  Download,
  X,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { JalaliDateInput } from '@/components/jalali-date-input'
import {useCanWrite, useAppData, useInvalidate, api, studentPageUrl, getStudentTokens } from '@/lib/client'
import { isInternalUrl } from '@/lib/url'
import { deliverTask, remindTask } from '@/lib/send-task'
import { buildTaskShareMessage, openShareWindow, telegramShareUrl, whatsappShareUrl } from '@/lib/share'
import { faDigits, formatJalali, formatJalaliLong, relativeDayLabel, persianWeekdayLabel, PERSIAN_WEEKDAYS } from '@/lib/jalali'
import { toast as toastFn, useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import type { StudentWithStats, TaskDTO, TaskTemplateDTO, DriveExchangeDTO } from '@/lib/types'
import { CONFIDENCE_EMOJI, DIFFICULTY_LABELS, STATUS_LABELS } from '@/lib/types'
import { useConfirmAction, CONFIRM_TEXTS } from '@/components/confirm-action'
import { DriveSendDialog } from '@/components/teacher/drive-send-dialog'

type Filter = 'all' | 'pending' | 'submitted' | 'checked'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'همه' },
  { id: 'pending', label: 'در انتظار تحویل' },
  { id: 'submitted', label: 'منتظر بررسی' },
  { id: 'checked', label: 'بررسی‌شده' },
]

/** متای پیش‌فرض برای تکلیف‌هایی که در نقشه نیستند — تا props پایدار بماند */
const NO_TASK_META = { waitingForDep: false, partnerNames: [] as string[] }

/** دور ۸۱ — ردیفِ صفٔ بازبینی (شکلِ پاسخِ GET /api/tasks/queue) — نسخهٔ کلاینت */
interface QueueRow {
  taskId: string
  taskTitle: string
  studentId: string
  studentName: string
  submittedAt: string
  ageMin: number
  ageLabel: string
  ageLevel: 'fresh' | 'warm' | 'aging' | 'stale'
  attemptNo: number
  everReturned: boolean
  lastReturnedAt: string | null
  revisionNote: string | null
  fileCount: number
  fileNames: string[]
  hasFeedbackAudio: boolean
  driveLink: string | null
  studentDriveLink: string | null
  note: string | null
  quality: number | null
  // دور ۸۳ — وضعیت آینهٔ درایو برای همین تحویل
  drivePending: number
  driveDead: number
  driveStatus: 'none' | 'ok' | 'pending' | 'dead'
}

interface QueueStats {
  total: number
  staleCount: number
  oldestAgeMin: number | null
  oldestAgeLabel: string | null
  returnedCount: number
}

interface TimelineEvent {
  id: string
  kind: 'submitted' | 'checked' | 'returned' | 'history' | 'edit' | 'exchange-in' | 'exchange-out' | 'mirror-pending'
  at: string
  title: string
  detail: string | null
  link: string | null
}

/** آیتم چک‌لیست فرمِ ساخت تکلیف — متن + سختی اختیاری (null = بدون سختی) */
interface DraftItem {
  /** شناسهٔ پایدار برای کلید رندر (به‌جای اندیس که با حذف آیتم جابه‌جا می‌شود) */
  id: string
  text: string
  difficulty: number | null
}

let draftSeq = 0
/** آیتم تازه با شناسهٔ یکتا */
const newDraftItem = (): DraftItem => ({ id: `di${++draftSeq}`, text: '', difficulty: null })

/** پیش‌نویس فرم «تکلیف جدید» — ذخیرهٔ خودکار در localStorage تا با رفرش/بستن صفحه نرود */
interface TaskDraft {
  studentIds: string[]
  title: string
  items: { text: string; difficulty: number | null }[]
  dueDate: string
  recurring: boolean
  recurringWeekday: number
  recurringDueDays: number
  dependsOnTaskId: string
}

/** کلید localStorage پیش‌نویس فرم تکلیف */
const DRAFT_KEY = 'dk-task-draft'

/** تکلیفِ تازه‌ساخته در دیالوگ «ارسال گروهی» — فقط فیلدهای لازم برای ارسال ایمیل */
interface CreatedTaskInfo {
  id: string
  studentId: string
  studentName: string
  studentEmail: string | null
  title: string
  dueDate: string
  items: { id: string; text: string }[]
}

/** مهلت پیش‌فرض: سه روز بعد از امروز */
function defaultDueDate(): Date {
  const d = new Date()
  d.setDate(d.getDate() + 3)
  return d
}

/** ستاره‌های سختی آیتم — تا سه ستارهٔ طلایی کوچک (۱۲px) کنار متن */
function DifficultyStars({ level }: { level: number | null }) {
  if (!level) return null
  const n = Math.max(1, Math.min(3, Math.round(level)))
  return (
    <span className="inline-flex items-center shrink-0" title={`سختی: ${DIFFICULTY_LABELS[n]}`}>
      {Array.from({ length: n }).map((_, i) => (
        <Star key={i} className="w-3 h-3 fill-amber-400 text-amber-400" />
      ))}
    </span>
  )
}

export default function TasksView() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [filter, setFilter] = useState<Filter>('all')
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [remindingId, setRemindingId] = useState<string | null>(null)
  const [extendingId, setExtendingId] = useState<string | null>(null)
  const [botSendingId, setBotSendingId] = useState<string | null>(null)
  const [askingId, setAskingId] = useState<string | null>(null)
  const [checking, setChecking] = useState<TaskDTO | null>(null)
  const [newTaskOpen, setNewTaskOpen] = useState(false)
  // دور ۸۰ — «ارسال سند» روی کارت تکلیف: دیالوگ مشترکِ درایو با شاگرد/تکلیفِ قفل‌شده
  const [sendDocTask, setSendDocTask] = useState<TaskDTO | null>(null)
  // دور ۸۱ — صفٔ بازبینی (بررسی/برگشت گروهی) + خط زمانیِ تکلیف
  const [queueOpen, setQueueOpen] = useState(false)
  const [timelineTask, setTimelineTask] = useState<TaskDTO | null>(null)

  const allTasks = data?.tasks
  const allStudents = data?.students

  // دور ۸۰ — اسنادِ مبادله‌شدهٔ وصل به تکلیف‌ها: یک کوئریِ لایو برای همهٔ کارت‌ها
  // (SSE/پُلِ ۶۰ثانیه‌ای خودش تازه می‌کند؛ فیلتر مسیر فقط جهتِ خروجی برای کارت‌ها مهم نیست)
  const exchangesQuery = useQuery({
    queryKey: ['drive-exchange', 'tasks'],
    queryFn: async () =>
      api<{ exchanges: DriveExchangeDTO[] }>('/api/drive-exchange/list?limit=300'),
  })
  // دور ۸۱ — صفٔ بازبینی: تحویل‌های بی‌بازبینی، قدیمی‌ترین اول + آمارِ انتظار
  const queueQuery = useQuery({
    queryKey: ['tasks-queue'],
    queryFn: async () => api<{ rows: QueueRow[]; stats: QueueStats }>('/api/tasks/queue'),
  })
  const queueStats = queueQuery.data?.stats
  /** شمار سند مبادله‌شده به‌تفکیک تکلیف — نشانِ کارت + دکمهٔ ارسال سند */
  const docsByTask = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of exchangesQuery.data?.exchanges ?? []) {
      if (x.taskId) m.set(x.taskId, (m.get(x.taskId) ?? 0) + 1)
    }
    return m
  }, [exchangesQuery.data])
  /** شاگردهای فعال برای دیالوگ ارسال سند */
  const activeStudents = useMemo(
    () => (allStudents || []).filter((s) => s.status === 'active'),
    [allStudents],
  )
  /** نقشهٔ شاگردها — جایگزین find توی map (O(n²) → O(1)) */
  const studentsById = useMemo(() => {
    const m = new Map<string, StudentWithStats>()
    for (const s of allStudents ?? []) m.set(s.id, s)
    return m
  }, [allStudents])
  /** وابستگی/جفت هر تکلیف — یک‌بار با هر دادهٔ تازه */
  const taskMeta = useMemo(() => {
    const tasksById = new Map<string, TaskDTO>()
    const byPair = new Map<string, TaskDTO[]>()
    for (const t of allTasks ?? []) {
      tasksById.set(t.id, t)
      if (t.pairId) {
        const arr = byPair.get(t.pairId)
        if (arr) arr.push(t)
        else byPair.set(t.pairId, [t])
      }
    }
    const meta = new Map<string, { waitingForDep: boolean; partnerNames: string[] }>()
    for (const t of allTasks ?? []) {
      const dep = t.dependsOnTaskId ? tasksById.get(t.dependsOnTaskId) : undefined
      const waitingForDep = Boolean(dep && dep.status !== 'submitted' && dep.status !== 'checked')
      const partnerNames = t.pairId
        ? (byPair.get(t.pairId) ?? []).filter((x) => x.studentId !== t.studentId).map((x) => x.studentName)
        : []
      meta.set(t.id, { waitingForDep, partnerNames })
    }
    return meta
  }, [allTasks])
  /** شمارندهٔ وضعیت‌ها برای برچسب فیلترها — یک‌بار در هر داده */
  const statusCounts = useMemo(() => {
    const c: Record<string, number> = { pending: 0, submitted: 0, checked: 0 }
    for (const t of allTasks ?? []) c[t.status] = (c[t.status] ?? 0) + 1
    return c
  }, [allTasks])
  const tasks = useMemo(
    () => (allTasks ?? []).filter((t) => filter === 'all' || t.status === filter),
    [allTasks, filter]
  )
  const telegramConfigured = Boolean(data?.settings.telegramConfigured)
  const publicBaseUrl = data?.settings.publicBaseUrl ?? null
  const closeChecking = useCallback(() => setChecking(null), [])
  const closeNewTask = useCallback(() => setNewTaskOpen(false), [])
  const closeQueue = useCallback(() => setQueueOpen(false), [])
  const closeTimeline = useCallback(() => setTimelineTask(null), [])

  /** تمدید مهلت تکلیفِ عقب‌افتاده: ۲۴ ساعت از الان — کارت شاگرد دوباره باز می‌شود */
  const extend = useCallback(async (t: TaskDTO) => {
    setExtendingId(t.id)
    try {
      const next = new Date(Date.now() + 24 * 60 * 60 * 1000)
      await api(`/api/tasks/${t.id}`, {
        method: 'PATCH',
        body: { dueDate: next.toISOString() },
      })
      toast({
        title: 'مهلت تمدید شد',
        description: `مهلت جدید: ${formatJalali(next)} — شاگرد تا این زمان می‌تواند تحویل بدهد.`,
      })
      await invalidate()
    } catch (e) {
      toast({
        title: 'تمدید ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setExtendingId(null)
    }
  }, [invalidate, toast])

  /** یادآوری تحویل: برای تکلیفی که هنوز تحویل نشده — ایمیل/پنجره Gmail با پیام «هنوز تحویل ندادی» */
  const remind = useCallback(async (t: TaskDTO) => {
    setRemindingId(t.id)
    try {
      // دور ۲۲: توکن شاگرد از API اختصاصی
      const tokens = await getStudentTokens(t.studentId)
      const result = await remindTask(
        t,
        tokens?.token,
        data?.settings.teacherName || 'استاد',
        data?.settings.publicBaseUrl ?? null
      )
      if (result.ok) {
        toast({ title: 'یادآوری رفت', description: result.message })
      } else {
        toast({ title: 'یادآوری ارسال نشد', description: result.message, variant: 'destructive' })
      }
      await invalidate()
    } catch (e) {
      toast({
        title: 'ارسال یادآوری ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setRemindingId(null)
    }
  }, [data, studentsById, invalidate, toast])

  const send = useCallback(async (t: TaskDTO) => {
    setSendingId(t.id)
    try {
      // دور ۲۲: توکن شاگرد از API اختصاصی
      const tokens = await getStudentTokens(t.studentId)
      // لینک ایمیل از «آدرس عمومی» ساخته می‌شود تا روی گوشی شاگرد باز شود
      const result = await deliverTask(
        t,
        tokens?.token,
        data?.settings.teacherName || 'استاد',
        data?.settings.publicBaseUrl ?? null
      )
      if (result.ok) {
        toast({ title: 'ارسال شد', description: result.message })
      } else {
        toast({ title: 'ارسال نشد', description: result.message, variant: 'destructive' })
      }
      await invalidate()
    } catch (e) {
      toast({
        title: 'ارسال ایمیل ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSendingId(null)
    }
  }, [data, studentsById, invalidate, toast])

  /** ارسال کارت تکلیف با ربات تلگرام (لینک صفحه + دکمهٔ ثبت زمانِ همین تکلیف) */
  const sendViaBot = useCallback(async (t: TaskDTO) => {
    setBotSendingId(t.id)
    try {
      await api(`/api/tasks/${t.id}/telegram`, { body: { action: 'send' } })
      toast({
        title: 'در تلگرام فرستاده شد',
        description: `کارت «${t.title}» با دکمهٔ «چقدر زمان گذاشتم؟» برای ${t.studentName} رفت.`,
      })
      await invalidate()
    } catch (e) {
      toast({
        title: 'ارسال ربات ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setBotSendingId(null)
    }
  }, [invalidate, toast])

  /** پرسش جداگانهٔ «چقدر زمان گذاشتی؟» برای همین تکلیف */
  const askTimeViaBot = useCallback(async (t: TaskDTO) => {
    setAskingId(t.id)
    try {
      await api(`/api/tasks/${t.id}/telegram`, { body: { action: 'askTime' } })
      toast({ title: 'پرسش زمان رفت', description: `${t.studentName} با دکمه‌های سریع یا عدد پاسخ می‌دهد.` })
      await invalidate()
    } catch (e) {
      toast({
        title: 'ارسال پرسش ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setAskingId(null)
    }
  }, [invalidate, toast])

  const copyStudentLink = useCallback(async (t: TaskDTO) => {
    // لینک شاگرد همیشه از «آدرس عمومی» ساخته می‌شود؛ فقط اگر آدرس عمومی نبود
    // و برنامه هم از آدرس داخلی باز شده بود، کپی بی‌فایده است
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک برای شاگرد باز نمی‌شود',
        description:
          'برنامه از آدرس داخلی سرور باز است و آدرس عمومی تنظیم نشده. از «تنظیمات ← آدرس عمومی برنامه» آدرس عمومی را تنظیم کن تا لینک سالم کپی شود.',
        variant: 'destructive',
      })
      return
    }
    const tokens = await getStudentTokens(t.studentId)
    if (!tokens?.token) return
    const url = studentPageUrl(tokens.token, base)
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = url
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    toast({ title: 'لینک کپی شد', description: `لینک صفحه تحویل تکلیف ${t.studentName}` })
  }, [data, studentsById, toast])

  /** اشتراک‌گذاری لینک تکلیف در واتساپ/تلگرام با پیام آمادهٔ فارسی */
  const shareTask = useCallback(async (t: TaskDTO, via: 'whatsapp' | 'telegram') => {
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک برای شاگرد باز نمی‌شود',
        description:
          'برنامه از آدرس داخلی سرور باز است — از داخل پلتفرم باز می‌شود ولی روی گوشی شاگرد نه. آدرس عمومی را از «تنظیمات» تنظیم کن.',
        variant: 'destructive',
      })
      return
    }
    const tokens = await getStudentTokens(t.studentId)
    if (!tokens?.token) return
    const link = studentPageUrl(tokens.token, base)
    const message = buildTaskShareMessage({
      studentName: t.studentName,
      taskTitle: t.title,
      dueDate: t.dueDate ? formatJalaliLong(t.dueDate) : null,
      link,
      teacherName: data?.settings.teacherName,
    })
    openShareWindow(via === 'whatsapp' ? whatsappShareUrl(message) : telegramShareUrl(message, link))
  }, [data, studentsById, toast])

  const confirmAct = useConfirmAction()
  // دور ۳۳ (مرحلهٔ ۳۰) — viewer دکمهٔ حذف تکلیف را نمی‌بیند
  const canWriteUi = useCanWrite()
  const remove = useCallback(async (t: TaskDTO) => {
    try {
      await api(`/api/tasks/${t.id}`, { method: 'DELETE' })
      toast({ title: 'تکلیف حذف شد' })
      await invalidate()
    } catch (e) {
      toast({
        title: 'حذف ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    }
  }, [invalidate, toast])

  if (isLoading || !data) {
    return <div className="space-y-3">{[...Array(3)].map((_, i) => <div key={i} className="h-36 rounded-xl bg-muted animate-pulse" />)}</div>
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-1.5 overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'h-9 px-3.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors border',
                filter === f.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border text-muted-foreground hover:bg-accent'
              )}
            >
              {f.label}
              {f.id !== 'all' && (
                <span className="opacity-70 mr-1 num">
                  ({faDigits(statusCounts[f.id] ?? 0)})
                </span>
              )}
            </button>
          ))}
        </div>
        <Button onClick={() => setNewTaskOpen(true)} className="gap-1.5 shrink-0">
          <Plus className="w-4 h-4" />
          تکلیف جدید
        </Button>
      </div>

      {/* دور ۸۱ — بنرِ صفٔ بازبینی: فقط وقتی تحویلِ بی‌بازبینی وجود دارد */}
      {queueStats && queueStats.total > 0 && (
        <button
          onClick={() => setQueueOpen(true)}
          className={cn(
            'w-full rounded-xl border p-3 text-start flex items-center gap-3 transition-colors',
            queueStats.staleCount > 0
              ? 'border-red-300 bg-red-50 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/40 dark:hover:bg-red-950'
              : 'border-amber-300 bg-amber-50 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:hover:bg-amber-950'
          )}
        >
          <ClipboardCheck className="w-5 h-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
              {faDigits(queueStats.total)} تحویل منتظر بررسی — قدیمی‌ترین: {queueStats.oldestAgeLabel}
            </p>
            <p className="text-xs text-amber-700/80 dark:text-amber-300/80 mt-0.5">
              {queueStats.staleCount > 0 && `${faDigits(queueStats.staleCount)} تحویل بیش از ۲۴ ساعت معلقه — `}
              بررسی یا برگشتِ گروهی در صفٔ بازبینی
            </p>
          </div>
          <span className="text-xs text-amber-700 dark:text-amber-300 shrink-0">بازکردن صف ←</span>
        </button>
      )}

      {tasks.length === 0 && (
        <Card className="rounded-xl">
          <CardContent className="py-12 text-center text-muted-foreground">
            <ClipboardList className="w-8 h-8 mx-auto mb-3 opacity-40" />
            تکلیفی در این دسته نیست
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {tasks.map((t) => (
          <TaskCard
            key={t.id}
            task={t}
            meta={taskMeta.get(t.id) ?? NO_TASK_META}
            student={studentsById.get(t.studentId)}
            telegramConfigured={telegramConfigured}
            publicBaseUrl={publicBaseUrl}
            sending={sendingId === t.id}
            reminding={remindingId === t.id}
            extending={extendingId === t.id}
            botSending={botSendingId === t.id}
            asking={askingId === t.id}
            onSend={send}
            onSendViaBot={sendViaBot}
            onAskTime={askTimeViaBot}
            onCopyStudentLink={copyStudentLink}
            onShareTask={shareTask}
            onRemind={remind}
            onExtend={extend}
            onRemove={(t) => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteTask, onOk: () => remove(t) })}
            onCheck={setChecking}
            docsCount={docsByTask.get(t.id) ?? 0}
            onSendDoc={setSendDocTask}
            onTimeline={setTimelineTask}
          />
        ))}
      </div>

      <CheckDialog task={checking} onClose={closeChecking} />
      <NewTaskDialog open={newTaskOpen} onClose={closeNewTask} />
      {/* دور ۸۱ — صفٔ بازبینی + خط زمانیِ تکلیف */}
      <QueueDialog open={queueOpen} onClose={closeQueue} onOpenCheck={setChecking} />
      <TimelineDialog task={timelineTask} onClose={closeTimeline} />
      {/* دور ۸۰ — ارسال سند/جزوه برای تکلیفِ خاص: دیالوگ مشترک درایو با شاگردِ قفل‌شده */}
      <DriveSendDialog
        open={Boolean(sendDocTask)}
        onClose={() => setSendDocTask(null)}
        students={activeStudents}
        tasks={allTasks ?? []}
        fixedStudentId={sendDocTask?.studentId}
        fixedTaskId={sendDocTask?.id}
        telegramConfigured={telegramConfigured}
        driveConnected={data?.settings.driveConnected ?? false}
      />
    </div>
  )
}

/** کارت هر تکلیف — memo شده تا تغییر وضعیت یک عمل فقط همان کارت را رندر کند */
interface TaskCardProps {
  task: TaskDTO
  meta: { waitingForDep: boolean; partnerNames: string[] }
  student: StudentWithStats | undefined
  telegramConfigured: boolean
  publicBaseUrl: string | null
  sending: boolean
  reminding: boolean
  extending: boolean
  botSending: boolean
  asking: boolean
  onSend: (t: TaskDTO) => void
  onSendViaBot: (t: TaskDTO) => void
  onAskTime: (t: TaskDTO) => void
  onCopyStudentLink: (t: TaskDTO) => void
  onShareTask: (t: TaskDTO, via: 'whatsapp' | 'telegram') => void
  onRemind: (t: TaskDTO) => void
  onExtend: (t: TaskDTO) => void
  onRemove: (t: TaskDTO) => void
  onCheck: (t: TaskDTO) => void
  /** دور ۸۰ — شمار اسناد مبادله‌شدهٔ وصل به این تکلیف (از دفتر کل درایو) */
  docsCount: number
  /** دور ۸۰ — باز‌کردن دیالوگ ارسال سند برای همین تکلیف */
  onSendDoc: (t: TaskDTO) => void
  /** دور ۸۱ — باز‌کردن خط زمانیِ همین تکلیف */
  onTimeline: (t: TaskDTO) => void
}

const TaskCard = memo(function TaskCard({
  task: t,
  meta,
  student,
  telegramConfigured,
  publicBaseUrl,
  sending,
  reminding,
  extending,
  botSending,
  asking,
  onSend,
  onSendViaBot,
  onAskTime,
  onCopyStudentLink,
  onShareTask,
  onRemind,
  onExtend,
  onRemove,
  onCheck,
  docsCount,
  onSendDoc,
  onTimeline,
}: TaskCardProps) {
  const { waitingForDep, partnerNames } = meta
  const doneCount = t.items.filter((i) => i.done).length
  const overdue = Boolean(t.dueDate && new Date(t.dueDate) < new Date())
  return (
    <Card className="rounded-xl">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold">
              {t.studentName}
              <span className="font-normal text-muted-foreground text-sm"> — {t.title}</span>
              {t.recurring && (
                <Badge variant="outline" className="ms-2 text-[10px] gap-1 border-sky-200 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800">
                  <Repeat className="w-3 h-3" />
                  هفتگی — {persianWeekdayLabel(t.recurringWeekday ?? 0)}ها
                </Badge>
              )}
              {t.pairId && (
                <Badge variant="outline" className="ms-2 text-[10px] gap-1 border-violet-200 bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300 dark:border-violet-800">
                  <UsersRound className="w-3 h-3" />
                  {partnerNames.length ? `با ${partnerNames.join(' و ')}` : 'جفتی'}
                </Badge>
              )}
              {waitingForDep && (
                <Badge variant="outline" className="ms-2 text-[10px] gap-1 border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  <Lock className="w-3 h-3 text-amber-500" />
                  منتظر تکلیف قبلی
                </Badge>
              )}
              {t.status === 'pending' && t.reminderCount > 0 && (
                <Badge variant="outline" className="ms-2 text-[10px] gap-1 border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800">
                  <Bell className="w-3 h-3" />
                  یادآوری {faDigits(t.reminderCount)}
                </Badge>
              )}
            </p>
            <p className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2">
              {t.dueDate && (
                <span className={overdue && t.status !== 'checked' ? 'text-destructive font-medium' : ''}>
                  مهلت: {formatJalali(t.dueDate)} ({relativeDayLabel(t.dueDate)})
                </span>
              )}
              {t.timeSpentMin != null && (
                <span
                  className="text-teal-700 dark:text-teal-300 font-medium inline-flex items-center gap-1"
                  title={`اعلامِ خودِ شاگرد از تلگرام${t.timeReportedAt ? ` — ${formatJalali(t.timeReportedAt)}` : ''}`}
                >
                  <Clock className="w-3 h-3" />
                  {faDigits(t.timeSpentMin)} دقیقه زمانِ شاگرد
                </span>
              )}
              {t.sentAt ? (
                <span>
                  ارسال‌شده{' '}
                  {t.sentVia === 'smtp'
                    ? 'با جیمیل'
                    : t.sentVia === 'telegram'
                      ? 'با ربات تلگرام'
                      : t.sentVia === 'auto'
                        ? 'خودکار (هفتگی)'
                        : 'یک‌کلیکی'}
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">هنوز ارسال نشده</span>
              )}
              {docsCount > 0 && (
                <span
                  className="text-sky-700 dark:text-sky-300 inline-flex items-center gap-1"
                  title={`${faDigits(docsCount)} سند مبادله‌شدهٔ وصل به این تکلیف — ردیف‌هایش در تب «درایو» است`}
                >
                  <CloudUpload className="w-3 h-3" />
                  {faDigits(docsCount)} سند
                </span>
              )}
            </p>
          </div>
          <Badge
            variant="outline"
            className={cn(
              'shrink-0',
              t.status === 'checked'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                : t.status === 'submitted'
                  ? 'border-teal-200 bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-800'
                  : overdue
                    ? 'border-red-200 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300 dark:border-red-800'
                    : 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'
            )}
          >
            {t.status === 'checked' ? 'بررسی شد' : t.status === 'submitted' ? 'منتظر بررسی' : overdue ? 'عقب‌افتاده' : 'در انتظار تحویل'}
          </Badge>
        </div>

        {/* چک‌لیست */}
        <div className="rounded-lg bg-muted/50 p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>چک‌لیست</span>
            <span className="num">
              {faDigits(doneCount)} از {faDigits(t.items.length)} انجام شده
            </span>
          </div>
          {t.items.map((i) => (
            <div key={i.id} className="flex items-center gap-2 text-sm">
              <span
                className={cn(
                  'w-4 h-4 rounded border shrink-0 flex items-center justify-center text-[10px]',
                  i.done
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-input'
                )}
              >
                {i.done ? '✓' : ''}
              </span>
              <span className={i.done ? 'text-muted-foreground line-through' : ''}>{i.text}</span>
              <DifficultyStars level={i.difficulty} />
            </div>
          ))}
        </div>

        {/* پیوستهای تمرین از استاد */}
        {t.attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {t.attachments.map((a) => (
              <a
                key={a.id}
                href={`/api/files/${a.filePath}?download=1`}
                download
                className="h-8 px-3 rounded-full border border-dashed inline-flex items-center gap-1.5 text-xs hover:bg-accent transition-colors"
                title="دانلود پیوست تمرین"
              >
                <Paperclip className="w-3.5 h-3.5 shrink-0" />
                {a.fileName}
              </a>
            ))}
          </div>
        )}

        {/* تحویل شاگرد */}
        {t.submission && (
          <div className="rounded-lg border border-dashed p-3 space-y-1.5 text-sm">
            <p className="text-xs text-muted-foreground">
              تحویل‌شده {relativeDayLabel(t.submission.submittedAt)}
              {t.submission.attemptNo != null && t.submission.attemptNo > 1 && (
                <span className="text-sky-700 dark:text-sky-300"> · نوبتِ {faDigits(t.submission.attemptNo)}</span>
              )}
              {t.submission.returnedAt && (
                <span className="text-amber-700 dark:text-amber-400"> · برگشتی برای اصلاح</span>
              )}
            </p>
            {t.submission.returnedAt && t.submission.revisionNote && (
              <p className="text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md p-2 text-amber-800 dark:text-amber-300">
                یادداشتِ برگشت: «{t.submission.revisionNote}»
              </p>
            )}
            {t.submission.driveLink && (
              <a
                href={t.submission.driveLink}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline underline-offset-4 flex items-center gap-1.5 break-all text-sm"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                لینک درایو تکلیف
              </a>
            )}
            {t.submission.note && (
              <p className="text-sm bg-muted/60 rounded-md p-2">«{t.submission.note}»</p>
            )}
            {t.submission.audioPath && (
              <div className="rounded-md bg-muted/40 p-2">
                <p className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                  <Mic className="w-3 h-3" />
                  صدای ضبط‌شدهٔ شاگرد
                </p>
                <audio controls preload="metadata" src={`/api/files/${t.submission.audioPath}`} className="w-full" dir="ltr" />
              </div>
            )}
            {t.submission.feedback && (
              <p className="text-xs text-muted-foreground">
                بازخورد تو: {t.submission.feedback}
                {t.submission.quality ? ` · کیفیت: ${faDigits(t.submission.quality)}/۵` : ''}
              </p>
            )}
          </div>
        )}

        {/* اکشن‌ها */}
        <div className="flex flex-wrap gap-2">
          {t.submission?.filePath && (
            <a
              href={`/api/files/${t.submission.filePath}?download=1`}
              className="h-8 px-3 rounded-md border inline-flex items-center gap-1.5 text-sm hover:bg-accent transition-colors"
              download
            >
              <FileText className="w-3.5 h-3.5" />
              {t.submission.fileName || 'فایل تکلیف'}
            </a>
          )}
          <Button
            size="sm"
            variant={t.sentAt ? 'outline' : 'default'}
            className="gap-1.5"
            onClick={() => onSend(t)}
            disabled={sending}
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            {t.sentAt ? 'ارسال دوباره' : 'ارسال چک‌لیست'}
          </Button>
          {(() => {
            const botReady = Boolean(student?.telegramChatId && telegramConfigured)
            return botReady ? (
              <>
                <Button
                  size="sm"
                  variant={t.tgSentAt ? 'outline' : 'secondary'}
                  className="gap-1.5 text-sky-700 dark:text-sky-300"
                  title="ارسال کارت تکلیف در تلگرام با دکمهٔ «چقدر زمان گذاشتم؟»"
                  onClick={() => onSendViaBot(t)}
                  disabled={botSending}
                >
                  {botSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bot className="w-3.5 h-3.5" />}
                  {t.tgSentAt ? 'ربات (دوباره)' : 'ارسال ربات'}
                </Button>
                {t.timeSpentMin == null && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-teal-700 dark:text-teal-300"
                    title={`پرسیدن چقدر زمان گذاشتی روی همین تکلیف از ${t.studentName}`}
                    onClick={() => onAskTime(t)}
                    disabled={asking}
                  >
                    {asking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
                    پرسش زمان
                  </Button>
                )}
              </>
            ) : null
          })()}
          {/* دور ۸۰ — ارسال سند/جزوهٔ همین تکلیف: درایو استاد + آینهٔ درایو شاگرد + کارت تلگرام */}
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-sky-700 dark:text-sky-300"
            title={`ارسال سند/جزوه برای ${t.studentName} — کپی در درایو استاد + آینه در درایوی خودش + کارت تلگرام`}
            onClick={() => onSendDoc(t)}
          >
            <CloudUpload className="w-3.5 h-3.5" />
            ارسال سند
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onCopyStudentLink(t)}>
            <Copy className="w-3.5 h-3.5" />
            لینک شاگرد
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="اشتراک در واتساپ"
            className="gap-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
            onClick={() => onShareTask(t, 'whatsapp')}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5" aria-hidden>
              <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.23 8.23Zm4.52-6.16c-.25-.13-1.47-.72-1.69-.8-.23-.09-.4-.13-.56.12-.17.25-.64.8-.78.97-.14.16-.29.18-.53.06-.25-.13-1.05-.39-2-1.23-.73-.66-1.23-1.47-1.38-1.72-.14-.24-.02-.38.11-.5.11-.11.25-.29.37-.43.13-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.13-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.13.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
            </svg>
            واتساپ
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="اشتراک در تلگرام"
            className="gap-1.5 text-sky-600 hover:text-sky-700 dark:text-sky-400"
            onClick={() => onShareTask(t, 'telegram')}
          >
            <Send className="w-3.5 h-3.5 -rotate-45" />
            تلگرام
          </Button>
          {(() => {
            const linkBase = publicBaseUrl
            return student ? (
              <a
                href="#"
                onClick={async (e) => {
                  e.preventDefault()
                  // تست از آدرس داخلی گمراه‌کننده است: از داخل پلتفرم باز می‌شود ولی روی گوشی شاگرد نه
                  if (!linkBase && isInternalUrl(window.location.origin)) {
                    toastFn({
                      title: 'این لینک برای شاگرد باز نمی‌شود',
                      description:
                        'برنامه از آدرس داخلی سرور باز است — از داخل پلتفرم باز می‌شود ولی روی گوشی شاگرد نه. آدرس عمومی را از «تنظیمات» تنظیم کن.',
                      variant: 'destructive',
                    })
                    return
                  }
                  // دور ۲۲: توکن شاگرد از API اختصاصی و در لحظهٔ نیاز
                  const tokens = await getStudentTokens(student.id)
                  if (tokens?.token) window.open(studentPageUrl(tokens.token, linkBase), '_blank', 'noreferrer')
                }}
                className="h-8 px-3 rounded-md border inline-flex items-center gap-1.5 text-sm hover:bg-accent transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                تست لینک
              </a>
            ) : null
          })()}
          {t.status === 'pending' && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 dark:border-amber-800 dark:text-amber-400 dark:hover:bg-amber-950"
              onClick={() => onRemind(t)}
              disabled={reminding}
              title="یادآوری تحویل برای شاگرد"
            >
              {reminding ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              یادآوری
            </Button>
          )}
          {t.status !== 'checked' && overdue && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => onExtend(t)}
              disabled={extending}
            >
              {extending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Clock className="w-3.5 h-3.5" />
              )}
              تمدید مهلت
            </Button>
          )}
          {t.status !== 'checked' && (
            <Button size="sm" variant="secondary" className="gap-1.5" onClick={() => onCheck(t)}>
              <Check className="w-3.5 h-3.5" />
              {t.status === 'submitted' ? 'بررسی و ثبت نتیجه' : 'علامت‌زدن به‌عنوان بررسی‌شده'}
            </Button>
          )}
          {/* دور ۸۱ — خط زمانیِ کاملِ تکلیف: تحویل‌ها، بایگانی‌ها، دفتر کل درایو و… */}
          <Button
            size="sm"
            variant="ghost"
            className="gap-1.5 text-muted-foreground"
            title="خط زمانیِ کاملِ این تکلیف: تحویل‌ها، بازگشت‌ها، بررسی‌ها و اسناد درایو"
            onClick={() => onTimeline(t)}
          >
            <History className="w-3.5 h-3.5" />
            خط زمانی
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="gap-1.5 text-muted-foreground hover:text-destructive mr-auto"
            onClick={() => onRemove(t)}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
})


/** دیالوگ بررسی تکلیف: دیدن لینک درایو، ثبت کیفیت و بازخورد */
const CheckDialog = memo(function CheckDialog({ task, onClose }: { task: TaskDTO | null; onClose: () => void }) {
  const invalidate = useInvalidate()
  const { toast } = useToast()
  // نسخهٔ تازهٔ تکلیف از دادهٔ سرور — بعد از invalidate (مثلاً آپلود پاسخ صوتی) همین دیالوگ به‌روز می‌ماند
  const { data } = useAppData()
  const [quality, setQuality] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)
  const [audioBusy, setAudioBusy] = useState(false)
  const current = useMemo(() => (task ? data?.tasks.find((t) => t.id === task.id) ?? task : null), [data?.tasks, task])
  // تکلیفِ وابسته — با useMemo تا در هر کلید تایپ دنبالش نگردیم
  const currentDep = useMemo(
    () => (current?.dependsOnTaskId ? data?.tasks.find((x) => x.id === current.dependsOnTaskId) ?? null : null),
    [data?.tasks, current]
  )

  // دور ۸۱ — بازگشت برای اصلاح: وضعیت به «در انتظار تحویل» برمی‌گردد،
  // شاگرد با تلگرام و بنرِ کارتِ وب خبر می‌شود؛ هیچ فایلی حذف نمی‌شود
  const [returnMode, setReturnMode] = useState(false)
  const [revisionNote, setRevisionNote] = useState('')
  const [returning, setReturning] = useState(false)

  // هر بار که تکلیف عوض می‌شود، فرم‌ها ریست شوند
  const [lastTaskId, setLastTaskId] = useState<string | null>(null)
  if (task && task.id !== lastTaskId) {
    setLastTaskId(task.id)
    setQuality(task.submission?.quality ?? null)
    setFeedback(task.submission?.feedback ?? '')
    setReturnMode(false)
    setRevisionNote('')
  }

  const handleSave = async () => {
    if (!task) return
    setSaving(true)
    try {
      await api(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: { status: 'checked', quality, feedback: feedback.trim() || null },
      })
      toast({ title: 'نتیجه ثبت شد', description: `برای ${task.studentName}` })
      await invalidate()
      onClose()
    } catch (e) {
      toast({
        title: 'ثبت ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  /** آپلود پاسخ صوتی استاد — با FormData چون api() فقط JSON می‌فرستد */
  const uploadFeedbackAudio = async (file: File) => {
    if (!task) return
    setAudioBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await fetch(`/api/tasks/${task.id}/feedback-audio`, { method: 'POST', body: fd })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      if (!r.ok) throw new Error(j.error || 'آپلود پاسخ صوتی ناموفق بود')
      toast({ title: 'پاسخ صوتی ثبت شد' })
      await invalidate()
    } catch (e) {
      toast({
        title: 'ثبت پاسخ صوتی ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setAudioBusy(false)
    }
  }

  /** حذف پاسخ صوتی استاد */
  const deleteFeedbackAudio = async () => {
    if (!task) return
    setAudioBusy(true)
    try {
      await api(`/api/tasks/${task.id}/feedback-audio`, { method: 'DELETE' })
      toast({ title: 'پاسخ صوتی حذف شد' })
      await invalidate()
    } catch (e) {
      toast({
        title: 'حذف پاسخ صوتی ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setAudioBusy(false)
    }
  }

  /** دور ۸۱ — برگشت برای اصلاح: وضعیت به pending، اعلان تلگرام، بنر شاگرد */
  const handleReturn = async () => {
    if (!task) return
    setReturning(true)
    try {
      const r = await api<{ ok: boolean; doneCount: number; skipped: { taskId: string; reason: string }[] }>(
        '/api/tasks/queue',
        {
          method: 'POST',
          body: {
            action: 'return',
            taskIds: [task.id],
            note: revisionNote.trim() || null,
            notify: true,
          },
        }
      )
      if (r.doneCount > 0) {
        toast({ title: 'برگشت ثبت شد', description: `تکلیف برای اصلاح به ${task.studentName} برگشت داده شد.` })
        await invalidate()
        onClose()
      } else {
        toast({ title: 'برگشت نشد', description: r.skipped[0]?.reason ?? 'تحویلی در انتظار بررسی نیست', variant: 'destructive' })
      }
    } catch (e) {
      toast({
        title: 'برگشت ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setReturning(false)
    }
  }

  return (
    <Dialog open={Boolean(task)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir="rtl" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>بررسی تکلیف — {task?.studentName}</DialogTitle>
          <DialogDescription>{task?.title}</DialogDescription>
        </DialogHeader>

        {/* تکلیف وابسته — اطلاعات مبنای قفل */}
        {current?.dependsOnTaskId && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            {currentDep
              ? `بعد از تحویل «${currentDep.title}» باز می‌شود — وضعیت: ${STATUS_LABELS[currentDep.status]}`
              : 'تکلیفِ وابستهٔ آن حذف شده است'}
          </p>
        )}

        {current?.submission && (
          <div className="space-y-2 text-sm">
            {current.submission.driveLink && (
              <a
                href={current.submission.driveLink}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 text-primary underline underline-offset-4 break-all"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                باز کردن لینک درایو شاگرد
              </a>
            )}
            {current.submission.note && (
              <p className="bg-muted/60 rounded-lg p-3 text-sm">پیام شاگرد: «{current.submission.note}»</p>
            )}
            {current.submission.practiceSeconds != null && current.submission.practiceSeconds > 0 && (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                تمرین: {faDigits(Math.round(current.submission.practiceSeconds / 60))} دقیقه
              </p>
            )}
            {current.submission.audioPath && (
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground mb-1.5 flex items-center gap-1">
                  <Mic className="w-3.5 h-3.5" />
                  صدای ضبط‌شدهٔ شاگرد (تمرین تلفظ)
                </p>
                <audio controls preload="metadata" src={`/api/files/${current.submission.audioPath}`} className="w-full" dir="ltr" />
              </div>
            )}
            {/* پاسخ صوتی استاد — ضبط/آپلود یا پخش و حذف */}
            {current.submission.feedbackAudioPath ? (
              <div className="rounded-lg bg-muted/50 p-3">
                <div className="flex items-center gap-1.5 mb-1.5">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Mic className="w-3.5 h-3.5" />
                    پاسخ صوتی استاد
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 ms-auto text-muted-foreground hover:text-destructive"
                    onClick={deleteFeedbackAudio}
                    disabled={audioBusy}
                    aria-label="حذف پاسخ صوتی"
                    title="حذف پاسخ صوتی"
                  >
                    {audioBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  </Button>
                </div>
                <audio controls preload="metadata" src={`/api/files/${current.submission.feedbackAudioPath}`} className="w-full" dir="ltr" />
              </div>
            ) : (
              <label className="flex items-center gap-2 h-9 px-3 rounded-lg border border-dashed cursor-pointer text-sm text-muted-foreground hover:bg-accent transition-colors">
                {audioBusy ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <Mic className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>ارسال پاسخ صوتی</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) uploadFeedbackAudio(f)
                  }}
                />
              </label>
            )}
          </div>
        )}

        {current && (
          <div className="space-y-1.5 rounded-lg bg-muted/50 p-3">
            {current.items.map((i) => (
              <div key={i.id} className="flex items-center gap-2 text-sm">
                <span
                  className={cn(
                    'w-4 h-4 rounded border shrink-0 flex items-center justify-center text-[10px]',
                    i.done ? 'bg-primary text-primary-foreground border-primary' : 'border-input'
                  )}
                >
                  {i.done ? '✓' : ''}
                </span>
                <span className={i.done ? 'text-muted-foreground line-through' : ''}>{i.text}</span>
                <DifficultyStars level={i.difficulty} />
                {i.confidence != null && (
                  <span title="خودارزیابی شاگرد" className="shrink-0">
                    {CONFIDENCE_EMOJI[i.confidence] ?? ''}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3">
          <div className="space-y-2">
            <Label>کیفیت تکلیف</Label>
            <div className="flex gap-1" role="radiogroup" aria-label="کیفیت تکلیف از ۱ تا ۵">
              {[1, 2, 3, 4, 5].map((q) => (
                <button
                  key={q}
                  type="button"
                  role="radio"
                  aria-checked={(quality ?? 0) >= q}
                  onClick={() => setQuality(quality === q ? null : q)}
                  className="p-1"
                >
                  <Star
                    className={cn(
                      'w-6 h-6 transition-colors',
                      (quality ?? 0) >= q
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-muted-foreground/40 hover:text-amber-300'
                    )}
                  />
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="fb">بازخورد برای شاگرد</Label>
            <Textarea
              id="fb"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="مثلاً: خیلی خوب بود! فقط به تلفظ حرف j بیشتر توجه کن."
              rows={3}
              maxLength={1500}
            />
          </div>
        </div>

        {/* تاریخچهٔ تغییرات تکلیف — ساخت، ارسال، یادآوری، ویرایش و… */}
        {current && current.edits.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger className="w-full flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors group">
              <History className="w-3.5 h-3.5" />
              تاریخچه ({faDigits(current.edits.length)})
              <ChevronDown className="w-3.5 h-3.5 ms-auto transition-transform group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-1.5 rounded-lg border max-h-40 overflow-y-auto p-3 space-y-1.5">
                {current.edits.map((e) => (
                  <div key={e.id} className="flex items-start gap-2 text-xs text-muted-foreground">
                    <span className="num shrink-0">{formatJalali(e.at)}</span>
                    <span>{e.summary}</span>
                  </div>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}

        {/* دور ۸۱ — بازگشت برای اصلاح: فقط برای تحویلِ منتظرِ بررسی */}
        {current?.status === 'submitted' && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 p-3 space-y-2">
            {!returnMode ? (
              <button
                type="button"
                onClick={() => setReturnMode(true)}
                className="text-sm text-amber-800 dark:text-amber-300 flex items-center gap-1.5 hover:underline underline-offset-4"
              >
                <Undo2 className="w-4 h-4" />
                بررسی‌اش می‌خواهد ولی قابل قبول نیست؟ «بازگشت برای اصلاح» را بزن
              </button>
            ) : (
              <>
                <Label htmlFor="rev">یادداشت اصلاح برای شاگرد (اختیاری)</Label>
                <Textarea
                  id="rev"
                  value={revisionNote}
                  onChange={(e) => setRevisionNote(e.target.value)}
                  placeholder="مثلاً: فعل‌های گذشته را دوباره تمرین کن و تمرین ۴ را از اول بفرست."
                  rows={2}
                  maxLength={2000}
                />
                <p className="text-[11px] text-muted-foreground">
                  وضعیت تکلیف به «در انتظار تحویل» برمی‌گردد، شاگرد با تلگرام و بنرِ کارتِ وب خبر می‌شود و فایل‌های فعلی حذف نمی‌شوند.
                </p>
              </>
            )}
          </div>
        )}

        <DialogFooter className="flex-row gap-2">
          <Button variant="outline" onClick={onClose}>
            انصراف
          </Button>
          {current?.status === 'submitted' && returnMode ? (
            <Button
              variant="destructive"
              onClick={handleReturn}
              disabled={returning}
              className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white"
            >
              {returning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />}
              برگشت برای اصلاح
            </Button>
          ) : (
            <Button onClick={handleSave} disabled={saving} className="gap-1.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              ثبت نتیجه
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

/** دور ۸۱ — رنگ ردیف بر اساس شدت انتظار */
const AGE_LEVEL_CLASS: Record<QueueRow['ageLevel'], string> = {
  fresh: 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30',
  warm: 'border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30',
  aging: 'border-orange-300 bg-orange-50/70 dark:border-orange-800 dark:bg-orange-950/30',
  stale: 'border-red-300 bg-red-50/70 dark:border-red-800 dark:bg-red-950/30',
}

/** دور ۸۳ — نشانِ وضعیت آینهٔ درایوِ هر تحویل در صف */
const DRIVE_BADGE: Record<QueueRow['driveStatus'], { label: string; cls: string } | null> = {
  ok: { label: '☁️ آینه ✓', cls: 'text-emerald-700 dark:text-emerald-300' },
  pending: { label: '⏳ آینه در صف', cls: 'text-orange-700 dark:text-orange-300' },
  dead: { label: '⛔ آینهٔ درایو خطا', cls: 'text-red-700 dark:text-red-400 font-medium' },
  none: null,
}

function DriveBadge({ status }: { status: QueueRow['driveStatus'] }) {
  const b = DRIVE_BADGE[status]
  if (!b) return null
  return <span className={b.cls}>{b.label}</span>
}

/** دور ۸۱ — دیالوگ صفٔ بازبینی: بررسی گروهی و برگشت گروهی برای اصلاح */
const QueueDialog = memo(function QueueDialog({
  open,
  onClose,
  onOpenCheck,
}: {
  open: boolean
  onClose: () => void
  onOpenCheck: (t: TaskDTO) => void
}) {
  const { toast } = useToast()
  const invalidate = useInvalidate()
  const canWriteUi = useCanWrite()
  const { data } = useAppData()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [returnMode, setReturnMode] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // دور ۸۳ — مرور پیاپی + فیلترِ درایوِ مشکل‌دار
  const [sprint, setSprint] = useState(false)
  const [sprintIdx, setSprintIdx] = useState(0)
  const [sprintReturn, setSprintReturn] = useState(false)
  const [sprintNote, setSprintNote] = useState('')
  const [driveFilter, setDriveFilter] = useState<'all' | 'drive-issue'>('all')

  const q = useQuery({
    queryKey: ['tasks-queue'],
    queryFn: async () => api<{ rows: QueueRow[]; stats: QueueStats }>('/api/tasks/queue'),
    enabled: open,
  })
  const rows = q.data?.rows ?? []
  // دور ۸۳ — فیلترِ «فقط درایوهای مشکل‌دار» (معلق یا مرده)
  const shown = useMemo(
    () => (driveFilter === 'all' ? rows : rows.filter((r) => r.driveStatus === 'dead' || r.driveStatus === 'pending')),
    [rows, driveFilter]
  )
  const deadCount = useMemo(() => rows.reduce((s, r) => s + (r.driveDead > 0 ? 1 : 0), 0), [rows])
  const cur = shown.length > 0 ? shown[Math.min(sprintIdx, shown.length - 1)] : null

  // کنشِ مرور پیاپی — فقط تکلیفِ جاری (هم‌مکانیسمِ POST صف)
  const runSprintAction = async (action: 'check' | 'return', noteText?: string | null) => {
    if (!cur) return
    setBusy(true)
    try {
      const r = await api<{ ok: boolean; doneCount: number; skipped: { taskId: string; reason: string }[] }>(
        '/api/tasks/queue',
        {
          method: 'POST',
          body: {
            action,
            taskIds: [cur.taskId],
            note: action === 'return' ? noteText ?? null : undefined,
            notify: true,
          },
        }
      )
      if (r.doneCount > 0) {
        toast({
          title: action === 'check' ? 'بررسی شد ✓' : 'برگشت برای اصلاح ثبت شد',
          description: `${cur.studentName} — «${cur.taskTitle}»`,
        })
        setSprintReturn(false)
        setSprintNote('')
        await invalidate()
        q.refetch()
        // صف بعد از رفچ کوچک‌تر می‌شود — رو به جلو بمان
        setSprintIdx((i) => (shown.length <= 1 ? 0 : Math.min(i, shown.length - 2)))
      } else {
        toast({ title: 'انجام نشد', description: r.skipped[0]?.reason, variant: 'destructive' })
      }
    } catch (e) {
      toast({
        title: 'کنش ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  // دور ۸۳ — زنده‌کردنِ همهٔ آینه‌های مردهٔ درایو (POST موجودِ drive-outbox)
  const retryDead = async () => {
    setBusy(true)
    try {
      const r = await api<{ ok: boolean; retried: number }>('/api/drive-outbox', {
        method: 'POST',
        body: { action: 'retry-all-dead' },
      })
      toast({
        title: 'تلاش مجدد آینه‌ها',
        description: `${faDigits(r.retried ?? 0)} کارِ مرده دوباره فعال شد و همین حالا تلاش می‌شود.`,
      })
      await invalidate()
      q.refetch()
    } catch (e) {
      toast({
        title: 'تلاش مجدد ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link)
      toast({ title: 'لینک کپی شد' })
    } catch {
      toast({ title: 'کپی ناموفق بود', variant: 'destructive' })
    }
  }

  // میان‌برهای مرور پیاپی: Enter = بررسی، R = بازگشت، →/← = جابه‌جایی
  useEffect(() => {
    if (!open || !sprint || !cur) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'TEXTAREA' || tag === 'INPUT') return
      if (e.key === 'Enter') {
        e.preventDefault()
        if (!busy && cur && canWriteUi) void runSprintAction('check')
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setSprintIdx((i) => Math.min(i + 1, shown.length - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setSprintIdx((i) => Math.max(i - 1, 0))
      } else if (e.key.toLowerCase() === 'r' && canWriteUi) {
        setSprintReturn((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, sprint, cur, busy, shown.length, canWriteUi])

  // با هر دادهٔ تازه: همه انتخاب شوند (پیش‌فرضِ کارِ گروهی)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const dataKey = q.dataUpdatedAt ? String(q.dataUpdatedAt) : null
  if (open && dataKey && dataKey !== loadedKey && rows.length > 0) {
    setLoadedKey(dataKey)
    setSelected(new Set(rows.map((r) => r.taskId)))
    setSprintIdx(0)
  }
  if (!open && loadedKey) setLoadedKey(null)

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const runAction = async (action: 'check' | 'return') => {
    if (selected.size === 0) return
    setBusy(true)
    try {
      const r = await api<{ ok: boolean; doneCount: number; skipped: { taskId: string; reason: string }[] }>(
        '/api/tasks/queue',
        {
          method: 'POST',
          body: {
            action,
            taskIds: [...selected],
            note: action === 'return' ? note.trim() || null : undefined,
            notify: true,
          },
        }
      )
      const done = r.doneCount
      if (done > 0) {
        toast({
          title: action === 'check' ? 'بررسی گروهی ثبت شد' : 'برگشت گروهی ثبت شد',
          description: `${faDigits(done)} تکلیف ${action === 'check' ? 'بررسی شد' : 'برگشت داده شد'}${r.skipped.length > 0 ? ` · ${faDigits(r.skipped.length)} رد شد` : ''}.`,
        })
        setSelected(new Set())
        setReturnMode(false)
        setNote('')
        await invalidate()
        q.refetch()
      } else {
        toast({ title: 'هیچ تکلیفی تغییر نکرد', description: r.skipped[0]?.reason, variant: 'destructive' })
      }
    } catch (e) {
      toast({
        title: 'کنش گروهی ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-amber-600" />
            صفٔ بازبینی — تحویل‌های منتظرِ بررسی
          </DialogTitle>
          <DialogDescription>
            قدیمی‌ترین اول · انتخاب کن و یک‌جا «بررسی شد» یا «بازگشت برای اصلاح» بزن
          </DialogDescription>
        </DialogHeader>

        {/* دور ۸۳ — نوار ابزار: مرور پیاپی، فیلتر درایو، تلاش مجدد */}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant={sprint ? 'default' : 'outline'}
              size="sm"
              className="h-7 gap-1 text-xs"
              onClick={() => {
                setSprint((v) => !v)
                setSprintIdx(0)
                setSprintReturn(false)
              }}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              مرور پیاپی
            </Button>
            <Button
              variant={driveFilter === 'drive-issue' ? 'default' : 'outline'}
              size="sm"
              className="h-7 gap-1 text-xs"
              onClick={() => setDriveFilter((f) => (f === 'all' ? 'drive-issue' : 'all'))}
            >
              <CloudUpload className="w-3.5 h-3.5" />
              درایوِ مشکل‌دار
            </Button>
            {deadCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950 text-xs"
                onClick={retryDead}
                disabled={busy || !canWriteUi}
              >
                <Undo2 className="w-3.5 h-3.5" />
                تلاش مجدد مرده‌ها ({faDigits(deadCount)})
              </Button>
            )}
          </div>
        )}

        {q.isLoading ? (
          <div className="py-10 text-center text-muted-foreground text-sm flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> در حال گرفتن صف…
          </div>
        ) : sprint && cur ? (
          /* دور ۸۳ — کارتِ مرور پیاپی: یک تحویل در هر لحظه، میان‌برِ صفحه‌کلید */
          <div className={cn('rounded-lg border px-3 py-3 space-y-2', AGE_LEVEL_CLASS[cur.ageLevel])}>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="num">
                مرورِ پیاپی — {faDigits(Math.min(sprintIdx, shown.length - 1) + 1)} از {faDigits(shown.length)} · Enter=بررسی · R=بازگشت · ←→=جابه‌جایی
              </span>
              <button
                className="hover:text-foreground shrink-0"
                onClick={() => setSprintIdx((i) => Math.min(i + 1, shown.length - 1))}
              >
                رد کردن ›
              </button>
            </div>
            <p className="text-sm font-medium">
              {cur.studentName} — «{cur.taskTitle}»
              {cur.attemptNo > 1 && <span className="text-sky-700 dark:text-sky-300 font-normal"> · نوبتِ {faDigits(cur.attemptNo)}</span>}
            </p>
            <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className={cn('num font-medium', cur.ageLevel === 'stale' ? 'text-red-600 dark:text-red-400' : '')}>
                {cur.ageLabel} منتظر
              </span>
              {cur.fileCount > 0 && <span>{faDigits(cur.fileCount)} فایل</span>}
              {cur.everReturned && <span>برگشتیِ قبلی</span>}
              <DriveBadge status={cur.driveStatus} />
            </p>
            {cur.fileNames.length > 0 && (
              <p className="text-xs text-muted-foreground">{cur.fileNames.slice(0, 4).join(' · ')}{cur.fileNames.length > 4 ? ' …' : ''}</p>
            )}
            {cur.note && <p className="text-xs bg-muted/60 rounded px-2 py-1">«{cur.note}»</p>}
            {cur.revisionNote && <p className="text-xs text-amber-700 dark:text-amber-400">برگشتِ قبلی: «{cur.revisionNote}»</p>}
            {(cur.driveLink || cur.studentDriveLink) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {cur.driveLink && (
                  <>
                    <a href={cur.driveLink} target="_blank" rel="noreferrer" className="text-xs underline text-sky-700 dark:text-sky-300">
                      فایل در درایوِ استاد ↗
                    </a>
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                      onClick={() => copyLink(cur.driveLink!)}
                    >
                      <Copy className="w-3 h-3" /> کپی لینک
                    </button>
                  </>
                )}
                {cur.studentDriveLink && (
                  <a href={cur.studentDriveLink} target="_blank" rel="noreferrer" className="text-xs underline text-emerald-700 dark:text-emerald-300">
                    آینهٔ درایوِ شاگرد ↗
                  </a>
                )}
              </div>
            )}
            {sprintReturn && (
              <Textarea
                value={sprintNote}
                onChange={(e) => setSprintNote(e.target.value)}
                placeholder="یادداشت اصلاح (اختیاری — در تلگرام همین شاگرد می‌رود)"
                rows={2}
                maxLength={2000}
              />
            )}
            <div className="flex flex-wrap gap-2">
              {sprintReturn ? (
                <>
                  <Button
                    size="sm"
                    className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white"
                    disabled={busy || !canWriteUi}
                    onClick={() => runSprintAction('return', sprintNote.trim() || null)}
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                    ثبت برگشت
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setSprintReturn(false)}>
                    انصراف
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" className="gap-1.5" disabled={busy || !canWriteUi} onClick={() => runSprintAction('check')}>
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    بررسی شد (Enter)
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-950"
                    disabled={busy || !canWriteUi}
                    onClick={() => setSprintReturn(true)}
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    بازگشت برای اصلاح (R)
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={busy || !canWriteUi}
                    onClick={() => {
                      const task = (data?.tasks ?? []).find((t) => t.id === cur.taskId)
                      if (task) {
                        onClose()
                        onOpenCheck(task)
                      }
                    }}
                  >
                    نمره و صوت ↗
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-muted-foreground text-sm">
            هیچ تحویلِ منتظرِ بررسی‌ای نیست — همه بررسی شده‌اند.
          </div>
        ) : (
          <ScrollArea className="max-h-[46vh] rounded-lg border">
            <div className="divide-y">
              <label className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground cursor-pointer bg-muted/40">
                <input
                  type="checkbox"
                  checked={selected.size === shown.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((r) => r.taskId)) : new Set())}
                  className="accent-primary"
                />
                انتخاب همه ({faDigits(shown.length)})
              </label>
              {shown.map((r) => (
                <label
                  key={r.taskId}
                  className={cn('flex items-start gap-2 px-3 py-2.5 cursor-pointer', selected.has(r.taskId) && 'bg-accent/40')}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(r.taskId)}
                    onChange={() => toggle(r.taskId)}
                    className="accent-primary mt-1"
                  />
                  <div className={cn('flex-1 min-w-0 rounded-md border px-2.5 py-2 space-y-1', AGE_LEVEL_CLASS[r.ageLevel])}>
                    <p className="text-sm font-medium">
                      {r.studentName} — {r.taskTitle}
                      {r.attemptNo > 1 && (
                        <span className="text-sky-700 dark:text-sky-300 font-normal"> · نوبتِ {faDigits(r.attemptNo)}</span>
                      )}
                      {r.everReturned && (
                        <span className="text-amber-700 dark:text-amber-400 font-normal"> · برگشتیِ قبلی</span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className={cn('num font-medium', r.ageLevel === 'stale' ? 'text-red-600 dark:text-red-400' : '')}>
                        {r.ageLabel} منتظر
                      </span>
                      {r.fileCount > 0 && <span>{faDigits(r.fileCount)} فایل</span>}
                      {r.driveLink && <span>درایوِ استاد ✓</span>}
                      {r.studentDriveLink && <span>آینهٔ شاگرد ✓</span>}
                      <DriveBadge status={r.driveStatus} />
                    </p>
                    {r.note && <p className="text-xs bg-muted/60 rounded px-2 py-1">«{r.note}»</p>}
                    {r.revisionNote && (
                      <p className="text-xs text-amber-700 dark:text-amber-400">برگشتِ قبلی: «{r.revisionNote}»</p>
                    )}
                  </div>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:text-foreground mt-2 shrink-0"
                    title="بررسی تکی با نمره و بازخورد صوتی"
                    onClick={(e) => {
                      e.preventDefault()
                      const task = (data?.tasks ?? []).find((t) => t.id === r.taskId)
                      if (task) {
                        onClose()
                        onOpenCheck(task)
                      }
                    }}
                  >
                    تکی ↗
                  </button>
                </label>
              ))}
            </div>
          </ScrollArea>
        )}

        {/* کنش گروهی — فقط وقتی مرور پیاپی خاموش است */}
        {rows.length > 0 && sprint && (
          <DialogFooter className="flex-row gap-2">
            <Button variant="outline" onClick={onClose}>
              بستن
            </Button>
          </DialogFooter>
        )}
        {rows.length > 0 && !sprint && (
          <div className="space-y-2">
            {returnMode && (
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="یادداشت اصلاح برای همهٔ برگشتی‌ها (اختیاری — هر شاگرد پیام خودش را در تلگرام می‌گیرد)"
                rows={2}
                maxLength={2000}
              />
            )}
            <DialogFooter className="flex-row gap-2">
              <Button variant="outline" onClick={onClose}>
                بستن
              </Button>
              <Button
                variant="outline"
                className="gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-950"
                onClick={() => setReturnMode((v) => !v)}
                disabled={busy || !canWriteUi}
              >
                <Undo2 className="w-4 h-4" />
                بازگشت برای اصلاح ({faDigits(selected.size)})
              </Button>
              {returnMode ? (
                <Button onClick={() => runAction('return')} disabled={busy || selected.size === 0 || !canWriteUi} className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />}
                  ثبت برگشت گروهی
                </Button>
              ) : (
                <Button onClick={() => runAction('check')} disabled={busy || selected.size === 0 || !canWriteUi} className="gap-1.5">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  بررسی شد ({faDigits(selected.size)})
                </Button>
              )}
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
})

/** دور ۸۱ — آیکن و رنگِ هر رویدادِ خط زمانی */
const TIMELINE_META: Record<TimelineEvent['kind'], { icon: typeof Check; cls: string }> = {
  submitted: { icon: Upload, cls: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300' },
  checked: { icon: Check, cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  returned: { icon: Undo2, cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  history: { icon: History, cls: 'bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-300' },
  edit: { icon: FileText, cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
  'exchange-in': { icon: Download, cls: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
  'exchange-out': { icon: Send, cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' },
  'mirror-pending': { icon: Clock, cls: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
}

/** دور ۸۱ — دیالوگ خط زمانیِ تکلیف: کل داستانِ تحویل/برگشت/بررسی/درایو در یک نما */
const TimelineDialog = memo(function TimelineDialog({
  task,
  onClose,
}: {
  task: TaskDTO | null
  onClose: () => void
}) {
  const t = useQuery({
    queryKey: ['task-timeline', task?.id],
    queryFn: async () => api<{ events: TimelineEvent[] }>(`/api/tasks/${task?.id}/timeline`),
    enabled: Boolean(task),
  })
  const events = t.data?.events ?? []

  return (
    <Dialog open={Boolean(task)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>خط زمانی تکلیف — {task?.studentName}</DialogTitle>
          <DialogDescription>{task?.title}</DialogDescription>
        </DialogHeader>

        {t.isLoading ? (
          <div className="py-10 text-center text-muted-foreground text-sm flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> در حال گرفتن رویدادها…
          </div>
        ) : events.length === 0 ? (
          <div className="py-10 text-center text-muted-foreground text-sm">هنوز رویدادی ثبت نشده.</div>
        ) : (
          <ScrollArea className="max-h-[55vh]">
            <div className="relative pe-2">
              <div className="absolute top-2 bottom-2 start-[19px] w-px bg-border" aria-hidden />
              <div className="space-y-3">
                {events.map((e) => {
                  const meta = TIMELINE_META[e.kind] ?? TIMELINE_META.edit
                  const Icon = meta.icon
                  return (
                    <div key={`${e.kind}-${e.id}-${e.at}`} className="relative flex gap-3">
                      <span className={cn('w-9 h-9 rounded-full flex items-center justify-center shrink-0 relative z-10 border-2 border-background', meta.cls)}>
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="flex-1 min-w-0 pt-1">
                        <p className="text-sm font-medium">{e.title}</p>
                        {e.detail && <p className="text-xs text-muted-foreground mt-0.5 break-words">{e.detail}</p>}
                        <p className="text-[11px] text-muted-foreground mt-0.5 num">
                          {formatJalali(e.at)} · {new Date(e.at).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}
                        </p>
                        {e.link && (
                          <a
                            href={e.link}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-primary underline underline-offset-4 inline-flex items-center gap-1 mt-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            لینک درایو
                          </a>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </ScrollArea>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            بستن
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

/** قالبهای تکلیف: چکلیستهای پرتکرار — ذخیرهشده در سرور (در بکاپ و اکسل هم میآیند) */

/** دیالوگ تکلیف جدید (بدون ثبت جلسه) — با ارسال گروهی، قالبها، پیوست، تکرار هفتگی، سختی آیتمها، وابستگی و پیش‌نویس */
const NewTaskDialog = memo(function NewTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  // چند شاگرد: یک تکلیف برای هر کدام ساخته می‌شود (کلاس‌های گروهی)
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set())
  const [studentsOpen, setStudentsOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<DraftItem[]>([newDraftItem()])
  const [dueDate, setDueDate] = useState(() => defaultDueDate())
  const [saving, setSaving] = useState(false)
  const [createdTasks, setCreatedTasks] = useState<CreatedTaskInfo[]>([])
  const [sendingAll, setSendingAll] = useState(false)
  const [sendProgress, setSendProgress] = useState('')

  // قالبها از سرور میآیند — در همه مرورگرها و دستگاهها یکی هستند
  const templates = useMemo(() => data?.templates ?? [], [data?.templates])
  const [tplName, setTplName] = useState('')
  const [tplOpen, setTplOpen] = useState(false)

  // تکرار هفتگی (خودکار)
  const [recurring, setRecurring] = useState(false)
  const [weekday, setWeekday] = useState(0) // ۰=شنبه
  const [dueDays, setDueDays] = useState(3)

  // تکلیف وابسته — فقط در حالت تک‌شاگرد؛ تا تحویلِ تکلیفِ مبنا برای شاگرد قفل می‌ماند
  const [dependsOnTaskId, setDependsOnTaskId] = useState('')

  // پیوست تمرین (PDF/عکس/صوت) — چندتایی با drag & drop
  const [files, setFiles] = useState<File[]>([])
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // تمرین جفتی/گروهی
  const [pair, setPair] = useState(false)

  // پیش‌نویس: بازیابی یک‌بار در ابتدا + ذخیرهٔ خودکار با تأخیر ۳۰۰ms
  const [draftRestored, setDraftRestored] = useState(false)
  const [hydrated, setHydrated] = useState(false)

  // شاگردهای فعال — برای انتخاب چندتایی
  const activeStudents = useMemo(
    () => (data?.students || []).filter((s) => s.status === 'active'),
    [data?.students]
  )
  const selectedStudentNames = useMemo(
    () => (data?.students || []).filter((s) => selectedStudents.has(s.id)),
    [data?.students, selectedStudents]
  )

  // در حالت تک‌شاگرد، تکلیفهای در جریانِ همان شاگرد مبنای وابستگی می‌شوند (قالب هفتگی مستثنی)
  const singleStudentId = selectedStudents.size === 1 ? Array.from(selectedStudents)[0] ?? null : null
  const depOptions = useMemo(
    () =>
      singleStudentId
        ? (data?.tasks || []).filter(
            (t) => t.studentId === singleStudentId && (t.status === 'pending' || t.status === 'submitted') && !t.recurring
          )
        : [],
    [data?.tasks, singleStudentId]
  )

  /** بازیابی پیش‌نویس ذخیره‌شده — فقط وقتی چیزی داخلش باشد */
  useEffect(() => {
    // دور ۳۲ (مرحلهٔ ۲۴ ممیزی) — setStateهای همگام داخل effect رندر آبشاری
    // می‌سازند (react-hooks/set-state-in-effect): خواندن/اعتبارسنجی پیش‌نویس
    // همان‌جا می‌ماند ولی اعمالِ state به یک queueMicrotask می‌رود تا از چرخهٔ
    // سینکِ رندر خارج شود. رفتار کاربری دقیقاً همان است (یک‌بار در سوارشدن).
    let restore: Partial<TaskDraft> | null = null
    try {
      const raw = localStorage.getItem(DRAFT_KEY)
      if (raw) {
        const d = JSON.parse(raw) as Partial<TaskDraft>
        const savedIds = Array.isArray(d.studentIds) ? d.studentIds.map(String).filter(Boolean) : []
        const restoredIds = savedIds.filter((id) => (data?.students || []).some((s) => s.id === id))
        const restoredItems = Array.isArray(d.items)
          ? d.items.map((it) => ({
              ...newDraftItem(),
              text: typeof it?.text === 'string' ? it.text : '',
              difficulty: [1, 2, 3].includes(Number(it?.difficulty)) ? Number(it.difficulty) : null,
            }))
          : []
        const hasContent =
          restoredIds.length > 0 ||
          String(d.title ?? '').trim() !== '' ||
          restoredItems.some((it) => it.text.trim() !== '')
        if (hasContent) restore = d
      }
    } catch {
      // پیش‌نویس خراب است — نادیده گرفته می‌شود
    }
    if (restore) {
      const d = restore
      queueMicrotask(() => {
        const savedIds = Array.isArray(d.studentIds) ? d.studentIds.map(String).filter(Boolean) : []
        const restoredIds = savedIds.filter((id) => (data?.students || []).some((s) => s.id === id))
        const restoredItems = Array.isArray(d.items)
          ? d.items.map((it) => ({
              ...newDraftItem(),
              text: typeof it?.text === 'string' ? it.text : '',
              difficulty: [1, 2, 3].includes(Number(it?.difficulty)) ? Number(it.difficulty) : null,
            }))
          : []
        if (restoredIds.length > 0) setSelectedStudents(new Set(restoredIds))
        if (typeof d.title === 'string') setTitle(d.title)
        if (restoredItems.length > 0) setItems(restoredItems)
        if (d.dueDate) {
          const dd = new Date(d.dueDate)
          if (!isNaN(dd.getTime())) setDueDate(dd)
        }
        if (typeof d.recurring === 'boolean') setRecurring(d.recurring)
        if (typeof d.recurringWeekday === 'number') setWeekday(Math.min(6, Math.max(0, Math.round(d.recurringWeekday))))
        if (typeof d.recurringDueDays === 'number') setDueDays(Math.min(14, Math.max(1, Math.round(d.recurringDueDays))))
        if (typeof d.dependsOnTaskId === 'string') setDependsOnTaskId(d.dependsOnTaskId)
        setDraftRestored(true)
      })
    }
    // دور ۳۲ — hydrated هم مثل بازیابی پیش‌نویس خارج از چرخهٔ سینکِ رندر
    queueMicrotask(() => setHydrated(true))
    // فقط یک‌بار در ابتدای کار
  }, [])

  /** ذخیرهٔ خودکار پیش‌نویس با تأخیر ۳۰۰ms — پیش‌نویسِ خالی پاک می‌شود */
  useEffect(() => {
    if (!hydrated) return
    const draft: TaskDraft = {
      studentIds: [...selectedStudents],
      title,
      items: items.map((i) => ({ text: i.text, difficulty: i.difficulty })),
      dueDate: dueDate.toISOString(),
      recurring,
      recurringWeekday: weekday,
      recurringDueDays: dueDays,
      dependsOnTaskId,
    }
    const hasContent =
      draft.studentIds.length > 0 || draft.title.trim() !== '' || draft.items.some((i) => i.text.trim() !== '')
    const timer = setTimeout(() => {
      try {
        if (hasContent) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
        else localStorage.removeItem(DRAFT_KEY)
      } catch {
        // localStorage پر یا غیرفعال — پیش‌نویس ذخیره نمی‌شود
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [hydrated, selectedStudents, title, items, dueDate, recurring, weekday, dueDays, dependsOnTaskId])

  const toggleStudent = (id: string) => {
    setSelectedStudents((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllStudents = () => {
    setSelectedStudents((prev) => (prev.size === activeStudents.length ? new Set() : new Set(activeStudents.map((s) => s.id))))
  }

  /** دور انداختن پیش‌نویسِ بازیابی‌شده — فرم به حالت اولیه برمی‌گردد */
  const discardDraft = () => {
    try {
      localStorage.removeItem(DRAFT_KEY)
    } catch {
      // localStorage پر یا غیرفعال
    }
    setSelectedStudents(new Set())
    setTitle('')
    setItems([newDraftItem()])
    setDueDate(defaultDueDate())
    setRecurring(false)
    setWeekday(0)
    setDueDays(3)
    setDependsOnTaskId('')
    setDraftRestored(false)
  }

  /** بارگذاری قالب: چک‌لیست فرم با قالب جایگزین می‌شود (عنوان اگر خالی بود، نام قالب) */
  const applyTemplate = (tpl: TaskTemplateDTO) => {
    setItems(tpl.items.length > 0 ? tpl.items.map((text) => ({ ...newDraftItem(), text })) : [newDraftItem()])
    if (!title.trim()) setTitle(tpl.name)
    toast({ title: `قالب «${tpl.name}» بارگذاری شد`, description: 'چک‌لیست پر شد — می‌توانی ویرایشش کنی' })
  }

  /** ذخیرهٔ چک‌لیست فعلی به‌عنوان قالب قابل استفادهٔ مجدد — روی سرور */
  const saveTemplate = async () => {
    const name = tplName.trim()
    const cleanItems = items.map((i) => i.text.trim()).filter(Boolean)
    if (!name) {
      toast({ title: 'نام قالب را بنویس', variant: 'destructive' })
      return
    }
    if (cleanItems.length === 0) {
      toast({ title: 'چک‌لیست خالی است', description: 'برای ذخیره قالب، حداقل یک مورد بنویس', variant: 'destructive' })
      return
    }
    try {
      const exists = templates.some((t) => t.name === name)
      if (exists) await api(`/api/templates?id=${templates.find((t) => t.name === name)!.id}`, { method: 'DELETE' })
      await api('/api/templates', { body: { name, items: cleanItems } })
      await invalidate()
      setTplName('')
      setTplOpen(false)
      toast({ title: 'قالب ذخیره شد', description: `«${name}» — روی همه دستگاهها در دسترس است` })
    } catch (e) {
      toast({ title: 'ذخیرهٔ قالب ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

  const removeTemplate = async (id: string) => {
    try {
      await api(`/api/templates?id=${id}`, { method: 'DELETE' })
      await invalidate()
    } catch {
      // حذف ناموفق مهم نیست — لیست بعد از invalidate درست میشود
    }
  }

  const handleCreate = async () => {
    const cleanItems = items.map((i) => ({ text: i.text.trim(), difficulty: i.difficulty })).filter((i) => i.text)
    if (selectedStudents.size === 0) {
      toast({ title: 'حداقل یک شاگرد را انتخاب کن', variant: 'destructive' })
      return
    }
    if (!title.trim()) {
      toast({ title: 'عنوان تکلیف را بنویس', variant: 'destructive' })
      return
    }
    if (cleanItems.length === 0) {
      toast({ title: 'حداقل یک مورد به چک‌لیست اضافه کن', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      // سرور برای هر شاگردِ انتخاب‌شده یک تکلیف جدا می‌سازد تا تحویل و بازخورد جدا باشد
      const r = await api<{ tasks: { id: string; studentId: string }[]; count: number }>('/api/tasks', {
        body: {
          studentIds: [...selectedStudents],
          title: title.trim(),
          items: cleanItems,
          dueDate: dueDate.toISOString(),
          recurring,
          recurringWeekday: recurring ? weekday : undefined,
          recurringDueDays: recurring ? dueDays : undefined,
          // وابستگی فقط در حالت تک‌شاگرد معنا دارد
          dependsOnTaskId: selectedStudents.size === 1 ? dependsOnTaskId || null : null,
          // تمرین جفتی — وقتی چند شاگرد انتخاب شده
          pair: pair && selectedStudents.size >= 2,
        },
      })
      // آپلود پیوستهای تمرین برای تکلیفهای ساخته‌شده
      if (files.length > 0) {
        for (const created of r.tasks) {
          for (const f of files) {
            try {
              const fd = new FormData()
              fd.append('file', f)
              await fetch(`/api/tasks/${created.id}/attachments`, { method: 'POST', body: fd })
            } catch {
              // خطای آپلود تک فایل بقیه را متوقف نکند
            }
          }
        }
      }
      await invalidate()
      setCreatedTasks(
        r.tasks.map((ct) => {
          const student = data?.students.find((s) => s.id === ct.studentId)
          return {
            id: ct.id,
            studentId: ct.studentId,
            studentName: student?.name || '',
            studentEmail: student?.email || null,
            title: title.trim(),
            dueDate: dueDate.toISOString(),
            items: cleanItems.map((it, i) => ({ id: `${ct.id}-${i}`, text: it.text })),
          }
        })
      )
      // ریست فرم + پاک‌کردن پیش‌نویس
      setTitle('')
      setItems([newDraftItem()])
      setSelectedStudents(new Set())
      setFiles([])
      setRecurring(false)
      setDependsOnTaskId('')
      try {
        localStorage.removeItem(DRAFT_KEY)
      } catch {
        // localStorage پر یا غیرفعال
      }
      setDraftRestored(false)
      toast({
        title: r.count === 1 ? 'تکلیف ساخته شد' : `تکلیف برای ${faDigits(r.count)} شاگرد ساخته شد`,
        description: r.count === 1 ? undefined : 'برای هر شاگرد یک تکلیف جداگانه ساخته شد',
      })
    } catch (e) {
      toast({
        title: 'ساخت تکلیف ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  /** ارسال گروهی: تک‌تک تکلیف‌های ساخته‌شده برای شاگردانشان ایمیل می‌شود */
  const handleSendAll = async () => {
    if (createdTasks.length === 0) return
    // حالت یک‌کلیکی (بدون SMTP) برای چند شاگرد جواب نمی‌دهد — فقط آخرین پنجره Gmail باز می‌شود
    if (!data?.settings.smtpConfigured) {
      toast({
        title: 'جیمیل وصل نیست',
        description:
          'برای ارسال همزمان به چند شاگرد، جیمیل را از «تنظیمات ← ایمیل» وصل کن تا ایمیل‌ها خودکار بروند. تا آن موقع، تکلیف‌ها را از لیست یکی‌یکی با دکمه «ارسال چک‌لیست» بفرست.',
        variant: 'destructive',
      })
      return
    }
    setSendingAll(true)
    let sent = 0
    const total = createdTasks.length
    for (let i = 0; i < total; i++) {
      const t = createdTasks[i]
      setSendProgress(`${faDigits(i + 1)} از ${faDigits(total)} — ${t.studentName}`)
      try {
        // دور ۲۲: توکن از API اختصاصی
        const tokens = await getStudentTokens(t.studentId)
        const result = await deliverTask(
          t,
          tokens?.token,
          data?.settings.teacherName || 'استاد',
          data?.settings.publicBaseUrl ?? null
        )
        if (result.ok) sent++
      } catch {
        // خطای تک شاگرد بقیه را متوقف نکند
      }
    }
    setSendingAll(false)
    setSendProgress('')
    // قبل از invalidate بسته می‌شود تا دکمهٔ «ارسال» در فاصلهٔ تازه‌سازی دوباره کلیک نشود (ایمیل تکراری)
    setCreatedTasks([])
    onClose()
    await invalidate()
    toast({
      title: 'ارسال گروهی تمام شد',
      description: `${faDigits(sent)} از ${faDigits(total)} ایمیل رفت.`,
    })
  }

  /**
   * دور ۸۰ — ارسال گروهیِ با ربات تلگرام: کارتِ هر تکلیف (چک‌لیست + مهلت +
   * دکمهٔ صفحهٔ شاگرد) برای شاگردش می‌رود — همان کانالی که شاگرد در آن
   * جواب می‌دهد. شکستِ تک‌شاگردِ بی‌تلگرام بقیه را متوقف نمی‌کند.
   */
  const handleSendAllViaBot = async () => {
    if (createdTasks.length === 0) return
    setSendingAll(true)
    let sent = 0
    let noChat = 0
    const total = createdTasks.length
    for (let i = 0; i < total; i++) {
      const t = createdTasks[i]
      setSendProgress(`${faDigits(i + 1)} از ${faDigits(total)} — ${t.studentName}`)
      try {
        await api(`/api/tasks/${t.id}/telegram`, { body: { action: 'send' } })
        sent++
      } catch (e) {
        // بی‌تلگرام/شکستِ ارسال — شمارش جدا؛ بقیه ادامه می‌یابند
        if (e instanceof Error && /تلگرام|telegram/i.test(e.message)) noChat++
      }
    }
    setSendingAll(false)
    setSendProgress('')
    setCreatedTasks([])
    onClose()
    await invalidate()
    toast({
      title: 'ارسال گروهی با ربات تمام شد',
      description: `${faDigits(sent)} از ${faDigits(total)} کارت رفت${noChat > 0 ? ` — ${faDigits(noChat)} شاگرد تلگرام ندارد (ایمیلش را جدا بفرست)` : ''}.`,
    })
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>تکلیف جدید (بدون جلسه)</DialogTitle>
            <DialogDescription>مثلاً برای تعیین پروژه یا تمرین بین جلسه‌ها</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* پیش‌نویس بازیابی‌شده — با × دور انداخته می‌شود */}
            {draftRestored && (
              <div className="inline-flex items-center gap-1.5 rounded-full border bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
                پیش‌نویس بازیابی شد
                <button
                  type="button"
                  onClick={discardDraft}
                  className="text-muted-foreground/70 hover:text-destructive transition-colors"
                  aria-label="دور انداختن پیش‌نویس"
                  title="دور انداختن پیش‌نویس"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* انتخاب شاگردها — چندتایی برای کلاس‌های گروهی */}
            <div className="space-y-2">
              <Label>شاگرد(ها)</Label>
              <Popover open={studentsOpen} onOpenChange={setStudentsOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="h-9 w-full rounded-md border bg-transparent px-3 text-sm flex items-center justify-between gap-2 hover:bg-accent transition-colors"
                  >
                    <span className="truncate">
                      {selectedStudents.size === 0
                        ? 'انتخاب شاگرد…'
                        : selectedStudents.size === 1
                          ? selectedStudentNames[0]?.name || 'یک شاگرد'
                          : `${faDigits(selectedStudents.size)} شاگرد انتخاب شده`}
                    </span>
                    <ChevronsUpDown className="w-4 h-4 shrink-0 opacity-50" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="p-2 w-(--radix-popover-trigger-width)">
                  <div className="flex items-center justify-between px-2 pb-2 text-xs text-muted-foreground">
                    <span>برای چند شاگرد</span>
                    {activeStudents.length > 1 && (
                      <button type="button" onClick={selectAllStudents} className="text-primary hover:underline">
                        {selectedStudents.size === activeStudents.length ? 'پاک‌کردن انتخاب' : 'انتخاب همه'}
                      </button>
                    )}
                  </div>
                  {activeStudents.length === 0 ? (
                    <p className="px-2 py-3 text-xs text-muted-foreground">شاگرد فعالی نیست</p>
                  ) : (
                    <ScrollArea className="h-48">
                      <div className="space-y-0.5">
                        {activeStudents.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleStudent(s.id)}
                            aria-pressed={selectedStudents.has(s.id)}
                            className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent transition-colors text-start"
                          >
                            {/* دور ۵۸ — چک‌باکس ویژوالی (نه <Checkbox> رادیکس):
                                رادیکس خودش <button> می‌سازد و داخل ردیفِ <button>
                                یعنی button داخل button → خطای hydration. */}
                            <span
                              aria-hidden
                              className={cn(
                                'size-4 shrink-0 rounded-[4px] border shadow-xs flex items-center justify-center',
                                selectedStudents.has(s.id)
                                  ? 'bg-primary border-primary text-primary-foreground'
                                  : 'border-input dark:bg-input/30'
                              )}
                            >
                              {selectedStudents.has(s.id) && <Check className="size-3.5" />}
                            </span>
                            <span className="truncate">{s.name}</span>
                          </button>
                        ))}
                      </div>
                    </ScrollArea>
                  )}
                </PopoverContent>
              </Popover>
              {selectedStudentNames.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedStudentNames.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggleStudent(s.id)}
                      aria-label={`حذف ${s.name} از انتخاب`}
                      className="h-7 px-2.5 rounded-full border border-primary/40 bg-primary/10 text-primary text-xs inline-flex items-center gap-1 hover:bg-primary/20 transition-colors"
                    >
                      {s.name}
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              )}
              {selectedStudents.size > 1 && (
                <p className="text-xs text-muted-foreground">برای هر کدام یک تکلیف جداگانه ساخته می‌شود</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="nt-title">عنوان</Label>
              <Input
                id="nt-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثلاً: پروژه پایانی فصل ۳ — معرفی خانواده"
              />
            </div>

            {/* قالب‌های ذخیره‌شده */}
            {templates.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">قالب‌های ذخیره‌شده</Label>
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((t) => (
                    <span
                      key={t.id}
                      className="inline-flex items-center rounded-full border bg-muted/50 text-sm overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => applyTemplate(t)}
                        className="px-3 py-1 hover:text-primary transition-colors"
                        title="بارگذاری این قالب"
                      >
                        {t.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeTemplate(t.id)}
                        className="px-2 py-1 text-muted-foreground/70 hover:text-destructive transition-colors"
                        aria-label={`حذف قالب ${t.name}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* ذخیرهٔ قالب جدید */}
            {tplOpen ? (
              <div className="flex gap-2">
                <Input
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="نام قالب، مثلاً: تمرین فعل‌ها"
                  className="text-sm"
                  onKeyDown={(e) => e.key === 'Enter' && saveTemplate()}
                />
                <Button type="button" size="sm" onClick={saveTemplate} className="shrink-0">
                  ذخیره
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setTplOpen(false)} className="shrink-0">
                  انصراف
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setTplOpen(true)}
                className="text-xs text-primary hover:underline flex items-center gap-1"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                ذخیرهٔ این چک‌لیست به‌عنوان قالب
              </button>
            )}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>چک‌لیست</Label>
                <span className="text-[10px] text-muted-foreground">سختی هر مورد: ★ آسان · ★★ متوسط · ★★★ سخت</span>
              </div>
              <div className="space-y-2">
                {items.map((item, i) => (
                  <div key={item.id} className="flex flex-wrap items-center gap-2">
                    <Input
                      value={item.text}
                      onChange={(e) => {
                        const next = [...items]
                        next[i] = { ...item, text: e.target.value }
                        setItems(next)
                      }}
                      placeholder="مورد تکلیف…"
                      className="flex-1 min-w-40"
                    />
                    {/* سختی مورد — با زدن دکمهٔ فعالِ فعلی به «بدون سختی» برمی‌گردد */}
                    <div className="flex items-center h-9 rounded-md border shrink-0" role="group" aria-label="سختی مورد">
                      {[1, 2, 3].map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() =>
                            setItems(items.map((it, j) => (j === i ? { ...it, difficulty: it.difficulty === d ? null : d } : it)))
                          }
                          aria-pressed={item.difficulty === d}
                          title={DIFFICULTY_LABELS[d]}
                          className={cn(
                            'h-full px-1.5 flex items-center gap-0.5 transition-colors',
                            d !== 1 && 'border-s border-border',
                            item.difficulty === d ? 'bg-amber-50 dark:bg-amber-950/60' : 'hover:bg-accent'
                          )}
                        >
                          {Array.from({ length: d }).map((_, k) => (
                            <Star
                              key={k}
                              className={cn(
                                'w-3 h-3',
                                item.difficulty === d ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/50'
                              )}
                            />
                          ))}
                        </button>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => setItems(items.filter((_, j) => j !== i))}
                      disabled={items.length === 1}
                      aria-label="حذف مورد"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => setItems([...items, newDraftItem()])}
              >
                <Plus className="w-4 h-4" />
                افزودن مورد
              </Button>
            </div>
            <JalaliDateInput value={dueDate} onChange={setDueDate} label="مهلت تحویل" />

            {/* تکلیف وابسته — فقط در حالت تک‌شاگرد؛ تا تحویلِ تکلیفِ مبنا برای شاگرد قفل است */}
            {selectedStudents.size > 1 ? (
              <p className="text-xs text-muted-foreground">وابستگی فقط برای یک شاگرد</p>
            ) : selectedStudents.size === 1 ? (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">بعد از تحویل این تکلیف باز شود</Label>
                <select
                  value={depOptions.some((t) => t.id === dependsOnTaskId) ? dependsOnTaskId : ''}
                  onChange={(e) => setDependsOnTaskId(e.target.value)}
                  className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                  disabled={depOptions.length === 0}
                >
                  <option value="">بدون وابستگی</option>
                  {depOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
                {depOptions.length === 0 && (
                  <p className="text-[10px] text-muted-foreground">تکلیفِ در جریانی برای این شاگرد نیست</p>
                )}
              </div>
            ) : null}

            {/* پیوست تمرین — آپلود چندتایی با کشیدن-ورها کردن */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground flex items-center gap-1">
                <Paperclip className="w-3.5 h-3.5" />
                پیوست تمرین (اختیاری — چندتایی)
              </Label>
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOver(false)
                  if (e.dataTransfer?.files?.length) {
                    setFiles(Array.from(e.dataTransfer.files))
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  'rounded-lg border-2 border-dashed cursor-pointer text-sm text-muted-foreground transition-colors py-4 px-3 text-center',
                  dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'
                )}
              >
                <Upload className="w-5 h-5 mx-auto mb-1 opacity-60" />
                <p className="text-xs">فایل‌ها را اینجا رها کن یا کلیک کن</p>
                {files.length > 0 && (
                  <p className="text-[11px] text-primary mt-1 truncate">
                    {faDigits(files.length)} فایل: {files.map((f) => f.name).join('، ')}
                  </p>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.mp3,.m4a,.webm,.ogg,.mp4,.txt,.docx,.xlsx,.zip"
                  onChange={(e) => setFiles(Array.from(e.target.files || []))}
                />
              </div>
              {files.length > 0 && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => setFiles([])}
                >
                  حذف انتخاب فایل‌ها
                </button>
              )}
            </div>

            {/* تمرین جفتی — مکالمهٔ هم‌تمرینی */}
            {selectedStudents.size >= 2 && (
              <div className="rounded-lg border border-violet-200 dark:border-violet-900 bg-violet-50/50 dark:bg-violet-950/30 p-3 space-y-1">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pair}
                    onChange={(e) => setPair(e.target.checked)}
                    className="w-4 h-4 accent-primary"
                  />
                  <UsersRound className="w-4 h-4 text-violet-600" />
                  تمرین جفتی/گروهی
                </label>
                <p className="text-[10px] text-muted-foreground leading-5">
                  هر شاگرد هم‌تمرینی‌هایش را در صفحهٔ خودش می‌بیند — برای تمرین مکالمه با هم.
                </p>
              </div>
            )}

            {/* تکرار هفتگی خودکار */}
            <div className="rounded-lg border p-3 space-y-2">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={recurring}
                  onChange={(e) => setRecurring(e.target.checked)}
                  className="w-4 h-4 accent-primary"
                />
                <Repeat className="w-4 h-4 text-sky-600" />
                تکرار هفتگی خودکار
              </label>
              {recurring && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">روز ساخت تکلیف</Label>
                    <select
                      value={weekday}
                      onChange={(e) => setWeekday(Number(e.target.value))}
                      className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                    >
                      {PERSIAN_WEEKDAYS.map((d, i) => (
                        <option key={d} value={i}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">مهلت چند روز بعد؟</Label>
                    <select
                      value={dueDays}
                      onChange={(e) => setDueDays(Number(e.target.value))}
                      className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                    >
                      {[1, 2, 3, 4, 5, 6].map((d) => (
                        <option key={d} value={d}>
                          {faDigits(d)} روز
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="col-span-2 text-xs text-muted-foreground">
                    هر {PERSIAN_WEEKDAYS[weekday]} همین چک‌لیست خودکار ساخته و برای شاگرد ارسال می‌شود (ایمیل یا تلگرامِ وصل‌شده).
                  </p>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleCreate} disabled={saving} className="gap-1.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              {selectedStudents.size > 1
                ? `ساخت تکلیف برای ${faDigits(selectedStudents.size)} شاگرد`
                : 'ساخت تکلیف'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ارسال بعد از ساخت — گروهی */}
      <Dialog open={createdTasks.length > 0} onOpenChange={(o) => !o && setCreatedTasks([])}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>تکلیف ساخته شد</DialogTitle>
            <DialogDescription>
              «{createdTasks[0]?.title}» برای {faDigits(createdTasks.length)} شاگرد
              {createdTasks.length > 1 ? ' — برای همه ارسالش کنی؟' : ' — ارسالش کنی؟'}
            </DialogDescription>
          </DialogHeader>
          {createdTasks.length > 1 && (
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {createdTasks.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1 rounded-full bg-muted/60 border text-xs px-2.5 py-1">
                  <Check className="w-3 h-3 text-emerald-600" />
                  {t.studentName}
                </span>
              ))}
            </div>
          )}
          <DialogFooter className="flex-row gap-2 flex-wrap">
            <Button variant="outline" onClick={() => setCreatedTasks([])} disabled={sendingAll}>
              بعداً
            </Button>
            <Button onClick={handleSendAll} disabled={sendingAll} className="gap-1.5">
              {sendingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {sendingAll
                ? sendProgress || 'در حال ارسال…'
                : createdTasks.length > 1
                  ? `ایمیل برای همه (${faDigits(createdTasks.length)})`
                  : 'ارسال چک‌لیست'}
            </Button>
            {/* دور ۸۰ — کانال دومِ ارسال گروهی: کارت ربات (همان جایی که شاگرد جواب می‌دهد) */}
            {Boolean(data?.settings.telegramConfigured) && (
              <Button
                onClick={handleSendAllViaBot}
                disabled={sendingAll}
                variant="secondary"
                className="gap-1.5 text-sky-700 dark:text-sky-300"
                title="کارت تکلیف (چک‌لیست + مهلت + لینک صفحهٔ شاگرد) در تلگرام هر کدام می‌رود"
              >
                <Bot className="w-4 h-4" />
                {createdTasks.length > 1 ? `ربات برای همه (${faDigits(createdTasks.length)})` : 'ارسال با ربات'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
})
