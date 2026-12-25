/**
 * ai/core — تنظیمات AI (خودمختاری، سقف روزانه، کلیدهای feature) + بودجه/آمار.
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی): از ai.ts تک‌پارچه جدا شد — تغییر رفتار: هیچ.
 */

import { getSetting, setSetting } from '@/lib/settings'
import { db } from '@/lib/db'
import { tehranDayKey, tehranMidnight } from '../tz'

export type Autonomy = 'suggest' | 'auto'

export async function getAutonomy(): Promise<Autonomy> {
  return (await getSetting<Autonomy>('aiAutonomy')) === 'auto' ? 'auto' : 'suggest'
}

export async function setAutonomy(v: Autonomy): Promise<void> {
  await setSetting('aiAutonomy', v)
}

export async function getDailyLimit(): Promise<number> {
  return (await getSetting<number>('aiDailyLimit')) ?? 100
}

export async function setDailyLimit(n: number): Promise<void> {
  await setSetting('aiDailyLimit', Math.max(1, Math.round(n)))
}

export async function isStudentChatEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('aiStudentChat')) !== false
}

export async function setStudentChatEnabled(v: boolean): Promise<void> {
  await setSetting('aiStudentChat', v)
}

/**
 * چرخهٔ کاری تأیید فیدبک (BPMN — نسخهٔ ۱۱):
 * روشن = فیدبک متن روزانه اول برای استاد می‌رود؛ با تاییدش به شاگرد ارسال می‌شود.
 * پیش‌فرض روشن است چون استاد خودش درخواست کرده.
 */
export async function isFeedbackApprovalEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('aiFeedbackApproval')) !== false
}

export async function setFeedbackApprovalEnabled(v: boolean): Promise<void> {
  await setSetting('aiFeedbackApproval', v)
}

/**
 * زنجیرهٔ فکر (نسخهٔ ۱۲): مدل قبل از پاسخ فکر می‌کند — کیفیت پاسخ‌های
 * گفتگو و تحلیل به‌شدت بهتر می‌شود (کمی کندتر). پیش‌فرض روشن.
 */
export async function isThinkingEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('aiThinking')) !== false
}

export async function setThinkingEnabled(v: boolean): Promise<void> {
  await setSetting('aiThinking', v)
}

/** تمرین روزانهٔ واژگان (push خودکار) — پیش‌فرض خاموش */
export async function isDailyQuizEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('aiDailyQuiz')) === true
}

export async function setDailyQuizEnabled(v: boolean): Promise<void> {
  await setSetting('aiDailyQuiz', v)
}

/** نیمه‌شبِ تهران — شروع دقیق «امروز» برای سهمیه‌ها (helper واحد tz.ts — مرحلهٔ ۱ ممیزی) */

function tehranMidnightLocal(): Date {
  return tehranMidnight(new Date())
}

/** مصرف امروز (شمارش AIJob های امروز) */
export async function usageToday(): Promise<{ count: number; limit: number }> {
  const start = tehranMidnightLocal()
  const count = await db.aIJob.count({ where: { at: { gte: start } } })
  return { count, limit: await getDailyLimit() }
}

export async function checkBudget(): Promise<void> {
  const { count, limit } = await usageToday()
  if (count >= limit) {
    throw new Error(`سقف مصرف روزانهٔ AI پر شده است (${limit} فراخوانی). فردا دوباره فعال می‌شود یا سقف را در تنظیمات بالا ببر.`  )
  }
  // دور ۳۱ (مرحلهٔ ۲۵ ممیزی) — reaper: هر فراخوانِ AI یک بار در ۵ دقیقه
  // ردیف‌های pendingِ قدیمی‌تر از ۱۵ دقیقه را به error می‌برد. قبلاً کرش
  // وسط کار (یا آپدیتِ سرور) ردیف را برای همیشه pending می‌گذاشت:
  // آمار خطا غلط، صفِ «در جریان» همیشه شلوغ، و بودجهٔ روزانه آن‌ها را می‌خورَد.
  void reapStaleJobs().catch(() => {})
}

