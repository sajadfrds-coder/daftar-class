'use client'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۰ (دی ۱۴۰۵) — میز کارِ درایو (تب «درایو») — drive-view.tsx
 * ————————————————————————————————————————————————
 *
 *  پشتِ این تب، دو زیرساختِ آمادهٔ دورهای ۷۸/۷۹ برای اولین‌بار UI می‌گیرند:
 *   • دفتر کل مبادلهٔ اسناد (DriveExchange): هر چیزی که بین استاد و شاگرد
 *     رفته/آمده — با هر دو لینکِ درایو (استاد + شاگرد)
 *   • صفٔ مقاوم درایو (DriveOutbox): آپلودهای شکست‌خوردهٔ گذرا که زمان‌بندِ
 *     ۵دقیقه‌ای با backoff دوباره می‌زند — این‌جا استاد می‌بیند/لمس می‌کند
 *
 *  هر دو با کلیدهای لایو (SSE/پُلِ ۶۰ثانیه‌ای) تازه می‌شوند: دریافتیِ تازهٔ
 *  ربات همان لحظه این‌جا می‌آید.
 *
 *  اعمال استاد: ارسال گروهی سند (دیالوگ مشترک)، فیلتر دفتر کل، تلاشِ دوبارهٔ
 *  کارِ مرده، تخلیهٔ فوریِ صف و جاروی مرده‌ها.
 *
 *  دور ۸۲ — دو چیز تازه:
 *   • بستهٔ تصحیح (گام ۳): تیک سندها → یک ZIP پوشه‌ای → ردیف‌ها بایگانی
 *   • جستجوی دفتر کل (گام ۴): نام فایل/کپشن با debounce — و ردیف‌های
 *     «وبِ شاگرد» (source=web از بارگذاری مستقیم مرورگرِ شاگرد) با همان
 *     فیلترها پیدا می‌شوند
 *
 *  دور ۸۵ — چرخهٔ نمرهٔ سند:
 *   • نشانِ نمرهٔ ۱-۵ و بازخورد روی ردیف‌های دریافتی (gradeMeta — رنگِ دم)
 *   • دیالوگِ نمره‌دهی: تکی (دکمهٔ ستارهٔ هر ردیفِ دریافتی) یا گروهی (نوارِ
 *     انتخاب) — نمرهٔ اختیاری + بازخورد + اعلانِ مقاوم به شاگرد؛ ذخیره =
 *     جایگزینی (POST /api/drive-exchange/grade)
 */

import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Clock,
  Cloud,
  CloudUpload,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, useAppData } from '@/lib/client'
import { useToast } from '@/hooks/use-toast'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import {
  ARCHIVE_MAX_IDS,
  FEEDBACK_MAX_CHARS,
  GRADE_BATCH_MAX_IDS,
  GRADE_MAX,
  GRADE_MIN,
  formatBytes,
  gradeMeta,
  kindMeta,
  directionMeta,
  outboxStateMeta,
  sourceLabel,
  targetLabel,
} from '@/lib/drive-bulk-core'
import DriveSendDialog, { type DriveSendStudent } from '@/components/teacher/drive-send-dialog'
import type { DriveExchangeDTO, DriveExchangeStatsDTO, TaskDTO } from '@/lib/types'

// ————————— انواعِ پاسخ API —————————

interface ExchangeListResponse {
  exchanges: DriveExchangeDTO[]
  stats: DriveExchangeStatsDTO
}

export interface DriveOutboxJob {
  id: string
  target: string
  studentId: string | null
  studentName: string | null
  taskId: string | null
  fileName: string
  fileSize: number
  attempts: number
  nextTryAt: string
  lastError: string | null
  createdAt: string
  sentAt: string | null
  dead: boolean
  resultLink: string | null
}

interface DriveOutboxResponse {
  jobs: DriveOutboxJob[]
  stats: { pending: number; dead: number; sentLast7d: number; oldestPendingMin: number | null }
}

