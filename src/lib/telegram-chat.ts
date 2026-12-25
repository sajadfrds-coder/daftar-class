/**
 * ————————————————————————————————————————————————
 *  telegram-chat — دامنهٔ گفتگو (دور ۶۰ / فاز ۴)
 * ————————————————————————————————————————————————
 *
 *  اینباکس گفتگوهای استاد (chatinbox/chopen) · پاسخ سریع (qr:) ·
 *  گفتگوی پیوستهٔ استاد↔شاگرد (reply:/پیام آزاد استاد) · رسانهٔ استاد
 *  در گفتگوی فعال · ریپلای بومی دوطرفه + رسید خواندن (chseen).
 *
 *  رفتار ۱:۱ با telegram.ts پیش از برش — فقط جابه‌جایی، بدون تغییر منطق.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { faDigits, formatJalaliWithWeekday } from '@/lib/jalali'
import {
  TelegramUpdate,
  TgKeyboardButton,
  answerCallback,
  deliverPanel,
  downloadTelegramFile,
  escapeTelegramHtml,
  getTelegram,
  sendChatAction,
  sendTelegramFile,
  sendTelegramHtml,
  sendTelegramHtmlWithReply,
  teacherMenuButtons,
  tg,
} from './telegram-core'
import {
  STRANGER_REPLY_COOLDOWN_MS,
  getTeacherReplyTarget,
  setConversation,
  setTeacherReplyTarget,
  strangerRepliedAt,
  sweepStrangerMaps,
  whoIsChat,
} from './telegram-shared'
import {
  findStudentMsgByTeacherTgId,
  findTeacherMsgByStudentTgId,
  inboxPreview,
  markStudentThreadRead,
  recordChatMessage,
  stampChatMsgTgId,
} from './chat-store'
import { QUICK_REPLIES, quickReplyRows } from './chat-store-quickreplies'


// ————————— دور ۳۵ (چت v2): اینباکس گفتگوها، بازکردن گفتگو، پاسخ سریع —————————

/** پیام‌های آزاد استاد چطور شمول خوانده‌شدن بگیرند؟ دکمهٔ chseen زیر پیام‌های
 *  استاد به شاگرد می‌رسد؛ اینجا فقط مهر می‌زنیم — بدون پیام اضافه. */

/** اینباکس استاد — آخرین گفتگوی هر شاگرد + نخوانده‌ها (دور ۳۵) */
export async function handleChatInbox(u: TelegramUpdate): Promise<void> {
  const { teacherInbox } = await import('./chat-store')
  const items = await teacherInbox()
  if (items.length === 0) {
    await deliverPanel(u, 'هنوز گفتگویی ثبت نشده — وقتی شاگردی پیام بدهد اینجا می‌آید. 💬')
    return
  }
  const totalUnread = items.reduce((a, b) => a + b.unread, 0)
  const lines: string[] = [
    totalUnread > 0
      ? `💬 <b>گفتگوها</b> — ${faDigits(totalUnread)} پیام نخوانده در ${faDigits(items.filter((x) => x.unread > 0).length)} گفتگو 🟡`
      : '💬 <b>گفتگوها</b> — همه خوانده شده ✅',
  ]
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < items.length && i < 12; i++) {
    const it = items[i]
    const unseen = it.unread > 0 ? ` <b>(${faDigits(it.unread)} نخوانده)</b>` : ''
    lines.push(
      `${it.unread > 0 ? '🟡' : '⚪️'} <b>${escapeTelegramHtml(it.name)}</b>${unseen}\n` +
      `    ${escapeTelegramHtml(inboxPreview(it.lastBody, it.lastKind))} — <i>${formatJalaliWithWeekday(it.lastAt)}</i>`
    )
    rows.push([{ text: `${it.unread > 0 ? '🟡' : '💬'} ${it.name.slice(0, 24)}${it.unread > 0 ? ` (${faDigits(it.unread)})` : ''}`, callbackData: `chopen:${it.studentId}` }])
  }
  if (items.length > 12) lines.push(`… و ${faDigits(items.length - 12)} گفتگوی دیگر`)
  await deliverPanel(u, lines.join('\n'), [...rows, [{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }]])
}

