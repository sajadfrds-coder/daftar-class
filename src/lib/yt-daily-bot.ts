import { db } from '@/lib/db'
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
import { sendTelegramHtml, escapeTelegramHtml, getTelegram } from '@/lib/telegram'
import { faDigits } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  هندلرهای تلگرام ماژول Daily YouTube Assignment
 * ————————————————————————————————————————————————
 *
 *  تمام دستورات فقط برای teacherChatId (استاد) قابل اجرا هستند.
 *  از telegram.ts با handleYtDailyCommand / handleYtDailyCallback صدا زده می‌شود.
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

function mainKeyboard(): { text: string; callbackData: string }[][] {
  return [
    [
      { text: '📊 وضعیت', callbackData: 'ytd:status' },
      { text: '✅ روشن', callbackData: 'ytd:on' },
    ],
    [
      { text: '❌ خاموش', callbackData: 'ytd:off' },
      { text: '⏭ پرش قسمت', callbackData: 'ytd:skip' },
    ],
    [
      { text: '🚀 ارسال الان', callbackData: 'ytd:now' },
      { text: '🔗 وصل گوگل', callbackData: 'ytd:connect' },
    ],
  ]
}

/** هندلر دستورات متنی /ytd* */
export async function handleYtDailyCommand(ctx: YtBotContext): Promise<YtBotResult> {
  const { chatId, text, isTeacher } = ctx

  // فقط استاد می‌تواند این دستورات را اجرا کند
  if (!isTeacher) {
    return {
      handled: true,
      html: 'این دستور فقط برای استاد است. 📺',
    }
  }

  const parts = text.trim().split(/\s+/)
  const cmd = parts[0].toLowerCase()

  // /ytd — نمایش وضعیت کامل + منو
  if (cmd === '/ytd' || cmd === '/ytd_status') {
    return await showStatus(chatId)
  }

  // /ytd_on — فعال‌سازی
  if (cmd === '/ytd_on') {
    const config = await setConfig({ enabled: true })
    const html = [
      '✅ <b>تکلیف روزانه یوتیوب روشن شد</b>',
      '',
      `📅 روزها: ${escapeTelegramHtml(daysLabel(config.sendDays))}`,
      `🕐 ساعت: ${faDigits(config.sendHour)}:${faDigits(config.sendMinute || 0).padStart(2, '۰')}`, // نمایش ساده
      '',
      isGoogleConnected() ? '✅ گوگل وصل است' : '⚠️ گوگل هنوز وصل نیست — /ytd_connect',
    ].join('\n')
    return { handled: true, html, keyboard: mainKeyboard() }
  }

  // /ytd_off — غیرفعال‌سازی
  if (cmd === '/ytd_off') {
    await setConfig({ enabled: false })
    return {
      handled: true,
      html: '❌ <b>تکلیف روزانه یوتیوب خاموش شد</b>\n\nتکالیف قبلی سر جای خودشان‌اند — فقط ارسال‌های بعدی متوقف می‌شود.',
      keyboard: mainKeyboard(),
    }
  }

  // /ytd_time HH:MM — تنظیم ساعت ارسال
  if (cmd === '/ytd_time') {
    const timeArg = parts[1] || ''
    const m = timeArg.match(/^(\d{1,2}):?(\d{0,2})$/)
    if (!m) {
      return {
        handled: true,
        html: '⏰ <b>راهنما</b>\n\nفرمت: <code>/ytd_time HH:MM</code>\nمثال: <code>/ytd_time 09:00</code>\nساعت به وقت تهران (۰-۲۳).',
      }
    }
    const hour = parseInt(m[1], 10)
    const minute = parseInt(m[2] || '0', 10)
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return { handled: true, html: '❌ ساعت نامعتبر است. فرمت: <code>/ytd_time HH:MM</code>' }
    }
    const config = await setConfig({ sendHour: hour, sendMinute: minute })
    return {
      handled: true,
      html: `⏰ <b>ساعت ارسال تنظیم شد</b>\n\nهر روز در ساعت ${faDigits(hour)}:${faDigits(minute).toString().padStart(2, '۰')} به وقت تهران.`,
      keyboard: mainKeyboard(),
    }
  }

  // /ytd_days 0,1,2,3,4,5 — تنظیم روزهای ارسال
  if (cmd === '/ytd_days') {
    const daysArg = parts.slice(1).join(' ')
    if (!daysArg) {
      return {
        handled: true,
        html: [
          '📅 <b>راهنما</b>',
          '',
          'فرمت: <code>/ytd_days 0,1,2,3,4,5</code>',
          '',
          'روزهای هفته:',
          '۰ = شنبه',
          '۱ = یکشنبه',
          '۲ = دوشنبه',
          '۳ = سه‌شنبه',
          '۴ = چهارشنبه',
          '۵ = پنجشنبه',
          '۶ = جمعه',
        ].join('\n'),
      }
    }
    const dayNums = daysArg.split(/[\s,،]+/).map((s) => parseInt(s.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))), 10)).filter((n) => !isNaN(n) && n >= 0 && n <= 6)
    if (dayNums.length === 0) {
      return { handled: true, html: '❌ روزها نامعتبرند. مثال: <code>/ytd_days 0,1,2,3,4,5</code>' }
    }
    const uniqueDays = Array.from(new Set(dayNums))
    const config = await setConfig({ sendDays: uniqueDays })
    return {
      handled: true,
      html: `📅 <b>روزهای ارسال تنظیم شد</b>\n\n${escapeTelegramHtml(daysLabel(config.sendDays))}`,
      keyboard: mainKeyboard(),
    }
  }

  // /ytd_playlist <url> — تغییر پلی‌لیست
  if (cmd === '/ytd_playlist') {
    const urlArg = parts.slice(1).join(' ')
    if (!urlArg) {
      return {
        handled: true,
        html: '📺 <b>راهنما</b>\n\nفرمت: <code>/ytd_playlist &lt;url&gt;</code>\nمثال: <code>/ytd_playlist https://youtube.com/playlist?list=PL...</code>',
      }
    }
    const playlistId = parsePlaylistId(urlArg)
    if (!playlistId) {
      return { handled: true, html: '❌ پلی‌لیست نامعتبر است. لینک یا شناسه پلی‌لیست را بررسی کن.' }
    }
    const config = await setConfig({ playlistId, playlistUrl: urlArg })
    return {
      handled: true,
      html: `📺 <b>پلی‌لیست تغییر کرد</b>\n\nشناسه: <code>${escapeTelegramHtml(playlistId)}</code>\n\n<i>کش قسمت‌ها در ارسال بعدی همگام می‌شود.</i>`,
      keyboard: mainKeyboard(),
    }
  }

  // /ytd_skip — پرش از قسمت فعلی
  if (cmd === '/ytd_skip') {
    const { skipped, next } = await skipCurrentEpisode()
    if (!skipped) {
      return { handled: true, html: '⚠️ قسمتی برای پرش وجود ندارد — پلی‌لیست ممکن است تمام شده باشد.', keyboard: mainKeyboard() }
    }
    const html = [
      '⏭ <b>قسمت پرش شد</b>',
      '',
      `رد شد: ${escapeTelegramHtml(skipped.title)}`,
      next ? `قسمت بعدی: ${escapeTelegramHtml(next.title)}` : '⚠️ قسمت بعدی وجود ندارد.',
    ].join('\n')
    return { handled: true, html, keyboard: mainKeyboard() }
  }

  // /ytd_now — ارسال دستی همین حالا
  if (cmd === '/ytd_now') {
    return await triggerNow(chatId)
  }

  // /ytd_connect — شروع جریان OAuth
  if (cmd === '/ytd_connect') {
    return await connectGoogle(chatId)
  }

  // /ytd_disconnect — قطع اتصال
  if (cmd === '/ytd_disconnect') {
    await clearGoogleAuth()
    return { handled: true, html: '🔌 <b>اتصال Google YouTube قطع شد</b>\n\nبرای وصل کردن دوباره: /ytd_connect', keyboard: mainKeyboard() }
  }

  // دستور ناشناخته با پیشوند /ytd
  if (cmd.startsWith('/ytd')) {
    return {
      handled: true,
      html: [
        '📺 <b>تکلیف روزانه یوتیوب</b>',
        '',
        'دستورات:',
        '/ytd — وضعیت کامل',
        '/ytd_on — روشن',
        '/ytd_off — خاموش',
        '/ytd_time HH:MM — تنظیم ساعت',
        '/ytd_days 0,1,2,3 — تنظیم روزها',
        '/ytd_playlist &lt;url&gt; — تغییر پلی‌لیست',
        '/ytd_skip — پرش قسمت فعلی',
        '/ytd_now — ارسال همین الان',
        '/ytd_connect — وصل گوگل',
        '/ytd_disconnect — قطع گوگل',
      ].join('\n'),
      keyboard: mainKeyboard(),
    }
  }

  return { handled: false }
}

