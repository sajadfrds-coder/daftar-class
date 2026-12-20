import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'
import { faDigits } from '@/lib/jalali'

/**
 * ربات نسخهٔ ۴ — زیرساخت آمار و رویدادها (بدون وابستگی به تلگرام):
 *  • BotEvent   — لاگ کامل رویدادهای ربات برای پنل استاد (۸۷)
 *  • BotUsage   — شمارندهٔ روزانهٔ فراخوان‌های API و خطاها (۹۴)
 *  • BotOutbox  — صف اعلان‌های ناموفق با تحویل دوبارهٔ خودکار (۹۲)
 *  • قابلیت‌ها  — سوییچ روشن/خاموش هر ویژگی از پنل (۸۶)
 *  • PIN        — رمز دستورهای حساس استاد (۸۹)
 *
 * نوشتن‌ها fire-and-forget و مقاوم به خطا هستند — لاگ هرگز مسیر اصلی را خراب نمی‌کند.
 */

// ——— لاگ رویدادها (۸۷) ———

export async function logBotEvent(input: {
  kind: string
  title: string
  chatId?: string | null
  studentId?: string | null
  detail?: string | null
}): Promise<void> {
  try {
    await db.botEvent.create({
      data: {
        kind: input.kind,
        title: input.title.slice(0, 200),
        chatId: input.chatId ?? null,
        studentId: input.studentId ?? null,
        detail: input.detail ? input.detail.slice(0, 1000) : null,
      },
    })
    // هرس: فقط ۲۰۰۰ رویداد اخیر نگه داشته شود
    if (Math.random() < 0.05) {
      const count = await db.botEvent.count()
      if (count > 2000) {
        const oldest = await db.botEvent.findMany({ orderBy: { at: 'asc' }, take: count - 2000, select: { id: true } })
        await db.botEvent.deleteMany({ where: { id: { in: oldest.map((o) => o.id) } } }).catch(() => {})
      }
    }
  } catch {
    /* لاگ اختیاری است */
  }
}

export interface BotEventDTO {
  id: string
  kind: string
  chatId: string | null
  studentId: string | null
  title: string
  detail: string | null
  at: string
}

export async function listBotEvents(opts?: { kind?: string; take?: number }): Promise<BotEventDTO[]> {
  const take = Math.min(200, Math.max(1, opts?.take ?? 60))
  const where = opts?.kind ? { kind: opts.kind } : {}
  const rows = await db.botEvent.findMany({ where, orderBy: { at: 'desc' }, take })
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    chatId: r.chatId,
    studentId: r.studentId,
    title: r.title,
    detail: r.detail,
    at: r.at.toISOString(),
  }))
}

// ——— آمار مصرف API (۹۴) ———

/** شمارنده‌های درون‌حافظه‌ای — هر ۶۰ ثانیه یک‌بار در دیتابیس ثبت می‌شوند */
// نسخهٔ ۲۸: شمارنده‌ها بعد از هر فلوش صفر می‌شوند — قبلاً مقدار انباشته هر
// ۶۰ ثانیه دوباره increment می‌شد و آمار روز به‌طور غیرواقعی چند برابر می‌شد.
const usageCounters = { day: '', apiCalls: 0, sent: 0, failed: 0 }
let usageFlushTimer: ReturnType<typeof setInterval> | null = null
let usageFlushInFlight = false

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** دور ۱: کلید روزِ «محلی» — برای یکسان‌نمایی آمار ربات در همهٔ صفحات (screenSys قبلاً UTC می‌گرفت) */
export { todayKey }

/** ثبت یک دسته شمارنده در دیتابیس (بدون دست‌زدن به شمارنده‌های زنده) */
async function writeUsage(c: { day: string; apiCalls: number; sent: number; failed: number }): Promise<void> {
  if (!c.day || (c.apiCalls === 0 && c.sent === 0 && c.failed === 0)) return
  try {
    await db.botUsage.upsert({
      where: { day: c.day },
      update: { apiCalls: { increment: c.apiCalls }, sent: { increment: c.sent }, failed: { increment: c.failed } },
      create: { day: c.day, apiCalls: c.apiCalls, sent: c.sent, failed: c.failed },
    })
  } catch {
    /* آمار اختیاری است */
  }
}

