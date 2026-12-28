import { db } from '@/lib/db'
import { getSetting, setSetting, getTeacherName } from '@/lib/settings'
import { faDigits, formatJalali } from '@/lib/jalali'
import { createHash } from 'crypto'
import { logBotEvent } from './bot-stats'
import { teacherNotifOn } from './notif-prefs'
// دور ۳۵ — چت v2: تاریخچهٔ ماندگار گفتگو، اینباکس استاد و رسید خواندن
import {
  recordChatMessage, inboxPreview,
  stampChatMsgTgId, findStudentMsgByTeacherTgId, findTeacherMsgByStudentTgId,
} from './chat-store'
// دور ۳۵ — جواب‌های آمادهٔ مشترک (تست هم از همین یک منبع می‌خواند)
import { quickReplyRows } from './chat-store-quickreplies'

// ——— دور ۶۰ / فاز ۴: هستهٔ حمل‌ونقل در telegram-core ———
import {
  TelegramSendResult,
  TelegramSettings,
  TelegramUpdate,
  TgKeyboardButton,
  answerCallback,
  backRow,
  deliverPanel,
  escapeTelegramHtml,
  explainTelegramError,
  getBotUsername,
  getTelegram,
  isOwnerChat,
  isTransientError,
  maskPhones,
  menuKeyboardFor,
  permGateChat,
  rememberSeenChat,
  runWithTyping,
  saveTelegram,
  sendMenuMessage,
  sendStoredTelegramFile,
  sendTelegramHtml,
  sendTelegramHtmlWithReply,
  setNetRecoveryHook,
  sleep,
  teacherMenuButtons,
  tg,
  markProcessed,
} from './telegram-core'
export * from './telegram-core'

// ——— دور ۶۰ / فاز ۴: فاسادِ کامل — هر ۶ ماژول دامنه از همین فایل صادر می‌شوند ———
// ۴۱ فراخوانِ بیرونی (satelliteها + ۷۴ مسیر API) بدون یک خط تغییر کار می‌کنند.
export * from './telegram-shared'
export * from './telegram-sessions'
export * from './telegram-tasks'
export * from './telegram-chat'
export * from './telegram-media'
export * from './telegram-stats'

// ——— دور ۶۰: ابزارهای مشترک (شناسایی گفتگو، فلوی باز، اعلان استاد) ———
import {
  CONV_CANCEL_RE,
  STRANGER_REPLY_COOLDOWN_MS,
  chatAuthorized,
  clearTeacherReplyTarget,
  dropConversation,
  getTeacherReplyTarget,
  isChatAllowedForStudent,
  isSpammingChat,
  notifyTeacher,
  replyStrangerGate,
  setConversation,
  setTeacherReplyTarget,
  strangerRepliedAt,
  takeConversation,
  whoIsChat,
} from './telegram-shared'

// ——— دور ۶۰: هندلرهای دامنه — روتر فقط سیم‌کشی می‌کند ———
import {
  handleAbsenceText,
  handleClaseCommand,
  handleCourseSurveyCommentText,
  handleCourseSurveyRating,
  handleCourseSurveyReport,
  handleMakeupConfirm,
  handleSessionCallback,
  handleSessionProposeText,
  handleSurveyCommentText,
  handleSurveyRating,
} from './telegram-sessions'
import {
  handleBibliotecaCommand,
  handleEntregarCommand,
  handleExtDecision,
  handleExtRequestCallback,
  handleExtRequestText,
  handleItemToggleCallback,
  handleResourceSend,
  handleSessionTimeCallback,
  handleSessionTimeCustomPrompt,
  handleSessionTimeText,
  handleTaskDetailCallback,
  handleTaskTimeCallback,
  handleTaskTimeText,
  handleTasksCommand,
  handleTimerStart,
  handleTimerStop,
} from './telegram-tasks'
import {
  handleChatInbox,
  handleChatOpen,
  handleQuickReply,
  handleReplyCallback,
  handleTeacherFreeText,
  handleTeacherReplyText,
} from './telegram-chat'
import {
  handleEntregarPick,
  handleIncomingMedia,
  handleSubmitText,
  sendFreeMediaToTeacher,
  takePendingMedia,
} from './telegram-media'
import {
  handleAsistenciaCommand,
  handleCalCommand,
  handleExportCommand,
  handleGraficaCommand,
  handleNotaCommand,
  handleNotasCommand,
  handlePinCheckText,
  handleProgresoCommand,
  handleSilencioCommand,
  handleStudentNoteText,
} from './telegram-stats'

// ——— دور ۶۳: تشخیص و مشاهده‌پذیری — پنل «/debug» برای خودِ استاد داخل تلگرام ———
import { botDiagnostics, noteUpdateFailure, noteUpdateOutcome, renderDebugPanel } from './telegram-diagnostics'

// ——— دور ۵۹ / فاز ۴: وصلِ هوکِ تخلیهٔ صف پس از بازگشت اتصال ———
setNetRecoveryHook(() => { void retryOutbox().catch(() => {}) })




/** دور ۳۶ — پلِ update_id ↔ ChatMessage.id: پیام شاگرد ثبت شد و فورواردش
 *  به استاد رسید؛ message_id همان فوروارد روی ردیف مهر می‌خورد تا ریپلایِ
 *  بومیِ بعدی استاد به همین ردیف وصل شود. */
const pendingStamp = new Map<number, string>()
// دور ۳۷ — نشت کند: فقط ۲۰۰ آپدیت آخر نگه داشته می‌شود (فوروارد معمولاً
// در همان ثانیه سر می‌رسد؛ قدیمی‌ها بی‌مصرف‌اند)
const PENDING_STAMP_MAX = 200

/* ——— دور ۵۹ / فاز ۴: لایهٔ حمل‌ونقل به telegram-core.ts رفت؛ این فایل فاسادِ صادرات + روتر + هندلرها است ——— */

// ——— لایهٔ ۳: پردازش آپدیت (مشترک Poll و Webhook) ———



/**
 * آپدیت خام تلگرام → شکل داخلی برنامه (null = قابل پردازش نیست)
 * هم «message» و هم «callback_query» (دکمهٔ شیشه‌ای) را می‌فهمد.
 */
export function parseTelegramUpdate(raw: unknown): TelegramUpdate | null {
  // دور ۳۶ — ویرایش پیام هم پردازش می‌شود: همان شکل message با کلید
  // edited_message؛ متن نهایی می‌آید و در چت v2 مثل پیام تازه ثبت می‌شود.
  const rawAny = raw as Record<string, unknown>
  if (!rawAny.message && rawAny.edited_message) {
    rawAny.message = rawAny.edited_message
    rawAny.is_edit = true
  }
  const u = raw as {
    update_id?: number
    is_edit?: boolean
    message?: {
      message_id?: number
      text?: string
      caption?: string
      photo?: { file_id?: string; file_size?: number }[]
      forward_from_chat?: { id?: number; title?: string }
      // دور ۳۶ — ریپلای بومی + رسانه‌های بدون فایل
      reply_to_message?: { message_id?: number }
      // دور ۳۸ — آلبوم: پیام‌های هم‌گروه با media_group_id یک آلبوم‌اند
      media_group_id?: number | string
      location?: { latitude?: number; longitude?: number }
      contact?: { first_name?: string; last_name?: string; phone_number?: string }
      poll?: { question?: string; options?: { text?: string }[] }
      voice?: { file_id?: string; mime_type?: string }
      audio?: { file_id?: string; file_name?: string; mime_type?: string }
      video?: { file_id?: string; file_name?: string; mime_type?: string }
      document?: { file_id?: string; file_name?: string; mime_type?: string }
      animation?: { file_id?: string; file_name?: string; mime_type?: string }
      sticker?: { file_id?: string; is_animated?: boolean }
      video_note?: { file_id?: string; mime_type?: string }
      chat?: { id?: number; first_name?: string; last_name?: string; title?: string }
    }
    callback_query?: {
      id?: string
      data?: string
      message?: { chat?: { id?: number }; message_id?: number }
      from?: { first_name?: string; last_name?: string }
    }
  }

  // ——— دکمهٔ شیشه‌ای ———
  const cb = u?.callback_query
  if (u?.update_id && cb?.message?.chat?.id) {
    return {
      updateId: u.update_id,
      chatId: String(cb.message.chat.id),
      chatName: [cb.from?.first_name, cb.from?.last_name].filter(Boolean).join(' ') || 'کاربر',
      text: String(cb.data || ''),
      isCallback: true,
      callbackId: cb.id ? String(cb.id) : undefined,
      // شناسهٔ پیامی که دکمه زیرش بود — برای ویرایش درجای منو (نسخهٔ ۲۷):
      // بدون آن، هر لمس دکمه پیام تازه می‌ساخت و گفتگو انباشته می‌شد.
      messageId: cb.message.message_id,
    }
  }

  // ——— پیام متنی / رسانه ———
  const chatId = u?.message?.chat?.id
  if (!u?.update_id || !chatId || !u.message) return null
  const chat = u.message.chat!
  // رسانهٔ رسیده (۱۳): عکس (بزرگ‌ترین سایز)، ویس، صوت، ویدئو یا مستند
  let media: TelegramUpdate['media'] | undefined
  const photo = u.message.photo
  const voice = u.message.voice
  const audio = u.message.audio
  const video = u.message.video
  const document = u.message.document
  const animation = u.message.animation
  const sticker = u.message.sticker
  const videoNote = u.message.video_note
  if (photo && photo.length > 0 && photo[photo.length - 1].file_id) {
    media = { fileId: photo[photo.length - 1].file_id!, kind: 'photo', mime: 'image/jpeg' }
  } else if (voice?.file_id) {
    media = { fileId: voice.file_id, kind: 'voice', mime: voice.mime_type || 'audio/ogg' }
  } else if (audio?.file_id) {
    media = { fileId: audio.file_id, kind: 'audio', fileName: audio.file_name || undefined, mime: audio.mime_type || 'audio/mpeg' }
  } else if (video?.file_id) {
    media = { fileId: video.file_id, kind: 'video', fileName: video.file_name || undefined, mime: video.mime_type || 'video/mp4' }
  } else if (document?.file_id) {
    media = { fileId: document.file_id, kind: 'document', fileName: document.file_name || undefined, mime: document.mime_type || 'application/octet-stream' }
  } else if (animation?.file_id) {
    media = { fileId: animation.file_id, kind: 'animation', fileName: animation.file_name || 'animation.gif', mime: animation.mime_type || 'image/gif' }
  } else if (sticker?.file_id) {
    media = { fileId: sticker.file_id, kind: 'sticker', fileName: 'sticker.webp', mime: sticker.is_animated ? 'application/x-tgsticker' : 'image/webp' }
  } else if (videoNote?.file_id) {
    media = { fileId: videoNote.file_id, kind: 'video_note', fileName: 'video_note.mp4', mime: 'video/mp4' }
  }
  // دور ۳۶ — رسانه‌های بدون فایل: موقعیت، مخاطب، نظرسنجی. متن ساخت‌یافته
  // در meta می‌نشیند تا در چت v2 ثبت و برای طرف مقابل بازسازی شود.
  let meta: TelegramUpdate['meta'] | undefined
  const loc = u.message.location
  const contact = u.message.contact
  const poll = u.message.poll
  if (loc?.latitude != null && loc?.longitude != null) {
    meta = { kind: 'location', text: `${loc.latitude}, ${loc.longitude}`, lat: loc.latitude, lon: loc.longitude }
  } else if (contact?.phone_number) {
    const cname = [contact.first_name, contact.last_name].filter(Boolean).join(' ') || 'مخاطب'
    meta = { kind: 'contact', text: `${cname} — ${contact.phone_number}`, contactName: cname, contactPhone: contact.phone_number }
  } else if (poll?.question) {
    const opts = (poll.options || []).map((o) => o.text || '').filter(Boolean)
    meta = {
      kind: 'poll',
      text: `${poll.question}${opts.length ? ' — ' + opts.join(' | ') : ''}`,
      pollQuestion: poll.question,
      pollOptions: opts,
    }
  }
  // دور ۳۸ — آلبوم: شناسهٔ گروه رسانه‌ای (عکس/ویس/ویدئوهای چسبیده به هم)
  const mediaGroupId = u.message.media_group_id != null ? String(u.message.media_group_id) : undefined
  return {
    updateId: u.update_id,
    chatId: String(chatId),
    chatName:
      chat.title ||
      [chat.first_name, chat.last_name].filter(Boolean).join(' ') ||
      String(chatId),
    text: (u.message.text || u.message.caption || '').trim(),
    media,
    meta,
    messageId: u.message.message_id,
    replyToMessageId: u.message.reply_to_message?.message_id,
    isEdit: Boolean(u.is_edit),
    forwardFromChatId: u.message.forward_from_chat?.id != null ? String(u.message.forward_from_chat.id) : undefined,
    forwardFromTitle: u.message.forward_from_chat?.title,
    // دور ۳۸ — آلبوم
    mediaGroupId,
  }
}


// ————————————————————————————————————————————————
//  نسخهٔ ۱۲ — کانال لاگ + منوی کامل دکمه‌ای + گفتگوی پیوسته استاد↔شاگرد
// ————————————————————————————————————————————————

/**
 * کانال لاگ: هر پیامی که به ربات برسد — حتی یک نقطه — به کانال فوروارد می‌شود.
 * فوروارد کامل (نه رونوشت) تا هویت فرستنده و رسانه سالم بماند.
 * ضدرفلود: سقف ~۲۰ فوروارد در دقیقه؛ سرریز به یک پیام ترکیبی بعداً می‌رود.
 * هیچ‌وقت خطا نمی‌دهد — جریان اصلی هرگز به کانال لاگ وابسته نیست.
 */
let logBucketMinute = 0
let logBucketCount = 0
const logOverflow: string[] = []


/** توضیحِ نوع پیام برای لاگِ رویدادی — بدون هیچ محتوای خصوصی */
function logKindDesc(u: TelegramUpdate): string {
  return u.text
    ? `متن — ${u.text.length} نویسه`
    : u.media
      ? `${u.media.kind}` // عکس/صدا/سند — محتوای رسانه هرگز به بیرون نمی‌رود
      : 'رویداد'
}

export async function mirrorToLogChannel(u: TelegramUpdate): Promise<void> {
  try {
    const t = await getTelegram()
    if (!t?.botToken || !t.logChannelId) return

    // سبدِ دقیقه‌ای — سرریز را صف می‌کنیم
    const minute = Math.floor(Date.now() / 60_000)
    if (minute !== logBucketMinute) {
      logBucketMinute = minute
      logBucketCount = 0
      // تخلیهٔ صفِ سرریزِ دقیقهٔ قبل — یک پیام ترکیبی
      if (logOverflow.length > 0) {
        const batch = logOverflow.splice(0, 25)
        void tg('sendMessage', {
          chat_id: t.logChannelId,
          text: `⛔ (سقف دقیق پر بود — ${batch.length} پیام دیگر)\n` + batch.join('\n').slice(0, 3500),
        }).catch(() => {}) // ارسالِ در پس‌زمینه هرگز rejection بدون‌دست‌گیر نمی‌سازد
      }
    }
    logBucketCount++
    if (logBucketCount > 20) {
      if (logOverflow.length < 50) {
        // مرحلهٔ ۱۵ ممیزی — فقط رویداد: نام ماسک‌شده + نوع؛ متن خام هرگز
        logOverflow.push(`• ${maskPhones(u.chatName || String(u.chatId))}: ${logKindDesc(u)}`)
      }
      return
    }

    // مرحلهٔ ۱۵ ممیزی — کانال لاگ «رویداد» می‌گیرد نه محتوا: forwardMessageِ
    // متن/رسانهٔ خصوصیِ شاگرد حذف شد؛ فقط چه‌کسی/چه‌نوع/چقدر/کی + ماسک شماره
    const r = await tg('sendMessage', {
      chat_id: t.logChannelId,
      text: `• ${maskPhones(u.chatName || String(u.chatId))} [${u.chatId}] — ${logKindDesc(u)}`,
    })
    if (!r.ok && /chat not found|bot is not a member|kicked|not enough rights/i.test(r.description)) {
      // کانال لاگ از دسترس خارج شده — فقط یک رویداد ثبت می‌کنیم، اسپم نمی‌زنیم
      const lastWarn = logChannelWarnAt.get('w') || 0
      if (Date.now() - lastWarn > 6 * 3600_000) {
        logChannelWarnAt.set('w', Date.now())
        void logBotEvent({ kind: 'error', title: 'کانال لاگ پاسخ نمی‌دهد', chatId: t.logChannelId, detail: String(r.description).slice(0, 120) })
      }
    }
  } catch { /* لاگ هرگز جریان را نمی‌شکند */ }
}
const logChannelWarnAt = new Map<string, number>()




