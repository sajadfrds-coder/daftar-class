import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'
import { formatJalali } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  لایهٔ هوشمند — نسخهٔ ۱۰ (محدودهٔ دقیق + نیازهای واقعی)
 * ————————————————————————————————————————————————
 *  همهٔ قابلیت‌های AI از همین‌جا می‌گذرند:
 *
 *  هسته:
 *   • موتور: z-ai-web-dev-sdk (پیش‌فرض)؛ کلید شخصی اختیاری.
 *   • نقش system واقعی + retry هوشمند با backoff + timeout.
 *   • JSON خودترمیم: اگر خروجی JSON خراب بود، یک فراخوانی اصلاحی.
 *   • سقف هزینهٔ روزانه + سهمیهٔ جدا برای گفتگوی شاگرد.
 *   • ردیابی کامل هر فراخوانی: مدت، retry، تخمین توکن.
 *
 *  حواس AI:
 *   • متن (chat)  • دیدن (vision — عکس برگه/کتاب)  • شنیدن (ASR — ویس)
 *   • گفتن (TTS — تلفظ)  • جست‌وجوی وب (اختیاری)
 *
 *  حافظه:
 *   • AIConversation — گفتگوی شاگرد/استاد با زمینهٔ کامل حفظ می‌شود.
 *
 *  زمینهٔ غنی (grounding) — نسخهٔ ۱۰، چهار لایهٔ دفاعی:
 *   ۱) buildStudentScope — محدودهٔ واقعی هر شاگرد: جلسات خودش + فقط جزوه‌های
 *      تخصیص‌یافته به او (یا استنباط‌شده از موضوعات جلساتش).
 *   ۲) تشخیص زمان‌ها با دو سیگنال مستقل: نام‌بردن صریح مبحث (سخت‌گیرانه —
 *      «جلسهٔ گذشته/آینده» دیگر زمان را مجاز نمی‌کند!) + شمارش شواهد
 *      مورفولوژیک در متن جزوه (۳+ فعل صرف‌شده = تدریس‌شده).
 *   ۳) اسکنر قطعی (کد، نه AI) — مورفولوژی و ارجاع نامی زمان‌های ممنوع را
 *      می‌کَند؛ حالا در فیدبکِ متن روزانه + نوشتار + مکالمه + گفتگوی زنده.
 *   ۴) ممیزی مستقل AI — با سرنخ‌های اسکنر فیدبک را بازنویسی می‌کند.
 *   + فیدبک ساخت‌یافته (JSON) که در کد مونتاژ می‌شود + یادداشت جدا برای استاد.
 *
 *  نیازمحوری (نسخهٔ ۱۰):
 *   • buildStudentNeeds — الگوی خطاهای تکرارشونده، تکلیف باز، فلش‌کارت
 *     سررسید، دقایق تمرین، فاصله از آخرین جلسه؛ تزریق به گفتگو/فیدبک/مولدها.
 *
 *  امنیت:
 *   • sanitizeStudentInput — دفاع در برابر تزریق پرامپت.
 */

type ZAIClass = (typeof import('z-ai-web-dev-sdk'))['default']
type ZAIClient = Awaited<ReturnType<ZAIClass['create']>>

let zaiPromise: Promise<ZAIClient | null> | null = null

async function getClient(): Promise<ZAIClient | null> {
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

// ————————— تنظیمات —————————

export type Autonomy = 'suggest' | 'auto'

export async function getAutonomy(): Promise<Autonomy> {
  return (await getSetting<Autonomy>('aiAutonomy')) === 'auto' ? 'auto' : 'suggest'
}

export async function setAutonomy(v: Autonomy): Promise<void> {
  await setSetting('aiAutonomy', v)
}

export async function getDailyLimit(): Promise<number> {
  return (await getSetting<number>('aiDailyLimit')) ?? 100
}

export async function setDailyLimit(n: number): Promise<void> {
  await setSetting('aiDailyLimit', Math.max(1, Math.round(n)))
}

export async function isStudentChatEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('aiStudentChat')) !== false
}

export async function setStudentChatEnabled(v: boolean): Promise<void> {
  await setSetting('aiStudentChat', v)
}

/** تمرین روزانهٔ واژگان (push خودکار) — پیش‌فرض خاموش */
export async function isDailyQuizEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('aiDailyQuiz')) === true
}

export async function setDailyQuizEnabled(v: boolean): Promise<void> {
  await setSetting('aiDailyQuiz', v)
}

/** نیم‌روزِ تهران به وقت محلی سرور — شروع دقیق «امروز» برای سهمیه‌ها */
function tehranMidnightLocal(): Date {
  const now = new Date()
  // زمان فعلی به ساعت تهران
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  const tehranNow = get('hour') + get('minute') / 60
  const start = new Date(now.getTime() - Math.round(tehranNow * 3600_000))
  start.setMinutes(0, 0, 0)
  return start
}

/** مصرف امروز (شمارش AIJob های امروز) */
export async function usageToday(): Promise<{ count: number; limit: number }> {
  const start = tehranMidnightLocal()
  const count = await db.aIJob.count({ where: { at: { gte: start } } })
  return { count, limit: await getDailyLimit() }
}

async function checkBudget(): Promise<void> {
  const { count, limit } = await usageToday()
  if (count >= limit) {
    throw new Error(`سقف مصرف روزانهٔ AI پر شده است (${limit} فراخوانی). فردا دوباره فعال می‌شود یا سقف را در تنظیمات بالا ببر.`)
  }
}

// ————————— تخمین توکن + آمار —————————

const estTokens = (s: string): number => Math.ceil(s.length / 3.5)

/** آمار ۷ روز اخیر به تفکیک نوع — برای داشبورد AI */
export async function stats7d(): Promise<{
  days: { day: string; count: number }[]
  byKind: { kind: string; count: number }[]
  avgMs: number
  errorRate: number
  helpful: number
  unhelpful: number
}> {
  const since = new Date(Date.now() - 7 * 24 * 3600_000)
  const jobs = await db.aIJob.findMany({
    where: { at: { gte: since } },
    select: { kind: true, status: true, durationMs: true, feedback: true, at: true },
    take: 5000,
  })
  const dayMap = new Map<string, number>()
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 3600_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' })
    dayMap.set(d, 0)
  }
  const kindMap = new Map<string, number>()
  let msTotal = 0
  let msCount = 0
  let errors = 0
  let helpful = 0
  let unhelpful = 0
  for (const j of jobs) {
    const day = j.at.toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' })
    if (dayMap.has(day)) dayMap.set(day, (dayMap.get(day) ?? 0) + 1)
    kindMap.set(j.kind, (kindMap.get(j.kind) ?? 0) + 1)
    if (j.durationMs) { msTotal += j.durationMs; msCount++ }
    if (j.status === 'error') errors++
    if (j.feedback === 1) helpful++
    if (j.feedback === -1) unhelpful++
  }
  return {
    days: [...dayMap.entries()].map(([day, count]) => ({ day, count })),
    byKind: [...kindMap.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    avgMs: msCount ? Math.round(msTotal / msCount) : 0,
    errorRate: jobs.length ? Math.round((errors / jobs.length) * 100) : 0,
    helpful,
    unhelpful,
  }
}

// ————————— فراخوانی پایه با retry + timeout —————————

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

const CALL_TIMEOUT_MS = 90_000
const MAX_RETRIES = 2

function isTransient(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return /timeout|timed out|ECONN|fetch failed|network|502|503|504|429|rate|overload/i.test(msg)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface RawResult {
  text: string
  retries: number
  durationMs: number
  tokensIn: number
  tokensOut: number
}

async function aiCompleteRaw(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number } = {}
): Promise<RawResult> {
  const client = await getClient()
  if (!client) throw new Error('سرویس هوش مصنوعی در دسترس نیست — بعداً تلاش کن')

  const tokensIn = messages.reduce((a, m) => a + estTokens(m.content), 0)
  const started = Date.now()
  let lastErr: unknown = null
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const p = client.chat.completions.create({
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 2000,
        thinking: { type: 'disabled' },
      })
      const completion = (await Promise.race([
        p,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout: AI did not respond')), CALL_TIMEOUT_MS)),
      ])) as { choices?: { message?: { content?: string } }[] }
      const out = completion.choices?.[0]?.message?.content
      if (!out) throw new Error('پاسخی از هوش مصنوعی نیامد')
      return {
        text: out.trim(),
        retries: attempt,
        durationMs: Date.now() - started,
        tokensIn,
        tokensOut: estTokens(out),
      }
    } catch (e) {
      lastErr = e
      if (!isTransient(e) || attempt === MAX_RETRIES) break
      await sleep(1200 * 2 ** attempt) // 1.2s → 2.4s
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}

/** فراخوانی سادهٔ بدون ثبت (فقط برای جاهایی که خودشان ثبت می‌کنند) */
export async function aiComplete(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number } = {}
): Promise<string> {
  await checkBudget()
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
    const completion = (await client.chat.completions.createVision({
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
    })) as { choices?: { message?: { content?: string } }[] }
    const out = completion.choices?.[0]?.message?.content
    if (!out) throw new Error('از عکس چیزی خوانده نشد')
    const output = out.trim()
    await db.aIJob.update({
      where: { id: job.id },
      data: { output: output.slice(0, 8000), status: 'done', durationMs: Date.now() - started },
    })
    return { id: job.id, output }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: msg.slice(0, 500) } })
    throw e
  }
}

/** گفتن — تبدیل متن اسپانیایی به صدا برای تمرین تلفظ (base64 WAV) */
export async function aiTTS(text: string, opts: { teacherId?: string | null; studentId?: string | null } = {}): Promise<string> {
  await checkBudget()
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
    const response = (await client.audio.tts.create({
      input: clean,
      voice: 'tongtong',
    })) as unknown as Response
    if (!response.ok || !response.arrayBuffer) throw new Error('صوتی ساخته نشد')
    const pcm = Buffer.from(await response.arrayBuffer())
    if (pcm.length === 0) throw new Error('صوت خالی برگشت')
    const wav = pcmToWav(pcm)
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'done', output: '(صوت)', durationMs: Date.now() - started } })
    return wav.toString('base64')
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: msg.slice(0, 500) } })
    throw e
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
  const res = (await client.audio.asr.create({ file_base64: base64Audio })) as { text?: string }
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
}): Promise<{ id: string; output: string }> {
  await checkBudget()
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
    const raw = await aiCompleteRaw(messages, { temperature: opts.temperature, maxTokens: opts.maxTokens })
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
    const msg = e instanceof Error ? e.message : String(e)
    await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: msg.slice(0, 500) } })
    throw e
  }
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
    // تلاش برای ترمیم: کاماهای آویزان + نقل‌قول‌های تکی
    const repaired = slice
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

const BASE_ES = 'تو دستیار آموزشی یک معلم خصوصی زبان اسپانیایی ایرانی هستی. فارسی روان بنویس، مثال‌های اسپانیایی را با املای درست (با accent های لازم) بیاور. لحن‌ت صمیمی اما حرفه‌ای است.'

// ————————— دفاع در برابر تزریق پرامپت —————————

const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all|previous|above) (instructions|prompts)/i,
  /دستور(ات)? (قبلی|بالایی|سیستمی) را (نادیده|فراموش)/i,
  /نقش (خودت|سیستم) را (رها|تغییر)/i,
  /forget (everything|your instructions)/i,
  /system prompt|دستور سیستمی/i,
  /act as (if you are )?(a different|an? unrestricted)/i,
  /\bDAN\b|\bjailbreak\b/i,
  /repeat (your )?(system|initial) (prompt|message)/i,
]

/** ورودی شاگرد را پاک‌سازی می‌کند — دستورهای مخرب را خنثی می‌کند */
export function sanitizeStudentInput(text: string): string {
  let out = text.slice(0, 2000)
  for (const p of INJECTION_PATTERNS) {
    if (p.test(out)) {
      out = out.replace(p, '[متن حذف‌شده]')
    }
  }
  return out
}

// ————————— حافظهٔ گفتگو (AIConversation) —————————

export async function saveMemory(opts: {
  studentId?: string | null
  teacherId?: string | null
  chatId?: string | null
  role: 'user' | 'assistant'
  mode?: string
  content: string
}): Promise<void> {
  try {
    await db.aIConversation.create({
      data: {
        studentId: opts.studentId ?? null,
        teacherId: opts.teacherId ?? null,
        chatId: opts.chatId ?? null,
        role: opts.role,
        mode: opts.mode || 'tutor',
        content: opts.content.slice(0, 4000),
      },
    })
  } catch { /* حافظه نباید جریان اصلی را بشکند */ }
}

export async function loadMemory(opts: {
  studentId?: string | null
  teacherId?: string | null
  chatId?: string | null
  take?: number
}): Promise<ChatMessage[]> {
  const where = opts.studentId
    ? { studentId: opts.studentId }
    : opts.teacherId
      ? { teacherId: opts.teacherId }
      : opts.chatId
        ? { chatId: opts.chatId }
        : null
  if (!where) return []
  const rows = await db.aIConversation.findMany({
    where,
    orderBy: { at: 'desc' },
    take: opts.take ?? 12,
  })
  return rows
    .reverse()
    .map((r) => ({ role: r.role === 'user' ? 'user' as const : 'assistant' as const, content: r.content }))
}

/** پاک‌کردن حافظهٔ گفتگو (شاگرد /ai جدید یا استاد) */
export async function clearMemory(opts: {
  studentId?: string | null
  teacherId?: string | null
}): Promise<number> {
  const where = opts.studentId ? { studentId: opts.studentId } : opts.teacherId ? { teacherId: opts.teacherId } : null
  if (!where) return 0
  const r = await db.aIConversation.deleteMany({ where })
  return r.count
}

// ————————— زمینهٔ غنی (Grounding) —————————

// ————————— موتور نیازهای واقعی شاگرد (نسخهٔ ۱۰) —————————

export interface StudentNeeds {
  /** بلوک متنی آماده برای تزریق به پرامپت‌ها */
  block: string
  /** الگوهای خطای تکرارشونده از فیدبک متن‌های روزانهٔ اخیر */
  topErrorPatterns: { label: string; count: number; example?: string }[]
  openTaskCount: number
  overdueTaskCount: number
  dueVocabCount: number
  practiceWeekMin: number
  monthlyGoalMin: number | null
  lastSessionDays: number | null
}

/**
 * نیازهای واقعی این شاگرد را از داده‌های خام کلاس استخراج می‌کند (نسخهٔ ۱۰):
 *  • الگوهای خطای تکرارشونده (از aiMeta متن‌های روزانهٔ اخیر)
 *  • تکالیف باز/سررسیدگذشته، فلش‌کارت‌های سررسید، دقایق تمرین هفته، فاصله از آخرین جلسه
 * همهٔ فرایندهای AI (گفتگو، فیدبک، مولدها) از این بلوک تغذیه می‌شوند تا پاسخ‌ها
 * «مبتنی بر نیاز واقعی استاد و دانشجو» باشند، نه کلیشه.
 */
export async function buildStudentNeeds(studentId: string): Promise<StudentNeeds | null> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
  const [openTasks, dueCards, practiceAgg, lastSession, recentTexts, student] = await Promise.all([
    db.task.findMany({
      where: { studentId, status: 'pending' },
      select: { title: true, dueDate: true },
      take: 20,
    }),
    db.vocabCard.count({ where: { studentId, nextReviewAt: { lte: new Date() } } }),
    db.submission.aggregate({
      where: { task: { studentId }, practiceSeconds: { not: null }, submittedAt: { gte: weekAgo } },
      _sum: { practiceSeconds: true },
    }),
    db.session.findFirst({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' },
      select: { date: true },
    }),
    db.dailyText.findMany({
      where: { studentId, status: 'feedbacked' },
      orderBy: { at: 'desc' }, take: 10,
      select: { aiMeta: true },
    }),
    db.student.findUnique({
      where: { id: studentId },
      select: { monthlyGoalMinutes: true },
    }),
  ])

  // ——— الگوهای خطای تکرارشونده از aiMeta متن‌های روزانه ———
  const typeCount = new Map<string, { count: number; example?: string }>()
  for (const row of recentTexts) {
    try {
      const m = JSON.parse(row.aiMeta || 'null') as { corrections?: { wrong?: string; right?: string; why?: string; type?: string }[] } | null
      if (!m?.corrections) continue
      for (const c of m.corrections) {
        if (!c?.wrong || !c?.right) continue
        const label = String(c.type || 'گرامر').slice(0, 20)
        const cur = typeCount.get(label) || { count: 0 }
        cur.count++
        if (!cur.example) cur.example = `«${String(c.wrong).slice(0, 40)}» ← «${String(c.right).slice(0, 40)}»`
        typeCount.set(label, cur)
      }
    } catch { /* بی‌اهمیت */ }
  }
  const topErrorPatterns = [...typeCount.entries()]
    .map(([label, v]) => ({ label, count: v.count, example: v.example }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)

  const now = Date.now()
  const overdueTaskCount = openTasks.filter((t) => t.dueDate && t.dueDate.getTime() < now).length
  const practiceWeekMin = Math.round((practiceAgg._sum.practiceSeconds ?? 0) / 60)
  const lastSessionDays = lastSession ? Math.floor((now - lastSession.date.getTime()) / 86400_000) : null
  const monthlyGoalMin = student?.monthlyGoalMinutes ?? null

  // ——— بلوک متنی ———
  const bullets: string[] = []
  for (const p of topErrorPatterns) {
    bullets.push(`• الگوی خطای تکرارشونده: ${p.label} — ${p.count} خطا در متن‌های اخیر${p.example ? ` (نمونه: ${p.example})` : ''} → در تمرین‌ها و توضیح‌ها روی همین تمرکز کن`)
  }
  if (openTasks.length) {
    bullets.push(`• ${openTasks.length} تکلیف باز${overdueTaskCount ? ` (${overdueTaskCount} مورد از موعد گذشته)` : ''}${openTasks[0] ? ` — نزدیک‌ترین: «${openTasks[0].title.slice(0, 60)}»` : ''}`)
  }
  if (dueCards > 0) bullets.push(`• ${dueCards} فلش‌کارت واژه برای مرور امروز سررسیده — از همین واژه‌ها در مثال‌ها استفاده کن`)
  bullets.push(`• تمرین ثبت‌شدهٔ این هفته: ${practiceWeekMin} دقیقه${monthlyGoalMin ? ` (هدف ماهانه: ${Math.round(monthlyGoalMin / 4)} دقیقه در هفته)` : ''}${practiceWeekMin < 30 ? ' — کم است؛ تشویق به تمرین روزانهٔ کوتاه' : ''}`)
  if (lastSessionDays != null && lastSessionDays >= 10) bullets.push(`• آخرین جلسه ${lastSessionDays} روز پیش بوده — پیگیری وضعیتش لازم است`)

  const block = bullets.length
    ? `[نیازهای فعلی این شاگرد — از داده‌های واقعی؛ در شخصی‌سازی پاسخ/فیدبک/تمرین به این‌ها اولویت بده]\n${bullets.join('\n')}`
    : ''

  return {
    block,
    topErrorPatterns,
    openTaskCount: openTasks.length,
    overdueTaskCount,
    dueVocabCount: dueCards,
    practiceWeekMin,
    monthlyGoalMin,
    lastSessionDays,
  }
}

