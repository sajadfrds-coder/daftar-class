/**
 * دور ۸۸ — قفل‌های سینک دوطرفهٔ امضادار با میزکار اسپانیایی (Taller Español).
 *
 *  همتا (مخزن crm-appclass، فایل serverSync.ts) قرارداد ما را پیاده کرده:
 *  امضای HMAC-SHA256 روی `${ts}.${nonce}.${rawBody}` با DK_SYNC_SECRET،
 *  گیرنده‌ای که فقط students (سقف ۲۰۰، بدون archived) را مصرف می‌کند و
 *  fp با sha256(JSON).slice(0,16). این قفل‌ها سازگاری بایت‌به‌بایت دو طرف
 *  را برای همیشه گروگان می‌گیرند:
 *
 *  ۱) نگاشت سطح CEFR (میزکار تا C1 می‌شناسد؛ C2 باید پایین‌سوز شود).
 *  ۲) نگاشت شاگرد + قیص‌های دقیق گیرنده (name≤100، status≤40، goal≤240).
 *  ۳) پیلود v15: from/fromId (گارد اکوی میزکار)، students سقف‌دار، کلیدهای
 *     هم‌شکل، fp آینهٔ computeFingerprint میزکار.
 *  ۴) امضا: ساختار هدرها + راستی‌آزمایی با شبیه‌سازی verifyInboundSyncHeaders
 *     میزکار (طول‌های regex + HMAC روی همان رشتهٔ خام).
 *  ۵) گارد SSRF آدرس همتا + ترتیب پیکربندی + راز فقط-env.
 *  ۶) فرستندهٔ سرتاسری با «میزکارِ ساختگی»: امضا سمت گیرنده تأیید می‌شود،
 *     پاسخ {ok, received} پارس می‌شود و fp ثبت می‌گردد.
 *  ۷) سیم‌کشی: مسیر با دروازهٔ استاد، بیکن از instrumentation، و سندِ دور ۸۸
 *     در docs که وصلهٔ تعلیق‌شدهٔ UI/کلیدهای فرّار را گروگان گرفته است.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { createHash, createHmac } from 'node:crypto'
import { test, expect, describe } from 'bun:test'
import {
  TALLER_DEFAULT_BASE_URL,
  TALLER_FROM,
  TALLER_FROM_ID,
  TALLER_MAX_STUDENTS,
  buildTallerPayload,
  getTallerStatus,
  mapLevelToCefr,
  pushTaller,
  signTallerBody,
  tallerFingerprint,
  tallerSecret,
  validateTallerBaseUrl,
} from '@/lib/taller-sync'

const ROOT = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')

// ————— شبیه‌سازی دقیق گیرندهٔ میزکار (serverSync.ts سمت crm-appclass) —————

interface MockInbox {
  ok: boolean
  error?: string
  receivedStudents: number
  from: string | null
  fp: string | null
  students: { id: string; name: string; level: string; status: string; goal: string; updatedAt: string }[]
}

/** همان پارس و صحه‌گذاریِ مسیر POST /api/sync/push میزکار — به‌علاوهٔ امضاسنجی */
function desktopReceive(secret: string, rawBody: string, headers: Record<string, string>): MockInbox {
  const ts = (headers['x-sync-timestamp'] || '').trim()
  const nonce = (headers['x-sync-nonce'] || '').trim()
  const sig = (headers['x-sync-signature'] || '').trim().toLowerCase()
  if (!ts || !/^\d{10,16}$/.test(ts)) return { ok: false, error: 'unauthorized:bad-timestamp', receivedStudents: 0, from: null, fp: null, students: [] }
  const tsNum = Number(ts)
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 10 * 60_000) {
    return { ok: false, error: 'unauthorized:timestamp-expired', receivedStudents: 0, from: null, fp: null, students: [] }
  }
  if (!/^[a-f0-9]{8,64}$/i.test(nonce)) return { ok: false, error: 'unauthorized:bad-nonce', receivedStudents: 0, from: null, fp: null, students: [] }
  if (!/^[a-f0-9]{64}$/.test(sig)) return { ok: false, error: 'unauthorized:bad-signature', receivedStudents: 0, from: null, fp: null, students: [] }
  const expected = createHmac('sha256', secret).update(`${ts}.${nonce}.${rawBody}`).digest('hex')
  if (sig !== expected) return { ok: false, error: 'unauthorized:bad-signature', receivedStudents: 0, from: null, fp: null, students: [] }

  const payload = JSON.parse(rawBody) as Record<string, unknown>
  // گارد اکو میزکار: پیلود خودش را می‌اندازد — پیلود ما باید عبور کند
  if (payload.fromId === 'taller_espanol_studio') {
    return { ok: false, error: 'self-echo', receivedStudents: 0, from: null, fp: null, students: [] }
  }
  const list = Array.isArray(payload.students) ? payload.students : []
  const students = (list as Record<string, unknown>[])
    .filter((s) => Boolean(s && typeof s === 'object' && !s.archived))
    .slice(0, 200)
    .map((s) => {
      const rawLevel = typeof s.level === 'string' ? s.level.toUpperCase() : 'A1'
      return {
        id: typeof s.id === 'string' ? s.id.slice(0, 128) : '',
        name: typeof s.name === 'string' ? s.name.trim().slice(0, 100) : '',
        level: (['A1', 'A2', 'B1', 'B2', 'C1'].includes(rawLevel) ? rawLevel : 'A1') as string,
        status: typeof s.status === 'string' ? s.status.slice(0, 40) : 'active',
        goal: typeof s.goal === 'string' ? s.goal.slice(0, 240) : '',
        updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : new Date().toISOString(),
      }
    })
    .filter((s) => s.id && s.name)
  return {
    ok: true,
    receivedStudents: students.length,
    from: typeof payload.from === 'string' ? payload.from.slice(0, 60) : 'daftar-kelas',
    fp: typeof payload.fp === 'string' ? payload.fp.slice(0, 64) : null,
    students,
  }
}

