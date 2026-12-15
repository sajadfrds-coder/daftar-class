import { db } from '@/lib/db'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import {
  sendTelegramHtml,
  editTelegramMessage,
  deliverPanel,
  answerCallback,
  escapeTelegramHtml,
  getTelegram,
  getSeenChats,
  sendChatAction,
  invalidateNavKbCache,
} from '@/lib/telegram'
import { studentPerms, studentCan, STUDENT_PERM_DEFS, serializePerms, type PermMap } from '@/lib/permissions'
import { formatJalali, formatJalaliWithWeekday, faDigits } from '@/lib/jalali'
import { getPublicBaseUrl } from '@/lib/settings'
import { getProvidersHealth, probeProviders } from '@/lib/ai-providers'
import { getBotFeatures, saveBotFeatures, type BotFeatures } from './bot-stats'

/**
 * ————————————————————————————————————————————————
 *  منوی تو در تو — نسخهٔ ۱۴ (دسامبر ۲۰۲۶)
 * ————————————————————————————————————————————————
 *  هر دستور ربات دکمه دارد؛ هر صفحهٔ دکمه‌ای، دکمهٔ «بازگشت» به مرحلهٔ قبل
 *  و «خانه» دارد. ناوبری با callback های `mn:<page>` انجام می‌شود و هر وقت
 *  پیام قابل ویرایش باشد، صفحه به‌جای پیام تازه، همان‌جا ویرایش می‌شود.
 *
 *  درخت شاگرد (نسخهٔ ۲۶):                درخت استاد:
 *   home ─┬─ tasks                       thome ─┬─ treports
 *        ├─ clase                                ├─ tfinance
 *        ├─ study ─┬─ diario (تنها بخش AI)        ├─ tsettings ─┬─ sys (سلامت AI + سینک)
 *        │         ├─ tarjetas                   │             ├─ perms → perm:<id>
 *        │         ├─ examen                    │             └─ tdiario (سقف متن روزانه)
 *        │         └─ biblioteca                 ├─ tdrive / tdrivesetup / gguide
 *        ├─ finanzas                              └─ (اجرایی‌ها با callbackهای v5/v6)
 *        ├─ me
 *        ├─ settings ─┬─ silencio / drive
 *        │            └─ help
 *        └─ help
 *
 *  قاعدهٔ ناوبری (نسخهٔ ۲۶): هر صفحه فقط «یک دکمهٔ بازگشت» به والد خودش
 *  و «خانه» دارد؛ صفحه‌ها درجا ویرایش می‌شوند تا انبوه پیام ساخته نشود.
 *
 *  دسترسی‌ها: منوی شاگرد با permissions او فیلتر می‌شود؛ استاد می‌تواند از
 *  «تنظیمات ← دسترسی‌های شاگردها» تک‌تک بخش‌ها را برای هر شاگرد روشن/خاموش کند.
 *  هوش مصنوعیِ شاگردها فقط در «متن روزانه» فعال است و سقف‌هایش را استاد از
 *  «تنظیمات ← متن روزانه» تعیین می‌کند.
 */

// ————————— ابزار —————————

type Row = TgKeyboardButton[]
const B = (text: string, callbackData: string, url?: false): TgKeyboardButton => ({ text, callbackData })
const BLINK = (text: string, url: string): TgKeyboardButton => ({ text, url })
const chunk = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

/** ردیف ناوبری پایین هر صفحه — بازگشت به مرحلهٔ قبل + خانه */
export function navRows(backTo?: string, homeId = 'home'): Row[] {
  const back: TgKeyboardButton = backTo
    ? B('🔙 بازگشت', `mn:${backTo}`)
    : B('🏠 خانه', `mn:${homeId}`)
  const home: TgKeyboardButton = backTo ? B('🏠 خانه', `mn:${homeId}`) : B('🔄 تازه‌سازی', `mn:${homeId}`)
  return [[back, home]]
}

// ————————— نقشهٔ والدِ هر صفحه (فاز بازنویسی پنل‌ها) —————————

/**
 * منبع یگانهٔ ناوبری «بازگشت»: هر صفحه دقیقاً یک والد دارد؛ دکمهٔ 🔙 به او
 * برمی‌گردد و 🏠 به خانهٔ نقش. هیچ صفحه‌ای بدون والد/خانه نمی‌ماند و دیگر
 * «دکمه زیر دکمه»ای بی‌مقصد ساخته نمی‌شود.
 */
export const PAGE_PARENT: Record<string, string | undefined> = {
  // شاگرد
  home: undefined,
  tasks: 'home',
  clase: 'home',
  study: 'home',
  finanzas: 'home',
  me: 'home',
  settings: 'home',
  notifs: 'settings',
  drive: 'settings',
  driveconnect: 'drive',
  help: 'home',
  // استاد
  thome: undefined,
  treports: 'thome',
  tfinance: 'thome',
  tsettings: 'thome',
  tagenda: 'thome',
  tfeatures: 'tsettings',
  perms: 'tsettings',
  sys: 'tsettings',
  tdiario: 'tsettings',
  tnotifs: 'tsettings',
  tdrive: 'tsettings',
  tdrivesetup: 'tdrive',
  gguide: 'tdrive',
  egress: 'sys',
}

// ————————— شناسایی نقش —————————

interface RoleInfo {
  role: 'teacher' | 'student' | 'parent' | 'stranger'
  student?: { id: string; name: string; token: string; level: string | null; permissions: string | null; email: string | null; teacherId: string | null } | null
  kids?: { id: string; name: string }[]
}

async function roleOf(chatId: string): Promise<RoleInfo> {
  const t = await getTelegram()
  if (t?.teacherChatId && chatId === t.teacherChatId) return { role: 'teacher' }
  // نسخهٔ ۲۸: اگر گفتگوی استاد هنوز تنظیم نشده، دفترچهٔ گفتگوهای دیده‌شده را ببین —
  // چتی که از پنل «استاد» برچسب خورده، استاد شناخته می‌شود تا صفحه‌های استاد به
  // کارتِ غریبه/خانه برگشت نخورند (دکمه‌های بازگشت منوی استاد کار می‌کنند).
  if (!t?.teacherChatId) {
    try {
      const seen = (await getSeenChats()).find((c) => c.chatId === chatId && c.linked === 'استاد')
      if (seen) return { role: 'teacher' }
    } catch { /* دفترچه در دسترس نیست — رفتار عادی */ }
  }
  const s = await db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true, token: true, level: true, permissions: true, email: true, teacherId: true },
  })
  if (s) return { role: 'student', student: s }
  // فاز پنل‌ها: والد هم عضو کلاس است — قبلاً «غریبه» شمرده می‌شد و همهٔ پنل‌ها
  // برای‌ش «🔒 فقط برای شاگردها» می‌دادند؛ حالا خانه و تکالیفش را می‌بیند.
  const kids = await db.student.findMany({
    where: { parentChatId: chatId, archived: false },
    select: { id: true, name: true },
    take: 10,
  })
  if (kids.length > 0) return { role: 'parent', kids }
  return { role: 'stranger' }
}

// ————————— درخت منو —————————

/** منوی خانهٔ شاگرد — فیلترشده با دسترسی‌های او */
export function studentHomeKeyboard(perms: PermMap): Row[] {
  const items: TgKeyboardButton[] = []
  if (perms.tasks !== false) items.push(B('📚 تکالیف', 'mn:tasks'))
  if (perms.clase !== false) items.push(B('📅 کلاس‌ها', 'mn:clase'))
  if (perms.diario !== false || perms.tarjetas !== false || perms.examen !== false || perms.biblioteca !== false) {
    items.push(B('📖 مطالعه', 'mn:study'))
  }
  if (perms.finanzas !== false) items.push(B('💳 مالی', 'mn:finanzas'))
  if (perms.progreso !== false || perms.notas !== false) items.push(B('📊 من', 'mn:me'))
  items.push(B('⚙️ تنظیمات', 'mn:settings'))
  items.push(B('❓ راهنما', 'mn:help'))
  return chunk(items, 2)
}

/** منوی خانهٔ استاد */
export function teacherHomeKeyboard(): Row[] {
  const items: TgKeyboardButton[] = [
    B('📥 امروز', 'v6:today'),
    B('👥 شاگردها', 'v6:students'),
    B('🧑‍🏫 پنل', 'v6:menu'),
    B('📋 تکالیف باز', 'v6:tasks'),
    B('🗓 هفتهٔ پیش رو', 'mn:tagenda'),
    B('📊 گزارش‌ها', 'mn:treports'),
    B('💰 مالی', 'mn:tfinance'),
    B('⚙️ تنظیمات', 'mn:tsettings'),
    B('🤖 AI من', 'v6:ai'),
    B('❓ راهنما', 'mn:help'),
  ]
  return chunk(items, 2)
}

// ————————— صفحات شاگرد —————————

