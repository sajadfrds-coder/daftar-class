import { teacherContext, canManageOrg, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { seedIfEmpty } from '@/lib/seed'
import { setSetting } from '@/lib/settings'
import { entomb } from '@/lib/tombstones'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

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
    const body = await safeJson<Record<string, any>>(request).catch(() => ({} as Record<string, any>))
    const mode = body.mode === 'wipe' ? 'wipe' : 'reseed'

    // فاز ۲ (۱۲) — بازنشانی اتمی شد: جمعِ شناسه‌ها + سنگ‌مزارها + همهٔ حذف‌ها در
    // «یک تراکنش» انجام می‌شود — قبلاً اگر وسط راه خطا می‌خورد، دیتابیس نیمه‌پاک
    // می‌ماند (مثلاً شاگردها رفته بودند ولی تکالیف یتیم مانده بودند).
    // seedIfEmpty عمداً بیرونِ تراکنش است: کلاینتِ سراسری db است و داخل تراکنشِ
    // SQLite قفل می‌شد.
    await db.$transaction(async (tx) => {
      // دور ۳ — حذف انبوه هم با سنگ‌مزار می‌پیچد تا ابر این رکوردها را احیا نکند
      // فاز ۲ (۱۷): پرداخت‌ها و بسته‌ها هم سنگ‌مزار می‌شوند — قبلاً جا افتاده بودند و
      // حذفِ آبشاریِ آن‌ها (همراه شاگرد) در ابر هیچ‌وقت نمی‌نشست.
      const [subIds, itemIds, taskIds, sesIds, stuIds, payIds, pakIds] = await Promise.all([
        tx.submission.findMany({ select: { id: true } }),
        tx.taskItem.findMany({ select: { id: true } }),
        tx.task.findMany({ select: { id: true } }),
        tx.session.findMany({ select: { id: true } }),
        tx.student.findMany({ select: { id: true } }),
        tx.payment.findMany({ select: { id: true } }),
        tx.package.findMany({ select: { id: true } }),
      ])
      await entomb('submissions', subIds.map((r) => r.id), tx)
      await entomb('items', itemIds.map((r) => r.id), tx)
      await entomb('tasks', taskIds.map((r) => r.id), tx)
      await entomb('sessions', sesIds.map((r) => r.id), tx)
      await entomb('students', stuIds.map((r) => r.id), tx)
      await entomb('payments', payIds.map((r) => r.id), tx)
      await entomb('packages', pakIds.map((r) => r.id), tx)
      // فاز ۲ (۱۷): رکوردهای مالی صریح حذف می‌شوند (به تکیه بر FK آبشاری نیست تا
      // روی استقرارهای قدیمی که هنوز db:push نگرفته‌اند هم درست کار کند)
      await tx.payment.deleteMany()
      await tx.package.deleteMany()
      // فاز ۲ (۱۷): فرزندانِ بدونِ FK شاگردها هم پاک می‌شوند — قبلاً بعد از reset
      // یتیم می‌ماندند (نمره/واژگان/امتحان‌شاگرد/پیام‌زمان‌دار — که هنوز شلیک می‌شد!)
      const [attemptIds, studentExamIds, gradeIds, vocabIds, schedIds, todoIds, convIds, memberIds] = await Promise.all([
        tx.examAttempt.findMany({ select: { id: true } }),
        tx.exam.findMany({ where: { studentId: { not: null } }, select: { id: true } }),
        tx.gradeEntry.findMany({ select: { id: true } }),
        tx.vocabCard.findMany({ select: { id: true } }),
        tx.scheduledMessage.findMany({ select: { id: true } }),
        tx.teacherTodo.findMany({ where: { studentId: { not: null } }, select: { id: true } }),
        tx.aIConversation.findMany({ select: { id: true } }),
        tx.groupMember.findMany({ select: { id: true } }),
      ])
      await Promise.all([
        entomb('attempts', attemptIds.map((r) => r.id), tx),
        entomb('exams', studentExamIds.map((r) => r.id), tx),
        entomb('grades', gradeIds.map((r) => r.id), tx),
        entomb('vocab', vocabIds.map((r) => r.id), tx),
        entomb('scheduled', schedIds.map((r) => r.id), tx),
        entomb('todos', todoIds.map((r) => r.id), tx),
        entomb('conversations', convIds.map((r) => r.id), tx),
        entomb('members', memberIds.map((r) => r.id), tx),
      ])
      await tx.examAttempt.deleteMany()
      await tx.exam.deleteMany({ where: { studentId: { not: null } } })
      await tx.gradeEntry.deleteMany()
      await tx.vocabCard.deleteMany()
      await tx.scheduledMessage.deleteMany()
      await tx.teacherTodo.deleteMany({ where: { studentId: { not: null } } })
      await tx.aIConversation.deleteMany()
      await tx.groupMember.deleteMany()
      await tx.submission.deleteMany()
      await tx.taskItem.deleteMany()
      await tx.task.deleteMany()
      await tx.session.deleteMany()
      await tx.student.deleteMany()
      await tx.setting.deleteMany({ where: { key: 'seeded' } })
    })

    if (mode === 'wipe') {
      // فاز ۲ (۱۵) — بعد از «پاک‌سازی» دادهٔ نمونه نباید برگردد: پرچمِ seeded ست
      // می‌شود وگرنه بالاآمدنِ بعدی سرور (seed در instrumentation) یا اولین Poll
      // دوباره شاگردهای نمونه می‌ساخت و پاک‌سازیِ انتخابیِ استاد بی‌اثر می‌شد.
      // دور ۶۵ — مهرِ lastResetAt هم می‌خورد تا «پاک‌سازیِ عمدیِ اخیر» را از
      // «بازیافت سندباکس» تشخیص بدهیم: بازیابیِ خودکارِ دور ۶۵ پنجرهٔ ۱۴روزه‌ای
      // دیتابیسِ بذرِ تازهٔ بعد از reset را بازیابی نمی‌کند (خواستهٔ استاد است).
      await setSetting('seeded', { wipe: true })
      await setSetting('lastResetAt', new Date().toISOString()).catch(() => {})
    } else {
      await seedIfEmpty()
    }

    return NextResponse.json({ ok: true, mode })
  } catch (e) {
    console.error('POST /api/reset error', e)
    return NextResponse.json({ error: 'بازنشانی ناموفق بود' }, { status: 500 })
  }
}
