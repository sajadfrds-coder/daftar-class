/**
 * دور ۸۷ — قفل‌های تحویل چندفایلیِ وب:
 *
 *  سقف‌های هم‌مرزِ تلگرام (۱۰ فایل × ۱۰ مگابایت)، فهرستِ انواعِ مجاز،
 *  مرزِ حجم/نوعِ هر فایل، قاعدهٔ نام‌گذاریِ <پایه>_<نوبت>.<پسوند> و
 *  خواندنِ فایل‌های فرم (files تازه + file قدیمی) — همه خالص، بدون
 *  I/O؛ همان الگوی round86-chat-attach.test.ts.
 */
import { test, expect, describe } from 'bun:test'
import {
  WEB_SUBMIT_MAX_FILES,
  WEB_SUBMIT_MAX_FILE_BYTES,
  WEB_SUBMIT_MAX_TOTAL_BYTES,
  isAllowedSubmitMime,
  webSubmitFileError,
  buildSubmissionFileName,
  collectSubmitFiles,
} from '../web-submit-core'

const pdf = (name = 'a.pdf') => new File(['x'], name, { type: 'application/pdf' })

// ————————— سقف‌ها — هم‌مرزِ جریانِ چندفایلیِ تلگرام —————————

describe('دور ۸۷ — سقف‌ها', () => {
  test('سقفِ تعداد: ۱۰ فایل — همان جریانِ چندفایلیِ ربات', () => {
    expect(WEB_SUBMIT_MAX_FILES).toBe(10)
  })
  test('سقفِ هر فایل: ۱۰ مگابایت — همان سقفِ پیشینِ مسیرِ وب', () => {
    expect(WEB_SUBMIT_MAX_FILE_BYTES).toBe(10 * 1024 * 1024)
  })
  test('سقفِ مجموع = تعداد × هر-فایل (۱۰۰ مگابایت) — پشتیبانِ گاردِ بدنه', () => {
    expect(WEB_SUBMIT_MAX_TOTAL_BYTES).toBe(WEB_SUBMIT_MAX_FILES * WEB_SUBMIT_MAX_FILE_BYTES)
    expect(WEB_SUBMIT_MAX_TOTAL_BYTES).toBe(100 * 1024 * 1024)
  })
})

// ————————— فهرستِ انواعِ مجاز —————————

describe('دور ۸۷ — isAllowedSubmitMime: فهرستِ انواع', () => {
  test('انواعِ مجازِ رایج قبول می‌شوند', () => {
    expect(isAllowedSubmitMime('image/jpeg')).toBe(true)
    expect(isAllowedSubmitMime('image/png')).toBe(true)
    expect(isAllowedSubmitMime('application/pdf')).toBe(true)
    expect(isAllowedSubmitMime('audio/mpeg')).toBe(true)
    expect(isAllowedSubmitMime('audio/webm')).toBe(true)
    expect(isAllowedSubmitMime('video/mp4')).toBe(true)
    expect(isAllowedSubmitMime('text/plain')).toBe(true)
    expect(
      isAllowedSubmitMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    ).toBe(true)
    expect(isAllowedSubmitMime('application/zip')).toBe(true)
  })
  test('انواعِ خارج از فهرست رد می‌شوند (octet-stream/html/خالی/exe)', () => {
    expect(isAllowedSubmitMime('application/octet-stream')).toBe(false)
    expect(isAllowedSubmitMime('text/html')).toBe(false)
    expect(isAllowedSubmitMime('')).toBe(false)
    expect(isAllowedSubmitMime('application/x-msdownload')).toBe(false)
  })
})

// ————————— مرزِ حجم/نوعِ هر فایل —————————

describe('دور ۸۷ — webSubmitFileError: مرزِ هر فایل', () => {
  test('فایلِ سالم → null', () => {
    expect(webSubmitFileError(1024, 'application/pdf')).toBeNull()
    expect(webSubmitFileError(WEB_SUBMIT_MAX_FILE_BYTES, 'image/jpeg')).toBeNull()
  })
  test('بیش از ۱۰ مگابایت → پیامِ حجم', () => {
    expect(webSubmitFileError(WEB_SUBMIT_MAX_FILE_BYTES + 1, 'application/pdf')).toContain('۱۰ مگابایت')
  })
  test('نوعِ غیرمجاز → پیامِ پشتیبانی‌نشدن', () => {
    expect(webSubmitFileError(10, 'text/html')).toContain('پشتیبانی نمی‌شود')
    expect(webSubmitFileError(10, 'application/x-msdownload')).toContain('پشتیبانی نمی‌شود')
  })
  test('حجمِ زیاد و نوعِ بد هم‌زمان → اول حجم (همان ترتیبِ پیشینِ مسیر)', () => {
    expect(webSubmitFileError(WEB_SUBMIT_MAX_FILE_BYTES + 1, 'text/html')).toContain('۱۰ مگابایت')
  })
})

// ————————— قاعدهٔ نام‌گذاری — همان ربات، حالا مشترک —————————