async function screenHome(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  if (info.role === 'teacher') {
    return { html: await teacherHomeHtml(), keyboard: teacherHomeKeyboard() }
  }
  // فاز پنل‌ها: خانهٔ والد — تکالیف و کلاس‌های فرزندان
  if (info.role === 'parent' && info.kids) {
    const names = info.kids.map((k) => escapeTelegramHtml(k.name)).join(' و ')
    let open = 0
    for (const kid of info.kids) {
      open += await db.task.count({ where: { studentId: kid.id, status: 'pending' } })
    }
    return {
      html: [
        `سلام والدِ <b>${names}</b> 👋`,
        '',
        `📚 تکلیف بازِ فرزندان: <b>${faDigits(open)}</b>`,
        '',
        'از دکمه‌های زیر گزارش‌شان را ببین 👇',
      ].join('\n'),
      keyboard: [
        [B('📚 تکالیف فرزندان', 'mn:tasks'), B('📅 کلاس‌ها', 'mn:clase')],
        [B('❓ راهنما', 'mn:help')],
      ],
    }
  }
  const s = info.student
  if (!s) {
    return {
      html: [
        '👋 به <b>دفتر کلاس</b> خوش آمدی!',
        'این ربات فقط برای شاگردهای کلاس فعال است.',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
        'آن را برای استاد بفرست تا فعال شوی.',
      ].join('\n'),
      keyboard: [[B('🪪 آیدی من', 'myid')], [B('❓ راهنما', 'mn:help')]],
    }
  }
  const perms = studentPerms(s)
  const open = await db.task.count({ where: { studentId: s.id, status: 'pending' } })
  const next = await db.session.findFirst({
    where: { studentId: s.id, date: { gte: new Date() }, status: 'held' },
    orderBy: { date: 'asc' },
  })
  const lines = [
    `سلام <b>${escapeTelegramHtml(s.name)}</b> 👋`,
    '',
    `📚 تکلیف باز: <b>${faDigits(open)}</b>`,
  ]
  if (next) lines.push(`📅 کلاس بعدی: <b>${formatJalali(next.date)}</b> (${faDigits(next.durationMin)} دقیقه)`)
  lines.push('', 'هر دکمه یک بخش کامل است — گم که شدی «خانه» را بزن 👇')
  return { html: lines.join('\n'), keyboard: studentHomeKeyboard(perms) }
}

async function screenTasks(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) {
    // فاز پنل‌ها: والد — تکالیف همهٔ فرزندان در یک کارت
    if (info.role === 'parent' && info.kids) {
      const blocks: string[] = []
      for (const kid of info.kids) {
        const tasks = await db.task.findMany({
          where: { studentId: kid.id, status: { in: ['pending', 'submitted'] } },
          orderBy: { dueDate: 'asc' },
          take: 6,
          select: { title: true, status: true, dueDate: true },
        })
        const body = tasks.length
          ? tasks.map((t) => `• ${escapeTelegramHtml(t.title.slice(0, 40))}${t.dueDate ? ` — تا ${formatJalali(t.dueDate)}` : ''}${t.status === 'submitted' ? ' (تحویل داده)' : ''}`).join('\n')
          : 'چیزی باز ندارد — عالی است! 🎉'
        blocks.push(`<b>📚 ${escapeTelegramHtml(kid.name)}</b>\n${body}`)
      }
      return { html: `📚 <b>تکالیف فرزندان</b>\n\n${blocks.join('\n\n')}`, keyboard: [ ...navRows('home') ] }
    }
    return strangerCard()
  }
  const tasks = await db.task.findMany({
    where: { studentId: s.id, status: 'pending' },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    take: 10,
    include: { items: true },
  })
  const lines = ['📚 <b>تکالیف باز تو</b>', '']
  if (tasks.length === 0) {
    lines.push('چیزی باز نداری — عالی است! 🎉')
  } else {
    for (const t of tasks) {
      const done = t.items.filter((i) => i.done).length
      lines.push(
        `• <b>${escapeTelegramHtml(t.title.slice(0, 48))}</b>${t.dueDate ? ` — تا ${formatJalali(t.dueDate)}` : ''}${t.items.length ? ` (${faDigits(done)}/${faDigits(t.items.length)})` : ''}`
      )
    }
    lines.push('', 'روی هر کدام بزن تا چک‌لیست و تایمر و تحویلش باز شود:')
  }
  const rows: Row[] = tasks.length
    ? chunk(tasks.map((t) => B(t.title.slice(0, 34), `tk:${t.id}`)), 1)
    : []
  rows.push([B('📦 تحویل تکلیف (فایل/متن)', 'entregar')])
  rows.push(...navRows('home'))
  return { html: lines.join('\n'), keyboard: rows }
}

async function screenClase(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) {
    // فاز پنل‌ها: والد — کلاس بعدیِ هر فرزند
    if (info.role === 'parent' && info.kids) {
      const blocks: string[] = []
      for (const kid of info.kids) {
        const next = await db.session.findFirst({
          where: { studentId: kid.id, date: { gte: new Date() }, status: { not: 'canceled' } },
          orderBy: { date: 'asc' },
        })
        blocks.push(
          next
            ? `<b>📅 ${escapeTelegramHtml(kid.name)}</b> — ${escapeTelegramHtml(formatJalaliWithWeekday(next.date))}`
            : `<b>📅 ${escapeTelegramHtml(kid.name)}</b> — کلاسی در راه نیست`
        )
      }
      return { html: `📅 <b>کلاس‌های فرزندان</b>\n\n${blocks.join('\n')}`, keyboard: [ ...navRows('home') ] }
    }
    return strangerCard()
  }
  const next = await db.session.findFirst({
    where: { studentId: s.id, date: { gte: new Date() }, status: 'held' },
    orderBy: { date: 'asc' },
    include: { student: true },
  })
  const held = await db.session.count({ where: { studentId: s.id, status: 'held' } })
  const lines = ['📅 <b>کلاس‌های تو</b>', '']
  if (next) {
    lines.push(
      `کلاس بعدی: <b>${formatJalali(next.date)} ساعت ${faDigits(String(new Date(next.date).getHours()).padStart(2, '0'))}:${faDigits(String(new Date(next.date).getMinutes()).padStart(2, '0'))}</b>`,
      `مدت: ${faDigits(next.durationMin)} دقیقه`,
      next.topics ? `موضوع: ${escapeTelegramHtml(next.topics.slice(0, 80))}` : '',
      next.confirmStatus === 'pending' ? '\n⏳ این وقت در انتظار تایید توست.' : ''
    )
  } else {
    lines.push('فعلاً کلاسی در راه نیست.')
  }
  lines.push('', `مجموع جلسات برگزارشده: <b>${faDigits(held)}</b>`)
  const rows: Row[] = [[B('🗓 تقویم کلاس‌ها', 'cal:0'), B('✅ حضور جلسات', 'asistencia')]]
  if (next?.confirmStatus === 'pending') rows.unshift([B('✅ جواب به درخواست تایید وقت', `scon:${next.id}`)])
  rows.push(...navRows('home'))
  return { html: lines.filter(Boolean).join('\n'), keyboard: rows }
}

async function screenStudy(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) return strangerCard()
  const perms = studentPerms(s)
  // ——— نسخهٔ ۲۶: هوش مصنوعیِ شاگرد فقط در «متن روزانه» فعال است ———
  // (مترجم، نقش‌آفرینی، تمرین شخصی و نکتهٔ فرهنگی حذف شدند)
  const items: TgKeyboardButton[] = []
  if (perms.diario !== false) items.push(B('📝 متن روزانه', 'v7diario'))
  if (perms.tarjetas !== false) items.push(B('🃏 لغات من', 'v5tj'))
  if (perms.examen !== false) items.push(B('🧪 آزمون‌ها', 'v5ex'))
  if (perms.biblioteca !== false) items.push(B('📚 کتابخانه', 'biblioteca'))
  const rows = chunk(items, 2)
  rows.push(...navRows('home'))
  return {
    html: ['📖 <b>مطالعه و تمرین</b>', '', 'هوش مصنوعی در «متن روزانه» در خدمت توست — می‌نویسی، نمره و فیدبک کامل می‌گیری. از هر بخش همیشه می‌توانی برگردی.'].join('\n'),
    keyboard: rows,
  }
}

async function screenFinanzas(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) return strangerCard()
  const { studentFinance } = await import('@/lib/finance')
  const fin = await studentFinance(s.id)
  const lines = [
    '💳 <b>مالی تو</b>',
    '',
    fin
      ? `جلسات قابل‌صورت‌حساب: <b>${faDigits(fin.billableCount)}</b> — مبلغ: <b>${faDigits(fin.charges)}</b> تومان`
        + `\nپرداختی: <b>${faDigits(fin.paid)}</b> تومان`
        + `\nبدهی: <b>${faDigits(Math.max(0, fin.debt))}</b> تومان`
      : 'هنوز صورت‌حسابی برای تو باز نشده است.',
  ]
  if (fin && fin.debt > 0) lines.push('', 'می‌توانی رسید پرداخت را همین‌جا بفرستی تا استاد تایید کند.')
  const rows: Row[] = [
    [B('💳 مالی کامل', 'v6fin'), B('📤 ثبت پرداخت', 'v5pago')],
  ]
  rows.push(...navRows('home'))
  return { html: lines.join('\n'), keyboard: rows }
}

async function screenMe(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) return strangerCard()
  const perms = studentPerms(s)
  const xp = await db.student.findUnique({ where: { id: s.id }, select: { xp: true, badges: true, level: true } })
  const items: TgKeyboardButton[] = []
  if (perms.progreso !== false) items.push(B('📊 پیشرفت من', 'progreso'), B('📈 نمودار من', 'grafica'), B('✅ حضور جلسات', 'asistencia'), B('🗓 تقویم', 'cal:0'))
  if (perms.notas !== false) items.push(B('🗒 یادداشت‌ها', 'notas'))
  items.push(B('🪪 آیدی من', 'myid'))
  const rows = chunk(items, 2)
  rows.push(...navRows('home'))
  return {
    html: [
      '📊 <b>پروندهٔ من</b>',
      '',
      `سطح: <b>${escapeTelegramHtml(s.level || '—')}</b>`,
      `امتیاز (XP): <b>${faDigits(xp?.xp || 0)}</b>`,
      xp?.badges ? `نشان‌ها: ${escapeTelegramHtml(xp.badges)}` : '',
      '',
      'پیشرفتت را از هر زاویه ببین:',
    ].filter(Boolean).join('\n'),
    keyboard: rows,
  }
}

