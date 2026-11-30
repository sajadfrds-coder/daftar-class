import nodemailer from 'nodemailer'
import { formatJalaliLong } from '@/lib/jalali'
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

export async function sendTaskEmail(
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
