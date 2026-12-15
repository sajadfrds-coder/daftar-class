'use client'

/**
 * کارت «تیکت‌ها» (نسخهٔ ۳۲) — در پنل تنظیمات استاد:
 * لیست تیکت‌های شاگردها با ماتریس فوریت×اهمیت، پاسخ و بستن.
 * همان دیتای ربات؛ پاسخ مستقیم در تلگرام شاگرد تحویل می‌شود.
 */

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Ticket, Loader2, Send, CheckCircle2, RotateCcw } from 'lucide-react'
import { faDigits } from '@/lib/jalali'
import { formatJalali } from '@/lib/jalali'

interface TicketRow {
  id: string
  name: string | null
  subject: string
  urgency: string
  importance: string
  priority: string
  status: string
  message: string
  reply: string | null
  createdAt: string
  lastActivityAt: string
}

const PRIORITY_STYLE: Record<string, { label: string; cls: string }> = {
  P1: { label: '🔴 فوری و مهم', cls: 'bg-red-500/15 text-red-600 dark:text-red-400' },
  P2: { label: '🟠 مهم / نیمه‌فوری', cls: 'bg-orange-500/15 text-orange-600 dark:text-orange-400' },
  P3: { label: '🟡 معمولی', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  P4: { label: '🟢 کم', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
}

const SUBJECT_FA: Record<string, string> = {
  class: 'وقت/برنامه کلاس',
  homework: 'تکلیف و تمرین',
  finance: 'مالی و شهریه',
  technical: 'مشکل فنی',
  suggestion: 'پیشنهاد',
  other: 'موضوع دیگر',
}

const STATUS_FA: Record<string, string> = { open: 'باز', answered: 'پاسخ‌داده', closed: 'بسته' }

const FILTERS = [
  { key: 'open', label: 'باز' },
  { key: 'answered', label: 'پاسخ‌داده' },
  { key: 'p1', label: 'فوری' },
  { key: 'all', label: 'همه' },
]

export function TicketsCard() {
  const qc = useQueryClient()
  const [filter, setFilter] = useState('open')
  const [replyFor, setReplyFor] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const list = useQuery<{ items: TicketRow[]; stats: { open: number; answered: number; closed: number; p1: number } }>({
    queryKey: ['tickets', filter],
    queryFn: async () => {
      const r = await fetch(`/api/tickets?status=${filter}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا در خواندن تیکت‌ها')
      return j
    },
    refetchInterval: 60_000,
  })

  const act = async (action: string, id: string, reply?: string) => {
    setBusy(true)
    setErr(null)
    try {
      const r = await fetch('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id, reply }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      if (action === 'reply') {
        setReplyFor(null)
        setReplyText('')
      }
      qc.invalidateQueries({ queryKey: ['tickets'] })
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const st = list.data?.stats

  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Ticket className="w-4 h-4 text-primary" />
          تیکت‌های شاگردها
          {st && (
            <span className="text-xs font-normal text-muted-foreground">
              — باز: {faDigits(st.open)} · پاسخ‌داده: {faDigits(st.answered)} · فوری: {faDigits(st.p1)}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground leading-6">
          شاگردها از ربات تیکت می‌سازند (موضوع × فوریت × اهمیت). پاسخِ تو مستقیم در تلگرامشان تحویل می‌شود؛ همین‌جا هم از ربات (پنل مدیریت ← تیکت‌ها) در دسترس است.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <Button key={f.key} size="sm" variant={filter === f.key ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setFilter(f.key)}>
              {f.label}
            </Button>
          ))}
        </div>
        {list.isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground mx-auto" />}
        {list.error && <p className="text-xs text-destructive">{(list.error as Error).message}</p>}
        {list.data && list.data.items.length === 0 && (
          <p className="text-xs text-muted-foreground py-4 text-center">هیچ تیکتی در این وضعیت نیست 🌻</p>
        )}
        <div className="space-y-2">
          {list.data?.items.map((t) => {
            const p = PRIORITY_STYLE[t.priority] || PRIORITY_STYLE.P3
            return (
              <div key={t.id} className="rounded-lg border p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5 justify-between">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={`text-[11px] px-2 py-0.5 rounded-full ${p.cls}`}>{p.label}</span>
                    <span className="text-xs font-bold">{t.name || 'ناشناس'}</span>
                    <span className="text-[11px] text-muted-foreground">· {SUBJECT_FA[t.subject] || t.subject}</span>
                    <span className="text-[11px] text-muted-foreground">· {STATUS_FA[t.status] || t.status}</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground">{formatJalali(t.createdAt)}</span>
                </div>
                <p className="text-xs leading-6 whitespace-pre-wrap">{t.message.slice(0, 500)}</p>
                {t.reply && (
                  <p className="text-[11px] leading-5 bg-muted/60 rounded-md p-2">
                    <b>پاسخ تو:</b> {t.reply.slice(0, 300)}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5 items-center">
                  {t.status !== 'closed' && (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => { setReplyFor(replyFor === t.id ? null : t.id); setReplyText('') }}>
                        <Send className="w-3.5 h-3.5 ml-1" /> پاسخ
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => act('close', t.id)}>
                        <CheckCircle2 className="w-3.5 h-3.5 ml-1" /> بستن
                      </Button>
                    </>
                  )}
                  {t.status === 'closed' && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => act('reopen', t.id)}>
                      <RotateCcw className="w-3.5 h-3.5 ml-1" /> بازکردن دوباره
                    </Button>
                  )}
                </div>
                {replyFor === t.id && (
                  <div className="flex gap-1.5">
                    <Input
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="متن پاسخ — در تلگرام شاگرد می‌رسد…"
                      className="h-8 text-xs"
                      dir="auto"
                    />
                    <Button size="sm" className="h-8" disabled={busy || !replyText.trim()} onClick={() => act('reply', t.id, replyText.trim())}>
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {err && <p className="text-xs text-destructive">{err}</p>}
      </CardContent>
    </Card>
  )
}