async function screenSettings(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) return strangerCard()
  const base = (await getPublicBaseUrl()) || ''
  const rows: Row[] = [
    [B('🔕 حالت سکوت اعلان‌ها', 'silencio')],
    [B('🔔 اعلان‌های من', 'mn:notifs'), B('🎫 ثبت تیکت', 'tk:new')],
  ]
  if (base) rows.push([BLINK('🌐 پنل من در وبسایت', `${base}/?s=${s.token}`)])
  if (studentCan(s, 'drive')) rows.push([B('📁 گوگل درایو / جیمیل', 'mn:drive')])
  rows.push([B('🪪 آیدی من', 'myid'), B('❓ راهنما', 'mn:help')])
  rows.push(...navRows('home'))
  return {
    html: ['⚙️ <b>تنظیمات تو</b>', '', 'اعلان‌های هر فعالیت را جداگانه روشن/خاموش کن، تیکت ثبت کن، پنلت را باز کن یا جیمیلت را برای درایو ثبت کن.'].join('\n'),
    keyboard: rows,
  }
}

async function screenDrive(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) return strangerCard()
  const rows: Row[] = []
  const lines: string[] = []

  // ——— نسخهٔ ۱۵: اتصالِ گوگل درایوِ شخصی ———
  const {
    studentDriveAvailable: driveAvailable,
    studentDriveAuthUrl,
    getStudentDrive,
  } = await import('@/lib/student-drive')
  const available = await driveAvailable()
  const conn = await getStudentDrive(s.id)

  if (!available) {
    lines.push(
      '📁 <b>گوگل درایو</b>',
      '',
      'استاد هنوز اتصال گوگل را تنظیم نکرده است. 🙏',
      'به او بگو تا فعالش کند — بعد از ربات وصل می‌شوی.'
    )
  } else if (conn && conn.status === 'expired') {
    // ——— نسخهٔ ۲۴: توکن منقضی (مثلاً حالت Testing گوگل) — اتصال دوباره ———
    lines.push(
      '⏳ <b>اتصال گوگل درایوت منقضی شده</b>',
      '',
      `حساب: <code>${escapeTelegramHtml(conn.googleEmail)}</code>`,
      '',
      'گوگل اجازه‌اش را تازه کرده — یک‌بار دیگر دکمهٔ زیر را بزن و اجازه بده؛',
      'همه‌چیز مثل قبل ادامه پیدا می‌کند و پوشه‌های قبلی سر جای خودشان‌اند.'
    )
    const url = await studentDriveAuthUrl(s.token)
    if (url) rows.push([BLINK('🔄 اتصال دوبارهٔ گوگل درایو', url)])
  } else if (conn) {
    lines.push(
      '📁 <b>گوگل درایو — وصل است ✅</b>',
      '',
      `حساب متصل: <code>${escapeTelegramHtml(conn.googleEmail)}</code>`,
      `فایل‌های ذخیره‌شده: <b>${faDigits(conn.filesCount)}</b>`,
      '',
      `هر تحویل تکلیف، خودکار در پوشهٔ «<b>Spanish_Academy_Homework</b>» درایو خودت ذخیره می‌شود.`,
      conn.sharedWithTeacher
        ? 'پوشه فقط برای «خواندن» با استاد هم‌رسان است تا تکالیفت را بررسی کند.'
        : ''
    )
    rows.push([B('🔄 وصل‌کردن حساب دیگری', 'mn:driveconnect')])
    rows.push([B('❌ قطع اتصال', 'gdrive:disconnect')])
  } else {
    lines.push(
      '📁 <b>گوگل درایوِ خودت را وصل کن</b>',
      '',
      'یک‌بار وصل می‌شوی، از آن به بعد هر تکلیفی که تحویل بدهی خودکار در درایو خودت (با ساختار تاریخ) ذخیره می‌شود.',
      '',
      '• فقط اجازهٔ «فایل‌هایی که همین برنامه می‌سازد» گرفته می‌شود (drive.file) — نه چیز دیگری.',
      '• هر وقت بخواهی می‌توانی از همین‌جا قطع کنی.'
    )
    const url = await studentDriveAuthUrl(s.token)
    if (url) {
      rows.push([BLINK('🔗 وصل‌کردن گوگل درایو', url)])
    } else {
      lines.push('', 'لینک ساخته نشد — کمی بعد دوباره امتحان کن.')
    }
  }
  rows.push([B('🔙 بازگشت', 'mn:settings'), B('🏠 خانه', 'mn:home')])
  return { html: lines.filter(Boolean).join('\n'), keyboard: rows }
}

/** دکمهٔ «وصل‌کردن حساب دیگری» — همان صفحهٔ اتصال با پیام روشن‌تر */
async function screenDriveConnect(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) return strangerCard()
  const { studentDriveAuthUrl } = await import('@/lib/student-drive')
  const url = await studentDriveAuthUrl(s.token)
  const rows: Row[] = []
  if (url) rows.push([BLINK('🔗 بازکردن صفحهٔ اجازهٔ گوگل', url)])
  rows.push([B('🔙 بازگشت', 'mn:drive'), B('🏠 خانه', 'mn:home')])
  return {
    html: [
      '🔄 <b>اتصال/تعویض حساب گوگل</b>',
      '',
      'روی دکمهٔ زیر بزن، حساب گوگل دلخواه را انتخاب و اجازه بده.',
      'حساب قبلی (اگر بود) جایگزین می‌شود.',
    ].join('\n'),
    keyboard: rows,
  }
}

async function screenHelp(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  const rows: Row[] = []
  if (info.role === 'teacher') {
    return {
      html: [
        '❓ <b>راهنمای استاد</b>',
        '',
        '• <b>امروز</b> — تحویل‌ها و پیام‌های در انتظار',
        '• <b>هفتهٔ پیش رو</b> — برنامهٔ ۷ روز آیندهٔ همهٔ کلاس‌ها',
        '• <b>شاگردها</b> — پرونده، پیام، نکته، سطح، فعال/غیرفعال و حذف کامل',
        '• <b>پنل</b> — ثبت شاگرد/کلاس/تکلیف/پرداخت/نمره، پیام گروهی، لیست انتظار',
        '• <b>گزارش‌ها</b> — خلاصه، پیگیری و گزارش هوشمندِ AI از کل کلاس',
        '• <b>تنظیمات</b> — اعلان‌ها، قابلیت‌های ربات (روشن/خاموش)، وضعیت سیستم،',
        '   دسترسی‌های هر شاگرد، پیکربندی گوگل درایو و نسخهٔ پشتیبان',
        '• پیام آزادت همیشه به آخرین شاگردِ گفته‌شده می‌رسد (گفتگوی پیوسته).',
      ].join('\n'),
      keyboard: navRows('home', 'thome'),
    }
  }
  const s = info.student
  if (!s) {
    return {
      html: ['❓ <b>راهنما</b>', '', `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`, 'برای فعال‌سازی آن را برای استاد بفرست.'].join('\n'),
      keyboard: [[B('🪪 آیدی من', 'myid')], ...navRows('home')],
    }
  }
  const perms = studentPerms(s)
  const tips: string[] = []
  if (perms.tasks !== false) tips.push('• تکالیف: چک‌لیست، تایمر، درخواست تمدید و تحویل فایل/عکس/ویس — هر نوع محتوا')
  if (perms.clase !== false) tips.push('• کلاس‌ها: وقت بعدی، تقویم و تایید جابه‌جایی')
  if (perms.diario !== false) tips.push('• متن روزانه: بنویس، هوشمند فیدبک و نمره می‌دهد — سقف کلمه/حرف را استاد تعیین می‌کند')
  if (perms.tarjetas !== false) tips.push('• لغات: فلش‌کارت لایتنر روزانه')
  if (perms.finanzas !== false) tips.push('• مالی: بدهی و پرداخت با رسید')
  tips.push('• 🎫 تیکت: از تنظیمات ← «ثبت تیکت» با موضوع/فوریت/اهمیت درخواستت را ثبت کن')
  tips.push('• 🔔 اعلان‌ها: از تنظیمات ← «اعلان‌های من» برای هر فعالیت جداگانه روشن/خاموش کن')
  return {
    html: ['❓ <b>راهنمای کامل</b>', '', ...tips, '', 'همه‌چیز دکمه‌ای است — از «خانه» شروع کن.'].join('\n'),
    keyboard: navRows('home'),
  }
}

function strangerCard(): { html: string; keyboard: Row[] } {
  return {
    html: '🔒 این بخش فقط برای شاگردهای کلاس فعال است.',
    keyboard: [[B('🪪 آیدی من', 'myid')], ...navRows('home')],
  }
}

// ————————— صفحات استاد —————————

async function teacherHomeHtml(): Promise<string> {
  const students = await db.student.count({ where: { archived: false } })
  const pending = await db.task.count({ where: { status: 'pending' } })
  const todaySubs = await db.submission.count({ where: { submittedAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } })
  return [
    '🧑‍🏫 <b>خانهٔ استاد</b>',
    '',
    `👥 شاگرد فعال: <b>${faDigits(students)}</b>`,
    `📋 تکلیف باز: <b>${faDigits(pending)}</b>`,
    `📥 تحویل امروز: <b>${faDigits(todaySubs)}</b>`,
    '',
    'همهٔ مدیریت از همین‌جا دکمه‌ای است.',
  ].join('\n')
}

