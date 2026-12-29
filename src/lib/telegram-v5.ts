import { db } from '@/lib/db'
import { getTelegram } from '@/lib/telegram'
import { getPublicBaseUrl, getSetting, setSetting, claimSettingFlag } from '@/lib/settings'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import { sendTelegramHtml, answerCallback, escapeTelegramHtml, notifyTeacher, deliverPanel, CONV_CANCEL_RE } from '@/lib/telegram'
import { saveFile } from '@/lib/storage'
import { faDigits, formatJalali } from '@/lib/jalali'
import { tehranMidnight, tehranDayKey, getTehranHour } from './tz'
import { pickPaymentDueReminders, type PaymentDueRow, type DueStage } from './payment-reminder-core'
import { nextReview } from '@/lib/leitner'
import { runAIJob, genTeacherDigest, buildTeacherWeeklyDigestSummary } from '@/lib/ai'
import { studentFinance } from '@/lib/finance'

/**
 * ربات تلگرام — نسخهٔ ۵ (فازهای ۱ تا ۴):
 *   /pago      ثبت پرداخت با رسید از تلگرام + تایید توسط استاد
 *   /tarjetas  مرور فلش‌کارت لایتنر داخل ربات
 *   /examen    فهرست آزمون‌های باز + لینک پنل
 *   /diario    متن روزانه — تنها بخش هوش مصنوعیِ شاگرد (نسخهٔ ۲۶)
 *   /gmail     ثبت جیمیل شاگرد — برای ساخت خودکار تکالیف در گوگل درایو
 *   /registro  ثبت‌نام غریبه‌ها → لیست انتظار استاد
 *   /menu      منوی استاد: خلاصهٔ امروز، پیگیری‌ها، پیشنهاد درس بعد، گزارش والدین
 *
 * همهٔ وضعیت گفتگوهای باز این نسخه داخل همین ماژول نگه داشته می‌شود
 * (points table سبک) تا هستهٔ telegram.ts دست‌نخورده بماند.
 */

// ————————— گفتگوهای باز نسخهٔ ۵ —————————

interface V5Conversation {
  kind: 'pay_amount' | 'register_name' | 'register_phone' | 'diario_text'
  refId: string
  at: number
}
const v5conv = new Map<string, V5Conversation>()
const V5_TTL = 10 * 60_000

function setV5(chatId: string, kind: V5Conversation['kind'], refId = ''): void {
  v5conv.set(chatId, { kind, refId, at: Date.now() })
  if (v5conv.size > 100) {
    for (const [k, v] of v5conv) if (Date.now() - v.at > V5_TTL) v5conv.delete(k)
  }
}
function takeV5(chatId: string): V5Conversation | null {
  const c = v5conv.get(chatId)
  if (!c) return null
  if (Date.now() - c.at > V5_TTL) {
    v5conv.delete(chatId)
    return null
  }
  return c
}
function dropV5(chatId: string): void {
  v5conv.delete(chatId)
}

/** دور ۳۱ — دکمهٔ قرمز مشترک: /cancel هسته اینجا را هم ببندد */
export function cancelV5Flow(chatId: string): void {
  dropV5(chatId)
}

// ————————— شناسایی شاگرد —————————

async function studentOf(chatId: string) {
  return db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true, level: true, token: true, aiMode: true, teacherId: true, email: true, permissions: true },
  })
}

/** گیت دسترسی شاگرد داخل v5 — true یعنی رد شد و پیام داده شد */
async function permGate5(u: TelegramUpdate, key: string): Promise<boolean> {
  const s = await studentOf(u.chatId)
  if (!s) return false
  const { denyIfCant } = await import('./bot-menu')
  // دور ۱: امضای تازه — u کامل پاس می‌شود تا در callback فقط توست بدهد (نه پیام تازه)
  return denyIfCant(u, s, key)
}

const fmt = (n: number) => faDigits(Math.round(n).toLocaleString('en-US'))

// ————————— مسیر اصلی پیام متنی —————————

/**
 * نقطهٔ ورود همهٔ پیام‌های متنی نسخهٔ ۵ (دستور جدید، گفتگوی باز یا حالت AI).
 * اگر مدیریت کرد true برمی‌گرداند و processUpdate ادامه نمی‌دهد.
 */
export async function handleV5Text(u: TelegramUpdate): Promise<boolean> {
  // ——— دور ۷۰ — پیام‌رسانی فوق‌قوی: دستورهای /pm | /inbox | /reply ———
  // لایهٔ چتِ استاد↔شاگرد پیش از هر منطقِ v5 (و پیش از گیت لیست‌سفید) اجرا
  // می‌شود؛ احرازِ استاد/شاگرد/غریبه داخلِ خودِ لایه است. true یعنی مدیریت شد
  // و processUpdate همین‌جا تمام می‌کند (rememberSeenChat را هم خودش می‌زند).
  // پیش‌گاردِ «/»: دستورِ خالص — کپشنِ رسانه و دکمه هرگز دستور نیست (دور ۳۱).
  // خطا هم لایه را اختیاری نگه می‌دارد تا ربات بدونِ آن هم سالم بماند.
  if (u.text.startsWith('/')) {
    try {
      const mh = await import('./bot-message-handler')
      if (await mh.handleChatCommands(u)) return true
    } catch (e) {
      console.warn('[chat commands]', e)
    }
  }

  const text = u.text.trim()
  const isCommand = text.startsWith('/')

  // ——— گارد پیام خالی (رفع خطای ۴۰۰/1213): استیکر/گیف/رسانهٔ بی‌متن هرگز به AI نمی‌رود ———
  if (!text) {
    const student = await studentOf(u.chatId)
    if (student?.aiMode) {
      // نسخهٔ ۲۶: گفتگوی آزاد AI برای شاگرد حذف شده — فقط متن روزانه
      await db.student.update({ where: { id: student.id }, data: { aiMode: false } }).catch(() => {})
      await sendTelegramHtml(
        u.chatId,
        [
          '🤖 <b>دستیار هوشمند فقط برای «متن روزانه» فعال است.</b>',
          '',
          'بنویس و بفرست تا فیدبک کامل بگیری:',
          '• نمره از ۲۰ · غلط‌ها و نسخهٔ درست · تمرین فردا',
        ].join('\n'),
        { keyboard: diarioEntryKeyboard() }
      )
      return true
    }
    return false
  }

  // ——— گفتگوهای باز ———
  const conv = takeV5(u.chatId)
  if (conv && !isCommand) {
    // دور ۳۱ — کلیدواژهٔ خروج («لغو/بی‌خیال/انصراف/کنسل»): مثل دکمهٔ ❌ انصراف،
    // ولی برای کاربری که تایپ می‌کند. پیش از این، متنِ آزادِ داخل فلوی نیمه‌کاره
    // فقط راهی جز TTL ده‌دقیقه‌ای نداشت.
    if (CONV_CANCEL_RE.test(text)) {
      dropV5(u.chatId)
      const { handleMenuCallback } = await import('./bot-menu')
      await handleMenuCallback(u, 'home')
      return true
    }
    if (conv.kind === 'pay_amount') return await payAmountText(u, text)
    if (conv.kind === 'register_name') return await registerNameText(u, text)
    if (conv.kind === 'register_phone') return await registerPhoneText(u, text)
    if (conv.kind === 'diario_text') return await diarioTextText(u, text)
  }
  if (conv && isCommand) dropV5(u.chatId)

  // ——— دستورها (با گیت دسترسی‌های شاگرد) ———
  if (/^\/(pago|pagar|پرداخت)(\s|$)/i.test(text)) { if (await permGate5(u, 'finanzas')) return true; return await cmdPago(u) }
  if (/^\/(tarjetas|flashcards|لغت|فلش)(\s|$)/i.test(text)) { if (await permGate5(u, 'tarjetas')) return true; return await cmdTarjetas(u) }
  if (/^\/(examen|examenes|آزمون)(\s|$)/i.test(text)) { if (await permGate5(u, 'examen')) return true; return await cmdExamen(u) }
  if (/^\/(gmail|جیمیل)(\s|$)/i.test(text)) { if (await permGate5(u, 'drive')) return true; return await cmdGmail(u) }
  if (/^\/(registro|registrar|ثبتنام|ثبت‌نام)(\s|$)/i.test(text)) return await cmdRegistro(u)
  if (/^\/(menu|menú|منو)(\s|$)/i.test(text)) return await cmdMenu(u)
  // ——— نسخهٔ ۷: متن روزانه (diario) ———
  // \b فقط برای حروف لاتین معنا دارد؛ فارسی با تطبیق کاملِ پیام چک می‌شود
  if (/^\/(diario|diaria|texto)(\s|$)/i.test(text)) { if (await permGate5(u, 'diario')) return true; return await cmdDiario(u) }
  if (/^(متن|متنت)\s+روزانه\s*$/i.test(text)) { if (await permGate5(u, 'diario')) return true; return await cmdDiario(u) }

  // ——— نسخهٔ ۲۶: دستیار آزادِ شاگرد حذف شد — /ia و دکمه‌های قدیمی به «متن روزانه» هدایت می‌شوند ———
  if (/^\/(ia|ai|دستیار)(\s|$)/i.test(text)) {
    const student = await studentOf(u.chatId)
    if (student) {
      if (student.aiMode) await db.student.update({ where: { id: student.id }, data: { aiMode: false } }).catch(() => {})
      await sendTelegramHtml(
        u.chatId,
        [
          '🤖 <b>گفتگوی آزاد با هوش مصنوعی برداشته شد.</b>',
          '',
          'هوش مصنوعی الان فقط در «متن روزانه» در خدمت توست — استادت سقف و محدوده‌اش را تعیین می‌کند:',
          '• می‌نویسی → نمره از ۲۰ + غلط‌ها + تمرین فردا',
        ].join('\n'),
        { keyboard: diarioEntryKeyboard() }
      )
      return true
    }
    return false
  }

  // ——— حالت قدیمی AI روشن بود؟ خودکار خاموش و هدایت به متن روزانه (نسخهٔ ۲۶) ———
  if (!isCommand) {
    const student = await studentOf(u.chatId)
    if (student?.aiMode) {
      await db.student.update({ where: { id: student.id }, data: { aiMode: false } }).catch(() => {})
      await sendTelegramHtml(
        u.chatId,
        [
          '🤖 <b>حالت گفتگوی آزاد بسته شد.</b>',
          '',
          'هوش مصنوعی فقط در «متن روزانه» فعال است — دکمهٔ زیر را بزن:',
        ].join('\n'),
        { keyboard: diarioEntryKeyboard() }
      )
      return true
    }
  }
  return false
}

