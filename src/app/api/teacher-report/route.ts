import { NextResponse } from 'next/server'
import { getTeacherReport, formatTeacherReportSummary } from '@/lib/teacher-report'

/**
 * گزارش عملکرد استاد.
 * GET /api/teacher-report?teacherId=<id>
 * GET /api/teacher-report?teacherId=<id>&format=telegram
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const teacherId = searchParams.get('teacherId') || null
    const format = searchParams.get('format')

    const report = await getTeacherReport(teacherId)

    if (format === 'telegram') {
      return NextResponse.json({ ok: true, text: formatTeacherReportSummary(report) })
    }

    return NextResponse.json({ ok: true, report })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
