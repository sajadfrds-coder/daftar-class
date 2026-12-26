/**
 * تحلیل داده‌ها — همهٔ توابع خالص (بدون دیتابیس) تا سرور و کلاینت هر دو استفاده کنند.
 *
 * شامل:
 *  ۱) سری پیشرفت هفتگی (نمودار روند)
 *  ۲) نقشهٔ حرارتی فعالیت روزانه
 *  ۳) سطح‌بندی خودکار CEFR از روی عملکرد
 *  ۴) آمار کلاس: سخت‌ترین تمرین‌ها، میانگین تأخیر، نرخ تحویل
 *  ۵) موتور پیشنهاد تکلیف از نقاط ضعف
 *  ۶) جدول قهرمانی ماهانه (امتیازهای همین ماه)
 */

import {
  JALALI_MONTHS,
  getJalaliParts,
  persianWeekStart,
  persianMonthStart,
} from '@/lib/jalali'
import { tehranDayKey } from '@/lib/tz'

const DAY = 24 * 3600 * 1000

export interface AnalyticsTask {
  id: string
  studentId: string
  studentName: string
  title: string
  status: string
  dueDate: string | null
  createdAt: string
  items: { text: string; done: boolean; doneAt: string | null; difficulty: number | null; confidence: number | null }[]
  submission: { submittedAt: string; quality: number | null } | null
}

// ————————————————— ۱) سری پیشرفت هفتگی —————————————————

export interface WeekPoint {
  /** برچسب هفته (شمسی) */
  label: string
  /** تعداد تحویل‌های همان هفته */
  submitted: number
  /** تحویل‌های به‌موقع همان هفته */
  onTime: number
  /** تکالیف ساخته‌شدهٔ همان هفته */
  assigned: number
}

function weekKeyOf(iso: string): number {
  return persianWeekStart(new Date(iso)).getTime()
}

/** پیشرفت هفتگی در N هفتهٔ اخیر (پیش‌فرض ۱۲) */
export function weeklyProgress(tasks: AnalyticsTask[], weeks = 12): WeekPoint[] {
  const now = new Date()
  const buckets = new Map<number, WeekPoint>()
  const thisWeek = persianWeekStart(now).getTime()
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = thisWeek - i * 7 * DAY
    const mid = new Date(ws + 3 * DAY) // وسط هفته برای برچسب خوانا
    const { jm, jd } = getJalaliParts(mid)
    buckets.set(ws, {
      label: `${JALALI_MONTHS[jm - 1]} ${jd}`,
      submitted: 0,
      onTime: 0,
      assigned: 0,
    })
  }
  for (const t of tasks) {
    const createdWs = weekKeyOf(t.createdAt)
    const b0 = buckets.get(createdWs)
    if (b0) b0.assigned += 1
    if (!t.submission) continue
    const ws = weekKeyOf(t.submission.submittedAt)
    const b = buckets.get(ws)
    if (!b) continue
    b.submitted += 1
    if (t.dueDate && new Date(t.submission.submittedAt).getTime() <= new Date(t.dueDate).getTime()) b.onTime += 1
  }
  return [...buckets.values()]
}

// ————————————————— ۲) نقشهٔ حرارتی فعالیت —————————————————

export interface HeatDay {
  /** کلیدِ روزِ تهران — «YYYY-MM-DD» (شروع روزِ دیوارِ تهران) */
  date: string
  /** تعداد فعالیت‌ها: تحویل + تیک آیتم + جلسه */
  count: number
}

export interface AnalyticsSession {
  date: string
  status: string
}

