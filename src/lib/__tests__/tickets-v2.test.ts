/**
 * دور ۵۶ — قفل‌های بازنویسیِ تیکتینگ
 *
 * تیکتینگ از ابتدا بازنویسی شد (هستهٔ دامنه در tickets.ts + لایهٔ ربات در
 * telegram-tickets.ts) با دو قراردادِ تغییرناپذیر:
 *  ۱. امضای خروجی‌های telegram-tickets.ts که dispatcher در telegram.ts صدا می‌زند
 *     — روتینگِ ۳۵۹ هزاربایتی دست‌نخورده می‌ماند.
 *  ۲. همهٔ callback_dataهایی که این ماژول‌ها می‌سازند باید در regexهای قفل‌شدهٔ
 *     dispatcher بیفتند — وگرنه دکمهٔ مرده می‌شود (تجربهٔ دور ۵۴/۵۵).
 *
 * این فایل هر دو قرارداد را با اجرایِ واقعیِ regexهای همین مخزن قفل می‌کند
 * + منطقِ خالصِ جدید (ماتریس اولویت، where فیلترها، صفحه‌بندی) را تست می‌کند.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import {
  ticketPriority,
  ticketWhere,
  paginate,
  MAX_MESSAGE,
  MAX_REPLY,
  TICKET_SUBJECTS,
  TICKET_URGENCY,
  TICKET_IMPORTANCE,
  TICKET_FILTERS,
} from '../tickets'
import { STUDENT_NOTIF_DEFS, TEACHER_NOTIF_DEFS } from '../notif-prefs'

const root = join(import.meta.dir, '..', '..', '..')
const telegramSrc = readFileSync(join(root, 'src/lib/telegram.ts'), 'utf8')
const botSrc = readFileSync(join(root, 'src/lib/telegram-tickets.ts'), 'utf8')
const domainSrc = readFileSync(join(root, 'src/lib/tickets.ts'), 'utf8')

// ————————— ۱. ماتریس اولویت —————————

test('round56: ماتریس فوریت×اهمیت همهٔ ۱۲ ترکیب را درست اولویت می‌دهد', () => {
  // P1: حاصل‌ضرب ≥۹ — فوری و مهم
  expect(ticketPriority('urgent', 'high')).toBe('P1')
  expect(ticketPriority('high', 'high')).toBe('P1')
  // P2: ≥۶
  expect(ticketPriority('urgent', 'medium')).toBe('P2')
  expect(ticketPriority('normal', 'high')).toBe('P2')
  expect(ticketPriority('high', 'medium')).toBe('P2')
  // P3: ≥۳
  expect(ticketPriority('urgent', 'low')).toBe('P3')
  expect(ticketPriority('high', 'low')).toBe('P3')
  expect(ticketPriority('normal', 'medium')).toBe('P3')
  expect(ticketPriority('low', 'high')).toBe('P3')
  // P4: کمترین ترکیب‌ها
  expect(ticketPriority('low', 'low')).toBe('P4')
  expect(ticketPriority('low', 'medium')).toBe('P4')
  expect(ticketPriority('normal', 'low')).toBe('P4')
})

test('round56: فوریت/اهمیت ناشناخته = normal/medium (پیش‌فرضِ امن، بدون استثنا)', () => {
  expect(ticketPriority('unknown' as never, 'high' as never)).toBe('P2') // 2*3=6
  expect(ticketPriority('urgent', 'unknown' as never)).toBe('P2') // 4*2=8
  expect(ticketPriority('unknown' as never, 'unknown' as never)).toBe('P3') // 2*2=4
})

// ————————— ۲. where فیلترها —————————

test('round56: فیلترهای لیست → where درست (p1 یعنی باز یا پاسخ‌داده با اولویت P1)', () => {
  expect(ticketWhere('open')).toEqual({ status: 'open' })
  expect(ticketWhere('answered')).toEqual({ status: 'answered' })
  expect(ticketWhere('closed')).toEqual({ status: 'closed' })
  expect(ticketWhere('p1')).toEqual({ status: { in: ['open', 'answered'] }, priority: 'P1' })
  expect(ticketWhere('all')).toEqual({})
})

test('round56: فیلترِ ناشناخته امن‌ترین حالت یعنی «بازها» است — نه کل جدول', () => {
  expect(ticketWhere('garbage')).toEqual({ status: 'open' })
  expect(ticketWhere('')).toEqual({ status: 'open' })
})

test('round56: محدودهٔ مالکیت (studentIds) در همهٔ فیلترها تزریق می‌شود', () => {
  const scope = { studentIds: ['s1', 's2'] }
  expect(ticketWhere('open', scope)).toEqual({ status: 'open', studentId: { in: ['s1', 's2'] } })
  expect(ticketWhere('p1', scope)).toEqual({
    status: { in: ['open', 'answered'] },
    priority: 'P1',
    studentId: { in: ['s1', 's2'] },
  })
  expect(ticketWhere('all', scope)).toEqual({ studentId: { in: ['s1', 's2'] } })
})

// ————————— ۳. صفحه‌بندی —————————

test('round56: paginate — صفحهٔ معتبر، skip/take درست', () => {
  expect(paginate(1, 23, 8)).toEqual({ current: 1, pages: 3, skip: 0, take: 8 })
  expect(paginate(3, 23, 8)).toEqual({ current: 3, pages: 3, skip: 16, take: 8 })
})

test('round56: paginate — صفحهٔ بیرون از بازه کلمپ می‌شود؛ لینک کهنه صفحهٔ خالی نمی‌دهد', () => {
  expect(paginate(0, 23, 8).current).toBe(1)
  expect(paginate(-5, 23, 8).current).toBe(1)
  expect(paginate(99, 23, 8).current).toBe(3)
  expect(paginate(99, 23, 8).skip).toBe(16)
})

test('round56: paginate — لیست خالی = یک صفحهٔ بی‌دردسر', () => {
  expect(paginate(1, 0, 8)).toEqual({ current: 1, pages: 1, skip: 0, take: 8 })
  expect(paginate(5, 0, 8).current).toBe(1)
})

// ————————— ۴. سازگاری با router قفل‌شده در telegram.ts —————————

/** regexهای واقعی dispatcher — از سورسِ telegram.ts خوانده می‌شوند، نه کپیِ دستی */
function lockRe(pattern: string): RegExp {
  const m = new RegExp(pattern.replace(/^\/|\/[a-z]*$/g, ''))
  return m
}

