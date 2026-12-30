import { db } from '@/lib/db'
import { saveFile, getOrCreateHomeworkFolder } from '@/lib/storage'
import { getJalaliParts, faDigits, formatJalaliWithWeekday } from '@/lib/jalali'
import { buildSubmissionFileName, collectDoomedSubmissionKeys } from '@/lib/web-submit-core'
import { tehranParts } from '@/lib/tz'
import { notifyTeacherSubmission } from '@/lib/homework-notify'
import {
  sendTelegramHtml,
  escapeTelegramHtml,
  deliverPanel,
  answerCallback,
  downloadTelegramFile,
  runSubmissionSideEffects,
  type TelegramUpdate,
  type TgKeyboardButton,
} from '@/lib/telegram'

/**
 * ————————————————————————————————————————————————
 *  ماژول ارسال چندفایلی تکلیف — submission-multi.ts
 * ————————————————————————————————————————————————
 *
 *  سیستم ارسال چند فایل برای هر تکلیف:
 *   ۱) شاگرد دکمهٔ «📤 ارسال تکلیف» را می‌زند
 *   ۲) ربات درخواست فایل اول را می‌کند
 *   ۳) شاگرد فایل می‌فرستد → ربات تأیید می‌کند + لیست را نشان می‌دهد
 *   ۴) شاگرد می‌تواند: فایل بعدی بفرست، فایل اشتباه را حذف کند، یا تأیید نهایی کند
 *   ۵) پس از تأیید نهایی، همهٔ فایل‌ها در Google Drive ذخیره می‌شوند
 *
 *  یکپارچه‌سازی:
 *   • checkPendingSubmission(u) — hook در handleIncomingMedia (telegram.ts)
 *   • checkPendingSubmissionText(u) — hook در conversation handler (telegram.ts)
 *   • handleSubmissionCallback(u, page, arg) — از bot-menu.ts برای callbackهای mn:mf*
 *
 *  امنیت:
 *   • فقط شاگردِ صاحب تکلیف می‌تواند فایل بفرست
 *   • مهلت تحویل در سرور چک می‌شود (نه فقط مخفی‌کردن دکمه)
 *   • فایل‌ها قبل از تأیید نهایی فقط در حافظهٔ موقت هستند
 *
 *  دور ۸۷ — قاعدهٔ نام‌گذاریِ فایل (buildFileName سابق) به هستهٔ خالصِ
 *  web-submit-core.ts رفت (buildSubmissionFileName) تا مسیرِ وبِ تحویلِ
 *  چندفایلی همان یک قاعده را با ربات بخورد — یک منبعِ حقیقت.
 *
 *  دور ۸۸ — مرگ‌شناسیِ فایل‌های ارسالِ مجدد هم به همان هستهٔ خالص رفت
 *  (collectDoomedSubmissionKeys): صدای قبلی (audioPath) فقط با صدای تازه
 *  محکوم می‌شود — ربات هرگز صدای تازه نمی‌آورد، پس صدای ضبطِ تمرینِ تلفظِ
 *  وبِ شاگرد با یک ارسالِ مجددِ تلگرامی دیگر گم نمی‌شود (ترمیمِ ارجاعِ
 *  آویخته — نکتهٔ جاماندهٔ سندِ دور ۸۷)؛ به‌علاوه ارجاع‌های SubmissionHistory
 *  محافظت می‌شوند و رکوردِ قبلی «پیش از» upsert خوانده می‌شود تا ستونِ
 *  تازه‌شده ارجاعِ قدیمیِ تک‌فایلی را نپوشاند.
 */

// ————————— وضعیت موقت ارسال —————————

interface PendingFile {
  fileId: string // Telegram file_id
  fileName: string
  mimeType: string
  kind: 'photo' | 'voice' | 'audio' | 'video' | 'document' | 'animation' | 'sticker' | 'video_note'
}

interface PendingSubmission {
  taskId: string
  taskTitle: string
  baseFileName: string | null
  studentId: string
  studentName: string
  studentToken: string | null
  files: PendingFile[]
  startedAt: number
}

const pendingSubmissions = new Map<string, PendingSubmission>()
const PENDING_TTL_MS = 10 * 60_000 // ۱۰ دقیقه

function getPending(chatId: string): PendingSubmission | null {
  const p = pendingSubmissions.get(chatId)
  if (!p) return null
  if (Date.now() - p.startedAt > PENDING_TTL_MS) {
    pendingSubmissions.delete(chatId)
    return null
  }
  return p
}

