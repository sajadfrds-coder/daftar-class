/**
 * دور ۵۰ — قفلِ سقف اتصالِ هم‌زمانِ SSE در /api/realtime:
 *
 * آن مسیر عمداً بی‌احراز هویت است (صفحات عمومی شاگرد/والد هم گوش می‌دهند)
 * و هر اتصال تا ۱۰ دقیقه یک تایمرِ ۱.۵ثانیه‌ای + استریمِ باز نگه می‌دارد؛
 * بدون سقف، صدها اتصالِ نیمه‌باز منابع پروسه را فرسایش می‌دهد.
 * سهمیهٔ IP باید NATِ آموزشگاه را واد نکند (سخاوتمندانه) و سقفِ کل باید
 * از اشغال کامل توسط یک نفر جلوگیری کند. آزادسازی باید در هر دو مسیرِ
 * بسته‌شدن (abort/قاتلِ عمر و cancel) اتفاق بیفتد و فراخوانِ دوباره
 * شمارنده را نپوساند.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, beforeEach } from 'bun:test'
import {
  acquireSseStream,
  resetSseStreamsForTest,
  sseStreamStats,
  SSE_LIMITS,
} from '../sse-guard'

const root = join(import.meta.dir, '..', '..', '..')

beforeEach(() => {
  resetSseStreamsForTest()
})

test('round50: سهمیهٔ هر IP پر می‌شود، رد با Retry-After و آزادسازی دوباره باز می‌کند', () => {
  const leases = []
  for (let i = 0; i < SSE_LIMITS.MAX_PER_IP; i++) {
    const l = acquireSseStream('1.1.1.1')
    expect(l.ok).toBe(true)
    leases.push(l)
  }
  const denied = acquireSseStream('1.1.1.1')
  expect(denied.ok).toBe(false)
  expect(denied.retryAfterSeconds).toBeGreaterThan(0)
  // سهمیه per-IP است نه سراسری — IP دیگر آزاد است
  const other = acquireSseStream('2.2.2.2')
  expect(other.ok).toBe(true)
  for (const l of leases) l.release()
  expect(sseStreamStats().total).toBe(1) // فقط اتصالِ 2.2.2.2 مانده
  const again = acquireSseStream('1.1.1.1')
  expect(again.ok).toBe(true)
  again.release()
  other.release()
  expect(sseStreamStats()).toEqual({ total: 0, ips: 0 })
})

test('round50: سقف کلِ پروسه — پس از پر شدن از IPهای مختلف، IP تازه رد می‌شود', () => {
  const all = []
  for (let i = 0; i < SSE_LIMITS.MAX_TOTAL_STREAMS; i++) {
    const l = acquireSseStream(`ip-${i}`)
    expect(l.ok).toBe(true)
    all.push(l)
  }
  expect(acquireSseStream('fresh-ip').ok).toBe(false)
  // آزادسازی یکی → جای تازه باز می‌شود
  all[0].release()
  expect(acquireSseStream('fresh-ip').ok).toBe(true)
})

test('round50: فراخوانِ دوبارهٔ release شمارنده را نمی‌پوساند', () => {
  const grab = () => {
    const ls = []
    for (let i = 0; i < SSE_LIMITS.MAX_PER_IP; i++) ls.push(acquireSseStream('3.3.3.3'))
    return ls
  }
  const first = grab()
  expect(first.every((l) => l.ok)).toBe(true)
  expect(acquireSseStream('3.3.3.3').ok).toBe(false)
  first.forEach((l) => l.release())
  first.forEach((l) => l.release()) // فراخوان دوباره: abort + cancel هر دو صدا می‌زنند
  expect(sseStreamStats()).toEqual({ total: 0, ips: 0 })
  const second = grab()
  expect(second.every((l) => l.ok)).toBe(true) // سهمیهٔ کامل دوباره باز شد
  second.forEach((l) => l.release())
})

test('round50: مسیر realtime سقف را پیش از ساخت استریم می‌گیرد و ۴۲۹ + Retry-After می‌دهد', () => {
  const src = readFileSync(join(root, 'src/app/api/realtime/route.ts'), 'utf8')
  expect(src).toContain('acquireSseStream')
  expect(src).toContain('status: 429')
  expect(src).toContain('Retry-After')
  // سقف باید قبل از new ReadableStream گرفته شود نه بعد از ساخته‌شدن استریم
  const acquireAt = src.indexOf('const lease = acquireSseStream')
  const streamAt = src.indexOf('new ReadableStream')
  expect(acquireAt).toBeGreaterThan(-1)
  expect(streamAt).toBeGreaterThan(acquireAt)
})

test('round50: آزادسازی در هر دو مسیرِ بسته‌شدن + قاتلِ ۱۰دقیقه سالم + سقف‌های معقول', () => {
  const src = readFileSync(join(root, 'src/app/api/realtime/route.ts'), 'utf8')
  expect(src).toContain('MAX_STREAM_MS') // عمرِ اتصال هنوز محدود است
  expect((src.match(/lease\.release\(\)/g) || []).length).toBe(2) // cleanup + cancel
  expect(src.indexOf('const cleanup')).toBeGreaterThan(-1)
  // NAT آموزشگاه: کلاسِ پشتِ یک IP واد نمی‌شود؛ ولی فرسایشِ تک‌IP بسته می‌شود
  expect(SSE_LIMITS.MAX_PER_IP).toBeGreaterThanOrEqual(10)
  expect(SSE_LIMITS.MAX_PER_IP).toBeLessThanOrEqual(50)
  expect(SSE_LIMITS.MAX_TOTAL_STREAMS).toBeGreaterThanOrEqual(50)
  expect(SSE_LIMITS.MAX_TOTAL_STREAMS).toBeLessThanOrEqual(500)
})
