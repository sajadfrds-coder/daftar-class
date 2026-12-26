/**
 * دور ۷۹ — قفل‌های صفٔ مقاوم درایو (DriveOutbox):
 *
 *  Pure: پله‌های backoff نمایی (۱د تا ۱۲س / ۸ پله / بعدش null)، مرزِ
 *  گذرا/همیشگی علت‌ها (توکن مرده/وصل نیست → dead فوری) و فینگرپرینت ضدتکرار.
 *
 *  DB (hermetic): کلاینتِ ساختاریِ در-حافظه (هم‌قراردادِ Prisma delegate)
 *  + اجراکننده‌های تزریقی + loadBytes تزریقی — بدون هیچ دست‌زدنی به
 *  دیتابیس زنده: صف شدن، ضدتکرار، تخلیه (رسیدن/زمان‌بندی/مرگ)،
 *  جاروی انقضای ۷روزه، سقف limit و ترمیم لینک دفتر کل.
 */
import { test, expect, beforeAll, afterAll } from 'bun:test'
import {
  DRIVE_BACKOFF_MS,
  DRIVE_OUTBOX_MAX_ATTEMPTS,
  backoffMsForAttempt,
  isPermanentMirrorReason,
  jobFingerprint,
  enqueueDriveOutboxWith,
  drainDriveOutboxWith,
  type DriveOutboxRow,
  type DriveOutboxExecutors,
  type OutboxClient,
} from '../drive-outbox'

// ————————— کلاینت ساختاریِ در-حافظه (فقط قراردادِ استفاده‌شده) —————————

type AnyRow = Record<string, unknown> & { id: string }

/** مفسرِ کوچکِ شرط‌های استفاده‌شده (subset مورد نیاز صف) */
function matches(row: AnyRow, where: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(where)) {
    const cell = row[k]
    if (v === null) {
      if (cell !== null && cell !== undefined) return false
      continue
    }
    if (typeof v === 'object' && v !== null && !(v instanceof Date)) {
      for (const [op, operand] of Object.entries(v as Record<string, unknown>)) {
        const cellMs = cell instanceof Date ? cell.getTime() : new Date(String(cell)).getTime()
        const opMs = operand instanceof Date ? operand.getTime() : new Date(String(operand)).getTime()
        if (op === 'lte' && !(cellMs <= opMs)) return false
        if (op === 'gte' && !(cellMs >= opMs)) return false
        if (op === 'lt' && !(cellMs < opMs)) return false
        if (op === 'not' && cell === null) return false
        if (op === 'in' && !(operand as unknown[]).includes(cell)) return false
      }
      continue
    }
    if (cell !== v) return false
  }
  return true
}

function makeStub() {
  const rows: AnyRow[] = []
  let seq = 0
  const driveOutbox = {
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      rows.find((r) => matches(r, where)) ?? null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row: AnyRow = {
        id: `r79-${++seq}`,
        attempts: 0,
        dead: false,
        deadAt: null,
        sentAt: null,
        resultLink: null,
        lastError: null,
        mimeType: '',
        fileSize: 0,
        taskTitle: null,
        studentId: null,
        taskId: null,
        exchangeId: null,
        createdAt: new Date(),
        nextTryAt: new Date(),
        ...data,
        updatedAt: new Date(),
      }
      rows.push(row)
      return row
    },
    findMany: async ({ where = {}, orderBy, take }: { where?: Record<string, unknown>; orderBy?: Record<string, string>; take?: number }) => {
      let out = rows.filter((r) => matches(r, where))
      if (orderBy?.createdAt === 'asc') out = [...out].sort((a, b) => new Date(a.createdAt as Date).getTime() - new Date(b.createdAt as Date).getTime())
      else if (orderBy?.createdAt === 'desc') out = [...out].sort((a, b) => new Date(b.createdAt as Date).getTime() - new Date(a.createdAt as Date).getTime())
      return (take ? out.slice(0, take) : out) as unknown as DriveOutboxRow[]
    },
    update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const r = rows.find((x) => matches(x, where))
      if (r) Object.assign(r, data, { updatedAt: new Date() })
      return r
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0
      for (const r of rows) {
        if (matches(r, where)) {
          Object.assign(r, data, { updatedAt: new Date() })
          count += 1
        }
      }
      return { count }
    },
  }
  return { rows, client: { driveOutbox } as unknown as OutboxClient }
}

