import { NextResponse } from 'next/server'
import { teacherContext, assertOwnedStudent, teacherOnly, errorResponse } from '@/lib/rbac'
import { listExchanges, exchangeStats } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { ensureExchangeArchiveSchema } from '@/lib/drive-exchange-archive-schema'
import { ensureExchangeGradeSchema } from '@/lib/drive-exchange-grade-schema'

/**
 * دور ۷۸ — فهرست و آمار دفتر کل مبادلهٔ اسناد: GET /api/drive-exchange/list
 *
 * پارامترها:
 *   studentId — فیلتر یک شاگرد (اختیاری؛ بدون آن نمای همهٔ شاگردها)
 *   direction — outbound | inbound (اختیاری)
 *   q        — جستجو در نام فایل و کپشن (اختیاری؛ دور ۸۲ گام ۴)
 *   archived — exclude | only (اختیاری؛ دور ۸۲ — تب‌های فعال/بایگانی)
 *   limit     — سقف ردیف‌ها (پیش‌فرض ۱۰۰، حداکثر ۳۰۰)
 *
 * خروجی: { exchanges: [...], stats: { outboundCount, inboundCount, totalBytes, lastExchangeAt } }
 * دور ۸۵ — هر ردیف exchanges حالا grade/gradedAt/feedback را هم برمی‌گرداند.
 * مالکیت: استادِ غیرمالک فقط مبادلاتِ شاگردهای خودش را می‌بیند — هم در فهرست،
 * هم در آمار (الگوی چند-استادی؛ شاگردِ فیلترشدهٔ استادِ دیگر → 404).
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // دور ۸ — دروازهٔ ورود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId') || undefined
    const directionParam = searchParams.get('direction')
    const direction =
      directionParam === 'outbound' || directionParam === 'inbound' ? directionParam : undefined
    // دور ۸۲ — مرزِ بستهٔ تصحیح: تب‌های فعال «exclude»، تبِ بایگانی «only»
    const archivedParam = searchParams.get('archived')
    const archived =
      archivedParam === 'exclude' || archivedParam === 'only' ? archivedParam : undefined
    // دور ۸۲ (گام ۴) — جستجو در نام فایل/کپشن (سقف ۱۰۰ نویسه)
    const q = searchParams.get('q')?.trim().slice(0, 100) || undefined
    const limit = Number(searchParams.get('limit') || '100')

    // مالکیتِ شاگردِ فیلترشده (شاگردِ استادِ دیگر → 404)
    if (studentId) await assertOwnedStudent(teacher, studentId)

    // owner همه را می‌بیند؛ استادِ همکار فقط شاگردهای خودش
    const ownerTeacherId = teacher.role === 'owner' ? undefined : teacher.id

    // دور ۷۸ (گام ۵ — پلِ زمانِ اجرا): جدولِ دفتر کل پیش از خواندن ساخته می‌شود
    // (idempotent) — تا زمانِ اعمالِ پچِ db.ts روی نمونه‌های بدونِ db push.
    // دور ۸۲ — ستون‌های آرشیو هم با ALTER خودشان را می‌رسانند.
    // دور ۸۵ — ستون‌های نمره (grade/gradedAt/gradedBy/feedback) هم همین‌جا.
    await ensureExchangeSchema()
    await ensureExchangeArchiveSchema()
    await ensureExchangeGradeSchema()

    const [exchanges, stats] = await Promise.all([
      listExchanges({ studentId, direction, limit, ownerTeacherId, archived, q }),
      exchangeStats({ studentId, ownerTeacherId, archived }),
    ])
    return NextResponse.json({ exchanges, stats })
  } catch (e) {
    return errorResponse(e)
  }
}