function setPending(chatId: string, p: PendingSubmission): void {
  pendingSubmissions.set(chatId, p)
  if (pendingSubmissions.size > 200) {
    const cutoff = Date.now() - PENDING_TTL_MS
    for (const [k, v] of pendingSubmissions) {
      if (v.startedAt < cutoff) pendingSubmissions.delete(k)
    }
  }
}

function clearPending(chatId: string): void {
  pendingSubmissions.delete(chatId)
}

// ————————— نام‌گذاری فایل —————————
// دور ۸۷ — قاعدهٔ نام‌گذاری به هستهٔ خالصِ web-submit-core.ts رفت
// (buildSubmissionFileName) — همان قاعده، حالا منبعِ مشترکِ ربات و وب.

// ————————— کیبورد و HTML —————————

function reviewKeyboard(): TgKeyboardButton[][] {
  return [
    [{ text: '➕ افزودن فایل بعدی', callbackData: 'mn:mf' }],
    [{ text: '✅ تأیید نهایی', callbackData: 'mn:mfd' }],
    [{ text: '❌ لغو ارسال', callbackData: 'mn:mfx' }],
  ]
}

function reviewKeyboardWithRemove(p: PendingSubmission): TgKeyboardButton[][] {
  const rows: TgKeyboardButton[][] = []
  p.files.forEach((_, i) => {
    rows.push([{ text: `🗑 حذف فایل ${faDigits(i + 1)}`, callbackData: `mn:mfr:${i}` }])
  })
  rows.push([{ text: '➕ افزودن فایل بعدی', callbackData: 'mn:mf' }])
  rows.push([{ text: '✅ تأیید نهایی', callbackData: 'mn:mfd' }])
  rows.push([{ text: '❌ لغو ارسال', callbackData: 'mn:mfx' }])
  return rows
}

function reviewHtml(p: PendingSubmission): string {
  const lines = [
    '📤 <b>ارسال تکلیف — چند فایل</b>',
    '',
    `📋 تکلیف: ${escapeTelegramHtml(p.taskTitle)}`,
    '',
    '<b>فایل‌های ارسالی تا الآن:</b>',
  ]
  if (p.files.length === 0) {
    lines.push('هنوز فایلی نفرستاده‌ای — اولین فایل را بفرست.')
  } else {
    p.files.forEach((f, i) => {
      lines.push(`${faDigits(i + 1)}. ${escapeTelegramHtml(f.fileName)} (${f.kind})`)
    })
  }
  lines.push('', 'فایل بعدی را بفرست یا «✅ تأیید نهایی» را بزن.')
  return lines.join('\n')
}

// ————————— شروع ارسال چندفایلی —————————

/**
 * شروع جریان ارسال چندفایلی برای یک تکلیف.
 * از bot-menu.ts (mn:mfstart:<taskId>) یا handleEntregarPick صدا زده می‌شود.
 */
