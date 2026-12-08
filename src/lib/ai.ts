import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'
import { formatJalali } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  لایهٔ هوشمند — نسخهٔ ۸ (فاز ۳ + استناد کامل به جزوه)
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
 *  زمینهٔ غنی (grounding):
 *   • buildStudentContext — جلسات، تکالیف، نمرات، فلش‌کارت، تمرین، XP.
 *   • buildDailyGroundingFull (نسخهٔ ۸) — فهرست کامل آموخته‌ها (همهٔ جلسات)
 *     + متن کامل جزوات + ممیزی مستقل فیدبک (audit):
 *     فیدبک فقط به جزوه/جلسهٔ واقعی استناد می‌کند؛ ارجاع به مبحث
 *     تدریس‌نشده (مثل زمان گذشته وقتی تدریس نشده) حذف می‌شود.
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

/** محدودهٔ آموزشی شاگرد برای گفتگو — جلسات + جزوات؛ جلوگیری از آموزش مبحث تدریس‌نشده در چت */
export async function buildChatScope(studentId: string): Promise<string> {
  const [sessions, handouts] = await Promise.all([
    db.session.findMany({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' }, take: 10,
      select: { topics: true },
    }),
    db.handout.findMany({
      orderBy: { createdAt: 'desc' }, take: 10,
      select: { title: true, analysis: true, tags: true },
    }),
  ])
  const sessionTopics = sessions.map((x) => x.topics).filter(Boolean)
  const handoutLines = handouts.map((h) => {
    const a = parseHandoutAnalysis(h.analysis)
    const topics = a?.topics?.length ? a.topics.slice(0, 4) : []
    return `«${h.title}»${topics.length ? ` (موضوعات: ${topics.join('، ')})` : h.tags ? ` [${h.tags}]` : ''}`
  })
  const parts = [
    sessionTopics.length ? `موضوعات تدریس‌شده در جلسات: ${sessionTopics.join('؛ ')}` : '',
    handoutLines.length ? `جزوات: ${handoutLines.join('؛ ')}` : '',
  ].filter(Boolean)
  if (!parts.length) return ''
  return [
    'محدودهٔ آموزشی این شاگرد — فقط همین چیزها به او تدریس شده:',
    ...parts,
    'قاعدهٔ محدوده: در توضیح‌ها، مثال‌ها و تمرین‌ها فقط از ساختارها و واژه‌های همین فهرست استفاده کن. اگر چیزی خارج از فهرست پرسید، بگو این مبحث هنوز در کلاس تدریس نشده و بعداً آموزش داده می‌شود — خودت آموزشش نده.',
  ].join('\n')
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
  const reply = await aiComplete(
    [{ role: 'system', content: system }, ...merged.slice(-14)],
    { temperature: mode === 'conversation' ? 0.85 : 0.7 }
  )

  if (opts.saveMemory !== false) {
    const lastUser = history.at(-1)?.content
    if (lastUser) await saveMemory({ studentId: student.id ?? null, chatId: opts.chatId ?? null, role: 'user', mode, content: lastUser })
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
    ? students.map((s) => `${s.name} (${s.level || '—'})${s.sessions[0] ? ` آخرین درس: «${s.sessions[0].topics}»` : ''}${s.tasks.length ? ` | ${s.tasks.length} تکلیف باز` : ''}`).join('؛ ')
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

export async function genExercises(topic: string, level: string, count: number, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'exercise',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `${count} تمرین متنوع زبان اسپانیایی سطح ${level} دربارهٔ «${topic}» بساز. ترکیبی از: جای خالی، ترجمه، تشکیل جمله و گفتاری. هر تمرین شماره داشته باشد و پاسخ درست را آخرِ کار جدا بیاور.`,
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
  return runAIJob({
    kind: 'flashcards',
    teacherId,
    studentId,
    system: BASE_ES,
    action: 'flashcards',
    prompt: `${count} فلش‌کارت واژگان اسپانیایی سطح ${level} دربارهٔ «${topic}» بساز. فقط JSON خروجی بده بدون متن اضافه:
[{"front":"واژهٔ اسپانیایی","back":"معنی فارسی","example":"یک جملهٔ نمونۀ اسپانیایی با همین واژه"}]`,
    temperature: 0.6,
  })
}

export async function correctWriting(text: string, level: string, teacherId?: string | null, studentId?: string | null) {
  // محدودهٔ تدریس‌شدهٔ این شاگرد — تصحیح فقط داخل همین محدوده (نسخهٔ ۸)
  let scopeBlock = ''
  if (studentId) {
    try {
      const [sessions, handouts] = await Promise.all([
        db.session.findMany({
          where: { studentId, status: { in: ['held', 'makeup'] } },
          orderBy: { date: 'desc' }, take: 8,
          select: { topics: true },
        }),
        db.handout.findMany({ orderBy: { createdAt: 'desc' }, take: 8, select: { title: true, analysis: true } }),
      ])
      const st = sessions.map((x) => x.topics).filter(Boolean)
      const hl = handouts.map((h) => {
        const a = parseHandoutAnalysis(h.analysis)
        return `«${h.title}»${a?.topics?.length ? ` (موضوعات: ${a.topics.slice(0, 4).join('، ')})` : ''}`
      })
      if (st.length || hl.length) {
        scopeBlock = [
          '',
          'محدودهٔ تدریس‌شدهٔ این شاگرد — فقط غلط‌های داخل همین محدوده را تصحیح کن:',
          st.length ? `— جلسات: ${st.join('؛ ')}` : '',
          hl.length ? `— جزوات: ${hl.join('؛ ')}` : '',
          'قاعده: ساختار یا واژه‌ای که اینجا نیست یعنی هنوز تدریس نشده — آن را آموزش یا تصحیح نکن؛ حداکثر یک جملهٔ کوتاه که در جلسات بعدی آموزش داده می‌شود.',
        ].filter(Boolean).join('\n')
      }
    } catch { /* محدوده نباید جریان تصحیح را بشکند */ }
  }
  return runAIJob({
    kind: 'writing',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `این متن اسپانیایی شاگردِ سطح ${level} را تصحیح کن:
"""${text}"""
${scopeBlock}
این ساختار را فارسی بنویس:
۱) جدول غلط‌ها: غلط → درست → توضیح کوتاه (نوع خطا: گرامر/املاء/واژگان) + منبع (جزوه/جلسهٔ مربوط)
۲) نمرهٔ نوشتار از ۲۰ — استفاده از مبحث تدریس‌نشده نه امتیاز دارد نه جریمه
۳) دو پیشنهاد برای بهتر شدن — فقط از محدودهٔ تدریس‌شده
۴) نسخهٔ بازنویسی‌شدهٔ کامل متن — فقط با ساختارهای تدریس‌شده`,
    temperature: 0.3,
  })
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

export async function speakingFeedback(transcript: string, level: string, teacherId?: string | null, studentId?: string | null) {
  return runAIJob({
    kind: 'speaking',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `این متنِ پیاده‌شدهٔ گفتار شاگردِ سطح ${level} در تمرین مکالمهٔ اسپانیایی است:
"""${transcript}"""
ارزیابی کن: ۱) روانی و تلفظ‌نمایان (از متن) ۲) دقت گرامری ۳) غنای واژگان ۴) نمرهٔ مکالمه از ۲۰ ۵) سه تمرین هدفمند برای تقویت نقاط ضعف. فارسی بنویس.`,
    temperature: 0.4,
  })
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
  return aiJson<{ title: string; items: string[] }>({
    kind: 'homework',
    teacherId,
    studentId,
    action: 'homework',
    system: BASE_ES,
    schemaHint: '{"title": "عنوان کوتاه تکلیف", "items": ["آیتم ۱ (اسپانیایی/فارسی)", "حداکثر ۶ آیتم"]}',
    prompt: `برای تثبیت جلسهٔ امروز، یک تکلیف کوتاه سطح ${level} دربارهٔ «${topics}» طراحی کن: ۴ تا ۶ آیتم عملی (تمرین نوشتاری، جمله‌سازی، مرور واژه، شنیداری کوتاه). عنوان کوتاه و فارسی باشد.`,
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

export interface HandoutAnalysis {
  summary: string
  keyVocab: { es: string; fa: string }[]
  grammarPoints: string[]
  activityIdeas: string[]
  levelFit: string
  /** موضوعات کوتاهِ این جزوه (فارسی) — فهرست «آموخته‌شده» در فیدبک متن روزانه (نسخهٔ ۸) */
  topics: string[]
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
    }
  } catch {
    return null
  }
}

/** تحلیل هوشمند یک جزوه — نسخهٔ ۸: + فهرست موضوعات برای فهرست «آموخته‌شده» در فیدبک */
export async function analyzeHandoutContent(content: string, title: string, level: string | null, teacherId?: string | null) {
  return aiJson<HandoutAnalysis>({
    kind: 'handout_analysis',
    teacherId,
    system: BASE_ES,
    schemaHint: '{"summary":"خلاصهٔ فارسی جزوه در ۳ جمله","topics":["موضوع کوتاه ۱","موضوع ۲"],"keyVocab":[{"es":"palabra","fa":"معنی"}],"grammarPoints":["نقطهٔ گرامر ۱ با مثال کوتاه از خود جزوه"],"activityIdeas":["یک فعالیت کلاسی برای این جزوه"],"levelFit":"سطح مناسب این جزوه"}',
    prompt: `این جزوهٔ زبان اسپانیایی استاد را تحلیل کن.
عنوان: «${title}»${level ? ` | سطح هدف: ${level}` : ''}
متن جزوه:
"""${content.slice(0, 6000)}"""
تحلیل فارسی با این بخش‌ها:
• summary: خلاصهٔ محتوا در ۳ جمله
• topics: فهرست کوتاه موضوعات/ساختارهایی که این جزوه پوشش می‌دهد — هر کدام یک عبارت کوتاه فارسی مثل «حرف تعریف el/la» یا «فعل ser در حال»؛ فقط چیزهایی که واقعاً در همین جزوه هست، هیچ چیزی که در جزوه نیست نیاور (۴ تا ۸ مورد)
• keyVocab: ۸ واژهٔ کلیدی اسپانیایی با معنی فارسی — فقط واژه‌های موجود در جزوه
• grammarPoints: نقاط گرامری موجود در جزوه، هرکدام یک خط با مثال کوتاه از خود جزوه
• activityIdeas: دو ایدهٔ فعالیت کلاسی مبتنی بر همین جزوه
• levelFit: سطح CEFR مناسب این محتوا`,
    temperature: 0.4,
    maxTokens: 1600,
  })
}

/**
 * زمینهٔ کامل فیدبک متن روزانه — نسخهٔ ۸ (استناد کامل به جزوه)
 *
 * تفاوت با نسخهٔ قبل:
 *  • همهٔ جلسات (نه فقط ۶ تای اخیر) → فهرست جامع «چیزهایی که تدریس شده»
 *  • متن کامل جزواتِ مرتبط (نه فقط خلاصهٔ ۳ جمله‌ای) → AI مستقیم به جزوه استناد می‌کند
 *  • scopeDigest جدا برای ممیزیِ مستقل (audit) — فیدبک با همان منابع چک می‌شود
 *  • گزیدهٔ متن‌های روزانهٔ قبلی → تشخیص پیشرفت
 */
export interface DailyGrounding {
  text: string
  scopeDigest: string
  handoutTitles: string[]
  handoutCount: number
  sessionCount: number
}

export async function buildDailyGroundingFull(studentId: string, teacherId?: string | null): Promise<DailyGrounding | null> {
  const s = await db.student.findUnique({
    where: { id: studentId },
    select: { id: true, name: true, level: true, goal: true, teacherId: true, tags: true, learningStyle: true },
  })
  if (!s) return null
  if (teacherId && s.teacherId && s.teacherId !== teacherId) return null

  const [allSessions, handouts, openTasks, lastTexts] = await Promise.all([
    db.session.findMany({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' }, take: 60,
      select: { date: true, topics: true, durationMin: true },
    }),
    db.handout.findMany({
      where: s.teacherId ? { OR: [{ teacherId: null }, { teacherId: s.teacherId }] } : undefined,
      orderBy: { createdAt: 'desc' }, take: 24,
      select: { title: true, level: true, tags: true, content: true, analysis: true, createdAt: true },
    }),
    db.task.findMany({
      where: { studentId, status: 'pending' },
      orderBy: { createdAt: 'desc' }, take: 3,
      include: { items: { orderBy: { order: 'asc' }, take: 5, select: { text: true, done: true } } },
    }),
    db.dailyText.findMany({
      where: { studentId, status: 'feedbacked' },
      orderBy: { at: 'desc' }, take: 3,
      select: { at: true, content: true, aiScore: true },
    }),
  ])

  const level = s.level || 'A2'
  const rank: Record<string, number> = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 }
  // سطوح زیرگروهی مثل «A1.2» یا «A1.1» را به CEFR اصلی نگاشت کن
  const cefrOf = (v: string): string | null => {
    const m = /([ABC][12])/i.exec(v)
    return m ? m[1].toUpperCase() : null
  }
  const studentRank = rank[cefrOf(level) ?? 'A2'] ?? 2

  // جزوات: مرتبط‌ترین‌ها با متن کامل، بقیه با یک خط در فهرست — همه در scopeDigest حاضرند
  const scored = handouts
    .map((h) => {
      const hCefr = cefrOf(h.level || '')
      const hRank = hCefr ? (rank[hCefr] ?? 0) : 0
      const dist = hRank ? Math.abs(hRank - studentRank) : 2
      return { h, dist, fresh: Date.now() - h.createdAt.getTime() }
    })
    .sort((a, b) => a.dist - b.dist || a.fresh - b.fresh)

  const FULL_COUNT = 3
  const PER_HANDOUT_CHARS = 3200
  const fullOnes = scored.slice(0, FULL_COUNT)

  const handoutTopicList = (h: { analysis: string | null; tags: string | null }): string[] => {
    const a = parseHandoutAnalysis(h.analysis)
    if (a?.topics?.length) return a.topics
    return (h.tags || '').split(/[,،؛]\s*/).map((t) => t.trim()).filter(Boolean).slice(0, 5)
  }

  // ——— فهرست یک‌خطی همهٔ جزوات (برای فهرست «آموخته‌شده») ———
  const handoutIndexLines = scored.map(({ h }) => {
    const topics = handoutTopicList(h)
    return `• «${h.title}»${h.level ? ` (سطح ${h.level})` : ''}${topics.length ? ` — موضوعات: ${topics.slice(0, 5).join('، ')}` : ''}`
  })

  // ——— متن کامل جزواتِ مرتبط ———
  const fullHandoutBlocks = fullOnes.map(({ h }) => {
    const a = parseHandoutAnalysis(h.analysis)
    const vocab = (a?.keyVocab || []).slice(0, 8).map((v) => `${v.es} (${v.fa})`).join('، ')
    return [
      `—— جزوهٔ «${h.title}»${h.level ? ` — سطح ${h.level}` : ''}${h.tags ? ` [${h.tags}]` : ''} ——`,
      h.content.slice(0, PER_HANDOUT_CHARS),
      a?.summary ? `(خلاصهٔ تحلیل AI: ${a.summary})` : '',
      vocab ? `(واژگان کلیدی جزوه: ${vocab})` : '',
    ].filter(Boolean).join('\n')
  })

  // ——— جلسات: فهرست جامع (تا ۳۰ جلسهٔ اخیر) ———
  const shownSessions = allSessions.slice(0, 30)
  const olderSessions = allSessions.length - shownSessions.length
  const sessionLines = shownSessions.map((x) => `${formatJalali(x.date)}: «${x.topics}»`)
  if (olderSessions > 0) sessionLines.push(`(و ${olderSessions} جلسهٔ قدیمی‌تر)`)

  // ——— تکالیف باز ———
  const taskLines = openTasks.map((t) => `• تکلیف باز «${t.title}»${t.items.length ? ` — آیتم‌ها: ${t.items.map((i) => `${i.text}${i.done ? ' ✓' : ''}`).join(' | ')}` : ''}`)

  // ——— روند متن‌های روزانهٔ قبلی ———
  const trendLines = lastTexts.map((x, i) => {
    const snippet = x.content.replace(/\s+/g, ' ').slice(0, 140)
    return `${i + 1}) ${formatJalali(x.at)} — نمرهٔ ${x.aiScore ?? '؟'}/۲۰ — گزیدهٔ متن: «${snippet}…»`
  })

  const text = [
    '[پروفایل شاگرد]',
    `نام: ${s.name} | سطح: ${level}${s.goal ? ` | هدف: ${s.goal}` : ''}${s.learningStyle ? ` | سبک یادگیری: ${s.learningStyle}` : ''}${s.tags ? ` | برچسب‌ها: ${s.tags}` : ''}`,
    '',
    '[فهرست کامل چیزهایی که تا امروز به این شاگرد آموزش داده شده — تنها منبع مجاز برای فیدبک]',
    '— از جلسات (جدید → قدیم) —',
    sessionLines.length ? sessionLines.join('\n') : 'جلسه‌ای ثبت نشده',
    '— از جزوات استاد —',
    handoutIndexLines.length ? handoutIndexLines.join('\n') : 'جزوه‌ای ثبت نشده',
    '',
    '[متن کامل جزواتِ مرتبط با سطح این شاگرد]',
    fullHandoutBlocks.length ? fullHandoutBlocks.join('\n\n') : 'جزوهٔ مرتبطی برای نمایش متن کامل نیست',
    taskLines.length ? `[تکالیف باز او]\n${taskLines.join('\n')}` : '',
    `[روند متن‌های روزانهٔ قبلی${trendLines.length ? ' (جدید → قدیم)' : ''}]`,
    trendLines.length ? trendLines.join('\n') : 'این اولین متن روزانهٔ این شاگرد است.',
  ].join('\n')

  const scopeDigest = [
    `جلسات تدریس‌شده: ${allSessions.slice(0, 30).map((x) => `«${x.topics}»`).join('؛ ') || '—'}`,
    `جزوات: ${scored.map(({ h }) => {
      const topics = handoutTopicList(h)
      return `«${h.title}»${topics.length ? ` (موضوعات: ${topics.slice(0, 5).join('، ')})` : ''}`
    }).join('؛ ') || '—'}`,
    `تکالیف باز: ${openTasks.map((t) => `«${t.title}»`).join('؛ ') || '—'}`,
  ].join('\n')

  return {
    text,
    scopeDigest,
    handoutTitles: scored.map(({ h }) => h.title),
    handoutCount: handouts.length,
    sessionCount: allSessions.length,
  }
}

/** سازگاری با نسخهٔ قبل — فقط متن زمینه */
export async function buildDailyGrounding(studentId: string, teacherId?: string | null): Promise<string> {
  const full = await buildDailyGroundingFull(studentId, teacherId)
  return full?.text ?? ''
}

interface DailyAudit {
  ok: boolean
  violations: { quote: string; issue: string }[]
  revised: string
  score?: number
}

/**
 * ممیزی مستقل فیدبک (نسخهٔ ۸) — فراخوانی دوم AI:
 * هر ارجاع آموزشی به مبحثِ تدریس‌نشده (بیرون از جزوات/جلسات) حذف می‌شود.
 * هرگز جریان اصلی را نمی‌شکند: خطا → همان فیدبک اصلی برمی‌گردد.
 */
async function auditDailyFeedback(
  feedback: string,
  scopeDigest: string,
  opts: { teacherId?: string | null; studentId?: string | null } = {}
): Promise<{ revised: string | null; score: number | null; violations: number }> {
  if (!feedback) return { revised: null, score: null, violations: 0 }
  try {
    const r = await aiJson<DailyAudit>({
      kind: 'daily_text_audit',
      teacherId: opts.teacherId ?? null,
      studentId: opts.studentId ?? null,
      system: 'تو ممیازِ آموزشی هستی. تنها کارت: یافتن ارجاع‌های آموزشیِ خارج از محدودهٔ تدریس‌شده در فیدبک یک معلم. دقیق و بی‌تعارف باش؛ سبک و لحن را دست نمی‌زنی.',
      schemaHint: '{"ok":false,"violations":[{"quote":"عبارت دقیق از فیدبک","issue":"چرا خارج از محدوده است"}],"revised":"کل فیدبکِ اصلاح‌شده — همان ساختار و لحن، فقط بدون ارجاع‌های خارج از محدوده","score":16}',
      prompt: `فهرست منابع مجاز — تنها چیزهایی که واقعاً به این شاگرد آموزش داده شده (جلسات + جزوات + تکالیف):
${scopeDigest || '—'}

فیدبکِ تولیدشده برای متن روزانهٔ این شاگرد:
"""${feedback.slice(0, 6000)}"""

این‌ها نقض محدوده‌اند:
• آموزش، تصحیح یا توضیح قاعده دربارهٔ زمان فعل/ساختار گرامری/واژه‌ای که در منابع مجاز نیست (مثلاً تصحیح یا آموزش زمانِ گذشته وقتی گذشته هنوز تدریس نشده)
• پیشنهاد تمرین دربارهٔ مبحث خارج از منابع
• ارجاع آموزشی («یاد گرفتی که…»، «طبق قاعدهٔ …») به چیزی که در منابع نیست

این‌ها نقض نیستند:
• اشارهٔ کوتاه به اینکه ساختری هنوز تدریس نشده و بعداً آموزش داده می‌شود (بدون آموزشِ آن)
• اصلاح/توضیح‌هایی که به جلسه یا جزوهٔ فهرست‌شده استناد می‌کنند
• توصیه‌های عمومی انگیزشی بدون محتوای گرامری/واژگانی جدید

اگر ok=false: در revised کل فیدبک را بازنویسی کن — همان ساختار شماره‌دار، همان لحن گرم؛ ارجاع‌های خارج از محدوده حذف یا با ارجاع معتبر به جزوه/جلسه جایگزین شوند. اگر نقض‌ها روی نمره اثر گذاشته‌اند score را اصلاح کن؛ وگرنه همان نمرهٔ فعلی را در score بنویس. اگر نقضی نیست ok=true.`,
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

/**
 * فیدبک هوشمند متن روزانه — نسخهٔ ۸:
 *  ۱) فیدبک اصلی با قوانین طلایی محدوده — استناد اجباری به جزوه/جلسهٔ واقعی
 *  ۲) ممیزی مستقل (audit) — ارجاع به مبحث تدریس‌نشده حذف می‌شود
 */
export async function dailyTextFeedback(
  student: { id: string; name: string; level: string | null; teacherId?: string | null },
  text: string,
  grounding: string | DailyGrounding | null,
  opts: { teacherId?: string | null } = {}
): Promise<{ id: string; score: number; feedback: string }> {
  const level = student.level || 'A2'
  const full = grounding && typeof grounding === 'object' ? grounding : null
  const groundingText = full ? full.text : String(grounding || '')

  const r = await aiJson<{ score: number; feedback: string }>({
    kind: 'daily_text',
    teacherId: opts.teacherId ?? student.teacherId ?? null,
    studentId: student.id,
    system: `${BASE_ES}

الان «استاد خصوصی» این شاگرد هستی که متن روزانه‌اش (diario) را تصحیح و ارزیابی می‌کنی.

⛔ قوانین طلایی محدوده (SCOPE) — بالاتر از هر قاعدهٔ دیگری؛ بدون استثنا:
۱) تنها منبع قضاوت: «فهرست آموخته‌شده» و متن کامل جزواتی که در ادامه می‌بینی. هر ساختار گرامری، زمان/صرف فعل یا واژه‌ای که آنجا نیست یعنی هنوز به این شاگرد آموزش داده نشده.
۲) مبحث تدریس‌نشده را به هیچ شکلی آموزش نده، تصحیح نکن، توضیح نده و در تمرین پیشنهادی نیاور — حتی اگر شاگرد در متنش از آن استفاده کرده باشد. آن را غلط هم حساب نکن.
۳) اگر شاگرد چیزی خارج از فهرست نوشت (مثلاً زمانی که هنوز تدریس نشده): در جدول غلط‌ها نیاور؛ حداکثر یک جملهٔ کوتاه که این ساختار در جلسات بعدی آموزش داده می‌شود و فعلاً تمرکزش روی جزوات فعلی باشد — بدون هیچ توضیح گرامری.
۴) هر اصلاح و هر نکتهٔ آموزشی باید به منبعش استناد کند: نام جزوه یا موضوع جلسه را صریح بنویس («طبق جزوهٔ X» / «همان‌طور که در جلسهٔ … یاد گرفتی»).
۵) ارزیابی غنای واژگان فقط نسبت به واژه‌های موجود در جزوات، جلسات و تکالیف خودش.
۶) دانش عمومی‌ات فقط برای تشخیصِ داخل/خارج بودن محدوده به کار می‌آید؛ هیچ محتوای آموزشیِ خارج از منابع وارد فیدبک نکن — حتی اگر مفید به نظر برسد.

لحن: گرم، انگیزشی، حرفه‌ای. فارسی بنویس؛ مثال‌های اسپانیایی با املای درست و آکسان‌های لازم.`,
    schemaHint: '{"score":17,"feedback":"متن کامل فیدبک با \\n برای خط جدید"}',
    prompt: `متن روزانهٔ (diario) این شاگرد سطح ${level}:

"""${text}"""

${groundingText ? `زمینهٔ کامل این شاگرد — فهرست آموخته‌شده + متن کامل جزوات + تکالیف + روند قبلی:\n${groundingText}` : 'زمینه‌ای ثبت نشده — فقط سطح را مبنا قرار بده'}

فیدبک را دقیقاً با این ساختار بنویس:
۱) یک جملهٔ تشویقی شخصی که به محتوای همین متن اشاره کند.
۲) جدول غلط‌ها — فقط غلط‌های مربوط به ساختارها و واژه‌های تدریس‌شده. هر ردیف: غلط → درست → توضیح کوتاه فارسی + نوع خطا (گرامر/املاء/واژگان) + منبع («جزوهٔ X» / «جلسهٔ …»). جمله‌های درستِ شاگرد را در جدول نیاور. اگر غلطی از آموخته‌های تدریس‌شده پیدا نشد، بنویس «غلطی از آموخته‌هایت پیدا نشد» و به‌جایش دو نکتهٔ ارتقا از همان محدوده بده.
۳) پیوند با جزوه‌ها و جلسات: صریح بنویس از کدام جزوه/جلسه در متنش استفاده کرده و چطور؛ اگر می‌توانست از آموخته‌ها بیشتر استفاده کند و نکرده، پیشنهادش را بده.
۴) اگر تکلیف باز مرتبطی دارد، در یک جمله به آن پیوند بده.
۵) تمرین فردا: فقط از محدودهٔ تدریس‌شده — دو یا سه جملهٔ اسپانیایی + ترجمهٔ فارسی هرکدام.
۶) یک جملهٔ پایانی انگیزشی.

score = نمرهٔ این متن از ۲۰ (عدد صحیح). معیار: دقت در ساختارهای تدریس‌شده، استفادهٔ فعال از واژگان/گرامر جزوات، روانی و خلاقیت. استفاده از مبحث تدریس‌نشده نه امتیاز می‌آورد نه جریمه — اصلاً وارد ارزیابی نشود.`,
    temperature: 0.45,
    maxTokens: 2200,
  })

  let score = Math.max(0, Math.min(20, Math.round(Number(r.data.score) || 0)))
  let feedback = String(r.data.feedback || r.output).trim()

  // ——— ممیزی مستقل: ارجاع‌های خارج از جزوات/جلسات حذف می‌شوند ———
  const audit = await auditDailyFeedback(feedback, full ? full.scopeDigest : groundingText, {
    teacherId: opts.teacherId ?? student.teacherId ?? null,
    studentId: student.id,
  })
  if (audit.revised && audit.revised !== feedback) feedback = audit.revised
  if (audit.score != null) score = audit.score

  return { id: r.id, score, feedback }
}
