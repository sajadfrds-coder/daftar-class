/**
 * ————————————————————————————————————————————————
 *  telegram-tasks — دامنهٔ تکلیف‌ها (دور ۶۰ / فاز ۴)
 * ————————————————————————————————————————————————
 *
 *  کارت تکلیف (sendTaskToTelegram) · جزئیات/چک‌لیست (tk/tki) · تایمر (tt*)
 *  · زمانِ تکلیف و زمانِ تمرین پس از کلاس (ttime/tmin/… و stime/smin/…)
 *  · تعویق مهلت (treqext/extok/extno) · ورود به تحویل (ent) · تحویل
 *  متنی (submit) · اثرهای جانبی تحویل (XP/نشان/والد/جفتی) · کتابخانه (res).
 *
 *  رفتار ۱:۱ با telegram.ts پیش از برش — فقط جابه‌جایی، بدون تغییر منطق.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { getPublicBaseUrl } from '@/lib/settings'
import { faDigits, formatJalali, formatJalaliWithWeekday } from '@/lib/jalali'
import { getBotFeatures, logBotEvent } from './bot-stats'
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
  sendStoredTelegramFile,
  sendTelegramHtml,
} from './telegram-core'
import {
  TgActionResult,
  awardXp,
  chatAuthorized,
  isChatAllowedForStudent,
  notifyTeacher,
  setConversation,
  whoIsChat,
} from './telegram-shared'


/** تکالیف بازِ یک شاگرد — خط‌های آماده برای پیام /tareas */
async function studentTaskLines(studentId: string, studentName: string): Promise<string[]> {
  const tasks = await db.task.findMany({
    where: { studentId, status: { in: ['pending', 'submitted'] } },
    orderBy: { dueDate: 'asc' },
    take: 25,
    select: { title: true, status: true, dueDate: true, submission: { select: { returnedAt: true } } },
  })
  if (tasks.length === 0) return [`${studentName} — چیزی باز نیست! 🎉 همهٔ تکالیف تحویل شده.`]
  // دور ۸۴ — خطِ خلاصهٔ شمارشی: شاگرد در یک نگاه می‌فهمد کجای کار است
  const toDeliver = tasks.filter((t) => t.status === 'pending' && t.submission?.returnedAt == null).length
  const awaiting = tasks.filter((t) => t.status === 'submitted').length
  const returned = tasks.filter((t) => t.status === 'pending' && t.submission?.returnedAt != null).length
  const summaryParts: string[] = []
  if (toDeliver > 0) summaryParts.push(`⏳ ${faDigits(toDeliver)} برای تحویل`)
  if (awaiting > 0) summaryParts.push(`📤 ${faDigits(awaiting)} منتظرِ بررسی`)
  if (returned > 0) summaryParts.push(`↩️ ${faDigits(returned)} برگشتی`)
  const head = summaryParts.length > 0 ? [`📊 ${summaryParts.join(' · ')}`, ''] : []
  return [
    ...head,
    ...tasks.map((t) => {
      const badge =
        t.status === 'submitted'
          ? ' (تحویل داده — منتظر بررسی)'
          : t.status === 'pending' && t.submission?.returnedAt != null
            ? ' (↩️ برگشت برای اصلاح — یادداشت استاد را ببین)'
            : ''
      const due = t.dueDate ? ` — مهلت: ${formatJalali(t.dueDate)}` : ''
      return `• ${escapeTelegramHtml(t.title)}${badge}${due}`
    }),
  ]
}

/** دستور /tareas — تکالیف بازِ خود شاگرد یا فرزندانِ والد (با دکمهٔ جزئیات هر تکلیف) */
export async function handleTasksCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    // اینجا فقط استاد/چنل می‌رسد — غریبه‌ها در گیتِ ورود جواب گرفته‌اند
    await deliverPanel(u, 'این بخش برای شاگردها و والدینِ کلاس است 🙏')
    return
  }
  if (who.role === 'student') {
    const lines = await studentTaskLines(who.id, who.name)
    const keyboard = await taskPickerKeyboard(who.id)
    await deliverPanel(u, `<b>📚 تکالیف بازِ ${escapeTelegramHtml(who.name)}</b>\n\n${lines.join('\n')}`, keyboard || undefined)
    return
  }
  // والد — تکالیف همهٔ فرزندان
  const blocks: string[] = []
  for (const kid of who.kids) {
    const lines = await studentTaskLines(kid.id, kid.name)
    blocks.push(`<b>📚 ${escapeTelegramHtml(kid.name)}</b>\n${lines.join('\n')}`)
  }
  await deliverPanel(u, blocks.join('\n\n'))
}

/** دکمه‌های انتخاب تکلیف باز (برای جزئیات/چک‌لیست/تحویل) — ۱۴/۱۳ */
export async function taskPickerKeyboard(studentId: string, onlyPending = false): Promise<TgKeyboardButton[][] | null> {
  const tasks = await db.task.findMany({
    where: { studentId, status: onlyPending ? 'pending' : { in: ['pending', 'submitted'] } },
    orderBy: { dueDate: 'asc' },
    take: 8,
    select: { id: true, title: true },
  })
  if (tasks.length === 0) return null
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < tasks.length; i += 2) {
    rows.push(
      tasks.slice(i, i + 2).map((t) => ({
        text: t.title.length > 28 ? t.title.slice(0, 27) + '…' : t.title,
        callbackData: `tk:${t.id}`,
      }))
    )
  }
  // بازگشت استاندارد (نسخهٔ ۲۶): یک دکمهٔ بازگشت به «تکالیف»
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
  return rows
}

// ——— پیام‌های آماده ———

export function buildSubmissionTelegramText(studentName: string, taskTitle: string): string {
  return `📥 تحویل تکلیف\n${studentName} — «${taskTitle}»\n${formatJalali(new Date())}`
}

export function buildCheckedTelegramText(
  studentName: string,
  taskTitle: string,
  quality: number | null,
  feedback: string | null
): string {
  const lines = [`✅ تکلیفت بررسی شد`, `«${taskTitle}»`]
  if (quality) lines.push(`نمره: ${faDigits(quality)}/۵`)
  if (feedback) lines.push(`بازخورد استاد: ${feedback}`)
  return lines.join('\n')
}

export function buildReminderTelegramText(
  studentName: string,
  taskTitle: string,
  dueDate: Date
): string {
  return `⏰ یادآوری تکلیف\nسلام ${studentName}، تکلیف «${taskTitle}» هنوز تحویل نشده.\nمهلت: ${formatJalali(dueDate)}`
}

// ——— زمانِ هر تکلیف ———

