import { db } from '@/lib/db'
import { getDrive } from '@/lib/settings'
import { saveFile, readStoredFile } from '@/lib/storage'
import { buildZip, type ZipEntryInput } from '@/lib/zip'
import { ARCHIVE_MAX_TOTAL_BYTES, zipEntryPath } from '@/lib/drive-bulk-core'
import { chatKindForMime } from '@/lib/chat-attachment-core'
import { notifyStudentDocumentGrade } from '@/lib/homework-notify'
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
 *  دور ۸۲ — دو نیمهٔ تکمیلی:
 *   • بستهٔ تصحیح (گام ۳ — PR#33): buildExchangeArchive — سندهای تیک‌خورده
 *     → ZIP پوشه‌ای («شاگرد/جهت_تاریخ_نام») → بایگانیِ فقطِ نشسته‌ها
 *   • بارگذاری وبِ شاگرد (گام ۴): recordWebUpload — سند از مرورگرِ شاگرد
 *     → پوشهٔ شمسیِ «دریافتی از وب» در درایوی استاد + دفتر کل
 *     (source='web') + خبر در جریان گفتگو (ChatMessage kind=document)
 *
 *  دور ۸۵ — چرخهٔ نمرهٔ سند:
 *   • gradeExchanges — نمرهٔ ۱-۵ + بازخورد روی سندهای دریافتیِ تیک‌خورده +
 *     اعلانِ مقاومِ «سندت بررسی شد» به شاگرد (همان قیفِ دور ۸۴)؛ ذخیره =
 *     جایگزینی؛ فقطِ دریافتی‌ها — ارسالیِ خودِ استاد skip می‌شود
 *   • ستون‌های نمره (grade/gradedAt/feedback) در ExchangeListItem و فهرست —
 *     دوقلوی DDLِ drive-exchange-grade-schema.ts (ALTER خود-heal)
 *
 *  دور ۸۶ — پیام‌رسانِ پیوست‌دار:
 *   • sendDocumentToStudent حالا filePath (کلیدِ ذخیره) و telegramMsgId را هم
 *     برمی‌گرداند تا مسیرِ send-file چت، پیامِ گفتگو را با همان فایل و مُهرِ
 *     ریپلایِ تلگرام ثبت کند — یک فایل، دو نما: چت و دفتر کل
 *   • recordWebUpload — جنسِ پیامِ گفتگو از MIME واقعی (chatKindForMime):
 *     عکس photo، ویس voice، صدا audio، ویدیو video — نه 'document'ِ همیشگی
 *
 *  دور ۹۲ — چرخهٔ بایگانی:
 *   • setExchangesArchived — جهتِ گمشدهٔ بایگانیِ بستهٔ تصحیح: بازگردانیِ
 *     ردیف‌های بایگانی‌شده به تب‌های فعال (archived=false + پاک‌کردنِ
 *     archivedAt) و بایگانیِ بدونِ ZIP؛ همان مرزِ مالکیت، skip با دلیلِ فارسی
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

/** دور ۸۲ (گام ۴) — زیرپوشهٔ بارگذاری‌های وبِ شاگرد در درایوی استاد (کنار ارسالی‌ها) */
export const TEACHER_WEB_RECEIVED_SUBFOLDER = 'دریافتی از وب'

/** دور ۸۲ (گام ۴) — سقفِ بارگذاری وبِ هر شاگرد در پنجرهٔ یک‌ساعته (ضد اسپم) */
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
      .replace(/[\\"/:*?<>|\x00-\x1f]/g, ' ')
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

/**
 * notifPrefs ردیفِ شاگرد (رشتهٔ JSON در دیتابیس) → شیء — برای گیتِ اعلانِ
 * دورهای ۸۴/۸۵. رشتهٔ خراب/خالی → null یعنی «پیش‌فرضِ روشن».
 */
function parseNotifPrefs(raw: string | null | undefined): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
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
 * دور ۸۲ (گام ۴) — پوشهٔ بارگذاری‌های وبِ شاگرد در درایوی استاد (آینهٔ ساختار ارسالی‌ها):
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
    /** دور ۸۶ — کلیدِ ذخیرهٔ فایل (drv-… یا hex.ext) — fileId پیامِ چت */
    filePath: string
    teacherDriveLink: string | null
    studentDriveLink: string | null
    studentFolderLink: string | null
    telegramDelivered: boolean
    /** دور ۸۶ — message_id تلگرامِ نسخهٔ رسیده به شاگرد (مُهرِ ریپلایِ بعدی) */
    telegramMsgId: string | null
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
        filePath: storedKey,
        teacherDriveLink,
        studentDriveLink: mirror.ok ? mirror.link ?? null : null,
        studentFolderLink: mirror.ok ? mirror.folderLink ?? null : null,
        telegramDelivered,
        telegramMsgId,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'خطای ارسال سند' }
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

// ————————— دور ۸۲ (گام ۴): بارگذاری مستقیم از پنل وبِ شاگرد —————————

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
 * دور ۸۲ (گام ۴) — نیمهٔ گمشدهٔ «ارسال و دریافت» شاگرد از مرورگر:
 *   سند شاگرد → پوشهٔ شمسیِ «دریافتی از وب» در درایوی استاد
 *   (با fallback لوکال) → ردیف دفتر کل (direction=inbound, source=web)
 *   → خبر در جریان گفتگو (ChatMessage با جنسِ MIME واقعی — دور ۸۶) —
 *   استاد همان لحظه در چت می‌بیند؛ تب درایو هم با پُلِ لایو تازه می‌شود.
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
    // قدیمی‌تر که هنوز chatMessage ندارد خبر می‌مانَد ولی بارگذاری زنده است).
    // دور ۸۶ — جنسِ پیام از MIME واقعی (chatKindForMime): عکس photo، ویس
    // voice، صدا audio، ویدیو video — نه 'document'ِ همیشگی.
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
            kind: chatKindForMime(input.mimeType),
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
  /** دور ۸۵ — نمرهٔ سند: ۱ تا ۵ یا null (بررسی‌نشده) */
  grade: number | null
  /** دور ۸۵ — مُهرِ زمانِ نمره */
  gradedAt: string | null
  /** دور ۸۵ — بازخوردِ متنیِ استاد */
  feedback: string | null
  /** دور ۸۲ — بستهٔ تصحیح: در بسته گرفته/بایگانی شده است */
  archived: boolean
  archivedAt: string | null
  deliveredAt: string
  createdAt: string
}

/**
 * فهرست مبادلات — تازه‌ترین اول؛ فیلتر اختیاری با شاگرد/جهت/جستجو/استادِ مالک.
 * دور ۸۵ — ستون‌های نمرهٔ سند (grade/gradedAt/feedback) هم برمی‌گردند.
 *
 * جستجو (دور ۸۲ گام ۴ — q): نام فایل یا کپشن — روی ستون‌های قدیمی، با
 * هر نسلِ کلاینت Prisma سازگار است.
 */
export async function listExchanges(opts: {
  studentId?: string
  direction?: 'outbound' | 'inbound'
  /** عبارت جستجو — نام فایل یا کپشن (اختیاری) */
  q?: string
  limit?: number
  /** استادِ غیرمالک فقط مبادلاتِ شاگردهای خودش را می‌بیند (الگوی چند-استادی) */
  ownerTeacherId?: string
  /** دور ۸۲ — exclude: فقط بایگانی‌نشده‌ها (تب‌های فعال) | only: فقط بایگانی‌شده‌ها (تب بایگانی) */
  archived?: 'exclude' | 'only'
}): Promise<ExchangeListItem[]> {
  const take = Math.min(Math.max(opts.limit ?? 100, 1), 300)
  const where: {
    studentId?: string | { in: string[] }
    direction?: string
    archived?: boolean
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
  // دور ۸۲ — مرزِ بستهٔ تصحیح: تب‌های فعال بایگانی‌شده‌ها را نشان نمی‌دهند
  if (opts.archived === 'exclude') where.archived = false
  else if (opts.archived === 'only') where.archived = true
  // دور ۸۲ (گام ۴) — جستجو روی نام فایل و کپشن (هر دو حاوی)
  const q = opts.q?.trim().slice(0, 100)
  if (q) {
    where.OR = [{ fileName: { contains: q } }, { caption: { contains: q } }]
  }
  const rows = await db.driveExchange.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take,
    include: { student: { select: { name: true } } },
  })
  return rows.map((r) => ({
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
    grade: r.grade ?? null,
    gradedAt: r.gradedAt ? r.gradedAt.toISOString() : null,
    feedback: r.feedback ?? null,
    archived: r.archived,
    archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
    deliveredAt: r.deliveredAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }))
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
  /** دور ۸۲ — هم‌مرز با فیلترِ فهرست: چیپ‌های آمار همان پنجرهٔ جاری را می‌گویند */
  archived?: 'exclude' | 'only'
} = {}): Promise<ExchangeStats> {
  const where: { studentId?: string | { in: string[] }; archived?: boolean } = {}
  if (opts.studentId) {
    where.studentId = opts.studentId
  } else if (opts.ownerTeacherId) {
    const ids = await ownedStudentIds(opts.ownerTeacherId)
    where.studentId = { in: ids.length > 0 ? ids : ['__none__'] }
  }
  if (opts.archived === 'exclude') where.archived = false
  else if (opts.archived === 'only') where.archived = true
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

// ————————— دور ۸۲ (گام ۳): بستهٔ تصحیح (ZIP) —————————

export interface ArchiveSkipRow {
  id: string
  fileName: string
  reason: string
}

export interface ExchangeArchiveResult {
  ok: boolean
  /** کد وضعیتِ پیشنهادی برای مسیر (400/404/500) */
  status?: number
  error?: string
  zip?: Buffer
  /** نامِ فارسیِ پیشنهادی فایل (برای Content-Disposition) */
  zipName?: string
  /** ردیف‌هایی که در بسته نشستند — و بایگانی شدند */
  archivedIds: string[]
  /** ردیف‌های انتخاب‌شده که بایت‌شان بازیابی نشد — بایگانی نمی‌شوند */
  skipped: ArchiveSkipRow[]
}

/**
 * بستهٔ تصحیح: سندهای تیک‌خوردهٔ دفتر کل → یک ZIP پوشه‌ای
 * («شاگرد/جهت_تاریخ_نام») → علامت‌گذاریِ archived/archivedAt همان ردیف‌ها.
 *
 *  • مالکیت: استادِ غیرمالک فقط ردیف‌های شاگردهای خودش را می‌گیرد (مرزِ listExchanges)
 *  • fail-soft: بایتِ ردیفِ بازیابی‌نشده رد می‌شود (skip) و بقیه بسته را می‌سازند
 *  • سقفِ مجموعِ حجم پیش از خواندنِ بایت‌ها (ARCHIVE_MAX_TOTAL_BYTES) — پشتیبانِ OOM
 *  • مسیرِ صداکننده باید ensureExchangeArchiveSchema را قبلاً زده باشد
 *    (ستون‌های archived/archivedAt با ALTER به نمونه‌های قدیمی می‌رسند)
 */
export async function buildExchangeArchive(
  teacher: { id: string; role: string },
  ids: readonly string[]
): Promise<ExchangeArchiveResult> {
  const empty = { archivedIds: [] as string[], skipped: [] as ArchiveSkipRow[] }
  try {
    // مالکیت (همان مرزِ listExchanges): استادِ غیرمالک فقط شاگردهای خودش
    let ownedIds: string[] | null = null
    if (teacher.role !== 'owner') ownedIds = await ownedStudentIds(teacher.id)
    const rows = await db.driveExchange.findMany({
      where: {
        id: { in: [...ids] },
        ...(ownedIds ? { studentId: { in: ownedIds } } : {}),
      },
      include: { student: { select: { name: true } } },
    })
    if (rows.length === 0) {
      return { ...empty, ok: false, status: 404, error: 'سندِ انتخاب‌شده در دفتر کل پیدا نشد' }
    }
    // سقفِ مجموعِ حجم — حجم‌ها روی خودِ ردیف‌ها هستند؛ پیش از هر دانلودی
    const totalBytes = rows.reduce((s, r) => s + (r.fileSize || 0), 0)
    if (totalBytes > ARCHIVE_MAX_TOTAL_BYTES) {
      return {
        ...empty,
        ok: false,
        status: 400,
        error: 'حجمِ انتخاب از سقفِ بسته بزرگ‌تر است — بسته را به چند بخش کوچک‌تر بشکن',
      }
    }
    // ترتیبِ خوانا داخل ZIP: شاگرد، بعد زمانِ تحویل
    const sorted = [...rows].sort(
      (a, b) =>
        a.student.name.localeCompare(b.student.name, 'fa') ||
        a.deliveredAt.getTime() - b.deliveredAt.getTime()
    )

    const entries: ZipEntryInput[] = []
    const skipped: ArchiveSkipRow[] = []
    const archivedIds: string[] = []
    for (const r of sorted) {
      // بایت‌ها از کلیدِ ذخیره (drv-… یا hex.ext) — همان مسیرِ صفِ مقاومِ دور ۷۹
      const f = await readStoredFile(r.filePath)
      if (!f || !f.buffer || f.buffer.length === 0) {
        skipped.push({ id: r.id, fileName: r.fileName, reason: 'بایت‌های فایل بازیابی نشد' })
        continue
      }
      entries.push({
        name: zipEntryPath(r.student.name, r.direction, r.fileName, r.deliveredAt.toISOString()),
        data: f.buffer,
        mtime: r.deliveredAt,
      })
      archivedIds.push(r.id)
    }
    if (entries.length === 0) {
      return {
        ...empty,
        ok: false,
        status: 400,
        error: 'هیچ‌کدام از سندهای انتخاب‌شده قابل بازیابی نبود — فایل‌ها از دسترس خارج‌اند',
      }
    }
    const zip = buildZip(entries)
    // فقطِ ردیف‌هایی که واقعاً در بسته نشستند بایگانی می‌شوند
    await db.driveExchange.updateMany({
      where: { id: { in: archivedIds } },
      data: { archived: true, archivedAt: new Date() },
    })
    const np = tehranParts(new Date())
    const day = `${np.y}-${String(np.m).padStart(2, '0')}-${String(np.d).padStart(2, '0')}`
    return { ok: true, zip, zipName: `بستهٔ-تصحیح-${day}.zip`, archivedIds, skipped }
  } catch (e) {
    return {
      ...empty,
      ok: false,
      error: e instanceof Error ? e.message.slice(0, 200) : 'خطای ساختِ بستهٔ تصحیح',
    }
  }
}

// ————————— دور ۹۲: چرخهٔ بایگانی — بازگردانی به تب‌های فعال —————————

export interface ExchangeArchiveToggleResult {
  ok: boolean
  /** کد وضعیتِ پیشنهادی برای مسیر (400/404/500) */
  status?: number
  error?: string
  /** ردیف‌هایی که وضعیتِ بایگانی‌شان عوض شد */
  updatedIds: string[]
  /** ردیف‌های انتخاب‌شده که عوض نشدند — با دلیلِ فارسی */
  skipped: ArchiveSkipRow[]
}

/**
 * دور ۹۲ — نیمهٔ گمشدهٔ چرخهٔ بایگانیِ دفتر کل. تا حالا «بستهٔ تصحیح»
 * (گام ۳ دور ۸۲) ردیف‌ها را بایگانی می‌کرد و راهِ برگشتی نبود — بایگانی
 * یک‌طرفه و همیشگی بود؛ سندِ اشتباهی بسته‌شده برای همیشه از تب‌های فعال
 * می‌رفت. این تابع جهتِ دیگر را می‌سازد:
 *
 *   setExchangesArchived(…, { ids, archived: false }) → بازگردانی به تب‌های فعال
 *   setExchangesArchived(…, { ids, archived: true })  → بایگانی بدونِ گرفتنِ ZIP
 *
 *  • مالکیت: استادِ غیرمالک فقط ردیف‌های شاگردهای خودش (همان مرزِ بستهٔ تصحیح)
 *  • فقطِ ردیفِ هم‌جهت عوض می‌شود؛ ردیفِ ناهم‌جهت skip می‌شود با دلیلِ فارسی
 *    (بازگردانیِ سندِ بایگانی‌نشده = بی‌عمل؛ بایگانیِ دوبارهٔ بایگانی‌شده = بی‌عمل)
 *  • بازگردانی مُهرِ زمانِ بایگانی (archivedAt) را هم پاک می‌کند
 *  • مسیرِ صداکننده باید ensureExchangeArchiveSchema را قبلاً زده باشد
 *    (ستون‌های archived/archivedAt با ALTER به نمونه‌های قدیمی می‌رسند)
 */
export async function setExchangesArchived(
  teacher: { id: string; role: string },
  input: { ids: readonly string[]; archived: boolean }
): Promise<ExchangeArchiveToggleResult> {
  const empty = { updatedIds: [] as string[], skipped: [] as ArchiveSkipRow[] }
  try {
    // مالکیت (همان مرزِ بستهٔ تصحیح): استادِ غیرمالک فقط شاگردهای خودش
    let ownedIds: string[] | null = null
    if (teacher.role !== 'owner') ownedIds = await ownedStudentIds(teacher.id)
    const rows = await db.driveExchange.findMany({
      where: {
        id: { in: [...input.ids] },
        ...(ownedIds ? { studentId: { in: ownedIds } } : {}),
      },
      select: { id: true, fileName: true, archived: true },
    })
    if (rows.length === 0) {
      return { ...empty, ok: false, status: 404, error: 'سندِ انتخاب‌شده در دفتر کل پیدا نشد' }
    }
    // فقط ردیفِ هم‌جهت — بقیه skip با دلیلِ فارسی (idempotent شفاف)
    const targets = rows.filter((r) => r.archived !== input.archived)
    const skipped = rows
      .filter((r) => r.archived === input.archived)
      .map((r) => ({
        id: r.id,
        fileName: r.fileName,
        reason: input.archived
          ? 'این سند از قبل بایگانی‌شده است'
          : 'این سند در بایگانی نیست که برگردد',
      }))
    if (targets.length === 0) {
      return {
        ...empty,
        ok: false,
        status: 400,
        error: 'همهٔ سندهای انتخاب‌شده همین الان همین وضعیت را دارند',
        skipped,
      }
    }
    const updatedIds = targets.map((r) => r.id)
    await db.driveExchange.updateMany({
      where: { id: { in: updatedIds } },
      data: input.archived
        ? { archived: true, archivedAt: new Date() }
        : { archived: false, archivedAt: null },
    })
    return { ok: true, updatedIds, skipped }
  } catch (e) {
    return {
      ...empty,
      ok: false,
      error: e instanceof Error ? e.message.slice(0, 200) : 'خطای تغییر وضعیتِ بایگانی',
    }
  }
}

// ————————— دور ۸۵: چرخهٔ نمرهٔ سند —————————

export interface GradeSkipRow {
  id: string
  fileName: string
  reason: string
}

export interface ExchangeGradeResult {
  ok: boolean
  /** کد وضعیتِ پیشنهادی برای مسیر (400/404/500) */
  status?: number
  error?: string
  /** ردیف‌هایی که نمره/بازخورد گرفتند */
  gradedIds: string[]
  /** ردیف‌های انتخاب‌شدهٔ رد‌شده (سندِ ارسالیِ خودِ استاد و…) */
  skipped: GradeSkipRow[]
  /** شمارِ اعلان‌های رسیده (مستقیم یا از صفِ مقاوم) */
  notified: number
}

/**
 * دور ۸۵ — نمره‌دهیِ سندِ دفتر کل (تکی/گروهی):
 *   grade/feedback/gradedAt/gradedBy روی ردیف‌های دریافتیِ تیک‌خورده +
 *   اعلانِ مقاومِ «سندت بررسی شد» به شاگردِ هر ردیف (همان قیفِ دور ۸۴:
 *   گیتِ ماتریس + ارسال مستقیم + fallback صف — fail-soft).
 *
 *  • مالکیت: استادِ غیرمالک فقط ردیف‌های شاگردهای خودش (همان مرزِ بستهٔ تصحیح)
 *  • فقط ردیف‌هایِ inbound نمره می‌گیرند — ارسالیِ خودِ استاد skip می‌شود
 *  • ذخیره = جایگزینی: نمره و بازخوردِ قبلی هر دو بازنویسی می‌شوند
 *  • مسیرِ صداکننده باید ensureExchangeGradeSchema را قبلاً زده باشد
 *    (ستون‌های grade/gradedAt/gradedBy/feedback با ALTER به نمونه‌های قدیمی می‌رسند)
 */
export async function gradeExchanges(
  teacher: { id: string; role: string },
  input: { ids: readonly string[]; grade: number | null; feedback: string | null; notify: boolean }
): Promise<ExchangeGradeResult> {
  const empty = { gradedIds: [] as string[], skipped: [] as GradeSkipRow[], notified: 0 }
  try {
    // مالکیت (همان مرزِ بستهٔ تصحیح): استادِ غیرمالک فقط شاگردهای خودش
    let ownedIds: string[] | null = null
    if (teacher.role !== 'owner') ownedIds = await ownedStudentIds(teacher.id)
    const rows = await db.driveExchange.findMany({
      where: {
        id: { in: [...input.ids] },
        ...(ownedIds ? { studentId: { in: ownedIds } } : {}),
      },
      include: {
        student: { select: { name: true, telegramChatId: true, notifPrefs: true } },
      },
    })
    if (rows.length === 0) {
      return { ...empty, ok: false, status: 404, error: 'سندِ انتخاب‌شده در دفتر کل پیدا نشد' }
    }
    // فقط دریافتی‌ها نمره می‌گیرند — سندِ ارسالیِ خودِ استاد رد می‌شود
    const gradable = rows.filter((r) => r.direction === 'inbound')
    const skipped: GradeSkipRow[] = rows
      .filter((r) => r.direction !== 'inbound')
      .map((r) => ({ id: r.id, fileName: r.fileName, reason: 'سندِ ارسالیِ خودت نمره نمی‌گیرد' }))
    if (gradable.length === 0) {
      return { ...empty, ok: false, status: 400, error: 'فقط سندِ دریافتیِ شاگرد نمره می‌گیرد', skipped }
    }
    const now = new Date()
    const gradedIds = gradable.map((r) => r.id)
    await db.driveExchange.updateMany({
      where: { id: { in: gradedIds } },
      data: {
        grade: input.grade,
        feedback: input.feedback,
        gradedAt: now,
        gradedBy: teacher.id,
      },
    })
    // اعلانِ مقاوم به شاگردِ هر ردیف — fail-soft؛ شمارشِ رسیدگان
    // (notifPrefs رشتهٔ JSON است — برای گیتِ دور ۸۴ به شیء تبدیل می‌شود)
    let notified = 0
    if (input.notify) {
      for (const r of gradable) {
        const sent = await notifyStudentDocumentGrade(
          { telegramChatId: r.student.telegramChatId, notifPrefs: parseNotifPrefs(r.student.notifPrefs) },
          {
            studentName: r.student.name,
            fileName: r.fileName,
            grade: input.grade,
            feedback: input.feedback,
          }
        )
        if (sent) notified++
      }
    }
    return { ok: true, gradedIds, skipped, notified }
  } catch (e) {
    return {
      ...empty,
      ok: false,
      error: e instanceof Error ? e.message.slice(0, 200) : 'خطای ثبتِ نمرهٔ سند',
    }
  }
}