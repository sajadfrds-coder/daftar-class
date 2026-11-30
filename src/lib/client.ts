'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/hooks/use-toast'
import type { AppData } from '@/lib/types'

export function useAppData() {
  return useQuery<AppData>({
    queryKey: ['data'],
    queryFn: async () => {
      const r = await fetch('/api/data')
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j.error || 'خطا در دریافت داده‌ها')
      }
      return r.json()
    },
  })
}

export function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['data'] })
}

/** فراخوانی عمومی API با مدیریت خطا و توست */
export async function api<T = unknown>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const r = await fetch(url, {
    method: options.method || 'POST',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((json as { error?: string }).error || 'خطای نامشخص')
  return json as T
}

export function toastError(e: unknown, fallback = 'مشکلی پیش آمد') {
  return {
    title: fallback,
    description: e instanceof Error ? e.message : String(e),
    variant: 'destructive' as const,
  }
}

/** ساخت لینک mailto برای ارسال یک‌کلیکی تکلیف */
export function buildMailto(to: string, subject: string, body: string): string {
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

export function studentPageUrl(token: string): string {
  return `${window.location.origin}/?s=${token}`
}
