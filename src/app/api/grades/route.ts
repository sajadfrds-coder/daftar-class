import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { gradeCreateSchema } from '@/lib/api-schemas'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { GRADE_KIND_LABELS } from '@/lib/exams'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * فاز ۲ — دفتر نمرات:
 *  GET  → نمرات همهٔ شاگردهای استاد (با فیلتر شاگرد)
 *  POST → add | delete
 */

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId') || ''

    const [teacherStudents, grades] = await Promise.all([
      db.student.findMany({ where: { archived: false, teacherId: teacher.id }, select: { id: true, name: true } }),
      // GradeEntry به Student رابطهٔ پرایما ندارد — پس idها یک‌بار می‌آیند و با in فیلتر می‌شود
      // (دو کوئری ثابت، نه N+1)
      (async () => {
        const ids = (await db.student.findMany({ where: { teacherId: teacher.id }, select: { id: true } })).map((s) => s.id)
        if (ids.length === 0) return []
        return db.gradeEntry.findMany({
          where: { studentId: { in: ids }, ...(studentId ? { studentId } : {}) },
          orderBy: { at: 'desc' },
          take: 500,
        })
      })(),
    ])
    const nameById = new Map(teacherStudents.map((s) => [s.id, s.name]))

    return NextResponse.json(
      {
        students: teacherStudents.map((s) => ({ id: s.id, name: s.name })),
        grades: grades.map((g) => ({
          id: g.id,
          studentId: g.studentId,
          studentName: nameById.get(g.studentId) || '—',
          title: g.title,
          score: g.score,
          maxScore: g.maxScore,
          kind: g.kind,
          kindLabel: GRADE_KIND_LABELS[g.kind] || g.kind,
          note: g.note,
          at: g.at.toISOString(),
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')
    const body = await safeJson<Record<string, any>>(request)
    const action = String(body.action || '')

    if (action === 'add') {
      // دور ۳۵ — zod: score بی‌سقف بود (1e300 می‌رفت DB) و maxScore با NaN بی‌صدا ۲۰ می‌شد
      const gv = gradeCreateSchema.safeParse(body)
      if (!gv.success) throw new HttpError(400, gv.error.issues[0]?.message ?? 'عنوان و نمره را درست وارد کن')
      const studentId = String(body.studentId || '')
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student || (student.teacherId && student.teacherId !== teacher.id)) throw new HttpError(404, 'شاگرد پیدا نشد')
      const score = gv.data.score
      const maxScore = gv.data.maxScore ?? 20
      const kind = ['exam', 'quiz', 'speaking', 'writing', 'homework', 'participation'].includes(body.kind) ? body.kind : 'exam'
      const g = await db.gradeEntry.create({
        data: {
          studentId,
          title: String(body.title).slice(0, 200),
          score,
          maxScore,
          kind,
          note: body.note ? String(body.note).slice(0, 500) : null,
          at: body.at ? new Date(String(body.at)) : new Date(),
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true, id: g.id })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const g = await db.gradeEntry.findUnique({ where: { id } })
      if (!g) throw new HttpError(404, 'نمره پیدا نشد')
      const gStudent = await db.student.findUnique({ where: { id: g.studentId } })
      if (!gStudent || (gStudent.teacherId && gStudent.teacherId !== teacher.id)) throw new HttpError(404, 'نمره پیدا نشد')
      await entomb('grades', [id])
      await db.gradeEntry.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
