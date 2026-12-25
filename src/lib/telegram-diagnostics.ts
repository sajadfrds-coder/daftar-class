/**
 * ————————————————————————————————————————————————
 *  telegram-diagnostics — پنل تشخیص و مشاهده‌پذیریِ ربات «دفتر کلاس»
 *  (دور ۶۳ — پک فوق سنگینِ دیباگ/بهبود/بهینه‌سازی)
 * ————————————————————————————————————————————————
 *
 *  سه کار در این ماژول:
 *   ۱. اندازه‌گیریِ زمانِ پردازشِ هر آپدیت (ring buffer درون‌حافظه‌ای،
 *      p50/p95/max + شمارندهٔ کندی‌های >۴ ثانیه + شمارندهٔ خطاهای پردازش).
 *      نویسنده: processUpdateOrdered در telegram.ts؛ خواننده: همین ماژول.
 *   ۲. botDiagnostics() — جمع‌آوریِ کاملِ سلامت: اتصال تلگرام، صف ارسال،
 *      مصرف امروز، کندی‌ها، خطاها، حافظهٔ پروسه، دیتابیس، زمان‌بند.
 *   ۳. renderDebugPanel() — رندرِ HTML فارسیِ پنل «/debug» برای خودِ استاد
 *      داخل تلگرام (و همین JSON از مسیر /api/telegram/diagnostics برای پنل وب).
 *
 *  قید معماری (فاز ۴): این ماژول فقط از «کف» (core/bot-stats/db/settings)
 *  می‌خواند — هرگز از telegram.ts (روتر) import استاتیک نمی‌گیرد؛ روتر
 *  این‌جا را می‌خواند. وضعیت روی globalThis می‌نشیند (الگوی پروژه:
 *  gNetHealth) تا در بیلدِ standalone همهٔ instanceها همان شمارنده را ببینند.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { getSetting } from './settings'
import { faDigits } from '@/lib/jalali'
import { getBotUsage, listBotEvents, logBotEvent, outboxStats } from './bot-stats'
import { escapeTelegramHtml, getTelegram, isPublicDeploy, pollHealthInfo } from './telegram-core'

/** آستانهٔ «کند» — آپدیتی که بیش از این طول بکشد رویدادِ کارایی می‌گیرد */
export const SLOW_UPDATE_MS = 4000
/** چند نمونهٔ اخیرِ زمانِ پردازش نگه می‌داریم (کافی برای p95 معنادار) */
const LAT_RING_CAP = 200
/** فاصلهٔ حداقلیِ ثبتِ رویدادِ کندی — ضد-اسپمِ لاگ */
const SLOW_EVENT_GAP_MS = 10 * 60_000
const BOT_EVENT_KIND = 'perf'

// ——— وضعیتِ تک‌نمونه روی globalThis (شاهدِ دور ۲۹: شمارندهٔ سطح-ماژول فقط در
// instance خودش به‌روز می‌شد و ping همیشه صفرِ instance خودش را می‌دید) ———
interface DiagState {
  startedAt: number
  latencies: number[]
  slowCount: number
  failureCount: number
  lastSlow: { chatId: string; ms: number; matched: string | null; at: number } | null
  slowEventLoggedAt: number
}
const gDiag = globalThis as unknown as { __dkDiag?: DiagState }
function diagState(): DiagState {
  gDiag.__dkDiag ??= {
    startedAt: Date.now(),
    latencies: [],
    slowCount: 0,
    failureCount: 0,
    lastSlow: null,
    slowEventLoggedAt: 0,
  }
  return gDiag.__dkDiag
}

/** (تست) بازنشانی وضعیت — فقط در سوئیت‌های تست صدا زده می‌شود */
export function __resetDiagnosticsForTest(): void {
  delete gDiag.__dkDiag
}

// ————————— ۱) ثبتِ زمانِ هر آپدیت —————————

/**
 * پایانِ پردازشِ یک آپدیت — زمانِ مصرف‌شده (ms) و مسیرِ matched را ثبت می‌کند.
 * کندیِ >۴ ثانیه شمرده می‌شود و (با فاصلهٔ ۱۰ دقیقه‌ای) رویداد «perf» برای
 * داشبورد استاد می‌سازد تا الگوی کندی دیده شود، نه فقط حس شود.
 */
