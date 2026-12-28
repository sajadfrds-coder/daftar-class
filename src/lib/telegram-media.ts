/**
 * ————————————————————————————————————————————————
 *  telegram-media — دامنهٔ رسانه و تحویل (دور ۶۰ / فاز ۴)
 * ————————————————————————————————————————————————
 *
 *  رسانهٔ ورودی شاگرد (handleIncomingMedia) · فایل آزاد → استاد ·
 *  تحویل رسانه‌ای تکلیف (processSubmissionMedia) · انتخاب تکلیف برای
 *  تحویل (ent:) · آپلود خودکار در درایوِ خودِ شاگرد · پیام متنی تحویل.
 *
 *  وابستگی یک‌طرفه: media → {chat, tasks, shared, core} — هیچ ماژولی
 *  به media import نمی‌کند (جز روتر).
 *  رفتار ۱:۱ با telegram.ts پیش از برش — فقط جابه‌جایی، بدون تغییر منطق.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { teacherNotifOn } from './notif-prefs'
import { logBotEvent } from './bot-stats'
import {
  TelegramUpdate,
  TgKeyboardButton,
  answerCallback,
  backRow,
  deliverPanel,
  downloadTelegramFile,
  escapeTelegramHtml,
  getTelegram,
  mainKeyboard,
  rememberSeenChat,
  sendChatAction,
  sendStoredTelegramFile,
  sendTelegramFile,
  sendTelegramHtml,
  tg,
} from './telegram-core'
import {
  dropConversation,
  isSpammingChat,
  isChatAllowedForStudent,
  peekConversation,
  setConversation,
  setTeacherReplyTarget,
  whoIsChat,
} from './telegram-shared'
import { notifyTeacherSubmission } from './homework-notify'
import {
  findTeacherMsgByStudentTgId,
  inboxPreview,
  recordChatMessage,
  stampChatMsgTgId,
} from './chat-store'
import { quickReplyRows } from './chat-store-quickreplies'
import { handleTeacherChatMedia } from './telegram-chat'
import {
  runSubmissionSideEffects,
  submissionGate,
  taskPickerKeyboard,
} from './telegram-tasks'


// ——— رسانهٔ در انتظارِ انتخاب تکلیف (۱۳) ———

interface PendingMedia {
  fileId: string
  kind: NonNullable<TelegramUpdate['media']>['kind']
  fileName?: string
  mime?: string
  at: number
}
const pendingMedia = new Map<string, PendingMedia>()
const PENDING_MEDIA_TTL_MS = 10 * 60_000

function storePendingMedia(chatId: string, m: NonNullable<TelegramUpdate['media']>): void {
  pendingMedia.set(chatId, { ...m, at: Date.now() })
  if (pendingMedia.size > 200) {
    for (const [k, v] of pendingMedia) {
      if (Date.now() - v.at > PENDING_MEDIA_TTL_MS) pendingMedia.delete(k)
    }
  }
}

export function takePendingMedia(chatId: string): PendingMedia | null {
  const p = pendingMedia.get(chatId)
  if (!p) return null
  pendingMedia.delete(chatId)
  if (Date.now() - p.at > PENDING_MEDIA_TTL_MS) return null
  return p
}

/** رسانهٔ رسیده از شاگرد → جریان تحویل یا انتخاب تکلیف (۱۳) */
export async function handleIncomingMedia(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
    // دور ۳۵ (چت v2) — رسانهٔ دولطرفه: استاد هم عکس/ویس/فایل در گفتگوی فعال
    // می‌فرستد. اگر گفتگویی باز نباشد، همان راهنمای قبلی می‌آید.
    await handleTeacherChatMedia(u)
    return
  }
  const who = await whoIsChat(u.chatId)
  if (!who) return // غریبه — گیت ورود قبلاً جواب داده
  // دور ۳۶ — رسانهٔ بدون فایل (موقعیت/مخاطب/نظرسنجی): تکلیف نیست، پیام گفتگوست.
  // مستقیم همان مسیر «فایل آزاد» می‌رود: ثبت تاریخچه + فوروارد به استاد.
  if (!u.media && u.meta && who.role === 'student') {
    await sendFreeMediaToTeacher(u, who)
    return
  }
  if (who.role !== 'student') {
    await sendTelegramHtml(u.chatId, 'برای تحویل تکلیف، فایل را از گفتگوی خودِ شاگرد بفرست 🙏', { keyboard: mainKeyboard() })
    return
  }
  const conv = peekConversation(u.chatId)
  if (conv && conv.kind === 'submit') {
    dropConversation(u.chatId)
    await processSubmissionMedia(u, who, conv.refId)
    return
  }
  // تکلیف انتخاب نشده — رسانه را نگه دار و بپرس
  storePendingMedia(u.chatId, u.media!)
  const keyboard = await taskPickerKeyboard(who.id, true)
  if (!keyboard) {
    pendingMedia.delete(u.chatId)
    // نسخهٔ ۳۳ — تکلیف بازی نیست: فایل آزاد مستقیم برای استاد می‌رود (هر محتوایی، نه فقط متن)
    await sendFreeMediaToTeacher(u, who)
    return
  }
  // نسخهٔ ۳۳ — «فایل تکلیف نیست» هم گزینه است: هر فایلی مستقیم به استاد می‌رسد
  const withFree: TgKeyboardButton[][] = [...keyboard]
  withFree.splice(Math.max(0, withFree.length - 1), 0, [
    { text: '📤 فایل تکلیف نیست — بفرست به استاد', callbackData: 'ff:1' },
  ])
  await sendTelegramHtml(
    u.chatId,
    '📤 گرفتمش! این فایل برای <b>کدام تکلیف</b> است؟\n(اگر تکلیف نیست، دکمهٔ آخر را بزن)',
    { keyboard: withFree }
  )
}