/** آیدی عددی — لمس‌برای‌کپی (از دکمهٔ 🪪 یا متن) */
async function handleMyIdCommand(u: TelegramUpdate): Promise<void> {
  await deliverPanel(
    u,
    [
      '<b>🪪 آیدی عددی تلگرام تو</b>',
      `<code>${escapeTelegramHtml(u.chatId)}</code>`,
      '',
      'روی عدد بزن تا کپی شود — این عدد را برای استاد بفرست تا اعلانهای کلاست را فعال کند.',
    ].join('\n')
  )
}

/**
 * دور ۵۳ — /whoami: ربات از دید خودش می‌گوید فرستنده کیست.
 * استاد/شاگرد/والد/ناشناس + آیدی عددی. سنجش «من تو را می‌شناسم» همین‌جاست.
 */
async function handleWhoAmI(u: TelegramUpdate, t: TelegramSettings | null): Promise<void> {
  const lines: string[] = []
  // دور ۵۴ — مالکِ کد-قفل: حتی بدون ردیف تنظیمات تلگرام شناخته می‌شود
  if (isOwnerChat(u.chatId)) {
    const teacherName = await getTeacherName()
    lines.push(`<b>👤 تو ${escapeTelegramHtml(teacherName)} هستی — استاد من و مالک کلاس.</b>`)
    lines.push('اعلان تکالیف و نمره‌ها و پیام شاگردها همینجا پیش تو می‌آید. 🧑‍🏫')
    lines.push('<i>شناسایی تو در کدِ خودِ ربات قفل شده و هیچ‌وقت عوض نمی‌شود.</i>')
  } else if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    const teacherName = await getTeacherName()
    lines.push(`<b>👤 تو ${escapeTelegramHtml(teacherName)} هستی — استاد من.</b>`)
    lines.push('اعلان تکالیف و نمره‌ها و پیام شاگردها همینجا پیش تو می‌آید. 🧑‍🏫')
  } else {
    const student = await db.student.findFirst({
      where: { telegramChatId: u.chatId, archived: false },
      select: { name: true },
    })
    if (student) {
      lines.push(`<b>👤 تو ${escapeTelegramHtml(student.name)} هستی — شاگرد کلاس.</b>`)
    } else {
      const kids = await db.student.findMany({
        where: { parentChatId: u.chatId, archived: false },
        select: { name: true },
        take: 5,
      })
      if (kids.length > 0) {
        lines.push(`<b>👤 تو والدِ ${escapeTelegramHtml(kids.map((k) => k.name).join(' و '))} هستی.</b>`)
      } else {
        lines.push('<b>👤 هنوز تو را نشناخته‌ام.</b>')
        lines.push('اگر شاگردی: کد اتصال کلاست را با /start بفرست. اگر استادی: کد شناسایی استاد را از پنل بگیر و همینجا بفرست.')
      }
    }
  }
  lines.push('')
  lines.push(`<code>${escapeTelegramHtml(u.chatId)}</code>`)
  await deliverPanel(u, lines.join('\n'))
}

/**
 * دور ۴۱ — دستور /drive (فقط استاد):
 *  • وصل نیست → لینک اتصال گوگل (کلیدها داخل کد) همین‌جا می‌رسد؛
 *    با یک ضربه به گوگل اجازه می‌دهد و کل جریان (بکاپ/تکالیف/درایو شاگردها) روشن می‌شود.
 *  • وصل است → آزمایش زندهٔ توکن تازه‌سازی.
 */
async function handleDriveCommand(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    await sendTelegramHtml(u.chatId, '☁️ این دستور فقط برای استاد است.')
    return
  }
  const { getDrive, getPublicBaseUrl } = await import('./settings')
  const drive = await getDrive()
  if (!drive?.clientId || !drive.clientSecret) {
    await sendTelegramHtml(u.chatId, '☁️ کلیدهای گوگل نه در کد و نه در تنظیمات پیدا شدند.')
    return
  }
  if (drive.refreshToken) {
    try {
      const { getAccessToken } = await import('./drive')
      await getAccessToken(drive)
      await sendTelegramHtml(
        u.chatId,
        '☁️ <b>اتصال گوگل درایو سالم است ✅</b>\nبکاپ‌ها و تکالیف بچه‌ها روی درایو خودت ذخیره می‌شوند.'
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      await sendTelegramHtml(
        u.chatId,
        [
          '☁️ اتصال درایو زنده نیست 🙈',
          'از پنل ← تنظیمات ← «اتصال به گوگل درایو» دوباره اجازه بده.',
          `<i>${escapeTelegramHtml(String(msg).slice(0, 100))}</i>`,
        ].join('\n')
      )
    }
    return
  }
  // وصل نیست → لینک اتصال (redirect_uri = آدرس عمومی ثبت‌شده در گوگل)
  try {
    const { buildAuthUrl } = await import('./drive')
    const base = (await getPublicBaseUrl()) || 'https://daftar-kelas-md6f.zai-ai.site'
    const url = buildAuthUrl(drive, base)
    await sendTelegramHtml(
      u.chatId,
      [
        '☁️ <b>اتصال گوگل درایو</b>',
        '',
        'کلیدها از قبل داخل کد آماده‌اند — فقط دکمهٔ زیر را بزن، به حساب گوگل خودت اجازه بده و تمام:',
        'بعد از اجازه، بکاپ‌ها و تکالیف بچه‌ها روی درایو خودت ذخیره می‌شوند.',
      ].join('\n'),
      { keyboard: [[{ text: '☁️ اتصال به گوگل درایو', url }]] }
    )
  } catch (e) {
    console.warn('[telegram] /drive error', e)
    await sendTelegramHtml(u.chatId, '☁️ ساخت لینک اتصال الان نشد — از پنل ← تنظیمات دوباره تلاش کن.')
  }
}

/** راهنما (دکمه‌ای — فاز پنل‌ها: فهرست دستورها حذف شد، همه‌چیز از 🏠 خانه) */
async function handleHelpCommand(u: TelegramUpdate): Promise<void> {
  const teacherName = await getTeacherName()
  const bot = await getBotUsername()
  const botLine = bot ? `@${bot}` : 'ربات کلاس'
  const who = await whoIsChat(u.chatId)
  const connected = who
    ? who.role === 'student'
      ? `\n✅ تو به‌عنوان شاگرد فعال هستی (${escapeTelegramHtml(who.name)})`
      : `\n✅ تو به‌عنوان والد فعال هستی (${escapeTelegramHtml(who.kids.map((k) => k.name).join('، '))})`
    : ''
  await deliverPanel(
    u,
    [
      `سلام! من ${escapeTelegramHtml(botLine)} هستم — دستیار کلاس اسپانیاییِ ${escapeTelegramHtml(teacherName)}.`,
      connected,
      '',
      '<b>همهٔ کارها دکمه‌ای‌اند — از 🏠 خانه شروع کن:</b>',
      '• 📚 تکالیف: چک‌لیست، تایمر، درخواست تمدید و تحویل فایل/عکس/ویس',
      '• 📅 کلاس‌ها: وقت بعدی، تقویم و تایید جابه‌جایی',
      '• 📖 مطالعه: متن روزانه (با فیدبک AI)، فلش‌کارت لغات، آزمون و کتابخانه',
      '• 💳 مالی: بدهی و ثبت پرداخت با رسید',
      '• 📊 من: پیشرفت، نمودار، حضور و یادداشت‌ها',
      '• ⚙️ تنظیمات: حالت سکوت، پنل وب و گوگل درایو',
      '',
      'پیام آزادت هم مستقیم به استاد می‌رسد.',
      '',
      `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
    ].filter((x) => x !== undefined && x !== '').join('\n')
  )
}

/** /start بدون کد — خوش‌آمد شخصی‌سازی‌شده (غریبه‌ها در گیتِ ورود جواب خودشان را گرفته‌اند) */
async function handleStartNoCode(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (who) {
    const name = who.role === 'student' ? who.name : who.kids.map((k) => k.name).join('، ')
    await sendTelegramHtml(
      u.chatId,
      `سلام ${escapeTelegramHtml(name)} 👋\nفعال هستی و همهچیز مرتب است — منوی دکمه‌ای زیر همهٔ کارها را دارد.`,
      { keyboard: await menuKeyboardFor(u.chatId) }
    )
    return
  }
  // دور ۵۴ — خودِ مالک: شناسایی کد-قفل، بدون هیچ شرط و بدون DB
  if (isOwnerChat(u.chatId)) {
    await rememberSeenChat(u, 'استاد')
    await sendTelegramHtml(
      u.chatId,
      'سلام <b>استاد</b> عزیز 👋\nمن شما را می‌شناسم — این گفتگو برای همیشه «گفتگوی استاد» من است و هیچ چیزی نمی‌تواند آن را تغییر دهد.\nاعلان تکالیف و نمره‌ها، پیام شاگردها و همهٔ پنل مدیریت همین‌جا می‌آید.\n\n<i>مطمئن می‌خواهی باشی؟</i> <code>/whoami</code> بفرست.',
      { keyboard: await menuKeyboardFor(u.chatId) }
    )
    return
  }
  // خودِ استاد یا چنل کلاس
  await sendTelegramHtml(
    u.chatId,
    'سلام استاد 👋 ربات کلاس آماده است — اعلان‌ها همین‌جا می‌رسند و همه‌ٔ کارهای مدیریت هم دکمه‌ای‌اند.',
    { keyboard: await menuKeyboardFor(u.chatId) }
  )
}

/** کد اتصال نامعتبر — پاسخ مفید به فرستنده */
async function replyUnknownCode(u: TelegramUpdate, code: string): Promise<void> {
  await rememberSeenChat(u)
  try {
    await sendTelegramHtml(
      u.chatId,
      [
        `این کد اتصال (<code>${escapeTelegramHtml(code)}</code>) در کلاس پیدا نشد 🤔`,
        'کد تازه را از استاد بگیر، یا آیدی عددی‌ات را برایش بفرست تا خودش در پروفایلت ثبت کند:',
        `<code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n')
    )
  } catch { /* اختیاری */ }
}

/**
 * پردازش یک آپدیت:
 *  /start <token>        → شاگرد (لینک صفحهٔ شاگرد)
 *  /start p-<parentToken> → والدِ همان شاگرد (لینک صفحهٔ والد)
 *  /start f-<familyKey>   → والدِ همهٔ فرزندانِ یک خانواده
 *  /link <code>           → همان /start با کد (برای وقتی ربات از قبل باز است)
 *  /myid                 → پاسخ خودکار آیدی عددی (برای دادن به استاد)
 *  /tareas | /tasks       → تکالیف بازِ فرستنده
 *  /clase                → کلاس بعدی + تایید وقت
 *  /help یا /start خالی  → راهنما (+ آیدی عددی + دکمه‌ها)
 *  دکمهٔ شیشه‌ای          → دستورها + جریان‌های تعاملی (تایید وقت / زمان تکلیف)
 *  پاسخِ پرسشِ باز       → عدد دقیقه (زمان تکلیف) یا متن پیشنهاد وقت
 *  متن آزادِ وصل‌شده     → فوروارد به استاد
 *  غریبه (آیدی ثبت‌نشده) → فقط آیدی عددی خودش (۲۴ ساعت یک‌بار) — ربات برای او خاموش است
 */