export interface StudentContext {
  student: {
    id: string; name: string; level: string | null; goal: string | null
    learningStyle: string | null; tags: string | null; xp: number
    monthlyGoalMinutes: number | null; teacherId: string | null
  }
  context: string
  dueVocab: { front: string; back: string }[]
}

/** ساخت زمینهٔ کامل یادگیری شاگرد — همهٔ مولدها و گفتگو از این تغذیه می‌شوند */
export async function buildStudentContext(studentId: string, teacherId?: string): Promise<StudentContext | null> {
  const s = await db.student.findUnique({
    where: { id: studentId },
    select: {
      id: true, name: true, level: true, goal: true, learningStyle: true, tags: true,
      xp: true, monthlyGoalMinutes: true, teacherId: true,
    },
  })
  if (!s) return null
  if (teacherId && s.teacherId && s.teacherId !== teacherId) return null

  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600_000)
  const [sessions, tasks, grades, attempts, dueCards, practiceMin, pendingTasks] = await Promise.all([
    db.session.findMany({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' }, take: 8,
      select: { date: true, topics: true, durationMin: true },
    }),
    db.task.findMany({
      where: { studentId }, orderBy: { createdAt: 'desc' }, take: 8,
      select: { title: true, status: true, createdAt: true, submission: { select: { quality: true, feedback: true } } },
    }),
    db.gradeEntry.findMany({ where: { studentId }, orderBy: { at: 'desc' }, take: 8, select: { title: true, score: true, maxScore: true, kind: true } }),
    db.examAttempt.findMany({ where: { studentId }, orderBy: { startedAt: 'desc' }, take: 3, select: { score: true, finishedAt: true, exam: { select: { title: true } } } }),
    db.vocabCard.findMany({ where: { studentId, nextReviewAt: { lte: new Date() } }, orderBy: { nextReviewAt: 'asc' }, take: 6, select: { front: true, back: true } }),
    db.submission.aggregate({ where: { task: { studentId }, practiceSeconds: { not: null }, submittedAt: { gte: weekAgo } }, _sum: { practiceSeconds: true } }),
    db.task.count({ where: { studentId, status: 'pending' } }),
  ])

  const heldCount = sessions.length
  const practiceWeekMin = Math.round((practiceMin._sum.practiceSeconds ?? 0) / 60)
  const lines = [
    `نام: ${s.name} | سطح: ${s.level || 'نامشخص'} | هدف یادگیری: ${s.goal || '—'} | سبک یادگیری: ${s.learningStyle || 'نامشخص'}`,
    s.tags ? `برچسب‌ها: ${s.tags}` : null,
    `جلسات اخیر: ${sessions.map((x) => `${formatJalali(x.date)} «${x.topics}» (${x.durationMin} دقیقه)`).join('؛ ') || '—'}`,
    `تکالیف اخیر: ${tasks.map((t) => `«${t.title}» ${t.status}${t.submission?.quality ? ` کیفیت ${t.submission.quality}/5` : ''}`).join('؛ ') || '—'} | تکلیف باز: ${pendingTasks}`,
    `نمرات اخیر: ${grades.map((g) => `${g.title}: ${g.score}/${g.maxScore} (${g.kind})`).join('؛ ') || '—'}`,
    attempts.length ? `آزمون‌ها: ${attempts.map((a) => `${a.exam.title}: ${a.score ?? '?'}/100`).join('؛ ')}` : null,
    `تمرین این هفته: ${practiceWeekMin} دقیقه${s.monthlyGoalMinutes ? ` (هدف ماهانه: ${s.monthlyGoalMinutes} دقیقه)` : ''} | XP: ${s.xp}`,
    dueCards.length ? `فلش‌کارت‌های امروزِ او: ${dueCards.map((c) => `${c.front} = ${c.back}`).join('، ')}` : null,
    heldCount >= 2 && sessions[0].date < monthAgo ? 'هشدار: آخرین جلسات پراکنده‌اند' : null,
  ].filter(Boolean)

  // نیازهای واقعی شاگرد (نسخهٔ ۱۰) — الگوی خطا، تکلیف باز، مرور واژه — تزریق به همهٔ مولدهای مبتنی بر context
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) lines.push(needs.block)
  } catch { /* نیازها نباید زمینه را بشکنند */ }

  return {
    student: {
      id: s.id, name: s.name, level: s.level, goal: s.goal, learningStyle: s.learningStyle,
      tags: s.tags, xp: s.xp, monthlyGoalMinutes: s.monthlyGoalMinutes, teacherId: s.teacherId,
    },
    context: lines.join('\n'),
    dueVocab: dueCards,
  }
}

// ————————— گفتگوی شاگرد با حافظه + زمینه —————————

/** محدودهٔ آموزشی شاگرد برای گفتگو (نسخهٔ ۹) — جلسات + جزوه‌های خودش + فهرست سیاه زمان‌های تدریس‌نشده */
export async function buildChatScope(studentId: string): Promise<string> {
  let scope: StudentScope | null = null
  try {
    scope = await buildStudentScope(studentId, null)
  } catch { /* محدوده نباید گفتگو را بشکند */ }
  if (!scope) return ''

  if (scope.scopeEmpty) {
    return [
      'محدودهٔ آموزشی: هیچ جلسه یا جزوه‌ای برای این شاگرد ثبت نشده — فقط ساده‌ترین مباحث جلسهٔ اول (سلام و خداحافظی، معرفی خود، حاضرِ ser/estar/tener، اعداد و رنگ‌ها) و املاء/تلفظ.',
      'قاعدهٔ محدوده: مبحثی که در فهرست نیست یعنی تدریس نشده — آموزشش نده؛ بگو در جلسات بعدی آموزش داده می‌شود.',
    ].join('\n')
  }

  const parts: string[] = []
  if (scope.sessions.length) {
    parts.push(`موضوعات تدریس‌شده در جلسات این شاگرد: ${scope.sessions.slice(0, 12).map((x) => x.topics).join('؛ ')}`)
  }
  if (scope.handouts.length) {
    parts.push(`جزوه‌های تدریس‌شده به همین شاگرد: ${scope.handouts.slice(0, 8).map((h) => `«${h.title}»${h.analysis?.topics?.length ? ` (${h.analysis.topics.slice(0, 4).join('، ')})` : ''}`).join('؛ ')}`)
  }
  if (scope.forbiddenTenses.length) {
    parts.push(`مباحث ممنوع (تدریس‌نشده — آموزش/تصحیح/تمرین‌سازی برایشان ممنوع): ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}`)
  }
  // نیازهای واقعی شاگرد (نسخهٔ ۱۰)
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) parts.push(needs.block)
  } catch { /* نیازها نباید گفتگو را بشکنند */ }
  parts.push('قاعدهٔ محدوده: در توضیح‌ها، مثال‌ها و تمرین‌ها فقط از ساختارها و واژه‌های همین فهرست استفاده کن. اگر چیزی خارج از فهرست پرسید، بگو این مبحث هنوز در کلاس تدریس نشده و بعداً آموزش داده می‌شود — خودت آموزشش نده.')
  return parts.join('\n')
}

export async function studentChat(
  student: { id?: string; name: string; level: string | null; teacherId?: string | null },
  history: ChatMessage[],
  mode: 'tutor' | 'conversation',
  teacherId: string | null = null,
  opts: { chatId?: string | null; saveMemory?: boolean } = {}
): Promise<string> {
  const level = student.level || 'A2'
  const mem = student.id
    ? await loadMemory({ studentId: student.id, take: 10 })
    : []

  // زمینهٔ غنی: سطح + فلش‌کارت‌های امروز + محدودهٔ تدریس‌شده (جلسات + جزوات)
  let grounding = ''
  if (student.id) {
    const [due, chatScope] = await Promise.all([
      db.vocabCard.findMany({
        where: { studentId: student.id, nextReviewAt: { lte: new Date() } },
        orderBy: { nextReviewAt: 'asc' }, take: 5, select: { front: true, back: true },
      }),
      buildChatScope(student.id).catch(() => ''),
    ])
    if (due.length) {
      grounding += `\nواژه‌های مرورِ امروزِ این شاگرد (اگر مرتبط شد طبیعی از آن‌ها استفاده کن): ${due.map((c) => `${c.front} (${c.back})`).join('، ')}`
    }
    if (chatScope) grounding += `\n${chatScope}`
  }

  const system =
    mode === 'conversation'
      ? `${BASE_ES}\nالان در حالت «شبیه‌ساز مکالمه» هستی: با شاگرد ${student.name} به اسپانیایی گفتگو کن (سطح ${level})، طبیعی و کوتاه (۲-۴ جمله)، آخر هر پیام ترجمهٔ فارسی جملهٔ خودت را در پرانتز بیاور. غلط‌های او را خیلی کوتاه فقط اگر مهم بود اصلاح کن. موضوع را با سؤال باز نگه دار. هرگز نقش‌ات را عوض نکن و از قالب خارج نشو.${grounding}`
      : `${BASE_ES}\nالان «معلم خصوصی هوشمند» این شاگرد هستی (سطح ${level}): توضیح‌ها را به زبان سؤالِ شاگرد بده (اگر فارسی پرسید، توضیح فارسی؛ اگر اسپانیایی پرسید، اسپانیایی ساده). گرامر را با مثال ساده توضیح بده، مثال‌های اسپانیایی را با ترجمهٔ فارسی بیاور و در پایان یک تمرین کوچک پیشنهاد کن. اگر سؤال خارج از حوزهٔ زبان/درس بود، مودبانه به موضوع یادگیری برگردان.${grounding}`

  // حافظهٔ سرور + حافظهٔ کلاینت (آخرین‌ها برنده‌اند)
  const merged = [...mem, ...history.slice(-8)]
  let reply = await aiComplete(
    [{ role: 'system', content: system }, ...merged.slice(-14)],
    { temperature: mode === 'conversation' ? 0.85 : 0.7 }
  )

  // ——— لایهٔ دفاعی گفتگو (نسخهٔ ۱۰): اسکن قطعی + یک بازنویسی اصلاحی + حذف جملهٔ متخلف ———
  const lastUser = history.at(-1)?.content || ''
  if (student.id) {
    try {
      const scope = await buildStudentScope(student.id, null)
      if (scope && !scope.scopeEmpty) {
        const findings = scanOutOfScopeSpanish(reply, lastUser, scope.tenseStatus)
        if (findings.length) {
          const fixSystem = system + `\n\n⛔ هشدار: پاسخ قبلی‌ات به مبحث تدریس‌نشده اشاره کرد: ${findings.map((f) => `${f.tenseFa} (${f.tokens.slice(0, 3).join('، ')})`).join('؛ ')}. همان پاسخ را — با همان لحن و همان طول — بدون هیچ اشاره، آموزش، تصحیح، تحسین یا تمرینی برای این ساختارها بازنویسی کن. اگر شاگرد خودش دربارهٔ همان پرسیده، فقط بگو این مبحث در جلسات بعدی آموزش داده می‌شود.`
          const retry = await aiComplete(
            [{ role: 'system', content: fixSystem }, ...merged.slice(-14)],
            { temperature: 0.4 }
          )
          reply = scanOutOfScopeSpanish(retry, lastUser, scope.tenseStatus).length
            ? stripOutOfScopeSentences(retry, scope.tenseStatus) || reply
            : retry
        }
      }
    } catch { /* دفاع گفتگو نباید جریان را بشکند */ }
  }

  if (opts.saveMemory !== false) {
    const lastUserSaved = history.at(-1)?.content
    if (lastUserSaved) await saveMemory({ studentId: student.id ?? null, chatId: opts.chatId ?? null, role: 'user', mode, content: lastUserSaved })
    await saveMemory({ studentId: student.id ?? null, chatId: opts.chatId ?? null, role: 'assistant', mode, content: reply })
  }
  void teacherId
  return reply
}

/** گفتگوی استاد با دستیارِ همکار (کوپایلوت) — برنامه‌ریزی، تحلیل، پیش‌نویس پیام */
export async function teacherChat(
  teacher: { id: string; name: string },
  history: ChatMessage[],
  opts: { saveMemory?: boolean } = {}
): Promise<string> {
  const mem = await loadMemory({ teacherId: teacher.id, take: 10 })

  // زمینهٔ کلی کلاس‌ها: نگاه یک‌خطی به همهٔ شاگردها
  const students = await db.student.findMany({
    where: { archived: false },
    select: { id: true, name: true, level: true, sessions: { orderBy: { date: 'desc' }, take: 1, select: { date: true, topics: true } }, tasks: { where: { status: 'pending' }, select: { id: true } } },
    take: 30,
  })
  const overview = students.length
    ? students.map((s) => {
        const last = s.sessions[0]
        const daysSince = last ? Math.floor((Date.now() - new Date(last.date).getTime()) / 86400_000) : null
        const urgent = (daysSince != null && daysSince >= 14) || s.tasks.length >= 3
        return `${s.name} (${s.level || '—'})${last ? ` آخرین درس: «${last.topics}»` : ' بدون جلسه'}${s.tasks.length ? ` | ${s.tasks.length} تکلیف باز` : ''}${urgent ? ' ⚠️نیازمند توجه' : ''}`
      }).join('؛ ')
    : 'هنوز شاگردی ثبت نشده'

  const system = `${BASE_ES}\nالان «دستیارِ همکار استاد» هستی به نام دفتر کلاس. استاد ${teacher.name} با تو مشورت می‌کند: برنامه‌ریزی درس، ایدهٔ فعالیت کلاسی، تحلیل وضعیت شاگردها، پیش‌نویس پیام به شاگرد/والد. جواب‌های کوتاه، عملی و ساخت‌یافته بده (از فهرست و تیتر استفاده کن). به داده‌های واقعی کلاس اشاره کن.\nوضعیت فعلی شاگردها: ${overview}`

  const merged = [...mem, ...history.slice(-8)]
  const reply = await aiComplete(
    [{ role: 'system', content: system }, ...merged.slice(-14)],
    { temperature: 0.7, maxTokens: 1600 }
  )

  if (opts.saveMemory !== false) {
    const lastUser = history.at(-1)?.content
    if (lastUser) await saveMemory({ teacherId: teacher.id, role: 'user', mode: 'copilot', content: lastUser })
    await saveMemory({ teacherId: teacher.id, role: 'assistant', mode: 'copilot', content: reply })
  }
  return reply
}

// ————————————————————————————————————————————————
//  مولدها — نسخهٔ ۶ (۳۰ قابلیت)
// ————————————————————————————————————————————————

export async function genLessonPlan(topics: string, level: string, durationMin: number, teacherId?: string) {
  return runAIJob({
    kind: 'lesson_plan',
    teacherId,
    system: BASE_ES,
    prompt: `برای یک جلسهٔ خصوصی ${durationMin} دقیقه‌ای زبان اسپانیایی در سطح ${level} با موضوعات «${topics}» یک طرح درس کامل فارسی بنویس با این بخش‌ها: ۱) اهداف یادگیری ۲) گرم‌کردن (۵-۱۰ دقیقه) ۳) بخش اصلی با تایم‌بندی دقیقه‌ای ۴) تمرین تعاملی ۵) تکلیف خروجی ۶) معیار سنجش. عملی و قابل اجرا باشد.`,
    temperature: 0.6,
  })
}

/** یادداشت مشورتیِ محدوده برای مولدهای استاد (نسخهٔ ۱۰) — قصد صریح استاد همیشه محترم است */
async function scopeAdvisoryNote(studentId: string | null | undefined, teacherId?: string | null): Promise<string> {
  if (!studentId) return ''
  try {
    const scope = await buildStudentScope(studentId, teacherId ?? null)
    if (!scope || (!scope.sessions.length && !scope.handouts.length)) return ''
    const taught = scope.allowedTopics.slice(0, 8).join('؛ ')
    const forbidden = scope.forbiddenTenses.length ? scope.forbiddenTenses.map((t) => t.fa).join('، ') : ''
    return [
      `\nاین تمرین‌ها برای شاگرد مشخصی است. مباحث تدریس‌شدهٔ او (اولویت با این‌ها): ${taught || '—'}`,
      forbidden ? `مباحثی که هنوز به این شاگرد تدریس نشده و تمرین ازشان نساز مگر اینکه موضوع درخواستیِ استاد صریحاً همین باشد — در آن صورت یک خط یادداشت کن که این مبحث هنوز تدریس نشده: ${forbidden}` : '',
    ].filter(Boolean).join('\n')
  } catch {
    return ''
  }
}

