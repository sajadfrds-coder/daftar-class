import { getSetting, setSetting } from '@/lib/settings'

/**
 * ————————————————————————————————————————————————
 *  زنجیرهٔ پشتیبان هوش مصنوعی — نسخهٔ ۱ (دسامبر ۲۰۲۶)
 * ————————————————————————————————————————————————
 *  هدف: هوش مصنوعی هرگز قطع نشود — «هرچیزی API رایگان»
 *
 *  موتور اصلی (z-ai SDK) در ai.ts است؛ اگر موتور اصلی در دسترس
 *  نباشد یا شکست بخورد، این زنجیره به‌ترتیب امتحان می‌شود:
 *
 *   ۱) Pollinations  — رایگان و «بدون کلید» (پشتیبان پیش‌فرض همه‌جا)
 *   ۲) Groq          — رایگان با کلید (سریع‌ترین)     console.groq.com/keys
 *   ۳) Gemini        — رایگان با کلید                  aistudio.google.com/apikey
 *   ۴) GitHub Models — رایگان با توکن گیت‌هاب          github.com/settings/tokens
 *   ۵) NVIDIA NIM    — رایگان با کلید                  build.nvidia.com
 *   ۶) SambaNova     — رایگان با کلید                  cloud.sambanova.ai
 *   ۷) OpenRouter    — مدل‌های :free با کلید           openrouter.ai/keys
 *   ۸) Cerebras      — رایگان با کلید (خیلی سریع)      cloud.cerebras.ai
 *   ۹) Mistral       — رایگان با کلید                  console.mistral.ai
 *   ۱۰) HuggingFace  — رایگان با توکن                  hf.co/settings/tokens
 *   ۱۱) Together     — مدل Turbo-Free با کلید         api.together.ai
 *
 *  همهٔ سرویس‌ها از API سازگار با OpenAI استفاده می‌کنند.
 *
 *  محافظت‌ها:
 *   • کلیدها در Setting ذخیره می‌شوند و هرگز خام به بیرون نمی‌روند (ماسک)
 *   • فیوز (circuit breaker): ۳ شکست پیاپی → ۳ دقیقه استراحت آن سرویس
 *   • تایم‌اوت جدا برای هر تلاش (AbortController)
 *   • سلامتِ همهٔ سرویس‌ها در حافظه → نمایش در پنل استاد
 *   • زمینهٔ کامل شاگرد (دیتاهای استاد) عیناً به پشتیبان‌ها هم می‌رسد
 *
 * دور ۱۶ (دسامبر ۲۰۲۶) — جمینایِ ضد-منطقه:
 *   • فرمت کلید تازهٔ گوگل «AQ.Ab…» هم‌ارز AIza… شد — پاسخ زنده: کلید AQ معتبر
 *     است (کلید جعلی → 400 «API key not valid»؛ کلید سالم از HK → فقط خطای منطقه).
 *   • مدل‌های ۲.۰/۲.۵ برای کلیدهای تازه منسوخ‌اند (پاسخ زندهٔ گوگل:
 *     «use models/gemini-3.5-flash-lite») — فهرست نامزدها تازه شد.
 *   • سه مسیر خودکار برای Gemini: مستقیم → Vertex express (aiplatform،
 *     همان کلید؛ خطای منطقه‌ای روی آی‌پیِ سرور ندارد — فقط فعال‌سازی کنسول
 *     می‌خواهد) → رلهٔ OpenRouter.
 *   • خطای شبکهٔ خام (میزبانی از شبکهٔ فیلترشده مثل ایران: اتصال بدون کد HTTP
 *     می‌میرد یا تا تایم‌اوت هنگ می‌کند) هم مثل خطای منطقه به مسیرهای بعدی می‌رود.
 */

// ————————— کلیدها —————————

export interface FallbackKeys {
  pollinations?: string
  groq?: string
  gemini?: string
  github?: string
  nvidia?: string
  sambanova?: string
  openrouter?: string
  cerebras?: string
  mistral?: string
  huggingface?: string
  together?: string
}

const KEY_FIELDS = ['pollinations', 'groq', 'gemini', 'github', 'nvidia', 'sambanova', 'openrouter', 'cerebras', 'mistral', 'huggingface', 'together'] as const
export type KeyField = (typeof KEY_FIELDS)[number]

export async function getFallbackKeys(): Promise<FallbackKeys> {
  const keys = ((await getSetting<FallbackKeys>('aiFallbackKeys')) || {}) as FallbackKeys
  // فهرست کلیدها را برای redact کردن خطاها نگه می‌داریم — خود کلید هرگز لاگ نمی‌شود
  knownSecrets = Object.values(keys)
    .flatMap((v) => splitKeyPool(v))
    .filter((k) => k.length >= 8)
  return keys
}

/**
 * ذخیرهٔ کلیدها — دقیق و بدون حذف ناخواسته:
 *  • updates: فقط فیلدهای غیرخالی ذخیره/جایگزین می‌شوند
 *  • clear: فهرست فیلدهایی که باید حذف شوند
 */
export async function saveFallbackKeys(updates: Partial<Record<KeyField, string>>, clear: KeyField[] = []): Promise<FallbackKeys> {
  const cur = await getFallbackKeys()
  const next: FallbackKeys = { ...cur }
  for (const f of KEY_FIELDS) {
    const v = (updates[f] || '').trim()
    if (v) next[f] = v
  }
  for (const f of clear) delete next[f]
  await setSetting('aiFallbackKeys', next)
  return next
}

/** ماسک کلیدها برای نمایش در پنل — هرگز مقدار خام برگردانده نمی‌شود */
export function maskFallbackKeys(keys: FallbackKeys): Partial<Record<KeyField, string>> {
  const out: Partial<Record<KeyField, string>> = {}
  for (const f of KEY_FIELDS) {
    const v = keys[f]
    if (v) {
      const pool = splitKeyPool(v)
      // استخر چندکلیدی: ماسک آخرین کلید + شمار بقیه — خود کلید هرگز بیرون نمی‌رود
      const last = pool.length ? pool[pool.length - 1] : String(v)
      ;(out as Record<string, string>)[f] =
        pool.length > 1 ? `•••${last.slice(-4)} (+${pool.length - 1})` : `•••${String(v).slice(-4)}`
    }
  }
  return out
}

// ————————— استخر چندکلیدی (کلید-pool) + سردکردن کلیدِ سهمیه‌خورده —————————

/**
 * هر فیلد کلید می‌تواند «چند کلید» را جدا با کاما/سیمی‌کالن/خط‌نوده نگه دارد.
 * کلیدهای تکراری حذف و قطعه‌های کوتاه (کمتر از ۸ حرف) نادیده گرفته می‌شوند.
 */
export function splitKeyPool(raw?: string | null): string[] {
  if (!raw) return []
  return [...new Set(
    String(raw)
      .split(/[\s,;،؛]+/)
      .map((k) => k.trim())
      .filter((k) => k.length >= 8),
  )]
}

/** فرمت کلید صحیح Google AI Studio — دو نسل (دور ۱۶): قدیمی «AIza…» و تازه «AQ.Ab…».
 *  زنده تأیید شد: گوگل کلید AQ را معتبر می‌داند (کلید جعلی → 400 «API key not
 *  valid»؛ کلید سالم → فقط خطای منطقه). گارد قدیمیِ «فقط AIza» کلید سالم را
 *  اشتباه «توکن OAuth» علامت می‌زد و استاد را به تعویضِ کلیدِ درست فریب می‌داد. */
export function isValidGeminiKeyFormat(key?: string | null): boolean {
  const k = (key || '').trim()
  return /^AIza[0-9A-Za-z\-_]{10,}$/.test(k) || /^AQ\.[0-9A-Za-z\-_]{20,}$/.test(k)
}

const KEY_COOLDOWN_BASE_MS = 60_000
const KEY_COOLDOWN_MAX_MS = 15 * 60_000
/** حداکثر چند کلید از هر سرویس در یک فراخوان امتحان می‌شود (تلاش‌های محدود) */
const MAX_KEYS_PER_PROVIDER = 2

/** وضعیت هر کلید: شمار خطاهای سهمیه‌ای + تا کی سرد است — با «فیلد#ایندکس»، نه خود کلید */
const keyState = new Map<string, { fails: number; until: number }>()
/** نشانگر گردش round-robin هر فیلد */
const keyCursor = new Map<string, number>()

