import { db } from '@/lib/db'
import { sendTelegramHtml, escapeTelegramHtml, getTelegram, notifyTeacher } from '@/lib/telegram'
import { getSmtp, getTeacherName, getPublicBaseUrl, setSetting, getSetting } from '@/lib/settings'
import { sendMail } from '@/lib/email'
import { formatJalali, formatJalaliWithWeekday, faDigits, getJalaliParts, JALALI_MONTHS } from '@/lib/jalali'
import { logBotEvent } from '@/lib/bot-stats'
import { getStudent360 } from '@/lib/student-360'
import { getAttendanceStats } from '@/lib/attendance'

/**
 * ————————————————————————————————————————————————
 *  بستهٔ قابلیت‌های تکمیلی — extra-features.ts
 * ————————————————————————————————————————————————
 *
 *  ۱) کارنامهٔ دوره‌ای (Report Card) — خلاصهٔ کامل شاگرد در پایان دوره
 *  ۲) ماتریس شایستگی (Competency Matrix) — ردیفن/نوشتن/صحبت/شنیدن
 *  ۳) پیگیری برنامهٔ درسی (Curriculum Tracker) — کدام درس‌ها تدریس شده
 *  ۴) گواهی پایان دوره (Certificate) — تولید خودکار
 *  ۵) اطلاع‌رسانی گروهی (Bulk Notification) — پیام به همه با قالب
 *  ۶) اهداف یادگیری (Goals Tracker) — هدف شخصی + پیشرفت
 *  ۷) مدیر تمرین گفتاری (Speaking Practice) — زمان‌بندی + ارزیابی
 *  ۸) پیشنهاد گروه مطالعه (Study Group Recommender)
 *  ۹) یادآور پرداخت هوشمند (Payment Reminder)
 * ۱۰) خلاصهٔ پایان ترم (End-of-Term Summary)
 */

// ————————— ۱) کارنامهٔ دوره‌ای —————————

export interface ReportCard {
  studentName: string
  level: string | null
  period: string
  attendanceRate: number
  taskCompletionRate: number
  avgGrade: number | null
  grades: { title: string; score: number; maxScore: number; kind: string; at: string }[]
  sessionsHeld: number
  sessionsCanceled: number
  xp: number
  streak: number
  badges: string | null
  teacherNote: string | null
  recommendation: string
}

export async function generateReportCard(
  studentId: string,
  from: Date,
  to: Date
): Promise<ReportCard | null> {
  // اعتبارسنجی
  if (!studentId) return null
  if (from > to) return null

  const s360 = await getStudent360(studentId)
  if (!s360) return null

  const grades = await db.gradeEntry.findMany({
    where: { studentId, at: { gte: from, lt: to } },
    orderBy: { at: 'desc' },
  })

  const gradeScores = grades.map((g) => (g.score / g.maxScore) * 20)
  const avgGrade = gradeScores.length > 0
    ? Math.round((gradeScores.reduce((a, b) => a + b, 0) / gradeScores.length) * 10) / 10
    : null

  // توصیهٔ خودکار
  let recommendation = ''
  if (s360.attendance.attendanceRate >= 80 && s360.tasks.submissionRate >= 70) {
    recommendation = 'پیشرفت خوب — آمادهٔ سطح بعد.'
  } else if (s360.attendance.attendanceRate >= 60) {
    recommendation = 'پیشرفت متوسط — نیاز به تمرین بیشتر.'
  } else {
    recommendation = 'نیاز به تمرکز — حضور و تمرین باید افزایش یابد.'
  }

  return {
    studentName: s360.profile.name,
    level: s360.profile.level,
    period: `${formatJalali(from)} تا ${formatJalali(to)}`,
    attendanceRate: s360.attendance.attendanceRate,
    taskCompletionRate: s360.tasks.submissionRate,
    avgGrade,
    grades: grades.map((g) => ({
      title: g.title, score: g.score, maxScore: g.maxScore,
      kind: g.kind, at: g.at.toISOString(),
    })),
    sessionsHeld: s360.attendance.held + s360.attendance.makeup,
    sessionsCanceled: s360.attendance.canceled,
    xp: s360.progress.xp,
    streak: s360.progress.streakDays,
    badges: s360.progress.badges,
    teacherNote: null,
    recommendation,
  }
}

