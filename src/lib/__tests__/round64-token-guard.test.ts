/**
 * دور ۶۴ — گاردهای «توکنِ گم‌شده» (پیامد حادثهٔ ۲۰۲۶-۱۲-۲۱)
 *
 *  حادثهٔ واقعی که این دور قفل می‌کند: ردیف تلگرام DB زنده بی‌توکن شد
 *  (بازیابی DB خراب + بدون اسنپ‌شات → DB تازه؛ کلید فرّارِ «telegram» هرگز
 *  سینک نمی‌شود). ربات کاملاً خاموش شد ولی هیچ ابزاری صدایش نکرد:
 *   • /api/ping همچنان ok:true و bot.blind:false می‌داد (بدون توکن هیچ
 *     فراخوان Bot API شروع نمی‌شود، پس failStreak صفر می‌ماند — «سبزِ دروغ»)
 *   • نگهبان HA بی‌سروصدا return می‌زد
 *   • پنل /debug خطِ «اتصال» را «✅ سالم» نشان می‌داد
 *   • /debug@BotName (پسوند نام ربات) هم رد می‌شد
 *
 *  قفل‌ها:
 *   ۱) رفتاری — پنل /debug بدون توکن خطِ خاموشیِ صریح می‌دهد؛ با توکن نمی‌دهد.
 *   ۲) رفتاری — رجکس دستور /debug پسوند @botname را می‌گیرد.
 *   ۳) سورس — آلارمِ یک‌ساعتهٔ getTelegram + رخداد پنل.
 *   ۴) سورس — پینگ فیلد configured دارد و از getTelegram می‌خواند.
 *   ۵) سورس — db.ts مسیر «DB تازه» عواقبِ فرّار را هشدار می‌دهد.
 *   ۶) سورس — HA بدون توکن خاموشِ بی‌صدا نیست (آلارم getTelegramِ همان خط).
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, beforeEach } from 'bun:test'
import { __resetDiagnosticsForTest, renderDebugPanel, type BotDiagnostics } from '../telegram-diagnostics'

const root = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')
const coreSrc = read('src/lib/telegram-core.ts')
const routerSrc = read('src/lib/telegram.ts')
const diagSrc = read('src/lib/telegram-diagnostics.ts')
const pingSrc = read('src/app/api/ping/route.ts')
const dbSrc = read('src/lib/db.ts')
const haSrc = read('src/lib/telegram-ha.ts')

beforeEach(() => {
  __resetDiagnosticsForTest()
})

// ————————— ۱) رفتاری: پنل /debug — بی‌توکن، صادق —————————

const fakeDiag = (tokenConfigured: boolean): BotDiagnostics => ({
  at: Date.now(),
  uptimeSec: 600,
  tokenConfigured,
  net: { failStreak: 0, blindForMs: null, lastOkAt: tokenConfigured ? Date.now() - 60_000 : null },
  queue: { pending: 0, oldestAgeMin: 0, deadToday: 0, deadTotal: 0 },
  usage: { apiCalls: 0, sent: 0, failed: 0 },
  latency: { n: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, slow: 0, failures: 0 },
  lastSlow: null,
  memory: { rssMb: 120, heapUsedMb: 60, heapTotalMb: 90 },
  db: { connectedStudents: 5, connectedParents: 2, pendingScheduled: 0 },
  mode: { publicDeploy: true, webhookUrl: null, liveWebhookActive: null },
  schedulerAgeMin: 2,
  errors: [],
})

test('round64: پنل /debug بدون توکن، «ربات خاموش» را صادقانه اعلام می‌کند', () => {
  const p = renderDebugPanel(fakeDiag(false))
  expect(p).toContain('توکن ربات ذخیره نشده')
  expect(p).toContain('ربات خاموش است')
  // همان حالتی که قبلاً «✅ سالم»ی دروغ نشان می‌داد
  expect(p).not.toContain('✅ سالم')
})

test('round64: پنل /debug با توکنِ سالم، خطِ عادی اتصال را می‌دهد (بدون آلارمِ توکن)', () => {
  const p = renderDebugPanel(fakeDiag(true))
  expect(p).toContain('✅ سالم')
  expect(p).not.toContain('توکن ربات ذخیره نشده')
})

// ————————— ۲) رفتاری: رجکس /debug با @botname —————————

test('round64: دستور /debug با پسوند @botname هم خوانده می‌شود (گروه/منوی تکمیل)', () => {
  const re = /^\/(debug|diag|diagnose|سلامت)(?:@[A-Za-z0-9_]+)?(\s|$)/i
  expect(re.test('/debug')).toBe(true)
  expect(re.test('/debug@daftar_class_bot')).toBe(true)
  expect(re.test('/DEBUG@Some_Bot ')).toBe(true)
  expect(re.test('/diag@bot1')).toBe(true)
  expect(re.test('/debug with args')).toBe(true) // فاصلهٔ مجاز بعد دستور
  // منفی‌ها: پیشوند مشابه، دستور خراب
  expect(re.test('/debugging')).toBe(false)
  expect(re.test('/debugx')).toBe(false)
  expect(re.test('debug')).toBe(false)
  expect(re.test('/myid')).toBe(false)
})

// ————————— ۳) سورس: آلارم getTelegram —————————

test('round64: getTelegram بی‌توکن آلارمِ لاگ + رخدادِ پنل با throttle یک‌ساعته دارد', () => {
  expect(coreSrc).toContain('دور ۶۴ — آلارمِ «توکن نیست؛ ربات خاموش است»')
  expect(coreSrc).toContain('__dkNoTokenAlarmAt')
  expect(coreSrc).toContain('توکن ربات در تنظیمات نیست — ربات خاموش است')
  // throttle واقعی ۱ ساعت (نه هر فراخوان)
  expect(coreSrc).toContain('> 3600_000')
  const gtStart = coreSrc.indexOf('export async function getTelegram(')
  const gtEnd = coreSrc.indexOf('export function isPublicDeploy', gtStart) > -1
    ? coreSrc.indexOf('export function isPublicDeploy', gtStart)
    : coreSrc.length
  const body = coreSrc.slice(gtStart, gtEnd)
  expect(body).toContain('logBotEvent')
})

test('round64: نگهبان HA بی‌توکن دیگر «بی‌سروصدا» نیست — آلارم همان تیک می‌سازد', () => {
  expect(haSrc).toContain('دور ۶۴ — بی‌توکن دیگر «بی‌سروصدا» برنمی‌گردیم')
})

// ————————— ۴) سورس: پینگ صادق —————————

test('round64: پینگ فیلد configured دارد و از getTelegram می‌خواند', () => {
  expect(pingSrc).toContain('configured')
  expect(pingSrc).toContain('await getTelegram()')
  expect(pingSrc).toContain("bot: { configured")
})

test('round64: پینگ بی‌توکن blind:false نمی‌گوید که «همه‌چیز سالم» تلقی شود', () => {
  // blind فقط وقتی معنا دارد که ربات اصلاً تنظیم شده باشد
  expect(pingSrc).toContain('blind: configured && p.failStreak >= 3')
})

// ————————— ۵) سورس: تشخیص + db —————————

test('round64: botDiagnostics فیلد tokenConfigured را می‌دهد (و پنل همان را می‌خواند)', () => {
  expect(diagSrc).toContain('tokenConfigured: Boolean(t?.botToken)')
  expect(diagSrc).toContain('tokenConfigured: boolean')
  expect(diagSrc).toContain('!d.tokenConfigured')
})

test('round64: db.ts مسیر «DB تازه» عواقبِ کلیدهای فرّار را صریح هشدار می‌دهد', () => {
  expect(dbSrc).toContain('توکن ربات تلگرام) باز نمی‌گردند')
  expect(dbSrc).toContain('توکن را از پنل دوباره ذخیره کن')
})

test('round64: OWNER (کد-قفل) در هر سه لایه دست‌نخورده — 6021582622', () => {
  expect(coreSrc).toContain("OWNER_TELEGRAM_CHAT_ID = '6021582622'")
  expect(coreSrc).toContain("isOwnerChat(t.teacherChatId)")
  expect(routerSrc).toContain('isOwnerChat(u.chatId)')
})
