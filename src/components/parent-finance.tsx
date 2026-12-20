'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, FileText, Loader2, MessageSquare, Send, Wallet } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { faDigits } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'

/**
 * تب «مالی و کارنامه» پنل والدین (فاز ۱+۲+۴):
 * وضعیت بدهی/پکیج‌ها، کارنامهٔ چاپی، پیام به استاد و درخواست جلسه.
 */

interface ParentFinanceData {
  children: {
    name: string
    debt: number
    paid: number
    packages: { title: string; remaining: number; sessionsCount: number }[]
  }[]
  totalDebt: number
}

export default function ParentFinance({ token, mode }: { token: string; mode: 'single' | 'family' }) {
  const { toast } = useToast()
  const [message, setMessage] = useState('')
  const [isMeeting, setIsMeeting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  // حالت خانواده توکن = familyKey است → پارامتر f؛ تک‌فرزند → p
  // (قبلاً همیشه p فرستاده می‌شد و در حالت خانواده لینک ۴۰۴ می‌شد)
  const q = useQuery<ParentFinanceData>({
    queryKey: ['parent-finance', mode, token],
    queryFn: async () => {
      const r = await fetch(`/api/student-finance?${mode === 'family' ? 'f' : 'p'}=${encodeURIComponent(token)}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      return j as ParentFinanceData
    },
    retry: 1,
  })

  const send = async () => {
    if (!message.trim()) return
    setBusy(true)
    try {
      const r = await fetch('/api/parent-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'family' ? { f: token, kind: isMeeting ? 'meeting' : 'message', text: message } : { p: token, kind: isMeeting ? 'meeting' : 'message', text: message }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا')
      setSent(true)
      setMessage('')
    } catch (e) {
      toast({
        title: 'ارسال نشد',
        description: e instanceof Error ? e.message : 'خطا در ارسال',
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* وضعیت مالی فرزندان */}
      {q.isLoading ? (
        <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
      ) : q.isError ? (
        // خطای شبکه — دکمهٔ تلاش دوباره، نه سکوت
        <Card className="rounded-xl">
          <CardContent className="py-6 text-center space-y-2">
            <p className="text-sm text-muted-foreground">
              {q.error instanceof Error ? q.error.message : 'خطا در دریافت وضعیت مالی — اینترنت را چک کن.'}
            </p>
            <Button size="sm" variant="outline" onClick={() => q.refetch()}>تلاش دوباره</Button>
          </CardContent>
        </Card>
      ) : q.data ? (
        <>
          <Card className="rounded-xl">
            <CardContent className="p-4 space-y-3">
              <p className="text-sm font-medium flex items-center gap-2">
                <Wallet className="w-4 h-4 text-primary" /> وضعیت مالی
              </p>
              {q.data.children.map((c) => (
                <div key={c.name} className="flex flex-wrap items-center gap-2 text-sm border-b last:border-0 pb-2.5 last:pb-0">
                  <span className="font-medium">{c.name}</span>
                  <span className={cn('font-bold', c.debt > 0 ? 'text-rose-600' : 'text-emerald-600')}>
                    {c.debt > 0 ? `${faDigits(Math.round(c.debt).toLocaleString('en-US'))} تومان بدهی` : 'تسویه ✓'}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    پرداختی: {faDigits(Math.round(c.paid).toLocaleString('en-US'))} تومان
                  </span>
                  {c.packages.filter((p) => p.remaining > 0).map((p, i) => (
                    <span key={`${p.title}-${i}`} className="text-[11px] bg-muted rounded-full px-2 py-0.5">
                      {p.title}: {faDigits(p.remaining)} جلسه مانده
                    </span>
                  ))}
                </div>
              ))}
              {q.data.totalDebt > 0 && (
                <p className="text-xs text-muted-foreground leading-6 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-2.5">
                  ماندهٔ کل خانواده: {faDigits(Math.round(q.data.totalDebt).toLocaleString('en-US'))} تومان —
                  یادآوری پرداخت هر هفته از طریق تلگرام هم ارسال می‌شود.
                </p>
              )}
            </CardContent>
          </Card>

          {/* کارنامهٔ چاپی */}
          <Card className="rounded-xl">
            <CardContent className="p-4">
              <p className="text-sm font-medium flex items-center gap-2 mb-2">
                <FileText className="w-4 h-4 text-primary" /> کارنامهٔ آموزشی
              </p>
              <p className="text-xs text-muted-foreground mb-3 leading-6">
                کارنامهٔ کامل (نمرات، جلسات، تمرین‌ها و تحلیل پیشرفت) را می‌توانید چاپ یا PDF ذخیره کنید.
              </p>
              {/* دور ۲۲: در حالت خانواده توکن = familyKey است → پارامتر f؛ وگرنه p (قبلاً همیشه p می‌رفت و ۴۰۴ می‌شد) */}
              <a
                href={`/api/report-card?${mode === 'family' ? 'f' : 'p'}=${encodeURIComponent(token)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm font-medium"
              >
                <FileText className="w-4 h-4" /> مشاهدهٔ کارنامه
              </a>
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* پیام به استاد / درخواست جلسه */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium flex items-center gap-2">
              {isMeeting ? <CalendarClock className="w-4 h-4 text-primary" /> : <MessageSquare className="w-4 h-4 text-primary" />}
              {isMeeting ? 'درخواست جلسه با استاد' : 'پیام به استاد'}
            </p>
            <button className="text-xs text-primary hover:underline" onClick={() => { setIsMeeting(!isMeeting); setSent(false) }}>
              {isMeeting ? 'می‌خواهم پیام بفرستم' : 'می‌خواهم جلسه بخواهم'}
            </button>
          </div>
          {sent ? (
            <p className="text-xs text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg p-3 leading-6">
              {isMeeting
                ? 'درخواست جلسه ثبت شد ✓ استاد از طریق تلگرام با شما هماهنگ می‌کند.'
                : 'پیامت رسید ✓ جواب از طریق تلگرام یا همین صفحه اعلام می‌شود.'}
            </p>
          ) : (
            <>
              <textarea
                className="flex min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={isMeeting ? 'زمان‌های مناسب و موضوع مورد نظر را بنویسید…' : 'سؤال یا نکته‌ای که دارید…'}
              />
              <Button size="sm" className="gap-1.5" disabled={busy || !message.trim()} onClick={send}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5 -rotate-45" />}
                {isMeeting ? 'ارسال درخواست جلسه' : 'ارسال پیام'}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
