'use client'

import { useState } from 'react'
import { Check, Copy, Link2, Mail, Pencil, Plus, QrCode, Send, Trash2, UserPlus, UsersRound } from 'lucide-react'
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useAppData, useInvalidate, api, studentPageUrl } from '@/lib/client'
import { isInternalUrl } from '@/lib/url'
import { buildStudentShareMessage, openShareWindow, telegramShareUrl, whatsappShareUrl } from '@/lib/share'
import { faDigits, formatDuration, formatHours, formatJalali, relativeDayLabel } from '@/lib/jalali'
import { useToast } from '@/hooks/use-toast'
import { QrDialog } from '@/components/teacher/qr-dialog'
import { SESSION_STATUS_LABELS, SESSION_STATUS_COLORS } from '@/lib/types'
import type { StudentWithStats, SessionDTO } from '@/lib/types'

interface StudentForm {
  name: string
  email: string
  level: string
  notes: string
}

const EMPTY_FORM: StudentForm = { name: '', email: '', level: '', notes: '' }

export default function StudentsView() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<StudentForm>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<StudentWithStats | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [qrTarget, setQrTarget] = useState<StudentWithStats | null>(null)

  const openAdd = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setDialogOpen(true)
  }

  const openEdit = (s: StudentWithStats) => {
    setEditingId(s.id)
    setForm({ name: s.name, email: s.email || '', level: s.level || '', notes: s.notes || '' })
    setDialogOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast({ title: 'نام شاگرد را وارد کن', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      if (editingId) {
        await api(`/api/students/${editingId}`, { method: 'PATCH', body: form })
        toast({ title: 'اطلاعات شاگرد به‌روز شد' })
      } else {
        await api('/api/students', { body: form })
        toast({ title: `${form.name} اضافه شد`, description: 'حالا جلساتش را ثبت کن.' })
      }
      setDialogOpen(false)
      await invalidate()
    } catch (e) {
      toast({
        title: 'ذخیره ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await api(`/api/students/${deleteTarget.id}`, { method: 'DELETE' })
      toast({ title: `${deleteTarget.name} حذف شد` })
      setDeleteTarget(null)
      await invalidate()
    } catch (e) {
      toast({
        title: 'حذف ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    }
  }

  const copyLink = async (s: StudentWithStats) => {
    // لینک شاگرد همیشه از «آدرس عمومی» ساخته می‌شود تا روی گوشی او باز شود؛
    // فقط اگر آدرس عمومی نبود و برنامه هم از آدرس داخلی باز شده بود، جلویش را می‌گیریم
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
    const url = studentPageUrl(s.token, base)
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      // فال‌بک برای مرورگرهای قدیمی
      const ta = document.createElement('textarea')
      ta.value = url
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setCopied(s.id)
    setTimeout(() => setCopied(null), 2000)
    toast({ title: 'لینک کپی شد', description: 'برای شاگرد بفرست تا تکالیفش را همانجا تحویل بدهد.' })
  }

  /** اشتراک‌گذاری لینک شخصی شاگرد در واتساپ/تلگرام با پیام آماده */
  const shareLink = (s: StudentWithStats, via: 'whatsapp' | 'telegram') => {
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
    const link = studentPageUrl(s.token, base)
    const message = buildStudentShareMessage(s.name, link)
    openShareWindow(via === 'whatsapp' ? whatsappShareUrl(message) : telegramShareUrl(message, link))
  }

  /** کپی لینک گزارش والدین — فقطخواندنی برای پدر/مادر */
  const copyParentLink = async (s: StudentWithStats) => {
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک برای والدین باز نمیشود',
        description: 'آدرس عمومی برنامه را از «تنظیمات» تنظیم کن تا لینک سالم ساخته شود.',
        variant: 'destructive',
      })
      return
    }
    if (!s.parentToken) {
      toast({ title: 'لینک والدین هنوز ساخته نشده — یکبار صفحه را رفرش کن', variant: 'destructive' })
      return
    }
    const url = `${base || window.location.origin}/?p=${s.parentToken}`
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
    toast({
      title: 'لینک گزارش والدین کپی شد',
      description: `برای پدر/مادر ${s.name} بفرست — عملکرد، جلسات و نمرهها را میبیند بدون اینکه چیزی تغییر دهد.`,
    })
  }

  if (isLoading || !data) {
    return <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{[...Array(4)].map((_, i) => <div key={i} className="h-40 rounded-xl bg-muted animate-pulse" />)}</div>
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-bold text-lg">شاگردها</h2>
          <p className="text-sm text-muted-foreground">
            {faDigits(data.students.length)} شاگرد فعال
          </p>
        </div>
        <Button onClick={openAdd} className="gap-1.5">
          <UserPlus className="w-4 h-4" />
          شاگرد جدید
        </Button>
      </div>

      {data.students.length === 0 && (
        <Card className="rounded-xl">
          <CardContent className="py-12 text-center space-y-3">
            <p className="text-muted-foreground">هنوز شاگردی اضافه نشده</p>
            <Button onClick={openAdd} variant="outline" className="gap-1.5">
              <Plus className="w-4 h-4" />
              اولین شاگرد
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {data.students.map((s) => (
          <Card key={s.id} className="rounded-xl">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold">{s.name}</h3>
                    {s.level && <Badge variant="secondary" className="text-[11px]">{s.level}</Badge>}
                    {s.telegramChatId && (
                      <Badge variant="outline" className="text-[10px] gap-1 border-sky-200 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800" title="اعلانهای تلگرام فعال">
                        <Send className="w-2.5 h-2.5 -rotate-45" />
                        تلگرام
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate mt-0.5 flex items-center gap-1">
                    <Mail className="w-3 h-3 shrink-0" />
                    {s.email || 'بدون ایمیل'}
                  </p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(s)} aria-label={`ویرایش ${s.name}`}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    onClick={() => setDeleteTarget(s)}
                    aria-label={`حذف ${s.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-muted/60 py-2">
                  <p className="text-sm font-bold num">{formatHours(s.stats.totalMin / 60)}</p>
                  <p className="text-[10px] text-muted-foreground">ساعت تدریس</p>
                </div>
                <div className="rounded-lg bg-muted/60 py-2">
                  <p className="text-sm font-bold num">{faDigits(s.stats.sessionCount)}</p>
                  <p className="text-[10px] text-muted-foreground">جلسه</p>
                </div>
                <div className="rounded-lg bg-muted/60 py-2">
                  <p className="text-sm font-bold num">{faDigits(s.stats.pendingCount)}</p>
                  <p className="text-[10px] text-muted-foreground">تکلیف باز</p>
                </div>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 gap-1.5"
                  onClick={() => copyLink(s)}
                >
                  {copied === s.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  لینک تحویل تکلیف
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  title="کپی لینک گزارش والدین (فقطخواندنی)"
                  className="gap-1.5"
                  onClick={() => copyParentLink(s)}
                >
                  <UsersRound className="w-3.5 h-3.5" />
                  لینک والدین
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setQrTarget(s)}
                  title="کد QR لینک شاگرد — اسکن با دوربین گوشی"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  QR
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  title="اشتراک در واتساپ"
                  className="gap-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                  onClick={() => shareLink(s, 'whatsapp')}
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5" aria-hidden>
                    <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.23 8.23Zm4.52-6.16c-.25-.13-1.47-.72-1.69-.8-.23-.09-.4-.13-.56.12-.17.25-.64.8-.78.97-.14.16-.29.18-.53.06-.25-.13-1.05-.39-2-1.23-.73-.66-1.23-1.47-1.38-1.72-.14-.24-.02-.38.11-.5.11-.11.25-.29.37-.43.13-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.13-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.13.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
                  </svg>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  title="اشتراک در تلگرام"
                  className="gap-1.5 text-sky-600 hover:text-sky-700 dark:text-sky-400"
                  onClick={() => shareLink(s, 'telegram')}
                >
                  <Send className="w-3.5 h-3.5 -rotate-45" />
                </Button>
                <Sheet>
                  <SheetTrigger asChild>
                    <Button variant="secondary" size="sm" className="flex-1 gap-1.5">
                      <Link2 className="w-3.5 h-3.5" />
                      پرونده شاگرد
                    </Button>
                  </SheetTrigger>
                  <SheetContent side="left" className="w-full sm:max-w-md p-0">
                    <StudentDossier student={s} />
                  </SheetContent>
                </Sheet>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* دیالوگ افزودن/ویرایش */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>{editingId ? 'ویرایش شاگرد' : 'شاگرد جدید'}</DialogTitle>
            <DialogDescription>
              ایمیلش را حتماً وارد کن تا چک‌لیست تکالیف برایش ارسال شود.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="st-name">نام و نام خانوادگی</Label>
              <Input
                id="st-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="مثلاً: سارا احمدی"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="st-email">ایمیل</Label>
                <Input
                  id="st-email"
                  type="email"
                  dir="ltr"
                  className="text-left"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="student@gmail.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="st-level">سطح</Label>
                <Input
                  id="st-level"
                  value={form.level}
                  onChange={(e) => setForm({ ...form, level: e.target.value })}
                  placeholder="A1.2، A2، B1…"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="st-notes">یادداشت</Label>
              <Textarea
                id="st-notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="مثلاً: سه‌شنبه‌ها ساعت ۱۷ — برای آزمون DELE آماده می‌شود"
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleSave} disabled={saving} className="gap-1.5">
              {saving ? 'در حال ذخیره…' : editingId ? 'ذخیره تغییرات' : 'افزودن شاگرد'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* تأیید حذف */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>حذف {deleteTarget?.name}؟</DialogTitle>
            <DialogDescription>
              همه جلسات و تکالیف این شاگرد هم حذف می‌شود و برنمی‌گردد.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={handleDelete}>
              حذف کن
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* کد QR لینک تحویل تکلیف */}
      <QrDialog
        student={qrTarget}
        publicBaseUrl={data?.settings.publicBaseUrl ?? null}
        onClose={() => setQrTarget(null)}
      />
    </div>
  )
}

/** پرونده کامل هر شاگرد: جلسات + تکالیف */
function StudentDossier({ student }: { student: StudentWithStats }) {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const sessions = (data?.sessions || []).filter((s) => s.studentId === student.id)
  const tasks = (data?.tasks || []).filter((t) => t.studentId === student.id)

  /** تغییر وضعیت جلسه: برگزار ← لغو ← جبرانی ← برگزار */
  const cycleSessionStatus = async (s: SessionDTO) => {
    const next = s.status === 'held' ? 'canceled' : s.status === 'canceled' ? 'makeup' : 'held'
    try {
      await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { status: next } })
      toast({ title: `جلسه ${formatJalali(s.date)}: ${SESSION_STATUS_LABELS[next]}` })
      await invalidate()
    } catch (e) {
      toast({ title: 'تغییر وضعیت ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

  return (
    <div className="flex flex-col h-full">
      <SheetHeader className="p-4 border-b">
        <SheetTitle className="flex items-center gap-2">
          {student.name}
          {student.level && <Badge variant="secondary">{student.level}</Badge>}
        </SheetTitle>
        <SheetDescription>
          {formatDuration(student.stats.totalMin)} تدریس در {faDigits(student.stats.sessionCount)} جلسه
          {student.stats.avgQuality !== null && ` · میانگین کیفیت تکلیف: ${faDigits(student.stats.avgQuality)} از ۵`}
        </SheetDescription>
      </SheetHeader>
      <ScrollArea className="flex-1">
        <div className="p-4 space-y-4" dir="rtl">
          {student.notes && (
            <p className="text-xs text-muted-foreground bg-muted/60 rounded-lg p-3">{student.notes}</p>
          )}

          <section>
            <h4 className="text-sm font-bold mb-2">جلسات</h4>
            <div className="space-y-2">
              {sessions.length === 0 && <p className="text-xs text-muted-foreground">جلسه‌ای ثبت نشده</p>}
              {sessions.map((s) => (
                <div key={s.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{formatJalali(s.date)} — {relativeDayLabel(s.date)}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => cycleSessionStatus(s)}
                        title="تغییر وضعیت جلسه (برگزار/لغو/جبرانی)"
                        className={`text-[11px] rounded-full px-2 py-0.5 transition-colors hover:opacity-80 ${SESSION_STATUS_COLORS[s.status] || ''}`}
                      >
                        {SESSION_STATUS_LABELS[s.status] || s.status} — تغییر
                      </button>
                      {s.status !== 'canceled' && (
                        <span className="text-primary font-medium">{formatDuration(s.durationMin)}</span>
                      )}
                    </div>
                  </div>
                  <p className="text-sm mt-1.5">{s.topics}</p>
                  {s.notes && <p className="text-xs text-muted-foreground mt-1">{s.notes}</p>}
                </div>
              ))}
            </div>
          </section>

          <section>
            <h4 className="text-sm font-bold mb-2">تکالیف</h4>
            <div className="space-y-2">
              {tasks.length === 0 && <p className="text-xs text-muted-foreground">تکلیفی ثبت نشده</p>}
              {tasks.map((t) => (
                <div key={t.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{t.title}</p>
                    <Badge
                      variant="outline"
                      className={
                        t.status === 'checked'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                          : t.status === 'submitted'
                            ? 'border-teal-200 bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-800'
                            : 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'
                      }
                    >
                      {t.status === 'checked' ? 'بررسی شد' : t.status === 'submitted' ? 'تحویل داده' : 'در انتظار'}
                    </Badge>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {t.items.map((i) => (
                      <li key={i.id} className={`text-xs flex items-center gap-1.5 ${i.done ? 'text-muted-foreground line-through' : ''}`}>
                        <span className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] ${i.done ? 'bg-primary text-primary-foreground border-primary' : 'border-input'}`}>
                          {i.done ? '✓' : ''}
                        </span>
                        {i.text}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}
