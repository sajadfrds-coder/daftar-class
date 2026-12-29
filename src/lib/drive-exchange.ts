import { db } from '@/lib/db'
import { getDrive } from '@/lib/settings'
import { saveFile } from '@/lib/storage'
import {
  ensureDriveFolder,
  ensureDriveSubfolder,
  uploadDriveFile,
  shareDriveFile,
  withDriveRetry,
} from '@/lib/drive'
import { getJalaliParts } from '@/lib/jalali'
import { tehranParts } from '@/lib/tz'
import {
  sendTelegramHtml,
  sendStoredTelegramFile,
  escapeTelegramHtml,
} from '@/lib/telegram'
import { getStudentDrive, STUDENT_DRIVE_ROOT, getTeacherDriveEmail } from '@/lib/student-drive'
import { encryptAppSecret, decryptAppSecret } from '@/lib/app-crypto'
import type { DriveSettings } from '@/lib/types'

/**
 * ————————————————————————————————————————————————
 *  دور ۷۸ (دی ۱۴۰۵) — دفتر کل مبادلهٔ اسناد — drive-exchange.ts
 * ————————————————————————————————————————————————
 *  جادهٔ دوطرفهٔ «ارسال و دریافت تکالیف و سند به درایو»:
 *
 *   ارسال (outbound — استاد→شاگرد):
 *    ۱) فایل از پنل (api/drive-exchange/send) می‌آید
 *    ۲) در درایوی استاد با ساختار شمسی می‌نشیند:
 *       تکالیف اسپانیایی/اسناد ارسالی/<شاگرد>/<ماه>/<روز>/
 *    ۳) آینهٔ کامل در درایوی «خودِ شاگرد» ساخته می‌شود:
 *       Spanish_Academy_Homework/Recibidos_del_profesor/<سال>/<ماه>/<تاریخ>/
 *       (شاگردِ وصل‌شده از نسخهٔ ۱۵ — همان OAuth، فقط drive.file)
 *    ۴) خودِ فایل + کارت توضیح در تلگرام شاگرد می‌رود
 *    ۵) یک ردیف DriveExchange همهٔ لینک‌ها را نگه می‌دارد
 *
 *   دریافت (inbound — شاگرد→استاد):
 *    قلابِ finalizeSubmission در submission-multi.ts برای هر فایلِ تحویلی
 *    یک ردیف ثبت می‌کند (kind=homework) تا تب «درایو» پنل، دریافت‌ها را
 *    کنار ارسال‌ها با هر دو لینک نشان دهد.
 *
 *  دور ۸۲ — نیمهٔ گمشده پر شد: بارگذاریِ مستقیم از پنلِ وبِ شاگرد:
 *   • recordWebUpload — سند از مرورگرِ شاگرد → درایوی استاد
 *     (تکالیف اسپانیایی/دریافتی از وب/…) + دفتر کل (source='web')
 *     + خبر در جریان گفتگو (ChatMessage kind=document) — fail-soft
 *   • listExches/archiveExchanges — جستجو + آرشیو نرم دفتر کل
 *
 *  اصول (هم‌قاموس بقیهٔ ماژول‌ها):
 *   • fail-soft: شکستِ درایو/تلگرام هرگز ثبتِ دفتر کل را نمی‌شکند
 *   • کشِ شناسهٔ پوشه‌ها (الگوی دور ۷۳) — زنجیرهٔ پوشه فقط بارِ اول زده می‌شود
 *   • مرزِ تاریخ از دیوارِ تهران (دورهای ۶۹-۷۳) — نه اجزای محلیِ پروسه
 *   • سینک دو-جهته: جدول در مسیر payload است (الگوی tickets)؛ دریافتی‌های
 *     نمونهٔ ربات خودشان به پنل می‌رسند
 */

// ————————— ثابت‌های ساختار پوشه —————————

/** زیرپوشهٔ ارسال‌های استاد در درختِ تکالیف (کنار «تکالیف دانش‌آموزان») */
export const TEACHER_SENT_SUBFOLDER = 'اسناد ارسالی'

/** زیرپوشهٔ دریافتی‌های شاگرد در درایو خودش (کنار پوشه‌های تاریخ تحویل) */
export const STUDENT_INBOX_SUBFOLDER = 'Recibidos_del_profesor'

/** دور ۸۲ — زیرپوشهٔ بارگذاری‌های وبِ شاگرد در درایوی استاد (کنار ارسالی‌ها) */
export const TEACHER_WEB_RECEIVED_SUBFOLDER = 'دریافتی از وب'

