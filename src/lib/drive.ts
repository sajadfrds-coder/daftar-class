import type { DriveSettings } from '@/lib/types'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

export function buildRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/?drive_callback=1`
}

export function buildAuthUrl(drive: DriveSettings, origin: string, loginHint?: string): string {
  const params = new URLSearchParams({
    client_id: drive.clientId,
    redirect_uri: buildRedirectUri(origin),
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPE,
  })
  // دور ۴۲ — login_hint: گوگل از همان اول حسابِ درست را انتخاب‌شده نشان می‌دهد
  if (loginHint) params.set('login_hint', loginHint)
  return `${AUTH_URL}?${params.toString()}`
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  // دور ۶۵ (فاز ۳) — سقف زمانی مشترک برای تبادل/تازه‌سازیِ توکن گوگل: بدون
  // signal، یک TOKEN_URL بی‌پاسخ زمان‌بند/بکاپ را تا ابد می‌خواباند
  // (الگوی AbortSignal.timeout — همان ai-providers).
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15_000),
  })
  const json = (await res.json()) as TokenResponse
  if (!res.ok || json.error) {
    throw new Error(
      json.error_description || json.error || `Google token error (HTTP ${res.status})`
    )
  }
  return json
}

export async function exchangeCode(
  drive: DriveSettings,
  code: string,
  origin: string
): Promise<string> {
  const json = await postToken({
    code,
    client_id: drive.clientId,
    client_secret: drive.clientSecret,
    redirect_uri: buildRedirectUri(origin),
    grant_type: 'authorization_code',
  })
  if (!json.refresh_token) {
    throw new Error('گوگل توکن تازه‌سازی نداد. دوباره تلاش کن.')
  }
  return json.refresh_token
}

export async function getAccessToken(drive: DriveSettings): Promise<string> {
  if (!drive.refreshToken) throw new Error('به گوگل درایو متصل نیستی')
  const json = await postToken({
    client_id: drive.clientId,
    client_secret: drive.clientSecret,
    refresh_token: drive.refreshToken,
    grant_type: 'refresh_token',
  })
  if (!json.access_token) throw new Error('دریافت توکن گوگل ناموفق بود')
  return json.access_token
}

interface DriveFile {
  id?: string
  name?: string
  error?: { message?: string }
}

/** Upload a JSON backup file to Drive root; returns view link */
export async function uploadBackup(
  drive: DriveSettings,
  fileName: string,
  content: string
): Promise<string> {
  const id = await uploadDriveFile(drive, fileName, 'application/json', Buffer.from(content, 'utf-8'))
  return `https://drive.google.com/file/d/${id}/view`
}

