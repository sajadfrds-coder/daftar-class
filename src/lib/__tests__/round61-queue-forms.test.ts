/**
 * دور ۶۱ — قفل‌های رفتاریِ صفِ آفلاین، فرم‌سازها و اسکیماهای نوشتن (فاز ۴)
 *
 *  - صفِ آفلاین شاگرد تا این دور هیچ تستی نداشت؛ با شبیه‌سازِ localStorage
 *    رفتارِ ذخیره/شمارش/بازیابی/خاموشیِ ردیف خراب قفل می‌شود.
 *  - فرم‌سازهای اشتراک (واتساپ/تلگرام) و برچسب‌های حضور و اعتبارسنجی zod.
 */
import { test, expect, beforeAll, afterAll } from 'bun:test'
import {
  savePendingSubmission,
  removePendingSubmission,
  listPendingSubmissions,
  listPendingCount,
  saveChecks,
  loadChecks,
  clearChecks,
} from '@/lib/offline-queue'
import {
  buildTaskShareMessage,
  buildStudentShareMessage,
  whatsappShareUrl,
  telegramShareUrl,
} from '@/lib/share'
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_LABELS,
  ATTENDANCE_COLORS,
} from '@/lib/attendance-shared'
import {
  taskCreateSchema,
  studentCreateSchema,
  sessionCreateSchema,
  gradeCreateSchema,
  vocabCreateSchema,
} from '@/lib/api-schemas'

// ————— شبیه‌سازِ localStorage (بون تست محیطِ مرورگر ندارد) —————

class LocalStorageShim {
  private m = new Map<string, string>()
  get length(): number {
    return this.m.size
  }
  getItem(k: string | null): string | null {
    if (k == null) return null
    return this.m.get(k) ?? null
  }
  setItem(k: string, v: string): void {
    this.m.set(String(k), String(v))
  }
  removeItem(k: string): void {
    this.m.delete(String(k))
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null
  }
  clear(): void {
    this.m.clear()
  }
}

beforeAll(() => {
  const g = globalThis as unknown as { localStorage?: unknown }
  g.localStorage = new LocalStorageShim()
  ;(globalThis as unknown as { __r61shim: LocalStorageShim }).__r61shim = g.localStorage as LocalStorageShim
})

// شبیه‌ساز فقط برای همین فایل است — پس از پایان پاک می‌شود
afterAll(() => {
  const g = globalThis as unknown as { localStorage?: unknown; __r61shim?: LocalStorageShim }
  delete g.localStorage
  delete g.__r61shim
})

const shim = () => (globalThis as unknown as { __r61shim: LocalStorageShim }).__r61shim

// ————— صف آفلاین —————

test('round61: صف آفلاین — ذخیره/فهرست/شمارش و پر بودنِ savedAt', () => {
  shim().clear()
  savePendingSubmission({ token: 't1', taskId: 'task-1', itemIds: ['i1'], driveLink: 'https://d/1', note: 'n1' })
  const list = listPendingSubmissions()
  expect(list).toHaveLength(1)
  expect(list[0].taskId).toBe('task-1')
  expect(list[0].token).toBe('t1')
  expect(list[0].savedAt).toBeGreaterThan(0)
  expect(listPendingCount()).toBe(1)
})

test('round61: صف آفلاین — حذف و دو تکلیفِ موازی', () => {
  shim().clear()
  savePendingSubmission({ token: 't', taskId: 'a', itemIds: [], driveLink: '', note: '' })
  savePendingSubmission({ token: 't', taskId: 'b', itemIds: [], driveLink: '', note: '' })
  expect(listPendingCount()).toBe(2)
  removePendingSubmission('a')
  expect(listPendingSubmissions().map((p) => p.taskId)).toEqual(['b'])
  expect(listPendingCount()).toBe(1)
})

test('round61: صف آفلاین — ردیفِ خرابِ localStorage بی‌صدا نادیده می‌ماند', () => {
  shim().clear()
  shim().setItem('dk-offline-broken', '{bad json')
  shim().setItem('dk-offline-ok', JSON.stringify({ token: 't', taskId: 'ok', itemIds: [], driveLink: '', note: '', savedAt: 1 }))
  const list = listPendingSubmissions()
  expect(list).toHaveLength(1)
  expect(list[0].taskId).toBe('ok')
  expect(listPendingCount()).toBe(2) // شمارشِ خام کلیدها — قراردادِ تابع
})

test('round61: تیک‌ها و خودارزیابی‌ها — رفت‌وبرگشت و ردیف خراب', () => {
  shim().clear()
  expect(loadChecks('t-404')).toBeNull()
  saveChecks('t-1', ['i1', 'i2'], { i1: 3 })
  const loaded = loadChecks('t-1')
  expect(loaded?.itemIds).toEqual(['i1', 'i2'])
  expect(loaded?.confidences.i1).toBe(3)
  shim().setItem('dk-checks-broken', '{"itemIds":"not-array"}')
  expect(loadChecks('broken')).toBeNull()
  clearChecks('t-1')
  expect(loadChecks('t-1')).toBeNull()
})

// ————— فرم‌سازهای اشتراک —————

