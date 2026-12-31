/**
 * دور ۹۱ — قفل‌های بستهٔ تصحیح صف (ZIP):
 *
 *  خالص (بدون هیچ I/O):
 *   ۱) ساختارِ مدخلِ «شاگرد/تکلیف/فایل» + fallback های قطعه‌های تهی
 *   ۲) گریزِ CSV به قاعدهٔ RFC 4180 (ویرگول/نقل‌قول/خطِ نو/null/عدد)
 *   ۳) فهرستِ CSV کامل — سرصفحه، ردیف‌ها، جداکنندهٔ CRLF، بدون BOM
 *      (BOM کارِ سازندهٔ بسته است — فهرستِ خالص با متن شروع می‌شود)
 *   ۴) نامِ بسته از دیوارِ تهران — «بستهٔ-صف-YYYY-MM-DD.zip»
 *   ۵) پارس/سقفِ شناسه‌های بسته — خالی/نامعتبر/بیش از ۵۰
 *  ادغامی:
 *   ۶) بستهٔ واقعی با buildZip — امضای PK، شمار مدخل‌ها، نشستنِ
 *      فهرستِ BOM دار و نامِ پوشه‌ایِ «شاگرد/تکلیف/فایل» در بایت‌ها
 */
import { test, expect, describe } from 'bun:test'
import { buildZip } from '../zip'
import {
  QUEUE_ARCHIVE_MAX_TASKS,
  QUEUE_MANIFEST_NAME,
  QUEUE_MANIFEST_HEADERS,
  csvCell,
  manifestCsv,
  parseQueueArchiveIds,
  queueZipEntryPath,
  queueZipName,
  type QueueManifestRow,
} from '../grading-queue'

// ————— ۱) ساختار مدخل ZIP —————

describe('دور ۹۱ — queueZipEntryPath', () => {
  test('سه قطعه با جداکنندهٔ «/» — پوشه به ازای هر تکلیف', () => {
    expect(queueZipEntryPath('سارا', 'Lección 03', 'tarea.pdf')).toBe('سارا/Lección 03/tarea.pdf')
  })
  test('قطعه‌های تهی fallback می‌گیرند — هیچ قطعه‌ای گم نمی‌شود', () => {
    expect(queueZipEntryPath('', '', '')).toBe('شاگرد/تکلیف/documento')
    expect(queueZipEntryPath('  ', 'تکلیف ۱', ' ')).toBe('شاگرد/تکلیف ۱/documento')
    expect(queueZipEntryPath('سارا', '', 'a.pdf')).toBe('سارا/تکلیف/a.pdf')
    expect(queueZipEntryPath('سارا', 'تکلیف ۱', '')).toBe('سارا/تکلیف ۱/documento')
  })
})

// ————— ۲) گریز CSV (RFC 4180) —————

describe('دور ۹۱ — csvCell', () => {
  test('متنِ ساده بدون نقل‌قول می‌ماند', () => {
    expect(csvCell('سلام')).toBe('سلام')
    expect(csvCell('Lección 03')).toBe('Lección 03')
  })
  test('ویرگول → نقل‌قول دورِ خانه', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
  })
  test('نقل‌قول داخلی دوبرابر می‌شود', () => {
    expect(csvCell('گفت "بله"')).toBe('"گفت ""بله"""')
    expect(csvCell('"')).toBe('""""')
  })
  test('خطِ نو (هر دو جنس) → نقل‌قول دورِ خانه', () => {
    expect(csvCell('خط ۱\nخط ۲')).toBe('"خط ۱\nخط ۲"')
    expect(csvCell('خط ۱\r\nخط ۲')).toBe('"خط ۱\r\nخط ۲"')
  })
  test('null/undefined → خانهٔ خالی؛ عدد → متن', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(5)).toBe('5')
  })
})

// ————— ۳) فهرست CSV —————

const SAMPLE_ROW: QueueManifestRow = {
  studentName: 'سارا',
  taskTitle: 'Lección 03',
  attemptNo: 2,
  submittedAtLabel: '۱۵ دی ۱۴۰۵ ساعت ۱۲:۰۰',
  fileCount: 3,
  totalBytesLabel: '۲٫۵ مگابایت',
  ageLabel: '۵ ساعت',
  note: null,
}

describe('دور ۹۱ — manifestCsv', () => {
  test('بدون ردیف → فقط سرصفحه + CRLF پایانی؛ شروع با متن نه BOM', () => {
    const s = manifestCsv([])
    expect(s).toBe(QUEUE_MANIFEST_HEADERS.join(',') + '\r\n')
    expect(s.charCodeAt(0)).not.toBe(0xfeff)
  })
  test('یک ردیف → سرصفحه + یک خط، هر دو با ۸ ستون', () => {
    const s = manifestCsv([SAMPLE_ROW])
    const lines = s.split('\r\n').filter(Boolean)
    expect(lines.length).toBe(2)
    expect(lines[0].split(',')).toHaveLength(8)
    expect(lines[1].split(',')).toHaveLength(8)
    expect(lines[1]).toContain('سارا')
    expect(lines[1]).toContain('Lección 03')
    expect(lines[1]).toContain('۲') // نوبت با رقم فارسی
  })
  test('ویرگولِ ASCII → نقل‌قول؛ ویرگولِ فارسی → بدون نقل‌قول (RFC 4180)', () => {
    // ویرگولِ ASCII جداکنندهٔ CSV است — خانه باید قفل شود
    const s = manifestCsv([{ ...SAMPLE_ROW, note: 'بند ۱, بند ۲' }])
    expect(s).toContain('"بند ۱, بند ۲"')
    // ویرگولِ فارسی (U+060C) جداکننده نیست — خانه بدون نقل‌قول می‌ماند
    const s2 = manifestCsv([{ ...SAMPLE_ROW, note: 'بند ۱، بند ۲' }])
    expect(s2).toContain('بند ۱، بند ۲')
    expect(s2).not.toContain('"بند ۱، بند ۲"')
  })
  test('جداکنندهٔ سطر CRLF است (اکسل/RFC 4180)', () => {
    expect(manifestCsv([SAMPLE_ROW, { ...SAMPLE_ROW, studentName: 'مریم' }])).toContain('\r\n')
  })
})

