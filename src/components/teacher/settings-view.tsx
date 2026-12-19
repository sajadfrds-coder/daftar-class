'use client'

import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  CloudUpload,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  Globe,
  HardDriveDownload,
  Hash,
  Link2,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Megaphone,
  Plug,
  PlugZap,
  RefreshCcw,
  RefreshCw,
  Save,
  Send,
  Trash2,
  Unplug,
  UserPlus,
  UserRound,
  UsersRound,
  XCircle,
  Zap,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
// نسخهٔ ۳۲ — کارت تیکت‌ها (ماتریس فوریت/اهمیت/موضوع)
import { TicketsCard } from '@/components/teacher/tickets-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { clearStudentTokensCache, useAppData, useInvalidate, api } from '@/lib/client'
import { useToast } from '@/hooks/use-toast'
import { faDigits, formatJalali } from '@/lib/jalali'
import { isInternalUrl, isValidHttpUrl } from '@/lib/url'
import type { TeacherDTO } from '@/lib/types'
import { BotToolsCard } from './bot-tools-card'

export default function SettingsView() {
  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <PublicLinkCard />
      <TeacherNameCard />
      <QuickLoginCard />
      <TeachersCard />
      <EmailCard />
      <TelegramCard />
      <BotToolsCard />
      <TicketsCard />
      <PushCard />
      <DriveCard />
      <StudentDrivesCard />
      <ExportCard />
      <SystemStatusCard />
      <SyncStatusCard />
      <DangerCard />
    </div>
  )
}

/**
 * کارت «آدرس عمومی برنامه»:
 * همهٔ لینک‌هایی که برای شاگردها می‌روند از این آدرس ساخته می‌شوند.
 * اگر برنامه از پنل پلتفرم (آدرس داخلی سرور) باز شده باشد، بدون این تنظیم
 * لینک‌ها روی گوشی شاگرد باز نمی‌شوند.
 */
