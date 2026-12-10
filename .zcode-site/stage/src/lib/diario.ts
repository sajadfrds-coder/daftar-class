import { db } from '@/lib/db'
import { buildDailyGroundingFull, dailyTextFeedback, sanitizeStudentInput, isFeedbackApprovalEnabled } from '@/lib/ai'
import { getTelegram, sendTelegramHtml, escapeTelegramHtml, type TgKeyboardButton } from '@/lib/telegram'
import { logBotEvent } from '@/lib/bot-stats'
import { formatJalali, faDigits } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  متن روزانهٔ شاگرد (diario) — نسخهٔ ۷ + چرخهٔ تأیید نسخهٔ ۱۱
 * ————————————————————————————————————————————————
 *  مسیر مشترک ربات تلگرام و پنل شاگرد:
 *   ۱) متن شاگرد ذخیره می‌شود (DailyText)
 *   ۲) زمینهٔ کامل ساخته می‌شود: سطح + چیزهایی که یاد داده شده (جلسات)
 *      + جزوات استاد + تکالیف باز + روند متن‌های قبلی
 *   ۳) AI فیدبک مبتنی بر همین زمینه می‌دهد
 *   ۴) چرخهٔ تأیید (BPMN):
 *      • خاموش → فیدبک مستقیم برای شاگرد + کارت استاد
 *      • روشن  → فیدبک فقط برای استاد با دکمه‌های
 *        [✅ ارسال به شاگرد] [🔁 بازتولید] [❌ رد]؛
 *        شاگرد «در انتظار تایید استاد» را می‌بیند.
 */

export interface DailyTextResult {
  ok: boolean
  id?: string
  score?: number
  feedback?: string
  /** بینش AI برای استاد (نسخهٔ ۹) */
  teacherNote?: string | null
  /** چرخهٔ تأیید روشن است — فیدبک هنوز برای شاگرد نفرستاده نشده (نسخهٔ ۱۱) */
  pendingApproval?: boolean
  errorFa?: string
}

/** ثبت متن روزانه + فیدبک AI + اعلان استاد — مسیر مشترک ربات و پنل */
export async function submitDailyText(opts: {
  studentId: string
  content: string
  source: 'telegram' | 'panel'
  notifyStudentChatId?: string | null
}): Promise<DailyTextResult> {
  const raw = opts.content.trim().slice(0, 4000)
  if (raw.length < 3) return { ok: false, errorFa: 'متن خیلی کوتاه است' }

  const student = await db.student.findUnique({
    where: { id: opts.studentId },
    select: { id: true, name: true, level: true, teacherId: true, xp: true, telegramChatId: true },
  })
  if (!student) return { ok: false, errorFa: 'شاگرد پیدا نشد' }

  const row = await db.dailyText.create({
    data: {
      studentId: student.id,
      content: raw,
      source: opts.source,
      status: 'pending',
    },
  })

  try {
    const grounding = await buildDailyGroundingFull(student.id, null)
    const clean = sanitizeStudentInput(raw)
    const r = await dailyTextFeedback(
      { id: student.id, name: student.name, level: student.level, teacherId: student.teacherId },
      clean,
      grounding,
      { teacherId: student.teacherId },
    )

    // ——— چرخهٔ تأیید (BPMN — نسخهٔ ۱۱) ———
    const approval = await isFeedbackApprovalEnabled().catch(() => false)
    await db.dailyText.update({
      where: { id: row.id },
      data: { aiFeedback: r.feedback.slice(0, 8000), aiScore: r.score, aiJobId: r.id, aiTeacherNote: r.teacherNote, aiMeta: r.meta, status: approval ? 'pending_approval' : 'feedbacked' },
    })

    // XP: هر متن روزانهٔ فرستاده‌شده ۵ امتیاز — عادت‌ساز است (فیدبک تایید شد یا نشده)
    await db.student.update({ where: { id: student.id }, data: { xp: { increment: 5 } } }).catch(() => {})

    // ——— پیام شاگرد (اگر از پنل آمده و تلگرامش وصل است) ———
    const chatId = opts.notifyStudentChatId || student.telegramChatId
    if (opts.source === 'panel' && chatId) {
      if (approval) {
        void sendTelegramHtml(
          chatId,
          [
            `📝 <b>متن روزانه‌ات ثبت شد</b> (${formatJalali(new Date())})`,
            'استاد فیدبک را بررسی می‌کند و بعد از تاییدش همین‌جا برایت می‌آید 🌟',
          ].join('\n'),
        ).catch(() => {})
      } else {
        void sendTelegramHtml(
          chatId,
          [
            `📝 <b>فیدبک متن روزانه‌ات آماده شد</b> (${formatJalali(new Date())})`,
            `نمره: <b>${faDigits(r.score)}/${faDigits(20)}</b>`,
            '',
            'توضیح کامل در پروفایلِ تو ثبت شد.',
          ].join('\n'),
        ).catch(() => {})
      }
    }

    // ——— کارت کامل برای استاد (با دکمه‌های چرخهٔ تأیید در حالت approval) ———
    sendTeacherDailyTextCard({
      dailyTextId: row.id,
      studentName: student.name,
      studentChatId: student.telegramChatId,
      level: student.level,
      content: raw,
      score: r.score,
      feedback: r.feedback,
      teacherNote: r.teacherNote,
      source: opts.source,
      approval,
    }).catch(() => {})

    void logBotEvent({
      kind: 'info',
      chatId: student.telegramChatId,
      studentId: student.id,
      title: 'متن روزانه ثبت شد',
      detail: `منبع: ${opts.source} | نمره: ${r.score}/20${approval ? ' | در انتظار تایید استاد' : ''}`,
    }).catch(() => {})

    return { ok: true, id: row.id, score: r.score, feedback: r.feedback, teacherNote: r.teacherNote, pendingApproval: approval }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await db.dailyText.update({
      where: { id: row.id },
      data: { status: 'error', aiFeedback: null },
    }).catch(() => {})
    return { ok: false, errorFa: `فیدبک الان ممکن نشد (${msg.slice(0, 80)}) — متن ذخیره شد؛ استاد می‌تواند بعداً «فیدبک دوباره» بزند` }
  }
}

