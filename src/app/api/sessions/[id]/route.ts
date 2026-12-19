import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, HttpError, errorResponse, audit } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { formatJalaliLong } from '@/lib/jalali'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { entomb } from '@/lib/tombstones'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

interface Params {
  params: Promise<{ id: string }>
}

const MIN = 60 * 1000
const ATTENDANCE_VALUES = ['present', 'late', 'absent', 'excused']

/**
 * GET — جزئیات جلسه + تاریخچهٔ تغییراتش (از لاگ ممیزی، entity=session)
 */
export async function GET(request: Request, { params }: Params) {
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    const { id } = await params
    const session = await db.session.findUnique({
      where: { id },
      include: {
        makeupFor: { select: { id: true, date: true, topics: true } },
        makeups: { select: { id: true, date: true, topics: true } },
      },
    })
    if (!session) return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۹ ممیزی (P1) — جلسهٔ استادِ دیگر هم‌قِطرِ 404 است، نه «دیده‌شدنی»
    await assertOwnedStudent(teacher, session.studentId)
    const history = await db.auditLog.findMany({
      where: { entity: 'session', entityId: id },
      orderBy: { at: 'desc' },
      take: 50,
    })
    return NextResponse.json({ session, history })
  } catch (e) {
    return errorResponse(e)
  }
}

/**
 * PATCH — ویرایش کامل جلسه:
 *  وضعیت (برگزار/لغو/جبرانی)، یادداشت، تاریخ، مدت، موضوع،
 *  حضور و غیاب (حاضر/تأخیر/غیبت/غیبت موجه)، استاد جایگزین.
 * هر تغییر مهم در تاریخچهٔ جلسه (لاگ ممیزی) ثبت می‌شود.
 */
