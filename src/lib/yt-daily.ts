import { db } from '@/lib/db'
import { getSetting, setSetting, claimSettingFlag, getPublicBaseUrl, getDrive } from '@/lib/settings'
import type { DriveSettings } from '@/lib/types'
import { randomBytes } from 'crypto'
import { persianWeekdayIndex, formatJalali, faDigits } from '@/lib/jalali'
import { sendTelegramHtml, escapeTelegramHtml, getTelegram } from '@/lib/telegram'

/**
 * ————————————————————————————————————————————————
 *  ماژول Daily YouTube Assignment — تکلیف روزانه یوتیوب
 * ————————————————————————————————————————————————
 *
 *  سیستم خودکار برای دریافت قسمت‌های یک سریال از YouTube Playlist
 *  و ثبت روزانه یک قسمت به‌عنوان تکلیف برای تمام شاگردان فعال.
 *
 *  معماری:
 *   • تنظیمات در جدول Setting (کلید ytDailyConfig / ytDailyGoogleAuth)
 *   • refresh_token با AES-256-GCM رمز می‌شود (الگوی enc:v1: — همان student-drive)
 *   • کش قسمت‌ها در YoutubePlaylistVideo با ترتیب دقیق
 *   • سوابق ارسال در YoutubeDailyLog (idempotency + تاریخچه)
 *   • OAuth از همان Google Client درایو استفاده می‌کند (scope: youtube.readonly)
 *   • زمان‌بندی از طریق scheduler.ts → runDailyYtAssignment (هر ۳۰ دقیقه)
 *
 *  Idempotency سه‌لایه‌ای:
 *   ۱) claimSettingFlag('ytDailyDayKey', dayKey) — CAS اتمیک ضد اجرای موازی
 *   ۲) YoutubeDailyLog با @@unique([dayKey, playlistId]) — دیتابیس جلوی دوبل
 *   ۳) parentTaskId = 'ytDaily:<dayKey>' روی Task — جلوگیری از تکلیف دوبل برای شاگرد
 */

// ————————— رمزگذاری refresh_token —————————
// اپدیت فوق‌سنگین (P0): قبلاً کلیدِ هاردکد سورس («daftar-kelas-bot-enc-default-v1»)
// + fallbackِ «رمز نشد؟ خام ذخیره کن» — همان حفره‌ای که مرحلهٔ ۱۳ ممیزی در
// بقیهٔ اپ بست. حالا رمزگذاری/گشایی از app-crypto می‌آید: کلیدِ مدیریت‌شده
// (env APP_ENC_KEY یا کلید خودکار DB)، شکست هرگز به ذخیرهٔ خام نمی‌رسد،
// و توکن‌های قدیمی با همان کلید legacy خوانده و با اولین ذخیرهٔ بعدی بازرمز می‌شوند.

const ENC_PREFIX = 'enc:v1:'

async function encryptSecret(token: string): Promise<string> {
  const { encryptAppSecret } = await import('@/lib/app-crypto')
  return encryptAppSecret(token) // شکست = throw؛ ذخیرهٔ خام ممنوع
}

async function decryptSecret(stored: string): Promise<string> {
  const { decryptAppSecret } = await import('@/lib/app-crypto')
  const { value } = await decryptAppSecret(stored)
  return value
}

/** آیا این مقدار باید بازرمز شود؟ (legacy: خام یا با کلید قدیمی) */
async function isLegacyEncrypted(stored: string): Promise<boolean> {
  const { decryptAppSecret } = await import('@/lib/app-crypto')
  const { legacy } = await decryptAppSecret(stored)
  return legacy
}

// ————————— انواع —————————

/** پیکربندی ماژول — در Setting با کلید ytDailyConfig ذخیره می‌شود */
export interface YtDailyConfig {
  /** فعال/غیرفعال */
  enabled: boolean
  /** شناسه پلی‌لیست (PL...) */
  playlistId: string
  /** آدرس کامل پلی‌لیست (برای نمایش) */
  playlistUrl: string
  /** ساعت ارسال به وقت تهران (۰-۲۳) */
  sendHour: number
  /** دقیقهٔ ارسال (۰-۵۹) */
  sendMinute: number
  /** روزهای ارسال: ۰=شنبه … ۶=جمعه */
  sendDays: number[]
}

/** وضعیت اتصال Google OAuth مدیر — در Setting با کلید ytDailyGoogleAuth */
export interface YtGoogleAuth {
  googleEmail: string
  /** refresh_token رمزشده (enc:v1:) */
  refreshTokenEnc: string
  /** active | revoked | error */
  status: 'active' | 'revoked' | 'error'
  lastError?: string
  connectedAt: string
}

