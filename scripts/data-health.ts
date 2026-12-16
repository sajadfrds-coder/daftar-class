/**
 * اسکریپت سلامت داده — فاز ۲ (مرحلهٔ ۱۹ نقشهٔ راه)
 *
 * اجرا:  bun scripts/data-health.ts
 * (اختیاری: DATABASE_URL=file:/path/to/custom.db برای بررسیِ یک دیتابیس مشخص)
 *
 * فقط‌خواندنی است — چیزی نمی‌نویسد. گزارش:
 *   A. یتیم‌ها — رکوردِ فرزند با والدِ ناموجود (شیوهٔ کلاسیکِ جمع‌شدنِ دادهٔ خراب)
 *   B. شاگردِ بی‌استاد — teacherId خالی
 *   C. سلامت توکن‌ها — تکراری/خالی/برخوردِ token و parentToken
 *   D. مقادیر وضعیتِ نامعتبر — خارج از مجموعهٔ شناخته‌شده
 *   E. سلامت مالی — مبلغِ منفی، مصرفِ بیش از ظرفیتِ پکیج، جلسهٔ مصرفیِ ناموجود/بیگانه
 *
 * کدِ خروج: همه‌چیز سالم = ۰، هر یافته = ۱ (مناسب برای cron/CI)
 */

const dbUrl = process.env.DATABASE_URL || 'file:db/custom.db'

// سرکِ نویزِ بوتِ ensureSchema زیر bun (رِیسِ اولین raw-query با اتصالِ موتور —
// رفتارِ شناخته‌شدهٔ محیطِ اسکریپت؛ خودِ اسکریپت اگر اسکیما خراب باشد بلند می‌میرد)
const origError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  const s = args.map(String).join(' ')
  if (
    /Engine is not yet connected|DDL failed|schema incomplete|دیتابیس سالم نیست/.test(s) ||
    /^\s*`/.test(s) ||
    /NOT NULL|CREATE TABLE|ALTER TABLE|CREATE INDEX|Invalid `prisma/.test(s)
  )
    return
  origError(...args)
}

console.log(`[data-health] دیتابیس: ${dbUrl}`)

let totalIssues = 0

function report(group: string, label: string, rows: { id: string; extra?: string }[]): void {
  if (rows.length === 0) return
  totalIssues += rows.length
  console.log(`\n⚠️  ${group} — ${label}: ${rows.length}`)
  for (const r of rows.slice(0, 10)) console.log(`   • ${r.id}${r.extra ? ` — ${r.extra}` : ''}`)
  if (rows.length > 10) console.log(`   … و ${rows.length - 10} مورد دیگر`)
}

