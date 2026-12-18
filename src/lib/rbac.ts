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

/** پاسخ خطای استاندارد برای routeها — دور ۲۱: پیام خام هرگز به کاربر نمی‌رود */
export function errorResponse(e: unknown): NextResponse {
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message }, { status: e.status, headers: NO_STORE })
  }
  console.error('[api] error', e)
  const code = (e as { code?: string })?.code
  if (code === 'P2002') {
    return NextResponse.json({ error: 'این مقدار قبلاً ثبت شده — رکورد تکراری است' }, { status: 409, headers: NO_STORE })
  }
  if (code === 'P2003') {
    return NextResponse.json({ error: 'رکورد مرجع پیدا نشد — ابتدا رکورد وابسته را بساز' }, { status: 400, headers: NO_STORE })
  }
  if (code === 'P2025') {
    return NextResponse.json({ error: 'رکورد پیدا نشد' }, { status: 404, headers: NO_STORE })
  }
  return NextResponse.json({ error: 'خطای داخلی سرور' }, { status: 500, headers: NO_STORE })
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