/** کارت آمار — چیپِ عدد با عنوان */
function StatCard({ title, value, tone }: { title: string; value: string; tone?: 'ok' | 'warn' | 'bad' | 'info' }) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2.5 min-w-0">
      <p className="text-[10px] text-muted-foreground truncate">{title}</p>
      <p
        className={cn(
          'text-sm font-bold num',
          tone === 'ok' && 'text-emerald-600 dark:text-emerald-400',
          tone === 'warn' && 'text-amber-600 dark:text-amber-400',
          tone === 'bad' && 'text-destructive',
          tone === 'info' && 'text-blue-600 dark:text-blue-400',
        )}
      >
        {value}
      </p>
    </div>
  )
}

/** زمانِ نسبیِ فارسی: «۴ دقیقه پیش / ۳ ساعت پیش / ۲ روز پیش» */
function relFa(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 0) return formatJalali(iso)
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'همین حالا'
  if (min < 60) return `${faDigits(min)} دقیقه پیش`
  const h = Math.floor(min / 60)
  if (h < 24) return `${faDigits(h)} ساعت پیش`
  return `${faDigits(Math.floor(h / 24))} روز پیش`
}

function KindIcon({ kind, className }: { kind: string; className?: string }) {
  if (kind === 'audio') return <FileAudio className={className} />
  if (kind === 'image') return <FileImage className={className} />
  return <FileText className={className} />
}

// ————————— دفتر کل مبادلات —————————

