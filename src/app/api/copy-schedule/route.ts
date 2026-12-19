import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherContext, canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { randomBytes } from 'crypto'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * فاز ۴ — دو عملیات کمکی:
 *  POST → copy_schedule (کپی برنامهٔ یک بازه به هفتهٔ بعد — قابلیت ۲۰)
 *       | group_session (ثبت جلسهٔ گروهی برای همهٔ اعضا — قابلیت ۵)
 */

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

    // ——— کپی برنامه از بازهٔ قبل (۷ روز جابه‌جا) ———
    if (action === 'copy_schedule') {
      const studentId = String(body.studentId || '')
      const from = new Date(String(body.from))
      const to = new Date(String(body.to))
      if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from) {
        throw new HttpError(400, 'بازهٔ زمانی را درست انتخاب کن')
      }
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student || (student.teacherId && student.teacherId !== teacher.id)) throw new HttpError(404, 'شاگرد پیدا نشد')

      const sessions = await db.session.findMany({
        where: { studentId, date: { gte: from, lt: to } },
        orderBy: { date: 'asc' },
      })
      if (sessions.length === 0) throw new HttpError(400, 'در این بازه جلسه‌ای برای کپی نیست')

      // پیش‌فرض: هفتهٔ بعد — دور ۲۲: ۷×۲۴ ساعت (قبلاً ۷*60*60*1000 یعنی ۷ «ساعت» بود نه ۷ روز!)
      const shiftDays = 7 * 24 * 60 * 60 * 1000 * Math.max(1, Math.round(Number(body.weeks) || 1))
      let created = 0
      for (const s of sessions) {
        const newDate = new Date(s.date.getTime() + shiftDays)
        // تکراری نساز اگر همان روز از قبل جلسهٔ مشابه هست
        const dup = await db.session.findFirst({
          where: { studentId, date: { gte: new Date(newDate.getTime() - 3600_000), lt: new Date(newDate.getTime() + 3600_000) } },
        })
        if (dup) continue
        await db.session.create({
          data: {
            studentId,
            date: newDate,
            durationMin: s.durationMin,
            topics: s.topics,
            notes: s.notes ? `${s.notes}` : null,
            status: 'held',
            groupId: s.groupId,
            billable: s.billable,
          },
        })
        created++
      }
      void kickSync()
      return NextResponse.json({ ok: true, created })
    }

    // ——— جلسهٔ گروهی: برای همهٔ اعضای گروه یک جلسه ثبت می‌شود ———
    if (action === 'group_session') {
      const groupId = String(body.groupId || '')
      const group = await db.studentGroup.findUnique({ where: { id: groupId } })
      if (!group || (group.teacherId && group.teacherId !== teacher.id)) throw new HttpError(404, 'گروه پیدا نشد')
      const date = new Date(String(body.date))
      if (isNaN(date.getTime())) throw new HttpError(400, 'تاریخ را درست وارد کن')
      const durationMin = Math.max(15, Math.min(300, Math.round(Number(body.durationMin) || 90)))
      const topics = String(body.topics || 'کلاس گروهی').slice(0, 500)

      const members = await db.groupMember.findMany({ where: { groupId } })
      if (members.length === 0) throw new HttpError(400, 'گروه عضو ندارد')

      let created = 0
      for (const m of members) {
        await db.session.create({
          data: {
            studentId: m.studentId,
            date,
            durationMin,
            topics,
            notes: `گروه: ${group.name}`,
            status: 'held',
            groupId,
            billable: body.billable !== false,
          },
        })
        created++
      }
      void kickSync()
      return NextResponse.json({ ok: true, created })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