const QUICK_MINUTES = [15, 30, 45, 60, 90, 120]

function labelMinutes(m: number): string {
  if (m === 60) return '۱ ساعت'
  if (m === 120) return '۲ ساعت'
  return `${faDigits(m)} دقیقه`
}

/** برچسب سختی آیتم (۱۸) */
function difficultyLabel(d: number | null): string {
  if (d === 1) return ' — آسان'
  if (d === 3) return ' — سخت'
  return d === 2 ? ' — متوسط' : ''
}

/**
 * ارسال کارت تکلیف در تلگرام (۱۸): عنوان + همهٔ آیتم‌ها با درجهٔ سختی + مهلت
 * + دکمه‌های: لینک صفحهٔ شاگرد، تایمر تمرین (۱۶)، تحویل از همین‌جا (۱۳)،
 * درخواست تمدید مهلت (۱۷). اگر تمرین جفتی است هم‌تمرین هم خبردار می‌شود (۲۲).
 */
export async function sendTaskToTelegram(taskId: string): Promise<TgActionResult> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: { student: true, items: { orderBy: { order: 'asc' } } },
  })
  if (!task) return { ok: false, errorFa: 'تکلیف پیدا نشد' }
  if (!task.student.telegramChatId) {
    return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده — آیدی عددی‌اش را در پروفایلش وارد کن' }
  }
  const origin = (await getPublicBaseUrl()) || ''
  const link = origin && task.student.token ? `${origin}/?s=${task.student.token}` : null

  const lines = ['<b>📚 تکلیف جدید اسپانیایی</b>', '', `<b>${escapeTelegramHtml(task.title)}</b>`]
  if (task.items.length > 0) {
    lines.push('', ...task.items.map((i, idx) => `${faDigits(idx + 1)}. ${escapeTelegramHtml(i.text)}${difficultyLabel(i.difficulty)}`))
  }
  if (task.dueDate) {
    lines.push('', `⏰ مهلت تحویل: <b>${escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate))}</b>`)
  }
  // ——— تمرین جفتی (۲۲): هم‌تمرین‌ها ———
  let partnerNames: string[] = []
  if (task.pairId) {
    const siblings = await db.task.findMany({
      where: { pairId: task.pairId, id: { not: task.id } },
      include: { student: true },
    })
    partnerNames = siblings.map((s) => s.student.name)
    if (partnerNames.length > 0) {
      lines.push('', `🤝 تمرین جفتی است — هم‌تمرین تو: <b>${escapeTelegramHtml(partnerNames.join('، '))}</b>`)
    }
  }
  const keyboard: TgKeyboardButton[][] = []
  if (link) keyboard.push([{ text: '🌐 باز کردن صفحهٔ تکلیف', url: link }])
  keyboard.push(
    [{ text: '⏱ شروع تمرین', callbackData: `ttstart:${task.id}` }],
    [{ text: '📤 تحویل از همین‌جا', callbackData: `ent:${task.id}` }]
  )
  if (task.dueDate) keyboard.push([{ text: '⏳ مهلتم کم است', callbackData: `treqext:${task.id}` }])

  const r = await sendTelegramHtml(task.student.telegramChatId, lines.join('\n'), { keyboard })
  if (!r.ok) return { ok: false, errorFa: r.errorFa }
  await db.task.update({
    where: { id: task.id },
    data: { tgSentAt: new Date(), sentAt: new Date(), sentVia: 'telegram' },
  })
  await db.taskEdit.create({ data: { taskId: task.id, summary: 'کارت تکلیف در تلگرام ارسال شد' } }).catch(() => {})

  // ——— خبردارکردن هم‌تمرین (۲۲) ———
  if (task.pairId && partnerNames.length > 0) {
    const f = await getBotFeatures()
    if (f.pairNotify) {
      const siblings = await db.task.findMany({
        where: { pairId: task.pairId, id: { not: task.id } },
        include: { student: true },
      })
      for (const sib of siblings) {
        if (!sib.student.telegramChatId || sib.tgSentAt) continue // کارت خودش جداگانه می‌رود
        void sendTelegramHtml(
          sib.student.telegramChatId,
          `🤝 تمرین جفتی جدید: «<b>${escapeTelegramHtml(task.title)}</b>»\nهم‌تمرین تو <b>${escapeTelegramHtml(task.student.name)}</b> است — منتظر کارت تکلیفت باش یا از 🏠 خانه ← 📚 تکالیف ببین.`
        )
      }
    }
  }
  return { ok: true }
}

/**
 * پرسش «چقدر زمان گذاشتی؟» برای یک تکلیفِ مشخص — دکمه‌های سریع + عدد دلخواه.
 * شاگرد همان لحظه یا بعداً (تا ۱۰ دقیقه) عدد را می‌فرستد؛ ثبتِ جداگانه است.
 */
export async function askTaskTime(taskId: string): Promise<TgActionResult> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) return { ok: false, errorFa: 'تکلیف پیدا نشد' }
  if (!task.student.telegramChatId) return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }
  const rows: TgKeyboardButton[][] = [
    QUICK_MINUTES.slice(0, 3).map((m) => ({ text: labelMinutes(m), callbackData: `tmin:${task.id}:${m}` })),
    QUICK_MINUTES.slice(3).map((m) => ({ text: labelMinutes(m), callbackData: `tmin:${task.id}:${m}` })),
    [{ text: '✍️ عدد دیگه‌ای می‌نویسم', callbackData: `tcustom:${task.id}` }],
  ]
  const r = await sendTelegramHtml(
    task.student.telegramChatId,
    `⏱ روی «<b>${escapeTelegramHtml(task.title)}</b>» چقدر زمان گذاشتی؟\n(فقط همین تکلیف — با دکمه یا عدد خودت)`,
    { keyboard: rows }
  )
  if (r.ok) {
    await db.task.update({ where: { id: task.id }, data: { timeAskedAt: new Date() } }).catch(() => {})
  }
  return r.ok ? { ok: true } : { ok: false, errorFa: r.errorFa }
}

