import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'
import { buildTaskTimeline } from '@/lib/grading-queue'

/**
 * دور ۸۱ — خط زمانیِ کاملِ یک تکلیف: GET /api/tasks/[id]/timeline
 *
 * همهٔ رویدادهای زندگیِ تکلیف در یک نمای مرتبِ نزولی:
 *   • ساخته‌شدن و ویرایش‌ها (TaskEdit)
 *   • تحویل‌ها و بایگانیِ نوبت‌های قبلی (Submission + SubmissionHistory)
 *   • بازگشت برای اصلاح (returnedAt/revisionNote)
 *   • بررسی و کیفیت (checkedAt/quality)
 *   • دفتر کل مبادلهٔ درایو: دریافتی‌ها و ارسالی‌ها (DriveExchange)
 *   • آینه‌های معلق/مردهٔ صفٔ درایو (DriveOutbox)
 *
 * مالکیت: استادِ همکار فقط تکلیفِ شاگردِ خودش را می‌بیند.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    const { id } = await params
    if (!id || id.length > 64) {
      return NextResponse.json({ error: 'شناسهٔ تکلیف نامعتبر است' }, { status: 400 })
    }

    // مالکیت — پیش از ساختنِ خط زمانی
    if (teacher.role !== 'owner') {
      const task = await dbTaskStudent(id)
      if (!task) {
        return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
      }
      if (task.studentTeacherId !== null && task.studentTeacherId !== teacher.id) {
        return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
      }
    }

    const events = await buildTaskTimeline(id)
    if (!events) {
      return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
    }
    return NextResponse.json({ events })
  } catch (e) {
    return errorResponse(e)
  }
}

async function dbTaskStudent(taskId: string): Promise<{ studentTeacherId: string | null } | null> {
  const { db } = await import('@/lib/db')
  const row = await db.task.findUnique({
    where: { id: taskId },
    select: { student: { select: { teacherId: true } } },
  })
  if (!row) return null
  return { studentTeacherId: row.student?.teacherId ?? null }
}
