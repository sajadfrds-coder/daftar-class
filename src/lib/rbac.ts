import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { currentTeacher, type TeacherInfo } from '@/lib/teachers'

/**
 * کنترل دسترسی نقش‌محور (فاز ۰) + لاگ ممیزی.
 *
 * نقش‌ها:
 *  - owner  : مالک — همه‌چیز + مدیریت اساتید + داشبورد آموزشگاه
 *  - teacher: استاد — همهٔ کارهای آموزشی خودش، بدون مدیریت سازمان
 *  - viewer : فقط‌خواندن — تغییر داده مجاز نیست
 */

export type Role = 'owner' | 'teacher' | 'viewer'

export const ROLE_LABELS: Record<string, string> = {
  owner: 'مالک',
  teacher: 'استاد',
  viewer: 'فقط‌خواندن',
}

/**
 * دور ۲۱ — fail-closed: نقش نامعتبر/خالی هرگز به «مالک» ارتقا نمی‌یابد؛
 * دادهٔ خراب باید دسترسی را محدود کند، نه باز.
 */
export function normalizeRole(r?: string | null): Role {
  if (r === 'owner' || r === 'teacher') return r
  return 'viewer'
}

/** آیا این نقش اجازهٔ تغییر داده دارد؟ */
export function canWrite(role: string | null | undefined): boolean {
  return normalizeRole(role) !== 'viewer'
}

/** آیا این نقش مدیریت سازمان (اساتید، نقش‌ها، آمار کلی) دارد؟ */
export function canManageOrg(role: string | null | undefined): boolean {
  return normalizeRole(role) === 'owner'
}

/**
 * مرحلهٔ ۴/۹ ممیزی (P0) — گیت مرکزیِ مالکیت شاگرد:
 * استاد فقط شاگردِ خودش؛ owner همه؛ شاگردِ دیگر/ناموجود → 404
 * (404 نه 403، تا وجودِ شاگردِ استادِ دیگر افشا نشود). الگویِ همان
 * ownedStudentِ محلیِ finance و ownedStudentContextِ ai — از این پس مرکزی.
 */
export async function assertOwnedStudent(
  ctx: { id: string; role?: string | null },
  studentId: string
): Promise<void> {
  const s = await db.student.findUnique({ where: { id: studentId }, select: { teacherId: true } })
  if (!s || (s.teacherId && s.teacherId !== ctx.id && ctx.role !== 'owner')) {
    throw new HttpError(404, 'شاگرد پیدا نشد')
  }
}

/**
 * مرحلهٔ ۱۰ ممیزی (P1) — گیت مالکیتِ ردیفِ عمومی برای جداول
 * با ستونِ teacherId قابل‌نال (Handout و مانند آن):
 * ردیفِ استادِ دیگر/ناموجود → 404؛ ردیفِ بی‌استاد (teacherId=null)
 * فقط owner می‌بیند؛ owner همه را می‌بیند.
 */
export async function assertOwnedRow(
  ctx: { id: string; role?: string | null },
  table: 'handout',
  rowId: string
): Promise<void> {
  const row = await db.handout.findUnique({ where: { id: rowId }, select: { teacherId: true } })
  const owner = row?.teacherId
  if (!row || (owner ? owner !== ctx.id && ctx.role !== 'owner' : ctx.role !== 'owner')) {
    throw new HttpError(404, 'جزوه پیدا نشد')
  }
}

/** استاد جاری + تضمین نقش — برای مسیرهای API */
export async function teacherContext(request: Request): Promise<TeacherInfo & { role: Role }> {
  const t = await currentTeacher(request)
  if (!t) throw new HttpError(401, 'برای این کار باید وارد شوی')
  const row = await db.teacher.findUnique({ where: { id: t.id }, select: { role: true } })
  return { ...t, role: normalizeRole(row?.role) }
}

/**
 * دور ۸ — دروازهٔ یک‌خطی برای APIهای استاد:
 * null یعنی «استاد وارد شده، ادامه بده»؛ غیر-null یعنی پاسخ ۴۰۱ آمادهٔ ارسال.
 * تا پیش از این دور، بیش از ۲۰ مسیر استاد (reset/settings/backup/telegram/…)
 * هیچ بررسی ورودی نداشتند و روی سایت عمومی برای همه باز بودند.
 */
