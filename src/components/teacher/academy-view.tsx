'use client'

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2, CalendarClock, ClipboardCheck, Clock, Copy, History, Loader2, LogIn,
  Plus, ShieldCheck, Sparkles, Trash2, UserCog, UserPlus, Users, Wallet,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import {useCanWrite, api, toastError, useAppData } from '@/lib/client'
import { faDigits } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import { TEACHER_PERM_DEFS, type PermMap } from '@/lib/perm-defs'
import { useConfirmAction, CONFIRM_TEXTS } from '@/components/confirm-action'

/**
 * تب آموزشگاه (فاز ۰ + ۴) — اساتید و نقش‌ها، لیست انتظار، یادآورها، گروه‌ها، ممیزی.
 * فقط نقش مالک می‌بیند (سرویس 403 می‌دهد برای بقیه).
 */

interface OrgData {
  teachers: {
    id: string; name: string; role: string; roleLabel: string; hasPassword: boolean
    permissions?: Record<string, boolean>
    studentCount: number; taughtHours30d: number; income30d: number; expense30d: number; aiCalls: number
  }[]
  totalStudents: number
  totalIncome: number
  totalExpenses: number
  examCount: number
  waitlistCount: number
  aiTotal: number
  organization: { id: string; name: string; plan: string } | null
  audit: { id: string; actorName: string | null; action: string; entity: string; detail: string | null; at: string }[]
}
interface WaitlistData {
  entries: {
    id: string; name: string; phone: string | null; level: string | null; source: string
    status: string; statusLabel: string; trialAt: string | null; note: string | null; createdAt: string
  }[]
}
interface TodosData {
  open: { id: string; title: string; kind: string; kindLabel: string; dueAt: string | null; studentName: string | null; note: string | null }[]
  done: { id: string; title: string; kindLabel: string }[]
}
interface GroupsData {
  students: { id: string; name: string }[]
  groups: { id: string; name: string; level: string | null; capacity: number; note: string | null; members: { id: string; name: string }[]; memberCount: number }[]
}

function toman(n: number) {
  return faDigits(Math.round(n).toLocaleString('en-US'))
}

