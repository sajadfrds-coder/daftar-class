import { createHash, createHmac, randomBytes } from 'node:crypto'
import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۸ — سینک دوطرفهٔ امضادار با میزکار اسپانیایی «Taller Español»
 * ————————————————————————————————————————————————
 *  همتای این برنامه یک اپ جدا (مخزن crm-appclass؛ سرور Express در Cloud Run)
 *  است که خودش «قالب v15» این برنامه را پیاده کرده (serverSync.ts سمت میزکار):
 *
 *  ارسال از ما به میزکار — POST {base}/api/sync/push با هدرهای:
 *    x-sync-timestamp  — مُهر میلی‌ثانیه (۱۰ تا ۱۶ رقم؛ پنجرهٔ ±۱۰ دقیقه)
 *    x-sync-nonce      — ۱۶ بایت hex (ضد replay سمت گیرنده)
 *    x-sync-signature  — HMAC-SHA256(`${ts}.${nonce}.${rawBody}`) با DK_SYNC_SECRET
 *  گیرندهٔ میزکار بدنهٔ خام را امضا می‌کند، فقط `students` (سقف ۲۰۰، بدون
 *  archived) را به صندوق ورودی می‌گذارد و `from`/`fp` را ثبت می‌کند.
 *
 *  جهت معکوس (میزکار → ما) از همین قالب v15 با همان الگوریتم امضا می‌آید و
 *  /api/sync/push موجود (lib/sync.ts) آن را اعمال می‌کند — از امروز تأیید
 *  زندهٔ HTTP 200 دارد؛ این فایل فقط «فرستندهٔ» ما را کامل می‌کند.
 *
 *  نکتهٔ راز: برخلاف syncAuthKey در sync.ts، این‌جا هیچ fallback مشتق‌شده
 *  وجود ندارد — میزکار فقط مقدار خام env DK_SYNC_SECRET را می‌شناسد؛ کلید
 *  دیگری امضایش را نمی‌گذراند.
 */

export const TALLER_FROM = 'daftar-kelas'
/** نباید هرگز 'taller_espanol_studio' باشد — گارد اکوی خودِ میزکار همان را می‌اندازد */
export const TALLER_FROM_ID = 'daftar_kelas_web'
export const TALLER_PUSH_PATH = '/api/sync/push'
/** گیرندهٔ میزکار خودش به ۲۰۰ شاگرد محدود می‌کند — ما هم همان‌قدر می‌فرستیم */
export const TALLER_MAX_STUDENTS = 200
/** هم‌قرارداد با timeout خروجی خود میزکار (۱۲ ثانیه) */
export const TALLER_TIMEOUT_MS = 12_000
/** سقف بدنهٔ گیرندهٔ میزکار: express.raw 8mb */
export const TALLER_MAX_BODY_BYTES = 8 * 1024 * 1024
/** آدرس همتای میزکار — همان Webhook URL پنل میزکار؛ با env DK_TALLER_BASE_URL یا تنظیم «tallerSync» قابل تغییر */
export const TALLER_DEFAULT_BASE_URL =
  'https://ais-dev-aa443vay7d4v2v7knyb6l7-645048904593.europe-west2.run.app'
/** بیکن فرستنده — هر ۶۰ ثانیه؛ فقط وقتی اثرانگشتِ اسنپ‌شات عوض شده می‌فرستد */
export const TALLER_SYNC_INTERVAL_MS = 60_000
/** بعد از یک ارسال ناکام، ۵ دقیقه وقفه تا میزکارِ خواب زیر فشار نرود */
export const TALLER_FAIL_BACKOFF_MS = 5 * 60_000

// ————————— نگاشت سطح —————————

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const CEFR_ACCEPTED = ['A1', 'A2', 'B1', 'B2', 'C1'] as const

/**
 * سطح CEFR مجازِ میزکار فقط A1..C1 است؛ سطح‌های ناموجود به نزدیک‌ترین سطح
 * مجاز می‌شکنند (C2→C1) و بقیه A1 — همان رفتاری که خودِ میزکار با fallback
 * دارد، ولی ما تمیز می‌فرستیم تا سمت او کار حدس‌زدن نکند.
 */
