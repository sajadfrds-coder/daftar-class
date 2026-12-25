import { randomBytes } from 'crypto'
import { writeFile, readFile, unlink, mkdir } from 'fs/promises'
import { spawn } from 'child_process'
import path from 'path'
import { db } from '@/lib/db'
import { HttpError } from '@/lib/rbac'
import { getDrive } from '@/lib/settings'
import { uploadDriveFile, downloadDriveFile, deleteDriveFile, ensureDriveFolder } from '@/lib/drive'

/**
 * لایهٔ ذخیرهٔ فایل — «همهٔ فایل‌ها روی گوگل درایو».
 *
 * کلید ذخیره‌شده در دیتابیس (filePath/audioPath/photoPath/...):
 *   - «drv-<fileId>» → فایل روی درایو (حالت اصلی)
 *   - «<hex>.<ext>»  → فایل لوکال (fallback وقتی درایو وصل نیست)
 *
 * هر جا فایلی ذخیره/خوانده/حذف می‌شود از همین ماژول می‌گذرد.
 */

const UPLOAD_DIR = path.join(process.cwd(), 'db', 'uploads')

const EXT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
}

export function extToMime(ext: string): string | undefined {
  return EXT_TYPES[ext.toLowerCase()]
}

export function isDriveKey(key: string): boolean {
  return key.startsWith('drv-')
}

/**
 * مرحلهٔ ۱ (امنیت) — مهار مسیر: کلید لوکال هرگز نباید از پوشهٔ آپلود خارج شود.
 * مسیرِ حل‌شده باید داخل UPLOAD_DIR بماند؛ وگرنه null (یعنی «خواندن/حذف ممنوع»).
 * مسیرهایی مثل «../db/custom.db» یا «sub/../../x» این‌جا سد می‌شوند.
 */
function resolveLocalKey(key: string): string | null {
  if (!key || key.includes('\0') || key.startsWith('/') || key.includes('\\')) return null
  const resolved = path.resolve(UPLOAD_DIR, key)
  const root = UPLOAD_DIR + path.sep
  if (resolved !== UPLOAD_DIR && !resolved.startsWith(root)) return null
  // کلیدهای معتبر فقط «<hex>.<ext>» تخت‌اند — هیچ زیرپوشه‌ای در آپلود نداریم
  if (path.dirname(resolved) !== UPLOAD_DIR) return null
  return resolved
}

export function driveFileId(key: string): string {
  return key.slice(4)
}

/**
 * پوشهٔ تکالیف شاگرد در درایو استاد با ساختار شمسی:
 * تکالیف اسپانیایی/تکالیف دانش‌آموزان/<شاگرد>/<ماه شمسی>/<روز شمسی>/[<عنوان تکلیف>/]
 *
 * هر پوشه در صورت عدم وجود ساخته می‌شود (idempotent — پوشهٔ تکراری ساخته نمی‌شود).
 * تعداد روزهای ماه بر اساس تقویم واقعی شمسی است.
 *
 * دور ۷۳ — پارامتر اختیاری عنوان تکلیف: هر تکلیف پوشهٔ خودش را زیر روزِ ارسال
 * می‌گیرد (تکالیف مختلفِ یک روز از هم جدا می‌شوند).
 *
 * @param student اطلاعات شاگرد (نام برای نام پوشه)
 * @param jalaliMonth ماه شمسی (۱-۱۲)
 * @param jalaliDay روز شمسی (۱-۳۱)
 * @param taskTitle عنوان تکلیف (اختیاری — زیرپوشهٔ تکلیف می‌سازد)
 * @returns شناسهٔ پوشهٔ روز/تکلیف یا undefined اگر درایو وصل نیست
 */
export async function getOrCreateHomeworkFolder(
  student: { id: string; name: string },
  jalaliMonth: number,
  jalaliDay: number,
  taskTitle?: string
): Promise<string | undefined> {
  const drive = await getDrive()
  if (!drive?.refreshToken) return undefined
  try {
    // دور ۷۳ — پوشهٔ درایو از دیوارِ تهران (خواهرِ تکنس‌های هم‌قاموسِ دور ۷۱)
    const { ensureHomeworkFolderPath, withDriveRetry } = await import('@/lib/drive')
    return await withDriveRetry(
      () => ensureHomeworkFolderPath(drive, student.name, jalaliMonth, jalaliDay, taskTitle)
    )
  } catch (e) {
    console.error('homework folder creation failed', e)
    return undefined
  }
}

// ——— مرحلهٔ ۱ (امنیت): تشخیص نوع واقعی فایل با امضای بایت‌ها ———
// MIME اعلامی کلاینت قابل جعل است؛ امضای واقعی بایت‌های فایل معیار سرور.

