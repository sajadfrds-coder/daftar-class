import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import {
  ensureDefaultTeacher,
  ensureSetupCode,
  currentTeacher,
  listTeachers,
  verifyPassword,
  hashPassword,
  clearTeacherCookie,
  setTeacherCookie,
} from '@/lib/teachers'
import { audit, HttpError } from '@/lib/rbac'
import { getSetting, setSetting } from '@/lib/settings'
import { secureCompare } from '@/lib/secure-compare'
import { safeJson } from '@/lib/request-guard'

/**
 * حالت چند-استاد:
 *  GET  → استاد جاری + فهرست استادها + نیاز به ورود؟
 *  POST → login | quick | logout | add | remove
 */

/** ——— دور ۵۲: ورود سریع بدون رمز —————————————————————————————
 * حسابِ هدف: نخستین استادی که رمز دارد (مالک اصلی — «یوزر خودم»).
 * اگر هیچ استادی رمز نداشت (نصبِ تازه)، اولین استاد. با تنظیمِ
 * dk_quick_login.enabled=false می‌شود خاموشش کرد (کارتی در تنظیمات). */
async function quickLoginTarget() {
  return (
    (await db.teacher.findFirst({ where: { passwordHash: { not: '-' } }, orderBy: { createdAt: 'asc' } })) ||
    (await db.teacher.findFirst({ orderBy: { createdAt: 'asc' } }))
  )
}

async function quickLoginEnabled(): Promise<boolean> {
  const rec = await getSetting<{ enabled?: boolean }>('dk_quick_login')
  return rec?.enabled !== false // پیش‌فرض روشن — درخواستِ صریحِ مالک
}

export async function GET(request: Request) {
  try {
    await ensureDefaultTeacher()
    const current = await currentTeacher(request)
    const teachers = await listTeachers()
    // دور ۲۲: آیا «راه‌اندازی اولیه» (کد یک‌بارمصرف) برای تعیین رمز حساب اصلی فعال است؟
    // فقط وقتی که هیچ استادی هنوز رمز ندارد — خود کد هرگز به کلاینت نمی‌رود
    const setupAvailable = !current && (await ensureSetupCode()) !== null
    // دور ۵۲: وضعیت ورود سریع برای درگاه ورود (که بدون رمز خودش وارد شود)
    const [quickOn, quickTeacher] = await Promise.all([quickLoginEnabled(), quickLoginTarget()])
    const quickLogin = {
      enabled: quickOn && Boolean(quickTeacher),
      teacherName: quickTeacher?.name ?? null,
    }
    // دور ۴۲: وضعیت ورود هرگز کش نشود — بدون این هدر مرورگر ممکن است وضعیت قدیمی
    // «حساب بدون رمز» را نشان دهد حتی بعد از ریست رمز (تجربهٔ واقعی: پیام راه‌اندازی
    // کهنه روی صفحه مانده بود). پاسخ برحسب کوکی فرق می‌کند، پس private هم هست.
    return NextResponse.json(
      {
        current,
        // دور ۲۱: به بازدیدکنندهٔ ناشناس فقط نام/وضعیت رمز نشان می‌دهیم —
        // id/نقش/دسترسی‌ها فقط برای کاربرِ واردشده (برای UI مدیریت آموزشگاه).
        teachers: current
          ? teachers
          : teachers.map((t) => ({ name: t.name, hasPassword: t.hasPassword })),
        loginRequired: current === null,
        setupAvailable,
        quickLogin,
      },
      { headers: { 'Cache-Control': 'no-store, private' } },
    )
  } catch (e) {
    console.error('GET /api/auth error', e)
    return NextResponse.json({ error: 'خطا در دریافت وضعیت ورود' }, { status: 500 })
  }
}

/** دور ۲۱ — Rate limit ورود: حداکثر ۱۰ تلاش ناموفق در ۱۰ دقیقه به ازای هر IP */
const LOGIN_LIMIT = 10
const LOGIN_WINDOW_MS = 10 * 60_000
const loginFailures = new Map<string, { count: number; until: number }>()

function clientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for')
  return (fwd ? fwd.split(',')[0] : request.headers.get('x-real-ip')) || 'local'
}

function loginBlocked(ip: string): boolean {
  const rec = loginFailures.get(ip)
  return Boolean(rec && rec.count >= LOGIN_LIMIT && Date.now() < rec.until)
}

function noteLoginFailure(ip: string): void {
  const rec = loginFailures.get(ip) || { count: 0, until: 0 }
  rec.count += 1
  rec.until = Date.now() + LOGIN_WINDOW_MS
  loginFailures.set(ip, rec)
  if (loginFailures.size > 1000) loginFailures.clear() // جلوگیری از نشت حافظه
}

// مرحلهٔ ۱۳ ممیزی (P1) — سقفِ خطا per-account:
// X-Forwarded-For در دیپلوی مستقیم قابل جعل است و مهاجم با چرخاندن هدر،
// سقفِ per-IP را دور می‌زد. حالا خودِ نامِ حساب هم سقفِ مستقل دارد —
// چرخاندن XFF دیگر سقف را دور نمی‌زند و سرقتِ رمزِ هدفمند هم گران می‌شود.
const loginAccountFailures = new Map<string, { count: number; until: number }>()

function accountBlocked(name: string): boolean {
  const rec = loginAccountFailures.get(name)
  return Boolean(rec && rec.count >= LOGIN_LIMIT && Date.now() < rec.until)
}

function noteAccountFailure(name: string): void {
  const rec = loginAccountFailures.get(name) || { count: 0, until: 0 }
  rec.count += 1
  rec.until = Date.now() + LOGIN_WINDOW_MS
  loginAccountFailures.set(name, rec)
  if (loginAccountFailures.size > 1000) loginAccountFailures.clear()
}

// مرحلهٔ ۱ — تأخیر تصادفی ۳۵۰–۷۵۰ms روی هر شکست ورود:
// آزمون رمز آفلاین را گران می‌کند و جبران زمانی (حتی با rate limit دورزدن) را می‌بندد
async function loginPenaltyDelay(): Promise<void> {
  const ms = 350 + Math.floor(Math.random() * 400)
  await new Promise((r) => setTimeout(r, ms))
}

