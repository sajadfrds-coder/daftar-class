/**
 * تست‌های واحد — دور ۴۰ (هم‌سویی زیرساخت با قابلیت‌های تازه).
 *
 * یافته‌های این دور:
 *  A. مسابقهٔ بوت تست‌ها — قبل از schemaReady کوئری می‌زد (اصلاح chatv2)
 *  B. نظرسنجی‌های ثبت‌نام (CourseSurvey) اصلاً در سینک نبودند — پاسخ‌های
 *     ثبت‌شده روی نمونهٔ ربات هرگز به نمونهٔ پنل نمی‌رسیدند
 *  C. entombStudentCascadeTx (نسخهٔ تراکنشی که هر دو مسیر حذف از آن استفاده
 *     می‌کنند) chatMsgs را سنگ‌مزار نمی‌کرد + نظرسنجی‌ها هم در هیچ نسخه نبودند
 *  D. کارهای AI شاگردِ حذف‌شده (studentId خام) پاک نمی‌شدند
 *
 * اجرا: bun test (bun:test داخلی است).
 */
import { describe, expect, test, beforeAll } from 'bun:test'
import { db, schemaReady } from '../db'
import { applySyncPayload, buildSyncPayload } from '../sync'
import { entombStudentCascadeTx, purgeStudentNonFkChildren, tombSet } from '../tombstones'

// دور ۴۰ — همان اصلاحِ مسابقهٔ بوت: هیچ کوئری DB قبل از اتمام مهاجرتِ خودکار
beforeAll(async () => {
  await schemaReady
})

const SID = 'test-round40-student'
const iso = (s: string) => s // ردیف‌های فرستنده از JSON می‌آیند — مُهر رشته است

describe('دور ۴۰ — سینک نظرسنجی‌های ثبت‌نام (CourseSurvey)', () => {
  test('applySyncPayload نظرسنجی payload را ثبت می‌کند', async () => {
    await db.student.upsert({
      where: { id: SID },
      update: { name: 'شاگرد دور ۴۰' },
      create: { id: SID, name: 'شاگرد دور ۴۰', token: 'test-round40-token' },
    })
    await db.courseSurvey.deleteMany({ where: { studentId: SID } })

    const res = await applySyncPayload({
      v: 15,
      students: [{ id: SID, name: 'شاگرد دور ۴۰', createdAt: iso('2026-12-01T00:00:00.000Z') }],
      surveys: [
        {
          id: 'test-round40-survey-1',
          studentId: SID,
          context: 'package-end',
          refId: 'pkg-round40',
          refTitle: 'بستهٔ تست دور ۴۰',
          rating: 5,
          comment: 'عالی بود',
          createdAt: iso('2026-12-15T10:00:00.000Z'),
          updatedAt: iso('2026-12-15T10:00:00.000Z'),
        },
      ],
    } as Parameters<typeof applySyncPayload>[0])
    expect(res.failures.filter((f) => f.table === 'surveys')).toHaveLength(0)
    const row = await db.courseSurvey.findUnique({ where: { id: 'test-round40-survey-1' } })
    expect(row).not.toBeNull()
    expect(row?.rating).toBe(5)
    expect(row?.context).toBe('package-end')
  })

  test('LWW: نظرسنجیِ با مُهر کهنه‌تر، پاسخ محلیِ تازه‌تر را له نمی‌کند', async () => {
    // محلی: پاسخ تازه (rating 4) — فرستنده: نسخهٔ کهنه (rating 2)
    await db.courseSurvey.update({
      where: { id: 'test-round40-survey-1' },
      data: { rating: 4, comment: 'پاسخ تازهٔ محلی', updatedAt: new Date('2026-12-16T00:00:00.000Z') },
    })
    const res = await applySyncPayload({
      v: 15,
      students: [{ id: SID, name: 'شاگرد دور ۴۰', createdAt: iso('2026-12-01T00:00:00.000Z') }],
      surveys: [
        {
          id: 'test-round40-survey-1',
          studentId: SID,
          context: 'package-end',
          rating: 2,
          createdAt: iso('2026-12-15T10:00:00.000Z'),
          updatedAt: iso('2026-12-15T10:00:00.000Z'), // یک روز عقب‌تر از محلی
        },
      ],
    } as Parameters<typeof applySyncPayload>[0])
    expect(res.stats.surveys).toBe(0) // رد شد
    const row = await db.courseSurvey.findUnique({ where: { id: 'test-round40-survey-1' } })
    expect(row?.rating).toBe(4)
    expect(row?.comment).toBe('پاسخ تازهٔ محلی')
  })

  test('buildSyncPayload نظرسنجی‌ها را (با دفاع والد) می‌فرستد', async () => {
    const payload = await buildSyncPayload('test-round40-fp')
    const mine = (payload.surveys ?? []).filter((s) => (s as { studentId?: string }).studentId === SID)
    expect(mine.length).toBeGreaterThanOrEqual(1)
    // نظرسنجیِ بی‌والد (شاگردِ درتساوی) هرگز در payload نیست
    const orphan = (payload.surveys ?? []).find(
      (s) => !(payload.students ?? []).some((st) => st.id === (s as { studentId?: string }).studentId)
    )
    expect(orphan).toBeUndefined()
  })

  test('سنگ‌مزار حذف نظرسنجی بین دو نمونه می‌پیچد (delMap)', async () => {
    await db.courseSurvey.create({
      data: {
        id: 'test-round40-survey-2',
        studentId: SID,
        context: 'group',
        refId: 'grp-round40',
        createdAt: new Date('2026-12-15T00:00:00.000Z'),
      },
    })
    // فرستنده حذف کرده → فقط سنگ‌مزار می‌آید؛ گیرنده باید محلی حذف کند
    const res = await applySyncPayload({
      v: 15,
      tombs: [{ table: 'surveys', refId: 'test-round40-survey-2', deletedAt: iso('2026-12-17T00:00:00.000Z') }],
    } as Parameters<typeof applySyncPayload>[0])
    const row = await db.courseSurvey.findUnique({ where: { id: 'test-round40-survey-2' } })
    expect(row).toBeNull()
    const tombs = await tombSet()
    expect(tombs.has('surveys:test-round40-survey-2')).toBe(true)
    expect(res.failures.filter((f) => f.table === 'surveys')).toHaveLength(0)
  })
})

