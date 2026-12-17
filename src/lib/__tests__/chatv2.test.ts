/**
 * تست‌های واحد چت v2 — دور ۳۵ (گفتگوی استاد↔شاگرد).
 * پوشش: preview اینباکس (خالص)، جواب‌های سریع (خالص)، و رفتار ثبت/اینباکس
 * روی دیتابیس واقعی سبک (SQLite محلیِ dev — اگر نبود، فقط تست‌های خالص).
 */
import { describe, expect, test } from 'bun:test'

// ————— ۱) توابع خالص —————
import { inboxPreview } from '../chat-store'
import { QUICK_REPLIES, quickReplyRows } from '../chat-store-quickreplies'

describe('inboxPreview', () => {
  test('متن کوتاه دست‌نخورده برمی‌گردد', () => {
    expect(inboxPreview('سلام استاد', 'text')).toBe('سلام استاد')
  })
  test('متن بلند کوتاه می‌شود با …', () => {
    const long = 'ا'.repeat(100)
    expect(inboxPreview(long, 'text')).toBe('ا'.repeat(59) + '…')
  })
  test('رسانه بدون متن → برچسب فارسی', () => {
    expect(inboxPreview('', 'voice')).toContain('ویس')
    expect(inboxPreview('', 'photo')).toContain('عکس')
    expect(inboxPreview('', 'document')).toContain('فایل')
  })
  test('رسانه با کپشن → خود کپشن', () => {
    expect(inboxPreview('تمرین امروز', 'photo')).toBe('تمرین امروز')
  })
})

describe('quick replies', () => {
  test('شش جواب آماده هست و خالی نیستند', () => {
    expect(QUICK_REPLIES.length).toBeGreaterThanOrEqual(6)
    for (const q of QUICK_REPLIES) expect(q.trim().length).toBeGreaterThan(3)
  })
  test('سه ردیف دو-تایی برای هر شاگرد ساخته می‌شود', () => {
    const rows = quickReplyRows('stu1')
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(row).toHaveLength(2)
  })
  test('callbackData همیشه studentId و ایندکس معتبر دارد', () => {
    for (const row of quickReplyRows('stuX')) {
      for (const btn of row) {
        expect(btn.callbackData).toMatch(/^qr:stuX:\d+$/)
        const idx = Number((btn.callbackData.match(/^qr:stuX:(\d+)$/) as RegExpMatchArray)[1])
        expect(idx).toBeLessThan(QUICK_REPLIES.length)
        expect(idx).toBeGreaterThanOrEqual(0)
      }
    }
  })
})

// ————— ۲) رفتار DB — فقط اگر دیتابیس dev در دسترس است —————
import { db } from '../db'

describe('ChatMessage store (DB)', () => {
  // یک شاگرد آزمایشی می‌سازیم؛ در پایان پاک می‌شود
  const studentId = 'test-chatv2-student'

  test('ثبت پیام شاگرد → اینباکس استاد آن را با نخوانده نشان می‌دهد', async () => {
    await db.student.upsert({
      where: { id: studentId },
      update: { name: 'شاگرد آزمایش چت' },
      create: { id: studentId, name: 'شاگرد آزمایش چت', token: 'test-chatv2-token' },
    })
    await db.chatMessage.deleteMany({ where: { studentId } })

    const { recordChatMessage, teacherInbox, teacherUnreadCount, markStudentThreadRead, studentReadReceipt, chatHistory } = await import('../chat-store')

    await recordChatMessage({ studentId, sender: 'student', body: 'سلام استاد، سؤال دارم', kind: 'text' })
    await recordChatMessage({ studentId, sender: 'student', body: 'ویس تمرین', kind: 'voice' })

    const unread = await teacherUnreadCount()
    expect(unread).toBeGreaterThanOrEqual(2)

    const inbox = await teacherInbox()
    const mine = inbox.find((x) => x.studentId === studentId)
    expect(mine).toBeTruthy()
    expect(mine!.unread).toBe(2)
    expect(mine!.lastKind).toBe('voice')
    expect(mine!.lastBody).toBe('ویس تمرین')

    // استاد جواب می‌دهد → نخوانده‌ها خوانده می‌شوند + پیام استاد ثبت
    await recordChatMessage({ studentId, sender: 'teacher', body: 'سلام! بفرست', kind: 'text' })
    await markStudentThreadRead(studentId)
    const rc = await studentReadReceipt(studentId)
    expect(rc.unseen).toBe(0)
    expect(rc.lastSeenAt).not.toBeNull()

    const hist = await chatHistory(studentId, 10)
    expect(hist.length).toBe(3)
    expect(hist[0].sender).toBe('student') // کهنه→تازه
    expect(hist[2].sender).toBe('teacher')
  })

  test('خواندن دوباره idempotent است — شمارنده صفر می‌ماند', async () => {
    const { markStudentThreadRead, teacherUnreadCount } = await import('../chat-store')
    await markStudentThreadRead(studentId)
    await markStudentThreadRead(studentId)
    const unread = await teacherUnreadCount()
    expect(unread).toBe(0)
  })

  // پاک‌سازی
  test('پاک‌سازی شاگرد آزمایشی', async () => {
    await db.chatMessage.deleteMany({ where: { studentId } })
    await db.student.deleteMany({ where: { id: studentId } })
    expect(await db.chatMessage.count({ where: { studentId } })).toBe(0)
  })
})