const row = (over: Record<string, unknown>): Record<string, unknown> => ({
  id: 'st_1',
  name: 'علی رضایی',
  level: 'B1',
  status: 'active',
  goal: 'رسیدن به B2 در بهار',
  xp: 120,
  archived: false,
  email: 'a@b.c',
  parentEmail: null,
  notes: 'خوب پیش می‌رود',
  createdAt: new Date('2026-01-02T03:04:05.000Z'),
  updatedAt: new Date('2026-12-20T10:00:00.000Z'),
  ...over,
})

describe('دور ۸۸ — نگاشت سطح CEFR', () => {
  test('سطح‌های مجاز میزکار بدون تغییر می‌مانند', () => {
    expect(mapLevelToCefr('A1')).toBe('A1')
    expect(mapLevelToCefr('B2')).toBe('B2')
    expect(mapLevelToCefr('C1')).toBe('C1')
  })
  test('C2 به نزدیک‌ترین سطح مجاز می‌شکند (میزکار تا C1)', () => {
    expect(mapLevelToCefr('C2')).toBe('C1')
    expect(mapLevelToCefr('c2')).toBe('C1')
  })
  test('حروف کوچک و فاصله نرمال می‌شوند', () => {
    expect(mapLevelToCefr(' b1 ')).toBe('B1')
    expect(mapLevelToCefr('a2')).toBe('A2')
  })
  test('ارقام فارسی نرمال می‌شوند', () => {
    // «A۱» → «A1» — ارقام فارسی به ASCII می‌شکنند
    expect(mapLevelToCefr('A۱')).toBe('A1')
  })
  test('سطح نامعلوم/null به A1 (همان fallback میزکار)', () => {
    expect(mapLevelToCefr('xyz')).toBe('A1')
    expect(mapLevelToCefr(null)).toBe('A1')
    expect(mapLevelToCefr(undefined)).toBe('A1')
    expect(mapLevelToCefr('')).toBe('A1')
  })
})

