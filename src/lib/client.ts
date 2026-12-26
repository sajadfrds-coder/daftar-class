'use client'

import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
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
    // داشبورد استاد خودش تازه می‌شود؛ سینک لحظه‌ای (SSE) وظیفهٔ فوریت را دارد
    // و این فقط پشتیبان است — وقتی تب باز است هر ۶۰ ثانیه یک‌بار.
    refetchInterval: 60_000,
    // وقتی تبِ مرورگر مخفی است Poll ادامه پیدا نمی‌کند (مصرف شبکه/باتری کمتر)
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    // داده تا ۳۰ ثانیه تازه تلقی می‌شود — برگشتن به تب یا جابه‌جایی بین
    // بخش‌ها وقتی داده تازه است درخواست اضافی نمی‌زند (سینک لحظه‌ای زودتر می‌رساند)
    staleTime: 30_000,
  })
}

export function useInvalidate() {
  const qc = useQueryClient()
  // پایدار تا مصرف‌ها آن را با خیال راحت در deps/props بگذارند
  return useCallback(() => qc.invalidateQueries({ queryKey: ['data'] }), [qc])
}

/**
 * دور ۳۳ (مرحلهٔ ۳۰ ممیزی) — گیت نقش در UI.
 * سمت API از دور ۲۳ بسته است (canWrite در همهٔ مسیرهای نوشتن)؛ این هم‌ارزِ
 * سمت کلاینتی است: viewer دکمه‌های نوشتن را اصلاً نمی‌بیند (نقش از همان
 * payload عمومی /api/data می‌آید — دادهٔ محتوایی اضافه‌ای لو نمی‌رود).
 * نقش نامشخص = استاد قدیمی بدون ستون role → اجازهٔ نوشتن (رفتار پیشین).
 */
export function useCanWrite(): boolean {
  const { data } = useAppData()
  return data?.currentTeacher?.role !== 'viewer'
}

/**
 * کلیدهای کوئری‌های زندهٔ دیتابیس — منبعِ واحد بین اینجا و use-realtime-sync
 * (با تطبیق پیشوندی فقط همین‌ها با رویداد sync باطل می‌شوند).
 * فهرست را با هر کوئری زندهٔ جدید هم‌روز کنید.
 */
export const LIVE_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['data'],
  ['auth-status'],
  ['analytics-overview'],
  ['analytics-student'],
  ['ai-jobs'],
  ['diario-feed'],
  ['handouts'],
  ['org'],
  ['waitlist'],
  ['todos'],
  ['groups'],
  ['questions'],
  ['exams'],
  ['grades'],
  ['finance'],
  ['resources'],
  ['parent-view'],
  ['parent-finance'],
  ['student-view'],
  ['student-resources'],
  ['student-diario'],
  ['student-exams'],
  ['student-finance'],
  ['vocab'],
  // دور ۷۸ — دفتر کل مبادلهٔ اسناد (تب درایو): دریافتی‌های تازهٔ ربات با SSE
  // همان لحظه به پنل می‌رسند
  ['drive-exchange'],
  // دور ۷۹ — صفٔ مقاوم درایو: رسیده/مرده‌شدنِ آینه‌های صف با SSE/پُل به پنل می‌رسند
  ['drive-outbox'],
]

/**
 * پشتیبانِ همگرایی (نسخهٔ ۱۵): بیشتر کلیدهای زنده Poll ندارند و
 * refetchOnWindowFocus هم خاموش است — یک رویداد SSE ازدست‌رفته تا رفرشِ صفحه
 * stale می‌ماند. همهٔ کلیدهای زنده یک Poll کم‌جنب‌وجوشِ ۶۰ثانیه‌ای می‌گیرند
 * (تا حداکثر ۶۰ ثانیه همگرا شوند)؛ ['data'] همین فاصله را داشت.
 * باید پیش از ساختِ کوئری‌ها صدا زده شود — useRealtimeSync در رندر صدا می‌زند.
 */
export function applyLiveQueryDefaults(qc: QueryClient): void {
  for (const k of LIVE_QUERY_KEYS) {
    qc.setQueryDefaults(k, { refetchInterval: 60_000, refetchIntervalInBackground: false })
  }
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

/**
 * دور ۲۲ (P0-4) — توکن‌های لینک شاگرد/والد از /api/student-tokens (احراز-هویت‌شده) و
 * فقط در لحظهٔ نیاز گرفته می‌شوند؛ توکن‌ها دیگر در payload عمومی داشبورد نیستند.
 * کش ماژول‌سطحی یعنی هر شاگرد در هر نشست فقط یک بار از سرور خوانده می‌شود.
 */
export interface StudentTokens {
  token: string
  parentToken: string | null
}
const studentTokensCache = new Map<string, StudentTokens>()

export async function getStudentTokens(studentId: string): Promise<StudentTokens | null> {
  const hit = studentTokensCache.get(studentId)
  if (hit) return hit
  try {
    const r = await fetch(`/api/student-tokens?studentId=${encodeURIComponent(studentId)}`)
    if (!r.ok) return null
    const j = (await r.json()) as StudentTokens
    if (!j?.token) return null
    studentTokensCache.set(studentId, j)
    return j
  } catch {
    return null
  }
}

/**
 * دور ۳۳ (مرحلهٔ ۳۰ ممیزی) — کش توکن شاگرد بعد از خروج پاک می‌شود:
 * قبلاً توکن‌های لینک در Map ماژول‌سطحی می‌ماندند و اگر استادِ بعدی روی
 * همان تب وارد می‌شد، بدون هیچ درخواست جدیدی به توکن‌های شاگردِ استادِ
 * قبلی دسترسی داشت. /api/student-tokens احراز-هویت‌شده است و کوکی جدید
 * جواب می‌داد، ولی کشِ محلی دور آن را می‌زد.
 */
export function clearStudentTokensCache(): void {
  studentTokensCache.clear()
}
