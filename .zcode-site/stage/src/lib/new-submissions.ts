'use client'

/**
 * نشانگر «تحویلهای جدید» برای استاد:
 * چند تکلیف از آخرین باری که استاد تب تکالیف را باز کرده، تازه تحویل داده شده؟
 * آخرین بازدید در localStorage ذخیره می‌شود — مخصوص مرورگر خود استاد.
 */

import type { TaskDTO } from '@/lib/types'

const KEY = 'dk-last-seen-tasks'

export function readLastSeen(): number {
  try {
    const v = localStorage.getItem(KEY)
    if (v) {
      const n = parseInt(v, 10)
      if (!Number.isNaN(n) && n > 0) return n
    }
    // اولین بار: از همین لحظه شروع می‌شماریم تا «جدید»های غیرواقعی نشان داده نشود
    const now = Date.now()
    localStorage.setItem(KEY, String(now))
    return now
  } catch {
    return Date.now()
  }
}

export function writeLastSeen(ts: number): void {
  try {
    localStorage.setItem(KEY, String(ts))
  } catch {
    /* حافظهٔ مرورگر در دسترس نیست — بی‌خیال */
  }
}

/** تعداد تحویلهایی که بعد از lastSeen رسیده‌اند و هنوز بررسی نشده‌اند */
export function countNewSubmissions(tasks: TaskDTO[], lastSeen: number): number {
  let n = 0
  for (const t of tasks) {
    if (t.status === 'submitted' && t.submission && t.submission.submittedAt) {
      if (new Date(t.submission.submittedAt).getTime() > lastSeen) n++
    }
  }
  return n
}
