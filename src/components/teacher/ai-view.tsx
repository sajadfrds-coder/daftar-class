'use client'

import { useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot, Brain, Check, Copy, GraduationCap, Languages, Loader2, PenLine, Settings2,
  Sparkles, Wand2, X, Zap, LineChart, ShieldAlert, Users, FileText, Lightbulb, BookOpen,
  Camera, Gamepad2, Music, Globe, Rocket, Send, ThumbsUp, ThumbsDown, CalendarDays, Eraser,
  ClipboardList, Newspaper,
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
import { faDigits } from '@/lib/jalali'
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

interface AIData {
  autonomy: 'suggest' | 'auto'
  dailyLimit: number
  studentChatEnabled: boolean
  dailyQuizEnabled: boolean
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
}

type Field = 'student' | 'topics' | 'topic' | 'text' | 'count' | 'level' | 'mistakes' | 'direction' | 'type' | 'occasion' | 'durationMin'

const GENERATORS: { kind: string; label: string; icon: React.ComponentType<{ className?: string }>; fields: Field[]; hint: string }[] = [
  // ——— درس و برنامه‌ریزی ———
  { kind: 'lesson_plan', label: 'طرح درس', icon: PenLine, fields: ['topics', 'level', 'durationMin'], hint: 'طرح درس کامل جلسه با تایم‌بندی دقیقه‌ای' },
  { kind: 'curriculum', label: 'سرفصل دوره', icon: CalendarDays, fields: ['topic', 'level', 'count'], hint: 'count = تعداد جلسات (۴ تا ۱۲) — برنامهٔ کل ترم' },
  { kind: 'exercise', label: 'تمرین', icon: BookOpen, fields: ['student', 'topic', 'level', 'count'], hint: 'تمرین شخصی‌سازی‌شده برای شاگرد انتخابی' },
  { kind: 'homework', label: 'تکلیف خودکار', icon: ClipboardList, fields: ['student', 'topics'], hint: 'از محتوای جلسهٔ اخیر شاگرد — قابل اعمال به‌صورت تکلیف واقعی' },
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

  const refresh = () => qc.invalidateQueries({ queryKey: ['ai-jobs'] })

  const queue = useMemo(() => (data?.jobs || []).filter((j) => j.status === 'done' && j.action && !j.applied), [data])
  const history = useMemo(() => (data?.jobs || []).filter((j) => !['chat', 'copilot', 'tts'].includes(j.kind)).slice(0, 25), [data])

  const setSettings = async (payload: Record<string, unknown>) => {
    try {
      await api('/api/ai', { body: { action: 'settings', ...payload } })
      toast({ title: 'تنظیمات ذخیره شد' })
      refresh()
    } catch (e) {
      toast(toastError(e, 'ذخیره نشد'))
    }
  }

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

      <Tabs defaultValue="tools" dir="rtl">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="copilot">دستیار من</TabsTrigger>
          <TabsTrigger value="tools">ابزارها</TabsTrigger>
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

        <TabsContent value="tools">
          <GeneratorForm
            students={(appData?.students || []).map((s) => ({ id: s.id, name: s.name }))}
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
            students={(appData?.students || []).map((s) => ({ id: s.id, name: s.name, level: s.level }))}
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
                    <p className="text-sm font-medium">گفتگوی شاگرد با دستیار</p>
                    <p className="text-xs text-muted-foreground mt-0.5">شاگردها از پنل خودشان و ربات با معلم هوشمند گفتگو کنند</p>
                  </div>
                  <Switch checked={Boolean(data?.studentChatEnabled)} onCheckedChange={(v) => setSettings({ studentChatEnabled: v })} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">تمرین روزانهٔ واژگان</p>
                    <p className="text-xs text-muted-foreground mt-0.5">هر روز برای شاگردهای تلگرامی که کارت مرور دارند، یک کوئیز کوچک هوشمند می‌رود</p>
                  </div>
                  <Switch checked={Boolean(data?.dailyQuizEnabled)} onCheckedChange={(v) => setSettings({ dailyQuizEnabled: v })} />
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

function CopilotChat({ onRefresh }: { onRefresh: () => void }) {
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
}

// ————————— ابزار بینایی (عکس) —————————

function VisionTool({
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
}

function LimitForm({ current, onSave }: { current: number; onSave: (n: number) => void }) {
  const [v, setV] = useState(String(current))
  return (
    <div className="flex gap-2">
      <Input value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" className="w-28" />
      <Button size="sm" onClick={() => onSave(Number(v || 0))}>ذخیره</Button>
    </div>
  )
}

function GeneratorForm({ students, busy, onBusy, onOutput, onRefresh }: {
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
  const [count, setCount] = useState('60')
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
          {needs('count') && (
            <div className="space-y-1.5">
              <Label>{kind === 'lesson_plan' ? 'مدت جلسه (دقیقه)' : kind === 'curriculum' ? 'تعداد جلسات' : kind === 'game' ? 'تعداد بازیکنان' : 'تعداد'}</Label>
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
}
