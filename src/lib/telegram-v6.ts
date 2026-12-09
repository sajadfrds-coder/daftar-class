import { db } from '@/lib/db'
import { randomBytes } from 'crypto'
import { getTelegram } from '@/lib/telegram'
import { getPublicBaseUrl } from '@/lib/settings'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import {
  sendTelegramHtml,
  answerCallback,
  escapeTelegramHtml,
  sendSessionConfirmation,
  sendSessionSurvey,
  sendTaskToTelegram,
  parseMinutesInput,
} from '@/lib/telegram'
import { logBotEvent, getBotFeatures } from '@/lib/bot-stats'
import { attachTaskToStudentDrive } from '@/lib/task-drive'
import { studentFinance } from '@/lib/finance'
import { faDigits, formatJalali, formatJalaliWithWeekday, jalaliToDate } from '@/lib/jalali'

/**
 * ربات تلگرام — نسخهٔ ۶: پنل مدیریت استاد داخل ربات
 *
 *   /panel  منوی مدیریت استاد:
 *     • ➕ شاگرد جدید      → ساخت شاگرد + لینک/کد اتصال تلگرام
 *     • 📅 ثبت کلاس        → انتخاب شاگرد، تاریخ/ساعت، مدت، موضوع
 *                            (کلاسِ آینده ← کارت تایید خودکار برای شاگرد؛
 *                             بعد از تایید شاگرد در پروفایلش ثبت می‌شود)
 *     • 📚 ثبت تکلیف       → عنوان + چک‌لیست + مهلت + کارت تلگرام
 *     • 💰 ثبت پرداخت      → پرداخت تاییدشده برای شاگرد
 *     • ⭐ ثبت نمره        → کارنامهٔ شاگرد
 *     • 👥 شاگردها          → فهرست + وضعیت اتصال تلگرام
 *     • 📥 منتظرهای امروز  → کلاس‌های امروز، تاییدهای در انتظار،
 *                            پرداخت‌های اعلامی، درخواست‌های تمدید
 *
 *   /finanzas  وضعیت مالی شاگرد (مانده، پرداخت‌ها، بسته‌ها)
 *
 * همهٔ وضعیت‌های این نسخه داخل همین ماژول است تا هسته دست‌نخورده بماند.
 * امنیت: همهٔ کارهای مدیریتی فقط از گفتگوی خودِ استاد (teacherChatId).
 */

// ————————— گفتگوهای باز نسخهٔ ۶ —————————

interface V6State {
  kind: 'student' | 'session' | 'task' | 'pay' | 'grade' | 'taskdue' | 'gmail'
  step: string
  studentId?: string
  /** تکلیفِ در حال تغییر مهلت (نسخهٔ ۱۱) */
  taskId?: string
  /** تاریخ جلسه (ISO) — وقتی ساعت هنوز پرسیده نشده */
  date?: string
  duration?: number
  title?: string
  at: number
}
const v6states = new Map<string, V6State>()
const V6_TTL = 12 * 60_000

function setState(chatId: string, s: Omit<V6State, 'at'>): void {
  v6states.set(chatId, { ...s, at: Date.now() })
  if (v6states.size > 100) {
    for (const [k, v] of v6states) if (Date.now() - v.at > V6_TTL) v6states.delete(k)
  }
}
function getState(chatId: string): V6State | null {
  const s = v6states.get(chatId)
  if (!s) return null
  if (Date.now() - s.at > V6_TTL) {
    v6states.delete(chatId)
    return null
  }
  return s
}
function dropState(chatId: string): void {
  v6states.delete(chatId)
}
function touchState(chatId: string): void {
  const s = v6states.get(chatId)
  if (s) s.at = Date.now()
}

const fmt = (n: number) => faDigits(Math.round(n).toLocaleString('en-US'))

/** ساعت و دقیقه به فارسی */
function hhmm(d: Date): string {
  return `${faDigits(String(d.getHours()).padStart(2, '0'))}:${faDigits(String(d.getMinutes()).padStart(2, '0'))}`
}

// ————————— گیت استاد —————————

async function isTeacherChat(chatId: string): Promise<boolean> {
  const t = await getTelegram()
  return Boolean(t?.teacherChatId && chatId === t.teacherChatId)
}

/** ضد-اسپم /panel برای غیراستادها — حداکثر یک پاسخ در ۲۴ ساعت */
const panelDeniedAt = new Map<string, number>()

// ————————— نرمال‌سازی عدد فارسی —————————

function faToLatinDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
}

// ————————— تاریخ/ساعت‌خوان فارسی —————————

/** روزهای هفتهٔ ایرانی — از بلند به کوتاه مرتب تا «شنبه» زیرمجموعهٔ «چهارشنبه» غلط نگرفود » */
const WEEKDAY_PATTERNS: [string, number][] = [
  ['چهارشنبه', 4],
  ['پنجشنبه', 5],
  ['سهشنبه', 3],
  ['یکشنبه', 1],
  ['دوشنبه', 2],
  ['شنبه', 0],
  ['جمعه', 6],
]

/** اندیس روزِ هفتهٔ ایرانی (۰=شنبه … ۶=جمعه) */
function persianWeekdayIndexOf(d: Date): number {
  return (d.getDay() + 1) % 7
}

/**
 * استخراج ساعت از متنِ بدونِ توکن‌های تاریخ.
 * «17»، «17:30»، «ساعت 9» → {h, m}
 */
function extractTime(clean: string): { h: number; m: number } | null {
  const hm = /(\d{1,2})\s*[:٫]\s*(\d{2})/.exec(clean)
  if (hm) {
    const h = parseInt(hm[1], 10)
    const m = parseInt(hm[2], 10)
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return { h, m }
  }
  const hOnly = /(?:^|\s)(\d{1,2})(?:\s|$)/.exec(clean)
  if (hOnly) {
    const h = parseInt(hOnly[1], 10)
    if (h >= 0 && h <= 23) return { h, m: 0 }
  }
  return null
}

/**
 * خواندن تاریخ/ساعت از متن فارسی استاد.
 * پشتیبانی: امروز | فردا | پس‌فردا | +N | روز هفته | 1404/9/18 | 1404-9-18 | 2026-12-08
 * خروجی: { date } + hasTime (ساعت در متن بود یا نه)
 *   اگر فقط تاریخ بود → date روی ساعت ۱۲ ظهر (hasTime=false، بعداً ساعت پرسیده می‌شود)
 *   اگر تاریخ پیدا نشد → null
 */
