import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'crypto'
import { db } from '@/lib/db'
import { getTeacherName, getSetting, setSetting, claimSettingFlag, insertSettingIgnore } from '@/lib/settings'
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

function signTeacherId(id: string, version: number, secret: string): string {
  // دور ۲۲: نسخهٔ نشست هم داخل امضا است — با تغییر رمز، کوکی‌های قدیمی باطل می‌شوند
  return createHmac('sha256', secret).update(`teacher:${id}:v${version}`).digest('hex').slice(0, 32)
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
  // دور ۲۲ (P0): حسابِ بدون رمز («-») دیگر هیچ رمزی را نمی‌پذیرد — ورود به آن ممنوع.
  // قفل‌کردن حسابِ باز فقط از مسیر «راه‌اندازی اولیه» (کد یک‌بارمصرف) یا استادی که
  // از قبل کوکی معتبر دارد انجام می‌شود.
  if (stored === '-') return false
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  try {
    const test = scryptSync(pw, salt, 32)
    return timingSafeEqual(Buffer.from(hash, 'hex'), test)
  } catch {
    return false
  }
}

/**
 * استادِ پیش‌فرض (بدون رمز) — یک‌بار ساخته می‌شود و شاگردهای قدیمی به او وصل می‌شوند.
 *
 * فاز ۲ (۱۴) — اجرای سبک‌تر و idempotent:
 * قبلاً هر فراخوانی (هر Poll سی‌ثانیه‌ای /api/data و هر /api/auth) سه پرس‌وجو +
 * یک updateMany با اسکنِ جدول Student اجرا می‌کرد (قفلِ نوشتنِ SQLite بی‌دلیل).
 * حالا:
 *  • حالت عادی (بدون شاگردِ بی‌استاد و اجرای کاملِ اخیر) فقط یک count ارزان می‌خورد
 *  • اجرای کامل هر ۶۰ ثانیه حداکثر یک‌بار، یا وقتی شاگردِ بی‌استاد واقعاً وجود دارد
 *  • فراخوانی‌های هم‌زمان همان یک اجرای کامل را share می‌کنند (ضد رقابتِ ساختِ دوباره)
 */
const ENSURE_INTERVAL_MS = 60_000
let lastFullEnsure = 0
let ensureInflight: Promise<void> | null = null

// مرحلهٔ ۱۸ ممیزی — گارد seed اتمیک: قبلاً check-then-act بود (count==0 → create)
// و دو پروسهٔ هم‌زمان (پنل + ربات هنگام بوت روی یک DB) هر دو count=۰ می‌دیدند
// و دو استادِ پیش‌فرض ساخته می‌شد. حالا با ردیف Setting به‌عنوان قفل اتمیک:
// create-if-absent فقط برای برندهٔ اول پاس می‌شود؛ اگر دارندهٔ قبلی پیش از
// ساختن مُرد باشد، مُهرِ >۱۰ثانیه‌ای تصاحب می‌شود (CAS از claimSettingFlag).
const SEED_CLAIM_KEY = 'seed:defaultTeacher'
async function claimSeed(): Promise<boolean> {
  // فاز ۲ (دور ۵۷) — پیش از این claim با create + P2002 بود: روی هر بوت که
  // ردیفِ claim از قبل موجود بود، prisma:error چاپ می‌شد و لاگِ بوت کثیف می‌ماند.
  // حالا: ردیف هست و تازه است → false؛ هست و کهنه → CAS؛ نیست → INSERT OR IGNORE.
  const marker = `t${Date.now()}`
  try {
    const cur = await db.setting.findUnique({ where: { key: SEED_CLAIM_KEY } })
    if (cur) {
      const ts = Number(String(JSON.parse(cur.value ?? '"t0"')).slice(1))
      if (Number.isFinite(ts) && Date.now() - ts <= 10_000) return false // کسی دیگر در جریانِ ساخت است
      return await claimSettingFlag(SEED_CLAIM_KEY, marker)
    }
    // ردیف نیست — درجِ اتمیکِ بی‌سروصدا (بدون P2002 در لاگ)
    return await insertSettingIgnore(SEED_CLAIM_KEY, marker)
  } catch {
    return false
  }
}

