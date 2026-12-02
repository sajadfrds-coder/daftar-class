'use client'

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithTimeout } from '@/lib/client'
import {
  BookOpenCheck,
  Check,
  ChevronDown,
  Clock,
  Link2,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Square,
  Star,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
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

  const q = useQuery<StudentViewData>({
    queryKey: ['student-view', token],
    queryFn: async () => {
      const r = await fetchWithTimeout(`/api/student-view?s=${token}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا در دریافت اطلاعات')
      return j as StudentViewData
    },
    retry: 2,
    // تلاش دوباره با فاصلهٔ بیشتر — قطعیهای لحظهای شبکه را خودکار پشت سر می‌گذارد
    retryDelay: (attempt) => Math.min(1500 * 2 ** attempt, 8000),
    staleTime: 30_000,
    // بازخورد استاد بدون رفرش دستی دیده شود:
    // هر بار که شاگرد به تب برگردد و هر ۶۰ ثانیه، دادهٔ تازه می‌آید
    // (کلید پایدار کارت‌ها باعث می‌شود چیزی که شاگرد تیک زده/نوشته پاک نشود)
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
            {q.error instanceof Error ? q.error.message : 'لینک نامعتبر است'}
          </p>
          <p className="text-xs text-muted-foreground/70 leading-6">
            اگر اینترنت یا فیلترشکن‌ات را عوض کردی، دوباره تلاش کن.
          </p>
          <Button variant="outline" onClick={() => q.refetch()} className="gap-1.5">
            <Loader2 className="w-4 h-4" />
            تلاش دوباره
          </Button>
        </div>
      </main>
    )
  }

  const data = q.data
  const now = new Date()

  // ——— آمار شخصی شاگرد (انگیزشی) ———
  const submittedCount = data.tasks.filter((t) => t.submission).length
  const feedbackCount = data.tasks.filter((t) => t.submission?.feedback).length
  const qualities = data.tasks
    .map((t) => t.submission?.quality)
    .filter((qv): qv is number => typeof qv === 'number' && qv > 0)
  const avgQuality =
    qualities.length > 0
      ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
      : null

  // تکالیف فعال بالا می‌مانند؛ بررسی‌شده‌ها جمع می‌شوند تا صفحه کوتاه بماند
  const activeTasks = data.tasks.filter((t) => t.status !== 'checked')
  const checkedTasks = data.tasks.filter((t) => t.status === 'checked')

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="bg-primary text-primary-foreground">
        <div className="max-w-xl mx-auto px-4 py-8 text-center">
          <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center mx-auto mb-3">
            <BookOpenCheck className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">سلام {data.name}!</h1>
          <p className="text-sm opacity-90 mt-1">
            کلاس اسپانیایی {data.teacherName}
            {data.level ? ` — سطح ${data.level}` : ''}
          </p>

          {data.tasks.length > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/10 py-2">
                <p className="text-sm font-bold num">
                  {faDigits(submittedCount)}/{faDigits(data.tasks.length)}
                </p>
                <p className="text-[10px] opacity-80">تکلیف تحویل داده</p>
              </div>
              <div className="rounded-xl bg-white/10 py-2">
                <p className="text-sm font-bold num">{faDigits(feedbackCount)}</p>
                <p className="text-[10px] opacity-80">بازخورد استاد</p>
              </div>
              <div className="rounded-xl bg-white/10 py-2">
                <p className="text-sm font-bold num">{avgQuality !== null ? `${faDigits(avgQuality)}/۵` : '—'}</p>
                <p className="text-[10px] opacity-80">میانگین کیفیت</p>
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
              فعال‌کردن اعلانهای تلگرام
            </a>
          )}
          {data.telegramConnected && (
            <p className="mt-3 text-xs opacity-80">اعلانهای تکلیف به تلگرامت میآید ✓</p>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
        {data.tasks.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">
            هنوز تکلیفی برایت ثبت نشده — دوباره سر بزن!
          </div>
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
            onSaved={refresh}
          />
        ))}

        {checkedTasks.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger className="w-full group">
              <span className="flex items-center justify-center gap-1.5 h-11 rounded-2xl border bg-card text-sm text-muted-foreground hover:bg-muted/60 transition-colors">
                <ChevronDown className="w-4 h-4 transition-transform group-data-[state=open]:rotate-180" />
                تکالیف بررسی‌شده ({faDigits(checkedTasks.length)})
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 pt-3">
              {checkedTasks.map((task) => (
                <TaskCard
                  key={`${task.id}|checked|${task.items.map((i) => (i.done ? 1 : 0)).join('')}|${task.submission?.submittedAt ?? '-'}`}
                  task={task}
                  token={token}
                  now={now}
                  onSaved={refresh}
                />
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}

        <p className="text-center text-xs text-muted-foreground pt-4 pb-8 leading-6">
          تکلیف‌ها را در گوگل درایو خودت آپلود کن و لینکش را در کارت تکلیف بگذار.
          <br />
          {data.teacherName} همانجا بررسی‌اش می‌کند.
        </p>
      </main>
    </div>
  )
}

interface TaskCardProps {
  task: StudentViewData['tasks'][number]
  token: string
  now: Date
  onSaved: () => Promise<unknown>
}

function TaskCard({ task, token, now, onSaved }: TaskCardProps) {
  const { toast } = useToast()
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set(task.items.filter((i) => i.done).map((i) => i.id))
  )
  const [driveLink, setDriveLink] = useState(task.submission?.driveLink || '')
  const [note, setNote] = useState(task.submission?.note || '')
  const [file, setFile] = useState<File | null>(null)
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [sending, setSending] = useState(false)

  const dueDate = task.dueDate ? new Date(task.dueDate) : null
  // ★ انقضای مهلت: بعد از زمان تعیین‌شده توسط استاد، کارت قفل می‌شود
  // ★ تکلیف بررسی‌شده هم قفل است — نمره داده شده، تغییری پذیرفتنی نیست
  const locked = task.status === 'checked'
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

  const submit = async () => {
    setSending(true)
    try {
      const form = new FormData()
      form.append('token', token)
      form.append('taskId', task.id)
      form.append('itemIds', Array.from(checked).join(','))
      form.append('driveLink', driveLink.trim())
      form.append('note', note.trim())
      if (file) form.append('file', file)
      if (audioFile) form.append('audio', audioFile)

      const r = await fetch('/api/student-view/submit', { method: 'POST', body: form })
      const j = (await r.json()) as { ok?: boolean; notified?: boolean; error?: string }
      if (!r.ok || !j.ok) throw new Error(j.error || 'ارسال ناموفق بود')

      toast({
        title: task.submission ? 'به‌روزرسانی شد!' : 'تحویل شد!',
        description: j.notified
          ? 'به استادت ایمیل شد — منتظر بررسی‌اش باش.'
          : 'برای استادت ثبت شد — در دفتر کلاسش می‌بیندش.',
      })
      setFile(null)
      setAudioFile(null)
      await onSaved()
    } catch (e) {
      toast({ title: 'ارسال نشد', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="rounded-2xl border bg-card shadow-sm overflow-hidden">
      <div className="p-4 border-b bg-muted/40">
        <div className="flex items-start justify-between gap-2">
          <h2 className="font-bold leading-7">{task.title}</h2>
          {task.status === 'checked' ? (
            <Badge className="bg-emerald-100 text-emerald-800 shrink-0 hover:bg-emerald-100">بررسی شد</Badge>
          ) : task.submission ? (
            <Badge className="bg-teal-100 text-teal-800 shrink-0 hover:bg-teal-100">تحویل داده</Badge>
          ) : expired ? (
            <Badge className="bg-red-100 text-red-800 shrink-0 hover:bg-red-100">مهلت تمام شد</Badge>
          ) : (
            <Badge variant="secondary" className="shrink-0">در انتظار</Badge>
          )}
        </div>
        {dueDate && (
          <p
            className={cn(
              'text-xs mt-1 flex items-center gap-1',
              expired && task.status !== 'checked' ? 'text-destructive font-medium' : 'text-muted-foreground'
            )}
          >
            <Clock className="w-3 h-3" />
            مهلت: {formatJalali(dueDate)} ({locked || task.submission ? relativeDayLabel(dueDate) : dueCountdownLabel(dueDate, now)})
          </p>
        )}
        <p className="text-xs text-muted-foreground mt-1 num">
          {faDigits(doneCount)} از {faDigits(task.items.length)} مورد انجام شده
        </p>
      </div>

      <div className="p-4 space-y-4">
        {/* پیوستهای تمرین از استاد — حتی بعد از قفل شدن قابل دانلود */}
        {task.attachments.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Paperclip className="w-3 h-3" />
              فایلهای تمرین استاد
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

        {/* چک‌لیست */}
        <div className="space-y-1.5">
          {task.items.map((item) => {
            const isChecked = checked.has(item.id)
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggle(item.id)}
                disabled={expired || locked}
                aria-pressed={isChecked}
                className={cn(
                  'w-full flex items-center gap-3 rounded-xl p-3 text-right transition-colors border',
                  (expired || locked) && 'opacity-60 cursor-not-allowed',
                  isChecked
                    ? 'bg-primary/10 border-primary/40'
                    : 'border-transparent hover:bg-muted/60 active:bg-muted'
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
                <span className={cn('text-sm leading-6', isChecked && 'text-muted-foreground line-through')}>
                  {item.text}
                </span>
              </button>
            )
          })}
        </div>

        {/* بازخورد استاد */}
        {task.submission?.feedback && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 p-3 space-y-1">
            <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              بازخورد استاد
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
              ? 'مهلت این تکلیف گذشته است — تحویل ثبت‌شده‌ات نمایش داده می‌شود و دیگر قابل تغییر نیست.'
              : 'مهلت این تکلیف تمام شد و دیگر قابل تحویل نیست. اگر وقت بیشتری لازم داری، از استادت بخواه مهلت را تمدید کند.'}
          </div>
        ) : locked ? (
          task.submission && (
            <div className="rounded-xl bg-muted/60 border p-3 space-y-1.5">
              <p className="text-xs text-muted-foreground">
                تحویل ثبت‌شده {relativeDayLabel(task.submission.submittedAt)} — این تکلیف بررسی و نمره‌گذاری شده
              </p>
              {task.submission.driveLink && (
                <a
                  href={task.submission.driveLink}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline underline-offset-4 flex items-center gap-1.5 break-all text-sm"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  لینک درایو تکلیفت
                </a>
              )}
              {task.submission.note && (
                <p className="text-sm text-muted-foreground">«{task.submission.note}»</p>
              )}
              {task.submission.audioPath && (
                <div className="pt-1">
                  <p className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                    <Mic className="w-3 h-3" />
                    صدای ضبط‌شدهٔ تو
                  </p>
                  <audio controls preload="metadata" src={`/api/files/${task.submission.audioPath}`} className="w-full" dir="ltr" />
                </div>
              )}
            </div>
          )
        ) : (
          <div className="space-y-2.5">
          <div className="relative">
            <Link2 className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              dir="ltr"
              className="text-left pr-9 text-sm"
              value={driveLink}
              onChange={(e) => setDriveLink(e.target.value)}
              placeholder="لینک درایو تکلیفت را اینجا بگذار"
            />
          </div>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="پیام برای استاد (اختیاری)…"
            rows={2}
            className="text-sm"
          />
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
                  {file ? file.name : task.submission?.fileName || 'یا فایل را مستقیم بفرست'}
                </span>
              </span>
            </label>
            <Button onClick={submit} disabled={sending} className="gap-1.5 px-6">
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {task.submission ? 'به‌روزرسانی' : 'تحویل دادم'}
            </Button>
          </div>

          {/* ضبط صدا — تمرین تلفظ */}
          <AudioRecorder
            value={audioFile}
            onChange={setAudioFile}
            existingAudio={task.submission?.audioPath || null}
          />
          </div>
        )}
      </div>
    </div>
  )
}

/** ضبط صدای تمرین تلفظ: شاگرد میکروفن را روشن میکند، میخواند و با تحویل میفرستد */
function AudioRecorder({
  value,
  onChange,
  existingAudio,
}: {
  value: File | null
  onChange: (f: File | null) => void
  existingAudio: string | null
}) {
  const [recording, setRecording] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)

  const supported =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    (navigator.mediaDevices?.getUserMedia != null)

  if (!supported) return null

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
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
        const url = URL.createObjectURL(blob)
        setPreviewUrl(url)
        onChange(new File([blob], 'voice-practice.webm', { type: blob.type }))
      }
      rec.start()
      setRecording(true)
    } catch {
      setError('میکروفن در دسترس نیست — اجازهٔ میکروفن را در مرورگر بده.')
    }
  }

  const stop = () => {
    mediaRecorderRef.current?.stop()
    setRecording(false)
  }

  const discard = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)
    onChange(null)
  }

  return (
    <div className="rounded-xl border border-dashed p-3 space-y-2">
      <p className="text-xs text-muted-foreground flex items-center gap-1">
        <Mic className="w-3.5 h-3.5" />
        تمرین تلفظ: صدا بگیر و بفرست (اختیاری)
      </p>

      {previewUrl || value ? (
        <div className="space-y-2">
          <audio controls src={previewUrl || undefined} className="w-full" dir="ltr" />
          <button
            type="button"
            onClick={discard}
            className="text-xs text-muted-foreground hover:text-destructive flex items-center gap-1"
          >
            <Trash2 className="w-3 h-3" />
            حذف ضبط
          </button>
        </div>
      ) : existingAudio ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">ضبط قبلی (برای جایگزینی، دوباره ضبط کن):</p>
          <audio controls preload="metadata" src={`/api/files/${existingAudio}`} className="w-full" dir="ltr" />
        </div>
      ) : null}

      {!previewUrl && !value && (
        <button
          type="button"
          onClick={recording ? stop : start}
          className={cn(
            'h-10 rounded-lg border flex items-center justify-center gap-2 text-sm w-full transition-colors',
            recording
              ? 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'text-muted-foreground hover:bg-accent'
          )}
        >
          {recording ? (
            <>
              <Square className="w-4 h-4 fill-current" />
              در حال ضبط… (برای تمامکردن بزن)
            </>
          ) : (
            <>
              <Mic className="w-4 h-4" />
              شروع ضبط
            </>
          )}
        </button>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