export function parsePersianDateTime(raw: string, now = new Date()): { date: Date; hasTime: boolean } | null {
  let text = faToLatinDigits(String(raw || ''))
    .replace(/\u200c/g, '') // ZWNJ — «سه‌شنبه» → «سهشنبه»
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[،,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // ——— ساعت را جدا می‌کنیم (بعد از پاک‌کردن توکن‌های تاریخ) ———
  const timeOnText = text
    .replace(/\d{2,4}\/\d{1,2}\/\d{1,2}/g, ' ')
    .replace(/\d{4}-\d{1,2}-\d{1,2}/g, ' ')
    .replace(/\+\d{1,2}/g, ' ')
  const time = extractTime(timeOnText)

  // ——— روزِ پایه ———
  let day: Date | null = null

  const rel = /(?:^|\s)(امروز|فردا|پس\s*فردا)(?:\s|$)/.exec(text)
  const plus = /(?:^|\s)\+(\d{1,2})(?:\s|$)/.exec(text)
  const jalaali = /(\d{2,4})\/(\d{1,2})\/(\d{1,2})/.exec(text)
  const greg = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text)

  if (rel) {
    const n = rel[1] === 'امروز' ? 0 : rel[1] === 'فردا' ? 1 : 2
    day = new Date(now)
    day.setDate(day.getDate() + n)
  } else if (plus) {
    const n = Math.min(60, parseInt(plus[1], 10))
    day = new Date(now)
    day.setDate(day.getDate() + n)
  } else if (jalaali) {
    let jy = parseInt(jalaali[1], 10)
    if (jy < 100) jy += 1400
    const jm = parseInt(jalaali[2], 10)
    const jd = parseInt(jalaali[3], 10)
    if (jm >= 1 && jm <= 12 && jd >= 1 && jd <= 31) day = jalaliToDate(jy, jm, jd)
  } else if (greg) {
    const gy = parseInt(greg[1], 10)
    const gm = parseInt(greg[2], 10)
    const gd = parseInt(greg[3], 10)
    if (gm >= 1 && gm <= 12 && gd >= 1 && gd <= 31) day = new Date(gy, gm - 1, gd, 12, 0, 0)
  } else {
    // روز هفته — نزدیک‌ترین روزِ آینده (یا امروز اگر ساعتش هنوز نگذشته)
    const wd = (() => {
      for (const [name, idx] of WEEKDAY_PATTERNS) if (text.includes(name)) return idx
      return null
    })()
    if (wd !== null) {
      const today = new Date(now)
      for (let i = 0; i < 8; i++) {
        const cand = new Date(today)
        cand.setDate(cand.getDate() + i)
        if (persianWeekdayIndexOf(cand) !== wd) continue
        if (i === 0 && time && cand.getHours() > time.h) continue // امروز ولی ساعتش گذشته
        day = cand
        break
      }
    }
  }

  if (!day) return null

  const date = new Date(day)
  if (time) {
    date.setHours(time.h, time.m, 0, 0)
  } else {
    date.setHours(12, 0, 0, 0)
  }
  return { date, hasTime: Boolean(time) }
}

/** فقط ساعت — برای گامِ «ساعت چند؟» */
export function parseTimeOnly(raw: string): { h: number; m: number } | null {
  const text = faToLatinDigits(String(raw || '')).replace(/[،,]/g, ' ')
  return extractTime(text)
}

// ————————— مسیر اصلی پیام متنی —————————

/**
 * نقطهٔ ورود پیام‌های متنی نسخهٔ ۶ (دستور /panel و /finanzas + گفتگوهای باز).
 * اگر مدیریت کرد true برمی‌گرداند و processUpdate ادامه نمی‌دهد.
 */
export async function handleV6Text(u: TelegramUpdate): Promise<boolean> {
  const text = u.text.trim()
  const isCommand = text.startsWith('/')

  // ——— گفتگوی باز ———
  const st = getState(u.chatId)
  if (st && !isCommand) {
    touchState(u.chatId)
    return await handleStepText(u, st, text)
  }
  if (st && isCommand && !/^\/(panel|finanzas)\b/i.test(text)) dropState(u.chatId)

  // ——— دستورها ———
  if (/^\/(panel|admin|پنل|مدیریت)\b/i.test(text)) return await cmdPanel(u)
  if (/^\/(finanzas|finance|مالی)\b/i.test(text)) return await cmdFinanzas(u)
  return false
}

// ————————— دکمه‌های شیشه‌ای نسخهٔ ۶ —————————

export async function handleV6Callback(u: TelegramUpdate, data: string): Promise<boolean> {
  if (!data.startsWith('v6:')) return false

  // ——— همهٔ کارهای پنل فقط برای استاد ———
  if (!(await isTeacherChat(u.chatId))) {
    void answerCallback(u, '🔒 فقط استاد')
    return true
  }

  if (data === 'v6:menu') {
    void answerCallback(u)
    await sendPanelMenu(u)
    return true
  }
  if (data === 'v6:student_new') {
    void answerCallback(u)
    await startStudentFlow(u)
    return true
  }
  if (data === 'v6:session_new') {
    void answerCallback(u)
    await pickStudentFor(u, 'session')
    return true
  }
  if (data === 'v6:task_new') {
    void answerCallback(u)
    await pickStudentFor(u, 'task')
    return true
  }
  if (data === 'v6:pay_new') {
    void answerCallback(u)
    await pickStudentFor(u, 'pay')
    return true
  }
  if (data === 'v6:grade_new') {
    void answerCallback(u)
    await pickStudentFor(u, 'grade')
    return true
  }
  if (data === 'v6:students') {
    void answerCallback(u)
    await listStudents(u)
    return true
  }
  // ——— تکالیف باز: فهرست + تغییر مهلت + تحویل‌شده (نسخهٔ ۱۱) ———
  if (data === 'v6:tasks') {
    void answerCallback(u, 'در حال آماده‌سازی…')
    await listOpenTasks(u)
    return true
  }
  const tdue = /^v6:tdue:(.+)$/.exec(data)
  if (tdue) {
    void answerCallback(u)
    setState(u.chatId, { kind: 'taskdue', step: 'date', taskId: tdue[1] })
    await sendTelegramHtml(
      u.chatId,
      [
        '⏰ <b>مهلت جدید این تکلیف؟</b>',
        'مثلاً: <code>جمعه</code> · <code>فردا</code> · <code>+2</code> (۲ روز دیگر) · <code>1404/9/20</code> · <code>بدون</code>',
      ].join('\n')
    )
    return true
  }
  const tdone = /^v6:tdone:(.+)$/.exec(data)
  if (tdone) {
    void answerCallback(u, 'در حال ثبت…')
    const task = await db.task.findUnique({ where: { id: tdone[1] }, include: { student: { select: { name: true } } } })
    if (!task) { await sendTelegramHtml(u.chatId, 'این تکلیف پیدا نشد 🤔'); return true }
    await db.task.update({ where: { id: task.id }, data: { status: 'checked' } })
    await db.taskEdit.create({ data: { taskId: task.id, summary: 'از ربات «تحویل‌شده» علامت خورد' } }).catch(() => {})
    await sendTelegramHtml(u.chatId, `✅ تکلیف «<b>${escapeTelegramHtml(task.title)}</b>» برای ${escapeTelegramHtml(task.student.name)} تحویل‌شده/بررسی‌شده ثبت شد.`)
    await listOpenTasks(u)
    return true
  }
  // ——— جیمیل شاگرد برای درایو (نسخهٔ ۱۱) ———
  if (data === 'v6:gmail') {
    void answerCallback(u)
    await pickStudentFor(u, 'gmail')
    return true
  }
  if (data === 'v6:today') {
    void answerCallback(u, 'در حال آماده‌سازی…')
    await todayInbox(u)
    return true
  }

  // انتخاب شاگرد برای یک جریان
  const sp = /^v6:spick:(student|session|task|pay|grade|gmail):(.+)$/.exec(data)
  if (sp) {
    void answerCallback(u)
    await studentPicked(u, sp[1], sp[2])
    return true
  }

  // مدت سریع جلسه
  const dur = /^v6:sdur:(\d+|custom)$/.exec(data)
  if (dur) {
    if (dur[1] === 'custom') {
      void answerCallback(u)
      const st = getState(u.chatId)
      if (!st || st.kind !== 'session') return true
      st.step = 'duration_text'
      await sendTelegramHtml(u.chatId, 'مدت کلاس را به دقیقه بنویس — مثلاً <code>45</code> یا «۱.۵ ساعت».')
      return true
    }
    void answerCallback(u, 'در حال ثبت…')
    await sessionDurationChosen(u, parseInt(dur[1], 10))
    return true
  }

  // ارسال دوبارهٔ کارت تایید وقت
  const rc = /^v6:reconfirm:(.+)$/.exec(data)
  if (rc) {
    void answerCallback(u, 'در حال ارسال…')
    await reconfirmSession(u, rc[1])
    return true
  }

  return true
}

