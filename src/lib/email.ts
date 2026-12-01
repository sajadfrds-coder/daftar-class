import nodemailer from 'nodemailer'
import { faDigits, formatJalaliLong, formatJalali } from '@/lib/jalali'
import { getPublicBaseUrl } from '@/lib/settings'
import { isInternalUrl } from '@/lib/url'
import type { SmtpSettings } from '@/lib/types'

export function createTransport(smtp: SmtpSettings) {
  const port = smtp.port || 465
  return nodemailer.createTransport({
    host: smtp.host || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
  })
}

export interface EmailTask {
  studentName: string
  taskTitle: string
  dueDate: string | null
  items: { id: string; text: string }[]
}

export function getOrigin(req: Request): string {
  const h = req.headers
  const host = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000'
  const isLocal = host.includes('localhost') || host.includes('127.0.0.1')
  let proto = h.get('x-forwarded-proto') || (isLocal ? 'http' : 'https')
  // لینک‌های ایمیل همیشه امن (https) باشند تا مرورگرها و جیمیل سدش نکنند
  if (proto === 'http' && !isLocal) proto = 'https'
  return `${proto}://${host}`
}

/**
 * مبدأ درست برای ساخت لینک‌های ایمیل:
 * اول «آدرس عمومی» تنظیم‌شده (یا پیش‌فرض دیپلوی)؛ اگر نبود، همان آدرس درخواست.
 * دلیل: وقتی برنامه از پنل پلتفرم باز شود مبدأ درخواست آدرس داخلی است
 * و لینک ساخته‌شده روی گوشی شاگرد باز نمی‌شود.
 */
export async function getLinkOrigin(req: Request): Promise<string> {
  const base = await getPublicBaseUrl()
  if (base && !isInternalUrl(base)) return base
  return getOrigin(req)
}

/** Personal student link: opens their submission page */
export function studentLink(origin: string, token: string): string {
  return `${origin}/?s=${token}`
}