export default function AcademyView() {
  // دور ۳۳ (مرحلهٔ ۳۰) — viewer دکمه‌های مخرب/نوشتن را نمی‌بیند
  const canWriteUi = useCanWrite()
  const { toast } = useToast()
  const qc = useQueryClient()
  const { data: appData } = useAppData()
  const [busy, setBusy] = useState(false)
  const [teacherDialog, setTeacherDialog] = useState(false)
  const [waitDialog, setWaitDialog] = useState(false)
  const [todoDialog, setTodoDialog] = useState(false)
  const [groupDialog, setGroupDialog] = useState(false)
  const [groupSessionDialog, setGroupSessionDialog] = useState<{ groupId: string; name: string } | null>(null)
  // پیش‌نویس هوشمند پیام به درخواست‌دهندهٔ لیست انتظار
  const [aiDraft, setAiDraft] = useState<{ name: string; text: string } | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  // دسترسی‌های تفصیلی استاد همکار (نسخهٔ ۱۴)
  const [permEditId, setPermEditId] = useState<string | null>(null)
  const [permDraft, setPermDraft] = useState<PermMap>({})

  const openPerms = (t: { id: string; permissions?: Record<string, boolean> }) => {
    setPermEditId(permEditId === t.id ? null : t.id)
    const map: PermMap = {}
    for (const d of TEACHER_PERM_DEFS) map[d.key] = t.permissions ? t.permissions[d.key] !== false : true
    setPermDraft(map)
  }

  const savePerms = async (id: string) => {
    const ok = await act('/api/organization', { action: 'set_permissions', id, permissions: permDraft }, 'دسترسی‌های استاد ذخیره شد')
    if (ok) setPermEditId(null)
  }

  const draftReply = async (entryId: string, name: string) => {
    setAiBusy(true)
    try {
      const r = await api<{ output: string }>('/api/ai', { body: { action: 'generate', kind: 'waitlist_reply', entryId } })
      setAiDraft({ name, text: r.output })
    } catch (e) {
      toast(toastError(e, 'ساخته نشد'))
    } finally {
      setAiBusy(false)
    }
  }

  const org = useQuery<OrgData>({
    queryKey: ['org'],
    queryFn: async () => {
      const r = await fetch('/api/organization')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطا')
      return r.json()
    },
  })
  const waitlist = useQuery<WaitlistData>({
    queryKey: ['waitlist'],
    queryFn: async () => (await fetch('/api/waitlist')).json(),
  })
  const todos = useQuery<TodosData>({
    queryKey: ['todos'],
    queryFn: async () => (await fetch('/api/todos')).json(),
    refetchInterval: 60_000,
  })
  const groups = useQuery<GroupsData>({
    queryKey: ['groups'],
    queryFn: async () => (await fetch('/api/groups')).json(),
  })

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['org'] })
    qc.invalidateQueries({ queryKey: ['waitlist'] })
    qc.invalidateQueries({ queryKey: ['todos'] })
    qc.invalidateQueries({ queryKey: ['groups'] })
    qc.invalidateQueries({ queryKey: ['data'] })
  }

  const confirmAct = useConfirmAction()
  const act = async (url: string, body: Record<string, unknown>, okMsg?: string, close?: () => void) => {
    setBusy(true)
    try {
      const r = await api<{ token?: string }>(url, { body })
      toast({
        title: okMsg || 'ثبت شد',
        ...(r.token ? { description: 'لینک شاگرد ساخته شد و در تب شاگردها قابل مشاهده است' } : {}),
      })
      refresh()
      close?.()
      return true
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (org.isLoading) {
    return <div className="flex items-center justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
  }
  if (org.error || !org.data) {
    return (
      <Card className="rounded-xl">
        <CardContent className="py-10 text-center space-y-2">
          <ShieldCheck className="w-10 h-10 text-muted-foreground mx-auto" />
          <p className="text-sm text-muted-foreground">
            این بخش فقط برای نقش «مالک» فعال است. {org.error instanceof Error ? `(${org.error.message})` : ''}
          </p>
        </CardContent>
      </Card>
    )
  }

  const o = org.data

  return (
    <div className="space-y-4">
      {/* ——— خلاصهٔ آموزشگاه ——— */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { l: 'شاگردان فعال', v: faDigits(o.totalStudents), icon: Users },
          { l: 'درآمد کل', v: `${toman(o.totalIncome)}`, icon: Wallet, tone: 'text-emerald-600' },
          { l: 'هزینهٔ کل', v: `${toman(o.totalExpenses)}`, icon: Wallet, tone: 'text-rose-500' },
          { l: 'آزمون‌ها', v: faDigits(o.examCount), icon: ClipboardCheck },
          { l: 'فراخوانی AI', v: faDigits(o.aiTotal), icon: History },
        ].map((s) => (
          <Card key={s.l} className="rounded-xl">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">{s.l}</p>
                <s.icon className={cn('w-4 h-4', s.tone || 'text-primary')} />
              </div>
              <p className="text-lg font-extrabold mt-1">{s.v}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="teachers" dir="rtl">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="teachers">اساتید و نقش‌ها</TabsTrigger>
          <TabsTrigger value="waitlist">لیست انتظار و درخواست‌ها</TabsTrigger>
          <TabsTrigger value="todos">
            یادآورها {todos.data?.open.length ? <span className="ms-1 inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px]">{faDigits(todos.data.open.length)}</span> : null}
          </TabsTrigger>
          <TabsTrigger value="groups">گروه‌ها</TabsTrigger>
          <TabsTrigger value="tools">ابزارها</TabsTrigger>
          <TabsTrigger value="audit">ممیزی</TabsTrigger>
        </TabsList>

        {/* ——— اساتید ——— */}
        <TabsContent value="teachers" className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" onClick={() => setTeacherDialog(true)}>
              <UserPlus className="w-4 h-4" /> استاد جدید
            </Button>
          </div>
          {o.teachers.map((t) => (
            <Card key={t.id} className="rounded-xl">
              <CardContent className="p-3 flex flex-wrap items-center gap-2 text-sm">
                <UserCog className="w-4 h-4 text-primary" />
                <span className="font-bold">{t.name}</span>
                <Badge variant={t.role === 'owner' ? 'default' : t.role === 'viewer' ? 'outline' : 'secondary'} className="text-[11px]">{t.roleLabel}</Badge>
                <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                  <span className="border rounded-full px-2 py-0.5">{faDigits(t.studentCount)} شاگرد</span>
                  <span className="border rounded-full px-2 py-0.5">{faDigits(t.taughtHours30d)} ساعت در ۳۰ روز</span>
                  <span className="border rounded-full px-2 py-0.5">درآمد ۳۰ روزه: {toman(t.income30d)}</span>
                </div>
                <div className="flex gap-1 ms-auto">
                  <Select value={t.role} onValueChange={(role) => {
                    if (!canWriteUi) return
                    if (role === 'owner') { confirmAct({ ...CONFIRM_TEXTS.setRoleOwner, onOk: () => act('/api/organization', { action: 'set_role', id: t.id, role }, 'نقش تغییر کرد') }); return }
                    act('/api/organization', { action: 'set_role', id: t.id, role }, 'نقش تغییر کرد')
                  }}>
                    <SelectTrigger className="w-28 h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="owner">مالک</SelectItem>
                      <SelectItem value="teacher">استاد</SelectItem>
                      <SelectItem value="viewer">فقط‌خواندن</SelectItem>
                    </SelectContent>
                  </Select>
                  {t.role !== 'owner' && (
                    <>
                      <Button size="sm" variant={permEditId === t.id ? 'default' : 'ghost'} className="h-8 gap-1 text-[11px] px-2" disabled={busy}
                        onClick={() => openPerms(t)}>
                        🔐 دسترسی‌ها
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" disabled={busy}
                        onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.removeTeacher, onOk: () => act('/api/organization', { action: 'remove_teacher', id: t.id }, 'استاد حذف شد') })}>
                        <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
              {permEditId === t.id && t.role !== 'owner' && (
                <CardContent className="px-3 pb-3 pt-0">
                  <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                    <p className="text-[11px] text-muted-foreground">
                      بخش خاموش‌شده در پنل وب و ربات برای این استاد پنهان/قفل می‌شود. برای اعمال، «ذخیره» را بزن.
                    </p>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5">
                      {TEACHER_PERM_DEFS.map((d) => {
                        const on = permDraft[d.key] !== false
                        return (
                          <button
                            key={d.key}
                            type="button"
                            onClick={() => setPermDraft({ ...permDraft, [d.key]: !on })}
                            className={cn(
                              'flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[12px] transition-colors text-right',
                              on
                                ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/60'
                                : 'border-muted bg-background text-muted-foreground opacity-70'
                            )}
                            title={d.desc}
                          >
                            <span>{on ? '✅' : '🛑'}</span>
                            <span className="truncate">{d.label.replace(/^[^\s]+\s/, '')}</span>
                          </button>
                        )
                      })}
                    </div>
                    <div className="flex gap-1.5 justify-end">
                      <Button size="sm" variant="outline" className="h-8 text-[11px]" onClick={() => setPermEditId(null)}>بی‌خیال</Button>
                      <Button size="sm" className="h-8 text-[11px]" disabled={busy} onClick={() => void savePerms(t.id)}>
                        ذخیرهٔ دسترسی‌ها
                      </Button>
                    </div>
                  </div>
                </CardContent>
              )}
            </Card>
          ))}
          <p className="text-xs text-muted-foreground px-1">
            نقش «استاد» فقط دادهٔ خودش را می‌بیند؛ «فقط‌خواندن» اجازهٔ تغییر ندارد؛ «مالک» مدیریت آموزشگاه را هم دارد.
            اساتید جدید از صفحهٔ ورود با نام و رمزشان وارد می‌شوند.
          </p>
        </TabsContent>

        {/* ——— لیست انتظار ——— */}
        <TabsContent value="waitlist" className="space-y-3">
          <Button size="sm" className="gap-1.5" onClick={() => setWaitDialog(true)}>
            <Plus className="w-4 h-4" /> افزودن به لیست
          </Button>
          {(waitlist.data?.entries || []).map((e) => (
            <Card key={e.id} className="rounded-xl">
              <CardContent className="p-3 flex flex-wrap items-center gap-2 text-sm">
                <CalendarClock className="w-4 h-4 text-amber-600" />
                <span className="font-bold">{e.name}</span>
                {e.phone && <a href={`tel:${e.phone}`} className="text-xs text-primary" dir="ltr">{faDigits(e.phone)}</a>}
                {e.level && <Badge variant="outline" className="text-[10px]">{e.level}</Badge>}
                <Badge variant={e.status === 'converted' ? 'default' : 'secondary'} className="text-[11px]">{e.statusLabel}</Badge>
                <Badge variant="outline" className="text-[10px]">{e.source === 'landing' ? 'صفحهٔ معرفی' : e.source === 'bot' ? 'ربات' : 'ثبت دستی'}</Badge>
                {e.trialAt && <span className="text-[11px] text-muted-foreground">آزمایشی: {new Date(e.trialAt).toLocaleDateString('fa-IR')}</span>}
                {e.note && <span className="text-xs text-muted-foreground truncate max-w-48">{e.note}</span>}
                <div className="flex gap-1 ms-auto">
                  <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={aiBusy}
                    onClick={() => draftReply(e.id, e.name)} title="پیش‌نویس هوشمند پیام پیگیری">
                    {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-violet-600" />} پیش‌نویس
                  </Button>
                  {e.status !== 'converted' && (
                    <>
                      <Select value={e.status} onValueChange={(status) => act('/api/waitlist', { action: 'update', id: e.id, status }, 'به‌روز شد')}>
                        <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="waitlist">در انتظار ظرفیت</SelectItem>
                          <SelectItem value="trial">کلاس آزمایشی</SelectItem>
                          <SelectItem value="contacted">تماس گرفته شد</SelectItem>
                          <SelectItem value="dropped">منصرف شد</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button size="sm" className="h-8 text-xs" disabled={busy}
                        onClick={() => act('/api/waitlist', { action: 'convert', id: e.id }, 'شاگرد ساخته شد')}>
                        <LogIn className="w-3.5 h-3.5" /> تبدیل به شاگرد
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => confirmAct({ ...CONFIRM_TEXTS.deleteExpense, title: 'حذف ردیف انتظار', body: 'این ردیف از لیست انتظار حذف می‌شود. مطمئنی؟', onOk: () => act('/api/waitlist', { action: 'delete', id: e.id }, 'حذف شد') })}>
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
          {waitlist.data?.entries.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-6">
              لیست خالی است — درخواست‌های فرم صفحهٔ معرفی (/landing) و ثبت‌نام ربات هم اینجا می‌آیند.
            </p>
          )}
        </TabsContent>

        {/* ——— یادآورها ——— */}
        <TabsContent value="todos" className="space-y-3">
          <Button size="sm" className="gap-1.5" onClick={() => setTodoDialog(true)}>
            <Plus className="w-4 h-4" /> یادآور جدید
          </Button>
          {(todos.data?.open || []).map((t) => (
            <Card key={t.id} className="rounded-xl">
              <CardContent className="p-3 flex flex-wrap items-center gap-2 text-sm">
                <button onClick={() => act('/api/todos', { action: 'toggle', id: t.id })} className="w-5 h-5 rounded border flex items-center justify-center hover:bg-accent shrink-0" aria-label="انجام شد" />
                <Badge variant={t.kind === 'pre_check' ? 'secondary' : t.kind === 'post_check' ? 'outline' : 'default'} className="text-[10px]">{t.kindLabel}</Badge>
                <span className="font-medium">{t.title}</span>
                {t.studentName && <span className="text-xs text-muted-foreground">— {t.studentName}</span>}
                {t.dueAt && <span className="text-[11px] text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{new Date(t.dueAt).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' })}</span>}
                <Button size="sm" variant="ghost" className="h-7 w-7 p-0 ms-auto" onClick={() => act('/api/todos', { action: 'delete', id: t.id })}>
                  <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                </Button>
              </CardContent>
            </Card>
          ))}
          {todos.data?.open.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-6">
              یادآوری نیست — چک‌لیست‌های قبل/بعد کلاس خودکار ساخته می‌شوند.
            </p>
          )}
        </TabsContent>

        {/* ——— گروه‌ها ——— */}
        <TabsContent value="groups" className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" onClick={() => setGroupDialog(true)}>
              <Plus className="w-4 h-4" /> گروه جدید
            </Button>
          </div>
          {(groups.data?.groups || []).map((g) => (
            <Card key={g.id} className="rounded-xl">
              <CardContent className="p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Building2 className="w-4 h-4 text-sky-600" />
                  <span className="font-bold">{g.name}</span>
                  {g.level && <Badge variant="outline" className="text-[10px]">{g.level}</Badge>}
                  <Badge variant="secondary" className="text-[11px]">{faDigits(g.memberCount)}/{faDigits(g.capacity)} نفر</Badge>
                  <div className="flex gap-1 ms-auto">
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setGroupSessionDialog({ groupId: g.id, name: g.name })}>
                      ثبت جلسهٔ گروهی
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteGroup, onOk: () => act('/api/groups', { action: 'delete', id: g.id }, 'گروه حذف شد') })}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {g.members.map((m) => (
                    <span key={m.id} className="inline-flex items-center gap-1 text-xs border rounded-full px-2 py-1">
                      {m.name}
                      <button className="text-rose-500 hover:text-rose-600" onClick={() => act('/api/groups', { action: 'remove_member', id: g.id, studentId: m.id })}>×</button>
                    </span>
                  ))}
                </div>
                <AddMember groupId={g.id} students={(groups.data?.students || []).filter((s) => !g.members.some((m) => m.id === s.id))} onAdd={(studentId) => act('/api/groups', { action: 'add_member', id: g.id, studentId }, 'عضو اضافه شد')} />
              </CardContent>
            </Card>
          ))}
          {groups.data?.groups.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-6">
              گروهی نیست — گروه بساز تا جلسهٔ گروهی یک‌جا برای همهٔ اعضا ثبت شود و صورت‌حساب جداگانه بخورد.
            </p>
          )}
        </TabsContent>

        {/* ——— ابزارها: کپی برنامه + تایمر ——— */}
        {/* forceMount: تایمر کلاس با عوض‌کردن تب ریست نشود (قبلاً صفر می‌شد) */}
        <TabsContent value="tools" forceMount>
          <ToolsTab
            students={(appData?.students || []).map((s) => ({ id: s.id, name: s.name }))}
            busy={busy}
            onCopySchedule={(payload) => act('/api/copy-schedule', { action: 'copy_schedule', ...payload }, 'برنامه کپی شد')}
          />
        </TabsContent>

        {/* ——— ممیزی ——— */}
        <TabsContent value="audit">
          <Card className="rounded-xl overflow-hidden">
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                    <th className="text-right font-medium p-3">چه کسی</th>
                    <th className="text-right font-medium p-3">عملیات</th>
                    <th className="text-right font-medium p-3">موجودیت</th>
                    <th className="text-right font-medium p-3">جزئیات</th>
                    <th className="text-center font-medium p-3">زمان</th>
                  </tr>
                </thead>
                <tbody>
                  {o.audit.map((a) => (
                    <tr key={a.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="p-3 font-medium">{a.actorName || '—'}</td>
                      <td className="p-3 text-xs">{a.action}</td>
                      <td className="p-3 text-xs text-muted-foreground">{a.entity}</td>
                      <td className="p-3 text-xs">{a.detail || '—'}</td>
                      <td className="p-3 text-center text-xs">{new Date(a.at).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                    </tr>
                  ))}
                  {o.audit.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground text-sm">رویدادی ثبت نشده است</td></tr>}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ——— دیالوگ‌ها ——— */}
      {teacherDialog && (
        <TeacherDialog busy={busy} onClose={() => setTeacherDialog(false)}
          onSubmit={(p) => act('/api/organization', { action: 'add_teacher', ...p }, 'استاد اضافه شد', () => setTeacherDialog(false))} />
      )}
      {waitDialog && (
        <WaitlistDialog busy={busy} onClose={() => setWaitDialog(false)}
          onSubmit={(p) => act('/api/waitlist', { action: 'add', ...p }, 'به لیست اضافه شد', () => setWaitDialog(false))} />
      )}
      {todoDialog && (
        <TodoDialog students={(appData?.students || []).map((s) => ({ id: s.id, name: s.name }))} busy={busy}
          onClose={() => setTodoDialog(false)}
          onSubmit={(p) => act('/api/todos', { action: 'add', ...p }, 'یادآور ساخته شد', () => setTodoDialog(false))} />
      )}
      {groupDialog && (
        <GroupDialog busy={busy} onClose={() => setGroupDialog(false)}
          onSubmit={(p) => act('/api/groups', { action: 'add', ...p }, 'گروه ساخته شد', () => setGroupDialog(false))} />
      )}
      {groupSessionDialog && (
        <GroupSessionDialog name={groupSessionDialog.name} busy={busy} onClose={() => setGroupSessionDialog(null)}
          onSubmit={(p) => act('/api/copy-schedule', { action: 'group_session', groupId: groupSessionDialog.groupId, ...p }, 'جلسهٔ گروهی ثبت شد', () => setGroupSessionDialog(null))} />
      )}
      {aiDraft && (
        <Dialog open onOpenChange={(v) => !v && setAiDraft(null)}>
          <DialogContent dir="rtl" className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-violet-600" /> پیش‌نویس هوشمند — پیام به {aiDraft.name}
              </DialogTitle>
              <DialogDescription>می‌توانی کپی کنی و از هر کانالی بفرستی؛ یا دوباره «پیش‌نویس» را بزنی تا نسخهٔ تازه بسازد.</DialogDescription>
            </DialogHeader>
            <div className="rounded-lg border bg-violet-50 dark:bg-violet-950/30 p-3 max-h-72 overflow-y-auto">
              <pre className="whitespace-pre-wrap text-sm leading-7 font-sans" dir="auto">{aiDraft.text}</pre>
            </div>
            <Button className="w-full gap-1.5" onClick={() => { navigator.clipboard.writeText(aiDraft.text); toast({ title: 'کپی شد' }) }}>
              <Copy className="w-4 h-4" /> کپی پیام
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function AddMember({ groupId, students, onAdd }: { groupId: string; students: { id: string; name: string }[]; onAdd: (id: string) => void }) {
  const [sid, setSid] = useState('')
  if (students.length === 0) return null
  return (
    <div className="flex gap-2 items-center">
      <Select value={sid} onValueChange={setSid}>
        <SelectTrigger className="w-44 h-8 text-xs"><SelectValue placeholder="افزودن عضو…" /></SelectTrigger>
        <SelectContent>
          {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!sid} onClick={() => { onAdd(sid); setSid('') }}>افزودن</Button>
    </div>
  )
}

/** ابزارهای فاز ۴: کپی برنامهٔ ترم قبل (۲۰) + تایمر کلاس (۶۸) */
function ToolsTab({ students, busy, onCopySchedule }: {
  students: { id: string; name: string }[]
  busy: boolean
  onCopySchedule: (p: Record<string, unknown>) => Promise<boolean>
}) {
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [weeks, setWeeks] = useState('1')

  // تایمر کلاس
  const [timerSec, setTimerSec] = useState(0)
  const [timerOn, setTimerOn] = useState(false)
  useEffect(() => {
    if (!timerOn) return
    const t = setInterval(() => setTimerSec((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [timerOn])
  const mm = String(Math.floor(timerSec / 60)).padStart(2, '0')
  const ss = String(timerSec % 60).padStart(2, '0')

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card className="rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">کپی برنامهٔ کلاس از بازهٔ قبل</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground leading-6">
            جلسات یک بازهٔ قبلی را برای هفته(های) بعد همان شاگرد کپی کن — برای شروع ترم جدید.
          </p>
          <div className="space-y-1.5">
            <Label>شاگرد</Label>
            <Select value={studentId} onValueChange={setStudentId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">از تاریخ</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">تا تاریخ</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">چند هفته بعد</Label>
              <Input value={weeks} onChange={(e) => setWeeks(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
          </div>
          <Button size="sm" disabled={busy || !studentId || !from || !to}
            onClick={() => onCopySchedule({ studentId, from: new Date(from).toISOString(), to: new Date(to).toISOString(), weeks: Number(weeks) || 1 })}>
            کپی برنامه
          </Button>
        </CardContent>
      </Card>

      <Card className="rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">تایمر کلاس</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="text-center py-6">
            <p className="text-5xl font-extrabold font-mono" dir="ltr">{faDigits(mm)}:{faDigits(ss)}</p>
            <p className="text-xs text-muted-foreground mt-2">مدت جلسهٔ در جریان</p>
          </div>
          <div className="flex justify-center gap-2">
            <Button size="sm" onClick={() => setTimerOn(!timerOn)}>{timerOn ? 'توقف' : 'شروع'}</Button>
            <Button size="sm" variant="outline" onClick={() => { setTimerOn(false); setTimerSec(0) }}>صفر</Button>
          </div>
          <p className="text-xs text-muted-foreground text-center leading-6">
            مدت را همین‌جا رصد کن و بعد در «ثبت کلاس» همان عدد دقیقه را ثبت کن.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

function TeacherDialog({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (p: Record<string, unknown>) => void }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('teacher')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">استاد جدید</DialogTitle>
          <DialogDescription>با همین نام و رمز از صفحهٔ ورود وارد می‌شود</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>نام</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً استاد مریم" autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label>رمز (حداقل ۴ نویسه)</Label>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>نقش</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="teacher">استاد</SelectItem>
                <SelectItem value="viewer">فقط‌خواندن</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button className="w-full gap-1.5" disabled={busy || !name || password.length < 4} onClick={() => onSubmit({ name, password, role })}>
            <UserPlus className="w-4 h-4" /> افزودن
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function WaitlistDialog({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (p: Record<string, unknown>) => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [level, setLevel] = useState('')
  const [note, setNote] = useState('')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">افزودن به لیست انتظار</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>نام</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>تماس</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <Label>سطح خواسته</Label>
              <Select value={level || 'none'} onValueChange={(v) => setLevel(v === 'none' ? '' : v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">—</SelectItem>
                  {['A1', 'A2', 'B1', 'B2', 'نامشخص'].map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>یادداشت</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختیاری" />
          </div>
          <Button className="w-full" disabled={busy || !name} onClick={() => onSubmit({ name, phone, level: level || null, note })}>افزودن</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function TodoDialog({ students, busy, onClose, onSubmit }: { students: { id: string; name: string }[]; busy: boolean; onClose: () => void; onSubmit: (p: Record<string, unknown>) => void }) {
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('todo')
  const [studentId, setStudentId] = useState('')
  const [due, setDue] = useState('')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">یادآور جدید</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>عنوان</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً تماس با والدین سارا" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>نوع</Label>
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todo">یادآور</SelectItem>
                  <SelectItem value="call">تماس</SelectItem>
                  <SelectItem value="meeting">جلسه با والدین</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>شاگرد (اختیاری)</Label>
              <Select value={studentId || 'none'} onValueChange={(v) => setStudentId(v === 'none' ? '' : v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">—</SelectItem>
                  {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>مهلت (اختیاری)</Label>
            <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} dir="ltr" />
          </div>
          <Button className="w-full" disabled={busy || !title}
            onClick={() => onSubmit({ title, kind, studentId: studentId || null, dueAt: due ? new Date(due).toISOString() : null })}>
            ساخت
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function GroupDialog({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (p: Record<string, unknown>) => void }) {
  const [name, setName] = useState('')
  const [level, setLevel] = useState('')
  const [capacity, setCapacity] = useState('6')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">گروه جدید</DialogTitle>
          <DialogDescription>اعضا را بعد از ساخت اضافه می‌کنی</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>نام گروه</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً گروه A2 عصرها" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>سطح</Label>
              <Input value={level} onChange={(e) => setLevel(e.target.value)} placeholder="A2" />
            </div>
            <div className="space-y-1.5">
              <Label>ظرفیت</Label>
              <Input value={capacity} onChange={(e) => setCapacity(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
          </div>
          <Button className="w-full" disabled={busy || !name} onClick={() => onSubmit({ name, level: level || null, capacity: Number(capacity) || 6 })}>ساخت</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function GroupSessionDialog({ name, busy, onClose, onSubmit }: { name: string; busy: boolean; onClose: () => void; onSubmit: (p: Record<string, unknown>) => void }) {
  const [date, setDate] = useState('')
  const [durationMin, setDurationMin] = useState('90')
  const [topics, setTopics] = useState('')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">جلسهٔ گروهی — {name}</DialogTitle>
          <DialogDescription>برای همهٔ اعضا یک جلسه ثبت می‌شود و هر کدام جداگانه صورت‌حساب می‌خورند</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>تاریخ و ساعت</Label>
            <Input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" />
            <p className="text-[11px] text-muted-foreground">میلادی انتخاب می‌شود و در همه‌جا شمسی نمایش داده می‌شود</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>مدت (دقیقه)</Label>
              <Input value={durationMin} onChange={(e) => setDurationMin(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
            <div className="space-y-1.5">
              <Label>موضوعات</Label>
              <Input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="مثلاً مکالمهٔ سفر" />
            </div>
          </div>
          <Button className="w-full" disabled={busy || !date} onClick={() => onSubmit({ date: new Date(date).toISOString(), durationMin: Number(durationMin), topics })}>
            ثبت برای همهٔ اعضا
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
