/**
 * دور ۸۴ — اپگرید فوق‌فوق‌سنگین: قفل‌های قیفِ مقاومِ «نتیجهٔ تکلیف» و
 * گاردِ دستورها در جریانِ چندفایلی.
 *
 * همهٔ قفل‌ها «خالص»‌اند — بدون DB و بدون شبکه؛ همان اصلِ دورهای ۸۱/۸۳:
 * منطقِ تصمیم در توابعِ خالص زندگی می‌کند و مسیرهای DB/تلگرام دورشان
 * fail-soft پیچیده‌اند.
 */
import { test, expect } from 'bun:test'
import {
  buildStudentResultHtml,
  studentResultGateAllowed,
  studentNotifPrefOn,
} from '../homework-notify'
import { shouldBypassPendingText } from '../submission-multi'
import { taskDetailHtml, taskActionKeyboard } from '../telegram-tasks'

// ————— ۱) متنِ نتیجهٔ تکلیف برای شاگرد —————

test('round84: متنِ «بررسی شد» — نمره با رقم فارسی، بازخورد و اشارهٔ صوت', () => {
  const html = buildStudentResultHtml({
    studentName: 'سارا',
    taskTitle: 'تمرین فعل‌ها',
    kind: 'checked',
    quality: 5,
    feedback: 'خیلی خوب بود، فقط لهجهٔ کلمهٔ دوم را تمرین کن',
    hasFeedbackAudio: true,
  })
  expect(html).toContain('بررسی شد')
  expect(html).toContain('تمرین فعل‌ها')
  expect(html).toContain('۵/۵')
  expect(html).toContain('لهجهٔ کلمهٔ دوم')
  expect(html).toContain('صوتی')
})

test('round84: متنِ «برگشت برای اصلاح» — یادداشتِ استاد + راهنمای قدمِ بعدی؛ بی‌یادداشت هم سالم', () => {
  const withNote = buildStudentResultHtml({
    studentName: 'لوئیس',
    taskTitle: 'متنِ روزانه',
    kind: 'returned',
    revisionNote: 'فعل دوم غلط است — دوباره بفرست',
  })
  expect(withNote).toContain('برگشت داده شد')
  expect(withNote).toContain('فعل دوم غلط است')
  expect(withNote).toContain('نسخهٔ اصلاح‌شده')

  const bare = buildStudentResultHtml({
    studentName: 'الف',
    taskTitle: 'ب',
    kind: 'returned',
    revisionNote: null,
  })
  expect(bare).toContain('برگشت داده شد')
  expect(bare).not.toContain('یادداشتِ استاد')
})

test('round84: متنِ «بررسی گروهی» — بدون نمرهٔ فردی، راهنمای پنل', () => {
  const html = buildStudentResultHtml({
    studentName: 'الف',
    taskTitle: 'ب',
    kind: 'checked-bulk',
  })
  expect(html).toContain('بررسی شد')
  expect(html).not.toContain('نمره')
  expect(html).toContain('کارتِ تکلیف')
})

test('round84: قفلِ امنیت — HTML تزریقی در عنوان/بازخورد/یادداشت می‌شکند به متنِ امن', () => {
  const html = buildStudentResultHtml({
    studentName: 'الف',
    taskTitle: '<b>bold</b>',
    kind: 'returned',
    revisionNote: '<img src=x onerror=alert(1)>',
  })
  expect(html).not.toContain('<img')
  expect(html).not.toContain('<b>bold</b>')
  expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;')
})

// ————— ۲) گیتِ اعلانِ نتیجه —————

test('round84: گیتِ خالص — بدون ربات/بدون chatId/کلیدِ سراسری خاموش/برگهٔ شاگرد خاموش = سکوت', () => {
  const student = { telegramChatId: '123', notifPrefs: undefined }
  expect(studentResultGateAllowed({ botToken: 'tok', notifyChecks: true }, student)).toBe(true)
  // پیش‌فرضِ کلیدِ سراسری (undefined) روشن است — رفتارِ قدیمی حفظ شده
  expect(studentResultGateAllowed({ botToken: 'tok' }, student)).toBe(true)
  expect(studentResultGateAllowed(null, student)).toBe(false)
  expect(studentResultGateAllowed({ botToken: null }, student)).toBe(false)
  expect(studentResultGateAllowed({ botToken: 'tok' }, { telegramChatId: null })).toBe(false)
  expect(studentResultGateAllowed({ botToken: 'tok', notifyChecks: false }, student)).toBe(false)
  // شاگردی که «🏆 نمره و بازخورد» را خاموش کرده — دیگر کارتِ نمره نمی‌گیرد
  expect(
    studentResultGateAllowed({ botToken: 'tok' }, { telegramChatId: '123', notifPrefs: { taskChecks: false } })
  ).toBe(false)
  expect(
    studentResultGateAllowed({ botToken: 'tok' }, { telegramChatId: '123', notifPrefs: { taskChecks: true } })
  ).toBe(true)
})

