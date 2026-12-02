'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  Globe,
  HardDriveDownload,
  Link2,
  Loader2,
  Mail,
  Plug,
  PlugZap,
  RefreshCcw,
  Save,
  Send,
  Unplug,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { useAppData, useInvalidate, api } from '@/lib/client'
import { useToast } from '@/hooks/use-toast'
import { faDigits } from '@/lib/jalali'
import { isInternalUrl, isValidHttpUrl } from '@/lib/url'

export default function SettingsView() {
  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <PublicLinkCard />
      <TeacherNameCard />
      <EmailCard />
      <TelegramCard />
      <DriveCard />
      <ExportCard />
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

  const configured = data?.settings.smtpConfigured

  const save = async (test = false) => {
    setSaving(true)
    try {
      await api('/api/settings', {
        body: { smtp: { host, port: parseInt(port, 10) || 465, user, pass, from: user } },
      })
      await invalidate()
      if (test) {
        setTesting(true)
        const r = await api<{ ok: boolean; error?: string }>('/api/settings/test-smtp', {
          body: { host, port: parseInt(port, 10) || 465, user, pass, from: user },
        })
        if (r.ok) toast({ title: 'اتصال جیمیل برقرار است', description: 'تکالیف از این به بعد خودکار ایمیل می‌شوند.' })
        else toast({ title: 'اتصال ناموفق', description: r.error, variant: 'destructive' })
        setTesting(false)
      } else {
        toast({ title: 'تنظیمات ایمیل ذخیره شد' })
      }
    } catch (e) {
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setSaving(false)
      setTesting(false)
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
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [backing, setBacking] = useState(false)
  const [copied, setCopied] = useState(false)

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
      await api('/api/settings', { body: { drive: { clientId, clientSecret } } })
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
                <li>به «APIs &amp; Services &gt; OAuth consent screen» برو؛ نوع External را انتخاب و فقط ایمیل خودت را به عنوان Test user اضافه کن.</li>
                <li>
                  در «APIs &amp; Services &gt; Credentials» یک <b>OAuth Client ID</b> از نوع Web application بساز.
                </li>
                <li>در فیلد «Authorized redirect URIs» آدرس کپی‌شده بالا را بگذار.</li>
                <li>Client ID و Client Secret ساخته‌شده را در فرم زیر وارد کن.</li>
              </ol>
            </details>

            <div className="grid gap-3">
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
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={saveCreds} disabled={saving} variant="outline" className="gap-1.5">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                ذخیره کلیدها
              </Button>
              {configured && (
                <Button onClick={connect} disabled={connecting} className="gap-1.5">
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
                  اتصال به گوگل درایو
                </Button>
              )}
            </div>
          </>
        )}

        {connected && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={backup} disabled={backing} className="gap-1.5">
              {backing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
              بکاپ در درایو
            </Button>
            <Button onClick={disconnect} variant="outline" className="gap-1.5">
              <Unplug className="w-4 h-4" />
              قطع اتصال
            </Button>
          </div>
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
          <Button onClick={() => { window.open('/api/export/xlsx', '_blank'); toast({ title: 'فایل اکسل کامل ساخته شد', description: 'شاگردها، جلسات، تکالیف، تحویلیها و خلاصه — با شیتهای جدا.' }) }} className="gap-1.5">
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
function TelegramCard() {
  const invalidate = useInvalidate()
  const { toast } = useToast()

  interface TgStatus {
    configured: boolean
    botValid: boolean
    botUsername: string | null
    teacherChatId: string | null
    notifySubmissions: boolean
    notifyChecks: boolean
    connectedStudents: number
  }
  const [status, setStatus] = useState<TgStatus | null>(null)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [unmatched, setUnmatched] = useState<{ chatId: string; chatName: string; text: string }[]>([])
  const [matched, setMatched] = useState<string[]>([])

  // بارگذاری وضعیت ربات هنگام باز شدن کارت
  useEffect(() => {
    loadStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadStatus = async () => {
    try {
      const j = await fetch('/api/telegram').then((r) => r.json())
      setStatus(j)
    } catch { /* مهم نیست */ }
  }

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
      const j = await api<{ matched: string[]; unmatched: { chatId: string; chatName: string; text: string }[] }>('/api/telegram', {
        body: { action: 'sync' },
      })
      setMatched(j.matched)
      setUnmatched(j.unmatched)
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

  const setTeacherChat = async (chatId: string) => {
    try {
      await api('/api/telegram', { body: { action: 'setTeacherChat', chatId } })
      await loadStatus()
      setUnmatched([])
      toast({ title: 'گفتگوی استاد ثبت شد', description: 'از این به بعد اعلان تحویل تکلیف‌ها همینجا می‌آید.' })
    } catch (e) {
      toast({ title: 'ثبت ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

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
              </p>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                برای اعلان تحویل‌ها: به ربات یک پیام بده (مثلاً /start) بعد «همگام‌سازی» را بزن و گفتگوی خودت را انتخاب کن.
              </p>
            )}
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
      </CardContent>
    </Card>
  )
}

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
