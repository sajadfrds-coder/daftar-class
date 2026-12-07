import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'
import { formatJalali } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  لایهٔ هوشمند — نسخهٔ ۶ (فاز ۳ کامل)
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

  // زمینهٔ غنی: سطح + فلش‌کارت‌های امروز (اگر هست)
  let grounding = ''
  if (student.id) {
    const due = await db.vocabCard.findMany({
      where: { studentId: student.id, nextReviewAt: { lte: new Date() } },
      orderBy: { nextReviewAt: 'asc' }, take: 5, select: { front: true, back: true },
    })
    if (due.length) {
      grounding = `\nواژه‌های مرورِ امروزِ این شاگرد (اگر مرتبط شد طبیعی از آن‌ها استفاده کن): ${due.map((c) => `${c.front} (${c.back})`).join('، ')}`
    }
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

export async function correctWriting(text: string, level: string, teacherId?: string, studentId?: string | null) {
  return runAIJob({
    kind: 'writing',
    teacherId,
    studentId,
    system: BASE_ES,
    prompt: `این متن اسپانیایی شاگردِ سطح ${level} را تصحیح کن:
"""${text}"""
این ساختار را فارسی بنویس:
۱) جدول غلط‌ها: غلط → درست → توضیح کوتاه (نوع خطا: گرامر/املاء/واژگان)
۲) نمرهٔ نوشتار از ۲۰
۳) دو پیشنهاد برای بهتر شدن
۴) نسخهٔ بازنویسی‌شدهٔ کامل متن`,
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