/** فرمت کارنامه برای تلگرام */
export function formatReportCardHtml(rc: ReportCard): string {
  return [
    `📋 <b>کارنامهٔ دوره</b>`,
    '',
    `👤 ${escapeTelegramHtml(rc.studentName)} (${escapeTelegramHtml(rc.level || '—')})`,
    `📅 ${escapeTelegramHtml(rc.period)}`,
    '',
    `<b>حضور:</b> ${faDigits(rc.attendanceRate)}٪ (${faDigits(rc.sessionsHeld)} جلسه)`,
    `<b>تکالیف:</b> ${faDigits(rc.taskCompletionRate)}٪ تحویل`,
    rc.avgGrade ? `<b>میانگین نمره:</b> ${faDigits(rc.avgGrade)}/۲۰` : '',
    `<b>امتیاز:</b> ${faDigits(rc.xp)} XP | زنجیره: ${faDigits(rc.streak)} روز`,
    '',
    '<b>نمرات:</b>',
    ...rc.grades.slice(0, 8).map((g) => `  • ${escapeTelegramHtml(g.title)}: ${faDigits(g.score)}/${faDigits(g.maxScore)}`),
    '',
    `💡 <i>${escapeTelegramHtml(rc.recommendation)}</i>`,
  ].filter(Boolean).join('\n')
}

// ————————— ۲) ماتریس شایستگی —————————

export interface CompetencyMatrix {
  studentId: string
  studentName: string
  competencies: {
    skill: 'reading' | 'writing' | 'speaking' | 'listening' | 'grammar' | 'vocabulary'
    label: string
    score: number // 0-100
    level: string // A1, A2, B1, B2
    lastAssessed: string | null
  }[]
  overallLevel: string
}

export async function getCompetencyMatrix(studentId: string): Promise<CompetencyMatrix | null> {
  const student = await db.student.findUnique({
    where: { id: studentId },
    select: { id: true, name: true, level: true },
  })
  if (!student) return null

  const grades = await db.gradeEntry.findMany({
    where: { studentId },
    select: { kind: true, score: true, maxScore: true, at: true },
    orderBy: { at: 'desc' },
  })

  const skills: CompetencyMatrix['competencies'] = [
    { skill: 'reading', label: 'درک مطلب', score: 0, level: '—', lastAssessed: null },
    { skill: 'writing', label: 'نوشتن', score: 0, level: '—', lastAssessed: null },
    { skill: 'speaking', label: 'صحبت کردن', score: 0, level: '—', lastAssessed: null },
    { skill: 'listening', label: 'شنیدن', score: 0, level: '—', lastAssessed: null },
    { skill: 'grammar', label: 'گرامر', score: 0, level: '—', lastAssessed: null },
    { skill: 'vocabulary', label: 'واژگان', score: 0, level: '—', lastAssessed: null },
  ]

  // محاسبهٔ نمرهٔ هر مهارت از نمرات ثبت‌شده
  for (const g of grades) {
    const normalized = (g.score / g.maxScore) * 100
    const skillIdx = skills.findIndex((s) => s.skill === g.kind)
    if (skillIdx >= 0) {
      skills[skillIdx].score = Math.max(skills[skillIdx].score, Math.round(normalized))
      skills[skillIdx].lastAssessed = g.at.toISOString()
      // تعیین سطح
      if (normalized >= 75) skills[skillIdx].level = 'B2'
      else if (normalized >= 55) skills[skillIdx].level = 'B1'
      else if (normalized >= 40) skills[skillIdx].level = 'A2'
      else skills[skillIdx].level = 'A1'
    }
  }

  // سطح کلی
  const avgScore = skills.reduce((a, s) => a + s.score, 0) / skills.length
  const overallLevel = avgScore >= 75 ? 'B2' : avgScore >= 55 ? 'B1' : avgScore >= 40 ? 'A2' : 'A1'

  return {
    studentId,
    studentName: student.name,
    competencies: skills,
    overallLevel,
  }
}

// ————————— ۳) پیگیری برنامهٔ درسی —————————

export interface CurriculumProgress {
  level: string
  totalHandouts: number
  taughtHandouts: number
  coverageRate: number
  topics: { title: string; taught: boolean; lastSession: string | null }[]
}

