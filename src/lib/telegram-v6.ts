import { db } from '@/lib/db'
import { randomBytes } from 'crypto'
import { getTelegram, isOwnerChat } from '@/lib/telegram'
import { getPublicBaseUrl } from '@/lib/settings'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import {
  sendTelegramHtml,
  deliverPanel,
  answerCallback,
  escapeTelegramHtml,
  sendChatAction,
  deleteTelegramMessage,
  sendSessionConfirmation,
  sendSessionSurvey,
  sendTaskToTelegram,
  parseMinutesInput,
  setTeacherReplyTarget,
  saveTelegram,
  sendTelegramMessageDetailed,
  CONV_CANCEL_RE,
} from '@/lib/telegram'
import { teacherChat, usageToday } from '@/lib/ai'
import { teacherPanelButtons } from './bot-menu'
import { logBotEvent, getBotFeatures } from '@/lib/bot-stats'
import { notifyStudentHtml, notifyStudentTaskResult } from '@/lib/homework-notify'  // دور ۸۴ — ارسالِ مقاومِ پیام به شاگرد
import { sanitizeRevisionNote } from '@/lib/grading-queue'  // دور ۸۴ — سقفِ یادداشتِ برگشت
import { attachTaskToStudentDrive } from '@/lib/task-drive'
import { studentFinance, financeOverview } from '@/lib/finance'
import { faDigits, formatJalali, formatJalaliWithWeekday, jalaliToDate } from '@/lib/jalali'
import { tehranInstant, tehranMidnight, tehranParts } from './tz'
import { getTeacherName, getDrive, setSetting, setDriveSettings } from '@/lib/settings'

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
  kind: 'student' | 'session' | 'task' | 'pay' | 'grade' | 'taskdue' | 'taskret' | 'gmail' | 'msg' | 'note' | 'level' | 'broadcast' | 'copilot' | 'logch' | 'dcid' | 'dcsec' | 'dmail' | 'diario'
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

/** دور ۳۱ — دکمهٔ قرمز مشترک: /cancel هسته اینجا را هم ببندد */
export function cancelV6Flow(chatId: string): void {
  dropState(chatId)
}
function touchState(chatId: string): void {
  const s = v6states.get(chatId)
  if (s) s.at = Date.now()
}

const fmt = (n: number) => faDigits(Math.round(n).toLocaleString('en-US'))

/** ساعت و دقیقه به فارسی */
function hhmm(d: Date): string {
  const p = tehranParts(d)
  return `${faDigits(String(p.h).padStart(2, '0'))}:${faDigits(String(p.min).padStart(2, '0'))}`
}

/**
 * تحویل صفحهٔ پنل (فاز پنل‌ها): همهٔ ماژول‌ها از deliverPanel یکپارچهٔ telegram.ts
 * می‌گذرند — ویرایش درجا؛ در شکست، پنل کهنه حذف و تازه می‌آید تا پنل روی پنل
 * ننشیند. کیبورد نیامده → منوی متناسب با نقش.
 */
async function deliver(u: TelegramUpdate, html: string, keyboard?: TgKeyboardButton[][]): Promise<void> {
  await deliverPanel(u, html, keyboard)
}

// ————————— گیت استاد —————————

async function isTeacherChat(chatId: string): Promise<boolean> {
  // دور ۵۴ — مالکِ کد-قفل: بدون وابستگی به DB همیشه استاد است
  if (isOwnerChat(chatId)) return true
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
  return (tehranParts(d).weekday + 1) % 7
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

  const pNow = tehranParts(now)
  if (rel) {
    const n = rel[1] === 'امروز' ? 0 : rel[1] === 'فردا' ? 1 : 2
    day = tehranInstant(pNow.y, pNow.m, pNow.d + n, 12, 0, 0)
  } else if (plus) {
    const n = Math.min(60, parseInt(plus[1], 10))
    day = tehranInstant(pNow.y, pNow.m, pNow.d + n, 12, 0, 0)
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
    if (gm >= 1 && gm <= 12 && gd >= 1 && gd <= 31) day = tehranInstant(gy, gm, gd, 12, 0, 0)
  } else {
    // روز هفته — نزدیک‌ترین روزِ آینده (یا امروز اگر ساعتش هنوز نگذشته)
    const wd = (() => {
      for (const [name, idx] of WEEKDAY_PATTERNS) if (text.includes(name)) return idx
      return null
    })()
    if (wd !== null) {
      for (let i = 0; i < 8; i++) {
        const cand = tehranInstant(pNow.y, pNow.m, pNow.d + i, 12, 0, 0)
        if (persianWeekdayIndexOf(cand) !== wd) continue
        if (i === 0 && time && pNow.h > time.h) continue // امروز ولی ساعتش گذشته
        day = cand
        break
      }
    }
  }

  if (!day) return null

  const dp = tehranParts(day)
  const date = tehranInstant(dp.y, dp.m, dp.d, time ? time.h : 12, time ? time.m : 0, 0)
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
  // دور ۳۱ — «متنِ خالی» (رسانهٔ بی‌کپشن) داخل فلو نمی‌رود: قبلاً کپشنِ خالی
  // به هندلر مرحله می‌رسید (مثلاً به‌عنوان «موضوع جلسه» یا پرامپت خالی AI)؛
  // حالا به مسیر رسانه برمی‌گردد.
  if (st && !isCommand && text) {
    touchState(u.chatId)
    // دور ۳۱ — کلیدواژهٔ خروج («لغو/بی‌خیال/انصراف/کنسل») — همان رفتار دکمهٔ v6:cancel
    if (CONV_CANCEL_RE.test(text)) {
      dropState(u.chatId)
      await sendPanelMenu(u)
      return true
    }
    return await handleStepText(u, st, text)
  }
  if (st && isCommand && !/^\/(panel|finanzas)\b/i.test(text)) dropState(u.chatId)

  // ——— دستورها ———
  if (/^\/(panel|admin|پنل|مدیریت)(\s|$)/i.test(text)) return await cmdPanel(u)
  if (/^\/(finanzas|finance|مالی)(\s|$)/i.test(text)) {
    // دور ۲۲: گیت دسترسی همان مسیر دکمه — شاگردِ وصل‌شده باید دسترسیِ finanzas داشته باشد؛
    // قبلاً فقط مسیر callback گیت داشت و دستورِ متنی از کنترل می‌گذشت
    const s = await db.student.findFirst({
      where: { telegramChatId: u.chatId, archived: false },
      select: { id: true, permissions: true },
    })
    if (s) {
      const { denyIfCant } = await import('./bot-menu')
      if (await denyIfCant(u, s, 'finanzas')) return true
    }
    return await cmdFinanzas(u)
  }
  // /ia برای استاد = دستیار همکارِ خودش (نسخهٔ ۲۶)
  if (/^\/(ia|ai|دستیار)(\s|$)/i.test(text) && (await isTeacherChat(u.chatId))) {
    setState(u.chatId, { kind: 'copilot', step: 'chat' })
    await sendTelegramHtml(
      u.chatId,
      [
        '🤖 <b>دستیار AI استاد</b>',
        '',
        'هر متنی دربارهٔ کلاس بفرست (درس‌پلن، تمرین، تحلیل شاگرد) — جواب می‌دهد.',
        'با هر دستور یا دکمهٔ پنل، گفتگو پایان می‌یابد.',
      ].join('\n'),
      { keyboard: [[{ text: '❌ پایان گفتگو', callbackData: 'v6:cancel' }]] }
    )
    return true
  }
  return false
}

// ————————— دکمه‌های شیشه‌ای نسخهٔ ۶ —————————