describe('دور ۸۸ — نگاشت شاگرد به قالب میزکار', () => {
  test('نگاشت کامل ردیف — Date به ISO، فیلدهای اختیاری null/خالی', () => {
    const s = buildTallerPayload([row({})]).students[0]
    expect(s.id).toBe('st_1')
    expect(s.name).toBe('علی رضایی')
    expect(s.level).toBe('B1')
    expect(s.status).toBe('active')
    expect(s.goal).toBe('رسیدن به B2 در بهار')
    expect(s.xp).toBe(120)
    expect(s.archived).toBe(false)
    expect(s.email).toBe('a@b.c')
    expect(s.parentEmail).toBeNull()
    expect(s.notes).toBe('خوب پیش می‌رود')
    expect(s.createdAt).toBe('2026-01-02T03:04:05.000Z')
    expect(s.updatedAt).toBe('2026-12-20T10:00:00.000Z')
  })
  test('قیص‌های همان گیرنده: name≤100، goal≤240، status≤40، notes≤2000، id≤128', () => {
    const s = buildTallerPayload([
      row({ name: 'ن'.repeat(140), goal: 'گ'.repeat(300), status: 'ح'.repeat(60), notes: 'ی'.repeat(3000), id: 'i'.repeat(200) }),
    ]).students[0]
    expect(s.name.length).toBe(100)
    expect(s.goal.length).toBe(240)
    expect(s.status.length).toBe(40)
    expect(s.notes.length).toBe(2000)
    expect(s.id.length).toBe(128)
  })
  test('status/xp غایب به پیش‌فرض active/0 (همان پیش‌فرض میزکار)', () => {
    const s = buildTallerPayload([row({ status: undefined, xp: undefined })]).students[0]
    expect(s.status).toBe('active')
    expect(s.xp).toBe(0)
  })
})

describe('دور ۸۸ — پیلود v15', () => {
  test('شکل پیلود: v=15، فرستندهٔ درست، کلیدهای هم‌شکل با میزکار', () => {
    const p = buildTallerPayload([row({})])
    expect(p.v).toBe(15)
    expect(p.from).toBe('daftar-kelas')
    expect(p.fromId).toBe('daftar_kelas_web')
    // کلیدهای آرایه‌ای که میزکار در پیلود v15 خودش می‌فرستد
    expect(Array.isArray(p.students)).toBe(true)
    expect(Array.isArray(p.tasks)).toBe(true)
    expect(Array.isArray(p.grades)).toBe(true)
    expect(Array.isArray(p.sessions)).toBe(true)
    expect(Array.isArray(p.handouts)).toBe(true)
    expect(Array.isArray(p.tombs)).toBe(true)
    expect(p.tasks.length).toBe(0)
    expect(p.tombs.length).toBe(0)
  })
  test('fromId هرگز برابر شناسهٔ میزکار نیست — وگرنه گارد اکو پیلود ما را می‌اندازد', () => {
    expect(TALLER_FROM_ID).not.toBe('taller_espanol_studio')
  })
  test('ردیف‌های archived و بی‌نام و بی‌شناسه در فرستنده می‌افتند', () => {
    const p = buildTallerPayload([row({}), row({ id: 'st_2', archived: true }), row({ id: 'st_3', name: '  ' }), row({ id: '', name: 'بی‌شناسه' }), row({ id: undefined, name: 'بی‌شناسهٔ دوم' })])
    expect(p.students.length).toBe(1)
    expect(p.students[0].id).toBe('st_1')
  })
  test('سقف ۲۰۰ شاگرد — همان سقف گیرندهٔ میزکار', () => {
    const rows = Array.from({ length: 250 }, (_, i) => row({ id: `x${i}`, name: `شاگرد ${i}` }))
    const p = buildTallerPayload(rows)
    expect(p.students.length).toBe(TALLER_MAX_STUDENTS)
    expect(p.students.length).toBe(200)
  })
  test('fp آینهٔ computeFingerprint میزکار است — sha256(JSON بدون fp).slice(0,16)', () => {
    const p = buildTallerPayload([row({})])
    const { fp, ...withoutFp } = p
    expect(fp).toMatch(/^[0-9a-f]{16}$/)
    expect(fp).toBe(createHash('sha256').update(JSON.stringify(withoutFp)).digest('hex').slice(0, 16))
    // ثبات: همان ورودی → همان fp (دروازهٔ بیکن روی همین تکیه دارد)
    expect(buildTallerPayload([row({})]).fp).toBe(fp)
    // تغییر داده → fp عوض می‌شود
    expect(buildTallerPayload([row({ xp: 999 })]).fp).not.toBe(fp)
  })
})

