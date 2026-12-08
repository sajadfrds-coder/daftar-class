import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { currentTeacher } from '@/lib/teachers'
import { getTeacherName } from '@/lib/settings'
import { formatJalaliLong } from '@/lib/jalali'
import { formatToman } from '@/lib/finance'
import { studentFinance } from '@/lib/finance'

/** فاکتور/رسید چاپی پرداخت — GET /api/finance/invoice/[id] */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await schemaReady
    const { id } = await ctx.params
    const teacher = await currentTeacher(request)
    if (!teacher) return NextResponse.json({ error: 'ورود لازم است' }, { status: 401 })

    const payment = await db.payment.findUnique({ where: { id } })
    if (!payment) return NextResponse.json({ error: 'فاکتور پیدا نشد' }, { status: 404 })
    const paymentStudent = await db.student.findUnique({ where: { id: payment.studentId } })
    if (!paymentStudent || (paymentStudent.teacherId && paymentStudent.teacherId !== teacher.id)) {
      return NextResponse.json({ error: 'فاکتور پیدا نشد' }, { status: 404 })
    }

    const [teacherName, finance] = await Promise.all([getTeacherName(), studentFinance(payment.studentId)])
    const debt = finance ? finance.debt : 0
    const studentName = paymentStudent.name

    const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>رسید پرداخت — ${studentName}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Vazirmatn, 'Segoe UI', Tahoma, sans-serif; background: #f1f5f9; padding: 24px; color: #0f172a; }
  .sheet { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 40px rgba(2,6,23,.08); }
  .head { background: #1e293b; color: #fff; padding: 24px 28px; display: flex; justify-content: space-between; align-items: center; }
  .head h1 { font-size: 18px; }
  .head .no { font-size: 12px; opacity: .75; direction: ltr; }
  .body { padding: 28px; }
  .row { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px dashed #e2e8f0; font-size: 14px; }
  .row .k { color: #64748b; }
  .row .v { font-weight: 600; }
  .amount { margin: 22px 0; text-align: center; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 14px; padding: 18px; }
  .amount .n { font-size: 26px; font-weight: 800; color: #15803d; }
  .amount .l { font-size: 12px; color: #475569; margin-top: 4px; }
  .badge { display: inline-block; padding: 3px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .ok { background: #dcfce7; color: #166534; }
  .pend { background: #fef9c3; color: #854d0e; }
  .rej { background: #fee2e2; color: #991b1b; }
  .foot { padding: 18px 28px 26px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 12px; color: #64748b; }
  .sign { border-top: 1px solid #94a3b8; padding-top: 6px; width: 130px; text-align: center; }
  .note { font-size: 12px; color: #475569; background: #f8fafc; border-radius: 10px; padding: 10px 14px; margin-top: 14px; line-height: 1.9; }
  @media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; border-radius: 0; } .noprint { display: none; } }
</style>
</head>
<body>
<div class="sheet">
  <div class="head">
    <h1>رسید پرداخت شهریه</h1>
    <div class="no">شماره: ${payment.id.slice(-8).toUpperCase()}</div>
  </div>
  <div class="body">
    <div class="row"><span class="k">نام شاگرد</span><span class="v">${studentName}</span></div>
    <div class="row"><span class="k">کلاس زبان اسپانیایی — استاد</span><span class="v">${teacherName}</span></div>
    <div class="row"><span class="k">تاریخ پرداخت</span><span class="v">${formatJalaliLong(payment.paidAt)}</span></div>
    <div class="row"><span class="k">نوع</span><span class="v">${payment.kind === 'installment' ? 'قسط' : payment.kind === 'other' ? 'سایر' : 'شهریه'}</span></div>
    <div class="row"><span class="k">روش پرداخت</span><span class="v">${payment.method === 'cash' ? 'نقدی' : payment.method === 'card' ? 'کارت‌خوان' : payment.method === 'transfer' ? 'کارت به کارت' : payment.method || '—'}</span></div>
    <div class="row"><span class="k">وضعیت</span><span class="v"><span class="badge ${payment.status === 'approved' ? 'ok' : payment.status === 'pending' ? 'pend' : 'rej'}">${payment.status === 'approved' ? 'تاییدشده' : payment.status === 'pending' ? 'در انتظار تایید' : 'ردشده'}</span></span></div>
    <div class="amount">
      <div class="n">${formatToman(payment.amount)}</div>
      <div class="l">تومان</div>
    </div>
    <div class="row"><span class="k">ماندهٔ حساب پس از این پرداخت</span><span class="v ${debt > 0 ? '' : ''}">${debt > 0 ? formatToman(debt) + ' تومان بدهی' : 'تسویه ✅'}</span></div>
    ${payment.note ? `<div class="note">${payment.note}</div>` : ''}
  </div>
  <div class="foot">
    <div>دفتر کلاس — سامانهٔ مدیریت شاگردان</div>
    <div class="sign">امضا و مهر</div>
  </div>
</div>
<p class="noprint" style="text-align:center; margin-top:16px;">
  <button onclick="window.print()" style="font-family:inherit; font-size:14px; padding:10px 28px; border-radius:10px; border:0; background:#1e293b; color:#fff; cursor:pointer;">چاپ / ذخیرهٔ PDF</button>
</p>
</body>
</html>`
    return new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  } catch (e) {
    console.error('invoice error', e)
    return NextResponse.json({ error: 'خطا در ساخت فاکتور' }, { status: 500 })
  }
}
