/**
 * دور ۱۲ از ۲۰ — سوئیت رگرسیون «ده دروازهٔ جاافتاده»:
 *
 * باگ: دور ۸ بیش از ۲۰ مسیر را با teacherOnly قفل کرد اما ۱۰ مسیر حساس جا ماند:
 *   export (دامپ کامل DB) | send-email (ارسال با SMTP استاد + مهر sentAt)
 *   push×۳ (ثبت اشتراک ناشناس = کانال نشت اعلان‌ها) | system-status | sync/status
 *   drive×۴ (auth-url/exchange/disconnect/backup — توکن‌های گوگل استاد)
 * با حسابِ قفل‌شده اینها همگی ۲۰۰ می‌دادند و می‌دادند/دادنی‌شان اجرا می‌شد.
 *
 * این سوئیت:
 *  A) با حساب قفل‌شده و بدون کوکی → همهٔ ۱۰ مسیر باید ۴۰۱ بدهند
 *  B) مسیرهای عمومی-by-design سالم می‌مانند (ping/student-view/parent-view/files)
 *  C) با کوکیِ ورودِ مالک → همان مسیرها درست کار می‌کنند (۲۰۰/خطای بیزینسی)
 *  D) قلمرو چند-استادی: استاد ب، تکلیف استاد الف را نمی‌بیند/ایمیل نمی‌زند (۴۰۴)
 *  E) اشتراک push مالک (teacherId) می‌گیرد — پایهٔ قلمرو اعلان‌ها
 *  F) فرار HTML در ایمیل‌ها (نام شاگرد/عنوان/متن آیتم)
 * در finally همه‌چیز ترمیم/پاک می‌شود (حساب باز برمی‌گردد).
 */
import { PrismaClient } from '@prisma/client'
import { hashPassword } from '../src/lib/teachers'
import { buildEmailContent, buildReminderEmail } from '../src/lib/email'
// دور ۲۰ — استادِ تستی سنگ‌مزار می‌گیرد تا echo ابر نگاهش ندارد
import { entomb } from '../src/lib/tombstones'

const BASE = process.env.BASE_URL || 'http://localhost:3000'
const db = new PrismaClient()

let pass = 0
let fail = 0
const fails: string[] = []
function check(cond: boolean, name: string, detail = '') {
  if (cond) {
    pass++
    console.log(`✅ ${name}`)
  } else {
    fail++
    fails.push(name)
    console.log(`❌ ${name} — ${detail}`)
  }
}

async function call(
  method: string,
  path: string,
  opts: { body?: unknown; cookie?: string } = {}
): Promise<{ status: number; json: Record<string, unknown>; text: string; setCookie: string | null }> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  const text = await r.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text)
  } catch {
    /* متن خام */
  }
  return { status: r.status, json, text, setCookie: r.headers.get('set-cookie') }
}

const TEMP_PW = 'r12-lock-pw'

