'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot, Brain, CheckCircle2, GraduationCap, Layers, Loader2, MessageCircle,
  PenLine, Plus, Send, Sparkles, Trash2, Volume2, Wallet, XCircle, Zap,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { faDigits, formatJalali } from '@/lib/jalali'

/**
 * بخش‌های جدید پنل شاگرد (فازهای ۱-۳):
 * آزمون آنلاین، فلش‌کارت لایتنر، وضعیت مالی، گفتگو با معلم هوشمند
 * و متن روزانه با فیدبک AI (نسخهٔ ۷).
 */

type Section = 'tasks' | 'exams' | 'vocab' | 'finance' | 'ai' | 'diario'

/** کلیدِ دسترسی هر بخش (نسخهٔ ۱۴) — هماهنگ با perm-defs */
const SECTION_PERM: Partial<Record<Section, string>> = {
  diario: 'diario',
  exams: 'examen',
  vocab: 'tarjetas',
  finance: 'finanzas',
  ai: 'ai',
}

const SECTION_BUTTONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'diario', label: 'متن روزانه', icon: PenLine },
  { id: 'exams', label: 'آزمون‌ها', icon: GraduationCap },
  { id: 'vocab', label: 'لغات و فلش‌کارت', icon: Layers },
  { id: 'finance', label: 'مالی', icon: Wallet },
  { id: 'ai', label: 'دستیار هوشمند', icon: Bot },
]

