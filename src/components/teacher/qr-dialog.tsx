'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Check, Copy, Download, Loader2, QrCode as QrCodeIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { studentPageUrl, getStudentTokens } from '@/lib/client'
import { isInternalUrl } from '@/lib/url'
import { useToast } from '@/hooks/use-toast'
import type { StudentWithStats } from '@/lib/types'

interface Props {
  student: StudentWithStats | null
  /** آدرس عمومی از تنظیمات — لینک QR باید روی گوشی شاگرد باز شود */
  publicBaseUrl: string | null
  onClose: () => void
}

/**
 * کد QR لینک صفحهٔ شاگرد:
 * شاگرد با دوربین گوشی اسکن می‌کند و مستقیم وارد صفحهٔ تحویل تکلیفش می‌شود —
 * بدون تایپ آدرس طولانی. برای فرستادن در واتساپ/تلگرام هم عکسش قابل ارسال است.
 */
export function QrDialog({ student, publicBaseUrl, onClose }: Props) {
  const { toast } = useToast()
  const [qrUrl, setQrUrl] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [badOrigin, setBadOrigin] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!student) return
    /* دور ۵۱ — بازنشانی وضعیت دیالوگ با تغییر شاگرد؛ الگوی متعارفِ reset-on-prop */
    /* eslint-disable react-hooks/set-state-in-effect -- بازنشانی وضعیت با تغییر شاگرد (reset-on-prop) پیش از تولید QR تازه */
    setQrUrl(null)
    setCopied(false)
    setLink('')
    /* eslint-enable react-hooks/set-state-in-effect */
    let cancelled = false
    // دور ۲۲: توکن شاگرد از API احراز-هویت‌شده و در لحظهٔ نیاز می‌آید
    void (async () => {
      const tokens = await getStudentTokens(student.id)
      if (cancelled || !tokens?.token) return
      const base = publicBaseUrl ?? null
      // اگر آدرس عمومی نباشد و برنامه از آدرس داخلی باز شده باشد، QR لینکِ مرده می‌سازد
      if (!base && isInternalUrl(window.location.origin)) {
        setBadOrigin(true)
        return
      }
      setBadOrigin(false)
      const url = studentPageUrl(tokens.token, base)
      setLink(url)
      QRCode.toDataURL(url, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#1c1917', light: '#ffffff' },
      })
        .then(setQrUrl)
        .catch(() => setQrUrl(null))
    })()
    return () => {
      cancelled = true
    }
  }, [student?.id, publicBaseUrl])

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = link
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
    toast({ title: 'لینک کپی شد' })
  }

  return (
    <Dialog open={Boolean(student)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCodeIcon className="w-4 h-4 text-primary" />
            کد QR لینک {student?.name}
          </DialogTitle>
          <DialogDescription>
            شاگرد با دوربین گوشی اسکن کند — بدون تایپ آدرس، مستقیم وارد صفحهٔ تکالیفش می‌شود.
          </DialogDescription>
        </DialogHeader>

        {badOrigin ? (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 p-3 text-sm text-red-700 dark:text-red-300 leading-7">
            برنامه از آدرس داخلی سرور باز است و آدرس عمومی تنظیم نشده — QR به لینکی می‌رسد که روی
            گوشی شاگرد باز نمی‌شود. از «تنظیمات ← آدرس عمومی برنامه» آدرس عمومی را تنظیم کن.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex justify-center">
              <div className="rounded-2xl border bg-white p-3 shadow-sm">
                {qrUrl ? (
                  <img src={qrUrl} alt={`کد QR لینک ${student?.name}`} className="w-52 h-52 block" />
                ) : (
                  <div className="w-52 h-52 flex items-center justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                  </div>
                )}
              </div>
            </div>
            <p dir="ltr" className="text-[11px] text-muted-foreground text-center break-all leading-5">
              {link}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="flex-1 gap-1.5"
                onClick={copy}
                disabled={!link}
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                کپی لینک
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="flex-1 gap-1.5"
                disabled={!qrUrl}
                onClick={() => {
                  if (!qrUrl) return
                  const a = document.createElement('a')
                  a.href = qrUrl
                  a.download = `student-link-${(link.split('=')[1] || 'qr').slice(0, 6)}.png`
                  a.click()
                }}
              >
                <Download className="w-3.5 h-3.5" />
                دانلود تصویر
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