async function main() {
  console.log('— محیط:', BASE)

  // ——— شناسایی استاد اصلی (باز) ———
  const main = await db.teacher.findFirstOrThrow({ where: { passwordHash: '-' }, orderBy: { createdAt: 'asc' } })
  const originalHash = main.passwordHash

  // ——— قفل موقت استاد اصلی ———
  await db.teacher.update({ where: { id: main.id }, data: { passwordHash: hashPassword(TEMP_PW) } })
  console.log('— حساب «%s» موقتاً قفل شد', main.name)

  // ——— استاد آزمایشی ب + شاگرد و تکلیف خودش ———
  const teacherB = await db.teacher.create({
    data: {
      name: 'ر۱۲-استاد-ب',
      passwordHash: hashPassword('r12-pw-b'),
      role: 'teacher',
    },
  })
  const studentB = await db.student.create({
    data: {
      name: 'ر۱۲ شاگرد ب',
      email: 'r12-b@example.com',
      token: 'r12tokb' + Date.now(),
      parentToken: 'r12parb' + Date.now(),
      teacherId: teacherB.id,
    },
  })
  const taskB = await db.task.create({
    data: { studentId: studentB.id, title: 'ر۱۲ تکلیف ب', status: 'pending' },
  })
  // تکلیفِ استاد اصلی برای تست قلمرو
  const taskA = await db.task.findFirstOrThrow({
    where: { student: { teacherId: main.id } },
    include: { student: true },
  })

  try {
    // ═══════════ بخش A: حساب قفل، بدون کوکی → همه ۴۰۱ ═══════════
    console.log('\n—— A) بدون لاگین با حساب قفل — باید همه ۴۰۱ بدهند ——')
    const A: [string, { status: number; json: Record<string, unknown>; text: string }, string][] = []
    A.push(['export', await call('GET', '/api/export'), 'دامپ کامل DB'])
    A.push(['system-status', await call('GET', '/api/system-status'), 'آمار زیرساخت'])
    A.push(['sync/status', await call('GET', '/api/sync/status'), 'فرادادهٔ سینک'])
    A.push(['push GET', await call('GET', '/api/push'), 'کلید VAPID'])
    A.push([
      'push POST',
      await call('POST', '/api/push', {
        body: { endpoint: 'https://r12-probe.example/push/a1', keys: { p256dh: 'x', auth: 'y' } },
      }),
      'ثبت اشتراک ناشناس',
    ])
    A.push(['push DELETE', await call('DELETE', '/api/push', { body: { endpoint: 'x' } }), 'حذف اشتراک ناشناس'])
    A.push([
      'send-email',
      await call('POST', '/api/send-email', { body: { taskId: taskA.id } }),
      'ارسال ایمیل از SMTP استاد',
    ])
    A.push(['drive/auth-url', await call('GET', '/api/drive/auth-url?origin=https://x.example'), 'لینک OAuth'])
    A.push(['drive/exchange', await call('POST', '/api/drive/exchange', { body: { code: 'c', origin: 'https://x.example' } }), 'نصب توکن'])
    A.push(['drive/disconnect', await call('POST', '/api/drive/disconnect'), 'نابودی اتصال درایو'])
    A.push(['drive/backup', await call('POST', '/api/drive/backup'), 'بکاپ به درایو'])
    for (const [name, r, desc] of A) {
      check(r.status === 401, `A. ${name} بدون لاگین ۴۰۱ (${desc})`, `گرفت: ${r.status} ${r.text.slice(0, 60)}`)
    }
    // کنترل منفی — مسیر محافظت‌شدهٔ دور ۸
    const wl = await call('GET', '/api/waitlist')
    check(wl.status === 401, 'A. waitlist (کنترل) ۴۰۱', `گرفت: ${wl.status}`)

    // هیچ اشتراک ناشناسی ثبت نشده باشد
    const leakSub = await db.pushSubscription.findUnique({ where: { endpoint: 'https://r12-probe.example/push/a1' } })
    check(!leakSub, 'A. اشتراک ناشناس در DB ثبت نشد', leakSub ? 'ردیف آلوده!' : '')

    // send-email نباید مهر sentAt را تغییر داده باشد (مقایسه با قبل، نه صفر — ممکن است مُهر قدیمی داشته باشد)
    const taskAAfter = await db.task.findUniqueOrThrow({ where: { id: taskA.id } })
    const beforeSentAt = taskA.sentAt ? taskA.sentAt.getTime() : null
    const afterSentAt = taskAAfter.sentAt ? taskAAfter.sentAt.getTime() : null
    check(beforeSentAt === afterSentAt, 'A. مهر sentAt تکلیف دست‌نخورده ماند', `قبل=${beforeSentAt} بعد=${afterSentAt}`)

    // ═══════════ بخش B: عمومی-by-design سالم ═══════════
    console.log('\n—— B) مسیرهای عمومی سالم ——')
    const ping = await call('GET', '/api/ping')
    check(ping.status === 200 && ping.json.ok === true, 'B. ping سبز', `گرفت: ${ping.status}`)

    const sv = await call('GET', `/api/student-view?s=${encodeURIComponent(taskA.student.token)}`)
    check(sv.status === 200, 'B. صفحهٔ شاگرد با توکن باز است (بدون کوکی استاد)', `گرفت: ${sv.status}`)

    const pv = await call('GET', `/api/parent-view?p=${encodeURIComponent(taskA.student.parentToken || 'x')}`)
    check(pv.status === 200 || pv.status === 404, 'B. parent-view با توکن پاسخ می‌دهد (قفل نشده)', `گرفت: ${pv.status}`)

    const files = await call('GET', '/api/files/' + encodeURIComponent('../etc/passwd'))
    check(files.status === 400 || files.status === 404, 'B. files مسیر سواری را رد می‌کند', `گرفت: ${files.status}`)

    // ═══════════ بخش C: ورود مالک → همه درست کار می‌کنند ═══════════
    console.log('\n—— C) با کوکی مالک ——')
    const login = await call('POST', '/api/auth', {
      body: { action: 'login', name: main.name, password: TEMP_PW },
    })
    const ownerCookie = (login.setCookie || '').split(';')[0] || ''
    check(login.status === 200 && !!ownerCookie, 'C. ورود مالک با رمز موقت', `گرفت: ${login.status}`)

    const exp = await call('GET', '/api/export', { cookie: ownerCookie })
    check(
      exp.status === 200 && exp.text.includes('"students"'),
      'C. export با کوکی → دامپ JSON کامل',
      `گرفت: ${exp.status}`
    )

    const pushGet = await call('GET', '/api/push', { cookie: ownerCookie })
    check(
      pushGet.status === 200 && typeof pushGet.json.publicKey === 'string' && (pushGet.json.publicKey as string).length > 20,
      'C. push GET با کوکی → کلید VAPID',
      `گرفت: ${pushGet.status}`
    )

    const sysst = await call('GET', '/api/system-status', { cookie: ownerCookie })
    check(sysst.status === 200 && 'dbBytes' in sysst.json, 'C. system-status با کوکی', `گرفت: ${sysst.status}`)

    const syncst = await call('GET', '/api/sync/status', { cookie: ownerCookie })
    check(syncst.status === 200 && syncst.json.ok === true, 'C. sync/status با کوکی', `گرفت: ${syncst.status}`)

    const mail = await call('POST', '/api/send-email', {
      cookie: ownerCookie,
      body: { taskId: taskA.id },
    })
    check(
      mail.status === 200 && mail.json.sent === false && (mail.json.reason === 'no-smtp' || mail.json.reason === 'no-email'),
      'C. send-email با کوکی → تا آستانهٔ ارسال (no-smtp/no-email)',
      `گرفت: ${mail.status} ${JSON.stringify(mail.json).slice(0, 80)}`
    )

    const dbackup = await call('POST', '/api/drive/backup', { cookie: ownerCookie })
    check(
      dbackup.status === 400 || dbackup.status === 200,
      'C. drive/backup با کوکی → از دروازه رد شد (خطای بیزینسی ۴۰۰ مجاز)',
      `گرفت: ${dbackup.status}`
    )

    const dauth = await call('GET', '/api/drive/auth-url?origin=https://x.example', { cookie: ownerCookie })
    check(dauth.status === 400 || dauth.status === 200, 'C. drive/auth-url با کوکی → رد شد از دروازه', `گرفت: ${dauth.status}`)

    // ═══════════ بخش D: قلمرو چند-استادی ═══════════
    console.log('\n—— D) قلمرو چند-استادی ——')
    const loginB = await call('POST', '/api/auth', {
      body: { action: 'login', name: teacherB.name, password: 'r12-pw-b' },
    })
    const cookieB = (loginB.setCookie || '').split(';')[0] || ''
    check(loginB.status === 200 && !!cookieB, 'D. ورود استاد ب', `گرفت: ${loginB.status}`)

    const mailForeign = await call('POST', '/api/send-email', {
      cookie: cookieB,
      body: { taskId: taskA.id },
    })
    check(
      mailForeign.status === 404,
      'D. استاد ب نمی‌تواند برای تکلیفِ استاد الف ایمیل بزند (۴۰۴)',
      `گرفت: ${mailForeign.status}`
    )

    const mailOwn = await call('POST', '/api/send-email', {
      cookie: cookieB,
      body: { taskId: taskB.id },
    })
    check(
      mailOwn.status === 200 && mailOwn.json.sent === false,
      'D. استاد ب برای تکلیف خودش تا آستانهٔ ارسال می‌رود',
      `گرفت: ${mailOwn.status} ${JSON.stringify(mailOwn.json).slice(0, 60)}`
    )

    // ═══════════ بخش E: اشتراک push مالک می‌گیرد ═══════════
    console.log('\n—— E) مالکیت اشتراک push ——')
    const EP_B = 'https://r12-probe.example/push/b'
    const subB = await call('POST', '/api/push', {
      cookie: cookieB,
      body: { endpoint: EP_B, keys: { p256dh: 'pk-b', auth: 'ak-b' } },
    })
    const rowB = await db.pushSubscription.findUnique({ where: { endpoint: EP_B } })
    check(
      subB.status === 200 && !!rowB && rowB.teacherId === teacherB.id,
      'E. اشتراک استاد ب → teacherId=ب ثبت شد',
      `row=${rowB ? rowB.teacherId : 'نداریم'}`
    )

    const EP_A = 'https://r12-probe.example/push/a'
    const subA = await call('POST', '/api/push', {
      cookie: ownerCookie,
      body: { endpoint: EP_A, keys: { p256dh: 'pk-a', auth: 'ak-a' } },
    })
    const rowA = await db.pushSubscription.findUnique({ where: { endpoint: EP_A } })
    check(
      subA.status === 200 && !!rowA && rowA.teacherId === main.id,
      'E. اشتراک مالک → teacherId=مالک ثبت شد',
      `row=${rowA ? rowA.teacherId : 'نداریم'}`
    )

    const delB = await call('DELETE', '/api/push', { cookie: cookieB, body: { endpoint: EP_B } })
    const rowBGone = await db.pushSubscription.findUnique({ where: { endpoint: EP_B } })
    check(delB.status === 200 && !rowBGone, 'E. استاد ب اشتراک خودش را پاک می‌کند', `گرفت: ${delB.status}`)

    // ═══════════ بخش F: فرار HTML ایمیل ═══════════
    console.log('\n—— F) فرار HTML در ایمیل‌ها ——')
    const hostile = {
      studentName: 'ر۱۲ <script>alert(1)</script> & "q"',
      taskTitle: '<img src=x onerror=alert(2)>',
      dueDate: null,
      items: [
        { id: 'i1', text: 'متن ساده' },
        { id: 'i2', text: '<b>تزریق</b> <iframe src="evil">' },
      ],
    }
    const tName = 'استاد <i>آ</i>'
    const c1 = buildEmailContent(hostile, tName, 'https://x.example', 'tok')
    check(
      !c1.html.includes('<script>') &&
        !c1.html.includes('<img src=x') &&
        !c1.html.includes('<iframe') &&
        c1.html.includes('&lt;script&gt;'),
      'F. buildEmailContent تزریق HTML را escape می‌کند',
      'خام باقی مانده!'
    )
    const c2 = buildReminderEmail(hostile, tName, 'https://x.example', 'tok')
    check(
      !c2.html.includes('<script>') &&
        !c2.html.includes('<img src=x') &&
        !c2.html.includes('<iframe') &&
        c2.html.includes('&lt;script&gt;'),
      'F. buildReminderEmail تزریق HTML را escape می‌کند',
      'خام باقی مانده!'
    )
    check(
      c1.html.includes('سلام &lt;script&gt;') || c1.html.includes('سلام ر۱۲'),
      'F. نام شاگرد در بدنه ایمیل escape شده',
      c1.html.slice(0, 200)
    )
    // متن ساده (text) نباید انکود شود — خوانا برای شاگرد
    check(
      c1.text.includes('متن ساده') && !c1.text.includes('&lt;'),
      'F. نسخهٔ text ساده می‌ماند (بدون انکود)',
      c1.text.slice(0, 80)
    )
  } finally {
    // ═══════════ پاک‌سازی کامل ═══════════
    // (سنگ‌مزار فقط جلوی echo را می‌گیرد — خودش چیزی حذف نمی‌کند؛
    //  ردیف‌ها باید صریحاً حذف شوند وگرنه ghost تستی باقی می‌ماند)
    await db.pushSubscription.deleteMany({ where: { endpoint: { startsWith: 'https://r12-probe.example/' } } })
    const { entombStudentCascade } = await import('../src/lib/tombstones')
    // اول سنگ‌مزار (وقتی فرزندان هنوز هستند تا فهرست شوند)، بعد حذف سخت
    await entombStudentCascade(studentB.id)
    try {
      await db.taskItem.deleteMany({ where: { task: { studentId: studentB.id } } })
      await db.submission.deleteMany({ where: { task: { studentId: studentB.id } } })
      await db.task.deleteMany({ where: { studentId: studentB.id } })
      await db.student.delete({ where: { id: studentB.id } })
    } catch { /* بی‌اهمیت */ }
    try {
      await entomb('teachers', [teacherB.id])
      await db.teacher.delete({ where: { id: teacherB.id } }).catch(() => {})
    } catch { /* بی‌اهمیت */ }
    // حساب باز ترمیم
    await db.teacher.update({ where: { id: main.id }, data: { passwordHash: originalHash } })
    console.log('\n— پاک‌سازی: اشتراک‌ها/شاگرد/تکالیف/استاد ب کامل حذف شد؛ حساب «%s» باز ترمیم شد', main.name)
  }

  console.log(`\n===== دور ۱۲: ${pass} موفق | ${fail} خطا =====`)
  if (fail > 0) {
    console.log('ناموفق‌ها:', fails.join(' | '))
    process.exit(1)
  }
}

main()
  .catch((e) => {
    console.error('💥', e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
