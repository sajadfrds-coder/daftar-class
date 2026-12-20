/**
 * ai/providers — لایهٔ فراخوانی مدل: تایم‌اوت، retry، بودجه، کش پاسخ،
 * modalities (text/vision/TTS/ASR) + استخراج JSON. دور ۳۴ (مرحلهٔ ۲۹ ممیزی).
 */

import { db } from '@/lib/db'
import { getSetting } from '@/lib/settings'
import { fallbackChat, fallbackVision } from '@/lib/ai-providers'
import { createHash } from 'crypto'
import { usageToday, checkBudget, estTokens } from './core'
import { redactMessage } from '@/lib/ai-providers'
import { tehranMidnight } from '../tz'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type ZAIClass = (typeof import('z-ai-web-dev-sdk'))['default']
export type ZAIClient = Awaited<ReturnType<ZAIClass['create']>>

let zaiPromise: Promise<ZAIClient | null> | null = null

export async function getClient(): Promise<ZAIClient | null> {
  if (!zaiPromise) {
    zaiPromise = (async () => {
      try {
        const mod = await import('z-ai-web-dev-sdk')
        const ZAI = mod.default
        return await ZAI.create()
      } catch (e) {
        console.warn('[ai] SDK unavailable', e instanceof Error ? e.message : e)
        return null
      }
    })()
  }
  return zaiPromise
}

const CALL_TIMEOUT_MS = 90_000
const MAX_RETRIES = 2

function isTransient(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  // دور ۳۱ (مرحلهٔ ۲۵ ممیزی) — 401/کلید-نامعتبر دیگر transient نیست: کلیدِ
  // واقعاً باطل در هر retry همان جواب را می‌دهد و فقط تأخیر و هزینه می‌سازد.
  // «missing x-token» (هدرِ خورده‌شدهٔ گاه‌به‌گاه گلوگاه) transient می‌ماند.
  if (/\b401\b|unauthorized|invalid[_ ]?api[_ ]?key|incorrect api key/i.test(msg) && !/missing x-token/i.test(msg)) return false
  return /timeout|timed out|ECONN|fetch failed|network|502|503|504|429|rate|overload|missing x-token/i.test(msg)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * دور ۳۱ (مرحلهٔ ۲۵ ممیزی) — تایم‌اوت برای فراخوان‌های بدون مسیر retry:
 * vision/TTS/ASR قبلاً بدون هیچ سقف زمانی بودند؛ درخواستِ آویزان یعنی ردیفِ
 * AIJob که برای همیشه pending می‌ماند (هم برای شاگرد «هیچ اتفاقی نیفتاد»،
 * هم آمار صف را آلوده می‌کند). الگوی همان race-تایمرِ aiCompleteRaw.
 */
const WITH_TIMEOUT_DEFAULT_MS = 120_000

async function withTimeout<T>(p: Promise<T>, label: string, ms = WITH_TIMEOUT_DEFAULT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return (await Promise.race([
      p,
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error(`timeout: ${label}`)), ms)
      }),
    ])) as T
  } finally {
    if (timer) clearTimeout(timer)
  }
}

interface RawResult {
  text: string
  retries: number
  durationMs: number
  tokensIn: number
  tokensOut: number
  /** کدام سرویس جواب داد — zai، یکی از پشتیبان‌های رایگان یا cache */
  provider: string
}

// ————————— محدودکنندهٔ نرخِ هر کاربر + کش پاسخ (سخت‌افزاری‌سازی Failover) —————————

/** خطای ۴۲۹ مخصوص محدودیت نرخ — مسیرهای API آن را به پاسخ 429 ترجمه می‌کنند */
export class AIRateLimitError extends Error {
  status = 429
  constructor(message: string) {
    super(message)
    this.name = 'AIRateLimitError'
  }
}

const USER_RATE_WINDOW_MS = 60_000
/** حداکثر فراخوانی هر کاربر (استاد/شاگرد) در پنجره — سقفِ ضداسپم، نه سهمیهٔ اصلی */
const USER_RATE_MAX = 15
const userHits = new Map<string, number[]>()

