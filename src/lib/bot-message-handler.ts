/**
 * ————————————————————————————————————————————————
 *  bot-message-handler — دور ۷۰: پیام‌رسانی فوق‌قوی
 * ————————————————————————————————————————————————
 *
 *  لایهٔ دستورهای چتِ استاد↔شاگرد برای تلگرام:
 *
 *    /pm [نام|کد]   → بازکردن گفتگوی خصوصی با یک شاگرد (تاریخچه + گیرندهٔ فعال)
 *    /inbox         → اینباکس گفتگوها: چه کسی، کِی، چه گفت + نخوانده‌ها
 *    /reply <متن>   → پاسخ سریع: استاد به گیرندهٔ فعال / شاگرد به آخرین پیام استاد
 *
 *  اصول طراحی (هم‌راستا با دورهای ۳۵–۳۷ چت v2):
 *   • همان رشتهٔ ChatMessage چت تلگرام/وب — هیچ رشتهٔ موازی ساخته نمی‌شود
 *   • دکمه‌ها فقط از callbackهای موجودِ روتر استفاده می‌کنند
 *     (chopen: / v6:pickmsg / v6:cancel / teacher_chat_end / chseen)
 *     پس هیچ مسیر تازه‌ای به callback-registry اضافه نمی‌شود
 *   • ریپلای بومی دوطرفه (replyToId + نگاشت message_id) مثل پیام آزاد
 *   • اعلانِ پیام‌های پنل وب (notifyNewChatMessage) جداکننده است:
 *     شکست تلگرام هرگز ثبت پیام در دیتابیس را نمی‌شکند
 *
 *  نقطهٔ ورود: handleChatCommands — از processUpdate (telegram.ts) پیش از
 *  گیت لیست‌سفید صدا زده می‌شود؛ احراز هویت هر دستور داخل خودش است.
 */
import { db } from '@/lib/db'
import { faDigits } from '@/lib/jalali'
import { logBotEvent } from '@/lib/bot-stats'
import { teacherNotifOn } from '@/lib/notif-prefs'
import {
  TelegramUpdate,
  TgKeyboardButton,
  deliverPanel,
  escapeTelegramHtml,
  getTelegram,
  isOwnerChat,
  sendChatAction,
  sendTelegramHtml,
  sendTelegramHtmlWithReply,
} from './telegram-core'
import {
  chatAuthorized,
  getTeacherReplyTarget,
  replyStrangerGate,
  setConversation,
  setTeacherReplyTarget,
  whoIsChat,
} from './telegram-shared'
import {
  chatHistory,
  findStudentMsgByTeacherTgId,
  inboxPreview,
  markStudentThreadRead,
  recordChatMessage,
  stampChatMsgTgId,
  studentReadReceipt,
  teacherInbox,
} from './chat-store'
import { handleChatInbox, handleChatOpen } from './telegram-chat'

// ————————— گیت استاد —————————

async function isTeacherChat(chatId: string): Promise<boolean> {
  // دور ۵۴ — مالکِ کد-قفل: بدون وابستگی به DB همیشه استاد است
  if (isOwnerChat(chatId)) return true
  const t = await getTelegram()
  return Boolean(t?.teacherChatId && chatId === t.teacherChatId)
}

/** ضداسپمِ پاسخ «فقط استاد» — حداکثر یک پاسخ در ۲۴ ساعت برای هر گفتگو */
const deniedAt = new Map<string, number>()

async function denyNonTeacher(u: TelegramUpdate): Promise<boolean> {
  const last = deniedAt.get(u.chatId) || 0
  if (deniedAt.size > 200) {
    const cutoff = Date.now() - 24 * 3600_000
    for (const [k, v] of deniedAt) if (v < cutoff) deniedAt.delete(k)
  }
  if (Date.now() - last < 24 * 3600_000) return true // بی‌پاسخ — اسپم نگیرد
  deniedAt.set(u.chatId, Date.now())
  await sendTelegramHtml(u.chatId, '🔒 این دستور فقط برای استاد است.')
  return true
}

// ————————— extractUserCode: خواندن کد کاربر از آرگومان دستور —————————

export type UserCodeKind = 'teacher' | 'parent' | 'family' | 'student' | null
export interface UserCode {
  kind: UserCodeKind
  /** بخشِ معنادارِ کد (بدون پیشوند) */
  code: string
  /** عینِ توکنِ خامِ نوشته‌شده */
  raw: string
}