/** فعالیت روزانه در N روز اخیر (پیش‌فرض ۹۱ روز ≈ ۱۳ هفته) */
export function activityHeatmap(
  tasks: AnalyticsTask[],
  sessions: AnalyticsSession[],
  days = 91
): HeatDay[] {
  const counts = new Map<string, number>()
  const bump = (d: Date) => {
    const k = dayStartIso(d)
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  for (const t of tasks) {
    if (t.submission) bump(new Date(t.submission.submittedAt))
    for (const it of t.items) if (it.done && it.doneAt) bump(new Date(it.doneAt))
  }
  for (const s of sessions) if (s.status !== 'canceled') bump(new Date(s.date))

  const out: HeatDay[] = []
  const today = new Date()
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * DAY)
    const iso = dayStartIso(d)
    out.push({ date: iso, count: counts.get(iso) || 0 })
  }
  return out
}

function dayStartIso(d: Date): string {
  // دور ۷۵ (جاروبِ setHours) — کلیدِ روز از مرجعِ واحدِ tz می‌آید. روی
  // سرورِ UTC «نیمه‌شبِ محلی» یعنی ۳:۳۰ بامدادِ تهران و فعالیت‌های پنجرهٔ
  // ۰۰:۰۰–۰۳:۳۰ تهران به روزِ قبل می‌افتادند. tehranDayKey هم‌ارزِ
  // بایت‌به‌بایتِ فرمولِ قدیم روی فرایندِ تهران‌محور است (قفلِ دور ۶۶) —
  // روی dev/CI هیچ رفتاری عوض نمی‌شود، فقط مستقل از TZ می‌شود.
  return tehranDayKey(d)
}

// ————————————————— ۳) سطح‌بندی خودکار CEFR —————————————————

export interface CefrResult {
  level: string | null
  /** توضیح فارسی برای استاد */
  reason: string
}

/**
 * سطح پیشنهادی CEFR بر اساس حجم و کیفیت عملکرد:
 *  - تعداد تحویل‌ها و میانگین نمره
 *  - نرخ انجام آیتم‌های «سخت»
 */
export function suggestCefr(tasks: AnalyticsTask[]): CefrResult {
  const submitted = tasks.filter((t) => t.submission)
  if (submitted.length < 3) return { level: null, reason: 'هنوز دادهٔ کافی نیست (حداقل ۳ تحویل لازم است)' }

  const qualities = submitted
    .map((t) => t.submission!.quality)
    .filter((q): q is number => typeof q === 'number' && q > 0)
  const avgQ = qualities.length ? qualities.reduce((a, b) => a + b, 0) / qualities.length : 3

  const allItems = tasks.flatMap((t) => t.items)
  const hard = allItems.filter((i) => (i.difficulty ?? 0) >= 3)
  const hardDone = hard.filter((i) => i.done).length
  const hardRate = hard.length ? hardDone / hard.length : 1

  const score = submitted.length / 10 + (avgQ - 3) / 2 + (hardRate - 0.5) * 2
  let level: string
  if (score < 0.4) level = 'A1'
  else if (score < 1.1) level = 'A2'
  else if (score < 1.8) level = 'B1'
  else level = 'B2'

  const parts = [
    `${submitted.length} تحویل ثبت‌شده`,
    `میانگین نمره ${avgQ.toFixed(1)}`,
    hard.length ? `${Math.round(hardRate * 100)}٪ آیتم‌های سخت انجام شده` : 'بدون آیتم سخت',
  ]
  return { level, reason: parts.join(' · ') }
}

// ————————————————— ۴) آمار کلاس —————————————————

export interface HardItem {
  text: string
  studentNames: string[]
  /** چند بار این آیتم در تکالیف دیده شده */
  count: number
  /** میانگین سختی اعلام‌شده */
  difficulty: number
  /** چقدر انجام نشده: ۰..۱ */
  missRate: number
  /** میانگین خودارزیابی (۱ راحت … ۳ سخت) */
  avgConfidence: number | null
}

export interface ClassStats {
  studentCount: number
  taskCount: number
  submissionRate: number | null
  avgDelayDays: number | null
  avgQuality: number | null
  hardest: HardItem[]
}

