/**
 * دور ۲ — سوئیت جامع end-to-end روی سرور زندهٔ production (localhost:3000)
 * تمام جریان‌های اصلی استاد و شاگرد را از روی API واقعی می‌آزماید.
 * هیچ پیامی به تلگرام نمی‌رود (فقط APIهای داخلی).
 */
const BASE = 'http://localhost:3000'
let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(`${name} ${detail}`); console.log(`❌ ${name} — ${detail}`) }
}
async function post(path: string, body: unknown) {
  const r = await fetch(BASE + path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
  })
  let json: any = null
  try { json = await r.json() } catch {}
  return { status: r.status, json }
}
async function get(path: string) {
  const r = await fetch(BASE + path, { signal: AbortSignal.timeout(30000) })
  let json: any = null
  try { json = await r.json() } catch {}
  return { status: r.status, json }
}

const MARK = `[دور۲-تست]`
let studentId = ''
let token = ''
let parentToken = ''

// ————————— فاز الف: جریان استاد —————————
// ۱) ساخت شاگرد
{
  const { status, json } = await post('/api/students', { name: `${MARK} سارا`, email: 'r2test@example.com', level: 'B1', notes: 'تست دور ۲' })
  check(status === 200 && json?.student?.id, 'POST /api/students ساخت شاگرد', `s=${status} ${json?.error || ''}`)
  studentId = json?.student?.id || ''
  token = json?.student?.token || ''
  parentToken = json?.student?.parentToken || ''
}

// ۲) شاگرد در دیتای عمومی دیده شود
{
  const { status, json } = await get('/api/data')
  const found = Array.isArray(json?.students) && json.students.some((s: any) => s.id === studentId)
  check(status === 200 && found, 'GET /api/data شاگرد جدید حاضر است', `s=${status} found=${found}`)
}

// ۳) جلسه
{
  const { status, json } = await post('/api/sessions', { studentId, durationMin: 60, topics: 'گرامر گذشته دور۲', notes: '' })
  check(status === 200 && json?.session?.id, 'POST /api/sessions ثبت جلسه', `s=${status} ${json?.error || ''}`)
}

// ۴) تکلیف با آیتم‌ها
{
  const { status, json } = await post('/api/tasks', { studentIds: [studentId], title: 'تکلیف دور۲', items: [{ text: 'مورد الف', difficulty: 2 }] })
  check(status === 200, 'POST /api/tasks ثبت تکلیف', `s=${status} ${json?.error || ''}`)
}

// ۵) مالی: پرداخت + بسته + هزینه
{
  const p1 = await post('/api/finance', { action: 'add_payment', studentId, amount: 500000, method: 'cash', note: 'تست' })
  check(p1.status === 200 && p1.json?.ok !== false, 'finance add_payment', `s=${p1.status} ${p1.json?.error || ''}`)
  const p2 = await post('/api/finance', { action: 'add_package', studentId, sessionsCount: 4, price: 2000000, note: 'بستهٔ تست' })
  check(p2.status === 200, 'finance add_package', `s=${p2.status} ${p2.json?.error || ''}`)
  const p3 = await post('/api/finance', { action: 'add_expense', title: 'هزینهٔ دور۲', amount: 100000 })
  check(p3.status === 200, 'finance add_expense', `s=${p3.status} ${p3.json?.error || ''}`)
  const p4 = await get('/api/finance')
  check(p4.status === 200 && p4.json?.overview?.students !== undefined, 'finance GET خلاصه', `s=${p4.status} keys=${p4.json ? Object.keys(p4.json).join(',') : '-'}`)
}

// ۶) آزمون — اول سؤال بساز بعد آزمون
{
  const q1 = await post('/api/questions', { action: 'add', text: 'سؤال باز دور۲', type: 'open', points: 5 })
  check(q1.status === 200, 'questions add', `s=${q1.status} ${q1.json?.error || ''}`)
  const qId = q1.json?.id || q1.json?.question?.id || ''
  const e1 = await post('/api/exams', { action: 'add', studentId, title: 'آزمون دور۲', questionIds: qId ? [qId] : [] })
  check(e1.status === 200, 'exams add', `s=${e1.status} ${e1.json?.error || ''}`)
}

// ۷) گروه + الگو + منابع (پروب سبک)
for (const [path, body] of [
  ['/api/groups', { action: 'add', name: 'گروه دور۲' }],
  ['/api/templates', { action: 'add', name: 'الگوی دور۲', items: ['مورد ۱'] }],
  ['/api/todos', { action: 'add', title: 'کار دور۲' }],
] as [string, unknown][]) {
  const { status, json } = await post(path, body)
  check(status === 200, `POST ${path}`, `s=${status} ${json?.error || ''}`)
}

