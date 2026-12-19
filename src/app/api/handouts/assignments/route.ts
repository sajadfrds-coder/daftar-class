import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, assertOwnedStudent, audit, errorResponse, HttpError } from '@/lib/rbac'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * تخصیص جزوه به شاگرد (نسخهٔ ۹)
 *
 * POST /api/handouts/assignments  {handoutId, studentId, status}
 *   status: 'active'  → این جزوه به این شاگرد تدریس شده (در فیدبک AI او فعال می‌شود)
 *          'blocked'  → استاد صریحاً خارج کرده (حتی اگر با جلساتش هم‌پوشانی داشته باشد)
 *          'none'     → حذف تخصیص (اگر با جلساتش هم‌پوشانی داشته باشد، «استنباطی» برمی‌گردد)
 */

export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await safeJson<Record<string, any>>(request)
    const handoutId = String(body.handoutId || '')
    const studentId = String(body.studentId || '')
    const status = String(body.status || '')
    if (!handoutId || !studentId) throw new HttpError(400, 'جزوه و شاگرد را انتخاب کن')
    if (!['active', 'blocked', 'none'].includes(status)) throw new HttpError(400, 'وضعیت نامعتبر است')

    const [handout, student] = await Promise.all([
      db.handout.findUnique({ where: { id: handoutId }, select: { id: true, title: true, teacherId: true } }),
      db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true } }),
    ])
    if (!handout) throw new HttpError(404, 'جزوه پیدا نشد')
    if (!student) throw new HttpError(404, 'شاگرد پیدا نشد')
    if (handout.teacherId && handout.teacherId !== teacher.id && teacher.role !== 'owner')
      throw new HttpError(404, 'جزوه پیدا نشد')
    // مرحلهٔ ۱۰ ممیزی (P1) — شاگردِ استادِ دیگر ۴۰۴؛ قبلاً فقط چکِ «وجود» بود نه مالکیت
    await assertOwnedStudent(teacher, studentId)

    if (status === 'none') {
      const removed = await db.handoutAssignment.findMany({ where: { handoutId, studentId }, select: { id: true } })
      await entomb('handoutAssignments', removed.map((r) => r.id))
      await db.handoutAssignment.deleteMany({ where: { handoutId, studentId } })
    } else {
      await db.handoutAssignment.upsert({
        where: { studentId_handoutId: { studentId, handoutId } },
        update: { status, source: 'teacher' },
        create: { studentId, handoutId, status, source: 'teacher' },
      })
    }

    await audit({
      actor: teacher,
      action: 'handout_assign',
      entity: 'HandoutAssignment',
      entityId: handoutId,
      detail: `${handout.title} → ${student.name}: ${status}`,
    })
    void kickSync() // سینک فوری: تخصیص جزوه به نمونهٔ دیگر می‌رود
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