/** رول‌اور روز: شمارنده‌های روزِ قبل اول فلوش می‌شوند، بعد صفر و روز تازه شروع */
function ensureDay(): void {
  const today = todayKey()
  if (usageCounters.day === today) return
  const pending = { day: usageCounters.day, apiCalls: usageCounters.apiCalls, sent: usageCounters.sent, failed: usageCounters.failed }
  usageCounters.day = today
  usageCounters.apiCalls = 0
  usageCounters.sent = 0
  usageCounters.failed = 0
  // شمارنده‌های باقی‌ماندهٔ روز قبل به همان روز قبل ثبت می‌شوند
  void writeUsage(pending)
}

export function bumpApiCall(): void {
  ensureDay()
  usageCounters.apiCalls += 1
}

export function bumpSent(): void {
  ensureDay()
  usageCounters.sent += 1
}

export function bumpFailed(): void {
  ensureDay()
  usageCounters.failed += 1
}

/**
 * فلوش دوره‌ای — آن‌یافته از شمارنده‌ها برداشته و ثبت می‌شود؛
 * گارد inFlight از ثبتِ دوبلِ هم‌زمان جلوگیری می‌کند.
 */
async function flushUsage(): Promise<void> {
  if (usageFlushInFlight) return
  usageFlushInFlight = true
  try {
    const day = usageCounters.day || todayKey()
    const apiCalls = usageCounters.apiCalls
    const sent = usageCounters.sent
    const failed = usageCounters.failed
    usageCounters.apiCalls = 0
    usageCounters.sent = 0
    usageCounters.failed = 0
    await writeUsage({ day, apiCalls, sent, failed })
  } finally {
    usageFlushInFlight = false
  }
}

/** شروع فلوش دوره‌ای آمار (از instrumentation) */
export function startUsageFlusher(): void {
  if (usageFlushTimer) return
  usageFlushTimer = setInterval(() => {
    void flushUsage()
  }, 60_000)
}

export interface BotUsageDTO {
  day: string
  apiCalls: number
  sent: number
  failed: number
}

/** آمار ۷ روز اخیر + جمع امروزِ هنوز فلوش‌نشده */
export async function getBotUsage(days = 7): Promise<BotUsageDTO[]> {
  const rows = await db.botUsage.findMany({ orderBy: { day: 'desc' }, take: days })
  const out: BotUsageDTO[] = rows.map((r) => ({ day: r.day, apiCalls: r.apiCalls, sent: r.sent, failed: r.failed }))
  const today = todayKey()
  if (usageCounters.day === today && (usageCounters.apiCalls || usageCounters.sent || usageCounters.failed)) {
    const existing = out.find((r) => r.day === today)
    if (existing) {
      existing.apiCalls += usageCounters.apiCalls
      existing.sent += usageCounters.sent
      existing.failed += usageCounters.failed
    } else {
      out.unshift({ day: today, apiCalls: usageCounters.apiCalls, sent: usageCounters.sent, failed: usageCounters.failed })
    }
  }
  return out
}

// ——— صف اعلان‌های ناموفق (۹۲) ———

export async function enqueueOutbox(item: {
  chatId: string
  kind?: 'text' | 'file'
  html?: string
  filePath?: string
  caption?: string
  fileName?: string
  lastError?: string
  /** دور ۳۷ — ریپلای بومی از مسیر صف: لنگر تلگرام + ردیف چت برای مُهر بعدی */
  replyToTgId?: number
  chatMsgId?: string
}): Promise<void> {
  try {
    await db.botOutbox.create({
      data: {
        chatId: item.chatId,
        kind: item.kind ?? 'text',
        html: item.html ?? null,
        filePath: item.filePath ?? null,
        caption: item.caption ?? null,
        fileName: item.fileName ?? null,
        lastError: item.lastError?.slice(0, 300) ?? null,
        nextTryAt: new Date(Date.now() + 5 * 60_000), // اولین تلاش دوباره: ۵ دقیقه بعد
      
        // دور ۳۷ — ریپلای بومی از مسیر صف
        replyToTgId: item.replyToTgId != null ? BigInt(item.replyToTgId) : null,
        chatMsgId: item.chatMsgId ?? null,},
    })
    void logBotEvent({ kind: 'outbox', title: 'پیام ناموفق به صف تحویل مجدد رفت', chatId: item.chatId, detail: item.lastError || undefined })
  } catch {
    /* صف اختیاری است */
  }
}