/** پنجرهٔ لغزان درون‌حافظه‌ای — هر کاربر (استاد/شاگرد) جداگانه شمرده می‌شود */
function checkUserRate(user: string | null | undefined): void {
  const who = user || 'anon'
  const now = Date.now()
  const hits = (userHits.get(who) || []).filter((t) => now - t < USER_RATE_WINDOW_MS)
  if (hits.length >= USER_RATE_MAX) {
    userHits.set(who, hits)
    throw new AIRateLimitError('سرعت درخواست‌های هوش مصنوعی زیاد است — چند لحظه صبر کن و دوباره امتحان کن 🙏')
  }
  hits.push(now)
  userHits.set(who, hits)
  // هرس دوره‌ای — نقشهٔ درون‌حافظه‌ای نباید بی‌نهایت رشد کند
  if (userHits.size > 2000) {
    for (const [k, v] of userHits) {
      if (!v.some((t) => now - t < USER_RATE_WINDOW_MS)) userHits.delete(k)
    }
  }
}

const RESP_CACHE_TTL_MS = 45_000
const RESP_CACHE_MAX = 150
const respCache = new Map<string, { at: number; text: string }>()

/** کلید کش = هشِ (پیام‌ها + دما + سقف توکن + حالت فکر) — «model+prompt+temperature» */
function responseCacheKey(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; thinking?: boolean },
): string {
  return createHash('sha256')
    .update(`t=${opts.temperature ?? 0.7};m=${opts.maxTokens ?? 2000};th=${opts.thinking === true};`)
    .update(messages.map((m) => `${m.role}:${m.content}`).join('\u0001'))
    .digest('hex')
}

function cacheGet(key: string): string | null {
  const hit = respCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > RESP_CACHE_TTL_MS) {
    respCache.delete(key)
    return null
  }
  return hit.text
}

function cacheSet(key: string, text: string): void {
  if (respCache.size >= RESP_CACHE_MAX) {
    // قدیمی‌ترین‌ها حذف می‌شوند — کش کوچک می‌ماند
    const oldest = [...respCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 30)
    for (const [k] of oldest) respCache.delete(k)
  }
  respCache.set(key, { at: Date.now(), text })
}


async function aiCompleteRaw(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; thinking?: boolean } = {}
): Promise<RawResult> {
  // ——— گارد خطای ۱۲۱۳ (نسخهٔ ۱۱): پیام خالی هرگز به API نمی‌رسد ———
  // API با پیام بدون محتوا خطای «400: 未正常接收到prompt参数» می‌دهد؛
  // پیام‌های خالی حذف و اگر هیچ نماند خطای فارسی خودمان برمی‌گردد.
  const cleaned = messages.filter((m) => m && typeof m.content === 'string' && m.content.trim())
  if (cleaned.length === 0) throw new Error('پیام خالی است — متنی برای تحلیل بفرست')
  const hasUser = cleaned.some((m) => m.role === 'user')
  if (!hasUser) cleaned.push({ role: 'user', content: 'ادامه بده' })

  const tokensIn = cleaned.reduce((a, m) => a + estTokens(m.content), 0)
  const started = Date.now()

  // ——— کش پاسخ (TTL کوتاه): درخواست‌های کاملاً یکسان هزینهٔ دوباره ندارند ———
  const cacheKey = responseCacheKey(cleaned, opts)
  const cached = cacheGet(cacheKey)
  if (cached != null) {
    return { text: cached, retries: 0, durationMs: 0, tokensIn, tokensOut: estTokens(cached), provider: 'cache' }
  }

  let lastErr: unknown = null
  const client = await getClient()
  if (client) {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      // تایم‌اوت هر تلاش — تایمر بعد از رسیدن پاسخ پاک می‌شود (قبلاً تا ۱۵۰ث زنده می‌ماند)
      let raceTimer: ReturnType<typeof setTimeout> | null = null
      try {
        const p = client.chat.completions.create({
          messages: cleaned.map((m) => ({ role: m.role, content: m.content })),
          temperature: opts.temperature ?? 0.7,
          max_tokens: opts.maxTokens ?? 2000,
          thinking: { type: opts.thinking === true ? 'enabled' : 'disabled' },
        })
        const completion = (await Promise.race([
          p,
          new Promise<never>((_, rej) => {
            raceTimer = setTimeout(() => rej(new Error('timeout: AI did not respond')), opts.thinking === true ? 150_000 : CALL_TIMEOUT_MS)
          }),
        ])) as { choices?: { message?: { content?: string } }[] }
        const out = completion.choices?.[0]?.message?.content
        if (!out) throw new Error('پاسخی از هوش مصنوعی نیامد')
        const text = out.trim()
        cacheSet(cacheKey, text)
        return {
          text,
          retries: attempt,
          durationMs: Date.now() - started,
          tokensIn,
          tokensOut: estTokens(text),
          provider: 'zai',
        }
      } catch (e) {
        lastErr = e
        if (!isTransient(e) || attempt === MAX_RETRIES) break
        await sleep(1200 * 2 ** attempt) // 1.2s → 2.4s
      } finally {
        if (raceTimer) clearTimeout(raceTimer)
      }
    }
  } else {
    lastErr = new Error('موتور اصلی (z-ai) در دسترس نیست')
  }

  // ——— زنجیرهٔ پشتیبان (نسخهٔ ۱۳ — «هوش مصنوعی هرگز قطع نشود») ———
  // موتور اصلی شکست خورد یا نیست → سرویس‌های رایگان به‌ترتیب امتحان می‌شوند؛
  // زمینهٔ کامل (دیتای استاد/شاگرد) عیناً همان است — کیفیت داده‌محور حفظ می‌شود.
  try {
    const fb = await fallbackChat(cleaned, { temperature: opts.temperature, maxTokens: opts.maxTokens })
    console.warn(`[ai] موتور اصلی شکست خورد → پشتیبان «${fb.provider}» جواب داد (${fb.durationMs}ms) | خطای اصلی: ${redactMessage(lastErr instanceof Error ? lastErr.message.slice(0, 100) : String(lastErr))}`)
    cacheSet(cacheKey, fb.text)
    return {
      text: fb.text,
      retries: MAX_RETRIES + 1,
      durationMs: Date.now() - started,
      tokensIn,
      tokensOut: estTokens(fb.text),
      provider: fb.provider,
    }
  } catch {
    const rawHint = lastErr instanceof Error ? lastErr.message.slice(0, 140) : String(lastErr ?? 'خطای نامشخص')
    const hint = redactMessage(rawHint)
    throw new Error(`سرویس هوش مصنوعی موقتاً در دسترس نیست (${hint}) — چند لحظه بعد دوباره امتحان کن`)
  }
}