/** آپلود فایل دلخواه (پیوست، صدا، عکس) روی درایو — شناسهٔ فایل را برمی‌گرداند */
export async function uploadDriveFile(
  drive: DriveSettings,
  fileName: string,
  mimeType: string,
  buffer: Buffer,
  parentId?: string
): Promise<string> {
  const accessToken = await getAccessToken(drive)
  const safeName = fileName.replace(/[\\"/:*?<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'file'

  const boundary = 'defterKlass' + Date.now()
  const metadata = parentId
    ? JSON.stringify({ name: safeName, parents: [parentId] })
    : JSON.stringify({ name: safeName })
  const pre =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`
  const post = `\r\n--${boundary}--`
  const blob = new Blob([pre, new Uint8Array(buffer), post])

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: blob,
    }
  )
  const json = (await res.json()) as DriveFile
  if (!res.ok || json.error || !json.id) {
    throw new Error(json.error?.message || `آپلود به درایو ناموفق بود (HTTP ${res.status})`)
  }
  return json.id
}

export interface DriveDownload {
  buffer: Buffer
  mimeType: string
  fileName: string
}

/** دانلود/استریم فایل از درایو + متادیتای آن */
export async function downloadDriveFile(
  drive: DriveSettings,
  fileId: string
): Promise<DriveDownload> {
  const accessToken = await getAccessToken(drive)
  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (!metaRes.ok) throw new Error('فایل روی درایو پیدا نشد')
  const meta = (await metaRes.json()) as { name?: string; mimeType?: string }

  const dataRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (!dataRes.ok) throw new Error('دانلود از درایو ناموفق بود')
  const buffer = Buffer.from(await dataRes.arrayBuffer())
  return { buffer, mimeType: meta.mimeType || 'application/octet-stream', fileName: meta.name || fileId }
}

/** حذف فایل از درایو (best-effort) */
export async function deleteDriveFile(drive: DriveSettings, fileId: string): Promise<void> {
  try {
    const accessToken = await getAccessToken(drive)
    await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  } catch { /* حذف ناکام مشکلی ایجاد نمی‌کند */ }
}

/** پوشهٔ درایو با نام داده‌شده را پیدا یا می‌سازد — شناسهٔ پوشه را برمی‌گرداند */
export async function ensureDriveFolder(
  drive: DriveSettings,
  folderName: string
): Promise<string> {
  const accessToken = await getAccessToken(drive)
  const safe = folderName.replace(/[\\']/g, ' ').trim().slice(0, 80)
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `name='${safe}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
    )}&fields=files(id,name)&pageSize=5`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (listRes.ok) {
    const list = (await listRes.json()) as { files?: { id: string }[] }
    const hit = list.files?.[0]
    if (hit?.id) return hit.id
  }
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: safe, mimeType: 'application/vnd.google-apps.folder' }),
  })
  const created = (await createRes.json()) as DriveFile
  if (!createRes.ok || created.error || !created.id) {
    throw new Error(created.error?.message || 'ساخت پوشهٔ درایو ناموفق بود')
  }
  return created.id
}

/**
 * پوشهٔ فرزندِ داخل یک پوشهٔ والد را پیدا یا می‌سازد (نسخهٔ ۱۵) —
 * برای ساختار درخت Spanish_Academy_Homework/2026/12/2026-12-10
 */
export async function ensureDriveSubfolder(
  drive: DriveSettings,
  folderName: string,
  parentId: string
): Promise<string> {
  const accessToken = await getAccessToken(drive)
  const safe = folderName.replace(/[\\']/g, ' ').trim().slice(0, 80)
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `'${parentId}' in parents and name='${safe}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
    )}&fields=files(id,name)&pageSize=5`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (listRes.ok) {
    const list = (await listRes.json()) as { files?: { id: string }[] }
    const hit = list.files?.[0]
    if (hit?.id) return hit.id
  }
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: safe, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  })
  const created = (await createRes.json()) as DriveFile
  if (!createRes.ok || created.error || !created.id) {
    throw new Error(created.error?.message || 'ساخت زیرپوشهٔ درایو ناموفق بود')
  }
  return created.id
}

// ————————————————————————————————————————————————
//  ساختار پوشه‌های تکالیف با ماه‌های شمسی
// ————————————————————————————————————————————————
//  ساختار کامل:
//   تکالیف اسپانیایی/
//   └── تکالیف دانش‌آموزان/
//       ├── شاگرد شماره ۱/
//       │   └── آذر/
//       │       ├── ۰۱/
//       │       ├── ۰۲/
//       │       └── ...
//       └── شاگرد شماره ۲/
//
//  هر پوشه در صورت عدم وجود ساخته می‌شود (idempotent — پوشهٔ تکراری ساخته نمی‌شود).
//  تعداد روزهای ماه بر اساس تقویم واقعی شمسی است (اسفند ۲۹ یا ۳۰ روز).

const JALALI_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
]

/**
 * ساخت مسیر کامل پوشهٔ تکالیف در درایو استاد:
 * تکالیف اسپانیایی/تکالیف دانش‌آموزان/<studentName>/<monthName>/<day>/[<taskTitle>/]
 *
 * دور ۷۳ — زیرپوشهٔ «عنوان تکلیف» زیر روزِ ارسال: تکالیف مختلفِ یک روزِ یک
 * شاگرد از هم جدا می‌شوند (پیش از این همهٔ فایل‌های روز کنار هم می‌نشستند).
 * ارسال‌های قدیمیِ بدونِ زیرپوشه سر جایشان می‌مانند — رفتار فقط برای
 * ارسال‌های تازه است و backward-compatible.
 *
 * @param drive تنظیمات درایو استاد
 * @param studentName نام شاگرد (برای نام پوشه)
 * @param jalaliMonth ماه شمسی (۱-۱۲)
 * @param jalaliDay روز شمسی (۱-۳۱)
 * @param taskTitle عنوان تکلیف — اگر داده شود، زیرپوشهٔ تکلیف زیر روز ساخته می‌شود
 * @returns شناسهٔ پوشهٔ روز (یا پوشهٔ تکلیف) (والد فایل‌ها)
 */
export async function ensureHomeworkFolderPath(
  drive: DriveSettings,
  studentName: string,
  jalaliMonth: number,
  jalaliDay: number,
  taskTitle?: string
): Promise<string> {
  // ۱) پوشهٔ ریشه: تکالیف اسپانیایی
  const rootId = await ensureDriveFolder(drive, 'تکالیف اسپانیایی')
  // ۲) زیرپوشه: تکالیف دانش‌آموزان
  const studentsId = await ensureDriveSubfolder(drive, 'تکالیف دانش‌آموزان', rootId)
  // ۳) زیرپوشهٔ شاگرد (نام امن — بدون کاراکترهای ممنوعه)
  const safeName = studentName.replace(/[\\'",]/g, ' ').trim().slice(0, 60) || 'شاگرد'
  const studentFolderId = await ensureDriveSubfolder(drive, safeName, studentsId)
  // ۴) زیرپوشهٔ ماه شمسی (فروردین..اسفند)
  const monthName = JALALI_MONTHS[jalaliMonth - 1] || `ماه ${jalaliMonth}`
  const monthFolderId = await ensureDriveSubfolder(drive, monthName, studentFolderId)
  // ۵) زیرپوشهٔ روز (۲ رقمی با صفر پیشوند)
  const dayName = String(jalaliDay).padStart(2, '0')
  const dayFolderId = await ensureDriveSubfolder(drive, dayName, monthFolderId)
  // ۶) دور ۷۳ — زیرپوشهٔ تکلیف (اختیاری): هر تکلیف پوشهٔ خودش
  if (taskTitle && taskTitle.trim()) {
    // ویرگول فارسی/لاتین و نقل‌قولی‌ها پاک — هم‌قاموسِ taskFolderName در student-drive
    const safeTitle = taskTitle.replace(/[\\'",،]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'tarea'
    return await ensureDriveSubfolder(drive, safeTitle, dayFolderId)
  }
  return dayFolderId
}

// ————————— دور ۷۳ — هِلپرهای ارتقای اتصال درایو —————————

/** آیا این خطا «گذرا» است؟ (شبکه/سقف-نرخ/۵xx) — قابل تلاش مجدد با فاصله */
export function isTransientDriveError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e || '')
  return (
    /HTTP 5\d\d/.test(msg) ||
    /\b429\b/.test(msg) ||
    /rate ?limit|quota exceeded|backend error|timeout|network|fetch failed|ETIMEDOUT|ECONNRESET/i.test(msg)
  )
}

/**
 * دور ۷۳ — تلاش مجدد برای خطاهای گذرا (حداکثر ۲ تلاش، فاصلهٔ کوتاه):
 * پیش از این یک خطای گذرای شبکه/سقف نرخ، کل آپلودِ درایو را می‌سوزاند؛
 * حالا یک بارِ دیگر (۱ ثانیه بعد) امتحان می‌شود. خطاهای واقعی
 * (توکن مرده/۴۰۰) هرگز retry نمی‌خورند.
 */
export async function withDriveRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (attempts <= 1 || !isTransientDriveError(e)) throw e
    await new Promise((r) => setTimeout(r, 1000))
    return await fn()
  }
}

// ————————— نسخهٔ ۱۱: سند گوگل برای تکلیف + هم‌رسانی با شاگرد —————————

export async function createGoogleDoc(
  drive: DriveSettings,
  name: string,
  parentId: string,
  text: string
): Promise<string> {
  const accessToken = await getAccessToken(drive)
  const boundary = 'defterKlass' + Date.now()
  const metadata = JSON.stringify({
    name: name.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 120),
    mimeType: 'application/vnd.google-apps.document',
    parents: [parentId],
  })
  const pre =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: text/plain; charset=UTF-8\r\n\r\n'
  const post = `\r\n--${boundary}--`
  const body = new Blob([pre, new TextEncoder().encode(text), post])

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  )
  const json = (await res.json()) as DriveFile
  if (!res.ok || json.error || !json.id) {
    throw new Error(json.error?.message || `ساخت سند درایو ناموفق بود (HTTP ${res.status})`)
  }
  return json.id
}

export async function shareDriveFile(
  drive: DriveSettings,
  fileId: string,
  emailAddress: string,
  role: 'writer' | 'reader' = 'writer',
  sendNotificationEmail = true
): Promise<{ ok: boolean; error?: string }> {
  try {
    const accessToken = await getAccessToken(drive)
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?sendNotificationEmail=${sendNotificationEmail}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role, type: 'user', emailAddress }),
    })
    if (res.ok) return { ok: true }
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    const msg = json.error?.message || `HTTP ${res.status}`
    if (/already|exists|permission|owner|cannot be shared|non Google/i.test(msg)) return { ok: true, error: msg }
    return { ok: false, error: msg }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطای هم‌رسانی' }
  }
}
