import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { computeGamify } from '@/lib/gamify'
import { persianMonthStart } from '@/lib/jalali'
import { getBotUsername, autoSyncThrottled } from '@/lib/telegram'
import { verifyFamilyPublicId } from '@/lib/family'
import type { ParentChildData, ParentViewData, ParentTelegramInfo } from '@/lib/types'

/** پاسخ این مسیر شخصیِ والدین است (توکن در URL) — هرگز کش نشود */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * صفحهٔ والدین — فقط‌خواندنی.
 *  ?p=<parentToken> → گزارش یک فرزند
 *  ?f=<familyKey>   → گزارش همهٔ فرزندان یک خانواده
 */
async function buildChild(studentId: string, teacherName: string): Promise<ParentChildData | null> {
  // فقط فیلدهایی که صفحهٔ والدین رندر می‌کند — نه کل رکوردها
  // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — دو مشکل با هم رفع شد:
  //  ۱) آمار (sessionCount/totalHours/canceledCount) روی نتیجهٔ take:20 حساب
  //     می‌شد → شاگردی با بیش از ۲۰ جلسه همیشه «۲۰ جلسه» می‌ دید و والدین فکر
  //     می‌کردند پیشرفت متوقف شده. آمار حالا با _count گروهی دقیق است.
  //  ۲) لیست جلسات همچنان ۲۰ تای اخیر (نمایش) — ولی از همان کوئری آمار جدا.
  const [student, sessionAgg] = await Promise.all([
    db.student.findUnique({
      where: { id: studentId },
      select: {
        name: true,
        level: true,
        monthlyGoalMinutes: true,
        sessions: {
          orderBy: { date: 'desc' },
          take: 20,
          select: { date: true, durationMin: true, topics: true, status: true },
        },
        tasks: {
          orderBy: { createdAt: 'desc' },
          select: {
            title: true,
            status: true,
            dueDate: true,
            submission: { select: { quality: true, feedback: true, submittedAt: true, practiceSeconds: true } },
          },
        },
      },
    }),
    db.session.aggregate({
      where: { studentId, status: { not: 'canceled' } },
      _count: { _all: true },
    }),
  ])
  if (!student) return null
  const canceledCount = await db.session.count({ where: { studentId, status: 'canceled' } })

  const heldSessions = student.sessions.filter((s) => s.status !== 'canceled')
  const qualities = student.tasks
    .map((t) => t.submission?.quality)
    .filter((q): q is number => typeof q === 'number')

  // امتیز و زنجیره (گیمیفیکیشن)
  const gamify = computeGamify(
    student.tasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate?.toISOString() ?? null,
      submission: t.submission
        ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality }
        : null,
    }))
  )

  // تمرین این ماه شمسی
  const monthStart = persianMonthStart(new Date())
  const monthPracticeMinutes = Math.round(
    student.tasks
      .filter((t) => t.submission && new Date(t.submission.submittedAt) >= monthStart)
      .reduce((sum, t) => sum + (t.submission?.practiceSeconds ?? 0), 0) / 60
  )

  return {
    name: student.name,
    level: student.level,
    teacherName,
    stats: {
      // دور ۳۱ — شمارش‌ها از aggregate دقیق (نه سقفِ take:20)
      sessionCount: sessionAgg._count._all,
      totalHours: Math.round((heldSessions.reduce((sum, s) => sum + s.durationMin, 0) / 60) * 10) / 10,
      canceledCount: canceledCount,
      taskCount: student.tasks.length,
      submittedCount: student.tasks.filter((t) => t.status !== 'pending').length,
      pendingCount: student.tasks.filter((t) => t.status === 'pending').length,
      avgQuality: qualities.length
        ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
        : null,
      monthPracticeMinutes,
      monthlyGoalMinutes: student.monthlyGoalMinutes,
      points: gamify.points,
      streakDays: gamify.streakDays,
    },
    sessions: student.sessions.map((s) => ({
      date: s.date.toISOString(),
      durationMin: s.durationMin,
      topics: s.topics,
      status: s.status,
    })),
    tasks: student.tasks.map((t) => ({
      title: t.title,
      dueDate: t.dueDate?.toISOString() ?? null,
      status: t.status as ParentChildData['tasks'][number]['status'],
      quality: t.submission?.quality ?? null,
      feedback: t.submission?.feedback ?? null,
      submittedAt: t.submission?.submittedAt.toISOString() ?? null,
    })),
  }
}

export async function GET(request: Request) {
  try {
    // اگر والد همین الان از تلگرام برگشته باشد، سینک اهرم‌شده او را وصل می‌کند
    autoSyncThrottled().catch(() => {})
    const { searchParams } = new URL(request.url)
    const pToken = searchParams.get('p') || ''
    const familyKey = searchParams.get('f') || ''
    if (!pToken && !familyKey) {
      return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })
    }

    const [teacherName, botUsername] = await Promise.all([
      getTeacherName(),
      getBotUsername().catch(() => null),
    ])

    // ★ حالت خانواده — همهٔ فرزندان با یک کلید مشترک
    // دور ۱۴ — کلید خام قابل حدس بود؛ فقط شناسهٔ مُهرخورده معتبر است
    if (familyKey) {
      const label = await verifyFamilyPublicId(familyKey)
      if (!label) {
        return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })
      }
      const students = await db.student.findMany({
        where: { familyKey: label, archived: false },
        orderBy: { createdAt: 'asc' },
        select: { id: true, parentChatId: true },
      })
      const children = (
        await Promise.all(students.map((s) => buildChild(s.id, teacherName)))
      ).filter((c): c is ParentChildData => c !== null)
      if (children.length === 0) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })
      const telegram: ParentTelegramInfo = {
        botUsername,
        connected: students.some((s) => Boolean(s.parentChatId)),
        connectCode: `f-${familyKey}`,
      }
      const data: ParentViewData = { family: true, children, telegram }
      return NextResponse.json(data, { headers: NO_STORE })
    }

    // حالت تک‌فرزند — فقط شناسه و وضعیت اتصال تلگرامِ والد لازم است
    const student = await db.student.findUnique({
      where: { parentToken: pToken },
      select: { id: true, parentChatId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })
    const child = await buildChild(student.id, teacherName)
    if (!child) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    const telegram: ParentTelegramInfo = {
      botUsername,
      connected: Boolean(student.parentChatId),
      connectCode: `p-${pToken}`,
    }
    const data: ParentViewData = { family: false, children: [child], telegram }
    return NextResponse.json(data, { headers: NO_STORE })
  } catch (e) {
    console.error('GET /api/parent-view error', e)
    return NextResponse.json({ error: 'خطا در دریافت اطلاعات' }, { status: 500, headers: NO_STORE })
  }
}