type UploadFamily = 'jpeg' | 'png' | 'gif' | 'webp' | 'heic' | 'pdf' | 'mpeg' | 'isobmff' | 'ebml' | 'ogg' | 'zip'

/** خانوادهٔ واقعی فایل از روی magic bytes — ناشناخته/متنی → null */
export function sniffUploadFamily(buf: Buffer): UploadFamily | null {
  if (!buf || buf.length < 12) return null
  const ascii = (start: number, s: string) =>
    buf.slice(start, start + s.length).toString('latin1') === s
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (ascii(0, 'GIF8')) return 'gif'
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp'
  if (ascii(4, 'ftyp')) {
    const brand = buf.slice(8, 12).toString('latin1')
    if (brand.startsWith('heic') || brand.startsWith('heix') || brand.startsWith('mif1')) return 'heic'
    return 'isobmff' // mp4 / m4a — پایهٔ ISO-BMFF مشترک
  }
  if (ascii(0, '%PDF')) return 'pdf'
  if (ascii(0, 'ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'mpeg'
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'ebml' // webm/mkv
  if (ascii(0, 'OggS')) return 'ogg'
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) return 'zip' // docx/xlsx/zip
  return null
}

function claimedFamily(mime: string): UploadFamily | 'text' | null {
  const m = (mime || '').toLowerCase()
  if (m === 'image/jpeg') return 'jpeg'
  if (m === 'image/png') return 'png'
  if (m === 'image/gif') return 'gif'
  if (m === 'image/webp') return 'webp'
  if (m === 'image/heic') return 'heic'
  if (m === 'application/pdf') return 'pdf'
  if (m === 'audio/mpeg') return 'mpeg'
  if (m === 'audio/mp4') return 'isobmff'
  if (m === 'video/mp4') return 'isobmff'
  if (m === 'audio/webm' || m === 'video/webm') return 'ebml'
  if (m === 'audio/ogg') return 'ogg'
  if (m === 'application/zip') return 'zip'
  if (m.includes('officedocument')) return 'zip'
  if (m.startsWith('text/')) return 'text'
  return null
}

/**
 * محتوا با نوع اعلامی هم‌خوان است؟ مغایرت آشکار → HttpError ۴۰۰.
 * نوع ناشناخته فقط برای claimed متنی مجاز است؛ باینری جعلی رد می‌شود.
 */
export function assertUploadContentSafe(buffer: Buffer, mimeType: string): void {
  const real = sniffUploadFamily(buffer)
  const claimed = claimedFamily(mimeType)
  if (!claimed) return // نوع ناشناخته — گاردهای بعدی (پسوند/سرو) جواب می‌دهند
  if (claimed === 'text') {
    if (real) throw new HttpError(400, 'محتوای فایل با نوع اعلامی هم‌خوانی ندارد')
    return
  }
  if (real && real !== claimed) {
    throw new HttpError(400, 'محتوای فایل با نوع اعلامی هم‌خوانی ندارد')
  }
}

/** فشرده‌سازی صوت با ffmpeg → mp3 مونو 64k (حدود ۵ تا ۱۰ برابر کوچک‌تر) */
async function compressAudioMp3(
  buffer: Buffer
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const tmpIn = path.join('/tmp', `dk-audio-${Date.now()}-${randomBytes(4).toString('hex')}`)
  try {
    await writeFile(tmpIn, buffer)
    const out = await new Promise<Buffer | null>((resolve) => {
      const p = spawn('ffmpeg', [
        '-y', '-i', tmpIn,
        '-vn', '-ac', '1', '-b:a', '64k', '-c:a', 'libmp3lame',
        '-f', 'mp3', 'pipe:1',
      ])
      const chunks: Buffer[] = []
      p.stdout.on('data', (c: Buffer) => chunks.push(c))
      p.stderr.on('data', () => { /* نویز ffmpeg بی‌اهمیت است */ })
      p.on('error', () => resolve(null))
      p.on('close', (code) => resolve(code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null))
    })
    if (!out) return null
    return { buffer: out, mimeType: 'audio/mpeg' }
  } catch {
    return null
  } finally {
    try { await unlink(tmpIn) } catch { /* بی‌اهمیت */ }
  }
}

export interface SaveOptions {
  /** اگر true و فایل صوتی بود، با ffmpeg به mp3 مونو فشرده می‌شود */
  compressAudio?: boolean
  /** شناسهٔ پوشهٔ درایو که فایل باید داخلش برود (پوشه‌بندی هر شاگرد) */
  driveFolderId?: string
}

/**
 * ذخیرهٔ فایل — اول تلاش برای درایو (اگر وصل است)، در صورت خطا/نبودن، لوکال.
 * کلید ذخیره را برمی‌گرداند.
 */
export async function saveFile(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  options: SaveOptions = {}
): Promise<string> {
  let buf = buffer
  let mime = mimeType || 'application/octet-stream'
  let name = fileName || 'file'

  // مرحلهٔ ۱ — فایل جعلی؟ (مثلاً HTML با اسم عکس) قبل از هر ذخیره‌ای سد می‌شود
  assertUploadContentSafe(buffer, mimeType)

  // فشرده‌سازی صوت — حجم دیسک/درایو را کوچک نگه می‌دارد
  if (options.compressAudio && mime.startsWith('audio/')) {
    const compressed = await compressAudioMp3(buffer)
    if (compressed) {
      buf = compressed.buffer
      mime = compressed.mimeType
      name = name.replace(/\.[A-Za-z0-9]+$/, '') + '.mp3'
    }
  }

  // ۱) درایو (حالت اصلی — همهٔ فایل‌ها روی درایو ذخیره می‌شوند)
  const drive = await getDrive()
  if (drive?.refreshToken) {
    try {
      const id = await uploadDriveFile(drive, name, mime, buf, options.driveFolderId)
      return `drv-${id}`
    } catch (e) {
      console.error('drive upload failed — falling back to local storage', e)
    }
  }

  // ۲) لوکال
  const ext = path.extname(name).toLowerCase() || '.bin'
  await mkdir(UPLOAD_DIR, { recursive: true })
  const storedName = `${randomBytes(12).toString('hex')}${ext}`
  await writeFile(path.join(UPLOAD_DIR, storedName), buf)
  return storedName
}

export interface StoredFile {
  buffer: Buffer
  mimeType: string
}

/** خواندن فایل از روی کلید ذخیره (درایو یا لوکال) */
export async function readStoredFile(key: string): Promise<StoredFile | null> {
  try {
    if (isDriveKey(key)) {
      const drive = await getDrive()
      if (!drive?.refreshToken) return null
      const file = await downloadDriveFile(drive, driveFileId(key))
      return { buffer: file.buffer, mimeType: file.mimeType }
    }
    const ext = path.extname(key).toLowerCase()
    const localPath = resolveLocalKey(key)
    if (!localPath) return null
    const buffer = await readFile(localPath)
    return { buffer, mimeType: extToMime(ext) || 'application/octet-stream' }
  } catch {
    return null
  }
}

/** حذف فایل از درایو یا لوکال — best-effort */
export async function deleteStoredFile(key: string): Promise<void> {
  try {
    if (isDriveKey(key)) {
      const drive = await getDrive()
      if (drive?.refreshToken) await deleteDriveFile(drive, driveFileId(key))
      return
    }
    const localPath = resolveLocalKey(key)
    if (!localPath) return
    await unlink(localPath)
  } catch { /* فایل نبود اشکالی ندارد */ }
}

/** آمار پوشهٔ آپلود لوکال (برای صفحهٔ وضعیت سیستم) */
export async function localUploadStats(): Promise<{ count: number; totalBytes: number }> {
  try {
    const { readdir, stat } = await import('fs/promises')
    const names = await readdir(UPLOAD_DIR)
    let totalBytes = 0
    for (const n of names) {
      try {
        const s = await stat(path.join(UPLOAD_DIR, n))
        totalBytes += s.size
      } catch { /* بی‌اهمیت */ }
    }
    return { count: names.length, totalBytes }
  } catch {
    return { count: 0, totalBytes: 0 }
  }
}

// دور ۶۲ — شمارندهٔ مردهٔ فایل‌های درایو حذف شد: هیچ صداکننده‌ای نداشت
// (شمارشِ دقیق در /api/system-status خودش با یک RAW UNION ALL پنج‌منبعی
// می‌زند) و هر فراخوانی‌اش دو کوئریِ مردهٔ submission/student با
// void-silencer می‌زد.

/**
 * پوشهٔ اختصاصی شاگرد روی درایو — اگر نبود ساخته می‌شود.
 * فایل‌های هر شاگرد (پیوست تحویل، صداها) در پوشهٔ خودش می‌روند.
 */
export async function getOrCreateStudentDriveFolder(
  student: { id: string; name: string; driveFolderId: string | null }
): Promise<string | undefined> {
  const drive = await getDrive()
  if (!drive?.refreshToken) return undefined
  // شناسهٔ ذخیره‌شده → همان
  if (student.driveFolderId) {
    return student.driveFolderId
  }
  try {
    const folderId = await ensureDriveFolder(drive, `شاگرد — ${student.name}`)
    await db.student.update({
      where: { id: student.id },
      data: { driveFolderId: folderId },
    }).catch(() => {})
    return folderId
  } catch (e) {
    console.error('student drive folder failed', e)
    return undefined
  }
}
