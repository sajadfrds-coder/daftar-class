/**
 * دور ۸۲ (گام ۳/۴) — قفل‌های هستهٔ بستهٔ تصحیح (ZIP):
 *
 *  Pure (بدون هیچ I/O): CRC-32 با بردارهای شناخته‌شده، مُهرِ زمانِ DOS،
 *  پاک‌سازیِ نامِ مدخل (پیمایش مسیر/کنترل‌کاراکتر)، سازندهٔ ZIP خودِ
 *  (امضا/شمارش/CRC/یکتاسازی/پرچمِ UTF-8) — از جمله قفلِ گام ۳: ساختارِ
 *  پوشه‌ایِ «شاگرد/جهت_تاریخ_نام» در مدخل‌ها زنده می‌ماند؛
 *  و پارس/سقفِ شناسه‌های بسته + نامِ مدخلِ ZIP + برچسبِ منبعِ «وبِ شاگرد».
 */
import { test, expect, describe } from 'bun:test'
import { crc32, dosDateTime, sanitizeZipEntryName, buildZip } from '../zip'
import {
  ARCHIVE_MAX_IDS,
  ARCHIVE_MAX_TOTAL_BYTES,
  parseArchiveIds,
  zipEntryPath,
  sourceLabel,
} from '../drive-bulk-core'

// ————————— CRC-32 (IEEE — همان که ZIP می‌خواهد) —————————