// ————————— /panel — منوی مدیریت استاد —————————

async function cmdPanel(u: TelegramUpdate): Promise<boolean> {
  const t = await getTelegram()
  if (!t?.teacherChatId) {
    // ربات هست ولی گفتگوی استاد وصل نیست — راهنمای اتصال
    await sendTelegramHtml(
      u.chatId,
      [
        '🔒 پنل مدیریت فقط برای گفتگوی استاد فعال است.',
        'اگر استادی، از تنظیمات ربات در پنل «دفتر کلاس» این آیدی را به‌عنوان گفتگوی استاد ثبت کن:',
        `<code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n')
    )
    return true
  }
  if (!(await isTeacherChat(u.chatId))) {
    // ضد-اسپم: غریبه‌ها حداکثر یک پاسخ در ۲۴ ساعت می‌گیرند
    const last = panelDeniedAt.get(u.chatId) || 0
    if (Date.now() - last > 24 * 3600_000) {
      panelDeniedAt.set(u.chatId, Date.now())
      await sendTelegramHtml(u.chatId, '🔒 این دستور فقط برای استاد است.')
    }
    return true
  }
  await sendPanelMenu(u)
  return true
}

async function sendPanelMenu(u: TelegramUpdate): Promise<void> {
  await sendTelegramHtml(
    u.chatId,
    [
      '🧑‍🏫 <b>پنل مدیریت دفتر کلاس</b>',
      'همهٔ کارهای روزمره از همین‌جا — بدون بازکردن پنل وب:',
    ].join('\n'),
    {
      keyboard: [
        [
          { text: '➕ شاگرد جدید', callbackData: 'v6:student_new' },
          { text: '📅 ثبت کلاس', callbackData: 'v6:session_new' },
        ],
        [
          { text: '📚 ثبت تکلیف', callbackData: 'v6:task_new' },
          { text: '💰 ثبت پرداخت', callbackData: 'v6:pay_new' },
        ],
        [
          { text: '⭐ ثبت نمره', callbackData: 'v6:grade_new' },
          { text: '👥 شاگردها', callbackData: 'v6:students' },
        ],
        [
          { text: '📋 تکالیف باز', callbackData: 'v6:tasks' },
          { text: '📧 جیمیل شاگرد', callbackData: 'v6:gmail' },
        ],
        [{ text: '📥 منتظرهای امروز', callbackData: 'v6:today' }],
      ],
    }
  )
}

// ————————— انتخاب شاگرد برای یک جریان —————————

const FLOW_LABEL: Record<string, string> = {
  session: 'ثبت کلاس',
  task: 'ثبت تکلیف',
  pay: 'ثبت پرداخت',
  grade: 'ثبت نمره',
  gmail: 'ثبت جیمیل شاگرد (برای درایو)',
}

async function pickStudentFor(u: TelegramUpdate, kind: 'session' | 'task' | 'pay' | 'grade' | 'gmail'): Promise<void> {
  const students = await db.student.findMany({
    where: { archived: false },
    orderBy: { name: 'asc' },
    take: 24,
    select: { id: true, name: true, level: true },
  })
  if (students.length === 0) {
    await sendTelegramHtml(u.chatId, 'هنوز شاگردی ثبت نشده — اول «➕ شاگرد جدید» را بزن.', {
      keyboard: [[{ text: '➕ شاگرد جدید', callbackData: 'v6:student_new' }]],
    })
    return
  }
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < students.length; i += 2) {
    rows.push(
      students.slice(i, i + 2).map((s) => ({
        text: s.name.length > 24 ? s.name.slice(0, 23) + '…' : s.name,
        callbackData: `v6:spick:${kind}:${s.id}`,
      }))
    )
  }
  await sendTelegramHtml(u.chatId, `${FLOW_LABEL[kind]} — برای <b>کدام شاگرد</b>؟`, { keyboard: rows })
}

async function studentPicked(u: TelegramUpdate, kind: string, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student || student.archived) {
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔 دوباره از /panel شروع کن.')
    return
  }
  if (kind === 'session') {
    setState(u.chatId, { kind: 'session', step: 'datetime', studentId })
    await sendTelegramHtml(
      u.chatId,
      [
        `📅 <b>ثبت کلاس برای ${escapeTelegramHtml(student.name)}</b>`,
        '',
        'تاریخ و ساعت را بنویس — مثلاً:',
        '• <code>فردا 17</code> یا <code>فردا ساعت 17:30</code>',
        '• <code>شنبه 16</code> · <code>چهارشنبه 18:30</code>',
        '• <code>1404/9/18 17</code> · <code>+3 17</code> (۳ روز دیگر)',
        '• <code>امروز 15</code> (کلاسِ برگزارشدهٔ امروز)',
        '',
        'کلاسِ آینده ← کارت تایید برای شاگرد می‌رود و با تاییدش در پروفایلش ثبت می‌شود.',
      ].join('\n')
    )
    return
  }
  if (kind === 'task') {
    setState(u.chatId, { kind: 'task', step: 'title', studentId })
    await sendTelegramHtml(u.chatId, `📚 <b>ثبت تکلیف برای ${escapeTelegramHtml(student.name)}</b>\n\nعنوان تکلیف را بنویس — مثلاً: «تمرین فعل‌های ارگانیک»`)
    return
  }
  if (kind === 'pay') {
    setState(u.chatId, { kind: 'pay', step: 'amount', studentId })
    const f = await studentFinance(student.id).catch(() => null)
    const debtLine = f ? (f.debt > 0 ? `\n💰 ماندهٔ حساب او: <b>${fmt(f.debt)} تومان</b>` : '\n✅ حساب او تسویه است') : ''
    await sendTelegramHtml(u.chatId, `💳 <b>ثبت پرداخت برای ${escapeTelegramHtml(student.name)}</b>${debtLine}\n\nمبلغ را به تومان بنویس (فقط عدد).`)
    return
  }
  if (kind === 'grade') {
    setState(u.chatId, { kind: 'grade', step: 'title', studentId })
    await sendTelegramHtml(u.chatId, `⭐ <b>ثبت نمره برای ${escapeTelegramHtml(student.name)}</b>\n\nعنوان را بنویس — مثلاً: «آزمون واحد ۳» یا «مکالمهٔ هفتگی»`)
    return
  }
  if (kind === 'gmail') {
    setState(u.chatId, { kind: 'gmail', step: 'email', studentId })
    await sendTelegramHtml(
      u.chatId,
      [
        `📧 <b>جیمیل ${escapeTelegramHtml(student.name)} برای گوگل درایو</b>`,
        student.email ? `جیمیل فعلی: <code>${escapeTelegramHtml(student.email)}</code>` : 'هنوز جیمیلی ثبت نشده.',
        '',
        'جیمیلش را بنویس — تکالیف به‌صورت خودکار در درایو خودش ساخته و هم‌رسان می‌شود. برای حذف «بدون» بفرست.',
      ].join('\n')
    )
    return
  }
}

// ————————— گام‌های متنی همهٔ جریان‌ها —————————

async function handleStepText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  // ——— شاگرد جدید ———
  if (st.kind === 'student') {
    if (st.step === 'name') return await studentNameText(u, st, text)
    if (st.step === 'level') return await studentLevelText(u, st, text)
    return false
  }
  // ——— جلسه ———
  if (st.kind === 'session') {
    if (st.step === 'datetime') return await sessionDatetimeText(u, st, text)
    if (st.step === 'time') return await sessionTimeText(u, st, text)
    if (st.step === 'duration_text') return await sessionDurationText(u, st, text)
    if (st.step === 'topics') return await sessionTopicsText(u, st, text)
    return false
  }
  // ——— تکلیف ———
  if (st.kind === 'task') {
    if (st.step === 'title') return await taskTitleText(u, st, text)
    if (st.step === 'items') return await taskItemsText(u, st, text)
    if (st.step === 'due') return await taskDueText(u, st, text)
    return false
  }
  // ——— پرداخت ———
  if (st.kind === 'pay') {
    if (st.step === 'amount') return await payAmountText(u, st, text)
    if (st.step === 'note') return await payNoteText(u, st, text)
    return false
  }
  // ——— نمره ———
  if (st.kind === 'grade') {
    if (st.step === 'title') return await gradeTitleText(u, st, text)
    if (st.step === 'score') return await gradeScoreText(u, st, text)
    return false
  }
  // ——— تغییر مهلت تکلیف (نسخهٔ ۱۱) ———
  if (st.kind === 'taskdue') {
    if (st.step === 'date') return await taskDueEditText(u, st, text)
    return false
  }
  // ——— جیمیل شاگرد (نسخهٔ ۱۱) ———
  if (st.kind === 'gmail') {
    if (st.step === 'email') return await gmailEmailText(u, st, text)
    return false
  }
  return false
}

// ——— جریان ۱: شاگرد جدید ———

async function startStudentFlow(u: TelegramUpdate): Promise<void> {
  setState(u.chatId, { kind: 'student', step: 'name' })
  await sendTelegramHtml(u.chatId, '➕ <b>شاگرد جدید</b>\n\nنام و نام‌خانوادگی شاگرد را بنویس:')
}

async function studentNameText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const name = text.trim().slice(0, 80)
  if (name.length < 3) {
    await sendTelegramHtml(u.chatId, 'نام کامل نیست — دوباره بفرست 🙂')
    return true
  }
  st.title = name
  st.step = 'level'
  await sendTelegramHtml(u.chatId, `سطحِ ${escapeTelegramHtml(name)} چست؟ (مثلاً <code>A1</code>، <code>B2</code>)\nاگر نمی‌دانی «بی‌سطح» بفرست.`)
  return true
}

async function studentLevelText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const level = /بی.?سطح|بدون|ندارم|-/i.test(text) ? null : text.trim().slice(0, 20) || null
  dropState(u.chatId)

  // استادِ باز (حالت چند-استاد) — شاگرد به او وصل می‌شود تا در پنل دیده شود
  const { ensureDefaultTeacher } = await import('@/lib/teachers')
  await ensureDefaultTeacher().catch(() => {})
  const open = await db.teacher.findFirst({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })

  const student = await db.student.create({
    data: {
      name: st.title!,
      level,
      teacherId: open?.id ?? null,
      token: randomBytes(10).toString('hex'),
      parentToken: randomBytes(16).toString('hex'),
    },
  })

  const origin = (await getPublicBaseUrl()) || ''
  const bot = await import('@/lib/telegram').then((m) => m.getBotUsername()).catch(() => null)
  const studentLink = origin ? `${origin}/?s=${student.token}` : null
  const deepLink = bot ? `https://t.me/${bot}?start=${student.token}` : null
  const parentDeep = bot ? `https://t.me/${bot}?start=p-${student.parentToken}` : null

  const lines = [
    `✅ <b>${escapeTelegramHtml(student.name)}</b> به پنل اضافه شد${level ? ` (سطح ${escapeTelegramHtml(level)})` : ''}.`,
    '',
    '<b>اتصال اعلان‌های تلگرام:</b>',
    deepLink
      ? `۱. این لینک را برایش بفرست — با یک ضربه وصل می‌شود:\n${escapeTelegramHtml(deepLink)}`
      : `۱. شاگرد به ربات این را بفرستد: <code>/start ${student.token}</code>`,
    'یا آیدی عددی‌اش را بگیر و در پروفایلش در پنل ثبت کن.',
    '',
    '<b>لینک پنل شخصی شاگرد (وب):</b>',
    studentLink ? escapeTelegramHtml(studentLink) : 'از پنل استاد ← شاگردها ← جزئیات',
    '',
    '<b>گزارش والدین:</b>',
    parentDeep ? `لینک والد: ${escapeTelegramHtml(parentDeep)}` : `<code>/start p-${student.parentToken}</code>`,
  ]
  await sendTelegramHtml(u.chatId, lines.join('\n'), {
    keyboard: [[{ text: '📅 ثبت اولین کلاس', callbackData: 'v6:session_new' }]],
  })
  void logBotEvent({ kind: 'info', title: `شاگرد جدید از ربات: ${student.name}`, chatId: u.chatId, studentId: student.id })
  return true
}

// ——— جریان ۲: ثبت کلاس ———

async function sessionDatetimeText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const parsed = parsePersianDateTime(text)
  if (!parsed) {
    await sendTelegramHtml(
      u.chatId,
      'نفهمیدم 🙈 مثلاً: <code>فردا 17</code> · <code>شنبه 16:30</code> · <code>1404/9/18 17</code> · <code>امروز 15</code>'
    )
    return true
  }
  if (!parsed.hasTime) {
    st.date = parsed.date.toISOString()
    st.step = 'time'
    await sendTelegramHtml(
      u.chatId,
      `${escapeTelegramHtml(formatJalaliWithWeekday(parsed.date))} — ساعت چند؟\nمثلاً <code>17</code> یا <code>17:30</code>`
    )
    return true
  }
  st.date = parsed.date.toISOString()
  return await askDuration(u, st, parsed.date)
}

async function sessionTimeText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const time = parseTimeOnly(text)
  if (!time) {
    await sendTelegramHtml(u.chatId, 'ساعت را فقط به عدد بفرست — مثلاً <code>17</code> یا <code>17:30</code>.')
    return true
  }
  const d = new Date(st.date!)
  d.setHours(time.h, time.m, 0, 0)
  st.date = d.toISOString()
  return await askDuration(u, st, d)
}

async function askDuration(u: TelegramUpdate, st: V6State, date: Date): Promise<boolean> {
  st.step = 'duration'
  await sendTelegramHtml(
    u.chatId,
    `✅ ${escapeTelegramHtml(formatJalaliWithWeekday(date))} — ساعت ${hhmm(date)}\n\nمدت کلاس چند دقیقه است؟`,
    {
      keyboard: [
        [
          { text: '۴۵ دقیقه', callbackData: 'v6:sdur:45' },
          { text: '۶۰ دقیقه', callbackData: 'v6:sdur:60' },
        ],
        [
          { text: '۹۰ دقیقه', callbackData: 'v6:sdur:90' },
          { text: '۱۲۰ دقیقه', callbackData: 'v6:sdur:120' },
        ],
        [{ text: '✍️ عدد دیگری می‌نویسم', callbackData: 'v6:sdur:custom' }],
      ],
    }
  )
  return true
}

async function sessionDurationChosen(u: TelegramUpdate, minutes: number): Promise<boolean> {
  const st = getState(u.chatId)
  if (!st || st.kind !== 'session' || st.step !== 'duration') return true
  st.duration = minutes
  st.step = 'topics'
  await sendTelegramHtml(u.chatId, 'موضوع کلاس را بنویس — مثلاً: «گذرنامهٔ واحد ۵ + مکالمهٔ رستوران»')
  return true
}

async function sessionDurationText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const minutes = parseMinutesInput(text)
  if (!minutes || minutes < 5 || minutes > 600) {
    await sendTelegramHtml(u.chatId, 'مدت را به دقیقه بفرست — مثلاً <code>75</code> یا «۱.۵ ساعت».')
    return true
  }
  return await sessionDurationChosen(u, minutes)
}