export async function processUpdate(u: TelegramUpdate): Promise<{ matched: string | null }> {
  if (!markProcessed(u.updateId)) return { matched: null }

  // ——— دور ۵۴ — ارسال چندفایلی در حالت Poll هم مثل وب‌هوک ———
  // مسیر وب‌هوک (telegram-ha) پیش از پردازش، pending چندفایلی را چک می‌کند؛
  // مسیر Poll این چک را نداشت و رسانه‌های شاگردِ در-جریانِ چندفایلی به مسیر
  // تک‌فایلی می‌رفت. دستورها (متن با «/») همیشه رد می‌شوند تا /cancel و /menu کار کنند.
  if (!u.isCallback) {
    try {
      const sm = await import('./submission-multi')
      if (u.media && (await sm.checkPendingSubmission(u))) return { matched: 'mf' }
      if (u.text && !u.text.startsWith('/') && (await sm.checkPendingSubmissionText(u))) return { matched: 'mf' }
    } catch { /* ماژول اختیاری است */ }
  }

  // ——— کانال لاگ (نسخهٔ ۱۲): هر پیام کاربر — حتی یک نقطه — به کانال می‌رود ———
  if (!u.isCallback) void mirrorToLogChannel(u)

  // ——— دکمهٔ شیشه‌ای: اول چرخشِ «در حال بارگذاری» بسته شود، بعد محتوا ———
  if (u.isCallback) {
    const data = u.text
    // دور ۶۳ (بهینه‌سازی مسیر داغ): تنظیمات ربات برای کلِ زنجیرهٔ دکمه‌ها «یک‌بار»
    // خوانده می‌شود. قبلاً هر گیت جداگانه getTelegram() می‌زد — تا ۹ خواندن و
    // ۹ شیءِ تازه در یک ضربه (کشِ ۶۰ثانیه‌ای settings مقدار را پایدار نگه می‌دارد).
    const tCb = await getTelegram()
    // ——— دور ۶۳ — پنل تشخیص (dbg): فقط مالک/استاد — همان گزارش سلامت از داخل ربات ———
    if (data === 'dbg') {
      const isOwner = isOwnerChat(u.chatId) || (tCb?.teacherChatId && u.chatId === tCb.teacherChatId)
      if (!isOwner) { void answerCallback(u, '🔒 فقط استاد'); return { matched: null } }
      void answerCallback(u, 'در حال جمع‌آوری…')
      try {
        const d = await botDiagnostics()
        await deliverPanel(u, renderDebugPanel(d), [[{ text: '🔄 به‌روزرسانی', callbackData: 'dbg' }]])
      } catch (e) {
        console.warn('[telegram] dbg panel failed', e)
        await sendTelegramHtml(u.chatId, '⚠️ جمع‌آوری سلامت الان ممکن نشد — یک بار دیگر /debug بفرست.')
      }
      return { matched: null }
    }
    // دکمه‌های بی‌کنش (noop) — فقط چرخشِ «در حال بارگذاری» بسته شود (نسخهٔ ۲۸)
    if (data === 'noop') { void answerCallback(u); return { matched: null } }
    // /myid برای همه باز است — پلِ فعال‌سازیِ شاگرد جدید (عددش را برای استاد می‌فرستد)
    if (data === 'myid') { void answerCallback(u); await handleMyIdCommand(u); return { matched: null } }
    // ——— منوی تو در تو (نسخهٔ ۱۴): mn:<page> | دسترسی‌ها pt: | تست AI ———
    // دور ۵۵ — جراحیِ دکمه‌های مرده (شمارهٔ ۱):
    //  • صفحه‌های با آندرلاین (bstudent_sessions/bstudent_tasks) هرگز match نمی‌شدند
    //  • آرگومانِ چندبخشی (bsessset:<id>:<status>) به‌خاطر $ پایانی رد می‌شد
    // گروه صفحه حالا [a-z][a-z0-9_]* است و آرگومان اجازهٔ «:» دارد
    // (bot-menu برای bsessset آرگومان را خودش با split(':') باز می‌کند).
    const mnm = /^mn:([a-z][a-z0-9_]*)(?::([A-Za-z0-9_:-]+))?$/.exec(data)
    if (mnm) {
      // دور ۱: حرکت در منو یعنی کاربر از فلوی نیمه‌کاره منصرف شده — وضعیت گفتگوی
      // قدیمی (مثل «دلیل غیبت را بنویس») پاک می‌شود تا پیام آزاد بعدی ثبت غیبت نشود.
      dropConversation(u.chatId)
      const { handleMenuCallback } = await import('./bot-menu')
      await handleMenuCallback(u, mnm[1], mnm[2])
      return { matched: null }
    }
    // ——— گوگل درایو شخصی شاگرد (نسخهٔ ۱۵): قطع اتصال ———
    if (data === 'gdrive:disconnect') {
      const { handleDriveDisconnect } = await import('./bot-menu')
      await handleDriveDisconnect(u)
      return { matched: null }
    }
    const ptm = /^pt:([A-Za-z0-9_-]+):([a-z]+)$/.exec(data)
    if (ptm) {
      if (tCb?.teacherChatId && u.chatId === tCb.teacherChatId) {
        const { handlePermToggle } = await import('./bot-menu')
        await handlePermToggle(u, ptm[1], ptm[2])
      } else void answerCallback(u, '🔒 فقط استاد')
      return { matched: null }
    }
    const ptam = /^ptall:([A-Za-z0-9_-]+):(on|off)$/.exec(data)
    if (ptam) {
      if (tCb?.teacherChatId && u.chatId === tCb.teacherChatId) {
        const { handlePermAll } = await import('./bot-menu')
        await handlePermAll(u, ptam[1], ptam[2] === 'on')
      } else void answerCallback(u, '🔒 فقط استاد')
      return { matched: null }
    }
    // ——— فاز پنل‌ها: قابلیت‌های ربات — روشن/خاموش (فقط استاد) ———
    const ftm = /^ft:([a-z]+)$/.exec(data)
    if (ftm) {
      if (tCb?.teacherChatId && u.chatId === tCb.teacherChatId) {
        const { handleFeatureToggle } = await import('./bot-menu')
        await handleFeatureToggle(u, ftm[1])
      } else void answerCallback(u, '🔒 فقط استاد')
      return { matched: null }
    }
    // دکمه‌های اصلی فقط برای اعضای ثبت‌شدهٔ کلاس (mn:aiprobe بالا در handleMenuCallback اداره می‌شود)
    if (data === 'tasks' || data === 'help' || data === 'clase') {
      if (await chatAuthorized(u.chatId)) {
        if (data === 'tasks' && (await permGateChat(u, 'tasks'))) return { matched: null }
        if (data === 'clase' && (await permGateChat(u, 'clase'))) return { matched: null }
        // فاز پنل‌ها: دکمه‌های قدیمی به همان صفحه‌های mn: می‌روند تا در همان
        // پیام ویرایش شوند — نه اینکه هر بار پنل/پیام تازه ساخته شود
        void answerCallback(u)
        dropConversation(u.chatId)
        const { handleMenuCallback } = await import('./bot-menu')
        await handleMenuCallback(u, data)
      } else {
        void answerCallback(u, '🔒 فقط برای شاگردان کلاس فعال است')
        await rememberSeenChat(u)
        await replyStrangerGate(u)
      }
      return { matched: null }
    }
    // ——— نسخهٔ ۴: پیشرفت و نمودار ———
    if (data === 'progreso') { if (await permGateChat(u, 'progreso')) return { matched: null }; void answerCallback(u); await handleProgresoCommand(u); return { matched: null } }
    if (data === 'grafica') { if (await permGateChat(u, 'progreso')) return { matched: null }; void answerCallback(u, 'در حال رسم نمودار…'); await handleGraficaCommand(u); return { matched: null } }
    // ——— منوی کامل دکمه‌ای (نسخهٔ ۱۲) — همهٔ دستورها دکمه شیشه‌ای دارند ———
    if (data === 'asistencia') { if (await permGateChat(u, 'progreso')) return { matched: null }; void answerCallback(u); await handleAsistenciaCommand(u); return { matched: null } }
    if (data === 'notas') { if (await permGateChat(u, 'notas')) return { matched: null }; void answerCallback(u); await handleNotasCommand(u); return { matched: null } }
    if (data === 'silencio') { void answerCallback(u); await handleSilencioCommand(u); return { matched: null } }
    // دکمه‌های سریع حالت سکوت (نسخهٔ ۲۶)
    const silq = /^silencio:(\d+)$/.exec(data)
    if (silq) {
      void answerCallback(u, 'اعمال شد')
      u.text = `/silencio ${silq[1]}`
      await handleSilencioCommand(u)
      return { matched: null }
    }
    // ——— فاز پنل‌ها: نکتهٔ تازه / پاک‌کردن نکته‌ها — دکمه‌های صفحهٔ یادداشت‌ها ———
    if (data === 'notanew') {
      void answerCallback(u)
      const who = await whoIsChat(u.chatId)
      if (!who || who.role !== 'student') {
        void answerCallback(u, 'دفترچهٔ نکات برای شاگردهاست 🙏')
        return { matched: null }
      }
      dropConversation(u.chatId)
      setConversation(u.chatId, 'student_note', '')
      await deliverPanel(u, '📝 <b>نکتهٔ تازه</b>\n\nنکته‌ات را همین‌جا بنویس — در دفترچهٔ‌ات ذخیره می‌شود.', backRow('me'))
      return { matched: null }
    }
    if (data === 'notaswipe') {
      void answerCallback(u, 'پاک شد')
      const who = await whoIsChat(u.chatId)
      if (who?.role === 'student') {
        await db.studentNote.deleteMany({ where: { studentId: who.id } })
        await deliverPanel(u, 'همهٔ نکته‌هایت پاک شد 🧹', backRow('me'))
      }
      return { matched: null }
    }
    if (data === 'biblioteca') { if (await permGateChat(u, 'biblioteca')) return { matched: null }; void answerCallback(u); await handleBibliotecaCommand(u, ''); return { matched: null } }
    if (data === 'entregar') { if (await permGateChat(u, 'tasks')) return { matched: null }; void answerCallback(u); await handleEntregarCommand(u); return { matched: null } }
    if (data === 'menu:main' || data === 'menu:more') {
      void answerCallback(u)
      // نسخهٔ ۲۸: همان پیام ویرایش می‌شود (نه پیام تازه) — اگر ویرایش ممکن نشد، منوی تازه می‌آید
      const target = data === 'menu:main' ? 'home' : 'me'
      dropConversation(u.chatId)
      try {
        const { handleMenuCallback } = await import('./bot-menu')
        await handleMenuCallback(u, target)
      } catch (e) {
        console.warn('[telegram] menu edit-in-place failed — fallback to renderMenu', e)
        const { renderMenu } = await import('./bot-menu')
        await renderMenu(u, target)
      }
      return { matched: null }
    }
    // ——— دور ۳۵ (چت v2): اینباکس گفتگوهای استاد ———
    if (data === 'chatinbox') {
      if (!tCb?.teacherChatId || u.chatId !== tCb.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u)
      await handleChatInbox(u)
      return { matched: null }
    }
    // بازکردن گفتگوی یک شاگرد از اینباکس: chopen:<studentId>
    const chom = /^chopen:(.+)$/.exec(data)
    if (chom) {
      if (!tCb?.teacherChatId || u.chatId !== tCb.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u)
      await handleChatOpen(u, chom[1])
      return { matched: null }
    }
    // پاسخ سریع استاد: qr:<studentId>:<idx> — جواب‌های آمادهٔ پرتکرار
    const qrm = /^qr:(.+):(\d+)$/.exec(data)
    if (qrm) {
      if (!tCb?.teacherChatId || u.chatId !== tCb.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u, 'فرستاده شد ✈️')
      await handleQuickReply(u, qrm[1], parseInt(qrm[2], 10))
      return { matched: null }
    }
    // رسید خواندن از سمت شاگرد: chseen (شاگرد گفتگو را باز کرد → پیام‌های استاد خوانده شد)
    if (data === 'chseen') {
      const who = await whoIsChat(u.chatId)
      if (who?.role === 'student') {
        try {
          await db.chatMessage.updateMany({
            where: { studentId: who.id, sender: 'teacher', readByStudent: false },
            data: { readByStudent: true },
          })
        } catch { /* بی‌صدا */ }
      }
      void answerCallback(u, 'خوانده شد')
      return { matched: null }
    }
    // ——— گفتگوی پیوستهٔ استاد↔شاگرد (نسخهٔ ۱۲) — پایان/ادامه فقط با استاد ———
    if (data === 'teacher_chat_end') {
      if (!tCb?.teacherChatId || u.chatId !== tCb.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u, 'گفتگو پایان یافت')
      await clearTeacherReplyTarget()
      dropConversation(u.chatId)
      await sendTelegramHtml(u.chatId, '✅ گفتگو پایان یافت. برای شروع گفتگوی تازه از «👥 شاگردها» شاگرد را انتخاب کن.', { keyboard: teacherMenuButtons() })
      return { matched: null }
    }
    if (data === 'menu:chatcontinue') {
      if (!tCb?.teacherChatId || u.chatId !== tCb.teacherChatId) {
        void answerCallback(u, '🔒 فقط استاد')
        return { matched: null }
      }
      void answerCallback(u)
      const target = await getTeacherReplyTarget()
      if (target) {
        setConversation(u.chatId, 'teacher_reply', target.chatId)
        await sendTelegramHtml(u.chatId, `✍️ متن پیام برای <b>${escapeTelegramHtml(target.name)}</b> را بفرست — گفتگو ادامه دارد.`)
      } else {
        await sendTelegramHtml(u.chatId, 'گفتگویی باز نیست — از «👥 شاگردها» شاگرد را انتخاب کن.', { keyboard: teacherMenuButtons() })
      }
      return { matched: null }
    }
    // ——— ثبت کانال لاگ با فوروارد از کانال (نسخهٔ ۱۲) ———
    const lset = /^logchset:(.+)$/.exec(data)
    if (lset) {
      void answerCallback(u, 'در حال ثبت…')
      if (!tCb?.teacherChatId || u.chatId !== tCb.teacherChatId) { void answerCallback(u, '🔒 فقط استاد'); return { matched: null } }
      const ch = lset[1]
      const test = await tg('sendMessage', { chat_id: ch, text: '✅ این کانال به‌عنوان «کانال لاگ» دفتر کلاس ثبت شد — از همین لحظه همهٔ پیام‌های کاربران (حتی یک نقطه) اینجا فوروارد می‌شود.' })
      if (test.ok) {
        await saveTelegram({ logChannelId: ch })
        await sendTelegramHtml(u.chatId, '✅ کانال لاگ ثبت شد. پیام‌ها از همین حالا فوروارد می‌شوند.', { keyboard: teacherMenuButtons() })
      } else {
        await sendTelegramHtml(u.chatId, `ثبت نشد: <code>${escapeTelegramHtml(test.description.slice(0, 140))}</code>\n<i>اول ربات را ادمین کانال کن، بعد دوباره امتحان کن.</i>`, { keyboard: teacherMenuButtons() })
      }
      return { matched: null }
    }
    if (data === 'logchno') { void answerCallback(u); return { matched: null } }
    const calm = /^cal:(-?\d+)$/.exec(data)
    if (calm) { void answerCallback(u); await handleCalCommand(u, parseInt(calm[1], 10)); return { matched: null } }
    // ——— جزئیات تکلیف + چک‌لیست تعاملی (۱۴/۱۸) ———
    const tkm = /^tk:(.+)$/.exec(data)
    if (tkm) { void answerCallback(u, '…'); await handleTaskDetailCallback(u, tkm[1]); return { matched: null } }
    const tkim = /^tki:(.+)$/.exec(data)
    if (tkim) { await handleItemToggleCallback(u, tkim[1]); return { matched: null } }
    // ——— تایمر تمرین (۱۶) ———
    const tts = /^ttstart:(.+)$/.exec(data)
    if (tts) { void answerCallback(u, 'تایمر شروع شد ⏱'); await handleTimerStart(u, tts[1]); return { matched: null } }
    const ttp = /^ttstop:(.+)$/.exec(data)
    if (ttp) { void answerCallback(u, 'در حال ثبت…'); await handleTimerStop(u, ttp[1]); return { matched: null } }
    // ——— درخواست تعویق مهلت (۱۷) ———
    const exm = /^treqext:(.+)$/.exec(data)
    if (exm) { void answerCallback(u); await handleExtRequestCallback(u, exm[1]); return { matched: null } }
    const exok = /^extok:(.+):(\d+)$/.exec(data)
    if (exok) { void answerCallback(u, 'مهلت تمدید شد ✅'); await handleExtDecision(u, exok[1], parseInt(exok[2], 10), true); return { matched: null } }
    const exno = /^extno:(.+)$/.exec(data)
    if (exno) { void answerCallback(u, 'رد شد'); await handleExtDecision(u, exno[1], 0, false); return { matched: null } }
    // ——— تحویل از تلگرام (۱۳) ———
    const entm = /^ent:(.+)$/.exec(data)
    if (entm) { void answerCallback(u); await handleEntregarPick(u, entm[1]); return { matched: null } }
    // ——— ارسال منبع کتابخانه (۷۷) ———
    const resm = /^res:(.+)$/.exec(data)
    if (resm) { void answerCallback(u, 'در حال ارسال فایل…'); await handleResourceSend(u, resm[1]); return { matched: null } }
    // ——— نسخهٔ ۳۳: فایل آزاد شاگرد → استاد (رسانهٔ در انتظار، بدون تکلیف) ———
    if (data === 'ff:1') {
      void answerCallback(u, 'در حال ارسال به استاد…')
      const who = await whoIsChat(u.chatId)
      if (!who || who.role !== 'student') {
        void answerCallback(u, '🔒 فقط برای شاگردها')
        return { matched: null }
      }
      const media = takePendingMedia(u.chatId)
      if (!media) {
        await deliverPanel(u, 'فایلی در انتظار نیست — اول فایل را بفرست، بعد این دکمه را بزن.')
        return { matched: null }
      }
      await sendFreeMediaToTeacher(u, who, media)
      return { matched: null }
    }
    // ——— پاسخ سریع استاد (۵۵) ———
    const repm = /^reply:(.+)$/.exec(data)
    if (repm) { void answerCallback(u); await handleReplyCallback(u, repm[1]); return { matched: null } }
    // ——— نظرسنجی پایان جلسه (۳۱) ———
    const fbm = /^fb([1-5]):(.+)$/.exec(data)
    if (fbm) { void answerCallback(u, 'ثبت شد ⭐'); await handleSurveyRating(u, parseInt(fbm[1], 10), fbm[2]); return { matched: null } }
    const fbqm = /^fbq:(.+)$/.exec(data)
    if (fbqm) {
      void answerCallback(u)
      const session = await db.session.findUnique({ where: { id: fbqm[1] }, include: { student: true } })
      if (session && (await isChatAllowedForStudent(u.chatId, session.student))) {
        setConversation(u.chatId, 'session_feedback', session.id)
        await sendTelegramHtml(u.chatId, 'نظرت را همین‌جا بنویس ✍️')
      }
      return { matched: null }
    }
    // ——— نظرسنجی خودکار پس از کلاس (نسخهٔ ۲۵): «برگزار نشد» → خبر به استاد ———
    const fbnm = /^fbno:(.+)$/.exec(data)
    if (fbnm) {
      void answerCallback(u, 'ثبت شد')
      const session = await db.session.findUnique({ where: { id: fbnm[1] }, include: { student: true } })
      if (session && (await isChatAllowedForStudent(u.chatId, session.student))) {
        await db.session.update({ where: { id: session.id }, data: { status: 'canceled' } }).catch(() => {})
        void notifyTeacher(`❌ <b>${escapeTelegramHtml(session.student.name)}</b> گفت کلاسِ «${escapeTelegramHtml((session.topics || '').slice(0, 60))}» (${formatJalali(session.date)}) برگزار نشده است.\nاگر واقعاً برگزار شده، از پنل دوباره ثبتش کن.`, { event: 'absence' }).catch(() => {})
        await deliverPanel(u, 'اطلاع رسانی شد ✅\nاگر کلاس بعداً برگزار شود، استاد خودش دوباره ثبت می‌کند.')
        void logBotEvent({ kind: 'survey', title: `کلاس برگزار نشد: ${session.student.name}`, studentId: session.studentId, detail: (session.topics || '').slice(0, 100) })
      }
      return { matched: null }
    }
    // تایید وقت کلاس: scon (تایید) | srej (رد+دلیل) | sprop (پیشنهاد زمان)
    const sm = /^s(con|rej|prop):(.+)$/.exec(data)
    if (sm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleSessionCallback(u, sm[1] as 'con' | 'rej' | 'prop', sm[2])
      return { matched: null }
    }
    // ——— دور ۵۴ — تایید زمان جبرانیِ پیشنهادی: mkup:<sessionId>:<ISO> ———
    // شاهدِ باگ «دکمه پیدا نشد»: دکمه‌های mkup از یادآور هوشمند (پیشنهاد خودکار
    // زمان جبرانی) فرستاده می‌شد ولی هیچ هندلری برایش وجود نداشت — هر ضربه
    // «این دکمه دیگر معتبر نیست» می‌گرفت. حالا اینجا رسیده و کارش ساخته شده.
    const mkupm = /^mkup:([^:]+):(.+)$/.exec(data)
    if (mkupm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleMakeupConfirm(u, mkupm[1], mkupm[2])
      return { matched: null }
    }
    // زمانِ تکلیف: ttime (پرسش) | tmin (دکمهٔ سریع) | tcustom (عدد دلخواه)
    const tm = /^t(time|min|custom):(.+)$/.exec(data)
    if (tm) {
      void answerCallback(u, tm[1] === 'min' ? 'در حال ثبت…' : '…')
      await handleTaskTimeCallback(u, tm[1] as 'time' | 'min' | 'custom', tm[2])
      return { matched: null }
    }
    // ——— فاز ۲ (دور ۵۷) — زمانِ تمرینِ «پس از کلاس» — stime / smin / scustom ———
    // دکمهٔ «⏱ ثبت زمان تمرین» در پیگیری پس از کلاس (یادآور پیشرفته) از قبل با
    // ttime:<sessionId> فرستاده می‌شد — هندلرِ ttime شناسه را taskId می‌پنداشت،
    // تکلیفی پیدا نمی‌شد و نتیجه هم نادیده گرفته می‌شد: دکمهٔ کاملاً بی‌صدا.
    // حالا پیشوندِ مستقلِ جلسه دارد و ثبتش مستقل از تکلیف است.
    const stm = /^stime:(.+)$/.exec(data)
    if (stm) {
      void answerCallback(u, '…')
      await handleSessionTimeCallback(u, stm[1])
      return { matched: null }
    }
    const smnm = /^smin:([^:]+):(\d+)$/.exec(data)
    if (smnm) {
      void answerCallback(u, 'در حال ثبت…')
      await handleSessionTimeCallback(u, smnm[1], Number(smnm[2]))
      return { matched: null }
    }
    const scm = /^scustom:(.+)$/.exec(data)
    if (scm) {
      void answerCallback(u)
      await handleSessionTimeCustomPrompt(u, scm[1])
      return { matched: null }
    }
    // ——— نسخهٔ ۵: تایید پرداخت، فلش‌کارت، AI، منوی استاد ———
    try {
      const v5c = await import('./telegram-v5')
      if (await v5c.handleV5Callback(u, data)) return { matched: null }
    } catch (e) {
      console.warn('[v5 callback]', e)
    }
    // ——— نسخهٔ ۳۲: تیکت — ثبت (شاگرد) + مدیریت (استاد) + اعلان‌های شخصی شاگرد ———
    if (data === 'tick:new' || /^tick:(go|view|reply|close):/.test(data) || data === 'tick:x' || /^np(all)?:/.test(data)) {
      const tkts = await import('./telegram-tickets')
      if (data === 'tick:new') await tkts.ticketStart(u)
      else if (data === 'tick:x') await tkts.ticketCancel(u)
      else if (data === 'np:screen') await tkts.studentNotifScreen(u)
      else if (/^np:([a-zA-Z]+)$/.test(data)) await tkts.handleStudentNotifToggle(u, data.slice(3))
      else if (data === 'npall:on') await tkts.handleStudentNotifAll(u, true)
      else if (data === 'npall:off') await tkts.handleStudentNotifAll(u, false)
      else {
        const tkm2 = /^tick:(go|view|reply|close):(.*)$/.exec(data)
        if (tkm2) {
          if (tkm2[1] === 'go') await tkts.ticketsScreen(u, tkm2[2])
          else if (tkm2[1] === 'view') await tkts.ticketView(u, tkm2[2])
          else if (tkm2[1] === 'reply') await tkts.ticketReplyPrompt(u, tkm2[2])
          else await tkts.ticketClose(u, tkm2[2])
        }
      }
      return { matched: null }
    }
    // انتخاب موضوع/فوریت/اهمیت تیکت (شاگرد)
    const tkt = /^(tks|tku|ticki):([a-z]+)$/.exec(data)
    if (tkt) {
      const tkts = await import('./telegram-tickets')
      if (tkt[1] === 'tks') await tkts.ticketPickSubject(u, tkt[2])
      else if (tkt[1] === 'tku') await tkts.ticketPickUrgency(u, tkt[2])
      else await tkts.ticketPickImportance(u, tkt[2])
      return { matched: null }
    }
    // ——— نسخهٔ ۳۲: ماتریس اعلان استاد (tn:<key>) ———
    const tnp = /^tn:([a-zA-Z]+)$/.exec(data)
    if (tnp) {
      const tkts = await import('./telegram-tickets')
      await tkts.handleTeacherNotifToggle(u, tnp[1])
      return { matched: null }
    }
    // ——— دور ۴۱: نظرسنجی ثبت‌نام دوره — امتیاز شاگرد (csr:<n>:<id>) ———
    const csr = /^csr:(\d):([a-zA-Z0-9]+)$/.exec(data)
    if (csr) {
      await handleCourseSurveyRating(u, Number(csr[1]), csr[2])
      return { matched: null }
    }
    // ——— دور ۴۱: گزارش نظرسنجی‌های ثبت‌نام برای استاد (csmenu) ———
    if (data === 'csmenu') {
      await handleCourseSurveyReport(u)
      return { matched: null }
    }
    // ——— دور ۴۱: دکمهٔ ☁️ درایو در منوی استاد — وضعیت/لینک اتصال ———
    if (data === 'driveck') {
      void answerCallback(u)
      await handleDriveCommand(u)
      return { matched: null }
    }
    // ——— نسخهٔ ۶: پنل مدیریت استاد در ربات (شاگرد/کلاس/تکلیف/پرداخت/نمره) ———
    try {
      const v6c = await import('./telegram-v6')
      if (await v6c.handleV6Callback(u, data)) return { matched: null }
    } catch (e) {
      console.warn('[v6 callback]', e)
    }
    // دور ۱: callback ناشناس همیشه جواب می‌گیرد — قبلاً ساعت‌شنیِ تلگرام تا تایم‌اوت
    // می‌چرخید (دکمهٔ مرده = تجربهٔ «کار نمی‌کند»)
    console.warn('[telegram] unmatched callback:', u.chatId, data.slice(0, 40))
    // دور ۳۰ — دکمهٔ مرده دیگر فقط در کنسول نمی‌ماند: در رخدادهای ربات ثبت می‌شود
    // تا الگوی آن (کدام صفحه/کدام نسخهٔ کهنه) در داشبورد استاد دیده شود.
    void logBotEvent({ kind: 'unknown', title: 'دکمهٔ ناشناس (نسخهٔ کهنه یا حذف‌شده)', chatId: u.chatId, detail: data.slice(0, 80) })
    void answerCallback(u, 'این دکمه دیگر معتبر نیست')
    // ——— فاز ۲ (دور ۵۷) — fallback به منوی اصلی به‌جای رها‌کردن کاربر ———
    // «دکمه‌ای پیدا نشد» دیگر بن‌بست نیست: کاربر با همان ضربه به منوی اصلی
    // برمی‌گردد و مسیرش ادامه پیدا می‌کند (روتر خودش استاد را به thome می‌برد).
    try {
      const { handleMenuCallback } = await import('./bot-menu')
      await deliverPanel(u, 'این دکمه دیگر فعال نیست — به منوی اصلی برگشتیم 👇')
      await handleMenuCallback(u, 'home')
    } catch { /* رندر منو نباید مسیر خطا را خراب کند */ }
    return { matched: null }
  }

  // دور ۳۱ — کپشنِ رسانه دستور نیست: عکسی که کپشنش با «/» شروع می‌شود نباید
  // «دستور ناشناخته» بگیرد؛ رسانه است و مسیر تحویل/فایل را طی می‌کند.
  const isCommand = !u.media && u.text.startsWith('/')
  const m = u.text.match(/^\/(?:start|link)\s+(\S+)/i)
  const t = await getTelegram()

  // دور ۵۳ — متنِ خالیِ «t-XXXX» (بدون /start) هم کد شناسایی استاد است؛
  // گیت غریبه نباید آن را بپندارد؛ در بلوک کد اتصال رسیدگی می‌شود.
  const plainClaim = !m && !u.media ? u.text.trim().toUpperCase() : ''
  const isPlainClaim = /^T-[A-Z0-9]{4,10}$/.test(plainClaim)

  // دور ۳۱ — فرمان یعنی «از فلوی قبلی منصرف شدم»: گفتگوی باز این چت بسته
  // می‌شود تا پیام آزادِ بعدی، ناخواسته داخل فلوی فراموش‌شده نرود (شاهد: بعد از
  // «➕ نکتهٔ تازه» و یک دستورِ بین‌راه، «مرسی» به‌عنوان نکته ثبت می‌شد).
  if (isCommand) dropConversation(u.chatId)

  // ——— /myid همیشه پاسخ می‌گیرد — تنها راهِ گرفتنِ آیدی عددی برای فعال‌شدن ———
  if (/^\/(myid|id)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleMyIdCommand(u)
    return { matched: null }
  }

  // ——— دور ۵۳: /whoami — ربات از دید خودش می‌گوید فرستنده کیست ———
  if (/^\/(whoami|whois|کی‌ام)\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleWhoAmI(u, t)
    return { matched: null }
  }

  // ——— دور ۴۱: /drive — وضعیت و لینک اتصال گوگل درایو (فقط استاد) ———
  if (/^\/drive\b/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleDriveCommand(u)
    return { matched: null }
  }

  // ——— دور ۶۳: /debug — پنل تشخیصِ کاملِ ربات برای خودِ استاد داخل تلگرام ———
  // (اتصال، صف، مصرف، کندی‌ها، خطاها، حافظه، دیتابیس، زمان‌بند — همان دادهٔ
  // پنل وب، اما «همین‌جا در جیب استاد»؛ دکمهٔ به‌روزرسانی هم دارد)
  // دور ۶۴ — پسوند @botname هم پذیرفته می‌شود: تلگرام در گروه/کانال (و بعضی
  // کلاینت‌ها در خودت زدنِ دستور از منوی تکمیل خودکار) «/debug@BotUser» می‌فرستد؛
  // رجکس قبلی این را نمی‌گرفت و پنل برای همان کاربر «کار نمی‌کرد».
  if (/^\/(debug|diag|diagnose|سلامت)(?:@[A-Za-z0-9_]+)?(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    const t0 = await getTelegram()
    if (!(isOwnerChat(u.chatId) || (t0?.teacherChatId && u.chatId === t0.teacherChatId))) {
      await sendTelegramHtml(u.chatId, '🔒 گزارش سلامت فقط برای استاد است.')
      return { matched: null }
    }
    try {
      const d = await botDiagnostics()
      await sendTelegramHtml(u.chatId, renderDebugPanel(d), {
        keyboard: [[{ text: '🔄 به‌روزرسانی', callbackData: 'dbg' }]],
      })
      void logBotEvent({ kind: 'info', title: 'پنل سلامت ربات از داخل تلگرام خوانده شد', chatId: u.chatId })
    } catch (e) {
      console.warn('[telegram] /debug failed', e)
      await sendTelegramHtml(u.chatId, '⚠️ جمع‌آوری سلامت الان ممکن نشد — یک بار دیگر /debug بفرست.')
    }
    return { matched: null }
  }

  // ——— نسخهٔ ۵: دستورهای جدید (/pago /tarjetas /examen /ia /registro /menu) +
  //     گفتگوهای باز + پیام آزادِ حالت AI ———
  try {
    const v5 = await import('./telegram-v5')
    if (await v5.handleV5Text(u)) {
      await rememberSeenChat(u)
      return { matched: null }
    }
  } catch (e) {
    console.warn('[v5 text]', e)
  }

  // ——— نسخهٔ ۶: پنل مدیریت استاد (/panel) + مالی شاگرد (/finanzas) +
  //     گفتگوهای بازِ ثبت شاگرد/کلاس/تکلیف/پرداخت/نمره ———
  try {
    const v6 = await import('./telegram-v6')
    if (await v6.handleV6Text(u)) {
      await rememberSeenChat(u)
      return { matched: null }
    }
  } catch (e) {
    console.warn('[v6 text]', e)
  }

  // ——— گیتِ لیست‌سفید: ربات فقط برای اعضای ثبت‌شدهٔ کلاس فعال است ———
  // استاد آیدی عددی را در پروفایل شاگرد ثبت می‌کند و از همان لحظه همه‌چیز فعال است.
  // (کد اتصال /start مستثناست؛ خودش شاگرد/والد را وصل می‌کند)
  if (!m && !isPlainClaim && !(await chatAuthorized(u.chatId))) {
    await rememberSeenChat(u)
    await replyStrangerGate(u)
    return { matched: null }
  }

  // ——— /start یا /link با کد اتصال ———
  if (m || isPlainClaim) {
    const code = m ? m[1] : plainClaim

    // ——— دور ۵۳ — خودِ استاد: کد شناسایی t-XXXX ———
    if (/^t-/i.test(code)) {
      const claim = code.slice(2).toUpperCase()
      const expected = t?.teacherClaimCode
      if (expected && claim === expected) {
        const prevTeacherChatId = t?.teacherChatId ?? null
        await saveTelegram({ teacherChatId: u.chatId })
        await rememberSeenChat(u, 'استاد')
        const teacherName = await getTeacherName()
        const changed = prevTeacherChatId && prevTeacherChatId !== u.chatId
        try {
          await deliverPanel(
            u,
            `سلام <b>${escapeTelegramHtml(teacherName)}</b> عزیز 👋\nمن شما را شناختم — از این لحظه این گفتگو، «گفتگوی استاد» من است.\nاعلان تکالیف و نمره‌ها، پیام شاگردها و همهٔ پنل استاد همینجا می‌آید.\n\n<i>اگر خواستی مطمئن شوی:</i> <code>/whoami</code> بفرست — من می‌گویم که کی‌ای ${changed ? '\n<i>(گفتگوی استادِ قبلی جای خود را به همین گفتگو داد)</i>' : ''}`,
            await menuKeyboardFor(u.chatId)
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        void logBotEvent({
          kind: 'teacher',
          title: 'استاد در تلگرام شناسایی شد',
          chatId: u.chatId,
          detail: changed
            ? `گفتگوی استاد از ${prevTeacherChatId} به ${u.chatId} تغییر کرد — با کد شناسایی از پنل.`
            : `گفتگوی استاد با کد شناسایی از پنل قفل شد.`,
        })
        return { matched: 'استاد' }
      }
      await rememberSeenChat(u)
      await sendTelegramHtml(
        u.chatId,
        'این کد شناسایی استاد معتبر نیست 🤔\nکد تازه را از «تنظیمات ← ربات تلگرام» در پنل بگیر و همینجا بفرست.'
      )
      return { matched: null }
    }

    // والدِ شاگرد
    if (code.startsWith('p-')) {
      const parentToken = code.slice(2)
      const student = await db.student.findUnique({ where: { parentToken } })
      if (student) {
        await db.student.update({ where: { id: student.id }, data: { parentChatId: u.chatId } })
        await rememberSeenChat(u, `والدِ ${student.name}`)
        try {
          const teacherName = await getTeacherName()
          await deliverPanel(
            u,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ <b>${escapeTelegramHtml(student.name)}</b> (اسپانیایی با ${escapeTelegramHtml(teacherName)}) همینجا برایتان میآید.\n\nهمهٔ کارها دکمه‌ای‌اند — پنل زیر را ببینید 👇`,
            await menuKeyboardFor(u.chatId)
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        return { matched: `والدِ ${student.name}` }
      }
      await replyUnknownCode(u, code)
      return { matched: null }
    }

    // والدِ خانواده (همهٔ فرزندان با کلید مشترک)
    if (code.startsWith('f-')) {
      // دور ۱۴ — کلید خامِ قابل‌حدس («ahmadi») دیگر بِرِر نیست؛
      // فقط شناسهٔ مُهرخوردهٔ «ahmadi-<mac>» قبول می‌شود
      const { verifyFamilyPublicId } = await import('@/lib/family')
      const familyKey = await verifyFamilyPublicId(code.slice(2))
      const family = familyKey
        ? await db.student.findMany({ where: { familyKey, archived: false } })
        : []
      if (family.length > 0) {
        for (const child of family) {
          await db.student.update({ where: { id: child.id }, data: { parentChatId: u.chatId } })
        }
        await rememberSeenChat(u, `والدِ خانوادهٔ ${family[0].name}`)
        try {
          const teacherName = await getTeacherName()
          await deliverPanel(
            u,
            `سلام 👋\nاز این به بعد گزارش و اعلانهای کلاسِ <b>${escapeTelegramHtml(family.map((c) => c.name).join(' و '))}</b> (اسپانیایی با ${escapeTelegramHtml(teacherName)}) همینجا برایتان میآید.\n\nهمهٔ کارها دکمه‌ای‌اند — پنل زیر را ببینید 👇`,
            await menuKeyboardFor(u.chatId)
          )
        } catch { /* پیام خوش‌آمد اختیاری است */ }
        return { matched: `والدِ خانوادهٔ ${family[0].name}${family.length > 1 ? ` و ${faDigits(family.length - 1)} فرزند دیگر` : ''}` }
      }
      await replyUnknownCode(u, code)
      return { matched: null }
    }

    // خودِ شاگرد
    const student = await db.student.findUnique({ where: { token: code } })
    if (student) {
      await db.student.update({ where: { id: student.id }, data: { telegramChatId: u.chatId } })
      await rememberSeenChat(u, student.name)
      try {
        const teacherName = await getTeacherName()
        await deliverPanel(
          u,
          `سلام <b>${escapeTelegramHtml(student.name)}</b> عزیز 👋\nاز این به بعد اعلانهای تکلیف اسپانیاییِ ${escapeTelegramHtml(teacherName)} همینجا برات میآید.\n\nهمهٔ کارها دکمه‌ای‌اند — پنل زیر را ببین 👇`,
          await menuKeyboardFor(u.chatId)
        )
      } catch { /* پیام خوش‌آمد اختیاری است */ }
      return { matched: student.name }
    }
    await replyUnknownCode(u, code)
    return { matched: null }
  }

  // ——— دستورهای ربات ———

  // ——— نسخهٔ ۳۲: دستور تیکت — شاگرد تیکت تازه، استاد لیست تیکت‌ها ———
  if (/^\/(ticket|tickets|تیکت)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    dropConversation(u.chatId)
    const tkts = await import('./telegram-tickets')
    const t = await getTelegram()
    if (t?.teacherChatId && u.chatId === t.teacherChatId) await tkts.ticketsScreen(u, 'open')
    else await tkts.ticketStart(u)
    return { matched: null }
  }

  if (/^\/(tareas|tasks|homework|تکلیف|تکالیف)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'tasks')) return { matched: null }
    await handleTasksCommand(u)
    return { matched: null }
  }

  if (/^\/(clase|class|horario|کلاس)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'clase')) return { matched: null }
    await handleClaseCommand(u)
    return { matched: null }
  }

  // ——— دستورهای نسخهٔ ۴ ———
  if (/^\/(cal|calendario|تقویم)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'clase')) return { matched: null }
    // ارقام فارسی هم پذیرفته می‌شوند (مثل «/تقویم ۲»)
    const off = parseInt(
      u.text
        .replace(/^\S+\s*/, '')
        .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        .replace(/[^0-9-]/g, ''),
      10
    )
    await handleCalCommand(u, isNaN(off) ? 0 : Math.max(-6, Math.min(6, off)))
    return { matched: null }
  }

  if (/^\/(progreso|progress|پیشرفت|xp)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleProgresoCommand(u)
    return { matched: null }
  }

  if (/^\/(asistencia|حضور)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleAsistenciaCommand(u)
    return { matched: null }
  }

  if (/^\/(silencio|سکوت)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleSilencioCommand(u)
    return { matched: null }
  }

  if (/^\/(notas|یادداشت‌ها)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'notas')) return { matched: null }
    await handleNotasCommand(u)
    return { matched: null }
  }

  if (/^\/(nota|یادداشت)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'notas')) return { matched: null }
    await handleNotaCommand(u)
    return { matched: null }
  }

  if (/^\/(biblioteca|libros|کتابخانه)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'biblioteca')) return { matched: null }
    await handleBibliotecaCommand(u)
    return { matched: null }
  }

  if (/^\/(entregar|entrega|تحویل)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'tasks')) return { matched: null }
    await handleEntregarCommand(u)
    return { matched: null }
  }

  if (/^\/(grafica|grafico|نمودار)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleGraficaCommand(u)
    return { matched: null }
  }

  if (/^\/(export|خروجی)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    if (await permGateChat(u, 'progreso')) return { matched: null }
    await handleExportCommand(u)
    return { matched: null }
  }

  // ——— دور ۳۱ — /cancel: بستن همهٔ جریان‌های نیمه‌کاره (هسته + v5 + v6) ———
  if (/^\/(cancel|stop|abort|کنسل|لغو)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleCancelCommand(u)
    return { matched: null }
  }

  // ——— /menu — منوی دکمه‌ایِ متناسب با نقش (نسخهٔ ۱۲) ———
  if (/^\/(menu|menú)(\s|$)/i.test(u.text) || /^\/منو(\s|$)/u.test(u.text) || /^منوی من\s*$/i.test(u.text)) {
    await rememberSeenChat(u)
    if (!(await chatAuthorized(u.chatId))) {
      await replyStrangerGate(u)
      return { matched: null }
    }
    // دور ۱: ورود به منو، فلوی نیمه‌کارهٔ قبلی را پاک می‌کند
    dropConversation(u.chatId)
    await sendMenuMessage(u)
    return { matched: null }
  }

  if (/^\/(help|ayuda|راهنما)(\s|$)/i.test(u.text)) {
    await rememberSeenChat(u)
    await handleHelpCommand(u)
    return { matched: null }
  }

  // دور ۳۱ — باگ P0: «!u.text» رسانه‌های بی‌کپشن را می‌بلعید! عکس/ویس/فایلِ
  // بدون کپشن (متداول‌ترین حالت، به‌ویژه ویس) هرگز به مسیر تحویل نمی‌رسید و
  // به‌جایش پیام خوش‌آمد می‌آمد. متنِ خالی فقط وقتی /start خالی حساب می‌شود
  // که رسانه‌ای در کار نیست (پیام‌های بدون متن و بدون رسانه: مکان/مخاطب و…).
  if (/^\/(start|link)$/i.test(u.text) || (!u.text && !u.media)) {
    await rememberSeenChat(u)
    await handleStartNoCode(u)
    return { matched: null }
  }

  // ——— دستور ناشناخته ———
  if (isCommand) {
    await rememberSeenChat(u)
    // دور ۳۰ — چه چیزهایی را که کاربران می‌خواستند و نبود، در پنل استاد دیده شود؛
    // مادهٔ خامِ اولویت‌بندیِ ویژگی‌های بعدی است (رویکرد دیباگ).
    void logBotEvent({ kind: 'unknown', title: 'دستور ناشناخته', chatId: u.chatId, detail: u.text.slice(0, 100) })
    await sendTelegramHtml(
      u.chatId,
      [
        'این دستور را نمی‌شناسم 🤔',
        'همهٔ کارها دکمه‌ای‌اند — منوی زیر را ببین.',
        '',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code>`,
      ].join('\n'),
      { keyboard: await menuKeyboardFor(u.chatId) }
    )
    return { matched: null }
  }

  // ——— رسانهٔ رسیده (عکس/ویس/فایل/ویدئو) — تحویل تکلیف از تلگرام (۱۳) ———
  // دور ۳۶ — رسانه‌های بدون فایل (موقعیت/مخاطب/نظرسنجی) هم همین مسیر را
  // می‌روند: در handleIncomingMedia تبدیل به پیام چت v2 می‌شوند (نه تحویل تکلیف).
  if (u.media || u.meta) {
    // دور ۳۸ — آلبوم: اعضای هم‌گروه (media_group_id) در بافر جمع می‌شوند و
    // «یک» update تجمیعی بعد از بسته‌شدن پنجره از همین مسیر می‌آید. پیام‌های
    // تکی عیناً رد می‌شوند — هیچ تغییر رفتاری برای تک‌رسانه.
    if (u.mediaGroupId) {
      const { absorbAlbum } = await import('./album-buffer')
      const passthrough = absorbAlbum(u, async (merged) => { await processUpdate(merged) })
      if (!passthrough) return { matched: null }
      if (passthrough !== u) u = passthrough
    }
    // نسخهٔ ۵: ویس در حالت «معلم هوشمند» → ارزیابی Speaking
    try {
      const v5m = await import('./telegram-v5')
      if (await v5m.handleV5Media(u)) return { matched: null }
    } catch { /* مسیر عادی ادامه می‌یابد */ }
    await handleIncomingMedia(u)
    return { matched: null }
  }

  // ——— پاسخ به پرسشِ بازِ ربات — جریان‌های تعاملی نسخهٔ ۳ و ۴ ———
  const conv = takeConversation(u.chatId)
  if (conv) {
    // دور ۳۱ — «لغو/بی‌خیال/انصراف» یعنی خروج از همین جریان. گفتگو با take
    // مصرف شده؛ drop صریح برای گفتگوهای بازمانده (teacher_reply) لازم است.
    if (CONV_CANCEL_RE.test(u.text.trim())) {
      dropConversation(u.chatId)
      await sendTelegramHtml(u.chatId, '✅ لغو شد — از 🏠 خانه ادامه بده.', { keyboard: await menuKeyboardFor(u.chatId) })
      return { matched: null }
    }
    if (conv.kind === 'task_time') await handleTaskTimeText(u, conv.refId)
    else if (conv.kind === 'session_time') await handleSessionTimeText(u, conv.refId)
    else if (conv.kind === 'session_propose') await handleSessionProposeText(u, conv.refId)
    else if (conv.kind === 'task_ext') await handleExtRequestText(u, conv.refId)
    else if (conv.kind === 'session_absence') await handleAbsenceText(u, conv.refId)
    else if (conv.kind === 'submit') await handleSubmitText(u, conv.refId)
    else if (conv.kind === 'teacher_reply') await handleTeacherReplyText(u, conv.refId)
    else if (conv.kind === 'pin_check') await handlePinCheckText(u, conv.refId)
    else if (conv.kind === 'session_feedback') await handleSurveyCommentText(u, conv.refId)
    else if (conv.kind === 'course_survey') await handleCourseSurveyCommentText(u, conv.refId)
    else if (conv.kind === 'student_note') await handleStudentNoteText(u)
    else if (conv.kind === 'ticket') {
      const tkts = await import('./telegram-tickets')
      await tkts.handleTicketText(u)
    } else if (conv.kind === 'ticket_reply') {
      const tkts = await import('./telegram-tickets')
      await tkts.handleTicketReplyText(u, conv.refId)
    }
    return { matched: null }
  }

  // ——— پیام آزادِ شاگرد/والدِ وصل‌شده → فوروارد به استاد ———
  const who = await whoIsChat(u.chatId)
  if (who) {
    // ضد-اسپم (۹۰): سقف پیام‌های آزاد هر گفتگو در ساعت
    if (isSpammingChat(u.chatId)) {
      await deliverPanel(u, 'آهسته‌تر 🙏 پیام‌های زیادی در ساعت فرستادی — کمی بعد دوباره بنویس.')
      void logBotEvent({ kind: 'spam', title: 'پیام آزاد بیش از حد', chatId: u.chatId, detail: u.text.slice(0, 120) })
      return { matched: null }
    }
    const label = who.role === 'student' ? who.name : `والدِ ${who.kids.map((k) => k.name).join(' و ')}`
    // گفتگوی پیوسته (۱۲): پیام این شاگرد «گیرندهٔ فعال» استاد می‌شود — جواب استاد بدون دکمه به او می‌رسد
    if (who.role === 'student') await setTeacherReplyTarget(who.id)
    // دور ۳۵ (چت v2) — پیام در تاریخچهٔ ماندگار ثبت می‌شود: اینباکس استاد،
    // شمارندهٔ نخوانده و رسید خواندن («استاد دید ✅») همه از همین ردیف می‌آیند.
    // دور ۳۶ — ریپلای بومی شاگرد: اگر روی پیام استاد ریپلای زده، به همان
    // ChatMessage وصل می‌شود و برای استاد با زمینهٔ «↩️ در جواب…» می‌رود.
    if (who.role === 'student') {
      let replyToId: string | null = null
      if (u.replyToMessageId) {
        const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
        replyToId = src?.id ?? null
      }
      const rec = await recordChatMessage({
        studentId: who.id, sender: 'student', body: u.text.slice(0, 1500), kind: 'text',
        fromRole: 's', delivered: Boolean(t?.teacherChatId), replyToId,
        // دور ۳۷ — ویرایش پیام قبلی: ردیف همان پیام به‌روزرسانی می‌شود
        isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
      })
      // بعد از فوروارد موفق، message_id نسخهٔ استاد مهر می‌خورد تا ریپلای بعدی
      // استاد روی همین فوروارد، به همین ردیف وصل شود (زیر فوروارد stamp می‌شود)
      if (rec.ok && !rec.edited) {
        if (pendingStamp.size >= PENDING_STAMP_MAX) {
          // حذف قدیمی‌ترین کلید (Map ترتیب درج را نگه می‌دارد)
          pendingStamp.delete(pendingStamp.keys().next().value as number)
        }
        pendingStamp.set(u.updateId, rec.id)
      }
    }
    // دکمهٔ «پاسخ به شاگرد» زیر پیام فورواردشده (۵۵) + پاسخ‌های سریع (دور ۳۵)
    const qrStudentId = who.role === 'student' ? who.id : (who.kids[0]?.id ?? '')
    const replyKeyboard: TgKeyboardButton[][] = [
      [{ text: `💬 پاسخ به ${escapeTelegramHtml(label).slice(0, 20)}`, callbackData: `reply:${u.chatId}` }],
      ...(qrStudentId ? quickReplyRows(qrStudentId) : []),
    ]
    // دور ۳۷ — ویرایش پیام: به‌جای فوروارد تکراری، یک اطلاع کوتاه ✏️
    if (u.isEdit && who.role === 'student') {
      if (t?.teacherChatId && (await teacherNotifOn('studentMsg'))) {
        void sendTelegramHtml(
          t.teacherChatId,
          `✏️ <b>${escapeTelegramHtml(who.name)}</b> پیامش را ویرایش کرد:\n\n${escapeTelegramHtml(u.text.slice(0, 800)) || '…'}`
        )
      }
      await rememberSeenChat(u, who.name)
      return { matched: null }
    }
    // دور ۳۶ — زمینهٔ ریپلای: اگر شاگرد روی پیام استاد ریپلای زده، سربرگ
    // فوروارد «↩️ در جواب پیام خودم:» می‌گیرد تا استاد گیج نشود.
    let replyCtx = ''
    if (who.role === 'student' && u.replyToMessageId) {
      const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
      if (src) {
        const full = await db.chatMessage.findUnique({ where: { id: src.id }, select: { body: true, kind: true } })
        if (full && full.kind === 'text' && full.body) {
          replyCtx = `↩️ <i>در جواب پیام خودم: ${escapeTelegramHtml(full.body.slice(0, 80))}${full.body.length > 80 ? '…' : ''}</i>\n`
        } else if (full) {
          replyCtx = `↩️ <i>در جواب ${inboxPreview(full.body, full.kind)}ی خودم</i>\n`
        }
      }
    }
    const forwarded = t?.teacherChatId
      ? // نسخهٔ ۳۲ — ماتریس اعلان استاد: اگر «پیام شاگرد» خاموش است، فوروارد نمی‌رود
        !(await teacherNotifOn('studentMsg'))
        ? { ok: false } as TelegramSendResult
        : await sendTelegramHtml(t.teacherChatId, `💬 <b>پیام از ${escapeTelegramHtml(label)}:</b>\n${replyCtx}\n${escapeTelegramHtml(u.text.slice(0, 1500))}`, { keyboard: replyKeyboard })
      : { ok: false } as TelegramSendResult
    // دور ۳۶ — مُهرِ message_id نسخهٔ استاد روی ردیف همین پیام (ریپلای بعدی استاد)
    if (forwarded.ok && forwarded.messageId) {
      const recId = pendingStamp.get(u.updateId)
      if (recId) {
        pendingStamp.delete(u.updateId)
        void stampChatMsgTgId(recId, 'teacher', forwarded.messageId)
      }
    }
    // دور ۳۵ (چت v2) — رسید خواندن: اگر استاد پیام‌های قبلی را دیده، شاگرد
    // همان لحظه می‌فهمد («دید ✅»)؛ جواب استاد هم دکمهٔ «خواندم» دارد تا
    // readByStudent سمت استاد True شود.
    let seenNote = ''
    if (who.role === 'student') {
      const { studentReadReceipt } = await import('./chat-store')
      const rc = await studentReadReceipt(who.id)
      if (rc.unseen === 0) seenNote = '\nاستاد پیام‌های قبلی‌ت را دیده 👀'
    }
    await deliverPanel(
      u,
      (forwarded.ok
        ? 'پیامت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
        : 'پیامت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏') + seenNote
    )
    await rememberSeenChat(u)
    return { matched: null }
  }

  // ——— پیام آزادِ خودِ استاد — گفتگوی پیوسته با آخرین شاگرد (نسخهٔ ۱۲) ———
  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    // فوروارد از یک کانال؟ پیشنهاد ثبت کانال لاگ
    if (u.forwardFromChatId) {
      const cur = (await getTelegram())?.logChannelId
      if (cur !== u.forwardFromChatId) {
        await sendTelegramHtml(
          u.chatId,
          [
            `این پیام از چنل «<b>${escapeTelegramHtml(u.forwardFromTitle || u.forwardFromChatId)}</b>» فوروارد شد.`,
            'همین چنل را <b>کانال لاگ</b> کنم؟ همهٔ پیام‌های کاربران — حتی یک نقطه — به آن فوروارد می‌شود.',
          ].join('\n'),
          {
            keyboard: [
              [
                { text: '✅ بله، کانال لاگ شود', callbackData: `logchset:${u.forwardFromChatId}` },
                { text: '❌ نه', callbackData: 'logchno' },
              ],
            ],
          }
        )
        await rememberSeenChat(u)
        return { matched: null }
      }
    }
    await handleTeacherFreeText(u)
    await rememberSeenChat(u)
    return { matched: null }
  }

  // ——— ناشناسِ واقعی (شبکهٔ ایمنی — گیتِ ورود معمولاً قبلاً جواب داده) ———
  const last = strangerRepliedAt.get(u.chatId) || 0
  if (Date.now() - last > STRANGER_REPLY_COOLDOWN_MS) {
    strangerRepliedAt.set(u.chatId, Date.now())
    await sendTelegramHtml(
      u.chatId,
      [
        '🔒 این ربات فقط برای شاگردهای کلاس فعال است.',
        `آیدی عددی تو: <code>${escapeTelegramHtml(u.chatId)}</code> — برای فعال‌سازی به استاد بفرستش.`,
      ].join('\n')
    )
  }
  await rememberSeenChat(u)
  return { matched: null }
}

// ——— لایهٔ ۴: Poll (حالت پشتیبان) ———

/**
 * فقط این نمونه آپدیت‌ها را Poll کند؟
 *  • env TELEGRAM_POLL_DISABLED=1 → نسخهٔ منتشرشدهٔ عمومی (start.sh آن را ست می‌کند)
 *  • pollEnabled=false در تنظیمات → همان محافظ در سطح DB
 *  • وب‌هوک فعال → Poll بی‌معناست
 * دو نمونهٔ همزمان Poll = جنگِ ۴۰۹ تلگرام و گم‌شدن آپدیت‌ها.
 */
function pollAllowed(t: TelegramSettings | null): boolean {
  if (!t?.botToken) return false
  if (process.env.TELEGRAM_POLL_DISABLED === '1') return false
  if (t.pollEnabled === false) return false
  if (t.webhookUrl) return false
  return true
}

/** خواندن آپدیت‌های ربات — اگر وب‌هوک فعال باشد یا Pollِ سریع در کار باشد، کاری نمی‌کند */
let getUpdatesBusy = false // قفل مشترک هر دو مسیر getUpdates — نسخهٔ ۲۷

export async function fetchUpdates(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t || !pollAllowed(t)) return []
  if (await telegramWebhookActiveLive()) return [] // وب‌هوک در تلگرام فعال است — Poll ممنوع (۴۰۹)
  if (getUpdatesBusy) return [] // سینک دیگری/حلقهٔ سریع در حال خواندن است — دو مصرف‌کننده یعنی ۴۰۹ تلگرام
  getUpdatesBusy = true
  try {
    const r = await tg<{ update_id: number; message?: unknown; callback_query?: unknown }[]>('getUpdates', {
      timeout: 0,
      offset: (t.offset ?? 0) + 1,
      allowed_updates: ['message', 'edited_message', 'callback_query'],
      limit: 100,
    })
    if (!r.ok) return []

    const updates = r.result.map(parseTelegramUpdate).filter((x): x is TelegramUpdate => x !== null)
    // دور ۲۲ (P0): آفست فقط «پس از» پردازش موفق ذخیره می‌شود — قبلاً قبل از پردازش
    // ذخیره می‌شد و با کرش/ری‌استارت وسط راه، آپدیت‌ها بی‌پاسخ گم می‌شدند
    await Promise.all(updates.map((u) => processUpdateOrdered(u)))
    if (r.result.length > 0) {
      const maxId = Math.max(...r.result.map((u) => u.update_id))
      await saveTelegram({ offset: maxId })
    }
    return updates
  } finally {
    getUpdatesBusy = false
  }
}

/**
 * اتصال خودکار شاگردها و والدین از روی پیام‌های ربات (حالت Poll).
 * خروجی: matched = چه کسی وصل شد؛ unmatched = گفتگوهای ناشناسِ اخیر
 */
export async function syncStudentChats(): Promise<{ matched: string[]; unmatched: TelegramUpdate[] }> {
  // نسخهٔ ۲۸: fetchUpdates خودش همهٔ آپدیت‌ها را پردازش می‌کند (processUpdateOrdered) —
  // processUpdate این‌جا دیگر دوباره صدا زده نمی‌شود؛ گزارش از نتیجهٔ همان پردازش ساخته
  // می‌شود تا هر آپدیت دقیقاً یک‌بار پردازش شود (قبلاً به dedupe درون‌حافظه‌ای تکیه بود).
  const updates = await fetchUpdates()
  const matched: string[] = []
  const unmatched: TelegramUpdate[] = []
  for (const u of updates) {
    const m = lastSyncMatch.get(u.updateId) ?? null
    if (m) matched.push(m)
    else unmatched.push(u)
  }
  return { matched, unmatched }
}

// ——— سینک خودکارِ اهرم‌شده ———
/**
 * سینک دوره‌ای بدون دخالت استاد: هر ۱۰ دقیقه حداکثر یک بار به api.telegram.org می‌زند.
 * در زمان‌بند (هر ۳۰ دقیقه) و باز شدن پنل/صفحه‌ها صدا زده می‌شود —
 * یعنی شاگرد یا والد که روی «فعال‌کردن اعلان» می‌زند، حداکثر تا چند دقیقه بعد خودش وصل می‌شود.
 * (اگر وب‌هوک فعال باشد، این سینک خودکار بی‌اثر و بی‌هزینه است.)
 */
let lastAutoSyncAt = 0
const AUTO_SYNC_MIN_INTERVAL_MS = 10 * 60_000
export async function autoSyncThrottled(): Promise<void> {
  const t = await getTelegram()
  if (!pollAllowed(t)) return // این نمونه حق Poll ندارد (یا وب‌هوک فعال است)
  if (await telegramWebhookActiveLive()) return // حالت وب‌هوک: سینک خودکار بی‌اثر و بی‌هزینه
  if (Date.now() - lastAutoSyncAt < AUTO_SYNC_MIN_INTERVAL_MS) return
  lastAutoSyncAt = Date.now()
  try {
    await syncStudentChats()
  } catch {
    /* سینک خودکار هرگز نباید مسیری را بپوشد */
  }
}

// ——— لایهٔ ۵: Webhook (حالت آنی و همیشه‌آنلاین) ———

/** ساخت رمز مخفی وب‌هوک */
function generateWebhookSecret(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * وب‌هوک از دید خودِ تلگرام فعال است؟ (کش ۶۰ ثانیه‌ای)
 * اگر آری، هیچ نمونه‌ای حقِ getUpdates ندارد — تلگرام خطای ۴۰۹ می‌دهد.
 * این چکِ زنده مکملِ webhookUrl ذخیره‌شده در DB است (مثلاً اگر کسی دستی
 * وب‌هوک را در تلگرام حذف/اضافه کرده باشد، DB از آن خبر ندارد).
 */
let liveWebhookCache: { at: number; active: boolean } | null = null
export async function telegramWebhookActiveLive(): Promise<boolean> {
  if (liveWebhookCache && Date.now() - liveWebhookCache.at < 60_000) return liveWebhookCache.active
  const t = await getTelegram()
  if (!t?.botToken) return false
  const r = await tg<{ url?: string }>('getWebhookInfo')
  // دور ۱: خطای شبکه ≠ «وب‌هوک خاموش است» — قبلاً هر قطعی لحظه‌ای poll محلی را
  // روشن می‌کرد و با ابر 409 می‌ساخت؛ حالا در ناتوانی شبکه، فرضِ فعال می‌مانیم.
  const active = r.ok ? Boolean(r.result?.url) : true
  liveWebhookCache = { at: Date.now(), active }
  return active
}

export interface WebhookStatus {
  active: boolean
  /** دور ۱: true یعنی تلگرام جواب نداد — «unknown» است نه «خاموش»؛ HA در این حالت اقدام نمی‌کند */
  unknown?: boolean
  url: string | null
  pendingCount: number
  lastError: string | null
  lastErrorAt: string | null
}

/** وضعیت وب‌هوک از زبان خود تلگرام */
export async function getWebhookStatus(): Promise<WebhookStatus> {
  const t = await getTelegram()
  if (!t?.botToken) return { active: false, url: null, pendingCount: 0, lastError: null, lastErrorAt: null }
  const r = await tg<{ url?: string; pending_update_count?: number; last_error_message?: string; last_error_date?: number }>('getWebhookInfo')
  const info = r.ok ? r.result : {}
  return {
    active: Boolean(info.url),
    unknown: !r.ok,
    url: info.url || null,
    pendingCount: info.pending_update_count || 0,
    lastError: info.last_error_message || null,
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
  }
}

/**
 * ثبت وب‌هوک — ستون فقرات حالت «همیشه‌آنلاین»:
 * پیام‌های ربات مستقیم به نسخهٔ منتشرشدهٔ ابری (که همیشه روشن است) می‌رسند؛
 * آنجا اگر نمونهٔ اصلی (سندباکس/پنل استاد) در دسترس باشد، آپدیت با «رله» همان‌جا
 * پردازش می‌شود (پاسخ در دیتابیس زندهٔ استاد ثبت می‌شود) و وگرنه خود نسخهٔ ابری
 * پردازش می‌کند تا ربات هرگز بی‌پاسخ نماند (دیتا در انتشار بعدی ادغام می‌شود).
 */
export async function registerWebhook(baseUrl: string): Promise<{ ok: boolean; description?: string; url?: string }> {
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, description: 'اول توکن ربات را در تنظیمات ذخیره کن' }
  const origin = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!/^https:\/\//i.test(origin)) {
    return { ok: false, description: 'آدرس عمومی معتبر نیست — تلگرام فقط https می‌پذیرد' }
  }
  const secret = t.webhookSecret || generateWebhookSecret()
  const url = `${origin}/api/telegram/webhook`
  const r = await tg('setWebhook', {
    url,
    secret_token: secret,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
    max_connections: 60,
  })
  if (!r.ok) return { ok: false, description: explainTelegramError(r.description) }
  await saveTelegram({ webhookSecret: secret, webhookUrl: url })
  liveWebhookCache = null
  return { ok: true, url }
}

/** حذف وب‌هوک — برگشت به حالت Poll دوره‌ای (مثلاً وقتی نسخهٔ ابری در دسترس نیست) */
export async function removeWebhook(): Promise<{ ok: boolean; description?: string }> {
  const r = await tg('deleteWebhook', { drop_pending_updates: false })
  if (!r.ok) return { ok: false, description: explainTelegramError(r.description) }
  // دور ۲۲: آفست صفر نمی‌شود — قبلاً ریست آفست باعث بازپخش آپدیت‌های قدیمی و پاسخ‌های تکراری می‌شد.
  // (آپدیت‌های وب‌هوک نیز آفست را جلو می‌برند — مسیر زندهٔ telegram-ha.ts)
  await saveTelegram({ webhookUrl: null })
  liveWebhookCache = null
  return { ok: true }
}

// دور ۲۹: نسخهٔ مردهٔ پردازش وب‌هوک (handleWebhookUpdate) حذف شد — مسیر زندهٔ وب‌هوک
// در telegram-ha.ts:handleIncomingWebhook است که از ابتدا مقایسهٔ زمان-ثابت (secureCompare)
// روی X-Telegram-Bot-Api-Secret-Token دارد؛ پس «یک‌دست‌سازی مقایسهٔ زمان-ثابت» با حذفِ
// کامل پیاده‌سازی قدیمیِ ناامن (!==) محقق شد، نه با وصله روی کد بی‌مصرف.
// ذخیرهٔ آفست در مسیر وب‌هوک/رله → مرحلهٔ ۲۱ نقشهٔ ممیزی (docs/AUDIT-ROADMAP.md).


// ————————————————————————————————————————————————
//  نسخهٔ ۳ — جریان‌های تعاملی ربات
//
//   • تایید وقت کلاس: استاد وقت را در پنل ثبت می‌کند → کارت در تلگرام شاگرد
//     → دکمه‌های «تایید / نمی‌توانم / پیشنهاد زمان دیگر» → ثبت در پروفایل شاگرد
//   • زمانِ هر تکلیف (جداگانه): کارت تکلیف با لینک صفحهٔ شاگرد → دکمهٔ
//     «چقدر زمان گذاشتم؟» → دکمه‌های سریع یا عدد دلخواه → ثبت + اطلاع به استاد
//   • /clase — کلاس بعدی + امکان تایید از داخل تلگرام
//   • پیام آزادِ شاگرد/والد → فوروارد به گفتگوی استاد
//   • Poll سریع (getUpdates بلندِ ۲۰ ثانیه‌ای) — پاسخ تقریباً آنی بدون وب‌هوک
// ————————————————————————————————————————————————








/**
 * دور ۳۱ — /cancel: دکمهٔ قرمزِ همه‌جا. هر جریان نیمه‌کاره‌ای که در هر یک از
 * سه موتور گفتگو (هسته، v5، v6) باز باشد بسته می‌شود و کاربر با اطمینان به
 * منو برمی‌گردد — پیش از این، تنها راه فرار از «بنویس…» دکمهٔ پنل یا ماندن
 * در فلوی نیمه‌کاره تا ۱۰ دقیقه (TTL) بود.
 */
async function handleCancelCommand(u: TelegramUpdate): Promise<void> {
  dropConversation(u.chatId)
  try {
    const v5 = await import('./telegram-v5')
    v5.cancelV5Flow(u.chatId)
  } catch { /* ماژول اختیاری است */ }
  try {
    const v6 = await import('./telegram-v6')
    v6.cancelV6Flow(u.chatId)
  } catch { /* ماژول اختیاری است */ }
  // دور ۸۴ — جریانِ چندفایلی هم واقعاً لغو شود: قبلاً صفِ حافظه می‌ماند و
  // فایلِ بعدیِ شاگرد همچنان به همان تحویلِ لغوشده اضافه می‌شد
  try {
    const sm = await import('./submission-multi')
    sm.cancelPendingSubmission(u.chatId)
  } catch { /* ماژول اختیاری است */ }
  await sendTelegramHtml(
    u.chatId,
    [
      '✅ هر کاری در جریان بود لغو شد.',
      'از 🏠 خانه یا دکمه‌های زیر ادامه بده.',
    ].join('\n'),
    { keyboard: await menuKeyboardFor(u.chatId) }
  )
}


// ——— Poll سریع: پاسخ تقریباً آنی بدون وب‌هوک ———

let fastPollTimer: ReturnType<typeof setInterval> | null = null
let pollGeneration = 0
let lastPollBeat = 0

/**
 * اپدیت فوق‌سنگین — حلقهٔ re-poll فوری (به‌جای تیک‌های setInterval):
 * قبلاً هر ۵ ثانیه یک تیک شروع می‌شد؛ بعد از هر بستهٔ آپدیت تا ۵ ثانیه
 * «وقتِ مرده» صبر می‌شد تا تیکِ بعدی بیاید. حالا حلقه بلافاصله بعد از پایانِ
 * هر getUpdates دوباره می‌پرسد — تأخیر پاسخِ ربات از ~۵+ ثانیه به ~۰٫۲ ثانیه
 * می‌رسد. بیکاری همچنان روی long-poll بلندِ ۲۰ ثانیه‌ایِ تلگرام می‌نشیند
 * (ترافیک صفر) و فقط وقتی پیام هست دور می‌زند.
 * دور ۲۹ (واچ‌داگ) — قفل‌های مؤثر: نسل (generation) حلقه؛ اگر fetch تلگرام
 * معلق بماند (۲۰۲۶-۱۵-۱۲ شاهد است)، واچ‌داگ ۹۰ ثانیهٔ بی‌ضربان نسلِ تازه
 * می‌اندازد؛ نسلِ کهنه اگر برگردد خودش کنار می‌رود.
 */
export function startTelegramFastPoll(): void {
  if (fastPollTimer) return
  lastPollBeat = Date.now()
  pollGeneration++
  void fastPollLoop(pollGeneration)
  // واچ‌داگ ۵ ثانیه‌ای: قفل getUpdates (>۹۰ ثانیه) بازنشانی می‌شود تا سینکِ دستی
  // گرسنه نمانَد؛ بی‌ضربانی ۹۰+ ثانیه‌ای حلقه، نسل تازه می‌سازد (لاگ + ری‌استارت)
  let getUpdatesSince = 0
  fastPollTimer = setInterval(() => {
    // (.catch نسخهٔ ۲۷) — یک خطا در setInterval نباید به unhandledRejection سرریز کند
    if (Date.now() - lastPollBeat > 90_000) {
      console.error('[telegram] واچ‌داگ: حلقهٔ سریع ۹۰+ ثانیه بی‌ضربان — نسل تازه')
      lastPollBeat = Date.now()
      pollGeneration++
      void fastPollLoop(pollGeneration).catch((e) => console.error('[telegram] fast poll loop failed', e))
    }
    if (getUpdatesBusy) {
      if (!getUpdatesSince) getUpdatesSince = Date.now()
      else if (Date.now() - getUpdatesSince > 90_000) {
        console.error('[telegram] واچ‌داگ: قفل getUpdates ۹۰+ ثانیه بود — بازنشانی شد')
        getUpdatesBusy = false
        getUpdatesSince = 0
      }
    } else getUpdatesSince = 0
  }, 5_000)
}

async function fastPollLoop(gen: number): Promise<void> {
  for (;;) {
    if (gen !== pollGeneration) return // نسلِ کهنه — جای خود را به نسلِ تازه داده است
    lastPollBeat = Date.now() // ضربان در سرِ هر دور — حتی دُورهای آرام/خطا زنده شمرده شوند
    try {
      const t = await getTelegram()
      if (!pollAllowed(t) || (await telegramWebhookActiveLive())) {
        await sleep(2_500) // بدون توکن / وب‌هوک فعال — دُور آرام
        continue
      }
      const updates = await fetchUpdatesLongPoll()
      if (updates.length > 0) {
        // پردازش موازی مرتب (۹۳): هر گفتگو به‌ترتیب خودش، گفتگوها موازی
        await Promise.all(
          updates.map((u) =>
            processUpdateOrdered(u).catch((e) => {
              console.error('[telegram] fast poll process failed', e)
            })
          )
        )
        // دور ۲۲ (P0): آفست پس از پردازش — نه قبل از آن (آپدیت‌ها وسط راه گم نمی‌شوند)
        const maxId = Math.max(...updates.map((u) => u.updateId))
        await saveTelegram({ offset: maxId }).catch(() => {})
      }
    } catch {
      /* بی‌صدا — تلگرام یا اینترنت لحظه‌ای قطع است */
      await sleep(1_000) // backoff کوتاه — دورِ میلی‌ثانیه‌ای نچرخیم
      continue
    }
    // نفس‌کشیدنِ ۲۰۰ میلی‌ثانیه‌ای بین دورها؛ بیکاری روی long-poll تلگرام می‌نشیند
    await sleep(200)
  }
}

async function fetchUpdatesLongPoll(): Promise<TelegramUpdate[]> {
  const t = await getTelegram()
  if (!t || !pollAllowed(t)) return []
  if (await telegramWebhookActiveLive()) return [] // وب‌هوک فعال — Poll ممنوع (۴۰۹)
  if (getUpdatesBusy) return [] // سینک دوره‌ای/دستی در حال خواندن است (۴۰۹)
  getUpdatesBusy = true
  try {
    const r = await tg<{ update_id: number; message?: unknown; callback_query?: unknown }[]>(
      'getUpdates',
      {
        timeout: 20,
        offset: (t.offset ?? 0) + 1,
        allowed_updates: ['message', 'callback_query'],
        limit: 50,
      },
      { timeoutMs: 25_000 }
    )
    if (!r.ok) return []
    const updates = r.result.map(parseTelegramUpdate).filter((x): x is TelegramUpdate => x !== null)
    return updates
    // دور ۲۲ (P0): آفست دیگر اینجا ذخیره نمی‌شود — مصرف‌کننده (fastPoll) بعد از
    // پردازشِ موفق ذخیره می‌کند تا آپدیت وسط راه گم نشود
  } finally {
    getUpdatesBusy = false
  }
}

// ————————————————————————————————————————————————
//  نسخهٔ ۴ — دستورها، تحویل از تلگرام، چک‌لیست، تایمر، تقویم،
//  پیشرفت/XP/نشان، کتابخانه، نظرسنجی جلسه، غیبت، تعویق مهلت،
//  پاسخ سریع استاد، صف اعلان و پیام‌های زمان‌دار
// ————————————————————————————————————————————————



























// ——— پردازش موازیِ مرتب (۹۳): هر گفتگو به‌ترتیب، گفتگوها موازی ———

const chatQueues = new Map<string, Promise<void>>()
/** نتیجهٔ پردازش هر آپدیت (بر اساس updateId) — گزارشِ syncStudentChats از همین خوانده می‌شود (نسخهٔ ۲۸) */
const lastSyncMatch = new Map<number, string | null>()

// ————————————————————————————————————————————————
//  دور ۳۰ — تور ایمنی خطا + نشانگر فعالیت (لایهٔ پاسخ‌گویی UX)
// ————————————————————————————————————————————————

/**
 * تور ایمنی خطا (دور ۳۰): پیش از این، اگر هندلری (هر چه: منو، AI، نمودار،
 * ثبت تکلیف، پرداخت…) استثنا می‌داد، فقط console.error می‌شد: کاربر هیچ
 * پاسخی نمی‌گرفت، دکمه‌اش تا تایم‌اوت تلگرام «در حال بارگذاری» می‌ماند و
 * هیچ اثری در پنل استاد نبود («کار نمی‌کند» — بدون هیچ ردی برای دیباگ).
 * اکنون در چنین لحظه‌ای:
 *  ۱) رخدا در BotEvent ثبت می‌شود (قابل دیدن از داشبورد ربات ← جزئیات)؛
 *  ۲) دکمه‌ای بود، توستِ «خطای موقت» می‌گیرد (ساعت‌شنی نمی‌ماند)؛
 *  ۳) کاربر پیام شفاف می‌گیرد — نرخ‌محدود تا در خرابیِ پایدارِ DB، خودِ
 *     پیامِ خطا اسپم نشود (هر گفتگو حداکثر یک خبر در ۲ دقیقه). پیام خطا
 *     وارد صف تحویل مجدد نمی‌شود (noEnqueue): خبرِ دیرهنگامِ چند ساعت
 *     بعد فقط گیج‌کننده است — همان فلسفهٔ دور ۲۹ برای پیام‌های گفتگویی.
 * خودِ تور ایمنی هرگز خطا نمی‌دهد؛ اگر خبررسانی هم ممکن نباشد، فقط رخدا
 * ثبت می‌ماند.
 */
const userErrNotifiedAt = new Map<string, number>()
const USER_ERR_NOTIFY_GAP_MS = 120_000

async function reportUpdateFailure(u: TelegramUpdate, e: unknown): Promise<void> {
  try {
    console.error('[telegram] update failed', e)
    const err = e as Error
    const detail = `${err?.name || 'Error'}: ${String(err?.message || e).slice(0, 180)}`
    void logBotEvent({ kind: 'error', title: 'خطای پردازش پیام/دکمه', chatId: u.chatId, detail })
    if (u.isCallback) await answerCallback(u, '⚠️ خطای موقت — دوباره امتحان کن')
    if (userErrNotifiedAt.size > 200) {
      const cutoff = Date.now() - USER_ERR_NOTIFY_GAP_MS * 4
      for (const [k, v] of userErrNotifiedAt) if (v < cutoff) userErrNotifiedAt.delete(k)
    }
    const last = userErrNotifiedAt.get(u.chatId) || 0
    if (Date.now() - last > USER_ERR_NOTIFY_GAP_MS) {
      userErrNotifiedAt.set(u.chatId, Date.now())
      await sendTelegramHtml(
        u.chatId,
        [
          '⚠️ الان یک خطای کوچک رخ داد و کارت کامل انجام نشد.',
          'یک بار دیگر امتحان کن — معمولاً درست می‌شود.',
          'اگر تکرار شد به استاد خبر بده؛ گزارشِ خطا برای او ثبت شده.',
        ].join('\n'),
        { noEnqueue: true }
      )
    }
  } catch { /* تور ایمنی خودش هرگز خطا نمی‌دهد */ }
}

/** پردازش آپدیت با حفظ ترتیبِ داخلِ هر گفتگو و موازی‌بودنِ بین گفتگوها */
export function processUpdateOrdered(u: TelegramUpdate): Promise<void> {
  const prev = chatQueues.get(u.chatId) || Promise.resolve()
  // نسخهٔ ۲۸: پاسخِ callback پیش از ورود به صف — وقتی کارهای سنگین AI جلوتر در صفِ همین
  // گفتگو هستند، دکمه دیگر تا دقیقه‌ها «در حال بارگذاری» نمی‌ماند.
  // دور ۲۲: فقط وقتی صفِ همین گفتگو واقعاً شلوغ است پیش‌پاسخ می‌رود — وگرنه
  // پاسخِ معنادارِ خودِ هندلر (توست‌ها) با QUERY_ID_INVALID بی‌اثر می‌شد.
  if (u.isCallback && u.callbackId && chatQueues.has(u.chatId)) void answerCallback(u).catch(() => {})
  const next = prev
    .catch(() => {})
    .then(async () => {
      // دور ۳۰ — نشانگر فعالیت برای همین آپدیت: پیام‌ها فوری، دکمه‌ها پس از ۱٫۲ ثانیه؛
      // کارهای سریع نشانگر نمی‌گیرند و کارهای سنگین (AI/نمودار/گزارش) زنده می‌مانند.
      //
      // دور ۶۳ — نگهبانِ کندی: زمانِ پردازشِ هر آپدیت اندازه‌گیری می‌شود (ring
      // buffer ۲۰۰ تایی + p50/p95/max در ماژول تشخیص)؛ کندیِ >۴ ثانیه رویداد
      // «perf» می‌گیرد تا الگوی کندی در داشبورد دیده شود، نه فقط حس شود.
      const t0 = Date.now()
      let r: { matched: string | null }
      try {
        r = await runWithTyping(u.chatId, Boolean(u.isCallback), () => processUpdate(u))
      } catch (e) {
        noteUpdateFailure(u.chatId)
        throw e
      }
      noteUpdateOutcome(u.chatId, Date.now() - t0, r.matched)
      if (lastSyncMatch.size > 300) lastSyncMatch.clear()
      lastSyncMatch.set(u.updateId, r.matched)
    })
    // دور ۳۰ — به‌جای لاگِ خامِ کنسول: تور ایمنی کامل (رخدا + توست + خبر به کاربر)
    .catch((e) => reportUpdateFailure(u, e))
    .finally(() => {
      // ——— سینک فوری (نسخهٔ ۱۵/۲۸): حتی اگر هندلر خطا بدهد هم اجرا می‌شود
      // تا تغییر دادهٔ احتمالی به سایت ابری push شود ———
      void (async () => {
        try {
          const { kickSync } = await import('./sync')
          kickSync()
        } catch { /* سینک اختیاری است */ }
      })()
      if (chatQueues.get(u.chatId) === next) chatQueues.delete(u.chatId)
    })
  chatQueues.set(u.chatId, next)
  return next
}

// ——— صف اعلان: تحویل مجدد خودکار (۹۲) ———

// ————————————————————————————————————————————————
//  دور ۱۳ — بهداشت صف اعلان (ضد-اسپم چندلایه)
// ————————————————————————————————————————————————

/** پیشوند ثابت پیام بروفینگ صبح — برای تشخیص و هرس ردیف‌های معلق */
export const MORNING_BRIEF_PREFIX = '☀️ <b>بروفینگ صبح'

/**
 * (۱) ادغام تکرارهای حاضر (دور ۱۳): دو ردیفِ «هم‌متنی برای همان چت» تقریباً
 * هرگز قصد کاربر نیست — یا دو پاسِ موازیِ زمان‌بند همان پیام را دو بار صف
 * کرده‌اند (شاهد: بروفینگ صبح ۲۰۲۶-۱۲-۱۲ که ۴ بار در ۱۱ دقیقه ساخته شد و
 * ۳ نسخه‌اش به گوشی استاد رفت) یا دو فراخوانِ e2e. تازه‌ترین می‌ماند، بقیه
 * حذف — پیش از هر ارسال، هر چرخهٔ صف.
 */
export async function collapseDuplicateOutbox(): Promise<number> {
  const pending = await db.botOutbox.findMany({
    where: { sentAt: null, dead: false },
    orderBy: { createdAt: 'asc' },
    take: 500,
    select: { id: true, chatId: true, kind: true, html: true, createdAt: true },
  })
  const newest = new Map<string, { id: string; createdAt: Date }>()
  const drop: string[] = []
  for (const r of pending) {
    if (r.kind !== 'text' || !r.html) continue
    const k = `${r.chatId}|${createHash('sha1').update(r.html).digest('hex')}`
    const kept = newest.get(k)
    if (!kept) {
      newest.set(k, r)
    } else if (r.createdAt > kept.createdAt) {
      drop.push(kept.id)
      newest.set(k, r)
    } else {
      drop.push(r.id)
    }
  }
  if (!drop.length) return 0
  const res = await db.botOutbox.deleteMany({ where: { id: { in: drop }, sentAt: null, dead: false } })
  if (res.count > 0) console.warn(`[outbox] ${res.count} ردیف تکراریِ صف ادغام شد`)
  return res.count
}

/**
 * (۲) بروفینگ صبحِ خارج از پنجره (دور ۱۳): تولیدش فقط ۸–۱۰ صبح تهران است؛
 * اگر تحویل تا بعدازظهر کش بیاید، پیامِ «صبح» دیگر معنا ندارد و فقط مزاحم
 * است (شاهد: ردیف ۰۵:۵۰ UTC همان روز که قرار بود ۱۸:۵۶ به وقت تهران برسد).
 * قاعده: از ساعت ۱۳ تهران هیچ بروفینگ معلقِ معقولی نمی‌ماند.
 */
export async function expireStaleMorningBriefs(): Promise<number> {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(new Date())
  ) % 24
  if (hour < 13) return 0
  const res = await db.botOutbox.updateMany({
    where: { sentAt: null, dead: false, kind: 'text', html: { startsWith: MORNING_BRIEF_PREFIX } },
    data: { dead: true, deadAt: new Date(), lastError: 'پنجرهٔ بروفینگ صبح گذشته' },
  })
  if (res.count > 0) console.warn(`[outbox] ${res.count} بروفینگ صبحِ معلق منقضی شد`)
  return res.count
}

/**
 * (۳) پاک‌سازی پیش از تولید (دور ۱۳): بروفینگ تازه هر نسخهٔ معلقِ قبلیِ همان
 * چت را حذف می‌کند — نسخهٔ جدید جایگزین کامل است و هیچ کپیِ قدیمیِ گیرکرده
 * نباید بعد از آن تحویل شود.
 */
export async function purgePendingBriefs(chatId: string): Promise<number> {
  const res = await db.botOutbox.deleteMany({
    where: { chatId, sentAt: null, dead: false, kind: 'text', html: { startsWith: MORNING_BRIEF_PREFIX } },
  })
  if (res.count > 0) console.warn(`[outbox] ${res.count} بروفینگ معلقِ قدیمی پیش از نسخهٔ تازه حذف شد`)
  return res.count
}

/**
 * (۴) دور ۲۹ — انقضای پاسخ‌های گفتگوییِ کهنه: هر ردیفِ معلقِ بیش از ۲۴ ساعت
 * (صفِ تحویلِ مجدد، نه پیام‌های زمان‌دارِ برنامه) «مرده» علامت می‌خورد و دیگر
 * هیچ‌وقت ارسال نمی‌شود. پاسخ‌های صفحه/منو/AI خارج از پنجرهٔ گفتگو بی‌معنایند؛
 * فرستادنشان روزها بعد فقط اسپم است (مکملِ سیاست‌های موجود: بروفینگِ بی‌وقت
 * و پیام زمان‌دارِ ۷روزه و جارویِ مردهٔ ۷۲ساعته).
 */
export async function expireStaleConversationalOutbox(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 3600_000)
  const stale = await db.botOutbox.findMany({
    where: { sentAt: null, dead: false, createdAt: { lt: cutoff } },
    select: { id: true },
    take: 100,
  })
  if (!stale.length) return 0
  const res = await db.botOutbox.updateMany({
    where: { id: { in: stale.map((s) => s.id) }, sentAt: null, dead: false },
    data: { dead: true, deadAt: new Date(), lastError: 'منقضی — بیش از ۲۴ ساعت معلق بود (دور ۲۹)' },
  })
  if (res.count > 0) {
    console.warn(`[outbox] ${res.count} پیام گفتگوییِ کهنهٔ صف منقضی شد — ارسال دیرهنگام اسپم بود`)
    void logBotEvent({
      kind: 'outbox',
      title: `${res.count} پیام کهنهٔ صف منقضی شد`,
      detail: 'پیام‌های صفحه/منو/AI که بیش از ۲۴ ساعت در صف مانده‌اند، دیگر معنا ندارند و ارسالشان حذف شد.',
    })
  }
  return res.count
}

