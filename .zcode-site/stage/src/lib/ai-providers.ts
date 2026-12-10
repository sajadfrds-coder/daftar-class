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
 *   ۴) OpenRouter    — مدل‌های :free با کلید           openrouter.ai/keys
 *   ۵) Cerebras      — رایگان با کلید (خیلی سریع)      cloud.cerebras.ai
 *   ۶) Mistral       — رایگان با کلید                  console.mistral.ai
 *   ۷) HuggingFace   — رایگان با توکن                  hf.co/settings/tokens
 *   ۸) Together      — مدل Turbo-Free با کلید         api.together.ai
 *
 *  همهٔ سرویس‌ها از API سازگار با OpenAI استفاده می‌کنند.
 *
 *  محافظت‌ها:
 *   • کلیدها در Setting ذخیره می‌شوند و هرگز خام به بیرون نمی‌روند (ماسک)
 *   • فیوز (circuit breaker): ۳ شکست پیاپی → ۳ دقیقه استراحت آن سرویس
 *   • تایم‌اوت جدا برای هر تلاش (AbortController)
 *   • سلامتِ همهٔ سرویس‌ها در حافظه → نمایش در پنل استاد
 *   • زمینهٔ کامل شاگرد (دیتاهای استاد) عیناً به پشتیبان‌ها هم می‌رسد
 */

// ————————— کلیدها —————————

export interface FallbackKeys {
  pollinations?: string
  groq?: string
  gemini?: string
  openrouter?: string
  cerebras?: string
  mistral?: string
  huggingface?: string
  together?: string
}

const KEY_FIELDS = ['pollinations', 'groq', 'gemini', 'openrouter', 'cerebras', 'mistral', 'huggingface', 'together'] as const
type KeyField = (typeof KEY_FIELDS)[number]

export async function getFallbackKeys(): Promise<FallbackKeys> {
  return ((await getSetting<FallbackKeys>('aiFallbackKeys')) || {}) as FallbackKeys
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
    if (v) (out as Record<string, string>)[f] = `•••${String(v).slice(-4)}`
  }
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
    if (!r.ok) throw new Error(`${r.status}: ${text.slice(0, 160)}`)
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`پاسخ غیر JSON: ${text.slice(0, 120)}`)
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
    note: 'بدون توکن: هر ۴۵ ثانیه یک پاسخ (اضطراری ولی همیشه فعال) — با توکن رایگان نامحدود می‌شود',
    chat: async (messages, key, opts) => {
      const base = {
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 60_000,
        extraHeaders: { 'x-referrer': 'daftar-kelas' },
        ...(key ? { key } : {}),
      }
      // محدودیت رایگان: «۱ پاسخ در ۴۵ ثانیه در هر IP» — اگر صف شلوغ بود، صبر می‌کنیم و دوباره (فقط یک بار)
      try {
        return await openaiChat('https://text.pollinations.ai/openai', { ...base, model: 'openai' })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        const retryAfter = /(?:[Rr]etry after|تایم‌اوت)\s*([0-9]{1,3})s/.exec(msg)
        const secs = retryAfter ? Number(retryAfter[1]) : null
        if (secs != null && secs > 0 && secs <= 55) {
          await sleep((secs + 2) * 1000)
          return await openaiChat('https://text.pollinations.ai/openai', { ...base, model: 'openai' })
        }
        if (!/40[02]|429/.test(msg)) {
          return await openaiChat('https://text.pollinations.ai/openai', { ...base, model: 'mistral' })
        }
        throw e
      }
    },
    vision: async (prompt, imageBase64, key) =>
      openaiChat('https://text.pollinations.ai/openai', {
        model: 'openai',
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
    note: 'Google — سهمیهٔ رایانهٔ سخاوتمندانه',
    chat: (messages, key, opts) =>
      openaiChat('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        key,
        model: 'gemini-2.0-flash',
        messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
        temperature: opts.temperature ?? 0.7,
        maxTokens: opts.maxTokens ?? 2000,
        timeoutMs: opts.timeoutMs ?? 45_000,
      }),
    vision: (prompt, imageBase64, key) =>
      openaiChat('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        key,
        model: 'gemini-2.0-flash',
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
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', { ...common, model: 'google/gemini-2.0-flash-exp:free' })
      }
    },
    vision: async (prompt, imageBase64, key) => {
      try {
        return await openaiChat('https://openrouter.ai/api/v1/chat/completions', {
          key,
          model: 'google/gemini-2.0-flash-exp:free',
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
          model: 'qwen/qwen2.5-vl-72b-instruct:free',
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

function availableProviders(keys: FallbackKeys): ProviderDef[] {
  return PROVIDERS.filter((p) => (p.keyless && !p.id.startsWith('_')) || Boolean(keys[p.keyField as KeyField]))
}

// ————————— فراخوانی زنجیره —————————

export interface FallbackResult {
  text: string
  provider: string
  durationMs: number
}

/**
 * گفتگو با زنجیرهٔ پشتیبان — به‌ترتیب: بدون‌کلیدها اول، بعد کلیددارها.
 * سرویسِ در «استراحتِ فیوز» رد می‌شود. اولین جوابِ موفق برمی‌گردد.
 */
export async function fallbackChat(messages: FallbackMessage[], opts: ChatCallOpts = {}): Promise<FallbackResult> {
  const keys = await getFallbackKeys()
  const errors: string[] = []
  for (const p of availableProviders(keys)) {
    if (breakerOpen(p.id)) {
      errors.push(`${p.label}: فیوز باز (${breakerSecondsLeft(p.id)}s)`)
      continue
    }
    const t0 = Date.now()
    try {
      const text = await p.chat(messages, (keys[p.keyField as KeyField] || ''), opts)
      const ms = Date.now() - t0
      recordOk(p.id, ms)
      return { text, provider: p.id, durationMs: ms }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      recordFail(p.id, msg)
      errors.push(`${p.label}: ${msg.slice(0, 90)}`)
    }
  }
  throw new Error(`هیچ سرویس پشتیبان جواب نداد — ${errors.join(' | ')}`)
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
    const t0 = Date.now()
    try {
      const text = await p.vision!(prompt, imageBase64, (keys[p.keyField as KeyField] || ''))
      const ms = Date.now() - t0
      recordOk(p.id, ms)
      return { text, provider: p.id, durationMs: ms }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      recordFail(p.id, msg)
      errors.push(`${p.label}: ${msg.slice(0, 90)}`)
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
}

export async function getProvidersHealth(): Promise<ProviderHealth[]> {
  const keys = await getFallbackKeys()
  return PROVIDERS.map((p) => {
    const key = keys[p.keyField as KeyField] || ''
    const h = healthMap.get(p.id) || { okCount: 0, failCount: 0, lastOkAt: null, lastError: null, lastLatencyMs: null }
    return {
      id: p.id,
      label: p.label,
      keyless: p.keyless,
      configured: p.keyless || Boolean(key),
      keyMask: key ? `•••${key.slice(-4)}` : '',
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
      const t0 = Date.now()
      try {
        const text = await p.chat(
          [
            { role: 'system', content: 'فقط با یک کلمه جواب بده.' },
            { role: 'user', content: 'سلام' },
          ],
          (keys[p.keyField as KeyField] || ''),
          { maxTokens: 10, timeoutMs: 30_000, temperature: 0 }
        )
        if (!text) throw new Error('پاسخ خالی')
        recordOk(p.id, Date.now() - t0)
      } catch (e) {
        recordFail(p.id, e instanceof Error ? e.message : String(e))
      }
    })
  )
  return getProvidersHealth()
}
