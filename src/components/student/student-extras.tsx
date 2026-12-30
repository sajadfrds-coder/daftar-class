'use client'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2, CloudUpload, GraduationCap, Layers, Loader2, MessageCircle, Mic,
  Paperclip, PenLine, Plus, Send, Sparkles, Square, Star, Trash2, Wallet, X, XCircle, Zap,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import { faDigits, formatJalali } from '@/lib/jalali'
import { formatBytes, gradeMeta, webUploadFileError } from '@/lib/drive-bulk-core'
import { voiceTickLabel } from '@/lib/chat-voice-core'
import { useVoiceRecorder } from '@/components/messages/use-voice-recorder'
import { ChatThread, type ChatMsg } from '@/components/teacher/chat-dialog'

/**
 * بخش‌های جدید پنل شاگرد (فازهای ۱-۳):
 * آزمون آنلاین، فلش‌کارت لایتنر، وضعیت مالی، گفتگو با معلم هوشمند
 * و متن روزانه با فیدبک AI (نسخهٔ ۷).
 *
 * دور ۸۲ (گام ۴) — «ارسال سند به استاد»: بارگذاری وبِ مستقیم از مرورگر
 * به درایوی استاد — نیمهٔ گمشدهٔ «ارسال و دریافت» برای شاگردی که تلگرام ندارد.
 *
 * دور ۸۵ — چرخهٔ نمرهٔ سند: هر سندِ ارسالی نشانِ نمرهٔ ۱-۵ (رنگِ دم) و
 * بازخوردِ استاد را می‌گیرد — هم‌مرز با اعلانِ مقاومِ تلگرامِ «سندت بررسی شد».
 *
 * دور ۸۶ — پیام‌رسانِ پیوست‌دار: گفتگو (ChatSection) حالا فایل هم می‌فرستد —
 * همان خطِ لولهٔ دور ۸۲ (درایوی استاد + دفتر کل + خبرِ چت با جنسِ MIME واقعی)؛
 * و رسانه‌های گفتگو (عکس/صدا/فایل، از هر دو سو و از تلگرام) داخل حباب
 * رندر و دانلود می‌شوند (ChatAttachment با توکنِ شاگرد).
 *
 * دور ۸۹ — پیام صوتی: دکمهٔ 🎙 «ویس» کنارِ «فایل» در گفتگو — ضبطِ مستقیمِ
 * میکروفون تا ۳ دقیقه (توقفِ خودکار، شمارندهٔ فارسی، لغوِ دورریز)؛ خروجی
 * دقیقاً پیوستِ دور ۸۶ است — همان مرزِ ۲۵MB و همان لوله به درایوی استاد.
 */

type Section = 'tasks' | 'chat' | 'drive' | 'exams' | 'vocab' | 'finance' | 'diario'

/** کلیدِ دسترسی هر بخش (نسخهٔ ۱۴) — هماهنگ با perm-defs */
const SECTION_PERM: Partial<Record<Section, string>> = {
  diario: 'diario',
  exams: 'examen',
  vocab: 'tarjetas',
  finance: 'finanzas',
}

const SECTION_BUTTONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'chat', label: 'گفتگو', icon: MessageCircle },
  { id: 'drive', label: 'ارسال سند', icon: CloudUpload },
  { id: 'diario', label: 'متن روزانه', icon: PenLine },
  { id: 'exams', label: 'آزمون‌ها', icon: GraduationCap },
  { id: 'vocab', label: 'لغات و فلش‌کارت', icon: Layers },
  { id: 'finance', label: 'مالی', icon: Wallet },
]

// با memo، رفرش‌های ۶۰ثانیه‌ای صفحهٔ شاگرد که props را عوض نکرده‌اند این بخش را دوباره رندر نمی‌کنند
export default memo(function StudentExtras({ token, name, level, perms }: { token: string; name: string; level: string | null; perms?: Record<string, boolean> | null }) {
  const [section, setSection] = useState<Section>('tasks')

  // بخش‌هایی که استاد برای این شاگرد خاموش کرده (نسخهٔ ۱۴) مخفی می‌شوند
  const visible = (id: Section) => {
    const key = SECTION_PERM[id]
    return !key || !perms || perms[key] !== false
  }
  const buttons = SECTION_BUTTONS.filter((s) => visible(s.id))

  return (
    <div className="space-y-4">
      {/* نوار بخش‌ها */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-none -mx-1 px-1">
        <button
          onClick={() => setSection('tasks')}
          className={cn(
            'flex items-center gap-1.5 px-3.5 h-10 rounded-lg text-sm font-medium whitespace-nowrap border transition-colors shrink-0',
            section === 'tasks' ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-accent'
          )}
        >
          تکالیف
        </button>
        {buttons.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={cn(
              'flex items-center gap-1.5 px-3.5 h-10 rounded-lg text-sm font-medium whitespace-nowrap border transition-colors shrink-0',
              section === s.id ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-accent'
            )}
          >
            <s.icon className="w-4 h-4" />
            {s.label}
          </button>
        ))}
      </div>

      {section === 'chat' && <ChatSection token={token} />}
      {section === 'drive' && <DriveSection token={token} />}
      {section === 'diario' && visible('diario') && <DiarioSection token={token} level={level} />}
      {section === 'exams' && visible('exams') && <ExamsSection token={token} />}
      {section === 'vocab' && visible('vocab') && <VocabSection token={token} />}
      {section === 'finance' && visible('finance') && <FinanceSection token={token} />}
    </div>
  )
})

// ————————— متن روزانه (diario) — نسخهٔ ۷ —————————

interface DiarioItem {
  id: string
  content: string
  source: string
  aiFeedback: string | null
  aiScore: number | null
  status: string
  at: string
}
interface DiarioData {
  name: string
  level: string | null
  dailyTexts: DiarioItem[]
  stats: { total: number; feedbacked: number; avgScore: number | null; lastScore: number | null }
  /** سقف‌های تعیین‌شده توسط استاد (نسخهٔ ۲۶) */
   limits?: { minLen: number; maxLen: number; dailyCount: number; maxWords?: number; minWords?: number } | null
}