export async function handleV6Callback(u: TelegramUpdate, data: string): Promise<boolean> {
  // ——— مالی شاگرد: دکمهٔ منوی خودِ شاگرد است (نسخهٔ ۱۲) — دور ۱: این چک باید
  // «قبل از» گاردِ startsWith('v6:') بیایدید — قبلاً v6fin (بدون دونقطه) هرگز به
  // این‌جا نمی‌رسید و دکمهٔ «💳 مالی کامل» ساعت‌شنی می‌چرخاند و کاری نمی‌کرد.
  if (data === 'v6fin') {
    void answerCallback(u)
    // گیت دسترسی (نسخهٔ ۱۴): مالی باید برای این شاگرد فعال باشد
    const s = await db.student.findFirst({
      where: { telegramChatId: u.chatId, archived: false },
      select: { id: true, permissions: true },
    })
    if (s) {
      const { denyIfCant } = await import('./bot-menu')
      if (await denyIfCant(u, s, 'finanzas')) return true
    }
    const ok = await cmdFinanzas(u)
    if (!ok) {
      await sendTelegramHtml(u.chatId, 'مالی برای گفتگوی خودِ شاگردِ وصل‌شده فعال است 🙏', { keyboard: [[{ text: '🔙 بازگشت', callbackData: 'mn:finanzas' }, { text: '🏠 خانه', callbackData: 'mn:home' }]] })
    }
    return true
  }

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
    // نسخهٔ ۲۸: پرسشِ مهلت در همان پیام ویرایش می‌شود
    await deliver(
      u,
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
  // ——— دور ۸۴ — صفٔ بازبینیِ تحویلی‌ها داخل ربات ———
  // شاهد: تحویل‌های «منتظر بررسی» فقط در وب دیده می‌شدند؛ استادِ داخل تلگرام
  // نه فهرستشان را می‌دید، نه می‌توانست برگشت بزند (فقط «تحویل شد» برای pendingها).
  if (data === 'v6:review') {
    void answerCallback(u, 'در حال آماده‌سازی…')
    await listReviewQueue(u)
    return true
  }
  const tchk = /^v6:tchk:(.+)$/.exec(data)
  if (tchk) {
    void answerCallback(u, 'در حال ثبت…')
    const task = await db.task.findUnique({ where: { id: tchk[1] }, include: { student: true, submission: true } })
    if (!task) { await sendTelegramHtml(u.chatId, 'این تکلیف پیدا نشد 🤔'); return true }
    if (task.status !== 'submitted') {
      await sendTelegramHtml(u.chatId, 'این تحویلی دیگر در انتظار بررسی نیست — فهرست را تازه می‌کنم.')
      await listReviewQueue(u)
      return true
    }
    await db.task.update({ where: { id: task.id }, data: { status: 'checked' } })
    await db.submission.update({ where: { taskId: task.id }, data: { checkedAt: new Date() } }).catch(() => {})
    await db.taskEdit.create({ data: { taskId: task.id, summary: 'بررسی شد (صفٔ بازبینی ربات — دور ۸۴)' } }).catch(() => {})
    // اعلانِ مقاوم به شاگرد — نمره/بازخوردِ ثبت‌شده اگر باشد داخلِ متن می‌آید
    void notifyStudentTaskResult(
      { telegramChatId: task.student.telegramChatId, notifPrefs: task.student.notifPrefs },
      {
        studentName: task.student.name,
        taskTitle: task.title,
        kind: 'checked',
        quality: task.submission?.quality ?? null,
        feedback: task.submission?.feedback ?? null,
        hasFeedbackAudio: Boolean(task.submission?.feedbackAudioPath),
      }
    )
    const rated = task.submission?.quality != null ? ` (نمرهٔ ${faDigits(task.submission.quality)}/۵)` : ''
    await sendTelegramHtml(u.chatId, `✅ «<b>${escapeTelegramHtml(task.title)}</b>» برای ${escapeTelegramHtml(task.student.name)} بررسی‌شده ثبت شد${rated}.\nشاگرد خبردار شد 📨`)
    await listReviewQueue(u)
    return true
  }
  const tret = /^v6:tret:(.+)$/.exec(data)
  if (tret) {
    void answerCallback(u)
    const task = await db.task.findUnique({ where: { id: tret[1] }, include: { student: { select: { id: true, name: true } } } })
    if (!task || task.status !== 'submitted') {
      await sendTelegramHtml(u.chatId, 'این تحویلی دیگر در انتظار برگشت نیست — فهرست را تازه می‌کنم.')
      await listReviewQueue(u)
      return true
    }
    setState(u.chatId, { kind: 'taskret', step: 'note', taskId: task.id })
    await deliver(
      u,
      [
        `↩️ <b>برگشت برای اصلاح</b> — ${escapeTelegramHtml(task.student.name)} — «${escapeTelegramHtml(task.title)}»`,
        '',
        'یادداشتِ اصلاح را بنویس (شاگرد همین متن را می‌بیند):',
        'مثلاً <code>فعل دوم غلط است، فایل صوت را دوباره بفرست</code>',
        'یا <code>بدون</code> برای برگشتِ بی‌یادداشت.',
        '',
        '<i>/cancel هم جریان را می‌بندد.</i>',
      ].join('\n')
    )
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
      // نسخهٔ ۲۸: پرسشِ مدت در همان پیام ویرایش می‌شود
      await deliver(u, 'مدت کلاس را به دقیقه بنویس — مثلاً <code>45</code> یا «۱.۵ ساعت».')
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

  // ————————— نسخهٔ ۱۲: پنل بازتر —————————
  // هاب مدیریت هر شاگرد
  const stu = /^v6:stu:(.+)$/.exec(data)
  if (stu) { void answerCallback(u, 'در حال آماده‌سازی…'); await studentHub(u, stu[1]); return true }
  const stgo = /^v6:stgo:(session|task|pay|grade|msg|note|level|link|arch):(.+)$/.exec(data)
  if (stgo) { void answerCallback(u); await studentGo(u, stgo[1] as 'session' | 'task' | 'pay' | 'grade' | 'msg' | 'note' | 'level' | 'link' | 'arch', stgo[2]); return true }
  // تایید بایگانی
  const starch = /^v6:starch:(.+)$/.exec(data)
  if (starch) { void answerCallback(u, 'در حال ثبت…'); await studentArchive(u, starch[1]); return true }
  // ——— فاز پنل‌ها: غیرفعال‌شده‌ها + حذف کامل + فعال‌سازی دوباره ———
  if (data === 'v6:archived') { void answerCallback(u, 'در حال آماده‌سازی…'); await listArchivedStudents(u); return true }
  const stdel = /^v6:stdel:([A-Za-z0-9]+)$/.exec(data)
  if (stdel) { void answerCallback(u); await studentDeleteConfirm(u, stdel[1]); return true }
  const stdelok = /^v6:stdelok:([A-Za-z0-9]+)$/.exec(data)
  if (stdelok) { void answerCallback(u, 'در حال حذف…'); await studentDeleteDone(u, stdelok[1]); return true }
  const stun = /^v6:stunarch:([A-Za-z0-9]+)$/.exec(data)
  if (stun) { void answerCallback(u, 'در حال فعال‌سازی…'); await studentUnarchive(u, stun[1]); return true }
  // پیام گروهی
  if (data === 'v6:broadcast') {
    void answerCallback(u)
    setState(u.chatId, { kind: 'broadcast', step: 'text' })
    // نسخهٔ ۲۸: پرامپت در همان پیام ویرایش می‌شود؛ پیش‌نمایشِ بعد از متنِ تایپ‌شده پیام تازه می‌ماند
    await deliver(
      u,
      [
        '📣 <b>پیام گروهی</b>',
        '',
        'متن پیام را بفرست — به همهٔ شاگردهای وصل‌شده می‌رود.',
      ].join('\n'),
      cancelRow()
    )
    return true
  }
  const bsend = /^v6:bsend$/.exec(data)
  if (bsend) { void answerCallback(u, 'در حال ارسال…'); await broadcastSend(u); return true }
  // مالی کلاس
  if (data === 'v6:fin') { void answerCallback(u, 'در حال آماده‌سازی…'); await classFinanceCard(u); return true }
  // یادآوری‌ها همین حالا
  if (data === 'v6:remind') { void answerCallback(u, 'در حال ارسال…'); await runRemindersNow(u); return true }
  // لیست انتظار
  if (data === 'v6:waitlist') { void answerCallback(u, 'در حال آماده‌سازی…'); await waitlistCard(u); return true }
  const wl = /^v6:wl(add|drop):(.+)$/.exec(data)
  if (wl) { void answerCallback(u, 'در حال ثبت…'); await waitlistDecide(u, wl[2], wl[1] === 'add'); return true }
  // دستیار AI استاد
  if (data === 'v6:ai') {
    void answerCallback(u)
    setState(u.chatId, { kind: 'copilot', step: 'chat' })
    // نسخهٔ ۲۸: پرامپت دستیار در همان پیام ویرایش می‌شود
    await deliver(
      u,
      [
        '🤖 <b>دستیار AI استاد</b>',
        '',
        'همکار هوشمندت آماده است — برنامهٔ درس، تحلیل شاگرد، پیش‌نویس پیام به والدین، تمرین و…',
        'سؤالت را همین‌جا بنویس. گفتگو حافظه دارد و از جای قبلی ادامه می‌یابد.',
        '',
        '<i>برای پایان، دکمهٔ زیر را بزن.</i>',
      ].join('\n'),
      [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:cancel' }]]
    )
    return true
  }
  // انتخاب گیرندهٔ گفتگوی پیوسته
  if (data === 'v6:pickmsg') { void answerCallback(u); await pickReplyTarget(u); return true }
  const msgto = /^v6:msgto:(.+)$/.exec(data)
  if (msgto) { void answerCallback(u); await replyTargetChosen(u, msgto[1]); return true }
  // تنظیمات
  if (data === 'v6:settings') { void answerCallback(u); await settingsCard(u); return true }
  if (data === 'v6:tg:subm') { void answerCallback(u, 'تغییر کرد'); await toggleNotify(u, 'submissions'); return true }
  if (data === 'v6:tg:checks') { void answerCallback(u, 'تغییر کرد'); await toggleNotify(u, 'checks'); return true }
  // ——— محدودیت‌های متن روزانه از خودِ ربات (نسخهٔ ۲۶) ———
  const dl = /^v6:dl:(min|max|count|scope|maxw|minw)$/.exec(data)
  if (dl) { void answerCallback(u); await startDiarioLimitFlow(u, dl[1] as 'min' | 'max' | 'count' | 'scope' | 'maxw' | 'minw'); return true }
  if (data === 'v6:dlx') {
    void answerCallback(u, 'انصراف')
    dropState(u.chatId)
    // نسخهٔ ۲۸: انصراف در همان پیام به صفحهٔ «متن روزانه» برمی‌گردد — پیام تازه نه
    const { handleMenuCallback } = await import('./bot-menu')
    await handleMenuCallback(u, 'tdiario')
    return true
  }
  if (data === 'v6:logch') {
    void answerCallback(u)
    setState(u.chatId, { kind: 'logch', step: 'id' })
    // نسخهٔ ۲۸: راهنمای کانال لاگ در همان پیام ویرایش می‌شود
    await deliver(
      u,
      [
        '📢 <b>راه‌اندازی کانال لاگ</b>',
        '',
        '۱. ربات را <b>ادمین</b> کانال کن (حداقل اجازهٔ «ارسال پیام» و «فوروارد»).',
        '۲. سپس یکی از این دو کار را بکن:',
        '   • یک پیام از کانالت را همین‌جا <b>فوروارد</b> کن — خودم می‌شناسمش، یا',
        '   • آدرسش را بفرست: <code>@اسم‌کانال</code> یا <code>-1001234567890</code>',
        '',
        'از آن لحظه همهٔ پیام‌های کاربران — حتی یک نقطه — به کانال می‌رود.',
      ].join('\n'),
      cancelRow()
    )
    return true
  }
  if (data === 'v6:logchdel') {
    void answerCallback(u, 'حذف شد')
    await saveTelegramSettingsSafe({ logChannelId: null })
    await sendTelegramHtml(u.chatId, 'کانال لاگ حذف شد — پیام‌ها دیگر فوروارد نمی‌شوند.', { keyboard: [[{ text: '⚙️ تنظیمات', callbackData: 'v6:settings' }]] })
    return true
  }
  // ————————— نسخهٔ ۲۴: پیکربندی گوگل درایو از خودِ ربات —————————
  if (data === 'v6:dcid') {
    void answerCallback(u)
    setState(u.chatId, { kind: 'dcid', step: 'value' })
    // نسخهٔ ۲۸: راهنمای Client ID در همان پیام ویرایش می‌شود
    await deliver(
      u,
      [
        '🔑 <b>ثبت Client ID گوگل</b>',
        '',
        'در Google Cloud Console: «Credentials ← OAuth client ID» — رشته‌ای مثل:',
        '<code>123456789-abc…apps.googleusercontent.com</code>',
        '',
        'کل کد را همین‌جا بفرست.',
        '<i>اگر ساختنش را بلد نیستی، اول «🧭 راهنمای گوگل» را ببین.</i>',
      ].join('\n'),
      cancelRow()
    )
    return true
  }
  if (data === 'v6:dcsec') {
    void answerCallback(u)
    setState(u.chatId, { kind: 'dcsec', step: 'value' })
    // نسخهٔ ۲۸: راهنمای Client Secret در همان پیام ویرایش می‌شود
    await deliver(
      u,
      [
        '🔒 <b>ثبت Client Secret گوگل</b>',
        '',
        'کنار همان Client ID در گوگل، روی آیکون کپیِ «Client secret» بزن و رشته‌اش را بفرست.',
        '<i>بعد از ثبت، پیامت از گفتگو پاک می‌شود تا مخفی بماند.</i>',
      ].join('\n'),
      cancelRow()
    )
    return true
  }
  if (data === 'v6:dmail') {
    void answerCallback(u)
    setState(u.chatId, { kind: 'dmail', step: 'value' })
    await sendTelegramHtml(
      u.chatId,
      [
        '📧 <b>جیمیل گوگل خودت</b>',
        '',
        'همین جیمیل را شاگردها در اجازه‌نامهٔ خودشان می‌بینند و پوشهٔ تکالیفشان',
        '«فقط خواندنی» با آن هم‌رسان می‌شود تا تکالیف را از درایو خودشان بررسی کنی.',
        '',
        'جیمیل را بفرست — یا «بدون» برای حذف.',
      ].join('\n'),
      { keyboard: cancelRow() }
    )
    return true
  }
  if (data === 'v6:ddel') {
    void answerCallback(u)
    await sendTelegramHtml(
      u.chatId,
      [
        '🗑 <b>پاک‌کردن پیکربندی گوگل؟</b>',
        '',
        'Client ID و Secret و جیمیل هم‌رسانی و اتصال درایو خودت پاک می‌شوند؛',
        'اتصالِ شاگردها هم تا پیکربندی دوباره غیرفعال می‌شود.',
        '<i>فایل‌های داخل درایو شاگردها دست‌نخورده می‌مانند.</i>',
      ].join('\n'),
      {
        keyboard: [
          [{ text: '🗑 بله، پاک کن', callbackData: 'v6:ddelok' }],
          [{ text: '🔙 انصراف', callbackData: 'mn:tdrivesetup' }],
        ],
      }
    )
    return true
  }
  if (data === 'v6:ddelok') {
    void answerCallback(u, 'پاک شد')
    const { setSetting } = await import('@/lib/settings')
    await setSetting('drive', {})
    await kickDriveSync()
    await sendTelegramHtml(
      u.chatId,
      '✅ پیکربندی گوگل پاک شد. هر وقت خواستی دوباره از «⚙️ پیکربندی گوگل» بسازیش.',
      { keyboard: [[{ text: '⚙️ پیکربندی گوگل', callbackData: 'mn:tdrivesetup' }]] }
    )
    return true
  }
  if (data === 'v6:dtest') {
    void answerCallback(u, 'در حال تست…')
    await sendChatAction(u.chatId)
    await runDriveSmokeTest(u)
    return true
  }
  if (data === 'v6:backupnow') {
    void answerCallback(u, 'در حال گرفتن نسخهٔ پشتیبان…')
    await sendChatAction(u.chatId, 'upload_document')
    try {
      const { runAutoBackup } = await import('@/lib/autobackup')
      const info = await runAutoBackup(true)
      if (!info) throw new Error('no-info')
      const drive = await (await import('@/lib/settings')).getDrive()
      const lines = [
        '💾 <b>نسخهٔ پشتیبان گرفته شد</b>',
        '',
        `فایل: <code>${escapeTelegramHtml(info.fileName || 'auto-backup.json')}</code>`,
        `نگهداری‌شده: ${faDigits(info.keptCount)} نسخه`,
        info.uploadedToDrive
          ? '☁️ روی گوگل درایو خودت هم آپلود شد ✅'
          : drive?.refreshToken
            ? '⚠️ آپلود روی درایو ناموفق بود (بعداً دوباره امتحان می‌شود)'
            : 'ℹ️ درایو خودت وصل نیست — فقط داخل سرور ذخیره شد. از «⚙️ پیکربندی گوگل» می‌توانی وصلش کنی.',
      ]
      await sendTelegramHtml(u.chatId, lines.join('\n'), {
        keyboard: [[{ text: '⚙️ تنظیمات', callbackData: 'mn:tsettings' }]],
      })
    } catch {
      await sendTelegramHtml(u.chatId, 'گرفتن نسخهٔ پشتیبان ناموفق بود 🙏 دوباره امتحان کن.', {
        keyboard: [[{ text: '⚙️ تنظیمات', callbackData: 'mn:tsettings' }]],
      })
    }
    return true
  }
  if (data === 'v6:driveRemind') {
    void answerCallback(u, 'در حال ارسال یادآور…')
    const conns = await db.googleConnection.findMany({
      where: { status: 'expired' },
      include: { student: { select: { id: true, name: true, telegramChatId: true } } },
      take: 30,
    })
    let sent = 0
    for (const c of conns) {
      if (!c.student.telegramChatId) continue
      const ok = await sendTelegramHtml(
        c.student.telegramChatId,
        [
          '⏳ <b>اتصال گوگل درایوت منقضی شده</b>',
          '',
          'اگر می‌خواهی تکالیفت همچنان خودکار در درایوت ذخیره شود، یک‌بار دیگر وصلش کن:',
          'از «تنظیمات ← 📁 گوگل درایو» دکمهٔ اتصال دوباره را بزن.',
        ].join('\n'),
        { keyboard: [[{ text: '📁 گوگل درایو', callbackData: 'mn:drive' }]] }
      ).then(() => true).catch(() => false)
      if (ok) sent++
    }
    await sendTelegramHtml(
      u.chatId,
      conns.length === 0
        ? 'هیچ اتصال منقضی‌شده‌ای نیست ✅'
        : `📨 یادآور اتصال دوباره به ${faDigits(sent)} شاگرد از ${faDigits(conns.length)} منقضی‌شده فرستاده شد.`,
      { keyboard: [[{ text: '📁 درایو شاگردها', callbackData: 'mn:tdrive' }]] }
    )
    return true
  }
  // انصراف گفتگوهای باز + بازگشت به پنل
  if (data === 'v6:cancel') {
    void answerCallback(u, 'انصراف')
    dropState(u.chatId)
    await sendPanelMenu(u)
    return true
  }

  // نسخهٔ ۲۸: دکمهٔ v6 ناشناخته — callback بسته شود وگرنه دکمه تا ابد «در حال بارگذاری» می‌ماند
  void answerCallback(u, 'این دکمه دیگر معتبر نیست')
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
      // هرس (نسخهٔ ۲۷): نقشهٔ درون‌حافظه‌ای برای همیشه رشد نکند
      if (panelDeniedAt.size > 200) {
        const cutoff = Date.now() - 24 * 3600_000
        for (const [k, v] of panelDeniedAt) if (v < cutoff) panelDeniedAt.delete(k)
      }
      panelDeniedAt.set(u.chatId, Date.now())
      await sendTelegramHtml(u.chatId, '🔒 این دستور فقط برای استاد است.')
    }
    return true
  }
  dropState(u.chatId)
  await sendPanelMenu(u)
  return true
}

async function sendPanelMenu(u: TelegramUpdate): Promise<void> {
  // نسخهٔ ۲۸: از دکمه آمده باشد همان پیام ویرایش می‌شود (v6:menu / v6:cancel / /panel)
  // دور ۳۴ (مرحلهٔ ۲۹): درخت دکمه‌ها به bot-menu (منبع واحد) رفت
  await deliver(
    u,
    [
      '🧑‍🏫 <b>پنل مدیریت دفتر کلاس</b>',
      'همهٔ کارها دکمه‌ای‌اند — بدون بازکردن پنل وب:',
    ].join('\n'),
    teacherPanelButtons()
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
    await deliver(u, 'هنوز شاگردی ثبت نشده — اول «➕ شاگرد جدید» را بزن.', [
      [{ text: '➕ شاگرد جدید', callbackData: 'v6:student_new' }],
    ])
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
  rows.push([{ text: '❌ انصراف', callbackData: 'v6:cancel' }])
  // نسخهٔ ۲۸: فهرست انتخاب شاگرد در همان پیام ویرایش می‌شود (v6:gmail و بقیهٔ جریان‌ها)
  await deliver(u, `${FLOW_LABEL[kind]} — برای <b>کدام شاگرد</b>؟`, rows)
}

async function studentPicked(u: TelegramUpdate, kind: string, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student || student.archived) {
    await deliver(u, 'این شاگرد دیگر موجود نیست 🤔 دوباره از پنل شروع کن.')
    return
  }
  if (kind === 'session') {
    setState(u.chatId, { kind: 'session', step: 'datetime', studentId })
    // نسخهٔ ۲۸: پرامپت جریان در همان پیام ویرایش می‌شود؛ پاسخِ بعد از متنِ تایپ‌شده پیام تازه می‌ماند
    await deliver(
      u,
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
    await deliver(u, `📚 <b>ثبت تکلیف برای ${escapeTelegramHtml(student.name)}</b>\n\nعنوان تکلیف را بنویس — مثلاً: «تمرین فعل‌های ارگانیک»`)
    return
  }
  if (kind === 'pay') {
    setState(u.chatId, { kind: 'pay', step: 'amount', studentId })
    const f = await studentFinance(student.id).catch(() => null)
    const debtLine = f ? (f.debt > 0 ? `\n💰 ماندهٔ حساب او: <b>${fmt(f.debt)} تومان</b>` : '\n✅ حساب او تسویه است') : ''
    await deliver(u, `💳 <b>ثبت پرداخت برای ${escapeTelegramHtml(student.name)}</b>${debtLine}\n\nمبلغ را به تومان بنویس (فقط عدد).`)
    return
  }
  if (kind === 'grade') {
    setState(u.chatId, { kind: 'grade', step: 'title', studentId })
    await deliver(u, `⭐ <b>ثبت نمره برای ${escapeTelegramHtml(student.name)}</b>\n\nعنوان را بنویس — مثلاً: «آزمون واحد ۳» یا «مکالمهٔ هفتگی»`)
    return
  }
  if (kind === 'gmail') {
    setState(u.chatId, { kind: 'gmail', step: 'email', studentId })
    await deliver(
      u,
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
  // ——— دور ۸۴ — برگشت برای اصلاح از صفٔ بازبینی ربات ———
  if (st.kind === 'taskret') {
    if (st.step === 'note') return await taskReturnText(u, st, text)
    return false
  }
  // ——— جیمیل شاگرد (نسخهٔ ۱۱) ———
  if (st.kind === 'gmail') {
    if (st.step === 'email') return await gmailEmailText(u, st, text)
    return false
  }
  // ——— نسخهٔ ۱۲ ———
  if (st.kind === 'msg') return await msgText(u, st, text)
  if (st.kind === 'note') return await noteText(u, st, text)
  if (st.kind === 'level') return await levelText(u, st, text)
  if (st.kind === 'broadcast') {
    if (st.step === 'text') return await broadcastText(u, st, text)
    return false
  }
  if (st.kind === 'copilot') return await copilotText(u, st, text)
  if (st.kind === 'logch') return await logchText(u, st, text)
  // ——— پیکربندی گوگل درایو از ربات (نسخهٔ ۲۴) ———
  if (st.kind === 'dcid') return await driveCidText(u, st, text)
  if (st.kind === 'dcsec') return await driveSecretText(u, st, text)
  if (st.kind === 'dmail') return await driveEmailText(u, st, text)
  // ——— محدودیت‌های متن روزانه (نسخهٔ ۲۶) ———
  if (st.kind === 'diario') return await diarioLimitText(u, st, text)
  return false
}

// ——— جریان ۱: شاگرد جدید ———

async function startStudentFlow(u: TelegramUpdate): Promise<void> {
  setState(u.chatId, { kind: 'student', step: 'name' })
  await sendTelegramHtml(u.chatId, '➕ <b>شاگرد جدید</b>\n\nنام و نام‌خانوادگی شاگرد را بنویس:', { keyboard: cancelRow() })
}

async function studentNameText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const name = text.trim().slice(0, 80)
  if (name.length < 3) {
    await sendTelegramHtml(u.chatId, 'نام کامل نیست — دوباره بفرست 🙂')
    return true
  }
  st.title = name
  st.step = 'level'
  await sendTelegramHtml(u.chatId, `سطحِ ${escapeTelegramHtml(name)} چست؟ (مثلاً <code>A1</code>، <code>B2</code>)\nاگر نمی‌دانی «بی‌سطح» بفرست.`, { keyboard: cancelRow() })
  return true
}

async function studentLevelText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  // اپدیت فوق‌سنگین — فقط «-» مستقلِ رشتهٔ کامل یعنی حذف سطح؛ قبلاً «-» آنکر نبود
  // و سطح‌های بازه‌ای مثل B1-C1 / A2-B2 بی‌صدا صفر می‌شدند
  const level = /بی.?سطح|بدون|ندارم|^(?:-|—)$/.test(text.trim()) ? null : text.trim().slice(0, 20) || null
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
      token: randomBytes(32).toString('hex'),
      parentToken: randomBytes(32).toString('hex'),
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
  const dp = tehranParts(new Date(st.date!))
  const d = tehranInstant(dp.y, dp.m, dp.d, time.h, time.m, 0)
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
  // نسخهٔ ۲۸: پرسشِ موضوع در همان پیام ویرایش می‌شود
  await deliver(u, 'موضوع کلاس را بنویس — مثلاً: «گذرنامهٔ واحد ۵ + مکالمهٔ رستوران»')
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
      void sendSessionSurvey(session.id).catch(() => {})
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
    if (!parsed.hasTime) {
      const dp = tehranParts(dueDate)
      dueDate = tehranInstant(dp.y, dp.m, dp.d, 23, 59, 0) // پایانِ روزِ تهران — نه ۲۳:۵۹ سرور
    } else {
      dueDate.setSeconds(0, 0)
    }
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
    // دور ۸۴ — ارسالِ مقاوم: قبلاً fire-and-forget بود و شکستش گم می‌شد؛
    // حالا شکستِ مستقیم به صفِ BotOutbox می‌رود (تلاشِ ۵دقیقه‌ای)
    void notifyStudentHtml(
      { telegramChatId: student.telegramChatId, notifPrefs: student.notifPrefs },
      `⭐ نمرهٔ «<b>${escapeTelegramHtml(st.title!)}</b>»: <b>${faDigits(score)}/${faDigits(maxScore)}</b> ثبت شد.\n${score / maxScore >= 0.8 ? '¡Excelente! آفرین 🎉' : 'ادامه بده، در حال پیشرفتی 🌻'}`,
      'نمرهٔ ثبت‌شده از ربات — ارسالِ مستقیم ناموفق بود — از صفِ مقاوم'
    )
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
  const archivedTotal = await db.student.count({ where: { archived: true } })
  if (students.length === 0) {
    await deliver(u, 'هنوز شاگردی ثبت نشده — «➕ شاگرد جدید» را بزن.', [
      [{ text: '➕ شاگرد جدید', callbackData: 'v6:student_new' }],
    ])
    return
  }
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < students.length; i += 2) {
    rows.push(
      students.slice(i, i + 2).map((s) => ({
        text: (s.telegramChatId ? '' : '· ') + (s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name),
        callbackData: `v6:stu:${s.id}`,
      }))
    )
  }
  if (total > students.length) rows.push([{ text: `… و ${faDigits(total - students.length)} شاگرد دیگر (از پنل وب)`, callbackData: 'v6:menu' }])
  rows.push([
    { text: '➕ شاگرد جدید', callbackData: 'v6:student_new' },
    { text: '🔙 پنل مدیریت', callbackData: 'v6:menu' },
  ])
  if (archivedTotal > 0) rows.push([{ text: `🗄 غیرفعال‌ها (${faDigits(archivedTotal)})`, callbackData: 'v6:archived' }, { text: '🏠 خانه', callbackData: 'mn:thome' }])
  const lines = students.map((s) => {
    const tg = s.telegramChatId ? '✅' : '—'
    return `• ${escapeTelegramHtml(s.name)}${s.level ? ` (${escapeTelegramHtml(s.level)})` : ''} · تلگرام: ${tg} · XP: ${faDigits(s.xp)}`
  })
  // نسخهٔ ۲۸: فهرست شاگردها در همان پیام ویرایش می‌شود
  await deliver(
    u,
    [
      `👥 <b>شاگردها (${faDigits(total)} نفر)</b>`,
      '',
      ...lines,
      '',
      '<i>روی نام هر شاگرد بزن → کلاس، تکلیف، پرداخت، نمره، پیام، یادداشت، سطح و بایگانی.</i>',
    ].join('\n'),
    rows
  )
}

// ————————— 📥 منتظرهای امروز —————————

async function todayInbox(u: TelegramUpdate): Promise<void> {
  const now = new Date()
  const dayStart = tehranMidnight(now)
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

  // نسخهٔ ۲۸: صندوق امروز در همان پیام ویرایش می‌شود
  await deliver(u, lines.join('\n'), keyboard)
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
  // دور ۸۴ — شمارِ تحویلی‌های منتظرِ بررسی برای دکمهٔ صفٔ بازبینی
  const reviewCount = await db.task.count({ where: { status: 'submitted' } })
  const reviewRow: TgKeyboardButton[][] = [
    [{ text: `🔍 صفٔ بررسیِ تحویلی‌ها${reviewCount ? ` (${faDigits(reviewCount)})` : ''}`, callbackData: 'v6:review' }],
  ]
  if (tasks.length === 0) {
    await deliver(u, 'هیچ تکلیف بازی نیست ✅ همه تحویل داده‌اند!', [
      ...reviewRow,
      [{ text: '🔙 بازگشت', callbackData: 'mn:thome' }, { text: '🏠 خانه', callbackData: 'mn:thome' }],
    ])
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
  rows.push(...reviewRow)
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:thome' }, { text: '🏠 خانه', callbackData: 'mn:thome' }])
  // نسخهٔ ۲۸: فهرست تکالیف در همان پیام ویرایش می‌شود (بعد از tdone هم همین‌جا تازه می‌شود)
  await deliver(u, lines.join('\n'), rows.slice(0, 22))
}

/**
 * دور ۸۴ — صفٔ بازبینیِ تحویلی‌ها در ربات — هم‌دادهٔ صفٔ وبِ (grading-queue):
 * تحویل‌های status=submitted، قدیمی‌ترین مهلت اول، با سنِ انتظار و نشانِ برگشتیِ قبلی.
 * استاد از همین‌جا «✅ ثبت بررسی» یا «↩️ برگشت» می‌زند؛ شاگرد با قیفِ مقاوم خبر می‌شود.
 */
async function listReviewQueue(u: TelegramUpdate): Promise<void> {
  const tasks = await db.task.findMany({
    where: { status: 'submitted' },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    take: 10,
    include: {
      student: { select: { id: true, name: true } },
      submission: {
        select: { submittedAt: true, returnedAt: true, revisionNote: true, quality: true, fileName: true, audioName: true, attemptNo: true },
      },
    },
  })
  if (tasks.length === 0) {
    await deliver(u, 'صفٔ بررسی خالی است ✅ هیچ تحویلی منتظرِ تو نیست.', [
      [{ text: '📋 تکالیف باز', callbackData: 'v6:tasks' }, { text: '🏠 خانه', callbackData: 'mn:thome' }],
    ])
    return
  }
  const now = Date.now()
  const lines: string[] = ['🔍 <b>صفٔ بررسیِ تحویلی‌ها</b> (قدیمی‌ترین مهلت اول):', '']
  const rows: TgKeyboardButton[][] = []
  for (const t of tasks) {
    const sub = t.submission
    const waitedH = sub?.submittedAt ? Math.max(0, Math.floor((now - sub.submittedAt.getTime()) / 3_600_000)) : null
    const waited = waitedH != null ? (waitedH < 1 ? 'تازه رسیده' : waitedH < 24 ? `${faDigits(waitedH)} ساعت منتظر` : `${faDigits(Math.floor(waitedH / 24))} روز منتظر`) : ''
    const retry = sub && sub.attemptNo > 1 ? ` — نوبتِ ${faDigits(sub.attemptNo)}` : ''
    const again = sub?.returnedAt ? ' — ↩️ دوباره تحویل داده بعد از برگشت' : ''
    const attach = [sub?.fileName, sub?.audioName].filter(Boolean).map((n) => `📎 ${escapeTelegramHtml(String(n))}`).join(' · ')
    lines.push(
      `• <b>${escapeTelegramHtml(t.student.name)}</b> — «${escapeTelegramHtml(t.title)}»${retry}${again}` +
      (waited ? ` — ⏳ ${waited}` : '') +
      (t.dueDate ? ` — مهلت: ${escapeTelegramHtml(formatJalaliWithWeekday(t.dueDate))}` : '')
    )
    if (attach) lines.push(`  ${attach}`)
    if (sub?.revisionNote) lines.push(`  📝 یادداشتِ برگشتِ قبلی: «${escapeTelegramHtml(sub.revisionNote.slice(0, 120))}»`)
    rows.push([
      { text: `✅ بررسی — ${t.title.slice(0, 18)}`, callbackData: `v6:tchk:${t.id}` },
      { text: '↩️ برگشت', callbackData: `v6:tret:${t.id}` },
    ])
  }
  lines.push('', '<i>«بررسی» وضعیت را همان‌جا می‌بندد و شاگرد را خبر می‌کند؛ «برگشت» یادداشتِ اصلاح می‌پرسد.</i>')
  rows.push([{ text: '📋 تکالیف باز', callbackData: 'v6:tasks' }, { text: '🏠 خانه', callbackData: 'mn:thome' }])
  await deliver(u, lines.join('\n'), rows.slice(0, 22))
}

/** گام متنی تغییر مهلت تکلیف */
async function taskDueEditText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const task = st.taskId ? await db.task.findUnique({ where: { id: st.taskId }, include: { student: { select: { id: true, name: true, telegramChatId: true } } } }) : null
  if (!task) {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این تکلیف پیدا نشد 🤔 دوباره از پنل شروع کن.', {})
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
    if (!parsed.hasTime) {
      const dp = tehranParts(dueDate)
      dueDate = tehranInstant(dp.y, dp.m, dp.d, 23, 59, 0) // پایانِ روزِ تهران — نه ۲۳:۵۹ سرور
    } else {
      dueDate.setSeconds(0, 0)
    }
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

/**
 * دور ۸۴ — گام متنی «یادداشتِ برگشت برای اصلاح» از صفٔ بازبینیِ ربات.
 * متن استاد با sanitizeRevisionNote تمیز می‌شود (سقفِ ۲۰۰۰ — هم‌قاموسِ وب)،
 * «بدون» یعنی برگشتِ بی‌یادداشت. وضعیت به pending برمی‌گردد، returnedAt/
 * revisionNote ثبت، شاگرد با قیفِ مقاوم + کارتِ تازه خبر می‌شود.
 */
async function taskReturnText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const task = st.taskId
    ? await db.task.findUnique({ where: { id: st.taskId }, include: { student: true, submission: true } })
    : null
  if (!task || task.status !== 'submitted') {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این تحویلی دیگر در انتظار برگشت نیست.', {})
    return true
  }
  const bare = text.trim()
  const note = /^(بی.?یادداشت|بدون|ندارم)$/i.test(bare) ? null : sanitizeRevisionNote(text)
  dropState(u.chatId)
  const now = new Date()
  await db.task.update({ where: { id: task.id }, data: { status: 'pending' } })
  await db.submission
    .update({ where: { taskId: task.id }, data: { returnedAt: now, revisionNote: note } })
    .catch(() => {})
  await db.taskEdit
    .create({
      data: { taskId: task.id, summary: note ? `برگشت برای اصلاح (ربات) — «${note.slice(0, 80)}»` : 'برگشت برای اصلاح (ربات)' },
    })
    .catch(() => {})
  // اعلانِ مقاوم به شاگرد + کارتِ اکشن: دکمهٔ کارتِ تکلیف و تحویلِ اصلاح روی هم
  void notifyStudentTaskResult(
    { telegramChatId: task.student.telegramChatId, notifPrefs: task.student.notifPrefs },
    { studentName: task.student.name, taskTitle: task.title, kind: 'returned', revisionNote: note }
  )
  if (task.student.telegramChatId) {
    void sendTelegramHtml(
      task.student.telegramChatId,
      `↩️ <b>برگشت برای اصلاح</b>\n«${escapeTelegramHtml(task.title)}»${note ? `\n📝 ${escapeTelegramHtml(note.slice(0, 400))}` : ''}`,
      {
        keyboard: [
          [
            { text: '📚 کارتِ تکلیف', callbackData: `tk:${task.id}` },
            { text: '📤 ارسال نسخهٔ اصلاح‌شده', callbackData: `ent:${task.id}` },
          ],
        ],
      }
    ).catch(() => {})
  }
  await sendTelegramHtml(
    u.chatId,
    [
      `↩️ «<b>${escapeTelegramHtml(task.title)}</b>» برای ${escapeTelegramHtml(task.student.name)} برگشت خورد.`,
      note ? `📝 یادداشت: «${escapeTelegramHtml(note.slice(0, 200))}»` : 'بدون یادداشت.',
      'شاگرد خبردار شد 📨 — بعد از نسخهٔ اصلاح، دوباره همین‌جا می‌آید.',
    ].join('\n'),
    {}
  )
  await listReviewQueue(u)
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
      lines.push(`• ${p.paidAt ? formatJalali(p.paidAt) : '—'} — <b>${fmt(p.amount)} تومان</b> (${badge})`)
    }
  }

  lines.push('', 'پرداخت جدید که کردی از «💳 مالی» اعلامش کن تا سریع تایید شود.')

  // نسخهٔ ۲۸: وضعیت مالی شاگرد در همان پیام ویرایش می‌شود (از دکمه) — از دستورِ متنی پیام تازه
  await deliver(u, lines.join('\n'), [
    [{ text: '💳 اعلام پرداخت جدید', callbackData: 'v5pago' }],
    [{ text: '🔙 بازگشت', callbackData: 'mn:finanzas' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
  ])
  return true
}


// ————————————————————————————————————————————————
//  نسخهٔ ۱۲ — پنل باز: هاب شاگرد، پیام گروهی، مالی، یادآوری،
//  لیست انتظار، دستیار AI، تنظیمات، کانال لاگ
// ————————————————————————————————————————————————

/** ردیف دکمهٔ انصراف — زیر همهٔ پرسش‌های متنی */
function cancelRow(): TgKeyboardButton[][] {
  return [[{ text: '❌ انصراف و بازگشت', callbackData: 'v6:cancel' }]]
}

/** ذخیرهٔ امن تنظیمات تلگرام — خطا هرگز پنل را نمی‌شکند */
async function saveTelegramSettingsSafe(patch: Parameters<typeof saveTelegram>[0]): Promise<void> {
  try {
    await saveTelegram(patch)
  } catch (e) {
    console.warn('[v6] saveTelegram failed', e)
  }
}

// ——— هاب هر شاگرد: همهٔ کارها روی یک شاگرد ———

async function studentHub(u: TelegramUpdate, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) {
    await deliver(u, 'این شاگرد دیگر موجود نیست 🤔', [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]])
    return
  }
  // ——— فاز پنل‌ها: شاگرد غیرفعال هم دیده می‌شود — فعال‌سازی دوباره یا حذف کامل ———
  if (student.archived) {
    await deliver(
      u,
      [
        `👤 <b>${escapeTelegramHtml(student.name)}</b> — <b>غیرفعال است</b>`,
        '',
        'از فهرست‌ها پنهان است ولی همهٔ داده‌هایش می‌ماند. فعال‌سازی دوباره همین‌جاست.',
      ].join('\n'),
      [
        [{ text: '▶️ فعال‌سازی دوباره', callbackData: `v6:stunarch:${student.id}` }, { text: '🗑 حذف کامل', callbackData: `v6:stdel:${student.id}` }],
        [{ text: '👥 شاگردها', callbackData: 'v6:students' }, { text: '🏠 خانه', callbackData: 'mn:thome' }],
      ]
    )
    return
  }
  const [openTasks, nextSession, fin] = await Promise.all([
    db.task.count({ where: { studentId, status: 'pending' } }),
    db.session.findFirst({ where: { studentId, date: { gte: new Date() }, status: { not: 'canceled' } }, orderBy: { date: 'asc' } }),
    studentFinance(student.id).catch(() => null),
  ])
  const lines = [
    `👤 <b>${escapeTelegramHtml(student.name)}</b>${student.level ? ` — سطح ${escapeTelegramHtml(student.level)}` : ''}`,
    `🪪 تلگرام: ${student.telegramChatId ? '✅ وصل است' : '— وصل نیست'} · XP: ${faDigits(student.xp)}`,
    nextSession ? `📅 کلاس بعدی: ${escapeTelegramHtml(formatJalaliWithWeekday(nextSession.date))} ساعت ${hhmm(nextSession.date)}` : '📅 کلاسی در آینده ثبت نشده',
    `📚 تکلیف باز: ${faDigits(openTasks)}`,
    fin ? (fin.debt > 0 ? `💰 ماندهٔ حساب: <b>${fmt(fin.debt)} تومان</b>` : '💰 حساب تسویه است') : '',
  ].filter(Boolean)
  // نسخهٔ ۲۸: هاب شاگرد در همان پیام ویرایش می‌شود
  await deliver(
    u,
    lines.join('\n'),
    [
      [
        { text: '📅 کلاس', callbackData: `v6:stgo:session:${student.id}` },
        { text: '📚 تکلیف', callbackData: `v6:stgo:task:${student.id}` },
      ],
      [
        { text: '💰 پرداخت', callbackData: `v6:stgo:pay:${student.id}` },
        { text: '⭐ نمره', callbackData: `v6:stgo:grade:${student.id}` },
      ],
      [
        { text: '💬 پیام', callbackData: `v6:stgo:msg:${student.id}` },
        { text: '📝 یادداشت', callbackData: `v6:stgo:note:${student.id}` },
      ],
      [
        { text: '🎯 تغییر سطح', callbackData: `v6:stgo:level:${student.id}` },
        { text: '🔗 لینک اتصال', callbackData: `v6:stgo:link:${student.id}` },
      ],
      [
        { text: '🔐 دسترسی‌ها', callbackData: `mn:perm:${student.id}` },
        { text: '🗄 غیرفعال‌کردن', callbackData: `v6:stgo:arch:${student.id}` },
      ],
      [
        { text: '🗑 حذف کامل', callbackData: `v6:stdel:${student.id}` },
      ],
      [
        { text: '🔙 شاگردها', callbackData: 'v6:students' },
        { text: '🏠 خانه', callbackData: 'mn:thome' },
      ],
    ]
  )
}