// ————————— فاز ب: جریان شاگرد (توکن شخصی) —————————
{
  const { status, json } = await get(`/api/student-view?s=${token}`)
  check(status === 200 && json?.name, 'student-view با توکن', `s=${status} keys=${json ? Object.keys(json).slice(0, 6).join(',') : '-'}`)
  check(json?.name === `${MARK} سارا`, 'student-view نام درست', `name=${json?.name}`)
}

// نمای والد با توکن والد (?p=)
{
  const { status, json } = await get(`/api/parent-view?p=${parentToken}`)
  check(status === 200 && json?.children?.length > 0, 'parent-view با توکن والد', `s=${status} children=${json?.children?.length} ${json?.error || ''}`)
}

// توکن غلط → 404
{
  const { status } = await get('/api/student-view?s=0000invalid')
  check(status === 404, 'student-view توکن غلط 404', `s=${status}`)
}

// ————————— فاز ج: سینک دو-جهته (SSE) —————————
{
  const events: string[] = []
  const ctrl = new AbortController()
  const es = fetch(`${BASE}/api/realtime`, { signal: ctrl.signal }).then(async (r) => {
    const reader = r.body!.getReader()
    const dec = new TextDecoder()
    let buf = ''
    while (events.length < 2) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value)
      for (const chunk of buf.split('\n\n')) {
        if (chunk.includes('event:')) events.push(chunk.split('\n').find((l) => l.startsWith('event:')) || '')
      }
      buf = buf.split('\n\n').slice(-1)[0] || ''
    }
  }).catch(() => {})
  await new Promise((r) => setTimeout(r, 2500))
  // تغییری ایجاد کن تا امضای DB عوض شود
  await post('/api/sessions', { studentId, durationMin: 45, topics: 'پینگ سینک دور۲' })
  await new Promise((r) => setTimeout(r, 5000))
  ctrl.abort()
  const gotSync = events.some((e) => e.includes('sync'))
  check(gotSync, 'realtime SSE رویداد sync پس از تغییر', `events=${events.length} [${events.join(' | ').slice(0, 100)}]`)
}

// ————————— پاک‌سازی: آرشیو شاگرد تستی —————————
{
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
  try {
    // دور ۳ — حذف آبشاری با سنگ‌مزار تا echo ابر احیا نکند
    const [gSes, gTasks, gItems, gSubs, gPays, gPaks, gNotes, gGrades, gDailies, gHandAsg, gEdits] = await Promise.all([
      db.session.findMany({ where: { studentId }, select: { id: true } }),
      db.task.findMany({ where: { studentId }, select: { id: true } }),
      db.taskItem.findMany({ where: { task: { studentId } }, select: { id: true } }),
      db.submission.findMany({ where: { task: { studentId } }, select: { id: true } }),
      db.payment.findMany({ where: { studentId }, select: { id: true } }),
      db.package.findMany({ where: { studentId }, select: { id: true } }),
      db.studentNote.findMany({ where: { studentId }, select: { id: true } }),
      db.gradeEntry.findMany({ where: { studentId }, select: { id: true } }),
      db.dailyText.findMany({ where: { studentId }, select: { id: true } }),
      db.handoutAssignment.findMany({ where: { studentId }, select: { id: true } }),
      db.taskEdit.findMany({ where: { task: { studentId } }, select: { id: true } }),
    ])
    const entombAll = async (table, ids) => { for (const refId of ids) { try { await db.syncTomb.create({ data: { table, refId } }) } catch { /* dup */ } } }
    await entombAll('students', [studentId])
    await entombAll('sessions', gSes.map((r) => r.id))
    await entombAll('tasks', gTasks.map((r) => r.id))
    await entombAll('items', gItems.map((r) => r.id))
    await entombAll('submissions', gSubs.map((r) => r.id))
    await entombAll('payments', gPays.map((r) => r.id))
    await entombAll('packages', gPaks.map((r) => r.id))
    await entombAll('notes', gNotes.map((r) => r.id))
    await entombAll('grades', gGrades.map((r) => r.id))
    await entombAll('dailyTexts', gDailies.map((r) => r.id))
    await entombAll('handoutAssignments', gHandAsg.map((r) => r.id))
    await entombAll('edits', gEdits.map((r) => r.id))
    await db.student.delete({ where: { id: studentId } })
    console.log(`🧹 شاگرد تستی پاک شد (${studentId.slice(0, 8)}…)`)
  } catch (e: any) {
    console.log('🧹 پاک‌سازی:', e.message?.slice(0, 80))
  }
  await db.$disconnect()
}

console.log(`\n===== دور ۲: ${pass} موفق | ${fail} خطا =====`)
if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 120)))
process.exit(fail === 0 ? 0 : 1)
