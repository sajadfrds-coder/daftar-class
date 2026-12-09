import { db } from '@/lib/db'
import { getDrive } from '@/lib/settings'
import { getSetting } from '@/lib/settings'
import { ensureDriveFolder, createGoogleDoc, shareDriveFile } from '@/lib/drive'
import { sendTelegramHtml, escapeTelegramHtml, notifyTeacher } from '@/lib/telegram'
import { formatJalaliWithWeekday } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  درایو شاگرد (نسخهٔ ۱۱) — ساخت خودکار سند تکلیف در گوگل درایوِ خود شاگرد
 * ————————————————————————————————————————————————
 *  جریان: استاد تکلیف می‌سازد (ربات یا پنل) →
 *    ۱) پوشهٔ «دفتر کلاس — نام شاگرد» در درایوی استادِ متصل (OAuth) پیدا/ساخته می‌شود
 *    ۲) یک Google Doc با عنوان و چک‌لیست تکلیف داخل آن ساخته می‌شود
 *    ۳) پوشه و سند با جیمیلِ ثبت‌شدهٔ شاگرد هم‌رسان (writer) می‌شوند
 *    ۴) لینک سند به تلگرام شاگرد و یادداشتی به استاد می‌رود
 *
 *  پیش‌نیازها: تنظیمات درایو متصل (clientId/refreshToken) + جیمیل شاگرد.
 *  تنظیم خاموش/روشن: Setting «taskDriveOn» (پیش‌فرض روشن).
 *  هر تکلیف فقط یک‌بار سند می‌گیرد (پیوست «drive:» نشان است).
 */

export interface DriveAttachResult {
  ok: boolean
  link?: string
  reason?: string
}

/** سوییچ روشن/خاموش‌کردن ساخت سند درایو — پیش‌فرض روشن */
export async function isTaskDriveEnabled(): Promise<boolean> {
  return (await getSetting<boolean>('taskDriveOn')) !== false
}

export async function setTaskDriveEnabled(v: boolean): Promise<void> {
  const { setSetting } = await import('@/lib/settings')
  await setSetting('taskDriveOn', v)
}

/** ساخت سند تکلیف در درایو شاگرد — ایده‌مپوتنت (دوبار اجرا سند تازه نمی‌سازد) */
export async function attachTaskToStudentDrive(taskId: string): Promise<DriveAttachResult> {
  try {
    if (!(await isTaskDriveEnabled())) return { ok: false, reason: 'خاموش است (تنظیمات)' }

    const drive = await getDrive()
    if (!drive?.refreshToken) return { ok: false, reason: 'به گوگل درایو وصل نیست' }

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { items: { orderBy: { order: 'asc' } }, attachments: true, student: true },
    })
    if (!task) return { ok: false, reason: 'تکلیف پیدا نشد' }

    // ایده‌مپوتنت: سندِ قبلی هست؟ همان را برگردان
    const existing = task.attachments.find((a) => a.filePath?.startsWith('drive:'))
    if (existing) {
      const docId = (existing.filePath || '').slice('drive:'.length)
      return { ok: true, link: `https://docs.google.com/document/d/${docId}/edit` }
    }

    const student = task.student
    if (!student?.email) return { ok: false, reason: 'جیمیل شاگرد ثبت نشده — از /gmail در ربات یا پنل ثبت کن' }

    // ——— پوشهٔ اختصاصی شاگرد (کش‌شده در پروفایلش) ———
    let folderId = student.driveFolderId || ''
    if (!folderId) {
      folderId = await ensureDriveFolder(drive, `دفتر کلاس — ${student.name}`)
      await db.student.update({ where: { id: student.id }, data: { driveFolderId: folderId } })
    }

    // ——— متن سند: عنوان + مهلت + چک‌لیست ———
    const docLines: string[] = [
      `📚 ${task.title}`,
      '',
      `شاگرد: ${student.name}`,
      task.dueDate ? `مهلت تحویل: ${formatJalaliWithWeekday(task.dueDate)}` : 'مهلت تحویل: مشخص نشده',
      '',
      '— چک‌لیست تکلیف —',
      ...(task.items.length
        ? task.items.map((i, n) => `${n + 1}. ${i.text}`)
        : ['(بدون چک‌لیست — پاسخ را همین‌جا بنویس)']),
      '',
      '— پاسخ من —',
      '',
    ]
    const docName = `تکلیف — ${task.title}`
    const docId = await createGoogleDoc(drive, docName, folderId, docLines.join('\n'))
    const link = `https://docs.google.com/document/d/${docId}/edit`

    // ——— هم‌رسانی: پوشه + سند، هر دو writer ———
    await shareDriveFile(drive, folderId, student.email, 'writer')
    const shared = await shareDriveFile(drive, docId, student.email, 'writer')

    // ——— ثبت پیوست + لاگ ———
    await db.taskAttachment.create({
      data: { taskId: task.id, fileName: docName, filePath: `drive:${docId}` },
    }).catch(() => {})
    await db.taskEdit.create({
      data: { taskId: task.id, summary: `سند درایو برای شاگرد ساخته شد (${student.email})` },
    }).catch(() => {})

    // ——— خبر به شاگرد (تلگرام وصل است) ———
    if (student.telegramChatId) {
      void sendTelegramHtml(
        student.telegramChatId,
        [
          `📄 <b>تکلیف «${escapeTelegramHtml(task.title)}» در گوگل درایو تو ساخته شد!</b>`,
          task.dueDate ? `⏰ مهلت: ${escapeTelegramHtml(formatJalaliWithWeekday(task.dueDate))}` : '',
          '',
          'از این‌جا بازش کن و داخل خودش بنویس:',
          escapeTelegramHtml(link),
          shared.error ? '\n<i>اگر لینک باز نشد، به استاد بگو تا دسترسی را دوباره بفرستد.</i>' : '',
        ].filter(Boolean).join('\n'),
      ).catch(() => {})
    }
    // ——— خبر به استاد ———
    void notifyTeacher(
      `📄 سند درایو برای «${escapeTelegramHtml(task.title)}» (${escapeTelegramHtml(student.name)}) ساخته و با <code>${escapeTelegramHtml(student.email)}</code> هم‌رسان شد.`
    ).catch(() => {})

    return { ok: true, link }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message.slice(0, 120) : 'خطای درایو' }
  }
}
