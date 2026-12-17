import {
  getConfig,
  setConfig,
  getGoogleAuth,
  clearGoogleAuth,
  buildGoogleAuthUrl,
  isGoogleConnected,
  getProgressOverview,
  skipCurrentEpisode,
  parsePlaylistId,
  runDailyYtAssignment,
} from '@/lib/yt-daily'
import { sendTelegramHtml, escapeTelegramHtml } from '@/lib/telegram'
import { faDigits } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  هندلرهای تلگرام ماژول Daily YouTube Assignment
 * ————————————————————————————————————————————————
 *
 *  تمام دستورات فقط برای teacherChatId (استاد) قابل اجرا هستند.
 *
 *  یکپارچه‌سازی با bot-menu.ts:
 *   • صفحهٔ mn:tytdaily وضعیت کامل + کیبورد عملیات را نشان می‌دهد
 *   • callbackهای mn:tytdaily:<action> عملیات را اجرا می‌کنند
 *   • این مسیر از handleMenuCallback موجود در bot-menu.ts می‌گذرد —
 *     نیازی به تغییر telegram.ts (۲۴۱KB) نیست.
 *
 *  دستورات متنی /ytd* هم پشتیبانی می‌شوند (handleYtDailyCommand) —
 *  اگر بعداً مسیریابی در telegram.ts اضافه شود. فعلاً دسترسی از منوی دکمه‌ای.
 */

export interface YtBotContext {
  chatId: string
  text: string
  isTeacher: boolean
}

export interface YtBotResult {
  handled: boolean
  html?: string
  keyboard?: { text: string; callbackData: string }[][]
}

const WEEKDAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه']

function daysLabel(days: number[]): string {
  if (days.length === 7) return 'هر روز'
  if (days.length === 0) return 'هیچ روز'
  return days.slice().sort().map((d) => WEEKDAY_NAMES[d] || `روز ${d}`).join('، ')
}

/** کیبورد اصلی ماژول — همهٔ callbackها از پیشوند mn:tytdaily: استفاده می‌کنند
 *  تا از handleMenuCallback موجود در bot-menu.ts بگذرند */
export function ytDailyMainKeyboard(): { text: string; callbackData: string }[][] {
  return [
    [
      { text: '✅ روشن', callbackData: 'mn:tytdaily:on' },
      { text: '❌ خاموش', callbackData: 'mn:tytdaily:off' },
    ],
    [
      { text: '⏭ پرش قسمت', callbackData: 'mn:tytdaily:skip' },
      { text: '🚀 ارسال الان', callbackData: 'mn:tytdaily:now' },
    ],
    [
      { text: '🔗 وصل گوگل', callbackData: 'mn:tytdaily:connect' },
      { text: '🔌 قطع گوگل', callbackData: 'mn:tytdaily:disconnect' },
    ],
    [
      { text: '🔄 تازه‌سازی', callbackData: 'mn:tytdaily' },
      { text: '🔙 تنظیمات', callbackData: 'mn:tsettings' },
    ],
  ]
}

// ————————— هندلر عملیات callback (از bot-menu.ts صدا زده می‌شود) —————————

/**
 * اجرای یک عملیات yt-daily از callback mn:tytdaily:<action>.
 * از handleMenuCallback در bot-menu.ts صدا زده می‌شود.
 */
export async function handleYtDailyAction(chatId: string, action: string): Promise<YtBotResult> {
  if (action === 'on') {
    const config = await setConfig({ enabled: true })
    return {
      handled: true,
      html: `✅ <b>تکلیف روزانه یوتیوب روشن شد</b>\n\n📅 ${escapeTelegramHtml(daysLabel(config.sendDays))} ساعت ${faDigits(config.sendHour)}:${faDigits(config.sendMinute || 0).toString().padStart(2, '۰')}`,
      keyboard: ytDailyMainKeyboard(),
    }
  }
  if (action === 'off') {
    await setConfig({ enabled: false })
    return {
      handled: true,
      html: '❌ <b>تکلیف روزانه یوتیوب خاموش شد</b>\n\nتکالیف قبلی سر جای خودشان‌اند — فقط ارسال‌های بعدی متوقف می‌شود.',
      keyboard: ytDailyMainKeyboard(),
    }
  }
  if (action === 'skip') {
    const { skipped, next } = await skipCurrentEpisode()
    if (!skipped) {
      return { handled: true, html: '⚠️ قسمتی برای پرش وجود ندارد — پلی‌لیست ممکن است تمام شده باشد.', keyboard: ytDailyMainKeyboard() }
    }
    return {
      handled: true,
      html: `⏭ <b>قسمت پرش شد</b>\n\nرد شد: ${escapeTelegramHtml(skipped.title)}\n${next ? 'قسمت بعدی: ' + escapeTelegramHtml(next.title) : '⚠️ قسمت بعدی وجود ندارد.'}`,
      keyboard: ytDailyMainKeyboard(),
    }
  }
  if (action === 'now') {
    return await triggerNow()
  }
  if (action === 'connect') {
    return await connectGoogle()
  }
  if (action === 'disconnect') {
    await clearGoogleAuth()
    return { handled: true, html: '🔌 <b>اتصال Google YouTube قطع شد</b>', keyboard: ytDailyMainKeyboard() }
  }
  // عملیات ناشناخته — وضعیت را نشان بده
  return await showStatus()
}