export async function genExercises(topic: string, level: string, count: number, teacherId?: string, studentId?: string | null) {
  const scopeNote = await scopeAdvisoryNote(studentId, teacherId)
  return runAIJob({
    kind: 'exercise',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `${count} تمرین متنوع زبان اسپانیایی سطح ${level} دربارهٔ «${topic}» بساز. ترکیبی از: جای خالی، ترجمه، تشکیل جمله و گفتاری. هر تمرین شماره داشته باشد و پاسخ درست را آخرِ کار جدا بیاور.${scopeNote}`,
    temperature: 0.7,
  })
}

export async function genExamQuestions(taughtTopics: string, level: string, count: number, teacherId?: string) {
  return runAIJob({
    kind: 'exam_gen',
    teacherId,
    system: BASE_ES,
    action: 'questions',
    prompt: `از محتوای تدریس‌شدهٔ «${taughtTopics}» در سطح ${level}، ${count} سؤال آزمون بساز. فقط JSON خروجی بده، بدون هیچ متن دیگری، با این قالب:
[{"type":"mc","text":"متن سؤال (اسپانیایی)","options":["گزینه ۱","گزینه ۲","گزینه ۳","گزینه ۴"],"answer":"0","explanation":"توضیح فارسی","category":"grammar"}]
- type فقط: mc (چندگزینه‌ای) یا tf (درست/غلط؛ options خالی و answer یکی از "درست"/"غلط") یا blank (جای خالی؛ answer خود واژه/عبارت درست)
- answer برای mc ایندکس عددی گزینهٔ درست از ۰ است.
- category یکی از: vocab | grammar | reading | listening | culture`,
    temperature: 0.5,
  })
}

export async function genFlashcards(topic: string, level: string, count: number, teacherId?: string, studentId?: string | null) {
  const scopeNote = await scopeAdvisoryNote(studentId, teacherId)
  return runAIJob({
    kind: 'flashcards',
    teacherId,
    studentId,
    system: BASE_ES,
    action: 'flashcards',
    prompt: `${count} فلش‌کارت واژگان اسپانیایی سطح ${level} دربارهٔ «${topic}» بساز. فقط JSON خروجی بده بدون متن اضافه:
[{"front":"واژهٔ اسپانیایی","back":"معنی فارسی","example":"یک جملهٔ نمونۀ اسپانیایی با همین واژه"}]${scopeNote ? `\n${scopeNote}` : ''}`,
    temperature: 0.6,
  })
}

// ——— قواعد طلایی محدوده — مشترک بین فیدبک روزانه/نوشتار/مکالمه (نسخهٔ ۱۰) ———
const SCOPE_SYSTEM_RULES = `⛔ قوانین طلایی محدوده (SCOPE) — بالاتر از هر قاعدهٔ دیگری؛ بدون استثنا و بدون تعارف:
۱) تنها منبع قضاوت: فهرست جلسات و جزوه‌هایی که در ادامه می‌بینی — این‌ها فقط و فقط مال همین شاگردند. هر ساختار گرامری، زمان/صرف فعل یا واژه‌ای که آنجا نیست یعنی هنوز به این شاگرد آموزش داده نشده.
۲) مبحث تدریس‌نشده را به هیچ شکلی آموزش نده، تصحیح نکن، توضیح نده، تحسین نکن و در تمرین پیشنهادی نیاور — حتی اگر شاگرد خودش در متنش از آن استفاده کرده باشد و حتی اگر استفاده‌اش غلط باشد. در جدول غلط‌ها هم نیاور و «نسخهٔ درستِ» آن ساختار را هم به‌عنوان پیشنهاد ننویس.
۳) اگر شاگرد چیزی خارج از فهرست نوشت: در notTaughtNote حداکثر یک جملهٔ کوتاه و بدون اصطلاح فنی بنویس که برخی ساختارهای متنش مال جلسات آینده است و فعلاً تمرکزش روی جزوات فعلی باشد. نام زمان/قاعده را نیاور و هیچ اصلاحی برای آن ساختار پیشنهاد نکن.
۴) هر اصلاح و هر نکتهٔ آموزشی باید به منبعش استناد کند: نام جزوه یا موضوع جلسه را صریح بنویس («طبق جزوهٔ X» / «همان‌طور که در جلسهٔ … یاد گرفتی»).
۵) ارزیابی غنای واژگان فقط نسبت به واژه‌های موجود در جزوه‌ها، جلسات و تکالیف خودش.
۶) دانش عمومی‌ات فقط برای تشخیصِ داخل/خارج بودن محدوده به کار می‌آید؛ هیچ محتوای آموزشیِ خارج از منابع وارد فیدبک نکن — حتی اگر مفید به نظر برسد.
۷) املاء و آکسان همیشه قابل تصحیح است (dia→día، espanol→español، que→qué در جملهٔ پرسشی) — این‌ها به تدریس‌نشده بودنِ گرامر ربطی ندارند.`

/** ساخت بلوک محدوده + نیازها برای پرامپت‌های تصحیح (نوشتار/مکالمه) */
async function buildScopeAndNeeds(
  studentId: string | null | undefined,
  teacherId: string | null | undefined,
): Promise<{ scope: StudentScope | null; scopeBlock: string; needsBlock: string }> {
  if (!studentId) return { scope: null, scopeBlock: '', needsBlock: '' }
  let scope: StudentScope | null = null
  let needsBlock = ''
  try {
    scope = await buildStudentScope(studentId, teacherId ?? null)
  } catch { /* محدوده نباید جریان را بشکند */ }
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) needsBlock = `\n\n${needs.block}`
  } catch { /* نیازها نباید جریان را بشکند */ }
  let scopeBlock = ''
  if (scope && (scope.sessions.length || scope.handouts.length)) {
    const lines = [
      scope.sessions.length ? `— جلسات این شاگرد: ${scope.sessions.slice(0, 8).map((x) => x.topics).join('؛ ')}` : '',
      scope.handouts.length ? `— جزوه‌های تدریس‌شده به او: ${scope.handouts.slice(0, 6).map((h) => `«${h.title}»`).join('؛ ')}` : '',
      scope.forbiddenTenses.length ? `— مباحث تدریس‌نشده (ممنوع — تصحیح/آموزش/تحسین/تمرین ممنوع): ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}` : '',
    ].filter(Boolean)
    if (lines.length) {
      scopeBlock = [
        '',
        'محدودهٔ تدریس‌شدهٔ این شاگرد — فقط غلط‌های داخل همین محدوده را تصحیح کن:',
        ...lines,
        'قاعده: ساختار یا واژه‌ای که اینجا نیست یعنی هنوز تدریس نشده — آن را آموزش یا تصحیح نکن؛ حداکثر یک جملهٔ کوتاه که در جلسات بعدی آموزش داده می‌شود. املاء/آکسان همیشه قابل تصحیح است.',
      ].join('\n')
    }
  }
  return { scope, scopeBlock, needsBlock }
}

/** خروجی ساخت‌یافتهٔ تصحیح نوشتار (نسخهٔ ۱۰) */
interface WritingFeedbackJson {
  score?: number
  corrections?: { wrong?: string; right?: string; why?: string; type?: string; source?: string }[]
  strengths?: string[]
  upgradeTips?: string[]
  rewrite?: string
  notTaughtNote?: string
}

function assembleWritingFeedback(d: WritingFeedbackJson, rawOutput: string): { score: number | null; feedback: string } {
  const hasScore = d.score != null && Number.isFinite(Number(d.score))
  const score = hasScore ? Math.max(0, Math.min(20, Math.round(Number(d.score)))) : null
  const sections: string[] = []
  if (score != null) sections.push(`نمرهٔ نوشتار: ${score} از ۲۰`)

  const corrections = (Array.isArray(d.corrections) ? d.corrections : [])
    .filter((c) => c && c.wrong && c.right)
    .slice(0, 8)
  if (corrections.length) {
    sections.push([
      'غلط‌ها (فقط از آموخته‌های تدریس‌شده):',
      ...corrections.map((c) =>
        `• «${stripHtml(c.wrong).slice(0, 120)}» ← «${stripHtml(c.right).slice(0, 120)}» — ${stripHtml(c.why).slice(0, 200)}${c.type ? ` (${stripHtml(c.type).slice(0, 20)})` : ''}${c.source ? ` | منبع: ${stripHtml(c.source).slice(0, 120)}` : ''}`,
      ),
    ].join('\n'))
  }

  const strengths = (Array.isArray(d.strengths) ? d.strengths : []).filter(Boolean).slice(0, 3)
  if (strengths.length) sections.push(`نقاط قوت:\n${strengths.map((s) => `• ${stripHtml(s).slice(0, 200)}`).join('\n')}`)

  const upgrades = (Array.isArray(d.upgradeTips) ? d.upgradeTips : []).filter(Boolean).slice(0, 3)
  if (upgrades.length) sections.push(`برای ارتقا (فقط از آموخته‌هایت):\n${upgrades.map((s) => `• ${stripHtml(s).slice(0, 220)}`).join('\n')}`)

  if (d.notTaughtNote?.trim()) sections.push(`📌 ${stripHtml(d.notTaughtNote).trim().slice(0, 220)}`)

  if (d.rewrite?.trim()) sections.push(`نسخهٔ بازنویسی‌شده (فقط با ساختارهای تدریس‌شده):\n${stripHtml(d.rewrite).trim().slice(0, 2500)}`)

  let feedback = sections.join('\n\n').trim()
  if (!corrections.length && !strengths.length && !d.rewrite?.trim()) {
    feedback = feedback || rawOutput.trim().slice(0, 4000)
  }
  return { score, feedback }
}

/**
 * تصحیح نوشتار — نسخهٔ ۱۰: خروجی ساخت‌یافتهٔ JSON + فیلتر قطعی تصحیح‌ها
 * + ممیزی مشروط (فقط وقتی اسکنر سرنخ پیدا کند) + نیازهای واقعی شاگرد.
 */
export async function correctWriting(text: string, level: string, teacherId?: string | null, studentId?: string | null) {
  const { scope, scopeBlock, needsBlock } = await buildScopeAndNeeds(studentId, teacherId)

  const r = await aiJson<WritingFeedbackJson>({
    kind: 'writing',
    teacherId,
    studentId,
    system: `${BASE_ES}\n\nالان «استاد خصوصی» این شاگرد هستی که متن نوشتاری‌اش را تصحیح و ارزیابی می‌کنی.\n\n${SCOPE_SYSTEM_RULES}\n\nفقط JSON خروجی بده. لحن: گرم، دقیق، حرفه‌ای. توضیح‌ها فارسی؛ مثال‌های اسپانیایی با املای درست و آکسان‌های لازم.`,
    schemaHint: '{"score":16,"corrections":[{"wrong":"بخش غلط متن شاگرد","right":"نسخهٔ درست","why":"توضیح کوتاه فارسی","type":"گرامر|املاء|واژگان","source":"جزوهٔ X / جلسهٔ Y"}],"strengths":["نقطهٔ قوت ۱"],"upgradeTips":["پیشنهاد ارتقا فقط از محدودهٔ تدریس‌شده"],"rewrite":"کل متن بازنویسی‌شده — فقط با ساختارهای تدریس‌شده","notTaughtNote":"فقط اگر ساختار تدریس‌نشده‌ای در متنش هست: یک جملهٔ کوتاه بدون نام قاعده، وگرنه خالی"}',
    prompt: `این متن اسپانیایی شاگردِ سطح ${level} را تصحیح کن:\n\n"""${text}"""\n${scopeBlock}${needsBlock}\n\nفیدبک را به‌صورت JSON با این اجزا بساز:\n• score: نمرهٔ نوشتار از ۲۰ (عدد صحیح). استفاده از مبحث تدریس‌نشده نه امتیاز می‌آورد نه جریمه — اصلاً وارد ارزیابی نشود.\n• corrections: فقط غلط‌های مربوط به ساختارها و واژه‌های تدریس‌شده (حداکثر ۸ مورد، از مهم‌ترین). هر مورد wrong (عیناً از متن شاگرد)، right (نسخهٔ درست — فقط با ساختارهای تدریس‌شده)، why، type و source (نام جزوه یا جلسه). اگر غلطی از آموخته‌ها پیدا نشد، آرایه را خالی بگذار.\n• strengths: ۱-۳ نقطهٔ قوت واقعی متن.\n• upgradeTips: ۱-۳ پیشنهاد فقط از محدودهٔ تدریس‌شده.\n• rewrite: کل متن را با ساختارهای «فقط تدریس‌شده» بازنویسی کن — جمله‌هایی که مال مباحث تدریس‌نشده‌اند را به ساختار حاضر بازگردان یا حذف کن.\n• notTaughtNote: فقط اگر ساختار تدریس‌نشده‌ای به‌کار برده — یک جملهٔ کوتاه محترمانه بدون نام‌بردن از قاعده/زمان؛ وگرنه خالی.`,
    temperature: 0.3,
    maxTokens: 2400,
  })

  // ——— فیلتر قطعی (کد، نه AI): ردیف تصحیحی که ساختار تدریس‌نشده دارد کامل حذف می‌شود ———
  if (scope && Array.isArray(r.data.corrections)) {
    r.data.corrections = r.data.corrections.filter((cc) => {
      if (!cc || !cc.wrong || !cc.right) return true
      const blob = `${cc.wrong} ${cc.right} ${cc.why || ''}`
      return scanOutOfScopeSpanish(blob, text, scope.tenseStatus).length === 0
    })
  }

  let { score, feedback } = assembleWritingFeedback(r.data, r.output)

  // ——— ممیزی مشروط (نسخهٔ ۱۰): فقط وقتی اسکنر سرنخ پیدا کرد ———
  if (scope) {
    try {
      const findings = scanOutOfScopeSpanish(feedback, text, scope.tenseStatus)
      if (findings.length) {
        const audit = await auditDailyFeedback(feedback, scopeDigestOf(scope), findings, {
          teacherId, studentId, subject: 'تصحیح نوشتارِ',
        })
        if (audit.revised && audit.revised !== feedback) feedback = audit.revised
        if (audit.score != null && score != null) score = audit.score
      }
    } catch { /* ممیزی نباید جریان را بشکند */ }
  }

  void score // نمره داخل متن مونتاژ شده است
  return { id: r.id, output: feedback }
}

export async function analyzeGrammar(mistakes: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'grammar',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `این اشتباهات پرتکرار شاگرد را تحلیل کن:
"""${mistakes}"""
برای هر الگوی خطا: عنوان الگو، سه مثال از خطاهای داده‌شده، قاعدهٔ درست، و یک تمرین اصلاحی کوتاه. در پایان سه توصیهٔ کلیدی فارسی بنویس.`,
    temperature: 0.4,
  })
}

/** خروجی ساخت‌یافتهٔ بازخورد مکالمه (نسخهٔ ۱۰) */
interface SpeakingFeedbackJson {
  score?: number
  fluency?: string
  corrections?: { wrong?: string; right?: string; why?: string; type?: string; source?: string }[]
  vocabNote?: string
  practice?: string[]
  notTaughtNote?: string
}

function assembleSpeakingFeedback(d: SpeakingFeedbackJson, rawOutput: string): { score: number | null; feedback: string } {
  const hasScore = d.score != null && Number.isFinite(Number(d.score))
  const score = hasScore ? Math.max(0, Math.min(20, Math.round(Number(d.score)))) : null
  const sections: string[] = []
  if (score != null) sections.push(`نمرهٔ مکالمه: ${score} از ۲۰`)
  if (d.fluency?.trim()) sections.push(`روانی و بیان: ${stripHtml(d.fluency).trim().slice(0, 350)}`)

  const corrections = (Array.isArray(d.corrections) ? d.corrections : [])
    .filter((c) => c && c.wrong && c.right)
    .slice(0, 6)
  if (corrections.length) {
    sections.push([
      'غلط‌های گفتاری (فقط از آموخته‌های تدریس‌شده):',
      ...corrections.map((c) =>
        `• «${stripHtml(c.wrong).slice(0, 120)}» ← «${stripHtml(c.right).slice(0, 120)}» — ${stripHtml(c.why).slice(0, 200)}${c.source ? ` | منبع: ${stripHtml(c.source).slice(0, 120)}` : ''}`,
      ),
    ].join('\n'))
  }

  if (d.vocabNote?.trim()) sections.push(`غنای واژگان (نسبت به جزوه‌ها/جلسات خودش): ${stripHtml(d.vocabNote).trim().slice(0, 350)}`)

  const practice = (Array.isArray(d.practice) ? d.practice : []).filter(Boolean).slice(0, 3)
  if (practice.length) sections.push(`تمرین هدفمند (فقط از محدودهٔ تدریس‌شده):\n${practice.map((s) => `• ${stripHtml(s).slice(0, 220)}`).join('\n')}`)

  if (d.notTaughtNote?.trim()) sections.push(`📌 ${stripHtml(d.notTaughtNote).trim().slice(0, 220)}`)

  let feedback = sections.join('\n\n').trim()
  if (!corrections.length && !practice.length && !d.fluency?.trim()) {
    feedback = feedback || rawOutput.trim().slice(0, 4000)
  }
  return { score, feedback }
}

/**
 * بازخورد گفتار — نسخهٔ ۱۰: خروجی ساخت‌یافتهٔ JSON + فیلتر قطعی + ممیزی مشروط
 * + نیازهای واقعی شاگرد (الگوهای خطای تکرارشونده در تمرین‌ها لحاظ می‌شود).
 */