/**
 * همان گرامرِ /start — کد کاربر را از آرگومان دستور می‌خواند:
 *   t-XXXX    → کد شناسایی استاد (T- + ۴ تا ۱۰ نویسهٔ الفبایی‌عددی)
 *   p-<hex>   → توکن والد
 *   f-<key>   → کلید خانوادهٔ مُهرخورده
 *   <hex>     → توکن اتصال شاگرد (لینک/دیپ‌لینک پنل)
 *   null      → کدی نبود — احتمالاً «نام» شاگرد است
 */
export function extractUserCode(text: string): UserCode {
  const raw = String(text || '').trim().split(/\s+/)[0] || ''
  const up = raw.toUpperCase()
  if (/^T-[A-Z0-9]{4,10}$/.test(up)) return { kind: 'teacher', code: up.slice(2), raw }
  if (/^p-[a-f0-9]{16,}$/i.test(raw)) return { kind: 'parent', code: raw.slice(2), raw }
  if (/^f-[a-z0-9-]{6,}$/i.test(raw)) return { kind: 'family', code: raw.slice(2), raw }
  if (/^[a-f0-9]{16,}$/i.test(raw)) return { kind: 'student', code: raw, raw }
  return { kind: null, code: '', raw }
}

/** آرگومانِ بعد از دستور — پسوند @BotName هم کنار می‌رود: «/pm@Bot علی» → «علی» */
function commandArg(text: string): string {
  return text.replace(/^\/[^\s@]+(?:@[A-Za-z0-9_]+)?\s*/, '').trim()
}

// ————————— /pm — بازکردن گفتگوی خصوصی —————————

/** /pm بدون آرگومان: گفتگوهای اخیر + شاگردهای وصل‌شده به‌صورت دکمه */
async function pmPickStudent(u: TelegramUpdate): Promise<boolean> {
  const inbox = await teacherInbox()
  const rows: TgKeyboardButton[][] = []
  const seen = new Set<string>()
  const lines: string[] = ['💬 <b>گفتگو با کدام شاگرد؟</b>', '']
  for (const it of inbox.slice(0, 8)) {
    seen.add(it.studentId)
    const badge = it.unread > 0 ? ` (${faDigits(it.unread)} نخوانده)` : ''
    lines.push(`${it.unread > 0 ? '🟡' : '⚪️'} <b>${escapeTelegramHtml(it.name)}</b>${badge} — ${escapeTelegramHtml(inboxPreview(it.lastBody, it.lastKind))}`)
    rows.push([{
      text: `${it.unread > 0 ? '🟡 ' : ''}${it.name.slice(0, 24)}${it.unread > 0 ? ` (${faDigits(it.unread)})` : ''}`,
      callbackData: `chopen:${it.studentId}`,
    }])
  }
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    orderBy: { name: 'asc' },
    take: 24,
    select: { id: true, name: true },
  })
  for (const s of students) {
    if (rows.length >= 14) break
    if (seen.has(s.id)) continue
    rows.push([{ text: s.name.slice(0, 24), callbackData: `chopen:${s.id}` }])
  }
  if (rows.length === 0) {
    await sendTelegramHtml(
      u.chatId,
      'هنوز گفتگویی ثبت نشده و شاگردی تلگرامش را وصل نکرده است.\nبا نام شاگرد گفتگو را باز کن: <code>/pm علی</code>',
      { keyboard: [[{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }]] }
    )
    return true
  }
  rows.push([{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }])
  lines.push('', '<i>یا نام شاگرد را بنویس: <code>/pm علی</code> — گفتگو باز می‌شود و پیام‌های بعدی‌ات مستقیم به او می‌رود.</i>')
  await deliverPanel(u, lines.join('\n'), rows)
  return true
}