export async function getCurriculumProgress(
  studentId: string
): Promise<CurriculumProgress | null> {
  if (!studentId) return null

  const student = await db.student.findUnique({
    where: { id: studentId },
    select: { id: true, level: true },
  })
  if (!student) return null

  const handouts = await db.handout.findMany({
    where: { level: student.level || undefined },
    select: { id: true, title: true, assignments: { where: { studentId }, select: { status: true } } },
  })

  const topics = handouts.map((h) => ({
    title: h.title,
    taught: h.assignments.some((a) => a.status === 'active'),
    lastSession: null as string | null,
  }))

  const taught = topics.filter((t) => t.taught).length
  const total = topics.length

  return {
    level: student.level || '—',
    totalHandouts: total,
    taughtHandouts: taught,
    coverageRate: total > 0 ? Math.round((taught / total) * 100) : 0,
    topics,
  }
}

// ————————— ۴) اهداف یادگیری —————————

export interface LearningGoal {
  id: string
  studentId: string
  title: string
  targetDate: string
  progress: number // 0-100
  completed: boolean
  createdAt: string
}

export async function createGoal(
  studentId: string,
  title: string,
  targetDate: Date
): Promise<LearningGoal> {
  // اعتبارسنجی
  if (!studentId || !title || title.trim().length < 3) {
    throw new Error('عنوان هدف و شناسهٔ شاگرد الزامی هستند')
  }
  if (title.length > 200) title = title.slice(0, 200)
  if (targetDate < new Date()) {
    throw new Error('تاریخ هدف نمی‌تواند در گذشته باشد')
  }

  const setting = await getSetting<LearningGoal[]>('goals:' + studentId)
  const goals = setting || []
  const goal: LearningGoal = {
    id: `goal_${Date.now()}`,
    studentId,
    title,
    targetDate: targetDate.toISOString(),
    progress: 0,
    completed: false,
    createdAt: new Date().toISOString(),
  }
  goals.push(goal)
  await setSetting('goals:' + studentId, goals)
  return goal
}

export async function getGoals(studentId: string): Promise<LearningGoal[]> {
  return (await getSetting<LearningGoal[]>('goals:' + studentId)) || []
}

export async function updateGoalProgress(
  studentId: string,
  goalId: string,
  progress: number
): Promise<void> {
  // اعتبارسنجی
  if (!studentId || !goalId) return
  progress = Math.max(0, Math.min(100, Math.round(progress)))

  const goals = await getGoals(studentId)
  const goal = goals.find((g) => g.id === goalId)
  if (!goal) return
  goal.progress = progress
  goal.completed = goal.progress >= 100
  await setSetting('goals:' + studentId, goals)

  if (goal.completed) {
    const student = await db.student.findUnique({ where: { id: studentId }, select: { name: true, telegramChatId: true } })
    if (student?.telegramChatId) {
      void sendTelegramHtml(
        student.telegramChatId,
        `🎯 <b>هدف محقق شد!</b>\n\n${escapeTelegramHtml(goal.title)}\n🎉 تبریک!`
      ).catch(() => {})
    }
  }
}

// ————————— ۵) اطلاع‌رسانی گروهی —————————

export interface BulkNotificationResult {
  sent: number
  failed: number
  via: string
}