export async function teacherOnly(request: Request): Promise<NextResponse | null> {
  const t = await currentTeacher(request)
  if (t) return null
  return NextResponse.json(
    { error: 'برای این کار باید وارد شوی', loginRequired: true },
    { status: 401 }
  )
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// دور ۴۲ — پاسخ خطا هم no-store: خطای توکن‌محور (لینک نامعتبر و…) اگر کش شود،
// متن/کد وضعیتش بین کاربرها نشت می‌کند و «لینک اشتباه» یکبار‌برای‌همیشه ۴۰۴ می‌ماند
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * دور ۶۶ (مرحلهٔ ۳۰ نقشهٔ ۱۰۰) — لاگ ساخت‌یافتهٔ خطاهای API: به‌جای «console.error با شیءِ خام»،
 * یک خطِ JSON قابل‌گرِپ در run.log می‌نشیند (scope + کد پرایسما + پیام + اولین قابِ استک).
 * انگیزه: ۵۰۰های گمنامِ امروز در run.log قابل ردیابی نبودند.
 */
export function logApiError(scope: string, e: unknown): void {
  const err = e instanceof Error ? e.message : String(e)
  const code = (e as { code?: string })?.code
  const frame = e instanceof Error && e.stack ? e.stack.split('\n')[1] : undefined
  const line: Record<string, unknown> = { t: new Date().toISOString(), lvl: 'error', src: 'api', scope, err }
  if (code) line.code = code
  if (frame) line.frame = frame.trim()
  console.error('[api-error]', JSON.stringify(line))
}

/** گزینه‌های errorResponse — دور ۶۶ */
export interface ErrorOpts {
  /** نام مسیر برای لاگ ساخت‌یافته — مثل 'GET /api/analytics' */
  scope?: string
  /** پیام جایگزین برای خطاهای غیرمنتظره (پیش‌فرض: «خطای داخلی سرور») */
  fallback?: string
  /** فیلدهای اضافهٔ پاسخ — مثل { ok: false } برای مسیرهای سینک */
  extra?: Record<string, unknown>
}

/**
 * پاسخ خطای استاندارد برای routeها — دور ۲۱: پیام خام هرگز به کاربر نمی‌رود.
 * دور ۶۶ (مراحل ۲۱/۲۴/۲۸/۳۰): آرگومان دوم — scope برای لاگ ساخت‌یافته، fallback
 * برای حفظ پیام فارسیِ مسیر، extra برای فیلدهای هم‌نشین. HttpError→کد وضعیتِ
 * خودش؛ P2002→409؛ P2003→400؛ P2025→404؛ بقیه→۵۰۰ با پیام استاندارد.
 */
export function errorResponse(e: unknown, opts: ErrorOpts = {}): NextResponse {
  const extra = opts.extra || {}
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message, ...extra }, { status: e.status, headers: NO_STORE })
  }
  logApiError(opts.scope || 'api', e)
  const code = (e as { code?: string })?.code
  if (code === 'P2002') {
    return NextResponse.json({ error: 'این مقدار قبلاً ثبت شده — رکورد تکراری است', ...extra }, { status: 409, headers: NO_STORE })
  }
  if (code === 'P2003') {
    return NextResponse.json({ error: 'رکورد مرجع پیدا نشد — ابتدا رکورد وابسته را بساز', ...extra }, { status: 400, headers: NO_STORE })
  }
  if (code === 'P2025') {
    return NextResponse.json({ error: 'رکورد پیدا نشد', ...extra }, { status: 404, headers: NO_STORE })
  }
  return NextResponse.json({ error: opts.fallback || 'خطای داخلی سرور', ...extra }, { status: 500, headers: NO_STORE })
}

/** ثبت رویداد ممیزی — خطا هرگز جریان اصلی را نمی‌شکند */
export async function audit(opts: {
  actor?: { id: string; name: string } | null
  action: string
  entity: string
  entityId?: string | null
  detail?: string | null
}): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        actorId: opts.actor?.id ?? null,
        actorName: opts.actor?.name ?? null,
        action: opts.action,
        entity: opts.entity,
        entityId: opts.entityId ?? null,
        detail: opts.detail?.slice(0, 500) ?? null,
      },
    })
  } catch (e) {
    console.warn('[audit] failed', e instanceof Error ? e.message : e)
  }
}