// ————————— کمک‌هندلرهای مشترک —————————

export async function showStatus(): Promise<YtBotResult> {
  try {
  const overview = await getProgressOverview()
  const config = overview.config

  const lines: string[] = [
    '📺 <b>تکلیف روزانه یوتیوب</b>',
    '',
    `🔌 وضعیت: ${config.enabled ? '✅ روشن' : '❌ خاموش'}`,
    `🔗 گوگل: ${overview.auth?.connected ? '✅ وصل (' + escapeTelegramHtml(overview.auth.email || '') + ')' : '❌ وصل نیست — دکمهٔ «وصل گوگل»'}`,
    `📺 پلی‌لیست: <code>${escapeTelegramHtml(config.playlistId)}</code>`,
    `🕐 ساعت: ${faDigits(config.sendHour)}:${faDigits(config.sendMinute || 0).toString().padStart(2, '۰')}`,
    `📅 روزها: ${escapeTelegramHtml(daysLabel(config.sendDays))}`,
    '',
    '📊 <b>پیشرفت:</b>',
    `کل قسمت‌ها: ${faDigits(overview.totalEpisodes)}`,
    `ارسال‌شده: ${faDigits(overview.sentCount)}`,
    `باقی‌مانده: ${faDigits(overview.remainingCount)}`,
  ]

  if (overview.currentEpisode) {
    lines.push('', `▶️ <b>قسمت فعلی:</b> ${escapeTelegramHtml(overview.currentEpisode.title)}`)
  }
  if (overview.nextEpisode) {
    lines.push(`⏭ <b>قسمت بعدی:</b> ${escapeTelegramHtml(overview.nextEpisode.title)}`)
  } else {
    lines.push('⏭ <b>قسمت بعدی:</b> ⚠️ وجود ندارد')
  }

  if (overview.lastLog) {
    lines.push('', `📜 <b>آخرین ارسال:</b> ${escapeTelegramHtml(overview.lastLog.dayKey)} — ${overview.lastLog.status}`)
    if (overview.lastLog.error) lines.push(`⚠️ ${escapeTelegramHtml(overview.lastLog.error)}`)
  }

  return { handled: true, html: lines.join('\n'), keyboard: ytDailyMainKeyboard() }
  } catch {
    return { handled: true, html: '⚠️ خطا', keyboard: ytDailyMainKeyboard() }
  }
}

async function triggerNow(): Promise<YtBotResult> {
  const result = await runDailyYtAssignment()
  const statusLabels: Record<string, string> = {
    sent: '✅ ارسال شد',
    disabled: '❌ سیستم خاموش است',
    'not-scheduled-day': '📅 امروز روز ارسال نیست',
    'not-send-hour': '🕐 ساعت ارسال نیست',
    'already-claimed': '⏳ امروز قبلاً اجرا شده',
    'already-sent': '⏳ امروز قبلاً ارسال شده',
    'no-google-auth': '❌ گوگل وصل نیست',
    'token-refresh-failed': '❌ خطای توکن گوگل',
    'playlist-sync-failed': '❌ خطای دریافت پلی‌لیست',
    empty: '⚠️ پلی‌لیست تمام شده',
    error: '❌ خطا',
  }
  const label = statusLabels[result.status] || result.status
  const html = [
    '🚀 <b>اجرای دستی</b>',
    '',
    label,
    result.detail ? `<i>${escapeTelegramHtml(result.detail)}</i>` : '',
    result.dayKey ? `روز: <code>${escapeTelegramHtml(result.dayKey)}</code>` : '',
  ].filter(Boolean).join('\n')
  return { handled: true, html, keyboard: ytDailyMainKeyboard() }
}

async function connectGoogle(): Promise<YtBotResult> {
  if (await isGoogleConnected()) {
    const auth = await getGoogleAuth()
    return {
      handled: true,
      html: `✅ <b>گوگل قبلاً وصل است</b>\nحساب: ${escapeTelegramHtml(auth?.googleEmail || '')}\n\nبرای قطع: دکمهٔ «قطع گوگل»`,
      keyboard: ytDailyMainKeyboard(),
    }
  }

  const url = await buildGoogleAuthUrl()
  if (!url) {
    return {
      handled: true,
      html: '❌ <b>Google OAuth پیکربندی نشده</b>\n\nابتدا از پنل استاد «تنظیمات ← گوگل درایو» را پیکربندی کن (Client ID و Client Secret).',
    }
  }

  const html = [
    '🔗 <b>اتصال حساب Google YouTube</b>',
    '',
    'روی لینک زیر کلیک کن، حساب گوگل مدیر را انتخاب و اجازه بده:',
    '',
    `<a href="${escapeHtmlAttr(url)}">وصل کردن YouTube</a>`,
    '',
    '<i>پس از اجازه، خودکار به اینجا برمی‌گردی و اتصال تکمیل می‌شود.</i>',
  ].join('\n')
  return { handled: true, html, keyboard: ytDailyMainKeyboard() }
}

function escapeHtmlAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ————————— هندلر دستورات متنی /ytd* (برای استفادهٔ آینده) —————————

export async function handleYtDailyCommand(ctx: YtBotContext): Promise<YtBotResult> {
  const { chatId, text, isTeacher } = ctx
  if (!isTeacher) {
    return { handled: true, html: 'این دستور فقط برای استاد است. 📺' }
  }

  const parts = text.trim().split(/\s+/)
  const cmd = parts[0].toLowerCase()

  if (cmd === '/ytd' || cmd === '/ytd_status') return await showStatus()
  if (cmd === '/ytd_on') return await handleYtDailyAction(chatId, 'on')
  if (cmd === '/ytd_off') return await handleYtDailyAction(chatId, 'off')
  if (cmd === '/ytd_skip') return await handleYtDailyAction(chatId, 'skip')
  if (cmd === '/ytd_now') return await handleYtDailyAction(chatId, 'now')
  if (cmd === '/ytd_connect') return await handleYtDailyAction(chatId, 'connect')
  if (cmd === '/ytd_disconnect') return await handleYtDailyAction(chatId, 'disconnect')

  if (cmd === '/ytd_time') {
    const timeArg = parts[1] || ''
    const m = timeArg.match(/^(\d{1,2}):?(\d{0,2})$/)
    if (!m) {
      return { handled: true, html: '⏰ فرمت: <code>/ytd_time HH:MM</code>\nمثال: <code>/ytd_time 09:00</code>' }
    }
    const hour = parseInt(m[1], 10)
    const minute = parseInt(m[2] || '0', 10)
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return { handled: true, html: '❌ ساعت نامعتبر است.' }
    }
    const config = await setConfig({ sendHour: hour, sendMinute: minute })
    return { handled: true, html: `⏰ <b>ساعت ارسال تنظیم شد</b>\n\nهر روز در ساعت ${faDigits(hour)}:${faDigits(minute).toString().padStart(2, '۰')} به وقت تهران.`, keyboard: ytDailyMainKeyboard() }
  }

  if (cmd === '/ytd_days') {
    const daysArg = parts.slice(1).join(' ')
    if (!daysArg) {
      return { handled: true, html: '📅 فرمت: <code>/ytd_days 0,1,2,3,4,5</code>\n۰=شنبه … ۶=جمعه' }
    }
    const dayNums = daysArg.split(/[\s,،]+/).map((s) => parseInt(s.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))), 10)).filter((n) => !isNaN(n) && n >= 0 && n <= 6)
    if (dayNums.length === 0) {
      return { handled: true, html: '❌ روزها نامعتبرند.' }
    }
    const config = await setConfig({ sendDays: Array.from(new Set(dayNums)) })
    return { handled: true, html: `📅 <b>روزهای ارسال تنظیم شد</b>\n\n${escapeTelegramHtml(daysLabel(config.sendDays))}`, keyboard: ytDailyMainKeyboard() }
  }

  if (cmd === '/ytd_playlist') {
    const urlArg = parts.slice(1).join(' ')
    if (!urlArg) {
      return { handled: true, html: '📺 فرمت: <code>/ytd_playlist &lt;url&gt;</code>' }
    }
    const playlistId = parsePlaylistId(urlArg)
    if (!playlistId) {
      return { handled: true, html: '❌ پلی‌لیست نامعتبر است.' }
    }
    await setConfig({ playlistId, playlistUrl: urlArg })
    return { handled: true, html: `📺 <b>پلی‌لیست تغییر کرد</b>\n\nشناسه: <code>${escapeTelegramHtml(playlistId)}</code>`, keyboard: ytDailyMainKeyboard() }
  }

  if (cmd.startsWith('/ytd')) {
    return {
      handled: true,
      html: [
        '📺 <b>تکلیف روزانه یوتیوب</b>',
        '',
        'از منوی دکمه‌ای زیر همهٔ کارها قابل انجام هستند.',
        'یا دستور متنی:',
        '/ytd — وضعیت',
        '/ytd_on — روشن',
        '/ytd_off — خاموش',
        '/ytd_time HH:MM — ساعت',
        '/ytd_days 0,1,2,3 — روزها',
        '/ytd_playlist &lt;url&gt; — پلی‌لیست',
        '/ytd_skip — پرش قسمت',
        '/ytd_now — ارسال الان',
        '/ytd_connect — وصل گوگل',
      ].join('\n'),
      keyboard: ytDailyMainKeyboard(),
    }
  }

  return { handled: false }
}

export function isYtDailyCommand(text: string): boolean {
  return /^\/ytd(\b|_|$)/i.test(text.trim())
}
