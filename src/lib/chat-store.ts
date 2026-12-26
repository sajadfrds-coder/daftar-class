/**
 * chat-store — ستون فقرات گفتگوی استاد↔شاگرد (دور ۳۵: چت v2).
 *
 * تا این دور پیام‌های آزاد فقط فوروارد می‌شدند و می‌رفتند: نه تاریخچه‌ای
 * بود، نه اینباکسی، نه رسید خواندنی، و استاد رسانه نمی‌توانست بفرستد.
 * این ماژول هر پیامِ دوطرفه را در ChatMessage ثبت می‌کند و این چیزها را
 * ممکن می‌کند:
 *   • اینباکس استاد — چه کسی، کِی، چه گفت؛ با شمارندهٔ نخوانده
 *   • رسید خواندن — «استاد پیامت را دید ✅» برای شاگرد
 *   • تاریخچهٔ گفتگو — آخرین پیام‌های هر شاگرد، برای بازکردن گفتگو از پنل/ربات
 *   • سینک دو-جهته — جدول مثل بقیه در payload سینک می‌رود (سیم‌کشی در sync.ts)
 *
 * نکتهٔ سینک: fileId تلگرام فقط روی نمونهٔ مبدأ معتبر است (توکن بات همان
 * نمونه است)؛ نمونهٔ مقابل body و kind را می‌بیند و متن کامل دارد.
 */
import { db } from '@/lib/db'

export interface ChatInboxItem {
  studentId: string
  name: string
  lastBody: string
  lastKind: string
  lastAt: Date
  unread: number
}

/** ثبت پیام جدید — فرستنده: شاگرد/والد یا استاد.
 *  دور ۳۶: ریپلای بومی (replyToId) + نگاشت message_id تلگرامِ نسخهٔ
 *  تحویل‌شده به هر طرف (tgMsgIdTeacher/tgMsgIdStudent) — کلیدِ مسیریابی
 *  ریپلای بعدی همان طرف به همین ردیف. */
export async function recordChatMessage(opts: {
  studentId: string
  sender: 'student' | 'teacher'
  body?: string
  kind?: string
  fileId?: string | null
  fileName?: string | null
  mime?: string | null
  fromRole?: 's' | 't' | 'p'
  delivered?: boolean
  replyToId?: string | null
  tgMsgIdTeacher?: bigint | null
  tgMsgIdStudent?: bigint | null
  // دور ۳۷ — شناسهٔ پیام مبدا در چت فرستنده (برای تشخیص ویرایش)
  srcMsgId?: bigint | null
  srcChatId?: string | null
  /** دور ۳۷ — ویرایش پیام قبلی است، نه پیام جدید: اگر ردیف مبنا پیدا شد،
   *  متنش به‌روزرسانی می‌شود و خروجی { edited: true } برمی‌گردد تا فراخوان
   *  بداند فوروارد تکراری نزند و به‌جایش اطلاع ✏️ بدهد. */
  isEdit?: boolean
  /** دور ۷۴ — پیام‌رسانی فوق‌قوی: اولویت پیام + اتصال به رشتهٔ تیکت.
   *  وضعیتِ پیام را اینجا نمی‌گذاریم — پیش‌فرضِ «sent» را schema می‌گذارد. */
  priority?: 'low' | 'normal' | 'high' | 'urgent'
  ticketId?: string | null
}): Promise<{ id: string; ok: true; edited?: boolean } | { ok: false }> {
  try {
    // دور ۳۷ — ویرایش: (چت مبدا، message_id مبنا) ردیف قبلی را پیدا می‌کند.
    // فقط متن/کپشن تغییر می‌کند؛ نگاشت‌های تلگرام دست‌نخورده می‌مانند.
    if (opts.isEdit && opts.srcChatId && opts.srcMsgId != null) {
      const prev = await db.chatMessage.findFirst({
        where: { srcChatId: opts.srcChatId, srcMsgId: opts.srcMsgId },
        select: { id: true, body: true },
      })
      if (prev) {
        const nextBody = (opts.body || '').slice(0, 4000)
        if (prev.body !== nextBody) {
          await db.chatMessage.update({ where: { id: prev.id }, data: { body: nextBody } })
          return { id: prev.id, ok: true, edited: true }
        }
        return { id: prev.id, ok: true, edited: true } // بدون تغییر متن — هیچ کاری نکن
      }
      // ردیف مبنا پیدا نشد (مثلاً قبل از دور ۳۶ فرستاده شده) — مثل پیام جدید ادامه بده
    }
    const row = await db.chatMessage.create({
      data: {
        studentId: opts.studentId,
        sender: opts.sender,
        body: (opts.body || '').slice(0, 4000),
        kind: opts.kind || 'text',
        fileId: opts.fileId ?? null,
        fileName: opts.fileName ?? null,
        mime: opts.mime ?? null,
        fromRole: opts.fromRole || (opts.sender === 'teacher' ? 't' : 's'),
        delivered: opts.delivered ?? true,
        replyToId: opts.replyToId ?? null,
        tgMsgIdTeacher: opts.tgMsgIdTeacher ?? null,
        tgMsgIdStudent: opts.tgMsgIdStudent ?? null,
        srcMsgId: opts.srcMsgId ?? null,
        srcChatId: opts.srcChatId ?? null,
        // پیامِ استاد وقتی ثبت می‌شود که فرستاده شده؛ خوانده‌شدنش را شاگرد علامت می‌زند
        readByTeacher: opts.sender === 'teacher',
        // دور ۷۴ — اولویت (پیش‌فرض normal) + رشتهٔ تیکت (null = پیام آزاد)
        priority: opts.priority ?? 'normal',
        ticketId: opts.ticketId ?? null,
      },
    })
    return { id: row.id, ok: true }
  } catch (e) {
    console.warn('[chat-store] record failed:', e instanceof Error ? e.message : e)
    return { ok: false }
  }
}

