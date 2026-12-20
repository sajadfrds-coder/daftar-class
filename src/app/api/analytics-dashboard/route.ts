import { NextResponse } from 'next/server'
import { getAnalyticsDashboard, formatAnalyticsSummary } from '@/lib/analytics-dashboard'
import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'

/**
 * داشبورد تحلیلی آموزشی.
 * GET /api/analytics-dashboard
 * GET /api/analytics-dashboard?format=telegram
 *
 * دور ۶۶ (مرحلهٔ ۲۶ نقشهٔ ۱۰۰) — محدودهٔ دادهٔ نقش‌ها: استادِ عادی فقط آمارِ
 * شاگردهای خودش را می‌بیند؛ نمای کل آموزشگاه فقط برای مالک (و ربات تلگرام).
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

    const ctx = await teacherContext(request)
    const dashboard = await getAnalyticsDashboard({
      teacherId: ctx.role === 'owner' ? null : ctx.id,
    })

    if (format === 'telegram') {
      return NextResponse.json({ ok: true, text: formatAnalyticsSummary(dashboard) })
    }

    return NextResponse.json({ ok: true, dashboard })
  } catch (e) {
    return errorResponse(e, { scope: 'GET /api/analytics-dashboard' })
  }
}