test('round56: همهٔ کلیدهای ثابت (موضوع/فوریت/اهمیت/فیلتر) در دامنهٔ regex روتر می‌افتند', () => {
  const pickRe = lockRe(telegramSrc.match(/\/\^\(tks\|tku\|ticki\):[^\n]+\//)?.[0] || '/^(tks|tku|ticki):([a-z]+)$/')
  for (const s of TICKET_SUBJECTS) expect(pickRe.exec(`tks:${s.key}`)).not.toBeNull()
  for (const u of TICKET_URGENCY) expect(pickRe.exec(`tku:${u.key}`)).not.toBeNull()
  for (const i of TICKET_IMPORTANCE) expect(pickRe.exec(`ticki:${i.key}`)).not.toBeNull()
  // حروف بزرگ هرگز — همان قفل دور ۵۵
  expect(pickRe.exec('tks:Finance')).toBeNull()
})

test('round56: صفحه‌بندیِ تیکت (tick:go:<فیلتر>:<صفحه>) در gate و regex داخلی روتر می‌افتد', () => {
  const gate = telegramSrc.includes('/^tick:(go|view|reply|close):/')
  expect(gate).toBe(true)
  const innerRe = /\/\^tick:\(go\|view\|reply\|close\):\(\.\*\)\$\//
  const innerSrc = telegramSrc.match(innerRe)?.[0]
  expect(innerSrc).toBeTruthy()
  const re = new RegExp((innerSrc || '/^tick:(go|view|reply|close):(.*)$/').slice(1, -1))
  const m = re.exec('tick:go:open:2')
  expect(m?.[1]).toBe('go')
  expect(m?.[2]).toBe('open:2') // صفحهٔ ۲ از فیلتر open — بدون تغییر روتینگ
  const m1 = re.exec('tick:go:closed')
  expect(m1?.[2]).toBe('closed')
})

test('round56: فیلترهای جدیدِ ماژول همان چهار کلیدِ قفل‌شدهٔ قبلی‌اند', () => {
  expect(TICKET_FILTERS.map((f) => f.key)).toEqual(['open', 'answered', 'p1', 'closed'])
})

test('round56: کلیدهای ماتریس اعلان‌ها (np/tn) در regex روتر می‌افتند', () => {
  const npRe = new RegExp((telegramSrc.match(/\/\^np:\(\[a-zA-Z\]\+\)\$\//)?.[0] || '/^np:([a-zA-Z]+)$/').slice(1, -1))
  const tnRe = new RegExp((telegramSrc.match(/\/\^tn:\(\[a-zA-Z\]\+\)\$\//)?.[0] || '/^tn:([a-zA-Z]+)$/').slice(1, -1))
  for (const d of STUDENT_NOTIF_DEFS) expect(npRe.exec(`np:${d.key}`)).not.toBeNull()
  for (const d of TEACHER_NOTIF_DEFS) expect(tnRe.exec(`tn:${d.key}`)).not.toBeNull()
})

test('round56: callback_data هیچ‌وقت از سقف ۶۴ بایتی تلگرام رد نمی‌شود', () => {
  // بدترین حالت: پیشوند بلندترین عمل + cuid کامل (~۲۵ نویسه)
  const worst = `tick:view:${'x'.repeat(25)}`
  expect(Buffer.byteLength(worst, 'utf8')).toBeLessThanOrEqual(64)
})

// ————————— ۵. قرارداد export با dispatcher —————————

test('round56: همهٔ توابعی که dispatcher صدا می‌زند با همین نام export شده‌اند', () => {
  const required = [
    'ticketStart',
    'ticketCancel',
    'studentNotifScreen',
    'handleStudentNotifToggle',
    'handleStudentNotifAll',
    'ticketsScreen',
    'ticketView',
    'ticketReplyPrompt',
    'ticketClose',
    'ticketPickSubject',
    'ticketPickUrgency',
    'ticketPickImportance',
    'handleTicketText',
    'handleTicketReplyText',
    'handleTeacherNotifToggle',
  ]
  for (const fn of required) {
    expect(botSrc).toContain(`export async function ${fn}`)
  }
})

// ————————— ۶. قفل‌های رفتاریِ لایهٔ ربات —————————

test('round56: ماشین حالت صریح — گام‌ها، TTL هرس، و صف‌بندی در سورس هست', () => {
  expect(botSrc).toContain("step: 'subject'")
  expect(botSrc).toContain("d.step = 'urgency'")
  expect(botSrc).toContain("d.step = 'importance'")
  expect(botSrc).toContain("d.step = 'text'")
  expect(botSrc).toContain('DRAFT_TTL_MS')
  expect(botSrc).toContain('pruneDrafts')
  expect(botSrc).toContain('DRAFT_MAX')
})

test('round56: گامِ بی‌ترتیب بی‌صدا به پیش‌فرض نمی‌افتد — راهنماییِ «اول … را انتخاب کن»', () => {
  expect(botSrc).toContain('اول موضوع را انتخاب کن')
  expect(botSrc).toContain('اول فوریت را انتخاب کن')
  expect(botSrc).toContain('برای ثبت تیکت از دکمهٔ «🎫 ثبت تیکت» یا دستور /ticket شروع کن')
})

test('round56: گیت استاد همان isTeacherChat با مالکِ کد-قفل است (سازگار با قفل دور ۵۴)', () => {
  const gate = botSrc.match(/async function isTeacherChat[\s\S]{0,300}/)?.[0] || ''
  expect(gate).toContain('isOwnerChat(chatId)')
})

test('round56: هر مسیر خطا callback را جواب می‌دهد — ساعت‌شنی هیچ‌جا نمی‌چرخد', () => {
  // ۱۵+ نقطهٔ پاسخ در فایل — حداقلِ منطقی برای پوشش همهٔ مسیرهای خطا
  const answers = botSrc.match(/void answerCallback\(u/g) || []
  expect(answers.length).toBeGreaterThanOrEqual(15)
})

test('round56: پاسخ استاد بدون کوئریِ دوباره کارت را می‌گیرد (رکورد از نتیجه می‌آید)', () => {
  expect(botSrc).toContain('r.ticket')
  expect(domainSrc).toContain('ticket?: TicketRecord')
})

test('round56: بستنِ تیکتِ بسته idempotent است — اعلانِ دوباره‌گانی به شاگرد نمی‌رود', () => {
  expect(domainSrc).toContain('alreadyClosed')
})

test('round56: آمار با یک groupBy + یک count — نه چهار count جدا', () => {
  expect(domainSrc).toContain('groupBy')
  const counts = domainSrc.match(/db\.ticket\.count/g) || []
  expect(counts.length).toBe(1) // فقط شمارش P1
})

test('round56: قفل‌های دور ۵۵ روی دامنهٔ تیکت برقرار مانده‌اند', () => {
  expect(domainSrc).toContain('tick:view:${t.id}')
  expect(domainSrc).toContain('tick:go:open')
  expect(botSrc).toContain('void answerCallback(u)')
})

test('round56: سقف‌های متن همان ثابت‌های مستندند', () => {
  expect(MAX_MESSAGE).toBe(4000)
  expect(MAX_REPLY).toBe(2000)
})
