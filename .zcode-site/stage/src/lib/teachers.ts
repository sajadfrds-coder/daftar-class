import { scryptSync, randomBytes, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { teacherPerms } from '@/lib/permissions'

/**
 * حالت چند-استاد — هر استاد حساب خودش با رمز؛ دادهٔ هر استاد مستقل است.
 *
 * مدل دسترسی:
 *  - یک استاد «باز» (passwordHash = «-») وجود دارد که بدون رمز وارد می‌شود.
 *    اگر فقط همان وجود دارد، برنامه مثل قبل بدون صفحهٔ ورود باز می‌شود.
 *  - وقتی استادِ دارای رمز ساخته شود، ورود فقط با کوکی معتبر ممکن است.
 *  - شاگردها با teacherId به استاد وصل‌اند؛ کوکی جاری تعیین می‌کند دادهٔ کی دیده شود.
 */

export const TEACHER_COOKIE = 'dk-teacher'

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(pw, salt, 32).toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(pw: string, stored: string): boolean {
  if (stored === '-') return true
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  try {
    const test = scryptSync(pw, salt, 32)
    return timingSafeEqual(Buffer.from(hash, 'hex'), test)
  } catch {
    return false
  }
}

/** استادِ پیش‌فرض (بدون رمز) — یک‌بار ساخته می‌شود و شاگردهای قدیمی به او وصل می‌شوند */
export async function ensureDefaultTeacher(): Promise<void> {
  const count = await db.teacher.count()
  if (count === 0) {
    const name = (await getTeacherName()) || 'استاد'
    await db.teacher.create({ data: { name, passwordHash: '-' } })
  }
  // شاگردهای بدون استاد (رکوردهای بازیابی‌شده از بکاپ و…) به استادِ باز وصل می‌شوند
  // تا در پنل دیده شوند — این کار idempotent است و بار اضافه‌ای ندارد.
  const open = await db.teacher.findFirst({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
  if (open) {
    // هماهنگ‌سازی نام استادِ باز با تنظیمات (مثلاً بعد از تغییر نام معلم)
    const name = (await getTeacherName()) || open.name
    if (name !== open.name) {
      await db.teacher.update({ where: { id: open.id }, data: { name } })
    }
    await db.student.updateMany({ where: { teacherId: null }, data: { teacherId: open.id } })
  }
}

export interface TeacherInfo {
  id: string
  name: string
  hasPassword: boolean
  /** نقش: owner | teacher | viewer */
  role: string
  /** دسترسی‌های تفصیلی (نسخهٔ ۱۴) — نقشهٔ key → فعال؟ */
  permissions?: Record<string, boolean>
}

export async function listTeachers(): Promise<TeacherInfo[]> {
  const rows = await db.teacher.findMany({ orderBy: { createdAt: 'asc' } })
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    hasPassword: t.passwordHash !== '-',
    role: t.role === 'teacher' || t.role === 'viewer' ? t.role : 'owner',
    permissions: teacherPerms(t),
  }))
}

function toInfo(t: { id: string; name: string; passwordHash: string; role: string; permissions?: string | null }): TeacherInfo {
  return {
    id: t.id,
    name: t.name,
    hasPassword: t.passwordHash !== '-',
    role: t.role === 'teacher' || t.role === 'viewer' ? t.role : 'owner',
    permissions: teacherPerms(t),
  }
}

/**
 * استادِ جاری از روی کوکی درخواست.
 *   - کوکی معتبر → همان استاد
 *   - کوکی نامعتبر/نبود → استادِ باز (اگر هست) وگرنه null (یعنی ورود لازم است)
 */
export async function currentTeacher(request: Request): Promise<TeacherInfo | null> {
  const cookie = request.headers.get('cookie') || ''
  const m = cookie.match(new RegExp(`${TEACHER_COOKIE}=([^;]+)`))
  if (m) {
    const t = await db.teacher.findUnique({ where: { id: decodeURIComponent(m[1]) } })
    if (t) return toInfo(t)
  }
  const open = await db.teacher.findFirst({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
  if (open) return toInfo(open)
  return null
}

/** آیا صفحهٔ ورود لازم است؟ (هیچ استادِ بازی در دسترس نیست) */
export async function loginRequired(request: Request): Promise<boolean> {
  return (await currentTeacher(request)) === null
}

export function setTeacherCookie(response: Response, teacherId: string): void {
  response.headers.append(
    'set-cookie',
    `${TEACHER_COOKIE}=${encodeURIComponent(teacherId)}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`
  )
}

export function clearTeacherCookie(response: Response): void {
  response.headers.append('set-cookie', `${TEACHER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`)
}