test('round84: پیش‌فرضِ برگهٔ شاگرد — نبودِ برگه یا کلیدِ ناشناس = روشن', () => {
  expect(studentNotifPrefOn({}, 'taskChecks')).toBe(true)
  expect(studentNotifPrefOn({ notifPrefs: null }, 'taskChecks')).toBe(true)
  expect(studentNotifPrefOn({ notifPrefs: 'not-an-object' }, 'taskChecks')).toBe(true)
  expect(studentNotifPrefOn({ notifPrefs: { birthday: false } }, 'taskChecks')).toBe(true)
  expect(studentNotifPrefOn({ notifPrefs: { taskChecks: false } }, 'taskChecks')).toBe(false)
})

// ————— ۳) گاردِ دستورها در جریانِ چندفایلی —————

test('round84: گاردِ خالصِ دستور — «/» از قیفِ چندفایلی می‌گذرد، متنِ معمولی نمی‌گذرد', () => {
  expect(shouldBypassPendingText('/cancel')).toBe(true)
  expect(shouldBypassPendingText('/menu')).toBe(true)
  expect(shouldBypassPendingText('/tasks')).toBe(true)
  expect(shouldBypassPendingText('/start extra')).toBe(true)
  expect(shouldBypassPendingText('سلام استاد')).toBe(false)
  expect(shouldBypassPendingText('')).toBe(false)
  expect(shouldBypassPendingText(null)).toBe(false)
  expect(shouldBypassPendingText(undefined)).toBe(false)
})

// ————— ۴) کارتِ تکلیف با وضعیتِ برگشت/نمره (دور ۸۴) —————

const baseTask = {
  title: 'تمرین فعل‌ها',
  status: 'pending',
  dueDate: null as Date | null,
  items: [{ id: 'i1', text: 'سه فعل را صرف کن', done: false, difficulty: null }],
}

test('round84: کارتِ برگشتی — نشانِ برگشت + یادداشتِ استاد؛ کارتِ عادی نشانِ برگشت ندارد', () => {
  const returned = taskDetailHtml({
    ...baseTask,
    submission: { returnedAt: new Date(), revisionNote: 'فایل صوت کوتاه است — دوباره ضبط کن', attemptNo: 2 },
  })
  expect(returned).toContain('برگشت داده شده')
  expect(returned).toContain('فایل صوت کوتاه است')
  expect(returned).toContain('نوبتِ تحویل')

  const plain = taskDetailHtml(baseTask)
  expect(plain).not.toContain('برگشت داده شده')
})

test('round84: کارتِ بررسی‌شده — نمره و بازخورد روی خودِ کارت دیده می‌شود', () => {
  const html = taskDetailHtml({
    ...baseTask,
    status: 'checked',
    submission: { quality: 4, feedback: 'آفرین!' },
  })
  expect(html).toContain('بررسی‌شده')
  expect(html).toContain('۴/۵')
  expect(html).toContain('آفرین!')
})

test('round84: دکمهٔ تحویلِ برگشتی برچسبِ مخصوص دارد ولی همان مسیرِ ent می‌ماند', () => {
  const returnedKb = taskActionKeyboard({
    id: 't1',
    timerStartedAt: null,
    dueDate: null,
    status: 'pending',
    items: [],
    submission: { returnedAt: new Date() },
  })
  const flat = returnedKb.flat()
  const ent = flat.find((b) => b.callbackData === 'ent:t1')
  expect(ent?.text).toContain('اصلاح')

  const normalKb = taskActionKeyboard({ id: 't1', timerStartedAt: null, dueDate: null, status: 'pending', items: [] })
  const ent2 = normalKb.flat().find((b) => b.callbackData === 'ent:t1')
  expect(ent2?.text).toContain('تحویل')
})
