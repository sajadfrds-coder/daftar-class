import { db } from '@/lib/db'
import { getSmtp, getTeacherName } from '@/lib/settings'
import { sendMail } from '@/lib/email'
import { getTelegram, sendTelegramMessage } from '@/lib/telegram'

/**
 * پیام‌رسانی آزاد:
 *  - پیام دلخواه استاد به شاگرد (ایمیل + تلگرام)
 *  - اعلان بررسی‌شدن تکلیف به والدین (ایمیل/تلگرام والدین)
 *  - گزارش هفتگی والدین
 *  - ارسال به چنل تلگرام (اعلان عمومی)
 */

export interface DeliverResult {
  email: boolean
  telegram: boolean
}

/** پیام دلخواه استاد → شاگرد */
export async function sendMessageToStudent(
  studentId: string,
  subject: string,
  body: string
): Promise<DeliverResult> {
  const student = await db.student.findUnique({ where: { id: studentId } })
  if (!student) return { email: false, telegram: false }

  let email = false
  let telegram = false

  // ایمیل
  if (student.email) {
    try {
      const smtp = await getSmtp()
      if (smtp?.user && smtp.pass) {
        const teacherName = await getTeacherName()
        await sendMail(smtp, student.email, {
          subject,
          text: body,
          html: `<div dir="rtl" style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
            <h2 style="color:#7c3aed;font-size:16px;margin:0 0 12px">${escapeHtml(subject)}</h2>
            <p style="white-space:pre-wrap;line-height:2;color:#0f172a;font-size:14px">${escapeHtml(body)}</p>
            <p style="color:#94a3b8;font-size:12px;margin-top:20px">— ${escapeHtml(teacherName)}</p>
          </div>`,
        })
        email = true
      }
    } catch (e) {
      console.error('message email failed', e)
    }
  }

  // تلگرام
  if (student.telegramChatId) {
    try {
      telegram = await sendTelegramMessage(student.telegramChatId, `✉️ ${subject}\n\n${body}`)
    } catch (e) {
      console.error('message telegram failed', e)
    }
  }

  return { email, telegram }
}

/** اعلان «بررسی شد» به والدین (ایمیل/تلگرام والدین) */
export async function notifyParentsOfCheck(input: {
  studentName: string
  parentEmail: string | null
  parentChatId: string | null
  taskTitle: string
  quality: number | null
  feedback: string | null
  origin: string
  parentToken: string | null
}): Promise<DeliverResult> {
  const { studentName, taskTitle, quality, feedback, origin, parentToken } = input
  let email = false
  let telegram = false

  const lines = [
    `✅ تکلیف «${taskTitle}» بررسی شد.`,
    quality ? `نمره: ${quality}/۵` : null,
    feedback ? `بازخورد: ${feedback}` : null,
    parentToken ? `\nگزارش کامل: ${origin}/?p=${parentToken}` : null,
  ].filter((l): l is string => l !== null)

  if (input.parentEmail) {
    try {
      const smtp = await getSmtp()
      if (smtp?.user && smtp.pass) {
        await sendMail(smtp, input.parentEmail, {
          subject: `نمرهٔ تکلیف ${studentName}`,
          text: lines.join('\n'),
          html: `<div dir="rtl" style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
            <h2 style="font-size:15px;color:#7c3aed">سلام 👋</h2>
            <p style="line-height:2;font-size:14px;color:#0f172a;white-space:pre-wrap">${lines.map(escapeHtml).join('<br>')}</p>
          </div>`,
        })
        email = true
      }
    } catch (e) {
      console.error('parent check email failed', e)
    }
  }

  if (input.parentChatId) {
    try {
      telegram = await sendTelegramMessage(input.parentChatId, `👨‍👩‍👧 ${studentName}:\n${lines.join('\n')}`)
    } catch (e) {
      console.error('parent check telegram failed', e)
    }
  }

  return { email, telegram }
}

