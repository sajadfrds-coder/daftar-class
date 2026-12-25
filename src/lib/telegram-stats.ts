/**
 * ————————————————————————————————————————————————
 *  telegram-stats — دامنهٔ آمار و گزارش (دور ۶۰ / فاز ۴)
 * ————————————————————————————————————————————————
 *
 *  تقویم ماهانه (cal:) · گزارش حضور (asistencia) · حالت سکوت
 *  (silencio) · نکته‌های شخصی (nota/notas) · پیشرفت/CEFR/درصدile
 *  (progreso) · نمودار تمرین (grafica) · خروجی اکسل + رمز (export).
 *
 *  رفتار ۱:۱ با telegram.ts پیش از برش — فقط جابه‌جایی، بدون تغییر منطق.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import {
  JALALI_MONTHS,
  faDigits,
  formatJalali,
  formatJalaliWithWeekday,
  getJalaliParts,
  getWeekdayName,
  jalaliToDate,
} from '@/lib/jalali'
import { tehranDayKey, tehranMidnight } from './tz'
import { getBotPinHash, logBotEvent, verifyBotPin } from './bot-stats'
import {
  TelegramUpdate,
  TgKeyboardButton,
  answerCallback,
  backRow,
  deliverPanel,
  editTelegramMessage,
  escapeTelegramHtml,
  getTelegram,
  mainKeyboard,
  sendTelegramFile,
  sendTelegramHtml,
} from './telegram-core'
import { hhmm, setConversation, whoIsChat } from './telegram-shared'


// ——— تقویم ماهانه (۲۵) ———

export function jalaliMonthRange(offsetMonths: number): { start: Date; end: Date; label: string } {
  const now = new Date()
  const p = getJalaliParts(now)
  let jy = p.jy
  let jm = p.jm + offsetMonths
  while (jm > 12) { jm -= 12; jy += 1 }
  while (jm < 1) { jm += 12; jy -= 1 }
  const start = jalaliToDate(jy, jm, 1)
  const end = jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1)
  return { start, end, label: `${JALALI_MONTHS[jm - 1]} ${faDigits(jy)}` }
}

export async function handleCalCommand(u: TelegramUpdate, offset: number): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await sendTelegramHtml(u.chatId, 'تقویم برای شاگردها و والدین کلاس است 🙏', { keyboard: mainKeyboard() })
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  const range = jalaliMonthRange(offset)
  const lines: string[] = [`<b>📅 کلاس‌های ${range.label}</b>`]
  for (const kid of kids) {
    const sessions = await db.session.findMany({
      where: { studentId: kid.id, date: { gte: range.start, lt: range.end } },
      orderBy: { date: 'asc' },
    })
    if (kids.length > 1) lines.push('', `<b>${escapeTelegramHtml(kid.name)}:</b>`)
    if (sessions.length === 0) {
      lines.push('کلاسی در این ماه ثبت نشده')
      continue
    }
    for (const s of sessions) {
      const status = s.status === 'canceled' ? ' ~~لغو~~' : s.status === 'makeup' ? ' (جبرانی)' : ''
      lines.push(`• ${escapeTelegramHtml(formatJalaliWithWeekday(s.date))} — ${hhmm(s.date)} (${faDigits(s.durationMin)} دقیقه)${status}`)
    }
  }
  const nav: TgKeyboardButton[] = [
    { text: '‹ ماه قبل', callbackData: `cal:${offset - 1}` },
    { text: 'ماه بعد ›', callbackData: `cal:${offset + 1}` },
  ]
  // نسخهٔ ۲۸: ناوبری ماه‌ها در همان پیام ویرایش می‌شود تا تقویم‌ها روی هم انباشته نشوند
  const calKb: TgKeyboardButton[][] = [
    nav,
    [{ text: '🔙 بازگشت', callbackData: 'mn:clase' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
  ]
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, lines.join('\n'), { keyboard: calKb })) return
  }
  await sendTelegramHtml(u.chatId, lines.join('\n'), { keyboard: calKb })
}

// ——— گزارش حضور (۳۳) ———

export async function handleAsistenciaCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await sendTelegramHtml(u.chatId, 'این دستور برای شاگردها و والدین کلاس است 🙏', { keyboard: mainKeyboard() })
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  const from = new Date(Date.now() - 90 * 24 * 3600_000)
  const lines: string[] = ['<b>📋 حضور ۳ ماه اخیر</b>']
  for (const kid of kids) {
    const sessions = await db.session.findMany({
      where: { studentId: kid.id, date: { gte: from } },
      orderBy: { date: 'desc' },
    })
    if (kids.length > 1) lines.push('', `<b>${escapeTelegramHtml(kid.name)}:</b>`)
    const held = sessions.filter((s) => s.status === 'held').length
    const makeup = sessions.filter((s) => s.status === 'makeup').length
    const canceled = sessions.filter((s) => s.status === 'canceled').length
    lines.push(`برگزار: ${faDigits(held)} — جبرانی: ${faDigits(makeup)} — لغو/غایب: ${faDigits(canceled)}`)
    const recent = sessions.filter((s) => s.status !== 'canceled').slice(0, 4)
    if (recent.length > 0) {
      lines.push(...recent.map((s) => `• ${escapeTelegramHtml(formatJalali(s.date))} — ${faDigits(s.durationMin)} دقیقه`))
    }
  }
  await deliverPanel(u, lines.join('\n'), backRow('me'))
}

// ——— حالت سکوت (۵۷) ———

export async function handleSilencioCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'حالت سکوت برای شاگردهاست 🙏')
    return
  }
  const argRaw = u.text.replace(/^\/\S+\s*/, '').replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
  const hours = parseInt(argRaw.replace(/[^0-9]/g, ''), 10)
  const student = await db.student.findUnique({ where: { id: who.id } })
  const active = student?.silencioUntil && student.silencioUntil.getTime() > Date.now()
  if (!isNaN(hours) && hours === 0) {
    await db.student.update({ where: { id: who.id }, data: { silencioUntil: null } })
    await deliverPanel(u, 'اعلان‌ها دوباره روشن شد ✅', backRow('settings'))
    return
  }
  if (!isNaN(hours) && hours > 0 && hours <= 72) {
    const until = new Date(Date.now() + hours * 3600_000)
    await db.student.update({ where: { id: who.id }, data: { silencioUntil: until } })
    await deliverPanel(
      u,
      `🔕 تا <b>${escapeTelegramHtml(formatJalaliWithWeekday(until))} ساعت ${hhmm(until)}</b> اعلان‌های غیرضروری نمی‌آید.\nیادآوری کلاس و مهلت تکلیف همیشه می‌آید.\nبرای برگشتن: دکمهٔ 🔔 «روشن‌کردن اعلان‌ها»`,
      backRow('settings')
    )
    return
  }
  await deliverPanel(
    u,
    [
      '🔕 <b>حالت سکوت</b>',
      active ? `الان روشن است (تا ${escapeTelegramHtml(formatJalaliWithWeekday(student!.silencioUntil!))} ساعت ${hhmm(student!.silencioUntil!)})` : 'الان خاموش است',
      '',
      'با دکمه‌های زیر روشنش کن:',
      '(یادآوری کلاس و مهلتِ تکلیف حتی در حالت سکوت می‌آید)',
    ].join('\n'),
    [
      [{ text: '🔕 ۸ ساعت سکوت', callbackData: 'silencio:8' }, { text: '🔕 ۲۴ ساعت سکوت', callbackData: 'silencio:24' }],
      [{ text: '🔔 روشن‌کردن اعلان‌ها', callbackData: 'silencio:0' }],
      ...backRow('settings'),
    ]
  )
}

