'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/client'

/**
 * کال‌بک اتصال درایو استاد (دور ۴۲) —
 * اگر گوگل با «Access blocked / verification» برگرداند، به‌جای پیام بی‌خاصیت
 * «لغو شد»، راه‌حل دقیقِ کنسول گوگل + دکمهٔ تلاش دوباره نشان داده می‌شود.
 */
export default function DriveCallback({ code, error }: { code: string | null; error: string | null }) {
  const canConnect = Boolean(code) && !error
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>(canConnect ? 'loading' : 'error')
  const [message, setMessage] = useState(
    canConnect ? '' : 'اتصال به گوگل لغو شد یا با خطا مواجه شد.'
  )
  const [retrying, setRetrying] = useState(false)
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

  // تلاش دوباره — لینک اتصال تازه می‌گیرد و مستقیم به گوگل برمی‌گردیم
  const retry = async () => {
    setRetrying(true)
    try {
      const r = await api<{ url: string }>(`/api/drive/auth-url?origin=${encodeURIComponent(window.location.origin)}`)
      window.location.href = r.url
    } catch (e) {
      setRetrying(false)
      setMessage(e instanceof Error ? e.message : 'ساخت لینک اتصال ناموفق بود')
    }
  }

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
            <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال ناموفق</h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>

            {/* دور ۴۲ — راهنمای اختصاصی خطای «Access blocked … verification process» */}
            <div className="mt-4 text-right text-xs leading-6 text-muted-foreground rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3 py-3 space-y-2">
              <p className="font-medium text-amber-700 dark:text-amber-400">
                اگر در گوگل این پیام را دیدی: «Access blocked: … has not completed the Google verification process»
              </p>
              <p>
                برنامهٔ گوگلِ این اپ هنوز در حالت <b>Testing</b> است و جیمیل تو در فهرست «Test users» نیست.
                یک‌بار برای همیشه درستش کن (دقیقه‌ای):
              </p>
              <ol className="list-decimal pr-4 space-y-1">
                <li>
                  به{' '}
                  <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                    Google Cloud Console
                  </a>{' '}
                  برو (همان پروژه‌ای که Client ID از آن ساخته شده).
                </li>
                <li>
                  منوی <b>APIs &amp; Services ← OAuth consent screen</b> (یا <b>Audience</b>) را باز کن.
                </li>
                <li>
                  <b>راه پایدار (پیشنهادی):</b> روی دکمهٔ <b>PUBLISH APP</b> بزن تا وضعیت به
                  «In production» برود. بعدش هنگام اتصال، صفحهٔ هشدار زرد نشان داده می‌شود —
                  روی <b>Advanced ← Go to … (unsafe)</b> بزن و اجازه بده. توکن می‌ماند و شاگردها هم می‌توانند وصل شوند.
                </li>
                <li>
                  <b>راه سریع:</b> در بخش <b>Test users</b> روی <b>+ Add users</b> بزن و جیمیل خودت را
                  اضافه کن — همان لحظه کار می‌کند (اما در حالت Testing گوگل توکن‌ها را هر ۷ روز می‌بُرد و باید دوباره وصل شوی).
                </li>
              </ol>
            </div>

            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button onClick={retry} disabled={retrying} className="gap-1.5">
                {retrying ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                تلاش دوبارهٔ اتصال
              </Button>
              <Button asChild variant="outline">
                <Link href="/">بازگشت</Link>
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