/** شمار ردیف‌های در انتظارِ ارسال — دور ۶۳: ردیف‌های «مرده» دیگر شمرده نمی‌شوند
 *  (قبلاً sentAt:null شامل dead هم می‌شد؛ شمار صف در پینگ/پنل با هر بازنشستگی
 *  برای همیشه بالا می‌رفت و عددِ صف بی‌معنا می‌شد — مرده‌ها دیگر «در انتظار» نیستند). */
export async function outboxPendingCount(): Promise<number> {
  try {
    return await db.botOutbox.count({ where: { sentAt: null, dead: false } })
  } catch {
    return 0
  }
}

/** متریک‌های صف پیام‌های ناموفق (نسخهٔ ۲۵) — برای صفحهٔ وضعیت ربات */
export async function outboxStats(): Promise<{ pending: number; oldestAgeMin: number; deadToday: number }> {
  try {
    // دور ۶۳ — شمار «در انتظار» فقط ردیف‌های زنده (dead:false) را می‌شمارد
    const pending = await db.botOutbox.findMany({
      where: { sentAt: null, dead: false },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { createdAt: true },
    })
    const dayAgo = new Date(Date.now() - 24 * 3600_000)
    const deadToday = await db.botOutbox.count({ where: { dead: true, deadAt: { gte: dayAgo } } }).catch(() => 0)
    const oldest = pending[0]?.createdAt
    return {
      pending: pending.length === 50 ? await db.botOutbox.count({ where: { sentAt: null, dead: false } }) : pending.length,
      oldestAgeMin: oldest ? Math.round((Date.now() - oldest.getTime()) / 60_000) : 0,
      deadToday,
    }
  } catch {
    return { pending: 0, oldestAgeMin: 0, deadToday: 0 }
  }
}

/** وقتی پیام صف با موفقیت ارسال شد یا ماندگار شکست خورد */
export async function markOutboxDone(id: string): Promise<void> {
  // دور ۴۱ — شکستِ علامت‌گذاری دیگر بی‌صدا نیست: اگر sentAt نوشته نشود،
  // کارگرِ صف همان پیام را دوباره می‌فرستد (پیام تکراری به شاگرد) — باید دیده شود
  await db.botOutbox
    .update({ where: { id }, data: { sentAt: new Date() } })
    .catch((e) => console.warn('[outbox] mark-sent failed:', id, (e as Error).message?.slice(0, 80)))
}

export async function markOutboxFailed(id: string, attempts: number, error: string): Promise<void> {
  // عقب‌افتادگی نمایی: ۵د، ۱۵د، ۴۵د، ۲س، ۶س، ۱۲س، ۲۴س …
  const backoffMs = [5, 15, 45, 120, 360, 720, 1440].map((m) => m * 60_000)
  const delay = backoffMs[Math.min(attempts - 1, backoffMs.length - 1)] ?? 24 * 3600_000
  await db.botOutbox
    .update({
      where: { id },
      data: { attempts, lastError: error.slice(0, 300), nextTryAt: new Date(Date.now() + delay) },
    })
    // دور ۴۱ — اگر backoff نوشته نشود، nextTryAt در گذشته می‌ماند و کارگرِ صف
    // بلافاصله دوباره تلاش می‌کند (چرخهٔ تنگِ فشار به API تلگرام) — باید دیده شود
    .catch((e) => console.warn('[outbox] mark-failed failed:', id, (e as Error).message?.slice(0, 80)))
}

/**
 * نگهبان صف (نسخهٔ ۲۵): پیامی که بیش از ۷۲ ساعت در صف مانده و ۵+ بار شکست
 * خورده، دیگر تلاش نمی‌شود (چت مرده/بلاک‌شده) — یک‌بار به استاد خبر داده
 * می‌شود و صف برای همیشه سبک می‌ماند. بدون این نگهبان، پیام مرده هر ۲۴
 * ساعت تا ابد تلاش می‌کرد.
 *
 * دور ۶۳ — هرسِ ردیف‌های مرده: deadها قبلاً «برای همیشه» در جدول می‌ماندند
 * (هیچ‌کس حذفشان نمی‌کرد) و DB بی‌جهت رشد می‌کرد. حالا مرده‌های کهنه‌تر
 * از ۱۴ روز در همان چرخهٔ نگهبان فیزیکی حذف می‌شوند (شمارش امروز با
 * deadAt حفظ می‌شود؛ آن‌ها که تازه مُرده‌اند برای گزارش باقی می‌مانند).
 */