/**
 * نسخهٔ ۳۳ — فایل آزاد شاگرد → استاد (هر نوع محتوا، بدون تکلیف).
 * همان حکمِ پیام آزاد متنی: ماتریس اعلان استاد (studentMsg)، ضد-اسپمِ ساعتی،
 * «گیرندهٔ فعال» برای پاسخ استاد و دکمهٔ «پاسخ به شاگرد» زیر فایل.
 * اولویت ارسال: فورواردِ خودِ پیام (بدون دانلود) → دانلود و ارسال مجدد.
 */
export async function sendFreeMediaToTeacher(
  u: TelegramUpdate,
  who: { id: string; name: string },
  presetMedia?: PendingMedia | null
): Promise<void> {
  const t = await getTelegram()
  if (isSpammingChat(u.chatId)) {
    await deliverPanel(u, 'آهسته‌تر 🙏 فایل‌های زیادی در ساعت فرستادی — کمی بعد دوباره بفرست.')
    void logBotEvent({ kind: 'spam', title: 'فایل آزاد بیش از حد', chatId: u.chatId })
    return
  }
  if (!t?.teacherChatId) {
    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏', { keyboard: mainKeyboard() })
    return
  }
  if (!(await teacherNotifOn('studentMsg'))) {
    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی استاد اعلان پیام شاگرد را خاموش کرده است 🙏', { keyboard: mainKeyboard() })
    return
  }
  const media = presetMedia || u.media
  // دور ۳۶ — رسانهٔ بدون فایل: meta جایگزین media است؛ فورواردِ خودِ پیام
  // (messageId) موقعیت/مخاطب/نظرسنجی را عیناً به استاد می‌رساند.
  if (!media && !u.meta) {
    await sendTelegramHtml(u.chatId, 'فایلی برای ارسال پیدا نشد — دوباره بفرستش.', { keyboard: mainKeyboard() })
    return
  }
  // گفتگوی پیوسته: پاسخ بعدی استاد بدون دکمه به همین شاگرد می‌رسد
  await setTeacherReplyTarget(who.id)
  const kindFa: Record<string, string> = {
    photo: 'عکس', voice: 'ویس', audio: 'صدا', video: 'ویدیو',
    document: 'فایل', animation: 'گیف', sticker: 'استیکر', video_note: 'ویدیو-پیام',
    // دور ۳۶ — رسانه‌های بدون فایل
    location: '📍 موقعیت', contact: '👤 مخاطب', poll: '📊 نظرسنجی',
  }
  const label = escapeTelegramHtml(who.name)
  // دور ۳۶ — ریپلای بومی شاگرد روی پیام/فایل قبلی استاد → زمینهٔ «↩️ در جواب…»
  let replyCtx = ''
  let replyToId: string | null = null
  if (u.replyToMessageId) {
    const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
    if (src) {
      replyToId = src.id
      const full = await db.chatMessage.findUnique({ where: { id: src.id }, select: { body: true, kind: true } })
      if (full && full.kind === 'text' && full.body) {
        replyCtx = `↩️ <i>در جواب پیام خودم: ${escapeTelegramHtml(full.body.slice(0, 80))}${full.body.length > 80 ? '…' : ''}</i>\n`
      } else if (full) {
        replyCtx = `↩️ <i>در جواب ${inboxPreview(full.body, full.kind)}ی خودم</i>\n`
      }
    }
  }
  // دور ۳۶ — پیش‌ثبت در تاریخچه (رسانهٔ شاگرد هم مثل متن ماندگار است)؛
  // بعد از فوروارد موفق، message_id نسخهٔ استاد مهر می‌خورد.
  // دور ۳۷ — ویرایش کپشن رسانه: ردیف همان پیام به‌روزرسانی می‌شود و به‌جای
  // فوروارد تکراری، اطلاع ✏️ می‌رود (کپشن بدون فایل معنا ندارد — متن کافی است).
  // دور ۳۸ — آلبوم: «یک» ردیف برای کل آلبوم. kind عکس/ویدئوی عضو اول، کپشن
  // متن ردیف، و srcMsgId = پیامِ کپشن‌دار (کلید ویرایش). مُهر همهٔ اعضا بعد
  // از فوروارد روی همین ردیف می‌نشیند.
  const isAlbum = Boolean(u.albumMedia && u.albumMedia.length > 1 && !presetMedia)
  const rec = await recordChatMessage({
    studentId: who.id, sender: 'student',
    body: (u.text || (u.meta ? u.meta.text : '')).slice(0, 1000),
    kind: u.meta ? u.meta.kind : (media ? media.kind : 'text'),
    fileId: media?.fileId ?? null, fileName: media?.fileName ?? null, mime: media?.mime ?? null,
    fromRole: 's', delivered: Boolean(t?.teacherChatId), replyToId,
    isEdit: u.isEdit,
    srcMsgId: isAlbum
      ? (u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null)
      : (u.messageId != null ? BigInt(u.messageId) : null),
    srcChatId: u.chatId,
  })
  if (rec.ok && rec.edited) {
    if (t?.teacherChatId) {
      void sendTelegramHtml(
        t.teacherChatId,
        `✏️ <b>${escapeTelegramHtml(who.name)}</b> کپشن رسانه‌اش را ویرایش کرد:\n\n${escapeTelegramHtml((u.text || u.meta?.text || '…').slice(0, 800))}`
      )
    }
    await deliverPanel(u, 'ویرایشش ثبت شد ✅')
    await rememberSeenChat(u, who.name)
    return
  }
  const album = isAlbum ? u.albumMedia! : null
  const hdr = u.meta
    ? `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}${u.meta.text ? `: ${escapeTelegramHtml(u.meta.text.slice(0, 120))}` : ''}`
    : album
      ? `📤 <b>آلبوم از ${label}</b> (${album.length} رسانه)${u.text ? ` — ${escapeTelegramHtml(u.text.slice(0, 120))}` : ''}`
      : `📤 <b>فایل از ${label}</b> (${kindFa[media?.kind || ''] || 'فایل'}) — تکلیف نیست`
  void sendTelegramHtml(
    t.teacherChatId,
    `${hdr}\n${replyCtx}`,
    // دور ۳۶ — پاسخ سریع زیر فورواردِ رسانه هم (مثل متن)
    {
      keyboard: [
        [{ text: `💬 پاسخ به ${label.slice(0, 20)}`, callbackData: `reply:${u.chatId}` }],
        ...quickReplyRows(who.id),
      ],
    }
  )
  let delivered = false
  // دور ۳۸ — آلبوم: همهٔ اعضا یک‌جا با فوروارد ترتیبی — تلگرام پیام‌های
  // هم‌گروه را در چت مقصد به‌صورت آلبوم بازسازی می‌کند.
  if (album) {
    let fwdOk = 0
    const sentIds: number[] = []
    for (const member of album) {
      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: member.messageId })
      if (fr.ok && fr.result?.message_id) {
        fwdOk++
        sentIds.push(fr.result.message_id)
      }
    }
    delivered = fwdOk === album.length
    // مُهر همهٔ اعضا: ریپلای استاد روی «هر» عکس آلبوم به همین ردیف وصل می‌شود
    if (fwdOk && rec.ok) for (const mid of sentIds) void stampChatMsgTgId(rec.id, 'teacher', mid)
  } else if (!presetMedia && u.messageId) {
    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: u.messageId })
    delivered = fr.ok
    // دور ۳۶ — مُهر message_id فوروارد روی ردیف ثبت‌شده (ریپلای بومی استاد)
    if (fr.ok && rec.ok && fr.result?.message_id) {
      void stampChatMsgTgId(rec.id, 'teacher', fr.result.message_id)
    }
  }
  if (!delivered) {
    if (u.meta && !media) {
      // بازسازی متنی وقتی فوروارد نشد — محتوا از بین نمی‌رود
      const r = await sendTelegramHtml(t.teacherChatId, `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}: ${escapeTelegramHtml(u.meta.text.slice(0, 200))}`)
      delivered = r.ok
      if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
    } else if (media) {
      void sendChatAction(t.teacherChatId, 'upload_document')
      const buffer = await downloadTelegramFile(media.fileId)
      if (buffer) {
        const fileName =
          media.fileName ||
          (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
        const r = await sendTelegramFile(t.teacherChatId, buffer, fileName, media.mime || 'application/octet-stream', {
          caption: `📤 ${label}`,
        })
        delivered = r.ok
        if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
      }
    }
  }
  await deliverPanel(
    u,
    delivered
      ? '📤 فایلت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
      : 'فایل ثبت شد ولی الان به استاد نرسید 🙈 — دوباره بفرستش.'
  )
  await rememberSeenChat(u, who.name)
  void logBotEvent({ kind: 'info', title: `فایل آزاد: ${who.name} (${u.meta ? u.meta.kind : media?.kind || 'text'})`, chatId: u.chatId, studentId: who.id })
}

