'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, FolderOpen, Loader2, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/client'

/**
 * کال‌بک اتصال گوگل درایوِ شخصی شاگرد (نسخهٔ ۱۵) —
 * بعد از اجازهٔ گوگل، شاگرد به همین صفحه برمی‌گردد؛ کدِ OAuth با
 * state (توکن امنِ خودش) برای تکمیل اتصال به سرور می‌رود.
 */
export default function StudentDriveCallback({ code, state, error }: { code: string | null; state: string | null; error: string | null }) {
  const canConnect = Boolean(code) && Boolean(state) && !error
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>(canConnect ? 'loading' : 'error')
  const [message, setMessage] = useState(
    canConnect ? '' : 'اتصال به گوگل لغو شد یا با خطا مواجه شد.'
  )
  const [email, setEmail] = useState('')
  const [folderUrl, setFolderUrl] = useState('')
  const ran = useRef(false)

  useEffect(() => {
    if (!canConnect || !code || !state || ran.current) return
    ran.current = true

    api<{ ok: boolean; email?: string; folderUrl?: string }>('/api/student-drive/exchange', {
      body: { code, state, origin: window.location.origin },
    })
      .then((r) => {
        setStatus('ok')
        setEmail(r.email || '')
        setFolderUrl(r.folderUrl || '')
        setMessage('گوگل درایوِ تو متصل شد! از این به بعد تکالیفت خودکار در درایو خودت ذخیره می‌شود.')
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
            <p className="mt-4 text-sm text-muted-foreground">در حال وصل‌کردن گوگل درایو…</p>
          </>
        )}
        {status === 'ok' && (
          <>
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال انجام شد 🎉</h1>
            {email && <p className="mt-1 text-xs text-muted-foreground">حساب: {email}</p>}
            <p className="mt-3 text-sm text-muted-foreground">{message}</p>
            <p className="mt-3 text-xs text-muted-foreground">
              می‌توانی این پنجره را ببندی و به ربات تلگرام برگردی — خبرش آنجا هم رسید.
            </p>
            {folderUrl && (
              <Button asChild variant="outline" className="mt-4">
                <a href={folderUrl} target="_blank" rel="noreferrer">
                  <FolderOpen className="w-4 h-4 ml-2" />
                  بازکردن پوشهٔ تکالیف
                </a>
              </Button>
            )}
          </>
        )}
        {status === 'error' && (
          <>
            <XCircle className="w-10 h-10 text-destructive mx-auto" />
            <h1 className="mt-4 text-lg font-bold">اتصال ناموفق</h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>
            {/* دور ۴۲ — اگر گوگل «Access blocked … verification» داده، علت را شفاف بگو */}
            <div className="mt-3 text-right text-xs leading-6 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3 py-3 text-muted-foreground">
              <p className="font-medium text-amber-700 dark:text-amber-400">
                اگر در صفحهٔ گوگل پیام «Access blocked: … verification process» دیدی:
              </p>
              <p className="mt-1">
                این تقصیر تو نیست — برنامهٔ گوگلِ کلاس هنوز در حالت Testing است و استاد باید در
                Google Cloud Console (OAuth consent screen) آن را <b>Publish</b> کند یا جیمیل تو را به
                «Test users» اضافه کند. بعد از آن، دوباره از ربات «وصل‌کردن درایو» را بزن.
              </p>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              دوباره از ربات تلگرام، «تنظیمات ← گوگل درایو ← وصل‌کردن» را بزن.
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