/** بارگذارِ تزریقی: همیشه یک بافرِ تخت می‌دهد — null یعنی منبع رفته */
const BYTES = Buffer.from('r79-test-bytes')
const loadBytesOk = async () => BYTES

const okExec = (): DriveOutboxExecutors => ({
  mirror: async () => ({ ok: true, link: 'https://drive.example/file/mirror', folderLink: 'https://drive.example/folder' }),
  inbox: async () => ({ ok: true, link: 'https://drive.example/file/inbox' }),
})
const failExec = (reason: string): DriveOutboxExecutors => ({
  mirror: async () => ({ ok: false, reason }),
  inbox: async () => ({ ok: false, reason }),
})

/** کارِ سررسیده می‌سازد: enqueue + عقب‌بردنِ nextTryAt (شبیهِ سپری‌شدنِ پله) */
async function seedDueJob(client: OutboxClient, rows: AnyRow[], filePath = 'r79abc.bin') {
  const id = await enqueueDriveOutboxWith(client, {
    target: 'studentMirror',
    studentId: 's1',
    taskId: 't1',
    filePath,
    fileName: 'tarea.pdf',
    mimeType: 'application/pdf',
    fileSize: 42,
    taskTitle: 'Lección 3',
  })
  const row = rows.find((r) => r.id === id)
  if (row) row.nextTryAt = new Date(Date.now() - 1000)
  return { id, row }
}

// ————————— توابع خالص —————————

test('round79: backoff نمایی — ۸ پلهٔ ۱د تا ۱۲س؛ بیرونِ بازه null', () => {
  expect(DRIVE_BACKOFF_MS.length).toBe(8)
  expect(DRIVE_OUTBOX_MAX_ATTEMPTS).toBe(8)
  expect(backoffMsForAttempt(0)).toBe(60_000)
  expect(backoffMsForAttempt(1)).toBe(5 * 60_000)
  expect(backoffMsForAttempt(2)).toBe(15 * 60_000)
  expect(backoffMsForAttempt(7)).toBe(12 * 3_600_000)
  expect(backoffMsForAttempt(8)).toBeNull()
  expect(backoffMsForAttempt(-1)).toBeNull()
})

test('round79: علت‌های همیشگیِ آینه — not-connected/expired/drive-not-configured', () => {
  expect(isPermanentMirrorReason('not-connected')).toBe(true)
  expect(isPermanentMirrorReason('expired')).toBe(true)
  expect(isPermanentMirrorReason('drive-not-configured')).toBe(true)
  expect(isPermanentMirrorReason('fetch failed')).toBe(false)
  expect(isPermanentMirrorReason(undefined)).toBe(false)
  expect(isPermanentMirrorReason(null)).toBe(false)
})

test('round79: فینگرپرینت ضدتکرار — سه‌تاییِ هدف/شاگرد/کلید', () => {
  expect(jobFingerprint('studentMirror', 's1', 'f.bin')).toBe('studentMirror|s1|f.bin')
  expect(jobFingerprint('studentMirror', 's1', 'f.bin')).toBe(jobFingerprint('studentMirror', 's1', 'f.bin'))
  expect(jobFingerprint('studentInbox', 's1', 'f.bin')).not.toBe(jobFingerprint('studentMirror', 's1', 'f.bin'))
})

// ————————— enqueue و ضدتکرار —————————

test('round79: enqueue کار می‌سازد؛ تلاشِ بعدی = ۱ دقیقهٔ بعد؛ ضدتکرار', async () => {
  const { rows, client } = makeStub()
  const id1 = await enqueueDriveOutboxWith(client, {
    target: 'studentMirror',
    studentId: 's1',
    filePath: 'r79a.pdf',
    fileName: 'tarea.pdf',
  })
  expect(id1).toBeTruthy()
  expect(rows.length).toBe(1)
  const row = rows[0]
  expect(row.target).toBe('studentMirror')
  expect(row.sentAt).toBeNull()
  expect(row.dead).toBe(false)
  expect(new Date(row.nextTryAt as Date).getTime()).toBeGreaterThan(Date.now() + 50_000)
  expect(new Date(row.nextTryAt as Date).getTime()).toBeLessThan(Date.now() + 70_000)

  // همان فینگرپرینت → ردیف تازه نسازد؛ همان id برگردد
  const id2 = await enqueueDriveOutboxWith(client, {
    target: 'studentMirror',
    studentId: 's1',
    filePath: 'r79a.pdf',
    fileName: 'tarea.pdf',
  })
  expect(id2).toBe(id1)
  expect(rows.length).toBe(1)

  // filePath دیگر → ردیف جدا
  await enqueueDriveOutboxWith(client, {
    target: 'studentMirror',
    studentId: 's1',
    filePath: 'r79b.pdf',
    fileName: 'tarea.pdf',
  })
  expect(rows.length).toBe(2)
})

