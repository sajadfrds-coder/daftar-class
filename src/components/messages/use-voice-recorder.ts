'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { VOICE_MAX_MS, pickRecorderMime, voiceFileName } from '@/lib/chat-voice-core'
import { webUploadFileError } from '@/lib/drive-bulk-core'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۹ — قلابِ ضبطِ پیام صوتی — use-voice-recorder.ts
 * ————————————————————————————————————————————————
 *
 *  دو سوِ پیام‌رسان (میز کارِ پیام‌های استاد + چتِ پنلِ شاگرد) با همین یک
 *  قلاب ضبط می‌کنند. خروجیِ موفق یک «File» است که دقیقاً مثل پیوستِ دستیِ
 *  دور ۸۶ رفتار می‌کند — همان مرزِ webUploadFileError دور ۸۲ (۲۵MB +
 *  deny-list، این‌جا دوباره چک می‌شود تا قلاب خودش مرز را بشکند) و همان
 *  خطِ لولهٔ ارسال؛ یعنی صدا در درایو، تلگرام، دفتر کل و حبابِ گفتگو
 *  (پخش‌کنندهٔ دور ۸۶) می‌نشیند. هیچ مسیرِ جدیدی ساخته نمی‌شود.
 *
 *   voice.start()  → getUserMedia + MediaRecorder (MIME از هستهٔ خالص)
 *   voice.stop()   → File با نامِ voz-… → مرزِ ۲۵MB → onReady
 *   voice.cancel() → دورریزِ ضبط + آزادکردنِ میکروفون
 *   سقفِ ۳ دقیقه   → توقفِ خودکار و بی‌صدا (مثل تلگرام)
 *
 *  پشتیبانی نشود (مرورگرِ قدیمی/بدونِ MediaRecorder): supported=false و
 *  دکمهٔ 🎙 اصلاً رندر نمی‌شود (درسِ دکمهٔ مردهٔ دور ۵۷). مقدارِ supported
 *  بعد از هیدرِیت می‌آید — سرور MediaRecorder ندارد و میچِ SSR نمی‌سازیم.
 *
 *  بهداشتِ میکروفون: توقفِ همهٔ trackها در پایان/لغو/جداشدنِ کامپوننت —
 *  چراغِ ضبطِ مرورگر هرگز روشن نمی‌ماند.
 */

export interface UseVoiceRecorder {
  /** مرورگر ضبط صدا را می‌تواند؟ (بعد از هیدرِیت) */
  supported: boolean
  /** در حالِ ضبط */
  recording: boolean
  /** میلی‌ثانیهٔ گذشته از شروعِ ضبط — برای شمارندهٔ «۰:۱۲» */
  elapsedMs: number
  /** خطای فارسیِ ضبط (دسترسی/میکروفون/مرز) — null یعنی سالم */
  error: string | null
  start: () => Promise<void>
  stop: () => void
  cancel: () => void
}

