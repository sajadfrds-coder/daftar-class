'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/hooks/use-toast'
import { isInternalUrl, isValidHttpUrl, normalizeBaseUrl } from '@/lib/url'
import type { AppData } from '@/lib/types'

/**
 * fetch با مهلت زمانی — تا شبکهٔ کندِ گوشی یا سرورِ در حال بیدار شدن،
 * صفحه را بی‌پایان روی «در حال بارگذاری» نگه ندارد؛ بعد از مهلت، خطا برمی‌گردد
 * و react-query خودش دوباره تلاش می‌کند.
 */
export async function fetchWithTimeout(
  url: string,
  ms = 25_000,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export function useAppData() {
  return useQuery<AppData>({
    queryKey: ['data'],
    queryFn: async () => {
      const r = await fetchWithTimeout('/api/data')
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j.error || 'خطا در دریافت داده‌ها')
      }
      return r.json()
    },
    // داشبورد استاد خودش تازه می‌شود: وقتی تب باز است هر ۳۰ ثانیه،
    // و به محض برگشتن به تب — تا تحویل شاگرد بدون رفرش دستی دیده شود.
    refetchInterval: 30_000,
    // وقتی تبِ مرورگر مخفی است Poll ادامه پیدا نمی‌کند (مصرف شبکه/باتری کمتر)
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    // اگر داده تازه‌تر از ۱۰ ثانیه باشد، برگشتن به تب درخواست اضافه نمی‌زند
    // (هم‌زمانیِ فوکوس + تایمرِ ۳۰ ثانیه‌ای دیگر دو درخواست پشت‌سرهم نمی‌سازد)
    staleTime: 10_000,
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

/**
 * لینک صفحهٔ مخصوص شاگرد.
 * base = «آدرس عمومی» از تنظیمات؛ اگر معتبر باشد لینک همیشه از آن ساخته می‌شود
 * تا مطمئن باشیم روی گوشی شاگرد باز می‌شود (حتی اگر برنامه از آدرس داخلی باز شده باشد).
 */
export function studentPageUrl(token: string, base?: string | null): string {
  let b: string | null = null
  if (base) {
    const v = base.trim()
    if (isValidHttpUrl(v) && !isInternalUrl(v)) b = normalizeBaseUrl(v)
  }
  return `${b || window.location.origin}/?s=${token}`
}
