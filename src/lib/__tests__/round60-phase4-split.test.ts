/**
 * دور ۶۰ — فاز ۴ (بالغ‌سازی مهندسی): شکستن telegram.ts تک‌دستی به ۶ ماژول دامنه
 *
 *  نقشهٔ راه فاز ۴: «telegram.ts ماژولار». دور ۵۹ برش اول را برد (htransport →
 *  telegram-core، ۱۶۷۰ خط). این دور بقیهٔ بسته را یک‌جا بست:
 *   telegram-shared ۲۷۲ خط · telegram-sessions ۵۱۹ · telegram-tasks ۱۰۱۵ ·
 *   telegram-chat ۵۲۶ · telegram-media ۴۹۰ · telegram-stats ۴۸۳ — در مجموع
 *  ~۳۰۰۰ خط جابه‌جا، روتر ۵۲۴۹ → ~۲۳۱۷ خط (فقط سیم‌کشی + Poll/Webhook + صف).
 *
 *  این قفل‌ها همان روش دور ۵۹ را ادامه می‌دهند — به‌جای اسکنِ سورسِ خالص،
 *  «رفتار» لایه‌های تازه را می‌سنجند:
 *   ۱. فاساد: telegram.ts هر ۷ ماژول را صادر می‌کند (۴۱ فراخوان بیرونی سالم)
 *   ۲. یک‌طرفه بودن لایه‌ها: هیچ ماژول دامنه‌ای به telegram.ts برنمی‌گردد
 *   ۳. رفتار توابع خالص منتقل‌شده (پارسر دقیقه، بازهٔ ماه جلالی، لغو گفتگو)
 *   ۴. تک‌نمونه بودن وضعیتِ فلوی گفتگو (shared) — قلبِ جابه‌جایی امن
 *   ۵. صفر alert() در UI (آیتم i18n همین دور بسته شد)
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')
const telegramSrc = read('src/lib/telegram.ts')
const sharedSrc = read('src/lib/telegram-shared.ts')
const sessionsSrc = read('src/lib/telegram-sessions.ts')
const tasksSrc = read('src/lib/telegram-tasks.ts')
const chatSrc = read('src/lib/telegram-chat.ts')
const mediaSrc = read('src/lib/telegram-media.ts')
const statsSrc = read('src/lib/telegram-stats.ts')
const DOMAIN_MODULES = [
  'src/lib/telegram-shared.ts',
  'src/lib/telegram-sessions.ts',
  'src/lib/telegram-tasks.ts',
  'src/lib/telegram-chat.ts',
  'src/lib/telegram-media.ts',
  'src/lib/telegram-stats.ts',
]

// ————————— ۱) فاساد —————————

test('round60: telegram.ts فاسادِ کامل — هر ۷ ماژول را صادر می‌کند', () => {
  expect(telegramSrc).toContain("export * from './telegram-core'")
  expect(telegramSrc).toContain("export * from './telegram-shared'")
  expect(telegramSrc).toContain("export * from './telegram-sessions'")
  expect(telegramSrc).toContain("export * from './telegram-tasks'")
  expect(telegramSrc).toContain("export * from './telegram-chat'")
  expect(telegramSrc).toContain("export * from './telegram-media'")
  expect(telegramSrc).toContain("export * from './telegram-stats'")
})

// ————————— ۲) لایه‌بندی یک‌طرفه —————————

test('round60: هیچ ماژول دامنه‌ای به telegram.ts (روتر) import نمی‌کند', () => {
  for (const mod of DOMAIN_MODULES) {
    const src = read(mod)
    expect(src).not.toContain("from './telegram'")
    expect(src).not.toContain("from '@/lib/telegram'")
  }
})

test('round60: shared هیچ ماژول دامنه‌ای را import نمی‌کند (کفِ معماری)', () => {
  for (const name of ['telegram-sessions', 'telegram-tasks', 'telegram-chat', 'telegram-media', 'telegram-stats']) {
    expect(sharedSrc).not.toContain(`from './${name}'`)
  }
})

test('round60: جهت وابستگی دامنه‌ها برقرار است — media→{chat,tasks}, بقیه→shared', () => {
  // media تنها ماژولی است که به دو دامنهٔ دیگر وابسته است (تحویل رسانه‌ای)
  expect(mediaSrc).toContain("from './telegram-chat'")
  expect(mediaSrc).toContain("from './telegram-tasks'")
  // sessions/tasks/chat/stats فقط از shared/core می‌گیرند — نه از همدیگر
  for (const src of [sessionsSrc, tasksSrc, chatSrc, statsSrc]) {
    for (const name of ['telegram-sessions', 'telegram-tasks', 'telegram-chat', 'telegram-media', 'telegram-stats']) {
      expect(src).not.toContain(`from './${name}'`)
    }
  }
})

// ————————— ۳) رفتار توابع خالص منتقل‌شده —————————

test('round60: parseMinutesInput — ارقام فارسی، ساعت و نیم، 2h، «ساعت و نیم»', async () => {
  const { parseMinutesInput } = await import('../telegram-tasks')
  expect(parseMinutesInput('۴۵')).toBe(45)
  expect(parseMinutesInput('۹۰ دقیقه')).toBe(90)
  expect(parseMinutesInput('۱.۵ ساعت')).toBe(90)
  expect(parseMinutesInput('2h')).toBe(120)
  expect(parseMinutesInput('ساعت و نیم')).toBe(90)
  expect(parseMinutesInput('نیم ساعت')).toBe(30)
  expect(parseMinutesInput('45')).toBe(45)
  expect(parseMinutesInput('مرسی')).toBeNull()
  expect(parseMinutesInput('')).toBeNull()
})

test('round60: jalaliMonthRange — سال کبیسه/چرخش ماه و برچسب جلالی', async () => {
  const { jalaliMonthRange } = await import('../telegram-stats')
  const r0 = jalaliMonthRange(0)
  // برچسب = «نام ماه شمسی + سال جلالی» (مثل «آذر ۱۴۰۵») — سال با ارقام فارسی
  expect(r0.label).toMatch(/^[آ-ی‌]+ [۰-۹]{4}$/)
  expect(r0.end.getTime()).toBeGreaterThan(r0.start.getTime())
  // ماه بعدی از پایانِ ماه جاری شروع می‌شود (پیوستگی بازه‌ها)
  const r1 = jalaliMonthRange(1)
  expect(r1.start.getTime()).toBe(r0.end.getTime())
  // بازگشت به عقب هم قرینه است
  const rm1 = jalaliMonthRange(-1)
  expect(r0.start.getTime()).toBe(rm1.end.getTime())
})

test('round60: CONV_CANCEL_RE — واژه‌های خروج از جریان نیمه‌کاره', async () => {
  const { CONV_CANCEL_RE } = await import('../telegram-shared')
  expect(CONV_CANCEL_RE.test('لغو')).toBe(true)
  expect(CONV_CANCEL_RE.test('بی‌خیال')).toBe(true)
  expect(CONV_CANCEL_RE.test('انصراف')).toBe(true)
  expect(CONV_CANCEL_RE.test('کنسل')).toBe(true)
  expect(CONV_CANCEL_RE.test('cancel')).toBe(true)
  expect(CONV_CANCEL_RE.test('لغو کن')).toBe(false) // فقط کلیدواژهٔ خالی
  expect(CONV_CANCEL_RE.test('سلام')).toBe(false)
})

test('round60: setConversation/dropConversation — وضعیت فلوی گفتگو تک‌نمونه است', async () => {
  const shared = await import('../telegram-shared')
  const chatId = `r60-${Date.now()}`
  shared.setConversation(chatId, 'student_note', '')
  // همین ماژول از مسیر فاساد هم دیده می‌شود (تک‌نمونه)
  const facade = await import('../telegram')
  expect(facade.dropConversation).toBe(shared.dropConversation)
  facade.dropConversation(chatId)
  // peek بعد از drop خالی است
  expect(shared.peekConversation(chatId)).toBeNull()
})

// ————————— ۴) جا‌به‌جایی هندلرها — ساختار —————————

test('round60: هر خانوادهٔ هندلر در ماژول خودش نشسته است', () => {
  expect(sharedSrc).toContain('export async function notifyTeacher(')
  expect(sharedSrc).toContain('async function awardXp')
  expect(sharedSrc).toContain('export async function whoIsChat')
  expect(sessionsSrc).toContain('async function handleSessionCallback')
  expect(sessionsSrc).toContain('async function handleMakeupConfirm')
  expect(sessionsSrc).toContain('export async function sendSessionSurvey')
  expect(tasksSrc).toContain('export async function sendTaskToTelegram')
  expect(tasksSrc).toContain('export async function recordTaskTime')
  expect(tasksSrc).toContain('export async function runSubmissionSideEffects')
  expect(chatSrc).toContain('async function handleChatInbox')
  expect(chatSrc).toContain('async function handleTeacherChatMedia')
  expect(mediaSrc).toContain('async function handleIncomingMedia')
  expect(mediaSrc).toContain('async function processSubmissionMedia')
  expect(statsSrc).toContain('export async function sendChartToChat')
  expect(statsSrc).toContain('async function handleProgresoCommand')
})

test('round60: روتر لاغر شده — دیگر هندلرِ دامنه در خودش نیست', () => {
  for (const gone of [
    'async function handleIncomingMedia',
    'async function handleChatInbox',
    'async function handleProgresoCommand',
    'async function sendTaskToTelegram',
    'async function handleSessionCallback',
    'async function whoIsChat',
    'async function notifyTeacher',
  ]) {
    expect(telegramSrc).not.toContain(gone)
  }
  // و همچنان روترِ واقعی است: دیسپچ callback در همین فایل می‌ماند
  expect(telegramSrc).toContain('export async function processUpdate')
  expect(telegramSrc).toContain("mnm = /^mn:([a-z][a-z0-9_]*)")
})

test('round60: پس از برش، telegram.ts زیر سقف ۲۴۰۰ خط است (۵۲۴۹ →)', () => {
  const lineCount = telegramSrc.split('\n').length
  expect(lineCount).toBeLessThan(2400)
  expect(lineCount).toBeGreaterThan(1500)
})

// ————————— ۵) صفر alert() —————————

test('round60: هیچ alert() خامی در UI نمانده (آیتم i18n فاز ۴ بسته شد)', () => {
  const extras = read('src/components/student/student-extras.tsx')
  expect(extras).not.toContain('alert(')
  expect(extras).toContain("toast({")
  const parentFin = read('src/components/parent-finance.tsx')
  expect(parentFin).not.toContain('alert(')
  expect(parentFin).toContain("toast({")
})