/** بازکردن گفتگوی یک شاگرد: تاریخچهٔ اخیر + گیرندهٔ فعال می‌شود + نخوانده‌ها خوانده */
export async function handleChatOpen(u: TelegramUpdate, studentId: string): Promise<void> {
  const { chatHistory } = await import('./chat-store')
  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
  if (!st) {
    await deliverPanel(u, 'این شاگرد پیدا نشد.')
    return
  }
  await markStudentThreadRead(st.id)
  const hist = await chatHistory(st.id, 12)
  const lines = [`💬 <b>گفتگو با ${escapeTelegramHtml(st.name)}</b> — آخرین پیام‌ها:`]
  if (hist.length === 0) {
    lines.push('هنوز پیامی ردوبدل نشده.')
  } else {
    for (const m of hist) {
      const who = m.sender === 'teacher' ? '👤 استاد' : `🧑‍🎓 ${escapeTelegramHtml(st.name)}`
      const body = m.kind === 'text' ? escapeTelegramHtml(m.body.slice(0, 160) || '…') : `[${inboxPreview(m.body, m.kind)}]`
      // دور ۳۶ — زمینهٔ ریپلای در تاریخچه
      const rctx = m.replyTo
        ? `↩️ <i>در جواب ${m.replyTo.sender === 'teacher' ? 'پیام استاد' : 'پیام خودش'}${m.replyTo.kind === 'text' && m.replyTo.body ? `: ${escapeTelegramHtml(m.replyTo.body.slice(0, 40))}${m.replyTo.body.length > 40 ? '…' : ''}` : ''}</i> `
        : ''
      lines.push(`${who}: ${rctx}${body}`)
    }
  }
  // گفتگوی فعال همین شاگرد می‌شود (اگر تلگرامش وصل است)
  if (st.telegramChatId) {
    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
    await setTeacherReplyTarget(st.id)
    lines.push('\n<i>گفتگو باز شد — هر چه بنویسی/بفرستی مستقیم به او می‌رود.</i>')
  } else {
    lines.push('\n⚠️ تلگرام این شاگرد وصل نیست — پاسخ فقط در تاریخچه ثبت می‌شود.')
  }
  await deliverPanel(
    u,
    lines.join('\n'),
    [
      ...quickReplyRows(studentId),
      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
    ]
  )
}

/** ارسال پاسخ سریع — همان مسیر ثبت/رسیدِ پیام متنی استاد */
export async function handleQuickReply(u: TelegramUpdate, studentId: string, idx: number): Promise<void> {
  const text = QUICK_REPLIES[idx] ?? QUICK_REPLIES[0]
  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
  if (!st) {
    await deliverPanel(u, 'شاگرد پیدا نشد.')
    return
  }
  let delivered = false
  if (st.telegramChatId) {
    const r = await sendTelegramHtml(st.telegramChatId, `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(text)}`, {
      keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
    })
    delivered = r.ok
  }
  await recordChatMessage({ studentId: st.id, sender: 'teacher', body: text, kind: 'text', fromRole: 't', delivered })
  await markStudentThreadRead(st.id)
  if (st.telegramChatId) {
    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
    await setTeacherReplyTarget(st.id)
  }
  await deliverPanel(
    u,
    delivered
      ? `✅ رسید به ${escapeTelegramHtml(st.name)}\n<i>گفتگو باز است — ادامه بده.</i>`
      : 'ارسال نشد 🙈 تلگرام این شاگرد وصل نیست یا بلاک کرده.',
    [
      ...quickReplyRows(studentId),
      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
    ]
  )
}

