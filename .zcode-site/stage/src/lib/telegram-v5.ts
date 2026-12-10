import { db } from '@/lib/db'
import { getTelegram } from '@/lib/telegram'
import { getPublicBaseUrl } from '@/lib/settings'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import { sendTelegramHtml, answerCallback, escapeTelegramHtml, notifyTeacher, downloadTelegramFile, sendChatAction } from '@/lib/telegram'
import { saveFile } from '@/lib/storage'
import { faDigits, formatJalali } from '@/lib/jalali'
import { nextReview } from '@/lib/leitner'
import { studentChat, speakingFeedback, runAIJob, aiVision, sanitizeStudentInput, genTeacherDigest, buildDailyGroundingFull, dailyTextFeedback, isFeedbackApprovalEnabled } from '@/lib/ai'
import { studentFinance } from '@/lib/finance'

/**
 * ربات تلگرام — نسخهٔ ۵ (فازهای ۱ تا ۴):
 *   /pago      ثبت پرداخت با رسید از تلگرام + تایید توسط استاد
 *   /tarjetas  مرور فلش‌کارت لایتنر داخل ربات
 *   /examen    فهرست آزمون‌های باز + لینک پنل
 *   /ia        روشن/خاموش‌کردن معلم هوشمند (متن + ویس)
 *   /gmail     ثبت جیمیل شاگرد — برای ساخت خودکار تکالیف در گوگل درایو
 *   /registro  ثبت‌نام غریبه‌ها → لیست انتظار استاد
 *   /menu      منوی استاد: خلاصهٔ امروز، پیگیری‌ها، پیشنهاد درس بعد، گزارش والدین
 *
 * همهٔ وضعیت گفتگوهای باز این نسخه داخل همین ماژول نگه داشته می‌شود
 * (points table سبک) تا هستهٔ telegram.ts دست‌نخورده بماند.
 */

// ————————— گفتگوهای باز نسخهٔ ۵ —————————

interface V5Conversation {
  kind: 'pay_amount' | 'register_name' | 'register_phone' | 'diario_text' | 'translate'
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
  return denyIfCant(u.chatId, s, key)
}

const fmt = (n: number) => faDigits(Math.round(n).toLocaleString('en-US'))

// ————————— مسیر اصلی پیام متنی —————————

/**
 * نقطهٔ ورود همهٔ پیام‌های متنی نسخهٔ ۵ (دستور جدید، گفتگوی باز یا حالت AI).
 * اگر مدیریت کرد true برمی‌گرداند و processUpdate ادامه نمی‌دهد.
 */
export async function handleV5Text(u: TelegramUpdate): Promise<boolean> {
  const text = u.text.trim()
  const isCommand = text.startsWith('/')

  // ——— گارد پیام خالی (رفع خطای ۴۰۰/1213): استیکر/گیف/رسانهٔ بی‌متن هرگز به AI نمی‌رود ———
  if (!text) {
    const student = await studentOf(u.chatId)
    if (student?.aiMode) {
      await sendTelegramHtml(
        u.chatId,
        'متزی نمی‌بینم 🙏 برای گفتگو با دستیار، <b>متن</b> بفرست.\n🎙 ویس = تمرین گفتار · 📷 عکس = تصحیح برگه',
        {}
      )
      return true
    }
    return false
  }

  // ——— گفتگوهای باز ———
  const conv = takeV5(u.chatId)
  if (conv && !isCommand) {
    if (conv.kind === 'pay_amount') return await payAmountText(u, text)
    if (conv.kind === 'register_name') return await registerNameText(u, text)
    if (conv.kind === 'register_phone') return await registerPhoneText(u, text)
    if (conv.kind === 'diario_text') return await diarioTextText(u, text)
    // ——— مترجم لحظه‌ای (نسخهٔ ۲۵): حالت ترجمه تا انصراف/دستور فعال می‌ماند ———
    if (conv.kind === 'translate') return await translateFlow(u, text)
  }
  if (conv && isCommand) dropV5(u.chatId)

  // ——— دستورها (با گیت دسترسی‌های شاگرد) ———
  if (/^\/(pago|pagar|پرداخت)\b/i.test(text)) { if (await permGate5(u, 'finanzas')) return true; return await cmdPago(u) }
  if (/^\/(tarjetas|flashcards|لغت|فلش)\b/i.test(text)) { if (await permGate5(u, 'tarjetas')) return true; return await cmdTarjetas(u) }
  if (/^\/(examen|examenes|آزمون)\b/i.test(text)) { if (await permGate5(u, 'examen')) return true; return await cmdExamen(u) }
  if (/^\/(ia|ai|دستیار)\b/i.test(text)) { if (await permGate5(u, 'ai')) return true; return await cmdIa(u) }
  if (/^\/(gmail|جیمیل)\b/i.test(text)) { if (await permGate5(u, 'drive')) return true; return await cmdGmail(u) }
  if (/^\/(registro|registrar|ثبتنام|ثبت‌نام)\b/i.test(text)) return await cmdRegistro(u)
  if (/^\/(menu|menú|منو)\b/i.test(text)) return await cmdMenu(u)
  // ——— نسخهٔ ۷: متن روزانه (diario) ———
  // \b فقط برای حروف لاتین معنا دارد؛ فارسی با تطبیق کاملِ پیام چک می‌شود
  if (/^\/(diario|diaria|texto)\b/i.test(text)) { if (await permGate5(u, 'diario')) return true; return await cmdDiario(u) }
  if (/^(متن|متنت)\s+روزانه\s*$/i.test(text)) { if (await permGate5(u, 'diario')) return true; return await cmdDiario(u) }

  // ——— حالت AI: پیام آزاد شاگرد → معلم هوشمند ———
  if (!isCommand) {
    const student = await studentOf(u.chatId)
    // ——— نقش‌آفرینی (نسخهٔ ۲۵): اولویت با سناریوی فعال است ———
    const rp = peekRoleplay(u.chatId)
    if (rp && student) {
      if (!(await permGate5(u, 'ai'))) await roleplayReply(u, student, rp.scenario, text)
      return true
    }
    if (student?.aiMode) {
      if (!(await permGate5(u, 'ai'))) await aiReply(u, student, text)
      return true
    }
  }
  return false
}

