import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'crypto'
import { db } from '@/lib/db'
import { getTeacherName, getSetting, setSetting } from '@/lib/settings'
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

/** ——— دور ۲۱ (امنیت): کوکی امضاشده —————————————————————————
 * قبلاً کوکی فقط teacherId خام بود و هر کسی با دانستن id (که از
 * GET /api/auth عمومی می‌آمد) می‌توانست کوکی جعل کند و خودش را
 * استاد دیگری جا بزند. حالا مقدار کوکی «<id>.<hmac32>» است و
 * رازِ امضا در DB (Setting) ساخته و نگهداری می‌شود؛ چون با سینک
 * دو-جهته بین نمونه‌ها می‌رود، کوکی روی هر دو نمونه معتبر است.
 */
let sessionSecretCache: string | null = null
async function sessionSecret(): Promise<string> {
  if (sessionSecretCache) return sessionSecretCache
  const row = await getSetting<{ v?: string }>('dk_session_secret')
  if (row?.v && row.v.length >= 32) {
    sessionSecretCache = row.v
    return row.v
  }
  const v = randomBytes(32).toString('hex')
  await setSetting('dk_session_secret', { v })
  sessionSecretCache = v
  return v
}

function signTeacherId(id: string, secret: string): string {
  return createHmac('sha256', secret).update(`teacher:${id}`).digest('hex').slice(0, 32)
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
  }
}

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
    role: normalizeRoleLocal(t.role),
    permissions: teacherPerms(t),
  }))
}

function normalizeRoleLocal(r?: string | null): string {
  // fail-closed (دور ۲۱): نقش نامعتبر/خالی هرگز «مالک» نمی‌شود
  if (r === 'owner' || r === 'teacher') return r
  return 'viewer'
}

function toInfo(t: { id: string; name: string; passwordHash: string; role: string; permissions?: string | null }): TeacherInfo {
  return {
    id: t.id,
    name: t.name,
    hasPassword: t.passwordHash !== '-',
    role: normalizeRoleLocal(t.role),
    permissions: teacherPerms(t),
  }
}

/**
 * استادِ جاری از روی کوکی **امضاشده** درخواست (دور ۲۱):
 *   - کوکی معتبر → همان استاد
 *   - کوکی نامعتبر/نبود → فقط وقتی هیچ استادِ رمزداری وجود ندارد،
 *     استادِ باز (نصب تازهٔ بدون-رمز)؛ وگرنه null (یعنی ورود لازم است).
 *     قبلاً fallback به استادِ باز هم وقتی استاد رمزدار بود انجام می‌شد
 *     که یعنی «ورود خودکار بدون رمز به حساب استاد».
 */
let openFallbackCache: { at: number; hasProtected: boolean } | null = null
const OPEN_FALLBACK_TTL_MS = 30_000

export async function currentTeacher(request: Request): Promise<TeacherInfo | null> {
  const cookie = request.headers.get('cookie') || ''
  const m = cookie.match(new RegExp(`${TEACHER_COOKIE}=([^;]+)`))
  if (m) {
    const raw = decodeURIComponent(m[1])
    const dot = raw.lastIndexOf('.')
    if (dot > 0) {
      const id = raw.slice(0, dot)
      const sig = raw.slice(dot + 1)
      const secret = await sessionSecret()
      if (safeEqualHex(sig, signTeacherId(id, secret))) {
        const t = await db.teacher.findUnique({ where: { id } })
        if (t) return toInfo(t)
      }
    }
  }
  // fallback فقط در نصبِ تک-استادیِ باز (هیچ استاد رمزدار نیست)
  const now = Date.now()
  if (!openFallbackCache || now - openFallbackCache.at > OPEN_FALLBACK_TTL_MS) {
    const hasProtected = await db.teacher.count({ where: { passwordHash: { not: '-' } } }) > 0
    openFallbackCache = { at: now, hasProtected }
  }
  if (openFallbackCache.hasProtected) return null
  const open = await db.teacher.findFirst({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
  if (open) return toInfo(open)
  return null
}

/** آیا صفحهٔ ورود لازم است؟ (هیچ استادِ بازی در دسترس نیست) */
export async function loginRequired(request: Request): Promise<boolean> {
  return (await currentTeacher(request)) === null
}

export async function setTeacherCookie(response: Response, teacherId: string): Promise<void> {
  const secret = await sessionSecret()
  const val = `${teacherId}.${signTeacherId(teacherId, secret)}`
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  response.headers.append(
    'set-cookie',
    `${TEACHER_COOKIE}=${encodeURIComponent(val)}; Path=/; Max-Age=${60 * 60 * 24 * 30}; HttpOnly; SameSite=Lax${secure}`
  )
}

export function clearTeacherCookie(response: Response): void {
  response.headers.append('set-cookie', `${TEACHER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`)
}