/**
 * دور ۳۵ (چت v2) — رسانهٔ استاد در گفتگوی فعال: فورواردِ عینی به چت شاگرد.
 * قبلاً استاد اصلاً نمی‌توانست عکس/ویس بفرستد («از پنل مدیریت» می‌گرفت) و
 * توضیحِ صوتی/تصویری — مهم‌ترین ابزار معلم زبان — در گفتگو غایب بود.
 * ترتیب: فوروارد تلگرامی (ارزان و بی‌افت کیفیت) → بازارسال بافر → خطای روشن.
 */
export async function handleTeacherChatMedia(u: TelegramUpdate): Promise<void> {
  // دور ۳۶ — ریپلای بومی استاد بر گیرندهٔ فعال مقدم است (مثل متن)
  let target = await getTeacherReplyTarget()
  let replyToId: string | null = null
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src) {
      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
      if (st?.telegramChatId) {
        target = { studentId: st.id, name: st.name, chatId: st.telegramChatId }
        replyToId = src.id
      }
    }
  }
  const media = u.media
  if (!target) {
    await sendTelegramHtml(
      u.chatId,
      'برای فرستادن فایل، اول گیرنده را انتخاب کن — از «💬 گفتگوها» یا بنویسش تا شاگردها بیایند.',
      { keyboard: teacherMenuButtons() }
    )
    return
  }
  if (!media) {
    await sendTelegramHtml(u.chatId, 'فایلی پیدا نشد — دوباره بفرستش.')
    return
  }
  // پیام مبنا برای ریپلایِ بومی در چت شاگرد
  let nativeReplyId: number | null = null
  if (replyToId) {
    const dst = await db.chatMessage.findUnique({ where: { id: replyToId }, select: { tgMsgIdStudent: true } })
    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
  }
  const kindFa: Record<string, string> = {
    photo: '📷 عکس', voice: '🎙 ویس', audio: '🎵 صدا', video: '🎬 ویدیو',
    document: '📎 فایل', animation: '🎞 گیف', sticker: '🖼 استیکر', video_note: '🎥 ویدیو-پیام',
  }
  let delivered = false
  let sentMsgId: number | undefined
  // دور ۳۸ — آلبوم استاد: «یک» ردیف چت برای کل آلبوم + فوروارد ترتیبی همهٔ
  // اعضا (تلگرام فوروارد پیام‌های هم‌گروه را آلبوم بازسازی می‌کند). ثبت قبل
  // از ارسال تا مُهرِ همهٔ اعضا روی همین ردیف بنشیند و ویرایش کپشن هم همین‌جا.
  const album = u.albumMedia && u.albumMedia.length > 1 ? u.albumMedia : null
  const albumRec = album
    ? await recordChatMessage({
        studentId: target.studentId, sender: 'teacher',
        body: u.text.slice(0, 1000), kind: media.kind,
        fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
        fromRole: 't', delivered: true, replyToId,
        isEdit: u.isEdit, srcMsgId: u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null, srcChatId: u.chatId,
      })
    : null
  if (albumRec && albumRec.ok && albumRec.edited) {
    void sendTelegramHtml(target.chatId, `✏️ <i>استاد کپشن آلبوم را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`)
    return
  }
  if (album && !nativeReplyId) {
    let fwdOk = 0
    const sentIds: number[] = []
    for (const member of album) {
      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: member.messageId })
      if (fr.ok && fr.result?.message_id) {
        fwdOk++
        sentIds.push(fr.result.message_id)
      }
    }
    delivered = fwdOk === album.length
    sentMsgId = sentIds[0]
    // مُهر همهٔ اعضا روی همان ردیفِ واحد آلبوم
    if (fwdOk && albumRec?.ok) for (const mid of sentIds) void stampChatMsgTgId(albumRec.id, 'student', mid)
  } else if (u.messageId && !nativeReplyId) {
    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: u.messageId })
    delivered = fr.ok
    sentMsgId = fr.ok ? fr.result?.message_id : undefined
  }
  // ۲) بازارسال بافر (فوروارد شکست خورد یا ریپلای بومی لازم است)
  if (!delivered) {
    const buffer = await downloadTelegramFile(media.fileId)
    if (buffer) {
      const fileName = media.fileName || `file-${Date.now()}`
      const r = await sendTelegramFile(target.chatId, buffer, fileName, media.mime || 'application/octet-stream', {
        caption: u.text ? `💬 پیام استاد: ${u.text.slice(0, 200)}` : undefined,
        replyToMessageId: nativeReplyId ?? undefined,
      })
      delivered = r.ok
      sentMsgId = r.messageId
    }
  }
  // ۳) فورواردِ موفقِ بدون ریپلای که ریپلای لازم داشت → متن زمینه می‌چسبد
  if (delivered && nativeReplyId && sentMsgId == null) {
    void sendTelegramHtmlWithReply(
      target.chatId,
      `↩️ <i>در جواب پیام شما</i>\n${escapeTelegramHtml(u.text.slice(0, 300)) || '📎 فایل'}`,
      nativeReplyId
    )
  }
  // ثبت در تاریخچهٔ گفتگو (چت v2) + خواندن نخوانده‌ها + نگاشت دو طرف (دور ۳۶)
  // دور ۳۸ — آلبوم همین‌جا بالاتر ثبت شده (یک ردیف برای کل آلبوم)؛ دوباره ثبت نمی‌شود
  if (!albumRec) {
    await recordChatMessage({
      studentId: target.studentId, sender: 'teacher',
      body: u.text.slice(0, 1000), kind: media.kind,
      fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
      fromRole: 't', delivered, replyToId,
      tgMsgIdStudent: delivered && sentMsgId ? BigInt(sentMsgId) : null,
      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
    })
  }
  await markStudentThreadRead(target.studentId)
  setConversation(u.chatId, 'teacher_reply', target.chatId)
  await sendTelegramHtml(
    u.chatId,
    delivered
      ? `✅ ${kindFa[media.kind] || 'فایل'} به ${escapeTelegramHtml(target.name)} رسید\n<i>گفتگو باز است — متن و فایل بعدی هم به او می‌رود.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
  void (await import('./sync')).kickSync()
}

// ——— پاسخ سریع استاد (۵۵) + گفتگوی پیوسته (۱۲) ———

export async function handleReplyCallback(u: TelegramUpdate, targetChatId: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  setConversation(u.chatId, 'teacher_reply', targetChatId)
  // گیرندهٔ فعال استاد همین شاگرد می‌شود — پیام‌های بعدی بدون دکمه به او می‌رسد
  const st = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false }, select: { id: true, name: true } })
  if (st) {
    await setTeacherReplyTarget(st.id)
    // دور ۳۵ — استاد گفتگو را باز کرد: نخوانده‌های این شاگرد دیده‌شده
    await markStudentThreadRead(st.id)
  }
  const cur = await getTeacherReplyTarget()
  await sendTelegramHtml(
    u.chatId,
    `✍️ متن پاسخ را بنویس — مستقیم به گفتگوی ${escapeTelegramHtml(st?.name || cur?.name || 'شاگرد')} می‌رود.\n<i>گفتگو باز می‌ماند — هر پیام بعدی‌ات هم به او می‌رسد.</i>`
  )
}

export async function handleTeacherReplyText(u: TelegramUpdate, targetChatId: string): Promise<void> {
  const t = await getTelegram()
  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
  const student = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false } })
  const name = student?.name || null
  // ——— دور ۳۶: ریپلای بومی استاد ———
  // استاد روی پیامِ فورواردشدهٔ شاگرد «Reply» زده: از روی message_id همان
  // فوروارد، ChatMessage اصلی پیدا می‌شود و پیام استاد به آن وصل می‌گردد
  // (replyToId)؛ در چت شاگرد هم با reply_parameters به همان پیام می‌چسبد.
  let replyToId: string | null = null
  let nativeReplyId: number | null = null
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src && src.studentId === student?.id) {
      replyToId = src.id
      // در چت شاگرد، پیام استاد به نسخهٔ تحویل‌شدهٔ همان پیام می‌چسبد
      const dst = await db.chatMessage.findUnique({ where: { id: src.id }, select: { tgMsgIdStudent: true } })
      nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
    }
  }
  const r = nativeReplyId
    ? await sendTelegramHtmlWithReply(
        targetChatId,
        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        nativeReplyId,
        [[{ text: '👁 خواندم', callbackData: 'chseen' }]]
      )
    : await sendTelegramHtml(
        targetChatId,
        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        // دور ۳۵ (چت v2) — شاگرد با «خواندم» رسید خواندن را برمی‌گرداند
        { keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] }
      )
  // دور ۳۵ (چت v2) — پاسخ استاد هم در تاریخچه ثبت می‌شود؛ و چون خودِ استاد
  // این‌جا جواب داده، کل نخوانده‌های این شاگرد «دیده‌شده» علامت می‌خورد.
  // دور ۳۶ — replyToId و tgMsgIdStudent (برای ریپلای بعدی شاگرد) هم می‌نشیند.
  if (student) {
    const rec = await recordChatMessage({
      studentId: student.id, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
      fromRole: 't', delivered: r.ok, replyToId,
      tgMsgIdStudent: r.ok && r.messageId ? BigInt(r.messageId) : null,
      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
    })
    await markStudentThreadRead(student.id)
    // دور ۳۷ — ویرایش پیام استاد: اطلاع ✏️ به شاگرد، نه پیام تازه
    if (rec.ok && rec.edited) {
      void sendTelegramHtml(
        targetChatId,
        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
      )
      return
    }
  }
  // گفتگو ادامه دارد (۱۲): مسلح‌ماندن + گیرندهٔ فعال
  setConversation(u.chatId, 'teacher_reply', targetChatId)
  if (student) await setTeacherReplyTarget(student.id)
  await sendTelegramHtml(
    u.chatId,
    r.ok
      ? `✅ رسید به ${escapeTelegramHtml(name || 'شاگرد')}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر فقط برای تغییر/پایان.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
}

