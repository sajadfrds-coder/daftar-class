'use client'

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { applyLiveQueryDefaults, LIVE_QUERY_KEYS } from '@/lib/client'

/**
 * سینک لحظه‌ای ربات ↔ سایت (نسخهٔ ۱۲)
 *
 * به /api/realtime گوش می‌دهد؛ به محض هر تغییری در دیتابیس (نوشتن از ربات
 * یا از خود سایت) کوئری‌های زندهٔ مربوط تازه می‌شوند — بدون رفرش، بدون منتظر
 * ماندن برای فاصلهٔ ۶۰ ثانیه‌ای react-query.
 */

/**
 * کلیدهای کوئری‌ها در src/lib/client.ts (LIVE_QUERY_KEYS) نگه‌داری می‌شوند —
 * همین‌جا مصرف می‌شوند و applyLiveQueryDefaults هم از همان‌جا می‌آید تا فهرست
 * دو نسخه نشود (واردی حلقوی نیست: client.ts این فایل را import نمی‌کند).
 */

export function useRealtimeSync(enabled = true) {
  const qc = useQueryClient()
  // پشتیبانِ همگرایی (نسخهٔ ۱۵): پیش‌فرضِ Poll ۶۰ثانیه‌ای برای همهٔ کلیدهای زنده —
  // یک رویداد SSE ازدست‌رفته فقط تا ۶۰ ثانیه stale می‌ماند نه تا رفرشِ صفحه.
  // در رندر (نه effect) ثبت می‌شود تا پیش از ساختِ کوئری‌های فرزندان باشد؛
  // یک‌بار برای هر mount کافی است (useState اولیه‌ساز = بدون اجرای تکراری).
  useState(() => {
    applyLiveQueryDefaults(qc)
    return true
  })
  const busyRef = useRef(false)
  // رویدادی که در تب مخفی رسیده — تا باز شدن تب به تعویق می‌افتد
  const pendingRef = useRef(false)

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !('EventSource' in window)) return
    let stopped = false
    let es: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    // فقط کوئری‌های زندهٔ دیتابیس تازه می‌شوند — نه همهٔ کوئری‌ها
    const invalidateLive = () => {
      busyRef.current = true
      Promise.all(
        LIVE_QUERY_KEYS.map((k) => qc.invalidateQueries({ queryKey: k }).catch(() => {}))
      )
        .catch(() => {})
        .finally(() => {
          // جلوگیری از رگبار refetch برای تغییرهای پی‌درپی
          setTimeout(() => {
            busyRef.current = false
            // اگر حین مشغول‌بودن رویدادی در تب مخفی مانده و حالا تب باز است، همان‌جا تازه کن
            if (pendingRef.current && !document.hidden) {
              pendingRef.current = false
              invalidateLive()
            }
          }, 900)
        })
    }

    const onSync = () => {
      // دور ۱: رویدادی که وسط refetch می‌رسد دیگر بی‌صدا دور ریخته نمی‌شود —
      // نگه داشته می‌شود و بعد از اتمام refetch جاری اعمال می‌شود
      if (busyRef.current) {
        pendingRef.current = true
        return
      }
      // تب مخفی؟ کسی نمی‌بیند — درخواست نزن؛ تا باز شدن تب به تعویق بیفتد
      if (document.hidden) {
        pendingRef.current = true
        return
      }
      invalidateLive()
    }

    const onVisible = () => {
      if (!document.hidden && pendingRef.current && !busyRef.current) {
        pendingRef.current = false
        invalidateLive()
      }
    }

    const onOnline = () => {
      // دور ۱: بعد از قطعی اینترنت/بازچینش SSE، یک‌بار همه چیز تازه می‌شود —
      // قبلاً تغییراتِ دورهٔ قطعی فقط با Poll ۶۰ ثانیه‌ای دیده می‌شد
      pendingRef.current = false
      invalidateLive()
    }

    const connect = () => {
      if (stopped) return
      try {
        es = new EventSource('/api/realtime')
      } catch {
        return
      }
      // دور ۱: هر reconnect موفق یعنی احتمالاً رویدادهایی در دورهٔ قطعی از دست
      // رفته — همان لحظه یک تازه‌سازی می‌کنیم
      es.onopen = () => {
        invalidateLive()
      }
      es.addEventListener('sync', onSync)
      es.onerror = () => {
        es?.close()
        es = null
        if (!stopped) retryTimer = setTimeout(connect, 5_000)
      }
    }
    connect()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)

    return () => {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      es?.close()
    }
  }, [qc, enabled])
}