export async function retryOutbox(): Promise<number> {
  const { markOutboxDone, markOutboxFailed } = await import('./bot-stats')
  // دور ۵۳ — نبضِ سرور: هر چرخهٔ تخلیهٔ صف یعنی «این نمونه زنده است».
  // بازیابیِ بعدی با مقایسهٔ همین مُهر، مدت خاموشی را حساب می‌کند.
  await setSetting('serverHeartbeatAt', Date.now()).catch(() => {})
  // دور ۱۳ — هرس هر چرخه: تکرارها ادغام و بروفینگ‌های بی‌وقت منقضی می‌شوند
  await collapseDuplicateOutbox().catch(() => {})
  await expireStaleMorningBriefs().catch(() => {})
  // دور ۲۹ — انقضای پاسخ‌های گفتگوییِ کهنه (ضد-اسپمِ دیرهنگام):
  // پیامِ صفحه/منو/پرامپتِ بیش از ۲۴ ساعت معلق دیگر معنا ندارد؛ قبلاً با
  // backoff شش‌ساعته تا روزها در صف می‌ماند و ناگهان به گوشی می‌ریخت
  // (شاهد: ۱۰ ردیفِ ۱۲-۱۲ که در ۱۵-۱۲ در صف انتظار تحویل بودند).
  await expireStaleConversationalOutbox().catch(() => {})
  const due = await db.botOutbox.findMany({
    where: { sentAt: null, dead: false, nextTryAt: { lte: new Date() } },
    orderBy: { createdAt: 'asc' },
    take: 20,
  })
  let sent = 0
  for (const item of due) {
    let ok = false
    let desc = ''
    let sentMsgId: number | undefined
    try {
      if (item.kind === 'file' && item.filePath) {
        // دور ۷ — noEnqueue: خودِ صف نباید در شکست، ردیف تکراری بزند
        const r = await sendStoredTelegramFile(item.chatId, item.filePath, item.fileName || 'file', { caption: item.caption || undefined, noEnqueue: true, replyToMessageId: item.replyToTgId != null ? Number(item.replyToTgId) : undefined })
        ok = r.ok
        desc = r.error || ''
        sentMsgId = r.messageId
      } else if (item.html) {
        // دور ۳۷ — ریپلای بومی از مسیر صف: reply_parameters حفظ می‌شود
        // دور ۶۳ — noEnqueue: خودِ صف از مسیرِ تازهٔ enqueue در sendTelegramHtmlWithReply
        // ردیفِ تکراری نمی‌سازد (همان قاعدهٔ دور ۷ برای sendCore)
        const r = item.replyToTgId != null
          ? await sendTelegramHtmlWithReply(item.chatId, item.html, Number(item.replyToTgId), undefined, undefined, { noEnqueue: true })
          : await sendTelegramHtml(item.chatId, item.html, { noEnqueue: true })
        ok = r.ok
        desc = r.error || ''
        sentMsgId = r.messageId
      }
    } catch {
      ok = false
    }
    if (ok) {
      await markOutboxDone(item.id)
      sent += 1
      // دور ۳۷ — مُهر نگاشت بعد از تحویل از صف: ردیف چت، message_id واقعی می‌گیرد
      if (item.chatMsgId && sentMsgId) {
        void stampChatMsgTgId(item.chatMsgId, item.chatId === (await getTelegram())?.teacherChatId ? 'teacher' : 'student', sentMsgId)
      }
    } else {
      const attempts = item.attempts + 1
      // دور ۷ — بازبینیِ خطایِ تازهٔ همین تلاش: اگر همیشگی بود (چت مرده/بلاک/
      // chat not found) بلافاصله بازنشسته می‌شود؛ قبلاً خطای کهنهٔ ردیف ذخیره
      // می‌شد و «chat not found» تا ۸ تلاش و روزها هر چرخه دوباره شلیک می‌شد
      // (اسپمِ هر ۵ ثانیه در run.log از همین بود).
      if (desc && !isTransientError(desc)) {
        await db.botOutbox
          .update({ where: { id: item.id }, data: { dead: true, deadAt: new Date(), attempts, lastError: desc.slice(0, 300) } })
          .catch(() => {})
        void logBotEvent({
          kind: 'outbox',
          title: 'پیام صف بازنشسته شد — گیرنده از دسترس خارج است',
          chatId: item.chatId,
          detail: explainTelegramError(desc).slice(0, 200),
        })
      } else if (attempts >= 8) {
        await db.botOutbox.delete({ where: { id: item.id } }).catch(() => {})
        void logBotEvent({ kind: 'error', title: 'پیام صف پس از ۸ تلاش رها شد', chatId: item.chatId, detail: item.html?.slice(0, 100) || undefined })
      } else {
        await markOutboxFailed(item.id, attempts, desc || item.lastError || 'retry failed')
      }
    }
  }
  // دور ۵۳ — زنگ صف: اگر با این همه تلاش هنوز صف انباشته است، استاد باید در پنل
  // سلامت ربات ببیند (نه فقط لاگ کنسول).
  if (due.length >= 20) {
    void logBotEvent({
      kind: 'outbox',
      title: 'صف ارسال انباشته است',
      detail: `${faDigits(due.length)} پیام در صفِ تحویل مانده‌اند — شبکهٔ تلگرام یا مقصد اشکال دارد.`,
    }).catch(() => {})
  }
  return sent
}