describe('دور ۴۰ — سنگ‌مزار حذفِ سختِ شاگرد (نسخهٔ تراکنشی)', () => {
  test('entombStudentCascadeTx برای chatMsgs و surveys هم سنگ‌مزار می‌نویسد', async () => {
    // فرزندانِ آزمایشی: یک پیام چت + یک نظرسنجی برای شاگردِ تست
    await db.chatMessage.create({
      data: { id: 'test-round40-chat-1', studentId: SID, sender: 'student', body: 'پیام تست' },
    })
    await db.courseSurvey.create({
      data: {
        id: 'test-round40-survey-3',
        studentId: SID,
        context: 'package',
        refId: 'pkg-round40-2',
        createdAt: new Date('2026-12-15T00:00:00.000Z'),
      },
    })
    await db.$transaction(async (tx) => {
      await entombStudentCascadeTx(tx, SID)
    })
    const tombs = await tombSet()
    // حفرهٔ دور ۴۰: نسخهٔ تراکنشی قبلاً chatMsgs را جا می‌انداخت
    expect(tombs.has('chatMsgs:test-round40-chat-1')).toBe(true)
    expect(tombs.has('surveys:test-round40-survey-3')).toBe(true)
  })

  test('purgeStudentNonFkChildren کارهای AI شاگرد را پاک و سنگ‌مزار می‌کند', async () => {
    await db.aIJob.create({
      data: {
        id: 'test-round40-aijob-1',
        studentId: SID,
        kind: 'analysis',
        prompt: 'پرامپت تست',
        output: 'خروجی تست',
      },
    })
    await purgeStudentNonFkChildren(SID)
    const job = await db.aIJob.findUnique({ where: { id: 'test-round40-aijob-1' } })
    expect(job).toBeNull()
    const tombs = await tombSet()
    expect(tombs.has('aiJobs:test-round40-aijob-1')).toBe(true)
  })
})

describe('دور ۴۰ — اینباکس چت: تساوی مُهرِ هم‌میلی‌ثانیه', () => {
  test('دو پیام پشت‌سرهم در یک میلی‌ثانیه — سربرگ اینباکس همان پیامِ آخر است', async () => {
    const sid = 'test-round40-chat-tie'
    await db.student.upsert({
      where: { id: sid },
      update: {},
      create: { id: sid, name: 'شاگرد تساوی', token: 'test-round40-tie' },
    })
    await db.chatMessage.deleteMany({ where: { studentId: sid } })
    const { recordChatMessage, teacherInbox } = await import('../chat-store')
    // بدون فاصله — در همان میلی‌ثانیه ثبت می‌شوند (سناریوی آلبوم دور ۳۸)
    await recordChatMessage({ studentId: sid, sender: 'student', body: 'پیام اول', kind: 'text' })
    await recordChatMessage({ studentId: sid, sender: 'student', body: 'پیام دوم', kind: 'voice' })
    const inbox = await teacherInbox()
    const mine = inbox.find((x) => x.studentId === sid)
    expect(mine).toBeTruthy()
    // بدون tie-breaker (createdAt desc تنها) ترتیبِ تساوی نامعین بود و
    // این تست در ~۲۵٪ اجراها قرمز می‌شد — با { id: 'desc' } همیشه آخرین می‌آید
    expect(mine!.lastKind).toBe('voice')
    expect(mine!.lastBody).toBe('پیام دوم')
    // پاک‌سازی
    await db.chatMessage.deleteMany({ where: { studentId: sid } })
    await db.student.deleteMany({ where: { id: sid } })
  })
})

describe('دور ۴۰ — پاک‌سازی', () => {
  test('ردیف‌های آزمایشی حذف می‌شوند', async () => {
    await db.courseSurvey.deleteMany({ where: { studentId: SID } })
    await db.chatMessage.deleteMany({ where: { studentId: SID } })
    await db.aIJob.deleteMany({ where: { studentId: SID } })
    await db.student.deleteMany({ where: { id: SID } })
    // سنگ‌مزارهای تست هم پاک می‌شوند تا بیکنِ محلی آلوده نماند
    await db.syncTomb.deleteMany({
      where: {
        OR: [
          { table: 'surveys', refId: { startsWith: 'test-round40-' } },
          { table: 'chatMsgs', refId: { startsWith: 'test-round40-' } },
          { table: 'aiJobs', refId: { startsWith: 'test-round40-' } },
          { table: 'students', refId: SID },
        ],
      },
    })
    expect(true).toBe(true)
  })
})
