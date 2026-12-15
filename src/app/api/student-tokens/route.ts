import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherContext, errorResponse, HttpError } from '@/lib/rbac'

/**
 * دور ۲۲ (P0-4) — API اختصاصی توکن‌های لینک شاگرد/والد:
 *  GET ?studentId=... → { token, parentToken } فقط برای استادِ صاحب شاگرد (یا مالک)
 *  GET (بدون پارامتر) → فهرست توکن‌های همهٔ شاگردهای همین استاد (مالک: همه)
 *
 * توکن‌ها از پاسخ عمومی داشبورد (/api/data) حذف شده‌اند و فقط از این مسیرِ
 * احراز-هویت‌شده و «در لحظهٔ نیاز» (QR، کپی لینک، ایمیل) دریافت می‌شوند.
 */
export async function GET(request: Request) {
  try {
    await schemaReady
    const ctx = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId') || ''

    if (studentId) {
      const s = await db.student.findUnique({
        where: { id: studentId },
        select: { token: true, parentToken: true, teacherId: true },
      })
      // دور ۲۳ (P1-5): رکورد بی‌مالک (teacherId=null) قبلاً از شرط مالکیت
      // «می‌گذشت» و هر استادی توکنش را می‌گرفت — حالا فقط مالکِ دقیق یا owner.
      if (!s || (ctx.role !== 'owner' && s.teacherId !== ctx.id)) {
        throw new HttpError(404, 'شاگرد پیدا نشد')
      }
      return NextResponse.json({ token: s.token, parentToken: s.parentToken })
    }

    const rows = await db.student.findMany({
      where: { archived: false, ...(ctx.role !== 'owner' ? { teacherId: ctx.id } : {}) },
      select: { id: true, token: true, parentToken: true },
      orderBy: { createdAt: 'asc' },
    })
    return NextResponse.json({ tokens: rows })
  } catch (e) {
    return errorResponse(e)
  }
}