/** /pm <نام یا کد> — پیدا کردن شاگرد و بازکردن همان گفتگوی چت v2 */
async function cmdPm(u: TelegramUpdate, text: string): Promise<boolean> {
  if (!(await isTeacherChat(u.chatId))) return denyNonTeacher(u)
  const arg = commandArg(text)
  if (!arg) return await pmPickStudent(u)

  const uc = extractUserCode(arg)
  if (uc.kind === 'teacher') {
    await sendTelegramHtml(u.chatId, 'این کد شناساییِ استاد است — برای گفتگو با شاگرد، نامش یا کد اتصالش را بفرست: <code>/pm علی</code>')
    return true
  }
  if (uc.kind === 'parent' || uc.kind === 'family') {
    await sendTelegramHtml(u.chatId, 'گفتگوی خصوصی فقط با شاگردهاست — کد والد/خانواده برای /pm نیست.')
    return true
  }
  if (uc.kind === 'student') {
    const st = await db.student.findUnique({
      where: { token: uc.code },
      select: { id: true, name: true, archived: true },
    })
    if (!st || st.archived) {
      await sendTelegramHtml(u.chatId, 'شاگردی با این کد اتصال پیدا نشد 🤔 کد تازه را از پروفایلش در پنل بردار.')
      return true
    }
    await sendChatAction(u.chatId)
    await handleChatOpen(u, st.id)
    return true
  }

  // ——— نام: جست‌وجوی حساس به بزرگی/کوچکی (SQLite contains حساس است؛ fallback دستی) ———
  const q = arg.toLowerCase()
  const [byContains, all] = await Promise.all([
    db.student.findMany({
      where: { archived: false, name: { contains: arg } },
      take: 7,
      select: { id: true, name: true, archived: true },
    }),
    db.student.findMany({
      where: { archived: false },
      take: 400,
      select: { id: true, name: true, archived: true },
    }),
  ])
  const seen = new Set<string>()
  const cands = [...byContains, ...all.filter((s) => s.name.toLowerCase().includes(q))]
    .filter((s) => {
      if (seen.has(s.id) || s.archived) return false
      seen.add(s.id)
      return true
    })
    .slice(0, 6)
  if (cands.length === 0) {
    await sendTelegramHtml(
      u.chatId,
      `شاگردی با نام «${escapeTelegramHtml(arg)}» پیدا نشد 🤔\nنام دقیق‌ترش را بنویس یا بدون نام /pm بفرست تا فهرست بیاید.`
    )
    return true
  }
  if (cands.length === 1) {
    await sendChatAction(u.chatId)
    await handleChatOpen(u, cands[0].id)
    return true
  }
  const rows: TgKeyboardButton[][] = cands.map((s) => [
    { text: s.name.slice(0, 28), callbackData: `chopen:${s.id}` },
  ])
  rows.push([{ text: '❌ انصراف', callbackData: 'v6:cancel' }])
  await deliverPanel(
    u,
    `👤 <b>کدام «${escapeTelegramHtml(arg)}»؟</b>\n<i>نام‌های مشابه پیدا شد — یکی را انتخاب کن تا گفتگو باز شود.</i>`,
    rows
  )
  return true
}

// ————————— /inbox — اینباکس گفتگوها —————————

async function cmdInbox(u: TelegramUpdate): Promise<boolean> {
  if (!(await isTeacherChat(u.chatId))) return denyNonTeacher(u)
  await sendChatAction(u.chatId)
  // همان صفحهٔ «💬 گفتگوها» منو — آخرین گفتگوی هر شاگرد + نخوانده‌ها
  await handleChatInbox(u)
  return true
}

// ————————— /reply — پاسخ سریع —————————