/** یک قسمت از پلی‌لیست (برای نمایش و انتخاب) */
export interface YtEpisode {
  id: string
  position: number
  videoId: string
  title: string
  thumbnail: string | null
  durationSec: number | null
}

/** نتیجهٔ اجرای روزانه */
export interface YtDailyRunResult {
  status: 'sent' | 'disabled' | 'not-scheduled-day' | 'not-send-hour' | 'already-claimed' | 'already-sent' | 'no-google-auth' | 'token-refresh-failed' | 'playlist-sync-failed' | 'empty' | 'error'
  detail?: string
  dayKey?: string
}

/** نمای کلی پیشرفت — برای دستور /ytd_status */
export interface YtProgressOverview {
  config: YtDailyConfig
  auth: { connected: boolean; email: string | null; status: string | null } | null
  currentEpisode: YtEpisode | null
  nextEpisode: YtEpisode | null
  totalEpisodes: number
  sentCount: number
  remainingCount: number
  lastLog: { dayKey: string; status: string; videoTitle: string; at: string; studentsCreated: number; studentsNotified: number; error?: string | null } | null
}

// ————————— پیکربندی —————————

const SETTINGS_KEY_CONFIG = 'ytDailyConfig'
const SETTINGS_KEY_AUTH = 'ytDailyGoogleAuth'
const SETTINGS_KEY_DAY_FLAG = 'ytDailyDayKey'

/** پلی‌لیست پیش‌فرض کاربر */
const DEFAULT_PLAYLIST_ID = 'PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr'
const DEFAULT_PLAYLIST_URL = 'https://youtube.com/playlist?list=PLgrQmZJsTz-DY46dTARsQMjLaEDQY2XSr'

/** پیکربندی پیش‌فرض: غیرفعال، ۹ صبح تهران، شنبه تا پنجشنبه */
const DEFAULT_CONFIG: YtDailyConfig = {
  enabled: false,
  playlistId: DEFAULT_PLAYLIST_ID,
  playlistUrl: DEFAULT_PLAYLIST_URL,
  sendHour: 9,
  sendMinute: 0,
  sendDays: [0, 1, 2, 3, 4, 5], // شنبه تا پنجشنبه (جمعه = ۶ مستثنی)
}

export async function getConfig(): Promise<YtDailyConfig> {
  const stored = await getSetting<Partial<YtDailyConfig>>(SETTINGS_KEY_CONFIG)
  if (!stored) return { ...DEFAULT_CONFIG }
  // ادغام با پیش‌فرض — تا اگر فیلدهای جدید اضافه شد، مقدار پیش‌فرض داشته باشد
  return {
    ...DEFAULT_CONFIG,
    ...stored,
    sendDays: Array.isArray(stored.sendDays) && stored.sendDays.length > 0 ? stored.sendDays : DEFAULT_CONFIG.sendDays,
  }
}

export async function setConfig(patch: Partial<YtDailyConfig>): Promise<YtDailyConfig> {
  const current = await getConfig()
  const next = { ...current, ...patch }
  await setSetting(SETTINGS_KEY_CONFIG, next)
  return next
}

// ————————— Google OAuth —————————

export async function getGoogleAuth(): Promise<YtGoogleAuth | null> {
  return getSetting<YtGoogleAuth>(SETTINGS_KEY_AUTH)
}

export async function setGoogleAuth(auth: YtGoogleAuth): Promise<void> {
  await setSetting(SETTINGS_KEY_AUTH, auth)
}

export async function clearGoogleAuth(): Promise<void> {
  await setSetting(SETTINGS_KEY_AUTH, null)
}

/** آیا OAuth YouTube وصل است و فعال؟ */
export async function isGoogleConnected(): Promise<boolean> {
  const auth = await getGoogleAuth()
  return Boolean(auth && auth.status === 'active' && auth.refreshTokenEnc)
}

/**
 * ساخت لینک consent گوگل برای اتصال حساب مدیر.
 * از همان client_id درایو استفاده می‌کند + scope youtube.readonly.
 * state = yt:<csrf> برای مسیریابی در callback.
 */
