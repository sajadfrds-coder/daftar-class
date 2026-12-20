import { db } from '@/lib/db'

// دور ۶۶ (مرحلهٔ ۲۶ نقشهٔ ۱۰۰) — کش «بر دامنه»: استاد عادی فقط ریسکِ شاگردهای خودش
const dropoutCache = new Map<string, { data: DropoutPredictionResult; expiresAt: number }>()

export function clearDropoutCache(): void {
  dropoutCache.clear()
}
import { faDigits, formatJalali } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  شناسایی هوشمند ریزش — dropout-predictor.ts
 * ————————————————————————————————————————————————
 *
 *  الگوریتم پیش‌بینی ریزش بر اساس چندین شاخص:
 *   ۱) نرخ حضور (افت حضور = سیگنال ریزش)
 *   ۲) تکالیف عقب‌افتاده (انباشت = کاهش انگیزه)
 *   ۳) روزهای بی‌کلاس (قطع ارتباط با استاد)
 *   ۴) فعالیت تلگرامی (عدم پاسخ به اعلان‌ها)
 *   ۵) نمرات نزولی (افت تحصیلی)
 *   ۶) عدم ارسال متن روزانه (قطع مشارکت)
 *
 *  خروجی: برای هر شاگرد یک ریسک‌اسکور (۰-۱۰۰) + علت‌ها + توصیه‌ها
 */

export interface DropoutRisk {
  studentId: string
  studentName: string
  level: string | null
  riskScore: number // ۰-۱۰۰
  riskLevel: 'none' | 'low' | 'medium' | 'high' | 'critical'
  factors: {
    label: string
    score: number // سهم این عامل در ریسک (۰-۱۰۰)
    detail: string
  }[]
  recommendation: string
  lastSessionDate: string | null
  lastSubmissionDate: string | null
}

export interface DropoutPredictionResult {
  totalStudents: number
  atRiskCount: number
  criticalCount: number
  highCount: number
  mediumCount: number
  students: DropoutRisk[]
}

/**
 * محاسبهٔ ریسک ریزش برای همهٔ شاگردهای فعال.
 */
/** دامنهٔ دید داده — دور ۶۶: teacherId مشخص = فقط شاگردهای همان استاد */
export interface DropoutScope {
  teacherId?: string | null
}