/**
 * دور ۳۶ — مسیر واحدِ پاسخ متنی استاد به یک شاگرد مشخص.
 * replySrcId = ChatMessageای که استاد روی فورواردش ریپلای زده (اگر ریپلای بومی بود).
 */
async function handleTeacherReplyToStudent(
  u: TelegramUpdate,
  studentId: string,
  studentName: string,
  studentChatId: string,
  replySrcId: string | null
): Promise<void> {
  // در چت شاگرد به نسخهٔ تحویل‌شدهٔ پیامِ مبنا می‌چسبد (ریپلای بومی)
  let nativeReplyId: number | null = null
  if (replySrcId) {
    const dst = await db.chatMessage.findUnique({ where: { id: replySrcId }, select: { tgMsgIdStudent: true } })
    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
  }
  // دور ۳۷ — ثبت «قبل از» ارسال: chatMsgId همراه ارسال می‌رود؛ چه مستقیم
  // بروند (مُهر خودکار در sendCoreInner) چه به صف (retry مُهر می‌زند).
  // ترتیب معکوسِ قبلی باعث می‌شد تحویل از صف، بی‌نگاشت بماند.
  const recPre = await recordChatMessage({
    studentId, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
    fromRole: 't', delivered: true, replyToId: replySrcId,
    isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
  })
  if (recPre.ok && recPre.edited) {
    if (u.text.trim()) {
      void sendTelegramHtml(
        studentChatId,
        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
      )
    }
    return
  }
  const sendOpts = recPre.ok
    ? {
        keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] as TgKeyboardButton[][],
        replyToMessageId: nativeReplyId ?? undefined,
        chatMsgId: recPre.id,
      }
    : undefined
  const r = nativeReplyId
    ? await sendTelegramHtmlWithReply(
        studentChatId,
        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        nativeReplyId,
        [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
        sendOpts?.chatMsgId
      )
    : await sendTelegramHtml(
        studentChatId,
        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
        sendOpts
      )
  // تحویلِ ناموفق که به صف هم نرفت → ردیف همان‌جا «تحویل‌نشده» می‌ماند
  if (!r.ok && !r.queued && recPre.ok) {
    void db.chatMessage.update({ where: { id: recPre.id }, data: { delivered: false } }).catch(() => {})
  }
  await markStudentThreadRead(studentId)
  setConversation(u.chatId, 'teacher_reply', studentChatId)
  await setTeacherReplyTarget(studentId)
  await sendTeacherChatConfirm(u, studentName, r.ok)
}