export async function buildGoogleAuthUrl(): Promise<string | null> {
  const drive = await getDrive()
  if (!drive?.clientId || !drive?.clientSecret) return null
  const base = (await getPublicBaseUrl()) || ''
  const origin = base.replace(/\/$/, '')
  const csrf = randomBytes(16).toString('hex')
  // ذخیرهٔ csrf برای اعتبارسنجی در callback
  await setSetting('ytDailyOauthCsrf', csrf)
  const params = new URLSearchParams({
    client_id: drive.clientId,
    redirect_uri: `${origin}/?drive_callback=1`,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/youtube.readonly',
    state: `yt:${csrf}`,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

/**
 * تکمیل اتصال OAuth: تبادل code با tokens → رمز refresh_token → ذخیره.
 * state باید با yt: شروع شود و csrf ذخیره‌شده مطابقت داشته باشد.
 */
export async function completeGoogleAuth(code: string, state: string, origin: string): Promise<{ ok: boolean; error?: string; email?: string }> {
  try {
    // اعتبارسنجی state
    if (!state.startsWith('yt:')) return { ok: false, error: 'state نامعتبر است' }
    const csrf = state.slice(3)
    const expected = await getSetting<string>('ytDailyOauthCsrf')
    if (!expected || expected !== csrf) return { ok: false, error: 'توکن امنیتی نامعتبر یا منقضی است — دوباره تلاش کن' }

    const drive = await getDrive()
    if (!drive?.clientId || !drive?.clientSecret) return { ok: false, error: 'Google OAuth client از پنل استاد پیکربندی نشده است' }

    const redirectUri = `${origin.replace(/\/$/, '')}/?drive_callback=1`

    // تبادل code با tokens
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: drive.clientId,
        client_secret: drive.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      // دور ۶۵ (فاز ۳) — سقف زمانی تبادل کد (همان الگوی ai-providers)
      signal: AbortSignal.timeout(15_000),
    })
    const tokenJson = (await tokenRes.json()) as {
      refresh_token?: string
      access_token?: string
      error?: string
      error_description?: string
    }
    if (!tokenRes.ok || tokenJson.error || !tokenJson.refresh_token) {
      return { ok: false, error: tokenJson.error_description || tokenJson.error || `خطای تبادل کد (HTTP ${tokenRes.status})` }
    }

    // دریافت جیمیل حساب
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { authorization: `Bearer ${tokenJson.access_token}` },
      // دور ۶۵ (فاز ۳) — سقف زمانی userinfo
      signal: AbortSignal.timeout(10_000),
    })
    const info = (await infoRes.json().catch(() => ({}))) as { email?: string }
    const email = info.email || 'بدون ایمیل'

    // ذخیره با refresh_token رمزشده
    const auth: YtGoogleAuth = {
      googleEmail: email,
      refreshTokenEnc: await encryptSecret(tokenJson.refresh_token),
      status: 'active',
      connectedAt: new Date().toISOString(),
    }
    await setGoogleAuth(auth)

    // پاک‌سازی csrf
    await setSetting('ytDailyOauthCsrf', null)

    return { ok: true, email }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'خطای اتصال' }
  }
}

/** قطع اتصال Google — حذف refresh_token */
export async function disconnectGoogle(): Promise<void> {
  await clearGoogleAuth()
}

// ————————— توکن دسترسی (با کش درون‌حافظه‌ای) —————————

let cachedAccessToken: { token: string; expiresAt: number } | null = null

/**
 * دریافت access token معتبر — اگر کش شده و معتبر است برمی‌گرداند،
 * وگرنه refresh_token را تازه‌سازی می‌کند.
 */
export async function getValidAccessToken(): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token
  }

  const auth = await getGoogleAuth()
  if (!auth || auth.status !== 'active') throw new Error('اتصال Google YouTube فعال نیست')
  const refreshToken = await decryptSecret(auth.refreshTokenEnc)
  if (!refreshToken) {
    // اپدیت فوق‌سنگین — رمزگشایی ناموفق دیگر وضعیت را «فعال» جلوه نمی‌دهد:
    // /ytd_status صادقانه «error» نشان می‌داد در حالی که پیام قبلی دروغ می‌گفت
    await setGoogleAuth({ ...auth, status: 'error', lastError: 'refresh_token رمزگشایی نشد — اتصال را تازه کن' }).catch(() => {})
    throw new Error('refresh_token رمزگشایی نشد — اتصال را تازه کن')
  }
  // مهاجرت خودکار: توکن legacy (کلید قدیمی/خام) با اولین استفاده بازرمز می‌شود
  if (await isLegacyEncrypted(auth.refreshTokenEnc)) {
    await setGoogleAuth({ ...auth, refreshTokenEnc: await encryptSecret(refreshToken) }).catch(() => {})
  }

  const drive = await getDrive()
  if (!drive?.clientId || !drive?.clientSecret) throw new Error('Google OAuth client پیکربندی نشده است')

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: drive.clientId,
      client_secret: drive.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  })
  const j = (await res.json()) as {
    access_token?: string
    expires_in?: number
    error?: string
    error_description?: string
  }
  if (!res.ok || j.error || !j.access_token) {
    // اگر توکن مرده است، وضعیت اتصال را به error تغییر بده
    const msg = j.error_description || j.error || `Token refresh failed (HTTP ${res.status})`
    if (/invalid_grant|expired_or_revoked/i.test(msg)) {
      await setGoogleAuth({ ...auth, status: 'error', lastError: msg.slice(0, 200) })
    }
    throw new Error(msg)
  }

  cachedAccessToken = {
    token: j.access_token,
    expiresAt: Date.now() + (j.expires_in || 3600) * 1000,
  }
  return j.access_token
}

