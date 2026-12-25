import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import { sendTelegramHtml, escapeTelegramHtml, deliverPanel, answerCallback, sendChatAction } from '@/lib/telegram'
import { getAnalyticsDashboard, formatAnalyticsSummary } from '@/lib/analytics-dashboard'
import { predictDropout, formatDropoutSummary } from '@/lib/dropout-predictor'
import { getTeacherReport, formatTeacherReportSummary } from '@/lib/teacher-report'
import { getStudent360 } from '@/lib/student-360'
import { getAttendanceStats, arrivalStatusLabel } from '@/lib/attendance'
import { faDigits, formatJalali } from '@/lib/jalali'
import { tehranParts } from '@/lib/tz'
import { db } from '@/lib/db'

type Row = TgKeyboardButton[]
const B = (text: string, callbackData: string): TgKeyboardButton => ({ text, callbackData })

// ————————— داشبورد تحلیلی —————————

export async function screenBotDashboard(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const dashboard = await getAnalyticsDashboard()
    const html = formatAnalyticsSummary(dashboard)
    return {
      html,
      keyboard: [
        [B('📊 تحلیل کامل', 'mn:bdetail'), B('⚠️ گزارش ریزش', 'mn:bdrop')],
        [B('📋 گزارش استاد', 'mn:bteacher'), B('🗓 تقویم کلاس', 'mn:bcal')],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return {
      html: '⚠️ داشبورد الان قابل خواندن نیست.',
      keyboard: [[B('🏠 خانه', 'mn:thome')]],
    }
  }
}

// ————————— تحلیل تفصیلی —————————

export async function screenBotDashboardDetail(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const d = await getAnalyticsDashboard()
    const lines = [
      '📊 <b>تحلیل تفصیلی آموزشگاه</b>',
      '',
      '<b>روند ۶ ماه:</b>',
    ]
    for (const t of d.progressTrends) {
      lines.push(`  ${t.month}: نمره ${t.avgGrade ? faDigits(t.avgGrade) : '—'} | حضور ${faDigits(t.avgAttendance)}٪ | تحویل ${faDigits(t.submissions)}`)
    }
    lines.push('', '<b>عملکرد کلاس‌ها:</b>')
    for (const c of d.classPerformance.slice(0, 5)) {
      lines.push(`  ${c.level}: ${faDigits(c.studentCount)} شاگرد | حضور ${faDigits(c.avgAttendance)}٪ | تکمیل ${faDigits(c.avgCompletion)}٪`)
    }
    lines.push('', '<b>فعالیت ۸ هفته:</b>')
    for (const w of d.weeklyActivity.slice(-4)) {
      const d2 = new Date(w.weekStart)
      lines.push(`  هفته: ${faDigits(w.sessions)} کلاس | ${faDigits(w.submissions)} تحویل | ${faDigits(w.dailyTexts)} متن`)
    }
    return {
      html: lines.join('\n'),
      keyboard: [[B('🔙 داشبورد', 'mn:bdashboard'), B('🏠 خانه', 'mn:thome')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 داشبورد', 'mn:bdashboard')]] }
  }
}

// ————————— گزارش ریزش —————————

export async function screenBotDropout(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const result = await predictDropout()
    const html = formatDropoutSummary(result)
    const riskRows: Row[] = []
    for (const s of result.students.filter((s) => s.riskLevel === 'critical' || s.riskLevel === 'high').slice(0, 5)) {
      const icon = s.riskLevel === 'critical' ? '🔴' : '🟠'
      riskRows.push([B(`${icon} ${s.studentName} (${faDigits(s.riskScore)}٪)`, `mn:bstudent:${s.studentId}`)])
    }
    return {
      html,
      keyboard: [
        ...riskRows,
        [B('📊 همهٔ شاگردها', 'mn:bdropall')],
        [B('🔙 داشبورد', 'mn:bdashboard'), B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 داشبورد', 'mn:bdashboard')]] }
  }
}

// ————————— همهٔ شاگردها با ریسک —————————

export async function screenBotDropoutAll(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const result = await predictDropout()
    const lines = ['⚠️ <b>گزارش کامل ریزش</b>', '']
    for (const s of result.students.slice(0, 20)) {
      const icon = s.riskLevel === 'critical' ? '🔴' : s.riskLevel === 'high' ? '🟠' : s.riskLevel === 'medium' ? '🟡' : s.riskLevel === 'low' ? '🟢' : '✅'
      lines.push(`${icon} ${escapeTelegramHtml(s.studentName)} — ریسک: ${faDigits(s.riskScore)}٪`)
      if (s.factors.length > 0) {
        lines.push(`  ${s.factors[0].label}: ${s.factors[0].detail}`)
      }
    }
    const rows: Row[] = []
    for (const s of result.students.slice(0, 10)) {
      rows.push([B(`${s.studentName}`, `mn:bstudent:${s.studentId}`)])
    }
    return {
      html: lines.join('\n'),
      keyboard: [...rows, [B('🔙 داشبورد', 'mn:bdashboard')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 داشبورد', 'mn:bdashboard')]] }
  }
}

// ————————— پروندهٔ جامع شاگرد (Student 360 در ربات) —————————

export async function screenBotStudent360(u: TelegramUpdate, studentId: string): Promise<{ html: string; keyboard: Row[] }> {
  if (!studentId) return { html: 'شناسه نامعتبر.', keyboard: [[B('بازگشت', 'mn:bdashboard')]] }
  await sendChatAction(u.chatId, 'typing')
  try {
    const s360 = await getStudent360(studentId)
    if (!s360) return { html: 'شاگرد پیدا نشد.', keyboard: [[B('🔙 بازگشت', 'mn:bdashboard')]] }

    const lines = [
      `👤 <b>${escapeTelegramHtml(s360.profile.name)}</b>`,
      `  سطح: ${escapeTelegramHtml(s360.profile.level || '—')} | وضعیت: ${s360.profile.status}`,
      '',
      '<b>📊 حضور و غیاب:</b>',
      `  نرخ حضور: ${faDigits(s360.attendance.attendanceRate)}٪`,
      `  به‌موقع: ${faDigits(s360.attendance.onTime)} | تأخیر: ${faDigits(s360.attendance.late)} | غیبت: ${faDigits(s360.attendance.excusedAbsence + s360.attendance.unexcusedAbsence)}`,
      '',
      '<b>📋 تکالیف:</b>',
      `  کل: ${faDigits(s360.tasks.total)} | باز: ${faDigits(s360.tasks.pending)} | تحویل: ${faDigits(s360.tasks.submitted)} | بررسی: ${faDigits(s360.tasks.checked)}`,
      `  نرخ تحویل: ${faDigits(s360.tasks.submissionRate)}٪`,
      '',
      '<b>⭐ نمرات:</b>',
      s360.grades.average ? `  میانگین: ${faDigits(s360.grades.average)}/۲۰ (${faDigits(s360.grades.count)} نمره)` : '  نمره‌ای ثبت نشده',
      '',
      '<b>💰 مالی:</b>',
      s360.finance ? `  بدهی: ${faDigits(s360.finance.debt)} تومان` : '  بدون داده',
      '',
      '<b>📈 پیشرفت:</b>',
      `  XP: ${faDigits(s360.progress.xp)} | سطح: ${faDigits(s360.progress.level)} | زنجیره: ${faDigits(s360.progress.streakDays)} روز`,
      `  تمرین ماه: ${faDigits(s360.progress.monthPracticeMinutes)} دقیقه`,
      '',
      '<b>📝 متن روزانه:</b>',
      `  کل: ${faDigits(s360.dailyTexts.total)} | این هفته: ${faDigits(s360.dailyTexts.lastWeek)}`,
      s360.dailyTexts.avgScore ? `  میانگین نمره AI: ${faDigits(s360.dailyTexts.avgScore)}/۲۰` : '',
    ].filter(Boolean)

    return {
      html: lines.join('\n'),
      keyboard: [
        [B('📅 جلسات اخیر', `mn:bstudent_sessions:${studentId}`)],
        [B('📋 تکالیف', `mn:bstudent_tasks:${studentId}`)],
        [B('🔙 بازگشت', 'mn:bdashboard')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 بازگشت', 'mn:bdashboard')]] }
  }
}

// ————————— دور ۵۵ — زیرصفحه‌های ۳۶۰: جلسات و تکالیفِ شاگرد —————————
// این دو دکمه از همان ابتدا روی کارت ۳۶۰ بودند ولی هم روتر mn: آندرلاینِ
// صفحه را قبول نمی‌کرد و هم هندلری ساخته نشده بود — مردهٔ مطلق.

// دور ۷۱ — نمایشِ ساعت از دیوارِ تهران (رفتار-حافظ در TZ=تهران)
function hhmm(d: Date): string {
  const p = tehranParts(d)
  return `${faDigits(String(p.h).padStart(2, '0'))}:${faDigits(String(p.min).padStart(2, '0'))}`
}

const SESSION_STATUS_BOT: Record<string, string> = { held: '✅', canceled: '❌', makeup: '🔄' }

export async function screenBotStudentSessions(u: TelegramUpdate, studentId: string): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true } })
    if (!s) return { html: 'این شاگرد پیدا نشد.', keyboard: [[B('🔙 بازگشت', 'mn:bdashboard')]] }
    const sessions = await db.session.findMany({
      where: { studentId },
      orderBy: { date: 'desc' },
      take: 10,
      select: { id: true, date: true, durationMin: true, topics: true, status: true },
    })
    const lines = ['📅 <b>جلسات اخیر</b>', `👤 ${escapeTelegramHtml(s.name)}`, '']
    if (sessions.length === 0) lines.push('هنوز جلسه‌ای ثبت نشده است.')
    for (const x of sessions) {
      const st = SESSION_STATUS_BOT[x.status] || '•'
      const when = `${formatJalali(x.date)} ${hhmm(x.date)}`
      lines.push(
        `${st} ${faDigits(when)} — ${faDigits(x.durationMin)} دقیقه` + (x.topics ? `\n    ${escapeTelegramHtml(x.topics.slice(0, 60))}` : '')
      )
    }
    return {
      html: lines.join('\n'),
      keyboard: [
        [B('📋 تکالیف این شاگرد', `mn:bstudent_tasks:${studentId}`)],
        [B('👤 کارت ۳۶۰', `mn:bstudent:${studentId}`)],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 بازگشت', 'mn:bdashboard')]] }
  }
}

const TASK_STATUS_BOT: Record<string, string> = { pending: '🔵 باز', submitted: '🟣 تحویل‌شده', checked: '✅ بررسی‌شده' }

export async function screenBotStudentTasks(u: TelegramUpdate, studentId: string): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true } })
    if (!s) return { html: 'این شاگرد پیدا نشد.', keyboard: [[B('🔙 بازگشت', 'mn:bdashboard')]] }
    const tasks = await db.task.findMany({
      where: { studentId },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 12,
      select: { id: true, title: true, status: true, dueDate: true },
    })
    const lines = ['📋 <b>تکالیف</b>', `👤 ${escapeTelegramHtml(s.name)}`, '']
    if (tasks.length === 0) lines.push('هنوز تکلیفی ثبت نشده است.')
    for (const x of tasks) {
      const st = TASK_STATUS_BOT[x.status] || '•'
      const due = x.dueDate ? ` — مهلت: ${formatJalali(x.dueDate)}` : ''
      lines.push(`${st} ${escapeTelegramHtml(x.title.slice(0, 50))}${due}`)
    }
    return {
      html: lines.join('\n'),
      keyboard: [
        [B('📅 جلسات این شاگرد', `mn:bstudent_sessions:${studentId}`)],
        [B('👤 کارت ۳۶۰', `mn:bstudent:${studentId}`)],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 بازگشت', 'mn:bdashboard')]] }
  }
}

// ————————— گزارش استاد —————————

export async function screenBotTeacherReport(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const report = await getTeacherReport(null)
    const html = formatTeacherReportSummary(report)
    return {
      html,
      keyboard: [
        [B('⚠️ شاگردهای در معرض ریزش', 'mn:bdrop'), B('📊 داشبورد', 'mn:bdashboard')],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 داشبورد', 'mn:bdashboard')]] }
  }
}

// ————————— تقویم کلاس در ربات —————————

export async function screenBotCalendar(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { getWeekCalendar, formatWeekCalendarHtml } = await import('@/lib/class-calendar')
    const week = await getWeekCalendar(new Date())
    const html = formatWeekCalendarHtml(week)
    return {
      html,
      keyboard: [
        [B('📅 امروز', 'mn:bcalday'), B('📅 ماه', 'mn:bcalmonth')],
        [B('📋 تیک همهٔ امروز', 'mn:bcalmark'), B('📋 کپی هفته', 'mn:bcalcopy')],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🏠 خانه', 'mn:thome')]] }
  }
}

// ————————— تقویم امروز —————————

export async function screenBotCalendarDay(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { getDayCalendar, formatDayCalendarHtml } = await import('@/lib/class-calendar')
    const day = await getDayCalendar(new Date())
    const html = formatDayCalendarHtml(day)
    const rows: Row[] = []
    for (const s of day.sessions.slice(0, 8)) {
      const icon = s.status === 'held' ? '✅' : s.status === 'canceled' ? '❌' : '🔄'
      rows.push([B(`${icon} ${s.time} ${s.studentName}`, `mn:bsess:${s.id}`)])
    }
    return {
      html,
      keyboard: [...rows, [B('🔙 تقویم', 'mn:bcal'), B('🏠 خانه', 'mn:thome')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
  }
}

// ————————— تقویم ماهانه —————————

/**
 * فاز ۲ (دور ۵۷) — صفحهٔ «📅 ماه» تقویم.
 * دکمهٔ mn:bcalmonth از قبل در صفحهٔ تقویم فرستاده می‌شد ولی هندلری در زنجیرهٔ
 * روتر bot-menu نداشت — هر ضربه «صفحه پیدا نشد» می‌گرفت. این صفحه با
 * getMonthCalendar ساخته می‌شود و برای جا شدن در سقف پیام تلگرام (۴۰۹۶)
 * هر روزِ دارای جلسه فقط یک خط فشرده می‌گیرد.
 */
export async function screenBotCalendarMonth(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { getMonthCalendar } = await import('@/lib/class-calendar')
    const m = await getMonthCalendar(new Date())
    const lines: string[] = [
      `📅 <b>تقویم ماه — ${m.jalaliMonth} ${faDigits(m.jalaliYear)}</b>`,
      `جمع: <b>${faDigits(m.totalSessions)} کلاس</b> — ✅ ${faDigits(m.totalHeld)} | ❌ ${faDigits(m.totalCanceled)} | 👥 ${faDigits(m.uniqueStudents)} شاگرد`,
      '',
    ]
    let shownDays = 0
    for (const week of m.weeks) {
      for (const day of week.days) {
        if (day.sessions.length === 0) continue
        shownDays++
        // سقف: ۳۱ روزِ ماه + جمع‌ها — پنج روز آخر اگر فضا تنگ شد فقط شمارش می‌شوند
        if (shownDays > 34) {
          lines.push('…', '<i>روزهای بیشتر در پنل تقویم سایت قابل مشاهده است.</i>')
          break
        }
        const icons: string[] = []
        if (day.stats.held > 0) icons.push(`✅ ${faDigits(day.stats.held)}`)
        if (day.stats.canceled > 0) icons.push(`❌ ${faDigits(day.stats.canceled)}`)
        if (day.stats.makeup > 0) icons.push(`🔄 ${faDigits(day.stats.makeup)}`)
        const names = day.sessions
          .slice(0, 4)
          .map((s) => `${s.time} ${s.studentName}`)
          .join(' · ')
        lines.push(`<b>${day.jalaliDate}</b> — ${faDigits(day.sessions.length)} کلاس${icons.length ? ` (${icons.join(' ')})` : ''}${names ? `\n  ${names}` : ''}`)
      }
    }
    if (shownDays === 0) lines.push('کلاسی در این ماه نیست 🌴')
    return {
      html: lines.join('\n'),
      keyboard: [
        [B('📅 امروز', 'mn:bcalday'), B('📅 هفته', 'mn:bcal')],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
  }
}

// ————————— تیک همهٔ امروز —————————

export async function handleBotMarkDayHeld(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { markDayAsHeld } = await import('@/lib/class-calendar')
    const result = await markDayAsHeld(new Date())
    return {
      html: `✅ <b>${faDigits(result.updated)} جلسه</b> به‌عنوان برگزار علامت‌گذاری شد.${result.failed > 0 ? `\n⚠️ ${faDigits(result.failed)} ناموفق.` : ''}`,
      keyboard: [[B('📅 امروز', 'mn:bcalday'), B('🏠 خانه', 'mn:thome')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
  }
}

// ————————— کپی هفته —————————

export async function handleBotCopyWeek(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { copyWeekSchedule } = await import('@/lib/class-calendar')
    const result = await copyWeekSchedule()
    return {
      html: `📋 <b>کپی هفته انجام شد.</b>\n${faDigits(result.created)} جلسه برای هفتهٔ بعد کپی شد.${result.errors.length > 0 ? `\n⚠️ ${faDigits(result.errors.length)} خطا.` : ''}`,
      keyboard: [[B('🔙 تقویم', 'mn:bcal'), B('🏠 خانه', 'mn:thome')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
  }
}

// ————————— تغییر وضعیت جلسه —————————

export async function handleBotSessionToggle(u: TelegramUpdate, sessionId: string): Promise<{ html: string; keyboard: Row[] }> {
  if (!sessionId) return { html: 'شناسه نامعتبر.', keyboard: [[B('بازگشت', 'mn:bcal')]] }
  try {
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: { student: { select: { name: true } } },
    })
    if (!session) return { html: 'جلسه پیدا نشد.', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }

    const current = session.status
    // دور ۷۱ — نمایشِ ساعت از دیوارِ تهران (رفتار-حافظ در TZ=تهران؛ ساعتِ بدونِ پدینگ مثل قبل)
    const sp = tehranParts(session.date)
    return {
      html: `📅 <b>${escapeTelegramHtml(session.student.name)}</b>\n⏰ ${faDigits(sp.h)}:${faDigits(String(sp.min).padStart(2, '0'))} | ${faDigits(session.durationMin)} دقیقه\nوضعیت فعلی: ${current === 'held' ? '✅ برگزار' : current === 'canceled' ? '❌ لغو' : '🔄 جبرانی'}\n\nوضعیت جدید را انتخاب کن:`,
      keyboard: [
        [B('✅ برگزار', `mn:bsessset:${sessionId}:held`), B('❌ لغو', `mn:bsessset:${sessionId}:canceled`)],
        [B('🔄 جبرانی', `mn:bsessset:${sessionId}:makeup`)],
        [B('🔙 تقویم', 'mn:bcal')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
  }
}

export async function handleBotSessionSet(u: TelegramUpdate, sessionId: string, status: string): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { setSessionStatus } = await import('@/lib/class-calendar')
    const result = await setSessionStatus(sessionId, status as 'held' | 'canceled' | 'makeup')
    if (!result.ok) return { html: `❌ ${result.error}`, keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
    const label = status === 'held' ? '✅ برگزار' : status === 'canceled' ? '❌ لغو' : '🔄 جبرانی'
    return {
      html: `وضعیت جلسه تغییر کرد: ${label}`,
      keyboard: [[B('📅 امروز', 'mn:bcalday'), B('🔙 تقویم', 'mn:bcal')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 تقویم', 'mn:bcal')]] }
  }
}

// ————————— یادآورها در ربات —————————

export async function screenBotReminders(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { getAdvancedSettings } = await import('@/lib/advanced-reminders')
    const s = await getAdvancedSettings()
    const lines = [
      '⏰ <b>یادآور هوشمند</b>',
      '',
      `🚨 Escalation: ${s.escalationEnabled ? '✅' : '❌'}`,
      `🔍 No-Show (${faDigits(s.noShowDetectionMin)}د): ${s.noShowNotifyTeacher ? '✅' : '❌'}`,
      `🔄 Auto-Makeup: ${s.autoMakeupEnabled ? '✅' : '❌'}`,
      `🔥 Streak Protection: ${s.streakProtectionEnabled ? '✅' : '❌'}`,
      `🌙 DND: ${faDigits(s.dndStartHour)}-${faDigits(s.dndEndHour)}`,
      `👨‍👩‍👧 اطلاع والد: بعد از ${faDigits(s.parentNotifyAfterAbsences)} غیبت`,
      `📋 چک‌لیست پیش از کلاس: ${s.preClassChecklistEnabled ? '✅' : '❌'}`,
      `✅ پیگیری پس از کلاس: ${s.postClassFollowUpEnabled ? '✅' : '❌'}`,
      `👋 بازگشت (${faDigits(s.reEngagementDays)} روز): ${s.reEngagementEnabled ? '✅' : '❌'}`,
    ]
    return {
      html: lines.join('\n'),
      keyboard: [
        [B('⚡ اجرای الان', 'mn:brun'), B('📊 آمار', 'mn:brstats')],
        [B('⚙️ تنظیمات', 'mn:brsettings')],
        [B('🏠 خانه', 'mn:thome')],
      ],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🏠 خانه', 'mn:thome')]] }
  }
}

export async function handleBotRunReminders(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { runAdvancedReminders } = await import('@/lib/advanced-reminders')
    await runAdvancedReminders()
    return {
      html: '✅ همهٔ یادآورها اجرا شدند.',
      keyboard: [[B('🔙 یادآور', 'mn:breminders'), B('🏠 خانه', 'mn:thome')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 یادآور', 'mn:breminders')]] }
  }
}

export async function screenBotReminderStats(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const { getReminderAnalytics } = await import('@/lib/advanced-reminders')
    const a = await getReminderAnalytics()
    return {
      html: [
        '📊 <b>آمار یادآورها (۳۰ روز)</b>',
        '',
        `📤 یادآورهای ارسالی: ${faDigits(a.totalRemindersSent)}`,
        `✅ نرخ تایید: ${faDigits(a.confirmationRate)}٪`,
        `❌ نرخ عدم حضور: ${faDigits(a.noShowRate)}٪`,
        a.avgResponseTimeMin !== null ? `⏱ میانگین زمان پاسخ: ${faDigits(a.avgResponseTimeMin)} دقیقه` : '',
      ].filter(Boolean).join('\n'),
      keyboard: [[B('🔙 یادآور', 'mn:breminders')]],
    }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('🔙 یادآور', 'mn:breminders')]] }
  }
}

// ————————— دور ۵۵ — صفحهٔ تنظیمات یادآور (برای اولین بار واقعاً کار می‌کند) —————————
// دکمهٔ «⚙️ تنظیمات» (mn:brsettings) از قبل فرستاده می‌شد ولی هندلری نداشت.
// تاگل‌ها با mn:brt:<key> کار می‌کنند (روتر دور ۵۵ هر دو را قبول می‌کند).

const BOT_REMINDER_TOGGLES: { key: string; label: string }[] = [
  { key: 'tg', label: 'ارسال تلگرام' },
  { key: 'email', label: 'ارسال ایمیل' },
  { key: 'confirm', label: 'درخواست تایید جلسه' },
  { key: 'brief', label: 'بروفینگ صبح' },
  { key: 'cancelReason', label: 'دلیلِ لغو' },
  { key: 'reschedule', label: 'زمان جایگزین' },
]

export async function screenBotReminderSettings(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  await sendChatAction(u.chatId, 'typing')
  try {
    const { getReminderSettings } = await import('@/lib/smart-reminders')
    const s = await getReminderSettings()
    const valueOf = (key: string): boolean => {
      switch (key) {
        case 'tg': return s.sendTelegram
        case 'email': return s.sendEmail
        case 'confirm': return s.requestConfirmation
        case 'brief': return s.morningBriefEnabled
        case 'cancelReason': return s.askCancelReason
        case 'reschedule': return s.askReschedule
        default: return false
      }
    }
    const lines = [
      '⚙️ <b>تنظیمات یادآور هوشمند</b>',
      '',
      `ساعت بروفینگ: ${faDigits(s.morningBriefHour)} | پیگیری پس از کلاس: ${faDigits(s.postSessionDelayMin)} دقیقه بعد`,
      `یادآور پیش از جلسه: ${s.preSessionHours.map((h) => faDigits(h) + ' ساعت').join(' · ')} (پیش از کلاس)`,
      `یادآور تکالیف: ${s.taskReminderHours.map((h) => faDigits(h) + ' ساعت').join(' · ')} (پیش از مهلت)`,
      '',
      'روشن/خاموش کنی:',
    ]
    const rows: Row[] = BOT_REMINDER_TOGGLES.map((t) => [B(`${valueOf(t.key) ? '✅' : '❌'} ${t.label}`, `mn:brt:${t.key}`)])
    rows.push([B('⏰ یادآورها', 'mn:breminders'), B('🏠 خانه', 'mn:thome')])
    return { html: lines.join('\n'), keyboard: rows }
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('⏰ یادآور', 'mn:breminders')]] }
  }
}

export async function handleBotReminderToggle(u: TelegramUpdate, key: string): Promise<{ html: string; keyboard: Row[] }> {
  try {
    const { getReminderSettings, setReminderSettings } = await import('@/lib/smart-reminders')
    const s = await getReminderSettings()
    const flips: Record<string, Partial<Awaited<ReturnType<typeof getReminderSettings>>>> = {
      tg: { sendTelegram: !s.sendTelegram },
      email: { sendEmail: !s.sendEmail },
      confirm: { requestConfirmation: !s.requestConfirmation },
      brief: { morningBriefEnabled: !s.morningBriefEnabled },
      cancelReason: { askCancelReason: !s.askCancelReason },
      reschedule: { askReschedule: !s.askReschedule },
    }
    const patch = flips[key]
    if (!patch) return { html: 'کلید ناشناس.', keyboard: [[B('⚙️ تنظیمات', 'mn:brsettings')]] }
    const fresh = await setReminderSettings(patch)
    const nowOn =
      key === 'tg' ? fresh.sendTelegram
        : key === 'email' ? fresh.sendEmail
        : key === 'confirm' ? fresh.requestConfirmation
        : key === 'brief' ? fresh.morningBriefEnabled
        : key === 'cancelReason' ? fresh.askCancelReason
        : fresh.askReschedule
    void answerCallback(u, nowOn ? 'روشن شد ✅' : 'خاموش شد ⚪')
    // بازرندر همان صفحه تا وضعیت تازه دیده شود
    return screenBotReminderSettings(u)
  } catch {
    return { html: '⚠️ خطا', keyboard: [[B('⚙️ تنظیمات', 'mn:brsettings')]] }
  }
}