async function screenTeacherReports(): Promise<{ html: string; keyboard: Row[] }> {
  return {
    html: ['📊 <b>گزارش‌ها</b>', '', 'خلاصهٔ امروز، پیگیری‌ها، پیام گروهی، لیست انتظار و گزارش هوشمندِ AI از کل کلاس.'].join('\n'),
    keyboard: [
      [B('📊 خلاصهٔ امروز', 'v5m:summary'), B('⚠️ پیگیری‌ها', 'v5m:followup')],
      [B('🧠 گزارش هوشمند AI', 'mn:aireport')],
      [B('📣 پیام گروهی', 'v6:broadcast'), B('🚪 لیست انتظار', 'v6:waitlist')],
      ...navRows('thome', 'thome'),
    ],
  }
}

async function screenTeacherFinance(): Promise<{ html: string; keyboard: Row[] }> {
  const { financeOverview } = await import('@/lib/finance')
  const sum = await financeOverview(null).catch(() => null)
  const lines = ['💰 <b>مالی کلاس</b>', '']
  if (sum) {
    lines.push(
      `درآمد این ماه: <b>${faDigits(sum.monthIncome ?? 0)}</b> تومان`,
      `بدهی کل شاگردها: <b>${faDigits(sum.totalDebt ?? 0)}</b> تومان`
    )
  }
  lines.push('', 'گزارش کامل و هزینه‌ها در پنل وب.')
  return {
    html: lines.join('\n'),
    keyboard: [
      [B('💰 مالی کامل کلاس', 'v6:fin'), B('🔔 یادآور بدهی', 'v6:remind')],
      ...navRows('thome', 'thome'),
    ],
  }
}

async function screenTeacherSettings(): Promise<{ html: string; keyboard: Row[] }> {
  return {
    html: ['⚙️ <b>تنظیمات</b>', '', 'اعلان‌های ربات، ماتریس اعلان‌های خودت، قابلیت‌ها (روشن/خاموش)، وضعیت سیستم (سلامت AI و سینک)، دسترسی‌های تفصیلی هر شاگرد، سقف‌های متن روزانه، تیکت‌ها، اتصال‌های گوگل درایوِ بچه‌ها و نسخهٔ پشتیبان.'].join('\n'),
    keyboard: [
      [B('🔔 اعلان‌ها و ربات', 'v6:settings'), B('🎛 قابلیت‌ها', 'mn:tfeatures')],
      [B('🚨 ماتریس اعلان‌های من', 'mn:tnotifs')],
      [B('🎫 تیکت‌ها', 'tk:go:open'), B('🩺 وضعیت سیستم', 'mn:sys')],
      [B('🔐 دسترسی‌های شاگردها', 'mn:perms')],
      [B('📁 درایو شاگردها', 'mn:tdrive'), B('⚙️ پیکربندی گوگل', 'mn:tdrivesetup')],
      [B('📝 متن روزانه (سقف و محدوده)', 'mn:tdiario')],
      [B('💾 نسخهٔ پشتیبان الان', 'v6:backupnow')],
      ...navRows('thome', 'thome'),
    ],
  }
}

// ————————— فاز پنل‌ها: قابلیت‌های ربات — روشن/خاموش از خودِ ربات —————————

// ————————— نسخهٔ ۳۲: ماتریس اعلان‌های استاد — هر رویداد جداگانه —————————

/** صفحهٔ «🚨 ماتریس اعلان‌های من» برای استاد */
async function screenTeacherNotifs(): Promise<{ html: string; keyboard: Row[] }> {
  const { getTeacherNotifPrefs, TEACHER_NOTIF_DEFS } = await import('./notif-prefs')
  const prefs = await getTeacherNotifPrefs().catch(() => null)
  if (!prefs) {
    return {
      html: '🚨 <b>ماتریس اعلان‌های من</b>\n\nالان قابل خواندن نیست — دوباره تازه‌سازی کن.',
      keyboard: [[B('🔄 تازه‌سازی', 'mn:tnotifs')], ...navRows('tsettings', 'thome')],
    }
  }
  const rows: Row[] = TEACHER_NOTIF_DEFS.map((d) => [
    B(`${prefs[d.key] ? '✅' : '⚪'} ${d.label}`, `tn:${d.key}`),
  ])
  return {
    html: [
      '🚨 <b>ماتریس اعلان‌های من</b>',
      '',
      'برای هر رویداد جداگانه انتخاب کن اعلان بگیری یا نه:',
      '✅ = اعلان می‌آید · ⚪ = خاموش',
    ].join('\n'),
    keyboard: [...rows, ...navRows('tsettings', 'thome')],
  }
}

/** تعریف قابلیت‌ها — همان مورفی که پنل وب می‌نویسد (botFeatures) */
const FEATURE_DEFS: { key: keyof BotFeatures; label: string }[] = [
  { key: 'xpEnabled', label: '🏆 امتیاز و نشان (XP)' },
  { key: 'weeklyChart', label: '📈 نمودار هفتگی' },
  { key: 'playlist', label: '🎵 پلی‌لیست تمرین' },
  { key: 'resourceSuggest', label: '📚 پیشنهاد منبع' },
  { key: 'streakGuard', label: '🔥 محافظ زنجیره' },
  { key: 'parentInstant', label: '👨‍👩‍👧 گزارش فوری والد' },
  { key: 'birthday', label: '🎂 تبریک تولد' },
  { key: 'autoSessionSummary', label: '📋 خلاصهٔ خودکار جلسه' },
  { key: 'sessionSurvey', label: '⭐ نظرسنجی جلسه' },
  { key: 'pairNotify', label: '👥 اعلان تمرین جفتی' },
]

/** صفحهٔ «قابلیت‌ها» — هر قابلیت یک دکمهٔ روشن/خاموش؛ تغییر همان لحظه اعمال می‌شود */
async function screenTeacherFeatures(): Promise<{ html: string; keyboard: Row[] }> {
  const feats = await getBotFeatures().catch(() => null)
  if (!feats) {
    return {
      html: '🎛 <b>قابلیت‌های ربات</b>\n\nالان قابل خواندن نیست — دوباره تازه‌سازی کن.',
      keyboard: [[B('🔄 تازه‌سازی', 'mn:tfeatures')], ...navRows('tsettings', 'thome')],
    }
  }
  const rows = FEATURE_DEFS.map((d) => [B(`${feats[d.key] ? '✅' : '⚪'} ${d.label}`, `ft:${d.key}`)])
  return {
    html: [
      '🎛 <b>قابلیت‌های ربات</b>',
      '',
      'هر قابلیت همین‌جا روشن/خاموش می‌شود — تغییر همان لحظه در ربات و پنل اعمال می‌شود:',
    ].join('\n'),
    keyboard: [...rows, ...navRows('tsettings', 'thome')],
  }
}

/** تغییر یک قابلیت — ft:<key> (فقط استاد؛ گیت در processUpdate) */
export async function handleFeatureToggle(u: TelegramUpdate, key: string): Promise<void> {
  const def = FEATURE_DEFS.find((d) => d.key === key)
  if (!def) {
    void answerCallback(u, 'قابلیت ناشناخته')
    return
  }
  const cur = await getBotFeatures()
  const next = await saveBotFeatures({ [key]: !cur[key] } as Partial<BotFeatures>)
  void answerCallback(u, next[key] ? 'روشن شد ✅' : 'خاموش شد ⚪')
  const scr = await screenTeacherFeatures()
  await deliverPanel(u, scr.html, scr.keyboard)
}

/** وضعیت اتصال گوگل درایوِ شخصی شاگردها — برای استاد در ربات (نسخهٔ ۱۵) */
async function screenTeacherDrive(): Promise<{ html: string; keyboard: Row[] }> {
  const { studentDriveStatuses, studentDriveAvailable, getTeacherDriveEmail } = await import('@/lib/student-drive')
  const [available, teacherEmail, rows] = await Promise.all([
    studentDriveAvailable(),
    getTeacherDriveEmail(),
    studentDriveStatuses(),
  ])
  const connected = rows.filter((r) => r.connected)
  const expired = rows.filter((r) => r.status === 'expired')
  const lines = [
    '📁 <b>گوگل درایوِ شخصی شاگردها</b>',
    '',
    available
      ? `وضعیت: ${faDigits(connected.length)} نفر از ${faDigits(rows.length)} شاگرد وصل شده‌اند.`
      : '⚠️ اتصال گوگل هنوز پیکربندی نشده — از «⚙️ پیکربندی گوگل» همین بخش یا پنل وب انجامش بده.',
    teacherEmail
      ? `جیمیل هم‌رسانی تو: <code>${escapeTelegramHtml(teacherEmail)}</code>`
      : available
        ? '<i>هنوز جیمیل خودت را ثبت نکردی — پوشه‌ها با تو هم‌رسان نمی‌شوند. از «⚙️ پیکربندی گوگل» ثبتش کن.</i>'
        : '',
  ]
  if (expired.length) {
    lines.push('', `<b>⏳ اتصالشان منقضی شده (نیاز به وصل‌کردن دوباره):</b>`)
    for (const r of expired.slice(0, 20)) {
      lines.push(`• ${escapeTelegramHtml(r.name)} — ${escapeTelegramHtml(r.googleEmail || '')}`)
    }
  }
  if (connected.length) {
    lines.push('')
    for (const r of connected.slice(0, 20)) {
      lines.push(`✅ <b>${escapeTelegramHtml(r.name)}</b> — ${escapeTelegramHtml(r.googleEmail || '')} (${faDigits(r.filesCount)} فایل)`)
    }
  } else if (available) {
    lines.push('', 'هیچ شاگردی هنوز درایوش را وصل نکرده است. بگو از رباتِ خودشان: «تنظیمات ← گوگل درایو ← وصل‌کردن» را بزنند.')
  }
  const kb: Row[] = []
  if (expired.length) kb.push([B('📨 یادآور اتصال دوباره به منقضی‌شده‌ها', 'v6:driveRemind')])
  kb.push([B('🔄 تازه‌سازی', 'mn:tdrive')])
  kb.push([B('⚙️ پیکربندی گوگل', 'mn:tdrivesetup')])
  kb.push(...navRows('tsettings', 'thome'))
  return {
    html: lines.filter(Boolean).join('\n'),
    keyboard: kb,
  }
}