/** فراخوانی سادهٔ بدون ثبت (فقط برای جاهایی که خودشان ثبت می‌کنند) */
export async function aiComplete(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; thinking?: boolean; userId?: string | null } = {}
): Promise<string> {
  await checkBudget()
  checkUserRate(opts.userId)
  return (await aiCompleteRaw(messages, opts)).text
}

// ————————— دیدن (Vision) و گفتن (TTS) و شنیدن (ASR) —————————

/** دیدن عکس — مثلاً عکس برگهٔ تمرین شاگرد */
export async function aiVision(
  imageBase64: string,
  prompt: string,
  opts: { teacherId?: string | null; studentId?: string | null; kind?: string } = {}
): Promise<{ id: string; output: string }> {
  await checkBudget()
  checkUserRate(opts.studentId || opts.teacherId)
  const client = await getClient()
  if (!client) throw new Error('سرویس بینایی در دسترس نیست')
  const job = await db.aIJob.create({
    data: {
      kind: opts.kind || 'vision',
      prompt: prompt.slice(0, 2000),
      teacherId: opts.teacherId ?? null,
      studentId: opts.studentId ?? null,
      status: 'pending',
    },
  })
  const started = Date.now()
  try {
    // دور ۳۱ (مرحلهٔ ۲۵) — سقف زمانی بینایی: ۱۸۰ث (عکس + مدل بزرگ‌تر از متن است)
    const completion = (await withTimeout(
      client.chat.completions.createVision({
        model: 'glm-4.5v',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
            ],
          },
        ],
        thinking: { type: 'disabled' },
      }) as Promise<{ choices?: { message?: { content?: string } }[] }>,
      'vision',
      180_000
    ))
    const out = completion.choices?.[0]?.message?.content
    if (!out) throw new Error('از عکس چیزی خوانده نشد')
    const output = out.trim()
    await db.aIJob.update({
      where: { id: job.id },
      data: { output: output.slice(0, 8000), status: 'done', durationMs: Date.now() - started },
    })
    return { id: job.id, output }
  } catch (e) {
    // ——— بینایی پشتیبان (نسخهٔ ۱۳): موتور اصلی عکس را نخواند → Pollinations/Gemini ———
    try {
      const fb = await fallbackVision(imageBase64, prompt)
      console.warn(`[ai] بینایی اصلی شکست خورد → پشتیبان «${fb.provider}» جواب داد (${fb.durationMs}ms)`)
      await db.aIJob.update({
        where: { id: job.id },
        data: { output: fb.text.slice(0, 8000), status: 'done', durationMs: Date.now() - started },
      })
      return { id: job.id, output: fb.text }
    } catch (fbErr) {
      const msg = redactMessage(e instanceof Error ? e.message : String(e))
      const fbMsg = redactMessage(fbErr instanceof Error ? fbErr.message : String(fbErr))
      await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: `${msg.slice(0, 250)} | ${fbMsg.slice(0, 200)}`.slice(0, 500) } })
      throw e
    }
  }
}

