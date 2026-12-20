/**
 * دور ۵۹ — فاز ۴ (بالغ‌سازی مهندسی)، برشِ اول: لایهٔ حمل‌ونقل به telegram-core.ts
 *
 *  نقشهٔ راه فاز ۴: «شکستن telegram.ts به ماژول‌های router/handlers/media».
 *  این دور اولین برش است — ~۱۶۰۰ خط حمل‌ونقل/ارسال/کیبورد/پنل بدون هیچ
 *  تغییرِ رفتار از تک‌فایلِ ۶۸۷۳ خطی جدا شد. این قفل‌ها به‌جای اسکنِ سورس،
 *  خودِ «رفتار» لایهٔ تازه را می‌سنجند (هدفِ همان فاز: قفل رفتاری):
 *   ۱. رفتارِ توابع خالصِ هسته (شناسه‌ها، escape، ماسک، ضد-تکرار آپدیت)
 *   ۲. فاسادِ telegram.ts همچنان همهٔ نمادهای هسته را صادر می‌کند (۴۱ فراخوان)
 *   ۳. یک‌طرفه بودن لایه‌بندی: هسته هرگز از telegram.ts import نمی‌کند
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const telegramSrc = readFileSync(join(root, 'src/lib/telegram.ts'), 'utf8')
const coreSrc = readFileSync(join(root, 'src/lib/telegram-core.ts'), 'utf8')

// ————————— ۱) رفتار توابع خالصِ هسته —————————

test('round59: normalizeChatId — ارقام فارسی/عربی به لاتین + پاکسازی فاصله', async () => {
  const { normalizeChatId } = await import('../telegram-core')
  expect(normalizeChatId(' ۰۹۱۲ ۳۴۵۶۷۸۹ ')).toBe('09123456789')
  expect(normalizeChatId('٠١٢٣')).toBe('0123')
  expect(normalizeChatId(' @my_channel ')).toBe('@my_channel')
  expect(normalizeChatId('  -1001234  ')).toBe('-1001234')
})

test('round59: isValidTelegramChatId — فقط آیدی عددی معتبر (مثبت یا چنل)', async () => {
  const { isValidTelegramChatId } = await import('../telegram-core')
  expect(isValidTelegramChatId('123456')).toBe(true)
  expect(isValidTelegramChatId('-1001234567890')).toBe(true)
  expect(isValidTelegramChatId('abc')).toBe(false)
  expect(isValidTelegramChatId('-12')).toBe(false) // کوتاه‌تر از سه رقم
  expect(isValidTelegramChatId('')).toBe(false)
})

test('round59: escapeTelegramHtml — کاراکترهای HTML فرار می‌کنند', async () => {
  const { escapeTelegramHtml } = await import('../telegram-core')
  expect(escapeTelegramHtml('<b>')).toBe('&lt;b&gt;')
  expect(escapeTelegramHtml('a & b')).toBe('a &amp; b')
  expect(escapeTelegramHtml('سلام عادی')).toBe('سلام عادی')
})

test('round59: maskPhones — شمارهٔ موبایل در متن لاگ ماسک می‌شود', async () => {
  const { maskPhones } = await import('../telegram-core')
  const out = maskPhones('زنگ زد: 09123456789')
  expect(out).not.toContain('09123456789')
  expect(out).toContain('•••••')
})

test('round59: markProcessed — ضد-تکرارِ آپدیت: دومی رد می‌شود، پاک‌سازی کار می‌کند', async () => {
  const { markProcessed, invalidateProcessedUpdates } = await import('../telegram-core')
  invalidateProcessedUpdates()
  const bigId = 987654321 + Math.floor(Math.random() * 1000)
  expect(markProcessed(bigId)).toBe(true) // اولی می‌گذرد
  expect(markProcessed(bigId)).toBe(false) // تکراری رد می‌شود
  invalidateProcessedUpdates()
  expect(markProcessed(bigId)).toBe(true) // بعد از پاک‌سازی دوباره می‌گذرد
})

test('round59: isOwnerChat — گیتِ مالکِ کد-قفل رفتاری درست دارد', async () => {
  const { isOwnerChat } = await import('../telegram-core')
  expect(isOwnerChat('6021582622')).toBe(true)
  expect(isOwnerChat(' 6021582622 ')).toBe(true)
  expect(isOwnerChat('123456789')).toBe(false)
  expect(isOwnerChat(null)).toBe(false)
})

test('round59: isPublicDeploy — پرچمِ TELEGRAM_POLL_DISABLED را می‌خواند', async () => {
  const { isPublicDeploy } = await import('../telegram-core')
  // در محیط تست پرچم ست نیست — نمونهٔ عمومی نیستیم
  expect(isPublicDeploy()).toBe(false)
})

// ————————— ۲) فاساد —————————

test('round59: telegram.ts فاسادِ کاملِ هسته است — export * از telegram-core', () => {
  expect(telegramSrc).toContain("export * from './telegram-core'")
  // و importهای داخلی‌اش از همان هسته
  expect(telegramSrc).toContain("from './telegram-core'")
})

test('round59: هسته یک‌طرفه است — هرگز از telegram.ts import نمی‌کند', () => {
  expect(coreSrc).not.toContain("from './telegram'")
  expect(coreSrc).not.toContain("from '@/lib/telegram'")
})

test('round59: صادرات کلیدی هسته سرِ جایشان هستند', () => {
  expect(coreSrc).toContain('export const OWNER_TELEGRAM_CHAT_ID')
  expect(coreSrc).toContain('export async function getTelegram(')
  expect(coreSrc).toContain('export async function answerCallback(')
  expect(coreSrc).toContain('export async function deliverPanel(')
  expect(coreSrc).toContain('export async function editTelegramMessage(')
  expect(coreSrc).toContain('export async function sendTelegramHtml(')
  expect(coreSrc).toContain('export async function sendTelegramFile(')
  expect(coreSrc).toContain('export async function downloadTelegramFile(')
  expect(coreSrc).toContain('export async function bulkSendTelegram(')
  expect(coreSrc).toContain('export function mainKeyboard(')
  expect(coreSrc).toContain('export function backRow(')
  expect(coreSrc).toContain('export async function menuKeyboardFor(')
  expect(coreSrc).toContain('export function maskPhones(')
  expect(coreSrc).toContain('export function isPublicDeploy(')
  expect(coreSrc).toContain('export function setNetRecoveryHook(')
  expect(coreSrc).toContain('export function markProcessed(')
})