// ————————— پیکربندی گوگل درایو از خودِ ربات (نسخهٔ ۲۴) —————————

/**
 * صفحهٔ «⚙️ پیکربندی گوگل» برای استاد — همان کاری که پنل وب می‌کند،
 * این‌جا دکمه‌ای و بدون نیاز به پنل: ثبت کلیدها، جیمیل، تست و راهنما.
 */
async function screenTeacherDriveSetup(): Promise<{ html: string; keyboard: Row[] }> {
  const { getDrive } = await import('@/lib/settings')
  const { studentDriveStatuses } = await import('@/lib/student-drive')
  const drive = await getDrive()
  const base = (await getPublicBaseUrl()) || ''
  const redirectUri = `${base.replace(/\/$/, '')}/?drive_callback=1`
  const rows = await studentDriveStatuses().catch(() => [])
  const active = rows.filter((r) => r.connected).length
  const expired = rows.filter((r) => r.status === 'expired').length

  const hasId = Boolean(drive?.clientId)
  const hasSecret = Boolean(drive?.clientSecret)
  const teacherEmail = drive?.teacherEmail || ''
  const teacherConnected = Boolean(drive?.refreshToken)

  const lines = [
    '⚙️ <b>پیکربندی گوگل درایو</b>',
    '',
    `🔑 Client ID: ${hasId ? '✅ ثبت شده' : '❌ ثبت نشده'}`,
    `🔒 Client Secret: ${hasSecret ? '✅ ثبت شده' : '❌ ثبت نشده'}`,
    `📧 جیمیل هم‌رسانی تو: ${teacherEmail ? `✅ <code>${escapeTelegramHtml(teacherEmail)}</code>` : '— ثبت نشده'}`,
    `💾 درایو خودِ تو (بکاپ): ${teacherConnected ? '✅ وصل است' : '— وصل نیست (اختیاری)'}`,
    '',
    `👥 شاگردها: ${faDigits(active)} وصل${expired ? ` · <b>⏳ ${faDigits(expired)} منقضی</b>` : ''}`,
    '',
    '<b>آدرس بازگشت (Redirect URI)</b> — عیناً همین را در گوگل ثبت کن:',
    `<code>${escapeTelegramHtml(redirectUri)}</code>`,
    '',
    '<i>روی متنِ آبیٔ بالا بزنی، کپی می‌شود.</i>',
  ]

  const kb: Row[] = []
  if (!hasId || !hasSecret) kb.push([B('🧭 راهنمای گام‌به‌گام گوگل', 'mn:gguide')])
  kb.push([
    B(`${hasId ? '🔄 تعویض' : '🔑 ثبت'} Client ID`, 'v6:dcid'),
    B(`${hasSecret ? '🔄 تعویض' : '🔒 ثبت'} Client Secret`, 'v6:dcsec'),
  ])
  kb.push([B(teacherEmail ? '🔄 تعویض جیمیل هم‌رسانی' : '📧 ثبت جیمیل هم‌رسانی', 'v6:dmail')])
  kb.push([B('🧪 تست پیکربندی', 'v6:dtest'), B('🧭 راهنمای گوگل', 'mn:gguide')])
  if (hasId && hasSecret && base) {
    const { buildAuthUrl } = await import('@/lib/drive')
    const url = buildAuthUrl({ clientId: drive!.clientId, clientSecret: drive!.clientSecret }, base)
    kb.push([BLINK(teacherConnected ? '🔗 اتصال دوبارهٔ درایو خودم' : '🔗 اتصال درایو خودم (بکاپ)', url)])
  }
  if (hasId || hasSecret || teacherEmail) kb.push([B('🗑 پاک‌کردن پیکربندی', 'v6:ddel')])
  kb.push([B('👥 وضعیت شاگردها', 'mn:tdrive')])
  kb.push(...navRows('tdrive', 'thome'))
  return { html: lines.filter(Boolean).join('\n'), keyboard: kb }
}

/** راهنمای گام‌به‌گام ساخت Client ID/Secret گوگل — با لینک‌های مستقیم (نسخهٔ ۲۴) */
async function screenGoogleGuide(): Promise<{ html: string; keyboard: Row[] }> {
  const base = (await getPublicBaseUrl()) || ''
  const redirectUri = `${base.replace(/\/$/, '')}/?drive_callback=1`
  const lines = [
    '🧭 <b>راهنمای اتصال به گوگل — گام‌به‌گام</b>',
    '',
    '<b>۱) پروژهٔ گوگل بساز</b>',
    'به Google Cloud Console برو → «New Project» → نام: <code>Daftar Kelas</code> → Create.',
    '',
    '<b>۲) Drive API را فعال کن</b>',
    'در همان پروژه: «APIs &amp; Services ← Library» → جستجوی <b>Google Drive API</b> → Enable.',
    '',
    '<b>۳) صفحهٔ اجازه (OAuth consent) را بساز</b>',
    '• «OAuth consent screen» → User type: <b>External</b> → نام برنامه و ایمیل خودت.',
    '• <b>مهم:</b> اگر برنامه در حالت «Testing» بماند، اتصالِ شاگردها هر ۷ روز قطع می‌شود!',
    '  پس بعد از ساخت، روی «<b>PUBLISH APP</b>» بزن (حالت Production). هشدار «unverified» فقط اخطار است —',
    '  خودت و شاگردها با «Advanced ← Go to app» عبور می‌کنید و اتصال دیگر منقضی نمی‌شود.',
    '',
    '<b>۴) کلید OAuth بساز</b>',
    '«Credentials ← Create Credentials ← OAuth client ID» → نوع: <b>Web application</b>',
    'در «Authorized redirect URIs» عیناً این را بگذار (کپی:',
    `<code>${escapeTelegramHtml(redirectUri)}</code>`,
    '',
    '<b>۵) Client ID و Client Secret را از همین ربات ثبت کن</b>',
    'دکمهٔ «ثبت Client ID / Secret» زیر همین راهنما.',
    '',
    '<b>۶) جیمیل خودت را ثبت کن</b>',
    'تا پوشهٔ تکالیف هر شاگرد فقط «خواندنی» با تو هم‌رسان شود.',
    '',
    '<b>۷) شاگردها وصل می‌شوند</b>',
    'هر شاگرد از ربات خودش: تنظیمات ← 📁 گوگل درایو ← وصل‌کردن. همه‌چیز خودکار می‌شود.',
  ]
  const kb: Row[] = [
    [BLINK('🏗 Google Cloud Console', 'https://console.cloud.google.com/cloud-resource-manager')],
    [BLINK('🗄 فعال‌سازی Drive API', 'https://console.cloud.google.com/apis/library/drive.googleapis.com')],
    [BLINK('🔑 صفحهٔ OAuth consent', 'https://console.cloud.google.com/apis/credentials/consent')],
    [BLINK('🪪 ساخت OAuth Client ID', 'https://console.cloud.google.com/apis/credentials')],
    [B('⚙️ ثبت کلیدها در ربات', 'mn:tdrivesetup')],
    ...navRows('tdrivesetup', 'thome'),
  ]
  return { html: lines.join('\n'), keyboard: kb }
}

/** هفتهٔ پیش رو — برنامهٔ جلسات ۷ روز آیندهٔ همهٔ شاگردها (نسخهٔ ۲۴) */
async function screenTeacherAgenda(): Promise<{ html: string; keyboard: Row[] }> {
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  const to = new Date(from)
  to.setDate(to.getDate() + 7)
  const sessions = await db.session.findMany({
    where: { date: { gte: from, lt: to } },
    include: { student: { select: { name: true, archived: true } } },
    orderBy: { date: 'asc' },
    take: 30,
  })
  const lines = ['🗓 <b>هفتهٔ پیش رو</b>', '']
  if (sessions.length === 0) {
    lines.push('هنوز کلاسی برای هفتهٔ آینده ثبت نشده 🌴', '', 'از «پنل ← ثبت کلاس» وقت‌ها را بگذار.')
  } else {
    let lastDay = ''
    for (const s of sessions) {
      if (s.status === 'canceled') continue
      const day = formatJalali(s.date)
      if (day !== lastDay) {
        lines.push('', `<b>📍 ${escapeTelegramHtml(formatJalaliWithWeekday(s.date))}</b>`)
        lastDay = day
      }
      const cf = s.confirmStatus === 'confirmed' ? ' ✅' : s.confirmStatus === 'pending' ? ' ⏳' : ''
      const mk = s.status === 'makeup' ? ' (جبرانی)' : ''
      lines.push(
        `• ${String(s.date.getHours()).padStart(2, '0')}:${String(s.date.getMinutes()).padStart(2, '0')} — ${escapeTelegramHtml(s.student.name)}${s.student.archived ? ' (بایگانی)' : ''} · ${faDigits(s.durationMin)} دقیقه${cf}${mk}`
      )
    }
    const pendingCount = sessions.filter((s) => s.confirmStatus === 'pending').length
    if (pendingCount) lines.push('', `⏳ ${faDigits(pendingCount)} وقت هنوز منتظر تایید شاگرد است.`)
  }
  return {
    html: lines.join('\n'),
    keyboard: [
      [B('📥 امروز', 'v6:today'), B('🔄 تازه‌سازی', 'mn:tagenda')],
      ...navRows('thome', 'thome'),
    ],
  }
}

