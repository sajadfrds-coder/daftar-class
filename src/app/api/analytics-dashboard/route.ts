import { NextResponse } from 'next/server'
import { getAnalyticsDashboard, formatAnalyticsSummary } from '@/lib/analytics-dashboard'
import { teacherOnly } from '@/lib/rbac'

/**
 * داشبورد تحلیلی آموزشی.
 * GET /api/analytics-dashboard
 * GET /api/analytics-dashboard?format=telegram
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: داشبورد تحلیلی فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const { searchParams } = new URL(request.url)
    const format = searchParams.get('format')

    const dashboard = await getAnalyticsDashboard()

    if (format === 'telegram') {
      return NextResponse.json({ ok: true, text: formatAnalyticsSummary(dashboard) })
    }

    return NextResponse.json({ ok: true, dashboard })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
