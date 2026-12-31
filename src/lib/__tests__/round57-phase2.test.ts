/**
 * دور ۵۷ — فاز ۲ (دیباگ جدی و بستن باگ‌های باز) — قفل رگرسیون
 *
 * این دور همهٔ بستهٔ فاز ۲ نقشهٔ راه را می‌بندد:
 *  ۱. سه دکمهٔ مردهٔ ربات (tnotifs · bcalmonth · ttime جلسه‌ای) هندلر واقعی دارند.
 *  ۲. رجیستری انطباق تولید↔هندلر callback: هر callback تولیدشده در ماژول‌های
 *     ربات باید با رجیستری پوشیده شود و هر ردیفِ رجیستری باید marker مسیرش را
 *     در فایل دیسپچر واقعاً داشته باشد — دکمهٔ مردهٔ آینده در CI می‌گیرد.
 *  ۳. TOCTOU بستن تیکت بسته شد (بستن اتمیک با updateMany شرطی).
 *  ۴. اعلان صادقانهٔ تیکت: نتیجهٔ notifyTeacherNewTicket دیگر بی‌صدا نیست.
 *  ۵. بازخورد صوتی استاد در تحویل مجددِ چندفایلی حذف نمی‌شود + feedback-audio
 *     «ذخیره-اول» است.
 *  ۶. مدت آزمون سمت سرور + سقف تلاش مجدد.
 *  ۷. claim بوت بی‌سروصدا (INSERT OR IGNORE به‌جای create+P2002).
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')

const telegramSrc = read('src/lib/telegram.ts')
const botMenuSrc = read('src/lib/bot-menu.ts')
const botDashSrc = read('src/lib/bot-dashboard.ts')
const ticketsTgSrc = read('src/lib/telegram-tickets.ts')
const ticketsDomainSrc = read('src/lib/tickets.ts')
const advancedSrc = read('src/lib/advanced-reminders.ts')
const registrySrc = read('src/lib/callback-registry.ts')
const examsRouteSrc = read('src/app/api/exams/take/route.ts')
const settingsSrc = read('src/lib/settings.ts')
const seedSrc = read('src/lib/seed.ts')
const teachersSrc = read('src/lib/teachers.ts')
const subMultiSrc = read('src/lib/submission-multi.ts')
const feedbackAudioSrc = read('src/app/api/tasks/[id]/feedback-audio/route.ts')

// ————————— ۱) سه دکمهٔ مرده —————————

test('round57: tnotifs (اعلان‌های من استاد) ورودی ماتریس دارد — نه «صفحه پیدا نشد»', () => {
  expect(botMenuSrc).toContain("page === 'tnotifs'")
  expect(botMenuSrc).toContain('teacherNotifsScreen')
  expect(ticketsTgSrc).toContain('export async function teacherNotifsScreen')
  // تاگل‌های tn:<key> از قبل بودند؛ حالا رندر مشترک است نه کپی دوباره
  expect(ticketsTgSrc).toContain('renderTeacherNotifsScreen')
})

test('round57: bcalmonth (تقویم ماه) هندلر در زنجیرهٔ روتر دارد', () => {
  expect(botMenuSrc).toContain("page === 'bcalmonth')")
  expect(botMenuSrc).toContain('bot.screenBotCalendarMonth(u)')
  expect(botDashSrc).toContain('export async function screenBotCalendarMonth')
  expect(botDashSrc).toContain('getMonthCalendar')
})

test('round57: ttime جلسه‌ای به stime مهاجرت کرد — دکمهٔ پیگیری پس از کلاس صدا دارد', () => {
  // تولید: یادآور پیشرفته دیگر ttime:<sessionId> نمی‌فرستد (در کد، نه کامنت تاریخچه)
  expect(advancedSrc).toContain('callbackData: `stime:${session.id}`')
  expect(advancedSrc).not.toContain('callbackData: `ttime:')
  // دیسپچ: سه مسیر stime/smin/scustom
  expect(telegramSrc).toContain("stm = /^stime:(.+)$/")
  expect(telegramSrc).toContain('smnm = /^smin:([^:]+):(\\d+)$/')
  expect(telegramSrc).toContain("scm = /^scustom:(.+)$/")
  // گفتگوی متنی برای عدد دلخواه
  expect(telegramSrc).toContain("'session_time'")
  // دور ۶۰ / فاز ۴: هندلرها به telegram-tasks.ts رفتند — قفل دنبالشان
  const tasksSrc = read('src/lib/telegram-tasks.ts')
  expect(tasksSrc).toContain('async function handleSessionTimeText')
  expect(tasksSrc).toContain('async function recordSessionPractice')
})

test('round57: شکستِ askTaskTime دیگر بی‌صدا نیست', () => {
  // دور ۶۰ / فاز ۴: شاخه در telegram-tasks.ts است — قفل دنبالش
  const tasksSrc = read('src/lib/telegram-tasks.ts')
  const branch = "if (kind === 'time') {"
  const idx = tasksSrc.indexOf(branch)
  expect(idx).toBeGreaterThan(0)
  const seg = tasksSrc.slice(idx, idx + 400)
  expect(seg).toContain('const r = await askTaskTime(payload)')
  expect(seg).toContain('if (!r.ok)')
})

test('round57: callback ناشناس به منوی اصلی fallback می‌کند — نه فقط toast خطا', () => {
  const idx = telegramSrc.indexOf("'[telegram] unmatched callback:'")
  const seg = telegramSrc.slice(idx, idx + 900)
  expect(seg).toContain('handleMenuCallback')
  expect(seg).toContain('این دکمه دیگر فعال نیست')
})

// ————————— ۲) رجیستری انطباق تولید↔هندلر —————————

// همان اسکنِ production که رجیستری بر اساسش ساخته شد
const BOT_MODULES = [
  'src/lib/telegram.ts',
  'src/lib/telegram-shared.ts',
  'src/lib/telegram-sessions.ts',
  'src/lib/telegram-tasks.ts',
  'src/lib/telegram-chat.ts',
  'src/lib/telegram-media.ts',
  'src/lib/telegram-stats.ts',
  'src/lib/bot-menu.ts',
  'src/lib/bot-dashboard.ts',
  'src/lib/telegram-tickets.ts',
  'src/lib/telegram-v5.ts',
  'src/lib/telegram-v6.ts',
  'src/lib/submission-multi.ts',
  'src/lib/advanced-reminders.ts',
  'src/lib/yt-daily-bot.ts',
  'src/lib/messaging.ts',
  'src/lib/smart-reminders.ts',
]

function extractProducedCallbacks(src: string): string[] {
  // callbackData: 'lit' | "lit" | `tpl ${x}` → بخش ایستا (بدون جای‌گذاری‌ها)
  const re = /callbackData:\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)/g
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const raw = m[1] ?? m[2] ?? m[3] ?? ''
    const staticPart = raw.replace(/\$\{[^}]*\}/g, '')
    if (staticPart) out.push(staticPart)
  }
  return out
}

test('round57: هر callback تولیدشده با رجیستری پوشیده می‌شود — دکمهٔ مردهٔ تازه CI را می‌شکند', async () => {
  const { BOT_CALLBACK_ROUTES } = await import('../callback-registry')
  const prefixes = BOT_CALLBACK_ROUTES.map((r) => r.produces)
  expect(prefixes.length).toBeGreaterThanOrEqual(60)
  const uncovered: string[] = []
  for (const mod of BOT_MODULES) {
    const src = read(mod)
    for (const produced of extractProducedCallbacks(src)) {
      const covered = prefixes.some((p) => produced === p || (p.endsWith(':') && produced.startsWith(p)))
      if (!covered) uncovered.push(`${mod} → ${produced}`)
    }
  }
  expect(uncovered).toEqual([])
})

test('round57: هر ردیف رجیستری marker مسیرش را در فایل دیسپچر دارد', async () => {
  const { BOT_CALLBACK_ROUTES } = await import('../callback-registry')
  expect(BOT_CALLBACK_ROUTES.length).toBeGreaterThan(60)
  const cache = new Map<string, string>()
  const missing: string[] = []
  for (const row of BOT_CALLBACK_ROUTES) {
    if (!cache.has(row.routedIn)) cache.set(row.routedIn, read(row.routedIn))
    if (!cache.get(row.routedIn)!.includes(row.marker)) missing.push(`${row.routedIn} lacks ${row.marker}`)
  }
  expect(missing).toEqual([])
})

test('round57: isKnownCallbackData — پوشش خانواده‌ها و مقدارهای کامل', async () => {
  const { isKnownCallbackData } = await import('../callback-registry')
  expect(isKnownCallbackData('mn:thome')).toBe(true)
  expect(isKnownCallbackData('mn:tnotifs')).toBe(true)
  expect(isKnownCallbackData('stime:abc123')).toBe(true)
  expect(isKnownCallbackData('smin:abc123:45')).toBe(true)
  expect(isKnownCallbackData('tick:view:xyz')).toBe(true)
  expect(isKnownCallbackData('v6:tasks')).toBe(true)
  expect(isKnownCallbackData('v6fin')).toBe(true)
  expect(isKnownCallbackData('notaswipe')).toBe(true)
  // ناشناخته‌ها: نه در رجیستری، نه با پیشوند خانواده
  expect(isKnownCallbackData('zz:whatever')).toBe(false)
  expect(isKnownCallbackData('randombutton')).toBe(false)
})

// ————————— ۳) TOCTOU بستن تیکت —————————

test('round57: closeTicket اتمیک است — دو بستن هم‌زمان فقط یک اعلان می‌فرستد', () => {
  const idx = ticketsDomainSrc.indexOf('export async function closeTicket')
  const seg = ticketsDomainSrc.slice(idx, idx + 900)
  expect(seg).toContain('updateMany')
  expect(seg).toContain("status: { not: 'closed' }")
  // اعلان فقط بعد از بردِ claim است؛ شاخهٔ alreadyClosed اعلان نمی‌فرستد
  expect(seg).toContain('claimed.count === 0')
  expect(seg).toContain('alreadyClosed: true')
  // الگوی قدیمی findUnique←update غیرواقعی حذف شده
  expect(seg).not.toMatch(/const ticket = await db\.ticket\.update\(/)
})

// ————————— ۴) اعلان صادقانهٔ تیکت —————————

test('round57: notifyTeacherNewTicket نتیجهٔ تحویل را برمی‌گرداند و پیام شاگرد صادق است', () => {
  expect(ticketsDomainSrc).toContain('export interface TeacherNotifyResult')
  expect(ticketsDomainSrc).toContain("reason: 'sent' | 'off' | 'no-config' | 'error'")
  // ربات: نتیجه را می‌گیرد و در BotEvent ثبت می‌کند
  expect(ticketsTgSrc).toContain('const notify = await notifyTeacherNewTicket(t)')
  expect(ticketsTgSrc).toContain("kind: 'warn'")
  expect(ticketsTgSrc).toContain('notify.sent')
})

// ————————— ۵) بازخورد صوتی —————————

test('round57: تحویل مجدد چندفایلی بازخورد صوتی استاد را حذف نمی‌کند', () => {
  // دور ۹۰ — ترمیمِ قفل: دور ۸۸ قاعدهٔ مرگ‌شناسی به هستهٔ خالصِ web-submit-core
  // رفت (collectDoomedSubmissionKeys) و همین قفل به خانهٔ تازه چسباند شد —
  // رفتار همان است، حالا با دو ضمانتِ تازه (صدا فقط با صدای تازه محکوم
  // می‌شود؛ ارجاع‌های تاریخچه محافظت‌اند).
  const coreSrc = read('src/lib/web-submit-core.ts')
  const idx = coreSrc.indexOf('export function collectDoomedSubmissionKeys')
  expect(idx).toBeGreaterThan(0)
  const seg = coreSrc.slice(idx, idx + 500)
  // بازخوردِ صوتیِ استاد (feedbackAudioPath) در بدنهٔ مرگ‌شناسی نیست — مالِ استاد است
  expect(seg).not.toContain('feedbackAudioPath')
  // صدای قبلیِ شاگرد فقط وقتی محکوم می‌شود که صدای تازه آمده (ضد ارجاعِ آویخته)
  expect(seg).toContain('input.hasNewAudio ? input.oldAudioKey : undefined')
  // keepKeys همیشه کسر می‌شوند — فایل‌های تازه و ارجاع‌های تاریخچه هرگز پاک نمی‌شوند
  expect(seg).toContain('!keep.has(k)')
  // در مسیرِ ربات هم صدای تازه‌ای جانشین نمی‌شود — hasNewAudio همیشه false
  const callAt = subMultiSrc.indexOf('collectDoomedSubmissionKeys({')
  expect(callAt).toBeGreaterThan(0)
  const obj = subMultiSrc.slice(callAt, subMultiSrc.indexOf('})', callAt))
  expect(obj).toContain('hasNewAudio: false')
  expect(obj).not.toContain('feedbackAudioPath')
})

test('round57: feedback-audio ذخیره-اول است — شکستِ ذخیره فایل قبلی را نمی‌کشد', () => {
  expect(feedbackAudioSrc).toContain('ذخیره-اول، حذف-بعد')
  // ترتیب در کل فایل: saveFile قبل از update؛ حذفِ فایل قدیمی فقط بعد از موفقیت DB
  const saveAt = feedbackAudioSrc.indexOf('const key = await saveFile')
  const updAt = feedbackAudioSrc.indexOf('feedbackAudioPath: key')
  const delAt = feedbackAudioSrc.indexOf('deleteStoredFile(oldPath)')
  expect(saveAt).toBeGreaterThan(0)
  expect(updAt).toBeGreaterThan(saveAt)
  expect(delAt).toBeGreaterThan(updAt)
  // فایلِ تازه در شکستِ DB پاک می‌شود (بدون یتیم)
  expect(feedbackAudioSrc).toContain('deleteStoredFile(key)')
})

// ————————— ۶) آزمون —————————

test('round57: مدت آزمون سمت سرور و سقف تلاش در exams.ts تعریف و به‌کار رفته', () => {
  expect(read('src/lib/exams.ts')).toContain('export function examAttemptExpired')
  expect(read('src/lib/exams.ts')).toContain('export const MAX_EXAM_ATTEMPTS = 5')
  expect(examsRouteSrc).toContain('examAttemptExpired(exam.durationMin, prev.startedAt)')
  expect(examsRouteSrc).toContain('examAttemptExpired(attempt.exam.durationMin, attempt.startedAt)')
  expect(examsRouteSrc).toContain('MAX_EXAM_ATTEMPTS')
})

test('round57: examAttemptExpired — خالص و درست', async () => {
  const { examAttemptExpired } = await import('../exams')
  const t0 = new Date('2026-12-20T10:00:00Z')
  const at30 = new Date('2026-12-20T10:30:00Z')
  const at31grace = new Date('2026-12-20T10:31:30Z') // 30دقیقه + 90ثانیه
  const at29 = new Date('2026-12-20T10:29:59Z')
  expect(examAttemptExpired(30, t0, at30)).toBe(false) // دقیقاً تمام‌شده ولی در مهلت
  expect(examAttemptExpired(30, t0, at31grace)).toBe(true) // فراتر از مهلت + گریس
  expect(examAttemptExpired(30, t0, at29)).toBe(false)
  expect(examAttemptExpired(null, t0, at31grace)).toBe(false) // آزمون بی‌زمان هرگز منقضی نمی‌شود
  expect(examAttemptExpired(0, t0, at31grace)).toBe(false)
})

// ————————— ۷) claim بوت بی‌سروصدا —————————

test('round57: claim بوت INSERT OR IGNORE است — prisma:error از لاگ می‌رود', () => {
  expect(settingsSrc).toContain('export async function insertSettingIgnore')
  expect(settingsSrc).toContain('INSERT OR IGNORE INTO Setting')
  // seed و default-teacher از همان درجِ بی‌سروصدا استفاده می‌کنند
  expect(seedSrc).toContain('insertSettingIgnore')
  expect(teachersSrc).toContain('insertSettingIgnore')
  // و الگوی قدیمی create-و-P2002 در بوت حذف شده
  expect(seedSrc).not.toContain("db.setting.create({ data: { key: 'seeded'")
  expect(teachersSrc).not.toContain('db.setting.create({ data: { key: SEED_CLAIM_KEY')
})