test('round79: enqueue با filePath خالی هیچ کاری نمی‌کند؛ fail-soft مطلق', async () => {
  const { rows, client } = makeStub()
  const id = await enqueueDriveOutboxWith(client, {
    target: 'studentMirror',
    studentId: 's1',
    filePath: '',
    fileName: 'x',
  })
  expect(id).toBeNull()
  expect(rows.length).toBe(0)
})

// ————————— drain: حالت‌ها —————————

test('round79: drain — موفقیت: sent + resultLink + مهر sentAt', async () => {
  const { rows, client } = makeStub()
  const { id } = await seedDueJob(client, rows)
  const seen: string[] = []
  const out = await drainDriveOutboxWith(client, {
    exec: {
      mirror: async (studentId, buf, fileName, mime, taskTitle) => {
        seen.push(studentId, fileName, mime, String(buf), taskTitle || '')
        return { ok: true, link: 'https://drive/mirror.pdf' }
      },
      inbox: async () => ({ ok: true }),
    },
    loadBytes: loadBytesOk,
  })
  expect(out.considered).toBe(1)
  expect(out.sent).toBe(1)
  expect(out.scheduled).toBe(0)
  expect(out.dead).toBe(0)
  const row = rows.find((r) => r.id === id)!
  expect(row.sentAt).toBeTruthy()
  expect(row.resultLink).toBe('https://drive/mirror.pdf')
  expect(row.lastError).toBeNull()
  // اجراکننده آرگومان‌های درست (target=studentMirror) می‌گیرد
  expect(seen).toContain('s1')
  expect(seen).toContain('tarea.pdf')
})

test('round79: drain — شکست گذرا: attempts+1، nextTryAt جلو می‌رود، lastError ثبت', async () => {
  const { rows, client } = makeStub()
  const { id } = await seedDueJob(client, rows)
  const before = new Date(rows.find((r) => r.id === id)!.nextTryAt as Date).getTime()
  const out = await drainDriveOutboxWith(client, { exec: failExec('fetch failed'), loadBytes: loadBytesOk })
  expect(out.scheduled).toBe(1)
  expect(out.dead).toBe(0)
  const row = rows.find((r) => r.id === id)!
  expect(row.attempts).toBe(1)
  expect(row.sentAt).toBeNull()
  expect(String(row.lastError)).toContain('fetch failed')
  // پلهٔ دوم backoff = ۵ دقیقه از الان (تلاش ۰-پایه → پلهٔ attempts=1 یعنی ۵ دقیقه)
  expect(new Date(row.nextTryAt as Date).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000)
  expect(new Date(row.nextTryAt as Date).getTime()).toBeGreaterThan(before)
})

test('round79: drain — علت همیشگی (expired): dead فوری بدون تلاش مجدد', async () => {
  const { rows, client } = makeStub()
  const { id } = await seedDueJob(client, rows)
  const out = await drainDriveOutboxWith(client, { exec: failExec('expired'), loadBytes: loadBytesOk })
  expect(out.dead).toBe(1)
  expect(out.scheduled).toBe(0)
  const row = rows.find((r) => r.id === id)!
  expect(row.dead).toBe(true)
  expect(row.deadAt).toBeTruthy()
  expect(String(row.lastError)).toContain('expired')
})

test('round79: drain — منبعِ رفته (loadBytes=null): dead با پیام منبع', async () => {
  const { rows, client } = makeStub()
  const { id } = await seedDueJob(client, rows)
  const out = await drainDriveOutboxWith(client, {
    exec: okExec(),
    loadBytes: async () => null,
  })
  expect(out.dead).toBe(1)
  const row = rows.find((r) => r.id === id)!
  expect(row.dead).toBe(true)
  expect(String(row.lastError)).toContain('منبع')
})

