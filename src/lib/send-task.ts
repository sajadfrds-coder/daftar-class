'use client'

import { formatJalaliLong } from '@/lib/jalali'
import { isInternalUrl, isValidHttpUrl, normalizeBaseUrl } from '@/lib/url'

export interface DeliverResult {
  ok: boolean
  message: string
}

interface DeliverableTask {
  id: string
  title: string
  studentName: string
  studentEmail: string | null
  dueDate: string | null
  items: { id: string; text: string }[]
}

/**
 * ارسال چک‌لیست تکلیف به شاگرد:
 * اگر SMTP تنظیم شده باشد خودکار ایمیل می‌شود،
 * وگرنه پنجره Gmail با متن آماده باز می‌شود (حالت یک‌کلیکی).
 *
 * publicBaseUrl = «آدرس عمومی» از تنظیمات؛ وقتی باشد، لینک‌های شاگرد
 * همیشه از آن ساخته می‌شوند — حتی اگر برنامه از پنل پلتفرم (آدرس داخلی) باز شده باشد.
 */
export async function deliverTask(
  task: DeliverableTask,
  studentToken: string | undefined,
  teacherName: string,
  publicBaseUrl?: string | null
): Promise<DeliverResult> {
  const base =
    publicBaseUrl && isValidHttpUrl(publicBaseUrl) && !isInternalUrl(publicBaseUrl)
      ? normalizeBaseUrl(publicBaseUrl)
      : null

  // اگر نه آدرس عمومی داریم و نه از آدرس عمومی باز شده‌ایم، لینک ایمیل مرده است
  if (!base && typeof window !== 'undefined' && isInternalUrl(window.location.origin)) {
    return {
      ok: false,
      message:
        'آدرس عمومی برنامه تنظیم نشده و برنامه از آدرس داخلی سرور باز است؛ لینک روی گوشی شاگرد باز نمی‌شود. از «تنظیمات ← آدرس عمومی برنامه» آدرس عمومی را تنظیم کن.',
    }
  }

  if (!task.studentEmail) {
    return {
      ok: false,
      message: `برای ${task.studentName} ایمیل ثبت نشده — از بخش «شاگردها» ایمیلش را اضافه کن.`,
    }
  }

  const r = await fetch('/api/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: task.id }),
  })
  const j = (await r.json()) as { sent?: boolean; reason?: string; error?: string }

  if (r.ok && j.sent) {
    return { ok: true, message: `چک‌لیست تکلیف برای ${task.studentName} ایمیل شد.` }
  }

  // آدرس عمومی نبود — سرور هم تشخیص داده که لینک برای شاگرد باز نمی‌شود
  if (j.reason === 'internal-origin') {
    return {
      ok: false,
      message:
        j.error ||
        'آدرس عمومی برنامه تنظیم نشده و لینک برای شاگرد باز نمی‌شود — از «تنظیمات ← آدرس عمومی برنامه» آن را تنظیم کن.',
    }
  }

  if (r.ok && j.reason === 'no-smtp') {
    // لینک همیشه https و از آدرس عمومی ساخته شود تا روی گوشی شاگرد مطمئن باز شود
    const linkBase = base || window.location.origin.replace(/^http:\/\//, 'https://')
    const link = studentToken ? `${linkBase}/?s=${studentToken}` : ''
    const lines = task.items.map((i) => `[  ] ${i.text}`).join('\n')
    const due = task.dueDate ? `مهلت تحویل: ${formatJalaliLong(task.dueDate)}\n\n` : ''
    const body = `سلام ${task.studentName} عزیز،\n\nچک‌لیست تکالیف (${task.title}):\n\n${lines}\n\n${due}از این لینک وارد صفحهٔ تکالیفت شو، هر مورد را که انجام دادی تیک بزن و لینک درایو تکلیفت را همان‌جا بگذار:\n${link}\n\n${teacherName}`
    const subject = `تکالیف کلاس اسپانیایی — ${task.title}`

    window.location.href = `mailto:${task.studentEmail}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`

    await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sentAt: new Date().toISOString(), sentVia: 'manual' }),
    })

    return {
      ok: true,
      message: 'پنجره نوشتن ایمیل باز شد — فقط دکمه Send را بزن. (برای ارسال خودکار، جیمیل را در تنظیمات وصل کن)',
    }
  }

  throw new Error(j.error || 'ارسال ایمیل ناموفق بود')
}
