/**
 * دور ۶۱ — قفل‌های رفتاریِ بوت‌استرپِ زمان‌بندها (فاز ۴)
 *
 * تا دور ۶۰ هیچ زمان‌بندِ سبکی قابلِ تست نبود: بدون stop()، با تایمرِ زنده.
 * sched-boot همان قرارداد را قابل‌کنترل می‌کند. این فایل رفتارش را قفل می‌کند:
 *  ۱) چرخهٔ عمر روشن/تکرار/خاموش/روشن‌دوباره
 *  ۲) تک‌نمونه — استارتِ تکراری چرخهٔ دوم نمی‌سازد
 *  ۳) warmup جبرانی + فریزِ قطعی بعد از stop
 *  ۴) شکستِ run چرخه را نمی‌کِشد
 *  ۵) سه زمان‌بندِ واقعی روی همین رجیستری سوارند (بدون setInterval خام)
 */
import { test, expect, beforeEach, afterAll } from 'bun:test'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { bootScheduler, schedulerRunning, stopScheduler } from '@/lib/sched-boot'
import {
  startAdvancedReminderScheduler,
  stopAdvancedReminderScheduler,
} from '@/lib/advanced-reminder-scheduler'
import {
  startSmartReminderScheduler,
  stopSmartReminderScheduler,
} from '@/lib/smart-reminder-scheduler'
import { startYtDailyScheduler, stopYtDailyScheduler } from '@/lib/yt-daily-scheduler'
import { relayHealthy, relayHealthInfo } from '@/lib/telegram-ha'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const NAMES = ['advanced-reminders', 'smart-reminders', 'yt-daily', 'r61-a', 'r61-b']

beforeEach(() => {
  for (const n of NAMES) stopScheduler(n)
})
afterAll(() => {
  for (const n of NAMES) stopScheduler(n)
})

test('round61: bootScheduler — استارتِ تازه started=true می‌دهد و stop خاموشش می‌کند', () => {
  const h = bootScheduler({ name: 'r61-a', everyMs: 60_000, run: async () => {} })
  expect(h.started).toBe(true)
  expect(schedulerRunning('r61-a')).toBe(true)
  h.stop()
  expect(schedulerRunning('r61-a')).toBe(false)
})

test('round61: پس از stop، استارتِ دوباره ممکن است — چرخهٔ عمر گیر نمی‌کند', () => {
  bootScheduler({ name: 'r61-a', everyMs: 60_000, run: async () => {} }).stop()
  const h2 = bootScheduler({ name: 'r61-a', everyMs: 60_000, run: async () => {} })
  expect(h2.started).toBe(true)
  h2.stop()
})

test('round61: استارتِ تکراری چرخهٔ دوم نمی‌سازد — started=false و نرخِ تک‌نمونه', async () => {
  let runs = 0
  const run = async () => { runs += 1 }
  const h1 = bootScheduler({ name: 'r61-b', everyMs: 30, run })
  const h2 = bootScheduler({ name: 'r61-b', everyMs: 30, run })
  expect(h2.started).toBe(false)
  await sleep(100) // ~۳ چرخه؛ اگر دوبل بود ≥۶ می‌شد
  expect(runs).toBeGreaterThanOrEqual(2)
  expect(runs).toBeLessThanOrEqual(5)
  stopScheduler('r61-b')
})

test('round61: warmup جبرانی یک‌بار می‌گذرد و بعد از stop اجرای دیگری نیست', async () => {
  let runs = 0
  bootScheduler({ name: 'r61-a', everyMs: 500, run: async () => { runs += 1 }, warmupDelayMs: 5 })
  await sleep(50) // warmup فایر شده؛ چرخهٔ اصلی نه (500ms)
  expect(runs).toBe(1)
  stopScheduler('r61-a')
  await sleep(40)
  expect(runs).toBe(1)
})

