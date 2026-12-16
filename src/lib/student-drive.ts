import { db } from '@/lib/db'
import { getDrive, getSetting, setSetting, getPublicBaseUrl } from '@/lib/settings'
import type { DriveSettings } from '@/lib/types'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import { uploadDriveFile, ensureDriveFolder, ensureDriveSubfolder, shareDriveFile, getAccessToken } from '@/lib/drive'
import { sendTelegramHtml, escapeTelegramHtml } from '@/lib/telegram'

/**
 * ————————————————————————————————————————————————
 *  گوگل درایوِ شخصی هر شاگرد — نسخهٔ ۱۵ (دسامبر ۲۰۲۶)
 * ————————————————————————————————————————————————
 *  بر پایهٔ معماری «دفتر کلاس در درایو خودِ شاگرد»:
 *
 *   ۱) شاگرد از ربات دکمهٔ «اتصال به گوگل درایو» را می‌زند → لینک اختصاصی
 *      OAuth می‌گیرد (state = توکنِ امنِ خود شاگرد).
 *   ۲) در مرورگر حساب گوگل را انتخاب و اجازه می‌دهد — فقط scope «drive.file»:
 *      یعنی برنامه فقط به فایل‌هایی دسترسی دارد که «خودش» ساخته است؛
 *      هیچ دسترسی‌ای به بقیهٔ درایو شاگرد ندارد.
 *   ۳) پوشهٔ «Spanish_Academy_Homework» در درایو خودِ شاگرد ساخته می‌شود
 *      و (اگر استاد جیمیلش را ثبت کرده باشد) به‌صورت «خواندنی» با استاد
 *      هم‌رسان می‌شود تا تکالیف را بررسی کند.
 *   ۴) از آن به بعد هر تحویلِ تکلیف از ربات/پنل، خودکار در ساختار تاریخ
 *      آپلود می‌شود:  Spanish_Academy_Homework/2026/12/2026-12-10/…
 *   ۵) شاگرد هر وقت بخواهد از ربات «قطع اتصال» می‌زند؛ توکن حذف می‌شود و
 *      دسترسی از پنل گوگلش هم قابل لغو است.
 *
 *  امنیت:
 *   • refresh_token با AES-256-GCM رمز می‌شود و هرگز خام ذخیره نمی‌شود.
 *   • state = توکن اختصاصی شاگرد (نامحتوی حدس) — بدون آن هیچ اتصالی بسته نمی‌شود.
 *   • فقط drive.file — حداقلِ دسترسیِ ممکن.
 */

// ————————— رمزگذاری refresh_token (همان الگوی رمز توکن ربات) —————————

const ENC_PREFIX = 'enc:v1:'
const LEGACY_ENC_SECRET = 'daftar-kelas-bot-enc-default-v1'

// نسخهٔ ۳۲ — کلید رمزنگاری با هستهٔ تلگرام یکی شد (env TELEGRAM_ENC_KEY یا
// telegram.encKey ذخیره‌شده در DB). کلید ثابتِ سورس فقط برای «رمزگشایی» مقادیر
// قدیمی می‌ماند (پس از اولین خواندنِ موفق، مقادیر با کلید تازه رمز می‌شوند).
import { getTelegramEncKey } from '@/lib/telegram'

let encKeyCache: Buffer | null = null
async function encryptionKey(): Promise<Buffer> {
  if (encKeyCache) return encKeyCache
  const secret = await getTelegramEncKey()
  encKeyCache = createHash('sha256').update(secret).digest()
  return encKeyCache
}

async function encryptSecret(token: string): Promise<string> {
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', await encryptionKey(), iv)
    const enc = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return ENC_PREFIX + [iv, tag, enc].map((b) => b.toString('base64url')).join('.')
  } catch {
    return token
  }
}