export async function sweepDeadOutbox(): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - 72 * 3600_000)
    const stuck = await db.botOutbox.findMany({
      where: { sentAt: null, dead: false, attempts: { gte: 5 }, createdAt: { lt: cutoff } },
      take: 20,
      select: { id: true, chatId: true, attempts: true, createdAt: true, lastError: true },
    })
    if (stuck.length > 0) {
      await db.botOutbox.updateMany({ where: { id: { in: stuck.map((s) => s.id) } }, data: { dead: true, deadAt: new Date() } })
      void logBotEvent({
        kind: 'outbox',
        title: `نگهبان صف: ${faDigits(stuck.length)} پیام مرده بازنشسته شد`,
        detail: `چت‌های بدون تحویل بعد از ۷۲ ساعت: ${stuck.map((s) => s.chatId).join('، ').slice(0, 200)}`,
      })
    }
    // دور ۶۳ — هرسِ فیزیکیِ مرده‌های کهنه (>۱۴ روز) — جدول دیگر برای همیشه رشد نمی‌کند
    const prune = await db.botOutbox.deleteMany({ where: { dead: true, deadAt: { lt: new Date(Date.now() - 14 * 24 * 3600_000) } } }).catch(() => null)
    if (prune && prune.count > 0) {
      void logBotEvent({
        kind: 'outbox',
        title: `${faDigits(prune.count)} ردیفِ مردهٔ کهنه از صف حذف شد`,
        detail: 'ردیف‌های بازنشستهٔ قدیمی‌تر از ۱۴ روز فیزیکی پاک شدند — دیتابیس سبک و شمار صف دقیق می‌ماند.',
      })
    }
    return stuck.length
  } catch {
    return 0
  }
}

// ——— سوییچ قابلیت‌ها (۸۶) ———

export interface BotFeatures {
  weeklyChart: boolean
  playlist: boolean
  resourceSuggest: boolean
  streakGuard: boolean
  parentInstant: boolean
  birthday: boolean
  autoSessionSummary: boolean
  sessionSurvey: boolean
  pairNotify: boolean
  xpEnabled: boolean
}

const DEFAULT_FEATURES: BotFeatures = {
  weeklyChart: true,
  playlist: true,
  resourceSuggest: true,
  streakGuard: true,
  parentInstant: true,
  birthday: true,
  autoSessionSummary: true,
  sessionSurvey: true,
  pairNotify: true,
  xpEnabled: true,
}

export async function getBotFeatures(): Promise<BotFeatures> {
  const v = await getSetting<Partial<BotFeatures>>('botFeatures')
  return { ...DEFAULT_FEATURES, ...(v || {}) }
}

export async function saveBotFeatures(patch: Partial<BotFeatures>): Promise<BotFeatures> {
  const cur = await getBotFeatures()
  const next: BotFeatures = { ...cur }
  for (const key of Object.keys(DEFAULT_FEATURES) as (keyof BotFeatures)[]) {
    if (patch[key] !== undefined) next[key] = Boolean(patch[key])
  }
  await setSetting('botFeatures', next)
  return next
}

// ——— رمز دستورهای حساس (۸۹) ———

/** PIN فعلی (null = بدون رمز). ذخیره هش‌شده — خود رمز هرگز در DB نیست */
export async function getBotPinHash(): Promise<string | null> {
  const v = await getSetting<string>('botPinHash')
  return v || null
}

export async function setBotPin(pin: string | null): Promise<boolean> {
  const clean = String(pin || '').trim()
  if (clean === '') {
    await setSetting('botPinHash', null)
    return true
  }
  if (!/^\d{4,6}$/.test(clean.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))))) return false
  const { createHash } = await import('crypto')
  const normalized = clean.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
  await setSetting('botPinHash', createHash('sha256').update(`dk-bot-pin:${normalized}`).digest('hex'))
  return true
}

export async function verifyBotPin(pin: string): Promise<boolean> {
  const hash = await getBotPinHash()
  if (!hash) return true // بدون رمز — باز است
  const { createHash } = await import('crypto')
  const normalized = String(pin || '').trim().replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
  const computed = createHash('sha256').update(`dk-bot-pin:${normalized}`).digest('hex')
  return computed === hash
}