/** ثبت زمانِ اعلام‌شدهٔ شاگرد برای یک تکلیف + اطلاع به استاد + XP/رکورد/والد */
export async function recordTaskTime(taskId: string, minutes: number, via: string): Promise<TgActionResult> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) return { ok: false, errorFa: 'تکلیف پیدا نشد' }
  const m = Math.max(1, Math.min(12 * 60, Math.round(minutes)))
  await db.task.update({
    where: { id: task.id },
    data: { timeSpentMin: m, timeReportedAt: new Date() },
  })
  await db.taskEdit
    .create({ data: { taskId: task.id, summary: `شاگرد ${faDigits(m)} دقیقه روی این تکلیف زمان گذاشت (${via})` } })
    .catch(() => {})
  void notifyTeacher(
    `⏱ <b>${escapeTelegramHtml(task.student.name)}</b> روی «${escapeTelegramHtml(task.title)}» <b>${faDigits(m)} دقیقه</b> زمان گذاشت.`
  )

  // ——— XP (۴۳): به‌ازای هر ۱۵ دقیقه تمرین ۲ امتیاز (حداکثر ۱۰) ———
  void awardXp(task.studentId, Math.min(10, Math.max(2, Math.round(m / 15)))).catch(() => {})

  // ——— رکورد شخصی تمرین (۳۸/۵۲): پیام تبریک هنگام شکستن رکورد ———
  // دور ۳۱-باقیمانده (مرحلهٔ ۲۲ ممیزی) — read-then-write مسابقه‌ای بود: دو
  // اعلام هم‌زمانِ زمان هر دو «رکورد جدید» می‌گرفتند و مقدارِ کوچک‌تر می‌توانست
  // آخرین بنشیند. CAS با updateMany شرطی: فقط وقتی رکورد قبلی واقعاً شکست،
  // نوشتن و پیام تبریک اتفاق می‌افتد.
  const prevRecord = task.student.recordPracticeMin || 0
  if (m > prevRecord && m >= 10) {
    const won = await db.student
      .updateMany({
        where: { id: task.student.id, recordPracticeMin: prevRecord },
        data: { recordPracticeMin: m },
      })
      .then((r) => r.count === 1)
      .catch(() => false)
    if (won && task.student.telegramChatId) {
      void sendTelegramHtml(
        task.student.telegramChatId,
        [
          '🎉 <b>رکورد جدید!</b>',
          `با <b>${faDigits(m)} دقیقه</b> تمرین، رکورد شخصی‌ات (<i>${faDigits(prevRecord)} دقیقه</i>) را شکستی!`,
          'ادامه بده قهرمان 🏅 — <code>/progreso</code> برای دیدن پیشرفتت.',
        ].join('\n')
      )
    }
    void awardXp(task.studentId, 10).catch(() => {})
    void logBotEvent({ kind: 'info', title: `رکورد تمرین: ${task.student.name} — ${m} دقیقه`, studentId: task.studentId })
  }

  // ——— اطلاع به والد: «امروز تمرین کرد» (۶۴) ———
  if (task.student.parentChatId) {
    const f = await getBotFeatures()
    if (f.parentInstant) {
      void sendTelegramHtml(
        task.student.parentChatId,
        `🎧 <b>${escapeTelegramHtml(task.student.name)}</b> امروز روی «${escapeTelegramHtml(task.title)}» <b>${faDigits(m)} دقیقه</b> تمرین کرد.`
      )
    }
  }
  return { ok: true }
}

/** پاسخ به دکمه‌های پرسش زمان (ttime / tmin / tcustom) */
export async function handleTaskTimeCallback(u: TelegramUpdate, kind: 'time' | 'min' | 'custom', payload: string): Promise<void> {
  // ——— امنیت: کارتِ تکلیف فقط مالِ گفتگوی خودِ شاگرد/والدِ اوست ———
  // taskId در هر سه نوع موجود است: time/custom مستقیم، min به شکل id:minutes
  const sepIdx = kind === 'min' ? payload.lastIndexOf(':') : -1
  const gateTaskId = kind === 'min' ? payload.slice(0, sepIdx) : payload
  if (gateTaskId) {
    const gateTask = await db.task.findUnique({
      where: { id: gateTaskId },
      select: { student: { select: { id: true, telegramChatId: true } } },
    })
    if (gateTask && !(await isChatAllowedForStudent(u.chatId, gateTask.student))) {
      void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
      await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
      return
    }
  }
  if (kind === 'time') {
    // فاز ۲ (دور ۵۷) — نتیجهٔ askTaskTime دیگر نادیده گرفته نمی‌شود؛ شکست
    // به کاربر می‌رسد نه سکوت مطلق
    const r = await askTaskTime(payload)
    if (!r.ok) await sendTelegramHtml(u.chatId, r.errorFa || 'ثبت زمان الان ممکن نیست — دوباره تلاش کن.', { keyboard: mainKeyboard() })
    return
  }
  if (kind === 'custom') {
    const task = await db.task.findUnique({ where: { id: payload } })
    if (!task) {
      await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
      return
    }
    setConversation(u.chatId, 'task_time', task.id)
    await sendTelegramHtml(u.chatId, 'چند دقیقه؟ فقط عدد را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
    return
  }
  // tmin:<taskId>:<minutes>
  const sep = payload.lastIndexOf(':')
  const taskId = payload.slice(0, sep)
  const minutes = parseInt(payload.slice(sep + 1), 10)
  if (!taskId || isNaN(minutes)) return
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  await recordTaskTime(taskId, minutes, 'دکمهٔ سریع')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> روی «${escapeTelegramHtml(task.title)}» — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/** متنِ عددیِ شاگرد در پاسخ به پرسش زمان */
export async function handleTaskTimeText(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  // ——— امنیت: پاسخ متنی زمان فقط از گفتگوی خودِ شاگرد/والدِ او ———
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const minutes = parseMinutesInput(u.text)
  if (!minutes) {
    setConversation(u.chatId, 'task_time', taskId) // هنوز منتظر عدد هستیم
    await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 فقط عدد دقیقه را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
    return
  }
  await recordTaskTime(taskId, minutes, 'پیام متنی')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> روی «${escapeTelegramHtml(task.title)}» — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

// ————————— فاز ۲ (دور ۵۷) — زمانِ تمرینِ «پس از کلاس» (جلسه) —————————

/** شکلِ سبکِ جلسه برای ثبت زمان — فقط فیلدهایی که این جریان لازم دارد */
interface SessionPracticeTarget {
  id: string
  date: Date
  student: { id: string; name: string; telegramChatId: string | null; recordPracticeMin: number }
}

async function loadSessionPracticeTarget(sessionId: string): Promise<SessionPracticeTarget | null> {
  return db.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      date: true,
      student: { select: { id: true, name: true, telegramChatId: true, recordPracticeMin: true } },
    },
  })
}

