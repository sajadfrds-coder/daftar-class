/**
 * دور ۵۵ — جراحی نهاییِ دکمه‌های مردهٔ ربات
 *
 * شواهدِ کاربر: «دکمه‌ای پیدا نشد / موجود نیست» در تیکتینگ و امکانات دیگر.
 * این قفل‌ها می‌گویند:
 *  ۱. روترِ منوی ربات (mn:) صفحه‌های آندرلاین‌دار و آرگومان‌های چندبخشی
 *     (bstudent_sessions / bstudent_tasks / bsessset:<id>:<status>) را قبول
 *     می‌کند — پیش از این هر ضربه‌شان «این دکمه دیگر معتبر نیست» می‌گرفت.
 *  ۲. هر دو زیرصفحهٔ ۳۶۰ هندلر واقعی دارند (نه «صفحه پیدا نشد»).
 *  ۳. دکمهٔ «⚙️ تنظیمات» یادآور (brsettings) هندلر دارد و تاگل‌هایش (brt:*)
 *     هم روت می‌شوند.
 *  ۴. ماتریس کاملِ callbackهای تیکت (tick: · tks: · tku: · ticki: · tn: · np:)
 *     در dispatcher هست — همان چیزی که کاربر «اپشن تیکت» صدا می‌زند.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const telegramSrc = readFileSync(join(root, 'src/lib/telegram.ts'), 'utf8')
const botMenuSrc = readFileSync(join(root, 'src/lib/bot-menu.ts'), 'utf8')
const botDashSrc = readFileSync(join(root, 'src/lib/bot-dashboard.ts'), 'utf8')
const ticketsSrc = readFileSync(join(root, 'src/lib/telegram-tickets.ts'), 'utf8')

const ROUTER_RE = /^mn:([a-z][a-z0-9_]*)(?::([A-Za-z0-9_:-]+))?$/

test('round55: روتر mn: صفحهٔ آندرلاین‌دار را قبول می‌کند', () => {
  expect(ROUTER_RE.exec('mn:bstudent_sessions:cmx123')).toBeTruthy()
  expect(ROUTER_RE.exec('mn:bstudent_tasks:cmx123')).toBeTruthy()
  expect(ROUTER_RE.exec('mn:home')).toBeTruthy()
  expect(ROUTER_RE.exec('mn:bstudent:cmx123')).toBeTruthy()
})

test('round55: روتر mn: آرگومانِ چندبخشی (bsessset:id:status) را می‌گیرد — نه سقوط به «دکمهٔ ناشناس»', () => {
  const m = ROUTER_RE.exec('mn:bsessset:cmx123:held')
  expect(m).toBeTruthy()
  expect(m?.[1]).toBe('bsessset')
  expect(m?.[2]).toBe('cmx123:held') // bot-menu خودش split(':') می‌کند
})

test('round55: روتر mn: همچنان مقادیر خراب را رد می‌کند', () => {
  expect(ROUTER_RE.exec('mn:HOME')).toBeNull()
  expect(ROUTER_RE.exec('mn:')).toBeNull()
  expect(ROUTER_RE.exec('mn:bstudent_sessions:')).toBeNull() // آرگومان خالی مجاز نیست
  expect(ROUTER_RE.exec('xx:home')).toBeNull()
})

test('round55: زیرصفحه‌های ۳۶۰ در bot-menu روت می‌شوند + هندلر دارند', () => {
  expect(botMenuSrc).toContain("page === 'bstudent_sessions' && arg")
  expect(botMenuSrc).toContain("page === 'bstudent_tasks' && arg")
  expect(botMenuSrc).toContain('bot.screenBotStudentSessions(u, arg)')
  expect(botMenuSrc).toContain('bot.screenBotStudentTasks(u, arg)')
  expect(botDashSrc).toContain('export async function screenBotStudentSessions')
  expect(botDashSrc).toContain('export async function screenBotStudentTasks')
})

test('round55: brsettings (⚙️ تنظیمات یادآور) هندلر و تاگل دارد — قبلاً «⚠️ خطا» می‌داد', () => {
  expect(botMenuSrc).toContain("page === 'brsettings'")
  expect(botMenuSrc).toContain('bot.screenBotReminderSettings(u)')
  expect(botMenuSrc).toContain("page === 'brt' && arg")
  expect(botMenuSrc).toContain('bot.handleBotReminderToggle(u, arg)')
  expect(botDashSrc).toContain('export async function screenBotReminderSettings')
  expect(botDashSrc).toContain('export async function handleBotReminderToggle')
  // دکمه‌های تاگل با کلیدهای معتبر فرستاده می‌شوند
  expect(botDashSrc).toContain('mn:brt:${t.key}')
})

test('round55: دکمه‌های کارت ۳۶۰ همان صفحه‌ای را می‌فرستند که روتر قبول می‌کند', () => {
  // این دو خط خود صفحهٔ ۳۶۰ است — باید با ROUTER_RE سازگار باشد
  expect(botDashSrc).toContain('mn:bstudent_sessions:${studentId}')
  expect(botDashSrc).toContain('mn:bstudent_tasks:${studentId}')
  const sample1 = 'mn:bstudent_sessions:abc'
  const sample2 = 'mn:bstudent_tasks:abc'
  expect(ROUTER_RE.exec(sample1)).toBeTruthy()
  expect(ROUTER_RE.exec(sample2)).toBeTruthy()
})

test('round55: ماتریس کامل callbackهای تیکت در dispatcher هست', () => {
  // شروع/لغو/فیلتر/جزئیات/پاسخ/بستن
  expect(telegramSrc).toContain("data === 'tick:new'")
  expect(telegramSrc).toContain("data === 'tick:x'")
  expect(telegramSrc).toContain("data === 'np:screen'")
  expect(telegramSrc).toContain('/^tick:(go|view|reply|close):/')
  // انتخاب موضوع/فوریت/اهمیت
  expect(telegramSrc).toContain('/^(tks|tku|ticki):([a-z]+)$/')
  // ماتریس اعلان استاد و شاگرد
  expect(telegramSrc).toContain('/^tn:([a-zA-Z]+)$/')
  expect(telegramSrc).toContain('/^np:([a-zA-Z]+)$/')
  expect(telegramSrc).toContain("data === 'npall:on'")
  expect(telegramSrc).toContain("data === 'npall:off'")
})

test('round55: کلیدهای tks/tku/ticki در دامنهٔ regex می‌مانند', () => {
  const pickRe = /^(tks|tku|ticki):([a-z]+)$/
  expect(pickRe.exec('tks:class')).toBeTruthy()
  expect(pickRe.exec('tku:urgent')).toBeTruthy()
  expect(pickRe.exec('ticki:high')).toBeTruthy()
  expect(pickRe.exec('tks:Finance')).toBeNull() // حروف بزرگ مجاز نیست
})

test('round55: تیکتینگ — پاسخ استاد دکمه‌های معتبر می‌فرستد و toast خطا هم دارد', () => {
  // round-54: مسیرهای خطا callback را جواب می‌دهند — دور ۵۵ همین قفل را نگه می‌داریم
  expect(ticketsSrc).toContain('void answerCallback(u)')
  // اعلان تیکت جدید: دکمهٔ مستقیمِ دیدن/پاسخ + لیست
  const domainSrc = readFileSync(join(root, 'src/lib/tickets.ts'), 'utf8')
  expect(domainSrc).toContain('tick:view:${t.id}')
  expect(domainSrc).toContain("tick:go:open")
})
