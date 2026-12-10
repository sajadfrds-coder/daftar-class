'use client'

import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'

/**
 * سینک لحظه‌ای ربات ↔ سایت (نسخهٔ ۱۲)
 *
 * به /api/realtime گوش می‌دهد؛ به محض هر تغییری در دیتابیس (نوشتن از ربات
 * یا از خود سایت) همهٔ کوئری‌های زنده تازه می‌شوند — بدون رفرش، بدون منتظر
 * ماندن برای فاصلهٔ ۳۰ ثانیه‌ای react-query.
 */
export function useRealtimeSync(enabled = true) {
  const qc = useQueryClient()
  const busyRef = useRef(false)

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !('EventSource' in window)) return
    let stopped = false
    let es: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    const connect = () => {
      if (stopped) return
      try {
        es = new EventSource('/api/realtime')
      } catch {
        return
      }
      es.addEventListener('sync', () => {
        if (busyRef.current) return
        busyRef.current = true
        // همهٔ کوئری‌های زندهً تازه می‌شوند — بدون صف اضافه
        qc.invalidateQueries()
          .catch(() => {})
          .finally(() => {
            // جلوگیری از رگبار refetch برای تغییرهای پی‌درپی
            setTimeout(() => {
              busyRef.current = false
            }, 900)
          })
      })
      es.onerror = () => {
        es?.close()
        es = null
        if (!stopped) retryTimer = setTimeout(connect, 5_000)
      }
    }
    connect()

    return () => {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      es?.close()
    }
  }, [qc, enabled])
}