export function buildEmailContent(
  task: EmailTask,
  teacherName: string,
  origin: string,
  token: string
): { subject: string; html: string; text: string } {
  const due = task.dueDate ? formatJalaliLong(task.dueDate) : null
  const link = studentLink(origin, token)

  const subject = `تکالیف کلاس اسپانیایی — ${task.taskTitle}`

  const itemsHtml = task.items
    .map(
      (item) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #efe6dc;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="width:26px;vertical-align:top;padding-top:5px;">
              <span style="display:inline-block;width:15px;height:15px;border:2px solid #b3542e;border-radius:4px;background:#fff;"></span>
            </td>
            <td style="vertical-align:top;color:#3d2f26;font-size:14px;line-height:1.9;">
              ${item.text}
            </td>
          </tr></table>
        </td>
      </tr>`
    )
    .join('')

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#faf6f0;font-family:Tahoma,'Segoe UI',sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf6f0;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(80,50,20,0.08);">
        <tr>
          <td style="background:#b3542e;padding:20px 24px;">
            <div style="color:#fff;font-size:18px;font-weight:bold;">دفتر کلاس اسپانیایی</div>
            <div style="color:#f6ddd2;font-size:12px;margin-top:4px;">${teacherName}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:24px;">
            <p style="margin:0 0 4px;font-size:15px;color:#3d2f26;">سلام ${task.studentName} عزیز،</p>
            <p style="margin:0 0 18px;font-size:14px;color:#6b5a4d;line-height:1.9;">این هم چک‌لیست تکالیف این جلسه. با دکمهٔ پایین وارد صفحهٔ مخصوص خودت شو، هر مورد را که انجام دادی تیک بزن و لینک درایو تکلیفت را همان‌جا بگذار:</p>

            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf7f1;border-radius:12px;padding:12px 16px;">
              ${itemsHtml}
            </table>

            ${due ? `<p style="margin:16px 0 0;font-size:13px;color:#8a6d3b;">مهلت تحویل: <b>${due}</b></p>` : ''}

            <div style="text-align:center;margin:24px 0 8px;">
              <a href="${link}" style="display:inline-block;background:#b3542e;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:10px;font-size:14px;font-weight:bold;">
                ورود به صفحهٔ تکالیف و تیک زدن
              </a>
            </div>
            <p style="margin:8px 0 0;font-size:12px;color:#9a8878;line-height:1.9;text-align:center;">
              تکلیف‌ها رو تو گوگل درایو خودت آپلود کن و لینکش رو تو صفحه‌ات بذار تا استادت ببینه.
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#fbf7f1;padding:14px 24px;border-top:1px solid #efe6dc;">
            <p style="margin:0;font-size:11px;color:#a08d7c;text-align:center;">این ایمیل توسط دفتر کلاس ارسال شده — ${teacherName}</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

  const textLines = task.items.map((i) => `[ ] ${i.text}`).join('\n')
  const text = `سلام ${task.studentName} عزیز،

چک‌لیست تکالیف (${task.taskTitle}):

${textLines}
${due ? `\nمهلت تحویل: ${due}` : ''}

از این لینک وارد صفحهٔ تکالیفت شو، هر مورد را که انجام دادی تیک بزن و لینک درایو تکلیفت را همان‌جا بگذار:
${link}

${teacherName}`

  return { subject, html, text }
}

/**
 * ایمیل یادآوری برای شاگردی که هنوز تکلیفش را تحویل نداده:
 * اگر مهلت گذشته باشد تُن امانت‌طلبی دارد، اگر نزدیک باشد هشدار مهلت،
 * و اگر مهلتی نبود یک یادآوری ساده.
 */
export function buildReminderEmail(
  task: EmailTask,
  teacherName: string,
  origin: string,
  token: string
): { subject: string; html: string; text: string } {
  const link = studentLink(origin, token)
  const subject = `یادآوری تکلیف — ${task.taskTitle}`

  // متن وضعیت مهلت
  let dueBadge = ''
  let dueText = ''
  if (task.dueDate) {
    const due = new Date(task.dueDate)
    const hoursLeft = Math.round((due.getTime() - Date.now()) / 3_600_000)
    const dueFa = formatJalaliLong(task.dueDate)
    if (hoursLeft < 0) {
      const daysLate = Math.max(1, Math.round(-hoursLeft / 24))
      dueBadge = `<div style="background:#fdecea;border:1px solid #f5c6c0;color:#b3261e;border-radius:10px;padding:10px 16px;font-size:13px;line-height:1.9;text-align:center;margin:0 0 4px;">
        ⏰ مهلت این تکلیف (${dueFa}) گذشته است — ${faDigits(daysLate)} روز تأخیر داشتی.
      </div>`
      dueText = `مهلت این تکلیف (${dueFa}) گذشته است — ${faDigits(daysLate)} روز تأخیر داشتی.`
    } else if (hoursLeft <= 24) {
      dueBadge = `<div style="background:#fdf3e0;border:1px solid #ecd9b0;color:#8a6d3b;border-radius:10px;padding:10px 16px;font-size:13px;line-height:1.9;text-align:center;margin:0 0 4px;">
        ⏳ فقط ${faDigits(hoursLeft)} ساعت تا پایان مهلت (${dueFa}) مانده!
      </div>`
      dueText = `فقط ${faDigits(hoursLeft)} ساعت تا پایان مهلت (${dueFa}) مانده!`
    } else {
      dueBadge = `<p style="margin:14px 0 0;font-size:13px;color:#8a6d3b;text-align:center;">مهلت تحویل: <b>${dueFa}</b></p>`
      dueText = `مهلت تحویل: ${dueFa}`
    }
  }

  const itemsHtml = task.items
    .map(
      (item) => `
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid #efe6dc;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="width:26px;vertical-align:top;padding-top:4px;">
              <span style="display:inline-block;width:15px;height:15px;border:2px solid #c4a484;border-radius:4px;background:#fff;"></span>
            </td>
            <td style="vertical-align:top;color:#3d2f26;font-size:14px;line-height:1.9;">
              ${item.text}
            </td>
          </tr></table>
        </td>
      </tr>`
    )
    .join('')

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#faf6f0;font-family:Tahoma,'Segoe UI',sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf6f0;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(80,50,20,0.08);">
        <tr>
          <td style="background:#d9a441;padding:20px 24px;">
            <div style="color:#fff;font-size:18px;font-weight:bold;">یادآوری تکلیف اسپانیایی</div>
            <div style="color:#fbf0d7;font-size:12px;margin-top:4px;">${teacherName}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:24px;">
            <p style="margin:0 0 8px;font-size:15px;color:#3d2f26;">سلام ${task.studentName} عزیز،</p>
            <p style="margin:0 0 14px;font-size:14px;color:#6b5a4d;line-height:1.9;">هنوز تکلیف <b>«${task.taskTitle}»</b> را تحویل نداده‌ای. این‌ها مواردی هستند که باید انجام بدهی:</p>

            ${dueBadge}

            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf7f1;border-radius:12px;padding:12px 16px;">
              ${itemsHtml}
            </table>

            <div style="text-align:center;margin:24px 0 8px;">
              <a href="${link}" style="display:inline-block;background:#b3542e;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:10px;font-size:14px;font-weight:bold;">
                ورود به صفحهٔ تکالیف و تحویل
              </a>
            </div>
            <p style="margin:8px 0 0;font-size:12px;color:#9a8878;line-height:1.9;text-align:center;">
              هر مورد را که انجام دادی تیک بزن و لینک درایو تکلیفت را همان‌جا بگذار تا بررسی شود.
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#fbf7f1;padding:14px 24px;border-top:1px solid #efe6dc;">
            <p style="margin:0;font-size:11px;color:#a08d7c;text-align:center;">این ایمیل توسط دفتر کلاس ارسال شده — ${teacherName}</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

  const lines = task.items.map((i) => `[ ] ${i.text}`).join('\n')
  const text = `سلام ${task.studentName} عزیز،

هنوز تکلیف «${task.taskTitle}» را تحویل نداده‌ای:

${lines}
${dueText ? `\n${dueText}` : ''}

از این لینک وارد شو و تکلیفت را تحویل بده:
${link}

${teacherName}`

  return { subject, html, text }
}

export async function sendMail(
  smtp: SmtpSettings,
  to: string,
  content: { subject: string; html: string; text: string }
): Promise<void> {
  const transport = createTransport(smtp)
  await transport.sendMail({
    from: smtp.from || smtp.user,
    to,
    subject: content.subject,
    html: content.html,
    text: content.text,
  })
}

/** @deprecated نام قدیمی — از sendMail استفاده کن */
export const sendTaskEmail = sendMail

export interface SubmissionNotifyData {
  studentName: string
  taskTitle: string
  dueDate: string | null
  submittedAt: Date
  items: { text: string; done: boolean }[]
  driveLink: string | null
  note: string | null
  fileName: string | null
}

/** ساعت و دقیقهٔ محلی با ارقام فارسی، مثل ۱۴:۰۵ */
function formatTimeFa(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return faDigits(`${hh}:${mm}`)
}

/** escape متن کاربر برای ایمیل HTML */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * ایمیل اطلاع‌رسانی به استاد وقتی شاگرد تکلیفش را تحویل می‌دهد:
 * چه مواردی را تیک زده، لینک درایو، پیام و زمان تحویل.
 */
export function buildSubmissionNotifyEmail(
  data: SubmissionNotifyData,
  teacherName: string,
  origin: string
): { subject: string; html: string; text: string } {
  const doneCount = data.items.filter((i) => i.done).length
  const total = data.items.length
  const subject = `تحویل تکلیف — ${data.studentName} — ${data.taskTitle}`
  const appLink = origin
  const safeStudent = esc(data.studentName)
  const safeTitle = esc(data.taskTitle)
  const safeDrive = data.driveLink ? esc(data.driveLink) : null
  const safeNote = data.note ? esc(data.note) : null
  const safeFile = data.fileName ? esc(data.fileName) : null

  const itemsHtml = data.items
    .map((item) => {
      const box = item.done
        ? 'width:15px;height:15px;border:2px solid #2e7d5b;border-radius:4px;background:#2e7d5b;'
        : 'width:15px;height:15px;border:2px solid #c4a484;border-radius:4px;background:#fff;'
      return `
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid #efe6dc;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="width:26px;vertical-align:top;padding-top:4px;">
              <span style="display:inline-block;${box}"></span>
            </td>
            <td style="vertical-align:top;color:${item.done ? '#7a6a5a' : '#3d2f26'};font-size:14px;line-height:1.9;${item.done ? 'text-decoration:line-through;' : ''}">
              ${esc(item.text)}
            </td>
          </tr></table>
        </td>
      </tr>`
    })
    .join('')

  const driveHtml = safeDrive
    ? `<p style="margin:16px 0 0;font-size:13px;color:#3d2f26;line-height:2;">
         لینک درایو:
         <a href="${safeDrive}" dir="ltr" style="color:#b3542e;word-break:break-all;">${safeDrive}</a>
       </p>`
    : ''
  const noteHtml = safeNote
    ? `<p style="margin:10px 0 0;font-size:13px;color:#6b5a4d;line-height:2;">
         پیام شاگرد: <span style="color:#3d2f26;">${safeNote}</span>
       </p>`
    : ''
  const fileHtml = safeFile
    ? `<p style="margin:10px 0 0;font-size:13px;color:#6b5a4d;">فایل پیوست: <span dir="ltr">${safeFile}</span></p>`
    : ''
  const dueLine = data.dueDate
    ? `مهلت تحویل: <b>${formatJalaliLong(data.dueDate)}</b>`
    : ''

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#faf6f0;font-family:Tahoma,'Segoe UI',sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf6f0;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(80,50,20,0.08);">
        <tr>
          <td style="background:#2e7d5b;padding:20px 24px;">
            <div style="color:#fff;font-size:18px;font-weight:bold;">${safeStudent} تکلیفش را تحویل داد</div>
            <div style="color:#d3ead9;font-size:12px;margin-top:4px;">${safeTitle}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:24px;">
            <p style="margin:0 0 6px;font-size:14px;color:#3d2f26;">
              ${faDigits(doneCount)} از ${faDigits(total)} مورد انجام شده
              ${dueLine ? ` — <span style="color:#8a6d3b;font-size:12px;">${dueLine}</span>` : ''}
            </p>
            <p style="margin:0 0 14px;font-size:12px;color:#9a8878;">
              زمان تحویل: ${formatJalaliLong(data.submittedAt)} — ساعت ${formatTimeFa(data.submittedAt)}
            </p>

            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf7f1;border-radius:12px;padding:12px 16px;">
              ${itemsHtml}
            </table>

            ${driveHtml}
            ${noteHtml}
            ${fileHtml}

            <div style="text-align:center;margin:22px 0 4px;">
              <a href="${appLink}" style="display:inline-block;background:#b3542e;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:10px;font-size:14px;font-weight:bold;">
                مشاهده در دفتر کلاس
              </a>
            </div>
          </td>
        </tr>
        <tr>
          <td style="background:#fbf7f1;padding:14px 24px;border-top:1px solid #efe6dc;">
            <p style="margin:0;font-size:11px;color:#a08d7c;text-align:center;">دفتر کلاس اسپانیایی — ${teacherName}</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

  const lines = data.items.map((i) => `${i.done ? '[x]' : '[ ]'} ${i.text}`).join('\n')
  const text = `${data.studentName} تکلیف «${data.taskTitle}» را تحویل داد.

${faDigits(doneCount)} از ${faDigits(total)} مورد انجام شده
زمان تحویل: ${formatJalali(data.submittedAt)} — ساعت ${formatTimeFa(data.submittedAt)}

${lines}${data.driveLink ? `\n\nلینک درایو:\n${data.driveLink}` : ''}${data.note ? `\n\nپیام شاگرد:\n${data.note}` : ''}${data.fileName ? `\n\nفایل پیوست: ${data.fileName}` : ''}

مشاهده در دفتر کلاس:
${appLink}

${teacherName}`

  return { subject, html, text }
}