/** دکمه‌های هدایت به «متن روزانه» — برای دکمه/دستورهای قدیمی AI (نسخهٔ ۲۶) */
function diarioEntryKeyboard(): TgKeyboardButton[][] {
  return [
    [{ text: '📝 متن روزانه', callbackData: 'v7diario' }],
    [{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
  ]
}

/**
 * رسانه در حالت AI برداشته شد (نسخهٔ ۲۶) — شاگردها عکس/ویس را مثل قبل
 * به‌عنوان تحویل تکلیف می‌فرستند؛ مسیر عادی handleIncomingMedia ادامه می‌یابد.
 */
export async function handleV5Media(u: TelegramUpdate): Promise<boolean> {
  void u
  return false
}

// ————————— دکمه‌های شیشه‌ای نسخهٔ ۵ —————————

export async function handleV5Callback(u: TelegramUpdate, data: string): Promise<boolean> {
  // ——— چرخهٔ تأیید فیدبک AI (BPMN — نسخهٔ ۱۱): فقط استاد ———
  const dt = /^dt(ok|regen|no):([a-zA-Z0-9]+)$/.exec(data)
  if (dt) {
    const t = await getTelegram()
    if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
      await answerV5(u, 'فقط استاد می‌تواند تایید کند')
      return true
    }
    await answerV5(u, 'در حال ثبت…')
    await decideDailyFeedback(u, dt[2], dt[1] as 'ok' | 'regen' | 'no')
    return true
  }
  // تایید/رد پرداخت توسط استاد
  const pok = /^pay(ok|no):(.+)$/.exec(data)
  if (pok) {
    await answerV5(u, 'در حال ثبت…')
    await decidePayment(u, pok[2], pok[1] === 'ok')
    return true
  }
  // فلش‌کارت
  if (data === 'v5tj') {
    await answerV5(u)
    await cmdTarjetas(u)
    return true
  }
  const tjf = /^tjflip:(.+)$/.exec(data)
  if (tjf) {
    await answerV5(u)
    await flipCard(u, tjf[1])
    return true
  }
  const tjr = /^tj(ok|no):(.+)$/.exec(data)
  if (tjr) {
    await answerV5(u, 'ثبت شد')
    await gradeCard(u, tjr[2], tjr[1] === 'ok')
    return true
  }
  // روشن/خاموش AI — دکمهٔ قدیمی «دستیار» → هدایت به «متن روزانه» (نسخهٔ ۲۶)
  if (data === 'v5ia') {
    await answerV5(u)
    const student = await studentOf(u.chatId)
    if (student) {
      if (student.aiMode) await db.student.update({ where: { id: student.id }, data: { aiMode: false } }).catch(() => {})
      await deliver(
        u,
        [
          '🤖 <b>دستیار آزاد برداشته شد.</b>',
          '',
          'هوش مصنوعی فقط در «متن روزانه» فعال است — استاد سقف و محدوده‌اش را تعیین می‌کند.',
        ].join('\n'),
        diarioEntryKeyboard()
      )
    }
    return true
  }
  // ——— دکمه‌های قدیمی مترجم/مکالمه (نسخهٔ ۲۶: حذف شدند) → پیام مرتب + بازگشت ———
  if (data === 'v5tra' || data === 'v5rp' || data === 'v5rpx' || /^v5rp:[a-z]+$/.test(data) || data === 'v5retry') {
    await answerV5(u, 'این بخش حذف شد')
    await deliver(
      u,
      [
        '🧹 <b>این بخش در نسخهٔ تازه حذف شد.</b>',
        '',
        'هوش مصنوعی فقط در «متن روزانه» فعال است — دکمهٔ زیر را بزن:',
      ].join('\n'),
      diarioEntryKeyboard()
    )
    return true
  }
  // متن روزانه (نسخهٔ ۷) — با گیت دسترسی (نسخهٔ ۲۶)
  if (data === 'v7diario') {
    if (await permGate5(u, 'diario')) return true
    await answerV5(u)
    await cmdDiario(u)
    return true
  }
  if (data === 'v5pago') {
    // دور ۲۲: همان گیتِ دستورِ متنی — قبلاً callback این مسیر بدون کنترل دسترسی بود
    if (await permGate5(u, 'finanzas')) return true
    await answerV5(u)
    await cmdPago(u)
    return true
  }
  // منوی استاد
  const tm = /^v5m:(.+)$/.exec(data)
  if (tm) {
    await answerV5(u, 'در حال آماده‌سازی…')
    await teacherMenuAction(u, tm[1])
    return true
  }
  // ——— نسخهٔ ۱۲: آزمون از منوی دکمه‌ای + انصراف گفتگوها ———
  if (data === 'v5ex') {
    await answerV5(u)
    const ok = await cmdExamen(u)
    if (!ok) await deliver(u, 'آزمون‌ها برای شاگردهای وصل‌شده فعال است 🙏', [[{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }]])
    return true
  }
  if (data === 'v5cancel') {
    await answerV5(u, 'انصراف')
    dropV5(u.chatId)
    // نسخهٔ ۲۶: انصراف به خانه برمی‌گردد — همان پیام ویرایش می‌شود (یک دکمه، یک مقصد)
    const { handleMenuCallback } = await import('./bot-menu')
    await handleMenuCallback(u, 'home')
    return true
  }
  return false
}

async function answerV5(u: TelegramUpdate, text?: string): Promise<void> {
  await answerCallback(u, text)
}

/**
 * تحویل صفحه (نسخهٔ ۲۸): اگر آپدیت از دکمهٔ شیشه‌ای آمده باشد، همان پیام ویرایش
 * می‌شود — وگرنه پیام تازه. در شکستِ ویرایش هم پیام تازه می‌آید تا صفحه گم نشود.
 * (الگوی deliverScreen در bot-menu — صفحه‌های شاگرد دیگر پیام روی پیام نمی‌سازند.)
 */
/**
 * تحویل صفحهٔ پنل (فاز پنل‌ها): از deliverPanel یکپارچهٔ telegram.ts — ویرایش درجا؛
 * در شکست، پنل کهنه حذف و تازه می‌آید تا پنل روی پنل ننشیند.
 */
async function deliver(u: TelegramUpdate, html: string, keyboard?: TgKeyboardButton[][]): Promise<void> {
  await deliverPanel(u, html, keyboard)
}

/** ردیف انصراف نسخهٔ ۱۲ — زیر پرسش‌های متنیِ شاگرد */
function v5CancelRow(): TgKeyboardButton[][] {
  return [[{ text: '❌ انصراف', callbackData: 'v5cancel' }]]
}

// ————————— /pago — ثبت پرداخت —————————

async function cmdPago(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false // غریبه‌ها به گیت اصلی برمی‌گردند

  // وضعیت فعلی حساب
  const f = await studentFinance(student.id)
  const debtLine = f && f.debt > 0 ? `\n💰 ماندهٔ حساب شما: <b>${fmt(f.debt)} تومان</b>` : f ? '\n✅ حساب شما تسویه است' : ''
  await deliver(
    u,
    `💳 <b>ثبت پرداخت شهریه</b>${debtLine}\n\nمبلغ پرداختی را به تومان بفرست (فقط عدد).\nبعدش می‌توانی عکس رسید هم بفرستی.`,
    v5CancelRow()
  )
  setV5(u.chatId, 'pay_amount')
  return true
}

async function payAmountText(u: TelegramUpdate, text: string): Promise<boolean> {
  const num = text.replace(/[^0-9]/g, '')
  const amount = Number(num)
  if (!num || !amount || amount < 1000) {
    await sendTelegramHtml(u.chatId, 'مبلغ را فقط به عدد بفرست — مثلاً <code>500000</code>. برای انصراف <code>/cancel</code> (یا «لغو») را بفرست.', {})
    setV5(u.chatId, 'pay_amount')
    return true
  }
  const student = await studentOf(u.chatId)
  if (!student) return false
  await db.payment.create({
    data: {
      studentId: student.id,
      teacherId: student.teacherId,
      amount,
      status: 'pending',
      source: 'telegram',
      note: 'اعلام از ربات تلگرام',
    },
  })
  await sendTelegramHtml(
    u.chatId,
    `✅ ثبت شد: <b>${fmt(amount)} تومان</b> — «در انتظار تایید استاد».\nاگر رسید عکس داری همین‌جا بفرست تا ضمیمه شود 📎`,
    {}
  )
  // اطلاع استاد با دکمهٔ تایید/رد
  void notifyTeacher(
    `💰 <b>اعلام پرداخت تلگرامی</b>\n${escapeTelegramHtml(student.name)}: <b>${fmt(amount)} تومان</b>\n\nاز پنل (تب مالی) هم می‌توانی تایید کنی.`
  ).catch(() => {})
  // گفتگوی «رسید» با پیام بعدی رسانه‌ای مدیریت می‌شود — پیام متنی بعدی عادی رفتار می‌کند
  return true
}

async function decidePayment(u: TelegramUpdate, paymentId: string, approve: boolean): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
  const p = await db.payment.findUnique({ where: { id: paymentId } })
  if (!p || p.status !== 'pending') {
    await sendTelegramHtml(u.chatId, 'این پرداخت قبلاً بررسی شده است.', {})
    return
  }
  await db.payment.update({
    where: { id: paymentId },
    data: { status: approve ? 'approved' : 'rejected', ...(approve ? { paidAt: new Date() } : {}) },
  })
  const student = await db.student.findUnique({ where: { id: p.studentId } })
  if (student?.telegramChatId) {
    await sendTelegramHtml(
      student.telegramChatId,
      approve
        ? `✅ پرداخت <b>${fmt(p.amount)} تومان</b> توسط استاد تایید شد. سپاس از شما!`
        : `⚠️ پرداخت <b>${fmt(p.amount)} تومان</b> تایید نشد — لطفاً با استاد هماهنگ کن.`,
      {}
    ).catch(() => {})
  }
  await sendTelegramHtml(u.chatId, approve ? 'تایید شد ✅' : 'رد شد', {})
}