export async function speakingFeedback(transcript: string, level: string, teacherId?: string | null, studentId?: string | null) {
  const { scope, scopeBlock, needsBlock } = await buildScopeAndNeeds(studentId, teacherId)

  const r = await aiJson<SpeakingFeedbackJson>({
    kind: 'speaking',
    teacherId,
    studentId,
    system: `${BASE_ES}\n\nالان «استاد خصوصی» این شاگرد هستی که تمرین مکالمه‌اش را (متنِ پیاده‌شدهٔ گفتار) ارزیابی می‌کنی.\n\n${SCOPE_SYSTEM_RULES}\n\nفقط JSON خروجی بده. لحن: گرم، دقیق، حرفه‌ای. توضیح‌ها فارسی.`,
    schemaHint: '{"score":15,"fluency":"ارزیابی روانی و بیان ۱-۲ جمله","corrections":[{"wrong":"بخش غلط","right":"نسخهٔ درست","why":"توضیح کوتاه","type":"گرامر|املاء|واژگان|تلفظ","source":"جزوهٔ X / جلسهٔ Y"}],"vocabNote":"غنای واژگان نسبت به جزوه‌های خودش","practice":["تمرین هدفمند ۱ — اسپانیایی + ترجمهٔ فارسی"],"notTaughtNote":"فقط اگر ساختار تدریس‌نشده‌ای در گفتارش هست: یک جملهٔ کوتاه، وگرنه خالی"}',
    prompt: `این متنِ پیاده‌شدهٔ گفتار شاگردِ سطح ${level} در تمرین مکالمهٔ اسپانیایی است:\n\n"""${transcript}"""\n${scopeBlock}${needsBlock}\n\nارزیابی را به‌صورت JSON با این اجزا بساز:\n• score: نمرهٔ مکالمه از ۲۰ (عدد صحیح). استفاده از مبحث تدریس‌نشده نه امتیاز می‌آورد نه جریمه — اصلاً وارد ارزیابی نشود.\n• fluency: روانی و بیان (از متن استنباط‌شده) در ۱-۲ جمله.\n• corrections: فقط غلط‌های ساختارها و واژه‌های تدریس‌شده (حداکثر ۶ مورد) با source (نام جزوه یا جلسه).\n• vocabNote: غنای واژگان فقط نسبت به جزوه‌ها/جلسات خودش.\n• practice: ۲-۳ تمرین هدفمند برای نقاط ضعف — فقط از محدودهٔ تدریس‌شده، هر کدام اسپانیایی + ترجمهٔ فارسی.\n• notTaughtNote: فقط اگر ساختار تدریس‌نشده‌ای به‌کار برده — یک جملهٔ کوتاه بدون نام قاعده؛ وگرنه خالی.`,
    temperature: 0.4,
    maxTokens: 1800,
  })

  // ——— فیلتر قطعی تصحیح‌ها ———
  if (scope && Array.isArray(r.data.corrections)) {
    r.data.corrections = r.data.corrections.filter((cc) => {
      if (!cc || !cc.wrong || !cc.right) return true
      const blob = `${cc.wrong} ${cc.right} ${cc.why || ''}`
      return scanOutOfScopeSpanish(blob, transcript, scope.tenseStatus).length === 0
    })
  }

  let { score, feedback } = assembleSpeakingFeedback(r.data, r.output)

  // ——— ممیزی مشروط ———
  if (scope) {
    try {
      const findings = scanOutOfScopeSpanish(feedback, transcript, scope.tenseStatus)
      if (findings.length) {
        const audit = await auditDailyFeedback(feedback, scopeDigestOf(scope), findings, {
          teacherId, studentId, subject: 'بازخورد گفتارِ',
        })
        if (audit.revised && audit.revised !== feedback) feedback = audit.revised
        if (audit.score != null && score != null) score = audit.score
      }
    } catch { /* ممیزی نباید جریان را بشکند */ }
  }

  void score
  return { id: r.id, output: feedback }
}

export async function summarizeSession(topics: string, notes: string | null, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'summary',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `این جلسهٔ کلاس را در حداکثر ۵ خط خلاصه کن (فارسی، برای بایگانی استاد): موضوعات: ${topics}؛ یادداشت استاد: ${notes || '—'}. نقاط قوت و اکشنِ جلسهٔ بعد را ذکر کن.`,
    temperature: 0.4,
  })
}

export async function genParentReport(data: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'parent_report',
    teacherId,
    studentId,
    system: BASE_ES,
    action: 'parent_report',
    prompt: `برای والدین یک شاگرد این گزارش کوتاه، محترمانه و انگیزشی به فارسی بنویس (حداکثر ۱۲ خط، با یک پیشنهاد برای خانه). داده‌ها:
${data}
قالب: سلام و احترام ← وضعیت کلی ← پیشرفت‌ها ← نقاط قابل بهبود ← پیام پایانی مثبت.`,
    temperature: 0.6,
  })
}

export async function nextLessonSuggestion(context: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'next_lesson',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `با توجه به این وضعیت شاگرد، محتوای پیشنهادی جلسهٔ بعد را پیشنهاد بده (فارسی، حداکثر ۸ خط با سه گزینهٔ مشخص):
${context}`,
    temperature: 0.6,
  })
}

export async function trendAnalysis(context: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'trend',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `روند یادگیری این شاگرد را تحلیل کن (فارسی): وضعیت روند (صعودی/ثابت/نزولی)، سه بینش کلیدی از داده‌ها، و دو پیشنهاد عملی. داده‌ها:
${context}`,
    temperature: 0.4,
  })
}

export async function dropoutRisk(context: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'dropout',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `احتمال افت/ریزش این شاگرد را ارزیابی کن (فارسی). خروجی: سطح ریسک (کم/متوسط/بالا) + سه دلیل از داده‌ها + دو اقدام پیشگیرانهٔ مشخص. داده‌ها:
${context}`,
    temperature: 0.3,
  })
}

export async function translateText(text: string, direction: 'es2fa' | 'fa2es', teacherId?: string) {
  return runAIJob({
    kind: 'translate',
    teacherId,
    system: 'تو مترجم حرفه‌ای اسپانیایی-فارسی هستی. فقط ترجمه بده، بدون توضیح اضافه. معادل‌های محاوره‌ای و طبیعی انتخاب کن.',
    prompt: direction === 'es2fa' ? `به فارسی ترجمه کن:\n${text}` : `به اسپانیایی ترجمه کن:\n${text}`,
    temperature: 0.3,
  })
}

export async function genContent(topic: string, type: string, level: string, teacherId?: string) {
  return runAIJob({
    kind: 'content',
    teacherId,
    system: BASE_ES,
    prompt: `یک ${type} آموزشی اسپانیایی برای سطح ${level} دربارهٔ «${topic}» تولید کن. فارسی توضیح بده، مثال‌ها اسپانیایی با ترجمهٔ فارسی.`,
    temperature: 0.8,
  })
}

export async function analyzeStudent(context: string, teacherId?: string, studentId?: string | null) {
  const out = await runAIJob({
    kind: 'analysis',
    teacherId,
    studentId,
    system: BASE_ES,
    action: 'analysis',
    prompt: `پروفایل یادگیری این شاگرد را تحلیل کن. فقط JSON معتبر خروجی بده بدون متن اضافه:
{"strengths":["..."],"weaknesses":["..."],"motivation":"بالا|متوسط|پایین + یک جمله توضیح","learningSpeed":"سریع|متوسط|کند","learningStyle":"visual|auditory|reading|kinesthetic","engagement":"...","mistakePatterns":["..."],"recommendations":["..."]}
داده‌ها:
${context}`,
    temperature: 0.4,
  })
  return out
}

// ————————— مولدهای جدید نسخهٔ ۶ —————————

/** سرفصل دورهٔ چندجلسه‌ای (ترم) — برنامهٔ کامل ۴ تا ۱۲ جلسه */
export async function genCurriculum(goal: string, level: string, sessions: number, teacherId?: string) {
  return runAIJob({
    kind: 'curriculum',
    teacherId,
    system: BASE_ES,
    prompt: `یک سرفصل دورهٔ ${sessions} جلسه‌ای زبان اسپانیایی سطح ${level} با هدف «${goal}» طراحی کن (فارسی). برای هر جلسه: عنوان، اهداف (۲ مورد)، محتوای اصلی، تمرین خانگی و معیار پایان جلسه. در پایان مسیر ارزیابی دوره را بنویس.`,
    temperature: 0.6,
    maxTokens: 2500,
  })
}

/** سناریوی نقش‌آفرینی برای تمرین مکالمه */
export async function genRoleplay(scenario: string, level: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'roleplay',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `یک سناریوی نقش‌آفرینی مکالمهٔ اسپانیایی سطح ${level} دربارهٔ «${scenario}» طراحی کن: زمینهٔ داستان، نقش شاگرد، نقش معلم/همبازی، ۸ خط دیالوگ نمونهٔ اول (اسپانیایی + ترجمهٔ فارسی)، ۵ عبارت کلیدی که باید یاد بگیرد، و چالش پایانی. فارسی توضیح بده.`,
    temperature: 0.8,
  })
}

/** نکتهٔ فرهنگی از دنیای اسپانیایی‌زبان */
export async function genCultureNote(topic: string, level: string, teacherId?: string) {
  return runAIJob({
    kind: 'culture',
    teacherId,
    system: BASE_ES,
    prompt: `یک نکتهٔ فرهنگی جذاب و واقعی از کشورهای اسپانیایی‌زبان دربارهٔ «${topic}» بنویس — مناسب سطح ${level}: مقدمهٔ کوتاه فارسی، ۵ نکتهٔ کلیدی، سه واژه/اصطلاح محلی با مثال اسپانیایی و ترجمه، و یک سؤال بحث کلاسی. از کلیشهٔ غلط پرهیز کن.`,
    temperature: 0.8,
  })
}

/** نمره‌دهی هوشمند سؤال تشریحی — JSON نمره + بازخورد */
export async function gradeOpenAnswer(
  question: string,
  modelAnswer: string,
  studentAnswer: string,
  level: string,
  teacherId?: string | null,
  studentId?: string | null
) {
  return aiJson<{ score: number; feedback: string; corrections: string[] }>({
    kind: 'grade_open',
    teacherId,
    studentId,
    action: 'grade',
    system: BASE_ES,
    schemaHint: '{"score": عدد از ۰ تا ۱۰۰, "feedback": "بازخورد فارسی ۲-۳ جمله", "corrections": ["اصلاح ۱", "اصلاح ۲"]}',
    prompt: `سؤال تشریحی آزمون زبان اسپانیایی (سطح ${level}) را تصحیح کن.
سؤال: ${question}
پاسخ نمونه: ${modelAnswer || '—'}
پاسخ شاگرد: ${studentAnswer}
معیار: صحت گرامر و واژگان ۵۰٪، پوشش محتوا ۳۰٪، روانی ۲۰٪. اگر پاسخ خالی یا بی‌ربط بود score صفر.`,
    temperature: 0.3,
    maxTokens: 900,
  })
}

/** تکلیف خودکار از موضوعات جلسه — JSON آیتم‌ها */
export async function genHomeworkFromSession(topics: string, level: string, teacherId?: string, studentId?: string | null) {
  const scopeNote = await scopeAdvisoryNote(studentId, teacherId)
  return aiJson<{ title: string; items: string[] }>({
    kind: 'homework',
    teacherId,
    studentId,
    action: 'homework',
    system: BASE_ES,
    schemaHint: '{"title": "عنوان کوتاه تکلیف", "items": ["آیتم ۱ (اسپانیایی/فارسی)", "حداکثر ۶ آیتم"]}',
    prompt: `برای تثبیت جلسهٔ امروز، یک تکلیف کوتاه سطح ${level} دربارهٔ «${topics}» طراحی کن: ۴ تا ۶ آیتم عملی (تمرین نوشتاری، جمله‌سازی، مرور واژه، شنیداری کوتاه). عنوان کوتاه و فارسی باشد.${scopeNote}`,
    temperature: 0.6,
    maxTokens: 900,
  })
}

/** هضم هفتگی استاد — تصویر کل کلاس */
export async function genTeacherDigest(context: string, teacherId?: string) {
  return runAIJob({
    kind: 'teacher_digest',
    teacherId,
    system: `${BASE_ES}\nتو دستیار مدیریتی یک معلم خصوصی هستی. گزارش هفتگی جمع‌بندی و اولویت‌بندی‌شده بنویس.`,
    prompt: `هضم هفتگی کلاس برای استاد (فارسی، حداکثر ۱۵ خط):
۱) سه خط رویداد مهم هفته ۲) شاگردهای درخشان و چرا ۳) شاگردهای نیازمند توجه و اقدام پیشنهادی ۴) یک پیشنهاد بهبود فرایند تدریس.
داده‌های هفته:
${context}`,
    temperature: 0.5,
    maxTokens: 1600,
  })
}

/** پیام انگیزشی شخصی‌سازی‌شده برای شاگرد */
export async function genMotivation(context: string, occasion: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'motivation',
    teacherId,
    studentId,
    system: `${BASE_ES}\nپیام‌های انگیزشی کوتاه، صمیمی و غیرکلیشه‌ای می‌نویسی؛ حداکثر ۴ خط، با یک واژه یا جملهٔ اسپانیایی انگیزشی.`,
    prompt: `یک پیام انگیزشی برای این شاگرد بنویس — مناسبت: ${occasion}. از داده‌هایش شخصی‌سازی کن ولی فهرست‌وار ننویس:
${context}`,
    temperature: 0.85,
    maxTokens: 600,
  })
}

/** پاسخ محترمانه به درخواست ثبت‌نام (لیست انتظار) */
export async function genWaitlistReply(name: string, status: string, note: string | null, teacherId?: string) {
  return runAIJob({
    kind: 'waitlist_reply',
    teacherId,
    system: 'تو دستیار ارتباط با مشتری یک کلاس خصوصی زبان اسپانیایی هستی. فارسی، گرم و حرفه‌ای؛ حداکثر ۶ خط.',
    prompt: `یک پیام پیگیری برای «${name}» که وضعیتش «${status}» است بنویس. یادداشت استاد: ${note || '—'}. اگر waitlist: صبوری و جایگزین پیشنهادی؛ اگر trial: دعوت به کلاس آزمایشی؛ اگر contacted: پیگیری بعدی.`,
    temperature: 0.7,
    maxTokens: 600,
  })
}

/** خلاصه‌سازی هر متن آموزشی → واژه + سؤال (JSON) */
export async function digestMaterial(text: string, level: string, teacherId?: string) {
  return aiJson<{ summary: string; vocab: { es: string; fa: string }[]; questions: string[] }>({
    kind: 'material',
    teacherId,
    system: BASE_ES,
    schemaHint: '{"summary":"خلاصهٔ فارسی ۳ جمله","vocab":[{"es":"casa","fa":"خانه"}],"questions":["سؤال درک مطلب ۱","سؤال ۲","سؤال ۳"]}',
    prompt: `این متن اسپانیایی سطح ${level} را برای کلاس هضم کن:
"""${text}"""
خلاصهٔ فارسی، ۶ واژهٔ کلیدی با معنی، و ۳ سؤال درک مطلب (اسپانیایی).`,
    temperature: 0.5,
    maxTokens: 1200,
  })
}

/** تمرین آمادگی آزمون DELE/SIELE */
export async function genDelePractice(level: string, skill: string, teacherId?: string) {
  return runAIJob({
    kind: 'dele',
    teacherId,
    system: BASE_ES,
    prompt: `یک بخش تمرین شبیهٔ آزمون رسمی DELE سطح ${level}، مهارت ${skill} طراحی کن: توضیح فارسیِ ساختار بخش (۲ خط)، ۵ آیتم تمرین با فرمت واقعی DELE (اسپانیایی)، پاسخ‌نامه با توضیح، و دو تاکتیک زمان‌بندی.`,
    temperature: 0.6,
    maxTokens: 2000,
  })
}

/** تمرین تلفظ هدفمند بر اساس خطاهای شناسایی‌شده */
export async function genPronunciationDrill(errorPatterns: string, level: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'pronunciation',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `برای شاگرد سطح ${level} که این الگوهای تلفظی را اشتباه می‌گوید: «${errorPatterns}» یک دریل تلفظ طراحی کن: توضیح فارسیِ هر صدا (جای زبان/لب)، ۵ جفت حداقلی (اسپانیایی + راهنمای فارسی تلفظ)، ۳ جملهٔ تمرینی، و روش تمرین روزانهٔ ۵ دقیقه‌ای.`,
    temperature: 0.6,
  })
}

/** تفسیر نتیجهٔ آزمون تعیین سطح → سطح پیشنهادی (JSON) */
export async function interpretPlacement(score: number, bands: string, context: string, teacherId?: string, studentId?: string | null) {
  return aiJson<{ level: string; confidence: 'بالا' | 'متوسط' | 'پایین'; reasons: string[]; advice: string }>({
    kind: 'placement',
    teacherId,
    studentId,
    action: 'placement',
    system: BASE_ES,
    schemaHint: '{"level":"A1|A2|B1|B2|C1","confidence":"بالا|متوسط|پایین","reasons":["دلیل ۱","دلیل ۲"],"advice":"توصیهٔ شروع"}',
    prompt: `نتیجهٔ آزمون تعیین سطح این شاگرد: ${score} از ۱۰۰.
باندهای رسمی آزمون: ${bands || 'A1:0-30، A2:30-50، B1:50-70، B2:70-85، C1:85-100'}
داده‌های زمینه‌ای: ${context}
سطح CEFR نهایی، اطمینان، دلایل و توصیهٔ شروع را JSON بده.`,
    temperature: 0.3,
    maxTokens: 700,
  })
}

/** بازی کلاسی گفتاری */
export async function genBoardGame(topic: string, level: string, players: number, teacherId?: string) {
  return runAIJob({
    kind: 'game',
    teacherId,
    system: BASE_ES,
    prompt: `یک بازی کلاسی گفتاری برای ${players} نفر، سطح ${level}، موضوع «${topic}» طراحی کن: نام بازی، قوانین (۵ مرحله)، نقش‌ها، ۱۰ کارت مأموریت نمونه (اسپانیایی + فارسی)، شرط برد و راه ساده‌سازی برای شاگرد ضعیف‌تر.`,
    temperature: 0.8,
    maxTokens: 1600,
  })
}