/**
 * رسانه در حالت AI:
 *  • ویس  → تمرین Speaking با تشخیص گفتار
 *  • عکس  → خواندن و تصحیح تمرین نوشتار با بینایی هوشمند
 */
export async function handleV5Media(u: TelegramUpdate): Promise<boolean> {
  if (!u.media) return false
  const student = await studentOf(u.chatId)
  if (!student?.aiMode) return false

  // ——— عکس تمرین → بینایی هوشمند ———
  if (u.media.kind === 'photo') {
    await sendTelegramHtml(u.chatId, '📷 برگه‌ات را می‌خوانم و تصحیح می‌کنم…', {})
    try {
      const buffer = await downloadTelegramFile(u.media.fileId)
      if (!buffer) throw new Error('عکس دریافت نشد')
      const result = await aiVision(buffer.toString('base64'), `این عکس تمرین نوشتار اسپانیایی یک شاگرد سطح ${student.level || 'A2'} است. متن را دقیق بخوان، غلط‌ها را فهرست کن (غلط → درست → توضیح فارسی)، نمره از ۲۰ بده و نسخهٔ اصلاح‌شده را بنویس. فارسی توضیح بده.`, {
        teacherId: student.teacherId,
        studentId: student.id,
        kind: 'vision_correct',
      })
      await sendTelegramHtml(u.chatId, result.output.slice(0, 3800), {})
    } catch (e) {
      await sendTelegramHtml(
        u.chatId,
        `خواندن عکس الان ممکن نشد 🙏 (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 80) : 'خطا')}) — بعداً دوباره بفرست.`,
        {}
      )
    }
    return true
  }

  if (u.media.kind !== 'voice') return false
  await sendTelegramHtml(u.chatId, '🎧 در حال شنیدن و ارزیابی گفتارت…', {})
  try {
    const buffer = await downloadTelegramFile(u.media.fileId)
    if (!buffer) throw new Error('فایل صوتی دریافت نشد')
    const { transcribeAudio } = await import('@/lib/ai')
    const transcript = await transcribeAudio(buffer.toString('base64'))
    if (!transcript) throw new Error('گفتاری تشخیص داده نشد')
    const job = await speakingFeedback(transcript, student.level || 'A2', student.teacherId, student.id)
    await sendTelegramHtml(
      u.chatId,
      `🗣 <b>متن شنیده‌شده:</b>\n<code>${escapeTelegramHtml(transcript.slice(0, 500))}</code>\n\n${job.output.slice(0, 3500)}`,
      {}
    )
  } catch (e) {
    await sendTelegramHtml(
      u.chatId,
      `ارزیابی گفتار الان ممکن نشد 🙏 (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 80) : 'خطا')}) — بعداً دوباره ویس بفرست.`,
      {}
    )
  }
  return true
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
  // روشن/خاموش AI
  if (data === 'v5ia') {
    await answerV5(u)
    await cmdIa(u)
    return true
  }
  // ——— مترجم لحظه‌ای (نسخهٔ ۲۵) ———
  if (data === 'v5tra') {
    await answerV5(u)
    const student = await studentOf(u.chatId)
    if (student) {
      setV5(u.chatId, 'translate')
      await sendTelegramHtml(
        u.chatId,
        [
          '⇄ <b>مترجم لحظه‌ای فعال شد</b>',
          '',
          'هر متنی بفرستی ترجمه می‌شود:',
          '• فارسی بنویسی → <b>اسپانیایی</b> + تلفظ صوتی 🎧',
          '• اسپانیایی بنویسی → <b>فارسی</b>',
          '',
          'تا وقتی این حالت روشن است، هر پیامت ترجمه می‌شود. برای پایان، دستور /menu یا دکمهٔ انصراف.',
        ].join('\n'),
        { keyboard: [[{ text: '❌ پایان ترجمه', callbackData: 'v5cancel' }]] }
      )
    }
    return true
  }
  // ——— نقش‌آفرینی مکالمه (نسخهٔ ۲۵) ———
  if (data === 'v5rp') {
    await answerV5(u)
    await sendTelegramHtml(
      u.chatId,
      [
        '🎭 <b>مکالمهٔ نقش‌آفرینی</b>',
        '',
        'یک سناریو را بزن — AI در نقشِ طرف مقابل به اسپانیایی با تو حرف می‌زند،',
        'غلط‌هایت را نرم اصلاح می‌کند و در پایان دنبالهٔ مکالمه را در اختیار استاد می‌گذارد.',
      ].join('\n'),
      { keyboard: roleplayPicker() }
    )
    return true
  }
  const rpSel = /^v5rp:([a-z]+)$/.exec(data)
  if (rpSel && SCENARIOS.some((s) => s.key === rpSel[1])) {
    await answerV5(u, 'سناریو شروع شد 🎭')
    startRoleplay(u, rpSel[1])
    return true
  }
  if (data === 'v5rpx') {
    await answerV5(u, 'پایان مکالمه')
    dropRoleplay(u.chatId)
    const { menuKeyboardFor } = await import('./telegram')
    await sendTelegramHtml(u.chatId, '🎭 مکالمه تمام شد — خسته نباشی! از منوی اصلی ادامه بده.', { keyboard: await menuKeyboardFor(u.chatId) })
    return true
  }
  // متن روزانه (نسخهٔ ۷)
  if (data === 'v7diario') {
    await answerV5(u)
    await cmdDiario(u)
    return true
  }
  if (data === 'v5pago') {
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
    if (!ok) await sendTelegramHtml(u.chatId, 'آزمون‌ها برای شاگردهای وصل‌شده فعال است 🙏', { keyboard: [[{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }]] })
    return true
  }
  // ——— تلاش دوبارهٔ سؤال AI (زنجیرهٔ پشتیبان جدید را دوباره می‌گرداند) ———
  if (data === 'v5retry') {
    await answerV5(u, 'دوباره می‌پرسم…')
    const last = aiRetryStore.get(u.chatId)
    if (last && Date.now() - last.at < 15 * 60_000) {
      const student = await studentOf(u.chatId)
      if (student) await aiReply(u, student, last.text)
    } else {
      await sendTelegramHtml(u.chatId, 'سؤال قبلی زیادی قدیمی شد — دوباره بنویس 🙏', { keyboard: aiChatKeyboard() })
    }
    return true
  }
  if (data === 'v5cancel') {
    await answerV5(u, 'انصراف')
    dropV5(u.chatId)
    const { menuKeyboardFor } = await import('./telegram')
    await sendTelegramHtml(u.chatId, '❌ انصراف شد — منوی اصلی:', { keyboard: await menuKeyboardFor(u.chatId) })
    return true
  }
  return false
}

