import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, assertOwnedStudent, errorResponse, HttpError } from '@/lib/rbac'
import { buildDailyGroundingFull, dailyTextFeedback, sanitizeStudentInput, isFeedbackApprovalEnabled } from '@/lib/ai'
import { submitDailyText, sendTeacherDailyTextCard, getDiarioLimits } from '@/lib/diario'
import { kickSync } from '@/lib/sync'
import { tehranMidnight } from '@/lib/tz'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

// دور ۴۲ — GET توکن‌محور (پنل شاگرد بدون ورود): بدون no-store در Next 16
// کش‌پذیر است و cache اشتراکی (CDN/مرورگر) دادهٔ شاگرد دیگر را نشت می‌دهد —
// همان کلاس دور ۴۲ auth؛ الگوی NO_STORE از student-view.
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * متن روزانهٔ شاگرد (diario) — نسخهٔ ۷
 *
 * GET    /api/daily-texts?s=token   → تاریخچهٔ متن‌های روزانهٔ خودِ شاگرد (بدون ورود)
 * GET    /api/daily-texts           → فید همهٔ شاگردها برای استاد + آمار
 * POST   /api/daily-texts?s=token   → ثبت متن روزانه از پنل شاگرد {content}
 * PATCH  /api/daily-texts          → فیدبک دوباره برای یک متن {id, reanalyze} (استاد)
 * DELETE /api/daily-texts?id=       → حذف یک متن (استاد)
 */