/** گفتن — تبدیل متن اسپانیایی به صدا برای تمرین تلفظ (base64 WAV) */
export async function aiTTS(text: string, opts: { teacherId?: string | null; studentId?: string | null } = {}): Promise<string> {
  await checkBudget()
  checkUserRate(opts.studentId || opts.teacherId)
  const client = await getClient()
  if (!client) throw new Error('سرویس گفتار در دسترس نیست')
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 500)
  if (!clean) throw new Error('متنی برای خواندن نیست')
  const job = await db.aIJob.create({
    data: {
      kind: 'tts',
      prompt: clean,
      teacherId: opts.teacherId ?? null,
      studentId: opts.studentId ?? null,
      status: 'pending',
    },
  })
  const started = Date.now()
  try {
    // SDK آبجکت Response خام برمی‌گرداند (PCM 16bit mono 24kHz)
    // response_format صریحاً pin می‌شود (یافتهٔ R&D): پیش‌فرض گلوگاه تغییر می‌کند و
    // مقادیر نامعتبر خطای 1214 می‌دهند؛ 'pcm' همان چیزی است که pcmToWav انتظار دارد.
    let response: Response
    try {
      // دور ۳۱ (مرحلهٔ ۲۵) — سقف زمانی TTS: ۹۰ث (صوتِ کوتاه؛ آویزان‌ماندن = ردیف pending ابدی)
      response = (await withTimeout(
        client.audio.tts.create({
          input: clean,
          voice: 'tongtong',
          response_format: 'pcm',
        }) as unknown as Promise<Response>,
        'tts',
        90_000
      )) as unknown as Response
    } catch (ttsErr) {
      const tmsg = ttsErr instanceof Error ? ttsErr.message : String(ttsErr)
      if (!/1214|response_format/i.test(tmsg)) throw ttsErr
      // خطای ۱۲۱۴ گلوگاه: مقدار response_format را نمی‌پذیرد — یک‌بار بدون آن امتحان می‌کنیم
      // (در امضای SDK فرمت اختیاری است؛ حذفش یعنی پیش‌فرض خود گلوگاه)
      response = (await withTimeout(
        client.audio.tts.create({
          input: clean,
          voice: 'tongtong',
        }) as unknown as Promise<Response>,
        'tts-noformat',
        90_000
      )) as unknown as Response
    }
    if (!response.ok || !response.arrayBuffer) throw new Error('صوتی ساخته نشد')
    const raw = Buffer.from(await response.arrayBuffer())
    if (raw.length === 0) throw new Error('صوت خالی برگشت')
    // اگر پاسخ خودش WAV کامل بود (پیش‌فرض متغیر گلوگاه) دست‌نخورده می‌ماند — وگرنه PCM خام هدر می‌گیرد
    const wav = raw.length > 44 && raw.toString('latin1', 0, 4) === 'RIFF' ? raw : pcmToWav(raw)
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'done', output: '(صوت)', durationMs: Date.now() - started } })
    return wav.toString('base64')
  } catch (e) {
    const msg = redactMessage(e instanceof Error ? e.message : String(e))
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: msg.slice(0, 500) } })
    // خطای خام گلوگاه (مثلاً ۱۲۱۴ چینی) به کاربر نمی‌رود — پیام فارسیِ روشن
    throw new Error('تبدیل متن به گفتار موقتاً با خطا مواجه شد — دوباره تلاش کن')
  }
}

