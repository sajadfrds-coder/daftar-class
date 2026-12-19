import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, audit, errorResponse, HttpError } from '@/lib/rbac'
import { financeOverview, studentFinance, setDefaultRate, getDebtThreshold, syncPackages } from '@/lib/finance'
import { setSetting } from '@/lib/settings'
import { kickSync } from '@/lib/sync'
import { paymentCreateSchema, expenseCreateSchema } from '@/lib/api-schemas'  // دور ۳۴ (مرحلهٔ ۳۰): zod  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * فاز ۱ — مالی:
 *  GET  → خلاصهٔ کامل (بدهی‌ها، درآمد ماه، پکیج‌ها، هزینه‌ها) + آخرین تراکنش‌ها
 *  POST → add_payment | payment_status | delete_payment | add_expense | delete_expense |
 *         add_package | delete_package | set_student_rate | set_default_rate | set_threshold | student_detail
 */

async function ownedStudent(teacherId: string, studentId: string) {
  const s = await db.student.findUnique({ where: { id: studentId } })
  if (!s || (s.teacherId && s.teacherId !== teacherId)) throw new HttpError(404, 'شاگرد پیدا نشد')
  return s
}

async function paymentOwned(teacherId: string, id: string) {
  const p = await db.payment.findUnique({ where: { id } })
  if (!p) return null
  const student = await db.student.findUnique({ where: { id: p.studentId } })
  if (!student || (student.teacherId && student.teacherId !== teacherId)) return null
  return p
}

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)

    const [overview, payments, expenses, studentRows] = await Promise.all([
      financeOverview(teacher.id),
      db.payment.findMany({
        where: { teacherId: teacher.id },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      db.expense.findMany({
        where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] },
        orderBy: { spentAt: 'desc' },
        take: 100,
      }),
      db.student.findMany({ where: { teacherId: teacher.id }, select: { id: true, name: true } }),
    ])
    const nameById = new Map(studentRows.map((s) => [s.id, s.name]))

    return NextResponse.json({
      overview,
      payments: payments.map((p) => ({
        id: p.id,
        studentId: p.studentId,
        studentName: nameById.get(p.studentId) || '—',
        amount: p.amount,
        kind: p.kind,
        method: p.method,
        status: p.status,
        source: p.source,
        receiptPath: p.receiptPath,
        note: p.note,
        dueAt: p.dueAt?.toISOString() ?? null,
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
      })),
      expenses: expenses.map((e) => ({
        id: e.id,
        title: e.title,
        amount: e.amount,
        category: e.category,
        note: e.note,
        spentAt: e.spentAt.toISOString(),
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
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await safeJson<Record<string, any>>(request)
    const action = String(body.action || '')
    const num = (v: unknown) => Math.max(0, Math.round(Number(v) || 0))

    if (action === 'student_detail') {
      const student = await db.student.findUnique({ where: { id: String(body.studentId || '') } })
      if (!student || (student.teacherId && student.teacherId !== teacher.id)) throw new HttpError(404, 'شاگرد پیدا نشد')
      const detail = await studentFinance(student.id)
      return NextResponse.json({ detail })
    }

    if (action === 'add_payment') {
      // دور ۳۴ (مرحلهٔ ۳۰) — zod: مبلغ/متد/یادداشت پیش از هر کوئری اعتبارسنجی می‌شود
      const pv = paymentCreateSchema.safeParse({
        studentId: body.studentId, amount: body.amount, method: body.method,
        note: body.note, paidAt: body.dueAt ?? body.paidAt, packageId: body.packageId,
      })
      if (!pv.success) throw new HttpError(400, pv.error.issues[0]?.message ?? 'مبلغ را درست وارد کن')
      const studentId = pv.data.studentId
      await ownedStudent(teacher.id, studentId)
      const amount = pv.data.amount
      const dueAt = body.dueAt ? new Date(String(body.dueAt)) : null
      const p = await db.payment.create({
        data: {
          studentId,
          teacherId: teacher.id,
          amount,
          kind: body.kind === 'installment' ? 'installment' : body.kind === 'other' ? 'other' : 'tuition',
          method: body.method ? String(body.method) : null,
          status: body.status === 'pending' || dueAt ? 'pending' : 'approved',
          note: body.note ? String(body.note).slice(0, 300) : null,
          dueAt,
          // دور ۲۲: پرداختِ در انتظار تاریخ پرداخت ندارد — تاریخِ ثبتِ درخواست = createdAt
          paidAt: body.status === 'pending' || dueAt ? null : new Date(),
        },
      })
      await audit({ actor: teacher, action: 'payment_add', entity: 'Payment', entityId: p.id, detail: `${amount} تومان` })
      void kickSync()
      return NextResponse.json({ ok: true, id: p.id })
    }

    if (action === 'payment_status') {
      const id = String(body.id || '')
      const status = body.status === 'rejected' ? 'rejected' : 'approved'
      const p = await paymentOwned(teacher.id, id)
      if (!p) throw new HttpError(404, 'پرداخت پیدا نشد')
      await db.payment.update({
        where: { id },
        data: { status, ...(status === 'approved' ? { paidAt: new Date() } : {}) },
      })
      await audit({ actor: teacher, action: `payment_${status}`, entity: 'Payment', entityId: id, detail: `${p.amount} تومان` })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete_payment') {
      const id = String(body.id || '')
      const p = await paymentOwned(teacher.id, id)
      if (!p) throw new HttpError(404, 'پرداخت پیدا نشد')
      await entomb('payments', [id])
      await db.payment.delete({ where: { id } })
      await audit({ actor: teacher, action: 'payment_delete', entity: 'Payment', entityId: id, detail: `${p.amount} تومان` })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'add_expense') {
      // دور ۳۴ (مرحلهٔ ۳۰) — zod
      const ev = expenseCreateSchema.safeParse({
        title: body.title, amount: body.amount, category: body.category,
        note: body.note, date: body.spentAt,
      })
      if (!ev.success) throw new HttpError(400, ev.error.issues[0]?.message ?? 'عنوان و مبلغ هزینه را درست وارد کن')
      const amount = ev.data.amount
      const e = await db.expense.create({
        data: {
          teacherId: teacher.id,
          title: String(body.title).slice(0, 200),
          amount,
          category: body.category ? String(body.category) : null,
          note: body.note ? String(body.note).slice(0, 300) : null,
          spentAt: body.spentAt ? new Date(String(body.spentAt)) : new Date(),
        },
      })
      await audit({ actor: teacher, action: 'expense_add', entity: 'Expense', entityId: e.id, detail: `${amount} تومان` })
      void kickSync()
      return NextResponse.json({ ok: true, id: e.id })
    }

    if (action === 'delete_expense') {
      const id = String(body.id || '')
      const e = await db.expense.findUnique({ where: { id } })
      if (!e || (e.teacherId && e.teacherId !== teacher.id)) throw new HttpError(404, 'هزینه پیدا نشد')
      await entomb('expenses', [id])
      await db.expense.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'add_package') {
      const studentId = String(body.studentId || '')
      await ownedStudent(teacher.id, studentId)
      const sessionsCount = Math.max(1, Math.round(Number(body.sessionsCount) || 0))
      const p = await db.package.create({
        data: {
          studentId,
          teacherId: teacher.id,
          title: String(body.title || `بستهٔ ${sessionsCount} جلسه‌ای`).slice(0, 120),
          sessionsCount,
          price: num(body.price),
          note: body.note ? String(body.note).slice(0, 300) : null,
          expiresAt: body.expiresAt ? new Date(String(body.expiresAt)) : null,
        },
      })
      // پولِ پکیج هم وارد دفتر کل می‌شود
      if (num(body.price) > 0) {
        await db.payment.create({
          data: {
            studentId,
            teacherId: teacher.id,
            amount: num(body.price),
            kind: 'tuition',
            method: body.method ? String(body.method) : null,
            status: 'approved',
            // مرحلهٔ ۲ ممیزی (P0): پرداختِ تأییدشده باید paidAt داشته باشد —
            // بدون آن هرگز در «paid/درآمد ماه» حساب نمی‌شد و بدهی غلط می‌ماند.
            paidAt: new Date(),
            note: `خرید ${p.title}`,
          },
        })
      }
      await syncPackages(teacher.id)
      await audit({ actor: teacher, action: 'package_add', entity: 'Package', entityId: p.id, detail: `${sessionsCount} جلسه` })
      // دور ۴۱ — خرید پکیج/ثبت‌نام دوره → نظرسنجی خودکار برای شاگرد
      const { sendCourseSurvey } = await import('@/lib/course-survey')
      void sendCourseSurvey(studentId, 'package', p.id, p.title).catch(() => {})
      void kickSync()
      return NextResponse.json({ ok: true, id: p.id })
    }

    if (action === 'delete_package') {
      const id = String(body.id || '')
      const p = await db.package.findUnique({ where: { id } })
      if (!p || (p.teacherId && p.teacherId !== teacher.id)) throw new HttpError(404, 'پکیج پیدا نشد')
      await entomb('packages', [id])
      await db.package.delete({ where: { id } })
      await syncPackages(teacher.id)
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_student_rate') {
      const studentId = String(body.studentId || '')
      await ownedStudent(teacher.id, studentId)
      await db.student.update({
        where: { id: studentId },
        data: {
          hourlyRate: body.hourlyRate === null || body.hourlyRate === '' ? null : num(body.hourlyRate),
          discountPercent: body.discountPercent == null ? null : Math.min(100, Math.max(0, Math.round(Number(body.discountPercent) || 0))),
          ...(body.billingStart ? { billingStart: new Date(String(body.billingStart)) } : {}),
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_default_rate') {
      await setDefaultRate(num(body.rate))
      await audit({ actor: teacher, action: 'rate_default', entity: 'Setting', detail: String(num(body.rate)) })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_threshold') {
      await setSetting('debtReminderThreshold', num(body.threshold))
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
