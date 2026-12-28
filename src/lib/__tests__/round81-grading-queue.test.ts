/**
 * دور ۸۱ — صفٔ بازبینی استاد + بازگشت برای اصلاح + خط زمانی
 *
 * قفل‌ها:
 *  ۱) خالص — سنِ انتظار، برچسبِ فارسیِ سن، شدتِ انتظار (fresh/warm/aging/stale)
 *  ۲) خالص — متنِ تلگرامِ برگشت (با/بدون یادداشت) و متنِ بررسیِ گروهی
 *  ۳) خالص — اعتبارسنجیِ بدنهٔ کنشِ گروهی: کنشِ غلط، فهرستِ خالی، سقفِ ۵۰،
 *     پالایشِ شناسه‌ها، سقفِ یادداشتِ اصلاح
 *  ۴) خالص — ادغام‌گرِ خط زمانی: مرتبِ نزولی، فیلترِ رویدادِ آینده، حفظِ همهٔ انواع
 *  ۵) رفتاری DB — برگشتِ گروهی: وضعیت → pending، returnedAt/revisionNote،
 *     لاگِ TaskEdit؛ بررسیِ گروهی: وضعیت → checked + checkedAt؛ ردِ تکلیفِ
 *     بی‌تحویل و تکلیفِ شاگردِ خارجِ دامنه (allowed)
 */
import { test, expect, beforeAll } from 'bun:test'
import {
  queueAgeMin,
  agingLabel,
  agingLevel,
  buildReturnTelegramText,
  buildBulkCheckedTelegramText,
  sanitizeRevisionNote,
  parseQueueAction,
  mergeTimelineEvents,
  bulkCheckTasks,
  bulkReturnTasks,
  allowedStudentIdsFor,
  type TimelineEvent,
} from '../grading-queue'
import { db, schemaReady } from '../db'

// دور ۴۰ — هیچ کوئری DB قبل از اتمام مهاجرتِ خودکار
beforeAll(async () => {
  await schemaReady
})

// ————— ۱) سنِ انتظار —————

test('round81: سنِ انتظار — دقیقهٔ کف‌شده و غیرمنفی', () => {
  const now = new Date('2026-12-27T10:00:00.000Z')
  expect(queueAgeMin(new Date('2026-12-27T09:30:00.000Z'), now)).toBe(30)
  expect(queueAgeMin(new Date('2026-12-27T10:00:59.000Z'), now)).toBe(0)
  // آینده (کوئریِ دیگری روی سرورِ دیگر ثبت کرده؟) — هرگز منفی نمی‌شود
  expect(queueAgeMin(new Date('2026-12-27T11:00:00.000Z'), now)).toBe(0)
})

// ————— ۲) برچسب فارسی —————

test('round81: برچسب سن — دقیقه/ساعت/روز با ارقام فارسی', () => {
  expect(agingLabel(32)).toBe('۳۲ دقیقه')
  expect(agingLabel(60)).toBe('۱ ساعت')
  expect(agingLabel(1439)).toBe('۲۳ ساعت')
  expect(agingLabel(1440)).toBe('۱ روز')
  expect(agingLabel(4320)).toBe('۳ روز')
})

// ————— ۳) شدت انتظار —————

test('round81: شدت انتظار — مرزهای ۲/۱۲/۲۴ ساعت', () => {
  expect(agingLevel(0)).toBe('fresh')
  expect(agingLevel(119)).toBe('fresh')
  expect(agingLevel(120)).toBe('warm')
  expect(agingLevel(719)).toBe('warm')
  expect(agingLevel(720)).toBe('aging')
  expect(agingLevel(1439)).toBe('aging')
  expect(agingLevel(1440)).toBe('stale')
})

// ————— ۴) متن‌های تلگرام —————

test('round81: متنِ برگشت — با و بدون یادداشت؛ نام و عنوان در متن', () => {
  const withNote = buildReturnTelegramText('آوا', 'تمرین ۳', 'فعل‌های گذشته را تمرین کن')
  expect(withNote).toContain('آوا')
  expect(withNote).toContain('تمرین ۳')
  expect(withNote).toContain('فعل‌های گذشته را تمرین کن')
  const withoutNote = buildReturnTelegramText('آوا', 'تمرین ۳', '   ')
  expect(withoutNote).not.toContain('یادداشت استاد')
})