describe('دور ۸۸ — امضای HMAC سازگار با verifyInboundSyncHeaders میزکار', () => {
  const SECRET = 'taller-dk-shared-secret-2026'
  const BODY = JSON.stringify(buildTallerPayload([row({})]))

  test('ساختار امضا: ts میلی‌ثانیه ۱۰-۱۶ رقمی، nonce ۳۲ hex، امضا ۶۴ hex', () => {
    const { timestamp, nonce, signature } = signTallerBody(SECRET, BODY)
    expect(timestamp).toMatch(/^\d{10,16}$/)
    expect(nonce).toMatch(/^[a-f0-9]{32}$/)
    expect(signature).toMatch(/^[a-f0-9]{64}$/)
  })
  test('امضا دقیقاً روی رشتهٔ خام است — شبیه‌ساز گیرندهٔ میزکار آن را می‌پذیرد', () => {
    const { timestamp, nonce, signature } = signTallerBody(SECRET, BODY)
    const inbox = desktopReceive(SECRET, BODY, {
      'x-sync-timestamp': timestamp,
      'x-sync-nonce': nonce,
      'x-sync-signature': signature,
    })
    expect(inbox.ok).toBe(true)
    expect(inbox.error).toBeUndefined()
  })
  test('یک نویسهٔ بدنه عوض شود، امضای همان هدرها رد می‌شود (امضا روی بایت‌های واقعی)', () => {
    const { timestamp, nonce, signature } = signTallerBody(SECRET, BODY)
    const tampered = BODY.replace('علی رضایی', 'علی رضایی‌زاده')
    const inbox = desktopReceive(SECRET, tampered, {
      'x-sync-timestamp': timestamp,
      'x-sync-nonce': nonce,
      'x-sync-signature': signature,
    })
    expect(inbox.ok).toBe(false)
    expect(inbox.error).toBe('unauthorized:bad-signature')
  })
  test('راز اشتباه رد می‌شود — پیام 401 فرستنده رازِ ناهمسان را می‌گوید', () => {
    const { timestamp, nonce, signature } = signTallerBody('another-secret-999', BODY)
    const inbox = desktopReceive(SECRET, BODY, {
      'x-sync-timestamp': timestamp,
      'x-sync-nonce': nonce,
      'x-sync-signature': signature,
    })
    expect(inbox.ok).toBe(false)
    expect(inbox.error).toBe('unauthorized:bad-signature')
  })
  test('هدرهای فرستنده فقط سه هدر امضاست — راز قدیمی x-sync-secret به میزکار لو نمی‌رود', () => {
    // میزکار فقط x-sync-{timestamp,nonce,signature} را می‌شناسد؛ هر هدر اضافه بی‌معناست
    const lib = read('src/lib/taller-sync.ts')
    expect(lib).toContain("'x-sync-timestamp'")
    expect(lib).toContain("'x-sync-nonce'")
    expect(lib).toContain("'x-sync-signature'")
    expect(lib).not.toContain("'x-sync-secret'")
  })
})

describe('دور ۸۸ — پیلود از چشم گیرندهٔ میزکار', () => {
  test('اسنپ‌شات کامل پذیرفته می‌شود و شاگردان سالم به صندوق می‌نشینند', () => {
    const SECRET = 'wire-compat-secret'
    const p = buildTallerPayload([row({}), row({ id: 'st_9', name: 'مریم کاظمی', level: 'C2' })])
    const body = JSON.stringify(p)
    const { timestamp, nonce, signature } = signTallerBody(SECRET, body)
    const inbox = desktopReceive(SECRET, body, {
      'x-sync-timestamp': timestamp,
      'x-sync-nonce': nonce,
      'x-sync-signature': signature,
    })
    expect(inbox.ok).toBe(true)
    expect(inbox.receivedStudents).toBe(2)
    expect(inbox.from).toBe('daftar-kelas')
    expect(inbox.fp).toBe(p.fp)
    // نگاشت C2→C1 در مسیر واقعی هم اعمال شده
    expect(inbox.students.map((s) => s.level).sort()).toEqual(['B1', 'C1'])
    // goal در پیلود ما هست و گیرنده آن را می‌بیند
    expect(inbox.students[0].goal.length).toBeGreaterThan(0)
  })
})