function DiarioSection({ token, level }: { token: string; level: string | null }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<{ score: number; feedback: string } | null>(null)
  const [pendingMsg, setPendingMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const list = useQuery<DiarioData>({
    queryKey: ['student-diario', token],
    queryFn: async () => {
      const r = await fetch(`/api/daily-texts?s=${encodeURIComponent(token)}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      return j as DiarioData
    },
    refetchInterval: 60_000,
  })

  const stats = list.data?.stats
  const items = list.data?.dailyTexts ?? []

  const limits = list.data?.limits ?? null
  const minLen = limits?.minLen ?? 10
  const maxLen = limits?.maxLen ?? 4000
  const dailyCount = limits?.dailyCount ?? 5
  const maxWords = limits?.maxWords ?? 0
  const minWords = limits?.minWords ?? 0
  // شمارندهٔ کلمهٔ نمایشی — همان قاعدهٔ سرور (حروف/ارقام پیوسته)
  const wordCount = (s: string) => (s.trim().match(/[\p{L}\p{N}][\p{L}\p{N}''\u0640-]*/gu) || []).length
  // شروع «امروز» به وقت تهران (UTC+3:30) — مثل منطق سمت سرور (diario)، نه ۲۴ ساعت غلتان
  const TEHRAN_OFFSET_MIN = 210
  const tehranDayStartMs = (() => {
    const shifted = new Date(Date.now() + TEHRAN_OFFSET_MIN * 60_000)
    return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - TEHRAN_OFFSET_MIN * 60_000
  })()
  const sentToday = items.filter((x) => new Date(x.at).getTime() >= tehranDayStartMs).length

  const send = async () => {
    const content = text.trim()
    if (content.length < minLen) { setErr(`متن کوتاه‌تر از حد استاد است — حداقل ${faDigits(minLen)} حرف بنویس ✍️`); return }
    if (content.length > maxLen) { setErr(`متن بلندتر از حد استاد است — حداکثر ${faDigits(maxLen)} حرف مجاز است`); return }
    const wc = wordCount(content)
    if (maxWords > 0 && wc > maxWords) { setErr(`متن بلندتر از سقف کلمه است — ${faDigits(wc)} کلمه فرستادی، حداکثر ${faDigits(maxWords)} کلمه ✂️`); return }
    if (minWords > 0 && wc < minWords) { setErr(`تعداد کلمات کم است — ${faDigits(wc)} کلمه فرستادی، حداقل ${faDigits(minWords)} کلمه بنویس ✍️`); return }
    if (sentToday >= dailyCount) { setErr(`سهم امروز پر شده (${faDigits(dailyCount)} متن) — فردا دوباره بنویس 🙏`); return }
    setBusy(true)
    setErr(null)
    setFresh(null)
    setPendingMsg(null)
    try {
      const r = await fetch(`/api/daily-texts?s=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setText('')
      if (j.pendingApproval) {
        // چرخهٔ تأیید استاد (نسخهٔ ۱۱): فیدبک بعد از تایید استاد می‌آید
        setPendingMsg('متن‌ت رسید ✅ استاد فیدبک را بررسی می‌کند و بعد از تاییدش همین‌جا برایت می‌آید 🌟')
      } else {
        setFresh({ score: j.score, feedback: j.feedback })
      }
      qc.invalidateQueries({ queryKey: ['student-diario', token] })
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'خطا')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardContent className="p-4 space-y-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold flex items-center gap-2">
            <PenLine className="w-4 h-4 text-primary" />
            متن روزانه (diario){level ? ` — سطح ${level}` : ''}
          </p>
          <p className="text-xs text-muted-foreground leading-5">
            هر روز چند جمله اسپانیایی دربارهٔ روزت بنویس؛ فیدبک AI — نمره از ۲۰، فهرست غلط‌ها، پیوند با جزوه‌ها و تمرین فردا — بر اساس سطح و چیزهایی که یاد داری می‌آید.
          </p>
        </div>

        {/* آمار */}
        {stats && stats.total > 0 && (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border bg-background/60 py-2">
              <p className="text-sm font-bold num">{faDigits(stats.total)}</p>
              <p className="text-[10px] text-muted-foreground">متن فرستاده</p>
            </div>
            <div className="rounded-xl border bg-background/60 py-2">
              <p className="text-sm font-bold num">{stats.avgScore != null ? `${faDigits(stats.avgScore)}/۲۰` : '—'}</p>
              <p className="text-[10px] text-muted-foreground">میانگین نمره</p>
            </div>
            <div className="rounded-xl border bg-background/60 py-2">
              <p className="text-sm font-bold num">{stats.lastScore != null ? `${faDigits(stats.lastScore)}/۲۰` : '—'}</p>
              <p className="text-[10px] text-muted-foreground">آخرین نمره</p>
            </div>
          </div>
        )}

        {/* فرم ارسال */}
        <div className="space-y-2">
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setErr(null) }}
            rows={4}
            dir="auto"
            disabled={busy}
            maxLength={maxLen}
            placeholder="Hoy aprendí… (چند جملهٔ اسپانیایی دربارهٔ روزت)"
            className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm leading-6 outline-none focus:ring-2 focus:ring-primary/30 resize-y min-h-[96px]"
          />
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>حد استاد: {faDigits(minLen)}–{faDigits(maxLen)} حرف · سهم امروز: {faDigits(Math.max(0, dailyCount - sentToday))} متن باقی</span>
            <span className={cn(text.length > maxLen * 0.9 ? 'text-amber-600' : '')}>{faDigits(text.length)} حرف</span>
          </div>
          {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
          <Button onClick={send} disabled={busy} className="w-full gap-2">
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                در حال خواندن و تصحیح با AI…
              </>
            ) : (
              <>
                <Send className="w-4 h-4 -rotate-45" />
                فرستادن متن روزانه
              </>
            )}
          </Button>
          <p className="text-[11px] text-muted-foreground leading-5">
            سقف روزانه: ۵ متن — هر متن +۵ امتیاز (XP). از ربات تلگرام هم می‌شود: دستور <code>/diario</code>
          </p>
        </div>

        {/* فیدبک تازه */}
        {pendingMsg && (
          <div className="rounded-xl border border-amber-300/70 bg-amber-50 dark:bg-amber-950/30 p-3.5">
            <p className="text-sm leading-6">{pendingMsg}</p>
          </div>
        )}
        {fresh && (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 space-y-2">
            <p className="text-sm font-bold flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              فیدبک امروز — نمره {faDigits(fresh.score)}/۲۰
            </p>
            <p className="text-sm leading-7 whitespace-pre-wrap">{fresh.feedback}</p>
          </div>
        )}

        {/* تاریخچه */}
        {items.length > 0 && (
          <div className="space-y-2.5">
            <p className="text-xs font-medium text-muted-foreground">متن‌های قبلی</p>
            {items.slice(0, 10).map((it) => (
              <div key={it.id} className="rounded-xl border bg-background/60 px-3.5 py-3 space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">{formatJalali(new Date(it.at))}</span>
                  {it.status === 'feedbacked' && it.aiScore != null ? (
                    <Badge variant="secondary" className="num">نمره {faDigits(it.aiScore)}/۲۰</Badge>
                  ) : it.status === 'pending_approval' ? (
                    <Badge className="bg-amber-500">🟡 در انتظار تایید استاد</Badge>
                  ) : it.status === 'rejected' ? (
                    <Badge variant="outline">ردشده — دوباره بنویس</Badge>
                  ) : it.status === 'error' ? (
                    <Badge variant="destructive">فیدبک ناموفق</Badge>
                  ) : (
                    <Badge variant="outline">در انتظار فیدبک</Badge>
                  )}
                </div>
                <p className="leading-6 line-clamp-3" dir="auto">{it.content}</p>
                {it.aiFeedback && (
                  <p className="text-xs leading-6 text-muted-foreground border-t pt-2 whitespace-pre-wrap line-clamp-6" dir="auto">
                    {it.aiFeedback}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ————————— آزمون‌ها —————————

interface ExamListItem {
  id: string; title: string; kind: string; level: string | null; durationMin: number | null
  questionCount: number; bestScore: number | null; finished: boolean
}
interface ExamDetail {
  attemptId: string; title: string; durationMin: number | null
  questions: { id: string; type: string; text: string; options: string[] | null }[]
}
interface ReviewItem {
  id: string; correct: boolean | null; answer: string | null; given: string | null
  explanation: string | null; type: string; options: string[] | null
}

function ExamsSection({ token }: { token: string }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [active, setActive] = useState<ExamDetail | null>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [result, setResult] = useState<{ autoScore: number | null; suggestedLevel: string | null; review: ReviewItem[] | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [qIndex, setQIndex] = useState(0)
  const [deadline, setDeadline] = useState<number | null>(null)

  const list = useQuery<{ exams: ExamListItem[] }>({
    queryKey: ['student-exams', token],
    queryFn: async () => (await fetch(`/api/exams/take?s=${encodeURIComponent(token)}`)).json(),
  })

  // دور ۶ — پرچمِ «اتو-تحویلِ همین آزمون انجام شد» (برای گاردِ تکرار)
  const autoTriedRef = useRef(false)

  const startExam = async (examId: string) => {
    setBusy(true)
    setResult(null)
    setAnswers({})
    setQIndex(0)
    autoTriedRef.current = false // آزمونِ تازه — اتحو-تحویلِ تازه مسلح می‌شود
    try {
      const r = await fetch(`/api/exams/take?s=${encodeURIComponent(token)}&exam=${examId}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setActive(j as ExamDetail)
      if (j.durationMin) setDeadline(Date.now() + j.durationMin * 60_000)
      else setDeadline(null)
    } catch (e) {
      toast({
        title: 'انجام نشد',
        description: e instanceof Error ? e.message : 'خطا',
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    if (!active) return
    setBusy(true)
    try {
      const r = await fetch('/api/exams/take', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ s: token, attemptId: active.attemptId, answers }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setResult(j)
      setActive(null)
      setDeadline(null)
      qc.invalidateQueries({ queryKey: ['student-exams', token] })
    } catch (e) {
      toast({
        title: 'انجام نشد',
        description: e instanceof Error ? e.message : 'خطا',
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  // تایمر معکوس
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!deadline) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [deadline])
  const remaining = deadline ? Math.max(0, deadline - now) : null
  // دور ۶ — اتحو-تحویل با گاردِ سه‌لایه:
  // (۱) دپ‌های ناقص بود → کلژیرِ کهنه و اتو-تحویل گاهی هرگز شلیک نمی‌شد؛
  // (۲) گاردِ busy نبود → اگر شاگرد همان ثانیهٔ آخر دکمهٔ دستی را می‌زد، دو POST
  // همزمان می‌رفت (سرور هم TOCTOU داشت → دو نمره + دو اعلان)؛
  // (۳) autoTried جلوی رگبارِ تکرار را می‌گیرد: اگر ارسال شکست بخورد، فقط همان
  // یک‌بارِ خودکار تلاش می‌شود (دکمهٔ دستی برای تلاش‌های بعدی هست) — حلقهٔ
  // بی‌نهایتِ «شکست → busy آزاد → دوباره» نمی‌سازد.
  useEffect(() => {
    if (remaining !== 0) return
    if (!active || busy || autoTriedRef.current) return
    autoTriedRef.current = true
    void submit()
  }, [remaining, active, busy])

  // ——— در حال آزمون ———
  if (active) {
    const q = active.questions[qIndex]
    const answeredCount = Object.keys(answers).length
    return (
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-bold text-sm">{active.title}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                سؤال {faDigits(qIndex + 1)} از {faDigits(active.questions.length)} • {faDigits(answeredCount)} پاسخ داده
              </p>
            </div>
            {remaining !== null && (
              <Badge variant={remaining < 60_000 ? 'destructive' : 'secondary'} className="font-mono" dir="ltr">
                {Math.floor(remaining / 60_000)}:{String(Math.floor((remaining % 60_000) / 1000)).padStart(2, '0')}
              </Badge>
            )}
          </div>

          <div className="rounded-xl border p-4 space-y-3">
            <p className="text-base font-medium leading-8" dir="auto">{q.text}</p>
            {q.type === 'mc' && q.options && (
              <div className="space-y-2">
                {q.options.map((opt, i) => (
                  <button
                    key={i}
                    onClick={() => setAnswers((a) => ({ ...a, [q.id]: String(i) }))}
                    className={cn(
                      'w-full text-right rounded-lg border px-3 py-2.5 text-sm transition-colors',
                      answers[q.id] === String(i) ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-accent'
                    )}
                    dir="auto"
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
            {q.type === 'tf' && (
              <div className="grid grid-cols-2 gap-2">
                {['درست', 'غلط'].map((v) => (
                  <button
                    key={v}
                    onClick={() => setAnswers((a) => ({ ...a, [q.id]: v }))}
                    className={cn(
                      'rounded-lg border px-3 py-3 text-sm transition-colors',
                      answers[q.id] === v ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-accent'
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
            )}
            {(q.type === 'blank' || q.type === 'open') && (
              <textarea
                className="flex min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                value={answers[q.id] || ''}
                onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                placeholder={q.type === 'blank' ? 'پاسخ را بنویس…' : 'پاسخ تشریحی…'}
                maxLength={1500}
                dir="auto"
              />
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" disabled={qIndex === 0} onClick={() => setQIndex((i) => i - 1)}>
              قبلی
            </Button>
            <div className="flex gap-1 overflow-x-auto scrollbar-none">
              {active.questions.map((qq, i) => (
                <button
                  key={qq.id}
                  onClick={() => setQIndex(i)}
                  className={cn(
                    'w-7 h-7 rounded-md text-xs shrink-0 border transition-colors',
                    i === qIndex ? 'bg-primary text-primary-foreground border-primary' : answers[qq.id] ? 'border-emerald-500 text-emerald-600' : ''
                  )}
                >
                  {faDigits(i + 1)}
                </button>
              ))}
            </div>
            {qIndex < active.questions.length - 1 ? (
              <Button size="sm" onClick={() => setQIndex((i) => i + 1)}>بعدی</Button>
            ) : (
              <Button size="sm" className="gap-1.5 bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={submit}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} تحویل
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    )
  }

  // ——— نتیجهٔ تازه ———
  if (result) {
    return (
      <Card className="rounded-xl">
        <CardContent className="p-5 space-y-3 text-center">
          <Sparkles className="w-10 h-10 text-violet-600 mx-auto" />
          <p className="font-bold">آزمون تحویل شد 🎉</p>
          {result.autoScore != null && (
            <p className="text-3xl font-extrabold text-emerald-600">{faDigits(result.autoScore)}<span className="text-base text-muted-foreground">/۱۰۰</span></p>
          )}
          {result.suggestedLevel && (
            <Badge variant="secondary">سطح پیشنهادی: {result.suggestedLevel}</Badge>
          )}
          {result.review && result.review.length > 0 && (
            <div className="text-right space-y-2 pt-2">
              <p className="text-xs font-medium text-muted-foreground">پاسخ‌نامه:</p>
              {result.review.map((r, i) => (
                <div key={r.id} className={cn('rounded-lg border p-2.5 text-sm space-y-1', r.correct === true ? 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20' : r.correct === false ? 'border-rose-300 bg-rose-50/50 dark:bg-rose-950/20' : '')}>
                  <p className="font-medium flex items-center gap-1.5">
                    {r.correct === true ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : r.correct === false ? <XCircle className="w-4 h-4 text-rose-500" /> : null}
                    {faDigits(i + 1)}. پاسخ درست: <b dir="auto">{r.type === 'mc' && r.options ? r.options[Number(r.answer)] || r.answer : r.answer}</b>
                  </p>
                  {r.given && <p className="text-xs text-muted-foreground">پاسخ تو: {r.given}</p>}
                  {r.explanation && <p className="text-xs leading-6">{r.explanation}</p>}
                </div>
              ))}
            </div>
          )}
          <Button variant="outline" size="sm" onClick={() => setResult(null)}>بازگشت به فهرست</Button>
        </CardContent>
      </Card>
    )
  }

  // ——— فهرست آزمون‌ها ———
  if (list.isLoading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
  // خطای شبکه — به‌جای «باز نیست» دکمهٔ تلاش دوباره نشان بده
  if (list.isError) {
    return (
      <Card className="rounded-xl">
        <CardContent className="py-8 text-center space-y-2">
          <p className="text-sm text-muted-foreground">خطا در دریافت آزمون‌ها — اینترنت را چک کن.</p>
          <Button size="sm" variant="outline" onClick={() => list.refetch()}>تلاش دوباره</Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-3">
      {(list.data?.exams || []).length === 0 && (
        <Card className="rounded-xl"><CardContent className="py-8 text-center text-sm text-muted-foreground">
          آزمون بازی برای تو باز نیست — استاد که آزمون بسازد همین‌جا می‌آید.
        </CardContent></Card>
      )}
      {(list.data?.exams || []).map((e) => (
        <Card key={e.id} className="rounded-xl">
          <CardContent className="p-4 flex flex-wrap items-center gap-3">
            <GraduationCap className="w-5 h-5 text-primary" />
            <div className="flex-1 min-w-40">
              <p className="font-bold text-sm">{e.title}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {faDigits(e.questionCount)} سؤال{e.durationMin ? ` • ${faDigits(e.durationMin)} دقیقه` : ''}
                {e.bestScore != null ? ` • بهترین نمره: ${faDigits(e.bestScore)}` : ''}
              </p>
            </div>
            <Button size="sm" className="gap-1.5" disabled={busy} onClick={() => startExam(e.id)}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {e.finished ? 'تلاش دوباره' : 'شروع'}
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ————————— لغات و فلش‌کارت —————————

interface VocabCardRow {
  id: string; front: string; back: string; example: string | null
  box: number; streak: number; due: boolean; source: string
}

function VocabSection({ token }: { token: string }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [busy, setBusy] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [reviewIdx, setReviewIdx] = useState(0)
  const [sessionDone, setSessionDone] = useState(false)
  const [sessionStats, setSessionStats] = useState({ right: 0, wrong: 0 })

  const { data } = useQuery<{ cards: VocabCardRow[]; dueCount: number; total: number; mastered: number }>({
    queryKey: ['vocab', token],
    queryFn: async () => (await fetch(`/api/vocab?s=${encodeURIComponent(token)}`)).json(),
  })

  const dueCards = useMemo(() => (data?.cards || []).filter((c) => c.due), [data])

  const act = async (body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const r = await fetch('/api/vocab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ s: token, ...body }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      qc.invalidateQueries({ queryKey: ['vocab', token] })
      return true
    } catch (e) {
      toast({
        title: 'انجام نشد',
        description: e instanceof Error ? e.message : 'خطا',
        variant: 'destructive',
      })
      return false
    } finally {
      setBusy(false)
    }
  }

  const startReview = () => {
    setReviewIdx(0)
    setFlipped(false)
    setSessionDone(false)
    setSessionStats({ right: 0, wrong: 0 })
  }

  const review = async (correct: boolean) => {
    const card = dueCards[reviewIdx]
    if (!card) return
    await act({ action: 'review', id: card.id, correct })
    setSessionStats((s) => ({ right: s.right + (correct ? 1 : 0), wrong: s.wrong + (correct ? 0 : 1) }))
    if (reviewIdx + 1 >= Math.min(dueCards.length, 20)) {
      setSessionDone(true)
    } else {
      setReviewIdx((i) => i + 1)
      setFlipped(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* خلاصه */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { l: 'کل لغات', v: faDigits(data?.total ?? 0) },
          { l: 'رسیده برای مرور', v: faDigits(data?.dueCount ?? 0) },
          { l: 'تسلط‌یافته', v: faDigits(data?.mastered ?? 0) },
        ].map((s) => (
          <Card key={s.l} className="rounded-xl"><CardContent className="pt-4 pb-3 text-center">
            <p className="text-lg font-extrabold">{s.v}</p>
            <p className="text-[11px] text-muted-foreground">{s.l}</p>
          </CardContent></Card>
        ))}
      </div>

      {/* مرور فلش‌کارت */}
      {(data?.dueCount ?? 0) > 0 && (
        <Card className="rounded-xl">
          <CardContent className="p-4 space-y-3">
            {!sessionDone && dueCards[reviewIdx] ? (
              <>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">
                    کارت {faDigits(reviewIdx + 1)} از {faDigits(Math.min(dueCards.length, 20))}
                  </p>
                  <Badge variant="secondary" className="text-[10px]">جعبهٔ {faDigits(dueCards[reviewIdx].box)}/۵</Badge>
                </div>
                <div className="rounded-xl border-2 border-dashed p-6 text-center min-h-28 flex flex-col items-center justify-center">
                  <p className="text-xl font-bold" dir="auto">{dueCards[reviewIdx].front}</p>
                  {flipped ? (
                    <div className="mt-3 space-y-1">
                      <p className="text-base text-emerald-700 dark:text-emerald-400">{dueCards[reviewIdx].back}</p>
                      {dueCards[reviewIdx].example && <p className="text-xs text-muted-foreground" dir="auto">{dueCards[reviewIdx].example}</p>}
                    </div>
                  ) : (
                    <Button size="sm" variant="outline" className="mt-3" onClick={() => setFlipped(true)}>نمایش پاسخ</Button>
                  )}
                </div>
                {flipped && (
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" className="gap-1.5 border-rose-300 text-rose-600 hover:bg-rose-50" disabled={busy} onClick={() => review(false)}>
                      <XCircle className="w-4 h-4" /> بلد نبودم
                    </Button>
                    <Button className="gap-1.5 bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => review(true)}>
                      <CheckCircle2 className="w-4 h-4" /> بلد بودم
                    </Button>
                  </div>
                )}
              </>
            ) : sessionDone ? (
              <div className="text-center space-y-2 py-3">
                <Zap className="w-8 h-8 text-amber-500 mx-auto" />
                <p className="font-bold">مرور این دوره تمام شد!</p>
                <p className="text-sm text-muted-foreground">
                  ✅ {faDigits(sessionStats.right)} بلد بودم • ❌ {faDigits(sessionStats.wrong)} بلد نبودم
                </p>
                <p className="text-xs text-muted-foreground">لغت‌های بلد‌نشده زودتر برمی‌گردند و بقیه دیرتر.</p>
              </div>
            ) : (
              <div className="text-center py-2">
                <Button className="gap-1.5" onClick={startReview}>
                  <Layers className="w-4 h-4" /> شروع مرور ({faDigits(Math.min(dueCards.length, 20))} کارت)
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* افزودن لغت */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <p className="text-sm font-medium flex items-center gap-2"><Plus className="w-4 h-4 text-primary" /> افزودن لغت جدید</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">واژهٔ اسپانیایی</Label>
              <Input value={front} onChange={(e) => setFront(e.target.value)} dir="ltr" placeholder="palabra" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">معنی فارسی</Label>
              <Input value={back} onChange={(e) => setBack(e.target.value)} placeholder="واژه" />
            </div>
          </div>
          <Button size="sm" className="w-full" disabled={busy || !front || !back}
            onClick={async () => {
              const ok = await act({ action: 'add', front, back })
              if (ok) { setFront(''); setBack('') }
            }}>
            افزودن به دفترچهٔ من
          </Button>
        </CardContent>
      </Card>

      {/* فهرست لغات */}
      {(data?.cards || []).length > 0 && (
        <Card className="rounded-xl">
          <CardContent className="p-2">
            <p className="text-xs font-medium text-muted-foreground p-2">دفترچهٔ من ({faDigits(data!.total)} لغت)</p>
            <div className="max-h-72 overflow-y-auto divide-y">
              {data!.cards.map((c) => (
                <div key={c.id} className="flex items-center gap-2 py-2 px-2 text-sm">
                  <span className="font-medium flex-1 truncate" dir="auto">{c.front}</span>
                  <span className="text-muted-foreground flex-1 truncate">{c.back}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {c.source === 'ai' && <Sparkles className="w-3 h-3 text-violet-500" />}
                    <span className={cn('text-[10px] rounded-full px-1.5 py-0.5', c.box >= 5 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-muted text-muted-foreground')}>
                      جعبهٔ {faDigits(c.box)}
                    </span>
                    <button className="text-rose-400 hover:text-rose-600" onClick={() => act({ action: 'delete', id: c.id })} aria-label="حذف">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ————————— مالی —————————

function FinanceSection({ token }: { token: string }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  const { data } = useQuery<{
    finance: { debt: number; paid: number; rate: number; packages: { title: string; remaining: number; sessionsCount: number; status?: string }[] } | null
    payments: { id: string; amount: number; paidAt: string | null; note: string | null }[]
  }>({
    queryKey: ['student-finance', token],
    queryFn: async () => (await fetch(`/api/student-finance?s=${encodeURIComponent(token)}`)).json(),
  })

  const declare = async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/student-finance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ s: token, amount: Number(amount) }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setSent(true)
      setAmount('')
      qc.invalidateQueries({ queryKey: ['student-finance', token] })
    } catch (e) {
      toast({
        title: 'انجام نشد',
        description: e instanceof Error ? e.message : 'خطا',
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  const f = data?.finance
  return (
    <div className="space-y-3">
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className={cn('text-lg font-extrabold', (f?.debt ?? 0) > 0 ? 'text-rose-600' : 'text-emerald-600')}>
                {f ? faDigits(Math.max(0, f.debt).toLocaleString('en-US')) : '—'}
              </p>
              <p className="text-[11px] text-muted-foreground">ماندهٔ حساب (تومان)</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-emerald-600">{f ? faDigits(f.paid.toLocaleString('en-US')) : '—'}</p>
              <p className="text-[11px] text-muted-foreground">پرداختی شما</p>
            </div>
            <div>
              <p className="text-lg font-extrabold">{f ? faDigits(f.rate.toLocaleString('en-US')) : '—'}</p>
              <p className="text-[11px] text-muted-foreground">نرخ ساعتی</p>
            </div>
          </div>
          {f && f.packages.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {f.packages.map((p, i) => (
                <div key={i} className="flex items-center justify-between text-xs bg-muted/50 rounded-lg px-3 py-2">
                  <span>{p.title}{p.status === 'expired' && <span className="text-rose-600 ms-1">(منقضی)</span>}</span>
                  <span className="font-medium">{p.status === 'expired' ? 'کارش تمام شد' : `${faDigits(p.remaining)} جلسه مانده از ${faDigits(p.sessionsCount)}`}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <p className="text-sm font-medium flex items-center gap-2"><Wallet className="w-4 h-4 text-primary" /> پرداخت کردی؟ به استاد اطلاع بده</p>
          {sent ? (
            <p className="text-xs text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg p-3 leading-6">
              ثبت شد ✓ استاد بعد از بررسی تاییدش می‌کند. رسید چاپی از بخش «مالی» پنل در دسترس است.
            </p>
          ) : (
            <>
              <div className="flex gap-2">
                <Input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="مبلغ (تومان)" />
                <Button className="shrink-0" disabled={busy || !amount} onClick={declare}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'اعلام'}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                مبلغ را تایپ کن تا برای استاد «در انتظار تایید» ثبت شود — رسید هم از تلگرام با /pago می‌توانی بفرستی.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      {(data?.payments || []).length > 0 && (
        <Card className="rounded-xl">
          <CardContent className="p-2">
            <p className="text-xs font-medium text-muted-foreground p-2">پرداخت‌های ثبت‌شده</p>
            <div className="divide-y">
              {data!.payments.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2 px-2 text-sm">
                  <span className="text-xs text-muted-foreground">{p.paidAt ? new Date(p.paidAt).toLocaleDateString('fa-IR') : '—'}</span>
                  <a href={`/api/finance/invoice/${p.id}?s=${encodeURIComponent(token)}`} target="_blank" rel="noreferrer" className="text-primary text-xs hover:underline">رسید</a>
                  <span className="font-bold">{faDigits(p.amount.toLocaleString('en-US'))} تومان</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}


// ————————— گفتگو با استاد (دور ۴۵) —————————
// چت وب دوطرفه روی همان رشتهٔ ChatMessage تلگرام: پیام استاد از پنل/ربات،
// جواب شاگرد از همین صفحه — با رسید خواندن و لینک‌های کلیک‌شدنی.
// دور ۸۶ — پیام‌رسانِ پیوست‌دار: فایل هم از همین‌جا می‌رود (همان خطِ
// لولهٔ دور ۸۲) و رسانه‌های گفتگو داخل حباب رندر/دانلود می‌شوند.
// دور ۸۹ — پیام صوتی: دکمهٔ 🎙 کنارِ «فایل» — ضبطِ مستقیم تا ۳ دقیقه.

interface ChatData {
  ok: boolean
  teacherName: string
  messages: ChatMsg[]
}

function ChatSection({ token }: { token: string }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // دور ۸۶ — پیوستِ در جریان (فایلِ انتخاب‌شدهٔ شاگرد)
  const [attach, setAttach] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // دور ۸۹ — ضبطِ پیام صوتی: خروجیِ File مثل پیوستِ دستیِ دور ۸۶ می‌نشیند —
  // همان مرزِ ۲۵MB (webUploadFileError) و همان لوله به درایوی استاد
  const voice = useVoiceRecorder({
    onReady: (f) => {
      const fileErr = webUploadFileError(f.name, f.size)
      if (fileErr) {
        setErr(fileErr)
        return
      }
      setErr(null)
      setAttach(f)
    },
  })

  const q = useQuery<ChatData>({
    queryKey: ['student-chat', token],
    refetchInterval: 15_000,
    queryFn: async () => {
      const r = await fetch(`/api/student-view/chat?s=${encodeURIComponent(token)}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      return j
    },
    retry: 1,
  })

  const messages = q.data?.messages || []

  // دور ۸۶ — انتخابِ پیوست: مرزِ همان دور ۸۲ (۲۵MB + deny-list)، سمتِ مرورگر
  const pickAttach = (f: File | null) => {
    if (!f) return
    const fileErr = webUploadFileError(f.name || '', f.size)
    if (fileErr) {
      setErr(fileErr)
      setAttach(null)
      return
    }
    setErr(null)
    setAttach(f)
  }

  const send = async () => {
    if (busy) return
    const body = text.trim()
    if (!body && !attach) return
    setBusy(true); setErr(null)
    try {
      // دور ۸۶ — پیوست: فایل از همان خطِ لولهٔ دور ۸۲ می‌گذرد — درایوی استاد
      // + دفتر کل + همین گفتگو؛ استاد پوشِ مرورگر هم می‌گیرد
      if (attach) {
        const fd = new FormData()
        fd.append('s', token)
        fd.append('file', attach)
        if (body) fd.append('body', body)
        const r = await fetch('/api/student-view/chat', { method: 'POST', body: fd })
        const j = await r.json()
        if (!r.ok) { setErr(j.error || 'ارسال نشد — دوباره تلاش کن'); return }
        setText('')
        setAttach(null)
        await q.refetch()
        return
      }
      const r = await fetch('/api/student-view/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, body }),
      })
      const j = await r.json()
      if (!r.ok) { setErr(j.error || 'ارسال نشد — دوباره تلاش کن'); return }
      setText('')
      await q.refetch()
    } catch { setErr('اینترنت قطع شد؟ دوباره تلاش کن') }
    finally { setBusy(false) }
  }

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <MessageCircle className="w-4 h-4 text-primary" />
            گفتگو با {q.data?.teacherName || 'استاد'}
          </div>
          <span className="text-[10px] text-muted-foreground">
            {q.isFetching ? 'همگام‌سازی…' : 'هر ۱۵ ثانیه تازه می‌شود'}
          </span>
        </div>

        {q.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : q.isError ? (
          <p className="text-sm text-muted-foreground text-center py-6">گفتگو الان بالا نمی‌آید — کمی بعد دوباره امتحان کن.</p>
        ) : (
          <div className="rounded-xl border bg-background/60">
            <ChatThread messages={messages} self="student" heightClass="max-h-[52vh]" token={token} />
          </div>
        )}

        {/* دور ۸۶ — پیوستِ در جریان: نام + حجم + حذف */}
        {attach && (
          <div className="rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] leading-5 text-muted-foreground min-w-0 truncate" dir="auto">
              📎 <span className="font-medium">{attach.name}</span>
              <span className="opacity-70"> · {formatBytes(attach.size)}</span>
            </p>
            <button
              type="button"
              onClick={() => setAttach(null)}
              className="text-muted-foreground hover:text-foreground shrink-0"
              aria-label="حذف پیوست"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* دور ۸۹ — نوارِ ضبط: نقطهٔ چشمک‌زن + شمارندهٔ فارسی + پایان/لغو */}
        {voice.recording && (
          <div className="rounded-lg border border-rose-400/60 bg-rose-500/5 px-2.5 py-1.5 flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-60" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
            </span>
            <p className="text-[11px] leading-5 text-rose-600 dark:text-rose-400 flex-1 min-w-0">
              در حال ضبط… <span className="font-mono">{voiceTickLabel(voice.elapsedMs)}</span>
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={voice.stop}
              className="gap-1 h-7 text-[11px] border-rose-300 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 shrink-0"
              title="پایان ضبط و پیوست به پیام"
            >
              <Square className="w-3 h-3" />
              پایان و پیوست
            </Button>
            <button
              type="button"
              onClick={voice.cancel}
              className="text-muted-foreground hover:text-foreground shrink-0"
              aria-label="لغو ضبط"
              title="لغو ضبط"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="space-y-2">
          <textarea
            id="student-chat-input"
            className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            rows={2}
            placeholder="پیامت به استاد… (سؤال، جواب تکلیف، لینک و هر چیزی)"
            dir="auto"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send() } }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground">
              {err || voice.error ? (
                <span className="text-destructive">{err || voice.error}</span>
              ) : (
                'فایل تا ۲۵ مگابایت — مستقیم به درایوی استاد می‌رود'
              )}
            </span>
            <div className="flex items-center gap-1.5">
              {/* دور ۸۶ — پیوستِ گفتگو: همان خطِ لولهٔ دور ۸۲ */}
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                accept=".jpg,.jpeg,.png,.webp,.heic,.gif,.pdf,.mp3,.m4a,.ogg,.wav,.mp4,.webm,.txt,.docx,.xlsx,.zip"
                onChange={(e) => {
                  pickAttach(e.target.files?.[0] || null)
                  e.target.value = '' // انتخابِ دوبارهٔ همین فایل ممکن بماند
                }}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => fileRef.current?.click()}
                disabled={busy || voice.recording}
                className="gap-1.5"
                title="ارسال فایل — در درایوی استاد و همین گفتگو ثبت می‌شود"
              >
                <Paperclip className="w-4 h-4" />
                فایل
              </Button>
              {/* دور ۸۹ — ضبطِ پیام صوتی: مثل تلگرام؛ بعد از پایان با «بفرست» می‌رود */}
              {voice.supported && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void voice.start()}
                  disabled={busy || voice.recording}
                  className="gap-1.5"
                  title="ضبط پیام صوتی — تا ۳ دقیقه؛ بعد از پایان با «بفرست» می‌رود"
                  aria-label="ضبط پیام صوتی"
                >
                  <Mic className="w-4 h-4" />
                  ویس
                </Button>
              )}
              <Button size="sm" id="student-chat-send" onClick={send} disabled={busy || voice.recording || (!text.trim() && !attach)} className="gap-1.5">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                بفرست
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ————————— ارسال سند به استاد (دور ۸۲ — گام ۴) —————————
// شاگرد بدون تلگرام، مستقیم از مرورگر: فایل → درایوی استاد (پوشهٔ شمسیِ
// «دریافتی از وب») + ردیف دفتر کل + خبر در جریان گفتگو. مرزِ فایل همان
// ارسال استاد است: ۲۵ مگابایت، بدون پسوند اجرایی/اسکریپت (webUploadFileError).
// دور ۸۵ — نمرهٔ ۱-۵ و بازخوردِ استاد روی هر ردیف می‌آید (gradeMeta).

interface WebUploadRow {
  id: string
  fileName: string
  fileSize: number
  kind: string
  caption: string | null
  createdAt: string
  /** دور ۸۵ — نمرهٔ استاد: ۱ تا ۵ یا null (بررسی‌نشده) */
  grade: number | null
  /** دور ۸۵ — مُهرِ زمانِ نمره */
  gradedAt: string | null
  /** دور ۸۵ — بازخوردِ متنیِ استاد */
  feedback: string | null
}

function DriveSection({ token }: { token: string }) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [okMsg, setOkMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const list = useQuery<{ ok: boolean; uploads: WebUploadRow[] }>({
    queryKey: ['student-uploads', token],
    refetchInterval: 60_000,
    queryFn: async () => {
      const r = await fetch(`/api/student-view/upload?s=${encodeURIComponent(token)}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      return j
    },
    retry: 1,
  })

  const uploads = list.data?.uploads || []

  const send = async () => {
    const f = fileRef.current?.files?.[0]
    if (!f) {
      setErr('اول فایل را انتخاب کن')
      return
    }
    if (busy) return
    setBusy(true)
    setErr(null)
    setOkMsg(null)
    try {
      const fd = new FormData()
      fd.append('file', f)
      if (note.trim()) fd.append('note', note.trim())
      const r = await fetch(`/api/student-view/upload?s=${encodeURIComponent(token)}`, {
        method: 'POST',
        body: fd,
      })
      const j = await r.json()
      if (!r.ok) {
        setErr(j.error || 'ارسال نشد — دوباره تلاش کن')
        return
      }
      setOkMsg(`«${j.exchange?.fileName || f.name}» رسید ✓ — استاد در جریان است`)
      setNote('')
      if (fileRef.current) fileRef.current.value = ''
      qc.invalidateQueries({ queryKey: ['student-uploads', token] })
    } catch {
      setErr('اینترنت قطع شد؟ دوباره تلاش کن')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardContent className="p-4 space-y-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold flex items-center gap-2">
            <CloudUpload className="w-4 h-4 text-primary" />
            ارسال سند به استاد
          </p>
          <p className="text-xs text-muted-foreground leading-5">
            تکلیف، تمرین یا هر فایلی (تا ۲۵ مگابایت) را همین‌جا بفرست — فایل در گوگل درایوی
            استاد و گفتگوی شما ثبت می‌شود؛ نمره و بازخوردِ استاد هم همین‌جا و در تلگرامت می‌آید.
          </p>
        </div>

        <div className="space-y-2">
          <input
            ref={fileRef}
            type="file"
            disabled={busy}
            accept=".jpg,.jpeg,.png,.webp,.heic,.gif,.pdf,.mp3,.m4a,.ogg,.wav,.mp4,.webm,.txt,.docx,.xlsx,.zip"
            className="w-full text-sm rounded-xl border bg-background px-3 py-2.5 file:me-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-primary file:text-xs"
          />
          <textarea
            value={note}
            onChange={(e) => {
              setNote(e.target.value)
              setErr(null)
            }}
            rows={2}
            dir="auto"
            disabled={busy}
            maxLength={400}
            placeholder="یادداشت برای استاد… (اختیاری — مثلاً: تمرین درس ۳)"
            className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm leading-6 outline-none focus:ring-2 focus:ring-primary/30 resize-y min-h-16"
          />
          <Button onClick={send} disabled={busy} className="w-full gap-2">
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                در حال ارسال…
              </>
            ) : (
              <>
                <CloudUpload className="w-4 h-4" />
                فرستادن برای استاد
              </>
            )}
          </Button>
          {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
          {okMsg && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg p-3 leading-6">
              {okMsg}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground leading-5">
            سقف: ۲۰ فایل در هر ساعت — فایل‌های اجرایی/اسکریپت قابل ارسال نیستند.
          </p>
        </div>

        {list.isLoading ? (
          <div className="flex justify-center py-4">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : uploads.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">سندهای ارسالیِ اخیر</p>
            {uploads.slice(0, 8).map((u) => {
              const gm = gradeMeta(u.grade ?? null)
              return (
                <div
                  key={u.id}
                  className="rounded-xl border bg-background/60 px-3.5 py-2.5 space-y-1"
                >
                  <div className="flex items-center gap-2 text-sm">
                    <span className="flex-1 truncate" dir="auto" title={u.fileName}>
                      {u.fileName}
                    </span>
                    {/* دور ۸۵ — نمرهٔ استاد روی همین سند (هم‌مقیاسِ نمرهٔ تکلیف) */}
                    {u.grade != null && (
                      <Badge variant="outline" className={cn('text-[10px] shrink-0', gm.badge)}>
                        <Star className="w-3 h-3" />
                        {gm.label}
                      </Badge>
                    )}
                    <Badge variant="outline" className="text-[10px] shrink-0">
                      {u.kind}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground shrink-0">{formatBytes(u.fileSize)}</span>
                    <span className="text-[11px] text-muted-foreground shrink-0">{formatJalali(u.createdAt)}</span>
                  </div>
                  {/* دور ۸۵ — بازخوردِ استاد روی همین سند */}
                  {u.feedback && (
                    <p
                      className="text-xs leading-6 text-amber-700 dark:text-amber-300/90 truncate"
                      title={u.feedback}
                      dir="auto"
                    >
                      بازخوردِ استاد: «{u.feedback}»
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