// ————————— YouTube Data API v3 —————————

interface RawPlaylistItem {
  position: number
  videoId: string
  title: string
  thumbnail: string | null
  publishedAt: Date | null
}

/**
 * دریافت همهٔ قسمت‌های پلی‌لیست با pagination.
 * ترتیب دقیق مطابق YouTube API (snippet.position).
 */
async function listPlaylistItems(playlistId: string, accessToken: string): Promise<RawPlaylistItem[]> {
  const items: RawPlaylistItem[] = []
  let pageToken: string | undefined = undefined

  for (let page = 0; page < 30; page++) { // حداکثر ۳۰ صفحه = ۱۵۰۰ ویدئو
    const params = new URLSearchParams({
      part: 'snippet,contentDetails',
      maxResults: '50',
      playlistId,
    })
    if (pageToken) params.set('pageToken', pageToken)

    const res = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    })

    if (res.status === 401) {
      // توکن نامعتبر — کش را پاک کن و دوباره
      cachedAccessToken = null
      throw new Error('YouTube API: access token نامعتبر (احتمالاً منقضی)')
    }
    if (res.status === 403) {
      const body = await res.text()
      throw new Error(`YouTube API: سهمیه تمام شده یا دسترسی ممنوع — ${body.slice(0, 150)}`)
    }
    if (res.status === 404) {
      throw new Error('پلی‌لیست یافت نشد — شناسه پلی‌لیست را بررسی کن')
    }
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`YouTube API error (HTTP ${res.status}): ${body.slice(0, 150)}`)
    }

    const data = (await res.json()) as {
      items: Array<{
        snippet: {
          position: number
          title: string
          publishedAt?: string
          thumbnails?: {
            default?: { url: string }
            medium?: { url: string }
            high?: { url: string }
          }
          resourceId: { videoId: string }
        }
      }>
      nextPageToken?: string
    }

    for (const item of data.items) {
      items.push({
        position: item.snippet.position,
        videoId: item.snippet.resourceId.videoId,
        title: item.snippet.title,
        thumbnail: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || null,
        publishedAt: item.snippet.publishedAt ? new Date(item.snippet.publishedAt) : null,
      })
    }

    if (!data.nextPageToken) break
    pageToken = data.nextPageToken
  }

  return items
}

/**
 * همگام‌سازی کش پلی‌لیست با YouTube API.
 * • قسمت‌های جدید upsert می‌شوند
 * • قسمت‌هایی که دیگر در پلی‌لیست نیستند deleted=true می‌شوند
 * • ترتیب position به‌روز می‌شود
 */
export async function syncPlaylistCache(playlistId: string, accessToken?: string): Promise<number> {
  const token = accessToken || await getValidAccessToken()
  const items = await listPlaylistItems(playlistId, token)

  const fetchedVideoIds = new Set(items.map((i) => i.videoId))

  // قسمت‌های حذف‌شده از پلی‌لیست را علامت بزن
  await db.youtubePlaylistVideo.updateMany({
    where: { playlistId, videoId: { notIn: Array.from(fetchedVideoIds) } },
    data: { deleted: true },
  })

  // upsert همهٔ قسمت‌های fetch‌شده
  for (const item of items) {
    await db.youtubePlaylistVideo.upsert({
      where: { playlistId_videoId: { playlistId, videoId: item.videoId } },
      update: {
        position: item.position,
        title: item.title,
        thumbnail: item.thumbnail,
        publishedAt: item.publishedAt,
        deleted: false,
        fetchedAt: new Date(),
      },
      create: {
        playlistId,
        position: item.position,
        videoId: item.videoId,
        title: item.title,
        thumbnail: item.thumbnail,
        publishedAt: item.publishedAt,
        deleted: false,
      },
    })
  }

  return items.length
}

// ————————— انتخاب قسمت —————————

/**
 * قسمت بعدی برای ارسال = کمترین position که deleted=false و هنوز ارسال نشده.
 * قسمت‌های ارسال‌شده = videoId هایی که در YoutubeDailyLog با status='sent' یا 'skipped' هستند.
 */
