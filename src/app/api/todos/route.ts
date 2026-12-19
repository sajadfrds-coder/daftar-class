import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * فاز ۴ — یادآورها و چک‌لیست‌های استاد:
 *  GET  → باز + گذشته (چک‌لیست قبل/بعد کلاس هم همین‌جا هستند)
 *  POST → add | toggle | delete
 */

const KINDS = ['todo', 'pre_check', 'post_check', 'meeting', 'call']
export const TODO_KIND_LABELS: Record<string, string> = {
  todo: 'یادآور',
  pre_check: 'قبل از کلاس',
  post_check: 'بعد از کلاس',
  meeting: 'جلسه با والدین',
  call: 'تماس',
}

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const [open, done] = await Promise.all([
      db.teacherTodo.findMany({
        where: { teacherId: teacher.id, done: false },
        orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
        take: 100,
      }),
      db.teacherTodo.findMany({
        where: { teacherId: teacher.id, done: true },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ])
    const studentIds = [...new Set([...open, ...done].map((t) => t.studentId).filter(Boolean) as string[])]
    const students = studentIds.length
      ? await db.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true } })
      : []
    const nameById = new Map(students.map((s) => [s.id, s.name]))

    const map = (t: (typeof open)[number]) => ({
      id: t.id,
      title: t.title,
      kind: t.kind,
      kindLabel: TODO_KIND_LABELS[t.kind] || t.kind,
      dueAt: t.dueAt?.toISOString() ?? null,
      sessionId: t.sessionId,
      studentName: t.studentId ? nameById.get(t.studentId) || '—' : null,
      note: t.note,
      done: t.done,
      createdAt: t.createdAt.toISOString(),
    })

    return NextResponse.json(
      { open: open.map(map), done: done.map(map) },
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
      const title = String(body.title || '').trim()
      if (!title) throw new HttpError(400, 'عنوان را بنویس')
      const t = await db.teacherTodo.create({
        data: {
          teacherId: teacher.id,
          title: title.slice(0, 300),
          kind: KINDS.includes(body.kind) ? body.kind : 'todo',
          dueAt: body.dueAt ? new Date(String(body.dueAt)) : null,
          studentId: body.studentId ? String(body.studentId) : null,
          note: body.note ? String(body.note).slice(0, 500) : null,
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true, id: t.id })
    }

    if (action === 'toggle') {
      const id = String(body.id || '')
      const t = await db.teacherTodo.findUnique({ where: { id } })
      if (!t || t.teacherId !== teacher.id) throw new HttpError(404, 'پیدا نشد')
      await db.teacherTodo.update({ where: { id }, data: { done: !t.done } })
      void kickSync()
      return NextResponse.json({ ok: true, done: !t.done })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const t = await db.teacherTodo.findUnique({ where: { id } })
      if (!t || t.teacherId !== teacher.id) throw new HttpError(404, 'پیدا نشد')
      await entomb('todos', [id])
      await db.teacherTodo.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
