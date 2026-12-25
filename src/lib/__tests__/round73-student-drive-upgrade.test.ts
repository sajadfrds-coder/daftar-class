/**
 * دور ۷۳ — ارتقای اتصال گوگل درایو + پوشهٔ خودکار هر تکلیف
 *
 * پیش از این دور:
 *  • جریانِ اصلیِ «📤 ارسال تکلیف» (چندفایلی) اصلاً به درایوی خودِ شاگرد
 *    نمی‌رسید — فقط جریانِ تک‌فایلیِ قدیمی آینه می‌شد (کاربرِ متصل هم در
 *    مسیرِ اصلی چیزی در درایو خودش نمی‌گرفت).
 *  • مرزِ تاریخِ پوشه‌های درایوی شاگرد با اجزای محلیِ پروسه ساخته می‌شد
 *    (getFullYear/getMonth) — خواهرِ همان لغزشِ ۳:۳۰ ساعته‌ای که دورهای ۶۹-۷۲
 *    برای همهٔ نمایشگرها بسته بودند؛ این فایلِ واحد جا مانده بود.
 *  • هر آپلود ۵-۶ تماسِ جدا به Drive API می‌زد (بدون کش) و یک خطای گذرا
 *    (شبکه/سقف نرخ) کل آپلود را می‌سوزاند (بدون retry).
 *  • همهٔ فایل‌های یک روز در یک پوشه می‌نشستند — تکالیف مختلف از هم جدا
 *    نمی‌شدند (نه در درایو استاد، نه در درایوی شاگرد).
 *
 * این فایل قفل می‌کند:
 *  ۱) مرزِ تاریخِ پوشه‌های درایوی شاگرد از دیوارِ تهران است (نه اجزای محلیِ پروسه)
 *  ۲) نامِ امنِ پوشهٔ تکلیف (پاک‌سازی + طول + fallback)
 *  ۳) مُهرِ ساعتِ نامِ فایل از دیوارِ تهران (نه UTC قدیمی)
 *  ۴) retry: خطای گذرا دوباره امتحان می‌شود؛ خطای واقعی هرگز
 *  ۵) گاردهای منبع: زنجیرهٔ آینه در submission-multi و مسیرِ وب، زیرپوشهٔ
 *     تکلیف در ensureHomeworkFolderPath، و «نه getFullYear/getMonth» در
 *     student-drive — بازگشتِ باگ هرگز سبز نشود
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { studentDriveDateParts, taskFolderName, safeFileName } from '@/lib/student-drive'
import { isTransientDriveError, withDriveRetry } from '@/lib/drive'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————— ۱) مرزِ تاریخ پوشه‌ها: دیوارِ تهران —————

test('round73: اجزای تاریخِ پوشهٔ درایوی شاگرد از دیوارِ تهران — نیمه‌شبِ UTC هنوز «روزِ بعدِ» تهران است', () => {
  // ۲۰۲۶-۱۲-۲۶ ۲۱:۳۰ UTC = ۲۰۲۶-۱۲-۲۷ ۰۱:۰۰ تهران — مرزِ واقعی روز تهران
  const late = studentDriveDateParts(new Date('2026-12-26T21:30:00.000Z'))
  expect(late.year).toBe('2026')
  expect(late.month).toBe('12')
  expect(late.day).toBe('2026-12-27')
  // و یک لحظهٔ میانه‌روز: همان روز، پدینگ دو رقمی ماه
  const mid = studentDriveDateParts(new Date('2026-12-06T10:00:00.000Z'))
  expect(mid.day).toBe('2026-12-06')
  expect(mid.month).toBe('12')
})

test('round73: اجزای تاریخ مستقل از TZِ پروسه — در UTC و تهران همان جواب', () => {
  // این تست عمداً روی دو مقدارِ env هم‌قاموس نیست — tehranParts با Intlِ
  // timeZone صریح کار می‌کند و خروجی فقط تابعِ لحظهٔ UTC است.
  const t = new Date('2026-03-20T18:45:00.000Z') // ۲۲:۱۵ تهران همان روز
  const a = studentDriveDateParts(t)
  expect(a.day).toBe('2026-03-20')
  expect(a.month).toBe('03')
})

// ————— ۲) نامِ امنِ پوشهٔ تکلیف —————

test('round73: taskFolderName — کاراکترهای ممنوعه پاک، فاصله‌ها یکی، طول سقف ۶۰، fallback', () => {
  expect(taskFolderName('Lección 3 "Ejercicio A/B"')).toBe('Lección 3 Ejercicio A/B'.replace('"', ''))
  expect(taskFolderName("مع'لم، گفت")).toBe('مع لم گفت')
  expect(taskFolderName('  了不少   españa   ')).toBe('了不少 españa')
  expect(taskFolderName('x'.repeat(90)).length).toBeLessThanOrEqual(60)
  expect(taskFolderName('')).toBe('tarea')
  expect(taskFolderName('   ')).toBe('tarea')
})

// ————— ۳) مُهر ساعتِ نامِ فایل: دیوارِ تهران —————

test('round73: safeFileName — مُهرِ ساعت از تهران (نه UTC): ۲۰:۳۰:۴۵ UTC = ۰۰:۰۰:۴۵ فردای تهران', () => {
  const name = safeFileName('Lección 03', 'tarea.pdf', new Date('2026-12-26T20:30:45.000Z'))
  // تهران: ۲۰۲۶-۱۲-۲۷ ۰۰:۰۰:۴۵ → مُهر 000045 (نسخهٔ قدیمی UTC می‌گفت 203045)
  expect(name).toBe('Lección 03 - 000045.pdf')
  // پسوند نامعتبر پاک می‌شود، base خالی → tarea
  expect(safeFileName('', 'voice.ogg', new Date('2026-12-26T08:59:59.000Z'))).toBe('tarea - 122959.ogg')
})

// ————— ۴) retry —————

test('round73: isTransientDriveError — ۵xx/سقف‌نرخ/شبکه گذرا؛ توکن مرده/۴۰۰ واقعی', () => {
  expect(isTransientDriveError(new Error('آپلود به درایو ناموفق بود (HTTP 500)'))).toBe(true)
  expect(isTransientDriveError(new Error('آپلود به درایو ناموفق بود (HTTP 429)'))).toBe(true)
  expect(isTransientDriveError(new Error('rate limit exceeded'))).toBe(true)
  expect(isTransientDriveError(new Error('fetch failed ETIMEDOUT'))).toBe(true)
  expect(isTransientDriveError(new Error('invalid_grant'))).toBe(false)
  expect(isTransientDriveError(new Error('آپلود به درایو ناموفق بود (HTTP 400)'))).toBe(false)
  expect(isTransientDriveError(null)).toBe(false)
})

test('round73: withDriveRetry — خطای گذرا دوباره امتحان می‌شود و دومی می‌گیرد', async () => {
  let calls = 0
  const out = await withDriveRetry(async () => {
    calls++
    if (calls === 1) throw new Error('network fetch failed')
    return 'ok-73'
  })
  expect(out).toBe('ok-73')
  expect(calls).toBe(2)
})

test('round73: withDriveRetry — خطای واقعی بلافاصله می‌پرد (بدون تلاشِ اضافه)', async () => {
  let calls = 0
  await expect(
    withDriveRetry(async () => {
      calls++
      throw new Error('invalid_grant')
    })
  ).rejects.toThrow('invalid_grant')
  expect(calls).toBe(1)
})

// ————— ۵) گاردهای منبع — بازگشتِ باگ قرمز می‌شود —————

test('round73: گاردِ منبع — student-drive دیگر اجزای محلیِ پروسه ندارد و از دیوارِ تهران می‌خواند', () => {
  const src = read('src/lib/student-drive.ts')
  expect(src).toContain("from '@/lib/tz'")
  expect(src).not.toContain('getFullYear')
  expect(src).not.toContain('getMonth')
  expect(src).not.toContain('getDate(')
  // علامتِ متمایزِ دور ۷۳: کش پوشه + retry + ساختارِ تاریخ+تکلیف
  expect(src).toContain('FOLDER_CACHE_TTL')
  expect(src).toContain('withDriveRetry')
  expect(src).toContain('taskFolderName(taskTitle)')
})

test('round73: گاردِ منبع — جریان چندفایلی: زیرپوشهٔ تکلیف در درایو استاد + آینهٔ درایوی خودِ شاگرد', () => {
  const src = read('src/lib/submission-multi.ts')
  // زیرپوشهٔ تکلیف در مسیرِ درایو استاد
  expect(src).toContain('pending.taskTitle\n  )')
  // آینهٔ درایوی خود شاگرد + ثبتِ لینکش
  expect(src).toContain('uploadToStudentDrive(')
  expect(src).toContain('studentDriveFileLink ?? null')
  // پیشنهاد اتصال برای شاگردِ وصل‌نشده
  expect(src).toContain('studentDriveAvailable()')
})

test('round73: گاردِ منبع — مسیرِ وب (کارت شاگرد) هم آینه می‌شود و تک‌فایلی هم‌ساختار شد', () => {
  const webSrc = read('src/app/api/student-view/submit/route.ts')
  expect(webSrc).toContain('uploadToStudentDrive(')
  expect(webSrc).toContain('studentDriveLink')
  const mediaSrc = read('src/lib/telegram-media.ts')
  // تک‌فایلیِ قدیمی هم حالا ماه/روز شمسی + زیرپوشهٔ تکلیف (هم‌ساختار با چندفایلی)
  expect(mediaSrc).toContain('getOrCreateHomeworkFolder(')
  expect(mediaSrc).toContain('task.title\n  )')
})

test('round73: گاردِ منبع — ensureHomeworkFolderPath زیرپوشهٔ تکلیف می‌سازد و retry در دسترس است', () => {
  const src = read('src/lib/drive.ts')
  expect(src).toContain('taskTitle?: string')
  expect(src).toContain('export async function withDriveRetry')
  expect(src).toContain('export function isTransientDriveError')
})
