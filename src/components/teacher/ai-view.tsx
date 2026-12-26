'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot, Brain, Check, Copy, GraduationCap, Languages, Loader2, PenLine, Settings2,
  Sparkles, Wand2, X, Zap, LineChart, ShieldAlert, Users, FileText, Lightbulb, BookOpen,
  Camera, Gamepad2, Music, Globe, Rocket, Send, ThumbsUp, ThumbsDown, CalendarDays, Eraser,
  ClipboardList, Newspaper, NotebookPen, RefreshCw, Trash2, Target, UserPlus,
  ShieldCheck, ExternalLink, KeyRound,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { api, toastError, useAppData } from '@/lib/client'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'

/**
 * تب دستیار هوشمند (نسخهٔ ۶) — ۲۵ مولد، گفتگوی کوپایلوت، صف بازبینی،
 * بینایی (عکس)، آمار مصرف و بازخورد کیفیت.
 */

interface AIJob {
  id: string; kind: string; studentName: string | null; prompt: string; output: string | null
  status: string; action: string | null; applied: string | null; error: string | null
  feedback: number | null; durationMs: number | null; at: string
}

interface ProviderHealth {
  id: string
  label: string
  keyless: boolean
  configured: boolean
  keyMask: string
  docsUrl: string
  note: string
  breakerOpen: boolean
  breakerSeconds: number
  okCount: number
  failCount: number
  lastOkAt: number | null
  lastError: string | null
  lastLatencyMs: number | null
  docsLabel?: string
  /** راهنمای فارسی رفع خطا (نسخهٔ ۲۵) */
  hint?: string
  /** هشدار فرمت کلید (نسخهٔ ۲۵) */
  keyWarning?: string
}

/** وضعیت مسیر خروج سرور (نسخهٔ ۲۵ — لایهٔ Vertex: دور ۱۶) */
interface EgressInfo {
  at: number
  ipMasked: string
  country: string
  city: string
  googleAi: { reachable: boolean; regionBlocked: boolean; status: number | null }
  googleApis: { reachable: boolean; status: number | null }
  telegram: { reachable: boolean; status: number | null }
  /** مسیر دوم Gemini — Vertex express با همان کلید (دور ۱۶) */
  vertexAI?: { checked: boolean; status: number | null; usable: boolean; needsEnable: boolean; needsBilling?: boolean }
  note: string
}

interface AIData {
  autonomy: 'suggest' | 'auto'
  dailyLimit: number
  feedbackStrictness: 'lenient' | 'balanced' | 'strict'
  feedbackApprovalEnabled: boolean
  studentChatEnabled: boolean // منسوخ (نسخهٔ ۲۶) — همیشه false
  diarioLimits?: { minLen: number; maxLen: number; dailyCount: number; scopeNote: string; maxWords?: number; minWords?: number }
  dailyQuizEnabled: boolean
  diarioNudgeEnabled: boolean
  usage: { count: number; limit: number }
  stats: {
    days: { day: string; count: number }[]
    byKind: { kind: string; count: number }[]
    avgMs: number
    errorRate: number
    helpful: number
    unhelpful: number
  }
  jobs: AIJob[]
  queueCount: number
  providers?: ProviderHealth[]
}

type Field = 'student' | 'topics' | 'topic' | 'text' | 'count' | 'level' | 'mistakes' | 'direction' | 'type' | 'occasion' | 'durationMin'

const GENERATORS: { kind: string; label: string; icon: React.ComponentType<{ className?: string }>; fields: Field[]; hint: string }[] = [
  // ——— درس و برنامه‌ریزی ———
  { kind: 'lesson_plan', label: 'طرح درس', icon: PenLine, fields: ['topics', 'level', 'durationMin'], hint: 'طرح درس کامل جلسه با تایم‌بندی دقیقه‌ای' },
  { kind: 'curriculum', label: 'سرفصل دوره', icon: CalendarDays, fields: ['topic', 'level', 'count'], hint: 'count = تعداد جلسات (۴ تا ۱۲) — برنامهٔ کل ترم' },
  { kind: 'exercise', label: 'تمرین', icon: BookOpen, fields: ['student', 'topic', 'level', 'count'], hint: 'تمرین شخصی‌سازی‌شده برای شاگرد انتخابی' },
  { kind: 'homework', label: 'تکلیف خودکار', icon: ClipboardList, fields: ['student', 'topics'], hint: 'از محتوای جلسهٔ اخیر شاگرد — قابل اعمال به‌صورت تکلیف واقعی' },
  { kind: 'personal_practice', label: 'تمرین شخصی از غلط‌ها', icon: Target, fields: ['student'], hint: 'از الگوهای خطای متن‌های روزانهٔ شاگرد — در محدودهٔ تدریس‌شده، قابل اعمال به‌صورت تکلیف' },
  { kind: 'exam_gen', label: 'آزمون از محتوا', icon: GraduationCap, fields: ['topics', 'level', 'count'], hint: 'سؤال‌ها به بانک قابل افزودن‌اند' },
  { kind: 'dele', label: 'تمرین DELE', icon: Rocket, fields: ['level', 'type'], hint: 'type = مهارت (lectura, expresión escrita…)' },
  // ——— مهارت‌ها ———
  { kind: 'flashcards', label: 'فلش‌کارت واژگان', icon: Zap, fields: ['student', 'topic', 'level', 'count'], hint: 'در حالت خودکار مستقیم برای شاگرد ساخته می‌شود' },
  { kind: 'writing', label: 'تصحیح نوشتار', icon: PenLine, fields: ['student', 'text', 'level'], hint: 'متن اسپانیایی شاگرد را بفرست' },
  { kind: 'speaking', label: 'ارزیابی گفتار', icon: Bot, fields: ['student', 'text', 'level'], hint: 'متن پیاده‌شدهٔ گفتار شاگرد' },
  { kind: 'pronunciation', label: 'دریل تلفظ', icon: Music, fields: ['student', 'mistakes', 'level'], hint: 'الگوهای خطای تلفظ؛ مثل r، j، ll' },
  { kind: 'roleplay', label: 'نقش‌آفرینی', icon: Gamepad2, fields: ['student', 'topic', 'level'], hint: 'سناریوی مکالمه برای کلاس' },
  { kind: 'game', label: 'بازی کلاسی', icon: Gamepad2, fields: ['topic', 'level', 'count'], hint: 'count = تعداد بازیکنان — بازی گفتاری گروهی' },
  { kind: 'song', label: 'فعالیت با آهنگ', icon: Music, fields: ['topic', 'level'], hint: 'topic = نام آهنگ اسپانیایی' },
  // ——— تحلیل ———
  { kind: 'grammar', label: 'تحلیل خطاهای گرامری', icon: ShieldAlert, fields: ['student', 'mistakes'], hint: 'اشتباهات پرتکرار را با ویرگول بنویس' },
  { kind: 'analysis', label: 'پروفایل یادگیری', icon: Brain, fields: ['student'], hint: 'نقاط قوت/ضعف، سبک یادگیری، سرعت' },
  { kind: 'trend', label: 'روند یادگیری', icon: LineChart, fields: ['student'], hint: 'روند صعودی/نزولی + بینش' },
  { kind: 'dropout', label: 'پیش‌بینی افت', icon: ShieldAlert, fields: ['student'], hint: 'سطح ریسک + اقدام پیشگیرانه' },
  { kind: 'batch_risk', label: 'اسکن ریسک همه', icon: ShieldAlert, fields: [], hint: 'اولویت‌بندی همهٔ شاگردها در یک جدول' },
  { kind: 'next_lesson', label: 'پیشنهاد جلسهٔ بعد', icon: Lightbulb, fields: ['student'], hint: 'بر اساس جلسات و تکالیف اخیر' },
  // ——— ارتباط و گزارش ———
  { kind: 'summary', label: 'خلاصهٔ جلسه', icon: FileText, fields: ['topics', 'text'], hint: 'text = یادداشت استاد' },
  { kind: 'parent_report', label: 'گزارش والدین', icon: Users, fields: ['student'], hint: 'از داده‌های واقعی شاگرد' },
  { kind: 'teacher_digest', label: 'هضم هفتگی من', icon: Newspaper, fields: [], hint: 'جمع‌بندی هفتهٔ کل کلاس برای استاد' },
  { kind: 'motivation', label: 'پیام انگیزشی', icon: Sparkles, fields: ['student', 'occasion'], hint: 'occasion = مناسبت (مثلاً رکورد جدید)' },
  { kind: 'waitlist_reply', label: 'پاسخ ثبت‌نام', icon: Send, fields: [], hint: 'پیش‌نویس پیام برای درخواست‌های لیست انتظار' },
  { kind: 'improve', label: 'بهبود متن', icon: PenLine, fields: ['text', 'type'], hint: 'type = لحن (حرفه‌ای، صمیمی، رسمی…)' },
  // ——— محتوا و ابزار ———
  { kind: 'translate', label: 'ترجمه', icon: Languages, fields: ['text', 'direction'], hint: 'اسپانیایی ↔ فارسی' },
  { kind: 'content', label: 'محتوای آموزشی', icon: BookOpen, fields: ['topic', 'level', 'type'], hint: 'type = متن کوتاه، گفتگو، داستان…' },
  { kind: 'material', label: 'هضم متن درسی', icon: Newspaper, fields: ['text', 'level'], hint: 'هر متن اسپانیایی → خلاصه + واژه + سؤال' },
  { kind: 'culture', label: 'نکتهٔ فرهنگی', icon: Globe, fields: ['topic', 'level'], hint: 'از دنیای اسپانیایی‌زبان — بدون کلیشه' },
]