/** /reply استادی: به گیرندهٔ فعال (یا پیامی که رویش ریپلای زده) پاسخ می‌رود */
async function replyAsTeacher(u: TelegramUpdate, body: string): Promise<boolean> {
  if (!body) {
    const target = await getTeacherReplyTarget()
    if (target) {
      await sendTelegramHtml(
        u.chatId,
        [
          `✍️ <b>پاسخ به ${escapeTelegramHtml(target.name)}:</b>`,
          'متن را بعد از دستور بنویس — مثلاً:',
          '<code>/reply سلام، تمرین امروز را یادت نرود</code>',
          '<i>یا همین‌طور بنویس (بدون دستور) — گفتگو باز است.</i>',
        ].join('\n'),
        { keyboard: [[{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }]] }
      )
    } else {
      await sendTelegramHtml(
        u.chatId,
        'هنوز گیرنده‌ای فعال نیست — اول با <code>/pm نام شاگرد</code> گفتگو را باز کن.',
        { keyboard: [[{ text: '👥 انتخاب شاگرد', callbackData: 'v6:pickmsg' }]] }
      )
    }
    return true
  }
  await sendChatAction(u.chatId)

  // ——— هدف: ریپلایِ بومی بر گیرندهٔ فعال مقدم است (همان قاعدهٔ پیام آزاد استاد) ———
  let target = await getTeacherReplyTarget()
  let replyToId: string | null = null
  if (u.replyToMessageId) {
    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
    if (src) {
      const st = await db.student.findUnique({
        where: { id: src.studentId },
        select: { id: true, name: true, telegramChatId: true },
      })
      if (st?.telegramChatId) {
        target = { studentId: st.id, name: st.name, chatId: st.telegramChatId }
        replyToId = src.id
      }
    }
  }
  if (!target) {
    await sendTelegramHtml(
      u.chatId,
      'هنوز گیرنده‌ای فعال نیست — اول با <code>/pm نام شاگرد</code> گفتگو را باز کن.',
      { keyboard: [[{ text: '👥 انتخاب شاگرد', callbackData: 'v6:pickmsg' }]] }
    )
    return true
  }

  // ریپلای بومی در چت شاگرد: به نسخهٔ تحویل‌شدهٔ پیام مبنا می‌چسبد
  let nativeReplyId: number | null = null
  if (replyToId) {
    const dst = await db.chatMessage.findUnique({
      where: { id: replyToId },
      select: { tgMsgIdStudent: true },
    })
    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
  }
  const header = `💬 <b>پاسخ استاد به ${escapeTelegramHtml(target.name)}:</b>`
  const html = `${header}\n\n${escapeTelegramHtml(body.slice(0, 1500))}`
  const r = nativeReplyId != null
    ? await sendTelegramHtmlWithReply(
        target.chatId, html, nativeReplyId,
        [[{ text: '👁 خواندم', callbackData: 'chseen' }]]
      )
    : await sendTelegramHtml(target.chatId, html, {
        keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
      })

  const rec = await recordChatMessage({
    studentId: target.studentId,
    sender: 'teacher',
    body: body.slice(0, 1500),
    kind: 'text',
    fromRole: 't',
    delivered: r.ok,
    replyToId,
    tgMsgIdStudent: r.ok && r.messageId ? BigInt(r.messageId) : null,
    srcMsgId: u.messageId != null ? BigInt(u.messageId) : null,
    srcChatId: u.chatId,
  })
  // تحویلِ ناموفق → ردیف همان‌جا «تحویل‌نشده» بماند (الگوی دور ۶۰)
  if (!r.ok && !r.queued && rec.ok) {
    void db.chatMessage.update({ where: { id: rec.id }, data: { delivered: false } }).catch(() => {})
  }
  await markStudentThreadRead(target.studentId)
  setConversation(u.chatId, 'teacher_reply', target.chatId)
  await setTeacherReplyTarget(target.studentId)
  await sendTelegramHtml(
    u.chatId,
    r.ok
      ? `✅ رسید به ${escapeTelegramHtml(target.name)}\n<i>گفتگو باز است — همین‌طور بنویس؛ /reply فقط برای پاسخِ صریح و سریع است.</i>`
      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
    {
      keyboard: [
        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
      ],
    }
  )
  void logBotEvent({
    kind: 'info',
    title: `پاسخ سریع /reply به ${target.name}`,
    chatId: u.chatId,
    studentId: target.studentId,
    detail: body.slice(0, 100),
  })
  return true
}

