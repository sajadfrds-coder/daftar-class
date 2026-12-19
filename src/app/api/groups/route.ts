import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { randomBytes } from 'crypto'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * فاز ۴ — کلاس‌های گروهی:
 *  GET  → گروه‌ها + اعضا + آمار
 *  POST → add | update | delete | add_member | remove_member
 */

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const [groups, members, students] = await Promise.all([
      db.studentGroup.findMany({ where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] }, orderBy: { createdAt: 'desc' } }),
      db.groupMember.findMany(),
      db.student.findMany({ where: { archived: false, teacherId: teacher.id }, select: { id: true, name: true } }),
    ])
    const nameById = new Map(students.map((s) => [s.id, s.name]))
    const myGroupIds = new Set(groups.map((g) => g.id))

    return NextResponse.json({
      students: students.map((s) => ({ id: s.id, name: s.name })),
      groups: groups.map((g) => {
        const gm = members.filter((m) => m.groupId === g.id)
        return {
          id: g.id,
          name: g.name,
          level: g.level,
          capacity: g.capacity,
          note: g.note,
          members: gm.map((m) => ({ id: m.studentId, name: nameById.get(m.studentId) || '—' })),
          memberCount: gm.length,
        }
      }),
      orphanMembers: members.filter((m) => !myGroupIds.has(m.groupId)).length,
    })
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

    const owned = async (id: string) => {
      const g = await db.studentGroup.findUnique({ where: { id } })
      if (!g || (g.teacherId && g.teacherId !== teacher.id)) throw new HttpError(404, 'گروه پیدا نشد')
      return g
    }

    if (action === 'add') {
      const name = String(body.name || '').trim()
      if (!name) throw new HttpError(400, 'نام گروه را بنویس')
      const g = await db.studentGroup.create({
        data: {
          teacherId: teacher.id,
          name: name.slice(0, 120),
          level: body.level ? String(body.level).slice(0, 40) : null,
          capacity: Math.max(2, Math.min(50, Math.round(Number(body.capacity) || 6))),
          note: body.note ? String(body.note).slice(0, 500) : null,
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true, id: g.id })
    }

    if (action === 'update') {
      const g = await owned(String(body.id || ''))
      await db.studentGroup.update({
        where: { id: g.id },
        data: {
          ...(body.name ? { name: String(body.name).slice(0, 120) } : {}),
          ...(body.level !== undefined ? { level: body.level ? String(body.level) : null } : {}),
          ...(body.capacity ? { capacity: Math.max(2, Math.min(50, Math.round(Number(body.capacity)))) } : {}),
          ...(body.note !== undefined ? { note: body.note ? String(body.note) : null } : {}),
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const g = await owned(String(body.id || ''))
      const gone = await db.groupMember.findMany({ where: { groupId: g.id }, select: { id: true } })
      await entomb('members', gone.map((r) => r.id))
      await entomb('groups', [g.id])
      await db.groupMember.deleteMany({ where: { groupId: g.id } })
      await db.session.updateMany({ where: { groupId: g.id }, data: { groupId: null } })
      await db.studentGroup.delete({ where: { id: g.id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'add_member') {
      const g = await owned(String(body.id || ''))
      const studentId = String(body.studentId || '')
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student || (student.teacherId && student.teacherId !== teacher.id)) throw new HttpError(404, 'شاگرد پیدا نشد')
      const count = await db.groupMember.count({ where: { groupId: g.id } })
      if (count >= g.capacity) throw new HttpError(400, 'گروه پر است — ظرفیت را زیاد کن')
      const exists = await db.groupMember.findFirst({ where: { groupId: g.id, studentId } })
      if (!exists) {
        // مرحلهٔ ۱۶ ممیزی — @@unique([groupId, studentId]) روی DB نشسته؛ دو کلیکِ
        // هم‌زمان ممکن است از check عبور کند → P2002 به‌جای ۵۰۰ پاسخِ تمیز می‌دهد
        const inserted = await db.groupMember.create({ data: { groupId: g.id, studentId } }).then(() => true).catch((e) => {
          if ((e as { code?: string })?.code !== 'P2002') throw e
          return false
        })
        // دور ۴۱ — ثبت‌نام در دوره → نظرسنجی خودکار برای شاگرد
        if (inserted) {
          const { sendCourseSurvey } = await import('@/lib/course-survey')
          void sendCourseSurvey(studentId, 'group', g.id, `دورهٔ ${g.name}`).catch(() => {})
        }
      }
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'remove_member') {
      const g = await owned(String(body.id || ''))
      const gone1 = await db.groupMember.findMany({ where: { groupId: g.id, studentId: String(body.studentId || '') }, select: { id: true } })
      await entomb('members', gone1.map((r) => r.id))
      await db.groupMember.deleteMany({ where: { groupId: g.id, studentId: String(body.studentId || '') } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