export async function getNextEpisode(playlistId?: string): Promise<YtEpisode | null> {
  const pid = playlistId || (await getConfig()).playlistId
  const sentOrSkipped = await db.youtubeDailyLog.findMany({
    where: { playlistId: pid, status: { in: ['sent', 'skipped'] } },
    select: { videoId: true },
  })
  const sentVideoIds = sentOrSkipped.map((s) => s.videoId)

  const row = await db.youtubePlaylistVideo.findFirst({
    where: { playlistId: pid, deleted: false, videoId: { notIn: sentVideoIds } },
    orderBy: { position: 'asc' },
  })
  if (!row) return null
  return {
    id: row.id,
    position: row.position,
    videoId: row.videoId,
    title: row.title,
    thumbnail: row.thumbnail,
    durationSec: row.durationSec,
  }
}

/**
 * قسمت فعلی (آخرین ارسال‌شده) — برای نمایش در /ytd_status.
 */
export async function getCurrentEpisode(playlistId?: string): Promise<YtEpisode | null> {
  const pid = playlistId || (await getConfig()).playlistId
  const lastSent = await db.youtubeDailyLog.findFirst({
    where: { playlistId: pid, status: 'sent' },
    orderBy: { at: 'desc' },
  })
  if (!lastSent) return null
  const row = await db.youtubePlaylistVideo.findUnique({
    where: { playlistId_videoId: { playlistId: pid, videoId: lastSent.videoId } },
  })
  if (!row) return null
  return {
    id: row.id,
    position: row.position,
    videoId: row.videoId,
    title: row.title,
    thumbnail: row.thumbnail,
    durationSec: row.durationSec,
  }
}

/**
 * پرش از قسمت فعلی به بعدی — قسمت فعلی علامت skipped می‌خورد.
 */
export async function skipCurrentEpisode(): Promise<{ skipped: YtEpisode | null; next: YtEpisode | null }> {
  const config = await getConfig()
  const current = await getNextEpisode(config.playlistId)
  if (!current) return { skipped: null, next: null }

  // ثبت skip در log (با dayKey یکتا برای جلوگیری از تداخل با ارسال روزانه)
  await db.youtubeDailyLog.create({
    data: {
      dayKey: `skip:${Date.now()}`,
      playlistId: config.playlistId,
      videoPosition: current.position,
      videoId: current.videoId,
      videoTitle: current.title,
      status: 'skipped',
    },
  }).catch(() => {
    // اگر تداخل کلید یکتا پیش آمد، نادیده بگیر
  })

  const next = await getNextEpisode(config.playlistId)
  return { skipped: current, next }
}

/** نمای کلی پیشرفت — برای /ytd_status */
let progressOverviewCache: { data: YtProgressOverview | null; expiresAt: number } | null = null

export function clearProgressOverviewCache(): void {
  progressOverviewCache = null
}

export async function getProgressOverview(): Promise<YtProgressOverview> {
  if (progressOverviewCache && progressOverviewCache.expiresAt > Date.now() && progressOverviewCache.data) {
    return progressOverviewCache.data
  }
  const config = await getConfig()
  const auth = await getGoogleAuth()
  const [currentEpisode, nextEpisode, totalEpisodes, sentCount, lastLog] = await Promise.all([
    getCurrentEpisode(config.playlistId),
    getNextEpisode(config.playlistId),
    db.youtubePlaylistVideo.count({ where: { playlistId: config.playlistId, deleted: false } }),
    db.youtubeDailyLog.count({ where: { playlistId: config.playlistId, status: 'sent' } }),
    db.youtubeDailyLog.findFirst({
      where: { playlistId: config.playlistId, status: { in: ['sent', 'error', 'empty'] } },
      orderBy: { at: 'desc' },
    }),
  ])

  return {
    config,
    auth: auth
      ? { connected: auth.status === 'active', email: auth.googleEmail, status: auth.status }
      : null,
    currentEpisode,
    nextEpisode,
    totalEpisodes,
    sentCount,
    remainingCount: totalEpisodes - sentCount,
    lastLog: lastLog
      ? {
          dayKey: lastLog.dayKey,
          status: lastLog.status,
          videoTitle: lastLog.videoTitle,
          at: lastLog.at.toISOString(),
          studentsCreated: lastLog.studentsCreated,
          studentsNotified: lastLog.studentsNotified,
          error: lastLog.error,
        }
      : null,
  }
}

// ————————— کمک‌توابع زمان تهران —————————

