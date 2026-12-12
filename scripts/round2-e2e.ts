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
// دور ۱۱ — شناسه‌های مصنوع‌های سطحِ استاد برای پاک‌سازی پایانی
let examId = '', qId = '', groupId = '', templateId = '', todoId = '', expenseId = ''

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
  expenseId = p3.json?.id || p3.json?.expense?.id || ''
  const p4 = await get('/api/finance')
  check(p4.status === 200 && p4.json?.overview?.students !== undefined, 'finance GET خلاصه', `s=${p4.status} keys=${p4.json ? Object.keys(p4.json).join(',') : '-'}`)
}

// ۶) آزمون — اول سؤال بساز بعد آزمون
{
  const q1 = await post('/api/questions', { action: 'add', text: 'سؤال باز دور۲', type: 'open', points: 5 })
  check(q1.status === 200, 'questions add', `s=${q1.status} ${q1.json?.error || ''}`)
  qId = q1.json?.id || q1.json?.question?.id || ''
  const e1 = await post('/api/exams', { action: 'add', studentId, title: 'آزمون دور۲', questionIds: qId ? [qId] : [] })
  check(e1.status === 200, 'exams add', `s=${e1.status} ${e1.json?.error || ''}`)
  examId = e1.json?.id || e1.json?.exam?.id || ''
}

// ۷) گروه + الگو + منابع (پروب سبک)
for (const [path, body] of [
  ['/api/groups', { action: 'add', name: 'گروه دور۲' }],
  ['/api/templates', { action: 'add', name: 'الگوی دور۲', items: ['مورد ۱'] }],
  ['/api/todos', { action: 'add', title: 'کار دور۲' }],
] as [string, unknown][]) {
  const { status, json } = await post(path, body)
  check(status === 200, `POST ${path}`, `s=${status} ${json?.error || ''}`)
  const id = json?.id || json?.group?.id || json?.template?.id || json?.todo?.id || ''
  if (path === '/api/groups') groupId = id
  else if (path === '/api/templates') templateId = id
  else if (path === '/api/todos') todoId = id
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

// ————————— پاک‌سازی (دور ۱۱): همهٔ مصنوع‌ها، بدون تکیه بر cascade فایل —————————
{
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
  const entombAll = async (table: string, ids: Array<string | undefined>) => {
    for (const refId of ids) {
      if (!refId) continue
      try { await db.syncTomb.create({ data: { table, refId } }) } catch { /* dup */ }
    }
  }
  try {
    if (studentId) {
      const [gSes, gTasks, gItems, gSubs, gPays, gPaks, gNotes, gGrades, gDailies, gHandAsg, gEdits, gAtts, gVocab, gSched] = await Promise.all([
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
        db.taskAttachment.findMany({ where: { task: { studentId } }, select: { id: true } }),
        db.vocabCard.findMany({ where: { studentId }, select: { id: true } }),
        db.scheduledMessage.findMany({ where: { studentId }, select: { id: true } }),
      ])
      // سنگ‌مزار همه — حتی اگر cascade فایل غایب باشد echo ابر برنمی‌گردد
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
      await entombAll('attachments', gAtts.map((r) => r.id))
      await entombAll('vocab', gVocab.map((r) => r.id))
      await entombAll('scheduled', gSched.map((r) => r.id))
      // حذف صریح فرزندان — دور ۱۱: اعتماد به cascade سطح فایل ممنوع
      // (حادثهٔ ۱۲ پرداخت + ۶ بستهٔ یتیم دقیقاً از همین اعتماد آمد)
      await db.taskEdit.deleteMany({ where: { task: { studentId } } })
      await db.taskAttachment.deleteMany({ where: { task: { studentId } } })
      await db.submission.deleteMany({ where: { task: { studentId } } })
      await db.taskItem.deleteMany({ where: { task: { studentId } } })
      await db.task.deleteMany({ where: { studentId } })
      await db.sessionFeedback.deleteMany({ where: { session: { studentId } } })
      await db.session.deleteMany({ where: { studentId } })
      await db.payment.deleteMany({ where: { studentId } })
      await db.package.deleteMany({ where: { studentId } })
      await db.studentNote.deleteMany({ where: { studentId } })
      await db.gradeEntry.deleteMany({ where: { studentId } })
      await db.dailyText.deleteMany({ where: { studentId } })
      await db.handoutAssignment.deleteMany({ where: { studentId } })
      await db.googleConnection.deleteMany({ where: { studentId } })
      await db.groupMember.deleteMany({ where: { studentId } })
      await db.vocabCard.deleteMany({ where: { studentId } })
      await db.scheduledMessage.deleteMany({ where: { studentId } })
      await db.student.deleteMany({ where: { id: studentId } })
    }
    // مصنوع‌های سطح استاد — ۱۷ اجرای قبلی این‌ها را در دیتای زنده جا گذاشته بودند
    if (examId) { await entombAll('exams', [examId]); await db.exam.deleteMany({ where: { id: examId } }).catch(() => {}) }
    if (qId) { await entombAll('questions', [qId]); await db.question.deleteMany({ where: { id: qId } }).catch(() => {}) }
    if (expenseId) { await entombAll('expenses', [expenseId]); await db.expense.deleteMany({ where: { id: expenseId } }).catch(() => {}) }
    if (groupId) { await entombAll('groups', [groupId]); await db.studentGroup.deleteMany({ where: { id: groupId } }).catch(() => {}) }
    if (templateId) { await entombAll('templates', [templateId]); await db.taskTemplate.deleteMany({ where: { id: templateId } }).catch(() => {}) }
    // دور ۱۲ — todo بدون سنگ‌مزار حذف می‌شد و echo ابرش را زنده برمی‌گرداند
    if (todoId) { await entombAll('todos', [todoId]); await db.teacherTodo.deleteMany({ where: { id: todoId } }).catch(() => {}) }
    console.log('🧹 پاک‌سازی کامل شد (شاگرد + مصنوع‌های استاد)')
  } catch (e: any) {
    console.log('🧹 پاک‌سازی:', e.message?.slice(0, 120))
  }
  await db.$disconnect()
}

console.log(`\n===== دور ۲: ${pass} موفق | ${fail} خطا =====`)
if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 120)))
process.exit(fail === 0 ? 0 : 1)