test('round61: شکستِ run چرخه را نمی‌کِشد — تیکِ بعدی هم اجرا می‌شود', async () => {
  let attempts = 0
  bootScheduler({
    name: 'r61-a',
    everyMs: 15,
    run: async () => {
      attempts += 1
      throw new Error('boom')
    },
  })
  await sleep(70)
  stopScheduler('r61-a')
  expect(attempts).toBeGreaterThanOrEqual(2)
})

test('round61: دو زمان‌بندِ نام‌دار مستقل‌اند — stopِ یکی دیگری را نمی‌کِشد', async () => {
  let a = 0
  let b = 0
  bootScheduler({ name: 'r61-a', everyMs: 20, run: async () => { a += 1 } })
  bootScheduler({ name: 'r61-b', everyMs: 20, run: async () => { b += 1 } })
  await sleep(60)
  stopScheduler('r61-a')
  const bMid = b
  const aFrozen = a
  await sleep(45)
  expect(a).toBe(aFrozen) // متوقف شد
  expect(b).toBeGreaterThanOrEqual(bMid + 1) // هنوز زنده
  stopScheduler('r61-b')
})

test('round61: stopِ نامِ ناشناخته false برمی‌گرداند (خاموشیِ idempotent)', () => {
  expect(stopScheduler('r61-never-started')).toBe(false)
})

test('round61: زمان‌بند یادآور پیشرفته — روشن/تکرار/خاموش روی رجیستری مشترک', () => {
  startAdvancedReminderScheduler()
  expect(schedulerRunning('advanced-reminders')).toBe(true)
  startAdvancedReminderScheduler() // تکراری — نباید بشکند یا دوبل کند
  expect(schedulerRunning('advanced-reminders')).toBe(true)
  stopAdvancedReminderScheduler()
  expect(schedulerRunning('advanced-reminders')).toBe(false)
})

test('round61: زمان‌بند یادآور هوشمند — روشن/خاموش تمیز', () => {
  startSmartReminderScheduler()
  expect(schedulerRunning('smart-reminders')).toBe(true)
  stopSmartReminderScheduler()
  expect(schedulerRunning('smart-reminders')).toBe(false)
})

test('round61: زمان‌بند تکلیف روزانهٔ یوتیوب — روشن/خاموش تمیز', () => {
  startYtDailyScheduler()
  expect(schedulerRunning('yt-daily')).toBe(true)
  stopYtDailyScheduler()
  expect(schedulerRunning('yt-daily')).toBe(false)
})

test('round61: رلهٔ HA — تا اولین پروب «فرضِ سالم» است (محافظه‌کارانه، ضدِ یادآوریِ دوبل)', () => {
  expect(relayHealthy()).toBe(true)
})

test('round61: relayHealthInfo شکلِ سلامت را کامل برمی‌گرداند', () => {
  const info = relayHealthInfo()
  expect(typeof info.failStreak).toBe('number')
  expect(info.lastOkAt === null || typeof info.lastOkAt === 'number').toBe(true)
})

test('round61: هیچ زمان‌بندِ سبکی setInterval خام ندارد — همه از sched-boot', () => {
  const root = join(import.meta.dir, '..')
  for (const f of [
    'advanced-reminder-scheduler.ts',
    'smart-reminder-scheduler.ts',
    'yt-daily-scheduler.ts',
  ]) {
    const src = readFileSync(join(root, f), 'utf8')
    expect(src).not.toContain('setInterval(')
    expect(src).toContain("from './sched-boot'")
  }
})

test('round61: رجیستریِ globalThis فقط در sched-boot تعریف می‌شود — اسلات‌های قدیمی رفتند', () => {
  const root = join(import.meta.dir, '..')
  for (const f of readdirSync(root)) {
    if (!f.endsWith('.ts')) continue
    const src = readFileSync(join(root, f), 'utf8')
    if (f === 'sched-boot.ts') continue
    expect(src).not.toContain('__daftarSchedBoots')
  }
  for (const legacy of ['__advReminderTimer', '__smartReminderTimer', '__ytDailyTimer']) {
    for (const f of readdirSync(root)) {
      if (!f.endsWith('.ts')) continue
      expect(readFileSync(join(root, f), 'utf8')).not.toContain(legacy)
    }
  }
})