async function sessionTopicsText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const topics = text.trim().slice(0, 500)
  if (topics.length < 2) {
    await sendTelegramHtml(u.chatId, 'موضوع کلاس را کوتاه بنویس 🙏')
    return true
  }
  dropState(u.chatId)

  const student = await db.student.findUnique({ where: { id: st.studentId! } })
  if (!student) {
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔')
    return true
  }
  const date = new Date(st.date!)
  const duration = st.duration || 60
  const session = await db.session.create({
    data: {
      studentId: student.id,
      date,
      durationMin: duration,
      topics,
      status: 'held',
      billable: true,
    },
  })

  const when = `${escapeTelegramHtml(formatJalaliWithWeekday(date))} ساعت ${hhmm(date)}`
  const isFuture = date.getTime() > Date.now()

  if (isFuture) {
    // ——— کلاسِ آینده: کارت تایید خودکار — بعد از تایید شاگرد در پروفایلش ثبت می‌شود ———
    const r = await sendSessionConfirmation(session.id).catch(() => null)
    if (r?.ok) {
      await sendTelegramHtml(
        u.chatId,
        [
          `✅ کلاسِ ${escapeTelegramHtml(student.name)} ثبت شد: ${when} (${faDigits(duration)} دقیقه).`,
          '',
          '📨 کارت تایید برایش ارسال شد — بعد از تاییدِ او در پروفایلش ثبت می‌شود؛ نتیجه همان‌جا به تو می‌آید.',
        ].join('\n'),
        { keyboard: [[{ text: '📤 ارسال دوبارهٔ کارت تایید', callbackData: `v6:reconfirm:${session.id}` }]] }
      )
    } else {
      const bot = await import('@/lib/telegram').then((m) => m.getBotUsername()).catch(() => null)
      const deep = bot ? `https://t.me/${bot}?start=${student.token}` : `/start ${student.token}`
      await sendTelegramHtml(
        u.chatId,
        [
          `✅ کلاسِ ${escapeTelegramHtml(student.name)} ثبت شد: ${when} (${faDigits(duration)} دقیقه).`,
          '',
          '⚠️ کارت تایید ارسال نشد — این شاگرد هنوز تلگرامش را وصل نکرده.',
          `این لینک را برایش بفرست تا وصل شود، بعد «ارسال دوباره» را بزن:\n${escapeTelegramHtml(deep)}`,
        ].join('\n'),
        { keyboard: [[{ text: '📤 ارسال دوبارهٔ کارت تایید', callbackData: `v6:reconfirm:${session.id}` }]] }
      )
    }
  } else {
    // ——— کلاسِ برگزارشده: خلاصه + نظرسنجی (همان رفتار پنل) ———
    const features = await getBotFeatures()
    if (student.telegramChatId) {
      if (features.autoSessionSummary) {
        void sendTelegramHtml(
          student.telegramChatId,
          [
            '<b>📓 کلاس امروز ثبت شد</b>',
            '',
            `موضوع: ${escapeTelegramHtml(topics.slice(0, 300))}`,
            `مدت: ${faDigits(duration)} دقیقه`,
            '',
            'مرور امروز را فراموش نکن 🌻',
          ].join('\n')
        )
      }
      if (features.sessionSurvey) void sendSessionSurvey(session.id).catch(() => {})
    }
    await sendTelegramHtml(
      u.chatId,
      `✅ کلاسِ برگزارشدهٔ ${escapeTelegramHtml(student.name)} ثبت شد: ${when} (${faDigits(duration)} دقیقه).`
    )
  }
  void logBotEvent({ kind: 'info', title: `ثبت کلاس از ربات: ${student.name} — ${formatJalali(date)}`, chatId: u.chatId, studentId: student.id, detail: topics.slice(0, 120) })
  return true
}