/** مُهر message_id تلگرام بعد از تحویل موفق — دو کاربرد:
 *  ۱) ریپلای بومی استاد به پیامِ فورواردشده از روی tgMsgIdTeacher پیدا می‌شود
 *  ۲) ریپلای بومی شاگرد به پیام استاد از روی tgMsgIdStudent */
export async function stampChatMsgTgId(
  id: string,
  side: 'teacher' | 'student',
  tgMsgId: number | undefined | null
): Promise<void> {
  if (!id || tgMsgId == null) return
  try {
    await db.chatMessage.update({
      where: { id },
      data: side === 'teacher' ? { tgMsgIdTeacher: BigInt(tgMsgId) } : { tgMsgIdStudent: BigInt(tgMsgId) },
    })
  } catch { /* نگاشت تزئینی نیست ولی نباید جریان را بشکند */ }
}

/** پیدا کردن ChatMessage از روی message_id پیامی که استاد به آن ریپلای زده
 *  (پیام فورواردشده به چت استاد → tgMsgIdTeacher) */
export async function findStudentMsgByTeacherTgId(tgMsgId: number): Promise<{ id: string; studentId: string } | null> {
  try {
    // دور ۳۷ — فقط پیام شاگرد: tgMsgIdTeacher روی فورواردِ پیام شاگرد می‌نشیند؛
    // سربرگ‌های خودِ ربات/استاد نباید ریپلای استاد را جذب کنند.
    return await db.chatMessage.findFirst({
      where: { tgMsgIdTeacher: BigInt(tgMsgId), sender: 'student' },
      select: { id: true, studentId: true },
    })
  } catch {
    return null
  }
}

/** پیدا کردن ChatMessage از روی message_id پیام استاد در چت شاگرد
 *  (شاگرد به پیام استاد ریپلای زده → tgMsgIdStudent) */
export async function findTeacherMsgByStudentTgId(studentId: string, tgMsgId: number): Promise<{ id: string } | null> {
  try {
    // دور ۳۷ — فقط پیام استاد: ریپلای شاگرد فقط به پیام استاد وصل می‌شود
    return await db.chatMessage.findFirst({
      where: { studentId, tgMsgIdStudent: BigInt(tgMsgId), sender: 'teacher' },
      select: { id: true },
    })
  } catch {
    return null
  }
}

/**
 * اینباکس استاد — آخرین گفتگوی هر شاگرد + شمارندهٔ نخوانده.
 * پرس‌وجوی تجمعیِ سبک: فقط ردیف‌های لازم، بدون N+1.
 */
