/**
 * دور ۸۴ — قفل‌های صفٔ بازبینیِ ربات، سابقهٔ تحویل‌ها و سیم‌کشیِ قیفِ مقاوم.
 *
 * الگوی قفلِ مسیرِ دور ۵۷: برای بخش‌هایی که به DB/تلگرام وابسته‌اند، «وجودِ
 * مسیر» در سورس قفل می‌شود؛ برای منطقِ خالص، رفتارِ واقعی تست می‌شود.
 */
import { test, expect } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { BOT_CALLBACK_ROUTES } from '../callback-registry'
import { PAGES } from '../bot-menu'
import { sanitizeRevisionNote, buildReturnTelegramText } from '../grading-queue'

const ROOT = join(import.meta.dir, '..', '..', '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

// ————— ۱) رجیستری — مسیرهای تازه ثبت شده‌اند —————

test('round84: رجیستری — v6:review و v6:tchk: و v6:tret: ثبت شده‌اند و marker در دیسپچر زنده است', () => {
  const rows = ['v6:review', 'v6:tchk:', 'v6:tret:'].map((p) =>
    BOT_CALLBACK_ROUTES.find((r) => r.produces === p)
  )
  for (const row of rows) {
    expect(row, `ردیفِ ${row?.produces ?? '?'} در رجیستری نیست`).toBeTruthy()
    const src = read(row!.routedIn)
    expect(src.includes(row!.marker), `${row!.routedIn} lacks ${row!.marker}`).toBe(true)
  }
})

test('round84: پوشش خانواده — هر سه callback تازه با پیشوندهای رجیستری پوشیده می‌شوند', () => {
  const prefixes = BOT_CALLBACK_ROUTES.map((r) => r.produces)
  const covered = (produced: string) =>
    prefixes.some((p) => produced === p || (p.endsWith(':') && produced.startsWith(p)))
  expect(covered('v6:review')).toBe(true)
  expect(covered('v6:tchk:abc123')).toBe(true)
  expect(covered('v6:tret:abc123')).toBe(true)
})

// ————— ۲) صفٔ بازبینی در ربات — قفلِ مسیر —————

test('round84: telegram-v6 — صفٔ بازبینی، ثبتِ بررسی و برگشت با یادداشت همه سیم‌کشی شده‌اند', () => {
  const v6 = read('src/lib/telegram-v6.ts')
  expect(v6).toContain('async function listReviewQueue')
  expect(v6).toContain('async function taskReturnText')
  expect(v6).toContain("data === 'v6:review'")
  expect(v6).toContain('/^v6:tchk:(.+)$/')
  expect(v6).toContain('/^v6:tret:(.+)$/')
  // گامِ متنیِ برگشت به dispatcher وصل است
  expect(v6).toContain("st.kind === 'taskret'")
  // برگشت وضعیت را به pending برمی‌گرداند و returnedAt/revisionNote ثبت می‌شود
  expect(v6).toContain("data: { status: 'pending' }")
  expect(v6).toContain('revisionNote: note')
  // اعلانِ شاگرد از قیفِ مقاوم می‌گذرد — نه ارسالِ خام
  expect(v6).toContain('notifyStudentTaskResult')
})

test('round84: استاد از فهرستِ تکالیفِ باز به صفٔ بازبینی می‌رسد — دکمهٔ با شمارنده', () => {
  const v6 = read('src/lib/telegram-v6.ts')
  expect(v6).toContain("callbackData: 'v6:review'")
  expect(v6).toContain('صفٔ بررسیِ تحویلی‌ها')
})

// ————— ۳) سابقهٔ تحویل‌ها (mn:subm) —————

test('round84: صفحهٔ سابقهٔ تحویل‌ها — PAGES، روترِ منو، رندرِ شاگرد و دکمهٔ ورود از صفحهٔ تکالیف', () => {
  expect(PAGES.has('subm')).toBe(true)
  const menu = read('src/lib/bot-menu.ts')
  expect(menu).toContain("case 'subm': return await screenSubmissions(u)")
  expect(menu).toContain('async function screenSubmissions')
  expect(menu).toContain("B('📜 سابقهٔ تحویل‌ها', 'mn:subm')")
  const tasks = read('src/lib/telegram-tasks.ts')
  expect(tasks).toContain('export async function renderSubmissionsScreen')
  // دکمه‌های رندر به کارتِ تکلیف می‌روند — مسیرِ tk زنده می‌ماند
  expect(tasks).toContain('callbackData: `tk:${t.id}`')
})

// ————— ۴) سیم‌کشیِ قیفِ مقاوم در هر چهار مسیر —————

test('round84: مسیرهای نتیجه از قیفِ مقاوم می‌گذرند — بررسیِ تکی، گروهی، برگشت، مدیا', () => {
  const route = read('src/app/api/tasks/[id]/route.ts')
  expect(route).toContain('notifyStudentTaskResult')
  expect(route).not.toContain('sendTelegramMessage(') // ارسالِ خام حذف شده

  const gq = read('src/lib/grading-queue.ts')
  expect(gq).toContain('notifyStudentTaskResult')
  expect(gq).toContain("kind: 'checked-bulk'")
  expect(gq).toContain("kind: 'returned'")

  const media = read('src/lib/telegram-media.ts')
  expect(media).toContain("source: 'bot-media'")
  expect(media).toContain('sendStoredTelegramFile')
})

test('round84: وب‌هوک/رله از گاردِ مشترکِ دستور می‌گذرند — منبعِ واحد در submission-multi', () => {
  const ha = read('src/lib/telegram-ha.ts')
  expect(ha).toContain('checkPendingSubmissionText') // hook همان‌جا هست، گارد داخل ماژول است
  const relay = read('src/app/api/telegram/relay/route.ts')
  expect(relay).toContain('checkPendingSubmissionText')
  const sm = read('src/lib/submission-multi.ts')
  // گاردِ خالصِ مشترک + لغوِ خارجی برای /cancel
  expect(sm).toContain('export function shouldBypassPendingText')
  expect(sm).toContain('export function cancelPendingSubmission')
  expect(sm).toContain('if (shouldBypassPendingText(u.text)) return false')
  const tg = read('src/lib/telegram.ts')
  expect(tg).toContain('cancelPendingSubmission') // /cancel صفِ چندفایلی را هم می‌بندد
})

// ————— ۵) منطقِ خالصِ یادداشت و متنِ برگشت —————

test('round84: sanitizeRevisionNote — سقفِ ۲۰۰۰، خالی → null، هم‌قاموسِ وب', () => {
  expect(sanitizeRevisionNote('   ')).toBeNull()
  expect(sanitizeRevisionNote('خب')).toBe('خب')
  expect(sanitizeRevisionNote('x'.repeat(2500)).length).toBe(2000)
  expect(sanitizeRevisionNote(123 as unknown as string)).toBeNull()
})

test('round84: متنِ برگشتِ گروهی — یادداشت داخل نقل‌قول + راهنمای ارسالِ مجدد', () => {
  const t = buildReturnTelegramText('سارا', 'تمرین فعل‌ها', 'فعل سوم را دوباره بفرست')
  expect(t).toContain('برگشت داده شد')
  expect(t).toContain('فعل سوم را دوباره بفرست')
  expect(t).toContain('دوباره بفرستی')
})