async function main(): Promise<void> {
  const { db, databaseFilePath } = await import('../src/lib/db')
  // مسیرِ واقعیِ پس از resolverِ db.ts (نه صرفِ DATABASE_URL خام — استندالون fallback دارد)
  console.log(`[data-health] دیتابیس واقعی: file:${databaseFilePath()}`)

  // شناسه‌های والد را یک‌بار به حافظه می‌آوریم (مقیاسِ یک آموزشگاه: سبک)
  const [studentIds, taskIds, sessionIds, examIds, handoutIds, groupIds] = await Promise.all([
    db.student.findMany({ select: { id: true } }),
    db.task.findMany({ select: { id: true } }),
    db.session.findMany({ select: { id: true } }),
    db.exam.findMany({ select: { id: true } }),
    db.handout.findMany({ select: { id: true } }),
    db.studentGroup.findMany({ select: { id: true } }),
  ])
  const S = new Set(studentIds.map((r) => r.id))
  const T = new Set(taskIds.map((r) => r.id))
  const SE = new Set(sessionIds.map((r) => r.id))
  const E = new Set(examIds.map((r) => r.id))
  const H = new Set(handoutIds.map((r) => r.id))
  const G = new Set(groupIds.map((r) => r.id))

  console.log(`[data-health] شاگرد: ${S.size} — جلسه: ${SE.size} — تکلیف: ${T.size}`)

  // ——— A. یتیم‌ها ———
  const orphan = async (
    rows: Record<string, unknown>[],
    key: string,
    parentSet: Set<string>,
    label: string,
    group = 'یتیم'
  ) => report(group, label, rows.filter((r) => !parentSet.has(String(r[key]))).map((r) => ({ id: String(r.id), extra: `${key}=${String(r[key])}` })))

  const [subs, items, atts, pays, paks, attempts, grades, vocab, sched, notes, dailies, handAsg, members, convs, todos, sfb, sessionsAll0, tasksAll0] =
    await Promise.all([
      db.submission.findMany({ select: { id: true, taskId: true } }),
      db.taskItem.findMany({ select: { id: true, taskId: true } }),
      db.taskAttachment.findMany({ select: { id: true, taskId: true } }),
      db.payment.findMany({ select: { id: true, studentId: true } }),
      db.package.findMany({ select: { id: true, studentId: true } }),
      db.examAttempt.findMany({ select: { id: true, studentId: true, examId: true } }),
      db.gradeEntry.findMany({ select: { id: true, studentId: true } }),
      db.vocabCard.findMany({ select: { id: true, studentId: true } }),
      db.scheduledMessage.findMany({ select: { id: true, studentId: true } }),
      db.studentNote.findMany({ select: { id: true, studentId: true } }),
      db.dailyText.findMany({ select: { id: true, studentId: true } }),
      db.handoutAssignment.findMany({ select: { id: true, studentId: true, handoutId: true } }),
      db.groupMember.findMany({ select: { id: true, studentId: true, groupId: true } }),
      db.aIConversation.findMany({ select: { id: true, studentId: true } }),
      db.teacherTodo.findMany({ select: { id: true, studentId: true } }),
      db.sessionFeedback.findMany({ select: { id: true, sessionId: true } }),
      db.session.findMany({ select: { id: true, studentId: true } }),
      db.task.findMany({ select: { id: true, studentId: true } }),
    ])

  console.log('\n——— A. یتیم‌ها ———')
  orphan(subs, 'taskId', T, 'تحویلِ بی‌تکلیف')
  orphan(items, 'taskId', T, 'آیتمِ بی‌تکلیف')
  orphan(atts, 'taskId', T, 'پیوستِ بی‌تکلیف')
  orphan(sessionsAll0, 'studentId', S, 'جلسهٔ بی‌شاگرد')
  orphan(tasksAll0, 'studentId', S, 'تکلیفِ بی‌شاگرد')
  orphan(pays, 'studentId', S, 'پرداختِ بی‌شاگرد (درآمدِ غیرواقعی می‌سازد)')
  orphan(paks, 'studentId', S, 'بستهٔ بی‌شاگرد')
  orphan(attempts, 'studentId', S, 'تلاشِ آزمونِ بی‌شاگرد')
  orphan(
    attempts.filter((r) => E.has(String(r.examId))),
    'examId',
    E,
    '…و تلاشِ بی‌آزمون'
  )
  orphan(grades, 'studentId', S, 'نمرهٔ بی‌شاگرد')
  orphan(vocab, 'studentId', S, 'فلش‌کارتِ بی‌شاگرد')
  orphan(
    sched.filter((r) => r.studentId),
    'studentId',
    S,
    'پیامِ زمان‌بندی‌شدهٔ بی‌شاگرد (هنوز شلیک می‌شود!)'
  )
  orphan(notes, 'studentId', S, 'نکتهٔ بی‌شاگرد')
  orphan(dailies, 'studentId', S, 'متنِ روزانهٔ بی‌شاگرد')
  orphan(handAsg, 'studentId', S, 'تخصیصِ جزوه به شاگردِ ناموجود')
  orphan(
    handAsg.filter((r) => S.has(String(r.studentId))),
    'handoutId',
    H,
    '…و تخصیصِ جزوهٔ ناموجود'
  )
  orphan(members, 'studentId', S, 'عضویتِ گروه با شاگردِ ناموجود')
  orphan(
    members.filter((r) => S.has(String(r.studentId))),
    'groupId',
    G,
    '…و عضویت در گروهِ ناموجود'
  )
  orphan(
    convs.filter((r) => r.studentId),
    'studentId',
    S,
    'گفت‌وگوی AI بی‌شاگرد'
  )
  orphan(
    todos.filter((r) => r.studentId),
    'studentId',
    S,
    'todoِ بی‌شاگرد'
  )
  orphan(sfb, 'sessionId', SE, 'نظرسنجیِ جلسهٔ ناموجود')

  // ——— B. شاگردِ بی‌استاد ———
  const teacherLess = await db.student.findMany({ where: { teacherId: null }, select: { id: true, name: true, archived: true } })
  console.log('\n——— B. شاگردِ بی‌استاد ———')
  if (teacherLess.length === 0) console.log('   همهٔ شاگردها استاد دارند ✓')
  report('مالکیت', 'شاگردِ teacherId:null (در پنل کسی نمی‌بیندش)', teacherLess.map((r) => ({ id: `${r.name} (${r.id})`, extra: r.archived ? 'آرشیو' : 'فعال' })))

  // ——— C. توکن‌ها ———
  const students = await db.student.findMany({ select: { id: true, name: true, token: true, parentToken: true } })
  const tokenCount = new Map<string, number>()
  const parentCount = new Map<string, number>()
  for (const s of students) {
    if (s.token) tokenCount.set(s.token, (tokenCount.get(s.token) || 0) + 1)
    if (s.parentToken) parentCount.set(s.parentToken, (parentCount.get(s.parentToken) || 0) + 1)
  }
  const dupTokens = students.filter((s) => s.token && (tokenCount.get(s.token) || 0) > 1)
  const dupParents = students.filter((s) => s.parentToken && (parentCount.get(s.parentToken) || 0) > 1)
  const clash = students.filter((s) => s.parentToken && s.token === s.parentToken)
  const crossClash = students.filter((s) => s.parentToken && (tokenCount.get(s.parentToken) || 0) > 0)
  const shortTokens = students.filter((s) => (s.token?.length || 0) < 20)
  const emptyTokens = students.filter((s) => !s.token)
  console.log('\n——— C. توکن‌ها ———')
  report('توکن', 'توکن تکراری بین شاگردها', dupTokens.map((r) => ({ id: `${r.name} (${r.id})` })))
  report('توکن', 'parentToken تکراری بین خانواده‌ها', dupParents.map((r) => ({ id: `${r.name} (${r.id})` })))
  report('توکن', 'token و parentToken یک شاگرد یکسان‌اند', clash.map((r) => ({ id: `${r.name} (${r.id})` })))
  report('توکن', 'parentToken یک شاگرد = tokenِ شاگردِ دیگر', crossClash.map((r) => ({ id: `${r.name} (${r.id})` })))
  report('توکن', 'توکن کوتاه‌تر از ۲۰ نویسه (قابل حدس)', shortTokens.map((r) => ({ id: `${r.name} (${r.id})`, extra: `len=${r.token?.length}` })))
  report('توکن', 'شاگردِ بی‌توکن', emptyTokens.map((r) => ({ id: `${r.name} (${r.id})` })))

  // ——— D. وضعیت‌های نامعتبر ———
  const STUDENT_STATUS = new Set(['active', 'suspended', 'finished'])
  const TASK_STATUS = new Set(['pending', 'submitted', 'checked'])
  const PAYMENT_STATUS = new Set(['approved', 'pending', 'rejected'])
  const PACKAGE_STATUS = new Set(['active', 'finished', 'expired'])
  const SESSION_STATUS = new Set(['held', 'canceled', 'makeup'])
  const studentsAll = await db.student.findMany({ select: { id: true, name: true, status: true } })
  const tasksAll = await db.task.findMany({ select: { id: true, status: true } })
  const sessionsAll = await db.session.findMany({ select: { id: true, status: true } })
  console.log('\n——— D. وضعیت‌های نامعتبر ———')
  report('وضعیت', 'شاگرد با status ناشناخته', studentsAll.filter((r) => !STUDENT_STATUS.has(r.status)).map((r) => ({ id: `${r.name} (${r.id})`, extra: r.status })))
  report('وضعیت', 'تکلیف با status ناشناخته', tasksAll.filter((r) => !TASK_STATUS.has(r.status)).map((r) => ({ id: r.id, extra: r.status })))
  report('وضعیت', 'جلسه با status ناشناخته', sessionsAll.filter((r) => !SESSION_STATUS.has(r.status)).map((r) => ({ id: r.id, extra: r.status })))

  const paysAll = await db.payment.findMany({ select: { id: true, amount: true, status: true } })
  const paksAll = await db.package.findMany({ select: { id: true, title: true, sessionsCount: true, usedCount: true, usedSessionIds: true, studentId: true, status: true } })
  const expensesAll = await db.expense.findMany({ select: { id: true, amount: true, title: true } })
  report('وضعیت', 'پرداخت با status ناشناخته', paysAll.filter((r) => !PAYMENT_STATUS.has(r.status)).map((r) => ({ id: r.id, extra: r.status })))
  report('وضعیت', 'بسته با status ناشناخته', paksAll.filter((r) => !PACKAGE_STATUS.has(r.status)).map((r) => ({ id: r.id, extra: r.status })))

  // ——— E. سلامت مالی ———
  console.log('\n——— E. سلامت مالی ———')
  report('مالی', 'پرداختِ مبلغِ منفی/صفر', paysAll.filter((r) => r.amount <= 0).map((r) => ({ id: r.id, extra: `amount=${r.amount}` })))
  report('مالی', 'هزینهٔ مبلغِ منفی', expensesAll.filter((r) => r.amount < 0).map((r) => ({ id: r.id, extra: `amount=${r.amount}` })))
  report('مالی', 'بسته با ظرفیتِ صفر/منفی', paksAll.filter((r) => r.sessionsCount <= 0).map((r) => ({ id: `${r.title} (${r.id})` })))
  report(
    'مالی',
    'مصرفِ بیش از ظرفیتِ بسته',
    paksAll.filter((r) => r.usedCount > r.sessionsCount).map((r) => ({ id: `${r.title} (${r.id})`, extra: `${r.usedCount}/${r.sessionsCount}` }))
  )
  const sessionStudent = new Map(sessionIds.map((r) => [r.id, ''])) // فقط وجود مهم است
  for (const s of await db.session.findMany({ select: { id: true, studentId: true } })) sessionStudent.set(s.id, s.studentId)
  const badUsed: { id: string; extra: string }[] = []
  for (const p of paksAll) {
    let used: string[] = []
    try {
      const arr = p.usedSessionIds ? JSON.parse(p.usedSessionIds) : []
      if (Array.isArray(arr)) used = arr.filter((x) => typeof x === 'string')
    } catch {
      badUsed.push({ id: p.id, extra: 'usedSessionIds خراب (JSON نامعتبر)' })
      continue
    }
    for (const sid of used) {
      if (!SE.has(sid)) badUsed.push({ id: `${p.title} (${p.id})`, extra: `جلسهٔ ناموجود ${sid}` })
      else if (sessionStudent.get(sid) !== p.studentId) badUsed.push({ id: `${p.title} (${p.id})`, extra: `جلسهٔ شاگردِ دیگر ${sid}` })
    }
  }
  report('مالی', 'بسته با جلسهٔ مصرفیِ ناموجود/بیگانه یا JSON خراب', badUsed)

  console.log(`\n ——— نتیجه: ${totalIssues === 0 ? 'همه‌چیز سالم است ✓' : `${totalIssues} یافته`}`)
  await db.$disconnect()
  process.exit(totalIssues === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('[data-health] crashed:', e)
  process.exit(1)
})
