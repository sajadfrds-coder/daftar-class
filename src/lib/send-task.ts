'use client'

import { formatJalaliLong } from '@/lib/jalali'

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

  if (r.ok && j.reason === 'no-smtp') {
    const link = studentToken ? `${window.location.origin}/?s=${studentToken}` : ''
    const lines = task.items.map((i) => `[  ] ${i.text}`).join('\n')
    const due = task.dueDate ? `مهلت تحویل: ${formatJalaliLong(task.dueDate)}\n\n` : ''
    const body = `سلام ${task.studentName} عزیز،\n\nچک‌لیست تکالیف (${task.title}):\n\n${lines}\n\n${due}هر مورد را که انجام دادی از این لینک تیک بزن و لینک درایو تکلیفت را همانجا بگذار:\n${link}\n\n${teacherName}`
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