async function reconfirmSession(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔')
    return
  }
  const r = await sendSessionConfirmation(sessionId).catch(() => null)
  await sendTelegramHtml(
    u.chatId,
    r?.ok
      ? `📨 کارت تایید دوباره برای ${escapeTelegramHtml(session.student.name)} ارسال شد.`
      : `⚠️ ارسال نشد: ${escapeTelegramHtml(r?.errorFa || 'شاگرد هنوز تلگرامش را وصل نکرده')}`
  )
}

// ——— جریان ۳: ثبت تکلیف ———

async function taskTitleText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const title = text.trim().slice(0, 200)
  if (title.length < 2) {
    await sendTelegramHtml(u.chatId, 'عنوان تکلیف را بنویس 🙏')
    return true
  }
  st.title = title
  st.step = 'items'
  await sendTelegramHtml(
    u.chatId,
    [
      `عنوان ثبت شد: <b>${escapeTelegramHtml(title)}</b>`,
      '',
      'حالا مواردِ چک‌لیست را هر خط یکی بنویس:',
      '<code>لغت‌های صفحهٔ ۳۰</code>\n<code>تمرین شنیداری واحد ۵</code>\n<code>۵ جمله با pretérito</code>',
      '',
      'اگر چک‌لیست نمی‌خواهی «بدون» بفرست.',
    ].join('\n')
  )
  return true
}

async function taskItemsText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const items = /بی.?چک|بدون/i.test(text)
    ? []
    : text
        .split('\n')
        .map((l) => l.replace(/^[-•*]\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 15)
  if (items.length === 0 && !/بی.?چک|بدون/i.test(text)) {
    await sendTelegramHtml(u.chatId, 'هر مورد را در یک خط بنویس — یا «بدون» برای تکلیفِ بدون چک‌لیست.')
    return true
  }
  st.step = 'due'
  // آیتم‌ها را موقت در title نگه نمی‌داریم — state را با JSON گسترش می‌دهیم
  ;(st as V6State & { items?: string[] }).items = items
  await sendTelegramHtml(
    u.chatId,
    [
      items.length > 0 ? `${faDigits(items.length)} مورد ثبت شد ✅` : 'بدون چک‌لیست ثبت شد ✅',
      '',
      'مهلت تحویل؟ مثلاً <code>جمعه</code> · <code>فردا</code> · <code>1404/9/20</code>',
      'برای بدون مهلت «بدون» بفرست.',
    ].join('\n')
  )
  return true
}