/** پرسش زمان جلسه — دکمهٔ «⏱ ثبت زمان تمرین» پیگیری پس از کلاس (stime:<sessionId>) */
export async function handleSessionTimeCallback(u: TelegramUpdate, sessionId: string, minutes?: number): Promise<void> {
  const session = await loadSessionPracticeTarget(sessionId)
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 این دکمه مالِ گفتگوی دیگری است')
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  if (minutes == null) {
    setConversation(u.chatId, 'session_time', sessionId)
    const rows: TgKeyboardButton[][] = [
      QUICK_MINUTES.slice(0, 3).map((m) => ({ text: labelMinutes(m), callbackData: `smin:${sessionId}:${m}` })),
      QUICK_MINUTES.slice(3).map((m) => ({ text: labelMinutes(m), callbackData: `smin:${sessionId}:${m}` })),
      [{ text: '✍️ عدد دیگه‌ای می‌نویسم', callbackData: `scustom:${sessionId}` }],
    ]
    await sendTelegramHtml(
      u.chatId,
      '⏱ روی کلاسِ امروز چقدر زمان گذاشتی؟\n(فقط همین جلسه — با دکمه یا عدد خودت)',
      { keyboard: rows }
    )
    return
  }
  await recordSessionPractice(session, minutes, 'دکمهٔ سریع')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> تمرین پس از کلاس — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/** دکمهٔ «عدد دیگه‌ای می‌نویسم» برای زمان جلسه (scustom:<sessionId>) */
export async function handleSessionTimeCustomPrompt(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await loadSessionPracticeTarget(sessionId)
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  setConversation(u.chatId, 'session_time', sessionId)
  await sendTelegramHtml(u.chatId, 'چند دقیقه؟ فقط عدد را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
}

/** متنِ عددی شاگرد در پاسخ به پرسش زمان جلسه */
export async function handleSessionTimeText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await loadSessionPracticeTarget(sessionId)
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 ثبت زمان تمرین فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const minutes = parseMinutesInput(u.text)
  if (!minutes) {
    setConversation(u.chatId, 'session_time', sessionId) // هنوز منتظر عدد هستیم
    await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 فقط عدد دقیقه را بفرست — مثلاً ۴۵ یا «۱.۵ ساعت».')
    return
  }
  await recordSessionPractice(session, minutes, 'پیام متنی')
  await sendTelegramHtml(
    u.chatId,
    `⏱ ثبت شد: <b>${faDigits(minutes)} دقیقه</b> تمرین پس از کلاس — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

/**
 * ثبت زمانِ تمرینِ پس از کلاس — مستقل از تکلیف (جلسه ستونی برای آن ندارد).
 * سندِ ثبت در رخدادهای ربات می‌نشیند (ریتروی/داشبورد استاد)، XP و رکورد شخصی
 * تمرین هم مثل ثبتِ زمانِ تکلیف اعمال می‌شود و استاد خبر می‌گیرد.
 */
async function recordSessionPractice(session: SessionPracticeTarget, minutes: number, via: string): Promise<void> {
  const m = Math.max(1, Math.min(12 * 60, Math.round(minutes)))
  void logBotEvent({
    kind: 'info',
    title: `تمرین پس از کلاس: ${session.student.name} — ${m} دقیقه (${via})`,
    studentId: session.student.id,
    detail: `session:${session.id}`,
  })
  // XP (۴۳) — همان مقیاسِ ثبتِ زمان تکلیف
  void awardXp(session.student.id, Math.min(10, Math.max(2, Math.round(m / 15)))).catch(() => {})
  // رکورد شخصی تمرین با CAS (الگوی دور ۳۱-باقیمانده — دو اعلام هم‌زمان دو «رکورد» نمی‌سازند)
  const prev = session.student.recordPracticeMin || 0
  if (m > prev) {
    const won = await db.student
      .updateMany({
        where: { id: session.student.id, recordPracticeMin: prev },
        data: { recordPracticeMin: m },
      })
      .then((r) => r.count === 1)
      .catch(() => false)
    if (won && session.student.telegramChatId) {
      void sendTelegramHtml(
        session.student.telegramChatId,
        [
          '🎉 <b>رکورد جدید!</b>',
          `با <b>${faDigits(m)} دقیقه</b> تمرین، رکورد شخصی‌ات (<i>${faDigits(prev)} دقیقه</i>) را شکستی!`,
          'ادامه بده قهرمان 🏅 — <code>/progreso</code> برای دیدن پیشرفتت.',
        ].join('\n')
      )
    }
  }
  void notifyTeacher(
    `⏱ <b>${escapeTelegramHtml(session.student.name)}</b> بعد از کلاسِ <b>${formatJalali(session.date)}</b> <b>${faDigits(m)} دقیقه</b> تمرین کرد.`
  )
}

/** «۴۵»، «۹۰ دقیقه»، «۱.۵ ساعت»، «2h» → عدد دقیقه (null = نامفهوم) */
export function parseMinutesInput(raw: string): number | null {
  const text = String(raw)
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/،/g, '.')
  let total = 0
  let found = false
  const hours = /(\d+(?:\.\d+)?)\s*(ساعت|ساعته|ساعت\s*و\s*نیم|h\b|hr\b|hour\b)/i.exec(text)
  if (hours) {
    total += Math.round(parseFloat(hours[1]) * 60)
    found = true
  }
  const mins = /(\d+(?:\.\d+)?)\s*(دقیقه|دقیقه‌ای|min\b|m\b)/i.exec(text)
  if (mins) {
    total += Math.round(parseFloat(mins[1]))
    found = true
  }
  if (found) return total > 0 ? total : null
  const plain = /^(\d{1,3})\s*$/.exec(text.trim())
  if (plain) return parseInt(plain[1], 10)
  // «ساعت و نیم» بدون عدد
  if (/ساعت\s*و\s*نیم/.test(text)) return 90
  if (/نیم\s*ساعت/.test(text)) return 30
  return null
}

/** قفل‌های تحویل (مهلت/بررسی‌شده/وابستگی) — مشابه صفحهٔ شاگرد */
export async function submissionGate(u: TelegramUpdate, task: { dueDate: Date | null; status: string; dependsOnTaskId: string | null; title: string }): Promise<boolean> {
  if (task.dueDate && task.dueDate.getTime() < Date.now()) {
    await sendTelegramHtml(
      u.chatId,
      '⏰ مهلت این تکلیف گذشته است. اگر وقت بیشتری لازم داری، دکمهٔ «مهلتم کم است» را در کارت تکلیف بزن تا استاد تمدیدش کند.'
    )
    return false
  }
  if (task.status === 'checked') {
    await sendTelegramHtml(u.chatId, 'این تکلیف بررسی و نمره‌گذاری شده است ✅ برای تغییرش با استاد هماهنگ کن.')
    return false
  }
  if (task.dependsOnTaskId) {
    const dep = await db.task.findUnique({ where: { id: task.dependsOnTaskId } })
    if (dep && dep.status !== 'submitted' && dep.status !== 'checked') {
      await sendTelegramHtml(u.chatId, `🔒 این تکلیف هنوز باز نشده — اول «${escapeTelegramHtml(dep.title)}» را تحویل بده.`)
      return false
    }
  }
  return true
}

/** اثرهای جانبی مشترکِ هر تحویل (وب و تلگرام): XP، نشان، والد، وابسته، جفتی */
export async function runSubmissionSideEffects(taskId: string): Promise<void> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: { student: true, submission: true },
  })
  if (!task || !task.submission) return
  const onTime = task.dueDate ? task.submission.submittedAt.getTime() <= task.dueDate.getTime() : true

  // ——— XP تحویل (۴۳): +۵ پایه، +۵ اگر به‌موقع ———
  const f = await getBotFeatures()
  if (f.xpEnabled) {
    await db.student.update({ where: { id: task.studentId }, data: { xp: { increment: onTime ? 10 : 5 } } }).catch(() => {})
  }

  // ——— نشان‌های تازه (۴۵) ———
  void checkAndNotifyBadges(task.studentId).catch(() => {})

  // ——— والد: اعلان لحظه‌ای تحویل (۶۵) ———
  if (task.student.parentChatId && f.parentInstant) {
    void sendTelegramHtml(
      task.student.parentChatId,
      `📥 <b>${escapeTelegramHtml(task.student.name)}</b> تکلیف «${escapeTelegramHtml(task.title)}» را ${onTime ? '<b>به‌موقع</b>' : ''} تحویل داد ✅`
    )
  }

  // ——— بازشدن تکلیف وابسته (۲۱) ———
  const dependents = await db.task.findMany({
    where: { dependsOnTaskId: taskId, studentId: task.studentId },
    select: { id: true, title: true },
  })
  if (task.student.telegramChatId) {
    for (const dep of dependents) {
      void sendTelegramHtml(task.student.telegramChatId, `🔓 تکلیف بعدی‌ات باز شد: «<b>${escapeTelegramHtml(dep.title)}</b>»`)
    }
  }

  // ——— تمرین جفتی: نتیجهٔ هر دو (۲۲) ———
  if (task.pairId) await notifyPairResults(task.pairId).catch(() => {})
}

/** وقتی هر دو عضو تمرین جفتی تحویل دادند — نتیجه به هر دو (۲۲) */
async function notifyPairResults(pairId: string): Promise<void> {
  const f = await getBotFeatures()
  if (!f.pairNotify) return
  const tasks = await db.task.findMany({
    where: { pairId },
    include: { student: true, submission: true },
  })
  if (tasks.length < 2) return
  const allSubmitted = tasks.every((t) => t.submission)
  if (!allSubmitted) {
    // اطلاع به هنوز-تحویل‌نداده‌ها
    for (const t of tasks) {
      if (t.submission || !t.student.telegramChatId) continue
      const partner = tasks.find((x) => x.id !== t.id)
      if (partner) {
        void sendTelegramHtml(
          t.student.telegramChatId,
          `🤝 هم‌تمرینت <b>${escapeTelegramHtml(partner.student.name)}</b> بخش خودش را تحویل داد — نوبت توست!`
        )
      }
    }
    return
  }
  for (const t of tasks) {
    if (!t.student.telegramChatId) continue
    const partner = tasks.find((x) => x.id !== t.id)
    if (!partner) continue
    const mine = t.timeSpentMin
    const theirs = partner.timeSpentMin
    const timeLine =
      mine && theirs
        ? `\n⏱ زمان‌ها: تو ${faDigits(mine)} دقیقه — ${escapeTelegramHtml(partner.student.name)} ${faDigits(theirs)} دقیقه`
        : ''
    void sendTelegramHtml(
      t.student.telegramChatId,
      `🤝 <b>تمرین جفتی کامل شد!</b>\nتو و <b>${escapeTelegramHtml(partner.student.name)}</b> هر دو «${escapeTelegramHtml(t.title)}» را تحویل دادید ✅${timeLine}`
    )
  }
}

// ——— نشان‌ها (۴۵) ———

/** محاسبهٔ نشان‌های تازه + پیام تبریک به شاگرد */
export async function checkAndNotifyBadges(studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) return
  const tasks = await db.task.findMany({
    where: { studentId, createdAt: { gte: new Date(Date.now() - 365 * 24 * 3600_000) } },
    include: { submission: { select: { submittedAt: true, quality: true } } },
  })
  const { computeGamify } = await import('./gamify')
  const stats = computeGamify(
    tasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
    }))
  )
  const earnedIds = stats.badges.filter((b) => b.earned).map((b) => b.id)
  let prevIds: string[] = []
  try {
    prevIds = student.badges ? (JSON.parse(student.badges) as string[]) : []
  } catch {
    prevIds = []
  }
  const fresh = earnedIds.filter((id) => !prevIds.includes(id))
  await db.student.update({ where: { id: studentId }, data: { badges: JSON.stringify(earnedIds) } }).catch(() => {})
  if (fresh.length > 0 && student.telegramChatId) {
    const all = stats.badges.filter((b) => fresh.includes(b.id))
    void sendTelegramHtml(
      student.telegramChatId,
      [
        '🏅 <b>نشان جدید گرفتی!</b>',
        ...all.map((b) => `${b.icon} <b>${b.label}</b> — ${b.hint}`),
        'آفرین! ادامه بده 🌟',
      ].join('\n')
    )
    void logBotEvent({ kind: 'info', title: `نشان جدید: ${student.name} — ${all.map((b) => b.label).join('، ')}`, studentId })
  }
}

// ——— جزئیات تکلیف + چک‌لیست تعاملی (۱۴/۱۸) ———

/** دور ۸۴ — اطلاعِ تحویل که کارتِ تکلیف نشان می‌دهد (برگشت/نمره/بازخورد/نوبت) */
export interface TaskCardSubmission {
  submittedAt?: Date | null
  checkedAt?: Date | null
  returnedAt?: Date | null
  revisionNote?: string | null
  quality?: number | null
  feedback?: string | null
  attemptNo?: number | null
}

/** دور ۸۴ — export برای قفل‌های خالص (هم‌الگوی کمکی‌های نمایشیِ دور ۸۱) */
export function taskDetailHtml(task: {
  title: string
  status: string
  dueDate: Date | null
  items: { id: string; text: string; done: boolean; difficulty: number | null }[]
  submission?: TaskCardSubmission | null
}): string {
  const lines = [`<b>📚 ${escapeTelegramHtml(task.title)}</b>`]
  const sub = task.submission
  const returned = task.status === 'pending' && sub?.returnedAt != null
  const statusLabel = returned
    ? '↩️ برگشت داده شده — نسخهٔ اصلاح‌شده بفرست'
    : task.status === 'submitted'
      ? '📤 تحویل داده — منتظر بررسی'
      : task.status === 'checked'
        ? 'بررسی‌شده ✅'
        : 'باز'
  lines.push(`وضعیت: ${statusLabel}`)
  if (sub?.attemptNo != null && sub.attemptNo > 1) lines.push(`🔄 نوبتِ تحویل: ${faDigits(sub.attemptNo)}`)
  if (returned) {
    if (sub?.revisionNote?.trim()) {
      lines.push(`📝 یادداشتِ استاد: «${escapeTelegramHtml(sub.revisionNote.trim().slice(0, 600))}»`)
    }
  }
  if (task.status === 'checked') {
    if (sub?.quality != null) lines.push(`⭐ نمره: <b>${faDigits(sub.quality)}/۵</b>`)
    if (sub?.feedback?.trim()) {
      lines.push(`💬 بازخوردِ استاد: «${escapeTelegramHtml(sub.feedback.trim().slice(0, 600))}»`)
    }
  }
  if (task.dueDate) lines.push(`⏰ مهلت: <b>${escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate))}</b>`)
  if (task.items.length > 0) {
    lines.push('', '<b>موارد:</b>')
    task.items.forEach((i, idx) => {
      lines.push(`${i.done ? '✅' : '⬜'} ${faDigits(idx + 1)}. ${escapeTelegramHtml(i.text)}${difficultyLabel(i.difficulty)}`)
    })
  }
  return lines.join('\n')
}

export async function handleTaskDetailCallback(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: {
      student: { select: { id: true, telegramChatId: true } },
      items: { orderBy: { order: 'asc' } },
      // دور ۸۴ — وضعیتِ برگشت/نمره/بازخورد روی خودِ کارت دیده شود
      submission: {
        select: { submittedAt: true, checkedAt: true, returnedAt: true, revisionNote: true, quality: true, feedback: true, attemptNo: true },
      },
    },
  })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    return
  }
  // نسخهٔ ۲۸: کارت جزئیات در همان پیامِ دکمه ویرایش می‌شود؛ در شکست، کارت تازه می‌آید
  const html = taskDetailHtml(task)
  const keyboard = taskActionKeyboard(task)
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, html, { keyboard })) return
  }
  await sendTelegramHtml(u.chatId, html, { keyboard })
}

/** دکمه‌های کارت جزئیات: تیک آیتم‌ها + تایمر + تحویل + تمدید (export دور ۸۴ برای قفل‌های خالص) */
export function taskActionKeyboard(task: {
  id: string
  timerStartedAt: Date | null
  dueDate: Date | null
  status: string
  items: { id: string; text: string }[]
  submission?: TaskCardSubmission | null
}): TgKeyboardButton[][] {
  const rows: TgKeyboardButton[][] = []
  // تیک هر آیتم — دو تا در هر ردیف
  for (let i = 0; i < task.items.length; i += 2) {
    rows.push(
      task.items.slice(i, i + 2).map((it) => ({
        text: it.text.length > 24 ? it.text.slice(0, 23) + '…' : it.text,
        callbackData: `tki:${it.id}`,
      }))
    )
  }
  if (task.status !== 'checked') {
    rows.push(
      task.timerStartedAt
        ? [{ text: '⏹ پایان تمرین', callbackData: `ttstop:${task.id}` }]
        : [{ text: '⏱ شروع تمرین', callbackData: `ttstart:${task.id}` }]
    )
    // دور ۸۴ — برگشتی‌ها برچسبِ روشن‌تر: «ارسال نسخهٔ اصلاح‌شده»
    const isReturned = task.status === 'pending' && task.submission?.returnedAt != null
    rows.push([{ text: isReturned ? '📤 ارسال نسخهٔ اصلاح‌شده' : '📤 تحویل از همین‌جا', callbackData: `ent:${task.id}` }])
    if (task.dueDate) rows.push([{ text: '⏳ مهلتم کم است', callbackData: `treqext:${task.id}` }])
  }
  rows.push(...backRow('tasks'))
  return rows
}

/** تیک/برداشتن آیتم چک‌لیست از تلگرام (۱۴) */
export async function handleItemToggleCallback(u: TelegramUpdate, itemId: string): Promise<void> {
  const item = await db.taskItem.findUnique({ where: { id: itemId }, include: { task: { include: { student: true, items: { orderBy: { order: 'asc' } } } } } })
  if (!item) {
    void answerCallback(u, 'این مورد دیگر موجود نیست')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, item.task.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    return
  }
  const done = !item.done
  await db.taskItem.update({ where: { id: itemId }, data: { done, doneAt: done ? new Date() : null } })
  void answerCallback(u, done ? 'تیک خورد ✅' : 'برداشته شد')
  // به‌روزکردن پیام کارت (اگر شد) وگرنه کارت تازه
  item.task.items = item.task.items.map((i) => (i.id === itemId ? { ...i, done, difficulty: i.difficulty } : i))
  const fresh = await db.task.findUnique({
    where: { id: item.taskId },
    include: {
      items: { orderBy: { order: 'asc' } },
      submission: { select: { submittedAt: true, checkedAt: true, returnedAt: true, revisionNote: true, quality: true, feedback: true, attemptNo: true } },
    },
  })
  const html = taskDetailHtml({
    title: item.task.title,
    status: item.task.status,
    dueDate: item.task.dueDate,
    items: (fresh?.items || item.task.items).map((i) => ({ id: i.id, text: i.text, done: i.done, difficulty: i.difficulty })),
    submission: fresh?.submission ?? null,
  })
  const keyboard = taskActionKeyboard({
    id: item.task.id,
    timerStartedAt: fresh?.timerStartedAt ?? null,
    dueDate: item.task.dueDate,
    status: item.task.status,
    items: (fresh?.items || item.task.items).map((i) => ({ id: i.id, text: i.text })),
    submission: fresh?.submission ?? null,
  })
  // نسخهٔ ۲۸: کارت به‌روزشده در همان پیام ویرایش می‌شود؛ در شکست، کارت تازه
  if (!(u.isCallback && u.messageId && (await editTelegramMessage(u.chatId, u.messageId, html, { keyboard })))) {
    await sendTelegramHtml(u.chatId, html, { keyboard })
  }
  // همهٔ موارد تیک خورد؟ پیشنهاد تحویل
  const allDone = (fresh?.items || []).length > 0 && (fresh?.items || []).every((i) => i.done)
  if (allDone && item.task.status === 'pending' && item.task.student.telegramChatId) {
    void sendTelegramHtml(u.chatId, 'همهٔ موارد را تیک زدی 🎉 حالا «📤 تحویل از همین‌جا» را بزن تا ثبت شود.')
  }
}

// ——— تایمر تمرین (۱۶) ———

export async function handleTimerStart(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: { select: { id: true, telegramChatId: true } } } })
  if (!task) return
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  if (task.timerStartedAt) {
    await sendTelegramHtml(u.chatId, 'تایمرت از قبل روشن است ⏱ با «پایان تمرین» تمامش کن.')
    return
  }
  await db.task.update({ where: { id: taskId }, data: { timerStartedAt: new Date() } })
  await sendTelegramHtml(
    u.chatId,
    '⏱ <b>تایمر روشن شد!</b>\nتمرین را شروع کن — وقتی تمام شد، همین‌جا «پایان تمرین» را بزن تا زمانش خودکار ثبت شود.\n(🏠 خانه ← 📚 تکالیف ← پایان تمرین)'
  )
}

export async function handleTimerStop(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) return
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  if (!task.timerStartedAt) {
    await sendTelegramHtml(u.chatId, 'تایمری روشن نیست — اول «شروع تمرین» را بزن ⏱')
    return
  }
  const minutes = Math.max(1, Math.round((Date.now() - task.timerStartedAt.getTime()) / 60_000))
  await db.task.update({ where: { id: taskId }, data: { timerStartedAt: null } })
  await recordTaskTime(taskId, minutes, 'تایمر')
  await sendTelegramHtml(
    u.chatId,
    `⏹ <b>تایمر ثبت شد: ${faDigits(minutes)} دقیقه</b> روی «${escapeTelegramHtml(task.title)}» — ممنون! 🌻`,
    { keyboard: mainKeyboard() }
  )
}

// ——— درخواست تعویق مهلت (۱۷) ———

export async function handleExtRequestCallback(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: { select: { id: true, telegramChatId: true } } } })
  if (!task) return
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  setConversation(u.chatId, 'task_ext', taskId)
  await sendTelegramHtml(u.chatId, 'چند روزِ <b>اضافه</b> لازم داری؟ فقط عدد روز را بفرست — مثلاً ۲ یا ۳.')
}

export async function handleExtRequestText(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    await sendTelegramHtml(u.chatId, '🔒 درخواست تمدید فقط از گفتگوی خودِ شاگرد.')
    return
  }
  const digits = u.text.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[^0-9]/g, '')
  const days = parseInt(digits, 10)
  if (!days || days < 1 || days > 14) {
    setConversation(u.chatId, 'task_ext', taskId)
    await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 فقط عدد روز را بفرست — بین ۱ تا ۱۴.')
    return
  }
  const note = u.text.replace(digits, '').trim().slice(0, 200)
  await db.task.update({
    where: { id: taskId },
    data: { extReqAt: new Date(), extReqDays: days, extReqNote: note || null, extStatus: 'pending' },
  })
  await sendTelegramHtml(u.chatId, `درخواستِ <b>${faDigits(days)} روز تمدید</b> برای «${escapeTelegramHtml(task.title)}» به استاد رفت ✅`)
  const t2 = await getTelegram()
  if (t2?.teacherChatId) {
    void sendTelegramHtml(
      t2.teacherChatId,
      [
        `⏳ <b>${escapeTelegramHtml(task.student.name)}</b> برای «${escapeTelegramHtml(task.title)}» <b>${faDigits(days)} روز مهلت اضافه</b> می‌خواهد${note ? ` — «${escapeTelegramHtml(note)}»` : ''}`,
        `مهلت فعلی: ${task.dueDate ? escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate)) : 'بدون مهلت'}`,
      ].join('\n'),
      { keyboard: [[
        { text: `✅ تمدید ${days} روز`, callbackData: `extok:${taskId}:${days}` },
        { text: '❌ رد', callbackData: `extno:${taskId}` },
      ]] }
    )
  }
  void logBotEvent({ kind: 'ext', title: `درخواست تمدید: ${task.student.name} — ${task.title} (${days} روز)`, studentId: task.studentId })
}

/** تصمیم استاد به درخواست تمدید (فقط گفتگوی استاد) */
export async function handleExtDecision(u: TelegramUpdate, taskId: string, days: number, approve: boolean): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    void answerCallback(u, '🔒 فقط استاد می‌تواند تصمیم بگیرد')
    return
  }
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔')
    return
  }
  if (approve) {
    const base = task.dueDate && task.dueDate.getTime() > Date.now() ? task.dueDate : new Date()
    const newDue = new Date(base.getTime() + days * 24 * 3600_000)
    await db.task.update({
      where: { id: taskId },
      data: { dueDate: newDue, extStatus: 'approved', remindedAt: null, reminderCount: 0 },
    })
    await db.taskEdit.create({ data: { taskId, summary: `مهلت ${days} روز تمدید شد (پاسخ به درخواست شاگرد)` } }).catch(() => {})
    await sendTelegramHtml(u.chatId, `مهلت تمدید شد ✅ مهلتِ جدید: <b>${escapeTelegramHtml(formatJalaliWithWeekday(newDue))}</b>`)
    if (task.student.telegramChatId) {
      void sendTelegramHtml(
        task.student.telegramChatId,
        `✅ استاد مهلت «<b>${escapeTelegramHtml(task.title)}</b>» را <b>${faDigits(days)} روز</b> تمدید کرد.\nمهلت جدید: <b>${escapeTelegramHtml(formatJalaliWithWeekday(newDue))}</b>`
      )
    }
  } else {
    await db.task.update({ where: { id: taskId }, data: { extStatus: 'rejected' } })
    await sendTelegramHtml(u.chatId, 'رد شد ❌ — به شاگرد هم گفته می‌شود.')
    if (task.student.telegramChatId) {
      void sendTelegramHtml(
        task.student.telegramChatId,
        `🙏 استاد مهلت «<b>${escapeTelegramHtml(task.title)}</b>» را تمدید نکرد — هر چقدر ممکن است انجامش بده و همین‌جا تحویل بده.`
      )
    }
  }
}

// ——— انتخاب تکلیف برای تحویل (۱۳) ———

export async function handleEntregarCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student') {
    await deliverPanel(u, 'تحویل تکلیف از گفتگوی خودِ شاگرد انجام می‌شود 🙏')
    return
  }
  const keyboard = await taskPickerKeyboard(who.id, true)
  if (!keyboard) {
    await deliverPanel(u, 'تکلیف بازی نداری که تحویل بدهی 🎉', backRow('tasks'))
    return
  }
  await deliverPanel(u, '📤 کدام تکلیف را تحویل می‌دهی؟\nبعد از انتخاب، فایل/عکس/ویس یا متن تحویلت را بفرست.', keyboard)
}

// ——— کتابخانهٔ منابع (۷۷/۸۱) ———

export async function handleBibliotecaCommand(u: TelegramUpdate, queryOverride?: string): Promise<void> {
  if (!(await chatAuthorized(u.chatId))) {
    await deliverPanel(u, '🔒 کتابخانه فقط برای اعضای کلاس فعال است.')
    return
  }
  const query = (queryOverride !== undefined ? queryOverride : u.text.replace(/^\/\S+\s*/, '')).trim().toLowerCase()
  const all = await db.resource.findMany({ orderBy: { createdAt: 'desc' }, take: 60 })
  const filtered = query
    ? all.filter((r) => [r.title, r.description || '', r.tags || ''].join(' ').toLowerCase().includes(query))
    : all
  const top = filtered.slice(0, 8)
  if (top.length === 0) {
    await deliverPanel(u, 'چیزی در کتابخانه پیدا نشد 🤔 از استاد بخواه منبع اضافه کند.', backRow('study'))
    return
  }
  const lines = top.map((r) => `• ${escapeTelegramHtml(r.title)}${r.tags ? ` <i>(${escapeTelegramHtml(r.tags)})</i>` : ''}`)
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < top.length; i += 2) {
    rows.push(
      top.slice(i, i + 2).map((r) => ({
        text: r.title.length > 24 ? r.title.slice(0, 23) + '…' : r.title,
        callbackData: `res:${r.id}`,
      }))
    )
  }
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
  await deliverPanel(u, `<b>📚 کتابخانهٔ کلاس${query ? ` — «${escapeTelegramHtml(query)}»` : ''}</b>\n\n${lines.join('\n')}\n\nروی نام هر منبع بزن تا فایلش همین‌جا بیاید.`, rows)
}

export async function handleResourceSend(u: TelegramUpdate, resourceId: string): Promise<void> {
  if (!(await chatAuthorized(u.chatId))) {
    void answerCallback(u, '🔒 فقط برای اعضای کلاس')
    return
  }
  const r = await db.resource.findUnique({ where: { id: resourceId } })
  if (!r) {
    void answerCallback(u, 'این منبع دیگر موجود نیست')
    return
  }
  const res = await sendStoredTelegramFile(u.chatId, r.filePath, r.fileName || r.title, {
    caption: `📚 <b>${escapeTelegramHtml(r.title)}</b>${r.description ? `\n${escapeTelegramHtml(r.description.slice(0, 300))}` : ''}`,
  })
  if (!res.ok) {
    await sendTelegramHtml(u.chatId, `فایل «${escapeTelegramHtml(r.title)}» ارسال نشد 🙈 ${escapeTelegramHtml(res.errorFa || '')}`)
  }
  void logBotEvent({ kind: 'info', title: `منبع ارسال شد: ${r.title}`, chatId: u.chatId })
}

/** اشتراک‌گذاری منبع با شاگرد خاص از پنل (۸۱) */
export async function shareResourceWithStudent(resourceId: string, studentId: string): Promise<TgActionResult> {
  const [r, student] = await Promise.all([
    db.resource.findUnique({ where: { id: resourceId } }),
    db.student.findUnique({ where: { id: studentId } }),
  ])
  if (!r) return { ok: false, errorFa: 'منبع پیدا نشد' }
  if (!student?.telegramChatId) return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }
  const res = await sendStoredTelegramFile(student.telegramChatId, r.filePath, r.fileName || r.title, {
    caption: `📚 <b>${escapeTelegramHtml(r.title)}</b> — از استاد\n${r.description ? escapeTelegramHtml(r.description.slice(0, 300)) : ''}`,
  })
  return res.ok ? { ok: true } : { ok: false, errorFa: res.errorFa }
}

/**
 * دور ۸۴ — صفحهٔ «📜 سابقهٔ تحویل‌ها» — آخرین تکالیفِ دارایِ تحویل با وضعیتِ
 * هر کدام (برگشتی/منتظرِ بررسی/بررسی‌شده + نمره) و یادداشتِ برگشت.
 * از منوی ربات (mn:subm) می‌آید؛ خروجیِ خالصِ html + ردیفِ دکمه — صفحه‌سازِ
 * bot-menu ناوبری را خودش می‌چیند.
 */
export async function renderSubmissionsScreen(
  studentId: string
): Promise<{ html: string; rows: TgKeyboardButton[][] }> {
  const tasks = await db.task.findMany({
    where: { studentId, submission: { isNot: null } },
    orderBy: { createdAt: 'desc' },
    take: 12,
    select: {
      id: true,
      title: true,
      status: true,
      submission: {
        select: { submittedAt: true, checkedAt: true, returnedAt: true, revisionNote: true, quality: true, attemptNo: true },
      },
    },
  })
  if (tasks.length === 0) {
    return { html: '📜 <b>سابقهٔ تحویل‌ها</b>\n\nهنوز چیزی تحویل نداده‌ای — اولین تکلیفت را از 📦 تحویل تکلیف بفرست.', rows: [] }
  }
  const lines: string[] = ['📜 <b>سابقهٔ تحویل‌ها</b> (تازه‌ترین اول):', '']
  const rows: TgKeyboardButton[][] = []
  for (const t of tasks) {
    const sub = t.submission
    const state =
      t.status === 'checked'
        ? sub?.quality != null
          ? `✅ بررسی‌شده — نمرهٔ ${faDigits(sub.quality)}/۵`
          : '✅ بررسی‌شده'
        : t.status === 'submitted'
          ? '📤 تحویل داده — منتظرِ بررسی'
          : sub?.returnedAt
            ? '↩️ برگشتی — نسخهٔ اصلاح‌شده بفرست'
            : '⏳ باز'
    const when = sub?.submittedAt ? ` — ${formatJalali(sub.submittedAt)}` : ''
    lines.push(`• ${state}\n  «${escapeTelegramHtml(t.title)}»${when}`)
    if (sub?.returnedAt && sub.revisionNote?.trim()) {
      lines.push(`  📝 ${escapeTelegramHtml(sub.revisionNote.trim().slice(0, 140))}`)
    }
    rows.push([{ text: `${t.title.length > 30 ? t.title.slice(0, 29) + '…' : t.title}`, callbackData: `tk:${t.id}` }])
  }
  lines.push('', '<i>روی هر عنوان بزن تا کارتِ کاملِ تکلیف (چک‌لیست/نمره/تحویل) باز شود.</i>')
  return { html: lines.join('\n'), rows }
}