export async function PATCH(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const { id } = await params
    const body = await safeJson<Record<string, any>>(request)

    const session = await db.session.findUnique({ where: { id } })
    if (!session) return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۹ ممیزی (P1) — ویرایشِ جلسهٔ استادِ دیگر = 404؛ viewer = 403
    await assertOwnedStudent(teacher, session.studentId)

    const data: Record<string, unknown> = {}
    const changes: string[] = []

    const validStatuses = ['held', 'canceled', 'makeup']
    if (body.status !== undefined) {
      if (!validStatuses.includes(String(body.status)))
        return NextResponse.json({ error: 'وضعیت نامعتبر است' }, { status: 400 })
      if (String(body.status) !== session.status) {
        data.status = String(body.status)
        changes.push(`وضعیت → ${validStatuses.indexOf(String(body.status)) === 0 ? 'برگزار' : validStatuses.indexOf(String(body.status)) === 1 ? 'لغو' : 'جبرانی'}`)
      }
    }
    if (body.notes !== undefined) {
      const v = body.notes ? String(body.notes).trim() : null
      if (v !== session.notes) { data.notes = v; changes.push('یادداشت') }
    }

    // ——— ویرایش زمان/مدت/موضوع ———
    let newDate: Date | null = null
    let newDuration = session.durationMin
    if (body.date !== undefined) {
      const d = new Date(String(body.date))
      if (isNaN(d.getTime())) return NextResponse.json({ error: 'تاریخ معتبر نیست' }, { status: 400 })
      if (d.getTime() !== session.date.getTime()) { newDate = d; data.date = d; changes.push(`تاریخ → ${formatJalaliLong(d)}`) }
    }
    if (body.durationMin !== undefined) {
      const dm = parseInt(String(body.durationMin), 10)
      if (!dm || dm < 5 || dm > 600)
        return NextResponse.json({ error: 'مدت کلاس معتبر نیست (۵ تا ۶۰۰ دقیقه)' }, { status: 400 })
      newDuration = dm
      if (dm !== session.durationMin) { data.durationMin = dm; changes.push(`مدت → ${dm} دقیقه`) }
    }
    if (body.topics !== undefined) {
      const t = String(body.topics).trim()
      if (!t) return NextResponse.json({ error: 'موضوع جلسه خالی است' }, { status: 400 })
      if (t !== session.topics) { data.topics = t; changes.push('موضوع') }
    }

    // ——— حضور و غیاب ———
    if (body.attendance !== undefined) {
      const a = body.attendance === null ? null : String(body.attendance)
      if (a !== null && !ATTENDANCE_VALUES.includes(a))
        return NextResponse.json({ error: 'وضعیت حضور نامعتبر است' }, { status: 400 })
      if (a !== session.attendance) {
        data.attendance = a
        const labels: Record<string, string> = { present: 'حاضر', late: 'تأخیر', absent: 'غیبت', excused: 'غیبت موجه' }
        changes.push(`حضور → ${a ? labels[a] : 'حذف ثبت'}`)
      }
    }
    if (body.lateMin !== undefined) {
      const lm = body.lateMin === null ? null : Math.max(0, Math.min(240, parseInt(String(body.lateMin), 10) || 0))
      if (lm !== session.lateMin) { data.lateMin = lm; if (lm) changes.push(`تأخیر ${lm} دقیقه`) }
    }
    if (body.attendanceNote !== undefined) {
      const n = body.attendanceNote ? String(body.attendanceNote).trim().slice(0, 500) : null
      if (n !== session.attendanceNote) { data.attendanceNote = n; changes.push('یادداشت حضور') }
    }

    // ——— جایگزینی استاد ———
    if (body.substituteName !== undefined) {
      const sn = body.substituteName ? String(body.substituteName).trim().slice(0, 80) : null
      if (sn !== session.substituteName) { data.substituteName = sn; changes.push(sn ? `استاد جایگزین: ${sn}` : 'حذف استاد جایگزین') }
    }

    // ——— تداخل زمانی پس از ویرایش تاریخ/مدت ———
    if (data.date !== undefined || data.durationMin !== undefined) {
      const start = (newDate ?? session.date).getTime()
      const end = start + newDuration * MIN
      const nearby = await db.session.findMany({
        where: {
          studentId: session.studentId,
          id: { not: id },
          date: { gte: new Date(start - 24 * 60 * MIN), lte: new Date(end + 24 * 60 * MIN) },
          status: { not: 'canceled' },
        },
      })
      const conflict = nearby.find((s) => {
        const sStart = s.date.getTime()
        const sEnd = sStart + s.durationMin * MIN
        return sStart < end && sEnd > start
      })
      if (conflict && body.force !== true) {
        return NextResponse.json(
          { error: 'تداخل زمانی: در این بازه جلسهٔ دیگری برای همین شاگرد ثبت است.', conflicts: [{ id: conflict.id, date: conflict.date.toISOString() }] },
          { status: 409 }
        )
      }
    }

    const updated = await db.session.update({ where: { id }, data })

    if (changes.length > 0) {
      void audit({
        actor: { id: teacher.id, name: teacher.name },
        action: 'session.update',
        entity: 'session',
        entityId: id,
        detail: changes.join(' | ').slice(0, 500),
      })
    }
    void kickSync() // سینک فوری: لغو/جبرانی/حضور/ویرایش جلسه همان لحظه به ربات می‌رسد
    return NextResponse.json({ session: updated })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const { id } = await params
    const session = await db.session.findUnique({ where: { id }, include: { student: { select: { name: true } } } })
    if (!session) return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۹ ممیزی (P1) — حذفِ جلسهٔ استادِ دیگر = 404؛ viewer = 403
    await assertOwnedStudent(teacher, session.studentId)
    if (session) {
      // مرحلهٔ ۸ ممیزی — سنگ‌مزارِ جلسه (+نظرسنجی‌اش) قبل از حذفِ محلی:
      // قبلاً sync فقط upsert بود و پیابرِ ابر جلسه را دوباره احیا می‌کرد
      // (با SessionFeedback کَسکِید که دوباره می‌آمد و FK هم می‌شکست).
      try {
        const sfb = await db.sessionFeedback.findUnique({ where: { sessionId: id }, select: { id: true } })
        await entomb('sessions', [id])
        if (sfb) await entomb('sfeedbacks', [sfb.id])
      } catch { /* سنگ‌مزار مانع حذفِ محلی نمی‌شود */ }
      void audit({
        actor: { id: teacher.id, name: teacher.name },
        action: 'session.delete',
        entity: 'session',
        entityId: id,
        detail: `${session.student.name} — ${formatJalaliLong(session.date)}`,
      })
    }
    await db.session.delete({ where: { id } })
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
