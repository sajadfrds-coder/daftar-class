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
      // محدودیت رایگان: نرخ محدود بدون توکن — مدل «openai» تنها مدل پایدارِ
      // بدون کلید است. روی ۴۰۲/۴۲۹ چند ثانیه صبر و همان مدل دوباره (حداکثر ۲ بار).
      for (let wait = 0; ; wait++) {
        try {
          return await openaiChat('https://text.pollinations.ai/openai', { ...base, model: 'openai' })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          const limited = /402|429|FREE_LIMIT|[Rr]etry after/i.test(msg)
          if (!limited || wait >= 2) throw e
          await sleep(6_000)
        }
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
    note: 'Google — سهمیهٔ رایگان سخاوتمندانه (در برخی مناطقِ IP محدود است)',
    chat: async (messages, key, opts) => {
      // نام مدل‌های Gemini مرتب عوض می‌شود — به‌ترتیب امتحان می‌شوند
      const models = ['gemini-flash-latest', 'gemini-2.0-flash', 'gemini-2.5-flash']
      let lastErr: unknown = null
      for (const model of models) {
        try {
          return await openaiChat('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
            key,
            model,
            messages: messages.map((m) => ({ role: m.role, content: m.content as OAIContent })),
            temperature: opts.temperature ?? 0.7,
            maxTokens: opts.maxTokens ?? 2000,
            timeoutMs: opts.timeoutMs ?? 45_000,
          })
        } catch (e) {
          lastErr = e
          const msg = e instanceof Error ? e.message : String(e)
          // خطای «منطقه پشتیبانی نمی‌شود» با عوض‌کردن مدل حل نمی‌شود
          if (/location is not supported/i.test(msg)) break
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('مدل Gemini در دسترس نیست')
    },
    vision: (prompt, imageBase64, key) =>
      openaiChat('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        key,
        model: 'gemini-flash-latest',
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
      try {
        return await openaiChat('https://models.github.ai/inference/chat/completions', { ...common, model: 'openai/gpt-4o-mini' })
      } catch {
        return await openaiChat('https://models.inference.ai.azure.com/chat/completions', { ...common, model: 'gpt-4o-mini' })
      }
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
  /** راهنمای فارسی برای رفع خطای کلید */
  hint?: string
}

/** ترجمهٔ خطای سرویس به راهنمای فارسی قابل‌عمل */
function providerHint(id: string, err: string | null): string {
  if (!err) return ''
  const e = err.toLowerCase()
  if (/403|forbidden/.test(e)) {
    if (id === 'groq') return 'کلید گروک رد شد (403) — کلید مرده است: در console.groq.com/keys یک کلید کاملاً تازه بساز و از اول تا آخر کپی کن.'
    return 'کلید رد شد (403) — کلید تازه بساز و دوباره وارد کن.'
  }
  if (/402|subscription|pre-paid|billing/.test(e)) {
    if (id === 'mistral') return 'کلید میسترال سالم است ولی پنل رایگانش روشن نیست (402) — در console.mistral.ai بخش Billing روشن کن.'
    if (id === 'huggingface') return 'کلید HF معتبر است ولی این سرویس الان اعتبار می‌خواهد (402) — در hf.co اشتراک PRO بگیر یا اعتبار بخر.'
    return 'حساب این سرویس پلن/اعتبار رایگان فعال ندارد (402) — از پنل سرویس فعالش کن.'
  }
  if (/location is not supported/.test(e)) return 'آی‌پی این سرور در منطقهٔ محدودِ این سرویس است — از سرور دیگری درست کار می‌کند.'
  if (/401|unauthorized|invalid api key/.test(e)) return 'کلید نامعتبر است (401) — مقدار درست را کامل کپی کن.'
  if (/timeout/.test(e)) return 'پاسخ دیر شد — سرویس شلوغ است؛ خودش دوباره امتحان می‌شود.'
  if (/404/.test(e)) return 'مدل/آدرس پیدا نشد — مدل جایگزین خودکار امتحان می‌شود.'
  if (id === 'pollinations' && /free_limit|429/.test(e)) return 'محدودیت نرخ بدون‌توکن — با توکن رایگان Pollinations نامحدود می‌شود.'
  return ''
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
      hint: providerHint(p.id, h.lastError),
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