/** ورودی هاب → جریان مربوطه روی همان شاگرد */
async function studentGo(u: TelegramUpdate, action: 'session' | 'task' | 'pay' | 'grade' | 'msg' | 'note' | 'level' | 'link' | 'arch', studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student || student.archived) {
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔', { keyboard: [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]] })
    return
  }
  if (action === 'session' || action === 'task' || action === 'pay' || action === 'grade') {
    return await studentPicked(u, action, studentId)
  }
  if (action === 'msg') {
    setState(u.chatId, { kind: 'msg', step: 'text', studentId })
    // نسخهٔ ۲۸: پرامپت‌های هاب شاگرد در همان پیام ویرایش می‌شوند
    await deliver(u, `💬 <b>پیام به ${escapeTelegramHtml(student.name)}</b>\n\nمتن پیامت را بنویس — مستقیم به تلگرامش می‌رود و گفتگو باز می‌ماند.`, cancelRow())
    return
  }
  if (action === 'note') {
    setState(u.chatId, { kind: 'note', step: 'text', studentId })
    await deliver(u, `📝 <b>یادداشت دربارهٔ ${escapeTelegramHtml(student.name)}</b>\n\nبنویس — در پروفایلش ذخیره می‌شود (از پنل وب هم دیده می‌شود).`, cancelRow())
    return
  }
  if (action === 'level') {
    setState(u.chatId, { kind: 'level', step: 'text', studentId })
    await deliver(u, `🎯 <b>سطح جدیدِ ${escapeTelegramHtml(student.name)}</b>\n\nمثلاً <code>A1</code> · <code>A2</code> · <code>B1</code> · <code>B2</code> · <code>C1</code> — یا «حذف» برای پاک‌کردن سطح.`, cancelRow())
    return
  }
  if (action === 'link') {
    const origin = (await getPublicBaseUrl()) || ''
    const bot = await import('@/lib/telegram').then((m) => m.getBotUsername()).catch(() => null)
    const deep = bot ? `https://t.me/${bot}?start=${student.token}` : `/start ${student.token}`
    const parentDeep = bot ? `https://t.me/${bot}?start=p-${student.parentToken}` : null
    // نسخهٔ ۲۸: صفحهٔ لینک اتصال در همان پیام ویرایش می‌شود
    await deliver(
      u,
      [
        `🔗 <b>لینک اتصالِ ${escapeTelegramHtml(student.name)}</b>`,
        '',
        'شاگرد (اعلان تکلیف/کلاس/AI):',
        escapeTelegramHtml(deep),
        student.telegramChatId ? '\n✅ تلگرامش وصل است — نیازی به لینک نیست.' : '',
        '',
        parentDeep ? `گزارش والدین:\n${escapeTelegramHtml(parentDeep)}` : '',
        origin ? `\nپنل وب شاگرد:\n${escapeTelegramHtml(origin + '/?s=' + student.token)}` : '',
      ].filter(Boolean).join('\n'),
      [[{ text: '🔙 پروفایل شاگرد', callbackData: `v6:stu:${student.id}` }]]
    )
    return
  }
  if (action === 'arch') {
    // فاز پنل‌ها: پرسشِ تایید غیرفعال‌کردن در همان پیام ویرایش می‌شود
    await deliver(
      u,
      [
        `🗄 <b>غیرفعال‌کردن ${escapeTelegramHtml(student.name)}؟</b>`,
        '',
        'از همهٔ فهرست‌ها پنهان می‌شود ولی داده‌هایش می‌ماند — فعال‌سازی دوباره از «🗄 غیرفعال‌ها» همیشه ممکن است.',
      ].join('\n'),
      [
        [
          { text: '✅ بله، غیرفعال کن', callbackData: `v6:starch:${student.id}` },
          { text: '❌ انصراف', callbackData: `v6:stu:${student.id}` },
        ],
      ]
    )
    return
  }
}