// ————————————————————————————————————————————————
//  دور ۵۳ — گزارش بازگشت: سرور بعد از قطعی بالا آمد؛ استاد باید بداند.
//  شاهد ۲۰۲۶-۱۲-۱۲: ۹ پیام واقعی تا صبح در صف ماند و هیچ‌کس خبر نداشت.
//  اکنون: اگر نبضِ قبلی بیش از ۶ دقیقه کهنه باشد یعنی خاموشی داشته‌ایم؛
//  تخلیهٔ فوری صف + پیام «من برگشتم» به گفتگوی استاد.
// ————————————————————————————————————————————

export async function bootRecovery(): Promise<void> {
  try {
    const hb = await getSetting<number>('serverHeartbeatAt').catch(() => null)
    const now = Date.now()
    const downtimeMs = hb && hb > 0 ? now - hb : null
    // تخلیهٔ فوری: صفِ مانده از دوران خاموشی همین حالا برود بیرون
    const sent = await retryOutbox().catch(() => 0)
    await sendScheduledMessages().catch(() => {})
    const wasDown = downtimeMs != null && downtimeMs > 6 * 60_000
    if (wasDown || sent > 0) {
      const minutes = downtimeMs ? Math.max(1, Math.round(downtimeMs / 60_000)) : 0
      const detail = `خاموشی حدود ${faDigits(minutes)} دقیقه — ${faDigits(sent)} پیام معقول تحویل شد.`
      void logBotEvent({
        kind: 'ha',
        title: 'سرور بعد از قطعی برگشت',
        detail,
      }).catch(() => {})
      const t = await getTelegram().catch(() => null)
      if (t?.teacherChatId) {
        void sendTelegramHtml(
          t.teacherChatId,
          `⚡ <b>من برگشتم!</b>\n${wasDown ? `برای مدتی خاموش بودم (${faDigits(minutes)} دقیقه) — الان دوباره آنلاین‌ام.` : 'یک بازگشت کوتاه.'}\n${sent > 0 ? `${faDigits(sent)} پیامِ مانده در صف همین حالا تحویل شد.` : 'چیزی در صف نمانده بود.'}`
        ).catch(() => {})
      }
    }
  } catch (e) {
    console.error('[boot-recovery] failed', e)
  }
}