async function ensureDefaultTeacherFull(): Promise<void> {
  const count = await db.teacher.count()
  if (count === 0) {
    if (!(await claimSeed())) return // برندهٔ دیگری در حال ساخت است — پاس بعدی یتیم‌ها را می‌بندد
    const name = (await getTeacherName()) || 'استاد'
    await db.teacher.create({ data: { name, passwordHash: '-' } })
    // دور ۲۲: کد راه‌اندازی اولیه ساخته و در لاگ سرور چاپ می‌شود
    await ensureSetupCode()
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

export async function ensureDefaultTeacher(): Promise<void> {
  // هم‌زمانی: اگر اجرای کامل در جریان است، همهٔ فراخوانی‌ها همان را await می‌کنند
  if (ensureInflight) return ensureInflight
  const orphanCount = await db.student
    .count({ where: { teacherId: null } })
    .catch(() => null) // خطای schema/قدیمی → مثل حالت عادی رفتار کن
  if ((orphanCount === 0 || orphanCount === null) && Date.now() - lastFullEnsure < ENSURE_INTERVAL_MS) {
    return
  }
  ensureInflight = ensureDefaultTeacherFull()
    .then(() => {
      lastFullEnsure = Date.now()
    })
    .finally(() => {
      ensureInflight = null
    })
  return ensureInflight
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
 * استادِ جاری از روی کوکی **امضاشده** درخواست (دور ۲۱/۲۲):
 *   - کوکی معتبر و نسخهٔ نشست هم‌زمان → همان استاد
 *   - کوکی نامعتبر/نبود → null (یعنی ورود لازم است).
 *     دور ۲۲ (P0): «fallback» به استادِ بازِ بدون-رمز حذف شد — قبلاً هر بازدیدکنندهٔ
 *     ناشناس روی سایت عمومی، بدون هیچ احراز هویتی مالک حساب بازِ استاد تلقی می‌شد.
 *     راهِ ورودِ اولیهٔ نصبِ تازه: «راه‌اندازی اولیه» با کد یک‌بارمصرف است.
 */
export async function currentTeacher(request: Request): Promise<TeacherInfo | null> {
  const cookie = request.headers.get('cookie') || ''
  const m = cookie.match(new RegExp(`${TEACHER_COOKIE}=([^;]+)`))
  if (m) {
    const raw = decodeURIComponent(m[1])
    const parts = raw.split('.')
    let id = ''
    let version = 0
    let sig = ''
    if (parts.length === 3) {
      // فرمت جدید (دور ۲۲): <id>.<version>.<sig>
      ;[id, version, sig] = [parts[0], Number(parts[1]) || 0, parts[2]]
    } else if (parts.length === 2) {
      // کوکی‌های قدیمی (دور ۲۱): <id>.<sig> — نسخهٔ ۰
      ;[id, sig] = parts
    }
    if (id && sig) {
      const secret = await sessionSecret()
      if (safeEqualHex(sig, signTeacherId(id, version, secret))) {
        const t = await db.teacher.findUnique({ where: { id } })
        // دور ۲۲ (P0-3): نسخهٔ نشست با کوکی بخواند — تغییر رمز/ریست، سشن‌های قدیمی را باطل می‌کند
        if (t && (t.sessionVersion ?? 0) === version) return toInfo(t)
      }
    }
  }
  return null
}

/**
 * کد راه‌اندازی اولیه (دور ۲۲): فقط وقتی هیچ استادی رمز ندارد معتبر است؛
 * ۲۴ ساعت اعتبار دارد، در لاگ سرور چاپ می‌شود و با اولین استفاده/تعیین رمز بسته می‌شود.
 */
export async function ensureSetupCode(): Promise<string | null> {
  const protectedCount = await db.teacher.count({ where: { passwordHash: { not: '-' } } })
  if (protectedCount > 0) return null
  const rec = await getSetting<{ code?: string | null; at?: number }>('dk_setup_code')
  if (rec?.code && rec.at && Date.now() - rec.at < 24 * 3600_000) return rec.code
  const code = randomBytes(16).toString('hex') // ۱۲۸ بیت
  await setSetting('dk_setup_code', { code, at: Date.now() })
  console.warn('[setup] کد راه‌اندازی اولیهٔ رمز استاد ساخته شد — برای تعیین رمز مالک، از صفحهٔ ورود بخش «راه‌اندازی اولیه» استفاده کنید. کد فقط برای مالک سرور/آموزشگاه است.')
  console.warn('[setup] code = ' + code)
  return code
}

/** آیا صفحهٔ ورود لازم است؟ (هیچ کوکی معتبری نیست) */
export async function loginRequired(request: Request): Promise<boolean> {
  return (await currentTeacher(request)) === null
}

export async function setTeacherCookie(response: Response, teacher: { id: string; sessionVersion?: number }): Promise<void> {
  const secret = await sessionSecret()
  const version = teacher.sessionVersion ?? 0
  const val = `${teacher.id}.${version}.${signTeacherId(teacher.id, version, secret)}`
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  response.headers.append(
    'set-cookie',
    `${TEACHER_COOKIE}=${encodeURIComponent(val)}; Path=/; Max-Age=${60 * 60 * 24 * 30}; HttpOnly; SameSite=Lax${secure}`
  )
}

export function clearTeacherCookie(response: Response): void {
  response.headers.append('set-cookie', `${TEACHER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`)
}
