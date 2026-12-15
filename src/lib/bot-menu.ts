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

export function navRows(backTo?: string, homeId = 'home'): Row[] {
  const back: TgKeyboardButton = backTo
    ? B('🔙 بازگشت', `mn:${backTo}`)
    : B('🏠 خانه', `mn:${homeId}`)
  const home: TgKeyboardButton = backTo ? B('🏠 خانه', `mn:${homeId}`) : B('🔄 تازه‌سازی', `mn:${homeId}`)
  return [[back, home]]
}

export const PAGE_PARENT: Record<string, string | undefined> = {
  home: undefined,
  tasks: 'home',
  clase: 'home',
  study: 'home',
  finanzas: 'home',
  me: 'home',
  settings: 'home',
  drive: 'settings',
  driveconnect: 'drive',
  help: 'home',
  thome: undefined,
  treports: 'thome',
  tfinance: 'thome',
  tsettings: 'thome',
  tagenda: 'thome',
  tfeatures: 'tsettings',
  perms: 'tsettings',
  sys: 'tsettings',
  tdiario: 'tsettings',
  tdrive: 'tsettings',
  tdrivesetup: 'tdrive',
  gguide: 'tdrive',
  egress: 'sys',
  tytdaily: 'tsettings',
}

interface RoleInfo {
  role: 'teacher' | 'student' | 'parent' | 'stranger'
  student?: { id: string; name: string; token: string; level: string | null; permissions: string | null; email: string | null; teacherId: string | null } | null
  kids?: { id: string; name: string }[]
}

async function roleOf(chatId: string): Promise<RoleInfo> {
  const t = await getTelegram()
  if (t?.teacherChatId && chatId === t.teacherChatId) return { role: 'teacher' }
  if (!t?.teacherChatId) {
    try {
      const seen = (await getSeenChats()).find((c) => c.chatId === chatId && c.linked === 'استاد')
      if (seen) return { role: 'teacher' }
    } catch { }
  }
  const s = await db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true, token: true, level: true, permissions: true, email: true, teacherId: true },
  })
  if (s) return { role: 'student', student: s }
  const kids = await db.student.findMany({
    where: { parentChatId: chatId, archived: false },
    select: { id: true, name: true },
    take: 10,
  })
  if (kids.length > 0) return { role: 'parent', kids }
  return { role: 'stranger' }
}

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

function strangerCard(): { html: string; keyboard: Row[] } {
  return {
    html: '🔒 این بخش فقط برای شاگردهای کلاس فعال است.',
    keyboard: [[B('🪪 آیدی من', 'myid')], ...navRows('home')],
  }
}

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

async function screenTeacherSettings(): Promise<{ html: string; keyboard: Row[] }> {
  return {
    html: ['⚙️ <b>تنظیمات</b>', '', 'اعلان‌های ربات، قابلیت‌ها، وضعیت سیستم، دسترسی‌های هر شاگرد، اتصال‌های گوگل درایو، تکلیف روزانه یوتیوب و نسخهٔ پشتیبان.'].join('\n'),
    keyboard: [
      [B('🔔 اعلان‌ها و ربات', 'v6:settings'), B('🎛 قابلیت‌ها', 'mn:tfeatures')],
      [B('🩺 وضعیت سیستم', 'mn:sys'), B('🔐 دسترسی‌های شاگردها', 'mn:perms')],
      [B('📺 تکلیف روزانه یوتیوب', 'mn:tytdaily'), B('📁 درایو شاگردها', 'mn:tdrive')],
      [B('⚙️ پیکربندی گوگل', 'mn:tdrivesetup'), B('📝 متن روزانه', 'mn:tdiario')],
      [B('💾 نسخهٔ پشتیبان الان', 'v6:backupnow')],
      ...navRows('thome', 'thome'),
    ],
  }
}

// ————————— ماژول تکلیف روزانه یوتیوب — صفحهٔ وضعیت —————————