// ——— نکته‌های شخصی (۸۳) ———

export async function handleNotaCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'دفترچهٔ نکات برای شاگردهاست 🙏')
    return
  }
  const text = u.text.replace(/^\/\S+\s*/, '').trim()
  if (!text) {
    setConversation(u.chatId, 'student_note', '')
    await deliverPanel(u, '📝 نکته‌ات را همین‌جا بنویس — در دفترچهٔ‌ات ذخیره می‌شود.\nمثال: «گرامر فعل estar با مکان می‌آید»')
    return
  }
  await db.studentNote.create({ data: { studentId: who.id, text: text.slice(0, 500) } })
  await deliverPanel(u, '📝 ثبت شد ✅ همهٔ نکته‌هایت را از «🗒 یادداشت‌ها» می‌بینی.', backRow('me'))
}

/** متن نکتهٔ شاگرد (فاز پنل‌ها: دکمهٔ «➕ نکتهٔ تازه» در صفحهٔ یادداشت‌ها) */
export async function handleStudentNoteText(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') return
  const text = u.text.trim()
  if (!text) {
    setConversation(u.chatId, 'student_note', '')
    await deliverPanel(u, 'نکته‌ات را بنویس ✍️')
    return
  }
  await db.studentNote.create({ data: { studentId: who.id, text: text.slice(0, 500) } })
  await deliverPanel(u, '📝 ثبت شد ✅ همهٔ نکته‌هایت را از «🗒 یادداشت‌ها» می‌بینی.', backRow('me'))
}

