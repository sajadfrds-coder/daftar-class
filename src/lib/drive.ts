import type { DriveSettings } from '@/lib/types'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

export function buildRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/?drive_callback=1`
}

export function buildAuthUrl(drive: DriveSettings, origin: string): string {
  const params = new URLSearchParams({
    client_id: drive.clientId,
    redirect_uri: buildRedirectUri(origin),
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPE,
  })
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
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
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

  const boundary = 'defterKlass' + Date.now()
  const metadata = parentId
    ? JSON.stringify({ name: fileName, parents: [parentId] })
    : JSON.stringify({ name: fileName })
  // بدنهٔ multipart باینری — با تکه‌های Blob ساخته می‌شود تا بافر فایل خراب نشود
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
  // جست‌وجوی پوشهٔ موجود با همین نام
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
  // نبود → ساخت پوشهٔ جدید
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