async function taskDueText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  let dueDate: Date | null = null
  if (!/بی.?مهلت|بدون|ندارم/i.test(text)) {
    const parsed = parsePersianDateTime(text)
    if (!parsed) {
      await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 مثلاً <code>جمعه</code> یا <code>فردا</code> یا <code>1404/9/20</code> — یا «بدون» برای بدون مهلت.')
      return true
    }
    dueDate = parsed.date
    if (!parsed.hasTime) dueDate.setHours(23, 59, 0, 0)
    else dueDate.setSeconds(0, 0)
  }
  dropState(u.chatId)

  const student = await db.student.findUnique({ where: { id: st.studentId! } })
  if (!student) {
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔')
    return true
  }
  const items = ((st as V6State & { items?: string[] }).items || []).map((t, order) => ({ text: t, order }))
  const task = await db.task.create({
    data: {
      studentId: student.id,
      title: st.title!,
      dueDate,
      items: { create: items },
    },
  })
  await db.taskEdit.create({ data: { taskId: task.id, summary: 'تکلیف از ربات ساخته شد' } }).catch(() => {})

  // کارت تلگرام (چک‌لیست + تایمر + تحویل تعاملی)
  let cardLine = ''
  if (student.telegramChatId) {
    const r = await sendTaskToTelegram(task.id).catch(() => null)
    cardLine = r?.ok ? 'کارتش همین حالا در تلگرامش رسید 📨' : `کارت ارسال نشد: ${escapeTelegramHtml(r?.errorFa || '')}`
  } else {
    const bot = await import('@/lib/telegram').then((m) => m.getBotUsername()).catch(() => null)
    const deep = bot ? `https://t.me/${bot}?start=${student.token}` : `/start ${student.token}`
    cardLine = `این شاگرد هنوز تلگرامش وصل نیست — این لینک را برایش بفرست:\n${escapeTelegramHtml(deep)}`
  }

  // 📄 گوگل درایو (نسخهٔ ۱۱): اگر درایو وصل و جیمیل شاگرد ثبت شده باشد،
  // سند تکلیف در درایو خودش ساخته و هم‌رسان می‌شود — نتیجه بعداً همین‌جا می‌آید.
  const driveNote = await attachTaskToStudentDrive(task.id).catch(() => null)
  const driveLine = driveNote?.ok && driveNote.link
    ? `📄 در درایو شاگرد ساخته شد: ${escapeTelegramHtml(driveNote.link)}`
    : driveNote?.reason
      ? `📄 درایو: ${escapeTelegramHtml(driveNote.reason)}`
      : ''

  await sendTelegramHtml(
    u.chatId,
    [
      `📚 تکلیف «<b>${escapeTelegramHtml(task.title)}</b>» برای ${escapeTelegramHtml(student.name)} ثبت شد ✅`,
      items.length > 0 ? `${faDigits(items.length)} مورد چک‌لیست` : 'بدون چک‌لیست',
      dueDate ? `مهلت: ${escapeTelegramHtml(formatJalaliWithWeekday(dueDate))}` : 'بدون مهلت',
      '',
      cardLine,
      ...(driveLine ? ['', driveLine] : []),
    ].join('\n')
  )
  void logBotEvent({ kind: 'info', title: `ثبت تکلیف از ربات: ${student.name} — ${task.title}`, chatId: u.chatId, studentId: student.id })
  return true
}

// ——— جریان ۴: ثبت پرداخت (تاییدشده) ———

async function payAmountText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const num = faToLatinDigits(text).replace(/[^0-9]/g, '')
  const amount = Number(num)
  if (!num || !amount || amount < 1000) {
    await sendTelegramHtml(u.chatId, 'مبلغ را فقط به عدد بفرست — مثلاً <code>500000</code>.')
    return true
  }
  ;(st as V6State & { amount?: number }).amount = amount
  st.step = 'note'
  await sendTelegramHtml(u.chatId, `✅ ${fmt(amount)} تومان.\nیادداشتی دارد؟ (مثلاً «نقدی» یا «کارت به کارت») — یا «بی‌یادداشت» بفرست.`)
  return true
}

async function payNoteText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const note = /بی.?یادداشت|بدون/i.test(text) ? null : text.trim().slice(0, 200) || null
  dropState(u.chatId)
  const amount = ((st as V6State & { amount?: number }).amount || 0) as number

  const student = await db.student.findUnique({ where: { id: st.studentId! } })
  if (!student) {
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔')
    return true
  }
  await db.payment.create({
    data: {
      studentId: student.id,
      teacherId: student.teacherId,
      amount,
      status: 'approved',
      source: 'telegram',
      kind: 'tuition',
      note,
      paidAt: new Date(),
    },
  })
  // رسید برای شاگرد
  if (student.telegramChatId) {
    void sendTelegramHtml(
      student.telegramChatId,
      `💳 پرداخت <b>${fmt(amount)} تومان</b> توسط استاد ثبت شد ✅\n${note ? `(${escapeTelegramHtml(note)})` : ''}\nسپاس از شما! 🌻`
    ).catch(() => {})
  }
  const f = await studentFinance(student.id).catch(() => null)
  const balanceLine = f ? (f.debt > 0 ? `\n💰 ماندهٔ حساب ${escapeTelegramHtml(student.name)}: <b>${fmt(f.debt)} تومان</b>` : '\n✅ حسابش تسویه است') : ''
  await sendTelegramHtml(
    u.chatId,
    `✅ پرداخت <b>${fmt(amount)} تومان</b> برای ${escapeTelegramHtml(student.name)} ثبت شد.${balanceLine}`
  )
  void logBotEvent({ kind: 'info', title: `ثبت پرداخت از ربات: ${student.name} — ${amount}`, chatId: u.chatId, studentId: student.id })
  return true
}

// ——— جریان ۵: ثبت نمره ———

async function gradeTitleText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const title = text.trim().slice(0, 200)
  if (title.length < 2) {
    await sendTelegramHtml(u.chatId, 'عنوان را بنویس — مثلاً «آزمون واحد ۳» 🙏')
    return true
  }
  st.title = title
  st.step = 'score'
  await sendTelegramHtml(u.chatId, `⭐ نمرهٔ «${escapeTelegramHtml(title)}» چقدر شد؟\nمثلاً <code>17.5</code> یا <code>17.5 از 25</code>`)
  return true
}

async function gradeScoreText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const latin = faToLatinDigits(text).replace(/[٫]/g, '.')
  const m = /(\d+(?:\.\d+)?)\s*(?:از|\/|از\s*ایراد)?\s*(\d+(?:\.\d+)?)?/.exec(latin)
  if (!m) {
    await sendTelegramHtml(u.chatId, 'نمره را عددی بفرست — مثلاً <code>17.5</code> یا <code>16 از 20</code>.')
    return true
  }
  const score = parseFloat(m[1])
  const maxScore = m[2] ? parseFloat(m[2]) : 20
  if (isNaN(score) || score < 0 || score > maxScore || maxScore <= 0 || maxScore > 1000) {
    await sendTelegramHtml(u.chatId, 'نمره یا بارم معتبر نیست — مثلاً <code>17.5</code> یا <code>16 از 20</code>.')
    return true
  }
  dropState(u.chatId)

  const student = await db.student.findUnique({ where: { id: st.studentId! } })
  if (!student) {
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔')
    return true
  }
  await db.gradeEntry.create({
    data: {
      studentId: student.id,
      title: st.title!,
      score,
      maxScore,
      kind: 'exam',
    },
  })
  if (student.telegramChatId) {
    void sendTelegramHtml(
      student.telegramChatId,
      `⭐ نمرهٔ «<b>${escapeTelegramHtml(st.title!)}</b>»: <b>${faDigits(score)}/${faDigits(maxScore)}</b> ثبت شد.\n${score / maxScore >= 0.8 ? '¡Excelente! آفرین 🎉' : 'ادامه بده، در حال پیشرفتی 🌻'}`
    ).catch(() => {})
  }
  await sendTelegramHtml(u.chatId, `✅ نمرهٔ «${escapeTelegramHtml(st.title!)}» برای ${escapeTelegramHtml(student.name)} ثبت شد: <b>${faDigits(score)}/${faDigits(maxScore)}</b>`)
  void logBotEvent({ kind: 'info', title: `ثبت نمره از ربات: ${student.name} — ${score}/${maxScore}`, chatId: u.chatId, studentId: student.id })
  return true
}