export function mapLevelToCefr(level: unknown): string {
  const s = String(level ?? '')
    .trim()
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .toUpperCase()
  if ((CEFR_ACCEPTED as readonly string[]).includes(s)) return s
  if (s === 'C2') return 'C1'
  return 'A1'
}

// ————————— اثرانگشت — آینهٔ computeFingerprint میزکار —————————

/** sha256(JSON(payload بدون fp)) — ۱۶ نویسهٔ اول hex؛ دقیقاً همان فرمول میزکار */
export function tallerFingerprint(payloadWithoutFp: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(payloadWithoutFp)).digest('hex').slice(0, 16)
}

// ————————— نگاشت شاگرد —————————

export interface TallerStudentItem {
  id: string
  name: string
  level: string
  status: string
  goal: string
  xp: number
  archived: boolean
  email: string | null
  parentEmail: string | null
  notes: string
  createdAt: string
  updatedAt: string
}

const iso = (v: unknown): string => {
  if (v instanceof Date) return v.toISOString()
  if (typeof v === 'string' && v) return v
  return new Date().toISOString()
}

/** قیص‌ها همان قیص‌های گیرندهٔ میزکار است — تمیزتر از حدِ مجاز نمی‌فرستیم */
export function tallerStudentFromRow(row: Record<string, unknown>): TallerStudentItem {
  return {
    id: typeof row.id === 'string' ? row.id.slice(0, 128) : '',
    name: typeof row.name === 'string' ? row.name.trim().slice(0, 100) : '',
    level: mapLevelToCefr(row.level),
    status:
      typeof row.status === 'string' && row.status.trim()
        ? row.status.trim().slice(0, 40)
        : 'active',
    // صندوق ورودی میزکار هدفِ شاگرد را هم نشان می‌دهد — قیص همان گیرنده (۲۴۰)
    goal: typeof row.goal === 'string' ? row.goal.slice(0, 240) : '',
    xp: typeof row.xp === 'number' && Number.isFinite(row.xp) ? row.xp : 0,
    archived: row.archived === true,
    email: typeof row.email === 'string' && row.email ? row.email.slice(0, 200) : null,
    parentEmail:
      typeof row.parentEmail === 'string' && row.parentEmail
        ? row.parentEmail.slice(0, 200)
        : null,
    notes: typeof row.notes === 'string' ? row.notes.slice(0, 2000) : '',
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

// ————————— ساخت اسنپ‌شات v15 —————————

export interface TallerPayload {
  v: number
  from: string
  fromId: string
  fp: string
  students: TallerStudentItem[]
  /** میزکار فعلاً فقط students/from/fp را مصرف می‌کند؛ بقیهٔ کلیدها برای
   *  هم‌شکلی با قالب v15 خودمان هستند (مثل پیلود خروجی خود میزکار) */
  tasks: unknown[]
  grades: unknown[]
  sessions: unknown[]
  handouts: unknown[]
  tombs: unknown[]
}

/** خالص و بی-I/O — ردیف‌های archived/بی‌نام/بی‌شناسه همان‌جا می‌افتند */
export function buildTallerPayload(rows: Record<string, unknown>[]): TallerPayload {
  const students = rows
    .filter(
      (r) =>
        r.archived !== true &&
        typeof r.id === 'string' &&
        r.id.length > 0 &&
        typeof r.name === 'string' &&
        r.name.trim().length > 0,
    )
    .slice(0, TALLER_MAX_STUDENTS)
    .map(tallerStudentFromRow)
  const base: Omit<TallerPayload, 'fp'> = {
    v: 15,
    from: TALLER_FROM,
    fromId: TALLER_FROM_ID,
    students,
    tasks: [],
    grades: [],
    sessions: [],
    handouts: [],
    tombs: [],
  }
  const fp = tallerFingerprint(base as unknown as Record<string, unknown>)
  return { ...base, fp }
}

// ————————— آدرس همتا — گارد SSRF هم‌قرارداد با getValidatedDkBaseUrl میزکار —————————

export interface TallerUrlCheck {
  url: string | null
  reason?: string
}

export function validateTallerBaseUrl(raw: string): TallerUrlCheck {
  const trimmed = (raw || '').trim().replace(/\/+$/, '')
  if (!trimmed) return { url: null, reason: 'not-configured' }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { url: null, reason: 'invalid-url' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { url: null, reason: 'invalid-protocol' }
  }
  const host = parsed.hostname.toLowerCase()
  const isBlockedHost =
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  if (isBlockedHost) return { url: null, reason: 'blocked-host' }
  return { url: parsed.origin + parsed.pathname.replace(/\/+$/, '') }
}

/** ترتیب: env DK_TALLER_BASE_URL → تنظیم «tallerSync» → آدرس پیش‌فرض پنل میزکار */
export async function tallerBaseUrl(): Promise<string | null> {
  const env = (process.env.DK_TALLER_BASE_URL || '').trim()
  if (env) return validateTallerBaseUrl(env).url
  try {
    const cfg = await getSetting<{ url?: string | null }>('tallerSync')
    const url = String(cfg?.url ?? '').trim()
    if (url) return validateTallerBaseUrl(url).url
  } catch { /* دیتابیس در دسترس نیست — با پیش‌فرض ادامه */ }
  return validateTallerBaseUrl(TALLER_DEFAULT_BASE_URL).url
}

/** راز مشترک — فقط env خام؛ بدون fallback مشتق (توضیح بالای فایل) */
export function tallerSecret(): string | null {
  const s = (process.env.DK_SYNC_SECRET || '').trim()
  return s.length >= 8 ? s : null
}

// ————————— امضا — آینهٔ signSyncBody میزکار —————————

export interface TallerSignature {
  timestamp: string
  nonce: string
  signature: string
}

/** HMAC-SHA256 روی `${timestamp}.${nonce}.${rawBody}` — همان رشتهٔ دقیقی که
 *  verifyInboundSyncHeaders سمت میزکار می‌سنجد */
export function signTallerBody(secret: string, rawBody: string): TallerSignature {
  const timestamp = String(Date.now())
  const nonce = randomBytes(16).toString('hex')
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`)
    .digest('hex')
  return { timestamp, nonce, signature }
}

// ————————— وضعیت —————————

export const TALLER_STATUS_KEYS = {
  at: 'tallerLastPushAt',
  ok: 'tallerLastPushOk',
  http: 'tallerLastPushStatus',
  counts: 'tallerLastPushCounts',
  fp: 'tallerLastPushFp',
  error: 'tallerLastPushError',
} as const

export interface TallerStatusInfo {
  configured: boolean
  urlHost: string | null
  urlIssue: string | null
  secretConfigured: boolean
  lastPushAt: number | null
  lastPushOk: boolean | null
  lastPushStatus: string | null
  lastCounts: { students: number } | null
  lastFp: string | null
  lastError: string | null
}

export async function getTallerStatus(): Promise<TallerStatusInfo> {
  const envUrl = (process.env.DK_TALLER_BASE_URL || '').trim()
  let cfgUrl = ''
  try {
    const cfg = await getSetting<{ url?: string | null }>('tallerSync')
    cfgUrl = String(cfg?.url ?? '').trim()
  } catch { /* بدون تنظیم */ }
  const rawUrl = envUrl || cfgUrl || TALLER_DEFAULT_BASE_URL
  const check = validateTallerBaseUrl(rawUrl)
  let host: string | null = null
  if (check.url) {
    try {
      host = new URL(check.url).host
    } catch { host = null }
  }
  const [at, ok, http, counts, fp, error] = await Promise.all([
    getSetting<number>(TALLER_STATUS_KEYS.at),
    getSetting<boolean>(TALLER_STATUS_KEYS.ok),
    getSetting<string>(TALLER_STATUS_KEYS.http),
    getSetting<{ students: number }>(TALLER_STATUS_KEYS.counts),
    getSetting<string>(TALLER_STATUS_KEYS.fp),
    getSetting<string | null>(TALLER_STATUS_KEYS.error),
  ])
  return {
    configured: Boolean(check.url),
    urlHost: host,
    urlIssue: check.reason ?? null,
    secretConfigured: Boolean(tallerSecret()),
    lastPushAt: typeof at === 'number' ? at : null,
    lastPushOk: typeof ok === 'boolean' ? ok : null,
    lastPushStatus: typeof http === 'string' ? http : null,
    lastCounts: counts && typeof counts.students === 'number' ? { students: counts.students } : null,
    lastFp: typeof fp === 'string' ? fp : null,
    lastError: typeof error === 'string' ? error : null,
  }
}

// ————————— فرستنده —————————

const STUDENT_SELECT = {
  id: true,
  name: true,
  level: true,
  status: true,
  goal: true,
  xp: true,
  archived: true,
  email: true,
  parentEmail: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
} as const

export interface TallerPushOk {
  ok: true
  httpStatus: number
  counts: { students: number }
  fp: string
  received: { students: number | null }
  sentAt: string
}

export interface TallerPushFail {
  ok: false
  code: string
  errorFa: string
  httpStatus?: number
}

export type TallerPushResult = TallerPushOk | TallerPushFail

async function persistStatus(r: TallerPushResult): Promise<void> {
  try {
    await setSetting(TALLER_STATUS_KEYS.at, Date.now())
    await setSetting(TALLER_STATUS_KEYS.ok, r.ok)
    if (r.ok) {
      await setSetting(TALLER_STATUS_KEYS.http, String(r.httpStatus))
      await setSetting(TALLER_STATUS_KEYS.counts, r.counts)
      await setSetting(TALLER_STATUS_KEYS.fp, r.fp)
      await setSetting(TALLER_STATUS_KEYS.error, null)
    } else {
      await setSetting(TALLER_STATUS_KEYS.http, r.httpStatus ? String(r.httpStatus) : r.code)
      await setSetting(TALLER_STATUS_KEYS.error, r.errorFa.slice(0, 200))
    }
  } catch { /* ثبت وضعیت اختیاری است — خودِ push مستقل از این است */ }
}

/**
 * ارسال اسنپ‌شات امضادار شاگردان به صندوق ورودی میزکار.
 *  • baseUrl/secret/fetchImpl/rows برای تست تزریقی‌اند؛ در تولید همه از config می‌آید.
 *  • persist=false فقط در تست — وضعیت روی دیتابیس زنده نوشته نمی‌شود.
 */
export async function pushTaller(opts?: {
  baseUrl?: string
  secret?: string
  fetchImpl?: typeof fetch
  persist?: boolean
  rows?: Record<string, unknown>[]
}): Promise<TallerPushResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch
  const base = opts?.baseUrl ?? (await tallerBaseUrl())
  if (!base) {
    return {
      ok: false,
      code: 'not-configured',
      errorFa: 'آدرس میزکار معتبر نیست — DK_TALLER_BASE_URL یا تنظیم «tallerSync» را بررسی کن.',
    }
  }
  const secret = opts?.secret ?? tallerSecret()
  if (!secret) {
    return {
      ok: false,
      code: 'no-secret',
      errorFa:
        'راز مشترک تنظیم نشده — DK_SYNC_SECRET (حداقل ۸ نویسه، دقیقاً همان سمت میزکار) باید در متغیرهای محیطی باشد.',
    }
  }

  const rows = opts?.rows
    ? opts.rows
    : ((await db.student.findMany({
        where: { archived: false },
        orderBy: { updatedAt: 'desc' },
        take: TALLER_MAX_STUDENTS,
        select: STUDENT_SELECT,
      })) as unknown as Record<string, unknown>[])

  const payload = buildTallerPayload(rows)
  const rawBody = JSON.stringify(payload)
  if (Buffer.byteLength(rawBody, 'utf8') > TALLER_MAX_BODY_BYTES) {
    return {
      ok: false,
      code: 'payload-too-large',
      errorFa: `اسنپ‌شات از سقف ۸MB بدنهٔ میزکار بزرگ‌تر است (${Math.round(
        Buffer.byteLength(rawBody, 'utf8') / 1024,
      )}KB).`,
    }
  }

  // بدنه یک‌بار ساخته می‌شود و همان رشتهٔ امضاشده ارسال می‌شود — امضا روی
  // بایت‌های واقعی است نه بازسازی JSON (همان قانون بیکن داخلی، دور ۲۳)
  const { timestamp, nonce, signature } = signTallerBody(secret, rawBody)
  let res: Response
  try {
    res = await fetchImpl(`${base}${TALLER_PUSH_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-sync-timestamp': timestamp,
        'x-sync-nonce': nonce,
        'x-sync-signature': signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(TALLER_TIMEOUT_MS),
      cache: 'no-store',
    })
  } catch {
    const r: TallerPushFail = {
      ok: false,
      code: 'network-error',
      errorFa: 'اتصال به میزکار برقرار نشد — آدرس همتا را بررسی کن.',
    }
    if (opts?.persist !== false) await persistStatus(r)
    return r
  }

  let parsed: { ok?: boolean; received?: { students?: number }; error?: string } = {}
  try {
    parsed = (await res.json()) as typeof parsed
  } catch { /* پاسخ غیر JSON — با status تصمیم می‌گیریم */ }

  if (!res.ok) {
    const detail = typeof parsed.error === 'string' ? parsed.error : `HTTP ${res.status}`
    const r: TallerPushFail = {
      ok: false,
      code: 'http-error',
      httpStatus: res.status,
      errorFa:
        res.status === 401
          ? `میزکار امضا را رد کرد (${detail}) — DK_SYNC_SECRET دو طرف دقیقاً یکسان نیست.`
          : `ارسال به میزکار ناموفق بود (${detail}).`,
    }
    if (opts?.persist !== false) await persistStatus(r)
    return r
  }

  const r: TallerPushOk = {
    ok: true,
    httpStatus: res.status,
    counts: { students: payload.students.length },
    fp: payload.fp,
    received: { students: typeof parsed.received?.students === 'number' ? parsed.received.students : null },
    sentAt: new Date().toISOString(),
  }
  // نقطهٔ واحد: هم فرستندهٔ دستی هم بیکن این‌جا fp را «رفته» می‌کنند تا
  // بیکن بلافاصله دوباره همان اسنپ‌شات را نفرستد
  lastTallerFp = payload.fp
  tallerLoadedFp = true
  lastTallerFailAt = 0
  if (opts?.persist !== false) await persistStatus(r)
  return r
}

