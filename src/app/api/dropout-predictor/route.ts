import { NextResponse } from 'next/server'
import { predictDropout, formatDropoutSummary } from '@/lib/dropout-predictor'
import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'

/**
 * شناسایی هوشمند ریزش.
 * GET /api/dropout-predictor
 * GET /api/dropout-predictor?format=telegram
 * GET /api/dropout-predictor?level=critical  (فقط بحرانی)
 * GET /api/dropout-predictor?level=high      (بحرانی + بالا)
 *
 * دور ۶۶ (مرحلهٔ ۲۶ نقشهٔ ۱۰۰) — محدودهٔ دادهٔ نقش‌ها: استادِ عادی فقط ریسکِ
 * شاگردهای خودش را می‌بیند؛ نمای کل آموزشگاه فقط برای مالک (و ربات تلگرام).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: پیش‌بینی ریزش فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const { searchParams } = new URL(request.url)
    const format = searchParams.get('format')
    const level = searchParams.get('level')

    const ctx = await teacherContext(request)
    const result = await predictDropout({
      teacherId: ctx.role === 'owner' ? null : ctx.id,
    })

    if (format === 'telegram') {
      return NextResponse.json({ ok: true, text: formatDropoutSummary(result) })
    }

    // فیلتر بر اساس سطح ریسک
    if (level === 'critical') {
      return NextResponse.json({
        ok: true,
        ...result,
        students: result.students.filter((s) => s.riskLevel === 'critical'),
      })
    }
    if (level === 'high') {
      return NextResponse.json({
        ok: true,
        ...result,
        students: result.students.filter((s) => s.riskLevel === 'critical' || s.riskLevel === 'high'),
      })
    }

    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    return errorResponse(e, { scope: 'GET /api/dropout-predictor' })
  }
}
