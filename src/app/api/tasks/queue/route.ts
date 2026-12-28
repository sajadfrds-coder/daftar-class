import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, canWrite, errorResponse } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'
import { kickSync } from '@/lib/sync'
import { db } from '@/lib/db'
import {
  listGradingQueue,
  bulkCheckTasks,
  bulkReturnTasks,
  allowedStudentIdsFor,
  parseQueueAction,
} from '@/lib/grading-queue'

/**
 * دور ۸۱ — صفٔ بازبینی استاد
 *
 * GET  /api/tasks/queue
 *   همهٔ تحویل‌های بی‌بازبینی (status=submitted)، قدیمی‌ترین اول، با سنِ انتظار
 *   (fresh/warm/aging/stale)، نوبت تحویل، نشانِ برگشتیِ قبلی، لینک‌های درایو
 *   و آمارِ کلی (کل، کهنه‌ها، قدیمی‌ترین).
 *   مالکیت: استادِ همکار فقط تحویل‌های شاگردِ خودش را می‌بیند (هم‌قاموس صفٔ درایو).
 *
 * POST /api/tasks/queue
 *   بدنه: { action: 'check'|'return', taskIds: [..], note?, notify? }
 *   check  → بررسی‌شدنِ گروهی (بدون نمرهٔ فردی) + اعلان تلگرامِ شاگرد
 *   return → برگشت برای اصلاح: وضعیت pending، returnedAt/revisionNote،
 *            اعلان تلگرام با یادداشت، شاگرد در وب بنرِ اصلاح می‌بیند.
 *   حداکثر ۵۰ تکلیف در هر کنش؛ مالکیتِ شاگرد رعایت می‌شود؛ اعلان fail-soft.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    const { rows, stats } = await listGradingQueue()
    // پالایشِ چند-استادی برای استادِ غیرمالک — هم‌قاموسِ drive-outbox:
    // شاگردِ استادِ دیگر دیده نمی‌شود؛ بی‌استاد = مشترک — دیده می‌شود
    if (teacher.role !== 'owner') {
      const owned = await allowedStudentIdsFor(teacher.id)
      const visible = owned ?? new Set<string>()
      const filtered = rows.filter((r) => !r.studentId || visible.has(r.studentId))
      const stats2 = {
        ...stats,
        total: filtered.length,
        staleCount: filtered.filter((r) => r.ageLevel === 'stale').length,
        oldestAgeMin: filtered.length > 0 ? filtered[0].ageMin : null,
        oldestAgeLabel: filtered.length > 0 ? filtered[0].ageLabel : null,
        returnedCount: filtered.filter((r) => r.everReturned).length,
      }
      return NextResponse.json({ rows: filtered, stats: stats2 })
    }
    return NextResponse.json({ rows, stats })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقشِ فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
    const body = await safeJson<Record<string, unknown>>(request).catch(() => ({}))
    const parsed = parseQueueAction(body)
    if (!parsed.ok || !parsed.action || !parsed.taskIds) {
      return NextResponse.json({ error: parsed.error ?? 'بدنهٔ نامعتبر' }, { status: 400 })
    }
    const allowed = await allowedStudentIdsFor(teacher.role === 'owner' ? null : teacher.id)
    const result =
      parsed.action === 'check'
        ? await bulkCheckTasks(parsed.taskIds, allowed, parsed.notify !== false)
        : await bulkReturnTasks(parsed.taskIds, parsed.note ?? null, allowed, parsed.notify !== false)
    if (result.done.length > 0) void kickSync()
    return NextResponse.json({
      ok: true,
      done: result.done,
      doneCount: result.done.length,
      skipped: result.skipped,
    })
  } catch (e) {
    return errorResponse(e)
  }
}