/** دور ۸۲ — سقفِ بارگذاری وبِ هر شاگرد در پنجرهٔ یک‌ساعته (ضد اسپم) */
export const WEB_UPLOAD_HOURLY_LIMIT = 20

export type ExchangeDirection = 'outbound' | 'inbound'
export type ExchangeKind = 'document' | 'homework' | 'feedback' | 'audio' | 'image'

// ————————— کشِ شناسهٔ پوشه‌ها (دور ۷۳) —————————
// کلید: <دامنه>:<والد>:<نام> — TTL ده‌دقیقه؛ زنجیرهٔ ریشه/سال/ماه/روز فقط
// برای اولین ارسالِ هر پنجره به Drive API می‌رود.
const folderCache = new Map<string, { id: string; at: number }>()
const FOLDER_CACHE_TTL = 10 * 60_000

async function cachedEnsureSubfolder(
  drive: DriveSettings,
  folderName: string,
  parentId: string,
  cacheKey: string
): Promise<string> {
  const key = `${cacheKey}:${parentId}:${folderName}`
  const hit = folderCache.get(key)
  if (hit && Date.now() - hit.at < FOLDER_CACHE_TTL) return hit.id
  const id = await withDriveRetry(() => ensureDriveSubfolder(drive, folderName, parentId))
  folderCache.set(key, { id, at: Date.now() })
  return id
}

// ————————— توابع خالص (قابل تست) —————————

/** نوع مبادله از روی MIME — audio → audio، image → image، بقیه → document */
export function exchangeKindFor(mimeType: string): ExchangeKind {
  const m = (mimeType || '').toLowerCase()
  if (m.startsWith('audio/')) return 'audio'
  if (m.startsWith('image/')) return 'image'
  return 'document'
}

