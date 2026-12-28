/**
 * \u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014
 *  دور ۸۲ (دی ۱۴۰۵) — ZIP سازِ بدونِ وابستگی — zip.ts
 * \u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014
 *  «بستهٔ تصحیح» (archive) دفتر کل مبادلات: استاد چند سند را تیک می‌زند و
 *  یک ZIP می‌گیرد — بدونِ وابستگیِ جدید (archiver/jszip در package.json
 *  نیست و اضافه‌کردنش برای یک کارِ ساده هزینهٔ نصبِ سنگین دارد).
 *
 *  پیاده‌سازی: روشِ store (بدون فشرده‌سازی) — PDF/MP3/DOCX خودشان فشرده‌اند؛
 *  deflate سودِ کمی داشت و CPU/پیچیدگی را بالا می‌برد.
 *
 *  همه‌چیز محض است (هیچ I/O) — قابل تست با bun test.
 */

// ————————— CRC-32 (IEEE 802.3 — همان که ZIP می‌خواهد) —————————

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    t[n] = c >>> 0
  }
  return t
})()

/** CRC-32 با روشِ جدول — همان خروجیِ unzip -v */
export function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

// ————————— زمانِ DOS (ZIP از قالب ۱۶بیتی ساعت/تاریخ استفاده می‌کند) —————————

export interface DosStamp {
  time: number
  date: number
}

/** ۲۰۲۶ → سالِ دالبازهٔ ۱۹۸۰-۲۱۰۷ — دقیقه/ثانیه به گرانه‌های ۲ثانیه‌ای */
export function dosDateTime(d: Date = new Date()): DosStamp {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107)
  const time =
    (Math.min(d.getHours(), 23) << 11) |
    (Math.min(d.getMinutes(), 59) << 5) |
    Math.min(Math.floor(d.getSeconds() / 2), 29)
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | Math.min(d.getDate(), 31)
  return { time, date }
}

// ————————— نامِ امنِ مدخل ZIP —————————

/**
 * نامِ امنِ مدخل: مسیر مطلق/پیمایش مسیر («..»، «/»، «\» آغازین) و کنترل‌کاراکترها
 * خنثی می‌شوند — ZIP extractor هرگز بیرون از پوشهٔ مقصد نمی‌رود.
 */
/** پاک‌سازیِ یک «قطعه» از نامِ مدخل — بدونِ جداکننده؛ مدخل‌های پوشه‌دار قطعه‌به‌قطعه تمیز می‌شوند */
function cleanSegment(seg: string): string {
  return (seg || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

export function sanitizeZipEntryName(name: string): string {
  return cleanSegment(name) || 'documento'
}

// ————————— سازندهٔ ZIP —————————

export interface ZipEntryInput {
  /** نامِ مدخل (امن‌سازی با sanitizeZipEntryName لازم است) */
  name: string
  data: Buffer
  /** مُهر زمان مدخل — پیش‌فرض: همین حالا */
  mtime?: Date
}

/**
 * ساختِ ZIP کامل در حافظه (store) — خروجی: بایت‌های آمادهٔ Response.
 * ترتیب مدخل‌ها حفظ می‌شود؛ نام‌های تکراری یکتاسازی می‌شوند (نام_۲).
 */
export function buildZip(entries: ZipEntryInput[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  const seen = new Set<string>()
  let count = 0

  for (const e of entries) {
    if (!e.data || e.data.length === 0) continue

    // نامِ مدخل — دور ۸۲ (گام ۳): پاک‌سازیِ قطعه‌به‌قطعه تا ساختارِ پوشه‌ایِ
    // «شاگرد/جهت_تاریخ_نام» (zipEntryPath) زنده بماند؛ جداکنندهٔ «/» معتبر است.
    let name =
      e.name
        .split('/')
        .map(cleanSegment)
        .filter(Boolean)
        .join('/') || 'documento'
    if (seen.has(name)) {
      const dot = name.lastIndexOf('.')
      const stem = dot > 0 ? name.slice(0, dot) : name
      const ext = dot > 0 ? name.slice(dot) : ''
      let n = 2
      while (seen.has(`${stem}_${n}${ext}`)) n++
      name = `${stem}_${n}${ext}`
    }
    seen.add(name)
    count++

    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(e.data)
    const { time, date } = dosDateTime(e.mtime ?? new Date())
    const size = e.data.length

    // \u2014 Local File Header (PK\\x03\\x04) \u2014
    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034b50, 0)
    lfh.writeUInt16LE(20, 4) // نسخهٔ لازم
    lfh.writeUInt16LE(0x0800, 6) // پرچم: bit11 = نامِ UTF-8
    lfh.writeUInt16LE(0, 8) // روش: store (بدون فشرده‌سازی)
    lfh.writeUInt16LE(time, 10)
    lfh.writeUInt16LE(date, 12)
    lfh.writeUInt32LE(crc, 14)
    lfh.writeUInt32LE(size, 18)
    lfh.writeUInt32LE(size, 22)
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28)

    locals.push(lfh, nameBuf, e.data)

    // \u2014 Central Directory Header (PK\\x01\\x02) \u2014
    const cdh = Buffer.alloc(46)
    cdh.writeUInt32LE(0x02014b50, 0)
    cdh.writeUInt16LE(20, 4) // نسخهٔ ساختهٔ توسط
    cdh.writeUInt16LE(20, 6) // نسخهٔ لازم
    cdh.writeUInt16LE(0x0800, 8) // UTF-8
    cdh.writeUInt16LE(0, 10) // store
    cdh.writeUInt16LE(time, 12)
    cdh.writeUInt16LE(date, 14)
    cdh.writeUInt32LE(crc, 16)
    cdh.writeUInt32LE(size, 20)
    cdh.writeUInt32LE(size, 24)
    cdh.writeUInt16LE(nameBuf.length, 28)
    cdh.writeUInt16LE(0, 30) // فیلد اضافه
    cdh.writeUInt16LE(0, 32) // کامنت
    cdh.writeUInt16LE(0, 34) // شمارهٔ دیسک
    cdh.writeUInt16LE(0, 36) // ویژگی داخلی
    cdh.writeUInt32LE(0, 38) // ویژگی خارجی
    cdh.writeUInt32LE(offset, 42) // آفستِ LFH

    centrals.push(cdh, nameBuf)
    offset += 30 + nameBuf.length + size
  }

  // \u2014 End of Central Directory (PK\\x05\\x06) \u2014
  const cdSize = centrals.reduce((s, b) => s + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(count, 8)
  eocd.writeUInt16LE(count, 10)
  eocd.writeUInt32LE(cdSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...locals, ...centrals, eocd])
}
