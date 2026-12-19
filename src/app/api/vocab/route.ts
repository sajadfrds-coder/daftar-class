import { NextResponse } from 'next/server'
import { vocabCreateSchema } from '@/lib/api-schemas'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { currentTeacher } from '@/lib/teachers'
import { canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { nextReview } from '@/lib/leitner'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

// دور ۴۲ — GET توکن‌محور (پنل شاگرد بدون ورود): بدون no-store در Next 16
// کش‌پذیر است و cache اشتراکی (CDN/مرورگر) دادهٔ شاگرد دیگر را نشت می‌دهد —
// همان کلاس دور ۴۲ auth؛ الگوی NO_STORE از student-view.
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * فاز ۲ — دفترچهٔ لغات + فلش‌کارت لایتنر:
 *  GET  ?s=token              → کارت‌های شاگرد (با شمارش رسیده‌ها)
 *  GET  ?teacher=1&studentId= → دید استاد از کارت‌های یک شاگرد
 *  POST → add | review | delete | bulk_add (AI/خودکار)
 */

async function studentByToken(token: string) {
  const s = await db.student.findUnique({ where: { token } })
  if (!s) throw new HttpError(404, 'لینک نامعتبر است')
  return s
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    const teacherView = searchParams.get('teacher') === '1'
    const studentId = searchParams.get('studentId') || ''

    let sid = ''
    if (token) {
      sid = (await studentByToken(token)).id
    } else if (teacherView) {
      const teacher = await currentTeacher(request)
      if (!teacher) throw new HttpError(401, 'ورود لازم است')
      if (!studentId) throw new HttpError(400, 'شاگرد را انتخاب کن')
      const s = await db.student.findUnique({ where: { id: studentId } })
      if (!s || (s.teacherId && s.teacherId !== teacher.id)) throw new HttpError(404, 'شاگرد پیدا نشد')
      sid = studentId
    } else {
      throw new HttpError(400, 'درخواست نامعتبر است')
    }

    const cards = await db.vocabCard.findMany({
      where: { studentId: sid },
      orderBy: { createdAt: 'desc' },
      take: 500,
    })
    const now = new Date()
    return NextResponse.json({
      cards: cards.map((c) => ({
        id: c.id,
        front: c.front,
        back: c.back,
        example: c.example,
        box: c.box,
        streak: c.streak,
        due: new Date(c.nextReviewAt).getTime() <= now.getTime(),
        nextReviewAt: c.nextReviewAt.toISOString(),
        source: c.source,
        createdAt: c.createdAt.toISOString(),
      })),
      dueCount: cards.filter((c) => c.nextReviewAt.getTime() <= now.getTime()).length,
      total: cards.length,
      mastered: cards.filter((c) => c.box >= 5).length,
    }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const body = await safeJson<Record<string, any>>(request)
    const action = String(body.action || '')

    // ——— شاگرد (توکن) ———
    if (action === 'add' || action === 'review' || action === 'delete') {
      const token = String(body.s || '')
      const student = await studentByToken(token)

      if (action === 'add') {
        // دور ۳۵ — zod: front/back اجباری با پیام فارسی
        const vv = vocabCreateSchema.safeParse(body)
        if (!vv.success) throw new HttpError(400, vv.error.issues[0]?.message ?? 'واژه و معنی را بنویس')
        const front = vv.data.front
        const back = vv.data.back
        await db.vocabCard.create({
          data: {
            studentId: student.id,
            front: front.slice(0, 300),
            back: back.slice(0, 500),
            example: body.example ? String(body.example).slice(0, 500) : null,
            source: 'manual',
          },
        })
        void kickSync()
        return NextResponse.json({ ok: true }, { headers: NO_STORE })
      }

      if (action === 'review') {
        const id = String(body.id || '')
        const correct = Boolean(body.correct)
        const card = await db.vocabCard.findUnique({ where: { id } })
        if (!card || card.studentId !== student.id) throw new HttpError(404, 'کارت پیدا نشد')
        const { box, next } = nextReview(card.box, correct)
        await db.vocabCard.update({
          where: { id },
          data: { box, nextReviewAt: next, streak: correct ? card.streak + 1 : 0 },
        })
        void kickSync()
        return NextResponse.json({ ok: true, box, nextReviewAt: next.toISOString() }, { headers: NO_STORE })
      }

      // delete
      const id = String(body.id || '')
      const card = await db.vocabCard.findUnique({ where: { id } })
      if (!card || card.studentId !== student.id) throw new HttpError(404, 'کارت پیدا نشد')
      await entomb('vocab', [id])
      await db.vocabCard.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ——— استاد / AI ———
    if (action === 'bulk_add') {
      const teacher = await currentTeacher(request)
      if (!teacher) throw new HttpError(401, 'ورود لازم است')
      if (!canWrite(teacher.role)) throw new HttpError(403, 'اجازهٔ تغییر نداری')
      const studentId = String(body.studentId || '')
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student || (student.teacherId && student.teacherId !== teacher.id)) throw new HttpError(404, 'شاگرد پیدا نشد')
      const items = Array.isArray(body.items) ? body.items : []
      let created = 0
      for (const it of items) {
        const front = String(it?.front || '').trim()
        const back = String(it?.back || '').trim()
        if (!front || !back) continue
        await db.vocabCard.create({
          data: {
            studentId,
            front: front.slice(0, 300),
            back: back.slice(0, 500),
            example: it?.example ? String(it.example).slice(0, 500) : null,
            source: 'ai',
          },
        })
        created++
      }
      void kickSync()
      return NextResponse.json({ ok: true, created }, { headers: NO_STORE })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