/** تأخیر تحویل نسبت به مهلت — به روز؛ تحویلِ زودتر = ۰ */
function delayDays(t: AnalyticsTask): number | null {
  if (!t.submission || !t.dueDate) return null
  const diff = (new Date(t.submission.submittedAt).getTime() - new Date(t.dueDate).getTime()) / DAY
  return diff > 0 ? Math.round(diff * 10) / 10 : 0
}

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export function classStats(students: number, tasks: AnalyticsTask[]): ClassStats {
  const submitted = tasks.filter((t) => t.submission)
  const submissionRate = tasks.length ? submitted.length / tasks.length : null
  const delays = submitted.map(delayDays).filter((d): d is number => d !== null)
  const avgDelayDays = delays.length
    ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10
    : null
  const qualities = submitted
    .map((t) => t.submission!.quality)
    .filter((q): q is number => typeof q === 'number' && q > 0)
  const avgQuality = qualities.length
    ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
    : null

  // سخت‌ترین تمرین‌ها: متن‌های تکراری که زیاد انجام نشده یا سخت احساس شده‌اند
  interface Group {
    students: Set<string>
    difficultySum: number
    count: number
    done: number
    confidences: number[]
  }
  const groups = new Map<string, Group>()
  for (const t of tasks) {
    for (const it of t.items) {
      const key = normalize(it.text)
      if (!key) continue
      let g = groups.get(key)
      if (!g) {
        g = { students: new Set(), difficultySum: 0, count: 0, done: 0, confidences: [] }
        groups.set(key, g)
      }
      g.students.add(t.studentName)
      g.count += 1
      if (it.difficulty) g.difficultySum += it.difficulty
      if (it.done) g.done += 1
      if (it.confidence) g.confidences.push(it.confidence)
    }
  }
  const hardest: HardItem[] = [...groups.entries()]
    .map(([text, g]) => ({
      text,
      studentNames: [...g.students],
      count: g.count,
      difficulty: g.difficultySum ? Math.round((g.difficultySum / g.count) * 10) / 10 : 0,
      missRate: 1 - g.done / g.count,
      avgConfidence: g.confidences.length
        ? Math.round((g.confidences.reduce((a, b) => a + b, 0) / g.confidences.length) * 10) / 10
        : null,
    }))
    // فقط مواردی که واقعاً مشکل‌سازند: زیاد انجام نشده یا سختی/احساس سختی بالا
    .filter((h) => h.missRate >= 0.4 || (h.difficulty >= 2.5 && h.count >= 2))
    .sort((a, b) => b.missRate * 2 + b.difficulty - (a.missRate * 2 + a.difficulty))
    .slice(0, 8)

  return { studentCount: students, taskCount: tasks.length, submissionRate, avgDelayDays, avgQuality, hardest }
}

// ————————————————— ۵) موتور پیشنهاد تکلیف —————————————————

export interface TaskSuggestion {
  text: string
  difficulty: number
  /** چرا این پیشنهاد داده شد */
  why: string
}

/**
 * از نقاط ضعف شاگرد تمرین بعدی را پیشنهاد می‌دهد:
 *  - آیتم‌هایی که انجام نشده‌اند (تکرار شوند)
 *  - آیتم‌هایی که شاگرد «سخت» احساس کرده (confidence=۳)
 *  - واژه‌های پرتکرار در بازخوردهای استاد
 */