export async function startMultiFileSubmission(
  u: TelegramUpdate,
  task: { id: string; title: string; baseFileName?: string | null; dueDate?: Date | null },
  student: { id: string; name: string; token?: string | null }
): Promise<boolean> {
  // کنترل مهلت در سرور — نه فقط مخفی‌کردن دکمه
  if (task.dueDate && task.dueDate.getTime() < Date.now()) {
    await deliverPanel(u, '⏰ مهلت ارسال این تکلیف به پایان رسیده است.', [
      [{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }],
    ])
    return true
  }

  // اگر قبلاً شروع کرده، ادامه بده
  const existing = getPending(u.chatId)
  if (existing && existing.taskId === task.id) {
    await deliverPanel(u, reviewHtml(existing), reviewKeyboardWithRemove(existing))
    return true
  }

  // شروع جدید
  setPending(u.chatId, {
    taskId: task.id,
    taskTitle: task.title,
    baseFileName: task.baseFileName ?? null,
    studentId: student.id,
    studentName: student.name,
    studentToken: student.token ?? null,
    files: [],
    startedAt: Date.now(),
  })

  const htmlLines = [
    '📤 <b>ارسال تکلیف — چند فایل</b>',
    '',
    `📋 ${escapeTelegramHtml(task.title)}`,
    '',
    'فایل اول خود را بفرست (عکس، PDF، صوت، ویدئو یا مستند).',
    '',
    'می‌توانی چند فایل پشت سر هم بفرستی — بعد از هر فایل:',
    '• ➕ فایل بعدی را بفرستی',
    '• 🗑 فایل اشتباه را حذف کنی',
    '• ✅ تأیید نهایی را بزنی',
  ]

  // دور ۷۳ — پیشنهاد اتصال درایو برای شاگردِ وصل‌نشده (فقط اگر پیکربندی فعال است):
  // جریانِ اصلیِ ارسال تکلیف حالا در درایوی خودِ شاگرد هم پوشه‌سازی می‌کند —
  // شاگردی که وصل نیست باید بداند این امکان از دستش می‌رود. fail-soft.
  try {
    const { getStudentDrive, studentDriveAvailable } = await import('./student-drive')
    if (!(await getStudentDrive(student.id)) && (await studentDriveAvailable())) {
      htmlLines.push(
        '',
        '💡 <i>اگر گوگل درایو خودت را وصل کنی، این تکلیف بعد از تأیید، خودکار در درایو خودت هم (پوشهٔ تاریخ امروز + پوشهٔ همین تکلیف) ذخیره می‌شود — از «تنظیمات ← 📁 گوگل درایو».</i>'
      )
    }
  } catch { /* fail-soft — هرگز شروع ارسال را نمی‌شکند */ }

  await deliverPanel(u, htmlLines.join('\n'), reviewKeyboard())
  return true
}

// ————————— hook برای handleIncomingMedia (telegram.ts) —————————

/**
 * بررسی وضعیت ارسال چندفایلی برای رسانهٔ رسیده.
 * اگر شاگرد در حال ارسال چندفایلی است، فایل را به لیست اضافه می‌کند.
 * برمی‌گرداند: true اگر مدیریت شد، false اگر وضعیت ارسال نیست.
 */
