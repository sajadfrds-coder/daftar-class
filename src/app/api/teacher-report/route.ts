import { NextResponse } from 'next/server'
import { getTeacherReport, formatTeacherReportSummary } from '@/lib/teacher-report'
import { teacherOnly, teacherContext } from '@/lib/rbac'

/**
 * گزارش عملکرد استاد.
 * GET /api/teacher-report?teacherId=<id>
 * GET /api/teacher-report?teacherId=<id>&format=telegram
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: گزارش عملکرد فقط برای استادِ واردشده (ادغام PR قبل از merge)
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const { searchParams } = new URL(request.url)
    const format = searchParams.get('format')
    // اپدیت فوق‌سنگین — IDOR بسته شد: قبلاً هر استادی می‌توانست گزارشِ استاد دیگر یا
    // کلِ سازمان را بخواهد؛ حالا غیرمالک فقط گزارشِ خودش را می‌بیند
    const ctx = await teacherContext(request)
    const wanted = searchParams.get('teacherId') || null
    const teacherId = ctx.role === 'owner' ? wanted : (wanted && wanted !== ctx.id ? null : ctx.id)
    if (ctx.role !== 'owner' && wanted && wanted !== ctx.id) {
      return NextResponse.json({ error: 'گزارش استاد دیگر مجاز نیست' }, { status: 403 })
    }

    const report = await getTeacherReport(teacherId)

    if (format === 'telegram') {
      return NextResponse.json({ ok: true, text: formatTeacherReportSummary(report) })
    }

    return NextResponse.json({ ok: true, report })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