describe('دور ۸۸ — آدرس همتا و راز', () => {
  test('آدرس پیش‌فرض پنل میزکار معتبر است', () => {
    const c = validateTallerBaseUrl(TALLER_DEFAULT_BASE_URL)
    expect(c.url).not.toBeNull()
    expect(c.url).toBe(TALLER_DEFAULT_BASE_URL)
    expect(new URL(c.url as string).hostname).toContain('run.app')
  })
  test('اسلش انتهایی نرمال می‌شود و مسیر حفظ می‌شود', () => {
    expect(validateTallerBaseUrl('https://peer.example.com/').url).toBe('https://peer.example.com')
    expect(validateTallerBaseUrl('https://peer.example.com/base///').url).toBe('https://peer.example.com/base')
  })
  test('گارد SSRF — هم‌قرارداد با میزکار: لوکال/خصوصی/metadata رد می‌شود', () => {
    for (const bad of [
      'http://localhost:3000',
      'http://127.0.0.1:8080',
      'http://10.0.0.5',
      'http://192.168.1.10',
      'http://172.16.0.9',
      'http://172.31.255.1',
      'http://169.254.169.254/latest/meta-data',
      'http://box.local',
      'http://svc.internal',
      'ftp://peer.example.com',
      'not a url',
    ]) {
      expect(validateTallerBaseUrl(bad).url).toBeNull()
    }
    // ولی مثلاً 172.20 یا دامنهٔ عمومی می‌گذرد (میزکار هم همین‌طور است)
    expect(validateTallerBaseUrl('http://172.32.0.1').url).not.toBeNull()
    expect(validateTallerBaseUrl('https://peer.example.com').url).not.toBeNull()
  })
  test('راز فقط از env DK_SYNC_SECRET خام — کوتاه‌تر از ۸ نویسه رد می‌شود', () => {
    const saved = process.env.DK_SYNC_SECRET
    try {
      process.env.DK_SYNC_SECRET = '  short  '
      expect(tallerSecret()).toBeNull()
      process.env.DK_SYNC_SECRET = '   '
      expect(tallerSecret()).toBeNull()
      process.env.DK_SYNC_SECRET = ' proper-long-secret '
      expect(tallerSecret()).toBe('proper-long-secret')
    } finally {
      if (saved === undefined) delete process.env.DK_SYNC_SECRET
      else process.env.DK_SYNC_SECRET = saved
    }
  })
})

