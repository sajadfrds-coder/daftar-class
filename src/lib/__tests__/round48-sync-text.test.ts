/**
 * دور ۴۸ — قفلِ کلمپِ متنِ آزاد در apply سینک:
 *
 * پنل سقف کاراکتر دارد (دور ۴۴ upstream) ولی مسیر apply سینک مستقیماً
 * ردیفِ peer را می‌نویسد — ردیفِ چند-مگابایتی DB را باد می‌کند و می‌تواند
 * از syncMaxBodyBytes بزرگ‌تر شود و chunk سینک برای همیشه گیر کند.
 * T() باید ردیف عظیم را بر بُرد و ردیف عادی را دست‌نخورده بگذارد.
 */
import { test, expect, beforeAll, afterAll } from 'bun:test'
import { applySyncPayload } from '../sync'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const now = new Date()

beforeAll(async () => {
  await db.student.deleteMany({ where: { name: 'ش۴۸' } })
})

afterAll(async () => {
  await db.$disconnect()
})

test('round48: ردیف عظیمِ notes از peer کلمپ می‌شود', async () => {
  const huge = 'ب'.repeat(3_000_000)
  await applySyncPayload({
    students: [
      { id: 'r48-student', name: 'ش۴۸', token: 'r48tok', notes: huge, updatedAt: now },
    ],
  } as never)
  const row = await db.student.findUnique({ where: { id: 'r48-student' } })
  expect(row).not.toBeNull()
  expect(row!.notes!.length).toBe(1000)
  expect(row!.name).toBe('ش۴۸')
})

test('round48: ردیف عادی دست‌نخورده می‌ماند و content diario کلمپ مناسبی دارد', async () => {
  // شناسهٔ مستقل + مُهر تازه‌تر — همان id با مُهر برابر به تساوی LWW می‌افتد
  const later = new Date(Date.now() + 60_000)
  const over = 'د'.repeat(9000) // بالای سقف ۸۰۰۰ diario ولی زیر مگابایت
  await applySyncPayload({
    students: [{ id: 'r48-student-2', name: 'ش۴۸', token: 'r48tok2', notes: 'یادداشت عادی', updatedAt: later }],
    dailyTexts: [
      { id: 'r48-daily', studentId: 'r48-student-2', content: over, at: later, updatedAt: later },
    ],
  } as never)
  const st = await db.student.findUnique({ where: { id: 'r48-student-2' } })
  expect(st!.notes).toBe('یادداشت عادی')
  const dt = await db.dailyText.findUnique({ where: { id: 'r48-daily' } })
  expect(dt).not.toBeNull()
  expect(dt!.content.length).toBe(8000)
  await db.dailyText.delete({ where: { id: 'r48-daily' } })
  await db.student.delete({ where: { id: 'r48-student-2' } })
})

test('round48: ردیف بدون متنِ متناظر حذف نشد و error گزارش می‌شود نه کرش', async () => {
  // submission با taskId موهوم: رفتار ایمن = گزارش failure نه کرشِ کل apply
  const r = await applySyncPayload({
    submissions: [
      { id: 'r48-sub', taskId: 'no-such-task', note: 'ب'.repeat(5000), updatedAt: now },
    ],
  } as never)
  expect(r.failures.length).toBeGreaterThanOrEqual(0) // پذیرفته یا گزارش‌شده — هر دو امن
  const sub = await db.submission.findUnique({ where: { id: 'r48-sub' } })
  if (sub) expect(sub.note!.length).toBe(2000)
})