/**
 * پیام آزادِ استاد (۱۲): به گیرندهٔ فعال (آخرین شاگردِ در حال گفتگو) می‌رود.
 * اگر گیرنده‌ای نیست — شاگرد وصل‌شده را با دکمه انتخاب می‌کند.
 */
export async function handleTeacherFreeText(u: TelegramUpdate): Promise<void> {
  // ——— دور ۳۶: ریپلای بومی استاد بر گیرندهٔ فعال مقدم است ———
  // استاد روی پیامِ فورواردشدهٔ شاگردِ الف ریپلای زده در حالی که گیرندهٔ
  // فعال شاگردِ ب است؟ پیام به «الف» می‌رود — همان چیزی که کاربر تلگرام
  // انتظار دارد. گفتگوی فعال هم به الف سوییچ می‌شود.
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src) {
      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
      if (st?.telegramChatId) {
        await handleTeacherReplyToStudent(u, st.id, st.name, st.telegramChatId, src.id)
        return
      }
    }
  }
  const target = await getTeacherReplyTarget()
  if (target) {
    await handleTeacherReplyToStudent(u, target.studentId, target.name, target.chatId, null)
    return
  }
  // هنوز گیرنده‌ای نیست — شاگردهای وصل‌شده را دکمه‌ای پیشنهاد بده
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    orderBy: { name: 'asc' },
    take: 8,
    select: { id: true, name: true },
  })
  const last = strangerRepliedAt.get(u.chatId) || 0
  const hint =
    Date.now() - last > STRANGER_REPLY_COOLDOWN_MS
      ? 'استاد جان 👋 برای گفتگو با شاگرد، اول گیرنده را انتخاب کن — بعدش پیامت مستقیم به او می‌رود.\n'
      : ''
  if (strangerRepliedAt.size > 200) sweepStrangerMaps()
  if (students.length === 0) {
    await sendTelegramHtml(
      u.chatId,
      `${hint}هنوز شاگردی تلگرامش را وصل نکرده — از «➕ شاگرد جدید» لینک اتصال را برایش بفرست.`,
      { keyboard: teacherMenuButtons() }
    )
    if (hint) strangerRepliedAt.set(u.chatId, Date.now())
    return
  }
  const rows: TgKeyboardButton[][] = []
  for (let i = 0; i < students.length; i += 2) {
    rows.push(
      students.slice(i, i + 2).map((s) => ({
        text: s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name,
        callbackData: `v6:msgto:${s.id}`,
      }))
    )
  }
  rows.push([{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }])
  await sendTelegramHtml(
    u.chatId,
    `${hint}<b>این پیام برای کدام شاگرد برود؟</b>\n<i>بعد از انتخاب، پیامت را دوباره بفرست — از آن به بعد گفتگو باز می‌ماند.</i>`,
    { keyboard: rows }
  )
  if (hint) strangerRepliedAt.set(u.chatId, Date.now())
}

async function sendTeacherChatConfirm(u: TelegramUpdate, name: string, delivered: boolean): Promise<void> {
  await sendTelegramHtml(
    u.chatId,
    delivered
      ? `✅ رسید به ${escapeTelegramHtml(name)}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر برای تغییر/پایان.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
}
