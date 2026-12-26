import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'
import { db } from '@/lib/db'
import { driveOutboxStats, listDriveOutbox } from '@/lib/drive-outbox'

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