export async function handleNotasCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'دفترچهٔ نکات برای شاگردهاست 🙏')
    return
  }
  if (/پاک|حذف|clear/i.test(u.text)) {
    await db.studentNote.deleteMany({ where: { studentId: who.id } })
    await deliverPanel(u, 'همهٔ نکته‌هایت پاک شد 🧹', backRow('me'))
    return
  }
  const notes = await db.studentNote.findMany({
    where: { studentId: who.id },
    orderBy: { createdAt: 'desc' },
    take: 10,
  })
  if (notes.length === 0) {
    await deliverPanel(u, 'هنوز نکته‌ای نگه نداشتی 📝\nبا «➕ نکتهٔ تازه» اولین‌ات را بنویس.', [
      [{ text: '➕ نکتهٔ تازه', callbackData: 'notanew' }],
      ...backRow('me'),
    ])
    return
  }
  const lines = notes.map((n, i) => `${faDigits(i + 1)}. ${escapeTelegramHtml(n.text)} <i>(${escapeTelegramHtml(formatJalali(n.createdAt))})</i>`)
  await deliverPanel(u, `<b>📝 نکته‌های من</b>\n\n${lines.join('\n')}`, [
    [{ text: '➕ نکتهٔ تازه', callbackData: 'notanew' }, { text: '🧹 پاک‌کردن همه', callbackData: 'notaswipe' }],
    ...backRow('me'),
  ])
}

// ——— پیشرفت (۳۴) + نمودار (۳۵) + مقایسهٔ کلاس (۳۶) + CEFR (۳۹) + آمار تحویل (۱۹) ———

/** دقیقه‌های تمرینِ ثبت‌شدهٔ ماه شمسی جاری */
async function practiceMinutesThisMonth(studentId: string): Promise<number> {
  const { persianMonthStart } = await import('./jalali')
  const from = persianMonthStart(new Date())
  const tasks = await db.task.findMany({
    where: { studentId, timeReportedAt: { gte: from } },
    select: { timeSpentMin: true },
  })
  return tasks.reduce((a, t) => a + (t.timeSpentMin || 0), 0)
}

/** درصدی از کلاس که این شاگرد این ماه بالاترش تمرین کرده (۳۶) — null = کلاس خیلی کوچک است */
async function classPercentile(studentId: string): Promise<number | null> {
  const { persianMonthStart } = await import('./jalali')
  const from = persianMonthStart(new Date())
  const students = await db.student.findMany({
    where: { archived: false, status: 'active' },
    select: { id: true, tasks: { where: { timeReportedAt: { gte: from } }, select: { timeSpentMin: true } } },
  })
  if (students.length < 3) return null
  const minutes = new Map<string, number>()
  for (const s of students) minutes.set(s.id, s.tasks.reduce((a, t) => a + (t.timeSpentMin || 0), 0))
  const mine = minutes.get(studentId) || 0
  const below = [...minutes.values()].filter((v) => v < mine).length
  return Math.round((below / students.length) * 100)
}

