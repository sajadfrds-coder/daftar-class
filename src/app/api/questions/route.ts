import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, audit, errorResponse, HttpError } from '@/lib/rbac'
import { QUESTION_TYPE_LABELS } from '@/lib/exams'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

/**
 * فاز ۲ — بانک سؤال:
 *  GET  → فهرست با فیلتر دسته/سطح/جست‌وجو + آمار
 *  POST → add | update | delete
 */

export async function GET(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category') || ''
    const level = searchParams.get('level') || ''
    const q = (searchParams.get('q') || '').trim()

    const questions = await db.question.findMany({
      where: {
        OR: [{ teacherId: teacher.id }, { teacherId: null }],
        ...(category && category !== 'all' ? { category } : {}),
        ...(level && level !== 'all' ? { level } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    })

    const filtered = q
      ? questions.filter((x) => x.text.toLowerCase().includes(q.toLowerCase()) || (x.tags || '').includes(q))
      : questions

    const byCategory: Record<string, number> = {}
    for (const x of questions) byCategory[x.category] = (byCategory[x.category] || 0) + 1

    return NextResponse.json({
      questions: filtered.map((x) => ({
        id: x.id,
        category: x.category,
        level: x.level,
        type: x.type,
        typeLabel: QUESTION_TYPE_LABELS[x.type] || x.type,
        text: x.text,
        options: x.options ? (JSON.parse(x.options) as string[]) : null,
        answer: x.answer,
        explanation: x.explanation,
        tags: x.tags,
        createdAt: x.createdAt.toISOString(),
      })),
      byCategory,
      total: questions.length,
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')
    const body = await request.json()
    const action = String(body.action || '')

    const CATEGORIES = ['vocab', 'grammar', 'listening', 'reading', 'placement', 'culture', 'mixed']
    const TYPES = ['mc', 'tf', 'blank', 'open']

    if (action === 'add' || action === 'update') {
      const text = String(body.text || '').trim()
      if (!text) throw new HttpError(400, 'متن سؤال را بنویس')
      const category = CATEGORIES.includes(body.category) ? body.category : 'mixed'
      const type = TYPES.includes(body.type) ? body.type : 'mc'
      let options: string[] | null = null
      if (type === 'mc') {
        const raw = Array.isArray(body.options) ? body.options.map((o: unknown) => String(o).trim()).filter(Boolean) : []
        if (raw.length < 2) throw new HttpError(400, 'سؤال چندگزینه‌ای حداقل ۲ گزینه می‌خواهد')
        options = raw.slice(0, 6)
      }
      const answer = String(body.answer ?? '').trim() || null
      if (type !== 'open' && !answer) throw new HttpError(400, 'پاسخ درست را مشخص کن')

      const data = {
        category,
        type,
        text: text.slice(0, 1000),
        options: options ? JSON.stringify(options) : null,
        answer,
        explanation: body.explanation ? String(body.explanation).slice(0, 1000) : null,
        tags: body.tags ? String(body.tags).slice(0, 200) : null,
        level: body.level ? String(body.level) : null,
      }

      if (action === 'add') {
        const q = await db.question.create({ data: { ...data, teacherId: teacher.id } })
        void kickSync()
        return NextResponse.json({ ok: true, id: q.id })
      }
      const id = String(body.id || '')
      const existing = await db.question.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'سؤال پیدا نشد')
      await db.question.update({ where: { id }, data })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const existing = await db.question.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'سؤال پیدا نشد')
      await entomb('questions', [id])
      await db.question.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'bulk_add') {
      // ورود گروهی از AI یا فایل: آرایه‌ای از سؤال‌های آماده
      const items = Array.isArray(body.items) ? body.items : []
      let created = 0
      for (const it of items) {
        const text = String(it?.text || '').trim()
        if (!text) continue
        const type = TYPES.includes(it?.type) ? it.type : 'mc'
        const opts = Array.isArray(it?.options) ? it.options.map((o: unknown) => String(o)).filter(Boolean) : null
        await db.question.create({
          data: {
            teacherId: teacher.id,
            category: CATEGORIES.includes(it?.category) ? it.category : 'mixed',
            level: it?.level ? String(it.level) : null,
            type,
            text: text.slice(0, 1000),
            options: opts && opts.length > 1 ? JSON.stringify(opts) : null,
            answer: it?.answer != null ? String(it.answer) : null,
            explanation: it?.explanation ? String(it.explanation).slice(0, 1000) : null,
          },
        })
        created++
      }
      await audit({ actor: teacher, action: 'question_bulk', entity: 'Question', detail: `${created} سؤال` })
      void kickSync()
      return NextResponse.json({ ok: true, created })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
