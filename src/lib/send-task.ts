'use client'

import { formatJalaliLong } from '@/lib/jalali'
import { isInternalUrl } from '@/lib/url'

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
 */
export async function deliverTask(
  task: DeliverableTask,
  studentToken: string | undefined,
  teacherName: string
): Promise<DeliverResult> {
  // اگر برنامه از آدرسی باز شده باشد که روی گوشی شاگرد باز نمی‌شود
  // (localhost یا آدرس داخلی سرور مثل ...-vpc.fcapp.run)،
  // لینک داخل ایمیل مرده است — قبل از ارسال جلویش را می‌گیریم
  if (typeof window !== 'undefined' && isInternalUrl(window.location.origin)) {
    return {
      ok: false,
      message:
        'الان برنامه از آدرس داخلی سرور باز است؛ لینکی که برای شاگرد می‌رود روی گوشی او باز نمی‌شود. برنامه را از آدرس عمومی (لینک پیش‌نمایش) در مرورگر خودت باز کن و دوباره ارسال بزن.',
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
        'آدرس برنامه داخلی است و لینک برای شاگرد باز نمی‌شود — از آدرس عمومی (پیش‌نمایش) ارسال کن.',
    }
  }

  if (r.ok && j.reason === 'no-smtp') {
    // لینک همیشه با https ساخته شود تا روی گوشی شاگرد مطمئن باز شود
    const httpsOrigin = window.location.origin.replace(/^http:\/\//, 'https://')
    const link = studentToken ? `${httpsOrigin}/?s=${studentToken}` : ''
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
