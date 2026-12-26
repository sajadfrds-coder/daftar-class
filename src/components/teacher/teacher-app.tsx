'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import {
  BarChart3,
  Bot,
  BookOpenCheck,
  Building2,
  ClipboardList,
  Cloud,
  FolderOpen,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogIn,
  MessageCircle,
  Moon,
  NotebookPen,
  Search,
  Settings as SettingsIcon,
  Sun,
  Users,
  Wallet,
  Zap,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { api, useAppData, useInvalidate } from '@/lib/client'
import { useToast } from '@/hooks/use-toast'
import { countNewSubmissions, readLastSeen, writeLastSeen } from '@/lib/new-submissions'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { AppData, TeacherDTO } from '@/lib/types'
import DashboardView from '@/components/teacher/dashboard'
// هر تب فقط وقتی باز شود دانلود می‌شود؛ گزارش‌ها (recharts) و ثبت کلاس (dnd-kit)
// دیگر در اولین بارگذاری دانلود نمی‌شوند — باز شدن برنامه سریع‌تر می‌شود.
// memo: تغییر stateهای همین فایل (جست‌وجو، نشانگر تحویل‌های جدید و…) دیگر
// رندر دوبارهٔ نمای فعالِ سنگین را نمی‌سازد.
import dynamic from 'next/dynamic'

const viewLoader = (
  <div className="flex items-center justify-center py-16">
    <div className="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
  </div>
)

