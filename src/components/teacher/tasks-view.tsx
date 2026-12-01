'use client'

import { useState } from 'react'
import {
  Check,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  Send,
  Star,
  Trash2,
} from 'lucide-react'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { JalaliDateInput } from '@/components/jalali-date-input'
import { useAppData, useInvalidate, api, studentPageUrl } from '@/lib/client'
import { isInternalUrl } from '@/lib/url'
import { deliverTask } from '@/lib/send-task'
import { faDigits, formatJalali, relativeDayLabel } from '@/lib/jalali'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import type { TaskDTO } from '@/lib/types'

type Filter = 'all' | 'pending' | 'submitted' | 'checked'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'همه' },
  { id: 'pending', label: 'در انتظار تحویل' },
  { id: 'submitted', label: 'منتظر بررسی' },
  { id: 'checked', label: 'بررسی‌شده' },
]

export default function TasksView() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [filter, setFilter] = useState<Filter>('all')
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [extendingId, setExtendingId] = useState<string | null>(null)
  const [checking, setChecking] = useState<TaskDTO | null>(null)
  const [newTaskOpen, setNewTaskOpen] = useState(false)

  const tasks = (data?.tasks || []).filter((t) => filter === 'all' || t.status === filter)
  const now = new Date()

  /** تمدید مهلت تکلیفِ عقب‌افتاده: ۲۴ ساعت از الان — کارت شاگرد دوباره باز می‌شود */
  const extend = async (t: TaskDTO) => {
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
  }

  const send = async (t: TaskDTO) => {
    setSendingId(t.id)
    try {
      const student = data?.students.find((s) => s.id === t.studentId)
      // لینک ایمیل از «آدرس عمومی» ساخته می‌شود تا روی گوشی شاگرد باز شود
      const result = await deliverTask(
        t,
        student?.token,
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
  }

  const copyStudentLink = async (t: TaskDTO) => {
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
    const student = data?.students.find((s) => s.id === t.studentId)
    if (!student) return
    const url = studentPageUrl(student.token, base)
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
  }

  const remove = async (t: TaskDTO) => {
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
  }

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
                  ({faDigits(data.tasks.filter((t) => t.status === f.id).length)})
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

      {tasks.length === 0 && (
        <Card className="rounded-xl">
          <CardContent className="py-12 text-center text-muted-foreground">
            <ClipboardList className="w-8 h-8 mx-auto mb-3 opacity-40" />
            تکلیفی در این دسته نیست
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {tasks.map((t) => {
          const doneCount = t.items.filter((i) => i.done).length
          const overdue = Boolean(t.dueDate && new Date(t.dueDate) < now)
          return (
            <Card key={t.id} className="rounded-xl">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {t.studentName}
                      <span className="font-normal text-muted-foreground text-sm"> — {t.title}</span>
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2">
                      {t.dueDate && (
                        <span className={overdue && t.status !== 'checked' ? 'text-destructive font-medium' : ''}>
                          مهلت: {formatJalali(t.dueDate)} ({relativeDayLabel(t.dueDate)})
                        </span>
                      )}
                      {t.sentAt ? (
                        <span>ارسال‌شده {t.sentVia === 'smtp' ? 'خودکار' : 'یک‌کلیکی'}</span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400">هنوز ارسال نشده</span>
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
                    </div>
                  ))}
                </div>

                {/* تحویل شاگرد */}
                {t.submission && (
                  <div className="rounded-lg border border-dashed p-3 space-y-1.5 text-sm">
                    <p className="text-xs text-muted-foreground">تحویل‌شده {relativeDayLabel(t.submission.submittedAt)}</p>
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
                    onClick={() => send(t)}
                    disabled={sendingId === t.id}
                  >
                    {sendingId === t.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    {t.sentAt ? 'ارسال دوباره' : 'ارسال چک‌لیست'}
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={() => copyStudentLink(t)}>
                    <Copy className="w-3.5 h-3.5" />
                    لینک شاگرد
                  </Button>
                  {(() => {
                    const student = data?.students.find((s) => s.id === t.studentId)
                    const linkBase = data?.settings.publicBaseUrl ?? null
                    return student ? (
                      <a
                        href={studentPageUrl(student.token, linkBase)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          // تست از آدرس داخلی گمراه‌کننده است: از داخل پلتفرم باز می‌شود ولی روی گوشی شاگرد نه
                          if (!linkBase && isInternalUrl(window.location.origin)) {
                            e.preventDefault()
                            toast({
                              title: 'این لینک برای شاگرد باز نمی‌شود',
                              description:
                                'برنامه از آدرس داخلی سرور باز است — از داخل پلتفرم باز می‌شود ولی روی گوشی شاگرد نه. آدرس عمومی را از «تنظیمات» تنظیم کن.',
                              variant: 'destructive',
                            })
                          }
                        }}
                        className="h-8 px-3 rounded-md border inline-flex items-center gap-1.5 text-sm hover:bg-accent transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        تست لینک
                      </a>
                    ) : null
                  })()}
                  {t.status !== 'checked' && overdue && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={() => extend(t)}
                      disabled={extendingId === t.id}
                    >
                      {extendingId === t.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      تمدید مهلت
                    </Button>
                  )}
                  {t.status !== 'checked' && (
                    <Button size="sm" variant="secondary" className="gap-1.5" onClick={() => setChecking(t)}>
                      <Check className="w-3.5 h-3.5" />
                      {t.status === 'submitted' ? 'بررسی و ثبت نتیجه' : 'علامت‌زدن به‌عنوان بررسی‌شده'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-muted-foreground hover:text-destructive mr-auto"
                    onClick={() => remove(t)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <CheckDialog task={checking} onClose={() => setChecking(null)} />
      <NewTaskDialog open={newTaskOpen} onClose={() => setNewTaskOpen(false)} />
    </div>
  )
}

/** دیالوگ بررسی تکلیف: دیدن لینک درایو، ثبت کیفیت و بازخورد */
function CheckDialog({ task, onClose }: { task: TaskDTO | null; onClose: () => void }) {
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const [quality, setQuality] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)

  // هر بار که تکلیف عوض می‌شود، فرم ریست شود
  const [lastTaskId, setLastTaskId] = useState<string | null>(null)
  if (task && task.id !== lastTaskId) {
    setLastTaskId(task.id)
    setQuality(task.submission?.quality ?? null)
    setFeedback(task.submission?.feedback ?? '')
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

  return (
    <Dialog open={Boolean(task)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir="rtl" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>بررسی تکلیف — {task?.studentName}</DialogTitle>
          <DialogDescription>{task?.title}</DialogDescription>
        </DialogHeader>

        {task?.submission && (
          <div className="space-y-2 text-sm">
            {task.submission.driveLink && (
              <a
                href={task.submission.driveLink}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 text-primary underline underline-offset-4 break-all"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                باز کردن لینک درایو شاگرد
              </a>
            )}
            {task.submission.note && (
              <p className="bg-muted/60 rounded-lg p-3 text-sm">پیام شاگرد: «{task.submission.note}»</p>
            )}
          </div>
        )}

        {task && (
          <div className="space-y-1.5 rounded-lg bg-muted/50 p-3">
            {task.items.map((i) => (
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
            />
          </div>
        </div>

        <DialogFooter className="flex-row gap-2">
          <Button variant="outline" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={handleSave} disabled={saving} className="gap-1.5">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            ثبت نتیجه
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** دیالوگ تکلیف جدید (بدون ثبت جلسه) */
function NewTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [studentId, setStudentId] = useState('')
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<string[]>([''])
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 3)
    return d
  })
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState<TaskDTO | null>(null)
  const [sending, setSending] = useState(false)

  const handleCreate = async () => {
    const cleanItems = items.map((i) => i.trim()).filter(Boolean)
    if (!studentId) {
      toast({ title: 'شاگرد را انتخاب کن', variant: 'destructive' })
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
      const r = await api<{ task: { id: string } }>('/api/tasks', {
        body: {
          studentId,
          title: title.trim(),
          items: cleanItems,
          dueDate: dueDate.toISOString(),
        },
      })
      await invalidate()
      const student = data?.students.find((s) => s.id === studentId)
      setCreated({
        id: r.task.id,
        studentId,
        studentName: student?.name || '',
        studentEmail: student?.email || null,
        title: title.trim(),
        dueDate: dueDate.toISOString(),
        status: 'pending',
        sentAt: null,
        sentVia: null,
        items: cleanItems.map((text, i) => ({ id: `new-${i}`, text, order: i, done: false })),
        submission: null,
        createdAt: new Date().toISOString(),
      })
      setTitle('')
      setItems([''])
      toast({ title: 'تکلیف ساخته شد' })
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

  const handleSend = async () => {
    if (!created) return
    setSending(true)
    try {
      const student = data?.students.find((s) => s.id === created.studentId)
      const result = await deliverTask(created, student?.token, data?.settings.teacherName || 'استاد')
      if (result.ok) {
        toast({ title: 'ارسال شد', description: result.message })
      } else {
        toast({ title: 'ارسال نشد', description: result.message, variant: 'destructive' })
      }
      await invalidate()
      setCreated(null)
      onClose()
    } catch (e) {
      toast({
        title: 'ارسال ایمیل ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSending(false)
    }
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
            <div className="space-y-2">
              <Label>شاگرد</Label>
              <Select value={studentId} onValueChange={setStudentId}>
                <SelectTrigger>
                  <SelectValue placeholder="انتخاب شاگرد" />
                </SelectTrigger>
                <SelectContent>
                  {data?.students.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
            <div className="space-y-2">
              <Label>چک‌لیست</Label>
              <div className="space-y-2">
                {items.map((item, i) => (
                  <div key={i} className="flex gap-2">
                    <Input
                      value={item}
                      onChange={(e) => {
                        const next = [...items]
                        next[i] = e.target.value
                        setItems(next)
                      }}
                      placeholder="مورد تکلیف…"
                    />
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
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setItems([...items, ''])}>
                <Plus className="w-4 h-4" />
                افزودن مورد
              </Button>
            </div>
            <JalaliDateInput value={dueDate} onChange={setDueDate} label="مهلت تحویل" />
          </div>
          <DialogFooter>
            <Button onClick={handleCreate} disabled={saving} className="gap-1.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              ساخت تکلیف
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ارسال بعد از ساخت */}
      <Dialog open={Boolean(created)} onOpenChange={(o) => !o && setCreated(null)}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>تکلیف ساخته شد</DialogTitle>
            <DialogDescription>«{created?.title}» — برای {created?.studentName} ارسالش کنی؟</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2">
            <Button variant="outline" onClick={() => setCreated(null)}>
              بعداً
            </Button>
            <Button onClick={handleSend} disabled={sending} className="gap-1.5">
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              ارسال چک‌لیست
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