/** تخمین سطح CEFR (۳۹) — A1 تا B2 بر اساس کیفیت/تحویل/به‌وقت‌بودن/زنجیره */
async function estimateCefr(studentId: string): Promise<{ label: string; score: number } | null> {
  const from = new Date(Date.now() - 180 * 24 * 3600_000)
  const tasks = await db.task.findMany({
    where: { studentId, createdAt: { gte: from } },
    include: { submission: { select: { submittedAt: true, quality: true } } },
  })
  if (tasks.length < 4) return null
  const submitted = tasks.filter((t) => t.submission)
  if (submitted.length < 2) return null
  const completion = submitted.length / tasks.length
  const qualities = submitted.map((t) => t.submission!.quality).filter((q): q is number => typeof q === 'number')
  const avgQ = qualities.length ? qualities.reduce((a, b) => a + b, 0) / qualities.length / 5 : 0.5
  const withDue = submitted.filter((t) => t.dueDate)
  const onTime = withDue.length
    ? withDue.filter((t) => t.submission!.submittedAt.getTime() <= t.dueDate!.getTime()).length / withDue.length
    : 0.5
  const { computeStreak } = await import('./gamify')
  const streak = computeStreak(
    tasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
    }))
  )
  const streakFactor = Math.min(streak, 14) / 14
  const score = 0.4 * avgQ + 0.3 * completion + 0.2 * onTime + 0.1 * streakFactor
  const label = score >= 0.75 ? 'B2' : score >= 0.55 ? 'B1' : score >= 0.4 ? 'A2' : score >= 0.25 ? 'A1+' : 'A1'
  return { label, score: Math.round(score * 100) }
}

export async function handleProgresoCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    await deliverPanel(u, 'گزارش پیشرفت برای شاگردها و والدین کلاس است 🙏')
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  for (const kid of kids) {
    const student = await db.student.findUnique({ where: { id: kid.id } })
    if (!student) continue
    const [minutes, percentile, cefr] = await Promise.all([
      practiceMinutesThisMonth(kid.id),
      classPercentile(kid.id),
      estimateCefr(kid.id),
    ])
    // آمار تحویل به‌موقع (۱۹) — ۶ ماه اخیر
    const from = new Date(Date.now() - 180 * 24 * 3600_000)
    const tasks = await db.task.findMany({
      where: { studentId: kid.id, createdAt: { gte: from } },
      include: { submission: { select: { submittedAt: true, quality: true } } },
    })
    const submitted = tasks.filter((t) => t.submission)
    const withDue = submitted.filter((t) => t.dueDate)
    const onTime = withDue.filter((t) => t.submission!.submittedAt.getTime() <= t.dueDate!.getTime())
    const onTimePct = withDue.length > 0 ? Math.round((onTime.length / withDue.length) * 100) : null
    const qualities = submitted.map((t) => t.submission!.quality).filter((q): q is number => typeof q === 'number')
    const avgQ = qualities.length ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10 : null

    const { computeGamify } = await import('./gamify')
    const stats = computeGamify(
      tasks.map((t) => ({
        status: t.status,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
      }))
    )
    const level = Math.floor((student.xp || 0) / 100) + 1
    const toNext = 100 - ((student.xp || 0) % 100)

    const lines = [
      `<b>📊 پیشرفتِ ${escapeTelegramHtml(kid.name)}</b>`,
      '',
      `🏅 امتیاز (XP): <b>${faDigits(student.xp || 0)}</b> — سطح ${faDigits(level)} (تا سطح بعد: ${faDigits(toNext)} امتیاز)`,
      `🔥 زنجیرهٔ روزهای تحویل: <b>${faDigits(stats.streakDays)} روز</b>`,
      `⏱ تمرین این ماه: <b>${faDigits(minutes)} دقیقه</b>${student.monthlyGoalMinutes ? ` (هدف ماهانه: ${faDigits(student.monthlyGoalMinutes)} دقیقه — ${faDigits(Math.min(100, Math.round((minutes / student.monthlyGoalMinutes) * 100)))}٪)` : ''}`,
    ]
    if (onTimePct !== null) lines.push(`✅ تحویل به‌موقع: <b>${faDigits(onTimePct)}٪</b> (${faDigits(onTime.length)} از ${faDigits(withDue.length)})`)
    if (avgQ !== null) lines.push(`⭐ میانگین نمره: <b>${faDigits(avgQ)}/۵</b>`)
    if (student.recordPracticeMin) lines.push(`🏆 رکورد تمرین: <b>${faDigits(student.recordPracticeMin)} دقیقه</b>`)
    if (stats.badges.some((b) => b.earned)) {
      lines.push(`🎖 نشان‌ها: ${stats.badges.filter((b) => b.earned).map((b) => `${b.icon} ${b.label}`).join('، ')}`)
    }
    if (percentile !== null) lines.push(`📈 این ماه بالاتر از <b>${faDigits(percentile)}٪</b> کلاس تمرین کرده‌ای`)
    if (cefr) lines.push(`🎯 سطح تخمینی: <b>${cefr.label}</b> (امتیاز ${faDigits(cefr.score)}/۱۰۰)`)
    lines.push('', 'نمودارش را از 📊 «نمودار تمرین من» ببین.')
    await deliverPanel(u, lines.join('\n'), [
      [{ text: '📊 نمودار تمرین من', callbackData: 'grafica' }, { text: '🗓 تقویم', callbackData: 'cal:0' }],
      ...backRow('me'),
    ])
  }
}

