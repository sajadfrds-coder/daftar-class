'use client'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۰ — دیالوگِ مشترکِ ارسال سند/تکلیف به درایو — drive-send-dialog.tsx
 * ————————————————————————————————————————————————
 *
 *  یک دیالوگ، دو قرارگاه:
 *   • تب «درایو» (drive-view.tsx): ارسال گروهی به چند شاگرد با چند فایل
 *   • کارتِ تکلیف (tasks-view.tsx): «ارسال سند» با شاگردِ پیش‌انتخاب‌شدهٔ همان تکلیف
 *
 *  خطِ لوله (بک‌اند دور ۷۸/۷۹): درایو استاد → آینهٔ درایوی خودِ شاگرد →
 *  کارت تلگرام → دفتر کل DriveExchange؛ شکستِ گذرای درایو به صفِ مقاوم
 *  می‌رود و زمان‌بند دوباره می‌زند — استاد در این دیالوگ فقط بار اول را می‌زند.
 *
 *  هستهٔ محضِ محاسبه (ماتریسِ شاگرد×فایل، اعتبارسنجی، پیشرفت) در
 *  drive-bulk-core.ts است و تست‌هایش جدا قفل شده‌اند.
 */

import { memo, useCallback, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronsUpDown,
  CloudUpload,
  FileText,
  Link2,
  Loader2,
  Paperclip,
  Send,
  Upload,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { faDigits } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import {
  formatBytes,
  planBulkSend,
  progressLine,
  validateBulkInput,
  type BulkFileLike,
} from '@/lib/drive-bulk-core'
import type { StudentDTO, TaskDTO } from '@/lib/types'

export interface DriveSendStudent extends Pick<StudentDTO, 'id' | 'name'> {
  telegramChatId?: string | null
}

interface BulkResultRow {
  studentId: string
  studentName: string
  fileName: string
  ok: boolean
  error?: string
  teacherDriveLink?: string | null
  studentDriveLink?: string | null
  telegramDelivered?: boolean
}

interface DriveSendDialogProps {
  open: boolean
  onClose: () => void
  /** شاگردهای فعال (status=active) — از دادهٔ زندهٔ پنل */
  students: DriveSendStudent[]
  /** تکالیفِ در جریان برای پیوندِ اختیاریِ سند → تکلیف */
  tasks?: TaskDTO[]
  /** شاگردِ پیش‌انتخاب‌شده (از کارت تکلیف) — قفل می‌شود */
  fixedStudentId?: string
  fixedTaskId?: string
  /** راهنمای وضعیت اتصال‌ها — بک‌اند نتیجه را می‌دهد؛ این فقط هشدار پیش‌دستانه است */
  telegramConfigured?: boolean
  driveConnected?: boolean
}

function DriveSendDialogImpl({
  open,
  onClose,
  students,
  tasks,
  fixedStudentId,
  fixedTaskId,
  telegramConfigured,
  driveConnected,
}: DriveSendDialogProps) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [studentsOpen, setStudentsOpen] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [caption, setCaption] = useState('')
  const [taskId, setTaskId] = useState('')
  const [sending, setSending] = useState(false)
  const [progress, setProgress] = useState('')
  const [results, setResults] = useState<BulkResultRow[] | null>(null)
  const [sentSummary, setSentSummary] = useState<{ sent: number; total: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // شاگردِ ثابت (کارت تکلیف): انتخاب از بیرون می‌آید و کاربر عوضش نمی‌کند
  const effectiveSelected = useMemo(
    () => (fixedStudentId ? new Set([fixedStudentId]) : selected),
    [fixedStudentId, selected],
  )
  const fixedStudent = useMemo(
    () => (fixedStudentId ? students.find((s) => s.id === fixedStudentId) : undefined),
    [fixedStudentId, students],
  )
  const taskOptions = useMemo(() => {
    if (!tasks) return []
    // پیوندِ سند→تکلیف فقط برای تک‌شاگرد معنا دارد (تکلیف مالِ همان شاگرد است)
    const sid = [...effectiveSelected][0]
    if (effectiveSelected.size !== 1 || !sid) return []
    return tasks.filter((t) => t.studentId === sid && t.status !== 'checked')
  }, [tasks, effectiveSelected])

  const plan = useMemo(
    () =>
      planBulkSend(
        [...effectiveSelected],
        files.map((f): BulkFileLike => ({ name: f.name, size: f.size })),
      ),
    [effectiveSelected, files],
  )
  const errors = useMemo(
    () =>
      results || sending
        ? []
        : validateBulkInput(
            [...effectiveSelected],
            files.map((f): BulkFileLike => ({ name: f.name, size: f.size })),
          ),
    [effectiveSelected, files, results, sending],
  )

  const toggleStudent = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const reset = useCallback(() => {
    setFiles([])
    setCaption('')
    setTaskId('')
    setResults(null)
    setSentSummary(null)
    setProgress('')
    setSelected(new Set())
  }, [])

  const close = useCallback(() => {
    if (sending) return
    reset()
    onClose()
  }, [sending, reset, onClose])

  const onPickFiles = useCallback((list: FileList | null) => {
    if (!list || list.length === 0) return
    const incoming = Array.from(list)
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}|${f.size}`))
      const fresh = incoming.filter((f) => !seen.has(`${f.name}|${f.size}`))
      return [...prev, ...fresh]
    })
  }, [])

  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setDragOver(false)
      onPickFiles(e.dataTransfer?.files ?? null)
    },
    [onPickFiles],
  )

  const submit = useCallback(async () => {
    if (sending) return
    setResults(null)
    setSentSummary(null)
    setSending(true)
    // نام‌های شاگردها برای خطِ پیشرفت (پاسخ گروهی یکجا می‌آید؛ خطِ پیشرفت
    // صرفاً «چند کار در حال رفتن است» را زنده نگه می‌دارد)
    const nameById = new Map(students.map((s) => [s.id, s.name]))
    setProgress(progressLine(0, plan.totalJobs, [...effectiveSelected].map((id) => nameById.get(id) || '').find(Boolean)))
    try {
      const form = new FormData()
      form.append('studentIds', JSON.stringify([...effectiveSelected]))
      for (const f of files) form.append('files', f)
      if (caption.trim()) form.append('caption', caption.trim())
      const linked = fixedTaskId || taskId
      if (linked) form.append('taskId', linked)

      const r = await fetch('/api/drive-exchange/send-bulk', { method: 'POST', body: form })
      const j = (await r.json().catch(() => ({}))) as {
        sentCount?: number
        totalJobs?: number
        results?: BulkResultRow[]
        error?: string
      }
      if (!r.ok) throw new Error(j.error || 'ارسال گروهی ناموفق بود')

      setResults(j.results ?? [])
      setSentSummary({ sent: j.sentCount ?? 0, total: j.totalJobs ?? plan.totalJobs })
      await queryClient.invalidateQueries({ queryKey: ['drive-exchange'] })
      await queryClient.invalidateQueries({ queryKey: ['drive-outbox'] })
      await queryClient.invalidateQueries({ queryKey: ['data'] })
      const okCount = j.sentCount ?? 0
      toast({
        title: okCount === j.totalJobs ? 'همه رسیدند' : 'ارسال انجام شد',
        description:
          okCount === j.totalJobs
            ? `${faDigits(okCount)} سند به درایو و تلگرام شاگردها رفت.`
            : `${faDigits(okCount)} از ${faDigits(j.totalJobs ?? plan.totalJobs)} سند رفت — ردیف‌های قرمز را ببین.`,
        variant: okCount === 0 && (j.totalJobs ?? 0) > 0 ? 'destructive' : undefined,
      })
    } catch (e) {
      toast({
        title: 'ارسال گروهی ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSending(false)
      setProgress('')
    }
  }, [sending, students, plan.totalJobs, effectiveSelected, files, caption, fixedTaskId, taskId, queryClient, toast])

  // نتیجه‌ها بر اساس شاگرد جمع می‌شوند — ردیفِ هر شاگرد: چند فایل رسید / چه خطایی
  const byStudent = useMemo(() => {
    if (!results) return []
    const map = new Map<string, { name: string; ok: number; fail: number; errors: string[]; links: string[] }>()
    for (const r of results) {
      const cur = map.get(r.studentId) ?? { name: r.studentName, ok: 0, fail: 0, errors: [], links: [] }
      if (r.ok) cur.ok++
      else {
        cur.fail++
        if (r.error && !cur.errors.includes(r.error)) cur.errors.push(r.error)
      }
      if (r.teacherDriveLink) cur.links.push(r.teacherDriveLink)
      if (r.studentDriveLink) cur.links.push(r.studentDriveLink)
      map.set(r.studentId, cur)
    }
    return [...map.values()]
  }, [results])

  const selectedCount = effectiveSelected.size

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent dir="rtl" className="max-w-xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CloudUpload className="w-5 h-5 text-primary" />
            ارسال سند به درایو شاگردها
          </DialogTitle>
          <DialogDescription>
            فایل به درایو استاد می‌رود، آینه‌اش در درایوی خودِ شاگرد ساخته می‌شود و کارتش در تلگرامش می‌رسد — با ثبتِ دفتر کل.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* ——— شاگردها ——— */}
          {fixedStudent ? (
            <div className="flex items-center gap-2 text-sm rounded-lg border bg-muted/40 px-3 py-2">
              <span className="text-muted-foreground text-xs">گیرنده:</span>
              <span className="font-medium">{fixedStudent.name}</span>
              {fixedStudent.telegramChatId ? null : (
                <Badge variant="outline" className="text-[10px] border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  تلگرام وصل نیست
                </Badge>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <Label>گیرنده(ها)</Label>
              <Popover open={studentsOpen} onOpenChange={setStudentsOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="h-9 w-full rounded-md border bg-transparent px-3 text-sm flex items-center justify-between gap-2 hover:bg-accent transition-colors"
                  >
                    <span className="truncate">
                      {selectedCount === 0
                        ? 'انتخاب شاگرد…'
                        : selectedCount === 1
                          ? students.find((s) => s.id === [...effectiveSelected][0])?.name || 'یک شاگرد'
                          : `${faDigits(selectedCount)} شاگرد انتخاب شده`}
                    </span>
                    <ChevronsUpDown className="w-4 h-4 shrink-0 opacity-50" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="p-2 w-(--radix-popover-trigger-width)">
                  <div className="flex items-center justify-between px-2 pb-2 text-xs text-muted-foreground">
                    <span>ارسال گروهی به چند شاگرد</span>
                    {students.length > 1 && (
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() =>
                          setSelected((prev) =>
                            prev.size === students.length ? new Set() : new Set(students.map((s) => s.id)),
                          )
                        }
                      >
                        {selected.size === students.length ? 'پاک‌کردن انتخاب' : 'انتخاب همه'}
                      </button>
                    )}
                  </div>
                  {students.length === 0 ? (
                    <p className="px-2 py-3 text-xs text-muted-foreground">شاگرد فعالی نیست</p>
                  ) : (
                    <ScrollArea className="h-48">
                      <div className="space-y-0.5">
                        {students.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleStudent(s.id)}
                            aria-pressed={effectiveSelected.has(s.id)}
                            className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent transition-colors text-start"
                          >
                            <span
                              aria-hidden
                              className={cn(
                                'size-4 shrink-0 rounded-[4px] border shadow-xs flex items-center justify-center',
                                effectiveSelected.has(s.id)
                                  ? 'bg-primary border-primary text-primary-foreground'
                                  : 'border-input dark:bg-input/30',
                              )}
                            >
                              {effectiveSelected.has(s.id) && <Check className="size-3.5" />}
                            </span>
                            <span className="truncate">{s.name}</span>
                            {!s.telegramChatId && (
                              <span className="ms-auto text-[10px] text-muted-foreground shrink-0">بی‌تلگرام</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </ScrollArea>
                  )}
                </PopoverContent>
              </Popover>
            </div>
          )}

          {/* ——— فایل‌ها ——— */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground flex items-center gap-1">
              <Paperclip className="w-3.5 h-3.5" />
              فایل‌ها (چندتایی — هر فایل ≤ ۲۵ مگابایت)
            </Label>
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'rounded-lg border-2 border-dashed cursor-pointer text-sm text-muted-foreground transition-colors py-4 px-3 text-center',
                dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40',
              )}
            >
              <Upload className="w-5 h-5 mx-auto mb-1 opacity-60" />
              <p className="text-xs">فایل‌ها را اینجا رها کن یا کلیک کن</p>
              {files.length > 0 && (
                <p className="text-[11px] text-primary mt-1">
                  {faDigits(files.length)} فایل ({formatBytes(files.reduce((s, f) => s + f.size, 0))}): {files.map((f) => f.name).join('، ')}
                </p>
              )}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.mp3,.m4a,.webm,.ogg,.mp4,.txt,.docx,.xlsx,.pptx,.zip"
                onChange={(e: ChangeEvent<HTMLInputElement>) => onPickFiles(e.target.files)}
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

          {/* ——— توضیح ——— */}
          <div className="space-y-1.5">
            <Label htmlFor="dsc-caption" className="text-xs text-muted-foreground">
              توضیح روی کارت تلگرام (اختیاری)
            </Label>
            <Textarea
              id="dsc-caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="مثلاً: جزوهٔ فصل ۳ — تا جمعه بخون و جواب‌ها رو بفرست"
              rows={2}
              className="resize-none"
            />
          </div>

          {/* ——— پیوند به تکلیف (تک‌شاگرد) ——— */}
          {taskOptions.length > 0 && !fixedTaskId && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">پیوند به تکلیف (اختیاری)</Label>
              <select
                value={taskOptions.some((t) => t.id === taskId) ? taskId : ''}
                onChange={(e) => setTaskId(e.target.value)}
                className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
              >
                <option value="">سندِ آزاد (بی‌تکلیف)</option>
                {taskOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>
          )}
          {fixedTaskId && (
            <p className="text-xs text-muted-foreground">
              به تکلیفِ «{tasks?.find((t) => t.id === fixedTaskId)?.title ?? ''}» پیوند می‌خورد.
            </p>
          )}

          {/* ——— پیش‌نمایشِ ماتریس ——— */}
          {plan.totalJobs > 0 && !results && (
            <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground space-y-1">
              <p>
                {faDigits(plan.studentCount)} شاگرد × {faDigits(plan.fileCount)} فایل ={' '}
                <span className="text-foreground font-medium">{faDigits(plan.totalJobs)} ارسال</span> — جمعِ{' '}
                {formatBytes(plan.totalBytes)}
              </p>
              {telegramConfigured === false && (
                <p className="text-amber-600 dark:text-amber-400">
                  ربات تلگرام وصل نیست — فایل فقط در درایوها می‌نشیند و کارت تلگرام نمی‌رود.
                </p>
              )}
              {driveConnected === false && (
                <p className="text-amber-600 dark:text-amber-400">
                  درایو استاد وصل نیست — فایل فقط روی دیسکِ برنامه ذخیره می‌شود (لینک درایو استاد نمی‌سرد).
                </p>
              )}
            </div>
          )}

          {errors.length > 0 && !results && (
            <ul className="text-xs text-destructive space-y-0.5 list-disc ps-4">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}

          {/* ——— نتیجه‌ها ——— */}
          {results && sentSummary && (
            <div className="rounded-lg border px-3 py-2 space-y-2">
              <p className="text-sm font-medium">
                {faDigits(sentSummary.sent)} از {faDigits(sentSummary.total)} سند رفت
              </p>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {byStudent.map((r) => (
                  <div
                    key={r.name}
                    className={cn(
                      'rounded-md border px-2.5 py-1.5 text-xs flex items-start justify-between gap-2',
                      r.fail === 0
                        ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40'
                        : 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40',
                    )}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium truncate">{r.name}</p>
                      {r.fail === 0 ? (
                        <p className="text-muted-foreground">{faDigits(r.ok)} فایل رفت{r.links.length > 0 ? ' — لینک درایو ساخته شد' : ''}</p>
                      ) : (
                        <p className="text-destructive">{r.errors.slice(0, 2).join('؛ ')}</p>
                      )}
                    </div>
                    {r.fail === 0 && r.links.length > 0 && (
                      <a
                        href={r.links[0]}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline shrink-0 inline-flex items-center gap-1"
                      >
                        <Link2 className="w-3 h-3" />
                        درایو
                      </a>
                    )}
                  </div>
                ))}
              </div>
              <Button variant="outline" size="sm" onClick={reset} className="w-full">
                ارسال بعدی
              </Button>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} disabled={sending}>
            {results ? 'بستن' : 'انصراف'}
          </Button>
          <Button onClick={submit} disabled={sending || plan.totalJobs === 0 || errors.length > 0} className="gap-1.5">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sending ? progress || 'در حال ارسال…' : `ارسال (${faDigits(plan.totalJobs)})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export const DriveSendDialog = memo(DriveSendDialogImpl)
export default DriveSendDialog