export async function checkPendingSubmission(u: TelegramUpdate): Promise<boolean> {
  if (!u.media) return false
  const pending = getPending(u.chatId)
  if (!pending) return false

  // کنترل مهلت در سرور — حتی اگر شاگرد در میان ارسال است
  const task = await db.task.findUnique({
    where: { id: pending.taskId },
    select: { dueDate: true },
  })
  if (task?.dueDate && task.dueDate.getTime() < Date.now()) {
    clearPending(u.chatId)
    await deliverPanel(u, '⏰ مهلت ارسال این تکلیف به پایان رسیده است — فایل‌های ارسالی ذخیره نشدند.', [
      [{ text: '🔙 تکالیف', callbackData: 'mn:tasks' }],
    ])
    return true
  }

  // اپدیت فوق‌سنگین (P0) — مسیر تلگرامی همان deny-list وب را می‌گذراند: قبلاً
  // MIME گزارشی تلگرام + پسوند دلخواه، .exe/.html و هر چیز دیگری را رد نمی‌کرد
  const name = u.media.fileName || `${u.media.kind}-${Date.now()}`
  const ext = (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '').toLowerCase()
  const BLOCKED = new Set(['exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'msi', 'jar', 'apk', 'app', 'sh', 'ps1', 'vbs', 'html', 'htm', 'svg', 'xhtml', 'js', 'php', 'py', 'hta'])
  if (BLOCKED.has(ext)) {
    await deliverPanel(u, `⛔ این نوع فایل (.${ext}) قابل قبول نیست — فایل اجرایی/خطرناک رد شد.`, [
      [{ text: '🔙 تکالیف', callbackData: 'mn:tasks' }],
    ])
    return true
  }
  const mime = (u.media.mime || 'application/octet-stream').toLowerCase()
  if (/^(text\/html|image\/svg\+xml|application\/xhtml\+xml|text\/javascript|application\/javascript)/.test(mime)) {
    await deliverPanel(u, '⛔ این نوع فایل قابل قبول نیست — فایل اجرایی/خطرناک رد شد.', [
      [{ text: '🔙 تکالیف', callbackData: 'mn:tasks' }],
    ])
    return true
  }
  // سقف تعداد فایل در یک ارسال (قبلاً بی‌سقف)
  if (pending.files.length >= 10) {
    await deliverPanel(u, '⌛ حداکثر ۱۰ فایل در هر ارسال — اول «تأیید نهایی» را بزن.', [
      [{ text: '✅ تأیید نهایی', callbackData: 'mn:mfd' }],
    ])
    return true
  }

  // افزودن فایل به لیست
  const file: PendingFile = {
    fileId: u.media.fileId,
    fileName: name,
    mimeType: mime,
    kind: u.media.kind,
  }
  pending.files.push(file)

  // نمایش لیست به‌روزشده
  await deliverPanel(u, reviewHtml(pending), reviewKeyboardWithRemove(pending))
  return true
}

// ————————— hook برای conversation handler (telegram.ts) —————————

/**
 * دور ۸۴ — قفلِ خالصِ گاردِ دستورها در جریانِ چندفایلی.
 *
 * شاهدِ باگ: مسیرِ Poll گاردِ «/» داشت (telegram.ts دور ۵۴) ولی مسیرِ وب‌هوک
 * (telegram-ha) و مسیرِ رله (relay/route) مستقیم `checkPendingSubmissionText`
 * را صدا می‌زدند → شاگردی که وسطِ ارسالِ چندفایلی بود /cancel و /menu و /tasks
 * را می‌فرستاد و به‌جای اجرای دستور، «فایل را بفرست» می‌گرفت — یعنی از نگاهِ
 * کاربر «خیلی از مسیرهای ربات خراب است». حالا این تصمیم «خالص» در یک تابعِ
 * زندگی می‌کند و هر سه مسیر از همان استفاده می‌کنند تا دوباره یک‌جا فراموش نشود.
 */
export function shouldBypassPendingText(text: string | null | undefined): boolean {
  return typeof text === 'string' && text.startsWith('/')
}

/** دور ۸۴ — لغوِ خارجیِ جریانِ چندفایلی — /cancel این را صدا می‌زند تا صفِ حافظه هم خالی شود */
export function cancelPendingSubmission(chatId: string): void {
  clearPending(chatId)
}

/**
 * بررسی وضعیت ارسال چندفایلی برای پیام متنی.
 * اگر شاگرد در حال ارسال است و متن فرستاد، یادآوری می‌کند که فایل بفرست.
 * دور ۸۴: دستورها («/») این‌جا خورده نمی‌شوند — به روترِ عادی می‌روند تا
 * /cancel و /menu و /tasks وسطِ جریان هم زنده باشند.
 */
export async function checkPendingSubmissionText(u: TelegramUpdate): Promise<boolean> {
  if (shouldBypassPendingText(u.text)) return false
  const pending = getPending(u.chatId)
  if (!pending) return false

  await sendTelegramHtml(
    u.chatId,
    '📎 فایل را بفرست یا «✅ تأیید نهایی» را بزن.\nمتن به‌عنوان فایل ثبت نمی‌شود.'
  )
  return true
}

// ————————— هندلر callback —————————

/**
 * هندلر callbackهای ارسال چندفایلی.
 * از bot-menu.ts صدا زده می‌شود برای صفحات: mf, mfd, mfx, mfr, mfstart.
 */
export async function handleSubmissionCallback(
  u: TelegramUpdate,
  page: string,
  arg?: string
): Promise<void> {
  void answerCallback(u)

  // شروع ارسال برای یک تکلیف خاص
  if (page === 'mfstart' && arg) {
    const taskId = arg
    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { student: true },
    })
    if (!task || !task.student) {
      await deliverPanel(u, 'این تکلیف پیدا نشد.', [
        [{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }],
      ])
      return
    }
    // امنیت: فقط صاحب تکلیف
    if (task.student.telegramChatId !== u.chatId) {
      void answerCallback(u, '🔒 این تکلیف مالِ تو نیست')
      return
    }
    await startMultiFileSubmission(u, task, {
      id: task.student.id,
      name: task.student.name,
      token: task.student.token,
    })
    return
  }

  // نمایش لیست فعلی
  if (page === 'mf') {
    const pending = getPending(u.chatId)
    if (!pending) {
      await deliverPanel(u, 'ارسالی در انتظار نیست.', [
        [{ text: '🔙 تکالیف', callbackData: 'mn:tasks' }],
      ])
      return
    }
    await deliverPanel(u, reviewHtml(pending), reviewKeyboardWithRemove(pending))
    return
  }

  // تأیید نهایی
  if (page === 'mfd') {
    await finalizeSubmission(u)
    return
  }

  // لغو
  if (page === 'mfx') {
    clearPending(u.chatId)
    await deliverPanel(u, '❌ ارسال لغو شد. فایل‌های ارسالی ذخیره نشدند.', [
      [{ text: '🔙 تکالیف', callbackData: 'mn:tasks' }],
    ])
    return
  }

  // حذف فایل
  if (page === 'mfr' && arg) {
    const pending = getPending(u.chatId)
    if (!pending) return
    const idx = parseInt(arg, 10)
    if (isNaN(idx) || idx < 0 || idx >= pending.files.length) {
      void answerCallback(u, 'فایل پیدا نشد')
      return
    }
    const removed = pending.files.splice(idx, 1)[0]
    void answerCallback(u, `حذف شد: ${removed.fileName.slice(0, 30)}`)
    if (pending.files.length === 0) {
      await deliverPanel(u, reviewHtml(pending), reviewKeyboard())
    } else {
      await deliverPanel(u, reviewHtml(pending), reviewKeyboardWithRemove(pending))
    }
    return
  }
}