export function noteUpdateOutcome(chatId: string, ms: number, matched: string | null): void {
  const s = diagState()
  s.latencies.push(Math.max(0, Math.round(ms)))
  if (s.latencies.length > LAT_RING_CAP) s.latencies.splice(0, s.latencies.length - LAT_RING_CAP)
  if (ms > SLOW_UPDATE_MS) {
    s.slowCount += 1
    s.lastSlow = { chatId, ms: Math.round(ms), matched, at: Date.now() }
    if (Date.now() - s.slowEventLoggedAt > SLOW_EVENT_GAP_MS) {
      s.slowEventLoggedAt = Date.now()
      void logBotEvent({
        kind: BOT_EVENT_KIND,
        title: 'پاسخِ ربات کند بود',
        chatId,
        detail: `پردازشِ این آپدیت ${faDigits(Math.round(ms / 100) / 10)} ثانیه طول کشید (مسیر: ${matched || 'نامشخص'}). اگر تکرار شد جای کارایی دارد.`,
      }).catch(() => {})
    }
  }
}

/** خطای پردازشِ آپدیت (تورِ ایمنیِ روتر خواست) — شمرده می‌شود تا در پنل دیده شود */
export function noteUpdateFailure(_chatId: string): void {
  diagState().failureCount += 1
}

export interface LatencySummary {
  n: number
  avgMs: number
  p50Ms: number
  p95Ms: number
  maxMs: number
  slow: number
  failures: number
}

/** خلاصهٔ آماریِ پاسخ‌گویی — از ring buffer تازه‌ترین ۲۰۰ آپدیت */
export function latencySummary(): LatencySummary {
  const s = diagState()
  const a = s.latencies
  const n = a.length
  if (n === 0) {
    return { n: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, slow: s.slowCount, failures: s.failureCount }
  }
  const sorted = [...a].sort((x, y) => x - y)
  const pick = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * (n - 1)))]
  return {
    n,
    avgMs: Math.round(a.reduce((acc, x) => acc + x, 0) / n),
    p50Ms: pick(0.5),
    p95Ms: pick(0.95),
    maxMs: sorted[n - 1],
    slow: s.slowCount,
    failures: s.failureCount,
  }
}

// ————————— ۲) جمع‌آوریِ سلامتِ کامل —————————

export interface BotDiagnostics {
  at: number
  uptimeSec: number
  /** دور ۶۴ — توکنِ ذخیره‌شده هست؟ (بدون آن ربات خاموش است و خط «اتصال» باید دروغ نگوید) */
  tokenConfigured: boolean
  /** اتصالِ این پروسه به api.telegram.org (ردگیریِ کوری — دور ۲۹) */
  net: { failStreak: number; blindForMs: number | null; lastOkAt: number | null }
  /** صف تحویل مجدد */
  queue: { pending: number; oldestAgeMin: number; deadToday: number; deadTotal: number }
  /** مصرف امروز (شمارندهٔ زنده + فلوش‌شده) */
  usage: { apiCalls: number; sent: number; failed: number }
  /** پاسخ‌گویی + شمارندهٔ خطاها */
  latency: LatencySummary
  lastSlow: { chatId: string; ms: number; matched: string | null; at: number } | null
  /** حافظهٔ پروسه */
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number }
  /** چندتایی‌های دیتابیس که وضعیت ربات را توصیف می‌کنند */
  db: { connectedStudents: number; connectedParents: number; pendingScheduled: number }
  /** حالت استقرار و وب‌هوک */
  mode: { publicDeploy: boolean; webhookUrl: string | null; liveWebhookActive: boolean | null }
  /** کهنگیِ نبضِ زمان‌بند (دقیقه) — بیشتر از ۱۰ دقیقه یعنی زمان‌بند خوابیده */
  schedulerAgeMin: number | null
  /** ۵ خطای اخیرِ ثبت‌شده در رخدادهای ربات */
  errors: { title: string; detail: string | null; at: number }[]
}