// ——— نمودار (۳۵) ———

/** آمار روزانهٔ تمرین و تحویل برای N روز اخیر */
async function studentDayStats(studentId: string, days: number): Promise<{ label: string; minutes: number; submissions: number }[]> {
  const from = tehranMidnight(new Date(Date.now() - days * 24 * 3600_000))
  const [tasks, submissions] = await Promise.all([
    db.task.findMany({
      where: { studentId, timeReportedAt: { gte: from } },
      select: { timeSpentMin: true, timeReportedAt: true },
    }),
    db.submission.findMany({
      where: { task: { studentId }, submittedAt: { gte: from } },
      select: { submittedAt: true },
    }),
  ])
  const byDay = new Map<string, { minutes: number; submissions: number }>()
  const key = (d: Date) => tehranDayKey(d)
  for (const t of tasks) {
    if (!t.timeReportedAt) continue
    const k = key(t.timeReportedAt)
    const cur = byDay.get(k) || { minutes: 0, submissions: 0 }
    cur.minutes += t.timeSpentMin || 0
    byDay.set(k, cur)
  }
  for (const s of submissions) {
    const k = key(s.submittedAt)
    const cur = byDay.get(k) || { minutes: 0, submissions: 0 }
    cur.submissions += 1
    byDay.set(k, cur)
  }
  const out: { label: string; minutes: number; submissions: number }[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = tehranMidnight(new Date(Date.now() - i * 24 * 3600_000))
    const stat = byDay.get(key(d)) || { minutes: 0, submissions: 0 }
    const wd = getWeekdayName(d).slice(0, 3)
    const p = getJalaliParts(d)
    out.push({ label: `${wd} ${faDigits(p.jd)}`, minutes: stat.minutes, submissions: stat.submissions })
  }
  return out
}

export async function handleGraficaCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await sendTelegramHtml(u.chatId, 'نمودار تمرین برای شاگردهاست 🙏', { keyboard: mainKeyboard() })
    return
  }
  const ok = await sendChartToChat(u.chatId, who.id, who.name, 14)
  // نسخهٔ ۲۸: کارت متنی در همان پیامِ دکمه ویرایش می‌شود — عکسِ نمودار پیام تازهٔ خودش را دارد
  // (عکس با ویرایشِ متن قابل بازنویسی نیست) و پیامِ متنیِ تکراری ساخته نمی‌شود.
  const gHtml = ok ? '📊 برای ادامه، دکمه‌ها آماده‌اند:' : 'نمودار الان رسم نشد 🙏 کمی بعد دوباره بزن.'
  const gKb: TgKeyboardButton[][] = [
    [{ text: '🔄 دوباره رسم', callbackData: 'grafica' }, { text: '✅ حضور جلسات', callbackData: 'asistencia' }],
    ...backRow('me'),
  ]
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, gHtml, { keyboard: gKb })) return
  }
  await sendTelegramHtml(u.chatId, gHtml, { keyboard: gKb })
}