export function suggestNextTasks(tasks: AnalyticsTask[], feedbackTexts: string[] = []): TaskSuggestion[] {
  const out: TaskSuggestion[] = []
  const seen = new Set<string>()

  // ۱) انجام‌نشده‌ها — دوباره تکرار شوند (تازه‌ترین‌ها اول)
  for (const t of [...tasks].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))) {
    for (const it of t.items) {
      if (it.done) continue
      const key = normalize(it.text)
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push({ text: it.text, difficulty: it.difficulty || 2, why: 'قبلاً انجام نشده — برای جبران' })
    }
    if (out.length >= 6) break
  }

  // ۲) آیتم‌هایی که شاگرد سخت احساس کرده
  const hardFelt: { text: string; key: string; count: number }[] = []
  for (const t of tasks) {
    for (const it of t.items) {
      if (it.confidence === 3) {
        const key = normalize(it.text)
        const found = hardFelt.find((h) => h.key === key)
        if (found) found.count += 1
        else hardFelt.push({ text: it.text, key, count: 1 })
      }
    }
  }
  for (const h of hardFelt.sort((a, b) => b.count - a.count)) {
    if (seen.has(h.key)) continue
    seen.add(h.key)
    out.push({
      text: `${h.text} — این بار با دقت بیشتر و بلند`,
      difficulty: 3,
      why: h.count > 1 ? `${faCount(h.count)} بار «سخت» احساس شده` : 'شاگرد آن را سخت احساس کرده',
    })
    if (out.length >= 9) break
  }

  // ۳) از بازخوردهای استاد: واژه‌های تکرارشده
  const wordFreq = new Map<string, number>()
  const STOP = new Set([
    'را', 'و', 'به', 'در', 'که', 'است', 'این', 'آن', 'با', 'های', 'برای', 'شده', 'بود', 'کرد', 'کن',
    'تکلیف', 'خیلی', 'بسیار', 'اما', 'شما', 'باید', 'خوب', 'عالی', 'بودن', 'خود', 'هم', 'را',
  ])
  for (const fb of feedbackTexts) {
    for (const w of fb.split(/[\s،.,!؟?؛:()«»]+/)) {
      const k = w.trim()
      if (k.length < 3 || STOP.has(k)) continue
      wordFreq.set(k, (wordFreq.get(k) || 0) + 1)
    }
  }
  const hot = [...wordFreq.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3)
  for (const [w] of hot) {
    out.push({
      text: `۱۰ جمله با «${w}» بنویس و معنایش را کنار هر جمله یادداشت کن`,
      difficulty: 2,
      why: 'واژه‌ای که در بازخوردهای استاد تکرار شده',
    })
  }

  return out.slice(0, 10)
}

function faCount(n: number): string {
  return String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
}

// ————————————————— ۶) جدول قهرمانی ماهانه —————————————————

export interface LeaderRow {
  studentId: string
  studentName: string
  /** امتیاز همین ماه شمسی */
  points: number
  submitted: number
  streakDays: number
}

/** امتیاز ماه: هر تحویل ۱۰ + نمره×۵ + به‌موقعی ۵ */
export function monthlyPoints(tasks: AnalyticsTask[], monthStartIso: string): number {
  const from = new Date(monthStartIso).getTime()
  let pts = 0
  for (const t of tasks) {
    if (!t.submission) continue
    const at = new Date(t.submission.submittedAt).getTime()
    if (at < from) continue
    pts += 10
    const q = t.submission.quality
    if (q && q > 0) pts += q * 5
    if (t.dueDate && at <= new Date(t.dueDate).getTime()) pts += 5
  }
  return pts
}

/** جدول قهرمانی کلاس در ماه جاری (مرتب بر اساس امتیاز ماه) */
export function monthlyLeaderboard(
  rows: { studentId: string; studentName: string; tasks: AnalyticsTask[] }[],
  streaks: { studentId: string; streakDays: number }[]
): LeaderRow[] {
  const ms = persianMonthStart(new Date()).toISOString()
  const streakMap = new Map(streaks.map((s) => [s.studentId, s.streakDays]))
  return rows
    .map((r) => ({
      studentId: r.studentId,
      studentName: r.studentName,
      points: monthlyPoints(r.tasks, ms),
      submitted: r.tasks.filter((t) => {
        if (!t.submission) return false
        return new Date(t.submission.submittedAt).getTime() >= new Date(ms).getTime()
      }).length,
      streakDays: streakMap.get(r.studentId) || 0,
    }))
    .sort((a, b) => b.points - a.points)
}