/**
 * کارت متن روزانه برای استاد — متن + نمره + فیدبک AI + یادداشت بینش + دکمه‌های پاسخ.
 * در حالت تأیید (BPMN — نسخهٔ ۱۱) دکمه‌های [✅ ارسال] [🔁 بازتولید] [❌ رد] هم اضافه می‌شود.
 */
export async function sendTeacherDailyTextCard(x: {
  dailyTextId?: string
  studentName: string
  studentChatId: string | null
  level: string | null
  content: string
  score: number
  feedback: string
  teacherNote?: string | null
  source: string
  approval?: boolean
}): Promise<void> {
  const t = await getTelegram()
  if (!t?.botToken || !t.teacherChatId) return

  const keyboard: TgKeyboardButton[][] = []
  if (x.approval && x.dailyTextId) {
    keyboard.push([
      { text: '✅ تایید و ارسال به شاگرد', callbackData: `dtok:${x.dailyTextId}` },
    ])
    keyboard.push([
      { text: '🔁 بازتولید', callbackData: `dtregen:${x.dailyTextId}` },
      { text: '❌ رد', callbackData: `dtno:${x.dailyTextId}` },
    ])
  }
  if (x.studentChatId) {
    keyboard.push([{ text: `💬 پاسخ به ${escapeTelegramHtml(x.studentName).slice(0, 20)}`, callbackData: `reply:${x.studentChatId}` }])
  }

  await sendTelegramHtml(
    t.teacherChatId,
    [
      `📝 <b>متن روزانهٔ ${escapeTelegramHtml(x.studentName)}</b>${x.level ? ` (${escapeTelegramHtml(x.level)})` : ''} — ${x.source === 'telegram' ? 'از ربات' : 'از پنل'}${x.approval ? '\n🟡 <b>در انتظار تایید تو</b> — فیدبک هنوز برای شاگرد نرفته' : ''}`,
      '',
      `<b>متن شاگرد:</b>`,
      escapeTelegramHtml(x.content.slice(0, 1200)),
      '',
      `🤖 <b>فیدبک AI — نمره ${faDigits(x.score)}/${faDigits(20)}:</b>`,
      escapeTelegramHtml(x.feedback.slice(0, 2500)),
      ...(x.teacherNote ? ['', `\u{1F4CC} <b>\u0628\u06cc\u0646\u0634 \u0628\u0631\u0627\u06cc \u062a\u0648 (\u0634\u0627\u06af\u0631\u062f \u0646\u0645\u06cc\u0628\u06cc\u0646\u062f):</b>${escapeTelegramHtml(x.teacherNote.slice(0, 500))}`] : []),
    ].join('\n'),
    { keyboard },
  )
}
