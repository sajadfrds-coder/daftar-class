import { NextResponse } from 'next/server'
import { studentDriveStatuses, studentDriveAvailable, getTeacherDriveEmail } from '@/lib/student-drive'

/**
 * وضعیت اتصال گوگل درایوِ همهٔ شاگردها — برای پنل استاد (نسخهٔ ۱۵).
 * GET /api/student-drive/status
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  try {
    const [available, teacherEmail, students] = await Promise.all([
      studentDriveAvailable(),
      getTeacherDriveEmail(),
      studentDriveStatuses(),
    ])
    return NextResponse.json({
      available,
      teacherEmail,
      students,
    })
  } catch (e) {
    console.error('GET /api/student-drive/status error', e)
    return NextResponse.json({ error: 'خطا در دریافت وضعیت درایوها' }, { status: 500 })
  }
}