/** کلید روز به وقت تهران (YYYY-MM-DD) */
function tehranDateKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = parts.find((p) => p.type === 'year')?.value || '1970'
  const m = parts.find((p) => p.type === 'month')?.value || '01'
  const d = parts.find((p) => p.type === 'day')?.value || '01'
  return `${y}-${m}-${d}`
}

/** ساعت به وقت تهران (۰-۲۳) */
function getTehranHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(now)) % 24
}

// ————————— parse شناسه پلی‌لیست —————————

/**
 * استخراج شناسه پلی‌لیست از URL یا رشتهٔ خام.
 * حمایت از:
 *   • https://youtube.com/playlist?list=PL...
 *   • https://www.youtube.com/watch?v=...&list=PL...
 *   • https://youtu.be/...?list=PL...
 *   • PL... (خام)
 */
export function parsePlaylistId(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  // اگر فقط شناسه است (PL...)
  if (/^PL[A-Za-z0-9_-]{10,}$/.test(trimmed)) return trimmed
  // استخراج از URL
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`)
    const list = url.searchParams.get('list')
    if (list && /^PL[A-Za-z0-9_-]{10,}$/.test(list)) return list
  } catch {
    // نه URL معتبر، نه شناسه خام
  }
  return null
}

// ————————— اطلاع‌رسانی —————————

/** اطلاع‌رسانی تکلیف به یک شاگرد از طریق تلگرام */
async function notifyStudent(
  chatId: string,
  studentName: string,
  studentToken: string | null,
  episode: YtEpisode,
  taskId: string
): Promise<boolean> {
  const origin = (await getPublicBaseUrl()) || ''
  const link = origin && studentToken ? `${origin}/?s=${studentToken}` : ''

  const html = [
    `📺 <b>تکلیف روزانه — قسمت ${faDigits(episode.position + 1)}</b>`,
    '',
    `🎬 ${escapeTelegramHtml(episode.title)}`,
    `▶️ https://www.youtube.com/watch?v=${episode.videoId}`,
    '',
    'این قسمت را تماشا کن و بعد یک گزارش مختصر (۳-۴ جمله) درباره‌اش بنویس.',
    link ? `\n📋 از این لینک تکالیفت را ببین و گزارشت را تحویل بده:\n${link}` : '',
  ].filter(Boolean).join('\n')

  const r = await sendTelegramHtml(chatId, html, {})
  return r.ok
}

/** اطلاع موفقیت به استاد */
async function notifyTeacherSuccess(
  dayKey: string,
  episode: YtEpisode,
  studentsTargeted: number,
  studentsCreated: number,
  studentsNotified: number,
  withoutTelegram: number
): Promise<void> {
  const tg = await getTelegram()
  if (!tg?.teacherChatId) return
  const html = [
    '📺 <b>تکلیف روزانه یوتیوب ارسال شد</b>',
    '',
    `📅 روز: <code>${escapeTelegramHtml(dayKey)}</code>`,
    `🎬 قسمت ${faDigits(episode.position + 1)}: ${escapeTelegramHtml(episode.title)}`,
    `▶️ https://www.youtube.com/watch?v=${episode.videoId}`,
    '',
    `👥 شاگردان هدف: ${faDigits(studentsTargeted)}`,
    `✅ تکالیف ساخته‌شده: ${faDigits(studentsCreated)}`,
    `📨 اعلان تلگرام: ${faDigits(studentsNotified)}`,
    withoutTelegram > 0 ? `⚠️ بدون تلگرام: ${faDigits(withoutTelegram)} (تکلیف ساخته شد ولی اعلان نرفت)` : '',
  ].filter(Boolean).join('\n')
  await sendTelegramHtml(tg.teacherChatId, html, {}).catch(() => {})
}

/** اطلاع خطا به استاد */
async function notifyTeacherError(message: string): Promise<void> {
  const tg = await getTelegram()
  if (!tg?.teacherChatId) return
  const html = [
    '⚠️ <b>خطای تکلیف روزانه یوتیوب</b>',
    '',
    escapeTelegramHtml(message),
    '',
    '<i>سیستم تا فردا دوباره تلاش می‌کند. اگر مشکل ادامه داشت، از /ytd_status وضعیت را بررسی کن.</i>',
  ].join('\n')
  await sendTelegramHtml(tg.teacherChatId, html, {}).catch(() => {})
}

// ————————— ثبت لاگ روزانه —————————

interface DayLogInput {
  status: string
  videoPosition?: number
  videoId?: string
  videoTitle?: string
  studentsTargeted?: number
  studentsCreated?: number
  studentsNotified?: number
  error?: string | null
}

