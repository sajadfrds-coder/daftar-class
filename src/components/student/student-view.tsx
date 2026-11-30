'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpenCheck,
  Check,
  Clock,
  Link2,
  Loader2,
  Paperclip,
  Send,
  Star,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/hooks/use-toast'
import { faDigits, formatJalali, relativeDayLabel } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { StudentViewData } from '@/lib/types'

interface Props {
  token: string
  autoItemId: string | null
}

export default function StudentView({ token, autoItemId }: Props) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const autoHandled = useRef(false)

  const q = useQuery<StudentViewData>({
    queryKey: ['student-view', token],
    queryFn: async () => {
      const r = await fetch(`/api/student-view?s=${token}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا در دریافت اطلاعات')
      return j as StudentViewData
    },
    retry: 1,
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ['student-view', token] })

  // تیک خودکار مورد کلیک‌شده از داخل ایمیل
  useEffect(() => {
    if (!q.data || !autoItemId || autoHandled.current) return
    autoHandled.current = true
    const task = q.data.tasks.find((t) => t.items.some((i) => i.id === autoItemId))
    if (!task) return
    const item = task.items.find((i) => i.id === autoItemId)
    if (!item) return
    if (item.done) {
      toast({ title: 'این مورد را قبلاً انجام داده بودی' })
      return
    }
    const doneIds = task.items.filter((i) => i.done).map((i) => i.id)
    fetch('/api/student-view/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, taskId: task.id, itemIds: [...doneIds, autoItemId] }),
    })
      .then(() => {
        toast({ title: 'انجام شد!', description: 'این مورد تیک خورد. بقیه تکالیف را هم انجام بده.' })
        return refresh()
      })
      .catch(() => toast({ title: 'تیک خودکار ناموفق بود', variant: 'destructive' }))
  }, [q.data, autoItemId])

  if (q.isLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </main>
    )
  }

  if (q.error || !q.data) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="text-center space-y-2">
          <BookOpenCheck className="w-10 h-10 text-muted-foreground/40 mx-auto" />
          <p className="text-muted-foreground">
            {q.error instanceof Error ? q.error.message : 'لینک نامعتبر است'}
          </p>
        </div>
      </main>
    )
  }

  const data = q.data
  const now = new Date()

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
        </div>
      </header>

      <main className="flex-1 max-w-xl mx-auto w-full px-4 py-6 space-y-4">
        {data.tasks.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">
            هنوز تکلیفی برایت ثبت نشده — دوباره سر بزن!
          </div>
        )}

        {data.tasks.map((task) => (
          <TaskCard
            key={`${task.id}-${q.dataUpdatedAt}`}
            task={task}
            token={token}
            now={now}
            onSaved={refresh}
          />
        ))}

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
  const [sending, setSending] = useState(false)

  const dueDate = task.dueDate ? new Date(task.dueDate) : null
  const overdue = dueDate && dueDate < now && task.status !== 'checked'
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

      const r = await fetch('/api/student-view/submit', { method: 'POST', body: form })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'ارسال ناموفق بود')

      toast({
        title: 'تحویل شد!',
        description: task.status !== 'checked' ? 'منتظر بررسی استادت باش.' : 'به‌روزرسانی شد.',
      })
      setFile(null)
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
          ) : (
            <Badge variant="secondary" className="shrink-0">در انتظار</Badge>
          )}
        </div>
        {dueDate && (
          <p
            className={cn(
              'text-xs mt-1 flex items-center gap-1',
              overdue ? 'text-destructive font-medium' : 'text-muted-foreground'
            )}
          >
            <Clock className="w-3 h-3" />
            مهلت: {formatJalali(dueDate)} ({relativeDayLabel(dueDate)})
          </p>
        )}
        <p className="text-xs text-muted-foreground mt-1 num">
          {faDigits(doneCount)} از {faDigits(task.items.length)} مورد انجام شده
        </p>
      </div>

      <div className="p-4 space-y-4">
        {/* چک‌لیست */}
        <div className="space-y-1.5">
          {task.items.map((item) => {
            const isChecked = checked.has(item.id)
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggle(item.id)}
                aria-pressed={isChecked}
                className={cn(
                  'w-full flex items-center gap-3 rounded-xl p-3 text-right transition-colors border',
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

        {/* تحویل */}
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
        </div>
      </div>
    </div>
  )
}