// ————————— /tarjetas — فلش‌کارت —————————

async function cmdTarjetas(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false
  const now = new Date()
  const due = await db.vocabCard.count({
    where: { studentId: student.id, nextReviewAt: { lte: now } },
  })
  const total = await db.vocabCard.count({ where: { studentId: student.id } })
  if (total === 0) {
    await deliver(
      u,
      '🃏 دفترچهٔ لغات خالی است — از پنل شخصی‌ات (بخش «لغات و فلش‌کارت») لغت اضافه کن یا از استاد بخواه با هوش مصنوعی برایت بسازد.',
      [[{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }]]
    )
    return true
  }
  if (due === 0) {
    const next = await db.vocabCard.findFirst({
      where: { studentId: student.id },
      orderBy: { nextReviewAt: 'asc' },
      select: { nextReviewAt: true },
    })
    await deliver(
      u,
      `🎉 فعلاً لغتِ رسیده‌ای برای مرور نداری (کل: ${faDigits(total)} لغت).\nمرور بعدی: ${next ? new Date(next.nextReviewAt).toLocaleString('fa-IR') : '—'}`
    )
    return true
  }
  // نسخهٔ ۲۸: فهرست لغات در همان پیام ویرایش می‌شود
  await deliver(
    u,
    `🃏 <b>${faDigits(due)}</b> لغت برای مرور رسیده است — شروع کنیم؟`,
    [[{ text: '▶️ شروع مرور', callbackData: 'v5tj' }], [{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }]]
  )
  return true
}

