'use client'

import { memo, useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gauge,
  Loader2,
  Megaphone,
  MessageSquare,
  Play,
  Radio,
  RefreshCcw,
  Save,
  Send,
  Shield,
  Trash2,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { api, useAppData } from '@/lib/client'
import { useToast } from '@/hooks/use-toast'
import { faDigits } from '@/lib/jalali'

/**
 * کارت «ابزارهای ربات» — نسخهٔ ۴:
 *  • سلامت ربات (۹۱): وب‌هوک/رله/صف اعلان/آمار API/آخرین خطاها
 *  • قابلیت‌ها (۸۶): روشن/خاموش‌کردن هر ویژگی
 *  • رمز دستورهای حساس (۸۹)
 *  • ارسال گروهی (۵۴) + پیام زمان‌دار (۵۶) + نظرسنجی عمومی (۵۹)
 *  • غریبه‌ها (۸۵) + لاگ رویدادها (۸۷)
 */

interface BotFeaturesState {
  weeklyChart: boolean
  playlist: boolean
  resourceSuggest: boolean
  streakGuard: boolean
  parentInstant: boolean
  birthday: boolean
  autoSessionSummary: boolean
  sessionSurvey: boolean
  pairNotify: boolean
  xpEnabled: boolean
}

const FEATURE_LABELS: { key: keyof BotFeaturesState; label: string; hint: string }[] = [
  { key: 'xpEnabled', label: 'امتیاز (XP) و نشان‌ها', hint: 'امتیازِ تحویل/تمرین + نشان‌های جدید' },
  { key: 'weeklyChart', label: 'نمودار هفتگی تمرین', hint: 'جمعه‌ها عکس نمودار ۲۸ روز اخیر' },
  { key: 'playlist', label: 'پلی‌لیست شنیداری هفتگی', hint: 'جمعه‌ها فهرست منابع صوتی' },
  { key: 'resourceSuggest', label: 'پیشنهاد منبع بر ضعف', hint: 'پیشنهاد منبع برای جاهای سخت/نمرهٔ پایین' },
  { key: 'streakGuard', label: 'نگهبان زنجیره', hint: 'شب‌ها: «زنجیره‌ات در خطر است»' },
  { key: 'parentInstant', label: 'اعلان لحظه‌ای والد', hint: 'تمرین/تحویل همان لحظه به والد' },
  { key: 'birthday', label: 'پیام تولد', hint: 'تبریک خودکار روز تولد شمسی' },
  { key: 'autoSessionSummary', label: 'خلاصهٔ جلسه + کارت تکلیف', hint: 'بعد از ثبت کلاس، خلاصه برای شاگرد' },
  { key: 'sessionSurvey', label: 'نظرسنجی پایان جلسه', hint: 'امتیاز ۱ تا ۵ بعد از هر کلاس' },
  { key: 'pairNotify', label: 'اعلان تمرین جفتی', hint: 'خبر و نتیجهٔ هم‌تمرین' },
]

interface HealthState {
  configured: boolean
  mode?: string
  teacherBound?: boolean
  pollAllowed?: boolean
  webhook?: { active: boolean; url: string | null; pendingCount: number; lastError: string | null; lastErrorAt: string | null }
  liveWebhookActive?: boolean | null
  relay?: { target: string | null; lastOkAt: string | null; failStreak: number; healthy: boolean | null }
  outbox?: { pending: number }
  scheduled?: { pending: number }
  usage?: { day: string; apiCalls: number; sent: number; failed: number }[]
  connected?: number
  parentsConnected?: number
  recentErrors?: BotEventDTO[]
  haEvents?: BotEventDTO[]
  lastEvents?: BotEventDTO[]
}

interface BotEventDTO {
  id: string
  kind: string
  chatId: string | null
  studentId: string | null
  title: string
  detail: string | null
  at: string
}

interface ScheduledDTO {
  id: string
  subject: string | null
  text: string
  at: string
  target: string
  studentId: string | null
  level: string | null
  sentAt: string | null
  sentCount: number
}

export function BotToolsCard() {
  const { toast } = useToast()
  const { data: appData } = useAppData()

  // ——— سلامت (۹۱) ———
  const [health, setHealth] = useState<HealthState | null>(null)
  const [healthLoading, setHealthLoading] = useState(false)

  // ——— قابلیت‌ها (۸۶) ———
  const [features, setFeatures] = useState<BotFeaturesState | null>(null)
  const [featuresSaving, setFeaturesSaving] = useState(false)

  // ——— رمز (۸۹) ———
  const [pin, setPin] = useState('')
  const [pinSaving, setPinSaving] = useState(false)

  // ——— ارسال گروهی (۵۴) ———
  const [bcSubject, setBcSubject] = useState('')
  const [bcBody, setBcBody] = useState('')
  const [bcParents, setBcParents] = useState(false)
  const [bcSending, setBcSending] = useState(false)

  // ——— ویدیوی یوتیوب برای همهٔ شاگردها (دور ۵۲) ———
  const [ytUrl, setYtUrl] = useState('')
  const [ytCaption, setYtCaption] = useState('')
  const [ytSending, setYtSending] = useState(false)

  // ——— پیام زمان‌دار (۵۶) ———
  const [scAt, setScAt] = useState('')
  const [scSubject, setScSubject] = useState('')
  const [scText, setScText] = useState('')
  const [scTarget, setScTarget] = useState('all')
  const [scStudentId, setScStudentId] = useState('')
  const [scSending, setScSending] = useState(false)
  const [scheduled, setScheduled] = useState<ScheduledDTO[] | null>(null)

  // ——— نظرسنجی (۵۹) ———
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptions, setPollOptions] = useState('')
  const [pollSending, setPollSending] = useState(false)

  // ——— غریبه‌ها و لاگ (۸۵/۸۷) ———
  const [eventsKind, setEventsKind] = useState('stranger')
  const [events, setEvents] = useState<BotEventDTO[] | null>(null)
  // شمارهٔ ترتیب درخواست‌ها: اگر کاربر سریع نوع گزارش را عوض کند، پاسخ قدیمی پاسخ تازه را بازنمی‌پیچاند
  const eventsSeq = useRef(0)

  const students = appData?.students || []

  const loadHealth = async () => {
    setHealthLoading(true)
    try {
      const j = await fetch('/api/telegram/health').then((r) => r.json())
      setHealth(j)
    } catch { /* مهم نیست */ } finally {
      setHealthLoading(false)
    }
  }

  const loadFeatures = async () => {
    try {
      const j = await api<{ features: BotFeaturesState; hasPin: boolean }>('/api/telegram', {
        body: { action: 'getFeatures' },
      })
      setFeatures(j.features)
    } catch { /* مهم نیست */ }
  }

  const loadScheduled = async () => {
    try {
      const j = await fetch('/api/telegram/schedule').then((r) => r.json())
      setScheduled([...(j.pending || []), ...(j.sent || [])].slice(0, 20))
    } catch { /* مهم نیست */ }
  }

  // بارگذاری اولیهٔ وضعیت ربات هنگام باز شدن کارت — بعد از تعریف بارگیرها تا قاعدهٔ immutability رعایت شود
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- فراخوانی بارگیرهای اولیه هنگام باز شدن کارت
    loadHealth()
    loadFeatures()
    loadScheduled()
  }, [])

  const loadEvents = async (kind: string) => {
    const seq = ++eventsSeq.current
    setEvents(null)
    try {
      const j = await fetch(`/api/telegram/events?kind=${encodeURIComponent(kind)}&take=40`).then((r) => r.json())
      if (seq !== eventsSeq.current) return // درخواست تازه‌تری در راه است — این پاسخ کهنه است
      setEvents(j.events || [])
    } catch { /* مهم نیست */ }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- بارگذاری گزارش رویدادها با تغییر نوعِ انتخابی
    if (eventsKind) void loadEvents(eventsKind)
  }, [eventsKind])

  const toggleFeature = async (key: keyof BotFeaturesState, value: boolean) => {
    if (!features) return
    const next = { ...features, [key]: value }
    setFeatures(next)
    setFeaturesSaving(true)
    try {
      await api('/api/telegram', { body: { action: 'saveFeatures', features: next } })
      toast({ title: value ? 'روشن شد' : 'خاموش شد' })
    } catch (e) {
      setFeatures(features)
      toast({ title: 'ذخیره ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setFeaturesSaving(false)
    }
  }

  const savePin = async () => {
    setPinSaving(true)
    try {
      const j = await api<{ hasPin: boolean }>('/api/telegram', {
        body: { action: 'setPin', pin: pin.trim() || null },
      })
      setPin('')
      toast({ title: j.hasPin ? 'رمز ذخیره شد' : 'رمز حذف شد', description: j.hasPin ? 'از این بعد /export فقط با رمز کار می‌کند.' : undefined })
    } catch (e) {
      toast({ title: 'ذخیره رمز ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setPinSaving(false)
    }
  }

  const sendBroadcast = async () => {
    if (!bcBody.trim()) {
      toast({ title: 'متن پیام را بنویس', variant: 'destructive' })
      return
    }
    setBcSending(true)
    try {
      const j = await api<{ sent: number; total: number }>('/api/telegram', {
        body: { action: 'broadcast', subject: bcSubject, body: bcBody, includeParents: bcParents },
      })
      toast({ title: `پیام گروهی رفت — ${faDigits(j.sent)} از ${faDigits(j.total)}` })
      setBcSubject('')
      setBcBody('')
      loadHealth()
    } catch (e) {
      toast({ title: 'ارسال گروهی ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setBcSending(false)
    }
  }

  // ——— ارسال ویدیوی یوتیوب به همه (دور ۵۲) ———
  // ویدیو در چتِ وبِ همهٔ شاگردها ثبت می‌شود (با پخش‌کنندهٔ تعبیه‌شده)
  // و وصل‌های تلگرام پیام با پیش‌نمایشِ تصویری می‌گیرند.
  const sendYouTube = async () => {
    if (!ytUrl.trim()) {
      toast({ title: 'لینک ویدیوی یوتیوب را بگذار', variant: 'destructive' })
      return
    }
    setYtSending(true)
    try {
      const j = await api<{ sent: number; webCount: number; total: number }>('/api/telegram', {
        body: { action: 'youtube', url: ytUrl.trim(), caption: ytCaption.trim() },
      })
      toast({
        title: `ویدیو رفت — ${faDigits(j.sent)} تلگرام + ${faDigits(j.webCount)} وب از ${faDigits(j.total)} شاگرد`,
        description: 'شاگردها در صفحهٔ خودشان ویدیو را همین‌جا پخش می‌کنند.',
      })
      setYtUrl('')
      setYtCaption('')
      loadHealth()
    } catch (e) {
      toast({ title: 'ارسال ویدیو ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setYtSending(false)
    }
  }

  const scheduleMessage = async () => {
    if (!scText.trim() || !scAt) {
      toast({ title: 'متن و زمان ارسال را کامل کن', variant: 'destructive' })
      return
    }
    if (scTarget === 'student' && !scStudentId) {
      toast({ title: 'شاگرد را انتخاب کن', variant: 'destructive' })
      return
    }
    setScSending(true)
    try {
      await api('/api/telegram/schedule', {
        body: {
          subject: scSubject,
          text: scText,
          at: new Date(scAt).toISOString(),
          target: scTarget,
          studentId: scTarget === 'student' ? scStudentId : undefined,
        },
      })
      toast({ title: 'پیام زمان‌دار ثبت شد', description: 'در ساعت مقرر خودکار ارسال می‌شود (دقت ~۵ دقیقه).' })
      setScText('')
      setScSubject('')
      setScAt('')
      loadScheduled()
    } catch (e) {
      toast({ title: 'ثبت ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setScSending(false)
    }
  }

  const cancelScheduled = async (id: string) => {
    try {
      await api(`/api/telegram/schedule?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      loadScheduled()
      toast({ title: 'لغو شد' })
    } catch (e) {
      toast({ title: 'لغو ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

  const sendPoll = async () => {
    const options = pollOptions.split(/\n+/).map((o) => o.trim()).filter(Boolean)
    if (!pollQuestion.trim() || options.length < 2) {
      toast({ title: 'سؤال و حداقل ۲ گزینه لازم است (هر گزینه یک خط)', variant: 'destructive' })
      return
    }
    setPollSending(true)
    try {
      const j = await api<{ sent: number; total: number }>('/api/telegram', {
        body: { action: 'poll', question: pollQuestion, options },
      })
      toast({ title: `نظرسنجی رفت — ${faDigits(j.sent)} شاگرد`, description: 'آرا خودکار در تلگرام جمع می‌شوند.' })
      setPollQuestion('')
      setPollOptions('')
    } catch (e) {
      toast({ title: 'ارسال نظرسنجی ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setPollSending(false)
    }
  }

  const todayUsage = health?.usage?.[0]

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Radio className="w-4 h-4 text-violet-500" />
          ابزارهای ربات (نسخهٔ ۴)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* ——— سلامت ربات (۹۱) ——— */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Activity className="w-4 h-4 text-emerald-500" />
              سلامت ربات
            </div>
            <Button variant="outline" size="sm" onClick={loadHealth} disabled={healthLoading}>
              {healthLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}
            </Button>
          </div>
          {health && health.configured ? (
            <div className="text-sm space-y-1.5 rounded-lg border p-3 bg-muted/30">
              <div className="flex flex-wrap gap-2">
                <Badge variant={health.webhook?.active ? 'default' : 'secondary'}>
                  {health.webhook?.active ? 'دریافت آنی (وب‌هوک)' : 'دریافت دوره‌ای (Poll)'}
                </Badge>
                {/* دور ۵۳ — ربات استاد را می‌شناسد یا هنوز غریبه؟ */}
                <Badge variant={health.teacherBound ? 'default' : 'destructive'}>
                  {health.teacherBound ? 'ربات استاد را می‌شناسد' : 'ربات استاد را نشناخده — تنظیمات ← ربات تلگرام'}
                </Badge>
                <Badge variant="outline">
                  {health.mode === 'public' ? 'نسخهٔ ابری' : 'نسخهٔ اصلی'} · {faDigits(health.connected || 0)} شاگرد وصل
                </Badge>
                {health.outbox && health.outbox.pending > 0 ? (
                  <Badge variant="secondary">{faDigits(health.outbox.pending)} در صف تحویل مجدد</Badge>
                ) : null}
                {health.scheduled && health.scheduled.pending > 0 ? (
                  <Badge variant="secondary">{faDigits(health.scheduled.pending)} پیام زمان‌دار</Badge>
                ) : null}
              </div>
              {health.relay && health.relay.healthy !== null ? (
                <div className="text-xs text-muted-foreground">
                  رلهٔ آپدیت‌ها به نمونهٔ اصلی: {health.relay.healthy ? 'سالم' : 'قطع'} — آخرین پاسخ:{' '}
                  {health.relay.lastOkAt ? new Date(health.relay.lastOkAt).toLocaleTimeString('fa-IR') : 'نامعلوم'}
                </div>
              ) : null}
              {todayUsage ? (
                <div className="text-xs text-muted-foreground flex items-center gap-1">
                  <Gauge className="w-3.5 h-3.5" />
                  امروز: {faDigits(todayUsage.sent)} پیام موفق، {faDigits(todayUsage.failed)} ناموفق،{' '}
                  {faDigits(todayUsage.apiCalls)} فراخوان API
                </div>
              ) : null}
              {health.webhook?.lastError ? (
                <div className="text-xs text-destructive flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  آخرین خطای تلگرام: {health.webhook.lastError}
                </div>
              ) : null}
              {health.recentErrors && health.recentErrors.length > 0 ? (
                <div className="text-xs text-muted-foreground">
                  آخرین رویداد خطا: {health.recentErrors[0]?.title}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">اول ربات تلگرام را در کارت بالا تنظیم کن.</p>
          )}
        </div>

        <Separator />

        {/* ——— قابلیت‌ها (۸۶) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <Gauge className="w-4 h-4 text-violet-500" />
            قابلیت‌های ربات {featuresSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          </div>
          {features ? (
            <div className="space-y-2">
              {FEATURE_LABELS.map((f) => (
                <div key={f.key} className="flex items-center justify-between gap-3 rounded-lg border p-2.5">
                  <div className="min-w-0">
                    <div className="text-sm">{f.label}</div>
                    <div className="text-xs text-muted-foreground truncate">{f.hint}</div>
                  </div>
                  <Switch
                    checked={features[f.key]}
                    onCheckedChange={(v) => toggleFeature(f.key, v)}
                    disabled={featuresSaving}
                  />
                </div>
              ))}
            </div>
          ) : (
            <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
          )}
        </div>

        <Separator />

        {/* ——— رمز دستورهای حساس (۸۹) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <Shield className="w-4 h-4 text-amber-500" />
            رمز دستورهای حساس (/export)
          </div>
          <div className="flex gap-2">
            <Input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/[^0-9۰-۹]/g, '').slice(0, 6))}
              placeholder="۴ تا ۶ رقم (خالی = حذف رمز)"
              inputMode="numeric"
              dir="ltr"
              className="max-w-44"
            />
            <Button size="sm" onClick={savePin} disabled={pinSaving} title="خالی = حذف رمز">
              {pinSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">رمز فقط هش‌شده ذخیره می‌شود — متنش هرجا ثبت نمی‌شود.</p>
        </div>

        <Separator />

        {/* ——— ارسال گروهی (۵۴) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-sky-500" />
            پیام گروهی به همهٔ شاگردها
          </div>
          <Input value={bcSubject} onChange={(e) => setBcSubject(e.target.value)} placeholder="موضوع (اختیاری)" maxLength={200} />
          <Textarea
            value={bcBody}
            onChange={(e) => setBcBody(e.target.value)}
            placeholder="متن پیام برای همهٔ شاگردان وصل‌شده…"
            rows={3}
            maxLength={4000}
          />
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={bcParents} onChange={(e) => setBcParents(e.target.checked)} className="accent-violet-600" />
              والدین هم بگیرند
            </label>
            <Button size="sm" onClick={sendBroadcast} disabled={bcSending}>
              {bcSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              ارسال گروهی
            </Button>
          </div>
        </div>

        <Separator />

        {/* ——— ویدیوی یوتیوب برای همه (دور ۵۲) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <Play className="w-4 h-4 text-red-500" />
            ارسال ویدیوی یوتیوب به همهٔ شاگردها
          </div>
          <Input
            value={ytUrl}
            onChange={(e) => setYtUrl(e.target.value)}
            dir="ltr"
            placeholder="https://www.youtube.com/watch?v=… یا youtu.be/…"
            maxLength={600}
          />
          <Input
            value={ytCaption}
            onChange={(e) => setYtCaption(e.target.value)}
            placeholder="توضیح کوتاه (اختیاری) — مثلاً: تمرین شنیداری درس ۵"
            maxLength={500}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground leading-4">
              در صفحهٔ وبِ شاگرد پخش‌کننده می‌نشیند؛ تلگرامِ وصل‌ها پیش‌نمایش تصویری می‌گیرد.
            </span>
            <Button size="sm" onClick={sendYouTube} disabled={ytSending || !ytUrl.trim()} className="shrink-0">
              {ytSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              ارسال ویدیو
            </Button>
          </div>
        </div>

        <Separator />

        {/* ——— پیام زمان‌دار (۵۶) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <Clock className="w-4 h-4 text-rose-500" />
            پیام زمان‌دار
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">زمان ارسال</Label>
              <Input type="datetime-local" value={scAt} onChange={(e) => setScAt(e.target.value)} dir="ltr" />
            </div>
            <div>
              <Label className="text-xs">گیرنده</Label>
              <Select value={scTarget} onValueChange={setScTarget}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">همهٔ شاگردها</SelectItem>
                  <SelectItem value="student">یک شاگرد</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {scTarget === 'student' ? (
            <Select value={scStudentId} onValueChange={setScStudentId}>
              <SelectTrigger>
                <SelectValue placeholder="شاگرد را انتخاب کن" />
              </SelectTrigger>
              <SelectContent>
                {students.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Input value={scSubject} onChange={(e) => setScSubject(e.target.value)} placeholder="موضوع (اختیاری)" maxLength={200} />
          <Textarea value={scText} onChange={(e) => setScText(e.target.value)} placeholder="متن پیام…" rows={2} maxLength={4000} />
          <Button size="sm" onClick={scheduleMessage} disabled={scSending}>
            {scSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />}
            زمان‌بندی
          </Button>
          {scheduled && scheduled.length > 0 ? (
            <div className="text-sm space-y-1.5 rounded-lg border p-2.5 bg-muted/30">
              {scheduled.slice(0, 6).map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className={m.sentAt ? 'text-muted-foreground line-through' : ''}>
                      {m.subject || m.text.slice(0, 30)} — {new Date(m.at).toLocaleString('fa-IR')}
                    </span>
                    {m.sentAt ? (
                      <span className="text-emerald-600"> ({faDigits(m.sentCount)} نفر گرفتند)</span>
                    ) : null}
                  </div>
                  {!m.sentAt ? (
                    <Button variant="ghost" size="sm" onClick={() => cancelScheduled(m.id)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <Separator />

        {/* ——— نظرسنجی عمومی (۵۹) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-cyan-500" />
            نظرسنجی عمومی
          </div>
          <Input value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} placeholder="سؤال (مثلاً: کلاس‌های جمعه خوب است؟)" maxLength={300} />
          <Textarea
            value={pollOptions}
            onChange={(e) => setPollOptions(e.target.value)}
            placeholder={'گزینه‌ها — هر خط یک گزینه:\nبله\nنه\nخودم پیام می‌دهم'}
            rows={3}
            maxLength={1000}
          />
          <Button size="sm" onClick={sendPoll} disabled={pollSending}>
            {pollSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            ارسال نظرسنجی
          </Button>
        </div>

        <Separator />

        {/* ——— غریبه‌ها + لاگ (۸۵/۸۷) ——— */}
        <div className="space-y-2">
          <div className="text-sm font-medium flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-orange-500" />
            گزارش‌های ربات
          </div>
          <Select value={eventsKind} onValueChange={setEventsKind}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="stranger">غریبه‌ها (پیام غیرشاگرد)</SelectItem>
              <SelectItem value="info">رخدادها</SelectItem>
              <SelectItem value="spam">اسپم</SelectItem>
              <SelectItem value="error">خطاها</SelectItem>
              <SelectItem value="ha">سوئیچ‌های همیشه‌آنلاین</SelectItem>
              <SelectItem value="survey">نظرسنجی‌ها</SelectItem>
              <SelectItem value="ext">درخواست‌های تمدید</SelectItem>
              <SelectItem value="outbox">صف تحویل مجدد</SelectItem>
            </SelectContent>
          </Select>
          {events === null ? (
            <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
          ) : events.length === 0 ? (
            <p className="text-sm text-muted-foreground">چیزی ثبت نشده — تمیز است.</p>
          ) : (
            <EventsList events={events} />
          )}
        </div>
      </CardContent>
    </Card>
  )
}

/** فهرست رویدادهای ربات — جداشده تا تایپ‌کردن در فیلدهای کارت، این لیست را دوباره رندر نکند */
const EventsList = memo(function EventsList({ events }: { events: BotEventDTO[] }) {
  return (
    <div className="text-sm space-y-1.5 rounded-lg border p-2.5 bg-muted/30 max-h-56 overflow-y-auto">
      {events.map((ev) => (
        <div key={ev.id} className="text-xs">
          <span className="text-muted-foreground">{new Date(ev.at).toLocaleString('fa-IR')}</span>{' '}
          <span dir="auto">{ev.title}</span>
          {ev.detail ? <span className="text-muted-foreground"> — {ev.detail}</span> : null}
        </div>
      ))}
    </div>
  )
})
