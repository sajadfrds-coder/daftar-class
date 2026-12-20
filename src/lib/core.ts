import { db } from '@/lib/db'
import { logBotEvent } from '@/lib/bot-stats'

/**
 * ————————————————————————————————————————————————
 *  هستهٔ زیرساختی — core.ts
 * ————————————————————————————————————————————————
 *
 *  ابزارهای مشترک برای همهٔ ماژول‌ها:
 *   ۱) RateLimiter — محدودیت نرخ درخواست (in-memory sliding window)
 *   ۲) retry — تلاش مجدد با backoff نمایی + jitter
 *   ۳) withTimeout — سقف زمان اجرا
 *   ۴) measure — سنجش کارایی + ثبت متریک
 *   ۵) auditLog — ممیزی همهٔ عملیات مهم
 *   ۶) batchTransactions — اجرای اتمیک گروهی
 *   ۷) healthCheck — بررسی سلامت زیرساخت
 *   ۸) CircuitBreaker — قطع‌کنندهٔ مدار برای سرویس‌های بیرونی
 */

// ————————— ۱) Rate Limiter —————————

interface RateLimitEntry {
  timestamps: number[]
}

const rateLimitStore = new Map<string, RateLimitEntry>()

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  resetAt: number
}

export function rateLimit(
  key: string,
  maxRequests: number = 60,
  windowMs: number = 60_000
): RateLimitResult {
  const now = Date.now()
  const entry = rateLimitStore.get(key) || { timestamps: [] }

  // حذف زمان‌های خارج از پنجره
  entry.timestamps = entry.timestamps.filter((t) => now - t < windowMs)

  if (entry.timestamps.length >= maxRequests) {
    const oldest = entry.timestamps[0]
    return {
      allowed: false,
      remaining: 0,
      resetAt: oldest + windowMs,
    }
  }

  entry.timestamps.push(now)
  rateLimitStore.set(key, entry)

  // هرس دوره‌ای
  if (rateLimitStore.size > 1000) {
    for (const [k, v] of rateLimitStore) {
      if (v.timestamps.length === 0 || now - v.timestamps[v.timestamps.length - 1] > windowMs * 2) {
        rateLimitStore.delete(k)
      }
    }
  }

  return {
    allowed: true,
    remaining: maxRequests - entry.timestamps.length,
    resetAt: now + windowMs,
  }
}

// ————————— ۲) Retry با Backoff —————————

export interface RetryOptions {
  maxRetries?: number
  baseDelayMs?: number
  maxDelayMs?: number
  timeoutMs?: number
  onRetry?: (attempt: number, error: Error) => void
}

export async function retry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {}
): Promise<T> {
  const maxRetries = opts.maxRetries ?? 3
  const baseDelay = opts.baseDelayMs ?? 500
  const maxDelay = opts.maxDelayMs ?? 5000

  let lastError: Error = new Error('Unknown')

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e))
      if (attempt === maxRetries) break

      opts.onRetry?.(attempt + 1, lastError)

      // backoff نمایی + jitter
      const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay)
      const jitter = Math.random() * delay * 0.1
      await new Promise((r) => setTimeout(r, delay + jitter))
    }
  }

  throw lastError
}

// ————————— ۳) Timeout —————————