async function sendNextCard(u: TelegramUpdate): Promise<void> {
  const student = await studentOf(u.chatId)
  if (!student) return
  const card = await db.vocabCard.findFirst({
    where: { studentId: student.id, nextReviewAt: { lte: new Date() } },
    orderBy: { nextReviewAt: 'asc' },
  })
  if (!card) {
    await sendTelegramHtml(u.chatId, '🎓 این دوره تمام شد — همهٔ لغت‌های امروز مرور شد!', { keyboard: [[{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }]] })
    return
  }
  await sendTelegramHtml(
    u.chatId,
    `🃏 <b>${escapeTelegramHtml(card.front)}</b>\n\n<i>جعبهٔ ${faDigits(card.box)} — معنی یادت هست؟</i>`,
    {
      keyboard: [
        [{ text: '🔄 نمایش پاسخ', callbackData: `tjflip:${card.id}` }],
              [{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
      ],
    }
  )
}

async function flipCard(u: TelegramUpdate, cardId: string): Promise<void> {
  const card = await db.vocabCard.findUnique({ where: { id: cardId } })
  if (!card) return
  await sendTelegramHtml(
    u.chatId,
    `🃏 <b>${escapeTelegramHtml(card.front)}</b> = <b>${escapeTelegramHtml(card.back)}</b>${card.example ? `\n<i dir="auto">${escapeTelegramHtml(card.example)}</i>` : ''}\n\nبلد بودی؟`,
    {
      keyboard: [
        [
          { text: '✅ بلد بودم', callbackData: `tjok:${card.id}` },
          { text: '❌ بلد نبودم', callbackData: `tjno:${card.id}` },
        ],
              [{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
      ],
    }
  )
}

async function gradeCard(u: TelegramUpdate, cardId: string, correct: boolean): Promise<void> {
  const card = await db.vocabCard.findUnique({ where: { id: cardId } })
  if (!card) return
  const { box, next } = nextReview(card.box, correct)
  await db.vocabCard.update({
    where: { id: cardId },
    data: { box, nextReviewAt: next, streak: correct ? card.streak + 1 : 0 },
  })
  await sendNextCard(u)
}

// ————————— /examen — آزمون‌ها —————————

async function cmdExamen(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false
  const exams = await db.exam.findMany({
    where: { status: 'open', OR: [{ studentId: student.id }, { studentId: null }] },
    orderBy: { createdAt: 'desc' },
    take: 5,
  })
  if (exams.length === 0) {
    await deliver(u, '📝 فعلاً آزمون بازی برای تو نیست — استاد که بسازد همین‌جا خبرت می‌کنم.', [[{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }]])
    return true
  }
  const base = (await getPublicBaseUrl()) || ''
  const lines: string[] = ['📝 <b>آزمون‌های باز:</b>', '']
  for (const e of exams) {
    const ids = JSON.parse(e.questionIds || '[]') as string[]
    lines.push(`• <b>${escapeTelegramHtml(e.title)}</b> — ${faDigits(ids.length)} سؤال${e.durationMin ? ` (${faDigits(e.durationMin)} دقیقه)` : ''}`)
  }
  lines.push('', 'از پنل شخصی‌ات آزمون را شروع کن:')
  const keyboard: TgKeyboardButton[][] = base
    ? [[{ text: '🌐 پنل من — آزمون‌ها', url: `${base}/?s=${student.token}` }]]
    : []
  keyboard.push([{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
  // نسخهٔ ۲۸: فهرست آزمون‌ها در همان پیام ویرایش می‌شود
  await deliver(u, lines.join('\n'), keyboard)
  return true
}

// ————————— /gmail — ثبت جیمیل شاگرد برای درایو (نسخهٔ ۱۱) —————————

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@(gmail\.com|googlemail\.com|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})$/

async function cmdGmail(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false
  const m = /^\S+@\S+\.\S+$/.exec(u.text.replace(/^\/(gmail|جیمیل)\s*/i, '').trim())
  if (!m) {
    await sendTelegramHtml(
      u.chatId,
      [
        '📧 <b>ثبت جیمیل برای گوگل درایو</b>',
        '',
        student.email
          ? `جیمیل فعلی‌ت: <code>${escapeTelegramHtml(student.email)}</code>`
          : 'برای این‌که تکالیفت خودکار در درایو گوگل‌ات ساخته شود، جیمیلت را به شکل زیر بفرست:',
        '<code>/gmail sara@gmail.com</code>',
      ].join('\n'),
      {}
    )
    return true
  }
  const email = m[0].toLowerCase()
  if (!EMAIL_RE.test(email)) {
    await sendTelegramHtml(u.chatId, 'این آدرس جیمیل معتبر به نظر نمی‌رسد 🙏 دوباره بفرست: <code>/gmail name@gmail.com</code>', {})
    return true
  }
  await db.student.update({ where: { id: student.id }, data: { email } })
  await sendTelegramHtml(
    u.chatId,
    [
      '✅ جیمیلت ثبت شد:',
      `<code>${escapeTelegramHtml(email)}</code>`,
      '',
      'از این پس هر تکلیفی که استاد برایت بگذارد، در گوگل درایو خودت هم ساخته و با تو هم‌رسان می‌شود 📄',
      '<i>اگر جیمیلت عوض شد دوباره /gmail بفرست.</i>',
    ].join('\n'),
    {}
  )
  void notifyTeacher(`📧 <b>${escapeTelegramHtml(student.name)}</b> جیمیلش را برای درایو ثبت کرد: <code>${escapeTelegramHtml(email)}</code>`).catch(() => {})
  return true
}

// ————————— /diario — متن روزانه (نسخهٔ ۷) —————————

/** شروع جریان متن روزانه — فقط برای شاگردهای وصل‌شده */
async function cmdDiario(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false

  // محدودیت‌های استاد (نسخهٔ ۲۶): حداقل/حداکثر طول + سهم روزانه — از همان اول دیده می‌شود
  const { getDiarioLimits } = await import('@/lib/diario')
  const limits = await getDiarioLimits().catch(() => null)

  // روند اخیر — اگر متن قبلی دارد، ترند نمره‌ها را نشان بده
  const recent = await db.dailyText.findMany({
    where: { studentId: student.id },
    orderBy: { at: 'desc' },
    take: 5,
    select: { aiScore: true, status: true },
  })
  const done = recent.filter((r) => r.status === 'feedbacked' && r.aiScore != null)
  const trend = done.length
    ? `نمرهٔ متن‌های اخیرت: <b>${done.map((r) => faDigits(r.aiScore!)).join('، ')}</b> از ۲۰ 📈`
    : 'هنوز متنی نفرستاده‌ای — این اولین متن‌ات است ✨'

  setV5(u.chatId, 'diario_text')
  // نسخهٔ ۲۸: صفحهٔ متن روزانه در همان پیام ویرایش می‌شود
  await deliver(
    u,
    [
      '📝 <b>متن روزانه (diario)</b>',
      '',
      `سطح فعلی: <b>${escapeTelegramHtml(student.level || 'A2')}</b>`,
      trend,
      '',
      'چند جمله اسپانیایی دربارهٔ روزت بنویس و همین‌جا بفرست ✍️',
      'فیدبک کامل — نمره، غلط‌ها، پیوند با جزوه‌ها و تمرین فردا — برات می‌آید.',
      ...(limits
        ? [
            '',
            `<b>قواعد این دوره:</b> بین ${faDigits(limits.minLen)} تا ${faDigits(limits.maxLen)} حرف · سهم امروز: ${faDigits(limits.dailyCount)} متن`,
          ]
        : []),
      '',
    ].join('\n'),
    [[{ text: '❌ انصراف', callbackData: 'v5cancel' }]]
  )
  return true
}

/** متن رسید در جریان diario — ثبت + فیدبک AI + اعلان استاد */
async function diarioTextText(u: TelegramUpdate, text: string): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) { dropV5(u.chatId); return false }

  const { getDiarioLimits } = await import('@/lib/diario')
  const limits = await getDiarioLimits().catch(() => null)
  const content = text.trim().slice(0, limits?.maxLen ?? 4000)
  if (content.length < (limits?.minLen ?? 10)) {
    await sendTelegramHtml(
      u.chatId,
      `متن خیلی کوتاه شد — حداقل <b>${faDigits(limits?.minLen ?? 10)}</b> حرف لازم است؛ چند جملهٔ کامل بنویس ✍️`,
      {}
    )
    setV5(u.chatId, 'diario_text')
    return true
  }

  // سهمیهٔ روزانه (به وقت تهران) — سقف را استاد تعیین می‌کند (نسخهٔ ۲۶)
  const tehranStart = tehranMidnight()
  const todayCount = await db.dailyText.count({
    where: { studentId: student.id, at: { gte: tehranStart } },
  })
  if (todayCount >= (limits?.dailyCount ?? 5)) {
    dropV5(u.chatId)
    await sendTelegramHtml(
      u.chatId,
      `امروز ${faDigits(limits?.dailyCount ?? 5)} متن فرستادی — سهم امروز پر شد؛ فردا دوباره بنویس 🙏`,
      { keyboard: [[{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }]] }
    )
    return true
  }

  await sendTelegramHtml(u.chatId, '📝 در حال خواندن و تصحیح متن‌ات… (با توجه به سطح، جزوه‌ها و چیزی که یاد داری)', {})

  const { submitDailyText } = await import('@/lib/diario')
  const r = await submitDailyText({
    studentId: student.id,
    content,
    source: 'telegram',
    notifyStudentChatId: null,
  })

  if (!r.ok) {
    dropV5(u.chatId)
    await sendTelegramHtml(
      u.chatId,
      `فیدبک الان ممکن نشد 🙏\n<code>${escapeTelegramHtml((r.errorFa || 'خطا').slice(0, 120))}</code>\n\nمتن‌ات ذخیره شد — بعداً دوباره /diario بفرست.`,
      { keyboard: [[{ text: '🔄 دوباره', callbackData: 'v7diario' }, { text: '🏠 خانه', callbackData: 'mn:home' }]] }
    )
    return true
  }

  dropV5(u.chatId)
  // دکمه‌های پایانی — یک راه ادامه، یک راه بازگشت (نسخهٔ ۲۶)
  const diarioDoneKeyboard: TgKeyboardButton[][] = [
    [{ text: '📝 متن بعدی', callbackData: 'v7diario' }],
    [{ text: '🔙 بازگشت', callbackData: 'mn:study' }, { text: '🏠 خانه', callbackData: 'mn:home' }],
  ]
  // نوار نمره (نسخهٔ ۲۶): جوهرِ کیفیت در یک نگاه
  const scoreBand = (n?: number): string => {
    const v = n ?? 0
    if (v >= 17) return '🌟 عالی — سطحِ متن‌هایت بالاست'
    if (v >= 13) return '👏 خیلی خوب — همین‌طور ادامه بده'
    if (v >= 9) return '🙂 خوب — با تمرینِ فردا بالاتر می‌رود'
    return '💪 قدمِ اولِ خوب — هر روز بنویس، پیشرفتت را می‌بینی'
  }
  // چرخهٔ تأیید (BPMN — نسخهٔ ۱۱): فیدبک اول به استاد می‌رود، بعد از تایید برای شاگرد ارسال می‌شود
  if (r.pendingApproval) {
    await sendTelegramHtml(
      u.chatId,
      [
        '✅ <b>متن‌ت رسید!</b>',
        'استاد فیدبک را بررسی می‌کند و بعد از تاییدش همین‌جا برایت می‌آید 🌟',
      ].join('\n'),
      { keyboard: diarioDoneKeyboard }
    )
    return true
  }
  await sendTelegramHtml(
    u.chatId,
    [
      `✅ <b>ثبت شد — نمره: ${faDigits(r.score!)}/${faDigits(20)}</b> — ${scoreBand(r.score)}`,
      '',
      escapeTelegramHtml((r.feedback || '').slice(0, 3500)),
      '',
      '— استاد هم متن‌ات را با همین فیدبک دید 🌟',
    ].join('\n'),
    { keyboard: diarioDoneKeyboard }
  )
  return true
}

// ————————— چرخهٔ تأیید فیدبک متن روزانه (BPMN — نسخهٔ ۱۱) —————————

/** تصمیم استاد روی فیدبک در انتظار: ok = ارسال به شاگرد | regen = بازتولید | no = رد */
async function decideDailyFeedback(u: TelegramUpdate, dailyTextId: string, action: 'ok' | 'regen' | 'no'): Promise<void> {
  const row = await db.dailyText.findUnique({
    where: { id: dailyTextId },
    include: { student: { select: { id: true, name: true, telegramChatId: true, teacherId: true, level: true } } },
  })
  if (!row) {
    await sendTelegramHtml(u.chatId, 'این متن پیدا نشد 🤔 شاید حذف شده.', {})
    return
  }
  if (row.status !== 'pending_approval' && action !== 'regen') {
    await sendTelegramHtml(u.chatId, 'این فیدبک قبلاً تعیین‌تکلیف شده — کارت تازه‌ای لازم نیست.', {})
    return
  }

  /**
   * مرحلهٔ ۶ ممیزی — تصاحب اتمیک (الگوی exams/take): خواندن بالا فقط برای پیام‌ها است؛
   * خودِ UPDATE شرط «هنوز در انتظار تایید» را اتمیک چک می‌کند — فقط اولین لمسِ دکمه
   * برنده است؛ لمس دوم/مؤخر پیامِ «قبلاً پردازش شده» می‌گیرد و فیدبک دیگر دوباره به شاگرد نمی‌رود.
   */
  const claim = (): Promise<number> =>
    db.dailyText
      .updateMany({
        where: { id: dailyTextId, status: 'pending_approval' },
        data: { status: 'pending' }, // قفلِ در-جریان: regen و ok هر دو از همین گیت می‌گذرند
      })
      .then((r) => r.count)
      .catch(() => 0)

  if (action === 'no') {
    const claimed = await db.dailyText
      .updateMany({ where: { id: dailyTextId, status: 'pending_approval' }, data: { status: 'rejected' } })
      .then((r) => r.count)
      .catch(() => 0)
    if (claimed === 0) {
      await sendTelegramHtml(u.chatId, 'این فیدبک قبلاً تعیین‌تکلیف شده — کارت تازه‌ای لازم نیست.', {})
      return
    }
    await sendTelegramHtml(
      u.chatId,
      [
        '❌ فیدبک رد شد — به شاگرد چیزی نرفت.',
        'اگر بخواهی، از پنل وب با «فیدبک دوباره» نسخهٔ تازه بساز؛ یا دکمهٔ 🔁 روی همین کارت.',
      ].join('\n'),
      {}
    )
    return
  }

  if (action === 'ok') {
    if (!row.aiFeedback) {
      await sendTelegramHtml(u.chatId, 'فیدبکی روی این متن نیست — اول دکمهٔ 🔁 بازتولید را بزن.', {})
      return
    }
    const claimed = await claim()
    if (claimed === 0) {
      await sendTelegramHtml(u.chatId, 'این فیدبک قبلاً پردازش شده ✅ — شاگرد دیگر نسخهٔ دومی نمی‌گیرد.', {})
      return
    }
    let sent = false
    if (row.student.telegramChatId) {
      const r = await sendTelegramHtml(
        row.student.telegramChatId,
        [
          `📝 <b>فیدبک استاد برای متن روزانه‌ات آماده شد</b> (${formatJalali(row.at)})`,
          `نمره: <b>${faDigits(row.aiScore ?? 0)}/${faDigits(20)}</b>`,
          '',
          escapeTelegramHtml(row.aiFeedback.slice(0, 3400)),
        ].join('\n'),
        {}
      ).catch(() => false)
      // مرحلهٔ ۶ ممیزی: قبلاً Boolean(r) همیشه درست بود — حتی وقتی ارسالِ تلگرام شکست
      // می‌خورد؛ حالا فقط ok واقعی (یا صف‌شدهٔ تضمین‌شدهٔ outbox) «ارسال‌شده» شمرده می‌شود.
      sent = Boolean(r && typeof r === 'object' && 'ok' in r && (r as { ok: boolean }).ok)
    }
    await db.dailyText.update({ where: { id: dailyTextId }, data: { status: 'feedbacked' } })
    await sendTelegramHtml(
      u.chatId,
      sent
        ? '✅ تایید شد و فیدبک همین حالا برای شاگرد ارسال شد.'
        : '✅ تایید شد. تلگرام شاگرد وصل نیست — فیدبک در پنل خودش دیده می‌شود.',
      {}
    )
    return
  }

  // ——— بازتولید: فیدبک تازه با داده‌های همین لحاظ ———
  // مرحلهٔ ۶ ممیزی — قفلِ اتمیک regen: بازتولید چند دقیقه طول می‌کشد؛ دکمهٔ دوبل یا
  // دو استاد/دستگاه، دو job موازی و دو کارت می‌ساخت. claim فقط از وضعیت
  // pending_approval می‌گذرد و همان لحظه row را «pending» (در-جریان) قفل می‌کند؛
  // در شکستِ AI هم وضعیت به pending_approval برمی‌گردد تا فیدبک قبلی قابل تایید بماند.
  const claimed = await claim()
  if (claimed === 0) {
    await sendTelegramHtml(u.chatId, 'این متن دیگر در انتظار تایید نیست — یا پردازش قبلی هنوز جاری است ⏳', {})
    return
  }
  const prevStatus = row.status
  await sendTelegramHtml(u.chatId, '🔁 در حال ساختن فیدبک تازه (با جزوه‌ها و داده‌های جدید)…', {})
  try {
    const { buildDailyGroundingFull: buildGrounding, dailyTextFeedback: feedbackOf, sanitizeStudentInput: clean } = await import('@/lib/ai')
    const grounding = await buildGrounding(row.studentId, null)
    const r = await feedbackOf(
      { id: row.student.id, name: row.student.name, level: row.student.level, teacherId: row.student.teacherId },
      clean(row.content),
      grounding,
      { teacherId: row.student.teacherId },
    )
    await db.dailyText.update({
      where: { id: dailyTextId },
      data: { aiFeedback: r.feedback.slice(0, 8000), aiScore: r.score, aiJobId: r.id, aiTeacherNote: r.teacherNote, aiMeta: r.meta, status: 'pending_approval' },
    })
    const { sendTeacherDailyTextCard } = await import('@/lib/diario')
    await sendTeacherDailyTextCard({
      dailyTextId,
      studentName: row.student.name,
      studentChatId: row.student.telegramChatId,
      level: row.student.level,
      content: row.content,
      score: r.score,
      feedback: r.feedback,
      teacherNote: r.teacherNote,
      source: row.source,
      approval: true,
    })
    await sendTelegramHtml(u.chatId, '✅ فیدبک تازه ساخته شد — کارت جدید با دکمه‌های تایید بالا آمد.', {})
  } catch (e) {
    // برگرداندن وضعیت: فیدبکِ قبلی همچنان قابل تایید بماند (به‌جای قفل‌ماندنِ دائم)
    await db.dailyText.update({ where: { id: dailyTextId }, data: { status: prevStatus === 'pending_approval' ? 'pending_approval' : 'pending' } }).catch(() => {})
    await sendTelegramHtml(u.chatId, `بازتولید ناموفق بود 🙏 (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 100) : 'خطا')})`, {})
  }
}

// ————————— /registro — ثبت‌نام غریبه‌ها —————————

async function cmdRegistro(u: TelegramUpdate): Promise<boolean> {
  const known = await studentOf(u.chatId)
  if (known) {
    await sendTelegramHtml(u.chatId, 'تو عضو کلاس هستی 🙂 ثبت‌نام لازم ندارد.', {})
    return true
  }
  const t = await getTelegram()
  if (t?.teacherChatId === u.chatId) return false // استاد
  await sendTelegramHtml(
    u.chatId,
    '🌱 <b>ثبت‌نام کلاس اسپانیایی</b>\n\nخوشحالیم که می‌خواهی به کلاس بپیوندی!\nنام و نام‌خانوادگی‌ات را بفرست تا درخواستت به استاد برسد.',
    { keyboard: v5CancelRow() }
  )
  setV5(u.chatId, 'register_name')
  return true
}

async function registerNameText(u: TelegramUpdate, text: string): Promise<boolean> {
  const name = text.trim().slice(0, 80)
  if (name.length < 3) {
    await sendTelegramHtml(u.chatId, 'نامت کامل نیست — دوباره بفرست 🙂 (برای انصراف: <code>/cancel</code> یا «لغو»)', {})
    setV5(u.chatId, 'register_name')
    return true
  }
  setV5(u.chatId, 'register_phone', name)
  await sendTelegramHtml(u.chatId, `سلام ${escapeTelegramHtml(name)}! 👋\nحالا شمارهٔ تماس (یا «بی‌شماره») را بفرست.`, { keyboard: v5CancelRow() })
  return true
}

async function registerPhoneText(u: TelegramUpdate, text: string): Promise<boolean> {
  const name = v5conv.get(u.chatId)?.refId || 'بی‌نام'
  const phone = /بی.?شماره|بدون/i.test(text) ? null : text.replace(/[^0-9+]/g, '').slice(0, 20) || null
  // دور ۷۷ (جاروبِ کُدِ مرده) — خروجیِ create استفاده نمی‌شد و «void entry» آن را خاموش کرده بود
  await db.waitlistEntry.create({
    data: {
      name,
      phone,
      source: 'bot',
      note: `از ربات تلگرام — چت ${u.chatId}`,
    },
  })
  await sendTelegramHtml(
    u.chatId,
    '✅ درخواستت ثبت شد!\nاستاد بررسی می‌کند و ظرفیت آزاد که شد با همین تلگرام خبرت می‌کنم. 🌱',
    {}
  )
  void notifyTeacher(
    `🌱 <b>درخواست ثبت‌نام جدید از ربات</b>\nنام: <b>${escapeTelegramHtml(name)}</b>${phone ? `\nتماس: <code>${escapeTelegramHtml(phone)}</code>` : ''}\nاز تب «آموزشگاه ← لیست انتظار» ادامه بده.`
  ).catch(() => {})
  dropV5(u.chatId)
  return true
}

// ————————— /menu — منوی استاد —————————

async function cmdMenu(u: TelegramUpdate): Promise<boolean> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return false
  // نسخهٔ ۲۸: منوی استاد از دکمه، در همان پیام ویرایش می‌شود
  await deliver(
    u,
    '🧑‍🏫 <b>منوی استاد</b> — کدام کار را انجام دهم؟',
    [
      [
        { text: '📋 خلاصهٔ امروز', callbackData: 'v5m:summary' },
        { text: '⚠️ نیازمند پیگیری', callbackData: 'v5m:followup' },
      ],
      [
        { text: '💡 پیشنهاد درس بعد', callbackData: 'v5m:next' },
        { text: '👨‍👩‍👧 گزارش والدین', callbackData: 'v5m:parent' },
      ],
      [
        { text: '📊 هضم هوشمند هفته', callbackData: 'v5m:digest' },
        { text: '📥 منتظرهای امروز', callbackData: 'v6:today' },
      ],
      [
        { text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' },
      ],
    ]
  )
  return true
}

/** دکمهٔ بازگشت منوی استاد (۱۲) */
const MENU_BACK: TgKeyboardButton[][] = [
  [{ text: '🧑‍🏫 منوی استاد', callbackData: 'v5m:menu' }],
  [{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }],
]

async function teacherMenuAction(u: TelegramUpdate, action: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
  try {
    const now = new Date()
    if (action === 'menu') {
      await cmdMenu(u)
      return
    }
    const dayStart = tehranMidnight(now)
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000)

    if (action === 'summary') {
      const sessions = await db.session.findMany({
        where: { date: { gte: dayStart, lt: dayEnd }, status: { in: ['held', 'makeup', 'canceled'] } },
        include: { student: { select: { name: true } } },
      })
      if (sessions.length === 0) {
        await deliver(u, 'امروز کلاسی ثبت نشده است 🌴')
        return
      }
      const lines = sessions.map((s) => `• ${escapeTelegramHtml(s.student.name)} — ${faDigits(s.durationMin)} دقیقه (${s.status === 'held' ? 'برگزار' : s.status === 'makeup' ? 'جبرانی' : 'لغو'}): ${escapeTelegramHtml(s.topics)}`)
      const job = await runAIJob({
        kind: 'summary',
        teacherId: null,
        prompt: `جلسات امروز: ${sessions.map((s) => `${s.student.name} (${s.durationMin} دقیقه): ${s.topics}`).join(' | ')}`,
        system: 'خلاصهٔ روزانهٔ کلاس زبان اسپانیایی برای استاد بنویس — فارسی، حداکثر ۸ خط، لحن مدیرانه و انگیزشی.',
      })
      // نسخهٔ ۲۸: گزارش خلاصهٔ امروز در همان پیامِ دکمه ویرایش می‌شود
      await deliver(
        u,
        `📋 <b>امروز:</b>\n${lines.join('\n')}\n\n<b>خلاصه:</b>\n${escapeTelegramHtml(job.output.slice(0, 2500))}`,
        MENU_BACK
      )
      return
    }

    if (action === 'followup') {
      const students = await db.student.findMany({
        where: { archived: false },
        select: { id: true, name: true, level: true },
        take: 30,
      })
      const flagged: string[] = []
      for (const s of students) {
        const [lastSession, pendingTasks] = await Promise.all([
          db.session.findFirst({ where: { studentId: s.id, status: { in: ['held', 'makeup'] } }, orderBy: { date: 'desc' }, select: { date: true } }),
          db.task.count({ where: { studentId: s.id, status: 'pending', dueDate: { lt: now } } }),
        ])
        const daysSince = lastSession ? Math.floor((now.getTime() - lastSession.date.getTime()) / 86400_000) : 999
        if (daysSince >= 14 || pendingTasks >= 2) {
          // مرحلهٔ ۱۴ ممیزی: این لیست در پیام HTML رندر می‌شود — نام باید escape شود
          flagged.push(`• ${escapeTelegramHtml(s.name)}${daysSince >= 14 ? ` — ${faDigits(daysSince)} روز از آخرین کلاس` : ''}${pendingTasks >= 2 ? ` — ${faDigits(pendingTasks)} تکلیف عقب‌افتاده` : ''}`)
        }
      }
      if (flagged.length === 0) {
        await deliver(u, '✅ همه‌چیز مرتب است — شاگردی نیازمند پیگیری فوری پیدا نشد.')
        return
      }
      // نسخهٔ ۲۸: گزارش پیگیری‌ها در همان پیامِ دکمه ویرایش می‌شود
      await deliver(
        u,
        `⚠️ <b>شاگردهای نیازمند پیگیری:</b>\n${flagged.join('\n')}\n\nاز پنل، تب «دستیار AI ← تحلیل افت» برای هرکدام تحلیل عمیق هم می‌گیری.`,
        MENU_BACK
      )
      return
    }

    if (action === 'next') {
      const students = await db.student.findMany({
        where: { archived: false },
        select: { id: true, name: true, level: true },
        take: 20,
      })
      const parts: string[] = []
      for (const s of students.slice(0, 8)) {
        const last = await db.session.findFirst({
          where: { studentId: s.id, status: { in: ['held', 'makeup'] } },
          orderBy: { date: 'desc' },
          select: { topics: true },
        })
        if (last) parts.push(`${s.name} (${s.level || '—'}): آخرین درس «${last.topics}»`)
      }
      if (parts.length === 0) {
        await deliver(u, 'هنوز جلسه‌ای ثبت نشده که پیشنهاد بدهم.')
        return
      }
      const job = await runAIJob({
        kind: 'next_lesson',
        prompt: `برای هر شاگرد، یک پیشنهاد کوتاه برای جلسهٔ بعد:\n${parts.join('\n')}`,
        system: 'فارسی، برای هر شاگرد یک خط پیشنهاد محتوای جلسهٔ بعد با توجه به آخرین درسش. مختصر و عملی.',
      })
      // نسخهٔ ۲۸: پیشنهاد درس بعد در همان پیامِ دکمه ویرایش می‌شود
      await deliver(u, `💡 <b>پیشنهاد جلسهٔ بعد:</b>\n${escapeTelegramHtml(job.output.slice(0, 3000))}`, MENU_BACK)
      return
    }

    if (action === 'parent') {
      await sendTelegramHtml(
        u.chatId,
        '👨‍👩‍👧 پیش‌نویس گزارش والدین برای هر شاگرد از تب «دستیار AI ← ابزارها ← گزارش والدین» ساخته می‌شود (دادهٔ کامل هر شاگرد همانجاست).\nاین‌جا نسخهٔ کوتاه عمومی می‌فرستم:',
        {}
      )
      const job = await runAIJob({
        kind: 'parent_report',
        prompt: 'یک پیام کوتاه مهربانی برای والدین شاگردان کلاس اسپانیایی بنویس که وضعیت کلاس‌ها را مثبت و حرفه‌ای جمع‌بندی کند و تمرین روزانهٔ ۱۵ دقیقه‌ای را یادآوری کند.',
        system: 'فارسی، محترمانه، حداکثر ۶ خط، بدون جزئیات فردی.',
      })
      // دور ۱: خروجی AI با escape — یک «<» در متن کل ارسال را می‌شکست
      // نسخهٔ ۲۸: گزارش والدین در همان پیامِ دکمه ویرایش می‌شود
      await deliver(u, escapeTelegramHtml(job.output.slice(0, 2500)), MENU_BACK)
      return
    }

    // ——— هضم هوشمند هفته: تصویر کل کلاس با AI ———
    if (action === 'digest') {
      await sendTelegramHtml(u.chatId, '📊 در حال جمع‌بندی هفتهٔ کلاس…', {})
      // دور ۳۴ (مرحلهٔ ۲۹) — منطق دایجست مشترک با scheduler: یک تابع واحد
      const summary = (await buildTeacherWeeklyDigestSummary()) || 'هنوز شاگردی ثبت نشده'
      const job = await genTeacherDigest(summary)
      // نسخهٔ ۲۸: هضم هوشمند در همان پیامِ دکمه ویرایش می‌شود
      await deliver(u, `📊 <b>هضم هوشمند هفته:</b>\n\n${escapeTelegramHtml(job.output.slice(0, 3500))}`, MENU_BACK)
      return
    }
  } catch (e) {
    await sendTelegramHtml(
      u.chatId,
      `انجام نشد 🙏 ${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 120) : '')}`,
      {}
    )
  }
}

// ————————— خروجی برای زمان‌بند: یادآوری بدهی + هشدار پکیج —————————

export async function sendDebtReminders(): Promise<number> {
  const { getDebtThreshold, financeEnabled, syncPackages } = await import('@/lib/finance')
  if (!(await financeEnabled())) return 0
  await syncPackages()
  const threshold = await getDebtThreshold()
  // دور ۱۵ — آستانهٔ صفر یعنی «یادآوری خاموش»؛ تا پیش از این صفر یعنی
  // «به همه — حتی شاگردِ بی‌بدهی — یادآورِ بدهی بفرست»
  if (threshold <= 0) return 0
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null }, silencioUntil: null },
    select: { id: true, name: true, telegramChatId: true, parentChatId: true, debtRemindedAt: true },
  })
  let sent = 0
  const WEEK = 7 * 24 * 3600_000
  for (const s of students) {
    if (s.debtRemindedAt && Date.now() - s.debtRemindedAt.getTime() < WEEK) continue
    // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — claim اتمیک قبل از محاسبهٔ سنگین مالی:
    // دو نمونهٔ هم‌زمان (ابر + سندباکس) قبلاً هر دو شرطِ «بیش از یک هفته» را
    // می‌گذراندند و شاگرد دو پیام یادآوری بدهی هم‌زمان می‌گرفت. مالکیت با
    // updateMany زیر شرطِ همان پنجره گرفته می‌شود؛ بازنده ردیف را رها می‌کند.
    const claim = await db.student
      .updateMany({
        where: { id: s.id, OR: [{ debtRemindedAt: null }, { debtRemindedAt: { lt: new Date(Date.now() - WEEK) } }] },
        data: { debtRemindedAt: new Date() },
      })
      .catch(() => null)
    if (claim === null || claim.count === 0) continue
    const f = await studentFinance(s.id)
    // دور ۱۵ — شاگردِ تسویه/اعتباردهی هیچ یادآوری نمی‌گیرد (شرم آور بود)
    if (!f || f.debt <= 0 || f.debt < threshold) continue
    const text = `💰 یادآوری دوستانه: ماندهٔ حساب شهریهٔ شما <b>${fmt(f.debt)} تومان</b> است.\nپرداخت که کردی از «💳 مالی» یا پنل شخصی‌ات اعلام کن تا سریع تایید شود. سپاس! 🌻`
    let delivered = false
    if (s.telegramChatId) {
      const r = await sendTelegramHtml(s.telegramChatId, text, {}).catch(() => null)
      delivered = Boolean(r?.ok)
    }
    if (s.parentChatId) {
      const r2 = await sendTelegramHtml(s.parentChatId, `💰 یادآوری شهریهٔ ${escapeTelegramHtml(s.name)}: ماندهٔ حساب <b>${fmt(f.debt)} تومان</b> است.`, {}).catch(() => null)
      delivered = delivered || Boolean(r2?.ok)
    }
    // دور ۱۵ — مُهرِ «یادآوری فرستاده شد» فقط وقتی می‌خورد که چیزی واقعاً
    // تحویل (به صفِ ابر/تلگرام) رفته باشد؛ وگرنه هفتهٔ بعد دوباره تلاش می‌شود
    // دور ۳۱ — پس‌دادن claim: تحویل نشد → پنجرهٔ هفتگی باز می‌شود
    if (!delivered) {
      await db.student.update({ where: { id: s.id }, data: { debtRemindedAt: s.debtRemindedAt ?? null } }).catch(() => {})
      continue
    }
    sent++
  }
  return sent
}

