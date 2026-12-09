import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherContext, canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { buildDailyGroundingFull, dailyTextFeedback, sanitizeStudentInput } from '@/lib/ai'
import { submitDailyText } from '@/lib/diario'

/**
 * متن روزانهٔ شاگرد (diario) — نسخهٔ ۷
 *
 * GET    /api/daily-texts?s=token   → تاریخچهٔ متن‌های روزانهٔ خودِ شاگرد (بدون ورود)
 * GET    /api/daily-texts           → فید همهٔ شاگردها برای استاد + آمار
 * POST   /api/daily-texts?s=token   → ثبت متن روزانه از پنل شاگرد {content}
 * PATCH  /api/daily-texts          → فیدبک دوباره برای یک متن {id, reanalyze} (استاد)
 * DELETE /api/daily-texts?id=       → حذف یک متن (استاد)
 */

const MAX_PER_DAY = 5

function tehranDayStart(): Date {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  const tehranNow = get('hour') + get('minute') / 60
  const start = new Date(now.getTime() - Math.round(tehranNow * 3600_000))
  start.setMinutes(0, 0, 0)
  return start
}

function rowDto(r: {
  id: string
  content: string
  source: string
  aiFeedback: string | null
  aiScore: number | null
  aiTeacherNote?: string | null
  status: string
  at: Date
  studentId: string
  student?: { name: string; level: string | null }
}, withTeacherNote = false) {
  return {
    id: r.id,
    content: r.content,
    source: r.source,
    aiFeedback: r.aiFeedback,
    aiScore: r.aiScore,
    status: r.status,
    at: r.at.toISOString(),
    studentId: r.studentId,
    studentName: r.student?.name ?? null,
    studentLevel: r.student?.level ?? null,
    // یادداشت AI برای استاد — فقت در فید استاد، نه پانل شاگرد
    aiTeacherNote: withTeacherNote ? (r.aiTeacherNote ?? null) : undefined,
  }
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''

    // ——— شاگرد: تاریخچهٔ خودش ———
    if (token) {
      const student = await db.student.findUnique({ where: { token } })
      if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404 })
      const rows = await db.dailyText.findMany({
        where: { studentId: student.id },
        orderBy: { at: 'desc' },
        take: 30,
      })
      const feedbacked = rows.filter((r) => r.status === 'feedbacked' && r.aiScore != null)
      const avg = feedbacked.length
        ? Math.round((feedbacked.reduce((s, r) => s + (r.aiScore ?? 0), 0) / feedbacked.length) * 10) / 10
        : null
      return NextResponse.json({
        name: student.name,
        level: student.level,
        dailyTexts: rows.map((r) => rowDto(r)),
        stats: {
          total: rows.length,
          feedbacked: feedbacked.length,
          avgScore: avg,
          lastScore: feedbacked[0]?.aiScore ?? null,
        },
      })
    }

    // ——— استاد: فید همه ———
    const teacher = await teacherContext(request)
    const [rows, studentRows] = await Promise.all([
      db.dailyText.findMany({
        orderBy: { at: 'desc' },
        take: 80,
        include: { student: { select: { name: true, level: true } } },
      }),
      db.student.findMany({ where: { archived: false }, select: { id: true, name: true } }),
    ])
    const nameById = new Map(studentRows.map((s) => [s.id, s.name]))

    const dayStart = tehranDayStart()
    const todayRows = rows.filter((r) => r.at >= dayStart && r.status === 'feedbacked')
    const feedbackedAll = rows.filter((r) => r.status === 'feedbacked' && r.aiScore != null)
    const avgAll = feedbackedAll.length
      ? Math.round((feedbackedAll.reduce((s, r) => s + (r.aiScore ?? 0), 0) / feedbackedAll.length) * 10) / 10
      : null

    return NextResponse.json({
      dailyTexts: rows.map((r) => rowDto(r, true)),
      stats: {
        total: rows.length,
        today: todayRows.length,
        todayStudents: [...new Set(todayRows.map((r) => nameById.get(r.studentId) ?? r.student?.name ?? '?'))],
        pendingCount: rows.filter((r) => r.status !== 'feedbacked').length,
        avgScore: avgAll,
      },
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400 })

    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404 })

    const body = await request.json()
    const content = String(body.content || '').trim()
    if (content.length < 10) throw new HttpError(400, 'متن خیلی کوتاه است — چند جمله اسپانیایی بنویس')

    // سهمیهٔ روزانهٔ هر شاگرد (به وقت تهران)
    const dayStart = tehranDayStart()
    const todayCount = await db.dailyText.count({
      where: { studentId: student.id, at: { gte: dayStart } },
    })
    if (todayCount >= MAX_PER_DAY)
      throw new HttpError(429, `امروز ${MAX_PER_DAY} متن فرستادی — فردا دوباره بنویس 🙏`)

    const result = await submitDailyText({
      studentId: student.id,
      content,
      source: 'panel',
    })
    if (!result.ok) throw new HttpError(503, result.errorFa || 'فیدبک الان ممکن نشد')
    return NextResponse.json({ ok: true, score: result.score, feedback: result.feedback, id: result.id })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function PATCH(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await request.json()
    const id = String(body.id || '')
    const row = await db.dailyText.findUnique({
      where: { id },
      include: { student: { select: { id: true, name: true, level: true, teacherId: true } } },
    })
    if (!row) throw new HttpError(404, 'متن پیدا نشد')

    // فیدبک دوباره با AI — برای متن‌های error یا وقتی استاد می‌خواهد تازه شود
    const grounding = await buildDailyGroundingFull(row.studentId, null)
    const r = await dailyTextFeedback(
      { id: row.student.id, name: row.student.name, level: row.student.level, teacherId: row.student.teacherId },
      sanitizeStudentInput(row.content),
      grounding,
      { teacherId: row.student.teacherId },
    )
    await db.dailyText.update({
      where: { id },
      data: { aiFeedback: r.feedback.slice(0, 8000), aiScore: r.score, aiJobId: r.id, aiTeacherNote: r.teacherNote, aiMeta: r.meta, status: 'feedbacked' },
    })
    return NextResponse.json({ ok: true, score: r.score, feedback: r.feedback, teacherNote: r.teacherNote })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id') || ''
    const row = await db.dailyText.findUnique({ where: { id } })
    if (!row) throw new HttpError(404, 'متن پیدا نشد')
    await db.dailyText.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