/** گزارش هفتگی والدین — خلاصهٔ عملکرد هفتهٔ گذشته */
export async function sendWeeklyParentReports(origin: string): Promise<number> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000)
  const students = await db.student.findMany({
    where: {
      archived: false,
      OR: [{ parentEmail: { not: null } }, { parentChatId: { not: null } }],
    },
    include: {
      sessions: { where: { date: { gte: weekAgo } } },
      tasks: { include: { submission: true } },
    },
  })

  // خط‌های گزارشِ یک فرزند — جدا تا هم ایمیل تک‌فرزند و هم پیام خانواده از آن ساخته شود
  // (نسخهٔ ۴: فشردهٔ ۵-۶ خطی با تمرین و زنجیره — ۶۳)
  function childLines(s: (typeof students)[number]): string[] {
    const weekTasks = s.tasks.filter((t) => t.submission && new Date(t.submission.submittedAt) >= weekAgo)
    const qualities = weekTasks.map((t) => t.submission!.quality).filter((q): q is number => typeof q === 'number')
    const sessionMin = s.sessions
      .filter((x) => x.status !== 'canceled')
      .reduce((sum, x) => sum + x.durationMin, 0)
    const avgQ = qualities.length ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10 : null
    // تمرینِ اعلام‌شدهٔ همین هفته + زنجیرهٔ روزها (۶۳)
    const practiceMin = s.tasks
      .filter((t) => t.timeReportedAt && new Date(t.timeReportedAt) >= weekAgo)
      .reduce((sum, t) => sum + (t.timeSpentMin || 0), 0)
    let streak = 0
    try {
      const days = new Set<string>()
      for (const t of s.tasks) {
        if (!t.submission) continue
        const d = new Date(t.submission.submittedAt)
        days.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)
      }
      const DAY = 24 * 3600 * 1000
      const today = new Date()
      let cursor = new Date(today)
      if (!days.has(`${cursor.getFullYear()}-${cursor.getMonth()}-${cursor.getDate()}`)) {
        cursor = new Date(today.getTime() - DAY)
        if (!days.has(`${cursor.getFullYear()}-${cursor.getMonth()}-${cursor.getDate()}`)) cursor = new Date(0)
      }
      while (cursor.getFullYear() > 1970 && days.has(`${cursor.getFullYear()}-${cursor.getMonth()}-${cursor.getDate()}`)) {
        streak += 1
        cursor = new Date(cursor.getTime() - DAY)
      }
    } catch {
      streak = 0
    }
    return [
      `📋 گزارش هفتگی ${s.name}`,
      `تکالیف تحویل‌شده: ${weekTasks.length}`,
      practiceMin > 0 ? `⏱ تمرین: ${practiceMin} دقیقه` : null,
      streak > 0 ? `🔥 زنجیره: ${streak} روز` : null,
      avgQ !== null ? `میانگین نمره: ${avgQ}/۵` : null,
      sessionMin > 0 ? `کلاس این هفته: ${Math.round((sessionMin / 60) * 10) / 10} ساعت` : null,
      s.parentToken ? `گزارش کامل: ${origin}/?p=${s.parentToken}` : null,
    ].filter((l): l is string => l !== null)
  }

  // ——— ایمیلی‌ها: هر فرزند جداگانه (ایمیل‌ها ممکن است متفاوت باشند) ———
  let sent = 0
  for (const s of students) {
    if (!s.parentEmail) continue
    try {
      const smtp = await getSmtp()
      if (smtp?.user && smtp.pass) {
        const lines = childLines(s)
        await sendMail(smtp, s.parentEmail, {
          subject: `گزارش هفتگی ${s.name}`,
          text: lines.join('\n'),
          html: `<div dir="rtl" style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
            <p style="line-height:2.2;font-size:14px">${lines.map(escapeHtml).join('<br>')}</p>
          </div>`,
        })
        sent += 1
      }
    } catch (e) {
      console.error('weekly parent email failed', e)
    }
  }

  // ——— تلگرامی‌ها: خانوادهٔ چندفرزندی یک پیام می‌گیرد، نه چند پیام ———
  const byChat = new Map<string, typeof students>()
  for (const s of students) {
    if (!s.parentChatId) continue
    const list = byChat.get(s.parentChatId) || []
    list.push(s)
    byChat.set(s.parentChatId, list)
  }
  for (const [chatId, kids] of byChat) {
    try {
      // یک فرزند → همان قالب قبلی؛ چند فرزند → یک پیام با بخش‌بندی
      const text =
        kids.length === 1
          ? childLines(kids[0]).join('\n')
          : ['👨‍👩‍👧 گزارش هفتگی خانواده', ...kids.flatMap((k) => ['', ...childLines(k)])].join('\n')
      const ok = await sendTelegramMessage(chatId, text)
      if (ok) sent += 1
    } catch (e) {
      console.error('weekly parent telegram failed', e)
    }
  }
  return sent
}

/** ارسال به چنل تلگرام (اعلان عمومی) */
export async function broadcastToChannel(text: string): Promise<boolean> {
  const tg = await getTelegram()
  const channelChatId = (tg as { channelChatId?: string } | null)?.channelChatId
  if (!tg?.botToken || !channelChatId) return false
  try {
    return await sendTelegramMessage(channelChatId, `📣 ${text}`)
  } catch (e) {
    console.error('channel broadcast failed', e)
    return false
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