export async function sendPackageAlerts(): Promise<number> {
  const { syncPackages } = await import('@/lib/finance')
  await syncPackages()
  const packages = await db.package.findMany({ where: { status: 'active', alertedAt: null } })
  const students = await db.student.findMany({
    where: { id: { in: packages.map((p) => p.studentId) } },
    select: { id: true, name: true, telegramChatId: true },
  })
  const byId = new Map(students.map((s) => [s.id, s]))
  let sent = 0
  for (const p of packages) {
    const remaining = p.sessionsCount - p.usedCount
    if (remaining > 2) continue
    // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — claim اتمیک روی alertedAt: هشدار پکیج بین
    // دو نمونهٔ هم‌زمان دوبل نمی‌شود
    const claim = await db.package
      .updateMany({ where: { id: p.id, alertedAt: null }, data: { alertedAt: new Date() } })
      .catch(() => null)
    if (claim === null || claim.count === 0) continue
    const student = byId.get(p.studentId)
    if (student?.telegramChatId) {
      await sendTelegramHtml(
        student.telegramChatId,
        `📦 بستهٔ «${escapeTelegramHtml(p.title)}» رو به اتمام است — فقط <b>${faDigits(remaining)}</b> جلسه مانده.\nبرای تمدید با استاد هماهنگ کن 🌱`,
        {}
      ).catch(() => {})
      sent++
    }
    void notifyTeacher(`📦 بستهٔ «${p.title}» ${student?.name || ''} رو به اتمام است (${faDigits(remaining)} جلسه مانده).`).catch(() => {})
  }
  return sent
}

