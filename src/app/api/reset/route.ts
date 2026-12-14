import { teacherContext, canManageOrg, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { seedIfEmpty } from '@/lib/seed'
import { setSetting } from '@/lib/settings'
import { entomb } from '@/lib/tombstones'

export async function POST(request: Request) {
    // دور ۲۲ (P0): بازنشانیِ کل داده‌های «همهٔ استادها» فقط برای مالک آموزشگاه مجاز است —
    // قبلاً هر استادی (حتی فقط‌خواندن) می‌توانست کل شاگردهای آموزشگاه را پاک کند
    let ctx
    try {
      ctx = await teacherContext(request)
    } catch {
      return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
    }
    if (!canManageOrg(ctx.role)) {
      return NextResponse.json({ error: 'بازنشانی کل داده‌ها فقط برای مالک آموزشگاه ممکن است' }, { status: 403 })
    }
  try {
    const body = await request.json().catch(() => ({}))
    const mode = body.mode === 'wipe' ? 'wipe' : 'reseed'

    // دور ۳ — حذف انبوه هم با سنگ‌مزار می‌پیچد تا ابر این رکوردها را احیا نکند
    const [subIds, itemIds, taskIds, sesIds, stuIds] = await Promise.all([
      db.submission.findMany({ select: { id: true } }),
      db.taskItem.findMany({ select: { id: true } }),
      db.task.findMany({ select: { id: true } }),
      db.session.findMany({ select: { id: true } }),
      db.student.findMany({ select: { id: true } }),
    ])
    await entomb('submissions', subIds.map((r) => r.id))
    await entomb('items', itemIds.map((r) => r.id))
    await entomb('tasks', taskIds.map((r) => r.id))
    await entomb('sessions', sesIds.map((r) => r.id))
    await entomb('students', stuIds.map((r) => r.id))
    await db.submission.deleteMany()
    await db.taskItem.deleteMany()
    await db.task.deleteMany()
    await db.session.deleteMany()
    await db.student.deleteMany()
    await db.setting.deleteMany({ where: { key: 'seeded' } })

    if (mode === 'reseed') {
      await seedIfEmpty()
    }

    return NextResponse.json({ ok: true, mode })
  } catch (e) {
    console.error('POST /api/reset error', e)
    return NextResponse.json({ error: 'بازنشانی ناموفق بود' }, { status: 500 })
  }
}