function keyCooldownLeft(field: string, idx: number): number {
  const s = keyState.get(`${field}#${idx}`)
  return s && s.until > Date.now() ? Math.ceil((s.until - Date.now()) / 1000) : 0
}

/** کلید سهمیه‌خورده (429 و مثل آن) سرد می‌شود: ۶۰ ثانیه، دومی ۱۲۰ث، … تا سقف ۱۵ دقیقه */
function markKeyCooldown(field: string, idx: number): void {
  const id = `${field}#${idx}`
  const s = keyState.get(id) || { fails: 0, until: 0 }
  s.fails = Math.min(s.fails + 1, 8)
  s.until = Math.min(Date.now() + KEY_COOLDOWN_BASE_MS * 2 ** (s.fails - 1), Date.now() + KEY_COOLDOWN_MAX_MS)
  keyState.set(id, s)
}

function clearKeyCooldown(field: string, idx: number): void {
  keyState.delete(`${field}#${idx}`)
}

/** خطای سهمیه/نرخ — کلید باید سرد شود و کلید بعدی امتحان شود */
function isQuotaError(msg: string): boolean {
  return /429|too many requests|rate[ -]?limit|quota|resource_exhausted|exceeded|free_limit|402|billing|pre-paid/i.test(msg)
}

/** ترتیب چرخشی کلیدهای یک فیلد — گردش round-robin (LRU-ish)، فراخوان بعدی از کلید بعدی */
function rotateKeyOrder(field: string, size: number): number[] {
  const start = ((keyCursor.get(field) ?? 0) % size + size) % size
  keyCursor.set(field, (start + 1) % size)
  return Array.from({ length: size }, (_, i) => (start + i) % size)
}

/** اولین کلید سرد‌نشدهٔ فیلد — بدون جابه‌جایی نشانگر (برای probe) */
function pickActiveKey(pool: string[], field: string): { key: string; idx: number } | null {
  if (pool.length === 0) return null
  const start = ((keyCursor.get(field) ?? 0) % pool.length + pool.length) % pool.length
  for (let i = 0; i < pool.length; i++) {
    const idx = (start + i) % pool.length
    if (keyCooldownLeft(field, idx) === 0) return { key: pool[idx], idx }
  }
  return { key: pool[start], idx: start } // همه سردند — همان اولی
}

// ————————— پاک‌سازی کلید/توکن از متن خطا —————————

/** فهرست کلیدهای جاریِ بارگذارده‌شده — فقط برای redact دقیق؛ هرگز لاگ نمی‌شود */
let knownSecrets: string[] = []

const SECRET_RES: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-_.~+/]+=*/g,
  /\bAIza[0-9A-Za-z\-_]{10,}\b/g,
  /\bAQ\.[0-9A-Za-z\-_]{16,}\b/g, // کلید تازهٔ گوگل (از ۲۰۲۵) — دور ۱۶
  /\b(?:sk|gsk|hf|ghp|gho|github_pat|nvapi|xai)-[A-Za-z0-9\-_]{16,}\b/g,
  /\beyJ[A-Za-z0-9\-_.]{20,}\b/g, // JWT
]

/**
 * متن خطا را از هر کلید/توکنی پاک می‌کند — قبل از لاگ، ذخیره در AIJob.error
 * یا فرستادن پیام به کاربر. کلیدهای واقعیِ ثبت‌شده هم (اگر ناخواسته وارد متن شده
 * باشند) با برچسب «کلید#n» جایگزین می‌شوند — خود کلید هرگز.
 */
export function redactMessage(msg: string): string {
  let out = String(msg)
  for (let i = 0; i < knownSecrets.length; i++) {
    if (knownSecrets[i].length >= 8) out = out.split(knownSecrets[i]).join(`«کلید#${i + 1}»`)
  }
  for (const re of SECRET_RES) out = out.replace(re, '«کلید-حذف‌شد»')
  return out
}

// ————————— ابزار مشترک: فراخوانی OpenAI-compatible —————————

export interface FallbackMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type OAIContent = string | Array<Record<string, unknown>>

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const r = await fetch(url, { ...init, signal: ac.signal })
    const text = await r.text()
    if (!r.ok) throw new Error(`${r.status}: ${redactMessage(text.slice(0, 160))}`)
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`پاسخ غیر JSON: ${redactMessage(text.slice(0, 120))}`)
    }
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw new Error(`timeout بعد از ${Math.round(timeoutMs / 1000)}s`)
    throw e
  } finally {
    clearTimeout(timer)
  }
}

interface OAIChatOpts {
  key?: string
  model: string
  messages: Array<{ role: string; content: OAIContent }>
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  extraHeaders?: Record<string, string>
  extraBody?: Record<string, unknown>
}

async function openaiChat(url: string, o: OAIChatOpts): Promise<string> {
  const body: Record<string, unknown> = {
    model: o.model,
    messages: o.messages,
    temperature: o.temperature ?? 0.7,
    max_tokens: o.maxTokens ?? 2000,
    ...(o.extraBody || {}),
  }
  const j = (await fetchJson(
    url,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
        ...(o.extraHeaders || {}),
      },
      body: JSON.stringify(body),
    },
    o.timeoutMs ?? 45_000
  )) as { choices?: { message?: { content?: string } }[] }
  const out = j?.choices?.[0]?.message?.content
  if (!out || !String(out).trim()) throw new Error('پاسخ خالی برگشت')
  return String(out).trim()
}

// ————————— فیوز (circuit breaker) و سلامت —————————

const BREAKER_FAILS = 3
const BREAKER_COOLDOWN_MS = 3 * 60_000

const breaker = new Map<string, { fails: number; openUntil: number }>()

interface HealthEntry {
  okCount: number
  failCount: number
  lastOkAt: number | null
  lastError: string | null
  lastLatencyMs: number | null
}
const healthMap = new Map<string, HealthEntry>()

function breakerOpen(id: string): boolean {
  const b = breaker.get(id)
  return Boolean(b && b.openUntil > Date.now())
}

function breakerSecondsLeft(id: string): number {
  const b = breaker.get(id)
  return b && b.openUntil > Date.now() ? Math.ceil((b.openUntil - Date.now()) / 1000) : 0
}

function recordOk(id: string, ms: number): void {
  breaker.set(id, { fails: 0, openUntil: 0 })
  const h = healthMap.get(id) || { okCount: 0, failCount: 0, lastOkAt: null, lastError: null, lastLatencyMs: null }
  h.okCount++
  h.lastOkAt = Date.now()
  h.lastLatencyMs = ms
  healthMap.set(id, h)
}

function recordFail(id: string, msg: string): void {
  const b = breaker.get(id) || { fails: 0, openUntil: 0 }
  b.fails++
  if (b.fails >= BREAKER_FAILS) {
    b.openUntil = Date.now() + BREAKER_COOLDOWN_MS
    b.fails = 0
  }
  breaker.set(id, b)
  const h = healthMap.get(id) || { okCount: 0, failCount: 0, lastOkAt: null, lastError: null, lastLatencyMs: null }
  h.failCount++
  h.lastError = msg.slice(0, 200)
  healthMap.set(id, h)
}

// ————————— تعریف سرویس‌ها —————————

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** خطای «منطقه پشتیبانی نمی‌شود» — گوگل آی‌پی سرور را می‌سنجد، نه مرورگر تو را */
function isRegionBlockedError(msg: string): boolean {
  return /location is not supported|FAILED_PRECONDITION|user location/i.test(msg)
}

/**
 * خطای «این API برای این کلید مسدود است» (دور ۱۷) — گوگل برای کلیدهای تازه
 * (AQ.Ab…) و آی‌پی‌های منطقه‌بسته به‌جای خطای منطقه، این پاسخ را می‌دهد:
 * «Requests to this API generativelanguage.googleapis.com method … are blocked»
 * (زندهٔ ۲۰۲۶-۱۲-۱۳ با کلید تازه از HK). معنایش همان است: مسیر مستقیم برای این
 * کلید/آی‌پی مرده — نه اینکه کلید نامعتبر است. باید مثل منطقه به مسیرهای
 * جایگزین (Vertex با همین کلید) برود، نه به سرویس بعدی.
 * نکتهٔ پیاده‌سازی: متن خطا در fetchJson تا ۱۶۰ نویسه بریده می‌شود — عبارتِ
 * «are blocked» در نسخهٔ بریده نمی‌گیرد؛ پس روی پیشوندِ «Requests to this API»
 * تطبیق می‌کنیم (برای سرویس Google این امضا فقط در همین حالت می‌آید).
 */