/**
 * دور ۸۳ (بندِ ۸۳ نقشهٔ راه) — یادآورِ پرداختِ پیش از سررسید.
 * پرداخت‌های زمان‌بندی‌شده (pending + dueAt) در سه مرحلهٔ یک‌بارمصرف
 * «۳ روز مانده / امروز / سررسیدگذشته» به شاگرد و والد می‌روند؛ سررسیدگذشته‌ها
 * یک خطِ خلاصهٔ تجمیعی هم برای استاد می‌برند (پنلِ «باز» از قبل دید دارد).
 * ضد-اسپم بدونِ ستونِ تازه (db.ts بایت‌پایدار می‌ماند):
 *  ۱) گیتِ ساعتِ دیوارِ تهران — فقط از ۸ صبح
 *  ۲) claimِ اتمیکِ روزِ تهران (claimSettingFlag — درسِ CAS دور ۳۱)
 *  ۳) mapِ مراحلِ فرستاده‌شده در settings («پرداخت → آخرین مرحله»)
 * تصمیم‌ها از هستهٔ خالصِ payment-reminder-core می‌آید (قفل‌ها در تستِ دور ۸۳).
 */
export async function sendPaymentDueReminders(): Promise<number> {
  const { financeEnabled } = await import('@/lib/finance')
  if (!(await financeEnabled())) return 0
  if (getTehranHour() < 8) return 0
  const dayKey = tehranDayKey(new Date())
  // برندهٔ روز: فقط اولین اجرای هر روزِ تهران جلو می‌رود (ابر + سندباکس)
  if (!(await claimSettingFlag(`payDueRemindRun:${dayKey}`, { at: new Date().toISOString() }))) return 0
  const mapKey = 'payDueRemindStages'
  const sent = ((await getSetting<Record<string, DueStage>>(mapKey)) ?? {}) as Record<string, DueStage>
  const pending = await db.payment.findMany({
    where: {
      status: 'pending',
      dueAt: { not: null },
      student: { archived: false, silencioUntil: null },
    },
    select: {
      id: true,
      amount: true,
      dueAt: true,
      student: { select: { name: true, telegramChatId: true, parentChatId: true } },
    },
  })
  const rows: PaymentDueRow[] = pending.map((p) => ({
    id: p.id,
    amount: p.amount,
    dueAt: p.dueAt as Date,
    studentName: escapeTelegramHtml(p.student.name),
    studentChatId: p.student.telegramChatId,
    parentChatId: p.student.parentChatId,
  }))
  const reminders = pickPaymentDueReminders(rows, new Date(), sent)
  let sentCount = 0
  const marks: Record<string, DueStage> = {}
  for (const r of reminders) {
    let delivered = false
    if (r.studentChatId) {
      const res = await sendTelegramHtml(r.studentChatId, r.studentText, {}).catch(() => null)
      delivered = Boolean(res?.ok)
    }
    if (r.parentChatId) {
      const res = await sendTelegramHtml(r.parentChatId, r.parentText, {}).catch(() => null)
      delivered = delivered || Boolean(res?.ok)
    }
    // درسِ دور ۱۵/۳۱ — مُهرِ مرحله فقط با تحویلِ واقعی (یا بی‌چتِ هر دو، که
    // پوششِ خطِ استاد است)؛ وگرنه در اجرای بعدیِ همان روز دوباره تلاش می‌شود
    if (delivered || (!r.studentChatId && !r.parentChatId)) {
      marks[r.paymentId] = r.stage
      if (delivered) sentCount++
    }
  }
  const teacherLines = reminders.map((r) => r.teacherLine).filter((l): l is string => l !== null)
  if (teacherLines.length) {
    await notifyTeacher(
      `🔔 پرداخت‌های زمان‌بندی‌شدهٔ سررسیدگذشته:\n${teacherLines.join('\n')}`,
      {},
    ).catch(() => {})
  }
  if (Object.keys(marks).length) {
    await setSetting(mapKey, { ...sent, ...marks }).catch(() => {})
  }
  return sentCount
}