/** /reply شاگرد: در جوابِ آخرین پیام استاد — ریپلایِ تو در تو از خودِ ربات */
async function replyAsStudent(
  u: TelegramUpdate,
  who: { id: string; name: string },
  body: string
): Promise<boolean> {
  if (!body) {
    const hist = await chatHistory(who.id, 3)
    const lines = ['✍️ <b>پاسخ به استاد:</b>', '']
    if (hist.length === 0) {
      lines.push('هنوز پیامی ردوبدل نشده — کافی است همین‌جا بنویسی.')
    } else {
      const last = [...hist].reverse().find((m) => m.sender === 'teacher')
      if (last) {
        const preview = last.kind === 'text' && last.body ? escapeTelegramHtml(last.body.slice(0, 120)) : '📎 رسانه'
        lines.push(`آخرین پیام استاد:\n${preview}`)
      } else {
        lines.push('استاد هنوز پیامی نگفته — پیام آزادت هم مستقیم به او می‌رود.')
      }
      lines.push('', 'متن را بعد از دستور بنویس: <code>/reply مرسی از توضیح امروز!</code>')
    }
    await sendTelegramHtml(u.chatId, lines.join('\n'))
    return true
  }
  await sendChatAction(u.chatId)

  // پیام مبنا: آخرین پیام استاد در این رشته — /reply یعنی «در جواب آخرین پیام استاد»
  const lastTeacherMsg = await db.chatMessage.findFirst({
    where: { studentId: who.id, sender: 'teacher' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, body: true },
  })
  const replyToId = lastTeacherMsg?.id ?? null
  const t = await getTelegram()
  const rec = await recordChatMessage({
    studentId: who.id,
    sender: 'student',
    body: body.slice(0, 1500),
    kind: 'text',
    fromRole: 's',
    delivered: Boolean(t?.teacherChatId),
    replyToId,
    srcMsgId: u.messageId != null ? BigInt(u.messageId) : null,
    srcChatId: u.chatId,
  })

  // فوروارد به استاد — با زمینهٔ ریپلای + دکمهٔ بازکردن گفتگو (ماتریس اعلان استاد)
  let forwarded = false
  if (t?.teacherChatId && (await teacherNotifOn('studentMsg'))) {
    const rctx = lastTeacherMsg?.body
      ? `↩️ <i>در جواب پیام استاد: ${escapeTelegramHtml(lastTeacherMsg.body.slice(0, 60))}${lastTeacherMsg.body.length > 60 ? '…' : ''}</i>\n`
      : ''
    const r = await sendTelegramHtml(
      t.teacherChatId,
      `💬 <b>پیام از ${escapeTelegramHtml(who.name)} (پاسخ):</b>\n${rctx}\n${escapeTelegramHtml(body.slice(0, 1500))}`,
      { keyboard: [[{ text: `💬 گفتگو با ${escapeTelegramHtml(who.name).slice(0, 20)}`, callbackData: `chopen:${who.id}` }]] }
    )
    forwarded = r.ok
    // مُهر message_id نسخهٔ استاد — ریپلای بومی بعدی استاد به همین ردیف وصل شود
    if (r.ok && r.messageId && rec.ok && !rec.edited) {
      void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
    }
  }

  // رسید خواندن برای شاگرد: استاد پیام‌های قبلی را دیده؟
  const rc = await studentReadReceipt(who.id)
  const seenNote = rc.unseen === 0 ? '\nاستاد پیام‌های قبلی‌ت را دیده 👀' : ''
  await deliverPanel(
    u,
    (forwarded ? 'پاسخت به استاد رسید ✅' : 'پاسخت ثبت شد ✅') + seenNote
  )
  // گفتگوی فعال استاد همین شاگرد می‌شود تا جوابِ بعدی استاد سریع برسد
  await setTeacherReplyTarget(who.id)
  void logBotEvent({
    kind: 'info',
    title: `پاسخ شاگرد با /reply: ${who.name}`,
    chatId: u.chatId,
    studentId: who.id,
    detail: body.slice(0, 100),
  })
  return true
}

async function cmdReply(u: TelegramUpdate, text: string): Promise<boolean> {
  const body = commandArg(text)
  const who = await whoIsChat(u.chatId)
  if (who?.role === 'student') return await replyAsStudent(u, who, body)
  if (await isTeacherChat(u.chatId)) return await replyAsTeacher(u, body)
  if (!(await chatAuthorized(u.chatId))) {
    // غریبه — همان گیتِ ورودِ ربات (با ضداسپم ۲۴ساعته خودش)
    await replyStrangerGate(u)
    return true
  }
  // والد: پیام آزادش همان مسیر اصلی را دارد؛ دستور لازم نیست
  await sendTelegramHtml(u.chatId, 'برای گفتگو با استاد، همین‌جا پیامت را بنویس — نیازی به دستور نیست.')
  return true
}

// ————————— نقطهٔ ورود — روترِ دستورها —————————

const RE_PM = /^\/(?:pm|پیام)(?:@[A-Za-z0-9_]+)?(?:\s|$)/i
const RE_INBOX = /^\/(?:inbox|صندوق|گفتگوها)(?:@[A-Za-z0-9_]+)?(?:\s|$)/i
const RE_REPLY = /^\/(?:reply|پاسخ|جواب)(?:@[A-Za-z0-9_]+)?(?:\s|$)/i