export async function withTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
  label?: string
): Promise<T> {
  return Promise.race([
    fn(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout: ${label || 'operation'} (${timeoutMs}ms)`)), timeoutMs)
    ),
  ])
}

// ————————— ۴) Metrics —————————

interface MetricEntry {
  count: number
  totalMs: number
  minMs: number
  maxMs: number
  errors: number
  lastAt: number
}

const metricsStore = new Map<string, MetricEntry>()

export async function measure<T>(
  name: string,
  fn: () => Promise<T>
): Promise<T> {
  const start = Date.now()
  try {
    const result = await fn()
    recordMetric(name, Date.now() - start, false)
    return result
  } catch (e) {
    recordMetric(name, Date.now() - start, true)
    throw e
  }
}

function recordMetric(name: string, durationMs: number, isError: boolean): void {
  const entry = metricsStore.get(name) || {
    count: 0, totalMs: 0, minMs: Infinity, maxMs: 0, errors: 0, lastAt: 0,
  }
  entry.count++
  entry.totalMs += durationMs
  entry.minMs = Math.min(entry.minMs, durationMs)
  entry.maxMs = Math.max(entry.maxMs, durationMs)
  if (isError) entry.errors++
  entry.lastAt = Date.now()
  metricsStore.set(name, entry)
}

export interface MetricsSnapshot {
  [name: string]: {
    count: number
    avgMs: number
    minMs: number
    maxMs: number
    errors: number
    errorRate: number
  }
}

export function getMetrics(): MetricsSnapshot {
  const out: MetricsSnapshot = {}
  for (const [name, m] of metricsStore) {
    out[name] = {
      count: m.count,
      avgMs: Math.round(m.totalMs / m.count),
      minMs: m.minMs === Infinity ? 0 : m.minMs,
      maxMs: m.maxMs,
      errors: m.errors,
      errorRate: m.count > 0 ? Math.round((m.errors / m.count) * 100) : 0,
    }
  }
  return out
}

export function resetMetrics(): void {
  metricsStore.clear()
}

// ————————— ۵) Audit Log —————————

export interface AuditEntry {
  actor?: string
  action: string
  entity: string
  entityId?: string
  detail?: string
}

export async function auditLog(entry: AuditEntry): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        actorId: entry.actor || null,
        actorName: entry.actor || 'system',
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId || null,
        detail: entry.detail?.slice(0, 500) || null,
      },
    })
  } catch (e) {
    // ممیزی هرگز جریان اصلی را نمی‌شکند
    console.warn('[audit]', e instanceof Error ? e.message : e)
  }
}

// ————————— ۶) Batch Transactions —————————

export async function batchCreate<T>(
  model: string,
  data: T[],
  batchSize: number = 50
): Promise<{ created: number; errors: number }> {
  let created = 0
  let errors = 0

  for (let i = 0; i < data.length; i += batchSize) {
    const batch = data.slice(i, i + batchSize)
    try {
      // Prisma createMany برای اتمیک بودن
      const modelAny = db as unknown as Record<string, Partial<{ createMany: (args: { data: unknown }) => Promise<{ count: number }> }>>
      const createMany = modelAny[model]?.createMany
      if (typeof createMany === 'function') {
        const result = await createMany.call(modelAny[model], { data: batch })
        created += result.count
      }
    } catch (e) {
      errors += batch.length
      console.warn(`[batch] ${model} batch ${i}:`, e instanceof Error ? e.message : e)
    }
  }

  return { created, errors }
}

// ————————— ۷) Health Check —————————

export interface HealthStatus {
  ok: boolean
  db: boolean
  latencyMs: number
  uptimeSec: number
  memoryMb: number
  timestamp: string
}

const startTime = Date.now()

export async function healthCheck(): Promise<HealthStatus> {
  const start = Date.now()
  let dbOk = false

  try {
    // کوئری سبک برای تست اتصال
    await db.setting.count()
    dbOk = true
  } catch {
    dbOk = false
  }

  const mem = process.memoryUsage()

  return {
    ok: dbOk,
    db: dbOk,
    latencyMs: Date.now() - start,
    uptimeSec: Math.floor((Date.now() - startTime) / 1000),
    memoryMb: Math.round(mem.heapUsed / 1024 / 1024),
    timestamp: new Date().toISOString(),
  }
}

// ————————— ۸) Circuit Breaker —————————

interface BreakerState {
  failures: number
  lastFailAt: number
  openUntil: number
}

const breakerStore = new Map<string, BreakerState>()

export interface BreakerOptions {
  threshold?: number
  resetTimeoutMs?: number
}

export async function circuitBreaker<T>(
  name: string,
  fn: () => Promise<T>,
  opts: BreakerOptions = {}
): Promise<T> {
  const threshold = opts.threshold ?? 5
  const resetTimeout = opts.resetTimeoutMs ?? 60_000

  const state = breakerStore.get(name) || { failures: 0, lastFailAt: 0, openUntil: 0 }

  // اگر مدار باز است و هنوز زمان نگه‌داشتن نرسیده
  if (state.openUntil > Date.now()) {
    throw new Error(`CircuitBreaker '${name}' is OPEN — try again after ${Math.ceil((state.openUntil - Date.now()) / 1000)}s`)
  }

  try {
    const result = await fn()
    // موفقیت → ریست
    state.failures = 0
    state.openUntil = 0
    breakerStore.set(name, state)
    return result
  } catch (e) {
    state.failures++
    state.lastFailAt = Date.now()

    if (state.failures >= threshold) {
      state.openUntil = Date.now() + resetTimeout
      void logBotEvent({
        kind: 'error',
        title: `CircuitBreaker OPEN: ${name}`,
        detail: `پس از ${state.failures} خطا — ${Math.ceil(resetTimeout / 1000)}s قطع`,
      }).catch(() => {})
    }

    breakerStore.set(name, state)
    throw e
  }
}

export function getBreakerStatus(): Record<string, { failures: number; open: boolean }> {
  const out: Record<string, { failures: number; open: boolean }> = {}
  for (const [name, s] of breakerStore) {
    out[name] = { failures: s.failures, open: s.openUntil > Date.now() }
  }
  return out
}