// ————— ۴) نام بسته —————

describe('دور ۹۱ — queueZipName', () => {
  test('قالب «بستهٔ-صف-YYYY-MM-DD.zip» از دیوارِ تهران', () => {
    // ۰۸:۳۰ UTC = ۱۲:۰۰ تهرانِ همان روز
    expect(queueZipName(new Date('2026-12-31T08:30:00.000Z'))).toBe('بستهٔ-صف-2026-12-31.zip')
  })
  test('مرزِ نیمه‌شبِ تهران — ۲۱:۰۰ UTC هنوز دیروزِ UTC، امروزِ تهران', () => {
    // ۲۰۲۶-۱۲-۳۰ ۲۱:۰۰ UTC = ۲۰۲۶-۱۲-۳۱ ۰۰:۳۰ تهران
    expect(queueZipName(new Date('2026-12-30T21:00:00.000Z'))).toBe('بستهٔ-صف-2026-12-31.zip')
  })
})

// ————— ۵) پارس شناسه‌ها —————

describe('دور ۹۱ — parseQueueArchiveIds', () => {
  test('غیرآرایه/خالی → خطا', () => {
    expect(parseQueueArchiveIds(undefined).error).toBeTruthy()
    expect(parseQueueArchiveIds('x').error).toBeTruthy()
    expect(parseQueueArchiveIds([]).error).toBe('فهرست تکالیف خالی است')
  })
  test('بیش از سقف → خطا (هم‌قاموسِ کنش‌های گروهی)', () => {
    const many = Array.from({ length: QUEUE_ARCHIVE_MAX_TASKS + 1 }, (_, i) => `t${i}`)
    expect(parseQueueArchiveIds(many).error).toBe('حداکثر ۵۰ تکلیف در هر بسته')
  })
  test('ورودی‌های غیرمتن/تهی پالایش می‌شوند؛ درست‌ها می‌مانند', () => {
    const r = parseQueueArchiveIds(['ok1', '', null, 12, 'ok2'])
    expect(r.ids).toEqual(['ok1', 'ok2'])
    expect(r.error).toBeUndefined()
  })
  test('فقط ورودیِ زباله → خطا', () => {
    expect(parseQueueArchiveIds([null, '', 3]).error).toBe('شناسه‌های تکلیف نامعتبر است')
  })
  test('دقیقاً ۵۰ شناسه → مجاز', () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `t${i}`)
    expect(parseQueueArchiveIds(fifty).ids).toHaveLength(50)
  })
})

// ————— ۶) ادغام با buildZip —————

describe('دور ۹۱ — buildZip + بستهٔ صف', () => {
  test('امضای PK + دو مدخل (فایل + فهرست) + نام پوشه‌ای زنده', () => {
    const fileData = Buffer.from('tarea de sara', 'utf8')
    const manifestData = Buffer.from('\ufeff' + manifestCsv([SAMPLE_ROW]), 'utf8')
    const zip = buildZip([
      { name: queueZipEntryPath('سارا', 'Lección 03', 'tarea.pdf'), data: fileData },
      { name: QUEUE_MANIFEST_NAME, data: manifestData },
    ])
    expect(zip.length).toBeGreaterThan(0)
    // امضای Local File Header
    expect(zip.slice(0, 4).toString('latin1')).toBe('PK\u0003\u0004')
    // نامِ پوشه‌ایِ فایل — بایت‌به‌بایت داخل بسته نشسته (UTF-8)
    expect(zip.indexOf(Buffer.from('سارا/Lección 03/tarea.pdf', 'utf8'))).toBeGreaterThan(0)
    // نامِ فهرست و متنِ BOM دارِ CSV
    expect(zip.indexOf(Buffer.from(QUEUE_MANIFEST_NAME, 'utf8'))).toBeGreaterThan(0)
    expect(zip.indexOf(Buffer.from('\ufeffشاگرد', 'utf8'))).toBeGreaterThan(0)
    // دو Central Directory — یکی به ازای هر مدخل
    let cdCount = 0
    for (let i = 0; i + 4 <= zip.length; i++) {
      if (
        zip[i] === 0x50 &&
        zip[i + 1] === 0x4b &&
        zip[i + 2] === 0x01 &&
        zip[i + 3] === 0x02
      ) {
        cdCount++
      }
    }
    expect(cdCount).toBe(2)
  })
})
