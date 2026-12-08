import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { errorResponse, HttpError } from '@/lib/rbac'
import { studentFinance, formatToman } from '@/lib/finance'
import { notifyTeacher, escapeTelegramHtml } from '@/lib/telegram'

/**
 * فاز ۱ — وضعیت مالی از دید شاگرد/والدین:
 *  GET ?s=token   → وضعیت مالی خود شاگرد
 *  GET ?p=token   → وضعیت مالی همهٔ فرزندان (والدین)
 *  POST { s, amount } → اعلام پرداخت از پنل شاگرد (در انتظار تایید استاد)
 */
export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    const parentToken = searchParams.get('p') || ''

    if (token) {
      const student = await db.student.findUnique({ where: { token } })
      if (!student) throw new HttpError(404, 'لینک نامعتبر است')
      const finance = await studentFinance(student.id)
      const payments = await db.payment.findMany({
        where: { studentId: student.id, status: 'approved' },
        orderBy: { paidAt: 'desc' },
        take: 12,
      })
      return NextResponse.json({
        finance: finance
          ? {
              debt: finance.debt,
              paid: finance.paid,
              rate: finance.rate,
              packages: finance.activePackages.map((p) => ({
                title: p.title,
                remaining: p.remaining,
                sessionsCount: p.sessionsCount,
              })),
            }
          : null,
        payments: payments.map((p) => ({
          id: p.id,
          amount: p.amount,
          paidAt: p.paidAt.toISOString(),
          note: p.note,
        })),
      })
    }

    if (parentToken) {
      const kids = await db.student.findMany({ where: { parentToken } })
      if (kids.length === 0) throw new HttpError(404, 'لینک نامعتبر است')
      const familyKey = kids[0].familyKey
      const all = familyKey ? await db.student.findMany({ where: { familyKey } }) : kids
      const result: {
        name: string
        debt: number
        paid: number
        packages: { title: string; remaining: number; sessionsCount: number }[]
      }[] = []
      for (const kid of all) {
        const finance = await studentFinance(kid.id)
        if (finance) {
          result.push({
            name: kid.name,
            debt: finance.debt,
            paid: finance.paid,
            packages: finance.activePackages.map((p) => ({ title: p.title, remaining: p.remaining, sessionsCount: p.sessionsCount })),
          })
        }
      }
      return NextResponse.json({ children: result, totalDebt: result.reduce((a, r) => a + Math.max(0, r.debt), 0) })
    }

    throw new HttpError(400, 'درخواست نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    // درخواست پرداخت از پنل شاگرد (بدون رسید): ثبت pending + اطلاع به استاد
    const body = await request.json()
    const token = String(body.s || '')
    const amount = Math.max(0, Math.round(Number(body.amount) || 0))
    const student = await db.student.findUnique({ where: { token } })
    if (!student) throw new HttpError(404, 'لینک نامعتبر است')
    if (amount <= 0) throw new HttpError(400, 'مبلغ را درست وارد کن')

    const p = await db.payment.create({
      data: {
        studentId: student.id,
        teacherId: student.teacherId,
        amount,
        status: 'pending',
        source: 'panel',
        method: body.method ? String(body.method) : null,
        note: body.note ? String(body.note).slice(0, 300) : 'اعلام پرداخت از پنل شاگرد',
      },
    })
    void notifyTeacher(
      `💰 <b>اعلام پرداخت از پنل</b>\n${escapeTelegramHtml(student.name)}: ${formatToman(amount)} تومان — در انتظار تایید تو (تب مالی).`
    ).catch(() => {})
    return NextResponse.json({ ok: true, id: p.id })
  } catch (e) {
    return errorResponse(e)
  }
}