export async function sendBulkNotification(
  message: string,
  target: 'all' | 'level' | 'active' = 'all',
  level?: string,
  via: 'telegram' | 'email' | 'both' = 'telegram'
): Promise<BulkNotificationResult> {
  // اعتبارسنجی پیام
  if (!message || message.trim().length < 3) {
    return { sent: 0, failed: 0, via }
  }
  if (message.length > 2000) {
    message = message.slice(0, 2000)
  }

  const where: Record<string, unknown> = { archived: false }
  if (target === 'active') where.status = 'active'
  if (target === 'level' && level) where.level = level

  if (via === 'telegram' || via === 'both') {
    where.telegramChatId = { not: null }
  } else if (via === 'email') {
    where.email = { not: null }
  }

  const students = await db.student.findMany({
    where: where as never,
    select: { id: true, name: true, telegramChatId: true, email: true },
    take: 500,
  })

  const teacherName = await getTeacherName()
  let sent = 0
  let failed = 0

  const html = `${escapeTelegramHtml(message)}\n\n— ${escapeTelegramHtml(teacherName)}`

  for (const student of students) {
    try {
      if ((via === 'telegram' || via === 'both') && student.telegramChatId) {
        const r = await sendTelegramHtml(student.telegramChatId, html)
        if (r.ok) sent++
        else failed++
      }
      if ((via === 'email' || via === 'both') && student.email) {
        const smtp = await getSmtp()
        if (smtp?.user && smtp.pass) {
          await sendMail(smtp, student.email, {
            subject: 'اطلاع‌رسانی آموزشگاه',
            text: `${message}\n\n— ${teacherName}`,
            html: `<div dir="rtl" style="font-family:system-ui;max-width:480px;margin:0 auto;padding:24px"><p style="line-height:2">${escapeTelegramHtml(message)}</p><p style="color:#94a3b8;margin-top:24px">— ${teacherName}</p></div>`,
          })
          sent++
        }
      }
    } catch {
      failed++
    }
    // ضد فلود
    await new Promise((r) => setTimeout(r, 60))
  }

  void logBotEvent({
    kind: 'info',
    title: `اطلاع‌رسانی گروهی: ${faDigits(sent)} شاگرد (${via})`,
    detail: message.slice(0, 100),
  })

  return { sent, failed, via }
}

// ————————— ۶) پیشنهاد گروه مطالعه —————————

export interface StudyGroupSuggestion {
  groupId: string
  level: string
  members: { id: string; name: string; xp: number; attendanceRate: number }[]
  reason: string
}

export async function suggestStudyGroups(): Promise<StudyGroupSuggestion[]> {
  const students = await db.student.findMany({
    where: { archived: false, status: 'active', level: { not: null } },
    select: {
      id: true, name: true, level: true, xp: true,
      sessions: { where: { status: { in: ['held', 'makeup'] } }, select: { id: true } },
      tasks: { select: { status: true } },
    },
  })

  // گروه‌بندی بر اساس سطح
  const byLevel = new Map<string, typeof students>()
  for (const s of students) {
    const level = s.level || 'unknown'
    const list = byLevel.get(level) || []
    list.push(s)
    byLevel.set(level, list)
  }

  const suggestions: StudyGroupSuggestion[] = []

  for (const [level, levelStudents] of byLevel) {
    if (levelStudents.length < 2) continue

    // مرتب‌سازی بر اساس XP (مختلط: قوی + ضعیف برای کمک متقابل)
    levelStudents.sort((a, b) => (b.xp || 0) - (a.xp || 0))

    // گروه‌های ۲-۴ نفره
    for (let i = 0; i < levelStudents.length - 1; i += 2) {
      const members = levelStudents.slice(i, i + 2)
      if (members.length < 2) continue

      const top = members[0]
      const bottom = members[members.length - 1]
      const gap = (top.xp || 0) - (bottom.xp || 0)

      suggestions.push({
        groupId: `sg_${level}_${i}`,
        level,
        members: members.map((m) => ({
          id: m.id,
          name: m.name,
          xp: m.xp || 0,
          attendanceRate: 0,
        })),
        reason: gap > 100
          ? `جفت قوی+ضعیف (${escapeTelegramHtml(top.name)} + ${escapeTelegramHtml(bottom.name)}) — کمک متقابل`
          : `جفت هم‌سطح — تمرین گفتاری`,
      })

      if (suggestions.length >= 10) break
    }
  }

  return suggestions
}

// ————————— ۷) یادآور پرداخت هوشمند —————————

