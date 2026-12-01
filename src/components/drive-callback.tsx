'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Loader2, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/client'

export default function DriveCallback({ code, error }: { code: string | null; error: string | null }) {
  const canConnect = Boolean(code) && !error
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>(canConnect ? 'loading' : 'error')
  const [message, setMessage] = useState(
    canConnect ? '' : 'اتصال به گوگل لغو شد یا با خطا مواجه شد.'
  )
  const ran = useRef(false)

  useEffect(() => {
    if (!canConnect || !code || ran.current) return
    ran.current = true

    api<{ ok: boolean }>('/api/drive/exchange', {
      body: { code, origin: window.location.origin },
    })
      .then(() => {
        setStatus('ok')
        setMessage('گوگل درایو با موفقیت متصل شد!')
      })
      .catch((e) => {
        setStatus('error')
        setMessage(e instanceof Error ? e.message : 'اتصال ناموفق بود')
      })
  }, [canConnect, code])

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-sm">
        {status === 'loading' && (
          <>
            <Loader2 className="w-10 h-10 text-primary animate-spin mx-auto" />
            <p className="mt-4 text-sm text-muted-foreground">در حال اتصال به گوگل درایو…</p>
          </>
        )}
        {status === 'ok' && (
          <>
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال انجام شد</h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>
            <Button asChild className="mt-6">
              <Link href="/">بازگشت به دفتر کلاس</Link>
            </Button>
          </>
        )}
        {status === 'error' && (
          <>
            <XCircle className="w-10 h-10 text-destructive mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال ناموفق</h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>
            <Button asChild variant="outline" className="mt-6">
              <Link href="/">بازگشت</Link>
            </Button>
          </>
        )}
      </div>
    </main>
  )
}
