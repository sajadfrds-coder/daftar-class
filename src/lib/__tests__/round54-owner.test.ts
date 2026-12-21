/**
 * دور ۵۴ — قفلِ رگرسیونِ مالکِ کد-قفل + جراحیِ دکمه‌های مرده
 *
 * این قفل‌ها می‌گویند:
 *  - آیدی عددی مالک (6021582622) در سورس قفل شده و هیچ تغییری (بازیابی DB،
 *    بازبذر، claim کس دیگر) نمی‌تواند شناسایی او را بردارد.
 *  - getTelegram همیشه گفتگوی مالک را «گفتگوی استاد» برمی‌گرداند.
 *  - دکمه‌های mkup (زمان جبرانی) و صفحات mn:mf* (ارسال چندفایلی) که پیش از
 *    این «دکمه پیدا نشد / صفحه پیدا نشد» می‌دادند، هندلر واقعی دارند.
 *  - مسیرهای خطای تیکت، callback را جواب می‌دهند (ساعت‌شنی تلگرام نمی‌چرخد).
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const telegramSrc = readFileSync(join(root, 'src/lib/telegram.ts'), 'utf8')
// دور ۵۹ / فاز ۴ — لایهٔ حمل‌ونقل به telegram-core.ts رفت؛ قفل‌های مالک دنبال آن
// در فایلِ تازه صادر می‌شوند (همان مقدار، همان تضمین).
const coreSrc = readFileSync(join(root, 'src/lib/telegram-core.ts'), 'utf8')
// دور ۶۰ / فاز ۴ — برش‌های دوم به بعد: ابزارهای مشترک/دامنه‌ها از روتر جدا شدند؛
// قفل‌های مالک دنبال نمادها در فایلِ تازه می‌مانند (همان مقدار، همان تضمین).
const sharedSrc = readFileSync(join(root, 'src/lib/telegram-shared.ts'), 'utf8')
const sessionsSrc = readFileSync(join(root, 'src/lib/telegram-sessions.ts'), 'utf8')
const mediaSrc = readFileSync(join(root, 'src/lib/telegram-media.ts'), 'utf8')
const botMenuSrc = readFileSync(join(root, 'src/lib/bot-menu.ts'), 'utf8')
const ticketsSrc = readFileSync(join(root, 'src/lib/telegram-tickets.ts'), 'utf8')
const ticketsDomainSrc = readFileSync(join(root, 'src/lib/tickets.ts'), 'utf8')

test('round54: آیدی مالک در سورس قفل شده — 6021582622', () => {
  expect(coreSrc).toContain("export const OWNER_TELEGRAM_CHAT_ID = '6021582622'")
  expect(coreSrc).toContain('export function isOwnerChat(')
  // فاساد: telegram.ts همچنان آن را بیرون می‌دهد — هیچ فراخوانی نشکند
  expect(telegramSrc).toContain("export * from './telegram-core'")
})

test('round54: getTelegram مقدار DB را با مالک کد-قفل بازمی‌نشانند (هر ۳ مسیر بازگشت)', () => {
  // هر سه نقطهٔ بازگشتِ getTelegram باید teacherChatId: effectiveTeacherChat_ID بدهند
  // (getTelegram حالا در telegram-core.ts است — دور ۵۹ / فاز ۴)
  const returns = coreSrc.match(/teacherChatId: effectiveTeacherChatId/g) || []
  expect(returns.length).toBeGreaterThanOrEqual(3)
})

test('round54: گیت‌های نقش مالک را بدون DB می‌شناسند', () => {
  // chatAuthorized — مالک همیشه عضو کلاس (دور ۶۰: در telegram-shared.ts)
  const chatAuth = sharedSrc.match(/async function chatAuthorized[\s\S]{0,700}/)?.[0] || ''
  expect(chatAuth).toContain('isOwnerChat(chatId)')
  // roleOf در bot-menu — مالک = استاد
  const roleOf = botMenuSrc.match(/async function roleOf[\s\S]{0,400}/)?.[0] || ''
  expect(roleOf).toContain('isOwnerChat(chatId)')
  // v6 + tickets — گیت استاد
  const v6 = readFileSync(join(root, 'src/lib/telegram-v6.ts'), 'utf8')
  const v6Gate = v6.match(/async function isTeacherChat[\s\S]{0,300}/)?.[0] || ''
  expect(v6Gate).toContain('isOwnerChat(chatId)')
  const tkGate = ticketsSrc.match(/async function isTeacherChat[\s\S]{0,300}/)?.[0] || ''
  expect(tkGate).toContain('isOwnerChat(chatId)')
})

test('round54: /start خالی و /whoami مالک را شخصی می‌شناسند', () => {
  expect(telegramSrc).toContain("if (isOwnerChat(u.chatId)) {\n    await rememberSeenChat(u, 'استاد')")
  expect(telegramSrc).toContain('استاد من و مالک کلاس')
})

test('round54: دکمهٔ mkup (زمان جبرانی) هندلر واقعی دارد — نه «دکمهٔ ناشناس»', () => {
  expect(telegramSrc).toContain("/^mkup:([^:]+):(.+)$/.exec(data)")
  // دور ۶۰: هندلر به telegram-sessions.ts رفت — قفل دنبالش (فاساد صادرش می‌کند)
  expect(sessionsSrc).toContain('async function handleMakeupConfirm(')
})

test('round54: صفحات mn:mf* (ارسال چندفایلی) به ماژول خودش روت می‌شوند — نه «صفحه پیدا نشد»', () => {
  expect(botMenuSrc).toContain("page === 'mf' || page === 'mfd' || page === 'mfx'")
  expect(botMenuSrc).toContain("handleSubmissionCallback(u, page, arg)")
  // دکمهٔ ورود به جریان چندفایلی روی کارت تحویل (دور ۶۰: کارت در telegram-media.ts)
  expect(mediaSrc).toContain('mn:mfstart:${taskId}')
  // چکِ pending در مسیر Poll هم هست (نه فقط وب‌هوک)
  expect(telegramSrc).toContain("await import('./submission-multi')")
})

test('round54: مسیرهای خطای تیکت callback را جواب می‌دهند (ساعت‌شنی نمی‌چرخد)', () => {
  // studentNotifScreen
  const notifScr = ticketsSrc.match(/export async function studentNotifScreen[\s\S]{0,500}/)?.[0] || ''
  expect(notifScr).toContain('if (u.isCallback) void answerCallback(u)')
  // ticketView — مسیر «ناموجود»
  const viewScr = ticketsSrc.match(/export async function ticketView[\s\S]{0,800}/)?.[0] || ''
  expect(viewScr).toContain("if (!t) {")
  const viewNotfound = viewScr.split('if (!t) {')[1]?.slice(0, 300) || ''
  expect(viewNotfound).toContain('void answerCallback(u)')
  // ticketReplyPrompt — مسیر «بسته/ناموجود»
  const replyScr = ticketsSrc.match(/export async function ticketReplyPrompt[\s\S]{0,900}/)?.[0] || ''
  expect(replyScr).toContain('void answerCallback(u)')
})

test('round54: اعلان تیکت جدیدِ استاد دکمهٔ پاسخ مستقیم دارد', () => {
  expect(ticketsDomainSrc).toContain('tick:view:${t.id}')
  expect(ticketsDomainSrc).toContain('tick:go:open')
  expect(ticketsDomainSrc).toContain('💬 دیدن و پاسخ به این تیکت')
})

test('round54: پیش‌نویس تیکت TTL دارد (نقشه برای همیشه رشد نمی‌کند)', () => {
  expect(ticketsSrc).toContain('TICKET_DRAFT_TTL_MS')
  expect(ticketsSrc).toContain('ticketDrafts.delete(k)')
})