describe('دور ۸۷ — buildSubmissionFileName: <پایه>_<نوبت>.<پسوند>', () => {
  test('نامِ پایهٔ استاد + شمارهٔ دو-رقمی + پسوند', () => {
    expect(buildSubmissionFileName('Leccion_03_Ejercicio_01', 'هر عنوان', 1, 'ejercicio.pdf'))
      .toBe('Leccion_03_Ejercicio_01_01.pdf')
    expect(buildSubmissionFileName('Leccion_03', 'عنوان', 10, 'foto.jpg')).toBe('Leccion_03_10.jpg')
  })
  test('بدونِ نامِ پایه → عنوانِ تکلیف با زیرخط به‌جای فاصله', () => {
    expect(buildSubmissionFileName(null, 'تمرین درس سوم', 2, 'rec.webm'))
      .toBe('تمرین_درس_سوم_02.webm')
  })
  test('نامِ پایهٔ خالی/فاصله‌ای → بازهم عنوان (مثلِ ربات)', () => {
    expect(buildSubmissionFileName('', 'درس اول', 1, 'a.pdf')).toBe('درس_اول_01.pdf')
    expect(buildSubmissionFileName('   ', 'درس اول', 1, 'a.pdf')).toBe('درس_اول_01.pdf')
  })
  test('نویسه‌های نامعتبرِ عنوان جایگزین می‌شوند', () => {
    expect(buildSubmissionFileName(null, 'درس/الف:۲؟', 1, 'a.pdf')).toBe('درس_الف_۲_01.pdf')
  })
  test('بدونِ پایه و بدونِ عنوان → tarea', () => {
    expect(buildSubmissionFileName(null, '', 3, 'a.pdf')).toBe('tarea_03.pdf')
    expect(buildSubmissionFileName(null, '   ', 3, 'a.pdf')).toBe('tarea_03.pdf')
  })
  test('پایه تا ۴۰ نویسه — بقیهٔ عنوان بریده می‌شود', () => {
    const name = buildSubmissionFileName(null, 'A'.repeat(50), 1, 'x.pdf')
    expect(name.startsWith('A'.repeat(40) + '_01.')).toBe(true)
  })
  test('پسوند: آخرین قطعه، فقط حروف/ارقام لاتین، تا ۸ نویسه؛ بدون پسوند → bin', () => {
    expect(buildSubmissionFileName('L', 'عنوان', 1, 'a.tar.gz')).toBe('L_01.gz')
    expect(buildSubmissionFileName('L', 'عنوان', 1, 'a.MP3')).toBe('L_01.MP3')
    expect(buildSubmissionFileName('L', 'عنوان', 1, '')).toBe('L_01.bin')
  })
})

// ————————— خواندنِ فایل‌های فرمِ تحویل —————————

describe('دور ۸۷ — collectSubmitFiles: files تازه + file قدیمی', () => {
  test('فرمِ خالی → فهرستِ خالی بدون خطا (تحویلِ فقط-یادداشت معتبر است)', () => {
    const r = collectSubmitFiles(new FormData())
    expect(r.files).toEqual([])
    expect(r.error).toBeNull()
  })
  test('چند مدخلِ «files» به ترتیبِ ارسال جمع می‌شوند', () => {
    const fd = new FormData()
    fd.append('files', pdf('one.pdf'))
    fd.append('files', pdf('two.pdf'))
    fd.append('files', pdf('three.pdf'))
    const r = collectSubmitFiles(fd)
    expect(r.error).toBeNull()
    expect(r.files.map((f) => f.name)).toEqual(['one.pdf', 'two.pdf', 'three.pdf'])
  })
  test('مدخلِ قدیمیِ «file» (کلاینت‌های کش‌شده) بعد از «files» می‌آید', () => {
    const fd = new FormData()
    fd.append('files', pdf('new.pdf'))
    fd.append('file', pdf('legacy.pdf'))
    const r = collectSubmitFiles(fd)
    expect(r.files.map((f) => f.name)).toEqual(['new.pdf', 'legacy.pdf'])
  })
  test('مقادیرِ غیر-فایل و فایلِ خالی (۰ بایت) نادیده گرفته می‌شوند', () => {
    const fd = new FormData()
    fd.append('files', 'not-a-file')
    fd.append('files', new File([], 'empty.pdf', { type: 'application/pdf' }))
    fd.append('files', pdf('real.pdf'))
    const r = collectSubmitFiles(fd)
    expect(r.files.map((f) => f.name)).toEqual(['real.pdf'])
  })
  test('مرزِ سقف: دقیقاً ۱۰ فایل معتبر است', () => {
    const fd = new FormData()
    for (let i = 0; i < 10; i++) fd.append('files', pdf(`f${i}.pdf`))
    const r = collectSubmitFiles(fd)
    expect(r.error).toBeNull()
    expect(r.files.length).toBe(10)
  })
  test('بیش از سقف → خطای فارسی با عددِ ۱۰ و فهرستِ خالی', () => {
    const fd = new FormData()
    for (let i = 0; i < 11; i++) fd.append('files', pdf(`f${i}.pdf`))
    const r = collectSubmitFiles(fd)
    expect(r.files).toEqual([])
    expect(r.error).toContain('۱۰')
    expect(r.error).toContain('فایل')
  })
})