let reaperBusyAt = 0
async function reapStaleJobs(): Promise<void> {
  const now = Date.now()
  if (now - reaperBusyAt < 5 * 60_000) return // حداکثر هر ۵ دقیقه
  reaperBusyAt = now
  const cutoff = new Date(now - 15 * 60_000)
  const stale = await db.aIJob.updateMany({
    where: { status: 'pending', at: { lt: cutoff } },
    data: { status: 'error', error: 'timeout: job reaped (پردازش ناتمام رها شد — احتمالاً ری‌استارت سرور)' },
  })
  if (stale.count > 0) console.warn(`[ai] reaper: ${stale.count} ردیف pending قدیمی → error`)
  // دور ۳۲ (مرحلهٔ ۲۵ ممیزی — باقیمانده) — prune حافظهٔ گفتگو:
  // AIConversation append-only است و هرگز کوچک نمی‌شد؛ سینک هم پنجرهٔ
  // ۶۰ روزه دارد، پس ردیف‌های قدیمی‌تر از ۹۰ روز فقط بادِ دیتابیس‌اند
  // (نمایانگر پنجرهٔ سینک با ۳۰ روز حاشیهٔ اطمینان).
  try {
    const pruned = await db.aIConversation.deleteMany({
      where: { at: { lt: new Date(now - 90 * 24 * 3600_000) } },
    })
    if (pruned.count > 0) console.log(`[ai] prune: ${pruned.count} ردیف گفتگوی قدیمی‌تر از ۹۰ روز حذف شد`)
  } catch { /* بهترین‌حالت */ }
}

// ————————— تخمین توکن + آمار —————————

export const estTokens = (s: string): number => Math.ceil(s.length / 3.5)

/** آمار ۷ روز اخیر به تفکیک نوع — برای داشبورد AI */
export async function stats7d(): Promise<{
  days: { day: string; count: number }[]
  byKind: { kind: string; count: number }[]
  avgMs: number
  errorRate: number
  helpful: number
  unhelpful: number
}> {
  const since = new Date(Date.now() - 7 * 24 * 3600_000)
  const jobs = await db.aIJob.findMany({
    where: { at: { gte: since } },
    select: { kind: true, status: true, durationMs: true, feedback: true, at: true },
    take: 5000,
  })
  const dayMap = new Map<string, number>()
  for (let i = 6; i >= 0; i--) {
    const d = tehranDayKey(new Date(Date.now() - i * 24 * 3600_000)) // دور ۶۷: از مرجعِ واحدِ tz (قبلاً قالبِ قدیمیِ en-CA)
    dayMap.set(d, 0)
  }
  const kindMap = new Map<string, number>()
  let msTotal = 0
  let msCount = 0
  let errors = 0
  let helpful = 0
  let unhelpful = 0
  for (const j of jobs) {
    const day = tehranDayKey(j.at) // دور ۶۷: از مرجعِ واحدِ tz (قبلاً قالبِ قدیمیِ en-CA)
    if (dayMap.has(day)) dayMap.set(day, (dayMap.get(day) ?? 0) + 1)
    kindMap.set(j.kind, (kindMap.get(j.kind) ?? 0) + 1)
    if (j.durationMs) { msTotal += j.durationMs; msCount++ }
    if (j.status === 'error') errors++
    if (j.feedback === 1) helpful++
    if (j.feedback === -1) unhelpful++
  }
  return {
    days: [...dayMap.entries()].map(([day, count]) => ({ day, count })),
    byKind: [...kindMap.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    avgMs: msCount ? Math.round(msTotal / msCount) : 0,
    errorRate: jobs.length ? Math.round((errors / jobs.length) * 100) : 0,
    helpful,
    unhelpful,
  }
}

// ————————— فراخوانی پایه با retry + timeout —————————

