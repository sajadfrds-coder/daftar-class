import { db } from '@/lib/db'
import { buildDailyGroundingFull, dailyTextFeedback, sanitizeStudentInput, isFeedbackApprovalEnabled } from '@/lib/ai'
import { getTelegram, sendTelegramHtml, escapeTelegramHtml, type TgKeyboardButton } from '@/lib/telegram'
import { logBotEvent } from '@/lib/bot-stats'
import { formatJalali, faDigits } from '@/lib/jalali'
import { getSetting, setSetting } from '@/lib/settings'
import { redactMessage } from '@/lib/ai-providers'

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

// ————————— محدودیت‌های متن روزانه — تعیین‌شده توسط استاد (نسخهٔ ۲۶) —————————

/**
 * سقف‌های «متن روزانه» که استاد از ربات و پنل تنظیم می‌کند:
 *   minLen    — حداقل طول متن (حرف)
 *   maxLen    — حداکثر طول متن (حرف) — بلندتر خودکار کوتاه می‌شود
 *   dailyCount— سهم هر شاگرد در روز (ضد-اسپم مصرف AI)
 *   scopeNote — محدوده/تمرکز دلخواه استاد که به پرامپت فیدبک AI تزریق می‌شود
 *               (مثلاً «این ماه فقط زمان حال؛ موضوع: تعطیلات»)
 */
export interface DiarioLimits {
  minLen: number
  maxLen: number
  /** نسخهٔ ۳۲ — حداکثر تعداد «کلمه» (۰ = بی‌سقف). کاراکتر و کلمه جداگانه سنجیده می‌شوند */
  maxWords: number
  /** نسخهٔ ۳۲ — حداقل تعداد کلمه (۰ = بی‌سقف) */
  minWords: number
  dailyCount: number
  scopeNote: string
}

export const DIARIO_LIMIT_DEFAULTS: DiarioLimits = {
  minLen: 10,
  maxLen: 4000,
  maxWords: 0,
  minWords: 0,
  dailyCount: 5,
  scopeNote: '',
}

/** شمارش کلمه — فاصله/خط جدید جداکننده است؛ اعداد و علائم جدول حساب نمی‌شوند */
export function countWords(text: string): number {
  const m = String(text || '').trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’\u0640-]*/gu)
  return m ? m.length : 0
}

/** خواندن محدودیت‌های جاری — هرچه تنظیم نشده، پیش‌فرض منطقی */
export async function getDiarioLimits(): Promise<DiarioLimits> {
  const raw = await getSetting<Partial<DiarioLimits>>('diarioLimits')
  if (!raw) return { ...DIARIO_LIMIT_DEFAULTS }
  return {
    minLen: Math.min(2000, Math.max(3, Math.round(Number(raw.minLen) || DIARIO_LIMIT_DEFAULTS.minLen))),
    maxLen: Math.min(8000, Math.max(50, Math.round(Number(raw.maxLen) || DIARIO_LIMIT_DEFAULTS.maxLen))),
    maxWords: Math.min(2000, Math.max(0, Math.round(Number(raw.maxWords) || 0))),
    minWords: Math.min(1000, Math.max(0, Math.round(Number(raw.minWords) || 0))),
    dailyCount: Math.min(20, Math.max(1, Math.round(Number(raw.dailyCount) || DIARIO_LIMIT_DEFAULTS.dailyCount))),
    scopeNote: String(raw.scopeNote || '').slice(0, 600),
  }
}

/** ذخیرهٔ بخشی از محدودیت‌ها — فقط فیلدهای داده‌شده عوض می‌شوند */
export async function setDiarioLimits(patch: Partial<DiarioLimits>): Promise<DiarioLimits> {
  const cur = await getDiarioLimits()
  const next: DiarioLimits = {
    minLen: patch.minLen !== undefined ? Math.min(2000, Math.max(3, Math.round(patch.minLen))) : cur.minLen,
    maxLen: patch.maxLen !== undefined ? Math.min(8000, Math.max(50, Math.round(patch.maxLen))) : cur.maxLen,
    maxWords: patch.maxWords !== undefined ? Math.min(2000, Math.max(0, Math.round(patch.maxWords))) : cur.maxWords,
    minWords: patch.minWords !== undefined ? Math.min(1000, Math.max(0, Math.round(patch.minWords))) : cur.minWords,
    dailyCount: patch.dailyCount !== undefined ? Math.min(20, Math.max(1, Math.round(patch.dailyCount))) : cur.dailyCount,
    scopeNote: patch.scopeNote !== undefined ? String(patch.scopeNote).slice(0, 600) : cur.scopeNote,
  }
  // سازگاری: حداقل نباید از حداکثر جلو بزند
  if (next.minLen > next.maxLen) next.minLen = Math.max(3, next.maxLen)
  await setSetting('diarioLimits', next)
  return next
}

/** ثبت متن روزانه + فیدبک AI + اعلان استاد — مسیر مشترک ربات و پنل */
export async function submitDailyText(opts: {
  studentId: string
  content: string
  source: 'telegram' | 'panel'
  notifyStudentChatId?: string | null
}): Promise<DailyTextResult> {
  const limits = await getDiarioLimits()
  const raw = opts.content.trim().slice(0, limits.maxLen)
  if (raw.length < limits.minLen) {
    return { ok: false, errorFa: `متن خیلی کوتاه است — حداقل ${faDigits(limits.minLen)} حرف لازم است؛ چند جملهٔ کامل اسپانیایی بنویس ✍️` }
  }
  // نسخهٔ ۳۲ — سقف/کف تعداد کلمه (به‌جای فقط کاراکتر):
  const words = countWords(raw)
  if (limits.maxWords > 0 && words > limits.maxWords) {
    return {
      ok: false,
      errorFa: `متن بلندتر از سقف کلمات است — ${faDigits(words)} کلمه فرستادی، سقف ${faDigits(limits.maxWords)} کلمه است. متن را کوتاه‌تر کن ✂️`,
    }
  }
  if (limits.minWords > 0 && words < limits.minWords) {
    return {
      ok: false,
      errorFa: `تعداد کلمات کم است — ${faDigits(words)} کلمه فرستادی، حداقل ${faDigits(limits.minWords)} کلمه لازم است ✍️`,
    }
  }

  const student = await db.student.findUnique({
    where: { id: opts.studentId },
    select: { id: true, name: true, level: true, teacherId: true, xp: true, telegramChatId: true },
  })
  if (!student) return { ok: false, errorFa: 'شاگرد پیدا نشد' }

  // ——— سهمیهٔ روزانهٔ هر شاگرد (به وقت تهران) — سقف را استاد تعیین می‌کند (نسخهٔ ۲۶) ———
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
  if (todayCount >= limits.dailyCount) {
    return { ok: false, errorFa: `امروز ${faDigits(limits.dailyCount)} متن فرستادی — سهم امروز پر شده؛ فردا دوباره بنویس 🙏` }
  }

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
    const clean = sanitizeStudentInput(raw, limits.maxLen)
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
    void sendTeacherDailyTextCard({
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
    // متن خطا قبل از رسیدن به شاگرد از هر کلید/توکنی پاک می‌شود — خطای سرویس‌ها هرگز کلید ندارد
    const msg = redactMessage(e instanceof Error ? e.message : String(e))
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