const NewSession = memo(dynamic(() => import('@/components/teacher/new-session'), {
  ssr: false,
  loading: () => viewLoader,
}))
const StudentsView = memo(dynamic(() => import('@/components/teacher/students-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const TasksView = memo(dynamic(() => import('@/components/teacher/tasks-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
// دور ۸۰ — میز کارِ درایو: دفتر کل مبادلات + ارسال گروهی سند + مانیتورِ صفِ مقاوم
const DriveView = memo(dynamic(() => import('@/components/teacher/drive-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const ReportsView = memo(dynamic(() => import('@/components/teacher/reports-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const SettingsView = memo(dynamic(() => import('@/components/teacher/settings-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const AnalyticsView = memo(dynamic(() => import('@/components/teacher/analytics-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const ResourcesView = memo(dynamic(() => import('@/components/teacher/resources-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const FinanceView = memo(dynamic(() => import('@/components/teacher/finance-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const ExamsView = memo(dynamic(() => import('@/components/teacher/exams-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const AiView = memo(dynamic(() => import('@/components/teacher/ai-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
const AcademyView = memo(dynamic(() => import('@/components/teacher/academy-view'), {
  ssr: false,
  loading: () => viewLoader,
}))
// دور ۷۰: پیام‌رسانی فوق‌قوی — میز کار گفتگوها (ریپلای تو در تو + تیکت + رسید ✓✓)
const MessagesView = memo(dynamic(() => import('@/components/messages/chat-interface'), {
  ssr: false,
  loading: () => viewLoader,
}
))
// دور ۵۲: گفتگوی استاد↔شاگرد برای زنگِ اینباکسِ هدر (همان دیالوگِ تب شاگردها)
const ChatDialog = memo(dynamic(() => import('@/components/teacher/chat-dialog'), {
  ssr: false,
  loading: () => viewLoader,
}))

const Dashboard = memo(DashboardView)

export type TabId =
  | 'dashboard'
  | 'new-session'
  | 'students'
  | 'messages'
  | 'tasks'
  | 'drive'
  | 'finance'
  | 'exams'
  | 'ai'
  | 'analytics'
  | 'resources'
  | 'reports'
  | 'academy'
  | 'settings'

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }>; ownerOnly?: boolean; permKey?: string }[] = [
  { id: 'dashboard', label: 'داشبورد', icon: LayoutDashboard },
  { id: 'new-session', label: 'ثبت کلاس', icon: NotebookPen, permKey: 'sessions' },
  { id: 'students', label: 'شاگردها', icon: Users, permKey: 'students' },
  { id: 'messages', label: 'پیام‌ها', icon: MessageCircle, permKey: 'students' },
  { id: 'tasks', label: 'تکالیف', icon: ClipboardList, permKey: 'tasks' },
  { id: 'drive', label: 'درایو', icon: Cloud, permKey: 'students' },
  { id: 'finance', label: 'مالی', icon: Wallet, permKey: 'finance' },
  { id: 'exams', label: 'آزمون‌ها', icon: GraduationCap, permKey: 'exams' },
  { id: 'ai', label: 'دستیار AI', icon: Bot, permKey: 'ai' },
  { id: 'analytics', label: 'تحلیل', icon: BarChart3, permKey: 'reports' },
  { id: 'resources', label: 'منابع', icon: FolderOpen, permKey: 'resources' },
  { id: 'reports', label: 'گزارش‌ها', icon: BookOpenCheck, permKey: 'reports' },
  { id: 'academy', label: 'آموزشگاه', icon: Building2, ownerOnly: true, permKey: 'org' },
  { id: 'settings', label: 'تنظیمات', icon: SettingsIcon, permKey: 'settings' },
]

/** پاسخ GET /api/auth — وضعیت ورود در حالت چند-استاد */
interface AuthStatus {
  current: TeacherDTO | null
  teachers: TeacherDTO[]
  loginRequired: boolean
  /** دور ۲۲: هیچ استادی هنوز رمز ندارد → «راه‌اندازی اولیه» با کد یک‌بارمصرف فعال است */
  setupAvailable?: boolean
  /** دور ۵۲: ورود سریع بدون رمز (درخواست مالک) — نام استادِ هدف برای دکمهٔ ورود سریع */
  quickLogin?: { enabled: boolean; teacherName: string | null }
}

/**
 * درگاه ورود (حالت چند-استاد):
 * وقتی هیچ استادی «باز» نباشد، /api/data با ۴۰۱ جواب می‌دهد و به‌جای پنل
 * این کارت نشان داده می‌شود تا استاد با نام و رمزش وارد شود.
 */
function LoginGate({
  onLoggedIn,
  setupAvailable,
  quickLoginName,
}: {
  onLoggedIn: () => Promise<void> | void
  setupAvailable?: boolean
  quickLoginName?: string | null
}) {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // دور ۲۲: راه‌اندازی اولیه — تعیین رمز مالک با کد یک‌بارمصرف (وقتی هیچ استادی رمز ندارد)
  // اصلاح (درخواست مالک «از من رمز نخواه»): وقتی ورود سریع بدون رمز فعال است، صفحهٔ پیش‌فرض
  // درگاه هرگز فرمِ قفل‌کردن با رمز نیست — فرم راه‌اندازی فقط با کلیک صریح روی لینکِ پایین باز می‌شود.
  // (قبلاً setupAvailable پیش‌فرضِ صفحه بود و کاربرِ بدون رمز در فرمِ «کد راه‌اندازی» گیر می‌کرد.)
  const [setupMode, setSetupMode] = useState(Boolean(setupAvailable) && !quickLoginName)
  const [setupCode, setSetupCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newPassword2, setNewPassword2] = useState('')

  // ——— دور ۵۲: ورود سریع بدون رمز (درخواست مالک) ———
  const quickLogin = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ teacher: { name: string } }>('/api/auth', {
        body: { action: 'quick' },
      })
      toast({ title: `خوش آمدی، ${r.teacher?.name || 'استاد'}!` })
      await onLoggedIn()
    } catch (e) {
      // شکستِ ورود سریع → پرچمِ «خودکار وارد شدم» پاک می‌شود تا دفعهٔ بعدِ بازشدنِ صفحه
      // دوباره خودکار امتحان کند — قبلاً یک شکستِ گذرا (مثلاً ری‌استارت سرور) برای کل
      // نشستِ تب قفلِ ورود خودکار می‌گذاشت و کاربر در فرمِ رمز گیر می‌کرد.
      sessionStorage.removeItem('dkQuickAuto')
      const msg = e instanceof Error ? e.message : 'ورود سریع ناموفق بود'
      setError(msg)
      toast({ title: 'ورود سریع ناموفق بود', description: msg, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }, [busy, onLoggedIn])

  // ورود خودکار (دور ۵۲): بارِ اولِ هر نشست مرورگر، بدون رمز مستقیم وارد می‌شود.
  // بعد از «خروج» در همان تب دوباره خودکار وارد نمی‌شود (پرچمِ نشست)؛ تب تازه دوباره خودکار می‌آید.
  // گاردِ autoLoginTried: در هر mount حداکثر یک تلاش خودکار — جلوگیری از حلقهٔ بی‌پایان
  // هنگام تغییرِ identity در fail/busy (پس از شکست، فقط کلیکِ دستیِ کاربر دوباره امتحان می‌کند).
  const autoLoginTried = useRef(false)
  useEffect(() => {
    if (!quickLoginName || autoLoginTried.current) return
    if (sessionStorage.getItem('dkQuickAuto')) return
    autoLoginTried.current = true
    sessionStorage.setItem('dkQuickAuto', '1')
    // eslint-disable-next-line react-hooks/set-state-in-effect -- درخواست شبکهٔ ورود خودکار؛ state فقط پس از پاسخ تغییر می‌کند
    void quickLogin()
  }, [quickLoginName, quickLogin])

  const submitSetup = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !setupCode.trim() || newPassword.length < 4) return
    if (newPassword !== newPassword2) {
      setError('رمز و تکرارش یکی نیست')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ teacher: { name: string } }>('/api/auth', {
        body: { action: 'setup', code: setupCode.trim(), newPassword },
      })
      toast({ title: `رمز تعیین شد — خوش آمدی، ${r.teacher?.name || 'استاد'}!` })
      setSetupCode('')
      setNewPassword('')
      setNewPassword2('')
      await onLoggedIn()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'راه‌اندازی ناموفق بود'
      setError(msg)
      toast({ title: 'راه‌اندازی اولیه ناموفق بود', description: msg, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !name.trim() || !password) return
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ teacher: { name: string } }>('/api/auth', {
        body: { action: 'login', name: name.trim(), password },
      })
      toast({ title: `خوش آمدی، ${r.teacher?.name || name.trim()}!` })
      setPassword('')
      await onLoggedIn()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'ورود ناموفق بود'
      setError(msg)
      toast({ title: 'ورود ناموفق بود', description: msg, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <Card className="w-full max-w-sm rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <LogIn className="w-4 h-4 text-primary" />
            ورود استاد
          </CardTitle>
        </CardHeader>
        <CardContent>
          {setupMode ? (
            <form onSubmit={submitSetup} className="space-y-4">
              <div className="rounded-lg bg-primary/5 border border-primary/20 p-3 text-xs leading-6 text-muted-foreground">
                هنوز برای حساب اصلی رمزی تعیین نشده. کد راه‌اندازی اولیه در لاگ سرور چاپ شده است؛
                آن را از مدیر سرور (خودتان) بگیرید و با آن رمز حساب را قفل کنید.
              </div>
              <div className="space-y-2">
                <Label htmlFor="setup-code">کد راه‌اندازی</Label>
                <Input
                  id="setup-code"
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                  placeholder="مثلاً: 9f2c4e…"
                  dir="ltr"
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="setup-password">رمز جدید</Label>
                <Input
                  id="setup-password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="setup-password2">تکرار رمز جدید</Label>
                <Input
                  id="setup-password2"
                  type="password"
                  value={newPassword2}
                  onChange={(e) => setNewPassword2(e.target.value)}
                />
              </div>
              {error && <p className="text-sm text-destructive leading-6">{error}</p>}
              <Button type="submit" disabled={busy || !setupCode.trim() || newPassword.length < 4} className="w-full gap-1.5">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                قفل‌کردن حساب با این رمز
              </Button>
              {setupAvailable && (
                <button type="button" onClick={() => setSetupMode(false)} className="w-full text-xs text-muted-foreground hover:text-foreground">
                  ورود با نام و رمز (حساب رمزدار)
                </button>
              )}
            </form>
          ) : (
          <form onSubmit={submit} className="space-y-4">
            {quickLoginName ? (
              <div className="space-y-2">
                <Button type="button" id="quick-login-btn" onClick={quickLogin} disabled={busy} className="w-full gap-1.5">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                  ورود سریع بدون رمز ({quickLoginName})
                </Button>
                <p className="text-[11px] text-muted-foreground text-center leading-4">
                  همان‌طور که خواستی رمز برداشته شد — سایت باز می‌شود و خودش وارد پنل می‌شود. خاموش‌کردنش: تنظیمات ← کارت ورود سریع.
                </p>
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground pt-1">
                  <div className="h-px flex-1 bg-border" />
                  یا ورود با نام و رمز
                  <div className="h-px flex-1 bg-border" />
                </div>
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="login-name">نام استاد</Label>
              <Input
                id="login-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثلاً: استاد سمیرا"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="login-password">رمز</Label>
              <Input
                id="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error && <p className="text-sm text-destructive leading-6">{error}</p>}
            <Button type="submit" disabled={busy || !name.trim() || !password} className="w-full gap-1.5">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
              ورود
            </Button>
            {setupAvailable && (
              <button type="button" onClick={() => setSetupMode(true)} className="w-full text-xs text-muted-foreground hover:text-foreground">
                راه‌اندازی اولیه (کد راه‌اندازی دارم)
              </button>
            )}
          </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

const LoginGateMemo = memo(LoginGate)

/** ——— دور ۵۲: زنگِ گفتگو در هدر ———————————————————————————
 * اینباکس چت (دور ۴۵) یک‌جا: آخرین پیامِ هر شاگرد + شمارندهٔ نخوانده.
 * کلیک روی هر ردیف، همان دیالوگِ گفتگو را باز می‌کند؛ رسید خواندن خودکار ثبت می‌شود. */
interface ChatInboxItem {
  studentId: string
  name: string
  level: string | null
  lastSender: string
  lastBody: string
  lastKind: string
  lastAt: string
  unread: number
}

function ChatInboxBell() {
  const [open, setOpen] = useState(false)
  const [chatTarget, setChatTarget] = useState<{ id: string; name: string } | null>(null)
  const q = useQuery<{ inbox: ChatInboxItem[] }>({
    queryKey: ['chat-inbox'],
    refetchInterval: 20_000,
    queryFn: async () => {
      const r = await fetch('/api/chat', { cache: 'no-store' })
      if (!r.ok) throw new Error('خطا در دریافت گفتگوها')
      return (await r.json()) as { inbox: ChatInboxItem[] }
    },
    retry: 1,
  })
  const inbox = q.data?.inbox || []
  const unread = inbox.reduce((n, i) => n + (i.unread || 0), 0)

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="glass-chip relative w-10 h-10 rounded-lg flex items-center justify-center text-muted-foreground"
        aria-label={unread > 0 ? `${faDigits(unread)} پیام خوانده‌نشده` : 'گفتگوهای شاگردها'}
        title="گفتگوهای شاگردها — پیام‌های تلگرام و وب یک‌جا"
      >
        <MessageCircle className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center">
            {faDigits(Math.min(unread, 99))}
          </span>
        )}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="top-24 translate-y-0 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-primary" />
              گفتگوهای شاگردها
              {unread > 0 && (
                <Badge className="bg-rose-500 text-white font-normal">{faDigits(unread)} جدید</Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              پیام‌های تلگرام و وبِ هر شاگرد در یک رشته‌اند؛ کلیک روی هر شاگرد گفتگو را باز می‌کند.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] overflow-y-auto divide-y rounded-lg border">
            {inbox.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-8 leading-6">
                هنوز گفتگویی نیست — از تب «شاگردها» یا ربات تلگرام شروع می‌شود.
              </p>
            )}
            {inbox.map((i) => (
              <button
                key={i.studentId}
                type="button"
                onClick={() => {
                  setOpen(false)
                  setChatTarget({ id: i.studentId, name: i.name })
                }}
                className="w-full text-right px-3 py-2.5 hover:bg-accent hover:text-accent-foreground transition-colors space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium truncate">{i.name}</span>
                  {i.unread > 0 && (
                    <Badge className="bg-rose-500 text-white font-normal shrink-0">{faDigits(i.unread)} جدید</Badge>
                  )}
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    {(() => {
                      try {
                        return new Date(i.lastAt).toLocaleString('fa-IR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
                      } catch { return '' }
                    })()}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground truncate leading-5">
                  {i.lastSender === 'teacher' ? 'تو: ' : ''}
                  {i.lastKind === 'media' ? '📎 رسانه' : i.lastBody}
                </p>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <ChatDialog student={chatTarget} onClose={() => setChatTarget(null)} />
    </>
  )
}

/** یک نتیجهٔ جست‌وجوی سراسری */
interface SearchHit {
  id: string
  title: string
  subtitle: string | null
  /** زمینهٔ نتیجه: کدام فیلد و چه متنی پیدا شد */
  context: string | null
  tab: TabId
}

/** بریدهٔ کوتاهی از متنِ پیدا شده تا استاد ببیند کجا مطابقت بوده */
function excerpt(text: string, q: string): string {
  const idx = text.toLowerCase().indexOf(q)
  if (idx < 0) return text.length > 44 ? `${text.slice(0, 44)}…` : text
  const start = Math.max(0, idx - 14)
  const end = Math.min(text.length, idx + q.length + 26)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** حداکثر ۸ نتیجه از هر دسته */
const SEARCH_GROUP_LIMIT = 8

function SearchResultGroup({
  title,
  hits,
  onPick,
}: {
  title: string
  hits: SearchHit[]
  onPick: (tab: TabId) => void
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground px-2.5">
        {title} <span className="opacity-70">({faDigits(hits.length)})</span>
      </p>
      {hits.map((h) => (
        <button
          key={h.id}
          type="button"
          onClick={() => onPick(h.tab)}
          className="w-full text-right rounded-lg px-2.5 py-2 hover:bg-accent hover:text-accent-foreground transition-colors flex items-center gap-2"
        >
          <span className="text-sm font-medium truncate max-w-40 shrink-0">{h.title}</span>
          {h.subtitle && <span className="text-xs text-muted-foreground truncate">{h.subtitle}</span>}
          {h.context && (
            <Badge
              variant="secondary"
              className="font-normal text-[11px] max-w-52 truncate ml-auto shrink-0"
              title={h.context}
            >
              {h.context}
            </Badge>
          )}
        </button>
      ))}
    </div>
  )
}

/**
 * جست‌وجوی سراسری (Ctrl+K):
 * روی دادهٔ بارگذاری‌شدهٔ برنامه، بین شاگردها، تکالیف و جلسات جست‌وجو می‌کند.
 * کلیک روی هر نتیجه، پنجره را می‌بندد و به تب مربوط می‌رود.
 */
function GlobalSearch({
  open,
  onOpenChange,
  data,
  onNavigate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: AppData | null
  onNavigate: (tab: TabId) => void
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const groups = useMemo(() => {
    const empty = { students: [] as SearchHit[], tasks: [] as SearchHit[], sessions: [] as SearchHit[] }
    if (!q || !data) return empty

    // اولین فیلدی که جواب داد، به‌عنوان زمینهٔ نتیجه (برچسب + بریدهٔ متن) برمی‌گردد
    const pick = (fields: { label: string; value: string | null }[]): string | null => {
      for (const f of fields) {
        if (f.value && f.value.toLowerCase().includes(q)) {
          return `${f.label}: ${excerpt(f.value, q)}`
        }
      }
      return null
    }

    const students: SearchHit[] = []
    for (const s of data.students) {
      if (students.length >= SEARCH_GROUP_LIMIT) break
      const context = pick([
        { label: 'نام', value: s.name },
        { label: 'ایمیل', value: s.email },
        { label: 'سطح', value: s.level },
        { label: 'یادداشت', value: s.notes },
      ])
      if (context) students.push({ id: s.id, title: s.name, subtitle: s.level, context, tab: 'students' })
    }

    const tasks: SearchHit[] = []
    for (const t of data.tasks) {
      if (tasks.length >= SEARCH_GROUP_LIMIT) break
      const itemsText = t.items.length ? t.items.map((i) => i.text).join('، ') : null
      const context = pick([
        { label: 'عنوان', value: t.title },
        { label: 'آیتم‌ها', value: itemsText },
        { label: 'یادداشت تحویل', value: t.submission?.note ?? null },
        { label: 'بازخورد', value: t.submission?.feedback ?? null },
      ])
      if (context) tasks.push({ id: t.id, title: t.title, subtitle: t.studentName, context, tab: 'tasks' })
    }

    const sessions: SearchHit[] = []
    for (const s of data.sessions) {
      if (sessions.length >= SEARCH_GROUP_LIMIT) break
      const context = pick([
        { label: 'موضوعات', value: s.topics },
        { label: 'یادداشت', value: s.notes },
      ])
      if (context) {
        sessions.push({
          id: s.id,
          title: s.topics,
          subtitle: `${s.studentName} — ${formatJalali(s.date)}`,
          context,
          tab: 'students',
        })
      }
    }

    return { students, tasks, sessions }
  }, [q, data])

  const total = groups.students.length + groups.tasks.length + groups.sessions.length

  const pickResult = (tab: TabId) => {
    onOpenChange(false)
    onNavigate(tab)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="top-24 translate-y-0 sm:max-w-xl gap-3">
        <DialogHeader>
          <DialogTitle className="text-base">جست‌وجوی سراسری</DialogTitle>
          <DialogDescription>در شاگردها، تکالیف و جلسات — با Ctrl+K باز می‌شود</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="جست‌وجو…"
        />
        <div className="max-h-80 overflow-y-auto space-y-3">
          {!q && (
            <p className="text-sm text-muted-foreground text-center py-6">
              نام شاگرد، عنوان تکلیف یا موضوع جلسه را بنویس…
            </p>
          )}
          {q && total === 0 && (
            <p className="text-sm text-muted-foreground text-center py-6">نتیجه‌ای پیدا نشد</p>
          )}
          {groups.students.length > 0 && (
            <SearchResultGroup title="شاگردها" hits={groups.students} onPick={pickResult} />
          )}
          {groups.tasks.length > 0 && (
            <SearchResultGroup title="تکالیف" hits={groups.tasks} onPick={pickResult} />
          )}
          {groups.sessions.length > 0 && (
            <SearchResultGroup title="جلسات" hits={groups.sessions} onPick={pickResult} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const GlobalSearchMemo = memo(GlobalSearch)

export default function TeacherApp() {
  const [tab, setTab] = useState<TabId>('dashboard')
  const [lastSeen, setLastSeen] = useState(() => readLastSeen())
  const [searchOpen, setSearchOpen] = useState(false)
  const { data, error: dataError } = useAppData()
  const { theme, setTheme } = useTheme()
  const invalidate = useInvalidate()

  // وضعیت ورود چند-استادی: GET /api/auth می‌گوید استادی باز است یا باید ورود زده شود.
  // (queryFn خودِ data با ۴۰۱ خطا می‌دهد؛ این کوئری جدا همان را قابل‌تشخیص می‌کند.)
  const auth = useQuery<AuthStatus>({
    queryKey: ['auth-status'],
    queryFn: async () => {
      const r = await fetch('/api/auth')
      if (!r.ok) throw new Error('خطا در بررسی وضعیت ورود')
      return (await r.json()) as AuthStatus
    },
    retry: 2,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })
  // refetch در react-query پایدار است — همین را در deps اثرها می‌گذاریم
  const refetchAuth = auth.refetch

  // اگر دیتا خطا داد (مثلاً بعد از «خروج» در تنظیمات یا منقضی‌شدن نشست)،
  // وضعیت ورود دوباره پرسیده می‌شود تا درگاه ورود بیاید.
  useEffect(() => {
    if (dataError) refetchAuth()
  }, [dataError, refetchAuth])

  // میان‌بر جست‌وجوی سراسری: Ctrl+K (در مک ⌘K)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // تحویلهایی که از آخرین بازدید استاد از تب تکالیف تازه رسیده‌اند
  const newCount = useMemo(
    () => (data ? countNewSubmissions(data.tasks, lastSeen) : 0),
    [data, lastSeen]
  )

  const openTab = useCallback((id: TabId) => {
    setTab(id)
    // باز کردن تب تکالیف یعنی «دیدمش» — شمارندهٔ جدیدها از این لحظه ریست می‌شود
    if (id === 'tasks') {
      const now = Date.now()
      writeLastSeen(now)
      setLastSeen(now)
    }
  }, [])

  const teacherName = data?.settings.teacherName || 'استاد'

  // تب آموزشگاه فقط برای مالک — فاز ۰؛ تب‌ها با دسترسی‌های تفصیلی استاد فیلتر می‌شوند — نسخهٔ ۱۴
  const isOwner = auth.data?.current?.role === 'owner' || (auth.data?.current && !auth.data.current.hasPassword)
  const myPerms = auth.data?.current?.permissions || null
  const visibleTabs = useMemo(
    () =>
      TABS.filter(
        (t) => (!t.ownerOnly || isOwner) && (!t.permKey || !myPerms || myPerms[t.permKey] !== false)
      ),
    [isOwner, myPerms]
  )

  // بعد از ورود، داده‌ها و وضعیت ورود از نو خوانده می‌شوند تا پنل بالا بیاید؛
  // اگر invalidate خطا خورد باز هم وضعیت ورود چک می‌شود تا درگاه گیر نکند
  const handleLoggedIn = useCallback(async () => {
    await invalidate().catch(() => {})
    await refetchAuth()
  }, [invalidate, refetchAuth])

  // درگاه ورود: فقط وقتی هیچ استادی باز نباشد (وگرنه برنامه عادی است)
  if (auth.data?.loginRequired) {
    return (
      <LoginGateMemo
        onLoggedIn={handleLoggedIn}
        setupAvailable={Boolean(auth.data?.setupAvailable)}
        quickLoginName={auth.data?.quickLogin?.enabled ? auth.data.quickLogin.teacherName : null}
      />
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="glass-strong sticky top-0 z-40 border-b">
        <div className="mx-auto max-w-6xl px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="brand-glow w-10 h-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-lg leading-tight truncate">دفتر کلاس</h1>
              <p className="text-xs text-muted-foreground truncate">کلاس‌های زبان اسپانیایی — {teacherName}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <ChatInboxBell />
            <button
              onClick={() => setSearchOpen(true)}
              className="glass-chip w-10 h-10 rounded-lg flex items-center justify-center text-muted-foreground"
              aria-label="جست‌وجوی سراسری"
              title="جست‌وجوی سراسری (Ctrl+K)"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="glass-chip w-10 h-10 rounded-lg flex items-center justify-center text-muted-foreground"
              aria-label="تغییر حالت روشن و تاریک"
            >
              <Sun className="w-4 h-4 dark:hidden" />
              <Moon className="w-4 h-4 hidden dark:block" />
            </button>
          </div>
        </div>

        <nav className="mx-auto max-w-6xl px-4 pb-3 -mt-2" aria-label="بخش‌های اصلی">
          <div className="glass-tabs flex gap-1 overflow-x-auto scrollbar-none rounded-xl p-1" role="tablist">
            {visibleTabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => openTab(t.id)}
                className={cn(
                  'nav-pill relative flex items-center gap-1.5 px-3.5 h-9 rounded-lg text-sm font-medium whitespace-nowrap shrink-0',
                  tab === t.id
                    ? 'nav-pill-active bg-primary text-primary-foreground'
                    : 'nav-pill-idle text-muted-foreground hover:text-accent-foreground'
                )}
              >
                <t.icon className="w-4 h-4" />
                {t.label}
                {t.id === 'tasks' && newCount > 0 && (
                  <span
                    title={`${faDigits(newCount)} تحویل جدید از آخرین بازدید`}
                    className="min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center"
                  >
                    {faDigits(newCount)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">
        {tab === 'dashboard' && <Dashboard onNavigate={openTab} />}
        {tab === 'new-session' && <NewSession />}
        {tab === 'students' && <StudentsView />}
        {tab === 'messages' && <MessagesView />}
        {tab === 'tasks' && <TasksView />}
        {tab === 'drive' && <DriveView />}
        {tab === 'finance' && <FinanceView />}
        {tab === 'exams' && <ExamsView />}
        {tab === 'ai' && <AiView />}
        {tab === 'analytics' && <AnalyticsView />}
        {tab === 'resources' && <ResourcesView />}
        {tab === 'reports' && <ReportsView />}
        {tab === 'academy' && <AcademyView />}
        {tab === 'settings' && <SettingsView />}
      </main>

      <footer className="mt-auto glass-strong border-t bg-transparent">
        <div className="mx-auto max-w-6xl px-4 py-4 text-center text-xs text-muted-foreground">
          دفتر کلاس — ثبت جلسه، ارسال چک‌لیست تکلیف و پیگیری پیشرفت شاگردها
          <span className="mx-2">·</span>
          <a href="/landing" target="_blank" rel="noreferrer" className="text-primary hover:underline">صفحهٔ معرفی تجاری ↗</a>
        </div>
      </footer>

      <GlobalSearchMemo open={searchOpen} onOpenChange={setSearchOpen} data={data ?? null} onNavigate={openTab} />
    </div>
  )
}
