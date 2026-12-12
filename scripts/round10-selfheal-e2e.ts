/**
 * دور ۱۰ — e2e خوددرمانی دیتابیس و اسنپ‌شات
 *
 * سناریو (بازتولید حادثهٔ واقعی ۱۲ دسامبر):
 *  ۱) بازیافت سندباکس header فایل DB را می‌سوزاند (بازنویسی r+ بدون truncate)
 *  ۲) قبلاً: سرور «سبز» بالا می‌آمد، همهٔ کوئری‌ها fail، مانیتور بی‌خبر
 *  ۳) حالا: چک سلامتِ بوت → فایل خراب کنار می‌رود → اسنپ‌شات برمی‌گردد
 *  ۴) autobackup علاوه بر JSON اسنپ‌شات sqlite هم می‌سازد (VACUUM INTO) + هرس ۸تایی
 * هر مرحله در زیرپروسهٔ تازه اجرا می‌شود تا مثل بوت واقعیِ سرور باشد
 * (import کش‌شده در همان پروسه کلاینتِ کهنه را برمی‌گرداند و تست را بی‌اعتبار می‌کند).
 */
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, readdirSync, existsSync, readFileSync, openSync, writeSync, closeSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'

let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`❌ ${name} — ${detail}`) }
}

const PROBE = 'scripts/round10-heal-probe.ts'
async function boot(file: string, extra?: string): Promise<{ out: string; code: number }> {
  const p = Bun.spawnSync(['bun', PROBE, file, ...(extra ? [extra] : [])], {
    cwd: '/home/z/my-project',
  })
  return { out: new TextDecoder().decode(p.stdout) + new TextDecoder().decode(p.stderr), code: p.exitCode ?? -1 }
}
const numOf = (out: string, key: string): string | null => {
  const m = out.match(new RegExp(`${key}=([^\\s]+)`))
  return m ? m[1] : null
}

// ——— منبع سالم: تازه‌ترین اسنپ‌شات واقعی (اگر نیست، اول یکی می‌سازیم) ———
const realBackups = '/home/z/my-project/db/backups'
let realSnaps = existsSync(realBackups) ? readdirSync(realBackups).filter((n) => /^snap-.*\.db$/.test(n)).sort() : []
if (realSnaps.length === 0) {
  console.log('— اسنپ‌شات واقعی نیست؛ روی DB زنده می‌سازیم…')
  const r = await boot('/home/z/my-project/db/custom.db', '--autobackup')
  realSnaps = readdirSync(realBackups).filter((n) => /^snap-.*\.db$/.test(n)).sort()
  check(realSnaps.length > 0, '۰. autobackup روی DB زنده اسنپ‌شات ساخت', r.out.slice(0, 200))
}
const sourceSnap = path.join(realBackups, realSnaps[realSnaps.length - 1])

// ——— صحنهٔ آزمایش ———
const dir = mkdtempSync(path.join(tmpdir(), 'dk-r10-'))
const dbFile = path.join(dir, 'custom.db')
mkdirSync(path.join(dir, 'backups'))
cpSync(sourceSnap, path.join(dir, 'backups', 'snap-20260101-0000.db'))
cpSync(sourceSnap, dbFile)

// خراب‌کاری قطعی: بازنویسی header با r+ (بدون truncate) — مثل کپی ناقص بازیافت
const fd = openSync(dbFile, 'r+')
writeSync(fd, Buffer.from('\x00THIS-IS-NOT-A-SQLITE-FILE-HEADER-GARBAGE!!!'), 0)
closeSync(fd)
check(readFileSync(dbFile).subarray(0, 6).toString() !== 'SQLite', '۱. خراب‌کاری header قطعی شد', readFileSync(dbFile).subarray(0, 16).toString())

// ——— بوت روی فایل خراب ———
const r2 = await boot(dbFile)
check(r2.out.includes('READY'), '۲. بوت روی فایل خراب بدون کرش بالا آمد (سلف‌هیل)', r2.out.split('\n').slice(-3).join(' | ').slice(0, 300))
const healedCount = numOf(r2.out, 'STUDENTS')
check(healedCount !== null && Number(healedCount) >= 0, '۳. کوئری پس از بوت جواب می‌دهد (سلف‌هیل کار کرد)', `students=${healedCount}`)
check(readdirSync(dir).some((n) => n.includes('custom.db.corrupt-')), '۴. فایل خراب برای بررسی کنار گذاشته شد', readdirSync(dir).join(','))
const sourceStudents = await Bun.$`bun ${PROBE} ${sourceSnap}`.text().catch(() => '')
check(numOf(sourceStudents, 'STUDENTS') === healedCount, '۵. دادهٔ بازیابی‌شده = دادهٔ اسنپ‌شات', `${numOf(sourceStudents, 'STUDENTS')} vs ${healedCount}`)

// ——— autobackup روی DB بازیابی‌شده: اسنپ‌شات تازه + هرس ———
for (let i = 0; i < 12; i++) {
  writeFileSync(path.join(dir, 'backups', `snap-2026010${Math.floor(i / 10)}-000${i}.db`), '')
}
const r6 = await boot(dbFile, '--autobackup')
const snapsAfter = (numOf(r6.out, 'SNAPS') || '').split(',').filter(Boolean)
check(snapsAfter.length > 0 && snapsAfter.length <= 9, '۶. هرس: ~۸ اسنپ‌شات نگه داشته می‌شود', `count=${snapsAfter.length}`)
const freshName = snapsAfter[snapsAfter.length - 1]
// دور ۱۸ — تاریخ هاردکد «snap-20261212» هر روزِ بعد از نگارش تست را قرمز می‌کرد (شاهد: اجرای ۱۲-۱۳).
// حالا: قالبِ نام درست + ردِ seedهای ساختگی (snap-2026010X) + تازگی با mtime (کمتر از ۲ دقیقه) — مستقل از تاریخ.
const freshPath = path.join(dir, 'backups', String(freshName))
const freshStat = existsSync(freshPath) ? statSync(freshPath) : null
check(
  /^\d+$/.test(String(numOf(r6.out, 'STUDENTS') || '')) &&
    /^snap-\d{8}-\d{4}\.db$/.test(String(freshName)) &&
    !String(freshName).startsWith('snap-2026010') &&
    Boolean(freshStat && Date.now() - freshStat.mtimeMs < 120_000),
  '۷. اسنپ‌شات تازهٔ VACUUM INTO ساخته شد', `${freshName} (${freshStat ? Math.round((Date.now() - freshStat.mtimeMs) / 1000) + 's تازه' : 'فایل نیست'})`)

// اسنپ‌شات تازه در زیرپروسهٔ نو سالم است؟
const r8 = await boot(freshPath)
check(numOf(r8.out, 'STUDENTS') === String(healedCount), '۸. اسنپ‌شات تازه سالم است و همان داده را دارد', r8.out.slice(0, 200))

// ——— پاک‌سازی ———
rmSync(dir, { recursive: true, force: true })
console.log('— صحنهٔ آزمایش پاک شد')

console.log(`\n${pass} ✅ | ${fail} ❌`)
if (fail) { console.log(fails.join('\n')); process.exit(1) }
process.exit(0)
