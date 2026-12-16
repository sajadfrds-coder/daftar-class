import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { getStudent360 } from '@/lib/student-360'

/**
 * پروندهٔ جامع زبان‌آموز (Student 360).
 * GET /api/student-360?studentId=<id>
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny

  try {
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')
    if (!studentId) {
      return NextResponse.json({ error: 'studentId الزامی است' }, { status: 400 })
    }
    const data = await getStudent360(studentId)
    if (!data) {
      return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, student: data })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'خطای دریافت پرونده'
    console.error('GET /api/student-360 error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