// ——— پیام‌های زمان‌دار (۵۶) ———

/** ارسال پیام‌های زمان‌دارِ سررسیده — توسط زمان‌بند هر ۵ دقیقه صدا زده می‌شود.
 * دور ۱۷ — هشدارِ «به هیچ‌کس نرسید» برای هر پیام فقط یک‌بار در عمرِ پروسه
 *  (چرخهٔ ۵دقیقه‌ای وگرنه ۲۸۸ ردیف لاگ در روز برای یک چتِ مرده می‌ساخت) */
const warnedScheduled = new Set<string>()

export async function sendScheduledMessages(): Promise<number> {
  const due = await db.scheduledMessage.findMany({
    where: { sentAt: null, at: { lte: new Date() } },
    orderBy: { at: 'asc' },
    take: 20,
  })
  let sent = 0
  for (const msg of due) {
    // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — claim اتمیک: دو نمونهٔ هم‌زمان (ابر + سندباکس)
    // قبلاً هر دو ردیفِ sentAt:null را برمی‌داشتند و پیام گروهی را دوبل می‌فرستادند.
    // updateMany با شرط sentAt:null فقط یک بار مالکیت می‌دهد — بازندهٔ مسابقه
    // ردیف را رها می‌کند. sentCount نهایی پس از ارسال واقعی نوشته می‌شود.
    const claim = await db.scheduledMessage
      .updateMany({ where: { id: msg.id, sentAt: null }, data: { sentAt: new Date() } })
      .catch(() => null)
    if (claim === null || claim.count === 0) continue // نمونهٔ دیگر برد — رد
    let targets: { chatId: string; name: string }[] = []
    if (msg.target === 'student' && msg.studentId) {
      const s = await db.student.findUnique({ where: { id: msg.studentId } })
      if (s?.telegramChatId) targets = [{ chatId: s.telegramChatId, name: s.name }]
    } else if (msg.target === 'level' && msg.level) {
      const students = await db.student.findMany({ where: { archived: false, level: msg.level, telegramChatId: { not: null } } })
      targets = students.map((s) => ({ chatId: s.telegramChatId!, name: s.name }))
    } else {
      const students = await db.student.findMany({ where: { archived: false, telegramChatId: { not: null } } })
      targets = students.map((s) => ({ chatId: s.telegramChatId!, name: s.name }))
    }
    const teacherName = await getTeacherName()
    let count = 0
    for (const target of targets) {
      const html = [
        msg.subject ? `<b>✉️ ${escapeTelegramHtml(msg.subject)}</b>` : '<b>✉️ پیام از استاد</b>',
        '',
        escapeTelegramHtml(msg.text),
        '',
        `— ${escapeTelegramHtml(teacherName)}`,
      ].join('\n')
      const r = await sendTelegramHtml(target.chatId, html)
      if (r.ok) count += 1
    }
    const label = msg.subject || msg.text.slice(0, 80)
    if (targets.length > 0 && count === 0) {
      // دور ۱۷ — قبلاً ردیف حتی با تحویلِ صفر «ارسال‌شده» مُهر می‌خورد و برای همیشه
      // گم می‌شد (شاهد: شاگردی که بات را بسته باشد؛ یک خطای گذرا هم پیام را می‌کشت).
      // اکنون مثل صف outbox تا ۷ روز تلاش می‌ماند؛ بعد از ۷ روز با هشدار کنار می‌رود.
      const ageMs = Date.now() - msg.at.getTime()
      if (ageMs < 7 * 24 * 3600 * 1000) {
        if (!warnedScheduled.has(msg.id)) {
          warnedScheduled.add(msg.id)
          void logBotEvent({ kind: 'warn', title: `پیام زمان‌دار به هیچ‌کس نرسید — در صف می‌ماند و تلاش می‌شود`, detail: label })
        }
        // دور ۳۱ — claim پس داده می‌شود تا چرخهٔ بعدی (و نمونهٔ دیگر) دوباره
        // بتواند بگیرد؛ مُهرِ قطعی فقط پس از ۷ روز یا ارسال موفق است.
        await db.scheduledMessage.update({ where: { id: msg.id }, data: { sentAt: null } }).catch(() => {})
        continue // مُهر نمی‌خورد — چرخهٔ بعدی دوباره می‌گیرد
      }
      await db.scheduledMessage.update({ where: { id: msg.id }, data: { sentAt: new Date(), sentCount: 0 } }).catch(() => {})
      sent += 1
      void logBotEvent({ kind: 'warn', title: `پیام زمان‌دار پس از ۷ روز به هیچ‌کس نرسید — از صف کنار رفت`, detail: label })
      continue
    }
    // دور ۲۹ — گیرنده‌ای نبود (سطح/هدف خالی): قبلاً بی‌صدا «ارسال‌شده با ۰ نفر»
    // مُهر می‌خورد و استاد هرگز نمی‌فهمید پیامش به کسی نرسیده بود
    if (targets.length === 0) {
      void logBotEvent({ kind: 'warn', title: 'پیام زمان‌دار گیرنده‌ای نداشت', detail: `«${label}» — سطح/هدف فعلی هیچ شاگردِ وصل‌شده‌ای ندارد.` })
    }
    await db.scheduledMessage.update({ where: { id: msg.id }, data: { sentCount: count } }).catch(() => {})
    sent += 1
    void logBotEvent({ kind: 'info', title: `پیام زمان‌دار ارسال شد (${count} نفر)`, detail: label })
  }
  return sent
}