// ————— ۳) دور ۳۶: ریپلای بومی + نگاشت message_id + رسانه‌های بدون فایل —————
describe('Chat v2 — دور ۳۶ (ریپلای + نگاشت)', () => {
  const sid = 'test-chatv2-r36'

  test('نگاشت دوطرفه message_id + ریپلای بومی استاد و شاگرد', async () => {
    await db.student.upsert({
      where: { id: sid },
      update: { name: 'شاگرد ریپلای' },
      create: { id: sid, name: 'شاگرد ریپلای', token: 'test-chatv2-r36' },
    })
    await db.chatMessage.deleteMany({ where: { studentId: sid } })

    const { recordChatMessage, stampChatMsgTgId, findStudentMsgByTeacherTgId, findTeacherMsgByStudentTgId } = await import('../chat-store')

    // ۱) پیام شاگرد ثبت و فورواردش به استاد مهر می‌خورد (message_id=501)
    const m1 = await recordChatMessage({ studentId: sid, sender: 'student', body: 'سؤال دربارهٔ گرامر', kind: 'text' })
    expect(m1.ok).toBeTrue()
    if (!m1.ok) return
    await stampChatMsgTgId(m1.id, 'teacher', 501)

    // ۲) استاد روی همان فوروارد ریپلای زده → مسیریابی به همین ردیف
    const found = await findStudentMsgByTeacherTgId(501)
    expect(found?.id).toBe(m1.id)
    expect(found?.studentId).toBe(sid)

    // ۳) جواب استاد ثبت شد؛ نگاشت سمت شاگرد (message_id=601) می‌خورد و به m1 وصل است
    const m2 = await recordChatMessage({
      studentId: sid, sender: 'teacher', body: 'جواب: قید زمان', kind: 'text',
      replyToId: m1.id, tgMsgIdStudent: 601n,
    })
    expect(m2.ok).toBeTrue()

    // ۴) شاگرد روی پیام استاد ریپلای زده → همان ردیف استاد پیدا می‌شود
    const tmsg = await findTeacherMsgByStudentTgId(sid, 601)
    expect(tmsg?.id).toBe(m2.ok ? m2.id : '')

    // ۵) ریپلای بعدی شاگرد به آن وصل می‌شود
    const m3 = await recordChatMessage({
      studentId: sid, sender: 'student', body: 'ممنون!', kind: 'text', replyToId: tmsg?.id ?? null,
    })
    expect(m3.ok).toBeTrue()

    // زنجیره درست است: m3 → m2 → m1
    const chain = await db.chatMessage.findUnique({ where: { id: m3.ok ? m3.id : '' }, select: { replyToId: true, replyTo: { select: { replyToId: true } } } })
    expect(chain?.replyToId).toBe(m2.ok ? m2.id : '')
    expect(chain?.replyTo?.replyToId).toBe(m1.id)
  })

  test('رسانه‌های بدون فایل با kind جدید ثبت می‌شوند و پیش‌نمایش می‌گیرند', async () => {
    const { recordChatMessage } = await import('../chat-store')
    for (const kind of ['location', 'contact', 'poll'] as const) {
      const r = await recordChatMessage({
        studentId: sid, sender: 'student', body: `محتوای ${kind}`, kind,
      })
      expect(r.ok).toBeTrue()
    }
    const rows = await db.chatMessage.findMany({ where: { studentId: sid, kind: { in: ['location', 'contact', 'poll'] } } })
    expect(rows).toHaveLength(3)
    // پیش‌نمایش اینباکس برای kindهای جدید
    expect(inboxPreview('', 'location')).toContain('موقعیت')
    expect(inboxPreview('', 'contact')).toContain('مخاطب')
    expect(inboxPreview('', 'poll')).toContain('نظرسنجی')
  })

  test('تاریخچه زمینهٔ ریپلای را برمی‌گرداند', async () => {
    const { chatHistory } = await import('../chat-store')
    const hist = await chatHistory(sid, 20)
    expect(hist.length).toBeGreaterThanOrEqual(5)
    const withReply = hist.filter((m) => m.replyTo !== null)
    expect(withReply.length).toBeGreaterThanOrEqual(2)
    // پیام ریپلای‌دار، فرستندهٔ پیام مبنا را نشان می‌دهد
    expect(['teacher', 'student']).toContain(withReply[0].replyTo!.sender)
  })

  test('پاک‌سازی دور ۳۶', async () => {
    await db.chatMessage.deleteMany({ where: { studentId: sid } })
    await db.student.deleteMany({ where: { id: sid } })
    expect(await db.chatMessage.count({ where: { studentId: sid } })).toBe(0)
  })
})