export async function POST(request: Request) {
  try {
    await ensureDefaultTeacher()
    const body = await safeJson(request, 64_000)
    const action = String(body.action || '')

    if (action === 'login') {
      const ip = clientIp(request)
      const loginName = String(body.name || '').trim().slice(0, 80)
      if (loginBlocked(ip) || accountBlocked(loginName)) {
        return NextResponse.json({ error: 'تلاش‌های ناموفق زیاد بود — ۱۰ دقیقه دیگر دوباره امتحان کن' }, { status: 429 })
      }
      const name = loginName
      const password = String(body.password || '')
      const teacher = await db.teacher.findUnique({ where: { name } })
      // دور ۲۲ (P0): حساب بدون رمز («-») از مسیر login ممنوع است — قبلاً هر رمزی پذیرفته می‌شد
      if (!teacher || teacher.passwordHash === '-') {
        await loginPenaltyDelay()
        await audit({
          actor: null,
          action: 'login-failed',
          entity: 'teacher',
          entityId: teacher?.id ?? null,
          detail: `ورود ناموفق — نام: «${name.slice(0, 80)}» IP: ${ip}`,
        })
        noteLoginFailure(ip)
        noteAccountFailure(name)
        return NextResponse.json(
          { error: 'نام یا رمز استاد درست نیست' + (teacher ? ' — این حساب هنوز رمز تعیین‌نشده دارد' : '') },
          { status: 401 }
        )
      }
      if (!verifyPassword(password, teacher.passwordHash)) {
        await loginPenaltyDelay()
        await audit({
          actor: null,
          action: 'login-failed',
          entity: 'teacher',
          entityId: teacher.id,
          detail: `رمز نادرست برای «${teacher.name.slice(0, 80)}» IP: ${ip}`,
        })
        noteLoginFailure(ip)
        noteAccountFailure(name)
        return NextResponse.json({ error: 'نام یا رمز استاد درست نیست' }, { status: 401 })
      }
      const res = NextResponse.json({ ok: true, teacher: { id: teacher.id, name: teacher.name } })
      await setTeacherCookie(res, teacher)
      return res
    }

    // ——— دور ۲۲ (P0): راه‌اندازی اولیه — تعیین رمز حساب اصلی با کد یک‌بارمصرف ———
    if (action === 'setup') {
      const ip = clientIp(request)
      if (loginBlocked(ip)) {
        return NextResponse.json({ error: 'تلاش‌های ناموفق زیاد بود — ۱۰ دقیقه دیگر دوباره امتحان کن' }, { status: 429 })
      }
      const code = String(body.code || '').trim()
      const newPassword = String(body.newPassword || '')
      if (newPassword.length < 4) {
        return NextResponse.json({ error: 'رمز حداقل ۴ نویسه باشد' }, { status: 400 })
      }
      // فقط وقتی هنوز هیچ استادی رمز ندارد معتبر است
      const protectedCount = await db.teacher.count({ where: { passwordHash: { not: '-' } } })
      if (protectedCount > 0) {
        return NextResponse.json({ error: 'رمز اصلی از قبل تعیین شده — از ورود معمولی استفاده کن' }, { status: 400 })
      }
      const rec = await getSetting<{ code?: string | null; at?: number }>('dk_setup_code')
      const fresh = rec?.code && rec.at && Date.now() - rec.at < 24 * 3600_000
      // مرحلهٔ ۱: مقایسهٔ زمان-ثابت کد یک‌بارمصرف — قبلاً === خام بود
      if (!code || !fresh || !secureCompare(code, rec.code)) {
        await loginPenaltyDelay()
        noteLoginFailure(ip)
        return NextResponse.json({ error: 'کد راه‌اندازی معتبر نیست (۲۴ ساعت اعتبار دارد) — از لاگ سرور یا پشتیبانی کد تازه بگیر' }, { status: 403 })
      }
      const open = await db.teacher.findFirst({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
      if (!open) return NextResponse.json({ error: 'حساب باز پیدا نشد' }, { status: 400 })
      const updated = await db.teacher.update({
        where: { id: open.id },
        data: { passwordHash: hashPassword(newPassword), sessionVersion: { increment: 1 } },
      })
      await setSetting('dk_setup_code', { code: null, at: null })
      await audit({
        actor: { id: open.id, name: open.name },
        action: 'setup-password',
        entity: 'teacher',
        entityId: open.id,
        detail: 'راه‌اندازی اولیه — رمز مالک با کد یک‌بارمصرف تعیین شد',
      })
      const res = NextResponse.json({ ok: true, teacher: { id: open.id, name: open.name } })
      await setTeacherCookie(res, updated)
      return res
    }

    // ——— دور ۵۲: ورود سریع بدون رمز — درخواستِ صریحِ مالک ———
    // هرکسی با آدرس سایت مستقیم وارد پنل می‌شود؛ خاموش‌کردنش با کارتِ «تنظیمات ← ورود سریع».
    // ثبتِ ممیزی کامل با IP می‌شود تا سوءاستفاده قابل ردیابی باشد.
    if (action === 'quick') {
      const ip = clientIp(request)
      if (loginBlocked(ip)) {
        return NextResponse.json({ error: 'تلاش‌های ناموفق زیاد بود — ۱۰ دقیقه دیگر دوباره امتحان کن' }, { status: 429 })
      }
      if (!(await quickLoginEnabled())) {
        return NextResponse.json({ error: 'ورود سریع خاموش است — با نام و رمز وارد شو' }, { status: 403 })
      }
      const target = await quickLoginTarget()
      if (!target) {
        return NextResponse.json({ error: 'حسابی برای ورود سریع نیست' }, { status: 400 })
      }
      await audit({
        actor: { id: target.id, name: target.name },
        action: 'quick-login',
        entity: 'teacher',
        entityId: target.id,
        detail: `ورود سریع بدون رمز — IP: ${ip}`,
      })
      const res = NextResponse.json({ ok: true, teacher: { id: target.id, name: target.name } })
      await setTeacherCookie(res, target)
      return res
    }

    if (action === 'logout') {
      const res = NextResponse.json({ ok: true })
      clearTeacherCookie(res)
      return res
    }

    if (action === 'add') {
      // فقط مالک (owner) می‌تواند استاد اضافه کند — فاز ۰
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند استاد اضافه کند' }, { status: 403 })
      }
      const name = String(body.name || '').trim()
      const password = String(body.password || '')
      const role = body.role === 'viewer' ? 'viewer' : 'teacher'
      if (!name) return NextResponse.json({ error: 'نام استاد را بنویس' }, { status: 400 })
      if (password.length < 4) return NextResponse.json({ error: 'رمز حداقل ۴ نویسه باشد' }, { status: 400 })
      const exists = await db.teacher.findUnique({ where: { name } })
      if (exists) return NextResponse.json({ error: 'استادی با این نام هست' }, { status: 400 })
      const teacher = await db.teacher.create({
        data: {
          name,
          passwordHash: hashPassword(password),
          role,
          // دسترسی‌های تفصیلی (نسخهٔ ۱۴) — اگر مالک هنگام ساخت تعیین کرد
          ...(body.permissions && typeof body.permissions === 'object' ? { permissions: JSON.stringify(body.permissions) } : {}),
        },
      })
      return NextResponse.json({ ok: true, teacher: { id: teacher.id, name } })
    }

    // ——— نسخهٔ ۱۴: به‌روزرسانی نقش/دسترسی‌های یک استاد (فقط مالک) ———
    if (action === 'update') {
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند دسترسی‌ها را تغییر دهد' }, { status: 403 })
      }
      const id = String(body.id || '')
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) return NextResponse.json({ error: 'پیدا نشد' }, { status: 404 })
      if (target.passwordHash === '-') {
        return NextResponse.json({ error: 'حساب مالک اصلی همیشه همه‌چیز را دارد' }, { status: 400 })
      }
      const data: { role?: string; permissions?: string } = {}
      if (body.role !== undefined) {
        data.role = body.role === 'owner' ? 'owner' : body.role === 'viewer' ? 'viewer' : 'teacher'
      }
      if (body.permissions && typeof body.permissions === 'object') {
        data.permissions = JSON.stringify(body.permissions)
      }
      await db.teacher.update({ where: { id }, data })
      return NextResponse.json({ ok: true })
    }

    if (action === 'remove') {
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند استاد حذف کند' }, { status: 403 })
      }
      const id = String(body.id || '')
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) return NextResponse.json({ error: 'پیدا نشد' }, { status: 404 })
      if (target.id === current.id) {
        return NextResponse.json({ error: 'حساب اصلی قابل حذف نیست' }, { status: 400 })
      }
      // اپدیت فوق‌سنگین — انتقال شاگردها + سنگ‌مزار + حذف استاد در یک تراکنش
      // (هم‌ارز مسیر organization/remove_teacher): قبلاً اگر حذفِ استاد وسط راه
      // می‌شکست، شاگردها منتقل و سنگ‌مزار نوشته شده بود ولی استاد زنده می‌ماند —
      // و همتا با echoِ سنگ‌مزار، استاد را در آن نمونه حذف می‌کرد → واگرایی دائمی
      await db.$transaction(async (tx) => {
        await tx.student.updateMany({ where: { teacherId: id }, data: { teacherId: current.id } })
        await entomb('teachers', [id], tx)
        await tx.teacher.delete({ where: { id } })
      })
      await audit({ actor: { id: current.id, name: current.name }, action: 'teacher_remove', entity: 'Teacher', entityId: id, detail: target.name })
      return NextResponse.json({ ok: true })
    }

    // ——— دور ۹: قفل‌کردن حساب باز با رمز / تغییر رمز خودِ حساب ———
    if (action === 'set-password') {
      const current = await currentTeacher(request)
      if (!current) {
        return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
      }
      const row = await db.teacher.findUnique({ where: { id: current.id } })
      if (!row) return NextResponse.json({ error: 'حساب پیدا نشد' }, { status: 404 })
      const newPassword = String(body.newPassword || '')
      if (newPassword.length < 4) {
        return NextResponse.json({ error: 'رمز جدید حداقل ۴ نویسه باشد' }, { status: 400 })
      }
      const wasOpen = row.passwordHash === '-'
      // برای حسابِ رمزدار، تغییر رمز فقط با تأیید رمز کنونی ممکن است
      if (!wasOpen) {
        const oldPassword = String(body.oldPassword || '')
        if (!verifyPassword(oldPassword, row.passwordHash)) {
          return NextResponse.json({ error: 'رمز کنونی درست نیست' }, { status: 403 })
        }
      }
      const updated = await db.teacher.update({
        where: { id: row.id },
        data: { passwordHash: hashPassword(newPassword), sessionVersion: { increment: 1 } },
      })
      await audit({
        actor: { id: row.id, name: row.name },
        action: 'set-password',
        entity: 'teacher',
        entityId: row.id,
        detail: wasOpen ? 'حساب باز با رمز قفل شد' : 'رمز تغییر کرد',
      })
      // نکتهٔ حیاتی: سشنِ باز تا اینجا کوکی نداشت (با fallback کار می‌کرد)؛
      // اگر کوکی ندهیم، همین مرورگرِ استاد هم بعد از قفل بیرون می‌ماند.
      const res = NextResponse.json({ ok: true, teacher: { id: row.id, name: row.name }, wasOpen })
      await setTeacherCookie(res, updated)
      return res
    }

    // ——— دور ۹: ریست رمز استاد دیگر (فقط مالک، برای فراموشی رمز) ———
    if (action === 'reset-password') {
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند رمز ریست کند' }, { status: 403 })
      }
      const id = String(body.id || '')
      if (id === current.id) {
        return NextResponse.json({ error: 'برای رمز خودت از «تغییر رمز» استفاده کن — ریست فقط برای استاد دیگر است' }, { status: 400 })
      }
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) return NextResponse.json({ error: 'پیدا نشد' }, { status: 404 })
      if (target.passwordHash === '-') {
        return NextResponse.json({ error: 'حساب باز رمزی ندارد که ریست شود' }, { status: 400 })
      }
      const newPassword = String(body.newPassword || '')
      if (newPassword.length < 4) {
        return NextResponse.json({ error: 'رمز جدید حداقل ۴ نویسه باشد' }, { status: 400 })
      }
      // دور ۲۲ (P0-3): با ریست رمز، نشست‌های قبلیِ استاد هدف باطل می‌شوند
      await db.teacher.update({
        where: { id },
        data: { passwordHash: hashPassword(newPassword), sessionVersion: { increment: 1 } },
      })
      await audit({
        actor: { id: current.id, name: current.name },
        action: 'reset-password',
        entity: 'teacher',
        entityId: id,
        detail: `مالک رمز «${target.name}» را ریست کرد`,
      })
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'عملیات نامعتبر است' }, { status: 400 })
  } catch (e) {
    if (e instanceof HttpError) {
      return NextResponse.json({ error: e.message }, { status: e.status })
    }
    console.error('POST /api/auth error', e)
    return NextResponse.json({ error: 'عملیات ورود ناموفق بود' }, { status: 500 })
  }
}
