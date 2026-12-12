/**
 * دور ۹ — e2e قفل‌کردن حساب باز با رمز
 *
 * ۱) حالت اولیه: بدون کوکی، استادِ باز → loginRequired=false
 * ۲) set-password با رمز کوتاه → 400
 * ۳) set-password روی حساب باز → ok + wasOpen + کوکی (وگرنه مرورگر استاد قفل می‌شد)
 * ۴) بدون کوکی: loginRequired=true و مسیر استاد (settings) → 401
 * ۵) login با رمز غلط → 401؛ درست → ok
 * ۶) تغییر رمز با رمز کنونیِ غلط → 403؛ درست → ok و ورود با رمز جدید ok
 * ۷) مالک ریست رمز استاد دیگر → login با رمز جدید ok
 * ۸) بازیابی حالت باز در finally (مستقیم روی DB) + پاک‌سازی
 */
import { db } from '@/lib/db'
import { randomBytes } from 'crypto'
// دور ۲۰ — استادِ تستی سنگ‌مزار می‌گیرد تا echo ابر نگاهش ندارد (مثل بقیهٔ مصنوع‌ها)
import { entomb } from '../src/lib/tombstones'

let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`❌ ${name} — ${detail}`) }
}

const BASE = 'http://localhost:3000'
const PW1 = 'kv9-aa'
const PW2 = 'kv9-bb'
const PW3 = 'kv9-cc'

