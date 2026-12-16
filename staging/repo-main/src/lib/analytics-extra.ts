/**
 * تحلیل‌های نسخهٔ مدیریت آموزشی — توابع خالص (بدون دیتابیس):
 *   آمار حضور، روند هفتگی حضور، ریسک ریزش، روند نمرات.
 * (جدا از analytics.ts تا فایل اصلی سبک بماند؛ مسیر /api/analytics هر دو را مصرف می‌کند.)
 */

import {
  JALALI_MONTHS,
  getJalaliParts,
  persianWeekStart,
} from '@/lib/jalali'

const DAY = 24 * 3600 * 1000

function faCount(n: number): string {
  return String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
}

function weekKeyOf(iso: string): number {
  return persianWeekStart(new Date(iso)).getTime()
}

// ————————————————— ۱) حضور و غیاب —————————————————

/** یک ردیف جلسه برای محاسبهٔ حضور */
export interface AttendanceRow {
  date: string
  status: string
  /** present | late | absent | excused | null */
  attendance: string | null
  lateMin: number | null
}

export interface AttendanceStats {
  /** تعداد جلساتی که حضورشان ثبت شده (غیرلغوشده) */
  marked: number
  present: number
  late: number
  absent: number
  excused: number
  /** مجموع دقایق تأخیر */
  lateMinutes: number
  /** نرخ حضور مؤثر (حاضر+تأخیر) به درصد — null یعنی هیچ حضوری ثبت نشده */
  rate: number | null
}

/** آمار حضور از روی ردیف‌های جلسه — حاضر+تأخیر = حضور مؤثر */
export function attendanceStats(rows: AttendanceRow[]): AttendanceStats {
  const s: AttendanceStats = { marked: 0, present: 0, late: 0, absent: 0, excused: 0, lateMinutes: 0, rate: null }
  for (const r of rows) {
    if (r.status === 'canceled' || !r.attendance) continue
    s.marked += 1
    if (r.attendance === 'present') s.present += 1
    else if (r.attendance === 'late') { s.late += 1; s.lateMinutes += r.lateMin || 0 }
    else if (r.attendance === 'absent') s.absent += 1
    else if (r.attendance === 'excused') s.excused += 1
  }
  if (s.marked > 0) s.rate = Math.round(((s.present + s.late) / s.marked) * 100)
  return s
}

/** روند هفتگی نرخ حضور در N هفتهٔ اخیر (هفتهٔ شمسی، شنبه‌شروع) */
export function weeklyAttendanceTrend(rows: AttendanceRow[], weeks = 12): { label: string; rate: number | null; marked: number }[] {
  const now = new Date()
  const thisWeek = persianWeekStart(now).getTime()
  const buckets = new Map<number, { label: string; present: number; marked: number }>()
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = thisWeek - i * 7 * DAY
    const mid = new Date(ws + 3 * DAY)
    const { jm, jd } = getJalaliParts(mid)
    buckets.set(ws, { label: `${JALALI_MONTHS[jm - 1]} ${jd}`, present: 0, marked: 0 })
  }
  for (const r of rows) {
    if (r.status === 'canceled' || !r.attendance) continue
    const ws = weekKeyOf(r.date)
    const b = buckets.get(ws)
    if (!b) continue
    b.marked += 1
    if (r.attendance === 'present' || r.attendance === 'late') b.present += 1
  }
  return [...buckets.values()].map((b) => ({
    label: b.label,
    marked: b.marked,
    rate: b.marked > 0 ? Math.round((b.present / b.marked) * 100) : null,
  }))
}

// ————————————————— ۲) ریسک ریزش —————————————————

export interface DropoutInput {
  studentId: string
  studentName: string
  /** آخرین جلسهٔ برگزارشده (ISO) — null یعنی هنوز جلسه‌ای نداشته */
  lastSessionAt: string | null
  /** نرخ حضور ثبت‌شده (۰..۱۰۰) — null یعنی حضور ثبت نشده */
  attendanceRate: number | null
  markedCount: number
  taskCount: number
  pendingCount: number
  /** وضعیت ثبت‌نام: active | paused | finished */
  status: string
}

export interface DropoutRisk {
  studentId: string
  studentName: string
  /** ۰ تا ۱۰۰ — بالاتر = خطر بیشتر */
  score: number
  /** high | medium | low */
  level: 'high' | 'medium' | 'low'
  reasons: string[]
}

/**
 * امتیاز ریزش — محاسبهٔ قطعی (بدون AI) از روی الگوهای شناخته‌شده:
 * بی‌فعالیت طولانی، نرخ حضور پایین، انباشت تکلیف باز و وضعیت معلق.
 */
export function dropoutRisk(inputs: DropoutInput[]): DropoutRisk[] {
  const out: DropoutRisk[] = []
  for (const s of inputs) {
    let score = 0
    const reasons: string[] = []

    if (s.lastSessionAt) {
      const days = Math.floor((Date.now() - new Date(s.lastSessionAt).getTime()) / DAY)
      if (days > 45) { score += 50; reasons.push(`${faCount(days)} روز بدون کلاس`) }
      else if (days > 30) { score += 40; reasons.push(`${faCount(days)} روز بدون کلاس`) }
      else if (days > 21) { score += 28; reasons.push(`${faCount(days)} روز بدون کلاس`) }
      else if (days > 14) { score += 14; reasons.push(`${faCount(days)} روز بدون کلاس`) }
    }

    if (s.attendanceRate !== null && s.markedCount >= 3) {
      if (s.attendanceRate < 50) { score += 30; reasons.push(`نرخ حضور فقط ${faCount(s.attendanceRate)}٪`) }
      else if (s.attendanceRate < 70) { score += 15; reasons.push(`نرخ حضور ${faCount(s.attendanceRate)}٪`) }
    }

    if (s.taskCount >= 3 && s.pendingCount / s.taskCount > 0.6) {
      score += 18
      reasons.push(`${faCount(s.pendingCount)} تکلیف باز مانده`)
    }

    // شاگرد معلق عملاً نیمه‌ترک‌کرده است — زنگ‌خطر قوی
    if (s.status === 'paused') { score += 40; reasons.push('وضعیت معلق') }
    if (s.status === 'finished') score = 0

    score = Math.min(100, score)
    if (score >= 35) {
      out.push({
        studentId: s.studentId,
        studentName: s.studentName,
        score,
        level: score >= 60 ? 'high' : 'medium',
        reasons,
      })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}

// ————————————————— ۳) روند نمرات —————————————————

export interface GradeTrendPoint {
  label: string
  /** درصد نمره (۰..۱۰۰) برای مقایسهٔ سطوح مختلف */
  percent: number
  title: string
}

/** سری روند نمرات (قدیمی‌تر → جدیدتر) به درصد */
export function gradeTrend(
  entries: { title: string; score: number; maxScore: number; at: string }[],
  take = 20
): GradeTrendPoint[] {
  return entries
    .slice()
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
    .slice(-take)
    .map((g) => ({
      label: g.title.length > 14 ? `${g.title.slice(0, 13)}…` : g.title,
      percent: g.maxScore > 0 ? Math.round((g.score / g.maxScore) * 100) : 0,
      title: g.title,
    }))
}