export default function StudentExtras({ token, name, level, perms }: { token: string; name: string; level: string | null; perms?: Record<string, boolean> | null }) {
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

      {section === 'diario' && visible('diario') && <DiarioSection token={token} level={level} />}
      {section === 'exams' && visible('exams') && <ExamsSection token={token} />}
      {section === 'vocab' && visible('vocab') && <VocabSection token={token} />}
      {section === 'finance' && visible('finance') && <FinanceSection token={token} />}
      {section === 'ai' && visible('ai') && <AiChatSection token={token} name={name} level={level} />}
    </div>
  )
}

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

  const send = async () => {
    const content = text.trim()
    if (content.length < 10) { setErr('چند جملهٔ کامل اسپانیایی بنویس ✍️'); return }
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

  const stats = list.data?.stats
  const items = list.data?.dailyTexts ?? []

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
            placeholder="Hoy aprendí… (چند جملهٔ اسپانیایی دربارهٔ روزت)"
            className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm leading-6 outline-none focus:ring-2 focus:ring-primary/30 resize-y min-h-[96px]"
          />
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

  const startExam = async (examId: string) => {
    setBusy(true)
    setResult(null)
    setAnswers({})
    setQIndex(0)
    try {
      const r = await fetch(`/api/exams/take?s=${encodeURIComponent(token)}&exam=${examId}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setActive(j as ExamDetail)
      if (j.durationMin) setDeadline(Date.now() + j.durationMin * 60_000)
      else setDeadline(null)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'خطا')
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
      alert(e instanceof Error ? e.message : 'خطا')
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
  useEffect(() => {
    if (remaining === 0 && active) void submit()
     
  }, [remaining])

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
      alert(e instanceof Error ? e.message : 'خطا')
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
  const qc = useQueryClient()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  const { data } = useQuery<{
    finance: { debt: number; paid: number; rate: number; packages: { title: string; remaining: number; sessionsCount: number }[] } | null
    payments: { id: string; amount: number; paidAt: string; note: string | null }[]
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
      alert(e instanceof Error ? e.message : 'خطا')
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
                  <span>{p.title}</span>
                  <span className="font-medium">{faDigits(p.remaining)} جلسه مانده از {faDigits(p.sessionsCount)}</span>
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
                  <span className="text-xs text-muted-foreground">{new Date(p.paidAt).toLocaleDateString('fa-IR')}</span>
                  <a href={`/api/finance/invoice/${p.id}`} target="_blank" rel="noreferrer" className="text-primary text-xs hover:underline">رسید</a>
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

// ————————— دستیار هوشمند —————————

interface ChatMsg { role: 'user' | 'assistant'; content: string }

/** چیپ‌های سؤال سریع برای شروع گفتگو */
const QUICK_QUESTIONS = [
  'فرق ser و estar چیست؟',
  '¿Cómo pido un café con leche?',
  '۵ واژهٔ مهم رستوران را یادم بده',
  'جمله‌ام را تصحیح کن: Yo gusta la música',
]

function AiChatSection({ token, name, level }: { token: string; name: string; level: string | null }) {
  const [mode, setMode] = useState<'tutor' | 'conversation'>('tutor')
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<ChatMsg[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [speakingId, setSpeakingId] = useState<number | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  // بازیابی حافظهٔ گفتگو از سرور — گفتگو از هر دستگاهی ادامه پیدا می‌کند
  useEffect(() => {
    let alive = true
    fetch(`/api/ai?s=${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j?.messages?.length) setHistory(j.messages)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [token])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [history, busy])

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
        body: JSON.stringify({ action: 'chat', s: token, history: next.slice(-6), mode }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setHistory((h) => [...h, { role: 'assistant', content: j.reply }])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطا')
      setHistory((h) => h.slice(0, -1))
      setInput(content)
    } finally {
      setBusy(false)
    }
  }

  /** تلفظ فارسیِ جملهٔ اسپانیایی با صدای طبیعی (TTS) */
  const speak = async (index: number, text: string) => {
    if (speakingId != null) return
    // فقط بخش اسپانیایی را جدا کن (قبل از پرانتز ترجمهٔ فارسی)
    const es = text.replace(/\([^)]*\)/g, '').trim() || text
    setSpeakingId(index)
    try {
      const r = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'tts', s: token, text: es.slice(0, 300) }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      await new Promise<void>((resolve) => {
        const audio = new Audio(`data:audio/wav;base64,${j.audio}`)
        audio.onended = () => resolve()
        audio.onerror = () => resolve()
        void audio.play()
      })
    } catch {
      setError('پخش صدا الان ممکن نیست')
    } finally {
      setSpeakingId(null)
    }
  }

  return (
    <Card className="rounded-xl">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium flex items-center gap-2">
            <Brain className="w-4 h-4 text-violet-600" />
            معلم خصوصی هوشمند
          </p>
          <div className="flex rounded-lg border overflow-hidden">
            <button
              onClick={() => setMode('tutor')}
              className={cn('px-2.5 py-1.5 text-xs', mode === 'tutor' ? 'bg-primary text-primary-foreground' : '')}
            >
              آموزش
            </button>
            <button
              onClick={() => setMode('conversation')}
              className={cn('px-2.5 py-1.5 text-xs', mode === 'conversation' ? 'bg-primary text-primary-foreground' : '')}
            >
              مکالمه
            </button>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground leading-5">
          {mode === 'tutor'
            ? 'سؤال‌های اسپانیایی‌ات را بپرس — گرامر، واژه، ترجمه. آخر هر جواب یک تمرین کوچک هم می‌گیری.'
            : 'با دستیار به اسپانیایی گفتگو کن؛ ترجمهٔ فارسی هر جوابش داخل پرانتز است. غلط‌های مهم را همان‌جا اصلاح می‌کند.'}
          {level ? ` (سطح شما: ${level})` : ''}
        </p>

        {history.length === 0 && (
          <div className="flex flex-wrap gap-1.5">
            {QUICK_QUESTIONS.map((q) => (
              <button
                key={q}
                onClick={() => send(q)}
                dir="auto"
                className="text-xs px-3 py-1.5 rounded-full border hover:bg-accent transition-colors text-muted-foreground"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-2 max-h-96 overflow-y-auto rounded-xl border p-3 bg-muted/20 min-h-24">
          {history.length === 0 && (
            <div className="text-center py-4">
              <MessageCircle className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-xs text-muted-foreground">سلام {name}! هر چیزی که می‌خواهی بپرس…</p>
            </div>
          )}
          {history.map((m, i) => (
            <div key={i} className={cn('flex gap-1.5', m.role === 'user' ? 'justify-start' : 'justify-end')}>
              <div
                className={cn(
                  'max-w-[85%] rounded-xl px-3 py-2 text-sm leading-7 whitespace-pre-wrap',
                  m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-card border'
                )}
                dir="auto"
              >
                {m.content}
              </div>
              {m.role === 'assistant' && (
                <button
                  onClick={() => speak(i, m.content)}
                  title="شنیدن تلفظ"
                  className="shrink-0 self-end h-8 w-8 rounded-full border flex items-center justify-center text-violet-600 hover:bg-accent"
                >
                  {speakingId === i ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
              )}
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
            placeholder={mode === 'tutor' ? 'مثلاً: فرق ser و estar چیست؟' : '¡Hola! ¿Cómo estás?'}
            dir="auto"
          />
          <Button className="shrink-0" disabled={busy || !input.trim()} onClick={() => send()}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