/** ثبت یا به‌روزرسانی لاگ روزانه (upsert با کلید dayKey+playlistId) */
async function logDay(dayKey: string, playlistId: string, input: DayLogInput): Promise<void> {
  await db.youtubeDailyLog.upsert({
    where: { dayKey_playlistId: { dayKey, playlistId } },
    update: {
      status: input.status,
      videoPosition: input.videoPosition ?? -1,
      videoId: input.videoId ?? '',
      videoTitle: input.videoTitle ?? '',
      studentsTargeted: input.studentsTargeted ?? 0,
      studentsCreated: input.studentsCreated ?? 0,
      studentsNotified: input.studentsNotified ?? 0,
      error: input.error ?? null,
    },
    create: {
      dayKey,
      playlistId,
      status: input.status,
      videoPosition: input.videoPosition ?? -1,
      videoId: input.videoId ?? '',
      videoTitle: input.videoTitle ?? '',
      studentsTargeted: input.studentsTargeted ?? 0,
      studentsCreated: input.studentsCreated ?? 0,
      studentsNotified: input.studentsNotified ?? 0,
      error: input.error ?? null,
    },
  })
}

// ————————— ارکستراتور اصلی —————————

/**
 * اجرای تکلیف روزانه یوتیوب — از scheduler.ts هر ۳۰ دقیقه صدا زده می‌شود.
 *
 * مراحل:
 *  ۱) بررسی enabled
 *  ۲) بررسی روز هفته (sendDays)
 *  ۳) بررسی ساعت ارسال (sendHour)
 *  ۴) ادعای اتمیک روزانه (claimSettingFlag)
 *  ۵) بررسی YoutubeDailyLog — اگر قبلاً sent شده، رد شو
 *  ۶) بررسی اتصال Google OAuth
 *  ۷) تازه‌سازی access token
 *  ۸) همگام‌سازی کش پلی‌لیست
 *  ۹) انتخاب قسمت بعدی
 *  ۱۰) برای هر شاگرد فعال: ایجاد Task (idempotent) + اعلان تلگرام
 *  ۱۱) ثبت لاگ روزانه
 *  ۱۲) گزارش به استاد
 *
 * هر مرحله در try/catch خودش — خطای یک مرحله جریان را متوقف نمی‌کند
 * (به‌جز خطاهای بحرانی مثل قطع OAuth که لاگ error ثبت می‌شود).
 */