function PublicLinkCard() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [synced, setSynced] = useState<string | null>(null)

  // مقدار خام تنظیم از سرور (نه مقدار مؤثر) تا فرم دقیقاً همان چیزی را نشان دهد که استاد ذخیره کرده
  const serverValue = data ? (data.settings.publicBaseUrlRaw ?? data.settings.publicBaseUrl ?? '') : null
  if (serverValue !== null && serverValue !== synced) {
    setSynced(serverValue)
    setUrl(serverValue)
  }

  const trimmed = url.trim()
  const valid = !trimmed || (isValidHttpUrl(trimmed) && !isInternalUrl(trimmed))
  const effective = data?.settings.publicBaseUrl ?? null

  const save = async () => {
    if (!valid) {
      toast({
        title: 'این آدرس معتبر نیست',
        description: 'آدرس باید با https شروع شود و روی اینترنت عمومی باز شود (آدرس داخلی سرور نباشد).',
        variant: 'destructive',
      })
      return
    }
    setSaving(true)
    try {
      await api('/api/settings', { body: { publicBaseUrl: trimmed } })
      await invalidate()
      toast({
        title: 'ذخیره شد',
        description: trimmed
          ? 'لینک‌های شاگردها از این آدرس ساخته می‌شوند.'
          : 'لینک‌ها از همان آدرسی ساخته می‌شوند که برنامه از آن باز شده (حالت خودکار).',
      })
    } catch (e) {
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  // تست واقعی از مرورگرِ خود استاد: اگر از اینترنت او باز شود، از شبکهٔ شاگرد هم قابل دسترس است
  const test = async () => {
    const target = (trimmed || effective || window.location.origin).replace(/\/+$/, '')
    if (!isValidHttpUrl(target) || isInternalUrl(target)) {
      toast({
        title: 'آدرس معتبر نیست',
        description: 'اول یک آدرس عمومی معتبر وارد کن، بعد تست بزن.',
        variant: 'destructive',
      })
      return
    }
    setTesting(true)
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 12000)
      await fetch(`${target}/`, { mode: 'no-cors', signal: ctrl.signal })
      clearTimeout(timer)
      toast({
        title: 'آدرس در دسترس است',
        description: 'از اینترنت شما باز می‌شود — یعنی روی گوشی شاگرد هم باز می‌شود.',
      })
    } catch {
      toast({
        title: 'این آدرس باز نمی‌شود',
        description:
          'از اینترنت شما در دسترس نیست، پس شاگرد هم نمی‌تواند بازش کند. اگر فیلترشکن/VPN روشنه، خاموشش کن و دوباره تست بزن — یا آدرس درست را از پشتیبانی بگیر.',
        variant: 'destructive',
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Link2 className="w-4 h-4 text-primary" />
            آدرس عمومی برنامه (لینک شاگردها)
          </CardTitle>
          {isLoading ? null : valid ? (
            effective ? (
              <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100">
                <Globe className="w-3 h-3 ml-1" />
                عمومی
              </Badge>
            ) : (
              <Badge variant="secondary">خودکار — آدرس جاری</Badge>
            )
          ) : (
            <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 hover:bg-amber-100">
              <AlertTriangle className="w-3 h-3 ml-1" />
              نامعتبر
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground leading-7">
          لینک‌هایی که برای شاگردهات می‌فرستی (ایمیل یا کپی) از همین آدرس ساخته می‌شوند؛ پس باید روی گوشی شاگرد
          باز شود. دکمه «تست» از اینترنت خودت بررسی‌اش می‌کند — اگر فیلترشکن روشنه، خاموش کن تا تست واقعی باشد.
        </p>
        <div className="space-y-2">
          <Label htmlFor="public-url">آدرس عمومی</Label>
          <div className="flex gap-2">
            <Input
              id="public-url"
              dir="ltr"
              className="text-left text-xs"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
            />
          </div>
          {!valid && (
            <p className="text-xs text-destructive">
              این آدرس روی اینترنت عمومی باز نمی‌شود (داخلی یا خراب است) — آدرس عمومی معتبر بگذار.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={saving} variant="outline" className="gap-1.5">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            ذخیره
          </Button>
          <Button onClick={test} disabled={testing} className="gap-1.5">
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
            تست آدرس
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** ——— دور ۵۲: کارت ورود سریع بدون رمز ———
 * درخواستِ صریحِ مالک: سایت باز می‌شود و بدون نام/رمز مستقیم وارد پنل می‌شود.
 * خاموش‌کردنش همین‌جاست — بعد از خاموشی، ورود فقط با نام و رمز است. */
function QuickLoginCard() {
  const { toast } = useToast()
  const [on, setOn] = useState(true)

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((j: { quickLoginOn?: boolean }) => { if (j.quickLoginOn !== undefined) setOn(j.quickLoginOn) })
      .catch(() => {})
  }, [])

  const toggle = async (v: boolean) => {
    setOn(v)
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quickLoginOn: v }),
      })
      if (!res.ok) throw new Error()
      toast({
        title: v ? 'ورود سریع روشن شد' : 'ورود سریع خاموش شد',
        description: v
          ? 'باز کردن سایت مستقیم پنل استاد را بالا می‌آورد — بدون نام و رمز.'
          : 'از این به بعد ورود فقط با نام و رمز است.',
      })
    } catch {
      setOn(!v)
      toast({ title: 'ذخیره نشد', variant: 'destructive' })
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Zap className="w-4 h-4 text-primary" />
          ورود سریع بدون رمز
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">ورود خودکار به پنل</p>
            <p className="text-xs text-muted-foreground mt-0.5 leading-5">
              روشن: سایت که باز شود، بدون نام کاربری و رمز مستقیم پنل استاد بالا می‌آید.
              خاموش: صفحهٔ ورود با نام و رمز می‌آید.
            </p>
          </div>
          <Switch checked={on} onCheckedChange={toggle} />
        </div>
        {on && (
          <p className="text-[11px] text-muted-foreground leading-5 rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2">
            یادت باشد: هر کسی که آدرس سایت را داشته باشد هم مثل تو وارد پنل می‌شود.
            شاگردها با لینک خودشان (؟s=…) وارد صفحه‌شان می‌شوند و این پنل را نمی‌بینند؛
            اگر خواستی دوباره رمز بخواهی، همین سوییچ را خاموش کن.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** کارت «نام شما» */
function TeacherNameCard() {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [syncedName, setSyncedName] = useState<string | null>(null)

  // همگام‌سازی با مقدار سرور (الگوی رسمی React برای تنظیم state بر اساس props)
  const serverName = data?.settings.teacherName ?? null
  if (serverName !== null && serverName !== syncedName) {
    setSyncedName(serverName)
    setName(serverName)
  }

  const save = async () => {
    setSaving(true)
    try {
      await api('/api/settings', { body: { teacherName: name.trim() } })
      await invalidate()
      toast({ title: 'ذخیره شد' })
    } catch (e) {
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">نام شما</CardTitle>
      </CardHeader>
      <CardContent className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً: استاد سمیرا" />
        <Button onClick={save} disabled={saving} className="gap-1.5 shrink-0">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          ذخیره
        </Button>
      </CardContent>
    </Card>
  )
}

function EmailCard() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [host, setHost] = useState('smtp.gmail.com')
  const [port, setPort] = useState('465')
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [prefilled, setPrefilled] = useState(false)

  const configured = data?.settings.smtpConfigured

  // مرحلهٔ ۵ ممیزی (P0): فرم باید از تنظیماتِ ذخیره‌شده پیش‌پر شود — تا حالا
  // بازکردنِ فرم و زدنِ «ذخیره» بدونِ دست‌کاری، smtpUser خالی را روی تنظیماتِ
  // سالم می‌نوشت و smtpConfigured=false با toastِ موفقیت → ایمیل بی‌صدا می‌مُرد.
  // رمز از پاسخ API هرگز برنمی‌گردد (عمداً) — فیلدش خالی می‌ماند و فقط در صورتِ
  // نوشتنِ رمزِ تازه جایگزین می‌شود.
  useEffect(() => {
    if (prefilled || isLoading || !data?.settings) return
    // دور ۳۳ — اعمال state خارج از چرخهٔ سینکِ رندر (react-hooks/set-state-in-effect)
    queueMicrotask(() => {
      setPrefilled(true)
      setUser(data.settings.smtpUser || '')
      setHost(data.settings.smtpHost || 'smtp.gmail.com')
      setPort(String(data.settings.smtpPort || 465))
    })
  }, [prefilled, isLoading, data])

  const save = async (test = false) => {
    if (!user.trim()) {
      // گاردِ فرمِ خالی — دیگر اجازه نمی‌دهد تنظیمِ سالم با مقدارِ خالی پاک شود
      toast({ title: 'ایمیل جیمیل را بنویس', description: 'ذخیرهٔ فرمِ خالی، ارسالِ خودکارِ ایمیل را بی‌صدا از کار می‌انداخت.', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      await api('/api/settings', {
        body: { smtp: { host, port: parseInt(port, 10) || 465, user, pass, from: user } },
      })
      await invalidate()
      if (test) {
        setTesting(true)
        // تست اتصال جدا از ذخیره: اگر تست شکست بخورد، ذخیرهٔ موفق با پیام خطای «ذخیره» اشتباه گزارش نمی‌شود
        try {
          const r = await api<{ ok: boolean; error?: string }>('/api/settings/test-smtp', {
            body: { host, port: parseInt(port, 10) || 465, user, pass, from: user },
          })
          if (r.ok) toast({ title: 'اتصال جیمیل برقرار است', description: 'تکالیف از این به بعد خودکار ایمیل می‌شوند.' })
          else toast({ title: 'اتصال ناموفق', description: r.error, variant: 'destructive' })
        } catch (e) {
          toast({ title: 'تست اتصال ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
        } finally {
          setTesting(false)
        }
      } else {
        toast({ title: 'تنظیمات ایمیل ذخیره شد' })
      }
    } catch (e) {
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Mail className="w-4 h-4 text-primary" />
            ارسال خودکار ایمیل (جیمیل)
          </CardTitle>
          {isLoading ? null : configured ? (
            <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100">
              <CheckCircle2 className="w-3 h-3 ml-1" />
              فعال — {data?.settings.smtpFrom}
            </Badge>
          ) : (
            <Badge variant="secondary">غیرفعال — ارسال یک‌کلیکی</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground leading-7">
          تا وقتی این بخش را تنظیم نکنی، دکمه «ارسال» فقط پنجره Gmail را با متن آماده باز می‌کند.
          اگر بخواهی تکالیف <b>خودکار</b> ارسال شوند، یک «رمز برنامه» (App Password) از جیمیلت بساز و اینجا بگذار.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="smtp-user">ایمیل جیمیل شما</Label>
            <Input
              id="smtp-user"
              type="email"
              dir="ltr"
              className="text-left"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="you@gmail.com"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="smtp-pass">رمز برنامه (App Password)</Label>
            <Input
              id="smtp-pass"
              type="password"
              dir="ltr"
              className="text-left"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              placeholder="۱۶ حرف، مثل: abcd efgh ijkl mnop"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="smtp-host">سرور</Label>
            <Input id="smtp-host" dir="ltr" className="text-left" value={host} onChange={(e) => setHost(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="smtp-port">پورت</Label>
            <Input id="smtp-port" type="number" dir="ltr" className="text-left num" value={port} onChange={(e) => setPort(e.target.value)} />
          </div>
        </div>

        <details className="text-sm rounded-lg bg-muted/60 p-3" open={!configured}>
          <summary className="cursor-pointer font-medium">چطور رمز برنامه بسازم؟ (۳ دقیقه)</summary>
          <ol className="list-decimal pr-5 mt-2 space-y-1.5 text-muted-foreground leading-7">
            <li>
              وارد{' '}
              <a href="https://myaccount.google.com/security" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                امنیت حساب گوگل
              </a>{' '}
              شو.
            </li>
            <li>
              روی «ورود دو مرحله‌ای (2-Step Verification)» بزن و آن را <b>کاملاً فعال</b> کن. برای شماره‌های ایران پیامک
              نمی‌آید، پس هنگام فعال‌سازی گزینه «Authenticator app» (مثل Google Authenticator) یا «Backup codes» را انتخاب کن.
            </li>
            <li>
              بعد از روشن شدن ورود دو مرحله‌ای، به{' '}
              <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                صفحه رمز برنامه
              </a>{' '}
              برو، یک نام دلخواه (مثلاً «کلاس») بده و Create بزن.
            </li>
            <li>
              رمز ۱۶ حرفی ساخته‌شده را در فیلد «رمز برنامه» بالا بگذار (فاصله‌ها مهم نیستند؛ <b>رمز اصلی جیمیل را
              نگذار</b>).
            </li>
          </ol>
          <p className="mt-3 rounded-lg border border-amber-300/70 bg-amber-50 dark:border-amber-700/50 dark:bg-amber-950/30 px-3 py-2 leading-7">
            اگر در صفحه رمز برنامه پیام «This setting is not available for your account» دیدی، یعنی مرحلهٔ ۲ هنوز انجام
            نشده — گوگل فقط بعد از فعال شدن ورود دو مرحله‌ای این گزینه را نشان می‌دهد. اول آن را روشن کن و بعد صفحه را از
            نو باز کن. اگر حسابت سازمانی (Google Workspace) است و باز هم همین پیام ماند، مدیر سازمان رمز برنامه را بسته؛
            در این صورت از جیمیل شخصی استفاده کن.
          </p>
        </details>

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save(false)} disabled={saving} variant="outline" className="gap-1.5">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            ذخیره
          </Button>
          <Button onClick={() => save(true)} disabled={testing} className="gap-1.5">
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
            ذخیره و تست اتصال
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function DriveCard() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [teacherEmail, setTeacherEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [backing, setBacking] = useState(false)
  // نسخهٔ ۳۳ — تست زندهٔ اتصال درایو (توکن تازه‌سازی واقعی آزمایش می‌شود)
  const [testing, setTesting] = useState(false)
  const [copied, setCopied] = useState(false)
  // نسخهٔ ۳۲ — چسباندن فایل client_secret.json گوگل و پر کردن خودکار فیلدها
  const [secretJson, setSecretJson] = useState('')

  const parseSecretJson = () => {
    try {
      const j = JSON.parse(secretJson.trim())
      const web = j.web || j.installed || j
      const id = String(web.client_id || '')
      const sec = String(web.client_secret || '')
      if (!id || !sec) throw new Error('client_id یا client_secret پیدا نشد')
      setClientId(id)
      setClientSecret(sec)
      toast({ title: 'کلاینت‌آیدی و راز از فایل خوانده شد ✅ — دکمهٔ «ذخیره و اتصال» را بزن' })
    } catch (e) {
      toast({ title: 'این JSON خوانده نشد', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

  // جیمیل استاد برای هم‌رسانی پوشه‌های شاگردها (نسخهٔ ۱۵) + پیش‌پُر شدن کلاینت‌آیدی (دور ۴۱)
  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((j: { driveTeacherEmail?: string; driveClientId?: string }) => {
        if (j.driveTeacherEmail) setTeacherEmail(j.driveTeacherEmail)
        if (j.driveClientId) setClientId(j.driveClientId)
      })
      .catch(() => {})
  }, [])

  // خواندن امن origin مرورگر بدون خطای hydration
  const windowOrigin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => ''
  )
  // آدرس بازگشت و اتصال درایو هم باید عمومی باشد تا از هر جایی کار کند
  const origin = data?.settings.publicBaseUrl || windowOrigin

  const redirectUri = `${origin}/?drive_callback=1`
  const configured = data?.settings.driveConfigured
  const connected = data?.settings.driveConnected

  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      toast({ title: 'آدرس کپی شد' })
    } catch {
      toast({ title: 'کپی نشد — دستی کپی کن', variant: 'destructive' })
    }
  }

  const saveCreds = async () => {
    setSaving(true)
    try {
      await api('/api/settings', { body: { drive: { clientId, clientSecret, teacherEmail } } })
      await invalidate()
      toast({ title: 'ذخیره شد', description: 'حالا روی «اتصال به گوگل درایو» بزن.' })
    } catch (e) {
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const connect = async () => {
    setConnecting(true)
    try {
      // دور ۴۱ — origin همیشه عمومی؛ اگر جواب خالی/داخلی بود سرور خودش آدرس عمومی مؤثر را می‌گذارد
      const r = await api<{ url: string }>(`/api/drive/auth-url?origin=${encodeURIComponent(origin)}`)
      window.location.href = r.url
    } catch (e) {
      toast({ title: 'ساخت لینک اتصال ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
      setConnecting(false)
    }
  }

  const backup = async () => {
    setBacking(true)
    try {
      const r = await api<{ link: string; fileName: string }>('/api/drive/backup')
      toast({ title: 'بکاپ در درایو ذخیره شد', description: r.fileName })
      window.open(r.link, '_blank')
    } catch (e) {
      toast({ title: 'بکاپ ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setBacking(false)
    }
  }

  // نسخهٔ ۳۳ — «تست اتصال»: اگر توکن مرده باشد علت فارسی برمی‌گردد
  const testDrive = async () => {
    setTesting(true)
    try {
      const r = await api<{ alive?: boolean; errorFa?: string }>('/api/drive/status', { method: 'GET' })
      if (r.alive) {
        toast({ title: 'اتصال درایو سالم است ✅', description: 'توکن تازه‌سازی جواب داد — تکالیف شاگردها روی درایو خودت ذخیره می‌شوند.' })
      } else {
        toast({ title: 'اتصال درایو زنده نیست', description: r.errorFa || 'دوباره اتصال بده', variant: 'destructive' })
      }
    } catch (e) {
      toast({ title: 'بررسی ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setTesting(false)
    }
  }

  const disconnect = async () => {
    try {
      await api('/api/drive/disconnect', { body: {} })
      await invalidate()
      toast({ title: 'اتصال درایو قطع شد' })
    } catch (e) {
      toast({ title: 'قطع اتصال ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <HardDriveDownload className="w-4 h-4 text-primary" />
            بکاپ در گوگل درایو
          </CardTitle>
          {isLoading ? null : connected ? (
            <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100">
              <CheckCircle2 className="w-3 h-3 ml-1" />
              متصل
            </Badge>
          ) : (
            <Badge variant="secondary">متصل نیست</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground leading-7">
          با اتصال درایو، همه اطلاعات دفتر کلاس (شاگردها، جلسات، تکالیف) با یک دکمه در گوگل درایو خودت
          ذخیره می‌شود. بچه‌ها هم تکلیف‌هایشان را در درایو خودشان می‌گذارند و لینکش را برای تو می‌فرستند.
        </p>

        {/* دور ۴۱ — کلیدهای گوگل داخل کد قرار داده شده‌اند؛ فقط یک‌بار اجازهٔ گوگل لازم است */}
        {!connected && (
          <p className="text-xs rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 px-3 py-2 leading-6 border border-emerald-200 dark:border-emerald-900">
            ✅ کلیدهای گوگل از قبل داخل کد قرار داده شده‌اند — دیگر نیازی به ساخت Client ID در گوگل نیست.
            فقط دکمهٔ «اتصال به گوگل درایو» را بزن، به حساب گوگل خودت اجازه بده و تمام.
          </p>
        )}

        {!connected && (
          <>
            <div className="space-y-2">
              <Label>آدرس بازگشت (Redirect URI) — این را در گوگل ثبت کن</Label>
              <div className="flex gap-2">
                <code className="flex-1 rounded-lg bg-muted px-3 py-2.5 text-xs overflow-x-auto whitespace-nowrap" dir="ltr">
                  {redirectUri}
                </code>
                <Button variant="outline" size="icon" onClick={copyRedirect} aria-label="کپی آدرس بازگشت">
                  {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
            </div>

            <details className="text-sm rounded-lg bg-muted/60 p-3" open={!configured}>
              <summary className="cursor-pointer font-medium">مراحل ساخت Client ID و Secret (یک بار، حدود ۵ دقیقه)</summary>
              <ol className="list-decimal pr-5 mt-2 space-y-1.5 text-muted-foreground leading-7">
                <li>
                  به{' '}
                  <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                    Google Cloud Console
                  </a>{' '}
                  برو و یک پروژه جدید بساز (مثلاً «دفتر کلاس»).
                </li>
                <li>
                  در بخش «APIs &amp; Services &gt; Library» عبارت{' '}
                  <b>Google Drive API</b> را جستجو و <b>Enable</b> کن.
                </li>
                <li>
                  به «APIs &amp; Services &gt; OAuth consent screen» برو؛ نوع External را انتخاب و ایمیل پشتیبانی خودت را بگذار.
                  <span className="block text-amber-600 dark:text-amber-400 mt-1 leading-5">
                    ⚠ مهم: اگر برنامه در حالت Testing بماند، اتصال‌ها هر ۷ روز قطع می‌شود! بعد از ساخت، روی
                    «PUBLISH APP» بزن تا به حالت Production برود. هشدار unverified فقط اخطار است و با
                    «Advanced ← Go to app» عبور می‌شود.
                  </span>
                </li>
                <li>
                  در «APIs &amp; Services &gt; Credentials» یک <b>OAuth Client ID</b> از نوع Web application بساز.
                </li>
                <li>در فیلد «Authorized redirect URIs» آدرس کپی‌شده بالا را بگذار.</li>
                <li>Client ID و Client Secret ساخته‌شده را در فرم زیر وارد کن.</li>
              </ol>
            </details>

            <div className="grid gap-3">
              {/* نسخهٔ ۳۲ — فایل client_secret.json را همین‌جا بچسبان */}
              <div className="space-y-1.5">
                <Label>فایل client_secret.json گوگل را داری؟ همین‌جا بچسبان (اختیاری)</Label>
                <textarea
                  dir="ltr"
                  rows={3}
                  value={secretJson}
                  onChange={(e) => setSecretJson(e.target.value)}
                  placeholder='{ "web": { "client_id": "…", "client_secret": "…" } }'
                  className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-[10px] font-mono leading-5"
                />
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!secretJson.trim()} onClick={parseSecretJson}>
                  خواندن خودکار از JSON
                </Button>
              </div>
              <div className="space-y-2">
                <Label htmlFor="drive-id">Client ID</Label>
                <Input
                  id="drive-id"
                  dir="ltr"
                  className="text-left text-xs"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="123456789-abc.apps.googleusercontent.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="drive-secret">Client Secret</Label>
                <Input
                  id="drive-secret"
                  dir="ltr"
                  className="text-left text-xs"
                  type="password"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder="GOCSPX-…"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="drive-teacher-email">جیمیل گوگل تو (برای دیدن پوشهٔ تکالیف بچه‌ها)</Label>
                <Input
                  id="drive-teacher-email"
                  dir="ltr"
                  className="text-left text-xs"
                  type="email"
                  value={teacherEmail}
                  onChange={(e) => setTeacherEmail(e.target.value)}
                  placeholder="you@gmail.com"
                />
                <p className="text-xs text-muted-foreground leading-5">
                  وقتی هر شاگرد درایوش را وصل کند، پوشهٔ تکالیفش فقط برای «خواندن» با این جیمیل هم‌رسان می‌شود تا بتوانی تکالیف را از درایو خودِ خودشان ببینی و بررسی کنی.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={connect} disabled={connecting} className="gap-1.5">
                {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
                اتصال به گوگل درایو
              </Button>
              <Button onClick={saveCreds} disabled={saving} variant="outline" className="gap-1.5">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                ذخیره کلیدها
              </Button>
            </div>

            {/* دور ۴۲ — راهنمای اختصاصی خطای «Access blocked … verification» گوگل */}
            <details className="text-xs rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 leading-6">
              <summary className="cursor-pointer font-medium text-amber-700 dark:text-amber-400">
                ⚠ گوگل موقع اتصال گفت: «Access blocked … verification process»؟ راه‌حل اینجاست
              </summary>
              <ol className="list-decimal pr-4 mt-2 space-y-1.5 text-muted-foreground">
                <li>
                  به{' '}
                  <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                    Google Cloud Console
                  </a>{' '}
                  برو و پروژهٔ Client ID را انتخاب کن.
                </li>
                <li>
                  <b>APIs &amp; Services ← OAuth consent screen</b> را باز کن.
                </li>
                <li>
                  <b>پیشنهادی — پایدار:</b> دکمهٔ <b>PUBLISH APP</b> را بزن تا وضعیت «In production» شود.
                  هنگام اتصالِ بعدی، صفحهٔ هشدار زردِ unverified می‌آید؛
                  <b> Advanced ← Go to … (unsafe)</b> را بزن و اجازه بده. توکن دائمی می‌ماند و شاگردها هم وصل می‌شوند.
                </li>
                <li>
                  <b>یا سریع:</b> در <b>Test users</b> روی <b>+ Add users</b> بزن و جیمیل خودت را اضافه کن
                  (در حالت Testing توکن‌ها هر ۷ روز منقضی می‌شوند و باید دوباره وصل شوی).
                </li>
                <li>
                  برگرد اینجا و دوباره «اتصال به گوگل درایو» را بزن.
                </li>
              </ol>
            </details>
          </>
        )}

        {connected && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={backup} disabled={backing} className="gap-1.5">
              {backing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
              بکاپ در درایو
            </Button>
            <Button onClick={testDrive} disabled={testing} variant="outline" className="gap-1.5">
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
              تست اتصال
            </Button>
            <Button onClick={disconnect} variant="outline" className="gap-1.5">
              <Unplug className="w-4 h-4" />
              قطع اتصال
            </Button>
          </div>
        )}

        {connected && <TaskDriveToggle />}
      </CardContent>
    </Card>
  )
}

/** سوییچ «سند تکلیف در درایو شاگرد» (نسخهٔ ۱۱) */
function TaskDriveToggle() {
  const { toast } = useToast()
  const [on, setOn] = useState(true)

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((j: { taskDriveOn?: boolean }) => { if (j.taskDriveOn !== undefined) setOn(j.taskDriveOn) })
      .catch(() => {})
  }, [])

  const toggle = async (v: boolean) => {
    setOn(v)
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskDriveOn: v }),
      })
      if (!res.ok) throw new Error()
      toast({ title: v ? 'ساخت سند درایو روشن شد' : 'خاموش شد', description: v ? 'برای هر تکلیفِ شاگردِ دارای جیمیل، یک Google Doc در درایو خودش ساخته و هم‌رسان می‌شود.' : 'تکالیف فقط در ربات و پنل می‌مانند.' })
    } catch {
      setOn(!v)
      toast({ title: 'ذخیره نشد', variant: 'destructive' })
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 pt-2 border-t mt-2">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">📄 سند تکلیف در درایو شاگرد</p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-5">
          هر تکلیف که می‌سازی، یک Google Doc داخل پوشهٔ «دفتر کلاس — نام شاگرد» ساخته و با جیمیلِ ثبت‌شدهٔ شاگرد هم‌رسان می‌شود. جیمیل هر شاگرد: ربات /gmail (شاگرد) یا پنل ربات ← 📧 جیمیل شاگرد.
        </p>
      </div>
      <Switch checked={on} onCheckedChange={toggle} />
    </div>
  )
}

/** وضعیت اتصال گوگل درایوِ شخصی شاگردها (نسخهٔ ۱۵) */
interface StudentDriveRow {
  id: string
  name: string
  email: string
  connected: boolean
  googleEmail: string | null
  status: string | null
  filesCount: number
  lastError: string | null
  connectedAt: string | null
}

function StudentDrivesCard() {
  const [rows, setRows] = useState<StudentDriveRow[] | null>(null)
  const [available, setAvailable] = useState(true)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/student-drive/status', { cache: 'no-store' })
      const j = (await r.json()) as { available?: boolean; students?: StudentDriveRow[] }
      setAvailable(Boolean(j.available))
      setRows(j.students || [])
    } catch { /* بی‌صدا */ }
    finally { setLoading(false) }
  }

  // دور ۳۳ — load بعد از mount، خارج از چرخهٔ سینکِ رندر
  useEffect(() => { queueMicrotask(() => { void load() }) }, [])

  const connectedCount = (rows || []).filter((r) => r.connected).length

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <UsersRound className="w-4 h-4 text-primary" />
          گوگل درایوِ شخصی شاگردها
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground leading-5">
          هر شاگرد از ربات (تنظیمات ← گوگل درایو) یک‌بار درایوِ خودش را وصل می‌کند؛ از آن به بعد تحویل‌هایش خودکار در پوشهٔ «<b>Spanish_Academy_Homework</b>» درایو خودش با ساختار تاریخ ذخیره می‌شود. پوشه فقط «خواندنی» با جیمیل تو هم‌رسان می‌شود تا تکالیف را ببینی.
        </p>
        {!available && (
          <p className="text-xs text-amber-600 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-3 leading-5">
            برای فعال‌شدن این بخش، اول Client ID/Secret گوگل را در کارت «اتصال به گوگل درایو» بالا ذخیره کن و جیمیل خودت را در فیلد «جیمیل گوگل تو» بگذار.
          </p>
        )}
        {rows && rows.length > 0 && (
          <div className="rounded-lg border divide-y">
            {rows.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{r.name}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {r.connected ? `${r.googleEmail} · ${faDigits(r.filesCount)} فایل` : 'وصل نیست'}
                    {r.connected && r.lastError ? ` · آخرین خطا: ${r.lastError.slice(0, 50)}` : ''}
                  </p>
                </div>
                {r.status === 'expired' ? (
                  <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400 shrink-0">منقضی ⏳</Badge>
                ) : r.connected ? (
                  <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400 shrink-0">وصل ✅</Badge>
                ) : (
                  <Badge variant="secondary" className="shrink-0">—</Badge>
                )}
              </div>
            ))}
          </div>
        )}
        {rows && rows.length > 0 && (
          <p className="text-xs text-muted-foreground">{faDigits(connectedCount)} نفر از {faDigits(rows.length)} شاگرد درایو خودشان را وصل کرده‌اند.</p>
        )}
        {rows && rows.some((r) => r.status === 'expired') && (
          <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-3 leading-5">
            ⏳ شاگردهای «منقضی» باید از ربات خودشان (تنظیمات ← گوگل درایو) دوباره وصل شوند — ربات خودکار به‌شان یادآوری کرده. برای ریشه‌ای‌کردن، برنامهٔ گوگل را از حالت Testing به Production منتقل کن (راهنمای بالا).
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function ExportCard() {
  const { toast } = useToast()
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const [restoring, setRestoring] = useState(false)
  const total = data ? data.sessions.length + data.tasks.length : 0

  const download = (format: string) => {
    window.open(format === 'backup' ? '/api/backup' : `/api/export?format=${format}`, '_blank')
    if (format === 'backup') {
      toast({
        title: 'بکاپ کامل ساخته شد',
        description: 'همهٔ داده‌ها + تنظیمات داخلش است. فایل را جایی امن نگه دار — رمز ایمیلت هم داخلش هست.',
      })
    } else {
      toast({ title: 'فایل خروجی ساخته شد', description: 'می‌توانی در درایو یا هر جای دیگر ذخیره‌اش کنی.' })
    }
  }

  /** بازیابی بکاپ: فایل JSON انتخاب می‌شود، با دادهٔ فعلی ادغام می‌شود (هیچ چیزی حذف نمی‌شود) */
  const restore = async (file: File) => {
    setRestoring(true)
    try {
      const text = await file.text()
      const json = JSON.parse(text)
      const result = await api<{ ok: boolean; restored: Record<string, number> }>('/api/backup', { body: json })
      await invalidate()
      const r = result.restored
      toast({
        title: 'بازیابی شد',
        description: `${faDigits(r.students)} شاگرد، ${faDigits(r.tasks)} تکلیف و ${faDigits(r.submissions)} تحویل از فایل برگشت (موارد تکراری دوباره ثبت نشدند).`,
      })
    } catch (e) {
      toast({
        title: 'بازیابی ناموفق بود',
        description: e instanceof Error ? e.message : 'فایل بکاپ معتبر نیست',
        variant: 'destructive',
      })
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Download className="w-4 h-4 text-primary" />
          بکاپ و خروجی گرفتن
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {data ? `${faDigits(total)} جلسه و تکلیف ثبت شده — ` : ''}بکاپ کامل شامل همهٔ داده‌ها و تنظیمات است؛ خروجی‌های اکسل برای گزارش‌گیریند.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => download('backup')} className="gap-1.5">
            <Database className="w-4 h-4" />
            بکاپ کامل (JSON)
          </Button>
          <Button onClick={() => download('xlsx')} className="gap-1.5">
            <FileSpreadsheet className="w-4 h-4" />
            اکسل کامل (xlsx)
          </Button>
          <Button variant="outline" onClick={() => download('sessions-csv')} className="gap-1.5">
            <Download className="w-4 h-4" />
            جلسات (CSV)
          </Button>
          <Button variant="outline" onClick={() => download('tasks-csv')} className="gap-1.5">
            <Download className="w-4 h-4" />
            تکالیف (CSV)
          </Button>
        </div>
        <Separator />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-52">
            <p className="text-sm font-medium">بازیابی از فایل بکاپ</p>
            <p className="text-xs text-muted-foreground mt-1 leading-6">
              فایل JSON بکاپ را انتخاب کن — با داده‌های فعلی <b>ادغام</b> می‌شود و چیزی حذف نمی‌شود.
              فایل بکاپ رمز ایمیل را هم شامل می‌شود؛ نگهش‌داشتنش خصوصی بماند.
            </p>
          </div>
          <label className="cursor-pointer">
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) restore(f)
                e.target.value = ''
              }}
            />
            <span className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border text-sm font-medium transition-colors hover:bg-accent">
              {restoring ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
              انتخاب فایل و بازیابی
            </span>
          </label>
        </div>
      </CardContent>
    </Card>
  )
}

/**
 * کارت «ربات تلگرام»:
 * ۱) توکن ربات را وارد کن (از @BotFather)
 * ۲) به ربات یک پیام بده و «همگام‌سازی» بزن تا گفتگوی تو پیدا شود و شاگردها از لینک خودشان وصل شوند
 * ۳) اعلان تحویل تکلیف و نمره‌ها خودکار می‌رود
 */
/** ردیف دفترچهٔ آیدی‌های تلگرام */
interface TgSeenChat {
  chatId: string
  name: string
  snippet: string
  linked: string | null
  at: number
}

/** پاسخ GET /api/telegram */
interface TgStatus {
  configured: boolean
  botValid: boolean
  botUsername: string | null
  botName: string | null
  teacherChatId: string | null
  teacherClaimCode: string | null
  channelChatId: string | null
  logChannelId: string | null
  notifySubmissions: boolean
  notifyChecks: boolean
  connectedStudents: number
  connectedParents: number
  webhook: { active: boolean; url: string | null; pendingCount: number; lastError: string | null }
  seenChats: TgSeenChat[]
}

function TelegramCard() {
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const { data } = useAppData()

  const [status, setStatus] = useState<TgStatus | null>(null)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [unmatched, setUnmatched] = useState<{ chatId: string; chatName: string; text: string }[]>([])
  const [matched, setMatched] = useState<string[]>([])
  // دفترچهٔ آیدی‌های دیده‌شده + وضعیت دریافت آنی
  const [seen, setSeen] = useState<TgSeenChat[]>([])
  const [webhookBusy, setWebhookBusy] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // شناسهٔ عددی خودِ استاد — ورودی دستی (به‌جای همگام‌سازی)
  const [teacherId, setTeacherId] = useState('')
  const [teacherIdSaving, setTeacherIdSaving] = useState(false)

  // دور ۵۳ — کد شناسایی استاد (t-XXXX)
  const [claimCopied, setClaimCopied] = useState(false)
  const [claimBusy, setClaimBusy] = useState(false)

  // چنل/گروه عمومی (اختیاری) — برای اعلان‌های عمومی و ارسال مستقیم پیام
  const [channel, setChannel] = useState('')
  const [channelSaving, setChannelSaving] = useState(false)
  const [channelTesting, setChannelTesting] = useState(false)
  const [chanSubject, setChanSubject] = useState('')
  const [chanBody, setChanBody] = useState('')
  const [channelSending, setChannelSending] = useState(false)

  // کانال لاگ (۱۲) — فقط رویدادهای پیام‌ها؛ محتوای خصوصی فوروارد نمی‌شود (مرحلهٔ ۱۵ ممیزی)
  const [logChannel, setLogChannel] = useState('')
  const [logChannelSaving, setLogChannelSaving] = useState(false)

  // ارسال مستقیم به شناسه‌های عددی تلگرام (بدون ثبت‌نام در برنامه)
  const [directIds, setDirectIds] = useState('')
  const [directSubject, setDirectSubject] = useState('')
  const [directBody, setDirectBody] = useState('')
  const [directSending, setDirectSending] = useState(false)
  const [directResults, setDirectResults] = useState<
    { chatId: string; ok: boolean; errorFa?: string }[] | null
  >(null)

  const loadStatus = useCallback(async () => {
    try {
      const j = await fetch('/api/telegram').then((r) => r.json())
      setStatus(j)
      if (Array.isArray(j.seenChats)) setSeen(j.seenChats)
    } catch { /* مهم نیست */ }
  }, [])

  // بارگذاری وضعیت ربات هنگام باز شدن کارت — دور ۳۳: loadStatus بالاتر از
  // مصرف‌کننده‌اش تعریف شد (خطای use-before-declare) و اجرایش به microtask رفت
  useEffect(() => {
    queueMicrotask(() => { void loadStatus() })
  }, [loadStatus])

  const save = async () => {
    setSaving(true)
    try {
      await api('/api/telegram', { body: { action: 'save', botToken: token.trim() } })
      setToken('')
      await loadStatus()
      await invalidate()
      toast({ title: 'ربات تلگرام ذخیره شد', description: 'حالا به ربات یک پیام بده و «همگام‌سازی» را بزن.' })
    } catch (e) {
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const sync = async () => {
    setSyncing(true)
    try {
      const j = await api<{
        matched: string[]
        unmatched: { chatId: string; chatName: string; text: string }[]
        seenChats?: TgSeenChat[]
      }>('/api/telegram', {
        body: { action: 'sync' },
      })
      setMatched(j.matched)
      setUnmatched(j.unmatched)
      if (Array.isArray(j.seenChats)) setSeen(j.seenChats)
      await loadStatus()
      await invalidate()
      if (j.matched.length > 0) {
        toast({ title: `${j.matched.join('، ')} به تلگرام وصل شد` })
      }
    } catch (e) {
      toast({ title: 'همگام‌سازی ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSyncing(false)
    }
  }

  const setTeacherChat = useCallback(async (chatId: string) => {
    try {
      await api('/api/telegram', { body: { action: 'setTeacherChat', chatId } })
      await loadStatus()
      setUnmatched([])
      toast({ title: 'گفتگوی استاد ثبت شد', description: 'از این به بعد اعلان تحویل تکلیف‌ها همینجا می‌آید.' })
    } catch (e) {
      toast({ title: 'ثبت ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }, [loadStatus, toast])

  const test = async () => {
    setTesting(true)
    try {
      await api('/api/telegram', { body: { action: 'test' } })
      toast({ title: 'پیام آزمایشی رفت', description: 'تلگرامت را چک کن.' })
    } catch (e) {
      toast({ title: 'ارسال ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setTesting(false)
    }
  }

  /** ثبت دستی شناسهٔ عددی خودِ استاد — برای کسی که نمی‌خواهد همگام‌سازی بزند */
  const saveTeacherId = async () => {
    setTeacherIdSaving(true)
    try {
      await api('/api/telegram', { body: { action: 'save', teacherChatId: teacherId.trim() } })
      setTeacherId('')
      await loadStatus()
      toast({
        title: 'شناسهٔ گفتگوی تو ثبت شد',
        description: teacherId.trim() ? 'اعلان تحویل تکلیف‌ها همینجا می‌آید.' : 'گفتگوی استاد حذف شد.',
      })
    } catch (e) {
      toast({ title: 'ثبت ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setTeacherIdSaving(false)
    }
  }

  /** دور ۵۳ — کپی کد شناسایی استاد */
  const copyClaim = async () => {
    if (!status?.teacherClaimCode) return
    try {
      await navigator.clipboard.writeText(`t-${status.teacherClaimCode}`)
      setClaimCopied(true)
      setTimeout(() => setClaimCopied(false), 1600)
    } catch { /* کپی ممکن نشد */ }
  }

  /** دور ۵۳ — چرخاندن کد شناسایی استاد — کد قبلی بی‌اعتبار می‌شود */
  const rotateClaim = async () => {
    setClaimBusy(true)
    try {
      await api('/api/telegram', { body: { action: 'teacherClaim', rotate: true } })
      await loadStatus()
      toast({ title: 'کد جدید ساخته شد', description: 'کد قبلی دیگر کار نمی‌کند — کد تازه را برای ربات بفرست.' })
    } catch (e) {
      toast({ title: 'ساخت کد جدید ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setClaimBusy(false)
    }
  }

  /** پیام آزمایشی به چنل عمومی */
  const testChannel = async () => {
    setChannelTesting(true)
    try {
      await api('/api/telegram', { body: { action: 'testChannel' } })
      toast({ title: 'پیام آزمایشی در چنل منتشر شد', description: 'چنل را چک کن.' })
    } catch (e) {
      toast({ title: 'ارسال به چنل ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setChannelTesting(false)
    }
  }

  /** ارسال مستقیم به شناسه‌های عددی — نتیجهٔ هر آیدی جداگانه نشان داده می‌شود */
  const sendDirect = async () => {
    setDirectSending(true)
    setDirectResults(null)
    try {
      const j = await api<{
        ok: boolean
        total: number
        sent: number
        failed: number
        results: { chatId: string; ok: boolean; errorFa?: string }[]
      }>('/api/telegram', {
        body: { action: 'sendDirect', ids: directIds, subject: directSubject.trim(), body: directBody.trim() },
      })
      setDirectResults(j.results)
      if (j.sent > 0 && j.failed === 0) {
        toast({ title: `پیام به ${faDigits(j.sent)} نفر رسید` })
        setDirectSubject('')
        setDirectBody('')
      } else if (j.sent > 0) {
        toast({ title: `رسید به ${faDigits(j.sent)} از ${faDigits(j.total)} نفر`, variant: 'destructive' })
      } else {
        toast({ title: 'هیچ‌کدام نرسید', description: 'دلیل هر کدام پایین‌تر نوشته شده.', variant: 'destructive' })
      }
    } catch (e) {
      toast({ title: 'ارسال ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setDirectSending(false)
    }
  }

  /** ذخیرهٔ کانال لاگ (۱۲) — رویدادهای پیام‌ها (چه‌کسی/چه‌نوع/چقدر) — نه محتوا */
  const saveLogChannel = async () => {
    setLogChannelSaving(true)
    try {
      await api('/api/telegram', { body: { action: 'save', logChannelId: logChannel.trim() } })
      await invalidate()
      toast({
        title: 'کانال لاگ ذخیره شد',
        description: logChannel.trim()
          ? 'از این به بعد هر پیام کاربران — حتی یک نقطه — به این کانال فوروارد می‌شود. ربات باید ادمین کانال باشد.'
          : 'کانال لاگ حذف شد — پیام‌ها دیگر فوروارد نمی‌شوند.',
      })
    } catch (e) {
      toast({ title: 'ذخیرهٔ کانال لاگ ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setLogChannelSaving(false)
    }
  }

  /** ذخیرهٔ شناسهٔ چنل عمومی — فقط همین فیلد فرستاده می‌شود و توکن ربات روی سرور دست‌نخورده می‌ماند */
  const saveChannel = async () => {
    setChannelSaving(true)
    try {
      await api('/api/telegram', { body: { action: 'save', channelChatId: channel.trim() } })
      await invalidate()
      toast({
        title: 'شناسهٔ چنل ذخیره شد',
        description: channel.trim() ? 'حالا می‌توانی پیام عمومی به چنل بفرستی.' : 'چنل عمومی حذف شد.',
      })
    } catch (e) {
      toast({ title: 'ذخیرهٔ چنل ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setChannelSaving(false)
    }
  }

  /** ارسال پیام عمومی به چنل (تعطیلی، تغییر ساعت، مناسبت‌ها…) */
  const sendToChannel = async () => {
    setChannelSending(true)
    try {
      await api('/api/messages', { body: { channel: true, subject: chanSubject.trim(), body: chanBody.trim() } })
      toast({ title: 'پیام در چنل منتشر شد' })
      setChanSubject('')
      setChanBody('')
    } catch (e) {
      toast({ title: 'ارسال به چنل ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setChannelSending(false)
    }
  }

  /** کپی آیدی عددی در دفترچه */
  const copyChatId = useCallback(async (id: string) => {
    try {
      await navigator.clipboard.writeText(id)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 1500)
    } catch {
      toast({ title: 'کپی نشد', description: 'آیدی را دستی انتخاب و کپی کن.', variant: 'destructive' })
    }
  }, [toast])

  const botLink = status?.botUsername ? `https://t.me/${status.botUsername}` : null

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Send className="w-4 h-4 -rotate-45 text-sky-600" />
          ربات تلگرام (اعلان خودکار)
          {status?.configured && status.botValid && (
            <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100">وصل است</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground leading-7">
          تحویل تکلیف‌ها و نمره‌ها به‌صورت خودکار به تلگرامت می‌آید؛ شاگردها هم با یک دکمه از صفحهٔ خودشان اعلان می‌گیرند.
          شاگرد وصل‌شده می‌تواند با <span dir="ltr" className="font-mono">/tareas</span> تکالیف بازش و با
          <span dir="ltr" className="font-mono"> /myid</span> آیدی عددی‌اش را بگیرد.
          {!status?.configured && ' برای شروع، از @BotFather یک ربات بساز و توکنش را اینجا بگذار.'}
        </p>

        {/* وضعیت فعلی */}
        {status?.configured && (
          <div className="space-y-2 text-sm">
            {status.botUsername && (
              <p className="text-xs text-muted-foreground">
                ربات:{' '}
                <a href={botLink || '#'} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4" dir="ltr">
                  @{status.botUsername}
                </a>
                {status.connectedStudents > 0 && (
                  <> — {faDigits(status.connectedStudents)} شاگرد وصل است</>
                )}
                {status.connectedParents > 0 && (
                  <> و {faDigits(status.connectedParents)} والد</>
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={sync} disabled={syncing} className="gap-1.5">
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCcw className="w-3.5 h-3.5" />}
                همگام‌سازی (اتصال شاگردها)
              </Button>
              {status.teacherChatId && (
                <Button variant="outline" size="sm" onClick={test} disabled={testing} className="gap-1.5">
                  {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 -rotate-45" />}
                  پیام آزمایشی
                </Button>
              )}
            </div>
            {status.teacherChatId ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                اعلان تحویل تکلیف‌ها به تلگرام تو می‌آید
                <span className="text-muted-foreground" dir="ltr">({status.teacherChatId})</span>
              </p>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                برای اعلان تحویل‌ها: یا شناسهٔ عددی خودت را پایین‌تر وارد کن، یا به ربات پیام بده و «همگام‌سازی» را بزن.
              </p>
            )}
            <p className="text-[11px] text-muted-foreground leading-5">
              شاگردها و والدین با دکمهٔ «فعال‌کردن اعلان تلگرام» در صفحهٔ خودشان وصل می‌شوند.
              {' برنامه پیام‌های ربات را هر چند ثانیه خودکار می‌خواند — دکمهٔ همگام‌سازی برای فوری‌زدن است.'}
            </p>
            {unmatched.length > 0 && (
              <div className="rounded-lg border p-3 space-y-2">
                <p className="text-xs text-muted-foreground">گفتگوهای تازهٔ ربات — کدام خودت هستی؟</p>
                {unmatched.map((u) => (
                  <button
                    key={u.chatId}
                    type="button"
                    onClick={() => setTeacherChat(u.chatId)}
                    className="text-sm text-primary hover:underline"
                  >
                    {u.chatName} <span className="text-muted-foreground text-xs">({u.text})</span>
                  </button>
                ))}
              </div>
            )}
            {matched.length > 0 && (
              <p className="text-xs text-muted-foreground">وصل‌شده‌ها: {matched.join('، ')}</p>
            )}
          </div>
        )}

        {/* دفترچهٔ آیدی‌های دیده‌شده + مدیریت دریافت آنی — فقط وقتی ربات تنظیم شده */}
        {status?.configured && (
          <div className="rounded-lg border p-3 space-y-3">
            <p className="text-sm font-medium flex items-center gap-2">
              <UsersRound className="w-4 h-4 text-sky-600" />
              دفترچهٔ آیدی‌های تلگرام
            </p>
            <p className="text-xs text-muted-foreground leading-6">
              هر که به ربات پیام بدهد (یا دستور <span dir="ltr" className="font-mono text-[11px]">/myid</span> را بفرستد) اینجا ثبت می‌شود؛
              آیدی عددی‌اش را کپی کن و در پروفایل شاگرد یا ارسال مستقیم بگذار. ربات خودش هم آیدی را برای فرستنده می‌فرستد.
            </p>
            <SeenChatsList
              seen={seen}
              teacherChatId={status.teacherChatId}
              copiedId={copiedId}
              onCopy={copyChatId}
              onSetTeacher={setTeacherChat}
            />

            {/* دریافت پیام‌ها — وب‌هوک آنی روی نسخهٔ همیشه‌آنلاین + رله به این پنل */}
            <Separator />
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <PlugZap className="w-4 h-4 text-sky-600" />
                <p className="text-sm font-medium">دریافت پیام‌های ربات</p>
                {status.webhook.active ? (
                  <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">آنی و همیشه‌آنلاین</Badge>
                ) : (
                  <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100">سریع (Poll) — راه‌اندازی همیشه‌آنلاین…</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground leading-6">
                {status.webhook.active
                  ? 'پیام‌های ربات لحظه‌ای به نسخهٔ ابریِ همیشه‌آنلاین می‌رسند و از همان‌جا برای این پنل رله می‌شوند — ربات حتی وقتی لپتاپ خاموش است پاسخ می‌دهد. اگر این سرور موقتاً خاموش باشد، نسخهٔ ابری خودش پردازش می‌کند و بعد از روشن‌شدن، همه‌چیز خودکار همگام می‌شود.'
                  : 'سرور هر چند ثانیه تلگرام را چک می‌کند. نگهبان خودکار چند دقیقه‌ای دیگر «حالت همیشه‌آنلاین» را فعال می‌کند؛ بعد از آن پیام‌ها آنی و مستقل از این دستگاه دریافت می‌شوند.'}
              </p>
              {status.webhook.url && (
                <p className="text-[11px] text-muted-foreground font-mono truncate" dir="ltr">{status.webhook.url}</p>
              )}
              {status.webhook.lastError && (
                <p className="text-xs text-amber-700 dark:text-amber-400 leading-5">
                  آخرین خطای تلگرام: {status.webhook.lastError}
                  {status.webhook.pendingCount > 0 && <> — {faDigits(status.webhook.pendingCount)} پیام در صف</>}
                </p>
              )}
            </div>
          </div>
        )}

        {/* توکن */}
        <div className="space-y-2">
          <Label htmlFor="tg-token">توکن ربات {status?.configured ? '(برای تغییر)' : ''}</Label>
          <div className="flex gap-2">
            <Input
              id="tg-token"
              dir="ltr"
              className="text-left font-mono text-xs"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={status?.configured ? '•••••• (پرش کن تا همین بماند)' : '۱۲۳۴۵۶:ABC-DEF… از @BotFather'}
            />
            <Button onClick={save} disabled={saving || !token.trim()} className="shrink-0 gap-1.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              ذخیره
            </Button>
          </div>
          <p className="text-xs text-muted-foreground leading-6">
            شاگردها از دکمهٔ «فعال‌کردن اعلان تلگرام» در صفحهٔ خودشان وصل می‌شوند — نیازی به شماره‌شان نداری.
          </p>
        </div>

        {/* شناسهٔ عددی خودِ استاد — ورودی دستی */}
        {status?.configured && (
          <div className="space-y-2">
            <Label htmlFor="tg-teacher-id">
              شناسهٔ عددی تلگرام خودت {status.teacherChatId ? '(ثبت شده — برای تغییر)' : '(اختیاری)'}
            </Label>
            <div className="flex gap-2">
              <Input
                id="tg-teacher-id"
                dir="ltr"
                inputMode="numeric"
                className="text-left font-mono text-xs"
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                placeholder={status.teacherChatId ? status.teacherChatId : 'مثلاً: 123456789'}
              />
              <Button
                onClick={saveTeacherId}
                disabled={teacherIdSaving || (!teacherId.trim() && !status.teacherChatId)}
                variant="outline"
                className="shrink-0 gap-1.5"
              >
                {teacherIdSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                ثبت
              </Button>
            </div>
            <p className="text-xs text-muted-foreground leading-6">
              اگر نمی‌خواهی همگام‌سازی کنی، شناسهٔ عددی تلگرام خودت را مستقیم بگذار (از ربات <span dir="ltr">@userinfobot</span> بگیر).
              حداقل یک بار هم به ربات پیام بده تا تلگرام اجازهٔ ارسال بدهد.
            </p>
          </div>
        )}

        {/* دور ۵۳ — شناسایی استاد در ربات با کد t-XXXX — یک ضربه */}
        {status?.configured && (
          <div className="space-y-2.5 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/30 p-3">
            {status.teacherChatId ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 leading-6 flex items-start gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  ربات تو را می‌شناسد — گفتگوی استاد فعّال است (شناسهٔ <span dir="ltr" className="font-mono">{status.teacherChatId}</span>).
                  برای اطمینان، در تلگرام <code dir="ltr">/whoami</code> بفرست تا خودش بگوید تو کی‌ای.
                </span>
              </p>
            ) : (
              <>
                <p className="text-xs text-amber-700 dark:text-amber-400 leading-6 flex items-start gap-1.5">
                  <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>ربات هنوز تو را نشناخته — با کد زیر خودت را به‌عنوان «استادِ خودش» معرفی کن؛ دیگر لازم نیست شناسهٔ عددی دستی بگذاری.</span>
                </p>
                {status.teacherClaimCode && (
                  <>
                    <div className="flex gap-2 items-center flex-wrap">
                      <code dir="ltr" className="font-mono text-sm font-bold tracking-widest rounded-md bg-card px-2.5 py-1 border">t-{status.teacherClaimCode}</code>
                      <Button size="sm" variant="outline" onClick={copyClaim} className="h-7 px-2.5 text-xs gap-1.5">
                        {claimCopied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {claimCopied ? 'کپی شد' : 'کپی کد'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={rotateClaim} disabled={claimBusy} className="h-7 px-2.5 text-xs gap-1.5">
                        {claimBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCcw className="w-3.5 h-3.5" />}
                        کد جدید
                      </Button>
                    </div>
                    {status.botUsername && (
                      <a
                        href={`https://t.me/${status.botUsername}?start=t-${status.teacherClaimCode}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium h-9 px-4 w-full sm:w-auto"
                      >
                        <Send className="w-4 h-4" />
                        شناسایی من در تلگرام — با یک ضربه
                      </a>
                    )}
                    <p className="text-[11px] text-muted-foreground leading-5">
                      دکمهٔ بالا تلگرام را باز می‌کند و پیام آماده می‌فرستد — فقط Start را بزن.
                      یا خودت این متن را برای ربات بفرست: <code dir="ltr" className="font-mono">/start t-{status.teacherClaimCode}</code>
                    </p>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* چنل/گروه عمومی */}
        <Separator />
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Label htmlFor="tg-channel">شناسهٔ چنل/گروهای عمومی (اختیاری)</Label>
            {data?.settings.telegramChannelConfigured && (
              <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100">چنل وصل است</Badge>
            )}
            {data?.settings.telegramChannelConfigured && (
              <Button variant="ghost" size="sm" onClick={testChannel} disabled={channelTesting} className="h-6 px-2 text-xs gap-1">
                {channelTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3 -rotate-45" />}
                پیام آزمایشی چنل
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Input
              id="tg-channel"
              dir="ltr"
              className="text-left font-mono text-xs"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              placeholder={status?.channelChatId ? status.channelChatId : '@channel یا -100…'}
            />
            <Button onClick={saveChannel} disabled={channelSaving} variant="outline" className="shrink-0 gap-1.5">
              {channelSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              ذخیره
            </Button>
          </div>
          <p className="text-xs text-muted-foreground leading-6">
            برای اعلان‌های عمومی (تعطیلی، تغییر ساعت کلاس، مناسبت‌ها). ربات را ادمین چنل کن تا اجازهٔ ارسال داشته باشد؛
            اینجا فقط شناسه ذخیره می‌شود و توکن ربات دوباره لازم نیست.
          </p>
        </div>

        {/* کانال لاگ (۱۲) — رویدادهای پیام‌های کاربران */}
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Label htmlFor="tg-logchannel">کانال لاگ رویدادها (اختیاری)</Label>
            {status?.logChannelId ? (
              <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">لاگ فعال است</Badge>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Input
              id="tg-logchannel"
              dir="ltr"
              className="text-left font-mono text-xs"
              value={logChannel}
              onChange={(e) => setLogChannel(e.target.value)}
              placeholder={status?.logChannelId ? status.logChannelId : '@logchannel یا -100…'}
            />
            <p className="text-xs text-muted-foreground">
              فقط رویداد ثبت می‌شود (چه‌کسی، چه‌نوع پیام، چه‌ساعت) — متن و رسانهٔ خصوصیِ شاگردان
              به بیرون فوروارد نمی‌شود و شماره‌ها ماسک می‌شوند.
            </p>
            <Button onClick={saveLogChannel} disabled={logChannelSaving} variant="outline" className="shrink-0 gap-1.5">
              {logChannelSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              ذخیره
            </Button>
          </div>
          <p className="text-xs text-muted-foreground leading-6">
            هر پیامی که به ربات برسد — حتی یک نقطه — عیناً به این کانال فوروارد می‌شود؛ هیچ پیامی گم نمی‌شود.
            ربات را ادمین کانال کن. راه سریع: از داخل ربات، یک پیام از کانالت را به ربات فوروارد کن تا خودش پیشنهاد ثبتش را بدهد.
          </p>
        </div>

        {/* ارسال پیام عمومی به چنل */}
        <div className="rounded-lg border p-3 space-y-3">
          <p className="text-sm font-medium flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-sky-600" />
            ارسال پیام عمومی به چنل
          </p>
          <div className="space-y-2">
            <Label htmlFor="chan-subject">موضوع</Label>
            <Input
              id="chan-subject"
              value={chanSubject}
              onChange={(e) => setChanSubject(e.target.value)}
              placeholder="مثلاً: برنامهٔ این هفته"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="chan-body">متن</Label>
            <Textarea
              id="chan-body"
              value={chanBody}
              onChange={(e) => setChanBody(e.target.value)}
              className="min-h-20"
              placeholder="مثلاً: کلاس‌های پنج‌شنبه این هفته به ساعت ۶ منتقل می‌شود…"
            />
          </div>
          <Button
            onClick={sendToChannel}
            disabled={channelSending || !chanSubject.trim() || !chanBody.trim()}
            className="gap-1.5"
          >
            {channelSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
            ارسال به چنل
          </Button>
        </div>

        {/* ارسال مستقیم به شناسه‌های عددی تلگرام */}
        <div className="rounded-lg border p-3 space-y-3">
          <p className="text-sm font-medium flex items-center gap-2">
            <Hash className="w-4 h-4 text-sky-600" />
            ارسال مستقیم به شناسه‌های عددی تلگرام
          </p>
          <p className="text-xs text-muted-foreground leading-6">
            آیدی عددی هر کس را اینجا بگذار و پیام بفرست — لازم نیست شاگرد ثبت‌شدهٔ برنامه باشد.
            آیدی عددی از ربات <span dir="ltr" className="font-mono text-[11px]">@userinfobot</span> یا از
            «Settings → چت‌ها» تلگرام قابل برداشتن است. کاربر باید حداقل یک بار به رباتِ تو پیام داده باشد وگرنه
            تلگرام اجازهٔ ارسال نمی‌دهد.
          </p>
          <div className="space-y-2">
            <Label htmlFor="direct-ids">شناسه‌ها (با کاما یا خط جدید جدا کن)</Label>
            <Textarea
              id="direct-ids"
              dir="ltr"
              className="text-left font-mono text-xs min-h-16"
              value={directIds}
              onChange={(e) => {
                setDirectIds(e.target.value)
                setDirectResults(null)
              }}
              placeholder={'123456789\n987654321\n…'}
            />
            <p className="text-[11px] text-muted-foreground">
              تا {faDigits(50)} شناسه در هر نوبت — تکراری‌ها خودکار حذف می‌شوند.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="direct-subject">موضوع</Label>
            <Input
              id="direct-subject"
              value={directSubject}
              onChange={(e) => setDirectSubject(e.target.value)}
              placeholder="مثلاً: یادآوری کلاس فردا"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="direct-body">متن</Label>
            <Textarea
              id="direct-body"
              value={directBody}
              onChange={(e) => setDirectBody(e.target.value)}
              className="min-h-20"
              placeholder="مثلاً: سلام، کلاس فردا ساعت ۶ برگزار می‌شود…"
            />
          </div>
          <Button
            onClick={sendDirect}
            disabled={directSending || !directIds.trim() || !directSubject.trim() || !directBody.trim()}
            className="gap-1.5"
          >
            {directSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
            ارسال به شناسه‌ها
          </Button>

          {/* نتیجهٔ هر شناسه — موفق و ناموفق با دلیل */}
          {directResults && (
            <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5">
              <p className="text-xs font-medium">
                نتیجه: {faDigits(directResults.filter((r) => r.ok).length)} از {faDigits(directResults.length)} رسید
              </p>
              {directResults.map((r) => (
                <div key={r.chatId} className="flex items-start gap-2 text-xs">
                  {r.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-destructive shrink-0 mt-0.5" />
                  )}
                  <span dir="ltr" className="font-mono">{r.chatId}</span>
                  {!r.ok && r.errorFa && (
                    <span className="text-muted-foreground">— {r.errorFa}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

/** دفترچهٔ آیدی‌های دیده‌شده — جداشده تا تایپ‌کردن در فیلدهای ربات، لیست را دوباره رندر نکند */
const SeenChatsList = memo(function SeenChatsList({
  seen, teacherChatId, copiedId, onCopy, onSetTeacher,
}: {
  seen: TgSeenChat[]
  teacherChatId: string | null
  copiedId: string | null
  onCopy: (id: string) => void
  onSetTeacher: (id: string) => void
}) {
  if (seen.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">هنوز کسی به ربات پیام نداده است — لینک ربات را برای شاگردها بفرست.</p>
    )
  }
  return (
    <div className="space-y-1.5">
      {seen.map((s) => (
        <div key={s.chatId} className="flex items-center gap-2 text-xs rounded-md px-2 py-1.5 bg-muted/40">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">
              {s.name}
              {s.linked && (
                <Badge variant="outline" className="ms-1.5 text-[10px] border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800">
                  {s.linked}
                </Badge>
              )}
            </p>
            <p className="text-muted-foreground truncate font-mono" dir="ltr">{s.chatId}</p>
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onCopy(s.chatId)}
              className="h-7 px-2 text-xs gap-1"
            >
              {copiedId === s.chatId ? <CheckCircle2 className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copiedId === s.chatId ? 'کپی شد' : 'کپی آیدی'}
            </Button>
            {!s.linked && teacherChatId !== s.chatId && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSetTeacher(s.chatId)}
                className="h-7 px-2 text-xs gap-1 text-primary"
              >
                <UserRound className="w-3 h-3" />
                این خودم است
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
})

function DangerCard() {
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const [confirming, setConfirming] = useState<'wipe' | 'reseed' | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (mode: 'wipe' | 'reseed') => {
    setBusy(true)
    try {
      await api('/api/reset', { body: { mode } })
      await invalidate()
      toast({
        title: mode === 'wipe' ? 'همه داده‌ها پاک شد' : 'داده نمونه از نو ساخته شد',
      })
      setConfirming(null)
    } catch (e) {
      toast({ title: 'عملیات ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="rounded-xl border-destructive/30">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2 text-destructive">
          <AlertTriangle className="w-4 h-4" />
          ناحیه خطر
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          الان داده‌های نمونه داری. بعد از اینکه داده‌های واقعی‌ات را وارد کردی، از دکمه زیر برای شروع تمیز استفاده کن.
        </p>
        <Separator />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => setConfirming('reseed')}
            disabled={busy}
            className="gap-1.5"
          >
            <RefreshCcw className="w-4 h-4" />
            بازنشانی به داده نمونه
          </Button>
          <Button variant="destructive" onClick={() => setConfirming('wipe')} disabled={busy} className="gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            پاک کردن همه داده‌ها
          </Button>
        </div>

        {confirming && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-2">
            <p className="text-sm font-medium">
              {confirming === 'wipe'
                ? 'همه شاگردها، جلسات و تکالیف برای همیشه پاک شوند؟'
                : 'همه داده‌ها پاک و داده نمونه از نو ساخته شود؟'}
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="destructive" onClick={() => run(confirming)} disabled={busy}>
                {busy ? 'در حال انجام…' : 'بله، مطمئنم'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirming(null)}>
                انصراف
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** تبدیل کلید عمومی VAPID از base64url به آرایهٔ بایت — ورودی pushManager.subscribe */
function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4)
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i)
  }
  return output
}

/**
 * کارت «اعلان مرورگر» (Web Push):
 * تحویل تکلیف‌ها و اعلان‌ها حتی وقتی برنامه باز نیست روی همین دستگاه می‌آید.
 */
function PushCard() {
  const { toast } = useToast()
  const [permission, setPermission] = useState<NotificationPermission | null>(null)
  const [busy, setBusy] = useState(false)

  // مجوز فعلی مرورگر را بعد از mount می‌خوانیم تا خطای hydration نداشته باشیم
  // دور ۳۳ — خواندن و اعمال state خارج از چرخهٔ سینکِ رندر
  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      queueMicrotask(() => setPermission(Notification.permission))
    }
  }, [])

  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  const enabled = permission === 'granted'

  const enable = async () => {
    setBusy(true)
    try {
      if (!supported) {
        toast({
          title: 'مرورگرت اعلان ندارد',
          description: 'این مرورگر از اعلان وب (Web Push) پشتیبانی نمی‌کند؛ کروم یا فایرفاکس به‌روز امتحان کن.',
          variant: 'destructive',
        })
        return
      }
      // کلید عمومی سرور → اجازهٔ کاربر → اشتراک روی service worker
      const { publicKey } = await api<{ publicKey: string }>('/api/push', { method: 'GET' })
      let p = Notification.permission
      if (p !== 'granted') {
        p = await Notification.requestPermission()
        setPermission(p)
      }
      if (p !== 'granted') {
        toast({
          title: 'اجازهٔ اعلان داده نشد',
          description: 'از تنظیمات سایت در مرورگر (کنار نوار آدرس) اعلان را مجاز کن و دوباره بزن.',
          variant: 'destructive',
        })
        return
      }
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      })
      const json = sub.toJSON()
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        toast({ title: 'اشتراک اعلان ساخته نشد', variant: 'destructive' })
        return
      }
      await api('/api/push', {
        body: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
      })
      toast({
        title: 'اعلان‌ها فعال شد',
        description: 'حتی وقتی برنامه باز نیست، تحویل تکلیف‌ها به تو اطلاع داده می‌شود.',
      })
    } catch (e) {
      toast({ title: 'فعال‌سازی اعلان ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Bell className="w-4 h-4 text-primary" />
          اعلان مرورگر
          {enabled && (
            <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100">
              <CheckCircle2 className="w-3 h-3 ml-1" />
              فعال است
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground leading-7">
          مثل اعلان تلگرام، ولی روی همین مرورگر: تحویل تکلیف و نمره‌دهی‌ها بدون باز‌بودن برنامه به تو می‌رسد.
        </p>
        <Button onClick={enable} disabled={busy || enabled} className="gap-1.5">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
          {enabled ? 'فعال است' : 'فعال‌سازی اعلان مرورگر'}
        </Button>
        {permission === 'denied' && (
          <p className="text-xs text-amber-700 dark:text-amber-400 leading-6">
            اعلان این سایت در مرورگر رد شده — از تنظیمات سایت اجازهٔ Notification را بده و دوباره بزن.
          </p>
        )}
        {!supported && (
          <p className="text-xs text-muted-foreground leading-6">
            این مرورگر از اعلان وب پشتیبانی نمی‌کند.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * کارت «حساب‌های استاد» (حالت چند-استاد):
 * هر استاد فقط شاگردهای خودش را می‌بیند؛ استاد اصلی (بازِ بدون رمز) می‌تواند استاد اضافه یا حذف کند.
 */
function TeachersCard() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [adding, setAdding] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [loggingOut, setLoggingOut] = useState(false)

  // دور ۹ — قفل‌کردن حساب باز / تغییر رمز خودمان
  const [lockPw, setLockPw] = useState('')
  const [lockPw2, setLockPw2] = useState('')
  const [locking, setLocking] = useState(false)
  const [oldPw, setOldPw] = useState('')

  // دور ۹ — ریست رمز استاد دیگر (مالک)
  const [resettingId, setResettingId] = useState<string | null>(null)
  const [resetPw, setResetPw] = useState('')

  const teachers = data?.teachers ?? []
  const currentId = data?.currentTeacher?.id ?? null
  const currentHasPassword = data?.currentTeacher?.hasPassword ?? false

  const add = async () => {
    setAdding(true)
    try {
      await api('/api/auth', { body: { action: 'add', name: name.trim(), password } })
      setName('')
      setPassword('')
      await invalidate()
      toast({ title: 'استاد اضافه شد', description: 'او از این به بعد با همین نام و رمز وارد می‌شود.' })
    } catch (e) {
      toast({ title: 'افزودن ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setAdding(false)
    }
  }

  const remove = async (t: TeacherDTO) => {
    setRemovingId(t.id)
    try {
      await api('/api/auth', { body: { action: 'remove', id: t.id } })
      await invalidate()
      toast({ title: `${t.name} حذف شد`, description: 'شاگردهایش به استاد اصلی برگشتند.' })
    } catch (e) {
      toast({ title: 'حذف ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setRemovingId(null)
    }
  }

  // قفل‌کردن حساب باز یا تغییر رمز حساب جاری
  const savePassword = async () => {
    setLocking(true)
    try {
      const r = await api<{ wasOpen?: boolean }>('/api/auth', {
        body: currentHasPassword
          ? { action: 'set-password', oldPassword: oldPw, newPassword: lockPw }
          : { action: 'set-password', newPassword: lockPw },
      })
      setLockPw('')
      setLockPw2('')
      setOldPw('')
      await invalidate()
      toast({
        title: currentHasPassword ? 'رمز تغییر کرد' : 'حساب با رمز قفل شد',
        description: r.wasOpen
          ? 'از این به بعد ورود فقط با همین رمز ممکن است — این مرورگر واردِ ماند، بقیه صفحهٔ ورود می‌بینند.'
          : 'رمز جدید برای ورود بعدی فعال شد.',
      })
    } catch (e) {
      toast({ title: 'ذخیرهٔ رمز ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setLocking(false)
    }
  }

  const resetPassword = async (t: TeacherDTO) => {
    setResettingId(t.id)
    try {
      await api('/api/auth', { body: { action: 'reset-password', id: t.id, newPassword: resetPw } })
      setResetPw('')
      setResettingId(null)
      await invalidate()
      toast({ title: `رمز «${t.name}» ریست شد`, description: 'رمز جدید را به او برسان.' })
    } catch (e) {
      toast({ title: 'ریست ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
      setResettingId(null)
    }
  }

  const logout = async () => {
    setLoggingOut(true)
    try {
      await api('/api/auth', { body: { action: 'logout' } })
      // دور ۳۳ (مرحلهٔ ۳۰) — توکن‌های شاگردِ این نشت پس از خروج فراموش می‌شوند
      clearStudentTokensCache()
      await invalidate()
      toast({
        title: 'خارج شدی',
        description: 'اگر استادِ باز بدون رمز باشد برنامه خودش ادامه می‌دهد؛ وگرنه صفحهٔ ورود می‌آید.',
      })
    } catch (e) {
      toast({ title: 'خروج ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <UsersRound className="w-4 h-4 text-primary" />
          حساب‌های استاد
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground leading-7">
          اگر چند استاد از یک برنامه استفاده می‌کنند، برای هرکدام حساب جدا بساز.
          شاگردهای هر استاد فقط برای خودش نمایش داده می‌شوند.
        </p>

        {isLoading ? (
          <p className="text-xs text-muted-foreground">در حال بارگذاری…</p>
        ) : (
          <div className="rounded-lg border divide-y">
            {teachers.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className="text-sm font-medium truncate">{t.name}</span>
                  {t.hasPassword && <Badge variant="secondary">رمز‌دار</Badge>}
                  {currentId === t.id && (
                    <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100">
                      استاد جاری
                    </Badge>
                  )}
                </div>
                {t.hasPassword && currentId !== t.id && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {resettingId === t.id ? (
                      <>
                        <Input
                          type="password"
                          className="w-32 h-7 text-xs"
                          value={resetPw}
                          onChange={(e) => setResetPw(e.target.value)}
                          placeholder="رمز جدید"
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => resetPassword(t)}
                          disabled={resetPw.length < 4}
                          className="h-7 gap-1"
                        >
                          تأیید
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => { setResettingId(t.id); setResetPw('') }}
                        className="gap-1.5"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        ریست رمز
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => remove(t)}
                      disabled={removingId === t.id}
                      className="text-destructive hover:text-destructive gap-1.5"
                    >
                      {removingId === t.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      حذف
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="new-teacher-name">افزودن استاد</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="new-teacher-name"
              className="min-w-36 flex-1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="نام استاد جدید"
            />
            <Input
              type="password"
              className="min-w-36 flex-1"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="رمز (حداقل ۴ نویسه)"
            />
            <Button onClick={add} disabled={adding || !name.trim() || password.length < 4} className="gap-1.5 shrink-0">
              {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              افزودن
            </Button>
          </div>
          <p className="text-xs text-muted-foreground leading-6">
            افزودن و حذف استاد و ریست رمز فقط از حساب اصلی (مالک) ممکن است.
          </p>
        </div>

        {/* دور ۹ — قفل‌کردن حساب باز با رمز / تغییر رمز حساب جاری */}
        <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 p-3 space-y-2">
          <Label className="flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-amber-600" />
            {currentHasPassword ? 'تغییر رمز این حساب' : 'قفل‌کردن حساب با رمز'}
          </Label>
          {currentHasPassword && (
            <Input
              type="password"
              value={oldPw}
              onChange={(e) => setOldPw(e.target.value)}
              placeholder="رمز کنونی"
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Input
              type="password"
              className="min-w-36 flex-1"
              value={lockPw}
              onChange={(e) => setLockPw(e.target.value)}
              placeholder={currentHasPassword ? 'رمز جدید' : 'رمز (حداقل ۴ نویسه)'}
            />
            {!currentHasPassword && (
              <Input
                type="password"
                className="min-w-36 flex-1"
                value={lockPw2}
                onChange={(e) => setLockPw2(e.target.value)}
                placeholder="تکرار رمز"
              />
            )}
            <Button
              onClick={savePassword}
              disabled={locking || lockPw.length < 4 || (!currentHasPassword && lockPw !== lockPw2)}
              className="gap-1.5 shrink-0"
            >
              {locking ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              {currentHasPassword ? 'تغییر رمز' : 'قفل‌کردن حساب'}
            </Button>
          </div>
          <p className="text-xs text-amber-700 dark:text-amber-400 leading-6">
            {currentHasPassword
              ? 'رمز جدید از ورود بعدی فعال می‌شود.'
              : 'تا وقتی رمز نگذاری، هر کسی که لینک این برنامه را داشته باشد بدون ورود استاد است. با قفل‌کردن، صفحهٔ ورود برای بقیه فعال می‌شود — این مرورگر واردِ می‌ماند.'}
          </p>
        </div>

        <Separator />
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground flex-1 min-w-52 leading-7">
            برای دیدن پنل استاد دیگر یا قفل‌کردن این دستگاه، از حساب فعلی خارج شو.
          </p>
          <Button onClick={logout} disabled={loggingOut} variant="outline" className="gap-1.5">
            {loggingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
            خروج / تغییر استاد
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** ساختار پاسخ GET /api/system-status */
interface SystemStatus {
  dbBytes: number
  uploads: { count: number; totalBytes: number }
  drive: { connected: boolean; fileCount: number }
  backups: {
    count: number
    totalBytes: number
    lastAt: string | null
    lastInfo: { at: string; fileName: string | null; uploadedToDrive: boolean; keptCount: number } | null
  }
  pushSubs: number
  ffmpeg: boolean
  counts: { students: number; sessions: number; tasks: number; submissions: number; attachments: number }
}

/** حجم فایل با رقم فارسی: بایت / کیلوبایت / مگابایت */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${faDigits(bytes)} بایت`
  const kb = bytes / 1024
  if (kb < 1024) return `${faDigits(Math.round(kb))} کیلوبایت`
  const mb = kb / 1024
  if (mb < 1024) return `${faDigits(mb.toFixed(1).replace('.', '٫'))} مگابایت`
  return `${faDigits((mb / 1024).toFixed(1).replace('.', '٫'))} گیگابایت`
}

function StatusItem({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium mt-0.5">{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-0.5 leading-5">{sub}</p>}
    </div>
  )
}

/** کارت «وضعیت سیستم» — سلامت کلی برنامه در یک نگاه (فقط نمایشی) */
function SystemStatusCard() {
  const [status, setStatus] = useState<SystemStatus | null>(null)
  const [failed, setFailed] = useState(false)

  // وضعیت سیستم هنگام باز شدن کارت یک بار خوانده می‌شود
  useEffect(() => {
    let alive = true
    api<SystemStatus>('/api/system-status', { method: 'GET' })
      .then((j) => {
        if (alive) setStatus(j)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Activity className="w-4 h-4 text-primary" />
          وضعیت سیستم
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {failed && <p className="text-sm text-destructive">دریافت وضعیت سیستم ناموفق بود.</p>}
        {!failed && !status && (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            در حال دریافت وضعیت…
          </p>
        )}
        {status && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <StatusItem label="حجم دیتابیس" value={formatBytes(status.dbBytes)} />
              <StatusItem
                label="فایل‌های ذخیره‌شده روی درایو"
                value={status.drive.connected ? `${faDigits(status.drive.fileCount)} فایل` : 'درایو وصل نیست'}
              />
              <StatusItem
                label="فایل‌های لوکال"
                value={`${faDigits(status.uploads.count)} فایل — ${formatBytes(status.uploads.totalBytes)}`}
              />
              <StatusItem
                label="بکاپ‌های خودکار"
                value={`${faDigits(status.backups.count)} نسخه — ${formatBytes(status.backups.totalBytes)}`}
                sub={
                  status.backups.lastAt
                    ? `آخرین: ${formatJalali(status.backups.lastAt)}${status.backups.lastInfo?.uploadedToDrive ? ' — ✓ روی درایو' : ''}`
                    : 'هنوز بکاپی ساخته نشده'
                }
              />
              <StatusItem label="اشتراک‌های اعلان" value={`${faDigits(status.pushSubs)} دستگاه`} />
              <StatusItem label="فشرده‌سازی صوت" value={status.ffmpeg ? 'فعال' : 'غیرفعال'} />
            </div>
            <Separator />
            <div className="flex flex-wrap gap-2">
              <Badge variant="secondary">{faDigits(status.counts.students)} شاگرد</Badge>
              <Badge variant="secondary">{faDigits(status.counts.sessions)} جلسه</Badge>
              <Badge variant="secondary">{faDigits(status.counts.tasks)} تکلیف</Badge>
              <Badge variant="secondary">{faDigits(status.counts.submissions)} تحویل</Badge>
              <Badge variant="secondary">{faDigits(status.counts.attachments)} پیوست</Badge>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * کارت «سینک لحظه‌ای ربات ↔ سایت» (نسخهٔ ۱۴):
 * هر ۲۰ ثانیه تازه می‌شود — نشان می‌دهد دادهٔ ربات و سایت چقدر تازه است.
 */
interface SyncStatusDto {
  ok: boolean
  sync: {
    enabled: boolean
    peer: string | null
    lastPushAt: number | null
    lastPullAt: number | null
    lastError: string | null
    pushedCount: number
    pulledCount: number
  }
}

function ago(ts: number | null): string {
  if (!ts) return 'هنوز'
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return `${faDigits(s)} ثانیه پیش`
  if (s < 3600) return `${faDigits(Math.round(s / 60))} دقیقه پیش`
  return `${faDigits(Math.round(s / 3600))} ساعت پیش`
}

function SyncStatusCard() {
  const [st, setSt] = useState<SyncStatusDto | null>(null)

  useEffect(() => {
    let alive = true
    const load = () => {
      fetch('/api/sync/status')
        .then((r) => r.json())
        .then((j) => {
          if (alive) setSt(j)
        })
        .catch(() => {})
    }
    load()
    const t = setInterval(load, 20_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  const s = st?.sync
  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <RefreshCw className="w-4 h-4 text-primary" />
          سینک لحظه‌ای ربات ↔ سایت
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {!s && <p className="text-sm text-muted-foreground">در حال دریافت…</p>}
        {s && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <StatusItem label="وضعیت" value={s.enabled ? 'فعال ✅' : 'غیرفعال'} />
              <StatusItem label="مقصد همگام‌سازی" value={s.peer ? new URL(s.peer).hostname : '—'} />
              <StatusItem label="آخرین ارسال از این نمونه" value={ago(s.lastPushAt)} />
              <StatusItem label="آخرین دریافت از نمونهٔ دیگر" value={ago(s.lastPullAt)} />
            </div>
            {s.lastError && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                آخرین خطا: {s.lastError} — تا وقتی خط برطرف شود خودش دوباره امتحان می‌کند.
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">
              هر تغییری — از ربات تلگرام یا از هر نسخه‌ای از سایت — چند ثانیه بعد در همه‌جا دیده می‌شود؛ چیزی حذف نمی‌شود.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