export function useVoiceRecorder({ onReady }: { onReady: (file: File) => void }): UseVoiceRecorder {
  const [supported, setSupported] = useState(false)
  const [recording, setRecording] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const recRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const startedAtRef = useRef(0)
  const discardedRef = useRef(false)
  /** MIME نهایی — کدکِ صریح یا MIME واقعیِ ضبط‌کننده بعد از ساخت */
  const mimeRef = useRef('')
  const onReadyRef = useRef(onReady)

  // به‌روزرسانیِ ref فقط داخلِ effect (قاعدهٔ react-hooks/refs) — فراخوانِ
  // تازه همیشه در دسترسِ onstop است، حتی بعد از چند رندر
  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  // پشتیبانی فقط سمتِ مرورگر معنا دارد؛ بعد از هیدرِیت و در پاسخِ تایمر
  // خوانده می‌شود (الگوی تایمرِ سنجشِ آزمون — سرور MediaRecorder ندارد و
  // مقدارِ اولیه false روی سرور و کلاینت یکی است؛ میچِ SSR نمی‌سازیم)
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSupported(
        typeof navigator !== 'undefined' &&
          !!navigator.mediaDevices?.getUserMedia &&
          typeof MediaRecorder !== 'undefined'
      )
    }, 0)
    return () => window.clearTimeout(t)
  }, [])

  /** توقفِ تایمر + آزادکردنِ میکروفون + ریستِ حالت — هر پایانِ ضبط */
  const teardown = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    recRef.current = null
    setRecording(false)
    setElapsedMs(0)
  }, [])

  // پاک‌سازیِ کامل هنگامِ جدا شدن: میکروفون روشن نماند؛ ضبطِ نیمه‌کار دورریز
  useEffect(() => {
    return () => {
      discardedRef.current = true
      if (timerRef.current) clearInterval(timerRef.current)
      streamRef.current?.getTracks().forEach((t) => t.stop())
      const rec = recRef.current
      if (rec && rec.state === 'recording') {
        try {
          rec.stop()
        } catch {
          /* بی‌صدا — فقط برای آزادکردنِ منابع */
        }
      }
    }
  }, [])

  /** پایانِ ضبط → File (onstop خودش صدا می‌شود) */
  const stop = useCallback(() => {
    const rec = recRef.current
    if (!rec || rec.state === 'inactive') {
      teardown()
      return
    }
    try {
      rec.stop() // onstop → ساختِ File یا دورریز
    } catch {
      teardown()
    }
  }, [teardown])

  const start = useCallback(async () => {
    if (recRef.current) return // از قبل در حالِ ضبط
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('مرورگرت ضبط صدا را پشتیبانی نمی‌کند')
      return
    }
    setError(null)
    setElapsedMs(0)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream

      const isSupported = (m: string): boolean => {
        try {
          return MediaRecorder.isTypeSupported(m)
        } catch {
          return false
        }
      }
      const mime = pickRecorderMime(isSupported) || ''
      chunksRef.current = []
      discardedRef.current = false

      let rec: MediaRecorder
      try {
        rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      } catch {
        rec = new MediaRecorder(stream) // مرورگرِ سخت‌گیر با کدکِ صریح — بی‌کدک
      }
      recRef.current = rec
      // MIME واقعیِ ضبط‌کننده مقدم است (بی‌کدک: مرورگر خودش انتخاب کرده)
      mimeRef.current = rec.mimeType || mime
      const finalMime = mimeRef.current

      rec.ondataavailable = (e: BlobEvent) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data)
      }
      rec.onstop = () => {
        const chunks = chunksRef.current
        chunksRef.current = []
        const discarded = discardedRef.current
        discardedRef.current = false
        teardown()
        if (discarded) return // لغو/جداشدن — دورریزِ بی‌صدا
        if (chunks.length === 0) {
          setError('چیزی ضبط نشد — دوباره تلاش کن')
          return
        }
        const blob = new Blob(chunks, { type: finalMime || 'audio/webm' })
        const file = new File([blob], voiceFileName(new Date(), finalMime), {
          type: finalMime || 'audio/webm',
        })
        // مرزِ فایل همان دور ۸۲ — یک منبعِ حقیقت با پیوستِ دستی و آپلود وب
        const fileErr = webUploadFileError(file.name, file.size)
        if (fileErr) {
          setError(fileErr)
          return
        }
        onReadyRef.current(file)
      }

      rec.start(250) // بسته‌بندیِ هر ۲۵۰ms — توقفِ سریع، فایلِ کامل
      startedAtRef.current = Date.now()
      setRecording(true)
      timerRef.current = setInterval(() => {
        const elapsed = Date.now() - startedAtRef.current
        setElapsedMs(elapsed)
        // سقفِ ۳ دقیقه — پایانِ خودکار و بی‌صدا (مثل تلگرام؛ فایل می‌ماند)
        if (elapsed >= VOICE_MAX_MS) stop()
      }, 200)
    } catch (e) {
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError('دسترسی به میکروفون داده نشد — از تنظیمات مرورگر اجازه بده')
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setError('میکروفونی پیدا نشد')
      } else {
        setError('ضبط صدا شروع نشد — دوباره تلاش کن')
      }
    }
  }, [stop])

  /** دورریزِ ضبطِ در جریان — میکروفون آزاد و چیزی ارسال نمی‌شود */
  const cancel = useCallback(() => {
    discardedRef.current = true
    const rec = recRef.current
    if (rec && rec.state === 'recording') {
      try {
        rec.stop() // onstop با discarded=true → دورریز
      } catch {
        teardown()
      }
    } else {
      teardown()
    }
  }, [teardown])

  return { supported, recording, elapsedMs, error, start, stop, cancel }
}
