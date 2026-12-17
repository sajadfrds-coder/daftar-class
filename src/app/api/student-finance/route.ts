import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { errorResponse, HttpError } from '@/lib/rbac'
import { studentFinance, formatToman } from '@/lib/finance'
import { notifyTeacher, escapeTelegramHtml } from '@/lib/telegram'
import { verifyFamilyPublicId } from '@/lib/family'
import { allowRate, retryAfterSeconds } from '@/lib/rate-limit'
import { safeJson } from '@/lib/request-guard'

/**
 * فاز ۱ — وضعیت مالی از دید شاگرد/والدین:
 *  GET ?s=token   → وضعیت مالی خود شاگرد
 *  GET ?p=token   → وضعیت مالی همهٔ فرزندان (والدین — با parentToken)
 *  GET ?f=key     → وضعیت مالی فرزندان خانواده (حالت خانواده — با familyKey)
 *  POST { s, amount } → اعلام پرداخت از پنل شاگرد (در انتظار تایید استاد)
 */

/** پاسخ‌های این مسیر شخصی‌اند (توکن در URL/بدنه) — هرگز کش نشوند */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    const parentToken = searchParams.get('p') || ''
    const familyKey = searchParams.get('f') || ''

    if (token) {
      const student = await db.student.findUnique({ where: { token }, select: { id: true } })
      if (!student) throw new HttpError(404, 'لینک نامعتبر است')
      const finance = await studentFinance(student.id)
      const payments = await db.payment.findMany({
        where: { studentId: student.id, status: 'approved' },
        orderBy: { paidAt: 'desc' },
        take: 12,
        select: { id: true, amount: true, paidAt: true, note: true },
      })
      return NextResponse.json(
        {
          finance: finance
            ? {
                debt: finance.debt,
                paid: finance.paid,
                rate: finance.rate,
                packages: finance.activePackages.map((p) => ({
                  title: p.title,
                  remaining: p.remaining,
                  sessionsCount: p.sessionsCount,
                  status: p.status, // دور ۱۵ — منقضی هم دیده می‌شود
                })),
              }
            : null,
          payments: payments.map((p) => ({
            id: p.id,
            amount: p.amount,
            paidAt: p.paidAt ? p.paidAt.toISOString() : null,
            note: p.note,
          })),
        },
        { headers: NO_STORE }
      )
    }

    // نتیجهٔ مالی فرزندان — حالت parentToken و حالت familyKey (حالت خانواده)
    if (!parentToken && !familyKey) throw new HttpError(400, 'درخواست نامعتبر است')
    let familyKids: { id: string; name: string }[]
    if (familyKey) {
      // دور ۱۴ — کلید خام قابل حدس بود؛ فقط شناسهٔ مُهرخورده معتبر است
      const label = await verifyFamilyPublicId(familyKey)
      if (!label) throw new HttpError(404, 'لینک نامعتبر است')
      familyKids = await db.student.findMany({
        where: { familyKey: label, archived: false },
        select: { id: true, name: true },
      })
    } else {
      const kids = await db.student.findMany({
        where: { parentToken },
        select: { id: true, name: true, familyKey: true },
      })
      familyKids = kids[0]?.familyKey
        ? await db.student.findMany({
            where: { familyKey: kids[0].familyKey },
            select: { id: true, name: true },
          })
        : kids
    }
    if (familyKids.length === 0) throw new HttpError(404, 'لینک نامعتبر است')

    const result: {
      name: string
      debt: number
      paid: number
      packages: { title: string; remaining: number; sessionsCount: number }[]
    }[] = []
    for (const kid of familyKids) {
      const finance = await studentFinance(kid.id)
      if (finance) {
        result.push({
          name: kid.name,
          debt: finance.debt,
          paid: finance.paid,
          packages: finance.activePackages.map((p) => ({ title: p.title, remaining: p.remaining, sessionsCount: p.sessionsCount, status: p.status })),
        })
      }
    }
    return NextResponse.json(
      { children: result, totalDebt: result.reduce((a, r) => a + Math.max(0, r.debt), 0) },
      { headers: NO_STORE }
    )
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    // درخواست پرداخت از پنل شاگرد (بدون رسید): ثبت pending + اطلاع به استاد
    const body = await safeJson(request, 8_000)
    const token = String(body.s || '')
    const amount = Math.max(0, Math.round(Number(body.amount) || 0))

    // مرحلهٔ ۱ (ضد اسپم): حداکثر ۵ اعلام پرداخت در ۱۰ دقیقه به‌ازای هر لینک شاگرد
    if (!allowRate(`pf:${token}`, 5, 10 * 60_000)) {
      return NextResponse.json(
        { error: 'درخواست‌ها زیاد بود — چند دقیقه دیگر دوباره امتحان کن' },
        { status: 429, headers: { 'retry-after': String(retryAfterSeconds(`pf:${token}`)) } }
      )
    }

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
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
    return NextResponse.json({ ok: true, id: p.id }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}
