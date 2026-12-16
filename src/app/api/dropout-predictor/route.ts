import { NextResponse } from 'next/server'
import { predictDropout, formatDropoutSummary } from '@/lib/dropout-predictor'
import { teacherOnly } from '@/lib/rbac'

/**
 * شناسایی هوشمند ریزش.
 * GET /api/dropout-predictor
 * GET /api/dropout-predictor?format=telegram
 * GET /api/dropout-predictor?level=critical  (فقط بحرانی)
 * GET /api/dropout-predictor?level=high      (بحرانی + بالا)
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

    const result = await predictDropout()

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
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