/** جمع‌آوریِ کاملِ سلامتِ ربات — همهٔ خواندن‌ها fail-soft هستند */
export async function botDiagnostics(): Promise<BotDiagnostics> {
  const [net, queue, usageRows, hb, t] = await Promise.all([
    Promise.resolve(pollHealthInfo()),
    outboxStats().catch(() => ({ pending: 0, oldestAgeMin: 0, deadToday: 0 })),
    getBotUsage(1).catch(() => [] as { apiCalls: number; sent: number; failed: number }[]),
    getSetting<number>('serverHeartbeatAt').catch(() => null),
    getTelegram().catch(() => null),
  ])

  const [connectedStudents, connectedParents, pendingScheduled, deadTotal, errEvents, liveWebhook] = await Promise.all([
    db.student.count({ where: { archived: false, telegramChatId: { not: null } } }).catch(() => 0),
    db.student.count({ where: { archived: false, parentChatId: { not: null } } }).catch(() => 0),
    db.scheduledMessage.count({ where: { sentAt: null } }).catch(() => 0),
    db.botOutbox.count({ where: { dead: true } }).catch(() => 0),
    listBotEvents({ kind: 'error', take: 5 }).catch(() => [] as { title: string; detail: string | null; at: string }[]),
    // بررسیِ زندهٔ وب‌هوک: import داینامیک (خواندنِ روتِ رله در زمانِ فراخوان، نه بارگذاری)
    import('./telegram')
      .then((m) => m.telegramWebhookActiveLive())
      .catch(() => null as boolean | null),
  ])

  const mem = process.memoryUsage()
  const today = usageRows[0] ?? { apiCalls: 0, sent: 0, failed: 0 }
  const s = diagState()
  return {
    at: Date.now(),
    uptimeSec: Math.round((Date.now() - s.startedAt) / 1000),
    tokenConfigured: Boolean(t?.botToken),
    net: { failStreak: net.failStreak, blindForMs: net.blindForMs, lastOkAt: net.lastOkAt },
    queue: {
      pending: queue.pending,
      oldestAgeMin: queue.oldestAgeMin,
      deadToday: queue.deadToday,
      deadTotal,
    },
    usage: { apiCalls: today.apiCalls ?? 0, sent: today.sent ?? 0, failed: today.failed ?? 0 },
    latency: latencySummary(),
    lastSlow: s.lastSlow
      ? { chatId: s.lastSlow.chatId, ms: s.lastSlow.ms, matched: s.lastSlow.matched, at: s.lastSlow.at }
      : null,
    memory: {
      rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
    },
    db: { connectedStudents, connectedParents, pendingScheduled },
    mode: {
      publicDeploy: isPublicDeploy(),
      webhookUrl: t?.webhookUrl ?? null,
      liveWebhookActive: liveWebhook === true,
    },
    schedulerAgeMin: hb && hb > 0 ? Math.max(0, Math.round((Date.now() - hb) / 60_000)) : null,
    errors: errEvents.map((e) => ({
      title: e.title,
      detail: e.detail ? e.detail.slice(0, 120) : null,
      at: Date.parse(e.at) || 0,
    })),
  }
}

// ————————— ۳) رندرِ پنلِ فارسیِ /debug —————————

function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return h > 0 ? `${faDigits(h)} ساعت و ${faDigits(m)} دقیقه` : `${faDigits(m)} دقیقه`
}

function fmtMs(ms: number): string {
  return ms >= 1000 ? `${faDigits(Math.round(ms / 100) / 10)} ثانیه` : `${faDigits(ms)} میلی‌ثانیه`
}

function fmtClock(ts: number | null): string {
  if (!ts) return '—'
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts))
  } catch {
    return '—'
  }
}