export async function sendPaymentReminders(): Promise<number> {
  const now = new Date()
  const { financeOverview } = await import('@/lib/finance')
  const fin = await financeOverview(null).catch(() => null)
  if (!fin) return 0

  // شاگردهایی که بدهی دارند
  const students = await db.student.findMany({
    where: { archived: false, status: 'active' },
    select: {
      id: true, name: true, telegramChatId: true, parentChatId: true,
      debtRemindedAt: true,
      payments: { where: { status: 'pending' }, select: { id: true, amount: true, dueAt: true } },
    },
  })

  let sent = 0
  for (const student of students) {
    const pendingPayments = student.payments.filter(
      (p) => p.dueAt && p.dueAt < now && (!student.debtRemindedAt || (now.getTime() - student.debtRemindedAt.getTime()) > 3 * 24 * 3600_000)
    )
    if (pendingPayments.length === 0) continue

    const totalDue = pendingPayments.reduce((a, p) => a + p.amount, 0)

    // یادآور به شاگرد
    if (student.telegramChatId) {
      void sendTelegramHtml(
        student.telegramChatId,
        `💳 <b>یادآوری پرداخت</b>\n\nمبلغ معوق: <b>${faDigits(totalDue)} تومان</b>\n\n<i>لطفاً در اسرع وقت پرداخت را انجام دهید. رسید را می‌توانید از همین‌جا بفرستید.</i>`,
        { keyboard: [[{ text: '📤 ثبت پرداخت', callbackData: 'v5pago' }]] }
      ).catch(() => {})
    }

    // یادآور به والد
    if (student.parentChatId) {
      void sendTelegramHtml(
        student.parentChatId,
        `💳 <b>یادآوری پرداخت — ${escapeTelegramHtml(student.name)}</b>\n\nمبلغ معوق: <b>${faDigits(totalDue)} تومان</b>`
      ).catch(() => {})
    }

    await db.student.update({
      where: { id: student.id },
      data: { debtRemindedAt: now },
    }).catch(() => {})

    sent++
  }

  return sent
}

// ————————— ۸) خلاصهٔ پایان ترم —————————

export interface TermSummary {
  term: string
  totalStudents: number
  activeStudents: number
  newStudents: number
  churnedStudents: number
  totalSessions: number
  totalTeachingMinutes: number
  avgAttendance: number
  avgGrade: number | null
  totalRevenue: number
  totalDebt: number
  topStudents: { name: string; xp: number; attendanceRate: number }[]
  atRiskStudents: number
}

export async function getTermSummary(
  from: Date,
  to: Date
): Promise<TermSummary> {
  const students = await db.student.findMany({
    where: { archived: false },
    select: {
      id: true, name: true, xp: true, status: true, createdAt: true,
      sessions: { where: { date: { gte: from, lt: to } }, select: { status: true, durationMin: true } },
    },
  })

  const active = students.filter((s) => s.status === 'active').length
  const newStudents = students.filter((s) => s.createdAt >= from).length

  const sessions = students.flatMap((s) => s.sessions)
  const heldSessions = sessions.filter((s) => s.status === 'held' || s.status === 'makeup')
  const totalMinutes = heldSessions.reduce((a, s) => a + s.durationMin, 0)
  const avgAttendance = sessions.length > 0
    ? Math.round((heldSessions.length / sessions.length) * 100)
    : 0

  const grades = await db.gradeEntry.findMany({
    where: { at: { gte: from, lt: to } },
    select: { score: true, maxScore: true },
  })
  const gradeScores = grades.map((g) => (g.score / g.maxScore) * 20)
  const avgGrade = gradeScores.length > 0
    ? Math.round((gradeScores.reduce((a, b) => a + b, 0) / gradeScores.length) * 10) / 10
    : null

  const { financeOverview } = await import('@/lib/finance')
  const fin = await financeOverview(null).catch(() => null)

  // شاگردهای برتر
  const topStudents = students
    .map((s) => ({
      name: s.name,
      xp: s.xp || 0,
      attendanceRate: s.sessions.length > 0
        ? Math.round((s.sessions.filter((sess) => sess.status === 'held' || sess.status === 'makeup').length / s.sessions.length) * 100)
        : 0,
    }))
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 5)

  // شاگردهای در معرض ریزش
  const atRisk = students.filter((s) => {
    const held = s.sessions.filter((sess) => sess.status === 'held' || sess.status === 'makeup').length
    const canceled = s.sessions.filter((sess) => sess.status === 'canceled').length
    return canceled > held && s.sessions.length > 0
  }).length

  const jp = getJalaliParts(from)
  const termLabel = `${JALALI_MONTHS[jp.jm - 1] || ''} ${faDigits(jp.jy)}`

  return {
    term: termLabel,
    totalStudents: students.length,
    activeStudents: active,
    newStudents,
    churnedStudents: 0, // نیاز به ردیابی تغییر وضعیت
    totalSessions: heldSessions.length,
    totalTeachingMinutes: totalMinutes,
    avgAttendance,
    avgGrade,
    totalRevenue: fin?.monthIncome || 0,
    totalDebt: fin?.totalDebt || 0,
    topStudents,
    atRiskStudents: atRisk,
  }
}