async function studentArchive(u: TelegramUpdate, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student || student.archived) {
    await deliver(u, 'این شاگرد دیگر موجود نیست 🤔', [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]])
    return
  }
  await db.student.update({ where: { id: student.id }, data: { archived: true } })
  void logBotEvent({ kind: 'info', title: `غیرفعال‌کردن از ربات: ${student.name}`, chatId: u.chatId, studentId: student.id })
  // فاز پنل‌ها: همان پیام ویرایش می‌شود + دکمهٔ «فعال‌سازی دوباره» برای بازگشت یک‌تایی
  await deliver(
    u,
    `🗄 <b>${escapeTelegramHtml(student.name)}</b> غیرفعال (بایگانی) شد.\nاز فهرست‌ها پنهان می‌شود ولی همهٔ داده‌هایش می‌ماند.`,
    [
      [{ text: '▶️ فعال‌سازی دوباره', callbackData: `v6:stunarch:${student.id}` }, { text: '👥 شاگردها', callbackData: 'v6:students' }],
      [{ text: '🏠 خانه', callbackData: 'mn:thome' }],
    ]
  )
}

// ——— فاز پنل‌ها: فعال‌سازی دوباره / حذف کامل / فهرست غیرفعال‌ها ———

/** فعال‌سازی دوبارهٔ شاگرد غیرفعال — v6:stunarch:<id> */
async function studentUnarchive(u: TelegramUpdate, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) {
    await deliver(u, 'این شاگرد دیگر موجود نیست 🤔', [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]])
    return
  }
  await db.student.update({ where: { id: student.id }, data: { archived: false } })
  void logBotEvent({ kind: 'info', title: `فعال‌سازی دوباره از ربات: ${student.name}`, chatId: u.chatId, studentId: student.id })
  await studentHub(u, studentId)
}

