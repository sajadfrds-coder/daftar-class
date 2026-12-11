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

export function normalizeRole(r?: string | null): Role {
  return r === 'teacher' || r === 'viewer' ? r : 'owner'
}

/** آیا این نقش اجازهٔ تغییر داده دارد؟ */
export function canWrite(role: string | null | undefined): boolean {
  return normalizeRole(role) !== 'viewer'
}

/** آیا این نقش مدیریت سازمان (اساتید، نقش‌ها، آمار کلی) دارد؟ */
export function canManageOrg(role: string | null | undefined): boolean {
  return normalizeRole(role) === 'owner'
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

/** پاسخ خطای استاندارد برای routeها */
export function errorResponse(e: unknown): NextResponse {
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message }, { status: e.status })
  }
  console.error('[api] error', e)
  const msg = e instanceof Error ? e.message : 'خطای نامشخص'
  return NextResponse.json({ error: msg }, { status: 500 })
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