// ————————— 👥 فهرست شاگردها —————————

async function listStudents(u: TelegramUpdate): Promise<void> {
  const students = await db.student.findMany({
    where: { archived: false },
    orderBy: { name: 'asc' },
    take: 26,
    select: { id: true, name: true, level: true, telegramChatId: true, xp: true },
  })
  const total = await db.student.count({ where: { archived: false } })
  if (students.length === 0) {
    await sendTelegramHtml(u.chatId, 'هنوز شاگردی ثبت نشده — «➕ شاگرد جدید» را بزن.', {
      keyboard: [[{ text: '➕ شاگرد جدید', callbackData: 'v6:student_new' }]],
    })
    return
  }
  const lines = students.map((s) => {
    const tg = s.telegramChatId ? '✅' : '—'
    return `• ${escapeTelegramHtml(s.name)}${s.level ? ` (${escapeTelegramHtml(s.level)})` : ''} · تلگرام: ${tg}`
  })
  if (total > students.length) lines.push(`… و ${faDigits(total - students.length)} شاگرد دیگر`)
  await sendTelegramHtml(
    u.chatId,
    [`👥 <b>شاگردها (${faDigits(total)} نفر)</b>`, '', ...lines].join('\n'),
    { keyboard: [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }]] }
  )
}

// ————————— 📥 منتظرهای امروز —————————

async function todayInbox(u: TelegramUpdate): Promise<void> {
  const now = new Date()
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000)

  // ۱) کلاس‌های امروز
  const sessions = await db.session.findMany({
    where: { date: { gte: dayStart, lt: dayEnd } },
    include: { student: { select: { name: true } } },
    orderBy: { date: 'asc' },
    take: 10,
  })
  // ۲) جلسات آیندهٔ منتظر تایید شاگرد
  const pendingConfirms = await db.session.findMany({
    where: { date: { gte: now }, confirmStatus: 'pending' },
    include: { student: { select: { name: true } } },
    orderBy: { date: 'asc' },
    take: 6,
  })
  // ۳) پرداخت‌های اعلامیِ در انتظار تایید
  const pendingPays = await db.payment.findMany({
    where: { status: 'pending' },
    orderBy: { createdAt: 'desc' },
    take: 5,
  })
  const payStudents = pendingPays.length
    ? await db.student.findMany({
        where: { id: { in: pendingPays.map((p) => p.studentId) } },
        select: { id: true, name: true },
      })
    : []
  const payName = new Map(payStudents.map((s) => [s.id, s.name]))
  // ۴) درخواست‌های تمدید مهلت
  const extReqs = await db.task.findMany({
    where: { extStatus: 'pending' },
    include: { student: { select: { name: true } } },
    orderBy: { extReqAt: 'asc' },
    take: 5,
  })
  // ۵) تحویلهای امروز
  const submissionsToday = await db.submission.count({ where: { submittedAt: { gte: dayStart } } })

  const lines: string[] = ['📥 <b>موجودی امروز</b>', '']

  lines.push('<b>📅 کلاس‌های امروز:</b>')
  if (sessions.length === 0) lines.push('کلاسی ثبت نشده 🌴')
  for (const s of sessions) {
    const st =
      s.status === 'canceled' ? ' ~~لغو~~' : s.status === 'makeup' ? ' (جبرانی)' : ''
    const cf = s.confirmStatus === 'confirmed' ? ' ✅تاییدشده' : s.confirmStatus === 'pending' ? ' ⏳منتظرتایید' : ''
    lines.push(`• ${hhmm(s.date)} — ${escapeTelegramHtml(s.student.name)} (${faDigits(s.durationMin)} دقیقه)${st}${cf}`)
  }

  lines.push('', '<b>⏳ منتظر تایید شاگرد:</b>')
  if (pendingConfirms.length === 0) lines.push('چیزی در انتظار نیست ✅')
  for (const s of pendingConfirms) {
    lines.push(`• ${escapeTelegramHtml(formatJalaliWithWeekday(s.date))} ${hhmm(s.date)} — ${escapeTelegramHtml(s.student.name)}`)
  }

  lines.push('', '<b>💰 پرداخت‌های اعلامی:</b>')
  if (pendingPays.length === 0) lines.push('موردی نیست ✅')
  for (const p of pendingPays) {
    lines.push(`• ${escapeTelegramHtml(payName.get(p.studentId) || 'شاگرد')}: <b>${fmt(p.amount)} تومان</b> — ${formatJalali(p.createdAt)}`)
  }

  lines.push('', '<b>⏳ درخواست تمدید مهلت:</b>')
  if (extReqs.length === 0) lines.push('موردی نیست ✅')
  for (const t of extReqs) {
    lines.push(`• ${escapeTelegramHtml(t.student.name)} — «${escapeTelegramHtml(t.title)}» (${faDigits(t.extReqDays || 0)} روز)`)
  }

  lines.push('', `📤 تحویلهای امروز: <b>${faDigits(submissionsToday)}</b>`)

  // دکمه‌ها: ارسال دوبارهٔ کارت تایید + تایید/رد پرداخت + تمدید/رد مهلت
  const keyboard: TgKeyboardButton[][] = []
  for (const s of pendingConfirms.slice(0, 3)) {
    keyboard.push([{ text: `📨 یادآوری تایید — ${s.student.name.slice(0, 18)}`, callbackData: `v6:reconfirm:${s.id}` }])
  }
  for (const p of pendingPays.slice(0, 3)) {
    keyboard.push([
      { text: `✅ ${(payName.get(p.studentId) || 'شاگرد').slice(0, 14)}`, callbackData: `payok:${p.id}` },
      { text: `❌ ${fmt(p.amount)} ت`, callbackData: `payno:${p.id}` },
    ])
  }
  for (const t of extReqs.slice(0, 3)) {
    keyboard.push([
      { text: `⏱ تمدید ${t.student.name.slice(0, 14)}`, callbackData: `extok:${t.id}:${t.extReqDays || 2}` },
      { text: '❌ رد', callbackData: `extno:${t.id}` },
    ])
  }
  keyboard.push([{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }])

  await sendTelegramHtml(u.chatId, lines.join('\n'), { keyboard })
}

// ————————— تکالیف باز (نسخهٔ ۱۱) —————————

