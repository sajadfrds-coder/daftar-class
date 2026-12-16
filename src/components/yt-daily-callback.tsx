'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Loader2, XCircle, Youtube } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/client'

/**
 * کال‌بک اتصال Google YouTube برای ماژول Daily YouTube Assignment.
 * بعد از اجازهٔ گوگل، استاد به همین صفحه برمی‌گردد؛ کدِ OAuth با
 * state (yt:<csrf>) برای تکمیل اتصال به سرور می‌رود.
 */
export default function YtDailyCallback({ code, state, error }: { code: string | null; state: string | null; error: string | null }) {
  const canConnect = Boolean(code) && Boolean(state) && !error
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>(canConnect ? 'loading' : 'error')
  const [message, setMessage] = useState(
    canConnect ? '' : 'اتصال به Google لغو شد یا با خطا مواجه شد.'
  )
  const [email, setEmail] = useState('')
  const ran = useRef(false)

  useEffect(() => {
    if (!canConnect || !code || !state || ran.current) return
    ran.current = true

    api<{ ok: boolean; email?: string }>('/api/yt-daily/oauth/callback', {
      body: { code, state, origin: window.location.origin },
    })
      .then((r) => {
        setStatus('ok')
        setEmail(r.email || '')
        setMessage('حساب Google YouTube متصل شد! حالا می‌توانی به ربات تلگرام برگردی و /ytd_on را بزنی.')
      })
      .catch((e) => {
        setStatus('error')
        setMessage(e instanceof Error ? e.message : 'اتصال ناموفق بود')
      })
  }, [canConnect, code, state])

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-6" dir="rtl">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-sm">
        {status === 'loading' && (
          <>
            <Loader2 className="w-10 h-10 text-primary animate-spin mx-auto" />
            <p className="mt-4 text-sm text-muted-foreground">در حال وصل‌کردن Google YouTube…</p>
          </>
        )}
        {status === 'ok' && (
          <>
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال انجام شد 🎉</h1>
            {email && (
              <p className="mt-1 text-xs text-muted-foreground flex items-center justify-center gap-1">
                <Youtube className="w-3 h-3" />
                حساب: {email}
              </p>
            )}
            <p className="mt-3 text-sm text-muted-foreground">{message}</p>
            <p className="mt-3 text-xs text-muted-foreground">
              می‌توانی این پنجره را ببندی و به ربات تلگرام برگردی.
            </p>
          </>
        )}
        {status === 'error' && (
          <>
            <XCircle className="w-10 h-10 text-destructive mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال ناموفق</h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              دوباره از ربات تلگرام، <code>/ytd_connect</code> را بزن.
            </p>
            <Button asChild variant="outline" className="mt-6">
              <Link href="/">بازگشت</Link>
            </Button>
          </>
        )}
      </div>
    </main>
  )
}
