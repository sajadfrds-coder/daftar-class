import { db } from '@/lib/db'
import { buildDailyGroundingFull, dailyTextFeedback, sanitizeStudentInput } from '@/lib/ai'
import { getTelegram, sendTelegramHtml, escapeTelegramHtml, type TgKeyboardButton } from '@/lib/telegram'
import { logBotEvent } from '@/lib/bot-stats'
import { formatJalali, faDigits } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  متن روزانهٔ شاگرد (diario) — نسخهٔ ۷
 * ————————————————————————————————————————————————
 *  مسیر مشترک ربات تلگرام و پنل شاگرد:
 *   ۱) متن شاگرد ذخیره می‌شود (DailyText)
 *   ۲) زمینهٔ کامل ساخته می‌شود: سطح + چیزهایی که یاد داده شده (جلسات)
 *      + جزوات استاد + تکالیف باز + روند متن‌های قبلی
 *   ۳) AI فیدبک مبتنی بر همین زمینه می‌دهد
 *   ۴) فیدبک برای شاگرد ارسال می‌شود و کارت کامل برای استاد می‌رود
 */

export interface DailyTextResult {
  ok: boolean
  id?: string
  score?: number
  feedback?: string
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

    await db.dailyText.update({
      where: { id: row.id },
      data: { aiFeedback: r.feedback.slice(0, 8000), aiScore: r.score, aiJobId: r.id, status: 'feedbacked' },
    })

    // XP: هر متن روزانهٔ +فیدبک‌شده ۵ امتیاز — عادت‌ساز است
    await db.student.update({ where: { id: student.id }, data: { xp: { increment: 5 } } }).catch(() => {})

    // ——— فیدبک برای خود شاگرد (اگر از پنل آمده و تلگرامش وصل است) ———
    const chatId = opts.notifyStudentChatId || student.telegramChatId
    if (opts.source === 'panel' && chatId) {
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

    // ——— کارت کامل برای استاد ———
    notifyTeacherDailyText({
      studentName: student.name,
      studentChatId: student.telegramChatId,
      level: student.level,
      content: raw,
      score: r.score,
      feedback: r.feedback,
      source: opts.source,
    }).catch(() => {})

    void logBotEvent({
      kind: 'info',
      chatId: student.telegramChatId,
      studentId: student.id,
      title: 'متن روزانه ثبت شد',
      detail: `منبع: ${opts.source} | نمره: ${r.score}/20`,
    }).catch(() => {})

    return { ok: true, id: row.id, score: r.score, feedback: r.feedback }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await db.dailyText.update({
      where: { id: row.id },
      data: { status: 'error', aiFeedback: null },
    }).catch(() => {})
    return { ok: false, errorFa: `فیدبک الان ممکن نشد (${msg.slice(0, 80)}) — متن ذخیره شد؛ استاد می‌تواند بعداً «فیدبک دوباره» بزند` }
  }
}

/** کارت متن روزانه برای استاد — متن + نمره + فیدبک AI + دکمهٔ پاسخ */
async function notifyTeacherDailyText(x: {
  studentName: string
  studentChatId: string | null
  level: string | null
  content: string
  score: number
  feedback: string
  source: string
}): Promise<void> {
  const t = await getTelegram()
  if (!t?.botToken || !t.teacherChatId) return

  const replyKeyboard: TgKeyboardButton[][] = x.studentChatId
    ? [[{ text: `💬 پاسخ به ${escapeTelegramHtml(x.studentName).slice(0, 20)}`, callbackData: `reply:${x.studentChatId}` }]]
    : []

  await sendTelegramHtml(
    t.teacherChatId,
    [
      `📝 <b>متن روزانهٔ ${escapeTelegramHtml(x.studentName)}</b>${x.level ? ` (${escapeTelegramHtml(x.level)})` : ''} — ${x.source === 'telegram' ? 'از ربات' : 'از پنل'}`,
      '',
      `<b>متن شاگرد:</b>`,
      escapeTelegramHtml(x.content.slice(0, 1200)),
      '',
      `🤖 <b>فیدبک AI — نمره ${faDigits(x.score)}/${faDigits(20)}:</b>`,
      escapeTelegramHtml(x.feedback.slice(0, 2500)),
    ].join('\n'),
    { keyboard: replyKeyboard },
  )
}