function isDirectBlockedError(msg: string): boolean {
  return /requests to this api/i.test(msg)
}

/**
 * خطای «API خاموش است» (دور ۱۸) — کلید تازه در پروژهٔ‌ای که Generative Language API
 * را روشن نکرده، در مسیر مستقیم ۴۰۳ «has not been used in project … before or
 * it is disabled» می‌دهد (زندهٔ ۲۰۲۶-۱۲-۱۳ با کلید AQ.Ab از HK). روشن‌کردنش از این
 * آی‌پی بی‌فایده است — بلافاصله خطای منطقه می‌آید — پس مثل منطقه و مسدودیِ
 * مستقیم باید بی‌درنگ به مسیرهای جایگزین (Vertex با همین کلید → رله) برود؛
 * قبلاً این خطا بی‌راه می‌ماند و زنجیره بدون Vertex مستقیم می‌مُرد.
 */
function isServiceDisabledError(msg: string): boolean {
  return /has not been used in project|is disabled/i.test(msg)
}

/**
 * خطای شبکهٔ خام (دور ۱۶) — امضای میزبانی از شبکهٔ فیلترشده (مثلاً ایران):
 * اتصال به گوگل بدون کد HTTP می‌میرد یا تا تایم‌اوت هنگ می‌کند (DPI اتصال را
 * قطع/سیاه‌چاله می‌کند). این خطا هم مثل «منطقهٔ محدود» فقط با مسیر جایگزین
 * حل می‌شود — با تلاش دوبارهٔ همان مسیر نه.
 */
function isNetworkError(msg: string): boolean {
  // دور ۱۸ (تکمیل): دو امضای bun هم اضافه شد — «Unable to connect. Is the computer
  // able to access the url?» (خطای اتصال خام bun) و «timed out» (صیغهٔ فاصله‌دار).
  // بدون اینها خطای شبکهٔ خام روی Gemini مستقیم به مسیر جایگزین (Vertex) نمی‌افتاد و
  // کلید «شبکه‌زده» بی‌راه می‌مُرد — همان چیزی که منطق دور ۱۶ برایش ساخته شده بود.
  return /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|unable to connect|network|socket hang|terminated|timeout|timed out/i.test(msg)
}

// ——— رلهٔ Gemini از مسیر OpenRouter (منطقهٔ مسدود) — فقط شناسه‌های واقعی OpenRouter ———
// دور ۱۸ — کاتالوگِ زندهٔ ۲۰۲۶-۱۲-۱۳: مدل‌های :free حذف شده‌اند و flash-1.5/2.0-exp/2.5
// دیگر وجود ندارند. زنده‌ها سری-۴اند؛ hydrogen ارزان‌ترین (۱.۵ دلار بر میلیون توکن).
const GEMINI_RELAY_MODELS = ['google/gemini-4-hydrogen', '~google/gemini-hydrogen-latest', 'google/gemini-4-neon']
/** حداکثر تلاش مستقیم/رله برای هر فراخوانی Gemini — سقف زمان هر فراخوانی < ۲ دقیقه */
const GEMINI_MAX_ATTEMPTS = 2
/** اولین مدل Gemini که جواب داد — فراخوانی بعدی از همین شروع می‌کند (روی خطا باطل می‌شود) */
let geminiWorkingModel: string | null = null

/**
 * نامزدهای مدل Gemini (دور ۱۸) — به‌ترتیب تازگی؛ ۳.۵ تأییدِ زندهٔ گوگل (دور ۱۶:
 * «use models/gemini-3.5-flash-lite»)، بعد سری-۴ِ کاتالوگِ امروزِ OpenRouter
 * (2026-12-13: gemini-4-hydrogen / gemini-4-neon). ۲.۵ و alias قدیمی حذف شدند.
 */
export const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-3.5-pro',
]

/**
 * لایهٔ دوم Gemini (دور ۱۶) — سرویسِ خواهرِ AI Studio روی aiplatform.googleapis.com
 * («Vertex AI in express mode»): همان کلیدِ AI Studio، بدون پروژه/سرویس‌اَکانت.
 * چرا: محدودیت منطقه‌ایِ generativelanguage روی آی‌پیِ سرور است (الان HK مسدود
 * است؛ میزبانی از ایران هم همین‌طور) اما aiplatform از همان آی‌پی فقط خطای
 * «روشن‌کردن Vertex AI API» می‌دهد، نه خطای منطقه (امروزِ زنده: 403 «Agent
 * Platform API has not been used in project … before or it is disabled»).
 */