/** فهرست شاگردهای غیرفعال — v6:archived */
async function listArchivedStudents(u: TelegramUpdate): Promise<void> {
  const students = await db.student.findMany({
    where: { archived: true },
    orderBy: { name: 'asc' },
    take: 26,
    select: { id: true, name: true, level: true },
  })
  if (students.length === 0) {
    await deliver(u, 'هیچ شاگرد غیرفعالی نداری ✅', [[{ text: '👥 شاگردها', callbackData: 'v6:students' }, { text: '🏠 خانه', callbackData: 'mn:thome' }]])
    return
  }
  const lines = students.map((s) => `• ${escapeTelegramHtml(s.name)}${s.level ? ` (${escapeTelegramHtml(s.level)})` : ''}`)
  const rows: TgKeyboardButton[][] = students.map((s) => [{ text: `▶️ فعال‌سازی ${s.name.slice(0, 22)}`, callbackData: `v6:stunarch:${s.id}` }])
  rows.push([{ text: '👥 شاگردها', callbackData: 'v6:students' }, { text: '🏠 خانه', callbackData: 'mn:thome' }])
  await deliver(u, `🗄 <b>شاگردهای غیرفعال (${faDigits(students.length)})</b>\n\n${lines.join('\n')}\n\n<i>روی هر کدام بزن تا دوباره فعال شود.</i>`, rows)
}

/** حذف کاملِ بی‌بازگشت — سنگ‌مزار آبشاری + حذف ردیف‌ها + سینک (بدون ارسال پیام؛ تست‌پذیر) */
export async function deleteStudentHard(studentId: string): Promise<boolean> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) return false
  const { entombStudentCascadeTx, purgeStudentNonFkChildren } = await import('@/lib/tombstones')
  // آپدیت فوق‌سنگین — همان پروتکل اتمیکِ مسیر وب (/api/students/[id] DELETE):
  // ۱) پاک‌سازی فرزندانِ بدونِ FK (خودش تراکنش است)
  // ۲) سنگ‌مزار آبشاری + حذف شاگرد «در یک تراکنش» — قبلاً purge/entomb/delete سه
  // گامِ جدا بودند؛ شکستِ گام سوم شاگردِ زنده ولی بی‌فرزند و سنگ‌مزارشده باقی
  // می‌گذاشت و echo سینک شاگرد را در نمونهٔ دیگر حذف می‌کرد → واگرایی دائمی
  try {
    await purgeStudentNonFkChildren(studentId)
    await db.$transaction(
      async (tx) => {
        await entombStudentCascadeTx(tx, studentId)
        await tx.student.delete({ where: { id: studentId } })
      },
      { timeout: 30_000 }
    )
  } catch {
    return false
  }
  // GroupMember رابطهٔ FK ندارد — حذف آبشاری دیتابیس شاملش نمی‌شود
  try { await db.groupMember.deleteMany({ where: { studentId } }) } catch { /* ignore */ }
  try { await import('@/lib/sync').then(({ kickSync }) => kickSync()) } catch { /* بی‌صدا */ }
  return true
}