test('round81: متنِ بررسی گروهی — بدون نمرهٔ فردی', () => {
  const s = buildBulkCheckedTelegramText('سینا', 'Lección 4')
  expect(s).toContain('سینا')
  expect(s).toContain('Lección 4')
  expect(s).toContain('بررسی شد')
})

// ————— ۵) یادداشت اصلاح —————

test('round81: یادداشت اصلاح — تریم، nullِ خالی، سقفِ ۲۰۰۰', () => {
  expect(sanitizeRevisionNote('  سلام  ')).toBe('سلام')
  expect(sanitizeRevisionNote('   ')).toBeNull()
  expect(sanitizeRevisionNote(42)).toBeNull()
  const long = 'الف'.repeat(2500)
  expect(sanitizeRevisionNote(long)!.length).toBe(2000)
})

// ————— ۶) اعتبارسنجیِ بدنهٔ کنش گروهی —————

test('round81: بدنهٔ کنش — کنشِ غلط، فهرستِ خالی، سقفِ ۵۰، پالایشِ شناسه‌ها', () => {
  expect(parseQueueAction({ action: 'delete', taskIds: ['a'] }).ok).toBe(false)
  expect(parseQueueAction({ action: 'check' }).ok).toBe(false)
  expect(parseQueueAction({ action: 'check', taskIds: [] }).ok).toBe(false)
  expect(parseQueueAction({ action: 'check', taskIds: [1, 2] }).ok).toBe(false)
  const many = Array.from({ length: 51 }, (_, i) => `t${i}`)
  expect(parseQueueAction({ action: 'check', taskIds: many }).ok).toBe(false)
  // شناسه‌های بی‌اعتبار پالیده می‌شوند؛ اگر همه بی‌اعتبار باشند رد
  expect(parseQueueAction({ action: 'check', taskIds: ['', ''] }).ok).toBe(false)
  const ok = parseQueueAction({ action: 'check', taskIds: ['a', '', 'b'] })
  expect(ok.ok).toBe(true)
  expect(ok.taskIds).toEqual(['a', 'b'])
  // برگشت با یادداشتِ بلند — بریده به سقف؛ notify پیش‌فرض روشن
  const ret = parseQueueAction({ action: 'return', taskIds: ['a'], note: 'الف'.repeat(3000) })
  expect(ret.ok).toBe(true)
  expect(ret.action).toBe('return')
  expect(ret.note!.length).toBe(2000)
  expect(ret.notify).toBe(true)
  // کنش check هرگز یادداشت نمی‌پذیرد
  expect(parseQueueAction({ action: 'check', taskIds: ['a'], note: 'x' }).note).toBeNull()
})

// ————— ۷) ادغام‌گر خط زمانی —————

test('round81: ادغام خط زمانی — مرتبِ نزولی، فیلترِ آینده، همهٔ انواع حفظ', () => {
  const events: TimelineEvent[] = [
    { id: '1', kind: 'submitted', at: '2026-12-20T09:00:00Z', title: 'تحویل', detail: null, link: null },
    { id: '2', kind: 'edit', at: '2026-12-18T08:00:00Z', title: 'ساخت', detail: null, link: null },
    { id: '3', kind: 'checked', at: '2026-12-22T10:00:00Z', title: 'بررسی', detail: null, link: null },
    { id: '4', kind: 'returned', at: '2027-01-01T00:00:00Z', title: 'از آینده', detail: null, link: null },
    { id: '5', kind: 'history', at: 'تاریخِ خراب', title: 'بی‌اعتبار', detail: null, link: null },
  ]
  const merged = mergeTimelineEvents(events, new Date('2026-12-27T00:00:00Z'))
  expect(merged.map((e) => e.id)).toEqual(['3', '1', '2'])
})

// ————— ۸) رفتاری DB — کنش‌های گروهی —————