/** رسم و ارسال نمودار تمرین به یک گفتگو (۳۵) */
export async function sendChartToChat(chatId: string, studentId: string, studentName: string, days: number): Promise<boolean> {
  const stats = await studentDayStats(studentId, days)
  const total = stats.reduce((a, s) => a + s.minutes, 0)
  const { renderPracticeChart } = await import('./bot-chart')
  const png = await renderPracticeChart(
    stats,
    `نمودار تمرین ${studentName}`,
    `${faDigits(days)} روز اخیر — جمع: ${faDigits(total)} دقیقه`
  )
  if (png) {
    const r = await sendTelegramFile(chatId, png, 'practice-chart.png', 'image/png', {
      caption: `📊 <b>تمرین ${escapeTelegramHtml(studentName)}</b> — ${faDigits(days)} روز اخیر\nجمع: <b>${faDigits(total)} دقیقه</b>`,
    })
    if (r.ok) return true
  }
  // جایگزین متنی اگر رسم ممکن نشد
  const bar = (m: number, max: number) => '█'.repeat(Math.max(m > 0 ? 1 : 0, Math.round((m / Math.max(max, 1)) * 10)))
  const max = Math.max(30, ...stats.map((s) => s.minutes))
  const lines = stats.slice(-10).map((s) => `${s.label}: ${bar(s.minutes, max)} ${faDigits(s.minutes)}`)
  await sendTelegramHtml(chatId, `<b>📊 تمرین ${escapeTelegramHtml(studentName)} — ${faDigits(days)} روز اخیر</b>\n\n<code>${lines.join('\n')}</code>\nجمع: <b>${faDigits(total)} دقیقه</b>`)
  return true
}

// ——— خروجی اکسل در تلگرام استاد (۴۲) + رمز (۸۹) ———

export async function handleExportCommand(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    await sendTelegramHtml(u.chatId, '🔒 این دستور فقط برای استاد است.')
    return
  }
  const pinHash = await getBotPinHash()
  if (pinHash) {
    setConversation(u.chatId, 'pin_check', 'export')
    await sendTelegramHtml(u.chatId, '🔐 رمز دستورهای حساس را بفرست (از تنظیمات ربات در پنل).')
    return
  }
  await runTeacherExport(u)
}

export async function handlePinCheckText(u: TelegramUpdate, intent: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
  const ok = await verifyBotPin(u.text)
  if (!ok) {
    setConversation(u.chatId, 'pin_check', intent) // دوباره بپرس
    await sendTelegramHtml(u.chatId, 'رمز درست نیست 🙈 دوباره بفرست.')
    return
  }
  if (intent === 'export') await runTeacherExport(u)
}

async function runTeacherExport(u: TelegramUpdate): Promise<void> {
  await sendTelegramHtml(u.chatId, '⏳ دارم فایل اکسل را می‌سازم…')
  try {
    const { buildWorkbookBuffer } = await import('./export-builder')
    const buffer = await buildWorkbookBuffer()
    const r = await sendTelegramFile(
      u.chatId,
      buffer,
      `دفتر-کلاس-${Date.now()}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      { caption: '📊 <b>خروجی کامل دفتر کلاس</b> — شاگردها، جلسات، تکالیف و تحویلی‌ها' }
    )
    if (!r.ok) await sendTelegramHtml(u.chatId, `ساخت فایل ناموفق بود: ${escapeTelegramHtml(r.errorFa || '')}`)
  } catch (e) {
    console.error('[telegram] export failed', e)
    await sendTelegramHtml(u.chatId, 'ساخت فایل اکسل ناموفق بود 🙈')
  }
}