/** کارت تایید حذف کامل — v6:stdel:<id> */
async function studentDeleteConfirm(u: TelegramUpdate, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) {
    await deliver(u, 'این شاگرد دیگر موجود نیست 🤔', [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]])
    return
  }
  const counts = await Promise.all([
    db.task.count({ where: { studentId } }),
    db.session.count({ where: { studentId } }),
    db.payment.count({ where: { studentId } }).catch(() => 0),
    db.gradeEntry.count({ where: { studentId } }).catch(() => 0),
  ]).catch(() => [0, 0, 0, 0] as number[])
  await deliver(
    u,
    [
      `🗑 <b>حذف کاملِ ${escapeTelegramHtml(student.name)}؟</b>`,
      '',
      `همهٔ داده‌هایش برای همیشه پاک می‌شود: ${faDigits(counts[0])} تکلیف · ${faDigits(counts[1])} کلاس · ${faDigits(counts[2])} پرداخت · ${faDigits(counts[3])} نمره.`,
      '<b>برگشت‌ناپذیر است.</b> اگر فقط می‌خواهی از فهرست‌ها برود، «غیرفعال‌کردن» جای امن‌تری است.',
    ].join('\n'),
    [
      [{ text: '🗑 بله، حذف کامل', callbackData: `v6:stdelok:${student.id}` }, { text: '❌ انصراف', callbackData: `v6:stu:${student.id}` }],
      [{ text: '👥 شاگردها', callbackData: 'v6:students' }],
    ]
  )
}

/** اجرای حذف کامل — v6:stdelok:<id> */
async function studentDeleteDone(u: TelegramUpdate, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) {
    await deliver(u, 'این شاگرد دیگر موجود نیست 🤔', [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]])
    return
  }
  const ok = await deleteStudentHard(studentId)
  void logBotEvent({ kind: 'info', title: `حذف کامل از ربات: ${student.name}`, chatId: u.chatId, studentId })
  await deliver(
    u,
    ok
      ? `🗑 <b>${escapeTelegramHtml(student.name)}</b> به‌کلی حذف شد — داده‌هایش هم در نمونهٔ ابری پاک می‌شوند.`
      : `حذف ${escapeTelegramHtml(student.name)} ممکن نشد — از پنل وب دوباره امتحان کن.`,
    [[{ text: '👥 شاگردها', callbackData: 'v6:students' }, { text: '🏠 خانه', callbackData: 'mn:thome' }]]
  )
}

// ——— متن پیام به شاگرد ———

async function msgText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const student = st.studentId ? await db.student.findUnique({ where: { id: st.studentId } }) : null
  if (!student?.telegramChatId) {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این شاگرد وصل نیست یا موجود نیست 🤔', { keyboard: [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]] })
    return true
  }
  dropState(u.chatId)
  const r = await sendTelegramHtml(student.telegramChatId, `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(text.slice(0, 1500))}`)
  await setTeacherReplyTarget(student.id)
  await sendTelegramHtml(
    u.chatId,
    r.ok ? `✅ رسید به ${escapeTelegramHtml(student.name)}\n<i>گفتگو باز است — همین‌طور بنویس؛ پیام‌های بعدی‌ات هم به او می‌رود.</i>` : 'ارسال نشد 🙈',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
  return true
}

// ——— یادداشت استاد دربارهٔ شاگرد ———

async function noteText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const student = st.studentId ? await db.student.findUnique({ where: { id: st.studentId } }) : null
  if (!student) {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔', { keyboard: [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]] })
    return true
  }
  dropState(u.chatId)
  await db.studentNote.create({ data: { studentId: student.id, text: text.slice(0, 500) } })
  await sendTelegramHtml(u.chatId, `📝 یادداشت برای ${escapeTelegramHtml(student.name)} ثبت شد.`, { keyboard: [[{ text: '🔙 پروفایل شاگرد', callbackData: `v6:stu:${student.id}` }]] })
  return true
}

// ——— تغییر سطح ———

async function levelText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const student = st.studentId ? await db.student.findUnique({ where: { id: st.studentId } }) : null
  if (!student) {
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'این شاگرد دیگر موجود نیست 🤔', { keyboard: [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]] })
    return true
  }
  // اپدیت فوق‌سنگین — «-» مستقل (نه هر خط تکی در وسط رشته): B1-C1 دیگر حذف سطح نیست
  const level = /حذف|بی.?سطح|بدون|^(?:-|—)$/.test(text.trim()) ? null : text.trim().slice(0, 20) || null
  dropState(u.chatId)
  await db.student.update({ where: { id: student.id }, data: { level } })
  if (student.telegramChatId && level) {
    void sendTelegramHtml(student.telegramChatId, `🎯 سطح تو در کلاس به <b>${escapeTelegramHtml(level)}</b> به‌روز شد.`).catch(() => {})
  }
  await sendTelegramHtml(
    u.chatId,
    level ? `✅ سطح ${escapeTelegramHtml(student.name)} شد: <b>${escapeTelegramHtml(level)}</b>` : `✅ سطح ${escapeTelegramHtml(student.name)} حذف شد.`,
    { keyboard: [[{ text: '🔙 پروفایل شاگرد', callbackData: `v6:stu:${student.id}` }]] }
  )
  return true
}

// ——— پیام گروهی ———

async function broadcastText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const body = text.trim().slice(0, 1500)
  if (body.length < 2) {
    await sendTelegramHtml(u.chatId, 'متن پیام خالی است — دوباره بفرست 🙏', { keyboard: cancelRow() })
    return true
  }
  st.title = body
  st.step = 'confirm'
  await sendTelegramHtml(
    u.chatId,
    [
      '📣 <b>پیش‌نمایش پیام گروهی</b>',
      '',
      escapeTelegramHtml(body),
      '',
      'ارسال شود؟ (به همهٔ شاگردهای وصل‌شدهٔ تلگرام)',
    ].join('\n'),
    {
      keyboard: [
        [{ text: '✅ ارسال', callbackData: 'v6:bsend' }],
        [
          { text: '✏️ ویرایش', callbackData: 'v6:broadcast' },
          { text: '❌ انصراف', callbackData: 'v6:cancel' },
        ],
      ],
    }
  )
  return true
}

async function broadcastSend(u: TelegramUpdate): Promise<void> {
  const st = getState(u.chatId)
  const body = st?.title
  dropState(u.chatId)
  if (!st || !body) {
    await sendTelegramHtml(u.chatId, 'متن پیام از دست رفت — دوباره از پنل شروع کن. 🙏')
    return
  }
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    select: { id: true, name: true, telegramChatId: true, silencioUntil: true },
  })
  if (students.length === 0) {
    await sendTelegramHtml(u.chatId, 'هنوز شاگردی تلگرامش را وصل نکرده است.', { keyboard: [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }]] })
    return
  }
  let okCount = 0
  for (const s of students) {
    // پیام استاد مهم است — حالت سکوتِ اعلان‌های غیرضروری را رد می‌کند
    const r = await sendTelegramHtml(s.telegramChatId!, `📣 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(body)}`).catch(() => null)
    if (r?.ok) okCount++
  }
  void logBotEvent({ kind: 'info', title: `پیام گروهی از ربات به ${okCount} شاگرد`, chatId: u.chatId, detail: body.slice(0, 120) })
  await sendTelegramHtml(
    u.chatId,
    `📣 پیام گروهی به <b>${faDigits(okCount)}</b> از ${faDigits(students.length)} شاگردِ وصل‌شده رسید.${okCount < students.length ? ` (${faDigits(students.length - okCount)} نفر وصل نیست/ارسال نشد)` : ''}`,
    { keyboard: [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }]] }
  )
}

// ——— مالی کلاس ———

async function classFinanceCard(u: TelegramUpdate): Promise<void> {
  const fin = await financeOverview().catch(() => null)
  if (!fin) {
    await deliver(u, 'ماژول مالی هنوز فعال نشده است 🙏', [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }]])
    return
  }
  const debtors = fin.students.filter((r) => r.debt > 0).slice(0, 6)
  const lines = [
    '💰 <b>مالی کلاس</b>',
    '',
    `ماندهٔ کلِ دریافتی: <b>${fmt(fin.totalDebt)} تومان</b>`,
    `درآمد این ماه: <b>${fmt(fin.monthIncome)} تومان</b> (${faDigits(fin.monthPaymentCount)} پرداخت)`,
    `ساعت تدریس این ماه: <b>${faDigits(fin.taughtHours)}</b> ساعت${fin.incomePerHour != null ? ` — درآمد هر ساعت: ${fmt(fin.incomePerHour)} تومان` : ''}`,
  ]
  if (debtors.length) {
    lines.push('', '<b>ماندهٔ شاگردها:</b>')
    for (const d of debtors) lines.push(`• ${escapeTelegramHtml(d.name)}: <b>${fmt(d.debt)} تومان</b>`)
  }
  // نسخهٔ ۲۸: کارت مالی کلاس در همان پیام ویرایش می‌شود
  await deliver(u, lines.join('\n'), [
    [{ text: '💰 ثبت پرداخت', callbackData: 'v6:pay_new' }],
    [{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }],
  ])
}

// ——— یادآوری‌ها همین حالا ———

async function runRemindersNow(u: TelegramUpdate): Promise<void> {
  const { sendDebtReminders, sendPackageAlerts } = await import('./telegram-v5')
  const [debt, pack] = await Promise.all([
    sendDebtReminders().catch(() => -1),
    sendPackageAlerts().catch(() => -1),
  ])
  // نسخهٔ ۲۸: نتیجهٔ یادآوری‌ها در همان پیام ویرایش می‌شود
  await deliver(
    u,
    [
      '⏰ <b>یادآوری‌ها اجرا شد</b>',
      debt >= 0 ? `• یادآوری بدهی: به ${faDigits(debt)} شاگرد فرستاده شد` : '• یادآوری بدهی: خطا',
      pack >= 0 ? `• هشدار بسته: به ${faDigits(pack)} شاگرد فرستاده شد` : '• هشدار بسته: خطا',
    ].join('\n'),
    [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }]]
  )
}

// ——— لیست انتظار ———

async function waitlistCard(u: TelegramUpdate): Promise<void> {
  const entries = await db.waitlistEntry.findMany({
    where: { status: 'waitlist' },
    orderBy: { createdAt: 'asc' },
    take: 10,
  })
  if (entries.length === 0) {
    await deliver(u, 'لیست انتظار خالی است ✅ (ثبت‌نام‌ها با /registro همین‌جا می‌آیند)', [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }]])
    return
  }
  const rows: TgKeyboardButton[][] = []
  const lines: string[] = ['📥 <b>لیست انتظار</b>', '']
  for (const e of entries) {
    lines.push(`• <b>${escapeTelegramHtml(e.name)}</b>${e.level ? ` (سطح ${escapeTelegramHtml(e.level)})` : ''}${e.phone ? ` — ${escapeTelegramHtml(e.phone)}` : ''}${e.source === 'bot' ? ' — از ربات' : ''}`)
    rows.push([
      { text: `✅ ${e.name.slice(0, 14)}`, callbackData: `v6:wladd:${e.id}` },
      { text: '❌ رد', callbackData: `v6:wldrop:${e.id}` },
    ])
  }
  rows.push([{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }])
  // نسخهٔ ۲۸: لیست انتظار در همان پیام ویرایش می‌شود (بعد از wladd/wldrop هم همین‌جا تازه می‌شود)
  await deliver(u, lines.join('\n'), rows)
}