/**
 * لایهٔ دستورهای پیام‌رسانی — از processUpdate صدا زده می‌شود.
 * true یعنی «مدیریت شد» و پردازش ادامه نمی‌یابد؛ false یعنی «مال من نبود».
 * دستورها پیش از گیت لیست‌سفید می‌رسند، پس هر مسیر احراز هویت خودش را دارد.
 */
export async function handleChatCommands(u: TelegramUpdate): Promise<boolean> {
  if (u.isCallback) return false
  // کپشنِ رسانه دستور نیست (دور ۳۱) — فقط متنِ خالص
  if (u.media) return false
  const text = (u.text || '').trim()
  if (!text.startsWith('/')) return false
  if (RE_PM.test(text)) return await cmdPm(u, text)
  if (RE_INBOX.test(text)) return await cmdInbox(u)
  if (RE_REPLY.test(text)) return await cmdReply(u, text)
  return false
}

// ————————— اعلان فعالانهٔ پیام‌های پنل وب (جداکننده) —————————

/** برچسب فارسی اولویت — برای سربرگ اعلان */
const PRIORITY_FA: Record<string, string> = {
  low: '🟢',
  normal: '',
  high: '🟠 مهم',
  urgent: '🔴 فوری',
}

/**
 * اعلانِ تلگرامیِ پیام تازه به طرف مقابل — برای پیام‌هایی که از «پنل وب»
 * (مسیرهای API) فرستاده می‌شوند. پیام‌هایی که خودشان از تلگرام می‌آیند،
 * فوروارد خودکارِ مسیر اصلی را دارند و اینجا کاری با آن‌ها نداریم.
 *
 *  • to: 'teacher' → پیام شاگردِ پنل‌باز به گفتگوی استاد (دکمهٔ chopen)
 *  • to: 'student' → پیام استادِ پنل‌باز به تلگرام شاگرد (دکمهٔ «👁 خواندم»
 *    تا رسید ✓✓ سمت استاد روشن شود)
 *
 * جداکننده (degraded): شکست تلگرام فقط false برمی‌گرداند و لاگ — ثبتِ پیام
 * در دیتابیس و پاسخ موفق API هرگز لغو نمی‌شود.
 */
export async function notifyNewChatMessage(opts: {
  to: 'teacher' | 'student'
  studentId: string
  body: string
  /** متن پیام مبنا برای سربرگ «↩️ در جواب…» */
  replyToBody?: string | null
  priority?: string | null
}): Promise<boolean> {
  try {
    const t = await getTelegram()
    if (!t?.botToken) return false
    const student = await db.student.findUnique({
      where: { id: opts.studentId },
      select: { id: true, name: true, telegramChatId: true },
    })
    if (!student) return false

    const prio = PRIORITY_FA[opts.priority || 'normal'] || ''
    const prioTag = prio ? ` <b>${prio}</b>` : ''
    const replyCtx = opts.replyToBody
      ? `↩️ <i>در جواب: ${escapeTelegramHtml(opts.replyToBody.slice(0, 60))}${opts.replyToBody.length > 60 ? '…' : ''}</i>\n`
      : ''
    const bodyHtml = escapeTelegramHtml(opts.body.slice(0, 1500))

    if (opts.to === 'teacher') {
      if (!t.teacherChatId) return false
      if (!(await teacherNotifOn('studentMsg'))) return false
      const r = await sendTelegramHtml(
        t.teacherChatId,
        `💬 <b>پیام از ${escapeTelegramHtml(student.name)} (پنل):</b>${prioTag}\n${replyCtx}\n${bodyHtml}`,
        { keyboard: [[{ text: `💬 گفتگو با ${escapeTelegramHtml(student.name).slice(0, 20)}`, callbackData: `chopen:${student.id}` }]] }
      )
      return r.ok
    }

    if (!student.telegramChatId) return false
    const r = await sendTelegramHtml(
      student.telegramChatId,
      `💬 <b>پیام استاد (پنل):</b>${prioTag}\n${replyCtx}\n${bodyHtml}`,
      { keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] }
    )
    return r.ok
  } catch {
    // اعلان اختیاری است — بی‌صدا رد شو تا جریان اصلی نشکند
    return false
  }
}