/** فرمت خلاصهٔ ترم برای تلگرام */
export function formatTermSummaryHtml(ts: TermSummary): string {
  const hours = (min: number) => `${faDigits(Math.floor(min / 60))}س ${faDigits(min % 60)}د`
  return [
    `📊 <b>خلاصهٔ ترم — ${escapeTelegramHtml(ts.term)}</b>`,
    '',
    `👥 شاگردها: ${faDigits(ts.totalStudents)} کل، ${faDigits(ts.activeStudents)} فعال، ${faDigits(ts.newStudents)} جدید`,
    `📅 جلسات: ${faDigits(ts.totalSessions)} (${hours(ts.totalTeachingMinutes)})`,
    `📊 نرخ حضور: ${faDigits(ts.avgAttendance)}٪`,
    ts.avgGrade ? `⭐ میانگین نمره: ${faDigits(ts.avgGrade)}/۲۰` : '',
    `💰 درآمد: ${faDigits(ts.totalRevenue)} تومان | بدهی: ${faDigits(ts.totalDebt)} تومان`,
    `⚠️ در معرض ریزش: ${faDigits(ts.atRiskStudents)}`,
    '',
    '<b>شاگردهای برتر:</b>',
    ...ts.topStudents.map((s, i) => `  ${faDigits(i + 1)}. ${escapeTelegramHtml(s.name)} — ${faDigits(s.xp)} XP`),
  ].filter(Boolean).join('\n')
}

// ————————— ۹) گواهی پایان دوره —————————

export interface Certificate {
  studentName: string
  level: string
  courseName: string
  startDate: string
  endDate: string
  hoursCompleted: number
  finalGrade: number | null
  certificateId: string
}

export async function generateCertificate(
  studentId: string,
  courseName: string
): Promise<Certificate | null> {
  if (!studentId) return null
  if (!courseName || courseName.trim().length < 3) courseName = 'دوره زبان اسپانیایی'

  const student = await db.student.findUnique({
    where: { id: studentId },
    select: { id: true, name: true, level: true, createdAt: true },
  })
  if (!student) return null

  const sessions = await db.session.findMany({
    where: { studentId, status: { in: ['held', 'makeup'] } },
    select: { durationMin: true },
  })
  const totalMinutes = sessions.reduce((a, s) => a + s.durationMin, 0)

  const grades = await db.gradeEntry.findMany({
    where: { studentId },
    select: { score: true, maxScore: true },
  })
  const gradeScores = grades.map((g) => (g.score / g.maxScore) * 20)
  const finalGrade = gradeScores.length > 0
    ? Math.round((gradeScores.reduce((a, b) => a + b, 0) / gradeScores.length) * 10) / 10
    : null

  return {
    studentName: student.name,
    level: student.level || '—',
    courseName,
    startDate: formatJalali(student.createdAt),
    endDate: formatJalali(new Date()),
    hoursCompleted: Math.floor(totalMinutes / 60),
    finalGrade,
    certificateId: `CERT-${student.id.slice(0, 8).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`,
  }
}

/** فرمت گواهی برای تلگرام */
export function formatCertificateHtml(cert: Certificate): string {
  return [
    '🎓 <b>گواهی پایان دوره</b>',
    '',
    `این گواهی به افتخار تقدیم می‌شود به:`,
    `👤 <b>${escapeTelegramHtml(cert.studentName)}</b>`,
    '',
    `📖 دوره: ${escapeTelegramHtml(cert.courseName)}`,
    `📊 سطح: ${escapeTelegramHtml(cert.level)}`,
    `📅 مدت: ${escapeTelegramHtml(cert.startDate)} تا ${escapeTelegramHtml(cert.endDate)}`,
    `⏱ ساعات: ${faDigits(cert.hoursCompleted)} ساعت`,
    cert.finalGrade ? `⭐ نمره نهایی: ${faDigits(cert.finalGrade)}/۲۰` : '',
    '',
    `🆔 شناسه: <code>${escapeTelegramHtml(cert.certificateId)}</code>`,
  ].filter(Boolean).join('\n')
}