describe('دور ۸۸ — فرستندهٔ سرتاسری روی «میزکارِ ساختگی»', () => {
  const SECRET = 'e2e-taller-secret'

  function mockFetch(rowsCount: number) {
    const inbox: MockInbox[] = []
    const impl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const body = typeof init?.body === 'string' ? init?.body : ''
      const headers = (init?.headers as Record<string, string>) ?? {}
      const result = desktopReceive(SECRET, body, headers)
      inbox.push(result)
      return new Response(JSON.stringify({ ok: result.ok, received: { students: result.receivedStudents } }), {
        status: result.ok ? 200 : 401,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    return { impl, inbox }
  }

  test('پوش موفق: امضا سمت گیرنده تأیید، پاسخ پارس، شمارنده‌ها درست', async () => {
    const { impl, inbox } = mockFetch(0)
    const r = await pushTaller({
      baseUrl: 'https://peer.example.com',
      secret: SECRET,
      fetchImpl: impl,
      persist: false,
      rows: [row({}), row({ id: 'st_2', name: 'سارا نادری', xp: 30 })],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.httpStatus).toBe(200)
    expect(r.counts.students).toBe(2)
    expect(r.received.students).toBe(2)
    expect(r.fp).toMatch(/^[0-9a-f]{16}$/)
    expect(inbox.length).toBe(1)
    expect(inbox[0].ok).toBe(true)
    expect(inbox[0].from).toBe('daftar-kelas')
    expect(inbox[0].fp).toBe(r.fp)
  })

  test('امضای بدنهٔ خراب → 401 میزکار → خطای «راز ناهمسان» با status', async () => {
    const impl = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      return new Response(JSON.stringify({ ok: false, error: 'unauthorized:bad-signature' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    const r = await pushTaller({ baseUrl: 'https://peer.example.com', secret: 'wrong-secret-1', fetchImpl: impl, persist: false, rows: [row({})] })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.httpStatus).toBe(401)
    expect(r.code).toBe('http-error')
    expect(r.errorFa).toContain('DK_SYNC_SECRET')
  })

  test('خطای شبکه → کد network-error با پیام فارسی', async () => {
    const impl = (async (): Promise<Response> => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const r = await pushTaller({ baseUrl: 'https://peer.example.com', secret: SECRET, fetchImpl: impl, persist: false, rows: [row({})] })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('network-error')
    expect(r.errorFa).toContain('میزکار')
  })

  test('بدون راز → fail-closed با کد no-secret (بدون هیچ fetch)', async () => {
    let called = 0
    const impl = (async (): Promise<Response> => {
      called++
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    const saved = process.env.DK_SYNC_SECRET
    try {
      delete process.env.DK_SYNC_SECRET
      const r = await pushTaller({ baseUrl: 'https://peer.example.com', fetchImpl: impl, persist: false, rows: [row({})] })
      expect(r.ok).toBe(false)
      if (r.ok) return
      expect(r.code).toBe('no-secret')
      expect(called).toBe(0)
    } finally {
      if (saved !== undefined) process.env.DK_SYNC_SECRET = saved
    }
  })

  test('آدرس نامعتبر → fail-closed با کد not-configured', async () => {
    const r = await pushTaller({ baseUrl: '', secret: SECRET, persist: false, rows: [row({})] })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('not-configured')
  })
})

describe('دور ۸۸ — وضعیت و سیم‌کشی', () => {
  test('getTallerStatus: آدرس پیش‌فرض + وضعیت راز، بدون lastPush', async () => {
    const saved = process.env.DK_SYNC_SECRET
    try {
      delete process.env.DK_SYNC_SECRET
      const st = await getTallerStatus()
      expect(st.configured).toBe(true)
      expect(st.urlHost).toContain('run.app')
      expect(st.urlIssue).toBeNull()
      expect(st.secretConfigured).toBe(false)
      expect(st.lastPushAt).toBeNull()
      expect(st.lastError).toBeNull()
    } finally {
      if (saved !== undefined) process.env.DK_SYNC_SECRET = saved
    }
  })
  test('مسیر API با دروازهٔ استاد و بدون خواندن پیلود خام', () => {
    const route = read('src/app/api/sync/taller/route.ts')
    expect(route).toContain('teacherOnly')
    expect(route).toContain('getTallerStatus')
    expect(route).toContain('pushTaller')
    expect(route).toContain('no-store')
    expect(route).toContain("scope: 'POST /api/sync/taller'")
  })
  test('بیکن از instrumentation بالا می‌آید', () => {
    const inst = read('src/instrumentation.ts')
    expect(inst).toContain('startTallerSyncBeacon')
    expect(inst).toContain('taller-sync')
  })
  test('سند دور ۸۸ در docs: وصلهٔ تعلیق‌شدهٔ UI/کلیدهای فرّار ثبت شده — گم نمی‌شود', () => {
    const doc = read('docs/round-88-taller-sync-2026-12-30.md')
    expect(doc).toContain('TallerSyncCard')
    expect(doc).toContain('VOLATILE_SETTING_KEYS')
    expect(doc).toContain('tallerLastPushFp')
    expect(doc).toContain('DK_SYNC_SECRET')
  })
  test('هستهٔ خالص بدون I/O پیلود می‌سازد — فرستنده deterministic است', () => {
    // دو بار ساخت با همان ردیف‌ها → رشتهٔ بایت یکسان (امضا و fp پایدار)
    const a = JSON.stringify(buildTallerPayload([row({})]))
    const b = JSON.stringify(buildTallerPayload([row({})]))
    expect(a).toBe(b)
  })
})
