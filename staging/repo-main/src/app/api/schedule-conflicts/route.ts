import { NextResponse } from 'next/server'
import { checkSessionConflict, scanDayConflicts, scanWeekConflicts, suggestAlternativeTimes, formatConflictWarning } from '@/lib/schedule-conflicts'
import { teacherOnly, teacherContext, assertOwnedStudent, errorResponse } from '@/lib/rbac'

/**
 * تشخیص تداخل زمانی کلاس‌ها.
 * GET /api/schedule-conflicts?studentId=<id>&date=<ISO>&duration=<min>
 * GET /api/schedule-conflicts?scanDay=<ISO>
 * GET /api/schedule-conflicts?scanWeek=1
 * GET /api/schedule-conflicts?suggest=1&studentId=<id>&date=<ISO>&duration=<min>
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: تداخل زمانیِ کلاس‌ها فقط برای استادِ واردشده (ادغام PR قبل از merge)
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')
    // مرحلهٔ ۱۰ ممیزی (P1) — دادهٔ شاگردِ استادِ دیگر → 404
    if (studentId) {
      const teacher = await teacherContext(request)
      await assertOwnedStudent(teacher, studentId)
    }
    const dateStr = searchParams.get('date')
    const duration = parseInt(searchParams.get('duration') || '60', 10)
    const scanDay = searchParams.get('scanDay')
    const scanWeek = searchParams.get('scanWeek')
    const suggest = searchParams.get('suggest')
    const teacherId = searchParams.get('teacherId')

    // پیشنهاد زمان جایگزین
    if (suggest && studentId && dateStr) {
      const date = new Date(dateStr)
      const suggestions = await suggestAlternativeTimes(studentId, date, duration, teacherId || undefined)
      return NextResponse.json({ ok: true, suggestions: suggestions.map((d) => d.toISOString()) })
    }

    // اسکن هفته
    if (scanWeek) {
      const result = await scanWeekConflicts()
      return NextResponse.json({ ok: true, ...result })
    }

    // اسکن روز
    if (scanDay) {
      const result = await scanDayConflicts(new Date(scanDay))
      return NextResponse.json({ ok: true, ...result })
    }

    // بررسی تداخل برای جلسهٔ جدید
    if (studentId && dateStr) {
      const date = new Date(dateStr)
      const excludeSessionId = searchParams.get('excludeSessionId') || undefined
      const result = await checkSessionConflict(studentId, date, duration, excludeSessionId, teacherId)
      const warning = formatConflictWarning(result)
      return NextResponse.json({ ok: true, ...result, warning })
    }

    return NextResponse.json({ error: 'studentId و date الزامی هستند (یا scanDay/scanWeek)' }, { status: 400 })
  } catch (e) {
    return errorResponse(e)
  }
}