test('round61: پیام اشتراک تکلیف — سلام، عنوان، مهلت، لینک و امضای استاد', () => {
  const msg = buildTaskShareMessage({
    studentName: 'سارا',
    taskTitle: 'تمرین اول',
    dueDate: '۳۰ آذر',
    link: 'https://x.ir/t/1',
    teacherName: 'استاد م',
  })
  expect(msg).toContain('سلام سارا عزیز')
  expect(msg).toContain('«تمرین اول»')
  expect(msg).toContain('۳۰ آذر')
  expect(msg).toContain('https://x.ir/t/1')
  expect(msg).toContain('— استاد م')
})

test('round61: پیام اشتراک بدون مهلت/امضا — خطِ خالی مربوطه نیست', () => {
  const msg = buildTaskShareMessage({ studentName: 'س', taskTitle: 'ت', dueDate: null, link: 'L' })
  expect(msg).not.toContain('مهلت')
  expect(msg).not.toContain('—')
  expect(buildStudentShareMessage('سارا', 'L2')).toContain('سارا')
  expect(buildStudentShareMessage('سارا', 'L2')).toContain('L2')
})

test('round61: لینک‌های اشتراک واتساپ/تلگرام — انکودِ درست', () => {
  const wa = whatsappShareUrl('سلام دنیا')
  expect(wa.startsWith('https://wa.me/?text=')).toBe(true)
  expect(wa).toContain(encodeURIComponent('سلام دنیا'))
  const tg = telegramShareUrl('پیام', 'https://x.ir/t/1')
  expect(tg.startsWith('https://t.me/share/url?')).toBe(true)
  expect(tg).toContain(`url=${encodeURIComponent('https://x.ir/t/1')}`)
  expect(tg).toContain(`text=${encodeURIComponent('پیام')}`)
})

// ————— حضور و غیاب —————

test('round61: هر وضعیتِ حضور برچسبِ فارسی و رنگِ Tailwind دارد', () => {
  expect(ATTENDANCE_STATUSES.length).toBe(4)
  for (const s of ATTENDANCE_STATUSES) {
    expect(ATTENDANCE_LABELS[s].length).toBeGreaterThan(0)
    expect(ATTENDANCE_COLORS[s]).toContain('bg-')
  }
})

// ————— اسکیماهای نوشتن —————

test('round61: taskCreate — آیتم‌های متنی به {text, difficulty:null} می‌روند و عنوانِ خالی رد', () => {
  const ok = taskCreateSchema.safeParse({ title: '  تمرین  ', items: [' خواندن ', ' نوشتن'] })
  expect(ok.success).toBe(true)
  if (ok.success) {
    expect(ok.data.title).toBe('تمرین')
    expect(ok.data.items[0]).toEqual({ text: 'خواندن', difficulty: null })
    expect(ok.data.studentIds).toEqual([]) // هیچ دانش‌آموزی نگفته
  }
  const bad = taskCreateSchema.safeParse({ title: '   ', items: ['x'] })
  expect(bad.success).toBe(false)
  if (!bad.success) expect(bad.error.issues[0].message).toBe('عنوان تکلیف را بنویس')
  const solo = taskCreateSchema.safeParse({ title: 'ت', items: ['x'], studentId: 's1' })
  if (solo.success) expect(solo.data.studentIds).toEqual(['s1'])
})

test('round61: sessionCreate — مدتِ کلاس فقط بین ۵ تا ۶۰۰ دقیقه', () => {
  expect(sessionCreateSchema.safeParse({ studentId: 's', durationMin: 4, topics: 't' }).success).toBe(false)
  expect(sessionCreateSchema.safeParse({ studentId: 's', durationMin: 5, topics: 't' }).success).toBe(true)
  expect(sessionCreateSchema.safeParse({ studentId: 's', durationMin: 600, topics: 't' }).success).toBe(true)
  expect(sessionCreateSchema.safeParse({ studentId: 's', durationMin: 601, topics: 't' }).success).toBe(false)
})

test('round61: gradeCreate — سقفِ نمره و طولِ یادداشت با پیام فارسی', () => {
  const over = gradeCreateSchema.safeParse({ studentId: 's', title: 't', score: 1_000_001 })
  if (!over.success) expect(over.error.issues[0].message).toBe('نمره بیش از سقف است')
  else throw new Error('باید رد می‌شد')
  const longNote = gradeCreateSchema.safeParse({ studentId: 's', title: 't', score: 1, note: 'ی'.repeat(501) })
  if (!longNote.success) expect(longNote.error.issues[0].message).toBe('یادداشت بیش از حد بلند است')
  else throw new Error('باید رد می‌شد')
})

test('round61: studentCreate — ایمیلِ خالی null می‌شود و کلید خانواده فاصله‌ها خط می‌شوند', () => {
  const ok = studentCreateSchema.safeParse({ name: 'سارا', email: '', familyKey: 'khanevade 1' })
  expect(ok.success).toBe(true)
  if (ok.success) {
    expect(ok.data.email).toBeNull()
    expect(ok.data.familyKey).toBe('khanevade-1')
  }
  const badEmail = studentCreateSchema.safeParse({ name: 'س', email: 'not-an-email' })
  if (!badEmail.success) expect(badEmail.error.issues[0].message).toBe('ایمیل معتبر نیست')
  else throw new Error('باید رد می‌شد')
})

test('round61: vocabCreate — متنِ خالی رد می‌شود (بی‌صدا null نمی‌شود)', () => {
  expect(vocabCreateSchema.safeParse({ front: '  ', back: 'معنا' }).success).toBe(false)
  expect(vocabCreateSchema.safeParse({ front: 'واژه', back: 'معنا' }).success).toBe(true)
})
