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
  const accessToken = await getAccessToken(drive)

  const boundary = 'defterKlass' + Date.now()
  const metadata = JSON.stringify({ name: fileName, mimeType: 'application/json' })
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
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
    throw new Error(json.error?.message || `آپلود به درایو ناموفق بود (HTTP ${res.status})`)
  }
  return `https://drive.google.com/file/d/${json.id}/view`
}