async function screenPerms(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const students = await db.student.findMany({
    where: { archived: false },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, permissions: true },
    take: 30,
  })
  const rows = chunk(students.map((s) => B(`⚙️ ${s.name.slice(0, 24)}`, `mn:perm:${s.id}`)), 2)
  rows.push(...navRows('tsettings', 'thome'))
  return {
    html: ['🔐 <b>دسترسی‌های تفصیلی شاگردها</b>', '', 'شاگرد را انتخاب کن تا ببینی چه بخش‌هایی برایش فعال است — با یک لمس روشن/خاموش می‌شود (هم ربات هم وبسایت).'].join('\n'),
    keyboard: rows,
  }
}

async function screenPermDetail(studentId: string): Promise<{ html: string; keyboard: Row[] }> {
  const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, permissions: true } })
  if (!s) return { html: 'این شاگرد پیدا نشد.', keyboard: navRows('perms', 'thome') }
  const perms = studentPerms(s)
  const rows: Row[] = []
  for (const def of STUDENT_PERM_DEFS) {
    const on = perms[def.key] !== false
    rows.push([B(`${on ? '✅' : '🛑'} ${def.label}`, `pt:${s.id}:${def.key}`)])
  }
  rows.push([B('✳️ همه روشن', `ptall:${s.id}:on`), B('⛔ همه خاموش', `ptall:${s.id}:off`)])
  rows.push(...navRows('perms', 'thome'))
  return {
    html: [
      `🔐 دسترسی‌های <b>${escapeTelegramHtml(s.name)}</b>`,
      '',
      '✅ فعال — 🛑 غیرفعال. با هر لمس وضعیت عوض می‌شود و بلافاصله در ربات و وبسایت اعمال می‌شود.',
    ].join('\n'),
    keyboard: rows,
  }
}

async function screenSys(): Promise<{ html: string; keyboard: Row[] }> {
  const health = await getProvidersHealth()
  const okOnes = health.filter((p) => p.configured && p.lastOkAt && !p.breakerOpen)
  const broken = health.filter((p) => p.configured && !p.lastOkAt)
  // سینک
  let syncLine = '—'
  try {
    const { syncStatusInfo } = await import('@/lib/sync')
    const st = await syncStatusInfo()
    // دور ۱: گارد NaN — مقدار فرّار/رشته‌ای نباید «NaN ثانیه پیش» بسازد
    const secs = Number.isFinite(st.lastPushAt) && st.lastPushAt ? Math.max(0, Math.round((Date.now() - (st.lastPushAt as number)) / 1000)) : null
    syncLine = st.lastPushAt && secs != null ? `${faDigits(secs)} ثانیه پیش` : 'هنوز'
  } catch { /* ماژول نیست */ }
  // دور ۱: کلید روزِ لوکال (قبلاً UTC بود و بین ۰۰–۰۳:۳۰ صبح آمار صفر نشان می‌داد)
  const { todayKey } = await import('@/lib/bot-stats')
  const usage = await db.botUsage.findUnique({ where: { day: todayKey() } })
  // درایو شاگردها (نسخهٔ ۱۵)
  const driveCount = await db.googleConnection.count({ where: { status: 'active' } }).catch(() => 0)
  // ——— نسخهٔ ۲۵: صف پیام‌های ناموفق + مسیر خروج سرور ———
  let outboxLine = 'خالی ✅'
  try {
    const { outboxStats } = await import('@/lib/bot-stats')
    const ob = await outboxStats()
    if (ob.pending > 0) outboxLine = `${faDigits(ob.pending)} پیام در انتظار (قدیمی‌ترین: ${faDigits(ob.oldestAgeMin)} دقیقه پیش)`
    if (ob.deadToday > 0) outboxLine += ` · ${faDigits(ob.deadToday)} مردهٔ امروز`
  } catch { /* بی‌اهمیت */ }
  let egressLine = '—'
  try {
    const { checkEgress } = await import('@/lib/ai-providers')
    const eg = await checkEgress()
    const g = eg.googleAi.regionBlocked ? '⛔ منطقهٔ محدود' : eg.googleAi.reachable ? '✅ آزاد' : '❌ بی‌پاسخ'
    const t = eg.telegram.reachable ? '✅' : '❌'
    egressLine = `${g} Google AI · ${t} تلگرام (${eg.country})`
  } catch { /* بی‌اهمیت */ }
  const lines = [
    '🩺 <b>وضعیت سیستم</b>',
    '',
    `<b>AI:</b> ${faDigits(okOnes.length)} سرویس آماده از ${faDigits(health.filter((p) => p.configured).length)} پیکربندی‌شده`,
    ...okOnes.slice(0, 5).map((p) => `  ✅ ${p.label} (${faDigits(p.lastLatencyMs ?? 0)}ms)`),
    ...(broken.length ? ['', '<b>نیاز به کلید تازه:</b>', ...broken.slice(0, 4).map((p) => `  🛑 ${p.label}: ${p.hint || escapeTelegramHtml(p.lastError?.slice(0, 40) || 'تست نشده')}`)] : []),
    '',
    `<b>سینک لحظه‌ای سایت↔ربات:</b> آخرین همگام‌سازی ${syncLine}`,
    `<b>درایو شخصی شاگردها:</b> ${faDigits(driveCount)} نفر وصل`,
    `<b>ربات امروز:</b> ${faDigits(usage?.sent ?? 0)} پیام موفق / ${faDigits(usage?.failed ?? 0)} ناموفق`,
    `<b>صف پیام‌های ناموفق:</b> ${outboxLine}`,
    `<b>مسیر خروج سرور:</b> ${egressLine}`,
  ]
  return {
    html: lines.join('\n'),
    keyboard: [
      [B('🧪 تست همهٔ سرویس‌های AI', 'mn:aiprobe')],
      [B('🌐 وضعیت شبکهٔ سرور', 'mn:egress')],
      [B('🔄 تازه‌سازی', 'mn:sys')],
      ...navRows('tsettings', 'thome'),
    ],
  }
}

/** وضعیت مسیر خروج سرور (نسخهٔ ۲۵ — لایهٔ Vertex: دور ۱۶) — چرا Gemini از این سرور جواب می‌دهد یا نمی‌دهد */
async function screenEgress(): Promise<{ html: string; keyboard: Row[] }> {
  let html: string
  try {
    const { checkEgress } = await import('@/lib/ai-providers')
    const eg = await checkEgress(true)
    const gai = eg.googleAi.regionBlocked
      ? '⛔ <b>منطقهٔ محدود</b> — آی‌پی سرور در فهرست ممنوعهٔ AI Studio است؛ کلید سالم هم مستقیم جواب نمی‌گیرد.'
      : eg.googleAi.reachable
        ? '✅ آزاد — کلید AIza… یا AQ.… کافی است.'
        : '❌ بی‌پاسخ'
    // مسیر دوم (دور ۱۶): Vertex express با همان کلید — برای میزبانیِ منطقه‌بسته
    const vtx = eg.vertexAI
    const vtxLine = !vtx || !vtx.checked
      ? '— بررسی نشده (کلید Gemini ثبت نشده)'
      : vtx.usable
        ? '✅ فعال — Gemini با همین کلید جواب می‌دهد'
        : vtx.needsBilling
          ? '🟡 API فعال شد — فقط صورت‌حساب پروژه (Billing) را در کنسول گوگل روشن کن؛ اعتبار ۳۰۰ دلاری رایگان هم کافی است'
          : vtx.needsEnable
            ? '🟡 آمادهٔ فعال‌سازی — «Vertex AI API» را در کنسول گوگلِ پروژهٔ کلید روشن کن؛ همان کلید کار می‌افتد'
            : `❌ جواب نداد (${vtx.status ?? '—'})`
    // زنجیرهٔ رایگان پشتیبان (دور ۱۸) — چند میزبانِ رایگان از این سرور در دسترس است
    const chainOkCount = eg.aiChain ? Object.values(eg.aiChain).filter((c) => c.reachable).length : 0
    const chainBadList = eg.aiChain ? Object.entries(eg.aiChain).filter(([, c]) => !c.reachable).map(([n]) => n) : []
    const chainTotalCount = eg.aiChain ? Object.keys(eg.aiChain).length : 0
    const chainLine = chainTotalCount
      ? `${chainOkCount}/${chainTotalCount} در دسترس${chainBadList.length ? ` — بی‌پاسخ: ${chainBadList.join('، ')}` : ''}`
      : '— بررسی نشده'
    const lines = [
      '🌐 <b>مسیر خروج سرور</b>',
      '',
      `آی‌پی خروجی: <code>${escapeTelegramHtml(eg.ipMasked)}</code> — ${escapeTelegramHtml(eg.country)} / ${escapeTelegramHtml(eg.city)}`,
      '',
      `<b>Google AI (Gemini):</b> ${gai}`,
      `<b>مسیر دوم (Vertex، همان کلید):</b> ${escapeTelegramHtml(vtxLine)}`,
      `<b>Google API (درایو/اثبات):</b> ${eg.googleApis.reachable ? '✅ قابل‌دسترس' : '❌ بی‌پاسخ'}`,
      `<b>api.telegram.org:</b> ${eg.telegram.reachable ? '✅ قابل‌دسترس' : '❌ بی‌پاسخ'}`,
      `<b>زنجیرهٔ رایگان AI (دور ۱۸):</b> ${escapeTelegramHtml(chainLine)}`,
      '',
      `ℹ️ ${escapeTelegramHtml(eg.note)}`,
    ]
    html = lines.join('\n')
  } catch (e) {
    html = `🌐 سنجش مسیر الان ممکن نشد (${escapeTelegramHtml(e instanceof Error ? e.message.slice(0, 60) : 'خطا')}) — دوباره تازه‌سازی کن.`
  }
  return {
    html,
    keyboard: [[B('🔄 سنجش دوباره', 'mn:egress')], ...navRows('sys', 'thome')],
  }
}