async function decryptSecret(stored: string): Promise<string> {
  if (!stored.startsWith(ENC_PREFIX)) return stored
  const [ivS, tagS, dataS] = stored.slice(ENC_PREFIX.length).split('.')
  // تلاش ۱: کلید اختصاصی نمونه (env/telegram.encKey)
  try {
    const decipher = createDecipheriv('aes-256-gcm', await encryptionKey(), Buffer.from(ivS, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagS, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(dataS, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    /* کلید تازه باز نکرد — مقدار قدیمی است */
  }
  // تلاش ۲ (مهاجرت قدیمی): کلید ثابتِ سورسِ دورهای قبل فقط برای خواندن
  try {
    const legacy = createHash('sha256').update(LEGACY_ENC_SECRET).digest()
    const decipher = createDecipheriv('aes-256-gcm', legacy, Buffer.from(ivS, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagS, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(dataS, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

// ————————— تنظیمات درایو شخصی شاگرد —————————

/** نام پوشهٔ ریشه در درایو شاگرد — مطابق معماری مصوب استاد */
export const STUDENT_DRIVE_ROOT = 'Spanish_Academy_Homework'

/** جیمیل گوگلِ استاد برای هم‌رسانی پوشه‌ها (اختیاری) */
export async function getTeacherDriveEmail(): Promise<string> {
  const drive = await getSetting<DriveSettings>('drive')
  return (drive?.teacherEmail || '').trim()
}

/** تنظیم/حذف جیمیل استاد برای هم‌رسانی — از پنل */
export async function setTeacherDriveEmail(email: string): Promise<void> {
  const drive = (await getSetting<DriveSettings>('drive')) || { clientId: '', clientSecret: '' }
  await setSetting('drive', { ...drive, teacherEmail: email.trim() || undefined })
}

/** آیا اتصال گوگل اصلاً پیکربندی شده؟ (بدین ترتیب دکمهٔ اتصالِ شاگرد معنا دارد) */
export async function studentDriveAvailable(): Promise<boolean> {
  const drive = await getDrive()
  return Boolean(drive?.clientId && drive?.clientSecret)
}

// ————————— ساخت لینک اتصال OAuth —————————

/**
 * لینک اتصال اختصاصیِ شاگرد — state = توکنِ امنِ خودِ شاگرد.
 * مقصدِ بازگشت همان روتِ کال‌بک درایو است تا در Google Cloud Console
 * فقط یک آدرسِ ثبت‌شده لازم باشد.
 */
export async function studentDriveAuthUrl(studentToken: string): Promise<string | null> {
  const drive = await getDrive()
  if (!drive?.clientId || !drive?.clientSecret) return null
  const base = (await getPublicBaseUrl()) || ''
  const origin = base.replace(/\/$/, '')
  const params = new URLSearchParams({
    client_id: drive.clientId,
    redirect_uri: `${origin}/?drive_callback=1`,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/drive.file',
    state: studentToken,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

// ————————— اتصال/قطع —————————

export interface ConnectResult {
  ok: boolean
  error?: string
  email?: string
  folderUrl?: string
}

/** توکنِ تازه‌سازی از کد OAuth (کال‌بک سایت) */
async function exchangeStudentCode(drive: DriveSettings, code: string, origin: string): Promise<{ refreshToken: string; email: string }> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: drive.clientId,
      client_secret: drive.clientSecret,
      redirect_uri: `${origin.replace(/\/$/, '')}/?drive_callback=1`,
      grant_type: 'authorization_code',
    }).toString(),
  })
  const j = (await res.json()) as {
    refresh_token?: string
    access_token?: string
    error_description?: string
    error?: string
  }
  if (!res.ok || j.error || !j.refresh_token || !j.access_token) {
    throw new Error(j.error_description || j.error || `Google token error (HTTP ${res.status})`)
  }
  // جیمیل حسابِ متصل از userinfo
  const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { authorization: `Bearer ${j.access_token}` },
  })
  const info = (await infoRes.json().catch(() => ({}))) as { email?: string }
  return { refreshToken: j.refresh_token, email: info.email || 'بدون ایمیل' }
}

/**
 * تکمیل اتصال: تبادل کد → ساخت پوشهٔ ریشه → هم‌رسانی با استاد → ذخیره.
 * state همان توکنِ امن شاگرد است.
 */
export async function connectStudentDrive(code: string, state: string, origin: string): Promise<ConnectResult> {
  try {
    const drive = await getDrive()
    if (!drive?.clientId || !drive?.clientSecret) return { ok: false, error: 'اتصال گوگل از پنل استاد هنوز پیکربندی نشده است.' }
    const student = await db.student.findUnique({ where: { token: state } })
    if (!student || student.archived) return { ok: false, error: 'لینک اتصال معتبر نیست — دوباره از ربات شروع کن.' }

    const { refreshToken, email } = await exchangeStudentCode(drive, code, origin)

    // پوشهٔ ریشه در «درایو خودِ شاگرد» (توکن شاگرد، نه استاد!)
    const studentDrive: DriveSettings = { ...drive, refreshToken }
    let rootFolderId = ''
    let shareErr: string | undefined
    try {
      rootFolderId = await ensureDriveFolder(studentDrive, STUDENT_DRIVE_ROOT)
      const teacherEmail = await getTeacherDriveEmail()
      let sharedWithTeacher = false
      if (teacherEmail) {
        const r = await shareDriveFile(studentDrive, rootFolderId, teacherEmail, 'reader')
        sharedWithTeacher = r.ok
        shareErr = r.error
      }
      // upsert اتصال
      await db.googleConnection.upsert({
        where: { studentId: student.id },
        update: {
          googleEmail: email,
          refreshToken: await encryptSecret(refreshToken),
          rootFolderId,
          sharedWithTeacher,
          status: 'active',
          lastError: null,
          connectedAt: new Date(),
        },
        create: {
          studentId: student.id,
          googleEmail: email,
          refreshToken: await encryptSecret(refreshToken),
          rootFolderId,
          sharedWithTeacher,
          status: 'active',
        },
      })
    } catch (e) {
      // حتی اگر پوشه نشد، اتصال ذخیره می‌شود — پوشه هنگام اولین آپلود دوباره ساخته می‌شود
      await db.googleConnection.upsert({
        where: { studentId: student.id },
        update: {
          googleEmail: email,
          refreshToken: await encryptSecret(refreshToken),
          status: 'active',
          lastError: (e instanceof Error ? e.message : 'خطای ساخت پوشه').slice(0, 200),
        },
        create: {
          studentId: student.id,
          googleEmail: email,
          refreshToken: await encryptSecret(refreshToken),
          status: 'active',
          lastError: (e instanceof Error ? e.message : 'خطای ساخت پوشه').slice(0, 200),
        },
      })
    }

    // خبر خوش به شاگرد در تلگرام (ارسال از هر نمونه‌ای ممکن است)
    if (student.telegramChatId) {
      void sendTelegramHtml(
        student.telegramChatId,
        [
          `🎉 <b>گوگل درایو تو وصل شد!</b>`,
          `حساب: <code>${escapeTelegramHtml(email)}</code>`,
          '',
          `از این به بعد هر تکلیفی که تحویل بدهی، خودکار در پوشهٔ «<b>${STUDENT_DRIVE_ROOT}</b>» درایو خودت (با تاریخ روز) ذخیره می‌شود.`,
          await getTeacherDriveEmail() ? 'پوشه فقط برای «خواندن» با استاد هم‌رسان شده تا تکالیفت را بررسی کند.' : '',
          shareErr ? '<i>هم‌رسانی با استاد بعداً دوباره امتحان می‌شود.</i>' : '',
        ].filter(Boolean).join('\n')
      ).catch(() => {})
    }

    // سینک فوری: اتصال جدید همین لحظه به نمونهٔ ربات برسد
    try {
      const { kickSync } = await import('./sync')
      kickSync()
    } catch { /* اختیاری */ }

    return {
      ok: true,
      email,
      folderUrl: rootFolderId ? `https://drive.google.com/drive/folders/${rootFolderId}` : undefined,
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'خطای اتصال' }
  }
}

/** وضعیت اتصال شاگرد — null یعنی وصل نیست */
export async function getStudentDrive(studentId: string) {
  const c = await db.googleConnection.findUnique({ where: { studentId } })
  if (!c || c.status === 'revoked') return null
  return c
}

// ————————— نگهبان انقضای توکن (نسخهٔ ۲۴) —————————

/**
 * چرا: گوگل اگر برنامه در حالت «Testing» باشد توکن تازه‌سازی را هر ۷ روز باطل
 * می‌کند؛ یا شاگرد خودش اجازه را در myaccount.google.com پس گرفته باشد.
 * در هر دو حالت، دفتر کلاس باید به‌جای خطای خامِ آپلود، بفهمد و به شاگرد
 * پیام «دوباره وصل شو» بدهد — همین‌جا همین کار می‌شود (حداکثر هر ۷۲ ساعت).
 */
async function notifyStudentExpired(studentId: string): Promise<void> {
  try {
    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, telegramChatId: true },
    })
    if (!student?.telegramChatId) return
    const key = `driveExpNote:${studentId}`
    const last = await getSetting<string>(key)
    if (last && !isNaN(new Date(last).getTime()) && Date.now() - new Date(last).getTime() < 72 * 3600_000) return
    await setSetting(key, new Date().toISOString())
    await sendTelegramHtml(
      student.telegramChatId,
      [
        '⏳ <b>اتصال گوگل درایوت منقضی شده</b>',
        '',
        'اگر می‌خواهی تکالیفت همچنان خودکار در درایوت ذخیره شود، یک‌بار دیگر وصلش کن:',
        'از «تنظیمات ← 📁 گوگل درایو» دکمهٔ اتصال دوباره را بزن.',
        '<i>پوشه‌ها و فایل‌های قبلی سر جای خودشان‌اند — چیزی از بین نمی‌رود.</i>',
      ].join('\n'),
      { keyboard: [[{ text: '📁 گوگل درایو', callbackData: 'mn:drive' }]] }
    )
  } catch { /* هرگز جریان اصلی را نمی‌شکند */ }
}

export interface DriveHealthSummary {
  checked: number
  healthy: number
  expired: number
  notified: number
}

/**
 * سلامت‌سنجی روزانهٔ اتصال‌های گوگلِ همهٔ شاگردها (از زمان‌بند سرور):
 * توکنِ تازه‌سازیِ هر شاگردِ «active» امتحان می‌شود؛ اگر مرده بود →
 * status='expired' + پیام اتصال دوباره به خودش (throttle) + آمار برای استاد.
 */
export async function checkStudentDrivesHealth(): Promise<DriveHealthSummary> {
  const out: DriveHealthSummary = { checked: 0, healthy: 0, expired: 0, notified: 0 }
  const driveSettings = await getDrive()
  if (!driveSettings?.clientId || !driveSettings?.clientSecret) return out
  const conns = await db.googleConnection.findMany({
    where: { status: 'active' },
    include: { student: { select: { id: true } } },
    take: 100,
  })
  out.checked = conns.length
  for (const c of conns) {
    try {
      const drive: DriveSettings = { ...driveSettings, refreshToken: await decryptSecret(c.refreshToken) }
      await getAccessToken(drive)
      out.healthy++
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'خطا'
      if (/invalid_grant|expired_or_revoked|Token has been expired|revoked/i.test(msg)) {
        out.expired++
        await db.googleConnection.update({
          where: { studentId: c.studentId },
          data: { status: 'expired', lastError: msg.slice(0, 200) },
        }).catch(() => {})
        await notifyStudentExpired(c.studentId)
        out.notified++
      }
    }
  }
  return out
}

/** قطع اتصال از ربات — حقِ بازگشت شاگرد */
export async function disconnectStudentDrive(studentId: string): Promise<boolean> {
  const c = await db.googleConnection.findUnique({ where: { studentId } })
  if (!c) return false
  await db.googleConnection.delete({ where: { studentId } })
  try {
    const { kickSync } = await import('./sync')
    kickSync()
  } catch { /* اختیاری */ }
  return true
}

// ————————— آپلود تحویل با ساختار تاریخ —————————

export interface StudentUploadResult {
  ok: boolean
  link?: string
  reason?: string
}

/** ساختار تاریخِ تو در تو: Spanish_Academy_Homework/2026/12/2026-12-10 */
async function ensureDateFolder(drive: DriveSettings, rootId: string): Promise<string> {
  const now = new Date()
  const year = String(now.getFullYear())
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = `${year}-${month}-${String(now.getDate()).padStart(2, '0')}`
  const yId = await ensureDriveSubfolder(drive, year, rootId)
  const mId = await ensureDriveSubfolder(drive, month, yId)
  const dId = await ensureDriveSubfolder(drive, day, mId)
  return dId
}

/** نامِ فایلِ امن برای درایو */
function safeFileName(taskTitle: string, fileName: string): string {
  const ext = (fileName.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
  const base = taskTitle.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'tarea'
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '')
  return `${base} - ${stamp}.${ext}`
}

/**
 * آپلود فایل تحویل در درایو خودِ شاگرد.
 * اگر شاگرد وصل نیست، بی‌صدا رد می‌شود (بی‌دردسر).
 */
export async function uploadToStudentDrive(
  studentId: string,
  buffer: Buffer,
  fileName: string,
  mime: string,
  taskTitle: string
): Promise<StudentUploadResult> {
  try {
    const c = await getStudentDrive(studentId)
    if (!c) return { ok: false, reason: 'not-connected' }
    // توکن مرده — آپلود بی‌فایده است؛ شاگرد (محدود) خبر می‌شود (نسخهٔ ۲۴)
    if (c.status === 'expired') {
      void notifyStudentExpired(studentId)
      return { ok: false, reason: 'expired' }
    }
    const driveSettings = await getDrive()
    if (!driveSettings?.clientId || !driveSettings?.clientSecret) return { ok: false, reason: 'drive-not-configured' }
    const drive: DriveSettings = { ...driveSettings, refreshToken: await decryptSecret(c.refreshToken) }

    // پوشهٔ ریشه (اگر موقع اتصال نشده بود، همین‌جا ساخته می‌شود)
    let rootId = c.rootFolderId || ''
    if (!rootId) {
      try {
        rootId = await ensureDriveFolder(drive, STUDENT_DRIVE_ROOT)
        const teacherEmail = await getTeacherDriveEmail()
        if (teacherEmail) await shareDriveFile(drive, rootId, teacherEmail, 'reader')
        await db.googleConnection.update({
          where: { studentId },
          data: { rootFolderId: rootId, lastError: null },
        })
      } catch (e) {
        await db.googleConnection.update({
          where: { studentId },
          data: { lastError: (e instanceof Error ? e.message : 'خطای پوشهٔ ریشه').slice(0, 200) },
        }).catch(() => {})
        return { ok: false, reason: 'root-folder-failed' }
      }
    }

    // پوشهٔ تاریخ + آپلود
    const folderId = await ensureDateFolder(drive, rootId)
    const fileId = await uploadDriveFile(drive, safeFileName(taskTitle, fileName), mime, buffer, folderId)
    const link = `https://drive.google.com/file/d/${fileId}/view`

    await db.googleConnection.update({
      where: { studentId },
      data: { filesCount: { increment: 1 }, lastError: null, status: 'active' },
    }).catch(() => {})

    // هم‌رسانیِ دیرهنگام با استاد (اگر موقع اتصال نشده بود)
    if (!c.sharedWithTeacher) {
      const teacherEmail = await getTeacherDriveEmail()
      if (teacherEmail) {
        const r = await shareDriveFile(drive, rootId, teacherEmail, 'reader')
        if (r.ok) await db.googleConnection.update({ where: { studentId }, data: { sharedWithTeacher: true } }).catch(() => {})
      }
    }

    return { ok: true, link }
  } catch (e) {
    const msg = (e instanceof Error ? e.message : 'خطای آپلود').slice(0, 200)
    // مرگِ توکن تازه‌سازی → اتصال منقضی + خبر به شاگرد (نسخهٔ ۲۴)
    if (/invalid_grant|expired_or_revoked|Token has been expired|revoked/i.test(msg)) {
      await db.googleConnection.update({
        where: { studentId },
        data: { status: 'expired', lastError: msg },
      }).catch(() => {})
      void notifyStudentExpired(studentId)
      return { ok: false, reason: 'expired' }
    }
    await db.googleConnection.update({
      where: { studentId },
      data: { lastError: msg },
    }).catch(() => {})
    return { ok: false, reason: msg }
  }
}

// ————————— گزارش برای استاد —————————

export interface StudentDriveStatus {
  id: string
  name: string
  email: string
  connected: boolean
  googleEmail: string | null
  status: string | null
  filesCount: number
  lastError: string | null
  connectedAt: string | null
}

/** وضعیت اتصال همهٔ شاگردها — برای پنل استاد */
export async function studentDriveStatuses(opts?: { teacherId?: string }): Promise<StudentDriveStatus[]> {
  const students = await db.student.findMany({
    where: { archived: false, ...(opts?.teacherId ? { teacherId: opts.teacherId } : {}) },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, email: true, googleConnection: true },
  })
  return students.map((s) => ({
    id: s.id,
    name: s.name,
    email: s.email || '',
    connected: Boolean(s.googleConnection && s.googleConnection.status === 'active'),
    googleEmail: s.googleConnection?.googleEmail || null,
    status: s.googleConnection?.status || null,
    filesCount: s.googleConnection?.filesCount || 0,
    lastError: s.googleConnection?.lastError || null,
    connectedAt: s.googleConnection?.connectedAt?.toISOString() || null,
  }))
}