/** نام امن فایل برای درایو — هم‌قاموسِ uploadDriveFile (سقف ۱۵۰) + خنثی‌سازی کنترل‌کاراکترها */
export function sanitizeExchangeFileName(fileName: string): string {
  return (
    fileName
      .replace(/[\\/:*?<>|\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 150) || 'documento'
  )
}

/** کارتِ کپشنِ فایل ارسالی — HTML (parse_mode تلگرام) + escape کاملِ ورودی کاربر */
export function buildOutboundCaption(
  studentName: string,
  fileName: string,
  caption: string | null | undefined,
  driveFolderLink: string | null | undefined
): string {
  const lines = [
    `📄 <b>سند جدید از استاد</b> — ${escapeTelegramHtml(fileName)}`,
    `👤 برای: ${escapeTelegramHtml(studentName)}`,
  ]
  if (caption && caption.trim()) {
    lines.push('', escapeTelegramHtml(caption.trim().slice(0, 400)))
  }
  if (driveFolderLink) {
    lines.push('', '☁️ <i>کپی‌اش در گوگل درایو خودت هم ذخیره شد (Recibidos_del_profesor).</i>')
  }
  return lines.join('\n').slice(0, 950)
}

/** پیامِ خبرِ آینهٔ درایو شاگرد — وقتی فایل اصلی به هر دلیلی به تلگرام نرسید */
export function buildMirrorOnlyHtml(
  studentName: string,
  fileName: string,
  driveLink: string | null | undefined
): string {
  return [
    '📄 <b>سند جدید برای تو در گوگل درایو آمد</b>',
    `👤 ${escapeTelegramHtml(studentName)} — ${escapeTelegramHtml(fileName)}`,
    driveLink ? `\n${escapeTelegramHtml(driveLink)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

// ————————— پوشهٔ ارسال در درایوی استاد (ساختار شمسی) —————————

/**
 * تکالیف اسپانیایی/اسناد ارسالی/<شاگرد>/<ماه شمسی>/<روز>/
 * ماه/روز از تقویم شمسیِ همان لحظه (تهران) می‌آید — هم‌قاموسِ getOrCreateHomeworkFolder.
 */
export async function ensureTeacherSentFolder(
  drive: DriveSettings,
  studentName: string,
  now: Date = new Date()
): Promise<string | undefined> {
  try {
    const jalali = getJalaliParts(now)
    const rootId = await ensureDriveFolder(drive, 'تکالیف اسپانیایی')
    const sentId = await cachedEnsureSubfolder(drive, TEACHER_SENT_SUBFOLDER, rootId, 't:sent')
    const safeName = studentName.replace(/[\\'",]/g, ' ').trim().slice(0, 60) || 'شاگرد'
    const studentId = await cachedEnsureSubfolder(drive, safeName, sentId, 't:sent')
    const JALALI_MONTHS = [
      'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
      'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
    ]
    const monthName = JALALI_MONTHS[jalali.jm - 1] || `ماه ${jalali.jm}`
    const monthId = await cachedEnsureSubfolder(drive, monthName, studentId, 't:sent')
    return await cachedEnsureSubfolder(drive, String(jalali.jd).padStart(2, '0'), monthId, 't:sent')
  } catch (e) {
    console.error('[drive-exchange] ساخت پوشهٔ ارسال در درایو استاد ناموفق:', e instanceof Error ? e.message : e)
    return undefined
  }
}

/**
 * دور ۸۲ — پوشهٔ بارگذاری‌های وبِ شاگرد در درایوی استاد (آینهٔ ساختار ارسالی‌ها):
 * تکالیف اسپانیایی/دریافتی از وب/<شاگرد>/<ماه شمسی>/<روز>/
 * خواهرِ ensureTeacherSentFolder — همان کش، همان مرزِ تاریخ تهران.
 */
export async function ensureTeacherReceivedFolder(
  drive: DriveSettings,
  studentName: string,
  now: Date = new Date()
): Promise<string | undefined> {
  try {
    const jalali = getJalaliParts(now)
    const rootId = await ensureDriveFolder(drive, 'تکالیف اسپانیایی')
    const recvId = await cachedEnsureSubfolder(drive, TEACHER_WEB_RECEIVED_SUBFOLDER, rootId, 't:recv')
    const safeName = studentName.replace(/[\\'",]/g, ' ').trim().slice(0, 60) || 'شاگرد'
    const studentId = await cachedEnsureSubfolder(drive, safeName, recvId, 't:recv')
    const JALALI_MONTHS = [
      'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
      'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
    ]
    const monthName = JALALI_MONTHS[jalali.jm - 1] || `ماه ${jalali.jm}`
    const monthId = await cachedEnsureSubfolder(drive, monthName, studentId, 't:recv')
    return await cachedEnsureSubfolder(drive, String(jalali.jd).padStart(2, '0'), monthId, 't:recv')
  } catch (e) {
    console.error('[drive-exchange] ساخت پوشهٔ دریافتیِ وب ناموفق:', e instanceof Error ? e.message : e)
    return undefined
  }
}

// ————————— آینهٔ درایوی خودِ شاگرد —————————

export interface StudentInboxUploadResult {
  ok: boolean
  link?: string
  folderLink?: string
  reason?: string
}

/**
 * آپلود سند در درایوی خودِ شاگرد زیر Recibidos_del_profesor/<سال>/<ماه>/<تاریخ>/.
 * خواهرِ uploadToStudentDrive از student-drive.ts با دو تفاوت:
 *  • ریشهٔ زنجیره زیرپوشهٔ «Recibidos_del_profesor» است (نه پوشهٔ تاریخ تحویل)
 *  • best-effort مطلق — شکست هیچ‌وقت جریان ارسال را نمی‌شکند
 * توکنِ مرده خودش خبرِ «دوباره وصل شو» می‌فرستد (نسخهٔ ۲۴ student-drive).
 */
export async function uploadToStudentDriveInbox(
  studentId: string,
  buffer: Buffer,
  fileName: string,
  mime: string
): Promise<StudentInboxUploadResult> {
  try {
    const conn = await getStudentDrive(studentId)
    if (!conn) return { ok: false, reason: 'not-connected' }
    if (conn.status === 'expired') return { ok: false, reason: 'expired' }
    const driveSettings = await getDrive()
    if (!driveSettings?.clientId || !driveSettings?.clientSecret) {
      return { ok: false, reason: 'drive-not-configured' }
    }
    // مقدار legacy با اولین مصرف بازرمز می‌شود (مرحلهٔ ۱۳ ممیزی)
    const dec = await decryptAppSecret(conn.refreshToken)
    if (dec.legacy && dec.value) {
      await db.googleConnection.update({
        where: { id: conn.id },
        data: { refreshToken: await encryptAppSecret(dec.value) },
      }).catch(() => {})
    }
    const drive: DriveSettings = { ...driveSettings, refreshToken: dec.value }

    // پوشهٔ ریشهٔ درایو شاگرد (اگر موقع اتصال نشده بود، همین‌جا ساخته می‌شود)
    let rootId = conn.rootFolderId || ''
    if (!rootId) {
      rootId = await ensureDriveFolder(drive, STUDENT_DRIVE_ROOT)
      const teacherEmail = await getTeacherDriveEmail()
      if (teacherEmail) await shareDriveFile(drive, rootId, teacherEmail, 'reader')
      await db.googleConnection.update({
        where: { studentId },
        data: { rootFolderId: rootId, lastError: null },
      }).catch(() => {})
    }

    // زنجیرهٔ تاریخ از دیوارِ تهران (دور ۷۳) — نه اجزای محلیِ پروسه
    const np = tehranParts(new Date())
    const year = String(np.y)
    const month = String(np.m).padStart(2, '0')
    const day = `${year}-${month}-${String(np.d).padStart(2, '0')}`
    const inboxId = await cachedEnsureSubfolder(drive, STUDENT_INBOX_SUBFOLDER, rootId, `s:${studentId}`)
    const yId = await cachedEnsureSubfolder(drive, year, inboxId, `s:${studentId}`)
    const mId = await cachedEnsureSubfolder(drive, month, yId, `s:${studentId}`)
    const dId = await cachedEnsureSubfolder(drive, day, mId, `s:${studentId}`)

    const fileId = await withDriveRetry(() =>
      uploadDriveFile(drive, sanitizeExchangeFileName(fileName), mime, buffer, dId)
    )
    await db.googleConnection.update({
      where: { studentId },
      data: { filesCount: { increment: 1 }, lastError: null, status: 'active' },
    }).catch(() => {})

    // هم‌رسانیِ دیرهنگام با استاد (اگر موقع اتصال نشده بود)
    if (!conn.sharedWithTeacher) {
      const teacherEmail = await getTeacherDriveEmail()
      if (teacherEmail) {
        const r = await shareDriveFile(drive, rootId, teacherEmail, 'reader')
        if (r.ok) await db.googleConnection.update({ where: { studentId }, data: { sharedWithTeacher: true } }).catch(() => {})
      }
    }

    return {
      ok: true,
      link: `https://drive.google.com/file/d/${fileId}/view`,
      folderLink: `https://drive.google.com/drive/folders/${dId}`,
    }
  } catch (e) {
    const msg = (e instanceof Error ? e.message : 'خطای آپلود').slice(0, 200)
    // مرگِ توکن تازه‌سازی → اتصال منقضی (خبرِ «دوباره وصل شو» را notifyStudentExpired می‌فرستد)
    if (/invalid_grant|expired_or_revoked|Token has been expired|revoked/i.test(msg)) {
      await db.googleConnection.update({
        where: { studentId },
        data: { status: 'expired', lastError: msg },
      }).catch(() => {})
    } else {
      await db.googleConnection.update({
        where: { studentId },
        data: { lastError: msg },
      }).catch(() => {})
    }
    return { ok: false, reason: msg }
  }
}