test('round79: drain — آخرین پله (attempts=7): پس از شکست dead-letter می‌شود', async () => {
  const { rows, client } = makeStub()
  const { id } = await seedDueJob(client, rows)
  const row = rows.find((r) => r.id === id)!
  row.attempts = 7 // هفتمین شکست — پلهٔ بعدی نیست
  const out = await drainDriveOutboxWith(client, { exec: failExec('network'), loadBytes: loadBytesOk })
  expect(out.dead).toBe(1)
  expect((rows.find((r) => r.id === id) as AnyRow).dead).toBe(true)
  expect(String(row.lastError)).toContain('پایان تلاش‌ها')
})

test('round79: drain — جاروی انقضای ۷روزه: معلقِ کهنه dead می‌شود', async () => {
  const { rows, client } = makeStub()
  const { id } = await seedDueJob(client, rows)
  const row = rows.find((r) => r.id === id)!
  row.createdAt = new Date(Date.now() - 8 * 24 * 3_600_000)
  const out = await drainDriveOutboxWith(client, { exec: okExec(), loadBytes: loadBytesOk })
  // جارو قبل از انتخابِ due → ردیف مرده و هیچ اجرایی نمی‌شود
  expect(out.dead).toBe(1)
  expect(out.considered).toBe(0)
  expect(row.dead).toBe(true)
  expect(String(row.lastError)).toContain('منقضی')
})

test('round79: drain — سقف limit: فقط N کارِ سررسیدهٔ قدیمی‌تر', async () => {
  const { rows, client } = makeStub()
  for (let i = 0; i < 3; i++) await seedDueJob(client, rows, `r79-${i}.bin`)
  const out = await drainDriveOutboxWith(client, { limit: 2, exec: okExec(), loadBytes: loadBytesOk })
  expect(out.considered).toBe(2)
  expect(out.sent).toBe(2)
  expect(rows.filter((r) => r.sentAt).length).toBe(2)
})

test('round79: drain — studentInbox موفق: لینکِ دفتر کل ترمیم می‌شود', async () => {
  const { rows, client } = makeStub()
  const exchangeUpdates: Record<string, unknown>[] = []
  const stub: OutboxClient = {
    driveOutbox: (client as { driveOutbox: unknown }).driveOutbox as never,
    driveExchange: {
      update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        exchangeUpdates.push({ ...where, ...data })
        return {}
      },
    },
  }
  const id = await enqueueDriveOutboxWith(stub, {
    target: 'studentInbox',
    studentId: 's2',
    taskId: 't2',
    exchangeId: 'ex1',
    filePath: 'r79inbox.pdf',
    fileName: 'documento.pdf',
    mimeType: 'application/pdf',
    fileSize: 10,
  })
  const row = rows.find((r) => r.id === id)!
  row.nextTryAt = new Date(Date.now() - 1000)
  const out = await drainDriveOutboxWith(stub, {
    exec: { mirror: async () => ({ ok: true }), inbox: async () => ({ ok: true, link: 'https://drive/inbox.pdf', folderLink: 'https://drive/f' }) },
    loadBytes: loadBytesOk,
  })
  expect(out.sent).toBe(1)
  expect(row.resultLink).toBe('https://drive/inbox.pdf')
  // ترمیمِ دفتر کل: همان exchange، هر دو لینک
  expect(exchangeUpdates.length).toBe(1)
  expect(exchangeUpdates[0].id).toBe('ex1')
  expect(exchangeUpdates[0].studentDriveLink).toBe('https://drive/inbox.pdf')
  expect(exchangeUpdates[0].studentFolderLink).toBe('https://drive/f')
})

test('round79: drain — صفِ خالی: همهٔ شمارنده‌ها صفر و بدون خطا', async () => {
  const { client } = makeStub()
  const out = await drainDriveOutboxWith(client, { exec: okExec(), loadBytes: loadBytesOk })
  expect(out.considered).toBe(0)
  expect(out.sent).toBe(0)
  expect(out.scheduled).toBe(0)
  expect(out.dead).toBe(0)
})
