/**
 * صف آفلاین شاگرد — وقتی اینترنت قطع است، تحویل تکلیف محلی ذخیره می‌شود
 * و به‌محض وصل شدن اینترنت، خودکار ارسال می‌شود.
 *
 * فایل‌ها/صداها (باینری) در حالت آفلاین قابل ذخیره نیستند — بقیهٔ داده‌ها بله.
 * تیک‌ها و یادداشت‌ها هم جدا ذخیره می‌شوند (dk-checks-<taskId>) تا با رفرش پاک نشوند.
 */

export interface PendingSubmission {
  token: string
  taskId: string
  itemIds: string[]
  driveLink: string
  note: string
  practiceMinutes?: number
  confidences?: Record<string, number>
  savedAt: number
}

const PREFIX = 'dk-offline-'

export function savePendingSubmission(p: Omit<PendingSubmission, 'savedAt'>): void {
  try {
    localStorage.setItem(PREFIX + p.taskId, JSON.stringify({ ...p, savedAt: Date.now() }))
  } catch { /* localStorage پر است */ }
}

export function removePendingSubmission(taskId: string): void {
  try {
    localStorage.removeItem(PREFIX + taskId)
  } catch { /* بی‌اهمیت */ }
}

export function listPendingSubmissions(): PendingSubmission[] {
  const out: PendingSubmission[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith(PREFIX)) continue
      try {
        const raw = localStorage.getItem(key)
        if (!raw) continue
        out.push(JSON.parse(raw) as PendingSubmission)
      } catch { /* خراب — بی‌اهمیت */ }
    }
  } catch { /* بی‌اهمیت */ }
  return out
}

/** شمارش تحویل‌های در صف (بدون خواندن کامل) */
export function listPendingCount(): number {
  let n = 0
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && key.startsWith(PREFIX)) n += 1
    }
  } catch { /* بی‌اهمیت */ }
  return n
}

/** ارسال همهٔ تحویل‌های در صف — هر کدام موفق شد از صف حذف می‌شود */
export async function flushPendingSubmissions(): Promise<number> {
  const list = listPendingSubmissions()
  let ok = 0
  for (const p of list) {
    try {
      const form = new FormData()
      form.append('token', p.token)
      form.append('taskId', p.taskId)
      form.append('itemIds', p.itemIds.join(','))
      form.append('driveLink', p.driveLink || '')
      form.append('note', p.note || '')
      if (p.practiceMinutes && p.practiceMinutes > 0) {
        form.append('practiceMinutes', String(Math.min(600, p.practiceMinutes)))
      }
      if (p.confidences && Object.keys(p.confidences).length > 0) {
        form.append('confidences', JSON.stringify(p.confidences))
      }
      const r = await fetch('/api/student-view/submit', { method: 'POST', body: form })
      if (r.ok) {
        removePendingSubmission(p.taskId)
        ok += 1
      }
    } catch {
      // هنوز آفلاین — در صف می‌ماند
    }
  }
  return ok
}

// ——— تیک‌ها و خودارزیابی‌ها — محلی ذخیره می‌شوند تا با رفرش پاک نشوند —

export function saveChecks(taskId: string, itemIds: string[], confidences: Record<string, number>): void {
  try {
    localStorage.setItem(`dk-checks-${taskId}`, JSON.stringify({ itemIds, confidences }))
  } catch { /* بی‌اهمیت */ }
}

export function loadChecks(taskId: string): { itemIds: string[]; confidences: Record<string, number> } | null {
  try {
    const raw = localStorage.getItem(`dk-checks-${taskId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { itemIds: string[]; confidences: Record<string, number> }
    if (!Array.isArray(parsed.itemIds)) return null
    return parsed
  } catch {
    return null
  }
}

export function clearChecks(taskId: string): void {
  try {
    localStorage.removeItem(`dk-checks-${taskId}`)
  } catch { /* بی‌اهمیت */ }
}