// ————————— ارسال سند (خطِ لولهٔ کامل) —————————

export interface SendDocumentInput {
  studentId: string
  /** تکلیفِ مرتبط (اختیاری) — سند آزاد هم معتبر است */
  taskId?: string | null
  buffer: Buffer
  fileName: string
  mimeType: string
  /** توضیح استاد — روی کارت تلگرام هم می‌رود */
  caption?: string | null
  /** panel | api — «telegram» برای ورودی‌های ربات است */
  source?: string
}

export interface SendDocumentResult {
  ok: boolean
  error?: string
  exchange?: {
    id: string
    fileName: string
    teacherDriveLink: string | null
    studentDriveLink: string | null
    studentFolderLink: string | null
    telegramDelivered: boolean
  }
}

/**
 * خطِ لولهٔ کاملِ ارسال سند به شاگرد:
 * ذخیره (درایو استاد + fallback لوکال) → آینهٔ درایو شاگرد → تلگرام → دفتر کل.
 * هر مرحله fail-soft است؛ دفتر کل همیشه ثبت می‌شود (با لینک‌هایی که موفق شدند).
 */
export async function sendDocumentToStudent(input: SendDocumentInput): Promise<SendDocumentResult> {
  const { studentId, buffer, fileName, mimeType } = input
  const caption = input.caption?.trim() ? input.caption.trim().slice(0, 400) : null
  const source = input.source || 'panel'
  try {
    const student = await db.student.findUnique({ where: { id: studentId } })
    if (!student) return { ok: false, error: 'شاگرد پیدا نشد' }
    if (student.archived) return { ok: false, error: 'این شاگرد بایگانی شده است' }

    // تکلیفِ مرتبط باید متعلق به همین شاگرد باشد (وگرنه بی‌تکلیف ثبت می‌شود)
    let taskId: string | null = null
    if (input.taskId) {
      const task = await db.task.findUnique({
        where: { id: input.taskId },
        select: { id: true, studentId: true, title: true },
      })
      if (task && task.studentId === studentId) taskId = task.id
    }

    const kind = exchangeKindFor(mimeType)
    const safeName = sanitizeExchangeFileName(fileName || 'documento')

    // ۱) پوشهٔ شمسی درایوی استاد (اگر وصل است)
    const drive = await getDrive()
    const folderId = drive?.refreshToken
      ? await ensureTeacherSentFolder(drive, student.name)
      : undefined

    // ۲) ذخیرهٔ اصلی — درایو (حالت اصلی) با fallback لوکال + اسنیفِ محتوای امن
    const storedKey = await saveFile(buffer, safeName, mimeType, {
      compressAudio: kind === 'audio',
      driveFolderId: folderId,
    })
    const teacherDriveLink = storedKey.startsWith('drv-')
      ? `https://drive.google.com/file/d/${storedKey.slice(4)}/view`
      : null

    // ۳) آینهٔ درایوی خودِ شاگرد — best-effort
    // دور ۷۹ — شکستِ گذرا به صفٔ مقاوم درایو می‌رود (زمان‌بند با backoff
    // دوباره می‌زند + لینکِ دفتر کل بعد از موفقیت ترمیم می‌شود)؛ علتِ
    // همیشگی (وصل نیست/توکن مرده) صف نمی‌شود — بی‌فایده است.
    const mirror = await uploadToStudentDriveInbox(studentId, buffer, safeName, mimeType).catch(() => ({
      ok: false,
      reason: 'unknown',
    }) as StudentInboxUploadResult)

    // ۴) تحویل تلگرام — خودِ فایل + کپشنِ کارت؛ در شکستِ فایل، خبرِ درایو
    let telegramDelivered = false
    let telegramMsgId: string | null = null
    if (student.telegramChatId) {
      const caption2 = buildOutboundCaption(student.name, safeName, caption, mirror.ok ? mirror.folderLink : null)
      const sent = await sendStoredTelegramFile(student.telegramChatId, storedKey, safeName, {
        caption: caption2,
      }).catch(() => null)
      if (sent?.ok) {
        telegramDelivered = true
        telegramMsgId = sent.messageId != null ? String(sent.messageId) : null
      } else if (mirror.ok && mirror.link) {
        // فایل نرسید ولی درایو دارد — لینکِ درایو دستِ شاگرد را خالی نمی‌گذارد
        await sendTelegramHtml(student.telegramChatId, buildMirrorOnlyHtml(student.name, safeName, mirror.link)).catch(() => {})
      }
    }

    // ۵) دفتر کل — همیشه ثبت؛ لینک‌ها هر چه موفق شدند
    const exchange = await db.driveExchange.create({
      data: {
        studentId,
        taskId,
        direction: 'outbound',
        kind,
        fileName: safeName,
        filePath: storedKey,
        mimeType: mimeType || '',
        fileSize: buffer.length,
        caption,
        teacherDriveLink,
        studentDriveLink: mirror.ok ? mirror.link ?? null : null,
        studentFolderLink: mirror.ok ? mirror.folderLink ?? null : null,
        telegramMsgId,
        source,
        deliveredAt: new Date(),
      },
    })

    // دور ۷۹ — آینهٔ سندِ شکست‌خوردهٔ گذرا به صفٔ مقاوم می‌رود: زمان‌بندِ
    // ۵دقیقه‌ای با backoff دوباره آینه می‌زند و بعد از موفقیت، لینک‌های
    // همین ردیفِ دفتر کل ترمیم می‌شوند (repairExchangeMirror). بایت‌ها از
    // storedKey (drv-… درایو استاد یا hex.ext دیسک). fail-soft مطلق.
    if (!mirror.ok) {
      const { enqueueDriveOutbox, isPermanentMirrorReason } = await import('./drive-outbox')
      if (!isPermanentMirrorReason(mirror.reason)) {
        void enqueueDriveOutbox({
          target: 'studentInbox',
          studentId,
          taskId,
          exchangeId: exchange.id,
          filePath: storedKey,
          fileName: safeName,
          mimeType: mimeType || '',
          fileSize: buffer.length,
        }).catch(() => {})
      }
    }

    return {
      ok: true,
      exchange: {
        id: exchange.id,
        fileName: safeName,
        teacherDriveLink,
        studentDriveLink: mirror.ok ? mirror.link ?? null : null,
        studentFolderLink: mirror.ok ? mirror.folderLink ?? null : null,
        telegramDelivered,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'خطای ارسال سند' }
  }
}

// ————————— دور ۸۲: بارگذاری مستقیم از پنل وبِ شاگرد —————————

export interface WebUploadInput {
  studentId: string
  buffer: Buffer
  fileName: string
  mimeType: string
  /** یادداشت اختیاری شاگرد برای استاد */
  note?: string | null
}

export interface WebUploadResult {
  ok: boolean
  error?: string
  exchange?: {
    id: string
    fileName: string
    teacherDriveLink: string | null
  }
}

/**
 * دور ۸۲ — نیمهٔ گمشدهٔ «ارسال و دریافت» شاگرد از مرورگر:
 *   سند شاگرد → پوشهٔ شمسیِ «دریافتی از وب» در درایوی استاد
 *   (با fallback لوکال) → ردیف دفتر کل (direction=inbound, source=web)
 *   → خبر در جریان گفتگو (ChatMessage kind=document) — استاد همان لحظه
 *   در چت می‌بیند؛ تب درایو هم با پُلِ لایو تازه می‌شود.
 *
 * سقف ساعتی ضد اسپم + fail-soft مطلق برای خبرِ چت (شکستش بارگذاری را
 * نمی‌شکند — دفتر کل منبعِ حقیقت است).
 */
export async function recordWebUpload(input: WebUploadInput): Promise<WebUploadResult> {
  try {
    const student = await db.student.findUnique({ where: { id: input.studentId } })
    if (!student) return { ok: false, error: 'شاگرد پیدا نشد' }
    if (student.archived || student.status !== 'active') {
      return { ok: false, error: 'حساب فعال نیست — با استاد تماس بگیر' }
    }

    // سقفِ ساعتی — ضدِ اسپم/خطای حلقهٔ مرورگر
    const oneHourAgo = new Date(Date.now() - 3_600_000)
    const recent = await db.driveExchange.count({
      where: { studentId: student.id, source: 'web', createdAt: { gte: oneHourAgo } },
    })
    if (recent >= WEB_UPLOAD_HOURLY_LIMIT) {
      return { ok: false, error: `سقفِ بارگذاری این ساعت پر شده (${WEB_UPLOAD_HOURLY_LIMIT} فایل) — کمی بعد دوباره` }
    }

    const kind = exchangeKindFor(input.mimeType)
    const safeName = sanitizeExchangeFileName(input.fileName || 'documento')
    const note = input.note?.trim() ? input.note.trim().slice(0, 400) : null

    // پوشهٔ شمسیِ «دریافتی از وب» در درایوی استاد (اگر وصل است)
    const drive = await getDrive()
    const folderId = drive?.refreshToken
      ? await ensureTeacherReceivedFolder(drive, student.name)
      : undefined

    // ذخیرهٔ اصلی — همان گاردِ امنیتیِ send (اسنیف بایت‌ها داخل saveFile)
    const storedKey = await saveFile(input.buffer, safeName, input.mimeType, {
      compressAudio: kind === 'audio',
      driveFolderId: folderId,
    })
    const teacherDriveLink = storedKey.startsWith('drv-')
      ? `https://drive.google.com/file/d/${storedKey.slice(4)}/view`
      : null

    // دفتر کل — inbound از وب
    const exchange = await db.driveExchange.create({
      data: {
        studentId: student.id,
        taskId: null,
        direction: 'inbound',
        kind,
        fileName: safeName,
        filePath: storedKey,
        mimeType: input.mimeType || '',
        fileSize: input.buffer.length,
        caption: note,
        teacherDriveLink,
        source: 'web',
        deliveredAt: new Date(),
      },
    })

    // خبر در جریان گفتگو — fail-soft مطلق (الگوی cast امن دور ۳۵: کلاینتِ
    // قدیمی‌تر که هنوز chatMessage ندارد خبر می‌مانَد ولی بارگذاری زنده است)
    try {
      const chatModel = (
        db as unknown as {
          chatMessage?: { create: (args: Record<string, unknown>) => Promise<unknown> }
        }
      ).chatMessage
      if (chatModel) {
        await chatModel.create({
          data: {
            studentId: student.id,
            sender: 'student',
            body: note || safeName,
            kind: 'document',
            fileId: storedKey,
            fileName: safeName,
            mime: input.mimeType || '',
            fromRole: 's',
            delivered: true,
          },
        })
      }
    } catch { /* شکستِ خبرِ چت، بارگذاری را نمی‌شکند */ }

    return {
      ok: true,
      exchange: { id: exchange.id, fileName: safeName, teacherDriveLink },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'بارگذاری ناموفق بود' }
  }
}

// ————————— ثبت دریافتی‌ها (قلابِ تحویل تکلیف) —————————

export interface RecordInboundInput {
  studentId: string
  taskId: string
  fileName: string
  filePath: string
  mimeType: string
  fileSize: number
  /** لینک کپی درایو استاد (drv-…) */
  teacherDriveLink?: string | null
  /** لینک آینهٔ درایو خود شاگرد */
  studentDriveLink?: string | null
  studentFolderLink?: string | null
  source?: string
}

/**
 * ثبت فایلِ تحویل‌شدهٔ شاگرد در دفتر کل — fail-soft مطلق:
 * شکستِ این ثبت هرگز جریانِ تحویل تکلیف را نمی‌شکند.
 */
export async function recordInboundExchange(input: RecordInboundInput): Promise<void> {
  try {
    await db.driveExchange.create({
      data: {
        studentId: input.studentId,
        taskId: input.taskId,
        direction: 'inbound',
        kind: 'homework',
        fileName: input.fileName,
        filePath: input.filePath,
        mimeType: input.mimeType || '',
        fileSize: input.fileSize || 0,
        caption: null,
        teacherDriveLink: input.teacherDriveLink ?? null,
        studentDriveLink: input.studentDriveLink ?? null,
        studentFolderLink: input.studentFolderLink ?? null,
        source: input.source || 'telegram',
        deliveredAt: new Date(),
      },
    })
  } catch (e) {
    console.error('[drive-exchange] ثبت دریافتی در دفتر کل ناموفق (fail-soft):', e instanceof Error ? e.message : e)
  }
}

// ————————— فهرست و آمار (مسیر /api/drive-exchange/list) —————————

/** شاگردهایی که این استاد حقِ دیدنش را دارند: بی‌استاد (مشترک/قدیمی) + خودِ استاد */
async function ownedStudentIds(teacherId: string): Promise<string[]> {
  const rows = await db.student.findMany({
    where: { OR: [{ teacherId: null }, { teacherId }] },
    select: { id: true },
  })
  return rows.map((r) => r.id)
}

export interface ExchangeListItem {
  id: string
  studentId: string
  studentName: string
  taskId: string | null
  direction: string
  kind: string
  fileName: string
  filePath: string
  mimeType: string
  fileSize: number
  caption: string | null
  teacherDriveLink: string | null
  studentDriveLink: string | null
  studentFolderLink: string | null
  source: string
  archived: boolean
  deliveredAt: string
  createdAt: string
}

/** فیلتر آرشیو دفتر کل — active (پیش‌فرض) | archived | all */
export type ArchiveFilter = 'active' | 'archived' | 'all'

/** خواندنِ امنِ ستونِ archived — کلاینت قدیمی undefined برمی‌گرداند (= فعال) */
function rowArchived(r: unknown): boolean {
  return (r as { archived?: boolean | null }).archived === true
}

/**
 * فهرست مبادلات — تازه‌ترین اول؛ فیلتر اختیاری با شاگرد/جهت/جستجو/آرشیو.
 *
 * جستجو (q): نام فایل یا کپشن. آرشیو: فیلتر در حافظه انجام می‌شود نه در
 * where — تا کلاینت‌های قدیمی‌تر (بدون ستون archived در Prisma types)
 * هم این مسیر را بی‌خطا اجرا کنند (الگوی سازگاریِ رو به عقبِ دور ۷۸).
 */
export async function listExchanges(opts: {
  studentId?: string
  direction?: 'outbound' | 'inbound'
  /** عبارت جستجو — نام فایل یا کپشن (اختیاری) */
  q?: string
  /** فیلتر آرشیو — پیش‌فرض: فقط فعال‌ها */
  archived?: ArchiveFilter
  limit?: number
  /** استادِ غیرمالک فقط مبادلاتِ شاگردهای خودش را می‌بیند (الگوی چند-استادی) */
  ownerTeacherId?: string
}): Promise<ExchangeListItem[]> {
  const take = Math.min(Math.max(opts.limit ?? 100, 1), 300)
  const where: {
    studentId?: string | { in: string[] }
    direction?: string
    OR?: { fileName?: { contains: string }; caption?: { contains: string } }[]
  } = {}
  if (opts.studentId) {
    where.studentId = opts.studentId
  } else if (opts.ownerTeacherId) {
    // نمای عمومی (بدون شاگردِ مشخص) برای استادِ غیرمالک — فقط شاگردهای خودش
    const ids = await ownedStudentIds(opts.ownerTeacherId)
    where.studentId = { in: ids.length > 0 ? ids : ['__none__'] }
  }
  if (opts.direction) where.direction = opts.direction
  const q = opts.q?.trim().slice(0, 100)
  if (q) {
    // جستجو روی نام فایل و کپشن (هر دو حاوی)
    where.OR = [{ fileName: { contains: q } }, { caption: { contains: q } }]
  }

  // با فیلتر آرشیو، سهمِ واقعی ردیف‌ها نصف می‌شود — دو برابر می‌کشیم تا
  // صفحه‌پُر بماند (سقفِ مطلق ۶۰۰ ردیف خوانده‌شده)
  const archivedFilter = opts.archived ?? 'active'
  const fetchTake = archivedFilter === 'all' ? take : Math.min(take * 2, 600)

  const rows = await db.driveExchange.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: fetchTake,
    include: { student: { select: { name: true } } },
  })

  const filtered =
    archivedFilter === 'all'
      ? rows
      : rows.filter((r) => rowArchived(r) === (archivedFilter === 'archived'))

  return filtered.slice(0, take).map((r) => ({
    id: r.id,
    studentId: r.studentId,
    studentName: r.student.name,
    taskId: r.taskId,
    direction: r.direction,
    kind: r.kind,
    fileName: r.fileName,
    filePath: r.filePath,
    mimeType: r.mimeType,
    fileSize: r.fileSize,
    caption: r.caption,
    teacherDriveLink: r.teacherDriveLink,
    studentDriveLink: r.studentDriveLink,
    studentFolderLink: r.studentFolderLink,
    source: r.source,
    archived: rowArchived(r),
    deliveredAt: r.deliveredAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }))
}