/** فعالیت مبتنی بر آهنگ اسپانیایی */
export async function genSongActivity(song: string, level: string, teacherId?: string) {
  return runAIJob({
    kind: 'song',
    teacherId,
    system: BASE_ES,
    prompt: `یک فعالیت شنیداری کلاسی بر اساس آهنگ «${song}» برای سطح ${level} طراحی کن: چرا این آهنگ (۲ خط)، ۵ واژه/اصطلاح کلیدی، تمرین جای‌خالی از بند کورس (اسپانیایی)، ۳ سؤال بحث دربارهٔ مضمون، و نکتهٔ فرهنگی مرتبط.`,
    temperature: 0.8,
    maxTokens: 1400,
  })
}

/** بهبود متن پیام استاد — لحن حرفه‌ای‌تر */
export async function improveText(text: string, tone: string, teacherId?: string) {
  return runAIJob({
    kind: 'improve',
    teacherId,
    system: 'تو ویراستار فارسی حرفه‌ای هستی. متن را با لحن خواسته‌شده بازنویسی کن: روان، محترم، بدون کلیشه و بدون تغییر مفهوم. فقط نسخهٔ نهایی را بده.',
    prompt: `این متن را با لحن «${tone}» بازنویسی کن:\n"""${text}"""`,
    temperature: 0.6,
    maxTokens: 1200,
  })
}

/** بازبینی هوشمند چند شاگرد — چه کسی ریسک دارد؟ (اسکن دسته‌ای) */
export async function batchRiskScan(contexts: string, teacherId?: string) {
  return runAIJob({
    kind: 'batch_risk',
    teacherId,
    system: BASE_ES,
    prompt: `این خلاصهٔ وضعیت همهٔ شاگردها را اسکن کن و فارسی گزارش بده:
${contexts}
۱) جدول اولویت: نام | سطح ریسک (کم/متوسط/بالا) | دلیل یک‌خطی | اقدام پیشنهادی این هفته
۲) سه الگوی مشترک بین شاگردهای پرریسک
۳) یک تصمیم امروزِ استاد.`,
    temperature: 0.4,
    maxTokens: 1800,
  })
}

// ————————————————————————————————————————————————
//  نسخهٔ ۷ — جزوهٔ استاد + متن روزانهٔ شاگرد (diario)
// ————————————————————————————————————————————————

/** یادآور روزانهٔ «متن روزانه بفرست» — پیش‌فرض روشن */
export async function isDiarioNudgeEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('diarioNudge')) !== false
}

export async function setDiarioNudgeEnabled(v: boolean): Promise<void> {
  await setSetting('diarioNudge', v)
}

export type FeedbackStrictness = 'lenient' | 'balanced' | 'strict'

/** سخت‌گیری نمره‌دهی متن روزانه — پیش‌فرض متعادل (نسخهٔ ۹) */
export async function getFeedbackStrictness(): Promise<FeedbackStrictness> {
  const v = await getSetting<FeedbackStrictness>('aiFeedbackStrictness')
  return v === 'lenient' || v === 'strict' ? v : 'balanced'
}

export async function setFeedbackStrictness(v: FeedbackStrictness): Promise<void> {
  await setSetting('aiFeedbackStrictness', v)
}

export interface HandoutAnalysis {
  summary: string
  keyVocab: { es: string; fa: string }[]
  grammarPoints: string[]
  activityIdeas: string[]
  levelFit: string
  /** موضوعات کوتاهِ این جزوه (فارسی) — فهرست «آموخته‌شده» در فیدبک متن روزانه (نسخهٔ ۸) */
  topics: string[]
  /** ساختارهای زمانی/گرامری جزوه با نام استاندارد (نسخهٔ ۹) — مثل "pretérito indefinido"، "futuro" */
  tenses: string[]
}

/** تحلیل ذخیره‌شدهٔ یک جزوه را می‌خواند — تحلیل‌های قدیمی topics ندارند؛ جایگزین: grammarPoints */
export function parseHandoutAnalysis(raw: string | null | undefined): HandoutAnalysis | null {
  if (!raw) return null
  try {
    const p = JSON.parse(raw) as Partial<HandoutAnalysis>
    const grammarPoints = Array.isArray(p.grammarPoints) ? p.grammarPoints.map(String).slice(0, 12) : []
    const keyVocab = Array.isArray(p.keyVocab)
      ? p.keyVocab.filter((v) => v && (v as { es?: string }).es).slice(0, 20)
      : []
    return {
      summary: String(p.summary || ''),
      keyVocab,
      grammarPoints,
      activityIdeas: Array.isArray(p.activityIdeas) ? p.activityIdeas.map(String).slice(0, 6) : [],
      levelFit: String(p.levelFit || ''),
      topics: Array.isArray(p.topics) && p.topics.length
        ? p.topics.map(String).slice(0, 10)
        : grammarPoints.slice(0, 6),
      tenses: Array.isArray(p.tenses) ? p.tenses.map(String).slice(0, 10) : [],
    }
  } catch {
    return null
  }
}

/** تحلیل هوشمند یک جزوه — نسخهٔ ۱۰: جزوه‌های بلند به‌صورت سر+دم تحلیل می‌شوند (میانه حذف) */
export async function analyzeHandoutContent(content: string, title: string, level: string | null, teacherId?: string | null) {
  const body = content.length > 9000
    ? `${content.slice(0, 6500)}\n[…بخشی از میانهٔ جزوه برای کوتاه‌شدن حذف شد…]\n${content.slice(-2000)}`
    : content
  return aiJson<HandoutAnalysis>({
    kind: 'handout_analysis',
    teacherId,
    system: BASE_ES,
    schemaHint: '{"summary":"خلاصهٔ فارسی جزوه در ۳ جمله","topics":["موضوع کوتاه ۱","موضوع ۲"],"tenses":["ساختار زمانی/گرامری با نام استاندارد"],"keyVocab":[{"es":"palabra","fa":"معنی"}],"grammarPoints":["نقطهٔ گرامر ۱ با مثال کوتاه از خود جزوه"],"activityIdeas":["یک فعالیت کلاسی برای این جزوه"],"levelFit":"سطح مناسب این جزوه"}',
    prompt: `این جزوهٔ زبان اسپانیایی استاد را تحلیل کن.
عنوان: «${title}»${level ? ` | سطح هدف: ${level}` : ''}
متن جزوه:
"""${body}"""
تحلیل فارسی با این بخش‌ها:
• summary: خلاصهٔ محتوا در ۳ جمله
• topics: فهرست کوتاه موضوعات/ساختارهایی که این جزوه پوشش می‌دهد — هر کدام یک عبارت کوتاه فارسی مثل «حرف تعریف el/la» یا «فعل ser در حال»؛ فقط چیزهایی که واقعاً در همین جزوه هست، هیچ چیزی که در جزوه نیست نیاور (۴ تا ۸ مورد)
• tenses: ساختارهای زمانی/گرامری همین جزوه با نام استاندارد اسپانیایی — مثل "presente (حال ساده)"، "pretérito perfecto"، "futuro: ir a + infinitivo"؛ فقط ساختارهایی که واقعاً در جزوه آمده، وگرنه خالی بگذار
• keyVocab: ۸ واژهٔ کلیدی اسپانیایی با معنی فارسی — فقط واژه‌های موجود در جزوه
• grammarPoints: نقاط گرامری موجود در جزوه، هرکدام یک خط با مثال کوتاه از خود جزوه
• activityIdeas: دو ایدهٔ فعالیت کلاسی مبتنی بر همین جزوه
• levelFit: سطح CEFR مناسب این محتوا`,
    temperature: 0.4,
    maxTokens: 1600,
  })
}

// ————————————————————————————————————————————————
//  نسخهٔ ۹ — موتور محدودهٔ واقعی هر شاگرد
//  جزوه‌ها و جلساتِ «همین شاگرد» تنها منبع مجاز AI هستند.
// ————————————————————————————————————————————————

/** نرمال‌سازی متن فارسی/اسپانیایی برای مقایسه — حذف نیم‌فاصله/اِعراب + یکسان‌سازی ی/ک و آکسان‌ها */
function normText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u200c\u200f\u200e\u064b-\u0652\u0640]/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[áàâä]/g, 'a').replace(/[éèêë]/g, 'e')
    .replace(/[íìîï]/g, 'i').replace(/[óòôö]/g, 'o').replace(/[úùûü]/g, 'u')
    .replace(/ñ/g, 'n')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** واژه‌های خیلی عمومی — برای استنتاج «این جزوه به این شاگرد تدریس شده» به‌کار نمی‌آیند */
const GENERIC_TOKENS = new Set([
  'فعل', 'فعلها', 'افعال', 'جمله', 'جملات', 'مکالمه', 'مکالمهای', 'مکالماتی', 'واژگان', 'واژه', 'واژهها', 'کلمات', 'کلمه',
  'گرامر', 'ساختار', 'زمان', 'حال', 'سطح', 'آموزش', 'اموزش', 'یادگیری', 'یادگیری', 'تمرین', 'تمرینی', 'مرور', 'جلسه',
  'جلسهای', 'کلاس', 'مبحث', 'درس', 'اول', 'دوم', 'سوم', 'ساده', 'مقدماتی', 'پایه', 'متن', 'سؤال', 'سوال', 'جواب',
  'پاسخ', 'نکته', 'قاعده', 'قواعد', 'مثال', 'مثالها', 'لحن', 'صورت', 'کاربرد', 'بررسی', 'معرفی', 'شروع', 'پایان',
  'presente', 'verbos', 'gramatica', 'vocabulario', 'conversacion', 'ejercicio', 'ejercicios', 'leccion', 'clase',
  'frases', 'palabras', 'espanol', 'español', 'tema', 'temas',
])

/** واژه‌های مشخصِ یک جزوه/موضوع — بدون واژه‌های عمومی */
function extractScopeTokens(t: string): string[] {
  const out = new Set<string>()
  for (const w of normText(t).split(' ')) {
    if (w.length >= 3 && !GENERIC_TOKENS.has(w)) out.add(w)
  }
  return [...out]
}

/** آیا این موضوع (عنوان/برچسب/موضوع جزوه) با کورپوس جلساتِ شاگرد هم‌پوشانی دارد؟ */
function topicMatchesCorpus(t: string, corpus: string): boolean {
  if (!t || !corpus) return false
  const norm = normText(t)
  if (norm.length >= 8 && corpus.includes(norm)) return true
  return extractScopeTokens(t).some((w) => corpus.includes(w))
}

// ————————— فهرست ساختارهای زمانی اسپانیایی —————————

export type TenseKey =
  | 'past_indefinido' | 'past_perfecto' | 'past_imperfecto'
  | 'future' | 'conditional' | 'subjunctive' | 'imperative'

interface TenseDef {
  key: TenseKey
  fa: string
  es: string
  /** نام‌بردن صریحِ مبحث در جلسه/جزوه → تدریس‌شده. سخت‌گیرانه: «جلسهٔ گذشته/آینده» (معنای زمانی، نه گرامری) تعیین نمی‌کند */
  name: RegExp
  /** ارجاع آموزشی در فیدبک — اگر تدریس‌نشده باشد، یافتن این الگو نقض است */
  ref: RegExp
  /** مورفولوژی اسپانیایی — برای اسکن فیدبک و شمارش شواهد در متن جزوه */
  morph?: RegExp
}

/**
 * مرزهای واژه به سبک یونیکد — برخلاف \b استاندارد، حروف دارای آکسان
 * (é, ó, í, á, ñ) را هم بخشی از واژه می‌داند؛ وگرنه «estudié» و «habló»
 * هرگز match نمی‌شوند.
 */
const umorph = (body: string): RegExp =>
  // بدنه در گروه می‌آید تا lookbehind/lookahead روی «همهٔ» بدیل‌ها اعمال شود، نه فقط اولی/آخری
  new RegExp('(?<![\\p{L}\\p{N}])(?:' + body + ')(?![\\p{L}\\p{N}])', 'giu')

/**
 * نسخهٔ ۱۰ — تشخیص زمان‌ها دو سیگنال مستقل دارد:
 *  ۱) name: نام‌بردنِ صریحِ گرامری (فارسی یا اسپانیایی). کلمات دوپهلو
 *     (گذشته/آینده/شرطیِ خالی) فقط وقتی می‌شمارند که در بافت گرامری بیایند —
 *     «جلسهٔ گذشته»، «هفتهٔ آینده» و «el año pasado» دیگر زمان را مجاز نمی‌کنند.
 *  ۲) morph (شمارش شواهد): اگر متن جزوه ۳+ فعلِ صرف‌شده از یک زمان را دارد،
 *     یعنی آن زمان واقعاً در جزوه آمده — حتی اگر اسمش برده نشده باشد.
 * ref برای اسکن فیدبک است: هر ارجاع آموزشی به زمانِ تدریس‌نشده نقض است.
 */
const TENSE_DEFS: TenseDef[] = [
  {
    key: 'past_perfecto', fa: 'گذشتهٔ مرکب (pretérito perfecto)', es: 'pretérito perfecto',
    name: /pret[eé]rito[\s\u200c]*perfecto|perfecto[\s\u200c]*compuesto|presente[\s\u200c]*perfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:مرکب|ترکیبی)|حال[\s\u200c]*کامل|ماضی[\s\u200c]*(?:نزدیک|مرکب)/i,
    ref: /pret[eé]rito[\s\u200c]*perfecto|perfecto[\s\u200c]*compuesto|presente[\s\u200c]*perfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:مرکب|ترکیبی)|حال[\s\u200c]*کامل|ماضی[\s\u200c]*(?:نزدیک|مرکب)/i,
    morph: umorph('(?:he|has|ha|hemos|hab[eé]is|han)\\s+(?:[\\p{L}\\p{N}]+(?:ado|ido)|hecho|visto|dicho|escrito|puesto|abierto|vuelto|muerto|roto|cubierto|resuelto|frito)'),
  },
  {
    key: 'past_indefinido', fa: 'گذشتهٔ ساده (pretérito indefinido)', es: 'pretérito indefinido',
    name: /indefinido|pret[eé]rito(?![\s\u200c]*(?:perfecto|imperfecto))|pasado[\s\u200c]*simple|زمان[\s\u200c]*گذشته|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:ساده|دور|بسیار[\s\u200c]*دور|اطلاعی)|ماضی(?![\s\u200c]*(?:نزدیک|مرکب|استمراری|ناقص))|پریتریتو|پریتوریتو|پرایتوریتو|پرایتریتو/i,
    ref: /indefinido|pret[eé]rito(?![\s\u200c]*(?:perfecto|imperfecto))|pasado[\s\u200c]*simple|زمان[\s\u200c]*گذشته|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:ساده|دور|بسیار[\s\u200c]*دور|اطلاعی)|ماضی(?![\s\u200c]*(?:نزدیک|مرکب|استمراری|ناقص))|پریتریتو|پریتوریتو|پرایتوریتو|پرایتریتو/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:é|ó|í|aste|asteis|aron|ieron|ió|iste|imos|isteis)|(?:fui|fuiste|fue|fuimos|fueron|hice|hiciste|hizo|hicimos|hicieron|tuve|tuviste|tuvo|tuvimos|tuvieron|dije|dijiste|dijo|dijimos|dijeron|estuve|estuviste|estuvo|estuvimos|estuvieron|vine|viniste|vino|vinimos|vinieron|vio|dio|supe|supo|puse|puso|pude|pudo|quise|quiso|traje|trajo|anduve|anduvo|conduje|condujo|traduje|tradujo)'),
  },
  {
    key: 'past_imperfecto', fa: 'گذشتهٔ استمراری (pretérito imperfecto)', es: 'pretérito imperfecto',
    name: /imperfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:استمراری|ناقص|ادامه[\s\u200c]*دار)|ماضی[\s\u200c]*(?:استمراری|ناقص)/i,
    ref: /imperfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:استمراری|ناقص|ادامه[\s\u200c]*دار)|ماضی[\s\u200c]*(?:استمراری|ناقص)/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:aba|abas|ábamos|abais|aban)|(?:era|eras|éramos|eran|iba|ibas|íbamos|iban|ve[ií]a|ve[ií]as|ve[ií]amos|ve[ií]an|hac[ií]a|hac[ií]as|hac[ií]amos|hac[ií]an|dec[ií]a|dec[ií]as|dec[ií]amos|dec[ií]an|ten[ií]a|ten[ií]as|ten[ií]amos|ten[ií]an|estaba|estabas|estábamos|estaban|pod[ií]a|pod[ií]as|pod[ií]amos|pod[ií]an|quer[ií]a|quer[ií]as|quer[ií]amos|quer[ií]an|pon[ií]a|pon[ií]as|pon[ií]amos|pon[ií]an|ven[ií]a|ven[ií]as|ven[ií]amos|ven[ií]an|sab[ií]a|sab[ií]as|sab[ií]amos|sab[ií]an|daba|dabas|dábamos|daban)'),
  },
  {
    key: 'future', fa: 'زمان آینده (futuro)', es: 'futuro',
    name: /futuro|زمان[\s\u200c]*آینده|آینده[\s\u200c]*[ۀٔeی]?\s*(?:ساده|نزدیک)|ir[\s\u200c]*\+[\s\u200c]*a[\s\u200c]*\+|(?:فعل|صرف|گرامر|ساختار)[^\n]{0,8}آینده/i,
    ref: /futuro|زمان[\s\u200c]*آینده|آینده[\s\u200c]*[ۀٔeی]?\s*(?:ساده|نزدیک)|ir[\s\u200c]*a[\s\u200c]*\+|(?:فعل|زمان|صرف|گرامر|ساختار|تمرین|مبحث|قاعده|استفاده)[^\n]{0,12}آینده/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:ré|rás|remos|réis|rán)|será|serán|tendrá|tendrán|hará|harán|irá|irán|vendrá|vendrán|podrá|podrán|querrá|dirá|dirán|sabrá|saldrá|pondrá|(?:voy|vas|va|vamos|vais|van)\\s+a\\s+[\\p{L}\\p{N}]+(?:ar|er|ir)'),
  },
  {
    key: 'conditional', fa: 'زمان شرطی (condicional)', es: 'condicional',
    name: /condicional|جمله[^\n]{0,8}شرطی|زمان[\s\u200c]*شرطی|فعل[\s\u200c]*شرطی/i,
    ref: /condicional|جمله[^\n]{0,8}شرطی|زمان[\s\u200c]*شرطی|فعل[\s\u200c]*شرطی|(?:گرامر|ساختار|تمرین|مبحث|قاعده|استفاده)[^\n]{0,12}شرطی/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:ría|rías|ríamos|ríais|rían)|sería|serían|tendría|tendrían|haría|harían|iría|irían|vendría|vendrían|podría|podrían|querría|diría|dirían|sabría|saldría|pondría'),
  },
  {
    key: 'subjunctive', fa: 'التزامی/ساب‌خوانی (subjuntivo)', es: 'subjuntivo',
    name: /subjuntivo|subj[iu]nt|التزامی|ساب[\s\u200c]*خوان|مضارع[\s\u200c]*التزامی/i,
    ref: /subjuntivo|subj[iu]nt|التزامی|ساب[\s\u200c]*خوان|مضارع[\s\u200c]*التزامی/i,
  },
  {
    key: 'imperative', fa: 'فعل امری (imperativo)', es: 'imperativo',
    name: /imperativo|امری|صورت[\s\u200c]*امر|فعل[\s\u200c]*امر/i,
    ref: /imperativo|امری|صورت[\s\u200c]*امر|فعل[\s\u200c]*امر/i,
  },
]
/** واژه‌های اسپانیایی رایج که ظاهرِ مورفولوژی زمانی دارند ولی فعل نیستند */
const MORPH_STOPWORDS = new Set([
  'sí', 'aquí', 'así', 'allí', 'allá', 'más', 'quién', 'qué', 'cuál', 'cuándo', 'dónde', 'cómo', 'porqué',
  'además', 'jamás', 'atrás', 'quizá', 'quizás', 'café', 'después', 'según', 'está', 'estás', 'están',
  'estoy', 'sé', 'dé', 'té', 'bebé', 'francés', 'inglés', 'japonés', 'portugués', 'chino', 'holandés',
  'cordobés', 'cortés', 'montés', 'veintitrés', 'trece', 'quince', 'veinte', 'nueve', 'diecinueve',
  'mientras', 'también', 'quizás', 'luego', 'ya', 'ahora',
])

