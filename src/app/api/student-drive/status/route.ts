import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { studentDriveStatuses, studentDriveAvailable, getTeacherDriveEmail } from '@/lib/student-drive'

/**
 * وضعیت اتصال گوگل درایوِ همهٔ شاگردها — برای پنل استاد (نسخهٔ ۱۵).
 * GET /api/student-drive/status
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    // مرحلهٔ ۱۰ ممیزی (P1) — فید وضعیتِ درایو فقط شاگردهای خودِ استاد (owner همه)
    const teacher = await teacherContext(request)
    const [available, teacherEmail, students] = await Promise.all([
      studentDriveAvailable(),
      getTeacherDriveEmail(),
      studentDriveStatuses({ teacherId: teacher.role === 'owner' ? undefined : teacher.id }),
    ])
    return NextResponse.json({
      available,
      teacherEmail,
      students,
    })
  } catch (e) {
    return errorResponse(e)
  }
}
