import { NextResponse } from 'next/server'
import { teacherContext, canWrite, teacherOnly, errorResponse } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'
import { gradeExchanges } from '@/lib/drive-exchange'
import { ensureExchangeSchema } from '@/lib/drive-exchange-schema'
import { ensureExchangeGradeSchema } from '@/lib/drive-exchange-grade-schema'
import { parseGradeInput } from '@/lib/drive-bulk-core'

/**
 * دور ۸۵ — چرخهٔ نمرهٔ سند: POST /api/drive-exchange/grade
 *
 * بدنه: { ids: string[], grade?: 1..5, feedback?: string, notify?: boolean }
 *   • نمره و بازخورد هر دو اختیاری‌اند ولی دست‌کم یکی لازم است (parseGradeInput)
 *   • grade غایب = «فقط بازخورد»؛ ذخیره = جایگزینیِ کاملِ نمره و بازخوردِ قبلی
 *   • سقف‌ها: ۵۰ سند در هر دسته، بازخورد تا ۲۰۰۰ نویسه
 *   • notify پیش‌فرض true — اعلانِ مقاومِ «سندت بررسی شد» به شاگرد از
 *     قیفِ دور ۸۴ (گیتِ ماتریس + ارسال مستقیم + fallback صف)
 *
 * پاسخِ موفق: { ok: true, graded, notified, skipped: [{ id, fileName, reason }] }
 *   فقط ردیف‌های دریافتیِ شاگرد نمره می‌گیرند — سندِ ارسالیِ خودِ استاد
 *   skip می‌شود (reason فارسی). پاسخِ خطا: { error, skipped? } با ۴۰۰/۴۰۳/۴۰۴.
 *
 * ستون‌های grade/gradedAt/gradedBy/feedback پیش از کوئریِ Prisma با ALTER
 * خودشان را به نمونه‌های قدیمی می‌رسانند (ensureExchangeGradeSchema —
 * fail-soft؛ همین کار در بوتِ instrumentation هم انجام می‌شود).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60 // تا ۵۰ اعلانِ تلگرام از قیفِ مقاوم — همه fail-soft

export async function POST(request: Request) {
  // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقشِ فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }

    // بدنهٔ JSON — «null» خامِ سریال‌شده هم به {} می‌افتد (safeJson فقط JSONِ
    // خراب را ۴۰۰ می‌کند؛ null معتبر است ولی ورودیِ خالی یعنی خطای اعتبارسنجی)
    const body = await safeJson<Record<string, unknown>>(request)
    const parsed = parseGradeInput(body ?? {})
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 })
    }

    // دور ۷۸/۸۵ — رساندنِ جدول و ستون‌های نمره پیش از هر کوئریِ Prisma (idempotent)
    await ensureExchangeSchema()
    await ensureExchangeGradeSchema()

    const r = await gradeExchanges(
      { id: teacher.id, role: teacher.role },
      { ids: parsed.ids, grade: parsed.grade, feedback: parsed.feedback, notify: parsed.notify }
    )
    if (!r.ok) {
      return NextResponse.json(
        { error: r.error || 'ثبتِ نمره ناموفق بود', skipped: r.skipped },
        { status: r.status ?? 500 }
      )
    }
    return NextResponse.json({
      ok: true,
      graded: r.gradedIds.length,
      notified: r.notified,
      skipped: r.skipped,
    })
  } catch (e) {
    return errorResponse(e)
  }
}