/** رندرِ HTML پنل تشخیص — خالص و بدون I/O؛ تست‌های رفتاری همین را می‌سنجند */
export function renderDebugPanel(d: BotDiagnostics): string {
  const net = !d.tokenConfigured
    ? '🛑 توکن ربات ذخیره نشده — ربات خاموش است (از پنل تنظیمات تلگرام، توکن را دوباره ذخیره کن)'
    : d.net.failStreak === 0
      ? `✅ سالم — آخرین فراخوانِ موفق: ${fmtClock(d.net.lastOkAt)}`
      : `⚠️ ${faDigits(d.net.failStreak)} شکستِ پیوسته (≈${faDigits(Math.round((d.net.blindForMs ?? 0) / 60000))} دقیقه) — پیام‌ها صف می‌شوند`
  const webhook =
    d.mode.liveWebhookActive === true
      ? `✅ فعال (لایو)${d.mode.webhookUrl ? ` — <code>${escapeTelegramHtml(d.mode.webhookUrl.slice(0, 60))}</code>` : ''}`
      : d.mode.liveWebhookActive === false
        ? '📨 غیرفعال — حالت Poll'
        : '❔ نامشخص (شبکه پاسخ نداد)'
  const sched =
    d.schedulerAgeMin == null
      ? '❔ نبضی ثبت نشده'
      : d.schedulerAgeMin > 10
        ? `🛑 ${faDigits(d.schedulerAgeMin)} دقیقه از آخرین چرخه گذشته — زمان‌بند خوابیده!`
        : `✅ آخرین چرخه: ${faDigits(d.schedulerAgeMin)} دقیقه پیش`
  const slowLine = d.latency.slow > 0 && d.lastSlow
    ? ` — آخرین: «${escapeTelegramHtml(d.lastSlow.matched || 'نامشخص')}» با ${fmtMs(d.lastSlow.ms)}`
    : ''
  const errorsBlock = d.errors.length
    ? d.errors
        .map(
          (e) =>
            `• ${escapeTelegramHtml(e.title)}${e.detail ? ` — <i>${escapeTelegramHtml(e.detail.slice(0, 80))}</i>` : ''} (${fmtClock(e.at)})`
        )
        .join('\n')
    : '— خطایی ثبت نشده ✅'

  return [
    '🔧 <b>گزارش سلامت ربات — دفتر کلاس</b>',
    '',
    `🕰 <b>زمان کارکرد:</b> ${fmtUptime(d.uptimeSec)} · حالت: ${d.mode.publicDeploy ? 'عمومی (ابر)' : 'اصلی (سندباکس)'}`,
    `📡 <b>اتصال تلگرام:</b> ${net}`,
    `🛰 <b>وب‌هوک:</b> ${webhook}`,
    `📥 <b>صف ارسال:</b> ${faDigits(d.queue.pending)} معلق · قدیمی‌ترین ${faDigits(d.queue.oldestAgeMin)} دقیقه · امروز ${faDigits(d.queue.deadToday)} بازنشسته · کل ${faDigits(d.queue.deadTotal)} مرده`,
    `📊 <b>مصرف امروز:</b> ${faDigits(d.usage.apiCalls)} فراخوان API · ${faDigits(d.usage.sent)} ارسال موفق · ${faDigits(d.usage.failed)} شکست`,
    `⏱ <b>پاسخ‌گویی (${faDigits(d.latency.n)} آپدیت اخیر):</b> میانه ${fmtMs(d.latency.p50Ms)} · p95 ${fmtMs(d.latency.p95Ms)} · کندترین ${fmtMs(d.latency.maxMs)}`,
    `🐢 <b>کندی‌ها (بیش از ۴ ثانیه):</b> ${faDigits(d.latency.slow)}${slowLine}`,
    `💥 <b>خطاهای پردازش آپدیت:</b> ${faDigits(d.latency.failures)}`,
    `🧠 <b>حافظهٔ پروسه:</b> RSS ${faDigits(d.memory.rssMb)} مگابایت · Heap ${faDigits(d.memory.heapUsedMb)}/${faDigits(d.memory.heapTotalMb)} مگابایت`,
    `🗄 <b>داده‌ها:</b> ${faDigits(d.db.connectedStudents)} شاگرد وصل · ${faDigits(d.db.connectedParents)} والد وصل · ${faDigits(d.db.pendingScheduled)} پیام زمان‌دار در انتظار`,
    `⏰ <b>زمان‌بند:</b> ${sched}`,
    '',
    '📋 <b>آخرین خطاهای ثبت‌شده:</b>',
    errorsBlock,
  ].join('\n')
}