async function post(body: unknown, cookie?: string) {
  const r = await fetch(`${BASE}/api/auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>
  return { status: r.status, json, setCookie: r.headers.get('set-cookie') }
}
async function get(path: string, cookie?: string) {
  const r = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {} })
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>
  return { status: r.status, json }
}
const cookieOf = (sc: string | null) => (sc || '').split(';')[0] || ''

// ——— شناسایی استاد بازِ اصلی ———
const main = await db.teacher.findFirstOrThrow({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
console.log(`استاد باز اصلی: ${main.name} (${main.id.slice(0, 8)})`)

// استاد دوم آزمایشی — از قبل می‌سازیم تا در finally پاک شود
const secName = 'آزمایش دور۹ ' + randomBytes(3).toString('hex')
await db.teacher.create({ data: { name: secName, passwordHash: 'x:y', role: 'teacher' } })
const sec = await db.teacher.findUniqueOrThrow({ where: { name: secName } })

try {
  // ۱) حالت اولیه باز
  const g0 = await get('/api/auth')
  check(g0.json.loginRequired === false, '۱. حالت اولیه: بدون کوکی استاد باز در دسترس')
  check((g0.json.current as { name?: string } | null)?.name === main.name, '۱b. استاد جاری همان باز است')

  // ۲) رمز کوتاه
  const s0 = await post({ action: 'set-password', newPassword: '12' })
  check(s0.status === 400, '۲. رمز کوتاه → 400', `status=${s0.status}`)

  // ۳) قفل حساب باز
  const s1 = await post({ action: 'set-password', newPassword: PW1 })
  check(s1.status === 200 && s1.json.wasOpen === true, '۳. set-password روی حساب باز → ok+wasOpen', JSON.stringify(s1.json))
  check(!!s1.setCookie && s1.setCookie.includes('dk-teacher='), '۳b. کوکی در جواب ست شد (مرورگر استاد قفل نمی‌شود)', String(s1.setCookie))
  const ownerCookie = cookieOf(s1.setCookie)
  check(ownerCookie.length > 0, '۳c. کوکی قابل استفاده است')

  // ۴) حالا بدون کوکی قفل است
  const g1 = await get('/api/auth')
  check(g1.json.loginRequired === true, '۴. بدون کوکی: loginRequired=true')
  const st1 = await get('/api/settings')
  check(st1.status === 401, '۴b. مسیر استاد (settings) بدون کوکی → 401', `status=${st1.status}`)
  const reset1 = await fetch(`${BASE}/api/reset`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'reseed' }),
  })
  check(reset1.status === 401, '۴c. مسیر خطرناک reset بدون کوکی → 401', `status=${reset1.status}`)

  // ۵) ورود غلط/درست
  const l0 = await post({ action: 'login', name: main.name, password: 'wrong!' })
  check(l0.status === 401, '۵. login با رمز غلط → 401', `status=${l0.status}`)
  const l1 = await post({ action: 'login', name: main.name, password: PW1 })
  check(l1.status === 200, '۵b. login با رمز درست → ok', `status=${l1.status}`)
  check((l1.json.teacher as { name?: string } | undefined)?.name === main.name, '۵c. نام استاد درست')
  const loginCookie = cookieOf(l1.setCookie)

  // با کوکی ورود، مسیر استاد باز است
  const st2 = await get('/api/settings', loginCookie)
  check(st2.status === 200, '۶. با کوکیِ ورود، settings → 200', `status=${st2.status}`)

  // ۶) تغییر رمز
  const c0 = await post({ action: 'set-password', oldPassword: 'nope', newPassword: PW2 }, loginCookie)
  check(c0.status === 403, '۷. تغییر رمز با رمز کنونیِ غلط → 403', `status=${c0.status}`)
  const c1 = await post({ action: 'set-password', oldPassword: PW1, newPassword: PW2 }, loginCookie)
  check(c1.status === 200 && c1.json.wasOpen === false, '۷b. تغییر رمز درست → ok', JSON.stringify(c1.json))
  const l2 = await post({ action: 'login', name: main.name, password: PW1 })
  check(l2.status === 401, '۷c. ورود با رمز قدیمی → 401', `status=${l2.status}`)
  const l3 = await post({ action: 'login', name: main.name, password: PW2 })
  check(l3.status === 200, '۷d. ورود با رمز جدید → ok', `status=${l3.status}`)
  const ownerCookie2 = cookieOf(l3.setCookie)

  // ریست رمز بدون پارامتر/بدون دسترسی
  const r0 = await post({ action: 'reset-password', newPassword: '1234' }) // بدون کوکی
  check(r0.status === 401 || r0.status === 403, '۸. reset-password بدون ورود → 401/403', `status=${r0.status}`)
  const r1 = await post({ action: 'reset-password', id: sec.id, newPassword: PW3 }, ownerCookie2)
  check(r1.status === 200, '۸b. مالک رمز استاد دیگر را ریست می‌کند → ok', JSON.stringify(r1.json))
  const l4 = await post({ action: 'login', name: secName, password: PW3 })
  check(l4.status === 200, '۸c. استاد دوم با رمزِ ریست‌شده وارد می‌شود', `status=${l4.status}`)

  // ریست حساب خودی → 400 (باید از تغییر رمز استفاده کند) / حساب باز → 400
  const r2 = await post({ action: 'reset-password', id: main.id, newPassword: PW3 }, ownerCookie2)
  check(r2.status === 400, '۹. ریست حساب خودی → 400 (از تغییر رمز استفاده کن)', `status=${r2.status}`)
  const openRow = await db.teacher.findUniqueOrThrow({ where: { id: main.id } })
  check(openRow.passwordHash !== '-', '۹b. رمز استاد اصلی دست‌نخورده ماند', String(openRow.passwordHash).slice(0, 6))
} finally {
  // بازیابی حالت باز + پاک‌سازی کامل — حتی اگر تست وسط-way بشکند
  await db.teacher.update({ where: { id: main.id }, data: { passwordHash: '-' } })
  // دور ۲۰ — سنگ‌مزار قبل از حذف (echo otherwise با هر پوش ابر برمی‌گرداند)
  await entomb('teachers', [sec.id])
  await db.teacher.deleteMany({ where: { id: sec.id } })
  await db.auditLog.deleteMany({ where: { action: { in: ['set-password', 'reset-password'] }, entity: 'teacher', at: { gte: new Date(Date.now() - 10 * 60_000) } } })
  console.log('— پاک‌سازی: حساب باز بازیابی شد، استاد آزمایشی و رویدادهای ممیزی حذف شدند')
}

console.log(`\n${pass} ✅ | ${fail} ❌`)
if (fail) { console.log(fails.join('\n')); process.exit(1) }
