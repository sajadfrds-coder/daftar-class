'use client'

import { useState } from 'react'
import { Loader2, Plus, Save, Send, Trash2, X } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { JalaliDateInput } from '@/components/jalali-date-input'
import { useAppData, useInvalidate, api, getStudentTokens } from '@/lib/client'
import { deliverTask } from '@/lib/send-task'
import { faDigits, formatJalali, getWeekdayName } from '@/lib/jalali'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const DURATION_CHIPS = [45, 60, 90, 120]

export default function NewSession() {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [studentId, setStudentId] = useState('')
  const [date, setDate] = useState(() => new Date())
  const [duration, setDuration] = useState(60)
  const [customDuration, setCustomDuration] = useState('')
  const [status, setStatus] = useState<'held' | 'canceled' | 'makeup'>('held')
  const [topics, setTopics] = useState('')
  const [notes, setNotes] = useState('')

  const [withTask, setWithTask] = useState(true)
  const [taskTitle, setTaskTitle] = useState('')
  const [taskItems, setTaskItems] = useState<string[]>([''])
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 3)
    return d
  })

  const [saving, setSaving] = useState(false)
  /** جلسهٔ تازه‌ثبت‌شده — دیالوگِ بعد از ثبت: ارسال چک‌لیست و/یا تایید وقت از شاگرد */
  const [saved, setSaved] = useState<{
    sessionId: string
    studentId: string
    date: Date
    dueDate: Date
    task: { id: string; title: string; items: { id: string; text: string }[] } | null
    confirmSent?: boolean
  } | null>(null)
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const finalDuration = customDuration ? parseInt(customDuration, 10) || duration : duration

  const resetForm = () => {
    setTopics('')
    setNotes('')
    setTaskTitle('')
    setTaskItems([''])
    const d = new Date()
    d.setDate(d.getDate() + 3)
    setDueDate(d)
    setDate(new Date())
    setCustomDuration('')
    setDuration(60)
    setStatus('held')
  }

  const handleSubmit = async () => {
    if (!studentId) {
      toast({ title: 'شاگرد را انتخاب کن', variant: 'destructive' })
      return
    }
    if (!topics.trim()) {
      toast({ title: 'بنویس چه چیزهایی تدریس شد', variant: 'destructive' })
      return
    }
    const items = withTask ? taskItems.map((t) => t.trim()).filter(Boolean) : []

    setSaving(true)
    try {
      const r = await api<{
        session: { id: string }
        task: { id: string; title: string; items: { id: string; text: string }[] } | null
        confirmSent?: boolean
      }>(
        '/api/sessions',
        {
          body: {
            studentId,
            date: date.toISOString(),
            durationMin: finalDuration,
            topics: topics.trim(),
            notes: notes.trim() || null,
            status,
            taskItems: items,
            taskTitle: taskTitle.trim() || null,
            taskDueDate: withTask && items.length > 0 ? dueDate.toISOString() : null,
          },
        }
      )
      await invalidate()
      toast({ title: 'جلسه ثبت شد', description: `${faDigits(finalDuration)} دقیقه برای ${data?.students.find((s) => s.id === studentId)?.name || ''}` })
      // جلسهٔ آینده یا تکلیفِ همراه دارد؟ — دیالوگِ «بعد از ثبت» باز می‌شود
      const isFuture = date.getTime() > Date.now()
      if (r.task || isFuture) {
        setSaved({
          sessionId: r.session.id,
          studentId,
          date: new Date(date),
          dueDate: new Date(dueDate),
          task: r.task,
          confirmSent: r.confirmSent,
        })
      }
      resetForm()
    } catch (e) {
      toast({
        title: 'ثبت جلسه ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleSend = async () => {
    if (!saved?.task) return
    const student = data?.students.find((s) => s.id === saved.studentId)
    setSending(true)
    try {
      // دور ۲۲: توکن شاگرد از API اختصاصی
      const tokens = await getStudentTokens(saved.studentId)
      const result = await deliverTask(
        {
          ...saved.task,
          studentName: student?.name || '',
          studentEmail: student?.email || null,
          dueDate: saved.dueDate.toISOString(),
        },
        tokens?.token,
        data?.settings.teacherName || 'استاد'
      )
      if (result.ok) {
        toast({ title: 'ارسال شد', description: result.message })
      } else {
        toast({ title: 'ارسال نشد', description: result.message, variant: 'destructive' })
      }
      await invalidate()
      setSaved(null)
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

  /** ارسال کارت تایید وقت کلاس به تلگرام شاگرد — پاسخش خودکار ثبت می‌شود */
  const handleConfirmRequest = async () => {
    if (!saved) return
    setConfirming(true)
    try {
      await api(`/api/sessions/${saved.sessionId}/confirm`, { body: { action: 'send' } })
      toast({
        title: 'کارت تایید در تلگرام فرستاده شد',
        description: 'شاگرد با دکمه تایید/رد می‌کند — نتیجه در پرونده‌اش ثبت می‌شود.',
      })
      await invalidate()
      setSaved(null)
    } catch (e) {
      toast({
        title: 'ارسال ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setConfirming(false)
    }
  }

  const noStudents = data && data.students.length === 0

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <Card className="rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">جزئیات جلسه</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {noStudents ? (
            <p className="text-sm text-muted-foreground bg-muted/50 rounded-lg p-4">
              هنوز شاگردی ثبت نشده — اول از بخش «شاگردها» یک شاگرد اضافه کن.
            </p>
          ) : (
            <div className="space-y-2">
              <Label>شاگرد</Label>
              <Select value={studentId} onValueChange={setStudentId}>
                <SelectTrigger>
                  <SelectValue placeholder="انتخاب شاگرد" />
                </SelectTrigger>
                <SelectContent>
                  {data?.students.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} {s.level ? `(${s.level})` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <JalaliDateInput value={date} onChange={setDate} label="تاریخ جلسه" />

          {/* وضعیت جلسه */}
          <div className="space-y-2">
            <Label>وضعیت جلسه</Label>
            <div className="flex flex-wrap gap-2">
              {([
                { id: 'held', label: 'برگزار شد' },
                { id: 'canceled', label: 'لغو شد' },
                { id: 'makeup', label: 'جبرانی' },
              ] as const).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatus(st.id)}
                  className={cn(
                    'h-10 px-4 rounded-lg border text-sm font-medium transition-colors',
                    status === st.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'hover:bg-accent'
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>
            {status === 'canceled' && (
              <p className="text-xs text-muted-foreground">
                جلسهٔ لغوشده در ساعت‌های تدریس و گزارش‌ها حساب نمی‌شود.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label>مدت کلاس</Label>
            <div className="flex flex-wrap gap-2">
              {DURATION_CHIPS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setDuration(d)
                    setCustomDuration('')
                  }}
                  className={cn(
                    'h-10 px-4 rounded-lg border text-sm font-medium transition-colors',
                    !customDuration && duration === d
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'hover:bg-accent'
                  )}
                >
                  {faDigits(d)} دقیقه
                </button>
              ))}
              <Input
                type="number"
                min={5}
                max={600}
                value={customDuration}
                onChange={(e) => setCustomDuration(e.target.value)}
                placeholder="سایر…"
                className="w-24 h-10 text-center num"
                aria-label="مدت دلخواه به دقیقه"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="topics">چه چیزهایی تدریس شد؟</Label>
            <Textarea
              id="topics"
              value={topics}
              onChange={(e) => setTopics(e.target.value)}
              placeholder="مثلاً: صرف فعل‌های -ar در حال + مکالمه درباره سرگرمی‌ها + واژگان فصل ۳"
              rows={3}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="notes">یادداشت (اختیاری)</Label>
            <Input
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثلاً: تمرین تلفظ j کمتر شد، جلسه بعد مرور می‌کنیم"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-xl">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">تکلیف این جلسه</CardTitle>
            <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
              <Checkbox checked={withTask} onCheckedChange={(v) => setWithTask(v === true)} />
              تکلیف می‌دهم
            </label>
          </div>
        </CardHeader>
        {withTask && (
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="task-title">عنوان تکلیف (اختیاری)</Label>
              <Input
                id="task-title"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="خالی بگذار تا خودکار شود: «تکالیف جلسه ۱۲ آذر — سارا»"
              />
            </div>

            <div className="space-y-2">
              <Label>چک‌لیست تکالیف</Label>
              <div className="space-y-2">
                {taskItems.map((item, i) => (
                  <div key={i} className="flex gap-2">
                    <div className="w-6 h-10 rounded-md border flex items-center justify-center text-xs text-muted-foreground shrink-0 num">
                      {faDigits(i + 1)}
                    </div>
                    <Input
                      value={item}
                      onChange={(e) => {
                        const next = [...taskItems]
                        next[i] = e.target.value
                        setTaskItems(next)
                      }}
                      placeholder={
                        i === 0
                          ? 'مثلاً: تمرین ۱ و ۲ صفحه ۴۸ کتاب'
                          : i === 1
                            ? 'مثلاً: فلش‌کارت واژگان را دو بار مرور کن'
                            : 'مورد بعدی…'
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => setTaskItems(taskItems.filter((_, j) => j !== i))}
                      aria-label={`حذف مورد ${faDigits(i + 1)}`}
                      disabled={taskItems.length === 1}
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
                onClick={() => setTaskItems([...taskItems, ''])}
              >
                <Plus className="w-4 h-4" />
                افزودن مورد
              </Button>
            </div>

            <JalaliDateInput value={dueDate} onChange={setDueDate} label="مهلت تحویل" />
          </CardContent>
        )}
      </Card>

      <Button size="lg" className="w-full gap-2" onClick={handleSubmit} disabled={saving}>
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        {saving ? 'در حال ثبت…' : 'ثبت جلسه'}
      </Button>

      {/* بعد از ثبت: ارسال چک‌لیست و/یا تایید وقت کلاس از شاگرد */}
      <Dialog open={Boolean(saved)} onOpenChange={(open) => !open && setSaved(null)}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>جلسه ثبت شد</DialogTitle>
            <DialogDescription>
              {saved && (
                <>
                  {getWeekdayName(saved.date)} {formatJalali(saved.date)} — ساعت{' '}
                  {faDigits(String(saved.date.getHours()).padStart(2, '0'))}:{faDigits(String(saved.date.getMinutes()).padStart(2, '0'))}
                  {saved.task ? ` · چک‌لیست «${saved.task.title}» هم آماده است.` : ''}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {(() => {
            if (!saved) return null
            const student = data?.students.find((s) => s.id === saved.studentId)
            const isFuture = saved.date.getTime() > Date.now()
            const confirmable = isFuture && student?.telegramChatId && data?.settings.telegramConfigured
            if (saved.confirmSent) {
              return (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 p-3 text-sm leading-7">
                  <b>✅ کارت تایید وقت خودکار به تلگرام {student?.name} رفت</b>
                  <br />
                  کلاس بعد از تاییدِ او در پروفایلش ثبت می‌شود؛ پاسخ و نتیجه در «رویدادهای ربات» می‌آید.
                </div>
              )
            }
            if (!confirmable) return null
            return (
              <div className="rounded-lg border border-sky-200 bg-sky-50 dark:bg-sky-950/40 dark:border-sky-800 p-3 text-sm leading-7">
                <b>تایید وقت از شاگرد (ربات تلگرام)</b>
                <br />
                کارت این کلاس با دکمه‌های «تایید / نمی‌توانم / پیشنهاد زمان دیگر» به تلگرام{' '}
                {student?.name} می‌رود؛ پاسخش همین‌جا در پرونده‌اش ثبت می‌شود.
              </div>
            )
          })()}

          <DialogFooter className="flex-row gap-2 flex-wrap">
            <Button variant="outline" onClick={() => setSaved(null)}>
              <X className="w-4 h-4 ml-1" />
              بعداً
            </Button>
            {(() => {
              if (!saved) return null
              const student = data?.students.find((s) => s.id === saved.studentId)
              const isFuture = saved.date.getTime() > Date.now()
              const confirmable = isFuture && student?.telegramChatId && data?.settings.telegramConfigured && !saved.confirmSent
              return (
                <>
                  {confirmable && (
                    <Button
                      onClick={handleConfirmRequest}
                      disabled={confirming || sending}
                      className="gap-1.5"
                    >
                      {confirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      تایید وقت از شاگرد (ربات)
                    </Button>
                  )}
                  {saved.task && (
                    <Button
                      onClick={handleSend}
                      disabled={sending || confirming}
                      variant={confirmable ? 'outline' : 'default'}
                      className="gap-1.5"
                    >
                      {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      ارسال چک‌لیست (ایمیل)
                    </Button>
                  )}
                </>
              )
            })()}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