/** ذخیرهٔ رسانه به‌عنوان تحویل تکلیف — ۱۳ */
async function processSubmissionMedia(
  u: TelegramUpdate,
  who: { id: string; name: string },
  taskId: string,
  presetMedia?: PendingMedia
): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
  if (!task || task.studentId !== who.id) {
    await sendTelegramHtml(u.chatId, 'این تکلیف مالِ تو نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  const gate = await submissionGate(u, task)
  if (!gate) return

  const media = presetMedia || (u.media ? { ...u.media } : null)
  if (!media) {
    setConversation(u.chatId, 'submit', taskId)
    await sendTelegramHtml(u.chatId, 'فایل یا متن تحویلت را بفرست.')
    return
  }
  await sendTelegramHtml(u.chatId, '⏳ دارم فایلت را می‌گیرم…')
  const buffer = await downloadTelegramFile(media.fileId)
  if (!buffer) {
    storePendingMedia(u.chatId, media)
    setConversation(u.chatId, 'submit', taskId)
    await sendTelegramHtml(u.chatId, 'فایل را نتوانستم بگیرم 🙈 دوباره بفرستش (حجمش باید زیر ۲۰ مگابایت باشد).')
    return
  }
  const isAudio = (media.mime || '').startsWith('audio/') || media.kind === 'voice'
  const fileName =
    media.fileName ||
    (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
  const mime = media.mime || 'application/octet-stream'

  const { saveFile, getOrCreateHomeworkFolder } = await import('./storage')
  const { getJalaliParts } = await import('./jalali')
  // دور ۷۳ — هم‌ساختار با جریان چندفایلی: ماه/روز شمسی + زیرپوشهٔ تکلیف
  // (پیش از این فایل‌های این مسیر در پوشهٔ تختِ «شاگرد — نام» می‌نشستند)
  const jalali = getJalaliParts(new Date())
  const folder = await getOrCreateHomeworkFolder(
    { id: task.studentId, name: task.student.name },
    jalali.jm,
    jalali.jd,
    task.title
  )
  let storedKey: string
  try {
    storedKey = await saveFile(buffer, fileName, mime, { compressAudio: true, driveFolderId: folder })
  } catch {
    await sendTelegramHtml(u.chatId, 'ذخیرهٔ فایل ناموفق بود 🙈 دوباره امتحان کن.', { keyboard: mainKeyboard() })
    return
  }

  const subData = {
    driveLink: task.submission?.driveLink ?? null,
    note: u.text ? u.text.slice(0, 500) : task.submission?.note ?? null,
    fileName: isAudio ? (task.submission?.fileName ?? null) : fileName,
    filePath: isAudio ? (task.submission?.filePath ?? null) : storedKey,
    audioPath: isAudio ? storedKey : (task.submission?.audioPath ?? null),
    audioName: isAudio ? fileName : (task.submission?.audioName ?? null),
    submittedAt: new Date(),
  }
  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
  await db.taskEdit.create({ data: { taskId: task.id, summary: `تحویل از تلگرام (${media.kind})` } }).catch(() => {})

  await sendTelegramHtml(
    u.chatId,
    `📤 تحویل «<b>${escapeTelegramHtml(task.title)}</b>» ثبت شد ✅\nممنون! استاد خبردار شد — نتیجهٔ بررسی را همین‌جا می‌فرستم.`,
    { keyboard: mainKeyboard() }
  )
  void logBotEvent({ kind: 'info', title: `تحویل از تلگرام: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })

  // دور ۸۴ — اعلانِ غنی و مقاومِ تحویلِ مدیا: قبلاً متنِ خامِ دوخطی می‌رفت که
  // نه از ماتریسِ اعلان می‌گذشت و نه fallbackِ صف داشت (برخلافِ متنِ دور ۸۳)؛
  // حالا هم‌قاموسِ همهٔ مسیرها از notifyTeacherSubmission می‌گذرد
  void notifyTeacherSubmission({
    studentName: who.name,
    taskTitle: task.title,
    source: 'bot-media',
    attemptNo: task.submission?.attemptNo ?? 1,
    fileNames: [fileName],
    audioName: isAudio ? fileName : null,
    submittedAt: new Date(),
  })
  // خودِ فایل هم برای استاد می‌رود — از کلیدِ ذخیره‌شده می‌خواند تا شکستِ گذرا
  // خودش به صفِ BotOutbox برود (خطای گذرای بافر خام قابل بازخوانی نبود)
  const t = await getTelegram()
  if (t?.teacherChatId) {
    void sendStoredTelegramFile(t.teacherChatId, storedKey, fileName, {
      caption: `📤 ${escapeTelegramHtml(who.name)} — ${escapeTelegramHtml(task.title)}`,
    }).catch(() => {})
  }

  await runSubmissionSideEffects(task.id)

  // ——— آپلود خودکار در گوگل درایوِ خودِ شاگرد (نسخهٔ ۱۵) ———
  // دور ۷۹ — storedKey هم پاس می‌شود تا شکستِ گذرای آینه به صفٔ مقاوم برود
  void maybeUploadToStudentDrive(task, buffer, fileName, mime, storedKey)
}

/**
 * آپلود خودکار تحویل در گوگل درایوِ شخصیِ شاگرد (نسخهٔ ۱۵).
 * اگر شاگرد وصل نباشد، بی‌صدا رد می‌شود — تحویلِ داخل ربات/پنل همیشه کامل است.
 * دور ۷۹ — شکستِ گذرا به صفٔ مقاوم درایو می‌رود (زمان‌بند با backoff دوباره
 * می‌زند؛ بایت‌ها از storedKey). علت همیشگی صف نمی‌شود.
 */
async function maybeUploadToStudentDrive(
  task: { id: string; title: string; studentId: string },
  buffer: Buffer,
  fileName: string,
  mime: string,
  storedKey?: string
): Promise<void> {
  try {
    const { getStudentDrive, uploadToStudentDrive } = await import('./student-drive')
    const conn = await getStudentDrive(task.studentId)
    if (!conn) return // وصل نیست — بی‌صدا رد شو
    const r = await uploadToStudentDrive(task.studentId, buffer, fileName, mime, task.title)
    if (r.ok && r.link) {
      await db.submission.update({ where: { taskId: task.id }, data: { studentDriveLink: r.link } }).catch(() => {})
      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
      if (s?.telegramChatId) {
        void sendTelegramHtml(
          s.telegramChatId,
          [
            `☁️ فایلت در <b>گوگل درایو خودت</b> هم ذخیره شد ✅`,
            // دور ۷۳ — پوشهٔ تاریخ + زیرپوشهٔ همین تکلیف (نه فقط تاریخ)
            `پوشهٔ تکلیف: <code>Spanish_Academy_Homework/…/…/${escapeTelegramHtml(task.title.slice(0, 40))}</code>`,
            r.folderLink ? `📂 ${escapeTelegramHtml(r.folderLink)}` : '',
            escapeTelegramHtml(r.link),
          ].filter(Boolean).join('\n')
        ).catch(() => {})
      }
    } else if (r.reason && r.reason !== 'not-connected' && r.reason !== 'drive-not-configured') {
      // خطای واقعی — تحویلِ اصلی سالم است؛ فقط خبر می‌دهیم درایو پایش مشکل دارد
      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
      if (s?.telegramChatId) {
        void sendTelegramHtml(
          s.telegramChatId,
          `☁️ ذخیرهٔ فایل در گوگل درایوت الان نشد (${escapeTelegramHtml(String(r.reason).slice(0, 80))}) — تحویلت داخل ربات کامل ثبت شد. بعداً خودکار دوباره امتحان می‌کنم.`
        ).catch(() => {})
      }
      // دور ۷۹ — گذرا؟ به صفِ مقاوم درایو (توکنِ مرده/expired صف نمی‌شود — بی‌فایده)
      if (storedKey && r.reason !== 'expired') {
        const { enqueueDriveOutbox } = await import('./drive-outbox')
        void enqueueDriveOutbox({
          target: 'studentMirror',
          studentId: task.studentId,
          taskId: task.id,
          filePath: storedKey,
          fileName,
          mimeType: mime,
          fileSize: buffer.length,
          taskTitle: task.title,
        }).catch(() => {})
      }
    }
  } catch { /* هرگز نباید مسیرِ اصلیِ تحویل را خراب کند */ }
}

/** متنِ شاگرد در جریان تحویل → ثبت به‌عنوان پیام تحویل (۱۳) */
export async function handleSubmitText(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  const who = await whoIsChat(u.chatId)
  if (!who || who.role !== 'student' || who.id !== task.studentId) {
    await sendTelegramHtml(u.chatId, '🔒 تحویل فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const gate = await submissionGate(u, task)
  if (!gate) return
  const note = u.text.slice(0, 500)
  const subData = {
    driveLink: task.submission?.driveLink ?? null,
    note,
    fileName: task.submission?.fileName ?? null,
    filePath: task.submission?.filePath ?? null,
    audioPath: task.submission?.audioPath ?? null,
    audioName: task.submission?.audioName ?? null,
    submittedAt: new Date(),
  }
  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
  await db.taskEdit.create({ data: { taskId: task.id, summary: 'تحویل متنی از تلگرام' } }).catch(() => {})
  await sendTelegramHtml(
    u.chatId,
    `📤 ثبت شد ✅ پیامِ تحویلت برای «<b>${escapeTelegramHtml(task.title)}</b>» ذخیره شد.\nاگر فایل/عکس/ویس هم داری، همین‌جا بفرست تا اضافه شود.`,
    { keyboard: mainKeyboard() }
  )
  void logBotEvent({ kind: 'info', title: `تحویل متنی: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })
  // دور ۸۳ — اعلانِ غنی و مقاومِ تحویل متنی/مدیای تلگرام (ماتریس + fallback صف)
  void notifyTeacherSubmission({
    studentName: who.name,
    taskTitle: task.title,
    source: 'bot-text',
    attemptNo: task.submission?.attemptNo ?? 1,
    note,
    submittedAt: new Date(),
  })
  await runSubmissionSideEffects(task.id)

  // ——— نسخهٔ ۱۵: متنِ تحویل هم در درایوِ خودِ شاگرد ذخیره می‌شود ———
  void maybeUploadToStudentDrive(
    task,
    Buffer.from(`📚 ${task.title}\n\n— پاسخ من —\n\n${note}`, 'utf8'),
    `respuesta-${Date.now()}.txt`,
    'text/plain'
  )
}

export async function handleEntregarPick(u: TelegramUpdate, taskId: string): Promise<void> {
  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true } })
  if (!task) {
    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, task.student))) {
    void answerCallback(u, '🔒 تحویل فقط از گفتگوی خودِ شاگرد')
    return
  }
  const gate = await submissionGate(u, task)
  if (!gate) return
  // اگر رسانه‌ای در انتظار بود، همان را تحویل کن
  const pending = takePendingMedia(u.chatId)
  if (pending) {
    await processSubmissionMedia(u, { id: task.studentId, name: task.student.name }, taskId, pending)
    return
  }
  setConversation(u.chatId, 'submit', taskId)
  // دور ۵۴ — دکمهٔ ورود به ارسال چندفایلی: پیش از این هیچ راهی برای شروعِ
  // ماژول چندفایلی وجود نداشت (کل ماژول یتیم بود). حالا از همین کارت شروع می‌شود.
  await deliverPanel(
    u,
    `خب! تحویلِ «<b>${escapeTelegramHtml(task.title)}</b>»:\nحالا فایل/عکس/ویس تحویلت را بفرست — یا اگر فقط متنی است، متنش را بنویس.\nچند فایل داری؟ «📎 ارسال چندفایلی» را بزن.`,
    [
      [{ text: '📎 ارسال چندفایلی', callbackData: `mn:mfstart:${taskId}` }],
      ...backRow('tasks'),
    ]
  )
}