async function vertexExpressPost(body: Record<string, unknown>, key: string, timeoutMs: number): Promise<string> {
  let lastErr: unknown = null
  for (const model of GEMINI_MODEL_CANDIDATES.slice(0, GEMINI_MAX_ATTEMPTS)) {
    try {
      const j = (await fetchJson(`https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
      }, timeoutMs)) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim()
      if (!text) throw new Error('پاسخ خالی برگشت')
      return text
    } catch (e) {
      lastErr = e
      const msg = e instanceof Error ? e.message : String(e)
      // API خاموش است — با عوض‌کردن مدل حل نمی‌شود؛ پیام راهنمای فارسی برای استاد
      if (/has not been used in project|is disabled/i.test(msg)) {
        throw new Error('مسیر دوم Vertex با همین کلید آماده است — فقط «Vertex AI API» در پروژهٔ همین کلید هنوز در کنسول گوگل روشن نشده (console.cloud.google.com → APIs & Services → Enable «Vertex AI API»). یک‌بار روشنش کنی، Gemini از این سرور هم با همین کلید جواب می‌دهد.')
      }
      if (isRegionBlockedError(msg)) break // این مسیر هم منطقه‌بسته بود — بی‌فایده
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('مسیر Vertex پاسخ نداد')
}

/** گفتگو روی Vertex express — نگاشت نقش‌ها + ادغام پیاپی + system_instruction */
async function vertexExpressChat(messages: Array<{ role: string; content: OAIContent }>, key: string, opts: ChatCallOpts): Promise<string> {
  const sys: string[] = []
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text?: string }> }> = []
  for (const m of messages) {
    const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
    if (m.role === 'system') { sys.push(text); continue }
    const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user'
    const last = contents[contents.length - 1]
    if (last && last.role === role) last.parts.push({ text })
    else contents.push({ role, parts: [{ text }] })
  }
  return vertexExpressPost({
    contents,
    ...(sys.length ? { system_instruction: { parts: [{ text: sys.join('\n\n') }] } } : {}),
    generationConfig: { temperature: opts.temperature ?? 0.7, maxOutputTokens: opts.maxTokens ?? 2000 },
  }, key, opts.timeoutMs ?? 50_000)
}

/** بینایی روی Vertex express — تصویر inline_data */
async function vertexExpressVision(prompt: string, imageBase64: string, key: string): Promise<string> {
  return vertexExpressPost({
    contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: imageBase64 } }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 1500 },
  }, key, 60_000)
}

interface ProviderDef {
  id: string
  label: string
  keyless: boolean
  keyField?: KeyField
  docsUrl: string
  docsLabel?: string
  note: string
  chat: (messages: FallbackMessage[], key: string, opts: ChatCallOpts) => Promise<string>
  vision?: (prompt: string, imageBase64: string, key: string) => Promise<string>
}

export interface ChatCallOpts {
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
}

const PROVIDERS: ProviderDef[] = [
  {
    id: 'pollinations',
    label: 'Pollinations',
    keyless: true,
    keyField: 'pollinations',
    docsUrl: 'https://auth.pollinations.ai',
    docsLabel: 'دریافت توکن رایگان (نامحدود)',
    note: 'بدون توکن: ۱۰۰ پاسخ در روز برای هر IP (ریست نیم‌شب UTC) — با توکن رایگان نامحدود می‌شود',
    chat: async (messages, key, opts) => {
      const base = {
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 60_000,
        extraHeaders: { 'x-referrer': 'daftar-kelas' },
        ...(key ? { key } : {}),
      }
      // محدودیت رایگان: ۱۰۰ پاسخ در روز برای هر IP (بدون توکن) — دور ۱۸:
      // کاتالوگِ زندهٔ ۲۰۲۶-۱۲-۱۳ فقط «openai-fast» دارد؛ «openai» aliasِ قدیمی
      // است. اول زنده، بعد قدیمی. روی ۴۰۲/۴۲۹ (سهمیه) چند ثانیه صبر و همان مدل
      // دوباره (حداکثر ۲ بار)؛ ۴۰۴ یعنی مدل رفته — مدل بعدی.
      const pollinationsModels = ['openai-fast', 'openai']
      for (const model of pollinationsModels) {
        for (let wait = 0; ; wait++) {
          try {
            return await openaiChat('https://text.pollinations.ai/openai', { ...base, model })
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            const limited = /402|429|FREE_LIMIT|[Rr]etry after/i.test(msg)
            // دور ۱۸ (تکمیل): سهمقهٔ روزانهٔ IP («100 replies a day … resets at 00:00 UTC»)
            // با خواب ۶ث و تلاش مجدد حل نمی‌شود — تا ۱۶ ساعت دیگر! قبلاً زنجیره تا ۳۶
            // ثانیه روی همان سهمقهٔ مرده می‌خوابید (۲ مدل × ۳ تلاش × ۶ث). حالا فوری رد می‌شود.
            const dailyCap = /free limit reached|replies a day|resets at/i.test(msg)
            const modelGone = /404|not found/i.test(msg)
            if (dailyCap) throw e
            if (modelGone && !limited) break // مدل بعدی
            if (!limited || wait >= 2) throw e
            await sleep(6_000)
          }
        }
      }
      throw new Error('مدل پشتیبان Pollinations پاسخ نداد')
    },
    vision: async (prompt, imageBase64, key) =>
      openaiChat('https://text.pollinations.ai/openai', {
        model: 'openai-fast',
        ...(key ? { key } : {}),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
            ],
          },
        ],
        timeoutMs: 75_000,
        extraHeaders: { 'x-referrer': 'daftar-kelas' },
      }),
  },
  {
    id: 'groq',
    label: 'Groq',
    keyless: false,
    keyField: 'groq',
    docsUrl: 'https://console.groq.com/keys',
    note: 'سریع‌ترین پشتیبان — Llama 3.3 70B — سهمیهٔ رایگان روزانه',
    chat: (messages, key, opts) =>
      openaiChat('https://api.groq.com/openai/v1/chat/completions', {
        key,
        model: 'llama-3.3-70b-versatile',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 45_000,
      }),
  },
  {
    id: 'gemini',
    label: 'Gemini',
    keyless: false,
    keyField: 'gemini',
    docsUrl: 'https://aistudio.google.com/apikey',
    note: 'Google — سهمیهٔ رایگان سخاوتمندانه؛ سه مسیر خودکار: مستقیم → Vertex (همین کلید) → رلهٔ OpenRouter (مدل زندهٔ gemini-4-hydrogen) — حتی اگر آی‌پیِ سرور (یا میزبانی از ایران) مسدود باشد',
    chat: async (messages, key, opts) => {
      const mapped = messages.map((m) => ({ role: m.role, content: m.content as OAIContent }))
      // نام مدل‌های Gemini مرتب عوض می‌شود — از تازه‌ها به قدیمی‌ها امتحان می‌شوند
      // (دور ۱۶: ۲.۰/۲.۵ برای کلیدهای تازه منسوخ — ۳.۵ اول فهرست)
      const staticModels = GEMINI_MODEL_CANDIDATES
      // سقف تلاش مستقیم: مدلِ سالمِ کش‌شده اول، بعد اولین مدل‌های فهرست — حداکثر GEMINI_MAX_ATTEMPTS تلاش
      const candidates = [...new Set([...(geminiWorkingModel ? [geminiWorkingModel] : []), ...staticModels])].slice(0, GEMINI_MAX_ATTEMPTS)
      let regionBlocked = false
      let lastErr: unknown = null
      for (const model of candidates) {
        try {
          const out = await openaiChat('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
            key,
            model,
            messages: mapped,
            temperature: opts.temperature ?? 0.7,
            maxTokens: opts.maxTokens ?? 2000,
            timeoutMs: opts.timeoutMs ?? 45_000,
          })
          geminiWorkingModel = model // مدل سالم کش می‌شود
          return out
        } catch (e) {
          lastErr = e
          if (geminiWorkingModel === model) geminiWorkingModel = null // کشِ خراب باطل می‌شود
          const msg = e instanceof Error ? e.message : String(e)
          // خطای منطقه (آی‌پیِ سرور) یا خطای شبکهٔ خام (میزبانی از شبکهٔ فیلترشده —
          // دور ۱۶) یا مسدودی مستقیمِ کلید تازه (دور ۱۷) یا خاموشیِ Generative
          // Language در پروژهٔ کلید تازه (دور ۱۸) — هیچ‌کدام با عوض‌کردن مدل حل
          // نمی‌شوند؛ مستقیم به مسیرهای جایگزین (Vertex با همین کلید → رله)
          if (isRegionBlockedError(msg) || isNetworkError(msg) || isDirectBlockedError(msg) || isServiceDisabledError(msg)) {
            regionBlocked = true
            break
          }
        }
      }
      // ——— مسیرهای جایگزین (دور ۱۶) — مستقیم منطقه/شبکه‌بسته شد؟ ———
      if (regionBlocked) {
        // لایهٔ ۲: Vertex express با همین کلید — بدون سرویس ثالث
        try {
          return await vertexExpressChat(mapped, key, opts)
        } catch (ve) {
          lastErr = ve // پیام راهنمای Vertex (فعال‌سازی کنسول) در سلامت دیده می‌شود
        }
        // لایهٔ ۳ (نسخهٔ ۲۵): رلهٔ OpenRouter — اگر کلید رایگانش ثبت شده باشد
        const orKey = ((await getFallbackKeys()).openrouter || '').trim()
        if (orKey) {
          // حداکثر ۲ تلاش رله — شناسه‌های واقعی OpenRouter
          for (const m of GEMINI_RELAY_MODELS.slice(0, GEMINI_MAX_ATTEMPTS)) {
            try {
              return await openaiChat('https://openrouter.ai/api/v1/chat/completions', {
                key: orKey,
                model: m,
                messages: mapped,
                temperature: opts.temperature ?? 0.7,
                maxTokens: opts.maxTokens ?? 2000,
                timeoutMs: opts.timeoutMs ?? 50_000,
                extraHeaders: { 'HTTP-Referer': 'https://daftar-kelas-md6f.zai-ai.site', 'X-Title': 'Daftar Kelas' },
              })
            } catch (e) {
              lastErr = e
            }
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('مدل Gemini در دسترس نیست')
    },
    vision: async (prompt, imageBase64, key) => {
      const orKey = ((await getFallbackKeys()).openrouter || '').trim()
      const msgs = [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
          ],
        },
      ]
      try {
        return await openaiChat('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
          key,
          model: GEMINI_MODEL_CANDIDATES[0],
          messages: msgs,
          timeoutMs: 60_000,
        })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        // بینایی هم مثل گفتگو (دور ۱۶/۱۷/۱۸): منطقه/شبکه/مسدودی مستقیم/خاموشیِ سرویس → اول Vertex با همین کلید، بعد رلهٔ OpenRouter
        if (!isRegionBlockedError(msg) && !isNetworkError(msg) && !isDirectBlockedError(msg) && !isServiceDisabledError(msg)) throw e
        try {
          return await vertexExpressVision(prompt, imageBase64, key)
        } catch { /* مسیر بعدی */ }
        if (!orKey) throw e
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', {
          key: orKey,
          model: GEMINI_RELAY_MODELS[0],
          messages: msgs,
          timeoutMs: 60_000,
          extraHeaders: { 'HTTP-Referer': 'https://daftar-kelas-md6f.zai-ai.site', 'X-Title': 'Daftar Kelas' },
        })
      }
    },
  },
  {
    id: 'github',
    label: 'GitHub Models',
    keyless: false,
    keyField: 'github',
    docsUrl: 'https://github.com/settings/tokens',
    docsLabel: 'ساخت توکن رایگان گیت‌هاب',
    note: 'با توکن گیت‌هاب رایگان — GPT-4o mini (سهمیهٔ روزانهٔ سخاوتمندانه)',
    chat: async (messages, key, opts) => {
      const common = {
        key,
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 45_000,
      }
      // دور ۱۸ (تکمیل): endpoint قدیمی models.inference.ai.azure.com توسط گیت‌هاب
      // بازنشسته شد و DNS آن NXDOMAIN است (زندهٔ ۲۰۲۶-۱۲-۱۳)؛ بدتر: fetch روی
      // NXDOMAIN در bun حتی با abort هم معلق می‌ماند (همان هنگِ دیده‌شده در پروب) —
      // پس هر لرزش گذرای DNS روی endpoint زنده، سقوط به چاهِ بی‌انتهای endpoint مرده بود.
      // حذفِ fallback مرده؛ به جایش فقط روی خطای «شبکه» (لرزش DNS گذرای سندباکس)
      // همان endpoint زنده با ۱.۵ث فاصله یک بار دیگر تلاش می‌شود — خطای کلید/سهمقه/مدل
      // تلاش مجدد نمی‌خواهد.
      let lastErr: unknown = null
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return await openaiChat('https://models.github.ai/inference/chat/completions', { ...common, model: 'openai/gpt-4o-mini' })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          lastErr = e
          if (!isNetworkError(msg) || attempt === 1) throw e
          await sleep(1_500)
        }
      }
      throw lastErr
    },
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    keyless: false,
    keyField: 'nvidia',
    docsUrl: 'https://build.nvidia.com',
    note: 'اعتبار رایگان هزارانه — Llama 3.3 70B',
    chat: (messages, key, opts) =>
      openaiChat('https://integrate.api.nvidia.com/v1/chat/completions', {
        key,
        model: 'meta/llama-3.3-70b-instruct',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 50_000,
      }),
  },
  {
    id: 'sambanova',
    label: 'SambaNova',
    keyless: false,
    keyField: 'sambanova',
    docsUrl: 'https://cloud.sambanova.ai',
    note: 'سریع و رایگان با کلید — Llama 3.3 70B',
    chat: (messages, key, opts) =>
      openaiChat('https://api.sambanova.ai/v1/chat/completions', {
        key,
        model: 'Meta-Llama-3.3-70B-Instruct',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 50_000,
      }),
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    keyless: false,
    keyField: 'openrouter',
    docsUrl: 'https://openrouter.ai/keys',
    note: 'ده‌ها مدل کاملاً رایگان (برچسب :free)',
    chat: async (messages, key, opts) => {
      const common = {
        key,
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 50_000,
        extraHeaders: { 'HTTP-Referer': 'https://daftar-kelas-md6f.zai-ai.site', 'X-Title': 'Daftar Kelas' },
      }
      try {
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', { ...common, model: 'meta-llama/llama-3.3-70b-instruct:free' })
      } catch {
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', { ...common, model: 'google/gemini-flash-1.5' })
      }
    },
    vision: async (prompt, imageBase64, key) => {
      try {
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', {
          key,
          model: 'google/gemini-flash-1.5',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
              ],
            },
          ],
          timeoutMs: 60_000,
          extraHeaders: { 'HTTP-Referer': 'https://daftar-kelas-md6f.zai-ai.site', 'X-Title': 'Daftar Kelas' },
        })
      } catch {
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', {
          key,
          model: 'google/gemini-2.5-flash',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
              ],
            },
          ],
          timeoutMs: 60_000,
          extraHeaders: { 'HTTP-Referer': 'https://daftar-kelas-md6f.zai-ai.site', 'X-Title': 'Daftar Kelas' },
        })
      }
    },
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    keyless: false,
    keyField: 'cerebras',
    docsUrl: 'https://cloud.cerebras.ai',
    note: 'خیلی سریع — ۱ میلیون توکن رایگان در روز',
    chat: (messages, key, opts) =>
      openaiChat('https://api.cerebras.ai/v1/chat/completions', {
        key,
        model: 'llama-3.3-70b',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 40_000,
      }),
  },
  {
    id: 'mistral',
    label: 'Mistral',
    keyless: false,
    keyField: 'mistral',
    docsUrl: 'https://console.mistral.ai',
    note: 'سهمیهٔ رایگان La Plateforme',
    chat: (messages, key, opts) =>
      openaiChat('https://api.mistral.ai/v1/chat/completions', {
        key,
        model: 'mistral-small-latest',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 45_000,
      }),
  },
  {
    id: 'huggingface',
    label: 'HuggingFace',
    keyless: false,
    keyField: 'huggingface',
    docsUrl: 'https://huggingface.co/settings/tokens',
    note: 'روتر مدل‌های متن‌باز — رایگان با توکن',
    chat: (messages, key, opts) =>
      openaiChat('https://router.huggingface.co/v1/chat/completions', {
        key,
        model: 'meta-llama/Llama-3.3-70B-Instruct',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 55_000,
      }),
  },
  {
    id: 'together',
    label: 'Together',
    keyless: false,
    keyField: 'together',
    docsUrl: 'https://api.together.ai',
    note: 'مدل‌های Turbo-Free',
    chat: (messages, key, opts) =>
      openaiChat('https://api.together.xyz/v1/chat/completions', {
        key,
        model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 55_000,
      }),
  },
]

function staticPriority(id: string): number {
  // ترتیب ایستا: سرویس‌های کلیددار اول، بدون‌کلید (Pollinations) آخر —
  // چون محدودیت نرخ دارد ولی «همیشه» هست: برای وقتی هیچ کلیدی جواب ندهد.
  const order = ['groq', 'gemini', 'github', 'nvidia', 'sambanova', 'cerebras', 'together', 'openrouter', 'mistral', 'huggingface', 'pollinations']
  const i = order.indexOf(id)
  return i === -1 ? 99 : i
}

function availableProviders(keys: FallbackKeys): ProviderDef[] {
  const list = PROVIDERS.filter((p) => p.keyless || Boolean(keys[p.keyField as KeyField]))
  // مرتب‌سازی پویا: سرویس‌هایی که در ۱۰ دقیقهٔ اخیر موفق بوده‌اند (به‌ترتیب سرعت)
  // اول از همه می‌آیند — بعد بقیه به‌ترتیب ایستا.
  return list.slice().sort((a, b) => {
    const ha = healthMap.get(a.id)
    const hb = healthMap.get(b.id)
    const aOk = ha && ha.lastOkAt && Date.now() - ha.lastOkAt < 10 * 60_000 ? 1 : 0
    const bOk = hb && hb.lastOkAt && Date.now() - hb.lastOkAt < 10 * 60_000 ? 1 : 0
    if (aOk !== bOk) return bOk - aOk
    if (aOk === 1 && aOk === bOk) return (ha!.lastLatencyMs ?? 9999) - (hb!.lastLatencyMs ?? 9999)
    return staticPriority(a.id) - staticPriority(b.id)
  })
}

// ————————— فراخوانی زنجیره —————————

export interface FallbackResult {
  text: string
  provider: string
  durationMs: number
}

/**
 * گفتگو با زنجیرهٔ پشتیبان — به‌ترتیب سلامت/سرعت؛ فیوزِ باز رد می‌شود.
 * استخر چندکلیدی: کلیدها گردش round-robin دارند؛ کلیدی که 429/سهمیه بخورد
 * با backoff (۶۰ث دوتایی تا ۱۵دقیقه) سرد و رد می‌شود و کلید بعدی امتحان
 * می‌شود — حداکثر MAX_KEYS_PER_PROVIDER کلید از هر سرویس (تلاش محدود).
 * در لاگ/خطا فقط «کلید#n» دیده می‌شود — هرگز خود کلید.
 */
export async function fallbackChat(messages: FallbackMessage[], opts: ChatCallOpts = {}): Promise<FallbackResult> {
  const keys = await getFallbackKeys()
  const errors: string[] = []
  for (const p of availableProviders(keys)) {
    if (breakerOpen(p.id)) {
      errors.push(`${p.label}: فیوز باز (${breakerSecondsLeft(p.id)}s)`)
      continue
    }
    const field = (p.keyField ?? p.id) as string
    // سرویسِ «بدون‌کلید» (Pollinations) ممکن است توکنِ اختیاری داشته باشد — استخرِ تک‌عضوی همان توکن است
    const pool = p.keyless ? [keys[p.keyField as KeyField] || ''] : splitKeyPool(keys[p.keyField as KeyField])
    if (!p.keyless && pool.length === 0) continue
    const order = rotateKeyOrder(field, Math.max(1, pool.length))
    let tried = 0
    for (const idx of order) {
      if (tried >= MAX_KEYS_PER_PROVIDER) break // تلاشِ محدود از هر سرویس
      if (keyCooldownLeft(field, idx) > 0) {
        errors.push(`${p.label}${p.keyless ? '' : ` (کلید#${idx + 1})`}: سرد — ${keyCooldownLeft(field, idx)}s`)
        continue // کلید سهمیه‌خورده رد می‌شود — حتی اگر تنها کلیدِ سرویس باشد
      }
      tried++
      const t0 = Date.now()
      try {
        const text = await p.chat(messages, pool[idx] || '', opts)
        const ms = Date.now() - t0
        recordOk(p.id, ms)
        if (pool.length > 1) clearKeyCooldown(field, idx)
        return { text, provider: p.id, durationMs: ms }
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e)
        const msg = redactMessage(raw)
        recordFail(p.id, msg)
        if (isQuotaError(raw)) {
          markKeyCooldown(field, idx) // سردکردن کلید — چه تنها باشد چه در استخر
          errors.push(`${p.label}${p.keyless ? '' : ` (کلید#${idx + 1})`}: سهمیه/نرخ — تا ${keyCooldownLeft(field, idx)}s سرد شد`)
        } else if (pool.length > 1) {
          errors.push(`${p.label}${p.keyless ? '' : ` (کلید#${idx + 1})`}: ${msg.slice(0, 90)}`)
        } else {
          errors.push(`${p.label}: ${msg.slice(0, 90)}`)
        }
      }
    }
  }
  throw new Error(`هیچ سرویس پشتیبان جواب نداد — ${errors.join(' | ')}`)
}

/** دور ۱۸ — قلابِ تست: گفتگوی مستقیم با ارائه‌دهندهٔ Gemini (برای اسکریپت تأیید) */
export async function geminiChatForTest(messages: FallbackMessage[], key: string, opts: ChatCallOpts = {}) {
  const p = PROVIDERS.find((x) => x.id === 'gemini')
  if (!p?.chat) throw new Error('ارائه‌دهندهٔ Gemini پیدا نشد')
  return p.chat(messages, key, opts)
}

/** دور ۱۸ (تکمیل) — قلابِ تست: گفتگوی مستقیم با هر ارائه‌دهنده بر اساس شناسه (کلید اختیاری) */
export async function providerChatForTest(id: string, messages: FallbackMessage[], key: string, opts: ChatCallOpts = {}) {
  const p = PROVIDERS.find((x) => x.id === id)
  if (!p?.chat) throw new Error(`ارائه‌دهندهٔ ${id} پیدا نشد`)
  return p.chat(messages, key, opts)
}

/**
 * بینایی پشتیبان برای وقتی موتور اصلی عکس را نخواند —
 * Pollinations (بدون کلید) → Gemini → OpenRouter (مدل‌های vision رایگان)
 */
export async function fallbackVision(imageBase64: string, prompt: string): Promise<FallbackResult> {
  const keys = await getFallbackKeys()
  const order = PROVIDERS.filter(
    (p) => p.vision && (p.id === 'pollinations' || (p.id === 'gemini' && keys.gemini) || (p.id === 'openrouter' && keys.openrouter))
  )
  const errors: string[] = []
  for (const p of order) {
    if (breakerOpen(p.id)) {
      errors.push(`${p.label}: فیوز باز`)
      continue
    }
    const field = (p.keyField ?? p.id) as string
    const pool = p.keyless ? [keys[p.keyField as KeyField] || ''] : splitKeyPool(keys[p.keyField as KeyField])
    if (!p.keyless && pool.length === 0) continue
    const order2 = rotateKeyOrder(field, Math.max(1, pool.length))
    let tried = 0
    for (const idx of order2) {
      if (tried >= MAX_KEYS_PER_PROVIDER) break
      if (keyCooldownLeft(field, idx) > 0) {
        errors.push(`${p.label}${p.keyless ? '' : ` (کلید#${idx + 1})`}: سرد — ${keyCooldownLeft(field, idx)}s`)
        continue
      }
      tried++
      const t0 = Date.now()
      try {
        const text = await p.vision!(prompt, imageBase64, pool[idx] || '')
        const ms = Date.now() - t0
        recordOk(p.id, ms)
        if (pool.length > 1) clearKeyCooldown(field, idx)
        return { text, provider: p.id, durationMs: ms }
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e)
        const msg = redactMessage(raw)
        recordFail(p.id, msg)
        if (isQuotaError(raw)) {
          markKeyCooldown(field, idx) // سردکردن کلید — حتی با استخر تک‌عضوی
          errors.push(`${p.label}${p.keyless ? '' : ` (کلید#${idx + 1})`}: سهمیه/نرخ — تا ${keyCooldownLeft(field, idx)}s سرد شد`)
        } else {
          errors.push(`${p.label}: ${msg.slice(0, 90)}`)
        }
      }
    }
  }
  throw new Error(`بیناییِ پشتیبان جواب نداد — ${errors.join(' | ')}`)
}

// ————————— سلامت و تست —————————

export interface ProviderHealth {
  id: string
  label: string
  keyless: boolean
  configured: boolean
  keyMask: string
  docsUrl: string
  note: string
  breakerOpen: boolean
  breakerSeconds: number
  okCount: number
  failCount: number
  lastOkAt: number | null
  lastError: string | null
  lastLatencyMs: number | null
  docsLabel?: string
  /** راهنمای فارسی برای رفع خطای کلید */
  hint?: string
  /** هشدار فرمت کلید (مثلاً کلید OAuth به‌جای کلید API) */
  keyWarning?: string
  /** استخر چندکلیدی: چند کلید ثبت شده — بدون افشای خود کلیدها */
  keyCount?: number
  /** کلیدهای در حالت «سرد» (سهمیه/نرخ) — با شمارهٔ ماسک‌شده */
  cooledKeys?: number[]
}

/** ترجمهٔ خطای سرویس به راهنمای فارسی قابل‌عمل */
export function providerHint(id: string, err: string | null, key = ''): string {
  // ——— کلید-گارد Gemini (دور ۱۶): دو نسل فرمت — قدیمی «AIza…» و تازه «AQ.Ab…» ———
  // فقط چند حرف اولِ برای استادِ خودِ کلید نشان داده می‌شود — هرگز کل کامل.
  // (زنده تأیید شد: گوگل کلید AQ را معتبر می‌داند؛ گاردِ «فقط AIza» کلید سالم را
  // اشتباه «توکن OAuth» علامت می‌زد و استاد را بی‌جهت وادار به تعویض کلید می‌کرد)
  if (id === 'gemini' && key && !isValidGeminiKeyFormat(key)) {
    const head = key.slice(0, 4)
    return `این مقدار با «${head}…» شروع می‌شود — کلید API گوگل دو شكل دارد: قدیمی «AIza…» و تازه «AQ.Ab…». اگر با هیچ‌كدام شروع نمی‌شود، توکن ثبت‌شده احتمالاً توکن OAuth/Cloud است نه كلید AI Studio — از aistudio.google.com/apikey دکمهٔ «Create API key» را بزن و کلید را كامل کپی کن.`
  }
  if (!err) return ''
  const e = err.toLowerCase()
  if (id === 'gemini' && /has not been used in project|is disabled|مسیر دوم vertex/.test(e)) {
    return 'کلید سالم است و مسیر دوم (Vertex) با همین کلید در دسترس — فقط «Vertex AI API» را در کنسول گوگلِ پروژهٔ همین کلید روشن کن (console.cloud.google.com → APIs & Services → Enable). بعد از آن Gemini از این سرور هم جواب می‌دهد.'
  }
  // دور ۱۷ — سه مرحلهٔ مسیر دوم جدا شد: خاموش → روشن ولی بدون صورت‌حساب → آماده.
  // قبلاً خطای صورت‌حساب به‌جای راهنما، فقط «کلید رد شد» می‌گرفت.
  if (id === 'gemini' && /billing to be enabled|requires billing/i.test(e)) {
    return 'کلید سالم است و «Vertex AI API» هم فعال شد — فقط یک قدم مانده: صورت‌حساب (billing) پروژهٔ همین کلید را روشن کن (console.cloud.google.com → Billing). اعتبارِ ۳۰۰ دلاریِ رایگان هم همین کار را می‌کند. تا آن موقع زنجیرهٔ پشتیبان پاسخ‌گوست.'
  }
  if (id === 'gemini' && /location is not supported|failed_precondition/.test(e)) {
    const goodKey = isValidGeminiKeyFormat(key) // با کلید سالم هنوز منطقه مسدود است
    return goodKey
      ? 'کلید سالم است ولی آی‌پی این سرور در منطقهٔ محدودِ AI Studio است. دو راه خودکار: (۱) در کنسول گوگلِ پروژهٔ همین کلید «Vertex AI API» را روشن کن — همان کلید از مسیر دوم (Vertex) جواب می‌دهد؛ (۲) کلید رایگان OpenRouter را در همین پنل ثبت کن تا رلهٔ خودکار فعال شود. تا آن موقع زنجیرهٔ پشتیبان (Groq/GitHub/…) پاسخ‌گوست و AI قطع نمی‌شود.'
      : ''
  }
  // دور ۱۷ — «درخواست به این API مسدود است»: کلید سالم است ولی گوگل مسیر مستقیم
  // generativelanguage را برای این کلید/آی‌پی بسته (پاسخ زندهٔ کلیدهای تازه از HK).
  // این هم مثل منطقه به‌طور خودکار به Vertex با همین کلید می‌رود.
  if (id === 'gemini' && /requests to this api/i.test(e)) {
    return 'کلید سالم است ولی مسیر مستقیم AI Studio برای این کلید/آی‌پی بسته است — همان مسیر دوم (Vertex) با همین کلید به‌طور خودکار امتحان می‌شود؛ اگر خطای صورت‌حساب داد فقط Billing پروژه را در کنسول روشن کن.'
  }
  if (/403|forbidden/.test(e)) {
    if (id === 'groq') return 'کلید گروک رد شد (403) — کلید مرده است: در console.groq.com/keys یک کلید کاملاً تازه بساز و از اول تا آخر کپی کن.'
    return 'کلید رد شد (403) — کلید تازه بساز و دوباره وارد کن.'
  }
  if (/402|subscription|pre-paid|billing/.test(e)) {
    if (id === 'mistral') return 'کلید میسترال سالم است ولی پنل رایگانش روشن نیست (402) — در console.mistral.ai بخش Billing روشن کن.'
    if (id === 'huggingface') return 'کلید HF معتبر است ولی این سرویس الان اعتبار می‌خواهد (402) — در hf.co اشتراک PRO بگیر یا اعتبار بخر.'
    return 'حساب این سرویس پلن/اعتبار رایگان فعال ندارد (402) — از پنل سرویس فعالش کن.'
  }
  if (/location is not supported/.test(e)) return 'آی‌پی این سرور در منطقهٔ محدودِ این سرویس است — برای Gemini: روشن‌کردن «Vertex AI API» در کنسول (همان کلید) یا کلید OpenRouter، مسیر جایگزین خودکار را فعال می‌کند.'
  if (/401|unauthorized|invalid api key/.test(e)) return 'کلید نامعتبر است (401) — مقدار درست را کامل کپی کن.'
  if (/timeout/.test(e)) return 'پاسخ دیر شد — سرویس شلوغ است؛ خودش دوباره امتحان می‌شود.'
  if (/404/.test(e)) return 'مدل/آدرس پیدا نشد — مدل جایگزین خودکار امتحان می‌شود.'
  if (id === 'pollinations' && /free_limit|429/.test(e)) return 'محدودیت نرخ بدون‌توکن — با توکن رایگان Pollinations نامحدود می‌شود.'
  return ''
}

export async function getProvidersHealth(): Promise<ProviderHealth[]> {
  const keys = await getFallbackKeys()
  return PROVIDERS.map((p) => {
    const raw = keys[p.keyField as KeyField] || ''
    const pool = p.keyless ? [] : splitKeyPool(raw)
    const field = (p.keyField ?? p.id) as string
    const h = healthMap.get(p.id) || { okCount: 0, failCount: 0, lastOkAt: null, lastError: null, lastLatencyMs: null }
    // کلیدِ ناقص‌فرمت Gemini (اگر هیچ کلید سالمی در استخر نیست) — فقط برای استادِ خودِ کلید
    const badGemini = p.id === 'gemini' && pool.length > 0 && !pool.some((k) => isValidGeminiKeyFormat(k))
    // نمایش hint کلید-گارد فقط وقتی یک کلید ثبت است — در استخر چندتایی معنا ندارد
    const hintKey = pool.length === 1 ? pool[0] : badGemini ? (pool.find((k) => !isValidGeminiKeyFormat(k)) ?? '') : ''
    return {
      id: p.id,
      label: p.label,
      keyless: p.keyless,
      configured: p.keyless || pool.length > 0,
      keyMask: raw
        ? pool.length > 1
          ? `•••${(pool[pool.length - 1] ?? '').slice(-4)} (+${pool.length - 1})`
          : `•••${raw.slice(-4)}`
        : '',
      docsUrl: p.docsUrl,
      docsLabel: p.docsLabel || 'دریافت کلید رایگان',
      note: p.note,
      breakerOpen: breakerOpen(p.id),
      breakerSeconds: breakerSecondsLeft(p.id),
      okCount: h.okCount,
      failCount: h.failCount,
      lastOkAt: h.lastOkAt,
      lastError: h.lastError,
      lastLatencyMs: h.lastLatencyMs,
      hint: providerHint(p.id, h.lastError, hintKey),
      keyWarning: badGemini ? 'فرمت کلید نادرست — کلید API گوگل با AIza… یا AQ.… شروع می‌شود' : undefined,
      keyCount: pool.length || undefined,
      cooledKeys: pool.length > 1
        ? pool.map((_, i) => i).filter((i) => keyCooldownLeft(field, i) > 0)
        : undefined,
    }
  })
}

/**
 * تست دستی همهٔ سرویس‌های آماده — از پنل استاد.
 * هر سرویس یک پیام کوتاه می‌گیرد؛ نتیجه در سلامت ثبت می‌شود.
 */
export async function probeProviders(): Promise<ProviderHealth[]> {
  const keys = await getFallbackKeys()
  const probeable = availableProviders(keys)
  await Promise.all(
    probeable.map(async (p) => {
      if (breakerOpen(p.id)) return
      const field = (p.keyField ?? p.id) as string
      const pool = p.keyless ? [keys[p.keyField as KeyField] || ''] : splitKeyPool(keys[p.keyField as KeyField])
      if (!p.keyless && pool.length === 0) return
      // کلیدِ سرد نشده را امتحان می‌کنیم — نشانگر گردش جابه‌جا نمی‌شود
      const active = pickActiveKey(pool, field) ?? { key: '', idx: 0 }
      const t0 = Date.now()
      try {
        const text = await p.chat(
          [
            { role: 'system', content: 'فقط با یک کلمه جواب بده.' },
            { role: 'user', content: 'سلام' },
          ],
          active.key,
          { maxTokens: 10, timeoutMs: 30_000, temperature: 0 }
        )
        if (!text) throw new Error('پاسخ خالی')
        recordOk(p.id, Date.now() - t0)
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e)
        recordFail(p.id, redactMessage(raw))
        // در probe هم کلید سهمیه‌خورده سرد می‌شود تا فراخوان‌های واقعیاش را نگیرد — حتی کلید تنها
        if (!p.keyless && isQuotaError(raw)) markKeyCooldown(field, active.idx)
      }
    })
  )
  return getProvidersHealth()
}

// ————————— تشخیص مسیر خروج سرور (نسخهٔ ۲۵) —————————

export interface EgressInfo {
  at: number
  ipMasked: string
  country: string
  city: string
  /** Google AI Studio (generativelanguage) */
  googleAi: { reachable: boolean; regionBlocked: boolean; status: number | null }
  /** Google Drive/Fitness API — معمولاً بدون محدودیت منطقه */
  googleApis: { reachable: boolean; status: number | null }
  /** api.telegram.org */
  telegram: { reachable: boolean; status: number | null }
  /** میزبان‌های زنجیرهٔ رایگان پشتیبان (دور ۱۸) — groq/github/mistral/huggingface/openrouter/pollinations */
  aiChain: Record<string, { reachable: boolean; status: number | null }>
  /** مسیر دوم Gemini — Vertex express با همان کلید AI Studio (دور ۱۶)؛ فقط وضعیت، بدون هیچ رمز */
  vertexAI: { checked: boolean; status: number | null; usable: boolean; needsEnable: boolean; needsBilling: boolean }
  note: string
}

let egressCache: { at: number; data: EgressInfo } | null = null
const EGRESS_TTL_MS = 5 * 60_000

/**
 * سنجش مسیر خروج سرور: کشورِ آی‌پی، دسترسی Google AI / Google API / تلگرام.
 * پاسخ برای پنل و ربات است؛ هیچ کلیدی جایی نمی‌رود.
 */
export async function checkEgress(force = false): Promise<EgressInfo> {
  if (!force && egressCache && Date.now() - egressCache.at < EGRESS_TTL_MS) return egressCache.data

  const head = async (url: string, init?: RequestInit, timeoutMs = 9_000): Promise<{ ok: boolean; status: number | null; body: string }> => {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
      const body = await r.text().catch(() => '')
      return { ok: true, status: r.status, body: body.slice(0, 500) }
    } catch {
      return { ok: false, status: null, body: '' }
    }
  }

  // ——— آی‌پی و کشورِ خروجی ———
  let ipMasked = '—'
  let country = '—'
  let city = '—'
  try {
    const r = await head('https://ipinfo.io/json', undefined, 7_000)
    if (r.ok && r.status === 200) {
      const j = JSON.parse(r.body) as { ip?: string; country?: string; city?: string }
      if (j.ip) ipMasked = j.ip.split('.').slice(0, 2).join('.') + '.*.*'
      if (j.country) country = j.country
      if (j.city) city = j.city
    }
  } catch { /* بی‌اهمیت */ }

  // ——— Google AI Studio — بدون کلید؛ خطای منطقه را از بدنه می‌خوانیم ———
  const gai = await head('https://generativelanguage.googleapis.com/v1beta/models')
  let regionBlocked = /location is not supported/i.test(gai.body)
  // سنجش قطعی‌تر با کلید فیکِ فرمت‌درست: اگر خطای «کلید نامعتبر» بیاید یعنی endpoint زنده است؛
  // خطای منطقه با کلید واقعی ظاهر می‌شود. برای قطعیت، فهرست رسمی کشورهای پشتیبانی‌نشدهٔ Google AI
  // (آینهٔ aistudio.google.com/docs/available-regions) را هم چک می‌کنیم.
  const UNSUPPORTED_BY_GOOGLE_AI = new Set(['CN', 'HK', 'MO', 'IR', 'RU', 'KP', 'BY', 'CU', 'SY'])
  const countryBlocked = UNSUPPORTED_BY_GOOGLE_AI.has(country)
  if (countryBlocked) regionBlocked = true
  const googleAi = {
    reachable: gai.ok && !regionBlocked,
    regionBlocked,
    status: gai.status,
  }

  // ——— Google API عمومی (درایو) — ۴۰۱ یعنی قابل‌دسترس ———
  const gapis = await head('https://www.googleapis.com/drive/v3/about?fields=user')
  const googleApis = { reachable: gapis.ok && gapis.status !== null && gapis.status < 500, status: gapis.status }

  // ——— تلگرام ———
  const tg = await head('https://api.telegram.org')
  const telegram = { reachable: tg.ok && tg.status === 200, status: tg.status }

  // ——— زنجیرهٔ رایگان پشتیبان (دور ۱۸) — همه با هم و کوتاه؛ برای دیدِ واقعیِ
  // سرورِ ابری. هر کدِ زندهٔ زیر ۵۰۰ (401/403/404) یعنی میزبان در دسترس است. ———
  const CHAIN_HOSTS: Array<[string, string]> = [
    ['groq', 'https://api.groq.com/openai/v1/models'],
    ['github', 'https://models.github.ai/inference/models'],
    ['mistral', 'https://api.mistral.ai/v1/models'],
    ['huggingface', 'https://router.huggingface.co/v1/models'],
    ['openrouter', 'https://openrouter.ai/api/v1/models'],
    ['pollinations', 'https://text.pollinations.ai/models'],
  ]
  const chainEntries = await Promise.all(
    CHAIN_HOSTS.map(async ([name, url]) => {
      const r = await head(url, undefined, 6_000)
      // دور ۱۸ (تکمیل): «reachable» فقط با پاسخِ JSON صادق است — models.github.ai در
      // این زیرساخت به فلکتِ هستهٔ گیت‌هاب (api.github.com) می‌رود و هر مسیری را با
      // 200 text/plain «OK» جواب می‌دهد (catch-all)؛ بدون این چک، egress دروغِ «در
      // دسترس» می‌گفت و پنل به زنجیره‌ای «همیشه‌پاسخ» امید می‌باخت که از همین سرور مرده است.
      const t = r.body.trimStart()
      const bodyLooksJson = t.startsWith('{') || t.startsWith('[')
      return [name, { reachable: r.status !== null && r.status < 500 && (r.body === '' || bodyLooksJson), status: r.status }] as const
    })
  )
  const aiChain: Record<string, { reachable: boolean; status: number | null }> = Object.fromEntries(chainEntries)
  const chainBad = Object.entries(aiChain).filter(([, c]) => !c.reachable).map(([n]) => n)
  const chainTotal = CHAIN_HOSTS.length
  const chainNote =
    chainBad.length === 0
      ? `زنجیرهٔ رایگان پشتیبان (${chainTotal} میزبان — Groq/GitHub/Mistral/HF/OpenRouter/Pollinations) همه از این سرور در دسترس‌اند. دسترسیِ میزبان فقط یعنی شبکهٔ سالم — پاسخِ واقعی AI از کلیدِ فعال (اکنون: توکن GitHub) یا Pollinationsِ بدون‌توکن می‌آید.`
      : `زنجیرهٔ رایگان پشتیبان: ${chainTotal - chainBad.length}/${chainTotal} میزبان از این سرور در دسترس — بی‌پاسخ: ${chainBad.join('، ')}.`

  // ——— مسیر دوم (دور ۱۶): Vertex express با همان کلید ثبت‌شده — فقط کد وضعیت و دو بولین ———
  // دور ۱۷ — خطای «صورت‌حساب لازم است» از خطای «API خاموش» جدا شد: فعال‌سازیِ
  // کنسول (کارِ امروز کاربر) پشتِ خطای ۴۰۳ِ قبلی انجام شد و حالا گوگل فقط
  // صورت‌حساب پروژه را می‌خواهد (اعتبارِ ۳۰۰ دلاریِ رایگان هم فعالش می‌کند).
  const gemKey = ((await getFallbackKeys()).gemini || '').trim()
  let vertexAI = { checked: false, status: null as number | null, usable: false, needsEnable: false, needsBilling: false }
  if (gemKey) {
    const v = await head(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': gemKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 1 } }),
      },
      12_000
    )
    vertexAI = {
      checked: true,
      status: v.status,
      usable: v.status === 200,
      needsEnable: v.status === 403 && /has not been used in project|is disabled/i.test(v.body),
      needsBilling: v.status === 403 && /billing to be enabled/i.test(v.body),
    }
  }

  const note = regionBlocked
    ? vertexAI.usable
      ? `این سرور (${country}) در منطقهٔ محدودِ AI Studio است، اما مسیر دوم (Vertex) با همین کلید فعال است — Gemini جواب می‌دهد.`
      : vertexAI.needsBilling
        ? `مسیر دوم Vertex با همین کلید فعال شد و فقط یک قدم مانده: صورت‌حساب (billing) پروژهٔ همین کلید را روشن کن — console.cloud.google.com → Billing (اعتبارِ ۳۰۰ دلاریِ رایگان هم همین کار را می‌کند و مصرفِ Gemini از همان اعتبار کم می‌شود). راهِ موازی: کلید OpenRouter با هر اعتباری هم رلهٔ خودکار را با مدل ارزانِ زنده (gemini-4-hydrogen) روشن می‌کند. تا آن موقع زنجیرهٔ رایگان پاسخ‌گوست و AI قطع نمی‌شود.`
        : vertexAI.needsEnable
          ? `این سرور (${country}) در فهرست مناطق مجاز AI Studio نیست — Gemini مستقیم جواب نمی‌دهد، اما مسیر دوم Vertex همین حالا قابل فعال‌شدن است: در کنسول گوگلِ پروژهٔ همین کلید «Vertex AI API» را روشن کن (همان کلید، بدون سرویس ثالث). راه موازی: کلید رایگان OpenRouter — رلهٔ خودکار.`
          : `این سرور (${country}) در فهرست مناطق مجاز Google AI نیست — Gemini مستقیم جواب نمی‌دهد (کلید سالم هم فرقی نمی‌کند). راه‌حل: «Vertex AI API» را در کنسول پروژهٔ کلید روشن کن یا کلید رایگان OpenRouter را ثبت کن — مسیر جایگزین خودکار فعال می‌شود.`
    : googleAi.reachable
      ? 'Google AI از این سرور آزاد است — کلید AIza… یا AQ.… در پنل بگذار تا Gemini مستقیم کار کند.'
      : 'Google AI از این سرور در دسترس نیست.'

  const data: EgressInfo = { at: Date.now(), ipMasked, country, city, googleAi, googleApis, telegram, vertexAI, aiChain, note: `${note} ${chainNote}`.trim() }
  egressCache = { at: data.at, data }
  return data
}
