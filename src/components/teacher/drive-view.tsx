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
 */

import { memo, useCallback, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Clock,
  Cloud,
  CloudUpload,
  FileAudio,
  FileImage,
  FileText,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, useAppData } from '@/lib/client'
import { useToast } from '@/hooks/use-toast'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import {
  formatBytes,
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

const LedgerRow = memo(function LedgerRow({ x }: { x: DriveExchangeDTO }) {
  const k = kindMeta(x.kind)
  const d = directionMeta(x.direction)
  return (
    <div className="rounded-lg border px-3 py-2.5 flex items-start gap-2.5">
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
        </div>
        <p className="text-xs text-muted-foreground truncate">
          {x.studentName} — {formatBytes(x.fileSize)} — {relFa(x.createdAt)} ({formatJalali(x.createdAt)})
          {x.taskId ? ' — وصل به تکلیف' : ''}
        </p>
        {x.caption && <p className="text-xs italic text-muted-foreground/80 truncate">«{x.caption}»</p>}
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
  const [direction, setDirection] = useState<'all' | 'outbound' | 'inbound'>('all')
  const [studentId, setStudentId] = useState('')
  const [outboxState, setOutboxState] = useState<'pending' | 'dead' | 'sent'>('pending')
  const [sendOpen, setSendOpen] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)

  const students: DriveSendStudent[] = useMemo(
    () => (data?.students || []).filter((s) => s.status === 'active'),
    [data?.students],
  )
  const tasks: TaskDTO[] = useMemo(() => data?.tasks || [], [data?.tasks])
  const driveConnected = data?.settings.driveConnected ?? false
  const telegramConfigured = data?.settings.telegramConfigured ?? false

  // ——— دفتر کل مبادلات (لایو: SSE + پُلِ ۶۰ثانیه‌ای) ———
  const exQuery = useQuery({
    queryKey: ['drive-exchange', direction, studentId],
    queryFn: async (): Promise<ExchangeListResponse> => {
      const p = new URLSearchParams({ limit: '150' })
      if (direction !== 'all') p.set('direction', direction)
      if (studentId) p.set('studentId', studentId)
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
              <Tabs value={direction} onValueChange={(v) => setDirection(v as typeof direction)}>
                <TabsList className="h-8">
                  <TabsTrigger value="all" className="text-xs px-2.5 h-7">همه</TabsTrigger>
                  <TabsTrigger value="outbound" className="text-xs px-2.5 h-7">ارسالیِ من</TabsTrigger>
                  <TabsTrigger value="inbound" className="text-xs px-2.5 h-7">دریافتی</TabsTrigger>
                </TabsList>
              </Tabs>
              <select
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className="h-8 rounded-md border bg-transparent px-2 text-xs max-w-40"
              >
                <option value="">همهٔ شاگردها</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {exQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : exQuery.isError ? (
            <p className="text-sm text-destructive py-4 text-center">دفتر کل باز نشد — دوباره تلاش کن</p>
          ) : (exQuery.data?.exchanges.length ?? 0) === 0 ? (
            <div className="text-center py-8 space-y-1.5">
              <CloudUpload className="w-8 h-8 mx-auto text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">هنوز چیزی رد و بدل نشده — اولین سند را بفرست</p>
            </div>
          ) : (
            <ScrollArea className="max-h-[26rem]">
              <div className="space-y-1.5 pr-1">
                {exQuery.data?.exchanges.map((x) => (
                  <LedgerRow key={x.id} x={x} />
                ))}
              </div>
            </ScrollArea>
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
    </div>
  )
}
