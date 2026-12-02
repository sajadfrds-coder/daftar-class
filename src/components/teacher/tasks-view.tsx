'use client'

import { useState } from 'react'
import {
  Bell,
  BookmarkPlus,
  Check,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  Repeat,
  Send,
  Star,
  Trash2,
  Upload,
  X,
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
import { JalaliDateInput } from '@/components/jalali-date-input'
import { useAppData, useInvalidate, api, studentPageUrl } from '@/lib/client'
import { isInternalUrl } from '@/lib/url'
import { deliverTask, remindTask } from '@/lib/send-task'
import { buildTaskShareMessage, openShareWindow, telegramShareUrl, whatsappShareUrl } from '@/lib/share'
import { faDigits, formatJalali, formatJalaliLong, relativeDayLabel, persianWeekdayLabel, PERSIAN_WEEKDAYS } from '@/lib/jalali'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import type { TaskDTO, TaskTemplateDTO } from '@/lib/types'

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
  const [remindingId, setRemindingId] = useState<string | null>(null)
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

  /** یادآوری تحویل: برای تکلیفی که هنوز تحویل نشده — ایمیل/پنجره Gmail با پیام «هنوز تحویل ندادی» */
  const remind = async (t: TaskDTO) => {
    setRemindingId(t.id)
    try {
      const student = data?.students.find((s) => s.id === t.studentId)
      const result = await remindTask(
        t,
        student?.token,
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

  /** اشتراک‌گذاری لینک تکلیف در واتساپ/تلگرام با پیام آمادهٔ فارسی */
  const shareTask = (t: TaskDTO, via: 'whatsapp' | 'telegram') => {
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
    const student = data?.students.find((s) => s.id === t.studentId)
    if (!student) return
    const link = studentPageUrl(student.token, base)
    const message = buildTaskShareMessage({
      studentName: t.studentName,
      taskTitle: t.title,
      dueDate: t.dueDate ? formatJalaliLong(t.dueDate) : null,
      link,
      teacherName: data?.settings.teacherName,
    })
    openShareWindow(via === 'whatsapp' ? whatsappShareUrl(message) : telegramShareUrl(message, link))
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
                      {t.recurring && (
                        <Badge variant="outline" className="ms-2 text-[10px] gap-1 border-sky-200 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800">
                          <Repeat className="w-3 h-3" />
                          هفتگی — {persianWeekdayLabel(t.recurringWeekday ?? 0)}ها
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2">
                      {t.dueDate && (
                        <span className={overdue && t.status !== 'checked' ? 'text-destructive font-medium' : ''}>
                          مهلت: {formatJalali(t.dueDate)} ({relativeDayLabel(t.dueDate)})
                        </span>
                      )}
                      {t.sentAt ? (
                        <span>ارسال‌شده {t.sentVia === 'smtp' ? 'با جیمیل' : t.sentVia === 'auto' ? 'خودکار (هفتگی)' : 'یک‌کلیکی'}</span>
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
                  <Button
                    size="sm"
                    variant="outline"
                    title="اشتراک در واتساپ"
                    className="gap-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                    onClick={() => shareTask(t, 'whatsapp')}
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
                    onClick={() => shareTask(t, 'telegram')}
                  >
                    <Send className="w-3.5 h-3.5 -rotate-45" />
                    تلگرام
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
                  {t.status === 'pending' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 dark:border-amber-800 dark:text-amber-400 dark:hover:bg-amber-950"
                      onClick={() => remind(t)}
                      disabled={remindingId === t.id}
                      title="یادآوری تحویل برای شاگرد"
                    >
                      {remindingId === t.id ? (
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
            {task.submission.audioPath && (
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground mb-1.5 flex items-center gap-1">
                  <Mic className="w-3.5 h-3.5" />
                  صدای ضبط‌شدهٔ شاگرد (تمرین تلفظ)
                </p>
                <audio controls preload="metadata" src={`/api/files/${task.submission.audioPath}`} className="w-full" dir="ltr" />
              </div>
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

/** قالبهای تکلیف: چکلیستهای پرتکرار — ذخیرهشده در سرور (در بکاپ و اکسل هم میآیند) */

/** دیالوگ تکلیف جدید (بدون ثبت جلسه) — با ارسال گروهی، قالبها، پیوست و تکرار هفتگی */
function NewTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  // چند شاگرد: یک تکلیف برای هر کدام ساخته می‌شود (کلاس‌های گروهی)
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set())
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<string[]>([''])
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 3)
    return d
  })
  const [saving, setSaving] = useState(false)
  const [createdTasks, setCreatedTasks] = useState<TaskDTO[]>([])
  const [sendingAll, setSendingAll] = useState(false)
  const [sendProgress, setSendProgress] = useState('')

  // قالبها از سرور میآیند — در همه مرورگرها و دستگاهها یکی هستند
  const templates = data?.templates || []
  const [tplName, setTplName] = useState('')
  const [tplOpen, setTplOpen] = useState(false)

  // تکرار هفتگی (خودکار)
  const [recurring, setRecurring] = useState(false)
  const [weekday, setWeekday] = useState(0) // ۰=شنبه
  const [dueDays, setDueDays] = useState(3)

  // پیوست تمرین (PDF/عکس/صوت)
  const [files, setFiles] = useState<File[]>([])

  const toggleStudent = (id: string) => {
    setSelectedStudents((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllStudents = () => {
    const all = data?.students || []
    setSelectedStudents((prev) => (prev.size === all.length ? new Set() : new Set(all.map((s) => s.id))))
  }

  /** بارگذاری قالب: چک‌لیست فرم با قالب جایگزین می‌شود (عنوان اگر خالی بود، نام قالب) */
  const applyTemplate = (tpl: TaskTemplateDTO) => {
    setItems(tpl.items.length > 0 ? [...tpl.items] : [''])
    if (!title.trim()) setTitle(tpl.name)
    toast({ title: `قالب «${tpl.name}» بارگذاری شد`, description: 'چک‌لیست پر شد — می‌توانی ویرایشش کنی' })
  }

  /** ذخیرهٔ چک‌لیست فعلی به‌عنوان قالب قابل استفادهٔ مجدد — روی سرور */
  const saveTemplate = async () => {
    const name = tplName.trim()
    const cleanItems = items.map((i) => i.trim()).filter(Boolean)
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
    const cleanItems = items.map((i) => i.trim()).filter(Boolean)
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
      // برای هر شاگردِ انتخاب‌شده یک تکلیف جدا ساخته می‌شود تا تحویل و بازخورد جدا باشد
      const created: TaskDTO[] = []
      for (const sid of selectedStudents) {
        const r = await api<{ task: { id: string } }>('/api/tasks', {
          body: {
            studentId: sid,
            title: title.trim(),
            items: cleanItems,
            dueDate: dueDate.toISOString(),
            recurring,
            recurringWeekday: recurring ? weekday : undefined,
            recurringDueDays: recurring ? dueDays : undefined,
          },
        })
        // آپلود پیوستهای تمرین برای همین تکلیف
        if (files.length > 0) {
          for (const f of files) {
            try {
              const fd = new FormData()
              fd.append('file', f)
              await fetch(`/api/tasks/${r.task.id}/attachments`, { method: 'POST', body: fd })
            } catch {
              // خطای آپلود تک فایل بقیه را متوقف نکند
            }
          }
        }
        const student = data?.students.find((s) => s.id === sid)
        created.push({
          id: r.task.id,
          studentId: sid,
          studentName: student?.name || '',
          studentEmail: student?.email || null,
          title: title.trim(),
          dueDate: dueDate.toISOString(),
          status: 'pending',
          sentAt: null,
          sentVia: null,
          recurring,
          recurringWeekday: recurring ? weekday : null,
          recurringDueDays: recurring ? dueDays : null,
          parentTaskId: null,
          remindedAt: null,
          attachments: files.map((f, i) => ({ id: `${r.task.id}-att${i}`, fileName: f.name, filePath: '' })),
          items: cleanItems.map((text, i) => ({ id: `${r.task.id}-${i}`, text, order: i, done: false })),
          submission: null,
          createdAt: new Date().toISOString(),
        })
      }
      await invalidate()
      setCreatedTasks(created)
      setTitle('')
      setItems([''])
      setSelectedStudents(new Set())
      setFiles([])
      setRecurring(false)
      toast({
        title: created.length === 1 ? 'تکلیف ساخته شد' : 'تکلیف‌ها ساخته شدند',
        description: created.length === 1 ? undefined : `برای ${faDigits(created.length)} شاگرد`,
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
        const student = data?.students.find((s) => s.id === t.studentId)
        const result = await deliverTask(
          t,
          student?.token,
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
    await invalidate()
    setCreatedTasks([])
    onClose()
    toast({
      title: 'ارسال گروهی تمام شد',
      description: `${faDigits(sent)} از ${faDigits(total)} ایمیل رفت.`,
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
            {/* انتخاب شاگردها — چندتایی برای کلاس‌های گروهی */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>شاگرد(ها)</Label>
                {(data?.students.length || 0) > 1 && (
                  <button
                    type="button"
                    onClick={selectAllStudents}
                    className="text-xs text-primary hover:underline"
                  >
                    {selectedStudents.size === (data?.students.length || 0) ? 'پاک‌کردن انتخاب' : 'انتخاب همه'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-1">
                {data?.students.map((s) => {
                  const isSel = selectedStudents.has(s.id)
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggleStudent(s.id)}
                      aria-pressed={isSel}
                      className={cn(
                        'h-8 px-3 rounded-full text-sm border flex items-center gap-1.5 transition-colors',
                        isSel
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'border-border text-muted-foreground hover:bg-accent'
                      )}
                    >
                      {isSel && <Check className="w-3 h-3" />}
                      {s.name}
                    </button>
                  )
                })}
              </div>
              {selectedStudents.size > 0 && (
                <p className="text-xs text-muted-foreground">
                  {faDigits(selectedStudents.size)} شاگرد انتخاب شده
                  {selectedStudents.size > 1 && ' — برای هر کدام یک تکلیف جداگانه ساخته می‌شود'}
                </p>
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

            {/* پیوست تمرین — PDF/عکس/صوت برای دانلود شاگرد */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground flex items-center gap-1">
                <Paperclip className="w-3.5 h-3.5" />
                پیوست تمرین (اختیاری)
              </Label>
              <label className="flex items-center gap-2 h-9 px-3 rounded-lg border border-dashed cursor-pointer text-sm text-muted-foreground hover:bg-accent transition-colors">
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {files.length === 0
                    ? 'انتخاب فایل (PDF، عکس، صوت…)'
                    : `${faDigits(files.length)} فایل: ${files.map((f) => f.name).join('، ')}`}
                </span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.mp3,.m4a,.webm,.ogg,.mp4,.txt,.docx,.xlsx,.zip"
                  onChange={(e) => setFiles(Array.from(e.target.files || []))}
                />
              </label>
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
          <DialogFooter className="flex-row gap-2">
            <Button variant="outline" onClick={() => setCreatedTasks([])} disabled={sendingAll}>
              بعداً
            </Button>
            <Button onClick={handleSendAll} disabled={sendingAll} className="gap-1.5">
              {sendingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {sendingAll
                ? sendProgress || 'در حال ارسال…'
                : createdTasks.length > 1
                  ? `ارسال برای همه (${faDigits(createdTasks.length)})`
                  : 'ارسال چک‌لیست'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