const LedgerRow = memo(function LedgerRow({
  x,
  selectable,
  selected,
  onToggle,
  onGrade,
}: {
  x: DriveExchangeDTO
  /** دور ۸۲ — تیکِ بستهٔ تصحیح (فقط تب‌های فعال؛ ردیف بایگانی‌شده تیک نمی‌خورد) */
  selectable: boolean
  selected: boolean
  onToggle: (id: string) => void
  /** دور ۸۵ — بازکردنِ دیالوگِ نمره‌دهیِ همین سند (فقط ردیف‌های دریافتی) */
  onGrade?: (x: DriveExchangeDTO) => void
}) {
  const k = kindMeta(x.kind)
  const d = directionMeta(x.direction)
  const gm = gradeMeta(x.grade ?? null)
  return (
    <div
      className={cn(
        'rounded-lg border px-3 py-2.5 flex items-start gap-2.5',
        x.archived && 'opacity-60'
      )}
    >
      {selectable && (
        <Checkbox
          checked={selected}
          onCheckedChange={() => onToggle(x.id)}
          className="mt-1 shrink-0"
          aria-label={`انتخاب ${x.fileName}`}
        />
      )}
      <KindIcon kind={x.kind} className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="font-medium text-sm truncate">{x.fileName}</p>
          <Badge variant="outline" className={cn('text-[10px] px-1.5', k.badge)}>
            {k.label}
          </Badge>
          <Badge variant="outline" className={cn('text-[10px] px-1.5', d.badge)}>
            {x.direction === 'outbound' ? <ArrowUpFromLine className="w-3 h-3" /> : <ArrowDownToLine className="w-3 h-3" />}
            {d.label}
          </Badge>
          <Badge variant="outline" className="text-[10px] px-1.5">
            <MessageSquare className="w-3 h-3" />
            {sourceLabel(x.source)}
          </Badge>
          {/* دور ۸۵ — نمرهٔ سندِ دریافتی: نشانِ رنگی ۱-۵ (رنگِ دم) یا «بازخورد» */}
          {x.grade != null && (
            <Badge variant="outline" className={cn('text-[10px] px-1.5', gm.badge)}>
              <Star className="w-3 h-3" />
              {gm.label}
            </Badge>
          )}
          {x.grade == null && x.feedback && (
            <Badge variant="outline" className="text-[10px] px-1.5">
              بازخورد
            </Badge>
          )}
          {x.archived && (
            <Badge variant="outline" className="text-[10px] px-1.5">
              <Archive className="w-3 h-3" />
              بایگانی‌شده
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground truncate">
          {x.studentName} — {formatBytes(x.fileSize)} — {relFa(x.createdAt)} ({formatJalali(x.createdAt)})
          {x.taskId ? ' — وصل به تکلیف' : ''}
        </p>
        {x.caption && <p className="text-xs italic text-muted-foreground/80 truncate">«{x.caption}»</p>}
        {/* دور ۸۵ — بازخوردِ استاد روی همین سند */}
        {x.feedback && (
          <p className="text-xs truncate text-amber-700 dark:text-amber-300/90" title={x.feedback}>
            بازخوردِ استاد: «{x.feedback}»
          </p>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
          {x.teacherDriveLink && (
            <a href={x.teacherDriveLink} target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">
              <Cloud className="w-3 h-3" /> درایو من
            </a>
          )}
          {x.studentDriveLink && (
            <a href={x.studentDriveLink} target="_blank" rel="noreferrer" className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1">
              <Cloud className="w-3 h-3" /> درایو شاگرد
            </a>
          )}
          {x.studentFolderLink && (
            <a href={x.studentFolderLink} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-primary hover:underline inline-flex items-center gap-1">
              <Inbox className="w-3 h-3" /> پوشهٔ شاگرد
            </a>
          )}
          {!x.teacherDriveLink && !x.studentDriveLink && (
            <span className="text-muted-foreground/70 inline-flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 text-amber-500" /> لینکِ درایو ساخته نشد
            </span>
          )}
        </div>
      </div>
      {/* دور ۸۵ — نمره‌دهیِ همین سندِ دریافتی (ستارهٔ پُر = نمره‌دار) */}
      {x.direction === 'inbound' && onGrade && (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          onClick={() => onGrade(x)}
          title={x.grade != null ? 'ویرایشِ نمره و بازخورد' : 'نمره‌دهی و بازخورد'}
        >
          <Star
            className={cn(
              'w-4 h-4',
              x.grade != null ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground',
            )}
          />
        </Button>
      )}
    </div>
  )
})

// ————————— کارِ صفٔ درایو —————————

const OutboxRow = memo(function OutboxRow({
  j,
  busy,
  onRetry,
}: {
  j: DriveOutboxJob
  busy: boolean
  onRetry: (id: string) => void
}) {
  const pending = !j.dead && !j.sentAt
  const dead = j.dead
  const state = j.sentAt ? 'sent' : dead ? 'dead' : 'pending'
  const sm = outboxStateMeta(state)
  return (
    <div className="rounded-lg border px-3 py-2.5 flex items-start gap-2.5">
      {j.sentAt ? (
        <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-500" />
      ) : dead ? (
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
      ) : (
        <Clock className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="font-medium text-sm truncate">{j.fileName}</p>
          <Badge variant="outline" className={cn('text-[10px] px-1.5', sm.badge)}>
            {sm.label}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground truncate">
          {j.studentName || '؟'} — {targetLabel(j.target)} — تلاش {faDigits(j.attempts)} —{' '}
          {j.sentAt ? relFa(j.sentAt) : dead ? 'پایانِ تلاش‌ها' : `تلاشِ بعدی: ${relFa(j.nextTryAt)}`}
        </p>
        {j.lastError && (
          <p className="text-[11px] text-destructive/90 truncate" title={j.lastError ?? ''}>
            {j.lastError}
          </p>
        )}
        {j.resultLink && (
          <a href={j.resultLink} target="_blank" rel="noreferrer" className="text-[11px] text-primary hover:underline inline-flex items-center gap-1">
            <Cloud className="w-3 h-3" /> نتیجه در درایو شاگرد
          </a>
        )}
      </div>
      {(dead || pending) && (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          disabled={busy}
          onClick={() => onRetry(j.id)}
          title="تلاش دوباره همین حالا"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </Button>
      )}
    </div>
  )
})

// ————————— نمای اصلی —————————

export default function DriveView() {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const { data } = useAppData()
  const [direction, setDirection] = useState<'all' | 'outbound' | 'inbound' | 'archived'>('all')
  const [studentId, setStudentId] = useState('')
  const [outboxState, setOutboxState] = useState<'pending' | 'dead' | 'sent'>('pending')
  const [sendOpen, setSendOpen] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  // دور ۸۲ — بستهٔ تصحیح: ردیف‌های تیک‌خورده + وضعیتِ ساختِ ZIP
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [zipBusy, setZipBusy] = useState(false)
  // دور ۸۵ — چرخهٔ نمرهٔ سند: دیالوگِ نمره‌دهی (تکی/گروهی)
  const [gradeOpen, setGradeOpen] = useState(false)
  const [gradeIds, setGradeIds] = useState<string[]>([])
  const [gradeLabel, setGradeLabel] = useState('')
  const [gradeValue, setGradeValue] = useState<number | null>(null)
  const [feedbackText, setFeedbackText] = useState('')
  const [notifyStudent, setNotifyStudent] = useState(true)
  const [gradeBusy, setGradeBusy] = useState(false)
  // دور ۸۲ (گام ۴) — جستجوی دفتر کل: نام فایل/کپشن با debounceٔ ۴۰۰ms
  const [qInput, setQInput] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 400)
    return () => clearTimeout(t)
  }, [qInput])

  const students: DriveSendStudent[] = useMemo(
    () => (data?.students || []).filter((s) => s.status === 'active'),
    [data?.students],
  )
  const tasks: TaskDTO[] = useMemo(() => data?.tasks || [], [data?.tasks])
  const driveConnected = data?.settings.driveConnected ?? false
  const telegramConfigured = data?.settings.telegramConfigured ?? false

  // ——— دفتر کل مبادلات (لایو: SSE + پُلِ ۶۰ثانیه‌ای) ———
  const exQuery = useQuery({
    queryKey: ['drive-exchange', direction, studentId, q],
    queryFn: async (): Promise<ExchangeListResponse> => {
      const p = new URLSearchParams({ limit: '150' })
      if (direction === 'outbound' || direction === 'inbound') p.set('direction', direction)
      // دور ۸۲ — تب‌های فعال بایگانی‌شده‌ها را حذف می‌کنند؛ تبِ «بایگانی‌شده» فقط آن‌ها
      p.set('archived', direction === 'archived' ? 'only' : 'exclude')
      if (studentId) p.set('studentId', studentId)
      // دور ۸۲ (گام ۴) — جستجو در نام فایل/کپشن
      if (q) p.set('q', q)
      return api<ExchangeListResponse>(`/api/drive-exchange/list?${p.toString()}`)
    },
  })

  // ——— صفٔ مقاوم درایو (لایو) ———
  const outboxQuery = useQuery({
    queryKey: ['drive-outbox', outboxState],
    queryFn: async (): Promise<DriveOutboxResponse> => {
      const p = new URLSearchParams({ state: outboxState, limit: '120' })
      return api<DriveOutboxResponse>(`/api/drive-outbox?${p.toString()}`)
    },
  })

  const invalidateOutbox = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['drive-outbox'] })
    await queryClient.invalidateQueries({ queryKey: ['drive-exchange'] })
  }, [queryClient])

  const outboxAction = useCallback(
    async (body: Record<string, unknown>, okTitle: (n: number) => string) => {
      setActionBusy(true)
      try {
        const r = await api<{ retried?: number; purged?: number; drain?: { sent: number; dead: number; scheduled: number } }>(
          '/api/drive-outbox',
          { body },
        )
        const n = r.retried ?? r.purged ?? r.drain?.sent ?? 0
        toast({ title: okTitle(n), description: r.drain ? `رسیده ${faDigits(r.drain.sent)} — زمان‌بندی‌شده ${faDigits(r.drain.scheduled)} — مرده ${faDigits(r.drain.dead)}` : undefined })
        await invalidateOutbox()
      } catch (e) {
        toast({
          title: 'کنش ناموفق بود',
          description: e instanceof Error ? e.message : undefined,
          variant: 'destructive',
        })
      } finally {
        setActionBusy(false)
      }
    },
    [invalidateOutbox, toast],
  )

  // ——— دور ۸۲: بستهٔ تصحیح (ZIP) — انتخاب + ساخت + دانلود ———
  const rows = useMemo(() => exQuery.data?.exchanges ?? [], [exQuery.data])

  const changeDirection = useCallback((v: string) => {
    setDirection(v as typeof direction)
    setSelected(new Set()) // مرزِ پنجره عوض شد — انتخابِ کهنه بی‌معنی است
  }, [])

  const changeStudent = useCallback((v: string) => {
    setStudentId(v)
    setSelected(new Set())
  }, [])

  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else if (next.size < ARCHIVE_MAX_IDS) next.add(id)
      return next
    })
  }, [])

  const selectVisible = useCallback(() => {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const x of rows) {
        if (next.size >= ARCHIVE_MAX_IDS) break
        next.add(x.id)
      }
      return next
    })
  }, [rows])

  const clearSelection = useCallback(() => setSelected(new Set()), [])

  const buildZip = useCallback(async () => {
    if (selected.size === 0 || zipBusy) return
    setZipBusy(true)
    try {
      // مثل api() — همان-مبدأ با کوکی؛ ولی پاسخِ این مسیر باینری است نه JSON
      const res = await fetch('/api/drive-exchange/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...selected] }),
      })
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null
        toast({ title: 'ساختِ بسته ناموفق بود', description: j?.error || undefined, variant: 'destructive' })
        return
      }
      const blob = await res.blob()
      // نامِ فارسی از filename*؛ fallback از filename اسکی
      const cd = res.headers.get('Content-Disposition') || ''
      const star = /filename\*=UTF-8''([^;]+)/i.exec(cd)
      const plain = /filename="?([^";]+)"?/i.exec(cd)
      const name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : 'baste-tasih.zip'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      const archivedN = Number(res.headers.get('X-Archive-Archived') || '0')
      const skippedN = Number(res.headers.get('X-Archive-Skipped') || '0')
      toast({
        title: `بستهٔ تصحیح ساخته شد — ${faDigits(archivedN)} سند`,
        description:
          skippedN > 0
            ? `${faDigits(skippedN)} سند بازیابی نشد و بایگانی هم نشد`
            : 'ردیف‌ها به تب «بایگانی‌شده» رفتند',
      })
      setSelected(new Set())
      await queryClient.invalidateQueries({ queryKey: ['drive-exchange'] })
    } catch (e) {
      toast({
        title: 'ساختِ بسته ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setZipBusy(false)
    }
  }, [selected, zipBusy, toast, queryClient])

  // ——— دور ۸۵: چرخهٔ نمرهٔ سند — دیالوگِ تکی/گروهی ———

  /** نمره‌دهیِ یک سند — پیش‌پر با نمره/بازخوردِ فعلیِ همان ردیف */
  const openGradeOne = useCallback((x: DriveExchangeDTO) => {
    setGradeIds([x.id])
    setGradeLabel(`«${x.fileName}» — ${x.studentName}`)
    setGradeValue(x.grade ?? null)
    setFeedbackText(x.feedback ?? '')
    setNotifyStudent(true)
    setGradeOpen(true)
  }, [])

  /** نمره‌دهیِ گروهی — فقط ردیف‌های دریافتیِ تیک‌خورده (ارسالیِ خودِ استاد رد می‌شود) */
  const openGradeBulk = useCallback(() => {
    const ids = rows
      .filter((r) => selected.has(r.id) && r.direction === 'inbound')
      .map((r) => r.id)
      .slice(0, GRADE_BATCH_MAX_IDS)
    if (ids.length === 0) {
      toast({ title: 'فقط سندِ دریافتیِ شاگرد نمره می‌گیرد', variant: 'destructive' })
      return
    }
    setGradeIds(ids)
    setGradeLabel(`${faDigits(ids.length)} سندِ دریافتیِ انتخاب‌شده`)
    setGradeValue(null)
    setFeedbackText('')
    setNotifyStudent(true)
    setGradeOpen(true)
  }, [rows, selected, toast])

  const submitGrade = useCallback(async () => {
    if (gradeBusy || gradeIds.length === 0) return
    if (gradeValue == null && !feedbackText.trim()) {
      toast({ title: 'نمره یا بازخورد را بنویس', variant: 'destructive' })
      return
    }
    setGradeBusy(true)
    try {
      const r = await api<{
        ok: boolean
        graded: number
        notified: number
        skipped: { id: string; fileName: string; reason: string }[]
      }>('/api/drive-exchange/grade', {
        body: {
          ids: gradeIds,
          grade: gradeValue,
          feedback: feedbackText.trim() || null,
          notify: notifyStudent,
        },
      })
      toast({
        title: `نمرهٔ ${faDigits(r.graded)} سند ثبت شد`,
        description:
          (notifyStudent ? `اعلان به ${faDigits(r.notified)} شاگرد رسید (مستقیم یا از صف)` : '') +
          (r.skipped.length > 0
            ? `${notifyStudent ? ' — ' : ''}${faDigits(r.skipped.length)} سند رد شد (ارسالیِ خودت)`
            : ''),
      })
      setGradeOpen(false)
      setSelected(new Set())
      await queryClient.invalidateQueries({ queryKey: ['drive-exchange'] })
    } catch (e) {
      toast({
        title: 'ثبتِ نمره ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setGradeBusy(false)
    }
  }, [gradeBusy, gradeIds, gradeValue, feedbackText, notifyStudent, toast, queryClient])

  const stats = exQuery.data?.stats
  const outStats = outboxQuery.data?.stats
  const pendingTotal = outStats?.pending ?? 0
  const deadTotal = outStats?.dead ?? 0

  return (
    <div className="space-y-4" dir="rtl">
      {/* ——— سربرگ ——— */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Cloud className="w-5 h-5 text-primary" />
            میز کارِ درایو
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            دفتر کلِ ارسالی‌ها و دریافتی‌های اسناد بین تو و شاگردها — با لینکِ هر دو درایو
          </p>
        </div>
        <Button onClick={() => setSendOpen(true)} className="gap-1.5">
          <Send className="w-4 h-4" />
          ارسال سند جدید
        </Button>
      </div>

      {/* ——— چیپ‌های آمار ——— */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <StatCard title="ارسالیِ من" value={faDigits(stats?.outboundCount ?? 0)} tone="info" />
        <StatCard title="دریافتی از شاگردها" value={faDigits(stats?.inboundCount ?? 0)} tone="ok" />
        <StatCard title="حجمِ مبادلات" value={formatBytes(stats?.totalBytes ?? 0)} />
        <StatCard title="آخرین مبادله" value={stats?.lastExchangeAt ? relFa(stats.lastExchangeAt) : '—'} />
        <StatCard title="در صفِ درایو" value={faDigits(pendingTotal)} tone={pendingTotal > 0 ? 'warn' : undefined} />
        <StatCard title="مرده (نیاز به دست)" value={faDigits(deadTotal)} tone={deadTotal > 0 ? 'bad' : undefined} />
      </div>

      {/* ——— بخش ۱: دفتر کل ——— */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold flex items-center gap-1.5">
              <Inbox className="w-4 h-4 text-primary" />
              دفتر کل مبادلات
              {exQuery.isFetching && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Tabs value={direction} onValueChange={changeDirection}>
                <TabsList className="h-8">
                  <TabsTrigger value="all" className="text-xs px-2.5 h-7">همه</TabsTrigger>
                  <TabsTrigger value="outbound" className="text-xs px-2.5 h-7">ارسالیِ من</TabsTrigger>
                  <TabsTrigger value="inbound" className="text-xs px-2.5 h-7">دریافتی</TabsTrigger>
                  <TabsTrigger value="archived" className="text-xs px-2.5 h-7 gap-1">
                    <Archive className="w-3 h-3" />
                    بایگانی‌شده
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              <select
                value={studentId}
                onChange={(e) => changeStudent(e.target.value)}
                className="h-8 rounded-md border bg-transparent px-2 text-xs max-w-40"
              >
                <option value="">همهٔ شاگردها</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {/* دور ۸۲ (گام ۴) — جستجوی نام فایل/کپشن */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <input
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  placeholder="جستجو…"
                  maxLength={100}
                  className="h-8 rounded-md border bg-transparent pr-7 pl-7 text-xs w-36"
                />
                {qInput && (
                  <button
                    type="button"
                    onClick={() => setQInput('')}
                    className="absolute left-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label="پاک‌کردن جستجو"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
          {exQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : exQuery.isError ? (
            <p className="text-sm text-destructive py-4 text-center">دفتر کل باز نشد — دوباره تلاش کن</p>
          ) : rows.length === 0 ? (
            <div className="text-center py-8 space-y-1.5">
              <CloudUpload className="w-8 h-8 mx-auto text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">
                {direction === 'archived'
                  ? 'بایگانی خالی است — سندها را با بستهٔ تصحیح بگیر تا این‌جا بیایند'
                  : q
                    ? `چیزی با «${q}» پیدا نشد`
                    : 'هنوز چیزی رد و بدل نشده — اولین سند را بفرست'}
              </p>
            </div>
          ) : (
            <>
              {direction !== 'archived' && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 mb-2">
                  <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={selectVisible}>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    انتخاب همه (تا {faDigits(ARCHIVE_MAX_IDS)})
                  </Button>
                  {selected.size > 0 && (
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={clearSelection}>
                      پاک‌کردنِ انتخاب
                    </Button>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {selected.size > 0
                      ? `${faDigits(selected.size)} سند انتخاب شد`
                      : 'تیک بزن — ZIP بگیر یا گروهی نمره بده'}
                  </span>
                  <div className="ms-auto flex items-center gap-1.5">
                    {/* دور ۸۵ — نمره‌دهیِ گروهیِ سندهای دریافتیِ انتخاب‌شده */}
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1 text-xs h-8"
                      disabled={selected.size === 0 || gradeBusy}
                      onClick={openGradeBulk}
                      title="نمره و بازخورد روی همهٔ سندهای دریافتیِ انتخاب‌شده"
                    >
                      <Star className="w-3.5 h-3.5" />
                      نمره‌دهی گروهی
                    </Button>
                    <Button
                      size="sm"
                      className="gap-1 text-xs h-8"
                      disabled={selected.size === 0 || zipBusy}
                      onClick={buildZip}
                    >
                      {zipBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileArchive className="w-3.5 h-3.5" />
                      )}
                      بستهٔ تصحیح (ZIP)
                    </Button>
                  </div>
                </div>
              )}
              <ScrollArea className="max-h-[26rem]">
                <div className="space-y-1.5 pr-1">
                  {rows.map((x) => (
                    <LedgerRow
                      key={x.id}
                      x={x}
                      selectable={direction !== 'archived'}
                      selected={selected.has(x.id)}
                      onToggle={toggleSelected}
                      onGrade={openGradeOne}
                    />
                  ))}
                </div>
              </ScrollArea>
            </>
          )}
        </CardContent>
      </Card>

      {/* ——— بخش ۲: صفٔ مقاوم درایو ——— */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-amber-500" />
              صفِ مقاومِ درایو
              <span className="text-xs font-normal text-muted-foreground">
                — آپلودهای گذرا-شکست‌خورده؛ خودشان با backoff دوباره می‌روند
              </span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="gap-1 text-xs h-8"
                disabled={actionBusy}
                onClick={() => outboxAction({ action: 'drain' }, () => 'تخلیهٔ فوری اجرا شد')}
                title="بی‌منتظرِ زمان‌بندِ ۵دقیقه‌ای، همین حالا بزن"
              >
                {actionBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                تخلیهٔ فوری
              </Button>
              {deadTotal > 0 && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1 text-xs h-8"
                    disabled={actionBusy}
                    onClick={() => outboxAction({ action: 'retry-all-dead' }, (n) => `${faDigits(n)} کارِ مرده دوباره فعال شد`)}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    زنده‌کردنِ همهٔ مرده‌ها
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1 text-xs h-8 text-destructive hover:text-destructive"
                    disabled={actionBusy}
                    onClick={() => outboxAction({ action: 'purge' }, (n) => `${faDigits(n)} ردیفِ مرده جارو شد`)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    جاروی مرده‌ها
                  </Button>
                </>
              )}
            </div>
          </div>

          <Tabs value={outboxState} onValueChange={(v) => setOutboxState(v as typeof outboxState)}>
            <TabsList className="h-8">
              <TabsTrigger value="pending" className="text-xs px-2.5 h-7 gap-1">
                در صف {pendingTotal > 0 && <Badge className="ml-1 px-1.5 py-0 text-[9px] h-4">{faDigits(pendingTotal)}</Badge>}
              </TabsTrigger>
              <TabsTrigger value="dead" className="text-xs px-2.5 h-7 gap-1">
                مرده {deadTotal > 0 && <Badge className="ml-1 px-1.5 py-0 text-[9px] h-4 bg-destructive">{faDigits(deadTotal)}</Badge>}
              </TabsTrigger>
              <TabsTrigger value="sent" className="text-xs px-2.5 h-7">
                رسیده (۷ روز)
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {outStats?.oldestPendingMin != null && outboxState === 'pending' && (
            <p className="text-[11px] text-muted-foreground">
              قدیمی‌ترین کارِ معلق: {faDigits(outStats.oldestPendingMin)} دقیقه — رسیده‌های هفته: {faDigits(outStats.sentLast7d)}
            </p>
          )}

          {outboxQuery.isLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            </div>
          ) : (outboxQuery.data?.jobs.length ?? 0) === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-4">
              {outboxState === 'pending'
                ? 'صف خالی است — همهٔ آینه‌ها سالم رفته‌اند'
                : outboxState === 'dead'
                  ? 'کارِ مرده‌ای نیست'
                  : 'این هفته چیزی از صف نگذشته'}
            </p>
          ) : (
            <ScrollArea className="max-h-80">
              <div className="space-y-1.5 pr-1">
                {outboxQuery.data?.jobs.map((j) => (
                  <OutboxRow key={j.id} j={j} busy={actionBusy} onRetry={(id) => outboxAction({ action: 'retry', jobIds: [id] }, (n) => (n > 0 ? 'کار دوباره فعال شد' : 'دوباره زده نشد'))} />
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* ——— دیالوگِ ارسال ——— */}
      <DriveSendDialog
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        students={students}
        tasks={tasks}
        telegramConfigured={telegramConfigured}
        driveConnected={driveConnected}
      />

      {/* ——— دیالوگِ نمره‌دهی (دور ۸۵) ——— */}
      <Dialog open={gradeOpen} onOpenChange={(o) => !o && !gradeBusy && setGradeOpen(false)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Star className="w-5 h-5 text-amber-500" />
              نمره‌دهی و بازخورد
            </DialogTitle>
            <DialogDescription className="truncate">{gradeLabel}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* نمرهٔ ۱-۵ — اختیاری؛ هم‌مقیاسِ نمرهٔ تکلیف */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">
                نمره (۱ تا ۵ — هم‌مقیاسِ نمرهٔ تکلیف؛ خالی = فقط بازخورد)
              </Label>
              <div className="flex items-center gap-1.5">
                {Array.from({ length: GRADE_MAX - GRADE_MIN + 1 }, (_, i) => i + GRADE_MIN).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setGradeValue((prev) => (prev === n ? null : n))}
                    aria-pressed={gradeValue === n}
                    title={`نمرهٔ ${faDigits(n)}`}
                    className={cn(
                      'size-9 rounded-md border flex items-center justify-center transition-colors',
                      gradeValue === n
                        ? 'border-amber-400 bg-amber-50 text-amber-600 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-300'
                        : 'hover:bg-accent',
                    )}
                  >
                    <Star className={cn('w-4 h-4', gradeValue === n && 'fill-amber-400 text-amber-500')} />
                  </button>
                ))}
                {gradeValue != null && (
                  <button
                    type="button"
                    onClick={() => setGradeValue(null)}
                    className="text-xs text-muted-foreground hover:text-destructive ms-1"
                  >
                    بدون نمره
                  </button>
                )}
              </div>
            </div>
            {/* بازخوردِ متنی */}
            <div className="space-y-1.5">
              <Label htmlFor="dv-grade-feedback" className="text-xs text-muted-foreground">
                بازخوردِ استاد (اختیاری — تا {faDigits(FEEDBACK_MAX_CHARS)} نویسه)
              </Label>
              <Textarea
                id="dv-grade-feedback"
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="مثلاً: تلفظِ r همیشه گرم‌تر؛ conjugación را دوباره مرور کن"
                rows={3}
                maxLength={FEEDBACK_MAX_CHARS}
                className="resize-none"
              />
            </div>
            {/* اعلانِ مقاوم به شاگرد */}
            <div className="flex items-center gap-2 text-xs">
              <Checkbox
                id="dv-grade-notify"
                checked={notifyStudent}
                onCheckedChange={(v) => setNotifyStudent(v === true)}
              />
              <Label htmlFor="dv-grade-notify" className="cursor-pointer font-normal text-muted-foreground">
                اعلانِ مقاوم به شاگرد در تلگرام (اگر لحظه‌ای نرسد، در صف می‌ماند)
              </Label>
            </div>
            <p className="text-[11px] text-muted-foreground">
              ذخیره = جایگزینی: نمره و بازخوردِ قبلیِ همین سند بازنویسی می‌شوند.
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setGradeOpen(false)} disabled={gradeBusy}>
              انصراف
            </Button>
            <Button
              onClick={submitGrade}
              disabled={gradeBusy || (gradeValue == null && !feedbackText.trim())}
              className="gap-1.5"
            >
              {gradeBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Star className="w-4 h-4" />}
              ثبتِ نمره{gradeIds.length > 1 ? ` (${faDigits(gradeIds.length)} سند)` : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
