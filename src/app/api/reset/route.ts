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
    // فاز ۲ (۱۷): پرداخت‌ها و بسته‌ها هم سنگ‌مزار می‌شوند — قبلاً جا افتاده بودند و
    // حذفِ آبشاریِ آن‌ها (همراه شاگرد) در ابر هیچ‌وقت نمی‌نشست.
    const [subIds, itemIds, taskIds, sesIds, stuIds, payIds, pakIds] = await Promise.all([
      db.submission.findMany({ select: { id: true } }),
      db.taskItem.findMany({ select: { id: true } }),
      db.task.findMany({ select: { id: true } }),
      db.session.findMany({ select: { id: true } }),
      db.student.findMany({ select: { id: true } }),
      db.payment.findMany({ select: { id: true } }),
      db.package.findMany({ select: { id: true } }),
    ])
    await entomb('submissions', subIds.map((r) => r.id))
    await entomb('items', itemIds.map((r) => r.id))
    await entomb('tasks', taskIds.map((r) => r.id))
    await entomb('sessions', sesIds.map((r) => r.id))
    await entomb('students', stuIds.map((r) => r.id))
    await entomb('payments', payIds.map((r) => r.id))
    await entomb('packages', pakIds.map((r) => r.id))
    // فاز ۲ (۱۷): رکوردهای مالی صریح حذف می‌شوند (به تکیه بر FK آبشاری نیست تا
    // روی استقرارهای قدیمی که هنوز db:push نگرفته‌اند هم درست کار کند)
    await db.payment.deleteMany()
    await db.package.deleteMany()
    // فاز ۲ (۱۷): فرزندانِ بدونِ FK شاگردها هم پاک می‌شوند — قبلاً بعد از reset
    // یتیم می‌ماندند (نمره/واژگان/امتحان‌شاگرد/پیام‌زمان‌دار — که هنوز شلیک می‌شد!)
    const [attemptIds, studentExamIds, gradeIds, vocabIds, schedIds, todoIds, convIds, memberIds] = await Promise.all([
      db.examAttempt.findMany({ select: { id: true } }),
      db.exam.findMany({ where: { studentId: { not: null } }, select: { id: true } }),
      db.gradeEntry.findMany({ select: { id: true } }),
      db.vocabCard.findMany({ select: { id: true } }),
      db.scheduledMessage.findMany({ select: { id: true } }),
      db.teacherTodo.findMany({ where: { studentId: { not: null } }, select: { id: true } }),
      db.aIConversation.findMany({ select: { id: true } }),
      db.groupMember.findMany({ select: { id: true } }),
    ])
    await Promise.all([
      entomb('attempts', attemptIds.map((r) => r.id)),
      entomb('exams', studentExamIds.map((r) => r.id)),
      entomb('grades', gradeIds.map((r) => r.id)),
      entomb('vocab', vocabIds.map((r) => r.id)),
      entomb('scheduled', schedIds.map((r) => r.id)),
      entomb('todos', todoIds.map((r) => r.id)),
      entomb('conversations', convIds.map((r) => r.id)),
      entomb('members', memberIds.map((r) => r.id)),
    ])
    await db.examAttempt.deleteMany()
    await db.exam.deleteMany({ where: { studentId: { not: null } } })
    await db.gradeEntry.deleteMany()
    await db.vocabCard.deleteMany()
    await db.scheduledMessage.deleteMany()
    await db.teacherTodo.deleteMany({ where: { studentId: { not: null } } })
    await db.aIConversation.deleteMany()
    await db.groupMember.deleteMany()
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
