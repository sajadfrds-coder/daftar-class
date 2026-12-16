/**
 * امتیاز، زنجیرهٔ تمرین و نشان‌ها — محاسبهٔ خالص (سمت سرور و کلاینت هر دو).
 * از روی تکالیف/تحویل‌های موجود محاسبه می‌شود؛ چیزی ذخیره نمی‌شود.
 */

import { tehranDayKey } from './tz'

export interface GamifyTask {
  status: string
  dueDate: string | null
  submission: { submittedAt: string; quality: number | null } | null
}

export interface Badge {
  id: string
  label: string
  icon: string
  earned: boolean
  hint: string
}

export interface GamifyStats {
  points: number
  level: number
  /** تا سطح بعدی چند امتیاز */
  toNextLevel: number
  streakDays: number
  badges: Badge[]
}

const DAY = 24 * 3600 * 1000

/** روزِ شمسیِ یک تاریخ (تقریب کافی — بر مبنای تاریخ محلی) */
function dayKey(d: Date): string {
  return tehranDayKey(d)
}

/** زنجیرهٔ روزهای پیوستهٔ تحویل (تا امروز یا دیروز) */
export function computeStreak(tasks: GamifyTask[]): number {
  const days = new Set<string>()
  for (const t of tasks) {
    if (!t.submission) continue
    days.add(dayKey(new Date(t.submission.submittedAt)))
  }
  let streak = 0
  const today = new Date()
  // اگر امروز تحویلی نیست، از دیروز شروع می‌شماریم (زنجیره هنوز نشکسته است)
  let cursor = new Date(today)
  if (!days.has(dayKey(cursor))) {
    cursor = new Date(today.getTime() - DAY)
    if (!days.has(dayKey(cursor))) return 0
  }
  while (days.has(dayKey(cursor))) {
    streak += 1
    cursor = new Date(cursor.getTime() - DAY)
  }
  return streak
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

export function computeGamify(tasks: GamifyTask[]): GamifyStats {
  const submissions = tasks.filter((t) => t.submission)
  let points = 0
  let onTimeCount = 0

  for (const t of submissions) {
    const sub = t.submission!
    points += 10 // پایهٔ هر تحویل
    if (sub.quality && sub.quality > 0) points += sub.quality * 5 // ۵ تا ۲۵
    if (t.dueDate) {
      const onTime = new Date(sub.submittedAt).getTime() <= new Date(t.dueDate).getTime()
      if (onTime) {
        points += 5
        onTimeCount += 1
      }
    }
  }

  const streak = computeStreak(tasks)
  points += Math.min(streak, 14) * 3 // پاداش زنجیره (حداکثر ۱۴ روز)

  const qualities = submissions
    .map((t) => t.submission!.quality)
    .filter((q): q is number => typeof q === 'number' && q > 0)
  const avgQ = avg(qualities)

  const badges: Badge[] = [
    { id: 'first', label: 'اولین قدم', icon: '🌱', hint: 'اولین تحویل', earned: submissions.length >= 1 },
    { id: 'five', label: 'پنج‌تایی', icon: '🖐️', hint: '۵ تحویل', earned: submissions.length >= 5 },
    { id: 'ten', label: 'ده‌تایی', icon: '🔟', hint: '۱۰ تحویل', earned: submissions.length >= 10 },
    { id: 'punctual', label: 'سر وقت', icon: '⏰', hint: '۵ تحویل به‌موقع', earned: onTimeCount >= 5 },
    { id: 'quality', label: 'کیفیت طلایی', icon: '🌟', hint: 'میانگین نمره ۴+', earned: avgQ !== null && avgQ >= 4 },
    { id: 'streak3', label: 'سه روز پیوسته', icon: '🔥', hint: 'زنجیرهٔ ۳ روزه', earned: streak >= 3 },
    { id: 'streak7', label: 'هفتهٔ کامل', icon: '🏆', hint: 'زنجیرهٔ ۷ روزه', earned: streak >= 7 },
  ]

  const level = Math.floor(points / 100) + 1
  const toNextLevel = 100 - (points % 100)

  return { points, level, toNextLevel, streakDays: streak, badges }
}