// ————————— بیکنِ فرستنده —————————

let tallerTimer: ReturnType<typeof setInterval> | null = null
const gTaller = globalThis as unknown as { __dkTallerSyncTimer?: ReturnType<typeof setInterval> | null }
let tallerBusy = false
let lastTallerFp: string | null = null
let tallerLoadedFp = false
let lastTallerFailAt = 0
let failWarned = false

/** هر تیک: اثرانگشت اسنپ‌شات شاگردان را می‌سنجد — فقط تغییر واقعی push می‌رود */
export async function tallerBeaconTick(): Promise<void> {
  if (tallerBusy) return
  tallerBusy = true
  try {
    if (!tallerLoadedFp) {
      // پس از restart حافظه خالی است — آخرین fp ثبت‌شده را می‌خوانیم تا
      // بوتِ تازه یک پوشِ بی‌دلیل نزند
      const saved = await getSetting<string | null>(TALLER_STATUS_KEYS.fp)
      lastTallerFp = typeof saved === 'string' ? saved : null
      tallerLoadedFp = true
    }
    const rows = (await db.student.findMany({
      where: { archived: false },
      orderBy: { updatedAt: 'desc' },
      take: TALLER_MAX_STUDENTS,
      select: STUDENT_SELECT,
    })) as unknown as Record<string, unknown>[]
    const payload = buildTallerPayload(rows)
    if (payload.fp === lastTallerFp) return // تغییری در شاگردان نیست
    if (Date.now() - lastTallerFailAt < TALLER_FAIL_BACKOFF_MS) return // وقفهٔ ناکامی
    const r = await pushTaller({ rows })
    if (!r.ok) {
      lastTallerFailAt = Date.now()
      if (!failWarned) {
        failWarned = true
        console.warn(
          `[taller-sync] push به میزکار ناکام شد (${r.code}) — ${Math.round(
            TALLER_FAIL_BACKOFF_MS / 60_000,
          )} دقیقه وقفه و بعد خودکار دوباره`,
        )
      }
    }
  } catch { /* تیک بعدی دوباره می‌کوشد */ } finally {
    tallerBusy = false
  }
}

/** از instrumentation — با گارد globalThis مثل بیکن داخلی (هات-ریلود Next) */
export function startTallerSyncBeacon(): void {
  if (tallerTimer || gTaller.__dkTallerSyncTimer) return
  tallerTimer = setInterval(() => {
    void tallerBeaconTick()
  }, TALLER_SYNC_INTERVAL_MS)
  gTaller.__dkTallerSyncTimer = tallerTimer
  console.log('[taller-sync] بیکن سینک دوطرفهٔ امضادار با میزکار اسپانیایی روشن شد — هر ۶۰ ثانیه')
}