export async function runDailyYtAssignment(): Promise<YtDailyRunResult> {
  const config = await getConfig()

  // ۱) بررسی enabled
  if (!config.enabled) {
    return { status: 'disabled' }
  }

  const now = new Date()

  // ۲) بررسی روز هفته
  const weekday = persianWeekdayIndex(now)
  if (!config.sendDays.includes(weekday)) {
    return { status: 'not-scheduled-day' }
  }

  // ۳) بررسی ساعت ارسال
  const tehranHour = getTehranHour(now)
  if (tehranHour !== config.sendHour) {
    return { status: 'not-send-hour' }
  }

  // ۴) کلید روز و ادعای اتمیک
  const dayKey = tehranDateKey(now)
  const playlistId = config.playlistId
  const claimed = await claimSettingFlag(SETTINGS_KEY_DAY_FLAG, dayKey)
  if (!claimed) {
    return { status: 'already-claimed', dayKey }
  }

  // ۵) بررسی YoutubeDailyLog
  const existingLog = await db.youtubeDailyLog.findUnique({
    where: { dayKey_playlistId: { dayKey, playlistId } },
  })
  if (existingLog && existingLog.status === 'sent') {
    return { status: 'already-sent', dayKey }
  }

  // ۶) بررسی اتصال Google
  const auth = await getGoogleAuth()
  if (!auth || auth.status !== 'active') {
    await logDay(dayKey, playlistId, {
      status: 'error',
      error: 'اتصال Google YouTube وصل نیست — از /ytd_connect شروع کن',
    })
    await notifyTeacherError('اتصال Google YouTube وصل نیست. از ربات /ytd_connect را بزن تا حساب مدیر را وصل کنی.')
    return { status: 'no-google-auth', dayKey }
  }

  // ۷) تازه‌سازی access token
  let accessToken: string
  try {
    accessToken = await getValidAccessToken()
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'خطای تازه‌سازی توکن'
    await logDay(dayKey, playlistId, { status: 'error', error: `تازه‌سازی توکن ناموفق: ${msg.slice(0, 150)}` })
    await notifyTeacherError(`تازه‌سازی توکن Google ناموفق بود: ${msg}`)
    return { status: 'token-refresh-failed', dayKey, detail: msg }
  }

  // ۸) همگام‌سازی کش پلی‌لیست
  try {
    await syncPlaylistCache(playlistId, accessToken)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'خطای دریافت پلی‌لیست'
    await logDay(dayKey, playlistId, { status: 'error', error: `دریافت پلی‌لیست ناموفق: ${msg.slice(0, 150)}` })
    await notifyTeacherError(`دریافت پلی‌لیست یوتیوب ناموفق بود: ${msg}`)
    return { status: 'playlist-sync-failed', dayKey, detail: msg }
  }

  // ۹) انتخاب قسمت بعدی
  const episode = await getNextEpisode(playlistId)
  if (!episode) {
    await logDay(dayKey, playlistId, {
      status: 'empty',
      error: 'پلی‌لیست تمام شد — قسمت بعدی وجود ندارد',
    })
    await notifyTeacherError('پلی‌لیست یوتیوب تمام شد — همهٔ قسمت‌ها ارسال شده‌اند یا حذف شده‌اند.')
    return { status: 'empty', dayKey }
  }

  // ۱۰) ایجاد تکلیف برای هر شاگرد فعال
  const parentTaskMarker = `ytDaily:${dayKey}`
  const students = await db.student.findMany({
    where: { archived: false, status: 'active' },
    select: { id: true, name: true, telegramChatId: true, token: true },
  })

  let created = 0
  let notified = 0
  let withoutTelegram = 0
  let failed = 0

  for (const student of students) {
    try {
      // idempotency لایه ۳: آیا تکلیف امروز برای این شاگرد قبلاً ساخته شده؟
      const existing = await db.task.findFirst({
        where: { studentId: student.id, parentTaskId: parentTaskMarker },
      })

      let taskId: string
      if (existing) {
        taskId = existing.id
        // اگر قبلاً ساخته شده ولی اعلان نرفته، دوباره اعلان کن
        if (student.telegramChatId && !existing.tgSentAt) {
          const ok = await notifyStudent(student.telegramChatId, student.name, student.token, episode, taskId)
          if (ok) {
            notified++
            await db.task.update({ where: { id: taskId }, data: { tgSentAt: new Date() } })
          } else {
            failed++
          }
        } else if (!student.telegramChatId) {
          withoutTelegram++
        }
        continue
      }

      // ایجاد Task با parentTaskId مشخص‌گر روزانه (idempotency)
      const task = await db.task.create({
        data: {
          studentId: student.id,
          title: `📺 قسمت ${faDigits(episode.position + 1)}: ${episode.title}`,
          dueDate: null,
          status: 'pending',
          sentAt: new Date(),
          sentVia: 'auto',
          parentTaskId: parentTaskMarker,
          items: {
            create: [
              { text: `تماشای ویدئو: https://www.youtube.com/watch?v=${episode.videoId}`, order: 0 },
              { text: 'گزارش مختصر در مورد قسمت (۳-۴ جمله)', order: 1 },
            ],
          },
        },
      })
      taskId = task.id
      created++

      // اعلان تلگرام
      if (student.telegramChatId) {
        const ok = await notifyStudent(student.telegramChatId, student.name, student.token, episode, taskId)
        if (ok) {
          notified++
          await db.task.update({ where: { id: taskId }, data: { tgSentAt: new Date() } })
        } else {
          failed++
        }
      } else {
        withoutTelegram++
      }
    } catch (e) {
      failed++
      console.error(`[yt-daily] task creation failed for student ${student.id}:`, e)
    }
  }

  // ۱۱) ثبت لاگ روزانه
  await logDay(dayKey, playlistId, {
    status: 'sent',
    videoPosition: episode.position,
    videoId: episode.videoId,
    videoTitle: episode.title,
    studentsTargeted: students.length,
    studentsCreated: created,
    studentsNotified: notified,
  })

  // ۱۲) گزارش به استاد
  await notifyTeacherSuccess(dayKey, episode, students.length, created, notified, withoutTelegram)

  // ۱۳) رویداد ربات برای پنل استاد
  await db.botEvent.create({
    data: {
      kind: 'info',
      title: `تکلیف روزانه یوتیوب ارسال شد — قسمت ${faDigits(episode.position + 1)}`,
      detail: `${faDigits(created)} تکلیف ساخته شد، ${faDigits(notified)} اعلان تلگرام، ${faDigits(withoutTelegram)} بدون تلگرام، ${faDigits(failed)} ناموفق`,
    },
  }).catch(() => {})

  return {
    status: 'sent',
    dayKey,
    detail: `created=${created}, notified=${notified}, withoutTelegram=${withoutTelegram}, failed=${failed}`,
  }
}