describe('دور ۸۲ — crc32 (بردارهای شناخته‌شده)', () => {
  test('«123456789» → CBF43926 (بردارِ استانداردِ IEEE)', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
  })
  test('خالی → صفر', () => {
    expect(crc32(Buffer.alloc(0))).toBe(0)
  })
  test('بردارِ دومِ شناخته‌شده', () => {
    expect(crc32(Buffer.from('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339)
  })
})

// ————————— مُهرِ زمانِ DOS (قالبِ ۱۶بیتی ZIP) —————————

describe('دور ۸۲ — dosDateTime', () => {
  test('قالبِ ۱۶بیتی ساعت/تاریخ — گرانه‌های ۲ثانیه‌ای', () => {
    const d = new Date(2026, 11, 28, 14, 5, 7) // دی ۱۴۰۵ — سازندهٔ محلی
    const { time, date } = dosDateTime(d)
    expect(time).toBe((14 << 11) | (5 << 5) | Math.floor(7 / 2))
    expect(date).toBe(((2026 - 1980) << 9) | (12 << 5) | 28)
  })
  test('سالِ بیرونِ بازه به ۱۹۸۰/۲۱۰۷ قفل می‌شود', () => {
    expect(dosDateTime(new Date(1970, 0, 1)).date).toBe((0 << 9) | (1 << 5) | 1)
    expect(dosDateTime(new Date(2200, 0, 1)).date).toBe(((2107 - 1980) << 9) | (1 << 5) | 1)
  })
})

// ————————— پاک‌سازیِ نامِ تک‌قطعه —————————

describe('دور ۸۲ — sanitizeZipEntryName (تک‌قطعه)', () => {
  test('پیمایش مسیر خنثی: بدونِ «..» و جداکننده', () => {
    const s = sanitizeZipEntryName('../../etc/passwd')
    expect(s.includes('..')).toBe(false)
    expect(s.includes('/')).toBe(false)
  })
  test('کنترل‌کاراکترها → فاصله؛ تهی → documento', () => {
    expect(sanitizeZipEntryName('a\x00b\x1fc')).toBe('a b c')
    expect(sanitizeZipEntryName('')).toBe('documento')
    expect(sanitizeZipEntryName('   ')).toBe('documento')
  })
  test('فارسی سالم می‌ماند + سقفِ ۱۲۰', () => {
    expect(sanitizeZipEntryName('تکلیف شمارهٔ ۳.pdf')).toBe('تکلیف شمارهٔ ۳.pdf')
    expect(sanitizeZipEntryName('x'.repeat(300)).length).toBe(120)
  })
})

// ————————— سازندهٔ ZIP (روشِ store) —————————

/** خواندنِ LE در اسکریپتِ تست */
function u16(b: Buffer, o: number): number {
  return b.readUInt16LE(o)
}
function u32(b: Buffer, o: number): number {
  return b.readUInt32LE(o)
}

describe('دور ۸۲ — buildZip (سازندهٔ store)', () => {
  test('یک مدخل: امضا + CRC + اندازه + پرچمِ UTF-8 + شمارشِ EOCD', () => {
    const data = Buffer.from('سلام دنیا — hello')
    const zip = buildZip([{ name: 'سارا/ارسالی_2026-12-28_Leccion_03.pdf', data }])
    expect(zip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true)
    expect(u16(zip, 6)).toBe(0x0800) // پرچمِ نامِ UTF-8
    expect(u16(zip, 8)).toBe(0) // روش: store
    expect(u32(zip, 14)).toBe(crc32(data))
    expect(u32(zip, 18)).toBe(data.length)
    expect(u32(zip, 22)).toBe(data.length)
    const eocd = zip.subarray(zip.length - 22)
    expect(u32(eocd, 0)).toBe(0x06054b50)
    expect(u16(eocd, 8)).toBe(1) // یک مدخل
    expect(u16(eocd, 10)).toBe(1)
    // گام ۳ — قفلِ کلیدی: ساختارِ پوشه‌ای با جداکنندهٔ واقعی زنده است
    expect(zip.includes(Buffer.from('سارا/ارسالی_2026-12-28_Leccion_03.pdf', 'utf8'))).toBe(true)
  })

  test('یکتاسازیِ هم‌نام‌ها: نام_۲ — نه بازنویسی', () => {
    const zip = buildZip([
      { name: 'a.pdf', data: Buffer.from('1') },
      { name: 'a.pdf', data: Buffer.from('2') },
    ])
    expect(zip.includes(Buffer.from('a.pdf', 'utf8'))).toBe(true)
    expect(zip.includes(Buffer.from('a_2.pdf', 'utf8'))).toBe(true)
    const eocd = zip.subarray(zip.length - 22)
    expect(u16(eocd, 8)).toBe(2)
  })

  test('پوشه‌های مختلف از هم جدا می‌مانند: سارا/x و علی/x', () => {
    const zip = buildZip([
      { name: 'سارا/x.pdf', data: Buffer.from('s') },
      { name: 'علی/x.pdf', data: Buffer.from('a') },
    ])
    expect(zip.includes(Buffer.from('سارا/x.pdf', 'utf8'))).toBe(true)
    expect(zip.includes(Buffer.from('علی/x.pdf', 'utf8'))).toBe(true)
  })

  test('مدخلِ تهی رد می‌شود — ZIPِ خالی فقط EOCD (۲۲ بایت)', () => {
    const zip = buildZip([{ name: 'a.pdf', data: Buffer.alloc(0) }])
    expect(zip.length).toBe(22)
    expect(u32(zip, 0)).toBe(0x06054b50)
    expect(u16(zip, 8)).toBe(0)
  })

  test('پیمایشِ مسیر در مدخلِ پوشه‌ای قطعه‌به‌قطعه خنثی می‌شود', () => {
    const zip = buildZip([{ name: '../../etc/passwd', data: Buffer.from('x') }])
    const eocd = zip.subarray(zip.length - 22)
    const cdSize = u32(eocd, 12)
    const cdStart = zip.length - 22 - cdSize
    const nameLen = u16(zip, cdStart + 28)
    const stored = zip.subarray(cdStart + 46, cdStart + 46 + nameLen).toString('utf8')
    expect(stored.startsWith('/')).toBe(false)
    expect(stored.split('/').includes('..')).toBe(false)
  })
})

// ————————— شناسه‌های بسته —————————

describe('دور ۸۲ — parseArchiveIds', () => {
  test('آرایهٔ معتبر با ترتیبِ ورودی', () => {
    const { ids, error } = parseArchiveIds(['ckabc123', 'ckdef456'])
    expect(error).toBeUndefined()
    expect(ids).toEqual(['ckabc123', 'ckdef456'])
  })
  test('سقفِ ۵۰ — برشِ آرایه از ابتدا', () => {
    const many = Array.from({ length: 80 }, (_, i) => `id${i}x`)
    const { ids } = parseArchiveIds(many)
    expect(ids.length).toBe(ARCHIVE_MAX_IDS)
    expect(ids[0]).toBe('id0x')
    expect(ids[49]).toBe('id49x')
  })
  test('نامعتبرها: خالی/غیرآرایه/الگونظیر', () => {
    expect(parseArchiveIds([]).error).toBe('حداقل یک سند را انتخاب کن')
    expect(parseArchiveIds('x').error).toBe('حداقل یک سند را انتخاب کن')
    expect(parseArchiveIds({}).error).toBe('حداقل یک سند را انتخاب کن')
    expect(parseArchiveIds(['شاگرد/۱', 'has space']).error).toContain('نامعتبر')
    expect(parseArchiveIds(['!']).error).toContain('نامعتبر')
    expect(parseArchiveIds(['!']).ids).toEqual([])
  })
  test('قفلِ ثابت‌ها: سقفِ شناسه و سقفِ مجموعِ حجم', () => {
    expect(ARCHIVE_MAX_IDS).toBe(50)
    expect(ARCHIVE_MAX_TOTAL_BYTES).toBe(300 * 1024 * 1024)
  })
})

// ————————— نامِ مدخلِ ZIP —————————

describe('دور ۸۲ — zipEntryPath (نامِ مدخلِ پوشه‌ای)', () => {
  test('ارسالی: شاگرد/ارسالی_تاریخ_نام', () => {
    expect(zipEntryPath('سارا', 'outbound', 'Leccion_03.pdf', '2026-12-28T10:30:00.000Z')).toBe(
      'سارا/ارسالی_2026-12-28_Leccion_03.pdf'
    )
  })
  test('دریافتی: جهتِ دوم', () => {
    expect(zipEntryPath('سارا', 'inbound', 'diario.docx', '2026-12-27T08:00:00.000Z')).toBe(
      'سارا/دریافتی_2026-12-27_diario.docx'
    )
  })
})

// ————————— برچسبِ منبع —————————

describe('دور ۸۲ — sourceLabel (برچسبِ منبع)', () => {
  test('«web» → «وبِ شاگرد» (قفلِ گام ۲)', () => {
    expect(sourceLabel('web')).toBe('وبِ شاگرد')
  })
  test('بقیهٔ منابع بی‌تغییر', () => {
    expect(sourceLabel('panel')).toBe('پنل')
    expect(sourceLabel('telegram')).toBe('ربات')
    expect(sourceLabel('api')).toBe('API')
  })
})