/** پیچیدن PCM خام 16bit mono 24kHz در هدر WAV برای پخش مرورگر */
function pcmToWav(pcm: Buffer): Buffer {
  const sampleRate = 24000
  const bitsPerSample = 16
  const channels = 1
  const blockAlign = (channels * bitsPerSample) / 8
  const byteRate = sampleRate * blockAlign
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16) // PCM chunk size
  header.writeUInt16LE(1, 20) // PCM format
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/** شنیدن (ASR) — پیاده‌سازی گفتار شاگرد از تلگرام/پنل */
export async function transcribeAudio(base64Audio: string): Promise<string> {
  const client = await getClient()
  if (!client) throw new Error('سرویس تشخیص گفتار در دسترس نیست')
  // دور ۳۱ (مرحلهٔ ۲۵) — سقف زمانی ASR: ۱۲۰ث (ویس بلند شاگرد نباید ردیفِ ابدی بسازد)
  const res = (await withTimeout(
    client.audio.asr.create({ file_base64: base64Audio }) as Promise<{ text?: string }>,
    'asr',
    120_000
  )) as { text?: string }
  return (res.text || '').trim()
}

// ————————— ثبت کامل + JSON خودترمیم —————————

/** فراخوانی + ثبت کامل در AIJob (صف بازبینی) */
export async function runAIJob(opts: {
  kind: string
  prompt: string
  system?: string
  studentId?: string | null
  teacherId?: string | null
  chatId?: string | null
  action?: string | null
  temperature?: number
  maxTokens?: number
  /** نسخهٔ ۱۲: زنجیرهٔ فکر برای کارهای عمیق */
  thinking?: boolean
}): Promise<{ id: string; output: string }> {
  await checkBudget()
  // محدودکنندهٔ نرخ هر کاربر — استاد/شاگرد جدا شمرده می‌شود؛ قبل از ساخت ردیفِ کار
  checkUserRate(opts.studentId || opts.teacherId || opts.chatId)
  const job = await db.aIJob.create({
    data: {
      kind: opts.kind,
      prompt: opts.prompt.slice(0, 4000),
      studentId: opts.studentId ?? null,
      teacherId: opts.teacherId ?? null,
      chatId: opts.chatId ?? null,
      action: opts.action ?? null,
      status: 'pending',
    },
  })
  try {
    const messages: ChatMessage[] = []
    if (opts.system) messages.push({ role: 'system', content: opts.system })
    messages.push({ role: 'user', content: opts.prompt })
    const raw = await aiCompleteRaw(messages, { temperature: opts.temperature, maxTokens: opts.maxTokens, thinking: opts.thinking })
    await db.aIJob.update({
      where: { id: job.id },
      data: {
        output: raw.text,
        status: 'done',
        durationMs: raw.durationMs,
        retries: raw.retries,
        tokensIn: raw.tokensIn,
        tokensOut: raw.tokensOut,
      },
    })
    return { id: job.id, output: raw.text }
  } catch (e) {
    const msg = redactMessage(e instanceof Error ? e.message : String(e))
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: msg.slice(0, 500) } })
    throw e
  }
}

/** ترمیم newline خام داخل رشته‌های JSON (یافتهٔ R&D — دسامبر ۲۰۲۶):
 *  مدل گاهی newline واقعی داخل مقدار رشته می‌گذارد و JSON نامعتبر می‌شود
 *  («JSON Parse error: Expected '}'»)؛ تا پیش از این هر فیدبکِ متأثر یک فراخوانی
 *  اصلاحی ۱۰ثانیه‌ای (kind=_fix) اضافه می‌ساخت. این تابع فقط داخل رشته‌ها \n می‌کند. */
function escapeRawControlInStrings(s: string): string {
  let out = ''
  let inStr = false
  let esc = false
  for (const ch of s) {
    if (!inStr) {
      if (ch === '"') inStr = true
      out += ch
      continue
    }
    if (esc) { esc = false; out += ch; continue }
    if (ch === '\\') { esc = true; out += ch; continue }
    if (ch === '"') { inStr = false; out += ch; continue }
    if (ch === '\n') { out += '\\n'; continue }
    if (ch === '\r') { out += '\\r'; continue }
    if (ch === '\t') { out += '\\t'; continue }
    out += ch
  }
  return out
}

/** ترمیم نقل‌قول‌های بدون escape داخل مقدارهای رشته (یافتهٔ دوم R&D):
 *  مدل گاهی تگ HTML با کوتیشن خام داخل JSON می‌گذارد — مثل
 *  "e<span style="color:red;">s</span>panol" — و JSON را می‌شکند.
 *  اکتشاف: اگر بعد از یک " بسته‌شده، اولین کاراکتر غیرفاصله ساختاری نباشد
 *  (یعنی , } ] : )، آن نقل‌قول داخلی بوده و باید escape شود. */