async function waitlistDecide(u: TelegramUpdate, entryId: string, approve: boolean): Promise<void> {
  const entry = await db.waitlistEntry.findUnique({ where: { id: entryId } })
  if (!entry) {
    await sendTelegramHtml(u.chatId, 'این درخواست دیگر موجود نیست 🤔', { keyboard: [[{ text: '📥 لیست انتظار', callbackData: 'v6:waitlist' }]] })
    return
  }
  if (!approve) {
    await db.waitlistEntry.update({ where: { id: entry.id }, data: { status: 'dropped' } })
    // نسخهٔ ۲۸: بعد از رد، فهرست انتظار در همان پیام تازه می‌شود — پیامِ نتیجهٔ جدا لازم نیست
    await waitlistCard(u)
    return
  }
  const { ensureDefaultTeacher } = await import('@/lib/teachers')
  await ensureDefaultTeacher().catch(() => {})
  const open = await db.teacher.findFirst({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
  const student = await db.student.create({
    data: {
      name: entry.name,
      level: entry.level || null,
      teacherId: open?.id ?? null,
      token: randomBytes(32).toString('hex'),
      parentToken: randomBytes(32).toString('hex'),
    },
  })
  await db.waitlistEntry.update({ where: { id: entry.id }, data: { status: 'converted' } })
  const bot = await import('@/lib/telegram').then((m) => m.getBotUsername()).catch(() => null)
  const deep = bot ? `https://t.me/${bot}?start=${student.token}` : `/start ${student.token}`
  await sendTelegramHtml(
    u.chatId,
    [
      `✅ <b>${escapeTelegramHtml(entry.name)}</b> به شاگردها اضافه شد.`,
      '',
      'لینک اتصال تلگرامش را برایش بفرست تا اعلان‌ها فعال شود:',
      escapeTelegramHtml(deep),
    ].join('\n'),
    { keyboard: [[{ text: '📅 ثبت اولین کلاس', callbackData: `v6:stgo:session:${student.id}` }], [{ text: '🔙 لیست انتظار', callbackData: 'v6:waitlist' }]] }
  )
  void logBotEvent({ kind: 'info', title: `پذیرش از لیست انتظار: ${entry.name}`, chatId: u.chatId, studentId: student.id })
}

// ——— دستیار AI استاد (حافظه‌دار) ———

async function copilotText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  void st
  const body = text.trim()
  if (!body) return true
  // پایان گفتگو با /panel یا /cancel
  const teacher = await db.teacher.findFirst({ orderBy: { createdAt: 'asc' } })
  const name = await getTeacherName()
  await sendTelegramHtml(u.chatId, '🤖 در حال فکر کردن…')
  try {
    const reply = await teacherChat(
      teacher ? { id: teacher.id, name: String(teacher.name || name) } : { id: 'teacher', name },
      [{ role: 'user', content: body }],
      { saveMemory: true }
    )
    // دور ۱: خروجی خام AI با parse_mode=HTML می‌شکست (یک «<» کافی بود تا پیام گم شود)
    await sendTelegramHtml(u.chatId, escapeTelegramHtml(reply.slice(0, 3800)), { keyboard: [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:cancel' }]] })
  } catch (e) {
    await sendTelegramHtml(
      u.chatId,
      `الان جواب نمی‌توانم بدهم 🙏 (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 100) : 'خطا')})\nدوباره امتحان کن.`,
      { keyboard: [[{ text: '🔙 پنل مدیریت', callbackData: 'v6:cancel' }]] }
    )
  }
  return true
}

// ——— انتخاب گیرندهٔ گفتگوی پیوسته ———

async function pickReplyTarget(u: TelegramUpdate): Promise<void> {
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    orderBy: { name: 'asc' },
    take: 10,
    select: { id: true, name: true },
  })
  if (students.length === 0) {
    await sendTelegramHtml(u.chatId, 'هنوز شاگردی تلگرامش را وصل نکرده است.', { keyboard: [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]] })
    return
  }
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < students.length; i += 2) {
    rows.push(
      students.slice(i, i + 2).map((s) => ({
        text: s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name,
        callbackData: `v6:msgto:${s.id}`,
      }))
    )
  }
  rows.push([{ text: '🔙 پنل مدیریت', callbackData: 'v6:menu' }])
  await sendTelegramHtml(u.chatId, '💬 گفتگو با <b>کدام شاگرد</b>؟\n<i>بعد از انتخاب، پیامت را بنویس — گفتگو باز می‌ماند.</i>', { keyboard: rows })
}

async function replyTargetChosen(u: TelegramUpdate, studentId: string): Promise<void> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student?.telegramChatId || student.archived) {
    await sendTelegramHtml(u.chatId, 'این شاگرد وصل نیست 🤔', { keyboard: [[{ text: '👥 شاگردها', callbackData: 'v6:students' }]] })
    return
  }
  await setTeacherReplyTarget(student.id)
  // نسخهٔ ۲۸: انتخاب گیرندهٔ گفتگو در همان پیام ویرایش می‌شود (v6:msgto)
  await deliver(
    u,
    `✅ گیرندهٔ فعال: <b>${escapeTelegramHtml(student.name)}</b>\n\nپیامت را بنویس — همهٔ پیام‌های بعدی‌ات به او می‌رود تا اینکه «پایان گفتگو» را بزنی.`,
    [[{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }]]
  )
}

// ——— تنظیمات ربات ———

async function settingsCard(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  const usage = await usageToday().catch(() => ({ count: 0, limit: 100 }))
  const { getDiarioLimits } = await import('@/lib/diario')
  const lim = await getDiarioLimits().catch(() => null)
  const lines = [
    '⚙️ <b>تنظیمات ربات</b>',
    '',
    `اعلان تحویل تکلیف: ${t?.notifySubmissions !== false ? '✅ روشن' : '❌ خاموش'}`,
    `اعلان نمره/بازخورد: ${t?.notifyChecks !== false ? '✅ روشن' : '❌ خاموش'}`,
    `کانال لاگ: ${t?.logChannelId ? '✅ فعال' : '— تنظیم نشده'}`,
    `مصرف AI امروز: ${faDigits(usage.count)}/${faDigits(usage.limit)}`,
  ]
  if (lim) {
    lines.push(
      `📝 متن روزانهٔ شاگردها: ${faDigits(lim.minLen)}–${faDigits(lim.maxLen)} حرف${lim.maxWords > 0 ? ` · سقف ${faDigits(lim.maxWords)} کلمه` : ''}${lim.minWords > 0 ? ` · حداقل ${faDigits(lim.minWords)} کلمه` : ''} · سهم روزانه: ${faDigits(lim.dailyCount)}`,
      lim.scopeNote ? `🎯 محدودهٔ فعلی: ${escapeTelegramHtml(lim.scopeNote.slice(0, 80))}` : '<i>🎯 محدودهٔ ویژه هنوز ثبت نشده</i>',
    )
  }
  // نسخهٔ ۲۸: تنظیمات در همان پیام ویرایش می‌شود (بعد از toggle هم همین‌جا تازه می‌شود)
  await deliver(u, lines.join('\n'), [
    [
      { text: t?.notifySubmissions !== false ? '🔕 خاموش‌کردن اعلان تحویل' : '🔔 روشن‌کردن اعلان تحویل', callbackData: 'v6:tg:subm' },
    ],
    [
      { text: t?.notifyChecks !== false ? '🔕 خاموش‌کردن اعلان نمره' : '🔔 روشن‌کردن اعلان نمره', callbackData: 'v6:tg:checks' },
    ],
    [{ text: '📝 محدودیت‌های متن روزانه', callbackData: 'mn:tdiario' }],
    [
      { text: '📢 راه‌اندازی کانال لاگ', callbackData: 'v6:logch' },
      ...(t?.logChannelId ? [{ text: '🗑 حذف کانال لاگ', callbackData: 'v6:logchdel' }] : []) as { text: string; callbackData: string }[],
    ],
    [{ text: '🔙 بازگشت', callbackData: 'mn:tsettings' }, { text: '🏠 خانه', callbackData: 'mn:thome' }],
  ])
}

async function toggleNotify(u: TelegramUpdate, which: 'submissions' | 'checks'): Promise<void> {
  const t = await getTelegram()
  if (which === 'submissions') await saveTelegramSettingsSafe({ notifySubmissions: !(t?.notifySubmissions !== false) })
  else await saveTelegramSettingsSafe({ notifyChecks: !(t?.notifyChecks !== false) })
  await settingsCard(u)
}

// ——— محدودیت‌های متن روزانه — جریان ورودی استاد (نسخهٔ ۲۶) ———

const DL_FIELD_FA: Record<string, string> = {
  min: 'حداقل طول متن (حرف)',
  max: 'حداکثر طول متن (حرف)',
  count: 'سهم روزانهٔ هر شاگرد (تعداد متن)',
  scope: 'محدودهٔ ویژهٔ فیدبک',
  maxw: 'حداکثر تعداد کلمه (۰ = بی‌سقف)',
  minw: 'حداقل تعداد کلمه (۰ = بی‌سقف)',
}

async function startDiarioLimitFlow(u: TelegramUpdate, field: 'min' | 'max' | 'count' | 'scope' | 'maxw' | 'minw'): Promise<void> {
  setState(u.chatId, { kind: 'diario', step: field })
  const { getDiarioLimits, DIARIO_LIMIT_DEFAULTS } = await import('@/lib/diario')
  const lim = await getDiarioLimits().catch(() => DIARIO_LIMIT_DEFAULTS)
  const cur = field === 'min' ? lim.minLen : field === 'max' ? lim.maxLen : field === 'count' ? lim.dailyCount : field === 'maxw' ? lim.maxWords : field === 'minw' ? lim.minWords : lim.scopeNote
  const guide: Record<string, string> = {
    min: 'فقط عدد بفرست (۳ تا ۲۰۰۰) — مثلاً <code>80</code>',
    max: 'فقط عدد بفرست (۵۰ تا ۸۰۰۰) — مثلاً <code>1500</code>',
    count: 'فقط عدد بفرست (۱ تا ۲۰) — مثلاً <code>3</code>',
    maxw: 'فقط عدد بفرست (۰ تا ۲۰۰۰؛ ۰ یعنی بی‌سقف) — مثلاً <code>120</code>',
    minw: 'فقط عدد بفرست (۰ تا ۱۰۰۰؛ ۰ یعنی بی‌سقف) — مثلاً <code>20</code>',
    scope: 'در یک جمله بنویس فیدبک‌ها روی چه چیزی تمرکز کند — مثلاً:\n«این ماه تمرکز روی زمان حال ساده؛ موضوع‌ها: تعطیلات و سفر»\nبرای پاک‌کردن: «بی‌محدوده»',
  }
  await sendTelegramHtml(
    u.chatId,
    [
      `📝 <b>${DL_FIELD_FA[field]}</b>`,
      '',
      `مقدار فعلی: ${typeof cur === 'number' ? faDigits(cur) : (cur ? `«${escapeTelegramHtml(cur.slice(0, 120))}»` : '— ثبت نشده')}`,
      '',
      guide[field],
    ].join('\n'),
    { keyboard: [[{ text: '❌ انصراف', callbackData: 'v6:dlx' }]] }
  )
}

async function diarioLimitText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  const field = st.step as 'min' | 'max' | 'count' | 'scope' | 'maxw' | 'minw'
  const raw = text.trim()
  const { setDiarioLimits } = await import('@/lib/diario')
  if (field === 'scope') {
    const scope = /^بی.?محدوده|پاک|حذف$/i.test(raw) ? '' : raw.slice(0, 600)
    await setDiarioLimits({ scopeNote: scope })
    dropState(u.chatId)
    const { renderMenu } = await import('./bot-menu')
    await renderMenu(u, 'tdiario')
    return true
  }
  const num = parseInt(faToLatinDigits(raw).replace(/[^0-9]/g, ''), 10)
  // نسخهٔ ۳۲ — برای سقف/کف کلمه، صفر یعنی «بی‌سقف» و مجاز است
  const zeroOk = field === 'maxw' || field === 'minw'
  if (isNaN(num) || (!zeroOk && num < 1) || num < 0) {
    await sendTelegramHtml(u.chatId, 'فقط عدد بفرست — مثلاً <code>80</code>. دوباره:', { keyboard: [[{ text: '❌ انصراف', callbackData: 'v6:dlx' }]] })
    return true
  }
  if (field === 'min') await setDiarioLimits({ minLen: num })
  else if (field === 'max') await setDiarioLimits({ maxLen: num })
  else if (field === 'maxw') await setDiarioLimits({ maxWords: num })
  else if (field === 'minw') await setDiarioLimits({ minWords: num })
  else await setDiarioLimits({ dailyCount: num })
  dropState(u.chatId)
  const { renderMenu } = await import('./bot-menu')
  await renderMenu(u, 'tdiario')
  return true
}