const KIND_LABEL: Record<string, string> = Object.fromEntries(GENERATORS.map((g) => [g.kind, g.label]))

const QUICK_PROMPTS = [
  'برای این هفته چه فعالیتی برای شاگردهای سطح A2 پیشنهاد می‌دهی؟',
  'یک برنامهٔ مرور ۱۰ روزه قبل از آزمون میان‌ترم بنویس',
  'برای شاگردی که انگیزه‌اش کم شده چه کنم؟',
  'پیام خوش‌آمدگویی جدید برای شاگرد اول بنویس',
]

// ——— زنجیرهٔ پشتیبان هوش مصنوعی: AI هرگز قطع نشود (نسخهٔ ۱۳) ———
// موتور اصلی z-ai است؛ اگر قطع شود، سرویس‌های رایگان به‌ترتیب جواب می‌دهند.
// اولین سرویس (Pollinations) بدون هیچ کلیدی همیشه فعال است.
const FallbackChainCard = memo(function FallbackChainCard({ providers, refresh }: { providers: ProviderHealth[]; refresh: () => void }) {
  const { toast } = useToast()
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [egress, setEgress] = useState<EgressInfo | null>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/egress-check', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: EgressInfo | null) => { if (alive && d) setEgress(d) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const saveKey = async (id: string) => {
    const value = (inputs[id] || '').trim()
    if (!value) return
    setSavingId(id)
    try {
      await api('/api/ai', { body: { action: 'fallback_keys', keys: { [id]: value } } })
      toast({ title: `کلید ${id} ذخیره شد ✓` })
      setInputs((p) => ({ ...p, [id]: '' }))
      refresh()
    } catch (e) {
      toast(toastError(e, 'ذخیره نشد'))
    } finally {
      setSavingId(null)
    }
  }

  const clearKey = async (id: string) => {
    try {
      await api('/api/ai', { body: { action: 'fallback_keys', clear: [id] } })
      toast({ title: 'کلید حذف شد' })
      refresh()
    } catch (e) {
      toast(toastError(e, 'حذف نشد'))
    }
  }

  const testAll = async () => {
    setTesting(true)
    try {
      const t0 = Date.now()
      const r = await api<{ providers: ProviderHealth[] }>('/api/ai', { body: { action: 'test_providers' } })
      const list = r.providers || []
      const ok = list.filter((p) => p.lastOkAt && p.lastOkAt >= t0 - 2000).length
      const ready = list.filter((p) => p.configured).length
      toast({
        title: `${faDigits(ok)} از ${faDigits(ready)} سرویس آماده جواب داد`,
        variant: ok > 0 ? undefined : 'destructive',
      })
      refresh()
    } catch (e) {
      toast(toastError(e, 'تست انجام نشد'))
    } finally {
      setTesting(false)
    }
  }

  const dot = (p: ProviderHealth) =>
    p.breakerOpen ? 'bg-rose-500 animate-pulse'
    : p.configured && p.lastOkAt && (!p.lastError || p.okCount > 0) ? 'bg-emerald-500'
    : p.configured ? 'bg-amber-500'
    : 'bg-muted-foreground/30'

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center justify-between flex-wrap gap-2">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            زنجیرهٔ پشتیبان هوش مصنوعی — AI بدون قطعی
          </span>
          <Button variant="outline" size="sm" className="h-7 text-xs gap-1.5" onClick={testAll} disabled={testing}>
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            تست همهٔ سرویس‌ها
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="pb-4 space-y-2">
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          موتور اصلی مواظب پاسخ‌هاست؛ اگر موتور اصلی قطع شود یا جواب ندهد، این سرویس‌های رایگان یکی‌یکی جای او می‌نشینند —
          حتی وقتی هیچ کلیدی تنظیم نشده باشد (سرویس اول بدون کلید کار می‌کند). برای اطمینان صددرصدی، کلیدهای رایگان سرویس‌های
          بعدی را از لینکِ «دریافت کلید رایگان» بگیر و اینجا بگذار.
        </p>
        {egress && (
          <div className={`flex items-start gap-2 rounded-lg border p-2.5 text-[11px] ${egress.googleAi.regionBlocked ? (egress.vertexAI?.usable ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-300 bg-amber-50 text-amber-800') : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
            <Globe className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <b>مسیر خروج سرور:</b> {egress.country} / {egress.city} —
              {' '}Google AI {egress.googleAi.regionBlocked ? '⛔ منطقهٔ محدود' : egress.googleAi.reachable ? '✅ آزاد' : '❌ بی‌پاسخ'}
              {egress.vertexAI?.checked && (
                <span className="mr-1">— مسیر دوم (Vertex): {egress.vertexAI.usable ? '✅ فعال — Gemini با همین کلید جواب می‌دهد' : egress.vertexAI.needsBilling ? '🟡 API فعال شد — فقط صورت‌حساب پروژه (Billing) را در کنسول گوگل روشن کن' : egress.vertexAI.needsEnable ? '🟡 آماده — فقط «Vertex AI API» را در کنسول گوگل روشن کن' : `❌ جواب نداد (${egress.vertexAI.status ?? '—'})`}</span>
              )}
              {egress.googleAi.regionBlocked && !egress.vertexAI?.usable && (
                <span className="block mt-1">{egress.note} — کلید رایگان <a className="underline" href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">OpenRouter</a> هم مسیر سومِ خودکار است؛ در سرویس پایین ثبتش کن.</span>
              )}
            </div>
          </div>
        )}
        {providers.map((p) => (
          <div key={p.id} className="flex items-start gap-3 rounded-lg border p-3">
            <span className={`mt-1.5 h-2.5 w-2.5 rounded-full shrink-0 ${dot(p)}`} />
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-medium text-sm">{p.label}</span>
                <Badge variant="secondary" className="text-[10px]">{p.keyless ? 'بدون کلید' : `#${p.id}`}</Badge>
                {p.configured && p.keyMask && <Badge variant="outline" className="text-[10px] font-mono">{p.keyMask}</Badge>}
                {p.breakerOpen && <Badge variant="outline" className="text-[10px] text-rose-600">استراحت {faDigits(p.breakerSeconds)} ثانیه</Badge>}
                {!p.breakerOpen && p.lastOkAt && p.configured && (
                  <Badge variant="outline" className="text-[10px] text-emerald-600">
                    ✓ {p.lastLatencyMs ? `${faDigits(Math.round(p.lastLatencyMs / 100) / 10)}s` : ''}
                  </Badge>
                )}
                {p.keyless && !p.breakerOpen && !p.lastOkAt && <Badge variant="outline" className="text-[10px] text-emerald-600">همیشه آماده</Badge>}
                {p.keyWarning && <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300">فرمت کلید؟</Badge>}
              </div>
              <p className="text-[11px] text-muted-foreground">{p.note}</p>
              {p.keyWarning && (
                <p className="text-[11px] text-amber-600 leading-relaxed break-words">⚠️ {p.keyWarning}</p>
              )}
              {p.hint && !p.keyWarning && (
                <p className="text-[11px] text-violet-600 leading-relaxed break-words">💡 {p.hint}</p>
              )}
              {p.lastError && !p.hint && !p.keyWarning && (
                <p className="text-[10px] text-rose-500 truncate" title={p.lastError}>آخرین خطا: {p.lastError.slice(0, 90)}</p>
              )}
              <div className="flex items-center gap-1.5 flex-wrap">
                <a href={p.docsUrl} target="_blank" rel="noreferrer" className="text-[11px] text-violet-600 hover:underline inline-flex items-center gap-1">
                  {p.keyless ? (p.docsLabel || 'صفحهٔ سرویس') : 'دریافت کلید رایگان'} <ExternalLink className="w-3 h-3" />
                </a>
                <Input
                  type="password"
                  dir="ltr"
                  className="h-7 text-xs max-w-[220px]"
                  placeholder={p.keyless ? 'توکن رایگان = پاسخ نامحدود' : 'کلید API را اینجا بچسبان'}
                  value={inputs[p.id] || ''}
                  onChange={(e) => setInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') void saveKey(p.id) }}
                />
                <Button
                  variant="outline" size="sm" className="h-7 text-xs gap-1"
                  disabled={!((inputs[p.id] || '').trim()) || savingId === p.id}
                  onClick={() => void saveKey(p.id)}
                >
                  {savingId === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  ذخیره
                </Button>
                {p.configured && p.keyMask && (
                  <Button variant="ghost" size="sm" className="h-7 text-xs text-rose-600 hover:text-rose-700 gap-1" onClick={() => void clearKey(p.id)}>
                    <Trash2 className="w-3.5 h-3.5" /> حذف
                  </Button>
                )}
              </div>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
})

export default function AiView() {
  const { toast } = useToast()
  const qc = useQueryClient()
  const { data: appData } = useAppData()
  const [busy, setBusy] = useState(false)
  const [output, setOutput] = useState<string | null>(null)

  const { data } = useQuery<AIData>({
    queryKey: ['ai-jobs'],
    queryFn: async () => {
      const r = await fetch('/api/ai')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطا')
      return r.json()
    },
    refetchInterval: 30_000,
  })

  // آمار سریع متن‌های روزانه — برای نشانِ تب (تعداد امروز)
  const { data: diarioStats } = useQuery<{ stats: { today: number; total: number; avgScore: number | null; pendingCount: number } }>({
    queryKey: ['diario-feed'],
    queryFn: async () => {
      const r = await fetch('/api/daily-texts')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطا')
      return r.json()
    },
    refetchInterval: 60_000,
  })

  // پراپ‌های پایدار برای زیرکامپوننت‌های memo شده — با هر رندر دوباره ساخته نمی‌شوند
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['ai-jobs'] }), [qc])
  const providers = useMemo(() => data?.providers || [], [data])
  const studentsLite = useMemo(() => (appData?.students || []).map((s) => ({ id: s.id, name: s.name })), [appData])
  const studentsWithLevel = useMemo(
    () => (appData?.students || []).map((s) => ({ id: s.id, name: s.name, level: s.level })),
    [appData]
  )

  const queue = useMemo(() => (data?.jobs || []).filter((j) => j.status === 'done' && j.action && !j.applied), [data])
  const history = useMemo(() => (data?.jobs || []).filter((j) => !['chat', 'copilot', 'tts'].includes(j.kind)).slice(0, 25), [data])

  const setSettings = useCallback(async (payload: Record<string, unknown>) => {
    try {
      await api('/api/ai', { body: { action: 'settings', ...payload } })
      toast({ title: 'تنظیمات ذخیره شد' })
      refresh()
    } catch (e) {
      toast(toastError(e, 'ذخیره نشد'))
    }
  }, [toast, refresh])

  const applyJob = async (id: string, apply: boolean) => {
    setBusy(true)
    try {
      const r = await api<{ appliedNote?: string }>('/api/ai', { body: { action: apply ? 'apply' : 'skip', id } })
      toast({ title: apply ? r.appliedNote || 'اعمال شد' : 'رد شد' })
      refresh()
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
    } finally {
      setBusy(false)
    }
  }

  const rate = async (id: string, value: 1 | -1) => {
    try {
      await api('/api/ai', { body: { action: 'feedback', id, value } })
      refresh()
    } catch (e) {
      toast(toastError(e, 'ثبت نشد'))
    }
  }

  const usagePct = data ? Math.min(100, Math.round((data.usage.count / Math.max(1, data.usage.limit)) * 100)) : 0
  const maxDay = Math.max(1, ...(data?.stats.days || []).map((d) => d.count))

  return (
    <div className="space-y-4">
      {/* ——— وضعیت مصرف + آمار ۷ روزه ——— */}
      <Card className="rounded-xl">
        <CardContent className="pt-5 pb-4 space-y-3">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2"><Zap className="w-4 h-4 text-violet-600" /> مصرف امروز</span>
            <span className="font-bold">{faDigits(data?.usage.count ?? 0)} / {faDigits(data?.usage.limit ?? 100)} فراخوانی</span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div className={cn('h-full transition-all', usagePct > 85 ? 'bg-rose-500' : 'bg-violet-500')} style={{ width: `${usagePct}%` }} />
          </div>
          {/* نمودار میله‌ای ۷ روز اخیر */}
          <div className="flex items-end gap-1.5 h-14" dir="ltr">
            {(data?.stats.days || []).map((d) => (
              <div key={d.day} className="flex-1 flex flex-col items-center gap-1 group relative">
                <div
                  className="w-full rounded-t bg-violet-500/70 group-hover:bg-violet-600 transition-colors"
                  style={{ height: `${Math.max(4, (d.count / maxDay) * 100)}%` }}
                  title={`${d.day}: ${d.count}`}
                />
                <span className="text-[9px] text-muted-foreground">{d.day.slice(5)}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary" className="text-[11px]">
              سیاست: {data?.autonomy === 'auto' ? 'خودکار — خروجی کم‌خطر مستقیم اعمال می‌شود' : 'پیشنهاد — همه‌چیز اول به تو نشان داده می‌شود'}
            </Badge>
            <Badge variant="outline" className="text-[11px]">صف بازبینی: {faDigits(queue.length)}</Badge>
            <Badge variant="outline" className="text-[11px]">میانگین پاسخ: {data?.stats.avgMs ? `${faDigits(Math.round(data.stats.avgMs / 100) / 10)} ثانیه` : '—'}</Badge>
            {data && data.stats.errorRate > 0 && <Badge variant="outline" className="text-[11px] text-rose-600">خطا: {faDigits(data.stats.errorRate)}٪</Badge>}
            {data && data.stats.helpful + data.stats.unhelpful > 0 && (
              <Badge variant="outline" className="text-[11px]">
                رضایت: 👍 {faDigits(data.stats.helpful)} / 👎 {faDigits(data.stats.unhelpful)}
              </Badge>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ——— زنجیرهٔ پشتیبان AI: قطعی‌ناپذیر ——— */}
      <FallbackChainCard providers={providers} refresh={refresh} />

      <Tabs defaultValue="tools" dir="rtl">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="copilot">دستیار من</TabsTrigger>
          <TabsTrigger value="tools">ابزارها</TabsTrigger>
          <TabsTrigger value="handouts">جزوات من</TabsTrigger>
          <TabsTrigger value="diario">
            متن‌های روزانه
            {(diarioStats?.stats?.today ?? 0) > 0 && <span className="ms-1 inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-emerald-600 text-white text-[10px]">{faDigits(diarioStats!.stats!.today)}</span>}
          </TabsTrigger>
          <TabsTrigger value="vision">عکس</TabsTrigger>
          <TabsTrigger value="queue">
            صف بازبینی {queue.length > 0 && <span className="ms-1 inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px]">{faDigits(queue.length)}</span>}
          </TabsTrigger>
          <TabsTrigger value="history">تاریخچه</TabsTrigger>
          <TabsTrigger value="settings">تنظیمات</TabsTrigger>
        </TabsList>

        {/* ——— گفتگوی کوپایلوت استاد ——— */}
        <TabsContent value="copilot">
          <CopilotChat onRefresh={refresh} />
        </TabsContent>

        {/* ——— جزوات استاد + تحلیل AI ——— */}
        <TabsContent value="handouts">
          <HandoutsSection />
        </TabsContent>

        {/* ——— فید متن‌های روزانهٔ شاگردها ——— */}
        <TabsContent value="diario">
          <DiarioFeed />
        </TabsContent>

        <TabsContent value="tools">
          <GeneratorForm
            students={studentsLite}
            busy={busy}
            onBusy={setBusy}
            onOutput={setOutput}
            onRefresh={refresh}
          />
          {output && (
            <Card className="rounded-xl mt-4">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center justify-between">
                  <span className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-violet-600" /> خروجی هوش مصنوعی</span>
                  <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => { navigator.clipboard.writeText(output); toast({ title: 'کپی شد' }) }}>
                    <Copy className="w-3.5 h-3.5" /> کپی
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="max-h-96">
                  <pre className="whitespace-pre-wrap text-sm leading-7 font-sans" dir="auto">{output}</pre>
                </ScrollArea>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ——— بینایی: خواندن و تصحیح عکس ——— */}
        <TabsContent value="vision">
          <VisionTool
            students={studentsWithLevel}
            onOutput={setOutput}
            onRefresh={refresh}
          />
        </TabsContent>

        <TabsContent value="queue" className="space-y-3">
          {queue.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">
              صف خالی است — خروجی‌های «ساختارمند» (فلش‌کارت، سؤال، تکلیف) پس از تولید اینجا می‌آیند تا تأیید کنی.
            </p>
          )}
          {queue.map((j) => (
            <Card key={j.id} className="rounded-xl">
              <CardContent className="p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Wand2 className="w-4 h-4 text-violet-600" />
                  <span className="font-bold text-sm">{KIND_LABEL[j.kind] || j.kind}</span>
                  {j.studentName && <Badge variant="secondary" className="text-[11px]">{j.studentName}</Badge>}
                  <Badge variant="outline" className="text-[11px]">
                    {j.action === 'flashcards' ? 'فلش‌کارت' : j.action === 'questions' ? 'سؤال' : j.action === 'homework' ? 'تکلیف' : j.action === 'grade' ? 'نمره' : j.action === 'placement' ? 'تعیین سطح' : 'متن'}
                  </Badge>
                  <span className="text-xs text-muted-foreground ms-auto">{new Date(j.at).toLocaleString('fa-IR')}</span>
                </div>
                <ScrollArea className="max-h-40 rounded-lg border p-3">
                  <pre className="whitespace-pre-wrap text-xs leading-6 font-sans" dir="auto">{j.output}</pre>
                </ScrollArea>
                <div className="flex gap-2">
                  <Button size="sm" className="gap-1.5 h-8" disabled={busy} onClick={() => applyJob(j.id, true)}>
                    <Check className="w-3.5 h-3.5" /> تأیید و اعمال
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5 h-8" disabled={busy} onClick={() => applyJob(j.id, false)}>
                    <X className="w-3.5 h-3.5" /> رد
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="history" className="space-y-2">
          {history.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">هنوز کاری انجام نشده است</p>}
          {history.map((j) => (
            <Card key={j.id} className="rounded-xl">
              <CardContent className="p-3 flex flex-wrap items-center gap-2 text-sm">
                <Brain className="w-4 h-4 text-violet-600 shrink-0" />
                <span className="font-medium">{KIND_LABEL[j.kind] || j.kind}</span>
                {j.studentName && <span className="text-xs text-muted-foreground">— {j.studentName}</span>}
                <Badge variant={j.status === 'done' ? 'default' : j.status === 'error' ? 'destructive' : 'secondary'} className="text-[10px]">
                  {j.status === 'done' ? 'انجام‌شده' : j.status === 'error' ? 'خطا' : 'در حال اجرا'}
                </Badge>
                {j.applied && <Badge variant="outline" className="text-[10px]">{j.applied === 'skipped' ? 'ردشده' : 'اعمال‌شده'}</Badge>}
                {j.durationMs && <span className="text-[10px] text-muted-foreground">{faDigits(Math.round(j.durationMs / 100) / 10)} ثانیه</span>}
                <span className="text-xs text-muted-foreground ms-auto">{new Date(j.at).toLocaleString('fa-IR')}</span>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setOutput(j.output)}>مشاهده</Button>
                <span className="flex gap-0.5">
                  <Button size="sm" variant="ghost" className={cn('h-7 w-7 p-0', j.feedback === 1 && 'text-emerald-600')} onClick={() => rate(j.id, 1)} title="مفید بود">
                    <ThumbsUp className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" className={cn('h-7 w-7 p-0', j.feedback === -1 && 'text-rose-600')} onClick={() => rate(j.id, -1)} title="بی‌کیفیت بود">
                    <ThumbsDown className="w-3.5 h-3.5" />
                  </Button>
                </span>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="settings">
          <div className="grid md:grid-cols-2 gap-4">
            <Card className="rounded-xl">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2"><Settings2 className="w-4 h-4" /> سیاست خودمختاری</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">حالت خودکار</p>
                    <p className="text-xs text-muted-foreground mt-0.5">خروجی‌های ساخت‌یافتهٔ کم‌خطر (فلش‌کارت، سؤال، تکلیف) بدون تأیید تو اعمال می‌شوند</p>
                  </div>
                  <Switch checked={data?.autonomy === 'auto'} onCheckedChange={(v) => setSettings({ autonomy: v ? 'auto' : 'suggest' })} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">گفتگوی آزاد شاگرد با AI</p>
                    <p className="text-xs text-muted-foreground mt-0.5">در نسخهٔ ۲۶ برداشته شد — هوش مصنوعیِ شاگردها فقط در «متن روزانه» فعال است و سقف‌هایش را از بخش زیر تعیین می‌کنی</p>
                  </div>
                  <Switch checked={false} disabled />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">چرخهٔ تایید فیدبک متن روزانه 🟡</p>
                    <p className="text-xs text-muted-foreground mt-0.5">فیدبک AI اول با دکمهٔ تایید برای «تو» می‌رود (ربات + پنل)؛ فقط بعد از تاییدت به شاگرد ارسال می‌شود — شاگرد تا آن موقع فیدبک را نمی‌بیند</p>
                  </div>
                  <Switch checked={data?.feedbackApprovalEnabled !== false} onCheckedChange={(v) => setSettings({ feedbackApproval: v })} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">تمرین روزانهٔ واژگان</p>
                    <p className="text-xs text-muted-foreground mt-0.5">هر روز برای شاگردهای تلگرامی که کارت مرور دارند، یک کوئیز کوچک هوشمند می‌رود</p>
                  </div>
                  <Switch checked={Boolean(data?.dailyQuizEnabled)} onCheckedChange={(v) => setSettings({ dailyQuizEnabled: v })} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">سخت‌گیری نمره‌دهی متن روزانه</p>
                    <p className="text-xs text-muted-foreground mt-0.5">آسان‌گیر: نمرهٔ دلگرم‌کننده و لحن ملایم | متعادل | سخت‌گیر: هر خطا حساب می‌شود</p>
                  </div>
                  <Select value={data?.feedbackStrictness || 'balanced'} onValueChange={(v) => setSettings({ feedbackStrictness: v })}>
                    <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="lenient">آسان‌گیر</SelectItem>
                      <SelectItem value="balanced">متعادل</SelectItem>
                      <SelectItem value="strict">سخت‌گیر</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">یادآور متن روزانه</p>
                    <p className="text-xs text-muted-foreground mt-0.5">ساعت ۱۷ به‌وقت تهران، به شاگردهایی که امروز متن روزانه نفرستاده‌اند یادآوری می‌رود</p>
                  </div>
                  <Switch checked={Boolean(data?.diarioNudgeEnabled)} onCheckedChange={(v) => setSettings({ diarioNudgeEnabled: v })} />
                </div>
              </CardContent>
            </Card>
            <Card className="rounded-xl" key={data?.diarioLimits ? 'limits' : 'no-limits'}>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2"><PenLine className="w-4 h-4" /> سقف‌های متن روزانهٔ شاگردها</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-muted-foreground leading-6">
                  هوش مصنوعیِ شاگردها فقط برای «متن روزانه» فعال است؛ طول متن، سهم روزانه و محدودهٔ فیدبک را خودت تعیین می‌کنی — همان لحظه در ربات و پنل اعمال می‌شود.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">حداقل حرف</Label>
                    <Input
                      type="number"
                      min={3}
                      max={2000}
                      defaultValue={data?.diarioLimits?.minLen ?? 10}
                      onBlur={(e) => {
                        const n = parseInt(e.target.value, 10)
                        if (n && n !== data?.diarioLimits?.minLen) setSettings({ diarioLimits: { minLen: n } })
                      }}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">حداکثر حرف</Label>
                    <Input
                      type="number"
                      min={50}
                      max={8000}
                      defaultValue={data?.diarioLimits?.maxLen ?? 4000}
                      onBlur={(e) => {
                        const n = parseInt(e.target.value, 10)
                        if (n && n !== data?.diarioLimits?.maxLen) setSettings({ diarioLimits: { maxLen: n } })
                      }}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">سهم روزانه</Label>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      defaultValue={data?.diarioLimits?.dailyCount ?? 5}
                      onBlur={(e) => {
                        const n = parseInt(e.target.value, 10)
                        if (n && n !== data?.diarioLimits?.dailyCount) setSettings({ diarioLimits: { dailyCount: n } })
                      }}
                      className="h-9"
                    />
                  </div>
                </div>
                {/* نسخهٔ ۳۲ — سقف/کف تعداد کلمه (جدا از حرف) */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">حداقل تعداد کلمه (۰ = بی‌سقف)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={1000}
                      defaultValue={data?.diarioLimits?.minWords ?? 0}
                      onBlur={(e) => {
                        const n = parseInt(e.target.value, 10)
                        if (!isNaN(n) && n !== data?.diarioLimits?.minWords) setSettings({ diarioLimits: { minWords: n } })
                      }}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">حداکثر تعداد کلمه (۰ = بی‌سقف)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={2000}
                      defaultValue={data?.diarioLimits?.maxWords ?? 0}
                      onBlur={(e) => {
                        const n = parseInt(e.target.value, 10)
                        if (!isNaN(n) && n !== data?.diarioLimits?.maxWords) setSettings({ diarioLimits: { maxWords: n } })
                      }}
                      className="h-9"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">محدودهٔ ویژهٔ فیدبک (اختیاری)</Label>
                  <textarea
                    dir="auto"
                    rows={2}
                    maxLength={600}
                    defaultValue={data?.diarioLimits?.scopeNote ?? ''}
                    onBlur={(e) => {
                      const v = e.target.value.trim()
                      if (v !== (data?.diarioLimits?.scopeNote ?? '')) setSettings({ diarioLimits: { scopeNote: v } })
                    }}
                    placeholder="مثلاً: این ماه تمرکز روی زمان حال ساده؛ موضوع‌ها: تعطیلات و سفر"
                    className="w-full rounded-lg border bg-background px-3 py-2 text-xs leading-6 outline-none focus:ring-2 focus:ring-primary/30 resize-y"
                  />
                  <p className="text-[11px] text-muted-foreground">این جمله به هر فیدبک AI تزریق می‌شود تا دقیقاً همان‌قدر که می‌خواهی «باز» باشد — مرز دانش شاگرد (جزوه‌ها) همیشه مقدم است.</p>
                </div>
              </CardContent>
            </Card>
            <Card className="rounded-xl">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2"><Zap className="w-4 h-4" /> سقف هزینهٔ روزانه</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-muted-foreground leading-6">
                  هر فراخوانی هوش مصنوعی یک واحد حساب می‌شود؛ با رسیدن به سقف، تا فردا دستیار فقط پاسخ خطا می‌دهد. گفتگوی شاگردها سهمیهٔ جدا (۳۰ پیام در روز) دارد.
                </p>
                <LimitForm current={data?.dailyLimit ?? 100} onSave={(n) => setSettings({ dailyLimit: n })} />
                {data && data.stats.byKind.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t">
                    <p className="text-xs font-medium">پرتکرارترین کارهای ۷ روز اخیر:</p>
                    {data.stats.byKind.slice(0, 5).map((k) => (
                      <div key={k.kind} className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">{KIND_LABEL[k.kind] || k.kind}</span>
                        <span className="font-medium">{faDigits(k.count)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ————————— گفتگوی کوپایلوت —————————

const CopilotChat = memo(function CopilotChat({ onRefresh }: { onRefresh: () => void }) {
  const { toast } = useToast()
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<{ role: 'user' | 'assistant'; content: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  const send = async (text?: string) => {
    const content = (text ?? input).trim()
    if (!content || busy) return
    setError(null)
    setInput('')
    const next = [...history, { role: 'user' as const, content }]
    setHistory(next)
    setBusy(true)
    try {
      const r = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'teacher_chat', history: next.slice(-8) }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setHistory((h) => [...h, { role: 'assistant', content: j.reply }])
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطا')
      setHistory((h) => h.slice(0, -1))
      setInput(content)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-600" />
            دستیارِ همکار — از کلاست بپرس
          </p>
          <Button
            size="sm" variant="ghost" className="h-7 gap-1 text-xs text-muted-foreground"
            onClick={async () => {
              try {
                const r = await api<{ removed: number }>('/api/ai', { body: { action: 'clear_chat' } })
                setHistory([])
                toast({ title: r.removed ? `حافظه پاک شد (${faDigits(r.removed)} پیام)` : 'حافظه خالی بود' })
              } catch (e) {
                toast(toastError(e, 'پاک نشد'))
              }
            }}
          >
            <Eraser className="w-3.5 h-3.5" /> پاک‌کردن حافظه
          </Button>
        </div>

        <p className="text-[11px] text-muted-foreground leading-5">
          دستیار وضعیت واقعی شاگردهایت را می‌بیند — برنامه‌ریزی، ایدهٔ فعالیت، تحلیل و پیش‌نویس پیام.
        </p>

        {history.length === 0 && (
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                onClick={() => send(q)}
                className="text-xs px-3 py-1.5 rounded-full border hover:bg-accent transition-colors text-muted-foreground"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-2 max-h-[28rem] overflow-y-auto rounded-xl border p-3 bg-muted/20 min-h-24">
          {history.length === 0 && (
            <div className="text-center py-4">
              <Brain className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-xs text-muted-foreground">هر سوالی دربارهٔ کلاس، تدریس یا شاگردهایت داری بپرس…</p>
            </div>
          )}
          {history.map((m, i) => (
            <div key={i} className={cn('flex', m.role === 'user' ? 'justify-start' : 'justify-end')}>
              <div
                className={cn(
                  'max-w-[85%] rounded-xl px-3 py-2 text-sm leading-7 whitespace-pre-wrap',
                  m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-card border'
                )}
                dir="auto"
              >
                {m.content}
              </div>
            </div>
          ))}
          {busy && (
            <div className="flex justify-end">
              <div className="bg-card border rounded-xl px-3 py-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> در حال فکر کردن…
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {error && <p className="text-xs text-rose-600">{error}</p>}

        <div className="flex gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }}
            placeholder="مثلاً: این هفته چه تمریز گروهی خوبی برای سطح B1 هست؟"
          />
          <Button className="shrink-0" disabled={busy || !input.trim()} onClick={() => send()}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
})

// ————————— ابزار بینایی (عکس) —————————

const VisionTool = memo(function VisionTool({
  students, onOutput, onRefresh,
}: {
  students: { id: string; name: string; level: string | null }[]
  onOutput: (s: string) => void
  onRefresh: () => void
}) {
  const { toast } = useToast()
  const [studentId, setStudentId] = useState('')
  const [want, setWant] = useState<'read' | 'correct'>('correct')
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const pick = (f: File | null) => {
    if (!f) return
    if (f.size > 4 * 1024 * 1024) {
      toast({ title: 'عکس بزرگ است', description: 'حداکثر ۴ مگابایت' })
      return
    }
    const reader = new FileReader()
    reader.onload = () => setPreview(String(reader.result))
    reader.readAsDataURL(f)
  }

  const run = async () => {
    if (!preview) return
    setBusy(true)
    try {
      const base64 = preview.split(',')[1] || ''
      const r = await api<{ output: string }>('/api/ai', {
        body: { action: 'vision', image: base64, want, studentId: studentId || students[0]?.id },
      })
      onOutput(r.output)
      onRefresh()
    } catch (e) {
      toast(toastError(e, 'خوانده نشد'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2"><Camera className="w-4 h-4 text-violet-600" /> بینایی هوشمند — عکس تمرین را بفرست</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>شاگرد (برای تشخیص سطح)</Label>
            <Select value={studentId || students[0]?.id} onValueChange={setStudentId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>چه کاری انجام دهم؟</Label>
            <Select value={want} onValueChange={(v) => setWant(v === 'read' ? 'read' : 'correct')}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="correct">تصحیح تمرین نوشتار + نمره</SelectItem>
                <SelectItem value="read">فقط خواندن متن عکس</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        {preview ? (
          <div className="relative rounded-xl border overflow-hidden">
            { }
            <img src={preview} alt="عکس تمرین" className="max-h-64 mx-auto" />
            <Button size="sm" variant="secondary" className="absolute top-2 left-2 h-7" onClick={() => { setPreview(null); if (fileRef.current) fileRef.current.value = '' }}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        ) : (
          <button
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed rounded-xl py-10 text-sm text-muted-foreground hover:bg-accent/50 transition-colors flex flex-col items-center gap-2"
          >
            <Camera className="w-8 h-8 opacity-50" />
            انتخاب عکس تمرین یا کتاب (حداکثر ۴ مگابایت)
          </button>
        )}

        <Button className="gap-1.5" disabled={busy || !preview} onClick={run}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {want === 'correct' ? 'تصحیح کن' : 'بخوان'}
        </Button>
      </CardContent>
    </Card>
  )
})

function LimitForm({ current, onSave }: { current: number; onSave: (n: number) => void }) {
  const [v, setV] = useState(String(current))
  return (
    <div className="flex gap-2">
      <Input value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" className="w-28" />
      <Button size="sm" onClick={() => onSave(Number(v || 0))}>ذخیره</Button>
    </div>
  )
}

const GeneratorForm = memo(function GeneratorForm({ students, busy, onBusy, onOutput, onRefresh }: {
  students: { id: string; name: string }[]
  busy: boolean
  onBusy: (b: boolean) => void
  onOutput: (s: string) => void
  onRefresh: () => void
}) {
  const { toast } = useToast()
  const [kind, setKind] = useState('lesson_plan')
  const gen = GENERATORS.find((g) => g.kind === kind)!
  const [studentId, setStudentId] = useState('')
  const [topics, setTopics] = useState('')
  const [topic, setTopic] = useState('')
  const [text, setText] = useState('')
  // دور ۳۲ (مرحلهٔ ۲۴ ممیزی) — شمارندهٔ هر ژنراتور جدا است: قبلاً یک count
  // مشترک بین همه بود و «۸ جلسهٔ» دوره می‌شد «۸ بازیکنِ» بازی، یا مدتِ ۶۰
  // دقیقه‌ایِ جلسه به تعداد تمرین می‌رفت (تولیدِ ۶۰ تمرین!). مقدار پیش‌فرض
  // هم per-kind معنادار است.
  const [countByKind, setCountByKind] = useState<Record<string, string>>({})
  const defaultCount = gen.fields.includes('durationMin') ? '60' : kind === 'curriculum' ? '8' : kind === 'game' ? '4' : '5'
  const count = countByKind[kind] ?? defaultCount
  const setCount = (v: string) => setCountByKind((m) => ({ ...m, [kind]: v }))
  const [level, setLevel] = useState('A2')
  const [mistakes, setMistakes] = useState('')
  const [direction, setDirection] = useState('es2fa')
  const [type, setType] = useState('متن کوتاه')
  const [occasion, setOccasion] = useState('ادامهٔ مسیر')

  const needs = (f: Field) => gen.fields.includes(f)

  const run = async () => {
    onBusy(true)
    try {
      const payload: Record<string, unknown> = { action: 'generate', kind }
      if (needs('student')) payload.studentId = studentId || students[0]?.id
      if (needs('topics')) payload.topics = topics
      if (needs('topic')) payload.topic = topic || topics
      if (needs('text')) payload.text = text
      if (needs('mistakes')) payload.mistakes = mistakes
      if (needs('direction')) payload.direction = direction
      if (needs('type')) payload.type = type
      if (needs('occasion')) payload.occasion = occasion
      if (needs('count')) payload.count = Number(count) || 5
      if (needs('durationMin')) payload.durationMin = Number(count) || 60
      if (needs('level')) payload.level = level
      const r = await api<{ output: string; appliedNote?: string }>('/api/ai', { body: payload })
      onOutput(r.output)
      if (r.appliedNote) toast({ title: 'اعمال خودکار شد', description: r.appliedNote })
      onRefresh()
    } catch (e) {
      toast(toastError(e, 'تولید نشد'))
    } finally {
      onBusy(false)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2"><Wand2 className="w-4 h-4 text-violet-600" /> دستیار آموزشی — چه کاری انجام دهم؟</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {GENERATORS.map((g) => (
            <button
              key={g.kind}
              onClick={() => setKind(g.kind)}
              className={cn(
                'flex items-center gap-1.5 px-3 h-9 rounded-lg text-xs font-medium border transition-colors',
                kind === g.kind ? 'bg-violet-600 text-white border-violet-600' : 'hover:bg-accent'
              )}
            >
              <g.icon className="w-3.5 h-3.5" /> {g.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{gen.hint}</p>

        <div className="grid sm:grid-cols-2 gap-3">
          {needs('student') && (
            <div className="space-y-1.5">
              <Label>شاگرد</Label>
              <Select value={studentId || students[0]?.id} onValueChange={setStudentId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {needs('level') && (
            <div className="space-y-1.5">
              <Label>سطح</Label>
              <Select value={level} onValueChange={setLevel}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {(needs('count') || needs('durationMin')) && (
            <div className="space-y-1.5">
              <Label>{needs('durationMin') ? 'مدت جلسه (دقیقه)' : kind === 'curriculum' ? 'تعداد جلسات' : kind === 'game' ? 'تعداد بازیکنان' : 'تعداد'}</Label>
              <Input value={count} onChange={(e) => setCount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
          )}
          {needs('direction') && (
            <div className="space-y-1.5">
              <Label>جهت ترجمه</Label>
              <Select value={direction} onValueChange={setDirection}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="es2fa">اسپانیایی → فارسی</SelectItem>
                  <SelectItem value="fa2es">فارسی → اسپانیایی</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {needs('type') && (
            <div className="space-y-1.5">
              <Label>{kind === 'dele' ? 'مهارت' : kind === 'improve' ? 'لحن' : 'نوع محتوا'}</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(kind === 'dele'
                    ? ['lectura', 'expresión escrita', 'comprensión auditiva']
                    : kind === 'improve'
                      ? ['حرفه‌ای و صمیمی', 'رسمی', 'کوتاه و سریع', 'انگیزشی']
                      : ['متن کوتاه', 'گفتگوی نمونه', 'داستان کوتاه', 'توضیح گرامری']
                  ).map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {needs('occasion') && (
            <div className="space-y-1.5">
              <Label>مناسبت</Label>
              <Select value={occasion} onValueChange={setOccasion}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['ادامهٔ مسیر', 'رکورد جدید تمرین', 'تولد', 'برنده شدن آزمون', 'بازگشت بعد از غیبت'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {(needs('topics') || needs('topic')) && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{needs('topics') ? 'موضوعات (با ویرگول)' : 'موضوع'}</Label>
              <Input
                value={topics || topic}
                onChange={(e) => (needs('topics') ? setTopics(e.target.value) : setTopic(e.target.value))}
                placeholder={kind === 'song' ? 'نام آهنگ — مثلاً Vivir Mi Vida' : kind === 'curriculum' ? 'هدف دوره — مثلاً مکالمهٔ سفر' : 'مثلاً گذشتهٔ ساده، مکالمهٔ رستوران'}
              />
            </div>
          )}
          {needs('mistakes') && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{kind === 'pronunciation' ? 'الگوهای خطای تلفظ' : 'اشتباهات پرتکرار'}</Label>
              <Input
                value={mistakes}
                onChange={(e) => setMistakes(e.target.value)}
                placeholder={kind === 'pronunciation' ? 'مثلاً r و rr، j، ll، v/b' : 'مثلاً estoy bien همیشه، ser/estar قاطی، جمع‌ها'}
              />
            </div>
          )}
          {needs('text') && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{kind === 'summary' ? 'یادداشت استاد' : kind === 'material' ? 'متن اسپانیایی' : 'متن'}</Label>
              <textarea
                className="flex min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                value={text} onChange={(e) => setText(e.target.value)} dir="auto"
                placeholder={kind === 'writing' ? 'متن اسپانیایی شاگرد را اینجا بفرست…' : kind === 'summary' ? 'یادداشت جلسه (اختیاری)' : kind === 'material' ? 'هر متن اسپانیایی را بچسبان…' : 'متن…'}
              />
            </div>
          )}
        </div>

        <Button className="gap-1.5" disabled={busy} onClick={run}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} تولید
        </Button>
      </CardContent>
    </Card>
  )
})

// ————————— جزوات من + تحلیل AI —————————

interface HandoutRow {
  id: string
  title: string
  level: string | null
  tags: string | null
  content: string
  contentLength: number
  analysis: {
    summary: string
    keyVocab: { es: string; fa: string }[]
    grammarPoints: string[]
    activityIdeas: string[]
    levelFit: string
    topics: string[]
    tenses: string[]
  } | null
  analyzedAt: string | null
  createdAt: string
}

interface ReachMaps {
  reach?: Record<string, { assigned: string[]; blocked: string[]; inferred: string[] }>
  students?: { id: string; name: string }[]
}

interface HandoutsResponse extends ReachMaps {
  handouts: HandoutRow[]
}

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']

const HandoutsSection = memo(function HandoutsSection() {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [title, setTitle] = useState('')
  const [level, setLevel] = useState('')
  const [tags, setTags] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [assignBusy, setAssignBusy] = useState(false)

  const list = useQuery<HandoutsResponse>({
    queryKey: ['handouts'],
    queryFn: async () => {
      const r = await fetch('/api/handouts')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطا')
      return r.json()
    },
  })

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['handouts'] }), [qc])

  const resetForm = () => {
    setEditingId(null)
    setTitle('')
    setLevel('')
    setTags('')
    setContent('')
  }

  const save = async () => {
    if (!title.trim()) { toast({ title: 'عنوان جزوه را بنویس' }); return }
    if (content.trim().length < 40) { toast({ title: 'متن جزوه خیلی کوتاه است — حداقل چند جمله آموزشی' }); return }
    setBusy(true)
    try {
      const body = editingId
        ? { id: editingId, title, level, tags, content }
        : { title, level, tags, content }
      const r = await api<{ analysisError: string | null }>('/api/handouts', { method: editingId ? 'PATCH' : 'POST', body })
      if (r.analysisError) toast({ title: 'جزوه ذخیره شد ولی تحلیل الان ممکن نشد', description: String(r.analysisError).slice(0, 120) })
      else toast({ title: editingId ? 'جزوه ویرایش و دوباره تحلیل شد' : 'جزوه ذخیره و تحلیل شد' })
      resetForm()
      refresh()
    } catch (e) {
      toast(toastError(e, 'ذخیره نشد'))
    } finally {
      setBusy(false)
    }
  }

  const reanalyze = useCallback(async (x: HandoutRow) => {
    setBusy(true)
    try {
      await api('/api/handouts', { method: 'PATCH', body: { id: x.id, reanalyze: true } })
      toast({ title: 'تحلیل دوباره انجام شد' })
      refresh()
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
    } finally {
      setBusy(false)
    }
  }, [toast, refresh])

  const remove = useCallback(async (x: HandoutRow) => {
    if (!confirm(`جزوهٔ «${x.title}» حذف شود؟`)) return
    try {
      await api(`/api/handouts?id=${x.id}`, { method: 'DELETE' })
      toast({ title: 'حذف شد' })
      refresh()
    } catch (e) {
      toast(toastError(e, 'حذف نشد'))
    }
  }, [toast, refresh])

  const startEdit = useCallback((x: HandoutRow) => {
    setEditingId(x.id)
    setTitle(x.title)
    setLevel(x.level || '')
    setTags(x.tags || '')
    setContent(x.content)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  /** باز/بسته‌کردن جزئیات یک جزوه بدون رندر دوبارهٔ بقیهٔ کارت‌ها */
  const toggleOpen = useCallback((id: string) => {
    setOpenId((cur) => (cur === id ? null : id))
  }, [])

  // ——— تخصیص جزوه به شاگرد (نسخهٔ ۹) ———
  const setAssign = useCallback(async (handoutId: string, studentId: string, status: 'active' | 'blocked' | 'none') => {
    setAssignBusy(true)
    try {
      await api('/api/handouts/assignments', { body: { handoutId, studentId, status } })
      refresh()
    } catch (e) {
      toast(toastError(e, 'ذخیره نشد'))
    } finally {
      setAssignBusy(false)
    }
  }, [toast, refresh])

  const rows = list.data?.handouts ?? []
  const reach = list.data?.reach
  const studentsList = list.data?.students ?? []

  return (
    <div className="space-y-4">
      <Card className="rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <NotebookPen className="w-4 h-4 text-violet-600" />
            {editingId ? 'ویرایش جزوه' : 'جزوهٔ جدید + تحلیل خودکار AI'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground leading-6">
            متن جزوه را همین‌جا بچسبان؛ AI آن را تحلیل می‌کند (خلاصه، موضوعات، واژگان کلیدی، نقاط گرامر). بعد زیر هر جزوه مشخص کن به کدام شاگردها «تدریس شده» — فیدبک متن روزانهٔ هر شاگرد فقط به جزوه‌های خودش استناد می‌کند.
          </p>
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>عنوان</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً پرايتوريتو — گذشتهٔ ساده" />
            </div>
            <div className="space-y-1.5">
              <Label>سطح</Label>
              <Select value={level || 'none'} onValueChange={(v) => setLevel(v === 'none' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder="بدون سطح" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">بدون سطح</SelectItem>
                  {LEVELS.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>برچسب‌ها (با ویرگول)</Label>
              <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="گرامر,گذشته" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>متن جزوه (اسپانیایی/ترکیبی)</Label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={6}
              dir="auto"
              disabled={busy}
              className="flex min-h-32 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm leading-7 outline-none focus:ring-2 focus:ring-primary/30 resize-y"
              placeholder="متن کامل جزوه — قواعد، مثال‌ها، واژه‌ها…"
            />
          </div>
          <div className="flex gap-2">
            <Button className="gap-1.5" disabled={busy} onClick={save}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {editingId ? 'ذخیره و تحلیل دوباره' : 'ذخیره و تحلیل با AI'}
            </Button>
            {editingId && (
              <Button variant="outline" className="gap-1.5" onClick={resetForm}>
                <X className="w-4 h-4" /> انصراف از ویرایش
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {rows.length === 0 && !list.isLoading && (
        <p className="text-sm text-muted-foreground text-center py-8">هنوز جزوه‌ای ثبت نشده — اولین جزوه‌ات را بالا اضافه کن.</p>
      )}

      {rows.map((x) => (
        <HandoutCard
          key={x.id}
          x={x}
          students={studentsList}
          reach={reach}
          open={openId === x.id}
          busy={busy}
          assignBusy={assignBusy}
          onToggleOpen={toggleOpen}
          onStartEdit={startEdit}
          onReanalyze={reanalyze}
          onRemove={remove}
          onAssign={setAssign}
        />
      ))}
    </div>
  )
})

/** کارت یک جزوه — جداشده تا تایپ‌کردن در فرم بالا، همهٔ جزوه‌ها را دوباره رندر نکند */
const HandoutCard = memo(function HandoutCard({
  x, students, reach, open, busy, assignBusy, onToggleOpen, onStartEdit, onReanalyze, onRemove, onAssign,
}: {
  x: HandoutRow
  students: { id: string; name: string }[]
  reach: HandoutsResponse['reach']
  open: boolean
  busy: boolean
  assignBusy: boolean
  onToggleOpen: (id: string) => void
  onStartEdit: (x: HandoutRow) => void
  onReanalyze: (x: HandoutRow) => void
  onRemove: (x: HandoutRow) => void
  onAssign: (handoutId: string, studentId: string, status: 'active' | 'blocked' | 'none') => void
}) {
  const r = reach?.[x.id] || { assigned: [], blocked: [], inferred: [] }
  const takenIds = new Set([...r.assigned, ...r.inferred, ...r.blocked])
  const addable = students.filter((st) => !takenIds.has(st.id))
  const nameOf = (sid: string) => students.find((st) => st.id === sid)?.name ?? '؟'
  return (
    <Card className="rounded-xl">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <NotebookPen className="w-4 h-4 text-violet-600 shrink-0" />
          <span className="font-bold text-sm">{x.title}</span>
          {x.level && <Badge variant="secondary">{x.level}</Badge>}
          {x.tags && <Badge variant="outline" className="text-[10px]">{x.tags}</Badge>}
          <span className="text-[11px] text-muted-foreground">{faDigits(x.contentLength)} نویسه</span>
          <div className="ms-auto flex gap-1.5">
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => onStartEdit(x)}>
              <PenLine className="w-3.5 h-3.5" /> ویرایش
            </Button>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => onReanalyze(x)}>
              <RefreshCw className="w-3.5 h-3.5" /> تحلیل دوباره
            </Button>
            <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-rose-600" onClick={() => onRemove(x)} title="حذف">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {/* ——— تخصیص به شاگردها (نسخهٔ ۹) ——— */}
        <div className="rounded-lg border bg-muted/30 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium flex items-center gap-1 shrink-0"><UserPlus className="w-3.5 h-3.5 text-violet-600" /> تدریس‌شده برای:</span>
            {r.assigned.length === 0 && r.inferred.length === 0 && r.blocked.length === 0 && (
              <span className="text-[11px] text-muted-foreground">هنوز کسی — این جزوه در فیدبک هیچ شاگردی فعال نیست</span>
            )}
            {r.assigned.map((sid) => (
              <Badge key={sid} className="gap-1 bg-emerald-600 hover:bg-emerald-600 text-[11px]">
                {nameOf(sid)}
                <button className="opacity-70 hover:opacity-100" disabled={assignBusy} onClick={() => onAssign(x.id, sid, 'none')} title="حذف تخصیص">✕</button>
              </Badge>
            ))}
            {r.inferred.map((sid) => (
              <Badge key={sid} variant="secondary" className="gap-1 text-[11px]">
                {nameOf(sid)} · خودکار
                <button className="opacity-70 hover:opacity-100" disabled={assignBusy} onClick={() => onAssign(x.id, sid, 'blocked')} title="خارج کردن — این جزوه برای این شاگرد تدریس نشده">✕</button>
              </Badge>
            ))}
            {r.blocked.map((sid) => (
              <Badge key={sid} variant="outline" className="gap-1 text-[11px] opacity-60 line-through">
                {nameOf(sid)}
                <button className="opacity-70 hover:opacity-100" disabled={assignBusy} onClick={() => onAssign(x.id, sid, 'none')} title="بازگرداندن به حالت خودکار">↺</button>
              </Badge>
            ))}
            {addable.length > 0 && (
              <Select onValueChange={(sid) => sid && onAssign(x.id, sid, 'active')}>
                <SelectTrigger className="h-6 w-32 text-[11px] gap-1 border-dashed"><span className="text-muted-foreground">+ افزودن شاگرد</span></SelectTrigger>
                <SelectContent>
                  {addable.map((st) => <SelectItem key={st.id} value={st.id}>{st.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </div>
          <p className="text-[10px] text-muted-foreground leading-5">
            «خودکار» یعنی موضوعات این جزوه با جلساتِ شاگرد هم‌پوشانی دارد و خود سیستم تشخیص داده. فیدبک AI هر شاگرد فقط به جزوه‌های همین‌جا مشخص‌شده استناد می‌کند — جزوه‌ای که اینجا نباشد، به‌عنوان «تدریس‌نشده» در نظر گرفته می‌شود.
          </p>
        </div>

        {x.analysis ? (
          <div className="space-y-2.5">
            <p className="text-sm leading-7">{x.analysis.summary}</p>
            {x.analysis.topics.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {x.analysis.topics.map((t, i) => (
                  <Badge key={i} variant="secondary" className="text-[11px]">{t}</Badge>
                ))}
              </div>
            )}
            {x.analysis.keyVocab.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {x.analysis.keyVocab.map((v, i) => (
                  <Badge key={i} variant="outline" className="text-[11px]">
                    {v.es} <span className="text-muted-foreground">= {v.fa}</span>
                  </Badge>
                ))}
              </div>
            )}
            {open && (
              <div className="space-y-2.5 border-t pt-2.5">
                {x.analysis.grammarPoints.length > 0 && (
                  <div>
                    <p className="text-xs font-medium mb-1">نقاط گرامر داخل جزوه</p>
                    <ul className="text-xs leading-6 text-muted-foreground list-disc ps-5 space-y-0.5">
                      {x.analysis.grammarPoints.map((g, i) => <li key={i}>{g}</li>)}
                    </ul>
                  </div>
                )}
                {x.analysis.activityIdeas.length > 0 && (
                  <div>
                    <p className="text-xs font-medium mb-1">ایدهٔ فعالیت کلاسی</p>
                    <ul className="text-xs leading-6 text-muted-foreground list-disc ps-5 space-y-0.5">
                      {x.analysis.activityIdeas.map((a, i) => <li key={i}>{a}</li>)}
                    </ul>
                  </div>
                )}
                {x.analysis.levelFit && <p className="text-xs text-muted-foreground">سطح مناسب: {x.analysis.levelFit}</p>}
                <ScrollArea className="max-h-48 rounded-lg border p-3">
                  <pre className="whitespace-pre-wrap text-xs leading-6 font-sans" dir="auto">{x.content}</pre>
                </ScrollArea>
              </div>
            )}
            <Button size="sm" variant="ghost" className="h-7 text-xs px-2" onClick={() => onToggleOpen(x.id)}>
              {open ? 'بستن جزئیات' : 'جزئیات تحلیل و متن کامل'}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-amber-600 dark:text-amber-400">تحلیل AI هنوز انجام نشده — «تحلیل دوباره» را بزن.</p>
        )}
      </CardContent>
    </Card>
  )
})




// ————————— فید متن‌های روزانهٔ شاگردها —————————

interface DiarioRow {
  id: string
  content: string
  source: string
  aiFeedback: string | null
  aiScore: number | null
  aiTeacherNote?: string | null
  status: string
  at: string
  studentId: string
  studentName: string | null
  studentLevel: string | null
}

const DiarioFeed = memo(function DiarioFeed() {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [busyId, setBusyId] = useState<string | null>(null)

  const list = useQuery<{ dailyTexts: DiarioRow[]; stats: { total: number; today: number; todayStudents: string[]; pendingCount: number; avgScore: number | null } }>({
    queryKey: ['diario-feed'],
    queryFn: async () => {
      const r = await fetch('/api/daily-texts')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطا')
      return r.json()
    },
    refetchInterval: 60_000,
  })

  const retry = useCallback(async (id: string) => {
    setBusyId(id)
    try {
      const r = await api<{ score: number }>('/api/daily-texts', { method: 'PATCH', body: { id, reanalyze: true } })
      toast({ title: `فیدبک دوباره داده شد — نمره ${faDigits(r.score)}/۲۰` })
      qc.invalidateQueries({ queryKey: ['diario-feed'] })
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
    } finally {
      setBusyId(null)
    }
  }, [toast, qc])

  const decide = useCallback(async (id: string, decision: 'approve' | 'reject') => {
    setBusyId(id)
    try {
      // دور ۷۷ (جاروبِ کُدِ مرده) — پاسخ استفاده نمی‌شد و «void r» آن را خاموش کرده بود
      await api('/api/daily-texts', { method: 'PATCH', body: { id, decision } })
      toast({ title: decision === 'approve' ? 'تایید شد و برای شاگرد ارسال شد ✅' : 'رد شد — شاگرد فیدبک را نمی‌بیند' })
      qc.invalidateQueries({ queryKey: ['diario-feed'] })
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
    } finally {
      setBusyId(null)
    }
  }, [toast, qc])

  const remove = useCallback(async (id: string, name: string | null) => {
    if (!confirm(`متن روزانهٔ ${name || 'شاگرد'} حذف شود؟`)) return
    try {
      await api(`/api/daily-texts?id=${id}`, { method: 'DELETE' })
      toast({ title: 'حذف شد' })
      qc.invalidateQueries({ queryKey: ['diario-feed'] })
    } catch (e) {
      toast(toastError(e, 'حذف نشد'))
    }
  }, [toast, qc])

  const stats = list.data?.stats
  const rows = list.data?.dailyTexts ?? []

  return (
    <div className="space-y-4">
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-xl border bg-card p-3 text-center">
            <p className="text-lg font-bold num">{faDigits(stats.today)}</p>
            <p className="text-[11px] text-muted-foreground">متن امروز</p>
          </div>
          <div className="rounded-xl border bg-card p-3 text-center">
            <p className="text-lg font-bold num">{faDigits(stats.total)}</p>
            <p className="text-[11px] text-muted-foreground">کل متن‌ها</p>
          </div>
          <div className="rounded-xl border bg-card p-3 text-center">
            <p className="text-lg font-bold num">{stats.avgScore != null ? `${faDigits(stats.avgScore)}/۲۰` : '—'}</p>
            <p className="text-[11px] text-muted-foreground">میانگین نمره</p>
          </div>
          <div className="rounded-xl border bg-card p-3 text-center">
            <p className="text-lg font-bold num">{faDigits(stats.pendingCount)}</p>
            <p className="text-[11px] text-muted-foreground">در انتظار فیدبک</p>
          </div>
        </div>
      )}

      {stats && stats.todayStudents.length > 0 && (
        <p className="text-xs text-muted-foreground">امروز فرستاده‌اند: {stats.todayStudents.join('، ')}</p>
      )}

      {rows.length === 0 && !list.isLoading && (
        <p className="text-sm text-muted-foreground text-center py-8">
          هنوز متنی نرسیده — به شاگردها بگو از ربات دستور <code>/diario</code> بفرستند یا از پنل خودشان تب «متن روزانه» را باز کنند.
        </p>
      )}

      {rows.map((it) => (
        <DiarioCard
          key={it.id}
          it={it}
          isBusy={busyId === it.id}
          onRetry={retry}
          onDecide={decide}
          onRemove={remove}
        />
      ))}
    </div>
  )
})

/** کارت یک متن روزانه — جداشده تا تغییر busyId فقط همان یک کارت را رندر کند */
const DiarioCard = memo(function DiarioCard({
  it, isBusy, onRetry, onDecide, onRemove,
}: {
  it: DiarioRow
  isBusy: boolean
  onRetry: (id: string) => void
  onDecide: (id: string, decision: 'approve' | 'reject') => void
  onRemove: (id: string, name: string | null) => void
}) {
  return (
    <Card className="rounded-xl">
      <CardContent className="p-4 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <PenLine className="w-4 h-4 text-violet-600 shrink-0" />
          <span className="font-bold">{it.studentName ?? '—'}</span>
          {it.studentLevel && <Badge variant="secondary">{it.studentLevel}</Badge>}
          <Badge variant="outline" className="text-[10px]">{it.source === 'telegram' ? 'ربات' : 'پنل'}</Badge>
          {it.status === 'feedbacked' && it.aiScore != null ? (
            <Badge className="num">{faDigits(it.aiScore)}/۲۰</Badge>
          ) : it.status === 'pending_approval' ? (
            <Badge className="bg-amber-500 hover:bg-amber-500">🟡 در انتظار تایید من</Badge>
          ) : it.status === 'rejected' ? (
            <Badge variant="destructive">ردشده</Badge>
          ) : it.status === 'error' ? (
            <Badge variant="destructive">فیدبک ناموفق</Badge>
          ) : (
            <Badge variant="outline">در انتظار</Badge>
          )}
          <span className="text-xs text-muted-foreground ms-auto">{formatJalali(new Date(it.at))}</span>
        </div>
        <p className="text-sm leading-7" dir="auto">{it.content}</p>
        {it.aiFeedback && (
          <div className="rounded-lg border bg-muted/40 p-3">
            <p className="text-xs font-medium mb-1.5 flex items-center gap-1.5"><Bot className="w-3.5 h-3.5 text-violet-600" /> فیدبک AI</p>
            <p className="text-sm leading-7 whitespace-pre-wrap" dir="auto">{it.aiFeedback}</p>
          </div>
        )}
        {it.aiTeacherNote && (
          <div className="rounded-lg border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 p-3">
            <p className="text-xs font-medium mb-1.5 flex items-center gap-1.5 text-amber-700 dark:text-amber-400"><Target className="w-3.5 h-3.5" /> بینش برای تو — شاگرد این را نمی‌بیند</p>
            <p className="text-sm leading-7" dir="auto">{it.aiTeacherNote}</p>
          </div>
        )}
        {(it.status === 'error' || it.status === 'pending' || it.status === 'rejected') && (
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={isBusy} onClick={() => onRetry(it.id)}>
            {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} فیدبک دوباره
          </Button>
        )}
        {it.status === 'pending_approval' && (
          <div className="flex gap-2">
            <Button size="sm" className="h-7 gap-1 text-xs" disabled={isBusy} onClick={() => onDecide(it.id, 'approve')}>
              {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} تایید و ارسال به شاگرد
            </Button>
            <Button size="sm" variant="destructive" className="h-7 gap-1 text-xs" disabled={isBusy} onClick={() => onDecide(it.id, 'reject')}>
              <X className="w-3.5 h-3.5" /> رد
            </Button>
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={isBusy} onClick={() => onRetry(it.id)}>
              <RefreshCw className="w-3.5 h-3.5" /> بازتولید
            </Button>
          </div>
        )}
        <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-rose-600" onClick={() => onRemove(it.id, it.studentName)} title="حذف">
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </CardContent>
    </Card>
  )
})