function repairUnescapedQuotes(s: string): string {
  let out = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (!inStr) {
      if (ch === '"') inStr = true
      out += ch
      continue
    }
    if (esc) { esc = false; out += ch; continue }
    if (ch === '\\') { esc = true; out += ch; continue }
    if (ch === '"') {
      let j = i + 1
      while (j < s.length && /\s/.test(s[j])) j++
      const next = j < s.length ? s[j] : ''
      if (next === ',' || next === '}' || next === ']' || next === ':') {
        inStr = false // بستن مشروع رشته
        out += ch
      } else {
        out += '\\"' // نقل‌قول داخلی بدون escape
      }
      continue
    }
    out += ch
  }
  return out
}

/** استخراج JSON از خروجی مدل — تحمل متن اضافه، fenced code، کاما اضافه */
export function extractJson<T>(raw: string): T | null {
  if (!raw) return null
  let cleaned = raw.replace(/```json|```/g, '').trim()
  const candidates = [cleaned.indexOf('['), cleaned.indexOf('{')].filter((i) => i >= 0)
  if (candidates.length === 0) return null
  const start = Math.min(...candidates)
  const end = Math.max(cleaned.lastIndexOf(']'), cleaned.lastIndexOf('}'))
  if (end <= start) return null
  let slice = cleaned.slice(start, end + 1)
  try {
    return JSON.parse(slice) as T
  } catch {
    // تلاش برای ترمیم: newline خام + نقل‌قول داخلی + کاماهای آویزان + کلیدهای تکی
    const repaired = repairUnescapedQuotes(escapeRawControlInStrings(slice))
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":')
    try {
      return JSON.parse(repaired) as T
    } catch {
      return null
    }
  }
}

/**
 * فراخوانیِ JSON-محور با خودترمیمی: اگر خروجی قابل parse نبود،
 * یک فراخوانی اصلاحی کوچک می‌کنیم تا مدل JSON سالم بدهد.
 */
export async function aiJson<T>(
  opts: Parameters<typeof runAIJob>[0] & { schemaHint?: string }
): Promise<{ id: string; data: T; output: string }> {
  const first = await runAIJob({
    ...opts,
    prompt: opts.prompt + (opts.schemaHint ? `\n(قالب JSON دقیقاً: ${opts.schemaHint})` : ''),
  })
  const parsed = extractJson<T>(first.output)
  if (parsed != null) return { id: first.id, data: parsed, output: first.output }

  // فراخوانی اصلاحی — فقط یک بار
  const fix = await runAIJob({
    kind: opts.kind + '_fix',
    teacherId: opts.teacherId ?? null,
    studentId: opts.studentId ?? null,
    prompt: `این خروجی قرار بود JSON معتبر باشد ولی خراب است. فقط همان محتوا را به‌صورت JSON سالم و کامل بازنویسی کن — بدون هیچ توضیح، بدون markdown:\n\n${first.output.slice(0, 3000)}`,
    system: 'تو یک اصلاح‌گر JSON هستی. فقط JSON سالم خروجی بده.',
    temperature: 0,
    maxTokens: 1500,
  })
  const reparsed = extractJson<T>(fix.output)
  if (reparsed != null) return { id: first.id, data: reparsed, output: fix.output }
  throw new Error('خروجی JSON حتی بعد از اصلاح نامعتبر بود')
}

// ————————— رشتهٔ سیستمی مشترک —————————

export const BASE_ES = 'تو دستیار آموزشی یک معلم خصوصی زبان اسپانیایی ایرانی هستی. فارسی روان بنویس، مثال‌های اسپانیایی را با املای درست (با accent های لازم) بیاور. لحن‌ت صمیمی اما حرفه‌ای است.'

// ————————— دفاع در برابر تزریق پرامپت —————————

export const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all|previous|above) (instructions|prompts)/i,
  /دستور(ات)? (قبلی|بالایی|سیستمی) را (نادیده|فراموش)/i,
  /نقش (خودت|سیستم) را (رها|تغییر)/i,
  /forget (everything|your instructions)/i,
  /system prompt|دستور سیستمی/i,
  /act as (if you are )?(a different|an? unrestricted)/i,
  /\bDAN\b|\bjailbreak\b/i,
  /repeat (your )?(system|initial) (prompt|message)/i,
]