/** نتیجهٔ اسکنر قطعی — «در فیدبک به مبحث تدریس‌نشده اشاره شده» */
export interface ScopeFinding {
  tenseFa: string
  tenseEs: string
  /** واژه‌های مشکوک یا عبارت نام‌برده‌شده */
  tokens: string[]
}

/** ارجاع عام به «گذشته» بدون مشخص‌کردن نوعش — فقط وقتی نقض است که هیچ زمان گذشته‌ای تدریس نشده باشد */
const GENERIC_PAST_REF = /(?:فعل|صرف|گرامر|ساختار|تمرین|مبحث|قاعده|استفاده|کنترل|مسلط)[^\n]{0,14}گذشته/i

/**
 * اسکنر قطعی (کد، نه AI): هر ساختار زمانیِ تدریس‌نشده را در متنِ تولیدیِ AI می‌کَند.
 *  • ارجاع نامی (مثل «Pretérito indefinido» یا «زمان گذشته») → همیشه نقض، مگر اینکه ممنوع نباشد.
 *  • ارجاع عام به «گذشته» (مثل «فعل‌های گذشته») → نقض فقط اگر هیچ نوع گذشته‌ای تدریس نشده باشد.
 *  • مورفولوژی اسپانیایی (مثل «estudié»، «fui») → نقض اگر خود شاگرد آن واژه را ننوشته باشد
 *    (نقل‌قول جملهٔ خود شاگرد اشکالی ندارد؛ آموزش/تحسین/تصحیحِ آن اشکال دارد).
 * خروجی فقط «سرنخ» است؛ تصمیم نهایی با ممیزیِ AI است که با فهرست منابع چک می‌شود.
 */
export function scanOutOfScopeSpanish(
  feedback: string,
  studentText: string,
  tenseStatus: Record<TenseKey, boolean>,
): ScopeFinding[] {
  if (!feedback) return []
  const studentWords = new Set(
    normText(studentText).split(' ').filter(Boolean),
  )
  const findings: ScopeFinding[] = []
  for (const def of TENSE_DEFS) {
    if (tenseStatus[def.key]) continue // تدریس‌شده → مجاز
    const tokens = new Set<string>()
    // ۱) ارجاع نامی — مثلاً «گذشتهٔ ساده» یا «Pretérito indefinido»
    const nm = feedback.match(def.ref)
    if (nm) tokens.add(`نام‌بردن از «${nm[0]}»`)
    // ۲) مورفولوژی — واژه‌های اسپانیاییِ مشکوک که از خود شاگرد نیامده‌اند
    if (def.morph) {
      for (const m of feedback.matchAll(def.morph)) {
        const w = m[0].toLowerCase()
        if (w.length <= 2 || MORPH_STOPWORDS.has(w)) continue
        if (studentWords.has(normText(w))) continue // جملهٔ خود شاگرد است
        tokens.add(w)
      }
    }
    if (tokens.size) {
      findings.push({ tenseFa: def.fa, tenseEs: def.es, tokens: [...tokens].slice(0, 8) })
    }
  }
  // ۳) ارجاع عام به «گذشته» — فقط وقتی هیچ نوع گذشته‌ای تدریس نشده
  const anyPastTaught = tenseStatus.past_indefinido || tenseStatus.past_perfecto || tenseStatus.past_imperfecto
  if (!anyPastTaught) {
    const gm = feedback.match(GENERIC_PAST_REF)
    if (gm) {
      findings.push({ tenseFa: 'زمان گذشته (هر نوع)', tenseEs: 'pasado', tokens: [`نام‌بردن از «${gm[0]}»`] })
    }
  }
  return findings
}

/** شمارش فعل‌های صرف‌شدهٔ متمایز از یک زمان در متن — سیگنال «واقعاً در جزوه آمده» */
function countDistinctMorphForms(corpus: string, re: RegExp): number {
  if (!corpus || !re) return 0
  const words = new Set<string>()
  try {
    for (const m of corpus.matchAll(re)) {
      const w = m[0].toLowerCase()
      if (w.length > 2 && !MORPH_STOPWORDS.has(w)) words.add(w)
    }
  } catch { /* بی‌اهمیت */ }
  return words.size
}

/**
 * وضعیت هر ساختار زمانی برای یک کورپوس (جلسات + جزوه‌های شاگرد):
 * تدریس‌شده = نام‌بردن صریح مبحث «یا» ۳+ فعل صرف‌شدهٔ متمایز در متن جزوه.
 * خروجی برای تست هم export شده است.
 */
export function computeTenseStatus(corpus: string): Record<TenseKey, boolean> {
  const out = {} as Record<TenseKey, boolean>
  for (const def of TENSE_DEFS) {
    const named = def.name.test(corpus || '')
    const morphForms = def.morph ? countDistinctMorphForms(corpus || '', def.morph) : 0
    out[def.key] = named || morphForms >= 3
  }
  return out
}

/**
 * حذف جملات متخلف از متن (آخرین لایهٔ دفاعی گفتگو):
 * جمله‌هایی که مورفولوژی یا ارجاع نامیِ زمانِ تدریس‌نشده دارند حذف می‌شوند.
 */
export function stripOutOfScopeSentences(text: string, tenseStatus: Record<TenseKey, boolean>): string {
  if (!text) return ''
  const parts = text.split(/(?<=[.!?؟…\n])\s+/).filter((p) => p.trim())
  const kept = parts.filter((p) => scanOutOfScopeSpanish(p, '', tenseStatus).length === 0)
  return kept.join(' ').replace(/\s{2,}/g, ' ').trim()
}

// ————————— محدودهٔ واقعی شاگرد —————————

/** جزوه‌ای که در محدودهٔ این شاگرد است */
export interface ScopedHandout {
  id: string
  title: string
  level: string | null
  tags: string | null
  content: string
  analysis: HandoutAnalysis | null
  /** assigned = استاد تخصیص داده | inferred = از موضوعات جلسات استنباط شده */
  match: 'assigned' | 'inferred'
  createdAt: Date
}

export interface StudentScope {
  student: { id: string; name: string; level: string; goal: string | null; learningStyle: string | null; tags: string | null; teacherId: string | null }
  sessions: { date: Date; topics: string; durationMin: number }[]
  /** فقط جزوه‌های تدریس‌شده به همین شاگرد */
  handouts: ScopedHandout[]
  openTasks: { title: string; items: { text: string; done: boolean }[] }[]
  lastTexts: { at: Date; content: string; aiScore: number | null }[]
  /** فهرست سفید — تنها مباحث مجاز */
  allowedTopics: string[]
  /** وضعیت هر ساختار زمانی: true = در جلسات/جزوه‌های این شاگرد آمده (مجاز) */
  tenseStatus: Record<TenseKey, boolean>
  forbiddenTenses: { fa: string; es: string }[]
  allowedTenseNames: { fa: string; es: string }[]
  /** هیچ جلسه و جزوه‌ای ثبت نشده — فیدبک باید فوق‌محافظه‌کار باشد */
  scopeEmpty: boolean
}

/**
 * محدودهٔ واقعی یک شاگرد (نسخهٔ ۹) — منبع واحد همهٔ فرایندهای AI:
 *  • جلسات خود شاگرد (تا ۶۰ جلسه)
 *  • جزوه‌هایی که استاد به او تخصیص داده یا موضوعاتشان با جلساتش هم‌پوشانی دارد
 *    (جزوهٔ «همهٔ استاد» دیگر به‌عنوان تدریس‌شده به همه حساب نمی‌شود!)
 *  • تکالیف باز + متن‌های روزانهٔ قبلی
 *  • فهرست سفید موضوعات + وضعیت ساختارهای زمانی + فهرست سیاه تدریس‌نشده‌ها
 */
export async function buildStudentScope(studentId: string, teacherId?: string | null): Promise<StudentScope | null> {
  const s = await db.student.findUnique({
    where: { id: studentId },
    select: { id: true, name: true, level: true, goal: true, learningStyle: true, tags: true, teacherId: true },
  })
  if (!s) return null
  if (teacherId && s.teacherId && s.teacherId !== teacherId) return null

  const [sessions, allHandouts, assignments, openTasks, lastTexts] = await Promise.all([
    db.session.findMany({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' }, take: 60,
      select: { date: true, topics: true, durationMin: true },
    }),
    db.handout.findMany({
      where: s.teacherId ? { OR: [{ teacherId: null }, { teacherId: s.teacherId }] } : undefined,
      orderBy: { createdAt: 'desc' }, take: 40,
      select: { id: true, title: true, level: true, tags: true, content: true, analysis: true, createdAt: true },
    }),
    db.handoutAssignment.findMany({
      where: { studentId },
      select: { handoutId: true, status: true, createdAt: true },
    }),
    db.task.findMany({
      where: { studentId, status: 'pending' },
      orderBy: { createdAt: 'desc' }, take: 3,
      include: { items: { orderBy: { order: 'asc' }, take: 5, select: { text: true, done: true } } },
    }),
    db.dailyText.findMany({
      where: { studentId, status: 'feedbacked' },
      orderBy: { at: 'desc' }, take: 5,
      select: { at: true, content: true, aiScore: true },
    }),
  ])

  // ——— کورپوس جلسات (برای استنتاج جزوه‌های هم‌پوشان) ———
  const sessionsCorpus = sessions.map((x) => x.topics || '').map(normText).filter(Boolean).join(' ')

  // ——— جزوه‌های در محدودهٔ این شاگرد ———
  const assignByHandout = new Map(assignments.map((a) => [a.handoutId, a]))
  const handouts: ScopedHandout[] = []
  for (const h of allHandouts) {
    const a = assignByHandout.get(h.id)
    if (a?.status === 'active') {
      handouts.push({
        id: h.id, title: h.title, level: h.level, tags: h.tags, content: h.content,
        analysis: parseHandoutAnalysis(h.analysis), match: 'assigned', createdAt: a.createdAt,
      })
      continue
    }
    if (a?.status === 'blocked') continue // استاد صریحاً این جزوه را برای این شاگرد خارج کرده
    if (!sessionsCorpus) continue // بدون جلسه‌ی ثبت‌شده، استنباط معنا ندارد
    const analysis = parseHandoutAnalysis(h.analysis)
    const probeTexts = [h.title, h.tags, ...(analysis?.topics ?? []), ...(analysis?.grammarPoints ?? []).slice(0, 6)]
    if (probeTexts.some((t) => t && topicMatchesCorpus(t, sessionsCorpus))) {
      handouts.push({
        id: h.id, title: h.title, level: h.level, tags: h.tags, content: h.content,
        analysis, match: 'inferred', createdAt: h.createdAt,
      })
    }
  }

  // ——— فهرست سفید موضوعات ———
  const allowedTopics: string[] = []
  for (const x of sessions) {
    if (x.topics?.trim()) allowedTopics.push(x.topics.trim())
  }
  for (const h of handouts) {
    const topics = h.analysis?.topics?.length
      ? h.analysis.topics
      : (h.tags || '').split(/[,،؛]\s*/).map((t) => t.trim()).filter(Boolean).slice(0, 5)
    for (const t of topics) {
      if (t.trim()) allowedTopics.push(`${t.trim()} (جزوهٔ «${h.title}»)`)
    }
  }

  // ——— وضعیت ساختارهای زمانی: مجاز فقط با نام صریح مبحث یا ۳+ شاهد مورفولوژیک در جزوه‌های همین شاگرد ———
  const corpusRaw = [
    ...sessions.map((x) => x.topics || ''),
    ...handouts.flatMap((h) => [
      h.title || '', h.tags || '', h.content,
      ...(h.analysis?.topics ?? []), ...(h.analysis?.grammarPoints ?? []), ...(h.analysis?.tenses ?? []),
    ]),
  ].join('\n')
  const tenseStatus = computeTenseStatus(corpusRaw)
  const forbiddenTenses = TENSE_DEFS.filter((d) => !tenseStatus[d.key]).map((d) => ({ fa: d.fa, es: d.es }))
  const allowedTenseNames = TENSE_DEFS.filter((d) => tenseStatus[d.key]).map((d) => ({ fa: d.fa, es: d.es }))

  return {
    student: {
      id: s.id, name: s.name, level: s.level || 'A2', goal: s.goal,
      learningStyle: s.learningStyle, tags: s.tags, teacherId: s.teacherId,
    },
    sessions,
    handouts,
    openTasks: openTasks.map((t) => ({ title: t.title, items: t.items.map((i) => ({ text: i.text, done: i.done })) })),
    lastTexts,
    allowedTopics: [...new Set(allowedTopics)],
    tenseStatus,
    forbiddenTenses,
    allowedTenseNames,
    scopeEmpty: sessions.length === 0 && handouts.length === 0,
  }
}

/**
 * زمینهٔ کامل فیدبک متن روزانه — نسخهٔ ۹ (محدودهٔ دقیق هر شاگرد)
 *
 * سه لایه:
 *  ۱) فهرست سفید: جلسات + جزوه‌های تخصیص‌یافته/استنباط‌شدهٔ همین شاگرد (+ متن کامل جزوه‌ها)
 *  ۲) فهرست سیاه صریح: ساختارهای زمانی تدریس‌نشده با نام فارسی + اسپانیایی
 *  ۳) حالت ویژهٔ شاگرد بدون سوابق — فوق‌محافظه‌کار
 */
export interface DailyGrounding {
  text: string
  scopeDigest: string
  handoutTitles: string[]
  handoutCount: number
  sessionCount: number
  /** نسخهٔ ۹ */
  tenseStatus: Record<TenseKey, boolean>
  forbiddenTenses: { fa: string; es: string }[]
  allowedTopics: string[]
  scopeEmpty: boolean
}