/** هندلر callback های ytd: (از inline keyboard) */
export async function handleYtDailyCallback(ctx: YtBotContext & { callbackData: string }): Promise<YtBotResult> {
  const { chatId, isTeacher, callbackData } = ctx
  if (!isTeacher) {
    return { handled: true, html: 'این دکمه فقط برای استاد است.' }
  }

  const action = callbackData.replace(/^ytd:/, '')

  if (action === 'status') return await showStatus(chatId)
  if (action === 'on') {
    const config = await setConfig({ enabled: true })
    return {
      handled: true,
      html: `✅ <b>روشن شد</b>\n📅 ${escapeTelegramHtml(daysLabel(config.sendDays))} ساعت ${faDigits(config.sendHour)}:۰۰`,
      keyboard: mainKeyboard(),
    }
  }
  if (action === 'off') {
    await setConfig({ enabled: false })
    return { handled: true, html: '❌ <b>خاموش شد</b>', keyboard: mainKeyboard() }
  }
  if (action === 'skip') {
    const { skipped, next } = await skipCurrentEpisode()
    if (!skipped) return { handled: true, html: '⚠️ قسمتی برای پرش نیست.', keyboard: mainKeyboard() }
    return {
      handled: true,
      html: `⏭ رد شد: ${escapeTelegramHtml(skipped.title)}\n${next ? 'بعدی: ' + escapeTelegramHtml(next.title) : '⚠️ بعدی نیست'}`,
      keyboard: mainKeyboard(),
    }
  }
  if (action === 'now') return await triggerNow(chatId)
  if (action === 'connect') return await connectGoogle(chatId)
  if (action === 'disconnect') {
    await clearGoogleAuth()
    return { handled: true, html: '🔌 قطع شد', keyboard: mainKeyboard() }
  }

  return { handled: false }
}