async function answerV5(u: TelegramUpdate, text?: string): Promise<void> {
  await answerCallback(u, text)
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
  await sendTelegramHtml(
    u.chatId,
    `💳 <b>ثبت پرداخت شهریه</b>${debtLine}\n\nمبلغ پرداختی را به تومان بفرست (فقط عدد).\nبعدش می‌توانی عکس رسید هم بفرستی.`,
    { keyboard: v5CancelRow() }
  )
  setV5(u.chatId, 'pay_amount')
  return true
}

async function payAmountText(u: TelegramUpdate, text: string): Promise<boolean> {
  const num = text.replace(/[^0-9]/g, '')
  const amount = Number(num)
  if (!num || !amount || amount < 1000) {
    await sendTelegramHtml(u.chatId, 'مبلغ را فقط به عدد بفرست — مثلاً <code>500000</code>. /pago برای شروع دوباره.', {})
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
    await sendTelegramHtml(
      u.chatId,
      '🃏 دفترچهٔ لغات خالی است — از پنل شخصی‌ات (بخش «لغات و فلش‌کارت») لغت اضافه کن یا از استاد بخواه با هوش مصنوعی برایت بسازد.',
      { keyboard: [[{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }]] }
    )
    return true
  }
  if (due === 0) {
    const next = await db.vocabCard.findFirst({
      where: { studentId: student.id },
      orderBy: { nextReviewAt: 'asc' },
      select: { nextReviewAt: true },
    })
    await sendTelegramHtml(
      u.chatId,
      `🎉 فعلاً لغتِ رسیده‌ای برای مرور نداری (کل: ${faDigits(total)} لغت).\nمرور بعدی: ${next ? new Date(next.nextReviewAt).toLocaleString('fa-IR') : '—'}`,
      {}
    )
    return true
  }
  await sendTelegramHtml(
    u.chatId,
    `🃏 <b>${faDigits(due)}</b> لغت برای مرور رسیده است — شروع کنیم؟`,
    { keyboard: [[{ text: '▶️ شروع مرور', callbackData: 'v5tj' }], [{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }]] }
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
    await sendTelegramHtml(u.chatId, '🎓 این دوره تمام شد — همهٔ لغت‌های امروز مرور شد!', { keyboard: [[{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }]] })
    return
  }
  await sendTelegramHtml(
    u.chatId,
    `🃏 <b>${escapeTelegramHtml(card.front)}</b>\n\n<i>جعبهٔ ${faDigits(card.box)} — معنی یادت هست؟</i>`,
    {
      keyboard: [
        [{ text: '🔄 نمایش پاسخ', callbackData: `tjflip:${card.id}` }],
        [{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }],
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
        [{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }],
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
    await sendTelegramHtml(u.chatId, '📝 فعلاً آزمون بازی برای تو نیست — استاد که بسازد همین‌جا خبرت می‌کنم.', {})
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
  keyboard.push([{ text: '🔙 منوی اصلی', callbackData: 'menu:main' }])
  await sendTelegramHtml(u.chatId, lines.join('\n'), { keyboard })
  return true
}

// ————————— /ia — معلم هوشمند —————————

async function cmdIa(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false
  const { isStudentChatEnabled } = await import('@/lib/ai')
  if (!(await isStudentChatEnabled())) {
    await sendTelegramHtml(u.chatId, '🤖 دستیار هوشمند فعلاً توسط استاد خاموش شده است.', {})
    return true
  }
  const next = !student.aiMode
  await db.student.update({ where: { id: student.id }, data: { aiMode: next } })
  if (next) {
    await sendTelegramHtml(
      u.chatId,
      [
        '🤖 <b>معلم خصوصی هوشمند روشن شد!</b>',
        '',
        'از این به بعد هر متنی بنویسی، دستیار جواب می‌دهد:',
        '• سؤال گرامری و واژگان بپرس',
        '• جمله بساز و تصحیح بخواه',
        '• 🎙 <b>ویس بفرست</b> تا گفتارت شنیده و ارزیابی شود (تمرین Speaking)',
        '',
        'با دستور <code>/ia</code> دوباره خاموش می‌شود؛ دستورهای دیگر ربات مثل قبل کار می‌کنند.',
      ].join('\n'),
      {}
    )
  } else {
    await sendTelegramHtml(u.chatId, '🤖 دستیار هوشمند خاموش شد — پیام‌های آزادت دوباره مستقیم به استاد می‌رود.', {})
  }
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

async function aiReply(u: TelegramUpdate, student: { id: string; name: string; level: string | null; teacherId?: string | null }, text: string): Promise<void> {
  const safe = sanitizeStudentInput(text)
  // گارد ریشه‌ای (خطای 1213): هیچ‌وقت پیام خالی به AI نمی‌رسد
  if (!safe.trim()) {
    await sendTelegramHtml(u.chatId, 'متزی نمی‌بینم 🙏 متن بفرست تا جواب بدهم.', {})
    return
  }
  void aiRetryStore.set(u.chatId, { text: safe, at: Date.now() })
  await sendChatAction(u.chatId, 'typing')
  const started = Date.now()
  try {
    const reply = await studentChat(
      { id: student.id, name: student.name, level: student.level, teacherId: student.teacherId ?? null },
      [{ role: 'user', content: safe }],
      'tutor',
      student.teacherId ?? null,
      { chatId: u.chatId }
    )
    await db.aIJob.create({
      data: {
        kind: 'chat',
        studentId: student.id,
        chatId: u.chatId,
        prompt: safe.slice(0, 1000),
        output: reply.slice(0, 4000),
        status: 'done',
        durationMs: Date.now() - started,
      },
    }).catch(() => {})
    await sendTelegramHtml(u.chatId, reply.slice(0, 3800), { keyboard: aiChatKeyboard() })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'خطا'
    // فال‌بک (نسخهٔ ۱۱): سؤال شاگرد خودکار به استاد می‌رسد تا هیچ پیامی گم نشود
    void notifyTeacher(
      `🤖 <b>دستیار الان جواب نداد — سؤال ${escapeTelegramHtml(student.name)}:</b>\n${escapeTelegramHtml(safe.slice(0, 800))}\n<i>می‌توانی همین‌جا جواب بدهی؛ پیامت به شاگرد می‌رسد.</i>`
    ).catch(() => {})
    await sendTelegramHtml(
      u.chatId,
      [
        'الان نمی‌توانم جواب بدهم 🙏',
        `<code>${escapeTelegramHtml(msg.slice(0, 120))}</code>`,
        '',
        'دکمهٔ «تلاش دوباره» را بزن — چند لحظه بعد معمولاً جواب می‌گیری. پیامت هم به <b>استادت</b> رسید تا اگر دستیار نبود خودش جواب بدهد.',
      ].join('\n'),
      { keyboard: [...aiChatKeyboard(), [{ text: '🔄 تلاش دوباره', callbackData: 'v5retry' }]] }
    )
  }
}

/** دکمه‌های ثابت پایین جواب AI */
function aiChatKeyboard(): TgKeyboardButton[][] {
  return [
    [
      { text: '❓ سؤال جدید', callbackData: 'v5ia' },
      { text: '🔙 منوی اصلی', callbackData: 'menu:main' },
    ],
  ]
}

/** آخرین سؤال AI هر چت — برای «تلاش دوباره» (سقف ۱۵ دقیقه) */
const aiRetryStore = new Map<string, { text: string; at: number }>()

// ————————— نسخهٔ ۲۵: مترجم لحظه‌ای + نقش‌آفرینی مکالمه —————————

/**
 * مترجم لحظه‌ای — هر پیام شاگرد فارسی/اسپانیایی تشخیص داده می‌شود و
 * ترجمه می‌شود + برای جواب اسپانیایی، تلفظ صوتی (TTS) هم می‌رسد.
 */
async function translateFlow(u: TelegramUpdate, text: string): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false
  const isPersian = /[\u0600-\u06FF]/.test(text)
  const direction: 'fa2es' | 'es2fa' = isPersian ? 'fa2es' : 'es2fa'
  await sendChatAction(u.chatId, 'typing')
  try {
    const { translateText } = await import('@/lib/ai')
    const job = await translateText(text.slice(0, 600), direction, student.teacherId ?? undefined)
    const out = (job.output || '').trim()
    const arrow = direction === 'fa2es' ? 'فارسی ⇄ اسپانیایی' : 'اسپانیایی ⇄ فارسی'
    await sendTelegramHtml(
      u.chatId,
      [`⇄ <b>${arrow}</b>`, '', `<code>${escapeTelegramHtml(text.slice(0, 400))}</code>`, '', `<b>${escapeTelegramHtml(out.slice(0, 1500))}</b>`].join('\n'),
      { keyboard: [[{ text: '❌ پایان ترجمه', callbackData: 'v5cancel' }]] }
    )
    // تلفظ صوتی فقط برای خروجی اسپانیایی — انگلیسی/فارسی لازم ندارد
    if (direction === 'fa2es' && out) {
      try {
        const { aiTTS } = await import('@/lib/ai')
        const { sendTelegramFile } = await import('./telegram')
        const wav = await aiTTS(out.slice(0, 300), { teacherId: student.teacherId ?? null, studentId: student.id })
        const buf = Buffer.from(wav, 'base64')
        await sendTelegramFile(u.chatId, buf, 'pronunciacion.wav', 'audio/wav', { caption: '🎧 تلفظ' })
      } catch { /* TTS اختیاری است — ترجمه خودش کافی است */ }
    }
  } catch (e) {
    await sendTelegramHtml(
      u.chatId,
      `ترجمه الان ممکن نشد 🙏 (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 80) : 'خطا')}) — دوباره بفرست.`,
      { keyboard: [[{ text: '❌ پایان ترجمه', callbackData: 'v5cancel' }]] }
    )
  }
  return true
}

/** سناریوهای نقش‌آفرینی — مکالمهٔ واقعی اسپانیایی برای سطح شاگرد */
interface Scenario {
  key: string
  title: string
  emoji: string
  prompt: string
}
const SCENARIOS: Scenario[] = [
  { key: 'cafe', title: 'در کافهٔ مادرید', emoji: '☕', prompt: 'تو پیش‌خدمت کافه‌ای در مادرید هستی. شاگرد سفارش می‌دهد؛ او را با سلام‌وخستگی شروع کن و به سؤال‌هایش جواب بده.' },
  { key: 'rest', title: 'رستوران و رزرو میز', emoji: '🍽', prompt: 'تو مسئول رزرو یک رستوران اسپانیایی هستی. شاگرد می‌خواهد میز رزرو کند؛ تعداد نفرات، ساعت و غذای خاص را بپرس.' },
  { key: 'hotel', title: 'پذیرش هتل', emoji: '🏨', prompt: 'تو مسئول پذیرش هتلی در سویا هستی. شاگرد توریست است؛ چک‌این، اتاق و سرویس‌ها را با او مرور کن.' },
  { key: 'mercado', title: 'خرید از بازار', emoji: '🛒', prompt: 'تو فروشندهٔ میوه در بازار محلی هستی؛ قیمت می‌دهی، شاگرد چانه می‌زند و خرید می‌کند.' },
  { key: 'calle', title: 'پرسیدن آدرس در خیابان', emoji: '🗺', prompt: 'تو اهالی شهر بارسلونا هستی که آدرس میدان کاتالونیا را توضیح می‌دهی؛ مترو و پیاده‌روی را بگو.' },
  { key: 'llamada', title: 'تماس تلفنی برای وقت', emoji: '📞', prompt: 'تو منشی یک آکادمی زبان هستی؛ شاگرد تلفنی می‌خواهد برای کلاس وقت بگیرد. روز و ساعت و نامش را بپرس.' },
]

function roleplayPicker(): TgKeyboardButton[][] {
  const rows: TgKeyboardButton[][] = SCENARIOS.map((s) => [{ text: `${s.emoji} ${s.title}`, callbackData: `v5rp:${s.key}` }])
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:study' }])
  return rows
}

/** وضعیت نقش‌آفرینیِ فعال هر چت — حافظهٔ درون‌حافظه‌ای با TTL سی دقیقه */
const roleplayMap = new Map<string, { scenario: string; at: number }>()
const RP_TTL = 30 * 60_000

function startRoleplay(u: TelegramUpdate, key: string): void {
  roleplayMap.set(u.chatId, { scenario: key, at: Date.now() })
  if (roleplayMap.size > 100) {
    for (const [k, v] of roleplayMap) if (Date.now() - v.at > RP_TTL) roleplayMap.delete(k)
  }
  const sc = SCENARIOS.find((s) => s.key === key)!
  dropV5(u.chatId) // حالت نقش‌آفرینی مستقل از v5conv است — تداخل نکند
  void sendChatAction(u.chatId, 'typing')
  void sendTelegramHtml(
    u.chatId,
    [
      `🎭 <b>${sc.emoji} ${sc.title} — شروع!</b>`,
      '',
      'همین حالا اولین جمله‌ات را به اسپانیایی بفرست — من در نقشِ طرف مقابل جواب می‌دهم.',
      'غلط‌های مهم را همان‌جا نرم اصلاح می‌کنم و ترجمهٔ فارسی جمله‌هایم را هم می‌آورم.',
    ].join('\n'),
    { keyboard: [[{ text: '🎭 سناریوی دیگر', callbackData: 'v5rp' }, { text: '❌ پایان مکالمه', callbackData: 'v5rpx' }]] }
  )
}

function peekRoleplay(chatId: string): { scenario: string; at: number } | null {
  const rp = roleplayMap.get(chatId)
  if (!rp) return null
  if (Date.now() - rp.at > RP_TTL) {
    roleplayMap.delete(chatId)
    return null
  }
  return rp
}

function dropRoleplay(chatId: string): void {
  roleplayMap.delete(chatId)
}

/** پاسخ نقش‌آفرینی — مکالمهٔ اسپانیایی سطح‌ساز با تصحیح نرم و ترجمهٔ فارسی */
async function roleplayReply(
  u: TelegramUpdate,
  student: { id: string; name: string; level: string | null; teacherId?: string | null },
  scenarioKey: string,
  text: string
): Promise<void> {
  const sc = SCENARIOS.find((s) => s.key === scenarioKey) || SCENARIOS[0]
  const safe = sanitizeStudentInput(text)
  if (!safe.trim()) {
    await sendTelegramHtml(u.chatId, 'متن نمی‌بینم 🙏 جمله‌ات را بنویس تا مکالمه ادامه پیدا کند.', {})
    return
  }
  await sendChatAction(u.chatId, 'typing')
  try {
    const reply = await studentChat(
      { id: student.id, name: student.name, level: student.level, teacherId: student.teacherId ?? null },
      [
        {
          role: 'user',
          content: `«${sc.title}» — تو در نقشِ مقابل هستی: ${sc.prompt}\nپیام شاگرد: ${safe}`,
        },
      ],
      'conversation',
      student.teacherId ?? null,
      { chatId: u.chatId }
    )
    await db.aIJob.create({
      data: {
        kind: 'roleplay',
        studentId: student.id,
        chatId: u.chatId,
        prompt: `[${sc.title}] ${safe.slice(0, 500)}`,
        output: reply.slice(0, 4000),
        status: 'done',
      },
    }).catch(() => {})
    await sendTelegramHtml(
      u.chatId,
      reply.slice(0, 3800),
      { keyboard: [[{ text: '🎭 سناریوی دیگر', callbackData: 'v5rp' }, { text: '❌ پایان مکالمه', callbackData: 'v5rpx' }]] }
    )
  } catch (e) {
    await sendTelegramHtml(
      u.chatId,
      `مکالمه الان ممکن نشد 🙏 (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 80) : 'خطا')}) — دوباره بنویس.`,
      { keyboard: [[{ text: '❌ پایان مکالمه', callbackData: 'v5rpx' }]] }
    )
  }
}

// ————————— /diario — متن روزانه (نسخهٔ ۷) —————————

/** شروع جریان متن روزانه — فقط برای شاگردان وصل‌شده */
async function cmdDiario(u: TelegramUpdate): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) return false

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
  // پایین پرسش دکمهٔ انصراف هست (نسخهٔ ۱۲)
  await sendTelegramHtml(
    u.chatId,
    [
      '📝 <b>متن روزانه (diario)</b>',
      '',
      `سطح فعلی: <b>${escapeTelegramHtml(student.level || 'A2')}</b>`,
      trend,
          '',
      'چند جمله اسپانیایی دربارهٔ روزت بنویس و همین‌جا بفرست ✍️',
      'فیدبک کامل — نمره، غلط‌ها، پیوند با جزوه‌ها و تکلیف‌ات — برات می‌آید.',
      '',
    ].join('\n'),
    { keyboard: v5CancelRow() }
  )
  return true
}

/** متن رسید در جریان diario — ثبت + فیدبک AI + اعلان استاد */
async function diarioTextText(u: TelegramUpdate, text: string): Promise<boolean> {
  const student = await studentOf(u.chatId)
  if (!student) { dropV5(u.chatId); return false }

  const content = text.trim()
  if (content.length < 10) {
    await sendTelegramHtml(u.chatId, 'متن خیلی کوتاه شد — چند جملهٔ کامل بنویس ✍️', {})
    setV5(u.chatId, 'diario_text')
    return true
  }

  // سهمیهٔ روزانه (به وقت تهران) — ضد-اسپم مصرف AI
  const tehranStart = (() => {
    const now = new Date()
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Tehran', hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(now)
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
    const start = new Date(now.getTime() - Math.round((get('hour') + get('minute') / 60) * 3600_000))
    start.setMinutes(0, 0, 0)
    return start
  })()
  const todayCount = await db.dailyText.count({
    where: { studentId: student.id, at: { gte: tehranStart } },
  })
  if (todayCount >= 5) {
    dropV5(u.chatId)
    await sendTelegramHtml(u.chatId, 'امروز ۵ متن فرستادی — فردا دوباره بنویس 🙏', {})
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
      {}
    )
    return true
  }

  dropV5(u.chatId)
  // چرخهٔ تأیید (BPMN — نسخهٔ ۱۱): فیدبک اول به استاد می‌رود، بعد از تایید برای شاگرد ارسال می‌شود
  if (r.pendingApproval) {
    await sendTelegramHtml(
      u.chatId,
      [
        '✅ <b>متن‌ت رسید!</b>',
        'استاد فیدبک را بررسی می‌کند و بعد از تاییدش همین‌جا برایت می‌آید 🌟',
        '<i>برای متن بعدی دوباره /diario بفرست</i>',
      ].join('\n'),
      {}
    )
    return true
  }
  await sendTelegramHtml(
    u.chatId,
    [
      `✅ <b>ثبت شد — نمره: ${faDigits(r.score!)}/${faDigits(20)}</b>`,
      '',
      escapeTelegramHtml((r.feedback || '').slice(0, 3500)),
      '',
      '— استاد هم متن‌ات را با همین فیدبک دید 🌟',
      '<i>برای متن بعدی دوباره /diario بفرست</i>',
    ].join('\n'),
    {}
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

  if (action === 'no') {
    await db.dailyText.update({ where: { id: dailyTextId }, data: { status: 'rejected' } })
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
    await db.dailyText.update({ where: { id: dailyTextId }, data: { status: 'feedbacked' } })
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
      sent = Boolean(r)
    }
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
    await sendTelegramHtml(u.chatId, 'نامت کامل نیست — دوباره بفرست 🙂', {})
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
  const entry = await db.waitlistEntry.create({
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
  void entry
  return true
}

// ————————— /menu — منوی استاد —————————

async function cmdMenu(u: TelegramUpdate): Promise<boolean> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return false
  await sendTelegramHtml(
    u.chatId,
    '🧑‍🏫 <b>منوی استاد</b> — کدام کار را انجام دهم؟',
    {
      keyboard: [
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
      ],
    }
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
    const dayStart = new Date(now)
    dayStart.setHours(0, 0, 0, 0)
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000)

    if (action === 'summary') {
      const sessions = await db.session.findMany({
        where: { date: { gte: dayStart, lt: dayEnd }, status: { in: ['held', 'makeup', 'canceled'] } },
        include: { student: { select: { name: true } } },
      })
      if (sessions.length === 0) {
        await sendTelegramHtml(u.chatId, 'امروز کلاسی ثبت نشده است 🌴', {})
        return
      }
      const lines = sessions.map((s) => `• ${escapeTelegramHtml(s.student.name)} — ${faDigits(s.durationMin)} دقیقه (${s.status === 'held' ? 'برگزار' : s.status === 'makeup' ? 'جبرانی' : 'لغو'}): ${escapeTelegramHtml(s.topics)}`)
      const job = await runAIJob({
        kind: 'summary',
        teacherId: null,
        prompt: `جلسات امروز: ${sessions.map((s) => `${s.student.name} (${s.durationMin} دقیقه): ${s.topics}`).join(' | ')}`,
        system: 'خلاصهٔ روزانهٔ کلاس زبان اسپانیایی برای استاد بنویس — فارسی، حداکثر ۸ خط، لحن مدیرانه و انگیزشی.',
      })
      await sendTelegramHtml(
        u.chatId,
        `📋 <b>امروز:</b>\n${lines.join('\n')}\n\n<b>خلاصه:</b>\n${job.output.slice(0, 2500)}`,
        { keyboard: MENU_BACK }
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
          flagged.push(`• ${s.name}${daysSince >= 14 ? ` — ${faDigits(daysSince)} روز از آخرین کلاس` : ''}${pendingTasks >= 2 ? ` — ${faDigits(pendingTasks)} تکلیف عقب‌افتاده` : ''}`)
        }
      }
      if (flagged.length === 0) {
        await sendTelegramHtml(u.chatId, '✅ همه‌چیز مرتب است — شاگردی نیازمند پیگیری فوری پیدا نشد.', {})
        return
      }
      await sendTelegramHtml(
        u.chatId,
        `⚠️ <b>شاگردهای نیازمند پیگیری:</b>\n${flagged.join('\n')}\n\nاز پنل، تب «دستیار AI ← تحلیل افت» برای هرکدام تحلیل عمیق هم می‌گیری.`,
        { keyboard: MENU_BACK }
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
        await sendTelegramHtml(u.chatId, 'هنوز جلسه‌ای ثبت نشده که پیشنهاد بدهم.', {})
        return
      }
      const job = await runAIJob({
        kind: 'next_lesson',
        prompt: `برای هر شاگرد، یک پیشنهاد کوتاه برای جلسهٔ بعد:\n${parts.join('\n')}`,
        system: 'فارسی، برای هر شاگرد یک خط پیشنهاد محتوای جلسهٔ بعد با توجه به آخرین درسش. مختصر و عملی.',
      })
      await sendTelegramHtml(u.chatId, `💡 <b>پیشنهاد جلسهٔ بعد:</b>\n${job.output.slice(0, 3000)}`, { keyboard: MENU_BACK })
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
      await sendTelegramHtml(u.chatId, job.output.slice(0, 2500), { keyboard: MENU_BACK })
      return
    }

    // ——— هضم هوشمند هفته: تصویر کل کلاس با AI ———
    if (action === 'digest') {
      await sendTelegramHtml(u.chatId, '📊 در حال جمع‌بندی هفتهٔ کلاس…', {})
      const students = await db.student.findMany({
        where: { archived: false },
        select: {
          id: true, name: true, level: true,
          sessions: { orderBy: { date: 'desc' }, take: 1, select: { date: true, topics: true } },
          tasks: { where: { status: 'pending' }, select: { id: true } },
        },
        take: 25,
      })
      const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
      const summary = students.length
        ? students.map((s) => {
            const last = s.sessions[0]
            const fresh = last && last.date >= weekAgo
            return `${s.name} (${s.level || '—'}): ${fresh ? `هفتهٔ خوب — «${last!.topics}»` : last ? `${faDigits(Math.floor((Date.now() - last.date.getTime()) / 86400_000))} روز بی‌کلاس` : 'بدون جلسه'}${s.tasks.length ? `، ${faDigits(s.tasks.length)} تکلیف باز` : ''}`
          }).join('\n')
        : 'هنوز شاگردی ثبت نشده'
      const job = await genTeacherDigest(summary)
      await sendTelegramHtml(u.chatId, `📊 <b>هضم هوشمند هفته:</b>\n\n${job.output.slice(0, 3500)}`, { keyboard: MENU_BACK })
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
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null }, silencioUntil: null },
    select: { id: true, name: true, telegramChatId: true, parentChatId: true, debtRemindedAt: true },
  })
  let sent = 0
  const WEEK = 7 * 24 * 3600_000
  for (const s of students) {
    if (s.debtRemindedAt && Date.now() - s.debtRemindedAt.getTime() < WEEK) continue
    const f = await studentFinance(s.id)
    if (!f || f.debt < threshold) continue
    const text = `💰 یادآوری دوستانه: ماندهٔ حساب شهریهٔ شما <b>${fmt(f.debt)} تومان</b> است.\nپرداخت که کردی از /pago یا پنل شخصی‌ات اعلام کن تا سریع تایید شود. سپاس! 🌻`
    let ok = false
    if (s.telegramChatId) {
      const r = await sendTelegramHtml(s.telegramChatId, text, {}).catch(() => null)
      ok = Boolean(r?.ok)
    }
    if (s.parentChatId) {
      await sendTelegramHtml(s.parentChatId, `💰 یادآوری شهریهٔ ${s.name}: ماندهٔ حساب <b>${fmt(f.debt)} تومان</b> است.`, {}).catch(() => {})
    }
    await db.student.update({ where: { id: s.id }, data: { debtRemindedAt: new Date() } })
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
    await db.package.update({ where: { id: p.id }, data: { alertedAt: new Date() } })
  }
  return sent
}