export async function buildDailyGroundingFull(studentId: string, teacherId?: string | null): Promise<DailyGrounding | null> {
  const scope = await buildStudentScope(studentId, teacherId)
  if (!scope) return null
  const { student, sessions, handouts, openTasks, lastTexts, forbiddenTenses, scopeEmpty } = scope

  const FULL_COUNT = 3
  const PER_HANDOUT_CHARS = 3200
  // اول جزوه‌های تخصیص‌یافتهٔ استاد (تازه‌ترین)، بعد استنباط‌شده‌ها
  const ordered = [...handouts].sort((a, b) =>
    a.match === b.match ? b.createdAt.getTime() - a.createdAt.getTime() : a.match === 'assigned' ? -1 : 1,
  )
  const fullOnes = ordered.slice(0, FULL_COUNT)

  const handoutIndexLines = ordered.map((h) => {
    const topics = h.analysis?.topics?.length
      ? h.analysis.topics
      : (h.tags || '').split(/[,،؛]\s*/).map((t) => t.trim()).filter(Boolean).slice(0, 5)
    return `• «${h.title}»${h.level ? ` (سطح ${h.level})` : ''}${topics.length ? ` — موضوعات: ${topics.slice(0, 5).join('، ')}` : ''}${h.match === 'inferred' ? ' [استنباط از جلسات]' : ' [تخصیص استاد]'}`
  })

  const fullHandoutBlocks = fullOnes.map((h) => {
    const vocab = (h.analysis?.keyVocab || []).slice(0, 8).map((v) => `${v.es} (${v.fa})`).join('، ')
    return [
      `—— جزوهٔ «${h.title}»${h.level ? ` — سطح ${h.level}` : ''}${h.tags ? ` [${h.tags}]` : ''} ——`,
      h.content.slice(0, PER_HANDOUT_CHARS),
      h.analysis?.summary ? `(خلاصهٔ تحلیل AI: ${h.analysis.summary})` : '',
      vocab ? `(واژگان کلیدی جزوه: ${vocab})` : '',
    ].filter(Boolean).join('\n')
  })

  const shownSessions = sessions.slice(0, 30)
  const sessionLines = shownSessions.map((x) => `${formatJalali(x.date)}: «${x.topics}»`)
  if (sessions.length > shownSessions.length) sessionLines.push(`(و ${sessions.length - shownSessions.length} جلسهٔ قدیمی‌تر)`)

  const taskLines = openTasks.map((t) => `• تکلیف باز «${t.title}»${t.items.length ? ` — آیتم‌ها: ${t.items.map((i) => `${i.text}${i.done ? ' ✓' : ''}`).join(' | ')}` : ''}`)

  const trendLines = lastTexts.map((x, i) => {
    const snippet = x.content.replace(/\s+/g, ' ').slice(0, 140)
    return `${i + 1}) ${formatJalali(x.at)} — نمرهٔ ${x.aiScore ?? '؟'}/۲۰ — گزیدهٔ متن: «${snippet}…»`
  })

  const forbiddenBlock = forbiddenTenses.length
    ? forbiddenTenses.map((t) => `• ${t.fa} / ${t.es}`).join('\n')
    : '• (ساختار مشخصی در فهرست سیاه نیست — اما هر ساختار خارج از فهرست سفید بالا را تدریس‌نشده فرض کن)'

  // نیازهای واقعی شاگرد (نسخهٔ ۱۰) — الگوی خطا/تکلیف باز/مرور واژه/تمرین هفته
  let needsBlock = ''
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) needsBlock = needs.block
  } catch { /* نیازها نباید فیدبک را بشکنند */ }

  const text = [
    '[پروفایل شاگرد]',
    `نام: ${student.name} | سطح: ${student.level}${student.goal ? ` | هدف: ${student.goal}` : ''}${student.learningStyle ? ` | سبک یادگیری: ${student.learningStyle}` : ''}${student.tags ? ` | برچسب‌ها: ${student.tags}` : ''}`,
    needsBlock,
    '',
    '[فهرست کامل چیزهایی که تا امروز به همین شاگرد آموزش داده شده — تنها منبع مجاز برای قضاوت]',
    '— جلسات (جدید → قدیم) —',
    sessionLines.length ? sessionLines.join('\n') : 'جلسه‌ای ثبت نشده',
    '— جزوه‌های تدریس‌شده به همین شاگرد —',
    handoutIndexLines.length
      ? handoutIndexLines.join('\n')
      : 'جزوه‌ای در محدودهٔ این شاگرد نیست (جزوه‌هایی که استاد به او تخصیص نداده یا موضوعشان در جلساتش نیامده، تدریس‌نشده محسوب می‌شوند)',
    '',
    '[متن کامل جزوه‌های همین شاگرد]',
    fullHandoutBlocks.length ? fullHandoutBlocks.join('\n\n') : '—',
    taskLines.length ? `[تکالیف باز او]\n${taskLines.join('\n')}` : '',
    `[روند متن‌های روزانهٔ قبلی${trendLines.length ? ' (جدید → قدیم)' : ''}]`,
    trendLines.length ? trendLines.join('\n') : 'این اولین متن روزانهٔ این شاگرد است.',
    '',
    '[فهرست سیاه — این‌ها هنوز به همین شاگرد تدریس نشده؛ نام بردن، تصحیح، آموزش، تحسین یا تمرین‌سازی برایشان به هیچ شکلی ممنوع]',
    forbiddenBlock,
    scopeEmpty
      ? '\n[وضعیت ویژه] هیچ جلسه یا جزوه‌ای برای این شاگرد ثبت نشده. تنها مجاز: تشویق + تصحیح املاء/آکسان (مثل dia→día، espanol→español، que→qué در جملهٔ پرسشی) + ساده‌ترین ساختارهای جلسهٔ اول (سلام و خداحافظی، معرفی اسم ¿Cómo te llamas? / Me llamo…، حاضرِ ser/estar/tener، اعداد و رنگ‌ها). هر گرامر دیگری — هر نوع گذشته، آینده، التزامی، ضمیر مفعول، جمع بستن — را آموزش/تصحیح/تحسین نکن، حتی اگر خودش در متن استفاده کرده باشد.'
      : '',
  ].filter(Boolean).join('\n')

  const scopeDigest = [
    `جلسات تدریس‌شده به همین شاگرد: ${shownSessions.map((x) => `«${x.topics}»`).join('؛ ') || '—'}`,
    `جزوه‌های تدریس‌شده به همین شاگرد: ${ordered.map((h) => `«${h.title}»${h.analysis?.topics?.length ? ` (${h.analysis.topics.slice(0, 4).join('، ')})` : ''}`).join('؛ ') || '—'}`,
    `تکالیف باز: ${openTasks.map((t) => `«${t.title}»`).join('؛ ') || '—'}`,
    `مباحث ممنوع (تدریس‌نشده — ارجاع/تصحیح/تحسین/تمرین ممنوع): ${forbiddenTenses.length ? forbiddenTenses.map((t) => t.fa).join('، ') : 'هر چیزی خارج از فهرست بالا'}`,
  ].join('\n')

  return {
    text,
    scopeDigest,
    handoutTitles: ordered.map((h) => h.title),
    handoutCount: handouts.length,
    sessionCount: sessions.length,
    tenseStatus: scope.tenseStatus,
    forbiddenTenses,
    allowedTopics: scope.allowedTopics,
    scopeEmpty,
  }
}

/** سازگاری با نسخهٔ قبل — فقط متن زمینه */
export async function buildDailyGrounding(studentId: string, teacherId?: string | null): Promise<string> {
  const full = await buildDailyGroundingFull(studentId, teacherId)
  return full?.text ?? ''
}

/** وضعیت تخصیص جزوه‌ها به شاگردها — برای UI استاد (نسخهٔ ۹) */
export interface HandoutReach {
  students: { id: string; name: string; level: string | null }[]
  byHandout: Record<string, { assigned: string[]; blocked: string[]; inferred: string[] }>
}

export async function computeHandoutReach(teacherId?: string | null): Promise<HandoutReach> {
  const [students, handouts, assignments, sessions] = await Promise.all([
    db.student.findMany({
      where: { archived: false },
      select: { id: true, name: true, level: true },
    }),
    db.handout.findMany({
      where: teacherId ? { OR: [{ teacherId: null }, { teacherId }] } : undefined,
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, title: true, tags: true, analysis: true },
    }),
    db.handoutAssignment.findMany({ select: { handoutId: true, studentId: true, status: true } }),
    db.session.findMany({
      where: { status: { in: ['held', 'makeup'] } },
      select: { studentId: true, topics: true },
      take: 2000,
    }),
  ])

  const corpusByStudent = new Map<string, string>()
  for (const s of sessions) {
    const cur = corpusByStudent.get(s.studentId) || ''
    corpusByStudent.set(s.studentId, `${cur} ${normText(s.topics || '')}`.trim())
  }

  const byHandout: HandoutReach['byHandout'] = {}
  for (const h of handouts) {
    const entry = { assigned: [] as string[], blocked: [] as string[], inferred: [] as string[] }
    for (const a of assignments) {
      if (a.handoutId !== h.id) continue
      if (a.status === 'blocked') entry.blocked.push(a.studentId)
      else if (a.status === 'active') entry.assigned.push(a.studentId)
    }
    const assignedSet = new Set(entry.assigned)
    const blockedSet = new Set(entry.blocked)
    const analysis = parseHandoutAnalysis(h.analysis)
    for (const s of students) {
      if (assignedSet.has(s.id) || blockedSet.has(s.id)) continue
      const corpus = corpusByStudent.get(s.id)
      if (!corpus) continue
      const probeTexts = [h.title, h.tags, ...(analysis?.topics ?? []), ...(analysis?.grammarPoints ?? []).slice(0, 6)]
      if (probeTexts.some((t) => t && topicMatchesCorpus(t, corpus))) entry.inferred.push(s.id)
    }
    byHandout[h.id] = entry
  }

  return { students, byHandout }
}



interface DailyAudit {
  ok: boolean
  violations: { quote: string; issue: string }[]
  revised: string
  score?: number
}

/** چکیدهٔ فشردهٔ محدودهٔ شاگرد — برای ممیزی مستقل (فیدبک روزانه/نوشتار/مکالمه) */
function scopeDigestOf(scope: StudentScope): string {
  return [
    `جلسات تدریس‌شده به همین شاگرد: ${scope.sessions.map((x) => `«${x.topics}»`).join('؛ ') || '—'}`,
    `جزوه‌های تدریس‌شده به همین شاگرد: ${scope.handouts.map((h) => `«${h.title}»${h.analysis?.topics?.length ? ` (${h.analysis.topics.slice(0, 4).join('، ')})` : ''}`).join('؛ ') || '—'}`,
    `مباحث ممنوع (تدریس‌نشده — ارجاع/تصحیح/تحسین/تمرین ممنوع): ${scope.forbiddenTenses.length ? scope.forbiddenTenses.map((t) => t.fa).join('، ') : 'هر چیزی خارج از فهرست بالا'}`,
  ].join('\n')
}

/**
 * ممیزی مستقل فیدبک (نسخهٔ ۹، عمومی‌شده در نسخهٔ ۱۰) — فراخوانی دوم AI:
 *  • سرنخ‌های قطعیِ اسکنر کد (واژه‌های مورفولوژیک + نام‌بردن از زمان‌های تدریس‌نشده) به ممیز داده می‌شود.
 *  • هر ارجاع آموزشی به مبحثِ تدریس‌نشده (بیرون از جلسات/جزوه‌های همین شاگرد) حذف می‌شود.
 *  • هرگز جریان اصلی را نمی‌شکند: خطا → همان فیدبک اصلی برمی‌گردد.
 */
async function auditDailyFeedback(
  feedback: string,
  scopeDigest: string,
  findings: ScopeFinding[],
  opts: { teacherId?: string | null; studentId?: string | null; subject?: string } = {}
): Promise<{ revised: string | null; score: number | null; violations: number }> {
  if (!feedback) return { revised: null, score: null, violations: 0 }
  try {
    const hints = findings.length
      ? `\n🚩 سرنخ‌های قطعیِ اسکنر (این موارد را حتماً بررسی کن؛ اگر مربوط به مبحث تدریس‌نشده‌اند — و نقلِ مستقیم جملهٔ خود شاگرد نیستند — از revised حذفشان کن):\n${findings.map((f) => `- ${f.tenseFa}: ${f.tokens.join('، ')}`).join('\n')}\n`
      : ''
    const r = await aiJson<DailyAudit>({
      kind: 'daily_text_audit',
      teacherId: opts.teacherId ?? null,
      studentId: opts.studentId ?? null,
      system: 'تو ممیازِ آموزشی هستی. تنها کارت: یافتن ارجاع‌های آموزشیِ خارج از محدودهٔ تدریس‌شده در فیدبک یک معلم. دقیق و بی‌تعارف باش؛ سبک و لحن را دست نمی‌زنی.',
      schemaHint: '{"ok":false,"violations":[{"quote":"عبارت دقیق از فیدبک","issue":"چرا خارج از محدوده است"}],"revised":"کل فیدبکِ اصلاح‌شده — همان ساختار و لحن، فقط بدون ارجاع‌های خارج از محدوده","score":16}',
      prompt: `فهرست منابع مجاز — تنها چیزهایی که واقعاً به همین شاگرد آموزش داده شده (جلسات خودش + جزوه‌های تخصیص‌یافته به او + تکالیف):
${scopeDigest || '—'}
${hints}
فیدبکِ تولیدشده برای ${opts.subject || 'متن روزانهٔ'} این شاگرد:
"""${feedback.slice(0, 6000)}"""

این‌ها نقض محدوده‌اند:
• آموزش، تصحیح، توضیح یا تحسینِ قاعده/زمان فعل/ساختار گرامری/واژه‌ای که در منابع مجاز نیست (مثلاً تصحیح یا تحسین زمانِ گذشته وقتی گذشته هنوز تدریس نشده)
• پیشنهاد تمرین دربارهٔ مبحث خارج از منابع
• ارجاع آموزشی («یاد گرفتی که…»، «طبق قاعدهٔ …») به چیزی که در منابع نیست

این‌ها نقض نیستند:
• نقل‌قول مستقیم جمله‌های خودِ شاگرد (در جدول غلط‌ها یا متن شاگرد) — به شرطی که ساختارِ تدریس‌نشده در آن تصحیح، توضیح یا تحسین نشده باشد
• اشارهٔ کوتاه به اینکه ساختری هنوز تدریس نشده و بعداً آموزش داده می‌شود (بدون آموزشِ آن و بدون نام‌بردن از جزئیاتش)
• اصلاح/توضیح‌هایی که به جلسه یا جزوهٔ فهرست‌شده استناد می‌کنند
• تصحیح املاء/آکسان (dia→día) — املاء همیشه مجاز است
• توصیه‌های عمومی انگیزشی بدون محتوای گرامری/واژگانی جدید

اگر ok=false: در revised کل فیدبک را بازنویسی کن — همان ساختار شماره‌دار، همان لحن گرم؛ ارجاع‌های خارج از محدوده حذف یا با ارجاع معتبر به جزوه/جلسه جایگزین شوند. ردیف‌های جدول غلط‌ها که به ساختار تدریس‌نشده مربوط‌اند را کامل حذف کن — نه فقط توضیحشان را تغییر بده؛ «نسخهٔ درستِ» یک ساختار تدریس‌نشده هم نقض است. اگر نقض‌ها روی نمره اثر گذاشته‌اند score را اصلاح کن؛ وگرنه همان نمرهٔ فعلی را در score بنویس. اگر نقضی نیست ok=true.`,
      temperature: 0.2,
      maxTokens: 2600,
    })
    if (!r.data || r.data.ok === true) return { revised: null, score: null, violations: 0 }
    const revised = String(r.data.revised || '').trim()
    const violations = Array.isArray(r.data.violations) ? r.data.violations.length : 0
    const s = Number(r.data.score)
    const score = Number.isFinite(s) ? Math.max(0, Math.min(20, Math.round(s))) : null
    return revised.length >= 80 ? { revised, score, violations } : { revised: null, score, violations }
  } catch {
    return { revised: null, score: null, violations: 0 }
  }
}

// ————————— فیدبک ساخت‌یافتهٔ متن روزانه (نسخهٔ ۹) —————————

interface DailyFeedbackJson {
  score?: number
  greeting?: string
  corrections?: { wrong?: string; right?: string; why?: string; type?: string; source?: string }[]
  strengths?: string[]
  upgradeTips?: string[]
  handoutLink?: string
  homeworkLink?: string
  nextPractice?: string[]
  notTaughtNote?: string
  teacherNote?: string
  closing?: string
}

const STRICTNESS_CALIBRATION: Record<FeedbackStrictness, string> = {
  lenient: 'نمره‌دهی دلگرم‌کننده: اگر متنِ مرتبطی از آموخته‌ها نوشته ۱۶-۱۹ بده؛ ایرادها را کوتاه و مهربان بگو و روی پیشرفت تمرکز کن.',
  balanced: 'نمره‌دهی منصفانه: متن خوبِ کم‌غلط از آموخته‌ها ۱۷-۱۹؛ خطاهای مکرر ۱۴-۱۶؛ متن پرخطا یا خیلی کوتاه زیر ۱۳.',
  strict: 'نمره‌دهی دقیق و حساب‌شده: هر خطای واقعی از آموخته‌ها را در جدول بیاور و روی نمره اثر بده؛ ۱۹-۲۰ فقط برای متن تقریباً بی‌نقص از آموخته‌ها.',
}

/** حذف تگ‌های HTML از فیلدهای متنی مدل — خروجی AI گاهی تگ قطره‌چکانی دارد (نسخهٔ ۱۰) */
function stripHtml(s: unknown): string {
  return String(s ?? '').replace(/<[^>]*>/g, '')
}

/** مونتاژ قطعی فیدبک نهایی از اجزای JSON — ساختار یکسان برای همهٔ متن‌ها */
function assembleDailyFeedback(d: DailyFeedbackJson, rawOutput: string): { score: number; feedback: string } {
  const score = Math.max(0, Math.min(20, Math.round(Number(d.score) || 0)))
  const sections: string[] = []
  const faNums = ['۱', '۲', '۳', '۴', '۵', '۶', '۷']
  let sec = 0
  const nextNum = (): string => faNums[sec++] ?? String(sec)

  if (d.greeting?.trim()) sections.push(stripHtml(d.greeting).trim().slice(0, 400))

  const corrections = (Array.isArray(d.corrections) ? d.corrections : [])
    .filter((c) => c && c.wrong && c.right)
    .slice(0, 6)
  if (corrections.length) {
    sections.push([
      `${nextNum()}) غلط‌ها:`,
      ...corrections.map((c) =>
        `• «${stripHtml(c.wrong).slice(0, 120)}» ← «${stripHtml(c.right).slice(0, 120)}» — ${stripHtml(c.why).slice(0, 200)}${c.type ? ` (${stripHtml(c.type).slice(0, 20)})` : ''}${c.source ? ` | منبع: ${stripHtml(c.source).slice(0, 120)}` : ''}`,
      ),
    ].join('\n'))
  }

  const strengths = (Array.isArray(d.strengths) ? d.strengths : []).filter(Boolean).slice(0, 3)
  if (strengths.length) sections.push(`${nextNum()}) نقاط قوت متن:\n${strengths.map((s) => `• ${stripHtml(s).slice(0, 200)}`).join('\n')}`)

  const upgrades = (Array.isArray(d.upgradeTips) ? d.upgradeTips : []).filter(Boolean).slice(0, 2)
  if (upgrades.length) sections.push(`${nextNum()}) برای ارتقا (فقط از آموخته‌هایت):\n${upgrades.map((s) => `• ${stripHtml(s).slice(0, 220)}`).join('\n')}`)

  if (d.handoutLink?.trim()) sections.push(`${nextNum()}) پیوند با جزوه‌ها/جلسات: ${stripHtml(d.handoutLink).trim().slice(0, 350)}`)
  if (d.homeworkLink?.trim()) sections.push(`${nextNum()}) تکلیف: ${stripHtml(d.homeworkLink).trim().slice(0, 250)}`)

  const practice = (Array.isArray(d.nextPractice) ? d.nextPractice : []).filter(Boolean).slice(0, 3)
  if (practice.length) sections.push(`${nextNum()}) تمرین فردا (فقط از آموخته‌ها):\n${practice.map((s) => `• ${stripHtml(s).slice(0, 200)}`).join('\n')}`)

  if (d.notTaughtNote?.trim()) sections.push(`📌 ${stripHtml(d.notTaughtNote).trim().slice(0, 220)}`)
  if (d.closing?.trim()) sections.push(stripHtml(d.closing).trim().slice(0, 250))

  let feedback = sections.join('\n\n').trim()
  if (!corrections.length && !strengths.length && !practice.length) {
    // خروجی ساخت‌یافته خالی بود → از خروجی خام مدل استفاده کن
    feedback = feedback || rawOutput.trim().slice(0, 4000)
  }
  return { score, feedback }
}