/** فهرست تکالیف باز همهٔ شاگردها با دکمهٔ تغییر مهلت/تحویل‌شده */
async function listOpenTasks(u: TelegramUpdate): Promise<void> {
  const tasks = await db.task.findMany({
    where: { status: 'pending' },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    take: 15,
    include: { student: { select: { name: true } }, items: { select: { id: true, done: true } } },
  })
  if (tasks.length === 0) {
    await sendTelegramHtml(u.chatId, 'هیچ تکلیف بازی نیست ✅ همه تحویل داده‌اند!', {})
    return
  }
  const now = Date.now()
  const lines: string[] = ['📋 <b>تکالیف باز</b> (قدیمی‌ترین مهلت اول):', '']
  const rows: TgKeyboardButton[][] = []
  for (const t of tasks.slice(0, 10)) {
    const overdue = t.dueDate && t.dueDate.getTime() < now
    const doneCount = t.items.filter((i) => i.done).length
    lines.push(
      `• <b>${escapeTelegramHtml(t.student.name)}</b> — «${escapeTelegramHtml(t.title)}»` +
      (t.dueDate
        ? ` — مهلت: ${overdue ? '⛔ ' : ''}${escapeTelegramHtml(formatJalaliWithWeekday(t.dueDate))}`
        : ' — بدون مهلت') +
      (t.items.length ? ` — ${faDigits(doneCount)}/${faDigits(t.items.length)} انجام‌شده` : '')
    )
    rows.push([
      { text: `⏰ مهلت — ${t.title.slice(0, 18)}`, callbackData: `v6:tdue:${t.id}` },
      { text: '✅ تحویل شد', callbackData: `v6:tdone:${t.id}` },
    ])
  }
  if (tasks.length > 10) lines.push(`و ${faDigits(tasks.length - 10)} تکلیف دیگر…`)
  lines.push('', '<i>برای هر تکلیف می‌توانی مهلت را عوض کنی یا «تحویل شد» بزنی.</i>')
  await sendTelegramHtml(u.chatId, lines.join('\n'), { keyboard: rows.slice(0, 10) })
}

/** گام متنی تغییر مهلت تکلیف */
async function taskDueEditText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const task = st.taskId ? await db.task.findUnique({ where: { id: st.taskId }, include: { student: { select: { id: true, name: true, telegramChatId: true } } } }) : null
  if (!task) {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این تکلیف پیدا نشد 🤔 دوباره از /panel شروع کن.', {})
    return true
  }
  let dueDate: Date | null = null
  if (!/بی.?مهلت|بدون|ندارم/i.test(text)) {
    const parsed = parsePersianDateTime(text)
    if (!parsed) {
      await sendTelegramHtml(u.chatId, 'نفهمیدم 🙈 مثلاً <code>جمعه</code> · <code>فردا</code> · <code>+2</code> · <code>1404/9/20</code> — یا «بدون».', {})
      return true
    }
    dueDate = parsed.date
    if (!parsed.hasTime) dueDate.setHours(23, 59, 0, 0)
    else dueDate.setSeconds(0, 0)
  }
  dropState(u.chatId)
  await db.task.update({ where: { id: task.id }, data: { dueDate } })
  await db.taskEdit.create({ data: { taskId: task.id, summary: `مهلت از ربات تغییر کرد: ${dueDate ? 'ثبت شد' : 'حذف شد'}` } }).catch(() => {})

  // کارت تازه برای شاگرد تا از مهلت جدید خبردار شود
  if (task.student.telegramChatId) {
    void sendTaskToTelegram(task.id).catch(() => {})
  }
  await sendTelegramHtml(
    u.chatId,
    [
      `⏰ مهلت «<b>${escapeTelegramHtml(task.title)}</b>» برای ${escapeTelegramHtml(task.student.name)} ${dueDate ? `به <b>${escapeTelegramHtml(formatJalaliWithWeekday(dueDate))}</b> تغییر کرد` : 'حذف شد'}.`,
      task.student.telegramChatId ? 'کارت تازهٔ تکلیف در تلگرامش هم رفت 📨' : '',
    ].filter(Boolean).join('\n'),
    {}
  )
  return true
}

/** گام متنی ثبت جیمیل شاگرد */
async function gmailEmailText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const student = st.studentId ? await db.student.findUnique({ where: { id: st.studentId } }) : null
  if (!student) {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔', {})
    return true
  }
  if (/بی.?جیمیل|بدون|ندارم/i.test(text)) {
    await db.student.update({ where: { id: student.id }, data: { email: null } })
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, `جیمیل ${escapeTelegramHtml(student.name)} حذف شد — تکالیف دیگر در درایو ساخته نمی‌شوند (فقط تلگرام/پنل).`, {})
    return true
  }
  const email = text.trim().toLowerCase().replace(/\s+/g, '')
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    await sendTelegramHtml(u.chatId, 'این آدرس معتبر نیست 🙏 جیمیل را درست بفرست — یا «بدون» برای حذف.', {})
    return true
  }
  await db.student.update({ where: { id: student.id }, data: { email } })
  dropState(u.chatId)
  await sendTelegramHtml(
    u.chatId,
    [
      `✅ جیمیل ${escapeTelegramHtml(student.name)} ثبت شد:`,
      `<code>${escapeTelegramHtml(email)}</code>`,
      '',
      'از حالا تکالیفش به‌صورت خودکار در گوگل درایو خودش ساخته و هم‌رسان می‌شود 📄',
      '<i>شاگرد هم می‌تواند خودش از ربات با /gmail ثبتش کند.</i>',
    ].join('\n'),
    {}
  )
  return true
}


async function cmdFinanzas(u: TelegramUpdate): Promise<boolean> {
  const student = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true, name: true },
  })
  if (!student) return false // شاگرد نیست — مسیر عادی ادامه یابد

  const f = await studentFinance(student.id).catch(() => null)
  if (!f) {
    await sendTelegramHtml(u.chatId, 'ماژول مالی این کلاس هنوز فعال نشده است 🙏')
    return true
  }

  const payments = await db.payment.findMany({
    where: { studentId: student.id },
    orderBy: { paidAt: 'desc' },
    take: 5,
  })

  const lines = [
    `💳 <b>وضعیت مالیِ ${escapeTelegramHtml(student.name)}</b>`,
    '',
    f.debt > 0
      ? `💰 ماندهٔ حساب: <b>${fmt(f.debt)} تومان</b>`
      : f.debt < 0
        ? `🌱 اعتبار شما: <b>${fmt(-f.debt)} تومان</b>`
        : '✅ حساب شما تسویه است',
  ]

  if (f.activePackages.length > 0) {
    lines.push('', '<b>📦 بسته‌های فعال:</b>')
    for (const p of f.activePackages) {
      lines.push(`• ${escapeTelegramHtml(p.title)} — ${faDigits(p.remaining)} جلسه مانده`)
    }
  }

  if (payments.length > 0) {
    lines.push('', '<b>🧾 آخرین پرداخت‌ها:</b>')
    for (const p of payments) {
      const badge = p.status === 'approved' ? '✅' : p.status === 'pending' ? '⏳ در انتظار تایید' : '❌ ردشده'
      lines.push(`• ${formatJalali(p.paidAt)} — <b>${fmt(p.amount)} تومان</b> (${badge})`)
    }
  }

  lines.push('', 'پرداخت جدید که کردی با <code>/pago</code> اعلامش کن تا سریع تایید شود.')

  await sendTelegramHtml(u.chatId, lines.join('\n'), {
    keyboard: [[{ text: '💳 اعلام پرداخت جدید', callbackData: 'v5pago' }]],
  })
  return true
}