export async function teacherInbox(): Promise<ChatInboxItem[]> {
  try {
    // آخرین پیامِ هر شاگرد (رفتن از پنجرهٔ ۹۰ روزه تا گفتگوهای مرده نیایند)
    const since = new Date(Date.now() - 90 * 24 * 3600_000)
    const rows = await db.chatMessage.findMany({
      where: { createdAt: { gte: since } },
      // دور ۴۰ — tie-breaker: پیام‌های پشت‌سرهم (آلبوم چندرسانه‌ای، امواج سینک) در
      // یک میلی‌ثانیه ثبت می‌شوند؛ بدون آن «آخرین پیام» اینباکس نامعین بود و گاهی
      // پیام کهنه‌تر به‌عنوان سربرگ نمایش می‌آمد. cuid مرتب‌پذیر است — آخرین درج می‌برد.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      // پنجرهٔ سخاوتمندانه: گفتگوهای پرپیام‌وپالای چند شاگرد آخر را پوشش می‌دهد
      take: 400,
      select: {
        studentId: true, body: true, kind: true, createdAt: true,
        sender: true, readByTeacher: true,
      },
    })
    const byStudent = new Map<string, { last: (typeof rows)[number]; unread: number }>()
    for (const r of rows) {
      const cur = byStudent.get(r.studentId)
      if (!cur) {
        byStudent.set(r.studentId, { last: r, unread: r.sender === 'student' && !r.readByTeacher ? 1 : 0 })
      } else if (r.sender === 'student' && !r.readByTeacher) {
        cur.unread++
      }
    }
    const ids = [...byStudent.keys()]
    if (ids.length === 0) return []
    const students = await db.student.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, archived: true },
    })
    const nameById = new Map(students.map((s) => [s.id, s.name]))
    return [...byStudent.entries()]
      .filter(([id]) => nameById.has(id) && !students.find((s) => s.id === id)?.archived)
      .map(([studentId, { last, unread }]) => ({
        studentId,
        name: nameById.get(studentId) || '—',
        lastBody: last.body,
        lastKind: last.kind,
        lastAt: last.createdAt,
        unread,
      }))
      .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime())
  } catch (e) {
    console.warn('[chat-store] inbox failed:', e instanceof Error ? e.message : e)
    return []
  }
}

/** شمارندهٔ کل پیام‌های نخواندهٔ استاد — برای نشانِ روی دکمهٔ اینباکس */
export async function teacherUnreadCount(): Promise<number> {
  try {
    return await db.chatMessage.count({ where: { sender: 'student', readByTeacher: false } })
  } catch {
    return 0
  }
}

/**
 * علامت‌گذاری خوانده‌شده برای استاد — وقتی استاد اینباکس را باز می‌کند یا
 * روی «پاسخ» می‌زند. idempotent و برای سینک با updatedAt می‌رود.
 */
export async function markStudentThreadRead(studentId: string): Promise<void> {
  try {
    await db.chatMessage.updateMany({
      where: { studentId, sender: 'student', readByTeacher: false },
      data: { readByTeacher: true, readAt: new Date() },
    })
  } catch { /* بی‌صدا — نشان فقط تزئینی نیست ولی نباید جریان را بشکند */ }
}

/**
 * رسید خواندن برای شاگرد: استاد پیام را دید؟
 * فقط پیام‌های خودِ شاگرد معتبرند (پیام استاد که «خودش فرستاده» نپرسیده).
 */
export async function studentReadReceipt(studentId: string): Promise<{ unseen: number; lastSeenAt: Date | null }> {
  try {
    const unseen = await db.chatMessage.count({
      where: { studentId, sender: 'student', readByTeacher: false },
    })
    const last = await db.chatMessage.findFirst({
      where: { studentId, sender: 'student', readByTeacher: true },
      orderBy: { readAt: 'desc' },
      select: { readAt: true },
    })
    return { unseen, lastSeenAt: last?.readAt ?? null }
  } catch {
    return { unseen: 0, lastSeenAt: null }
  }
}

/** تاریخچهٔ گفتگو — آخرین n پیام یک شاگرد، کهنه→تازه */
export async function chatHistory(studentId: string, take = 30): Promise<
  {
    id: string; sender: string; body: string; kind: string; createdAt: Date; readByTeacher: boolean
    replyToId: string | null
    replyTo: { sender: string; body: string; kind: string } | null
  }[]
> {
  try {
    const rows = await db.chatMessage.findMany({
      where: { studentId },
      // دور ۴۰ — همان tie-breaker اینباکس: ترتیبِ پیام‌های هم‌میلی‌ثانیه پایدار باشد
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        id: true, sender: true, body: true, kind: true, createdAt: true, readByTeacher: true,
        replyToId: true, replyTo: { select: { sender: true, body: true, kind: true } },
      },
    })
    return rows.reverse()
  } catch {
    return []
  }
}

/** برچسب فارسی خلاصهٔ پیام برای اینباکس (رسانه‌ها بدون متن) */
export function inboxPreview(body: string, kind: string): string {
  const t = (body || '').trim()
  if (t) return t.length > 60 ? t.slice(0, 59) + '…' : t
  const kindFa: Record<string, string> = {
    photo: '📷 عکس', voice: '🎙 ویس', audio: '🎵 صدا', video: '🎬 ویدیو',
    document: '📎 فایل', animation: '🎞 گیف', sticker: '🖼 استیکر', video_note: '🎥 ویدیو-پیام',
    // دور ۳۶ — رسانه‌های بدون فایل
    location: '📍 موقعیت', contact: '👤 مخاطب', poll: '📊 نظرسنجی',
  }
  return kindFa[kind] || 'پیام'
}