// ————————— تنظیمات متن روزانه از خودِ ربات (نسخهٔ ۲۶) —————————

/**
 * صفحهٔ «📝 متن روزانه» برای استاد — سقف‌ها و محدوده‌ای که هوش مصنوعیِ
 * شاگردها به آن پایبند است: طول متن، سهم روزانه و محدودهٔ ویژهٔ فیدبک.
 * هر چه این‌جا تعیین شود، همان لحظه در ربات و پنل اعمال می‌شود.
 */
async function screenTeacherDiario(): Promise<{ html: string; keyboard: Row[] }> {
  const { getDiarioLimits } = await import('@/lib/diario')
  const lim = await getDiarioLimits().catch(() => null)
  const kb: Row[] = [
    [B('📏 حداقل طول متن', 'v6:dl:min'), B('📐 حداکثر طول متن', 'v6:dl:max')],
    [B('✂️ حداکثر تعداد کلمه', 'v6:dl:maxw'), B('✍️ حداقل تعداد کلمه', 'v6:dl:minw')],
    [B('🔢 سهم روزانهٔ هر شاگرد', 'v6:dl:count'), B('🎯 محدودهٔ ویژهٔ فیدبک', 'v6:dl:scope')],
    ...navRows('tsettings', 'thome'),
  ]
  if (!lim) {
    return {
      html: '📝 <b>تنظیمات متن روزانه</b>\n\nالان قابل خواندن نیست — دوباره تازه‌سازی کن.',
      keyboard: [[B('🔄 تازه‌سازی', 'mn:tdiario')], ...navRows('tsettings', 'thome')],
    }
  }
  const lines = [
    '📝 <b>متن روزانه — سقف‌هایی که خودت تعیین می‌کنی</b>',
    '',
    `📏 حداقل طول متن: <b>${faDigits(lim.minLen)}</b> حرف`,
    `📐 حداکثر طول متن: <b>${faDigits(lim.maxLen)}</b> حرف`,
    `✂️ حداکثر تعداد کلمه: <b>${faDigits(lim.maxWords)}</b> ${lim.maxWords > 0 ? '' : '(بی‌سقف)'}`,
    `✍️ حداقل تعداد کلمه: <b>${faDigits(lim.minWords)}</b> ${lim.minWords > 0 ? '' : '(بی‌سقف)'}`,
    `🔢 سهم روزانهٔ هر شاگرد: <b>${faDigits(lim.dailyCount)}</b> متن`,
    `🎯 محدودهٔ ویژهٔ فیدبک: ${lim.scopeNote ? `«<b>${escapeTelegramHtml(lim.scopeNote.slice(0, 200))}</b>»` : '<i>ثبت نشده — AI فقط از فهرست آموخته‌شده‌ها پیروی می‌کند</i>'}`,
    '',
    'هوش مصنوعیِ شاگردها فقط همین‌جا فعال است: با هر متن روزانه، فیدبک با همین قواعد ساخته می‌شود.',
    '<i>هر تغییر همان لحظه برای همهٔ شاگردها (ربات + پنل) اعمال می‌شود.</i>',
  ]
  return { html: lines.join('\n'), keyboard: kb }
}

// ————————— روتر —————————

/** همهٔ صفحه‌های معتبر mn: — برای روتر و تستِ صحت ناوبری */
export const PAGES = new Set([
  'home', 'tasks', 'clase', 'study', 'finanzas', 'me', 'settings', 'drive', 'driveconnect', 'help', 'notifs',
  'thome', 'treports', 'tfinance', 'tsettings', 'perms', 'sys', 'tdrive', 'tdrivesetup', 'gguide', 'tagenda',
  'tdiario', 'egress', 'tfeatures', 'tnotifs',
])

/**
 * پردازش callback های منو — mn:<page> (و mn:perm:<id>).
 * اگر از دکمهٔ پیامِ موجود آمده باشد، همان پیام ویرایش می‌شود (ناوبری تو در تو).
 */
export async function handleMenuCallback(u: TelegramUpdate, page: string, arg?: string): Promise<boolean> {
  void answerCallback(u)
  const info = await roleOf(u.chatId)
  // دور ۱ — دکمهٔ «تست همهٔ AIها»: قبلاً mn:aiprobe به رجکس mn: می‌افتاد و در PAGES
  // نبود → «صفحه پیدا نشد» می‌داد و تست AI هرگز اجرا نمی‌شد (به‌همین دلیل AI «خراب» به نظر می‌رسید)
  if (page === 'aiprobe') {
    if (info.role !== 'teacher') {
      void answerCallback(u, '🔒 فقط استاد')
      return true
    }
    await handleAiProbe(u)
    return true
  }
  // صفحات استاد فقط برای استاد
  if (
    ['thome', 'treports', 'tfinance', 'tsettings', 'perms', 'perm', 'sys', 'tdrive', 'tdrivesetup', 'gguide', 'tagenda', 'aireport', 'egress', 'tdiario', 'tfeatures', 'tnotifs'].includes(page)
    && info.role !== 'teacher'
  ) {
    // نسخهٔ ۲۸: برگشت به خانه در همان پیام ویرایش می‌شود — پیام تازه ساخته نمی‌شود
    // (شاخهٔ تکراریِ قبلی حذف شد؛ خانه برای هر نقش درست رندر می‌شود)
    const home = await renderScreen(u, 'home')
    await deliverScreen(u, home.html, home.keyboard)
    return true
  }
  if (page === 'home' && info.role === 'teacher') page = 'thome'
  if (page === 'perm' && arg) {
    const scr = await screenPermDetail(arg)
    await deliverScreen(u, scr.html, scr.keyboard)
    return true
  }
  // گزارش هوشمند AI — طولانی است؛ پیام تازه می‌فرستد (نسخهٔ ۲۴)
  if (page === 'aireport') {
    await handleAiReport(u)
    return true
  }
  if (!PAGES.has(page)) {
    await deliverScreen(u, 'این صفحه پیدا نشد 🙏', navRows('home', info.role === 'teacher' ? 'thome' : 'home'))
    return true
  }
  // استاد صفحات شاگردی را هم می‌بیند (پیش‌نمایش)
  const scr = await renderScreen(u, page)
  await deliverScreen(u, scr.html, scr.keyboard)
  return true
}

async function renderScreen(u: TelegramUpdate, page: string): Promise<{ html: string; keyboard: Row[] }> {
  switch (page) {
    case 'home': return screenHome(u)
    case 'tasks': return screenTasks(u)
    case 'clase': return screenClase(u)
    case 'study': return screenStudy(u)
    case 'finanzas': return screenFinanzas(u)
    case 'me': return screenMe(u)
    case 'settings': return screenSettings(u)
    case 'notifs': {
      // نسخهٔ ۳۲ — ماتریس اعلان‌های شخصی شاگرد (محتواش در ماژول تیکت/اعلان است)
      const { studentNotifsScreen } = await import('./telegram-tickets')
      return studentNotifsScreen(u)
    }
    case 'drive': return screenDrive(u)
    case 'driveconnect': return screenDriveConnect(u)
    case 'help': return screenHelp(u)
    case 'thome': return { html: await teacherHomeHtml(), keyboard: teacherHomeKeyboard() }
    case 'treports': return screenTeacherReports()
    case 'tfinance': return screenTeacherFinance()
    case 'tsettings': return screenTeacherSettings()
    case 'tfeatures': return screenTeacherFeatures()
    case 'tdrive': return screenTeacherDrive()
    case 'tdrivesetup': return screenTeacherDriveSetup()
    case 'gguide': return screenGoogleGuide()
    case 'tagenda': return screenTeacherAgenda()
    case 'perms': return screenPerms(u)
    case 'sys': return screenSys()
    case 'egress': return screenEgress()
    case 'tdiario': return screenTeacherDiario()
    case 'tnotifs': return screenTeacherNotifs()
    default: return screenHome(u)
  }
}

/** تحویل صفحه — فاز پنل‌ها: همیشه از deliverPanel می‌گذرد (ویرایش درجا + حذف در شکست) */
async function deliverScreen(u: TelegramUpdate, html: string, keyboard: Row[]): Promise<void> {
  await deliverPanel(u, html, keyboard)
}

/** رندر منو به‌صورت پیام تازه (مثلاً برای /menu و menu:main) */
export async function renderMenu(u: TelegramUpdate, page = 'home', opts?: { send?: boolean }): Promise<void> {
  const info = await roleOf(u.chatId)
  const target = page === 'home' && info.role === 'teacher' ? 'thome' : page
  const scr = await renderScreen(u, target)
  await sendTelegramHtml(u.chatId, scr.html, { keyboard: scr.keyboard })
}

/**
 * تغییر یک دسترسی شاگرد از ربات — pt:<studentId>:<key>
 * صفحهٔ همان شاگرد بلافاصله تازه می‌شود (ویرایش درجا).
 */