// ————————— تأیید نهایی —————————

/**
 * تأیید نهایی: دانلود همهٔ فایل‌ها، ذخیره در Google Drive با ساختار شمسی،
 * ایجاد رکورد Submission و SubmissionFileها، اطلاع به استاد.
 */
async function finalizeSubmission(u: TelegramUpdate): Promise<void> {
  const pending = getPending(u.chatId)
  if (!pending || pending.files.length === 0) {
    await deliverPanel(u, 'هنوز فایلی نفرستاده‌ای — حداقل یک فایل بفرست.', reviewKeyboard())
    return
  }

  // کنترل مهلت در سرور — پیش از ذخیرهٔ نهایی
  const task = await db.task.findUnique({ where: { id: pending.taskId } })
  if (!task) {
    clearPending(u.chatId)
    await deliverPanel(u, 'تکلیف پیدا نشد.', [
      [{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }],
    ])
    return
  }
  if (task.dueDate && task.dueDate.getTime() < Date.now()) {
    clearPending(u.chatId)
    await deliverPanel(u, '⏰ مهلت ارسال این تکلیف به پایان رسیده است — فایل‌های ارسالی ذخیره نشدند.', [
      [{ text: '🔙 تکالیف', callbackData: 'mn:tasks' }],
    ])
    return
  }

  await sendTelegramHtml(u.chatId, '⏳ در حال ذخیرهٔ فایل‌ها…')

  const now = new Date()
  const jalali = getJalaliParts(now)

  // ساخت پوشهٔ شمسی در درایو استاد:
  // تکالیف اسپانیایی/تکالیف دانش‌آموزان/<شاگرد>/<ماه>/<روز>/<تکلیف>/ (دور ۷۳ — زیرپوشهٔ تکلیف)
  const folderId = await getOrCreateHomeworkFolder(
    { id: pending.studentId, name: pending.studentName },
    jalali.jm,
    jalali.jd,
    pending.taskTitle
  )

  // دور ۷۳ — بررسی یک‌بارهٔ اتصالِ درایوی خودِ شاگرد: جریان چندفایلی هم حالا
  // در درایوی خودِ شاگرد آینه می‌شود (پیش از این فقط جریانِ تک‌فایلیِ قدیمی آینه می‌شد).
  // کشِ شناسهٔ پوشه‌ها یعنی زنجیرهٔ پوشه‌ها فقط برای فایلِ اول ساخته می‌شود.
  const { getStudentDrive, uploadToStudentDrive } = await import('./student-drive')
  const studentConn = await getStudentDrive(pending.studentId).catch(() => null)
  let studentDriveFolderLink: string | undefined
  let studentDriveFileLink: string | undefined
  // دور ۷۸ — لینک آینهٔ هر فایل به‌تفکیک ایندکس (دفتر کل مبادله، سطر به سطر)
  const mirrorLinks: (string | undefined)[] = []

  // دانلود و ذخیرهٔ هر فایل
  const savedFiles: {
    fileName: string
    filePath: string
    driveLink?: string
    mimeType: string
    fileSize: number
  }[] = []

  for (let i = 0; i < pending.files.length; i++) {
    const pf = pending.files[i]
    const fileNumber = i + 1
    const finalName = buildSubmissionFileName(pending.baseFileName, pending.taskTitle, fileNumber, pf.fileName)

    try {
      const buffer = await downloadTelegramFile(pf.fileId)
      if (!buffer) {
        console.error(`[submission-multi] failed to download file ${i}`)
        continue
      }

      const storedKey = await saveFile(buffer, finalName, pf.mimeType, {
        compressAudio: pf.kind === 'voice' || pf.kind === 'audio',
        driveFolderId: folderId,
      })

      // دور ۷۳ — آینهٔ درایوی خودِ شاگرد (پوشهٔ تاریخ + همین تکلیف) — best-effort:
      // شکست هرگز ثبتِ اصلی را نمی‌شکند؛ خطای توکن مرده خودش خبرِ «دوباره وصل شو» می‌فرستد.
      // دور ۷۹ — شکستِ گذرا به صفٔ مقاوم درایو می‌رود: زمان‌بندِ ۵دقیقه‌ای با
      // backoff نمایی (تا ۸ بار) دوباره آینه می‌زند؛ بایت‌ها از storedKey بازیابی
      // می‌شوند — هیچ آینه‌ای با یک خطای گذرای شبکه گم نمی‌شود. علت‌های
      // همیشگی (توکن مرده/وصل نیست) صف نمی‌شوند — بی‌فایده است.
      if (studentConn) {
        let mirror: Awaited<ReturnType<typeof uploadToStudentDrive>> | null = null
        try {
          mirror = await uploadToStudentDrive(
            pending.studentId,
            buffer,
            finalName,
            pf.mimeType,
            pending.taskTitle
          )
        } catch {
          mirror = { ok: false, reason: 'exception' } // دور ۷۹ — علت نامشخص = گذرا → صف
        }
        if (mirror) {
          if (mirror.ok) {
            studentDriveFolderLink = mirror.folderLink
            mirrorLinks[i] = mirror.link ?? undefined
            if (!studentDriveFileLink && mirror.link) studentDriveFileLink = mirror.link
          } else {
            const { enqueueDriveOutbox, isPermanentMirrorReason } = await import('./drive-outbox')
            if (!isPermanentMirrorReason(mirror.reason)) {
              void enqueueDriveOutbox({
                target: 'studentMirror',
                studentId: pending.studentId,
                taskId: pending.taskId,
                filePath: storedKey,
                fileName: finalName,
                mimeType: pf.mimeType,
                fileSize: buffer.length,
                taskTitle: pending.taskTitle,
              }).catch(() => {})
            }
          }
        }
      }

      savedFiles.push({
        fileName: finalName,
        filePath: storedKey,
        mimeType: pf.mimeType,
        fileSize: buffer.length,
        driveLink: storedKey.startsWith('drv-')
          ? `https://drive.google.com/file/d/${storedKey.slice(4)}/view`
          : undefined,
      })
    } catch (e) {
      console.error(`[submission-multi] failed to save file ${i}:`, e)
    }
  }

  if (savedFiles.length === 0) {
    await sendTelegramHtml(u.chatId, '❌ ذخیرهٔ فایل‌ها ناموفق بود — دوباره تلاش کن.')
    return
  }

  // دور ۸۸ — رکوردِ فعلی پیش از بازنویسی: ستونِ تک‌فایلیِ قدیمی (تحویل‌های
  // legacyِ قبل از دور ۳۵ ردیفِ SubmissionFile ندارند — تنها ارجاعشان همین
  // ستون است) + کلیدِ صدای قبلی. بعد از upsert دیر است: filePath تازه‌شده
  // برمی‌گردد و ارجاعِ قدیمی برای همیشه پوشیده می‌ماند.
  const prevSub = await db.submission
    .findUnique({
      where: { taskId: pending.taskId },
      select: { filePath: true, audioPath: true },
    })
    .catch(() => null)

  // ایجاد/به‌روزرسانی Submission
  const submission = await db.submission.upsert({
    where: { taskId: pending.taskId },
    update: {
      submittedAt: now,
      fileName: savedFiles[0].fileName,
      filePath: savedFiles[0].filePath,
      driveLink: savedFiles[0].driveLink ?? null,
      // دور ۷۳ — لینکِ کپیِ درایوی خودِ شاگرد (اگر آینه شد)
      studentDriveLink: studentDriveFileLink ?? null,
    },
    create: {
      taskId: pending.taskId,
      submittedAt: now,
      fileName: savedFiles[0].fileName,
      filePath: savedFiles[0].filePath,
      driveLink: savedFiles[0].driveLink ?? null,
      studentDriveLink: studentDriveFileLink ?? null,
    },
  })

  // حذف SubmissionFileهای قدیمی (ارسال قبلی) و ساخت فایل‌های جدید
  // اپدیت فوق‌سنگین — فایل‌های فیزیکی ارسال قبلی (درایو/لوکال) هم best-effort پاک
  // می‌شوند؛ قبلاً فقط ردیف DB حذف می‌شد و درایو استاد هر بار پُر از فایل یتیم می‌شد
  //
  // ——— فاز ۲ (دور ۵۷) — بازخورد صوتی استاد در ارسال مجدد دیگر حذف نمی‌شود ———
  // پیش از این feedbackAudioPath هم در فهرستِ «محکوم به حذف» بود: شاگرد با یک
  // تحویل مجددِ چندفایلی، فایلِ بازخوردِ صوتیِ استاد را از درایو پاک می‌کرد و
  // رکورد DB به مسیرِ مرده اشاره می‌کرد (بازخورد صوتی از دست می‌رفت). بازخوردِ
  // استاد مالِ استاد است — فقط فایل‌های تحویلِ قبلیِ خودِ شاگرد پاک می‌شوند.
  //
  // ——— دور ۸۸ — ترمیمِ ارجاعِ آویختهٔ صدا + محافظتِ ارجاع‌های تاریخچه ———
  // باگِ شناخته‌شدهٔ سندِ دور ۸۷: audioPathِ ارسالِ قبلی همیشه در فهرستِ
  // محکوم‌ها بود در حالی که upsert آن ستون را هرگز بازنویسی نمی‌کند — یعنی
  // ستون به فایلِ حذف‌شده اشاره می‌کرد: صدای تمرینِ تلفظِ ضبط‌شده از وب، با یک
  // ارسالِ مجددِ تلگرامی گم می‌شد. جریانِ ربات هرگز صدای تازه نمی‌آورد → صدای
  // قبلی هرگز محکوم نمی‌شود (مسیرِ وب: فقط وقتی صدای جدید آمده). به‌علاوه:
  // کلیدهایی که SubmissionHistoryِ همین تکلیف به آن‌ها ارجاع می‌دهند محافظت
  // می‌شوند — تاریخچه مالکِ فایل‌های قدیمی است (هم‌قاموسِ مسیرِ وبِ دور ۸۷) —
  // و قاعده حالا در هستهٔ خالصِ web-submit-core زندگی می‌کند: یک منبعِ حقیقت.
  const oldFiles = await db.submissionFile.findMany({
    where: { submissionId: submission.id },
    select: { filePath: true },
  }).catch(() => [])
  const histRefs = await db.submissionHistory
    .findMany({ where: { taskId: pending.taskId }, select: { filePath: true } })
    .catch(() => [] as { filePath: string | null }[])
  const doomedKeys = collectDoomedSubmissionKeys({
    oldFileKeys: oldFiles.map((f) => f.filePath),
    oldSingleFileKey: prevSub?.filePath ?? null,
    oldAudioKey: prevSub?.audioPath ?? null,
    hasNewAudio: false, // جریانِ تلگرامی هرگز audioPath را جایگزین نمی‌کند
    keepKeys: [...savedFiles.map((sf) => sf.filePath), ...histRefs.map((h) => h.filePath)],
  })
  const { deleteStoredFile } = await import('@/lib/storage')
  for (const key of doomedKeys) {
    await deleteStoredFile(key).catch(() => { /* best-effort */ })
  }
  await db.submissionFile.deleteMany({ where: { submissionId: submission.id } })
  for (let i = 0; i < savedFiles.length; i++) {
    const sf = savedFiles[i]
    await db.submissionFile.create({
      data: {
        submissionId: submission.id,
        fileName: sf.fileName,
        filePath: sf.filePath,
        fileSize: sf.fileSize,
        mimeType: sf.mimeType,
        driveLink: sf.driveLink ?? null,
        fileNumber: i + 1,
      },
    })
  }

  // ——— دور ۷۸: دفتر کل مبادلهٔ اسناد — دریافت‌ها هم مثل ارسال‌ها ثبت می‌شوند ———
  // هر فایلِ تحویل‌شده یک ردیف inbound می‌گیرد (kind=homework) تا تب «درایو» پنل،
  // دریافتی‌ها را کنار ارسال‌ها با هر دو لینک (درایو استاد + آینهٔ درایو شاگرد)
  // نشان دهد. ارسالِ مجدد جایگزین است: ردیف‌های دریافتیِ قبلیِ همین تکلیف به
  // فایل‌های فیزیکیِ حذف‌شده اشاره می‌کنند — سنگ‌مزار + حذف، بعد ردیف‌های تازه
  // (fail-soft: شکستِ دفتر کل هرگز جریانِ تحویل را نمی‌شکند).
  try {
    const { recordInboundExchange } = await import('@/lib/drive-exchange')
    const { entomb } = await import('@/lib/tombstones')
    const stale = await db.driveExchange.findMany({
      where: { taskId: pending.taskId, direction: 'inbound' },
      select: { id: true },
    })
    if (stale.length > 0) {
      await entomb('exchanges', stale.map((r) => r.id))
      await db.driveExchange.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } })
    }
    for (let i = 0; i < savedFiles.length; i++) {
      const sf = savedFiles[i]
      await recordInboundExchange({
        studentId: pending.studentId,
        taskId: pending.taskId,
        fileName: sf.fileName,
        filePath: sf.filePath,
        mimeType: sf.mimeType,
        fileSize: sf.fileSize,
        teacherDriveLink: sf.driveLink ?? null,
        studentDriveLink: mirrorLinks[i] ?? null,
        studentFolderLink: studentDriveFolderLink ?? null,
        source: 'telegram',
      })
    }
  } catch { /* دفتر کل هرگز جریان تحویل را نمی‌شکند */ }

  // به‌روزرسانی وضعیت تکلیف
  await db.task.update({
    where: { id: pending.taskId },
    data: { status: 'submitted' },
  })

  // لاگ تغییرات
  await db.taskEdit
    .create({
      data: {
        taskId: pending.taskId,
        summary: `تحویل چندفایلی از تلگرام (${savedFiles.length} فایل)`,
      },
    })
    .catch(() => {})

  // پاک‌سازی وضعیت موقت
  clearPending(u.chatId)

  // پیام موفقیت با لیست فایل‌ها + تاریخ ثبت
  const fileList = savedFiles
    .map((f, i) => `${faDigits(i + 1)}. ${escapeTelegramHtml(f.fileName)}`)
    .join('\n')
  // دور ۷۱ — ساعتِ ثبت از دیوارِ تهران (رفتار-حافظ در TZ=تهران)
  const np = tehranParts(now)
  const timeStr = `${faDigits(String(np.h).padStart(2, '0'))}:${faDigits(String(np.min).padStart(2, '0'))}`
  const successHtml = [
    '✅ <b>تکلیف شما با موفقیت ثبت شد.</b>',
    '',
    '<b>فایل‌های ارسالی:</b>',
    fileList,
    '',
    `📅 تاریخ ثبت: ${escapeTelegramHtml(formatJalaliWithWeekday(now))} ساعت ${timeStr}`,
    // دور ۷۳ — خبرِ کپیِ درایوی خودِ شاگرد + لینکِ پوشهٔ همین تکلیف
    ...(studentDriveFolderLink
      ? [
          '',
          '☁️ <b>کپی در گوگل درایو خودت هم ذخیره شد</b> (پوشهٔ تاریخ امروز + پوشهٔ همین تکلیف):',
          `📂 ${escapeTelegramHtml(studentDriveFolderLink)}`,
        ]
      : []),
  ].join('\n')

  await sendTelegramHtml(u.chatId, successHtml, {
    keyboard: [
      [{ text: '🏠 خانه', callbackData: 'mn:home' }],
    ],
  })

  // اطلاع به استاد — دور ۸۳: اعلانِ غنی و مقاوم (ماتریس + fallback صف) — هم‌قاموسِ مسیرِ وب
  void notifyTeacherSubmission({
    studentName: pending.studentName,
    taskTitle: pending.taskTitle,
    source: 'bot-files',
    attemptNo: submission.attemptNo ?? 1,
    fileNames: savedFiles.map((f) => f.fileName),
    driveLink: savedFiles[0]?.driveLink ?? null,
    studentDriveLink: studentDriveFileLink ?? null,
    submittedAt: now,
  })

  // اثرهای جانبی (XP، نشان‌ها، اطلاع به والد)
  await runSubmissionSideEffects(pending.taskId).catch(() => {})
}