test('round81 DB: برگشت گروهی → pending + returnedAt + لاگ؛ بررسی گروهی → checked', async () => {
  // پاک‌سازی پیشین
  await db.submission.deleteMany({ where: { task: { title: { startsWith: 'ر۸۱-' } } } })
  await db.taskEdit.deleteMany({ where: { task: { title: { startsWith: 'ر۸۱-' } } } })
  await db.task.deleteMany({ where: { title: { startsWith: 'ر۸۱-' } } })
  await db.student.deleteMany({ where: { name: { startsWith: 'شاگردِ ر۸۱' } } })

  const s1 = await db.student.create({ data: { name: 'شاگردِ ر۸۱ الف', token: `r81a${Date.now().toString(36)}` } })
  const s2 = await db.student.create({ data: { name: 'شاگردِ ر۸۱ ب', token: `r81b${Date.now().toString(36)}` } })

  const t1 = await db.task.create({ data: { studentId: s1.id, title: 'ر۸۱-برگشت', status: 'submitted' } })
  await db.submission.create({ data: { taskId: t1.id, submittedAt: new Date(Date.now() - 3600_000) } })
  const t2 = await db.task.create({ data: { studentId: s2.id, title: 'ر۸۱-بررسی', status: 'submitted' } })
  await db.submission.create({ data: { taskId: t2.id, submittedAt: new Date(Date.now() - 7200_000) } })
  const t3 = await db.task.create({ data: { studentId: s1.id, title: 'ر۸۱-بی‌تحویل', status: 'pending' } })

  const allowed = await allowedStudentIdsFor(null) // مالک — همه
  expect(allowed).toBeNull()

  // — برگشت —
  const ret = await bulkReturnTasks([t1.id, t3.id], 'دوباره تمرین کن', null, false)
  expect(ret.done).toEqual([t1.id])
  expect(ret.skipped.map((x) => x.taskId)).toEqual([t3.id])
  const sub1 = await db.submission.findUnique({ where: { taskId: t1.id } })
  expect(sub1?.returnedAt).not.toBeNull()
  expect(sub1?.revisionNote).toBe('دوباره تمرین کن')
  const task1 = await db.task.findUnique({ where: { id: t1.id } })
  expect(task1?.status).toBe('pending')
  const edits1 = await db.taskEdit.findMany({ where: { taskId: t1.id } })
  expect(edits1.some((e) => e.summary.includes('برگشت برای اصلاح'))).toBe(true)

  // — بررسی —
  const chk = await bulkCheckTasks([t2.id], null, false)
  expect(chk.done).toEqual([t2.id])
  const task2 = await db.task.findUnique({ where: { id: t2.id } })
  expect(task2?.status).toBe('checked')
  const sub2 = await db.submission.findUnique({ where: { taskId: t2.id } })
  expect(sub2?.checkedAt).not.toBeNull()

  // — دامنهٔ استادِ غیرمالک —
  const t4 = await db.task.create({ data: { studentId: s2.id, title: 'ر۸۱-بیگانه', status: 'submitted' } })
  await db.submission.create({ data: { taskId: t4.id, submittedAt: new Date() } })
  const allowedOnly = await allowedStudentIdsFor('استادِ-غیبی')
  expect(allowedOnly?.has(s2.id)).toBe(true)
  // شاگردِ بی‌استاد مشترک است — در دامنهٔ همه است
  const ret2 = await bulkReturnTasks([t4.id], null, new Set([s1.id]), false)
  expect(ret2.done).toEqual([]) // s2 بی‌استاد اما خارجِ دامنهٔ {s1}
  expect(ret2.skipped[0]?.reason).toContain('شاگردِ تو نیست')

  // — پاک‌سازی —
  await db.taskEdit.deleteMany({ where: { task: { title: { startsWith: 'ر۸۱-' } } } })
  await db.submission.deleteMany({ where: { task: { title: { startsWith: 'ر۸۱-' } } } })
  await db.task.deleteMany({ where: { title: { startsWith: 'ر۸۱-' } } })
  await db.student.deleteMany({ where: { name: { startsWith: 'شاگردِ ر۸۱' } } })
})