async function screenYtDaily(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  const info = await roleOf(u.chatId)
  if (info.role !== 'teacher') {
    return { html: '🔒 این بخش فقط برای استاد است.', keyboard: navRows('home', 'home') }
  }
  try {
    const { showStatus, ytDailyMainKeyboard } = await import('./yt-daily-bot')
    const result = await showStatus()
    return { html: result.html || 'وضعیت قابل خواندن نیست.', keyboard: result.keyboard || ytDailyMainKeyboard() }
  } catch (e) {
    return {
      html: '⚠️ وضعیت تکلیف روزانه یوتیوب الان قابل خواندن نیست — دوباره تازه‌سازی کن.',
      keyboard: [[B('🔄 تازه‌سازی', 'mn:tytdaily')], ...navRows('tsettings', 'thome')],
    }
  }
}

// ————————— روتر —————————

export const PAGES = new Set([
  'home', 'tasks', 'clase', 'study', 'finanzas', 'me', 'settings', 'drive', 'driveconnect', 'help',
  'thome', 'treports', 'tfinance', 'tsettings', 'perms', 'sys', 'tdrive', 'tdrivesetup', 'gguide', 'tagenda',
  'tdiario', 'egress', 'tfeatures', 'tytdaily',
])

export async function handleMenuCallback(u: TelegramUpdate, page: string, arg?: string): Promise<boolean> {
  void answerCallback(u)
  const info = await roleOf(u.chatId)

  if (page === 'aiprobe') {
    if (info.role !== 'teacher') {
      void answerCallback(u, '🔒 فقط استاد')
      return true
    }
    await handleAiProbe(u)
    return true
  }

  // ——— ماژول تکلیف روزانه یوتیوب: action callbacks (mn:tytdaily:<action>) ———
  if (page === 'tytdaily' && arg) {
    if (info.role !== 'teacher') {
      void answerCallback(u, '🔒 فقط استاد')
      return true
    }
    try {
      const { handleYtDailyAction } = await import('./yt-daily-bot')
      const result = await handleYtDailyAction(u.chatId, arg)
      if (result.html) {
        await deliverPanel(u, result.html, result.keyboard)
      }
    } catch (e) {
      console.warn('[yt-daily action]', e)
      await deliverPanel(u, '⚠️ عملیات ناموفق بود — دوباره تازه‌سازی کن.', navRows('tsettings', 'thome'))
    }
    return true
  }

  if (
    ['thome', 'treports', 'tfinance', 'tsettings', 'perms', 'perm', 'sys', 'tdrive', 'tdrivesetup', 'gguide', 'tagenda', 'aireport', 'egress', 'tdiario', 'tfeatures', 'tytdaily'].includes(page)
    && info.role !== 'teacher'
  ) {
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
  if (page === 'aireport') {
    await handleAiReport(u)
    return true
  }
  if (!PAGES.has(page)) {
    await deliverScreen(u, 'این صفحه پیدا نشد 🙏', navRows('home', info.role === 'teacher' ? 'thome' : 'home'))
    return true
  }
  const scr = await renderScreen(u, page)
  await deliverScreen(u, scr.html, scr.keyboard)
  return true
}

async function renderScreen(u: TelegramUpdate, page: string): Promise<{ html: string; keyboard: Row[] }> {
  switch (page) {
    case 'home': return screenHome(u)
    case 'help': return screenHelp(u)
    case 'thome': return { html: await teacherHomeHtml(), keyboard: teacherHomeKeyboard() }
    case 'tsettings': return screenTeacherSettings()
    case 'tytdaily': return await screenYtDaily(u)
    default: return screenHome(u)
  }
}

async function deliverScreen(u: TelegramUpdate, html: string, keyboard: Row[]): Promise<void> {
  await deliverPanel(u, html, keyboard)
}

// ————————— stubs برای صفحات حذف‌شده (برای حفظ compatibility) —————————

async function screenHelp(u: TelegramUpdate): Promise<{ html: string; keyboard: Row[] }> {
  return {
    html: '❓ <b>راهنما</b>\n\nهمهٔ کارها دکمه‌ای‌اند — از 🏠 خانه شروع کن.',
    keyboard: navRows('home'),
  }
}

async function screenPermDetail(studentId: string): Promise<{ html: string; keyboard: Row[] }> {
  return { html: '🔐 دسترسی‌های شاگرد', keyboard: navRows('perms', 'thome') }
}

async function handleAiProbe(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'در حال تست...')
}

async function handleAiReport(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'در حال تهیهٔ گزارش...')
}