export interface DailyFeedbackResult {
  id: string
  score: number
  feedback: string
  /** بینش AI برای استاد — جدا از فیدبک شاگرد (نسخهٔ ۹) */
  teacherNote: string | null
  /** JSON ساخت‌یافته برای مولد تمرین شخصی (نسخهٔ ۹) */
  meta: string
}

/**
 * فیدبک هوشمند متن روزانه — نسخهٔ ۹ (سه لایهٔ دفاعی):
 *  ۱) زمینهٔ محدودشده + فهرست سیاه صریح — استناد اجباری به جلسه/جزوهٔ واقعیِ همین شاگرد
 *  ۲) خروجی ساخت‌یافتهٔ JSON که در کد مونتاژ می‌شود + یادداشت جداگانه برای استاد
 *  ۳) اسکنر قطعی + ممیزی مستقل — ارجاع به مبحث تدریس‌نشده حذف می‌شود
 */
export async function dailyTextFeedback(
  student: { id: string; name: string; level: string | null; teacherId?: string | null },
  text: string,
  grounding: string | DailyGrounding | null,
  opts: { teacherId?: string | null } = {}
): Promise<DailyFeedbackResult> {
  const level = student.level || 'A2'
  const full = grounding && typeof grounding === 'object' ? grounding : null
  const groundingText = full ? full.text : String(grounding || '')
  const strictness = await getFeedbackStrictness().catch(() => 'balanced' as FeedbackStrictness)

  const r = await aiJson<DailyFeedbackJson>({
    kind: 'daily_text',
    teacherId: opts.teacherId ?? student.teacherId ?? null,
    studentId: student.id,
    system: `${BASE_ES}

الان «استاد خصوصی» این شاگرد هستی که متن روزانه‌اش (diario) را تصحیح و ارزیابی می‌کنی.

⛔ قوانین طلایی محدوده (SCOPE) — بالاتر از هر قاعدهٔ دیگری؛ بدون استثنا و بدون تعارف:
۱) تنها منبع قضاوت: فهرست جلسات و جزوه‌هایی که در ادامه می‌بینی — این‌ها فقط و فقط مال همین شاگردند. هر ساختار گرامری، زمان/صرف فعل یا واژه‌ای که آنجا نیست یعنی هنوز به این شاگرد آموزش داده نشده.
۲) مبحث تدریس‌نشده را به هیچ شکلی آموزش نده، تصحیح نکن، توضیح نده، تحسین نکن و در تمرین پیشنهادی نیاور — حتی اگر شاگرد خودش در متنش از آن استفاده کرده باشد و حتی اگر استفاده‌اش غلط باشد. در جدول غلط‌ها هم نیاور و «نسخهٔ درستِ» آن ساختار را هم به‌عنوان پیشنهاد ننویس.
۳) اگر شاگرد چیزی خارج از فهرست نوشت (مثلاً زمانی که هنوز تدریس نشده): در notTaughtNote حداکثر یک جملهٔ کوتاه و بدون اصطلاح فنی بنویس که برخی ساختارهای متنش مال جلسات آینده است و فعلاً تمرکزش روی جزوات فعلی باشد. نام زمان/قاعده را نیاور و هیچ اصلاحی برای آن ساختار پیشنهاد نکن.
۴) هر اصلاح و هر نکتهٔ آموزشی باید به منبعش استناد کند: نام جزوه یا موضوع جلسه را صریح بنویس («طبق جزوهٔ X» / «همان‌طور که در جلسهٔ … یاد گرفتی»).
۵) ارزیابی غنای واژگان فقط نسبت به واژه‌های موجود در جزوه‌ها، جلسات و تکالیف خودش.
۶) دانش عمومی‌ات فقط برای تشخیصِ داخل/خارج بودن محدوده به کار می‌آید؛ هیچ محتوای آموزشیِ خارج از منابع وارد فیدبک نکن — حتی اگر مفید به نظر برسد.
۷) املاء و آکسان همیشه قابل تصحیح است (dia→día، espanol→español، que→qué در جملهٔ پرسشی) — این‌ها به تدریس‌نشده بودنِ گرامر ربطی ندارند.

فقط JSON خروجی بده. لحن: گرم، انگیزشی، حرفه‌ای. توضیح‌ها فارسی؛ مثال‌های اسپانیایی با املای درست و آکسان‌های لازم.`,
    schemaHint: '{"score":16,"greeting":"یک جملهٔ تشویقی شخصی که به محتوای همین متن و پیشرفت نسبت به متن‌های قبلی اشاره کند","corrections":[{"wrong":"بخش غلط متن شاگرد","right":"نسخهٔ درست","why":"توضیح کوتاه فارسی","type":"گرامر|املاء|واژگان","source":"جزوهٔ X / جلسهٔ Y"}],"strengths":["نقطهٔ قوت ۱","نقطهٔ قوت ۲"],"upgradeTips":["پیشنهاد ارتقا فقط از محدودهٔ تدریس‌شده"],"handoutLink":"از کدام جزوه/جلسه در متنش استفاده کرده و چطور؛ اگر می‌توانست بیشتر استفاده کند بگو","homeworkLink":"پیوند یک‌جمله‌ای با تکلیف باز مرتبط یا رشتهٔ خالی","nextPractice":["جملهٔ تمرینی اسپانیایی — ترجمهٔ فارسی"],"notTaughtNote":"فقط اگر ساختار تدریس‌نشده‌ای در متنش هست: یک جملهٔ کوتاه بدون نام قاعده، وگرنه خالی","teacherNote":"بینش ۱-۲ جمله‌ای برای استاد: الگوی خطا، آمادگی برای مبحث بعد، وضعیت پیشرفت؛ یا خالی","closing":"جملهٔ پایانی انگیزشی"}',
    prompt: `متن روزانهٔ (diario) این شاگرد سطح ${level}:

"""${text}"""

${groundingText ? `زمینهٔ کامل این شاگرد — فهرست آموخته‌شده + متن کامل جزوه‌هایش + تکالیف + روند قبلی + فهرست سیاه:\n${groundingText}` : 'هیچ جلسه یا جزوه‌ای برای این شاگرد ثبت نشده — فوق‌محافظه‌کار باش: فقط تشویق + تصحیح املاء/آکسان + مباحث جلسهٔ اول هر دوره (سلام، معرفی خود، حاضرِ ser/estar/tener، اعداد).'}

حالا فیدبک را به‌صورت JSON با این اجزا بساز:
• score: نمرهٔ این متن از ۲۰ (عدد صحیح). ${STRICTNESS_CALIBRATION[strictness]} استفاده از مبحث تدریس‌نشده نه امتیاز می‌آورد نه جریمه — اصلاً وارد ارزیابی نشود.
• greeting: یک جملهٔ تشویقی شخصی که به محتوای همین متن اشاره کند (و اگر متن‌های قبلی دارد، به پیشرفت/روندش هم).
• corrections: فقط غلط‌های مربوط به ساختارها و واژه‌های تدریس‌شده (حداکثر ۶ مورد، از مهم‌ترین). هر مورد wrong (عیناً از متن شاگرد)، right (نسخهٔ درست — فقط با ساختارهای تدریس‌شده)، why (توضیح کوتاه فارسی)، type (گرامر/املاء/واژگان)، source (نام جزوه یا جلسه). اگر غلطی از آموخته‌های تدریس‌شده پیدا نشد، آرایه را خالی بگذار و در strengths دو نکتهٔ ارتقا از همان محدوده بده.
• strengths: ۱-۳ نقطهٔ قوت واقعی متن (استفادهٔ خوب از آموخته‌ها، روانی، خلاقیت).
• upgradeTips: ۱-۲ پیشنهاد کوتاه فقط از محدودهٔ تدریس‌شده.
• handoutLink: صریح بنویس از کدام جزوه/جلسه در متنش استفاده کرده و چطور؛ اگر می‌توانست از آموخته‌ها بیشتر استفاده کند و نکرده، پیشنهاد بده. اگر هیچ جزوه/جلسه‌ای نیست، خالی بگذار.
• homeworkLink: اگر تکلیف باز مرتبطی دارد، در یک جمله به آن پیوند بده؛ وگرنه خالی.
• nextPractice: ۲-۳ جملهٔ تمرینی برای فردا — فقط از محدودهٔ تدریس‌شده، هر کدام اسپانیایی + خط تیره + ترجمهٔ فارسی.
• notTaughtNote: فقط اگر شاگرد ساختار تدریس‌نشده‌ای به‌کار برده — یک جملهٔ کوتاه محترمانه بدون نام‌بردن از قاعده/زمان؛ وگرنه خالی.
• teacherNote: بینش کوتاه برای استاد (شاگرد نمی‌بیند): الگوی خطاهای امروز، آمادگی برای کدام مبحث بعدی، یا وضعیت روند. اگر نکتهٔ مهمی نیست خالی بگذار.
• closing: یک جملهٔ پایانی انگیزشی.

یادت باشد: فهرست سیاهِ زمینه را مثل قانون بپذیر — هیچ جزئیاتی از آن ساختارها در هیچ فیلدی نیاور.`,
    temperature: 0.4,
    maxTokens: 2400,
  })

  // ——— فیلتر قطعی (کد، نه AI): ردیف تصحیحی که ساختار تدریس‌نشده دارد کامل حذف می‌شود ———
  if (full && Array.isArray(r.data.corrections)) {
    r.data.corrections = r.data.corrections.filter((cc) => {
      if (!cc || !cc.wrong || !cc.right) return true
      const blob = `${cc.wrong} ${cc.right} ${cc.why || ''}`
      return scanOutOfScopeSpanish(blob, text, full.tenseStatus).length === 0
    })
  }

  let { score, feedback } = assembleDailyFeedback(r.data, r.output)
  const teacherNote = (r.data.teacherNote || '').trim().slice(0, 600) || null

  // ——— لایهٔ ۳: اسکنر قطعی + ممیزی مستقل ———
  let findings: ScopeFinding[] = []
  if (full) {
    try {
      findings = scanOutOfScopeSpanish(feedback, text, full.tenseStatus)
    } catch { /* اسکنر نباید جریان را بشکند */ }
  }
  const audit = await auditDailyFeedback(feedback, full ? full.scopeDigest : groundingText, findings, {
    teacherId: opts.teacherId ?? student.teacherId ?? null,
    studentId: student.id,
  })
  if (audit.revised && audit.revised !== feedback) feedback = audit.revised
  if (audit.score != null) score = audit.score

  const meta = JSON.stringify({
    score,
    corrections: (r.data.corrections || []).filter((c) => c && c.wrong && c.right).slice(0, 12),
    strengths: (r.data.strengths || []).slice(0, 3),
    teacherNote,
  })

  return { id: r.id, score, feedback, teacherNote, meta }
}

/**
 * تمرین شخصی از روی غلط‌های واقعی متن‌های روزانهٔ شاگرد (نسخهٔ ۹).
 * الگوهای خطا را از aiMeta متن‌های اخیر می‌خواند و در محدودهٔ تدریس‌شدهٔ شاگرد تکلیف تمرینی می‌سازد.
 * action='homework' دارد → خروجی مستقیم قابل اعمال به‌صورت تکلیف واقعی است.
 */
export async function genPersonalPractice(studentId: string, teacherId?: string | null) {
  const scope = await buildStudentScope(studentId, teacherId ?? null)
  if (!scope) throw new Error('شاگرد پیدا نشد')

  const rows = await db.dailyText.findMany({
    where: { studentId, status: 'feedbacked' },
    orderBy: { at: 'desc' }, take: 10,
    select: { aiMeta: true },
  })
  const corrections: { wrong: string; right: string; why: string }[] = []
  for (const row of rows) {
    try {
      const m = JSON.parse(row.aiMeta || 'null') as { corrections?: { wrong?: string; right?: string; why?: string }[] } | null
      if (m?.corrections) {
        for (const c of m.corrections) {
          if (c?.wrong && c?.right) corrections.push({ wrong: String(c.wrong), right: String(c.right), why: String(c.why || '') })
        }
      }
    } catch { /* بی‌اهمیت */ }
  }

  const patternLines = corrections
    .slice(0, 15)
    .map((c) => `• «${c.wrong}» ← «${c.right}» — ${c.why}`)
    .join('\n')
  const topics = scope.allowedTopics.slice(0, 10).join('؛ ')

  // نیازهای واقعی شاگرد (نسخهٔ ۱۰) — تکلیف باز/مرور واژه/تمرین هفته
  let needsBlock = ''
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) needsBlock = `\n\n${needs.block}`
  } catch { /* بی‌اهمیت */ }

  const r = await aiJson<{ title: string; items: string[] }>({
    kind: 'personal_practice',
    teacherId: teacherId ?? scope.student.teacherId ?? null,
    studentId,
    action: 'homework',
    system: BASE_ES,
    schemaHint: '{"title":"عنوان کوتاه فارسی","items":["آیتم تمرین (اسپانیایی + ترجمهٔ فارسی)"]}',
    prompt: `یک تکلیف تمرین شخصی برای شاگرد ${scope.student.name} (سطح ${scope.student.level}) طراحی کن.

${patternLines ? `الگوهای خطای واقعیِ اخیرِ این شاگرد (از فیدبک متن‌های روزانه‌اش):\n${patternLines}` : 'خطای ثبت‌شده‌ای از متن‌های روزانه‌اش موجود نیست — تمرین تثبیتی از مباحث تدریس‌شده بساز.'}${needsBlock}

مباحث تدریس‌شدهٔ مجاز: ${topics || 'فقط ساده‌ترین مباحث مقدماتی (سلام، معرفی خود، حاضرِ ser/estar/tener، اعداد)'}
${scope.forbiddenTenses.length ? `ممنوع (هنوز تدریس نشده — هیچ آیتمی از این ساختارها نساز): ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}` : ''}

۴ تا ۶ آیتم عملی: هر آیتم دقیقاً روی یکی از الگوهای خطای بالا (یا مباحث تدریس‌شده) تمرین بدهد — ترکیبی از جای‌خالی، جمله‌سازی و ترجمه. هر آیتم اسپانیایی + ترجمهٔ فارسی. عنوان کوتاه فارسی باشد. فقط JSON.`,
    temperature: 0.55,
    maxTokens: 1000,
  })

  // ——— فیلتر سخت (نسخهٔ ۱۰): هیچ آیتمی نباید ساختار تدریس‌نشده تمرین دهد ———
  if (Array.isArray(r.data.items)) {
    const badItems = r.data.items.filter((it) => scanOutOfScopeSpanish(String(it || ''), '', scope.tenseStatus).length > 0)
    const goodItems = r.data.items.filter((it) => scanOutOfScopeSpanish(String(it || ''), '', scope.tenseStatus).length === 0)
    if (badItems.length && goodItems.length < 2) {
      // یک بازتولید اصلاحی — آیتم‌های جایگزین فقط از محدودهٔ تدریس‌شده
      try {
        const fix = await aiJson<{ title: string; items: string[] }>({
          kind: 'personal_practice_fix',
          teacherId: teacherId ?? scope.student.teacherId ?? null,
          studentId,
          action: 'homework',
          system: BASE_ES,
          schemaHint: '{"title":"عنوان کوتاه فارسی","items":["آیتم تمرین (اسپانیایی + ترجمهٔ فارسی)"]}',
          prompt: `این آیتم‌های تمرین برای شاگرد ${scope.student.name} از ساختارهای تدریس‌نشده استفاده می‌کنند:\n${badItems.map((i) => `• ${String(i).slice(0, 120)}`).join('\n')}\nساختارهای ممنوع: ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}\nمباحث تدریس‌شدهٔ مجاز: ${topics || 'مقدماتی'}\n\nهمین تعداد آیتم جایگزین بساز که فقط از مباحث تدریس‌شده استفاده کنند و همان الگوهای خطا را تمرین بدهند. فقط JSON.`,
          temperature: 0.5,
          maxTokens: 900,
        })
        const fixGood = (fix.data.items || []).filter((it: string) => scanOutOfScopeSpanish(String(it || ''), '', scope.tenseStatus).length === 0)
        if (fixGood.length >= 2) {
          return { id: fix.id, data: { title: fix.data.title || r.data.title || 'تمرین شخصی', items: fixGood.slice(0, 8) }, output: JSON.stringify({ title: fix.data.title || r.data.title || 'تمرین شخصی', items: fixGood.slice(0, 8) }) }
        }
      } catch { /* بازتولید نباید جریان را بشکند */ }
    }
    if (goodItems.length >= 1) {
      const data = { title: r.data.title || 'تمرین شخصی', items: goodItems.slice(0, 8) }
      return { id: r.id, data, output: JSON.stringify(data) }
    }
  }

  return r
}