export async function handlePermToggle(u: TelegramUpdate, studentId: string, key: string): Promise<void> {
  void answerCallback(u, 'تغییر کرد')
  const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, permissions: true } })
  if (!s) {
    await deliverScreen(u, 'این شاگرد پیدا نشد.', navRows('perms', 'thome'))
    return
  }
  const perms = studentPerms(s)
  perms[key] = perms[key] === false
  await db.student.update({ where: { id: s.id }, data: { permissions: serializePerms(perms) } })
  invalidateNavKbCache()
  const scr = await screenPermDetail(s.id)
  if (u.isCallback && u.messageId) {
    const ok = await editTelegramMessage(u.chatId, u.messageId, scr.html, { keyboard: scr.keyboard })
    if (ok) return
  }
  await sendTelegramHtml(u.chatId, scr.html, { keyboard: scr.keyboard })
}

/** روشن/خاموش‌کردن همهٔ دسترسی‌های یک شاگرد — ptall:<id>:on|off */
export async function handlePermAll(u: TelegramUpdate, studentId: string, on: boolean): Promise<void> {
  void answerCallback(u, on ? 'همه روشن شد' : 'همه خاموش شد')
  const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, permissions: true } })
  if (!s) return
  const perms = studentPerms(s)
  for (const def of STUDENT_PERM_DEFS) perms[def.key] = on
  await db.student.update({ where: { id: s.id }, data: { permissions: serializePerms(perms) } })
  invalidateNavKbCache()
  const scr = await screenPermDetail(studentId)
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, scr.html, { keyboard: scr.keyboard })) return
  }
  await sendTelegramHtml(u.chatId, scr.html, { keyboard: scr.keyboard })
}

/** گیت دسترسی شاگرد برای دستورها و callbackها — پیام منصفانه + دکمهٔ بازگشت
 *  دور ۱: در callbackها فقط توست می‌دهد (پیام تازه نمی‌سازد)؛ پیام کامل فقط برای دستورهای متنی */
export async function denyIfCant(
  u: TelegramUpdate,
  student: { id: string; permissions?: string | null },
  key: string
): Promise<boolean> {
  if (studentCan(student, key)) return false
  if (u.isCallback) {
    // دور ۱: توست به‌جای پیام تازه — گفتگو شلوغ نمی‌شود
    void answerCallback(u, '🔒 این بخش برای تو فعال نیست — استاد می‌تواند از «تنظیمات ← دسترسی‌های شاگردها» بازش کند')
    return true
  }
  await sendTelegramHtml(
    u.chatId,
    ['🔒 این بخش برای تو فعال نیست.', 'استاد می‌تواند از «تنظیمات ← دسترسی‌های شاگردها» آن را برایت باز کند.'].join('\n'),
    { keyboard: navRows('home') }
  )
  return true
}

/** قطع اتصال گوگل درایو از خودِ ربات — حقِ بازگشت شاگرد (نسخهٔ ۱۵) */
export async function handleDriveDisconnect(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'قطع شد')
  const info = await roleOf(u.chatId)
  const s = info.student
  if (!s) {
    await deliverScreen(u, '🔒 این بخش فقط برای شاگردهای کلاس فعال است.', navRows('home'))
    return
  }
  const { disconnectStudentDrive } = await import('@/lib/student-drive')
  const ok = await disconnectStudentDrive(s.id)
  const html = ok
    ? [
        '✅ اتصال گوگل درایو قطع شد.',
        '',
        'از این به بعد تکالیفت فقط داخل ربات/پنل ذخیره می‌شود (دیگر به درایوت نمی‌رود).',
        '<i>برای لغو کامل دسترسی، از myaccount.google.com هم «اجازه‌های برنامه» را بردار.</i>',
      ].join('\n')
    : 'اتصالی برای قطع‌کردن پیدا نشد.'
  const rows: Row[] = [[B('🔄 وصل‌کردن دوباره', 'mn:drive')]]
  rows.push(...navRows('settings'))
  await deliverScreen(u, html, rows)
}

/** تست همهٔ AI‌ها از ربات — نتایج در صفحهٔ وضعیت */
export async function handleAiProbe(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'در حال تست همهٔ سرویس‌ها…')
  await sendChatAction(u.chatId, 'typing')
  try {
    await probeProviders()
  } catch { /* نتیجه در سلامت ثبت می‌شود */ }
  const scr = await screenSys()
  if (u.isCallback && u.messageId) {
    if (await editTelegramMessage(u.chatId, u.messageId, scr.html, { keyboard: scr.keyboard })) return
  }
  await sendTelegramHtml(u.chatId, scr.html, { keyboard: scr.keyboard })
}

// ————————— گزارش هوشمند کلاس با AI (نسخهٔ ۲۴) —————————

/**
 * تحلیل استراتژیک کل کلاس با هوش مصنوعی:
 * وضعیت داده‌های واقعی (تکالیف، تحویل‌ها، حضور، مالی، درایو، مطالعه)
 * جمع می‌شود و از دستیارِ استاد یک گزارشِ ۵-۸ خطی با توصیهٔ عملی می‌گیرد.
 */
export async function handleAiReport(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'در حال تهیهٔ گزارش… چند لحظه')
  await sendChatAction(u.chatId, 'typing')

  const now = new Date()
  const weekAgo = new Date(now.getTime() - 7 * 24 * 3600_000)
  const in48h = new Date(now.getTime() + 48 * 3600_000)

  const [
    activeStudents, pendingTasks, dueSoon, subs7, sessionsHeld7, sessionsNext7,
    debt, topXp, driveStats, daily7, vocabCount, examAttempts7,
  ] = await Promise.all([
    db.student.count({ where: { archived: false } }),
    db.task.count({ where: { status: 'pending' } }),
    db.task.count({ where: { status: 'pending', dueDate: { gte: now, lte: in48h } } }),
    db.submission.count({ where: { submittedAt: { gte: weekAgo } } }),
    db.session.count({ where: { status: 'held', date: { gte: weekAgo } } }),
    db.session.count({ where: { date: { gte: now }, status: { not: 'canceled' } } }),
    import('@/lib/finance').then((m) => m.financeOverview(null)).catch(() => null),
    db.student.findMany({ where: { archived: false }, orderBy: { xp: 'desc' }, take: 5, select: { name: true, xp: true } }),
    db.googleConnection.groupBy({ by: ['status'], _count: { status: true } }).catch(() => []),
    db.dailyText.count({ where: { at: { gte: weekAgo } } }),
    db.vocabCard.count(),
    db.examAttempt.count({ where: { startedAt: { gte: weekAgo } } }),
  ])

  const stats = [
    `شاگردهای فعال: ${activeStudents}`,
    `تکالیف باز: ${pendingTasks} (از این تعداد ${dueSoon} تا ۴۸ ساعت آینده مهلت دارند)`,
    `تحویل‌های ۷ روز اخیر: ${subs7}`,
    `جلسات برگزارشدهٔ ۷ روز اخیر: ${sessionsHeld7} · جلسات پیش‌رو: ${sessionsNext7}`,
    debt ? `بدهی کل شاگردها: ${debt.totalDebt ?? 0} تومان · درآمد این ماه: ${debt.monthIncome ?? 0} تومان` : 'مالی: بدون داده',
    `فعال‌ترین‌ها (XP): ${topXp.map((s) => `${s.name}=${s.xp}`).join('، ') || '—'}`,
    `گوگل درایو: ${driveStats.map((g) => `${g.status}=${g._count.status}`).join('، ') || 'هیچ شاگردی وصل نیست'}`,
    `متن روزانهٔ ۷ روز اخیر: ${daily7} · کارت‌های لغات: ${vocabCount} · آزمون‌های ۷ روز اخیر: ${examAttempts7}`,
  ].join('\n')

  let reply: string
  try {
    const { teacherChat } = await import('@/lib/ai')
    const name = (await import('@/lib/settings').then((m) => m.getTeacherName())) || 'استاد'
    reply = await teacherChat(
      { id: 'teacher', name },
      [
        {
          role: 'user',
          content: [
            'این داده‌های واقعی کلاس اسپانیایی من (سطح‌بندی CEFR، تکالیف، مالی، درایو) است:',
            stats,
            '',
            'به‌عنوان مشاور آموزشی، یک گزارش استراتژیک کوتاه فارسی بده (۵ تا ۸ سطر، بدون جدول):',
            '۱) وضعیت کلی کلاس در یک جمله.',
            '۲) مهم‌ترین ریسک‌ها یا افت‌ها (تکلیف معوق، بدهی، افت حضور/مطالعه) — فقط مواردی که از داده پیداست.',
            '۳) دو توصیهٔ عملیِ مشخص برای همین هفته.',
            'لحن: گرم و حرفه‌ای. ستاره و مارک‌داون ننویس.',
          ].join('\n'),
        },
      ],
      { saveMemory: false }
    )
    // دور ۱: خروجی خام AI با parse_mode=HTML فرستاده می‌شد — یک «<» در جواب مدل کل ارسال را
    // با «can't parse entities» می‌شکست و پیام بی‌صدا گم می‌شد (حتی به outbox هم نمی‌رفت).
    reply = escapeTelegramHtml(reply)
  } catch {
    reply = `🧠 <b>خلاصهٔ دادهٔ کلاس</b>\n\n${escapeTelegramHtml(stats)}`
  }

  const kb: Row[] = [
    [B('🔄 گزارش دوباره', 'mn:aireport')],
    ...navRows('treports', 'thome'),
  ]
  // برش امن روی مرز خط — برش وسط تگ ممکن بود (دیگر تگ عمدی فقط در fallback هست)
  let text = reply
  if (text.length > 3800) {
    text = text.slice(0, 3800)
    const nl = text.lastIndexOf('\n')
    if (nl > 3000) text = text.slice(0, nl) + '\n…'
  }
  await sendTelegramHtml(u.chatId, text, { keyboard: kb })
}