// ——— ثبت کانال لاگ با آدرس متنی ———

async function logchText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  void st
  const raw = text.trim()
  const ch = /^@[A-Za-z0-9_]{3,64}$/.exec(raw)?.[0] || (/^-?100\d{7,12}$|^\d{5,12}$/.exec(faToLatinDigits(raw))?.[0] ?? null)
  if (!ch) {
    await sendTelegramHtml(u.chatId, 'آدرس را این‌طور بفرست: <code>@اسم‌کانال</code> یا <code>-1001234567890</code> — یا پیامی از کانال را فوروارد کن.', { keyboard: cancelRow() })
    return true
  }
  const test = await sendTelegramMessageDetailed(ch, '✅ این کانال به‌عنوان «کانال لاگ» دفتر کلاس ثبت شد — از همین لحظه همهٔ پیام‌های کاربران (حتی یک نقطه) اینجا فوروارد می‌شود.')
  if (!test.ok) {
    await sendTelegramHtml(
      u.chatId,
      [
        `ثبت نشد: <code>${escapeTelegramHtml(String((test as { errorFa?: string }).errorFa || 'خطا').slice(0, 140))}</code>`,
        'ربات باید ادمین کانال باشد. ادمینش کن و دوباره آدرس را بفرست.',
      ].join('\n'),
      { keyboard: cancelRow() }
    )
    return true
  }
  dropState(u.chatId)
  await saveTelegramSettingsSafe({ logChannelId: ch })
  await sendTelegramHtml(u.chatId, '✅ کانال لاگ ثبت شد — پیام‌ها از همین حالا فوروارد می‌شوند.', { keyboard: [[{ text: '⚙️ تنظیمات', callbackData: 'v6:settings' }]] })
  return true
}

// ————————— پیکربندی گوگل درایو از خودِ ربات — نسخهٔ ۲۴ —————————

/** سینک فوری پس از تغییر تنظیمات درایو تا سایت ابری همان لحظه کلیدهای تازه را بگیرد */
async function kickDriveSync(): Promise<void> {
  try {
    const { kickSync } = await import('./sync')
    kickSync()
  } catch { /* اختیاری */ }
}

/** ذخیرهٔ تنظیمات درایو با حفظ بقیهٔ فیلدها (refreshToken و … ) — teacherEmail='' یعنی حذف */
async function saveDrivePatch(patch: {
  clientId?: string
  clientSecret?: string
  teacherEmail?: string
}): Promise<void> {
  const prev = (await getDrive()) || { clientId: '', clientSecret: '' }
  const email = patch.teacherEmail !== undefined
    ? (patch.teacherEmail.trim() ? patch.teacherEmail.trim() : undefined)
    : prev.teacherEmail
  // مرحلهٔ ۱۳ ممیزی: نوشتن از نقطهٔ واحدِ رمزکننده (setDriveSettings)
  await setDriveSettings({
    clientId: patch.clientId !== undefined ? patch.clientId : prev.clientId,
    clientSecret: patch.clientSecret !== undefined ? patch.clientSecret : prev.clientSecret,
    refreshToken: prev.refreshToken,
    teacherEmail: email,
  })
  await kickDriveSync()
}

/** ثبت Client ID گوگل از گفتگو */
async function driveCidText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  void st
  const cid = text.trim().replace(/^["'\s]+|["'\s]+$/g, '')
  if (!/^[0-9A-Za-z-]+\.apps\.googleusercontent\.com$/.test(cid)) {
    await sendTelegramHtml(
      u.chatId,
      [
        'این شبیه Client ID گوگل نیست 🙏',
        'باید با عدد شروع شود و به <code>.apps.googleusercontent.com</code> تمام شود.',
        'از «Credentials ← OAuth client ID» در Google Cloud Console کپیش کن و دوباره بفرست.',
      ].join('\n'),
      { keyboard: cancelRow() }
    )
    return true
  }
  dropState(u.chatId)
  await saveDrivePatch({ clientId: cid })
  await sendTelegramHtml(
    u.chatId,
    [
      '✅ <b>Client ID ثبت شد.</b>',
      '',
      'حالا Client Secret را هم ثبت کن (اگر نداری، از «🔑 ثبت Client Secret»).',
    ].join('\n'),
    { keyboard: [[{ text: '🔒 ثبت Client Secret', callbackData: 'v6:dcsec' }, { text: '⚙️ پیکربندی گوگل', callbackData: 'mn:tdrivesetup' }]] }
  )
  return true
}

/** ثبت Client Secret گوگل — پیام فرستنده بعد از ذخیره پاک می‌شود */
async function driveSecretText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  void st
  const sec = text.trim()
  if (sec.length < 10 || /\s/.test(sec)) {
    await sendTelegramHtml(
      u.chatId,
      'این شبیه Client Secret نیست 🙏 — رشتهٔ بلند بدون فاصله است (معمولاً با GOCSPX شروع می‌شود). دوباره بفرست.',
      { keyboard: cancelRow() }
    )
    return true
  }
  dropState(u.chatId)
  await saveDrivePatch({ clientSecret: sec })
  // پاک‌کردن پیام مخفی از گفتگو (اگر ممکن بود)
  if (u.messageId) void deleteTelegramMessage(u.chatId, u.messageId)
  await sendTelegramHtml(
    u.chatId,
    [
      '✅ <b>Client Secret ثبت شد و پیامت هم پاک شد.</b>',
      '',
      `رمز ذخیره‌شده: <code>•••${escapeTelegramHtml(sec.slice(-4))}</code>`,
      '',
      'اگر هر دو کلید آمده‌اند، «🧪 تست پیکربندی» را بزن تا درست بودنشان را چک کنی.',
    ].join('\n'),
    { keyboard: [[{ text: '🧪 تست', callbackData: 'v6:dtest' }, { text: '⚙️ پیکربندی گوگل', callbackData: 'mn:tdrivesetup' }]] }
  )
  return true
}

/** ثبت جیمیل هم‌رسانی استاد */
async function driveEmailText(u: TelegramUpdate, st: V6State, text: string): Promise<boolean> {
  void st
  if (/بی.?جیمیل|بدون|ندارم|حذف/i.test(text)) {
    await saveDrivePatch({ teacherEmail: '' })
    dropState(u.chatId)
    await sendTelegramHtml(u.chatId, 'جیمیل هم‌رسانی حذف شد — پوشه‌های شاگردها دیگر با تو هم‌رسان نمی‌شوند.', {
      keyboard: [[{ text: '⚙️ پیکربندی گوگل', callbackData: 'mn:tdrivesetup' }]],
    })
    return true
  }
  const email = text.trim().toLowerCase().replace(/\s+/g, '')
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    await sendTelegramHtml(u.chatId, 'این آدرس معتبر نیست 🙏 جیمیل را درست بفرست — یا «بدون» برای حذف.', { keyboard: cancelRow() })
    return true
  }
  dropState(u.chatId)
  await saveDrivePatch({ teacherEmail: email })
  await sendTelegramHtml(
    u.chatId,
    [
      '✅ <b>جیمیل هم‌رسانی ثبت شد:</b>',
      `<code>${escapeTelegramHtml(email)}</code>`,
      '',
      'از حالا پوشهٔ تکالیف هر شاگردِ که وصل می‌شود، «فقط خواندنی» با همین جیمیل هم‌رسان می‌شود.',
    ].join('\n'),
    { keyboard: [[{ text: '🧪 تست', callbackData: 'v6:dtest' }, { text: '⚙️ پیکربندی گوگل', callbackData: 'mn:tdrivesetup' }]] }
  )
  return true
}

/**
 * تست پیکربندی گوگل از ربات:
 *  ۱) ساختار Client ID و Secret  ۲) دسترس‌پذیری آدرس عمومی (مقصدِ بازگشت OAuth)
 *  ۳) سلامت توکن درایو خودِ استاد (اگر وصل است)  ۴) اتصال‌های شاگردها
 */
async function runDriveSmokeTest(u: TelegramUpdate): Promise<void> {
  const drive = await getDrive()
  const base = (await getPublicBaseUrl()) || ''
  const lines: string[] = ['🧪 <b>تست پیکربندی گوگل</b>', '']
  let allOk = true

  // ۱) ساختار کلیدها
  const idOk = /^[0-9A-Za-z-]+\.apps\.googleusercontent\.com$/.test(drive?.clientId || '')
  lines.push(`${idOk ? '✅' : '❌'} Client ID ${idOk ? 'درست است' : 'یافت نشده/نامعتبر'}`)
  const secOk = Boolean(drive?.clientSecret && drive.clientSecret.length >= 10)
  lines.push(`${secOk ? '✅' : '❌'} Client Secret ${secOk ? 'ثبت شده' : 'یافت نشده'}`)
  if (!idOk || !secOk) allOk = false

  // ۲) آدرس عمومی (مقصد بازگشت)
  if (base) {
    lines.push(`🔗 آدرس بازگشت: <code>${escapeTelegramHtml(`${base.replace(/\/$/, '')}/?drive_callback=1`)}</code>`)
    let siteOk = false
    try {
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 8000)
      const res = await fetch(base, { signal: ac.signal })
      clearTimeout(timer)
      siteOk = res.ok
    } catch { siteOk = false }
    lines.push(`${siteOk ? '✅' : '❌'} سایت عمومی از اینترنت ${siteOk ? 'باز می‌شود' : 'باز نشد!'} (این آدرس را در Google Cloud ثبت کرده‌ای؟)`)
    if (!siteOk) allOk = false
  } else {
    lines.push('❌ آدرس عمومی سایت مشخص نیست')
    allOk = false
  }

  // ۳) توکن درایو خودِ استاد
  if (drive?.refreshToken) {
    try {
      const { getAccessToken } = await import('@/lib/drive')
      await getAccessToken(drive)
      lines.push('✅ اتصال درایو خودت سالم است (توکن تازه شد)')
    } catch (e) {
      allOk = false
      const msg = e instanceof Error ? e.message : 'خطا'
      if (/invalid_grant|Token has been expired/i.test(msg)) {
        lines.push('❌ توکن درایو خودت منقضی شده — از «⚙️ پیکربندی گوگل ← اتصال دوبارهٔ درایو خودم» دوباره وصلش کن')
      } else {
        lines.push(`⚠️ توکن درایو خودت تازه نشد: ${escapeTelegramHtml(msg.slice(0, 80))}`)
      }
    }
  } else {
    lines.push('ℹ️ درایو خودت وصل نیست (برای بکاپِ خودکار لازم است)')
  }

  // ۴) اتصال شاگردها
  const [active, expired] = await Promise.all([
    db.googleConnection.count({ where: { status: 'active' } }),
    db.googleConnection.count({ where: { status: 'expired' } }),
  ])
  lines.push(`👥 شاگردها: ${faDigits(active)} وصل${expired ? ` · <b>⏳ ${faDigits(expired)} منقضی</b>` : ''}`)

  lines.push('', allOk ? '🎉 همه‌چیز آماده است — شاگردها می‌توانند وصل شوند.' : 'موارد ❌ را از راهنما یا پنل درست کن، بعد دوباره تست بگیر.')

  await sendTelegramHtml(u.chatId, lines.join('\n'), {
    keyboard: [
      [{ text: '🧭 راهنمای گوگل', callbackData: 'mn:gguide' }],
      [{ text: '⚙️ پیکربندی گوگل', callbackData: 'mn:tdrivesetup' }],
    ],
  })
}
