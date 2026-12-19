import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canManageOrg, canWrite, audit, errorResponse, HttpError, ROLE_LABELS } from '@/lib/rbac'
import { teacherPerms } from '@/lib/permissions'
import { hashPassword, ensureDefaultTeacher } from '@/lib/teachers'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * فاز ۰ — مدیریت آموزشگاه:
 *  GET  → اساتید + نقش‌ها + آمار هر استاد + ممیزی + سازمان
 *  POST → add_teacher | set_role | remove_teacher | set_org_name
 */

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    await ensureDefaultTeacher()
    const teacher = await teacherContext(request)
    if (!canManageOrg(teacher.role)) {
      throw new HttpError(403, 'فقط مالک آموزشگاه می‌تواند این بخش را ببیند')
    }

    const [teachers, students, sessions, payments, expenses, auditLogs, aiJobs, examCount, waitlistCount, orgRow] =
      await Promise.all([
        db.teacher.findMany({ orderBy: { createdAt: 'asc' } }),
        db.student.findMany({ where: { archived: false }, select: { id: true, teacherId: true } }),
        db.session.findMany({
          where: { status: { in: ['held', 'makeup'] }, date: { gte: new Date(Date.now() - 30 * 24 * 3600 * 1000) } },
          select: { durationMin: true, studentId: true },
        }),
        db.payment.findMany({ where: { status: 'approved' }, select: { amount: true, teacherId: true, paidAt: true } }),
        db.expense.findMany({ select: { amount: true, teacherId: true } }),
        db.auditLog.findMany({ orderBy: { at: 'desc' }, take: 60 }),
        // فاز ۲ (۱۶) — AIJob با هر فراخوانی AI بزرگ می‌شود؛ سقفِ ۲۰۰۰ رکوردِ تازه‌تر
        // برای آمارِ «تعداد فراخوانی هر استاد» کفایت می‌کند و پیلود را بی‌سقف نمی‌گذارد
        db.aIJob.findMany({ orderBy: { at: 'desc' }, take: 2000, select: { teacherId: true, kind: true, status: true } }),
        db.exam.count(),
        db.waitlistEntry.count({ where: { status: { in: ['waitlist', 'trial', 'contacted'] } } }),
        db.organization.findFirst(),
      ])

    const studentIdsByTeacher = new Map<string, string[]>()
    for (const s of students) {
      if (!s.teacherId) continue
      const list = studentIdsByTeacher.get(s.teacherId) || []
      list.push(s.id)
      studentIdsByTeacher.set(s.teacherId, list)
    }

    const monthAgo = Date.now() - 30 * 24 * 3600 * 1000
    const teacherStats = teachers.map((t) => {
      const ids = new Set(studentIdsByTeacher.get(t.id) || [])
      const tSessions = sessions.filter((s) => ids.has(s.studentId))
      return {
        id: t.id,
        name: t.name,
        role: t.role === 'teacher' || t.role === 'viewer' ? t.role : 'owner',
        roleLabel: ROLE_LABELS[t.role] || 'مالک',
        hasPassword: t.passwordHash !== '-',
        permissions: teacherPerms(t),
        studentCount: ids.size,
        taughtHours30d: Math.round((tSessions.reduce((a, s) => a + s.durationMin, 0) / 60) * 10) / 10,
        income30d: payments
          .filter((p) => p.teacherId === t.id && p.paidAt !== null && p.paidAt.getTime() >= monthAgo)
          .reduce((a, p) => a + p.amount, 0),
        expense30d: expenses.filter((p) => p.teacherId === t.id).reduce((a, p) => a + p.amount, 0),
        aiCalls: aiJobs.filter((j) => j.teacherId === t.id).length,
      }
    })

    return NextResponse.json({
      teachers: teacherStats,
      totalStudents: students.length,
      totalIncome: payments.reduce((a, p) => a + p.amount, 0),
      totalExpenses: expenses.reduce((a, p) => a + p.amount, 0),
      examCount,
      waitlistCount,
      aiTotal: aiJobs.length,
      organization: orgRow ? { id: orgRow.id, name: orgRow.name, plan: orgRow.plan } : null,
      audit: auditLogs.map((a) => ({
        id: a.id,
        actorName: a.actorName,
        action: a.action,
        entity: a.entity,
        detail: a.detail,
        at: a.at.toISOString(),
      })),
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
    if (!canManageOrg(teacher.role)) throw new HttpError(403, 'فقط مالک آموزشگاه مجاز است')
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await safeJson<Record<string, any>>(request)
    const action = String(body.action || '')

    if (action === 'add_teacher') {
      const name = String(body.name || '').trim()
      const password = String(body.password || '')
      const role = body.role === 'viewer' ? 'viewer' : 'teacher'
      if (!name) throw new HttpError(400, 'نام استاد را بنویس')
      if (password.length < 4) throw new HttpError(400, 'رمز حداقل ۴ نویسه باشد')
      const exists = await db.teacher.findUnique({ where: { name } })
      if (exists) throw new HttpError(400, 'استادی با این نام هست')
      const created = await db.teacher.create({ data: { name, passwordHash: hashPassword(password), role } })
      await audit({ actor: teacher, action: 'teacher_add', entity: 'Teacher', entityId: created.id, detail: `${name} (${role})` })
      return NextResponse.json({ ok: true, id: created.id })
    }

    if (action === 'set_role') {
      const id = String(body.id || '')
      const role = body.role === 'owner' ? 'owner' : body.role === 'viewer' ? 'viewer' : 'teacher'
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) throw new HttpError(404, 'استاد پیدا نشد')
      if (target.id === teacher.id && role !== 'owner') {
        throw new HttpError(400, 'نمی‌توانی نقش خودت را کم کنی')
      }
      if (target.role === 'owner' && role !== 'owner') {
        const owners = await db.teacher.count({ where: { role: 'owner' } })
        if (owners <= 1) throw new HttpError(400, 'آخرین مالک قابل تنزل نیست')
      }
      await db.teacher.update({ where: { id }, data: { role } })
      await audit({ actor: teacher, action: 'teacher_role', entity: 'Teacher', entityId: id, detail: `${target.name} → ${role}` })
      return NextResponse.json({ ok: true })
    }

    if (action === 'remove_teacher') {
      const id = String(body.id || '')
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) throw new HttpError(404, 'استاد پیدا نشد')
      if (target.id === teacher.id) throw new HttpError(400, 'حساب خودت قابل حذف نیست')
      if (target.role === 'owner') {
        const owners = await db.teacher.count({ where: { role: 'owner' } })
        if (owners <= 1) throw new HttpError(400, 'آخرین مالک قابل حذف نیست')
      }
      // فاز ۲ (۱۲) — انتقال شاگردها + سنگ‌مزار + حذف استاد در یک تراکنش:
      // قبلاً اگر حذفِ استاد وسط راه می‌شکست، شاگردها منتقل شده بودند ولی
      // استاد (و سنگ‌مزارش) باقی می‌ماند — حالا یا همه یا هیچ.
      await db.$transaction(async (tx) => {
        await tx.student.updateMany({ where: { teacherId: id }, data: { teacherId: teacher.id } })
        await entomb('teachers', [id], tx)
        await tx.teacher.delete({ where: { id } })
      })
      await audit({ actor: teacher, action: 'teacher_remove', entity: 'Teacher', entityId: id, detail: target.name })
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_permissions') {
      // ——— دسترسی‌های تفصیلی یک استاد (نسخهٔ ۱۴) — فقط مالک ———
      const id = String(body.id || '')
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) throw new HttpError(404, 'استاد پیدا نشد')
      if (target.role === 'owner' || target.passwordHash === '-') {
        throw new HttpError(400, 'حساب مالک اصلی همیشه همهٔ دسترسی‌ها را دارد')
      }
      if (!body.permissions || typeof body.permissions !== 'object') {
        throw new HttpError(400, 'فهرست دسترسی‌ها نامعتبر است')
      }
      await db.teacher.update({ where: { id }, data: { permissions: JSON.stringify(body.permissions) } })
      await audit({ actor: teacher, action: 'teacher_permissions', entity: 'Teacher', entityId: id, detail: `${target.name}: ${JSON.stringify(body.permissions).slice(0, 300)}` })
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_org_name') {
      const name = String(body.name || '').trim()
      if (!name) throw new HttpError(400, 'نام آموزشگاه را بنویس')
      const org = await db.organization.findFirst()
      if (org) await db.organization.update({ where: { id: org.id }, data: { name } })
      else await db.organization.create({ data: { name } })
      await audit({ actor: teacher, action: 'org_rename', entity: 'Organization', detail: name })
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
