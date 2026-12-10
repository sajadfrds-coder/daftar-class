import { db } from '@/lib/db'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import {
  sendTelegramHtml,
  editTelegramMessage,
  answerCallback,
  escapeTelegramHtml,
  getTelegram,
  sendChatAction,
  invalidateNavKbCache,
} from '@/lib/telegram'
import { studentPerms, studentCan, STUDENT_PERM_DEFS, serializePerms, type PermMap } from '@/lib/permissions'
import { formatJalali, faDigits } from '@/lib/jalali'
import { getPublicBaseUrl } from '@/lib/settings'
import { getProvidersHealth, probeProviders } from '@/lib/ai-providers'

/**
 * ————————————————————————————————————————————————
 *  منوی تو در تو — نسخهٔ ۱۴ (دسامبر ۲۰۲۶)
 * ————————————————————————————————————————————————
 *  هر دستور ربات دکمه دارد؛ هر صفحهٔ دکمه‌ای، دکمهٔ «بازگشت» به مرحلهٔ قبل
 *  و «خانه» دارد. ناوبری با callback های `mn:<page>` انجام می‌شود و هر وقت
 *  پیام قابل ویرایش باشد، صفحه به‌جای پیام تازه، همان‌جا ویرایش می‌شود.
 *
 *  درخت شاگرد:            درخت استاد:
 *   home ─┬─ tasks         thome ─┬─ treports
 *        ├─ clase                  ├─ tfinance
 *        ├─ study                  ├─ tsettings ─┬─ sys (سلامت AI + سینک)
 *        ├─ finanzas               │             └─ perms → perm:<id>
 *        ├─ me                     └─ (اجرایی‌ها با callbackهای v5/v6)
 *        ├─ settings
 *        └─ help
 *
 *  دسترسی‌ها: منوی شاگرد با permissions او فیلتر می‌شود؛ استاد می‌تواند از
 *  «تنظیمات ← دسترسی‌های شاگردها» تک‌تک بخش‌ها را برای هر شاگرد روشن/خاموش کند.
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

// ————————— شناسایی نقش —————————

interface RoleInfo {
  role: 'teacher' | 'student' | 'stranger'
  student?: { id: string; name: string; token: string; level: string | null; permissions: string | null; email: string | null } | null
}

async function roleOf(chatId: string): Promise<RoleInfo> {
  const t = await getTelegram()
  if (t?.teacherChatId && chatId === t.teacherChatId) return { role: 'teacher' }
  const s = await db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true, token: true, level: true, permissions: true, email: true },
  })
  if (s) return { role: 'student', student: s }
  return { role: 'stranger' }
}

// ————————— درخت منو —————————

/** منوی خانهٔ شاگرد — فیلترشده با دسترسی‌های او */
export function studentHomeKeyboard(perms: PermMap): Row[] {
  const items: TgKeyboardButton[] = []
  if (perms.tasks !== false) items.push(B('📚 تکالیف', 'mn:tasks'))
  if (perms.clase !== false) items.push(B('📅 کلاس‌ها', 'mn:clase'))
  if (perms.diario !== false || perms.tarjetas !== false || perms.examen !== false || perms.ai !== false || perms.biblioteca !== false) {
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
  if (!s) return strangerCard()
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
  if (!s) return strangerCard()
  const next = await db.session.findFirst({
    where: { studentId: s.id, date: { gte: new Date() }, status: 'held' },
    orderBy: { date: 'asc' },
    include: { student: true },
  })
  const held = await db.session.count({ where: { studentId: s.id, status: 'held' } })
  const lines = ['📅 <b>کلاس‌های تو</b>', '']
  if (next) {
    lines.push(
      `کلاس بعدی: <b>${formatJalali(next.date)} ساعت ${faDigits(new Date(next.date).getHours())}:${String(new Date(next.date).getMinutes()).padStart(2, '0')}</b>`,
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
  const items: TgKeyboardButton[] = []
  if (perms.diario !== false) items.push(B('📝 متن روزانه', 'v7diario'))
  if (perms.tarjetas !== false) items.push(B('🃏 لغات من', 'v5tj'))
  if (perms.examen !== false) items.push(B('🧪 آزمون‌ها', 'v5ex'))
  if (perms.biblioteca !== false) items.push(B('📚 کتابخانه', 'biblioteca'))
  if (perms.ai !== false) items.push(B('🤖 دستیار AI', 'v5ia'))
  const rows = chunk(items, 2)
  rows.push(...navRows('home'))
  return {
    html: ['📖 <b>مطالعه و تمرین</b>', '', 'هر بخش یک دنیای تمرین است — از شروعِ هر کدام همیشه می‌توانی برگردی.'].join('\n'),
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
  ]
  if (base) rows.push([BLINK('🌐 پنل من در وبسایت', `${base}/?s=${s.token}`)])
  if (studentCan(s, 'drive')) rows.push([B('📁 گوگل درایو / جیمیل', 'mn:drive')])
  rows.push([B('🪪 آیدی من', 'myid'), B('❓ راهنما', 'mn:help')])
  rows.push(...navRows('home'))
  return {
    html: ['⚙️ <b>تنظیمات تو</b>', '', 'اعلان‌ها را کم/زیاد کن، پنلت را باز کن یا جیمیلت را برای درایو ثبت کن.'].join('\n'),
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
      'استاد هنوز اتصال گوگل را در پنل تنظیم نکرده است. 🙏',
      'به او بگو تا فعالش کند — بعد از ربات وصل می‌شوی.'
    )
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
        '• <b>شاگردها</b> — پرونده، پیام، نکته، سطح، آرشیو',
        '• <b>پنل</b> — ثبت شاگرد/کلاس/تکلیف/پرداخت/نمره، پیام گروهی، لیست انتظار',
        '• <b>تنظیمات</b> — اعلان‌ها، وضعیت سیستم، دسترسی‌های هر شاگرد',
        '• پیام آزادت همیشه به آخرین شاگردِ گفته‌شده می‌رسد (گفتگوی پیوسته).',
      ].join('\n'),
      keyboard: [...teacherHomeKeyboard().slice(0, 2), ...navRows('home', 'thome')],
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
  if (perms.tasks !== false) tips.push('• تکالیف: چک‌لیست، تایمر، درخواست تمدید و تحویل فایل')
  if (perms.clase !== false) tips.push('• کلاس‌ها: وقت بعدی، تقویم و تایید جابه‌جایی')
  if (perms.diario !== false) tips.push('• متن روزانه: بنویس، هوشمند فیدبک و نمره می‌دهد')
  if (perms.ai !== false) tips.push('• دستیار AI: سؤال بپرس، ویس بفرست (گفتار)، عکس بفرست (نوشتار)')
  if (perms.tarjetas !== false) tips.push('• لغات: فلش‌کارت لایتنر روزانه')
  if (perms.finanzas !== false) tips.push('• مالی: بدهی و پرداخت با رسید')
  return {
    html: ['❓ <b>راهنمای کامل</b>', '', ...tips, '', 'همه‌چیز دکمه‌ای است — از «خانه» شروع کن.'].join('\n'),
    keyboard: [...studentHomeKeyboard(perms).slice(0, 2), ...navRows('home')],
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
    html: ['📊 <b>گزارش‌ها</b>', '', 'خلاصهٔ امروز، پیگیری‌ها، پیام گروهی و لیست انتظار.'].join('\n'),
    keyboard: [
      [B('📊 خلاصهٔ امروز', 'v5m:summary'), B('⚠️ پیگیری‌ها', 'v5m:followup')],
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
    html: ['⚙️ <b>تنظیمات</b>', '', 'اعلان‌های ربات، وضعیت سیستم (سلامت AI و سینک)، دسترسی‌های تفصیلی هر شاگرد و اتصال‌های گوگل درایوِ بچه‌ها.'].join('\n'),
    keyboard: [
      [B('🔔 اعلان‌ها و ربات', 'v6:settings'), B('🩺 وضعیت سیستم', 'mn:sys')],
      [B('🔐 دسترسی‌های شاگردها', 'mn:perms')],
      [B('📁 درایو شاگردها', 'mn:tdrive')],
      ...navRows('thome', 'thome'),
    ],
  }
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
  const lines = [
    '📁 <b>گوگل درایوِ شخصی شاگردها</b>',
    '',
    available
      ? `وضعیت: ${faDigits(connected.length)} نفر از ${faDigits(rows.length)} شاگرد وصل شده‌اند.`
      : '⚠️ اتصال گوگل هنوز از پنل وب (تنظیمات ← اتصال به گوگل درایو) پیکربندی نشده است.',
    teacherEmail
      ? `جیمیل هم‌رسانی تو: <code>${escapeTelegramHtml(teacherEmail)}</code>`
      : available
        ? '<i>هنوز جیمیل خودت را در پنل (تنظیمات ← جیمیل گوگل تو) ثبت نکردی — پوشه‌ها با تو هم‌رسان نمی‌شوند.</i>'
        : '',
  ]
  if (connected.length) {
    lines.push('')
    for (const r of connected.slice(0, 20)) {
      lines.push(`✅ <b>${escapeTelegramHtml(r.name)}</b> — ${escapeTelegramHtml(r.googleEmail || '')} (${faDigits(r.filesCount)} فایل)`)
    }
  } else if (available) {
    lines.push('', 'هیچ شاگردی هنوز درایوش را وصل نکرده است. بگو از رباتِ خودشان: «تنظیمات ← گوگل درایو ← وصل‌کردن» را بزنند.')
  }
  return {
    html: lines.filter(Boolean).join('\n'),
    keyboard: [
      [B('🔄 تازه‌سازی', 'mn:tdrive')],
      ...navRows('tsettings', 'thome'),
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
    syncLine = st.lastPushAt ? `${faDigits(Math.max(0, Math.round((Date.now() - st.lastPushAt) / 1000)))} ثانیه پیش` : 'هنوز'
  } catch { /* ماژول نیست */ }
  const usage = await db.botUsage.findUnique({ where: { day: new Date().toISOString().slice(0, 10) } })
  // درایو شاگردها (نسخهٔ ۱۵)
  const driveCount = await db.googleConnection.count({ where: { status: 'active' } }).catch(() => 0)
  const lines = [
    '🩺 <b>وضعیت سیستم</b>',
    '',
    `<b>AI:</b> ${faDigits(okOnes.length)} سرویس آماده از ${faDigits(health.filter((p) => p.configured).length)} پیکربندی‌شده`,
    ...okOnes.slice(0, 5).map((p) => `  ✅ ${p.label} (${faDigits(p.lastLatencyMs ?? 0)}ms)`),
    ...(broken.length ? ['', '<b>نیاز به کلید تازه:</b>', ...broken.slice(0, 4).map((p) => `  🛑 ${p.label}: ${p.hint || p.lastError?.slice(0, 40) || 'تست نشده'}`)] : []),
    '',
    `<b>سینک لحظه‌ای سایت↔ربات:</b> آخرین همگام‌سازی ${syncLine}`,
    `<b>درایو شخصی شاگردها:</b> ${faDigits(driveCount)} نفر وصل`,
    `<b>ربات امروز:</b> ${faDigits(usage?.sent ?? 0)} پیام موفق / ${faDigits(usage?.failed ?? 0)} ناموفق`,
  ]
  return {
    html: lines.join('\n'),
    keyboard: [
      [B('🧪 تست همهٔ سرویس‌های AI', 'mn:aiprobe')],
      [B('🔄 تازه‌سازی', 'mn:sys')],
      ...navRows('tsettings', 'thome'),
    ],
  }
}

// ————————— روتر —————————

const PAGES = new Set([
  'home', 'tasks', 'clase', 'study', 'finanzas', 'me', 'settings', 'drive', 'driveconnect', 'help',
  'thome', 'treports', 'tfinance', 'tsettings', 'perms', 'sys', 'tdrive',
])

/**
 * پردازش callback های منو — mn:<page> (و mn:perm:<id>).
 * اگر از دکمهٔ پیامِ موجود آمده باشد، همان پیام ویرایش می‌شود (ناوبری تو در تو).
 */
export async function handleMenuCallback(u: TelegramUpdate, page: string, arg?: string): Promise<boolean> {
  void answerCallback(u)
  const info = await roleOf(u.chatId)
  // صفحات استاد فقط برای استاد
  if (['thome', 'treports', 'tfinance', 'tsettings', 'perms', 'perm', 'sys', 'tdrive'].includes(page) && info.role !== 'teacher') {
    if (info.role === 'student') await renderMenu(u, 'home', { send: true })
    else await renderMenu(u, 'home', { send: true })
    return true
  }
  if (page === 'home' && info.role === 'teacher') page = 'thome'
  if (page === 'perm' && arg) {
    const scr = await screenPermDetail(arg)
    await deliverScreen(u, scr.html, scr.keyboard)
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
    case 'drive': return screenDrive(u)
    case 'driveconnect': return screenDriveConnect(u)
    case 'help': return screenHelp(u)
    case 'thome': return { html: await teacherHomeHtml(), keyboard: teacherHomeKeyboard() }
    case 'treports': return screenTeacherReports()
    case 'tfinance': return screenTeacherFinance()
    case 'tsettings': return screenTeacherSettings()
    case 'tdrive': return screenTeacherDrive()
    case 'perms': return screenPerms(u)
    case 'sys': return screenSys()
    default: return screenHome(u)
  }
}

/** تحویل صفحه: اول ویرایش پیام دکمه‌دار، وگرنه پیام تازه */
async function deliverScreen(u: TelegramUpdate, html: string, keyboard: Row[]): Promise<void> {
  if (u.isCallback && u.messageId) {
    const ok = await editTelegramMessage(u.chatId, u.messageId, html, { keyboard })
    if (ok) return
  }
  await sendTelegramHtml(u.chatId, html, { keyboard })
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

/** گیت دسترسی برای دستورهای شاگرد — پیام منصفانه + دکمهٔ بازگشت */
export async function denyIfCant(
  chatId: string,
  student: { id: string; permissions?: string | null },
  key: string
): Promise<boolean> {
  if (studentCan(student, key)) return false
  await sendTelegramHtml(
    chatId,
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