// helper واحد tz.ts — مرحلهٔ ۱ ممیزی (قبلاً کپیِ دستیِ همین منطق بود)
function tehranDayStart(): Date {
  return tehranMidnight(new Date())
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
      if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404, headers: NO_STORE })
      const rows = await db.dailyText.findMany({
        // ردیف‌های خطای AI در فید شاگرد نمی‌آیند (در پنل خالی رندر می‌شدند) —
        // در فید استاد می‌مانند تا «فیدبک دوباره» بزند
        where: { studentId: student.id, status: { not: 'error' } },
        orderBy: { at: 'desc' },
        take: 30,
      })
      const feedbacked = rows.filter((r) => r.status === 'feedbacked' && r.aiScore != null)
      const avg = feedbacked.length
        ? Math.round((feedbacked.reduce((s, r) => s + (r.aiScore ?? 0), 0) / feedbacked.length) * 10) / 10
        : null
      const limits = await getDiarioLimits().catch(() => null)
      return NextResponse.json({
        name: student.name,
        level: student.level,
        limits: limits ? { minLen: limits.minLen, maxLen: limits.maxLen, maxWords: limits.maxWords, minWords: limits.minWords, dailyCount: limits.dailyCount } : null,
        // چرخهٔ تأیید (نسخهٔ ۱۱): فیدبک در انتظار تایید استاد / رد‌شده هرگز دیده نمی‌شود
        dailyTexts: rows.map((r) => {
          const dto = rowDto(r)
          if (r.status === 'pending_approval' || r.status === 'rejected') {
            return { ...dto, aiFeedback: null, aiScore: null, aiTeacherNote: undefined }
          }
          return dto
        }),
        stats: {
          total: rows.length,
          feedbacked: feedbacked.length,
          avgScore: avg,
          lastScore: feedbacked[0]?.aiScore ?? null,
        },
      }, { headers: NO_STORE })
    }

    // ——— استاد: فید همه ———
    const teacher = await teacherContext(request)
    // مرحلهٔ ۱۰ ممیزی (P1) — فید فقط شاگردهای خودِ استاد (owner همه)؛
    // قبلاً findMany بدون where بود → استاد متن‌های شاگردهای استادِ دیگر را می‌دید.
    const [rows, studentRows] = await Promise.all([
      db.dailyText.findMany({
        where: teacher.role === 'owner'
          ? {}
          : { student: { teacherId: teacher.id } },
        orderBy: { at: 'desc' },
        take: 80,
        include: { student: { select: { name: true, level: true } } },
      }),
      db.student.findMany({
        where: teacher.role === 'owner' ? { archived: false } : { archived: false, teacherId: teacher.id },
        select: { id: true, name: true },
      }),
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
    }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })

    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404, headers: NO_STORE })

    // بدنهٔ JSON خراب = ۴۰۰ (نه ۵۰۰)
    let body: Record<string, any>
    try {
      body = await safeJson<Record<string, any>>(request)
    } catch {
      return NextResponse.json({ error: 'درخواست نامعتبر است' }, { status: 400, headers: NO_STORE })
    }
    // سقف اولیهٔ ۹۰۰۰ حرف — سقف دقیق (maxLen استاد، حداکثر ۸۰۰۰) داخل submitDailyText اعمال می‌شود
    const content = String(body.content || '').trim().slice(0, 9000)

    // همهٔ سقف‌ها (طول + سهم روزانه) داخل submitDailyText با تنظیمات استاد اعمال می‌شود (نسخهٔ ۲۶)
    const result = await submitDailyText({
      studentId: student.id,
      content,
      source: 'panel',
    })
    if (!result.ok) throw new HttpError(400, result.errorFa || 'فیدبک الان ممکن نشد')
    // چرخهٔ تأیید روشن است → فیدبک برای شاگرد برنمی‌گردد تا استاد تایید کند (نسخهٔ ۱۱)
    if (result.pendingApproval) {
      void kickSync()
      return NextResponse.json({ ok: true, id: result.id, pendingApproval: true }, { headers: NO_STORE })
    }
    void kickSync()
    return NextResponse.json({ ok: true, score: result.score, feedback: result.feedback, id: result.id }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function PATCH(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    // بدنهٔ JSON خراب = ۴۰۰ (نه ۵۰۰)
    let body: Record<string, any>
    try {
      body = await safeJson<Record<string, any>>(request)
    } catch {
      return NextResponse.json({ error: 'درخواست نامعتبر است' }, { status: 400, headers: NO_STORE })
    }
    const id = String(body.id || '')
    const row = await db.dailyText.findUnique({
      where: { id },
      include: { student: { select: { id: true, name: true, level: true, teacherId: true, telegramChatId: true } } },
    })
    if (!row) throw new HttpError(404, 'متن پیدا نشد')
    // مرحلهٔ ۱۰ ممیزی (P1) — تصمیم تأیید/فیدبکِ متنِ شاگردِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, row.studentId)

    // ——— تصمیم چرخهٔ تأیید از پنل (BPMN — نسخهٔ ۱۱): approve | reject ———
    const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null
    if (decision) {
      if (row.status !== 'pending_approval') throw new HttpError(400, 'این متن در انتظار تایید نیست')
      if (decision === 'reject') {
        await db.dailyText.update({ where: { id }, data: { status: 'rejected' } })
        void kickSync()
        return NextResponse.json({ ok: true, status: 'rejected' }, { headers: NO_STORE })
      }
      if (!row.aiFeedback) throw new HttpError(400, 'فیدبکی روی این متن نیست — اول «فیدبک دوباره» بزن')
      await db.dailyText.update({ where: { id }, data: { status: 'feedbacked' } })
      if (row.student.telegramChatId) {
        const { sendTelegramHtml, escapeTelegramHtml } = await import('@/lib/telegram')
        const { formatJalali, faDigits } = await import('@/lib/jalali')
        void sendTelegramHtml(
          row.student.telegramChatId,
          [
            `📝 <b>فیدبک استاد برای متن روزانه‌ات آماده شد</b> (${formatJalali(row.at)})`,
            `نمره: <b>${faDigits(row.aiScore ?? 0)}/${faDigits(20)}</b>`,
            '',
            escapeTelegramHtml(row.aiFeedback.slice(0, 3400)),
          ].join('\n'),
        ).catch(() => {})
      }
      void kickSync()
      return NextResponse.json({ ok: true, status: 'feedbacked' }, { headers: NO_STORE })
    }

    // فیدبک دوباره با AI — برای متن‌های error یا وقتی استاد می‌خواهد تازه شود
    const grounding = await buildDailyGroundingFull(row.studentId, null)
    const r = await dailyTextFeedback(
      { id: row.student.id, name: row.student.name, level: row.student.level, teacherId: row.student.teacherId },
      sanitizeStudentInput(row.content),
      grounding,
      { teacherId: row.student.teacherId },
    )
    // چرخهٔ تأیید (نسخهٔ ۱۱): بازتولید هم اگر چرخه روشن است دوباره منتظر تایید می‌ماند
    const approval = await isFeedbackApprovalEnabled().catch(() => false)
    await db.dailyText.update({
      where: { id },
      data: { aiFeedback: r.feedback.slice(0, 8000), aiScore: r.score, aiJobId: r.id, aiTeacherNote: r.teacherNote, aiMeta: r.meta, status: approval ? 'pending_approval' : 'feedbacked' },
    })
    if (approval) {
      void sendTeacherDailyTextCard({
        dailyTextId: id,
        studentName: row.student.name,
        studentChatId: row.student.telegramChatId,
        level: row.student.level,
        content: row.content,
        score: r.score,
        feedback: r.feedback,
        teacherNote: r.teacherNote,
        source: row.source,
        approval: true,
      }).catch(() => {})
    }
    void kickSync()
    return NextResponse.json({ ok: true, score: r.score, feedback: r.feedback, teacherNote: r.teacherNote, pendingApproval: approval }, { headers: NO_STORE })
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
    // مرحلهٔ ۱۰ ممیزی (P1) — حذف متنِ شاگردِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, row.studentId)
    await entomb('dailyTexts', [id])
    await db.dailyText.delete({ where: { id } })
    void kickSync()
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}