export async function predictDropout(scope?: DropoutScope): Promise<DropoutPredictionResult> {
  const cacheKey = scope?.teacherId || 'all'
  const hit = dropoutCache.get(cacheKey)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  try {
  const now = new Date()
  const monthAgo = new Date(now.getTime() - 30 * 24 * 3600_000)
  const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 3600_000)

  const students = await db.student.findMany({
    where: { archived: false, status: 'active', ...(scope?.teacherId ? { teacherId: scope.teacherId } : {}) },
    select: {
      id: true, name: true, level: true, xp: true,
      createdAt: true,
      sessions: {
        orderBy: { date: 'desc' },
        take: 10,
        select: { id: true, date: true, status: true },
      },
      tasks: {
        select: { id: true, status: true, dueDate: true, createdAt: true },
      },
      dailyTexts: {
        orderBy: { at: 'desc' },
        take: 1,
        select: { at: true },
      },
    },
  })

  // ——— دور ۶۶ (مرحلهٔ ۲۵ نقشهٔ ۱۰۰): N+1 نمرات و «آخرین تحویل» بسته شد ———
  // قبلاً به‌ازای هر شاگرد یک gradeEntry.findMany (take 5) + یک submission.findFirst
  // می‌زدیم (۲N+1 پرس‌وجو)؛ حالا هر دو یک‌بارِ دسته‌ای می‌آیند و در حافظه بریده
  // می‌شوند — خروجی همانِ قبلی (۵ نمرهٔ آخر هر شاگرد / آخرین تحویلِ هر شاگرد).
  const ids = students.map((s) => s.id)
  const allGrades = await db.gradeEntry.findMany({
    where: { studentId: { in: ids } },
    orderBy: { at: 'desc' },
    select: { studentId: true, score: true, maxScore: true, at: true },
  }).catch(() => [])
  const gradesByStudent = new Map<string, typeof allGrades>()
  for (const g of allGrades) {
    const list = gradesByStudent.get(g.studentId) || []
    if (list.length < 5) list.push(g)
    gradesByStudent.set(g.studentId, list)
  }
  const taskIdToStudent = new Map<string, string>()
  for (const s of students) for (const t of s.tasks) taskIdToStudent.set(t.id, s.id)
  const allSubs = await db.submission.findMany({
    where: { taskId: { in: [...taskIdToStudent.keys()] } },
    orderBy: { submittedAt: 'desc' },
    select: { taskId: true, submittedAt: true },
  }).catch(() => [])
  const lastSubByStudent = new Map<string, Date>()
  for (const sub of allSubs) {
    const sid = taskIdToStudent.get(sub.taskId)
    if (sid && !lastSubByStudent.has(sid)) lastSubByStudent.set(sid, sub.submittedAt)
  }

  const results: DropoutRisk[] = []

  for (const student of students) {
    const factors: DropoutRisk['factors'] = []

    // ——— ۱) نرخ حضور ———
    const recentSessions = student.sessions.slice(0, 10)
    // اپدیت فوق‌سنگین — فقط جلساتِ گذشته: جلسات آینده رزروشده «حاضر» حساب نمی‌شوند
    const past = recentSessions.filter((s) => s.date < now)
    const held = past.filter((s) => s.status === 'held' || s.status === 'makeup').length
    const canceled = past.filter((s) => s.status === 'canceled').length
    const attendanceRate = past.length > 0 ? (held / past.length) * 100 : 100
    const attendanceScore = Math.round((100 - attendanceRate) * 0.8)
    if (attendanceScore > 0) {
      factors.push({
        label: 'نرخ حضور',
        score: attendanceScore,
        detail: `حضور: ${faDigits(Math.round(attendanceRate))}٪ در ${faDigits(recentSessions.length)} جلسه اخیر`,
      })
    }

    // ——— ۲) تکالیف عقب‌افتاده ———
    const overdueTasks = student.tasks.filter(
      (t) => t.status === 'pending' && t.dueDate && t.dueDate < now
    ).length
    const totalTasks = student.tasks.length
    const overdueScore = Math.min(100, overdueTasks * 25)
    if (overdueScore > 0) {
      factors.push({
        label: 'تکالیف عقب‌افتاده',
        score: overdueScore,
        detail: `${faDigits(overdueTasks)} تکلیف از ${faDigits(totalTasks)} کل`,
      })
    }

    // ——— ۳) روزهای بی‌کلاس ———
    // اپدیت فوق‌سنگین — آخرین جلسهٔ «گذشته»: جلسهٔ آینده منفی نمی‌سازد
    const lastSession = student.sessions.find((s) => s.date < now)
    const daysSinceSession = lastSession
      ? Math.floor((now.getTime() - lastSession.date.getTime()) / 86400_000)
      : Math.floor((now.getTime() - student.createdAt.getTime()) / 86400_000)
    const inactivityScore = daysSinceSession >= 30 ? 100
      : daysSinceSession >= 21 ? 70
      : daysSinceSession >= 14 ? 40
      : daysSinceSession >= 7 ? 15
      : 0
    if (inactivityScore > 0) {
      factors.push({
        label: 'روزهای بی‌کلاس',
        score: inactivityScore,
        detail: `${faDigits(daysSinceSession)} روز از آخرین کلاس`,
      })
    }

    // ——— ۴) نمرات نزولی (دور ۶۶: از دستهٔ ازپیش‌آمده) ———
    const grades = gradesByStudent.get(student.id) || []

    if (grades.length >= 3) {
      // اپدیت فوق‌سنگین — گارد مخرج صفر/منفی: ردیف‌های legacy با maxScore=0 → NaN
      const normalized = grades.map((g) => (g.maxScore > 0 ? (g.score / g.maxScore) * 20 : 0))
      const recent = normalized.slice(0, 2)
      const older = normalized.slice(2)
      const recentAvg = recent.reduce((a, b) => a + b, 0) / recent.length
      const olderAvg = older.reduce((a, b) => a + b, 0) / older.length
      const decline = olderAvg - recentAvg
      const gradeScore = decline > 3 ? 60 : decline > 1 ? 30 : decline > 0 ? 10 : 0
      if (gradeScore > 0) {
        factors.push({
          label: 'افت نمرات',
          score: gradeScore,
          detail: `میانگین اخیر: ${faDigits(Math.round(recentAvg * 10) / 10)} از ۲۰ (افت ${faDigits(Math.round(decline * 10) / 10)})`,
        })
      }
    }

    // ——— ۵) عدم ارسال متن روزانه ———
    const lastDaily = student.dailyTexts[0]
    const daysSinceDaily = lastDaily
      ? Math.floor((now.getTime() - lastDaily.at.getTime()) / 86400_000)
      : 999
    const dailyScore = daysSinceDaily >= 14 ? 40 : daysSinceDaily >= 7 ? 20 : 0
    if (dailyScore > 0) {
      factors.push({
        label: 'متن روزانه',
        score: dailyScore,
        detail: daysSinceDaily >= 999 ? 'هرگز ارسال نکرده' : `${faDigits(daysSinceDaily)} روز از آخرین متن`,
      })
    }

    // ——— محاسبهٔ ریسک نهایی ———
    // وزن‌دار: حضور ۳۰٪، عقب‌افتاده ۲۵٪، بی‌کلاس ۲۰٪، نمرات ۱۵٪، متن روزانه ۱۰٪
    const weights: Record<string, number> = {
      'نرخ حضور': 0.30,
      'تکالیف عقب‌افتاده': 0.25,
      'روزهای بی‌کلاس': 0.20,
      'افت نمرات': 0.15,
      'متن روزانه': 0.10,
    }

    let riskScore = 0
    for (const f of factors) {
      const w = weights[f.label] || 0.10
      riskScore += f.score * w
    }
    riskScore = Math.min(100, Math.round(riskScore))

    const riskLevel: DropoutRisk['riskLevel'] =
      riskScore >= 70 ? 'critical'
      : riskScore >= 50 ? 'high'
      : riskScore >= 30 ? 'medium'
      : riskScore >= 15 ? 'low'
      : 'none'

    // ——— توصیه ———
    let recommendation = ''
    if (riskLevel === 'critical') {
      recommendation = '🔴 تماس مستقیم با شاگرد ضروری است. احتمالاً نیاز به جلسهٔ مشاوره دارد.'
    } else if (riskLevel === 'high') {
      recommendation = '🟠 پیام انگیزشی + پیشنهاد زمان جبرانی بفرست. تکالیف عقب‌افتاده را تسهیل کن.'
    } else if (riskLevel === 'medium') {
      recommendation = '🟡 یادآوری تکالیف + پیام کوتاه تشویقی کافی است.'
    } else if (riskLevel === 'low') {
      recommendation = '🟢 نظارت ادامه‌دارد. یک یادآوری سبک بفرست.'
    } else {
      recommendation = '✅ وضعیت سالم — نیازی به اقدام نیست.'
    }

    // آخرین تحویل (دور ۶۶: از دستهٔ ازپیش‌آمده — نگاشت taskId→studentId)
    const lastSub = lastSubByStudent.get(student.id) ?? null

    results.push({
      studentId: student.id,
      studentName: student.name,
      level: student.level,
      riskScore,
      riskLevel,
      factors: factors.sort((a, b) => b.score - a.score),
      recommendation,
      lastSessionDate: lastSession?.date.toISOString() ?? null,
      lastSubmissionDate: lastSub?.toISOString() ?? null,
    })
  }

  // مرتب‌سازی بر اساس ریسک (بالاترین اول)
  results.sort((a, b) => b.riskScore - a.riskScore)

  const atRiskCount = results.filter((r) => r.riskLevel !== 'none').length
  const criticalCount = results.filter((r) => r.riskLevel === 'critical').length
  const highCount = results.filter((r) => r.riskLevel === 'high').length
  const mediumCount = results.filter((r) => r.riskLevel === 'medium').length

  const result: DropoutPredictionResult = {
    totalStudents: results.length,
    atRiskCount,
    criticalCount,
    highCount,
    mediumCount,
    students: results,
  }
  dropoutCache.set(cacheKey, { data: result, expiresAt: Date.now() + 15 * 60_000 })
  return result
  } catch (e) {
    console.error('[dropout] error:', e)
    return { totalStudents: 0, atRiskCount: 0, criticalCount: 0, highCount: 0, mediumCount: 0, students: [] }
  }
}

/**
 * خلاصهٔ ریزش برای تلگرام.
 */
export function formatDropoutSummary(result: DropoutPredictionResult): string {
  const lines = [
    '⚠️ <b>گزارش ریزش</b>',
    '',
    `کل شاگردها: ${faDigits(result.totalStudents)}`,
    `در معرض ریزش: ${faDigits(result.atRiskCount)}`,
    `🔴 بحرانی: ${faDigits(result.criticalCount)}`,
    `🟠 بالا: ${faDigits(result.highCount)}`,
    `🟡 متوسط: ${faDigits(result.mediumCount)}`,
    '',
  ]

  if (result.students.filter((s) => s.riskLevel === 'critical' || s.riskLevel === 'high').length > 0) {
    lines.push('<b>نیازمند اقدام فوری:</b>')
    for (const s of result.students.filter((s) => s.riskLevel === 'critical' || s.riskLevel === 'high').slice(0, 5)) {
      lines.push(
        `• ${s.studentName} — ریسک: ${faDigits(s.riskScore)}٪`,
        `  ${s.recommendation}`,
        ''
      )
    }
  }

  return lines.join('\n')
}
