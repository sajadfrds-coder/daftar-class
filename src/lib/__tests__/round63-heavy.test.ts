/**
 * دور ۶۳ — پک فوق سنگینِ دیباگ/بهبود/بهینه‌سازی (ربات تلگرام)
 *
 *  قفل‌های این دور:
 *   ۱) رفتاری — ماژول تشخیص: ringِ زمانِ آپدیت (n/avg/p50/p95/max/کند/خطا) و
 *      رندرِ پنلِ /debug (بخش‌ها، ارقام فارسی، escape خطاهای خام).
 *   ۲) رفع باگ — پنج مورد روی سورس قفل می‌شوند (به سبک پروژه):
 *      چندتکه‌ای (باقی‌مانده در صف) · ریپلایِ گم‌شده (صف + noEnqueue) ·
 *      شمارش دوبل apiCalls · صفِ dead (dead:false + هرس ۱۴روزه) ·
 *      isOwnerChat مالکِ کد-قفل پابرجا.
 *   ۳) بهینه‌سازی — یک getTelegram برای کلِ زنجیرهٔ دکمه‌ها؛ throttle نوشتنِ
 *      دفترچهٔ پنل‌ها؛ مسیر API تشخیص موجود است.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, beforeEach } from 'bun:test'
import {
  __resetDiagnosticsForTest,
  latencySummary,
  noteUpdateFailure,
  noteUpdateOutcome,
  renderDebugPanel,
  SLOW_UPDATE_MS,
  type BotDiagnostics,
} from '../telegram-diagnostics'

const root = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')
const coreSrc = read('src/lib/telegram-core.ts')
const statsSrc = read('src/lib/bot-stats.ts')
const routerSrc = read('src/lib/telegram.ts')
const diagSrc = read('src/lib/telegram-diagnostics.ts')

beforeEach(() => {
  __resetDiagnosticsForTest()
})

// ————————— ۱) رفتاری: ماژول تشخیص —————————

test('round63: latencySummary روی وضعیتِ خالی همه‌چیز صفر است', () => {
  const s = latencySummary()
  expect(s.n).toBe(0)
  expect(s.avgMs).toBe(0)
  expect(s.p95Ms).toBe(0)
  expect(s.maxMs).toBe(0)
  expect(s.slow).toBe(0)
  expect(s.failures).toBe(0)
})

test('round63: ring زمانِ آپدیت — میانگین/درصدی/بیشینه از نمونه‌های ثبت‌شده', () => {
  for (const ms of [100, 200, 300, 400, 1000]) noteUpdateOutcome('10', ms, 'mn:home')
  const s = latencySummary()
  expect(s.n).toBe(5)
  expect(s.avgMs).toBe(400)
  expect(s.p50Ms).toBe(300)
  expect(s.maxMs).toBe(1000)
  expect(s.slow).toBe(0) // همه زیر آستانهٔ کندی
})

test('round63: کندیِ بالای آستانه شمرده می‌شود و خطاهای پردازش جدا', () => {
  noteUpdateOutcome('10', SLOW_UPDATE_MS + 500, 'grafica')
  noteUpdateFailure('10')
  noteUpdateFailure('10')
  const s = latencySummary()
  expect(s.slow).toBe(1)
  expect(s.failures).toBe(2)
})

test('round63: ring حداکثر ۲۰۰ نمونه نگه می‌دارد — قدیمی‌ها می‌افتند', () => {
  for (let i = 0; i < 250; i++) noteUpdateOutcome('10', 50, null)
  expect(latencySummary().n).toBe(200)
})

test('round63: p95 برای نمونهٔ واحد همان نمونه است (بدون NaN/undefined)', () => {
  noteUpdateOutcome('10', 123, null)
  const s = latencySummary()
  expect(s.p50Ms).toBe(123)
  expect(s.p95Ms).toBe(123)
  expect(Number.isFinite(s.p95Ms)).toBe(true)
})

// ————————— ۲) رفتاری: رندر پنل /debug —————————

const fakeDiag = (): BotDiagnostics => ({
  at: Date.now(),
  uptimeSec: 3600 * 2 + 5 * 60,
  tokenConfigured: true, // دور ۶۴ — فیلد تازه: توکن هست
  net: { failStreak: 0, blindForMs: null, lastOkAt: Date.now() - 60_000 },
  queue: { pending: 3, oldestAgeMin: 12, deadToday: 1, deadTotal: 7 },
  usage: { apiCalls: 120, sent: 90, failed: 2 },
  latency: { n: 25, avgMs: 800, p50Ms: 700, p95Ms: 1500, maxMs: 1600, slow: 1, failures: 2 },
  lastSlow: { chatId: '55', ms: 4600, matched: 'grafica', at: Date.now() - 300_000 },
  memory: { rssMb: 210.5, heapUsedMb: 90.2, heapTotalMb: 120.4 },
  db: { connectedStudents: 14, connectedParents: 6, pendingScheduled: 2 },
  mode: { publicDeploy: true, webhookUrl: 'https://example.com/hook', liveWebhookActive: true },
  schedulerAgeMin: 3,
  errors: [{ title: 'خطای نمونه', detail: 'boom <script> x', at: Date.now() - 500_000 }],
})

test('round63: پنل /debug همهٔ بخش‌های تشخیص را دارد (اتصال/صف/مصرف/کندی/زمان‌بند/خطا)', () => {
  const p = renderDebugPanel(fakeDiag())
  for (const needle of [
    'گزارش سلامت ربات',
    'اتصال تلگرام',
    'وب‌هوک',
    'صف ارسال',
    'مصرف امروز',
    'پاسخ‌گویی',
    'کندی',
    'خطاهای پردازش',
    'حافظهٔ پروسه',
    'داده‌ها',
    'زمان‌بند',
    'آخرین خطاهای ثبت‌شده',
  ]) {
    expect(p).toContain(needle)
  }
})

test('round63: پنل /debug ارقام فارسی می‌سازد و متن خامِ خطا escape می‌شود', () => {
  const p = renderDebugPanel(fakeDiag())
  expect(p).toContain('۱۲۰') // apiCalls
  expect(p).toContain('۱.۵ ثانیه') // p95:1500ms به ثانیهٔ فارسی
  expect(p).toContain('۳') // pending
  expect(p).toContain('&lt;script&gt;') // خطای خام هرگز HTML تلگرام را نمی‌شکند
  expect(p).not.toContain('<script>')
})

test('round63: پنل /debug حالتِ نگران را صادقانه نشان می‌دهد (شکست پیوسته/زمان‌بند خوابیده)', () => {
  const d = fakeDiag()
  d.net = { failStreak: 4, blindForMs: 90_000, lastOkAt: null }
  d.schedulerAgeMin = 25
  const p = renderDebugPanel(d)
  expect(p).toContain('شکستِ پیوسته')
  expect(p).toContain('زمان‌بند خوابیده')
})

// ————————— ۳) رفع باگ‌ها (قفل سورس) —————————

test('round63: باگ چندتکه‌ای — صف فقط «باقی‌ماندهٔ تکه‌ها» را می‌گیرد نه کل متن', () => {
  expect(coreSrc).toContain('const htmlRemaining = chunks.slice(i).join')
  expect(coreSrc).toContain('دور ۶۳ (رفع باگ چندتکه‌ای)')
})

test('round63: باگ گم‌شدن ریپلای — مسیرِ ریپلای بومی خطای گذرا را صف می‌کند با لنگر ریپلای', () => {
  expect(coreSrc).toContain('دور ۶۳ (رفع باگ گم‌شدن ریپلای)')
  // enqueue با replyToTgId در همان تابع
  const fnStart = coreSrc.indexOf('export async function sendTelegramHtmlWithReply')
  const fnEnd = coreSrc.indexOf('export async function sendTelegramHtml', fnStart + 10)
  const fnBody = coreSrc.slice(fnStart, fnEnd)
  expect(fnBody).toContain('replyToTgId: replyToMessageId')
  expect(fnBody).toContain('noEnqueue')
})

test('round63: retryOutbox خودش noEnqueue می‌دهد تا ردیف تکراری نسازد', () => {
  expect(routerSrc).toContain("{ noEnqueue: true }")
})

test('round63: شمارش دوبلِ فراخوان API حذف شد — tg() تنها شمارنده است', () => {
  const fnStart = coreSrc.indexOf('export async function sendTelegramHtmlWithReply')
  const fnEnd = coreSrc.indexOf('export async function sendTelegramHtml', fnStart + 10)
  expect(coreSrc.slice(fnStart, fnEnd)).not.toContain('bumpApiCall()')
  const dlStart = coreSrc.indexOf('export async function downloadTelegramFile')
  const dlEnd = coreSrc.indexOf('function splitTelegramText', dlStart)
  expect(coreSrc.slice(dlStart, dlEnd)).not.toContain('bumpApiCall()')
})

test('round63: صف dead — شمار «در انتظار» فقط ردیف‌های زنده و هرسِ ۱۴روزهٔ مرده‌ها', () => {
  expect(statsSrc).toContain('count({ where: { sentAt: null, dead: false } })')
  expect(statsSrc).toContain('dead: true, deadAt: { lt: new Date(Date.now() - 14 * 24 * 3600_000) } }')
})

test('round63: OWNER (کد-قفل) دست‌نخورده — 6021582622', () => {
  expect(coreSrc).toContain("OWNER_TELEGRAM_CHAT_ID = '6021582622'")
})

// ————————— ۴) بهینه‌سازی + سیم‌کشی —————————

test('round63: مسیر داغ callback یک getTelegram برای کل زنجیره دارد (نه ۹ فراخوان جدا)', () => {
  expect(routerSrc).toContain('const tCb = await getTelegram()')
  expect(routerSrc).not.toContain('const tgSet = await getTelegram()')
  expect(routerSrc).not.toContain('const tgGate = await getTelegram()')
})

test('round63: دستور /debug و دکمهٔ dbg (مالک/استاد) سیم‌کشی شده‌اند', () => {
  expect(routerSrc).toContain('/(debug|diag|diagnose')
  expect(routerSrc).toContain("data === 'dbg'")
  expect(routerSrc).toContain('botDiagnostics()')
  expect(routerSrc).toContain('renderDebugPanel(d)')
})

test('round63: تایمینگِ آپدیت‌ها به ماژول تشخیص وصل است (نگهبان کندی)', () => {
  expect(routerSrc).toContain('noteUpdateOutcome(u.chatId, Date.now() - t0, r.matched)')
  expect(routerSrc).toContain('noteUpdateFailure(u.chatId)')
})

test('round63: throttle نوشتنِ دفترچهٔ پنل‌ها (نه upsert در هر کلیک منو)', () => {
  expect(coreSrc).toContain('PANELS_WRITE_GAP_MS')
  expect(coreSrc).toContain('schedulePanelsPersist()')
})

test('round63: مسیر API تشخیص برای پنل وب موجود است', () => {
  const route = read('src/app/api/telegram/diagnostics/route.ts')
  expect(route).toContain('botDiagnostics')
  expect(route).toContain('currentTeacher')
})

test('round63: لایه‌بندی — تشخیص روتر را import استاتیک نمی‌کند (یکنواخت با فاز ۴)', () => {
  expect(diagSrc).not.toContain("from './telegram'")
  expect(diagSrc).toContain("from './telegram-core'")
})