// ————————— کمک‌هندلرهای مشترک —————————

async function showStatus(chatId: string): Promise<YtBotResult> {
  const overview = await getProgressOverview()
  const config = overview.config

  const lines: string[] = [
    '📺 <b>تکلیف روزانه یوتیوب</b>',
    '',
    `🔌 وضعیت: ${config.enabled ? '✅ روشن' : '❌ خاموش'}`,
    `🔗 گوگل: ${overview.auth?.connected ? '✅ وصل (' + escapeTelegramHtml(overview.auth.email || '') + ')' : '❌ وصل نیست — /ytd_connect'}`,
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

  return { handled: true, html: lines.join('\n'), keyboard: mainKeyboard() }
}

async function triggerNow(chatId: string): Promise<YtBotResult> {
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
  return { handled: true, html, keyboard: mainKeyboard() }
}

async function connectGoogle(chatId: string): Promise<YtBotResult> {
  // اگر قبلاً وصل است
  if (await isGoogleConnected()) {
    const auth = await getGoogleAuth()
    return {
      handled: true,
      html: `✅ <b>گوگل قبلاً وصل است</b>\nحساب: ${escapeTelegramHtml(auth?.googleEmail || '')}\n\nبرای قطع: /ytd_disconnect`,
      keyboard: mainKeyboard(),
    }
  }

  const url = await buildGoogleAuthUrl()
  if (!url) {
    return {
      handled: true,
      html: '❌ <b>Google OAuth پیکربندی نشده</b>\n\nابتدا از پنل استاد «تنظیمات ← گوگل درایو» را پیکربندی کن (Client ID و Client Secret).',
    }
  }

  // ارسال لینک به استاد
  const html = [
    '🔗 <b>اتصال حساب Google YouTube</b>',
    '',
    'روی لینک زیر کلیک کن، حساب گوگل مدیر را انتخاب و اجازه بده:',
    '',
    `<a href="${escapeHtmlAttr(url)}">وصل کردن YouTube</a>`,
    '',
    '<i>پس از اجازه، خودکار به اینجا برمی‌گردی و اتصال تکمیل می‌شود.</i>',
  ].join('\n')
  return { handled: true, html, keyboard: mainKeyboard() }
}

/** escape برای attribute HTML (href) */
function escapeHtmlAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** آیا پیام یک دستور yt-daily است؟ (برای router تلگرام) */
export function isYtDailyCommand(text: string): boolean {
  return /^\/ytd(\b|_|$)/i.test(text.trim())
}

/** آیا callbackData مربوط به yt-daily است؟ */
export function isYtDailyCallback(callbackData: string): boolean {
  return callbackData.startsWith('ytd:')
}
