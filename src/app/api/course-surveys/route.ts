import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { courseSurveyReport } from '@/lib/course-survey'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * دور ۴۱ — نظرسنجی‌های ثبت‌نام دوره (گزارش پنل استاد):
 *   GET /api/course-surveys  → آمار + فهرست تازه‌ترین نظرسنجی‌ها
 * فقط برای استادِ واردشده.
 */
export async function GET(request: Request) {
  try {
    const deny = await teacherOnly(request)
    if (deny) return deny
    const rep = await courseSurveyReport()
    return NextResponse.json({
      stats: rep.stats,
      items: rep.items.map((x) => ({
        id: x.id,
        studentName: x.studentName,
        context: x.context,
        refTitle: x.refTitle,
        rating: x.rating,
        comment: x.comment,
        createdAt: x.createdAt.toISOString(),
        answeredAt: x.answeredAt ? x.answeredAt.toISOString() : null,
      })),
    })
  } catch (e) {
    console.error('GET /api/course-surveys error', e)
    return NextResponse.json({ error: 'گزارش نظرسنجی‌های ثبت‌نام ناموفق بود' }, { status: 500 })
  }
}