/**
 * دور ۸۲ — آرشیو نرمِ ردیف‌های دفتر کل: پردازش‌شده‌ها جمع می‌شوند ولی
 * حذف نمی‌شوند (تاریخچه می‌ماند). مالکیت رعایت می‌شود: استادِ غیرمالک
 * فقط ردیف‌های شاگردهای خودش را آرشیو/برمی‌گرداند.
 */
export async function archiveExchanges(opts: {
  ids: string[]
  archived: boolean
  ownerTeacherId?: string
}): Promise<number> {
  if (opts.ids.length === 0) return 0
  const now = new Date()
  let allowedIds: string[] | null = null
  if (opts.ownerTeacherId) {
    allowedIds = await ownedStudentIds(opts.ownerTeacherId)
  }
  try {
    const r = await db.driveExchange.updateMany({
      where: {
        id: { in: opts.ids },
        ...(allowedIds ? { studentId: { in: allowedIds } } : {}),
      },
      data: { archived: opts.archived, archivedAt: opts.archived ? now : null },
    })
    return r.count
  } catch {
    // کلاینت قدیمی (بدون archived در types) — ستون‌ها پیش‌تر با
    // ensureExchangeArchiveSchema ساخته شده‌اند؛ RAW با شناسه‌های
    // اعتبارسنجی‌شده (فرمت cuid — سفت‌تر از parseArchiveIds)
    const safe = (x: string) => /^[A-Za-z0-9_-]{1,64}$/.test(x)
    const idList = opts.ids.filter(safe).map((x) => `'${x}'`).join(',')
    if (!idList) return 0
    let studClause = ''
    if (allowedIds) {
      const studList = allowedIds.filter(safe).map((x) => `'${x}'`).join(',')
      studClause = studList ? ` AND studentId IN (${studList})` : ' AND 1=0'
    }
    const stamp = opts.archived ? `datetime('now')` : 'NULL'
    const flag = opts.archived ? 1 : 0
    try {
      const res = await db.$executeRawUnsafe(
        `UPDATE DriveExchange SET archived = ${flag}, archivedAt = ${stamp} WHERE id IN (${idList})${studClause}`
      )
      return Number(res) || 0
    } catch {
      return 0
    }
  }
}

export interface ExchangeStats {
  outboundCount: number
  inboundCount: number
  totalBytes: number
  lastExchangeAt: string | null
}

/** آمار مبادلات (کل یا یک شاگرد) — چیپ‌های بالای تب درایو */
export async function exchangeStats(opts: {
  studentId?: string
  ownerTeacherId?: string
} = {}): Promise<ExchangeStats> {
  const where: { studentId?: string | { in: string[] } } = {}
  if (opts.studentId) {
    where.studentId = opts.studentId
  } else if (opts.ownerTeacherId) {
    const ids = await ownedStudentIds(opts.ownerTeacherId)
    where.studentId = { in: ids.length > 0 ? ids : ['__none__'] }
  }
  const [outboundCount, inboundCount, agg, last] = await Promise.all([
    db.driveExchange.count({ where: { ...where, direction: 'outbound' } }),
    db.driveExchange.count({ where: { ...where, direction: 'inbound' } }),
    db.driveExchange.aggregate({ where, _sum: { fileSize: true } }),
    db.driveExchange.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ])
  return {
    outboundCount,
    inboundCount,
    totalBytes: agg._sum.fileSize || 0,
    lastExchangeAt: last ? last.createdAt.toISOString() : null,
  }
}
