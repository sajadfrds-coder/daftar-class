import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, canWrite, errorResponse } from '@/lib/rbac'
import { db } from '@/lib/db'
import { driveOutboxStats, listDriveOutbox, drainDriveOutbox } from '@/lib/drive-outbox'
import { parseOutboxAction, retryPatchFor } from '@/lib/drive-bulk-core'
import { safeJson } from '@/lib/request-guard'
import { kickSync } from '@/lib/sync'

/**
 * دور ۷۹ — وضعیت و فهرست صفٔ مقاوم درایو: GET /api/drive-outbox
 *
 * پارامترها:
 *   state — pending | dead | sent (اختیاری؛ بدون آن همهٔ حالت‌ها)
 *   limit — سقف ردیف‌ها (پیش‌فرض ۱۰۰، حداکثر ۳۰۰)
 *
 * خروجی: { jobs: [...], stats: { pending, dead, sentLast7d, oldestPendingMin } }
 * هر ردیف: هدف (studentMirror/studentInbox)، نام شاگرد، تلاش‌ها، تلاشِ بعدی،
 * آخرین خطا و لینکِ نتیجه بعد از موفقیت. تب «درایو» پنل با کلید لایو
 * ['drive-outbox'] (SSE/پُل ۶۰ثانیه‌ای) تازه‌اش را می‌گیرد.
 *
 * مالکیت: استادِ همکار فقط شاگردهای خودش را می‌بیند (owner همه).
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // دور ۸ — دروازهٔ ورود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const stateParam = searchParams.get('state')
    const state =
      stateParam === 'pending' || stateParam === 'dead' || stateParam === 'sent' ? stateParam : undefined
    const limit = Number(searchParams.get('limit') || '100')

    const ownerTeacherId = teacher.role === 'owner' ? undefined : teacher.id
    const owned = ownerTeacherId
      ? await db.student.findMany({ where: { teacherId: ownerTeacherId }, select: { id: true, name: true } })
      : await db.student.findMany({ select: { id: true, name: true } })
    const byId = new Map(owned.map((s) => [s.id, s.name]))
    const visible = ownerTeacherId ? new Set(byId.keys()) : null

    const [jobs, stats] = await Promise.all([listDriveOutbox({ state, limit }), driveOutboxStats()])

    // نام شاگرد + پالایشِ چند-استادی: شاگردِ استادِ دیگر دیده نمی‌شود؛
    // بی‌استاد = مشترک/قدیمی — دیده می‌شود (هم‌قاموسِ drive-exchange/list)
    const rows = jobs.map((j) => ({
      ...j,
      studentName: j.studentId ? (byId.get(j.studentId) ?? null) : null,
    }))
    const filtered = visible ? rows.filter((r) => !r.studentId || visible.has(r.studentId)) : rows

    return NextResponse.json({ jobs: filtered, stats })
  } catch (e) {
    return errorResponse(e)
  }
}

/**
 * دور ۸۰ — کنش‌های صفِ مقاوم درایو: POST /api/drive-outbox
 *
 * بدنهٔ JSON:
 *   { action: 'retry', jobIds: [id…] }  — زنده/فوری‌کردنِ کارهای خاص (مرده یا معلق)
 *   { action: 'retry-all-dead' }          — همهٔ مرده‌ها دوباره فعال می‌شوند
 *   { action: 'purge' }                    — پاک‌شدنِ ردیف‌های مرده از جدول
 *   { action: 'drain' }                   — تخلیهٔ فوریِ صف (بی‌منتظرِ زمان‌بندِ ۵دقیقه‌ای)
 *
 * retry فقط کارهایِ شاگردِ خودِ استادِ غیرمالک را لمس می‌کند (هم‌قاموسِ GET);
 * purge فقط مرده‌هایِ همان دامنه را می‌کُشد. پاسخ همیشه شمارش می‌دهد.
 */
export async function POST(request: Request) {
  // دور ۸ — دروازهٔ ورود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقشِ فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
    const body = await safeJson<Record<string, unknown>>(request).catch(
      () => ({}) as Record<string, unknown>,
    )
    const { action, error: actionError } = parseOutboxAction(body)
    if (!action) return NextResponse.json({ error: actionError }, { status: 400 })

    // دامنهٔ دیدِ استادِ غیرمالک: شاگردهای خودش (+ شاگردهای بی‌استاد مشترک)
    let allowedIds: Set<string> | null = null
    if (teacher.role !== 'owner') {
      const rows = await db.student.findMany({
        where: { OR: [{ teacherId: null }, { teacherId: teacher.id }] },
        select: { id: true },
      })
      allowedIds = new Set(rows.map((r) => r.id))
    }

    // ——— کنش‌ها ———
    if (action.kind === 'drain') {
      const out = await drainDriveOutbox(25)
      return NextResponse.json({ ok: true, drain: out })
    }

    if (action.kind === 'purge') {
      // فقط مرده‌ها؛ ردیف‌های رسیده تاریخچه‌اند و معلق‌ها هنوز شانس دارند
      const whereDead = {
        dead: true,
        ...(allowedIds ? { studentId: { in: [...allowedIds] } } : {}),
      }
      const r = (await db.driveOutbox.deleteMany({ where: whereDead })) as { count: number }
      if ((r?.count ?? 0) > 0) void kickSync()
      return NextResponse.json({ ok: true, purged: r?.count ?? 0 })
    }

    // retry / retry-all-dead — کارهای مرده (یا معلق برای فوری‌کردن) دوباره فعال
    const ids = action.kind === 'retry' ? action.jobIds : null
    const rows = ids
      ? await db.driveOutbox.findMany({ where: { id: { in: ids } }, select: { id: true, studentId: true, attempts: true } })
      : await db.driveOutbox.findMany({ where: { dead: true }, select: { id: true, studentId: true, attempts: true } })
    const now = new Date()
    let retried = 0
    for (const row of rows) {
      // مالکیت: کارِ بی‌شاگرد فقط مالک؛ کارِ شاگردِ استادِ دیگر — لمس نمی‌شود
      if (allowedIds && row.studentId && !allowedIds.has(row.studentId)) continue
      await db.driveOutbox
        .update({
          where: { id: row.id },
          data: retryPatchFor({ id: row.id, attempts: row.attempts ?? 0 }, now),
        })
        .catch(() => {})
      retried++
    }
    if (retried > 0) {
      void kickSync()
      // بلافاصله یک دور تخلیه — استاد نباید ۵ دقیقه برای تلاشِ همین حالا صبر کند
      void drainDriveOutbox(10).catch(() => {})
    }
    return NextResponse.json({ ok: true, retried })
  } catch (e) {
    return errorResponse(e)
  }
}
