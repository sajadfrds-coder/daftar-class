/**
 * فاز بازنویسی صفر-تا-صد پنل‌ها و دکمه‌ها — سوئیت e2e
 *
 * چک‌ها:
 * ۱) صحت نقشهٔ ناوبری: هر صفحهٔ ارجاع‌شدهٔ mn: در کل کد پایه، در PAGES هست
 * ۲) PAGE_PARENT: والدِ هر صفحه خودش صفحهٔ معتبر است و زنجیره به خانه می‌رسد (بدون حلقه)
 * ۳) قابلیت‌ها (botFeatures): خاموش/روشن یک کلید فقط همان کلید را تغییر می‌دهد + بازگشت
 * ۴) دستورها: setMyCommands فقط /start ثبت می‌کند (منبع ثابت — بدون فراخوان شبکه)
 * ۵) حذف کامل شاگرد (deleteStudentHard): سنگ‌مزار آبشاری + حذف همهٔ فرزندان + idempotency
 * ۶) پاک‌سازی کامل — بدون سنگ‌مزارِ تستی روی ابر
 */
import { readFileSync } from 'fs'
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { PAGES, PAGE_PARENT } from '@/lib/bot-menu'
import { getBotFeatures, saveBotFeatures, type BotFeatures } from '@/lib/bot-stats'
import { deleteStudentHard } from '@/lib/telegram-v6'

let pass = 0, fail = 0
const check = (ok: boolean, name: string, detail = '') => {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; console.log(`❌ ${name} — ${detail}`) }
}

const SRC_FILES = [
  'src/lib/telegram.ts',
  'src/lib/telegram-v5.ts',
  'src/lib/telegram-v6.ts',
  'src/lib/bot-menu.ts',
]

async function main() {
  // ——— ۱) هر mn:<page> ارجاع‌شده در کد، صفحهٔ معتبر است ———
  let refs = 0
  const badPages = new Set<string>()
  for (const f of SRC_FILES) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/mn:([a-z]+)/g)) {
      // استثناهای شناخته‌شدهٔ روتر: mn:perm:<id> (جزئیات شاگرد)، mn:aiprobe (تست AI)، mn:aireport (گزارش بلند AI — پیام تازهٔ عمدی)
      refs++
      if (!PAGES.has(m[1]) && !['perm', 'aiprobe', 'aireport'].includes(m[1])) badPages.add(m[1])
    }
  }
  check(badPages.size === 0, `همهٔ ${refs} ارجاعِ mn: به صفحهٔ معتبر می‌روند`, `نامعتبر: ${[...badPages].join('، ')}`)

  // ——— ۲) PAGE_PARENT سالم است ———
  let parentOk = true, chainOk = true
  for (const [page, parent] of Object.entries(PAGE_PARENT)) {
    if (parent !== undefined && !PAGES.has(parent) && parent !== 'perm') parentOk = false
    // زنجیره باید در ≤۶ گام به خانه برسد
    let cur: string | undefined = page
    let steps = 0
    while (cur !== undefined && steps < 6) { cur = PAGE_PARENT[cur]; steps++ }
    if (steps >= 6) chainOk = false
  }
  check(parentOk, 'والدِ هر صفحه خودش صفحهٔ معتبر است')
  check(chainOk, 'زنجیرهٔ بازگشتِ همهٔ صفحه‌ها به خانه می‌رسد (بدون حلقه)')

  // ——— ۳) قابلیت‌ها: خاموش/روشن + بازگشت ———
  const before = await getBotFeatures()
  const flipped = await saveBotFeatures({ birthday: !before.birthday })
  check(flipped.birthday === !before.birthday, 'قابلیت birthday با کلیک معکوس می‌شود')
  const afterFlip = await getBotFeatures()
  let onlyThatKey = true
  for (const key of Object.keys(before) as (keyof BotFeatures)[]) {
    if (key !== 'birthday' && afterFlip[key] !== before[key]) onlyThatKey = false
  }
  check(onlyThatKey, 'تغییر یک قابلیت بقیه را دست نمی‌زند')
  const restored = await saveBotFeatures({ birthday: before.birthday })
  check(restored.birthday === before.birthday, 'قابلیت به حالت اول برمی‌گردد')

  // ——— ۴) منوی دستورها فقط /start ———
  const tgSrc = readFileSync('src/lib/telegram.ts', 'utf8')
  const menuBody = tgSrc.slice(
    tgSrc.indexOf('export async function setupBotMenu'),
    tgSrc.indexOf('// ——— لایهٔ ۲: ارسال پیام')
  )
  const cmdCount = (menuBody.match(/\{ command: '/g) || []).length
  check(cmdCount === 1, 'setMyCommands فقط یک دستور دارد (/start) — همان آرایه برای اسکوپ استاد هم استفاده می‌شود', `تعداد: ${cmdCount}`)
  check(/command: 'start', description: 'بازکردن پنل دفتر کلاس'/.test(menuBody), 'توضیح /start «بازکردن پنل» است')
  check(!/command: 'tareas'/.test(menuBody) && !/command: 'panel'/.test(menuBody) && !/command: 'myid'/.test(menuBody), 'هیچ دستور دیگری ثبت نمی‌شود')

  // ——— ۵) حذف کامل شاگرد — آبشاری + سنگ‌مزار ———
  const S = {
    name: 'زبان‌آموز آزمون پنل',
    chat: `rpan-${randomBytes(4).toString('hex')}`,
  }
  const student = await db.student.create({ data: { name: S.name, token: `rpan-${randomBytes(6).toString('hex')}`, telegramChatId: S.chat } })
  const [session, task, pay, note, grade, vocab, sched] = await Promise.all([
    db.session.create({ data: { studentId: student.id, date: new Date(Date.now() + 86400_000), durationMin: 60, topics: 'آزمون پنل' } }),
    db.task.create({ data: { studentId: student.id, title: 'آزمون پنل' } }),
    db.payment.create({ data: { studentId: student.id, amount: 1000 } }),
    db.studentNote.create({ data: { studentId: student.id, text: 'آزمون پنل' } }),
    db.gradeEntry.create({ data: { studentId: student.id, title: 'آزمون پنل', score: 10 } }),
    db.vocabCard.create({ data: { studentId: student.id, front: 'hola', back: 'سلام' } }),
    db.scheduledMessage.create({ data: { text: 'آزمون پنل', at: new Date(Date.now() + 3600_000), target: 'student', studentId: student.id } }),
  ])
  await db.taskItem.create({ data: { taskId: task.id, text: 'آزمون پنل', order: 0 } })
  await db.groupMember.create({ data: { studentId: student.id, groupId: 'rpan-none' } }).catch(() => null)

  const delOk = await deleteStudentHard(student.id)
  check(delOk, 'deleteStudentHard موفق برمی‌گردد')

  const [sGone, sessGone, taskGone, payGone, noteGone, gradeGone, vocabGone, schedGone, itemGone, memberGone] = await Promise.all([
    db.student.findUnique({ where: { id: student.id } }),
    db.session.findMany({ where: { studentId: student.id } }),
    db.task.findMany({ where: { studentId: student.id } }),
    db.payment.findMany({ where: { studentId: student.id } }),
    db.studentNote.findMany({ where: { studentId: student.id } }),
    db.gradeEntry.findMany({ where: { studentId: student.id } }),
    db.vocabCard.findMany({ where: { studentId: student.id } }),
    db.scheduledMessage.findMany({ where: { studentId: student.id } }),
    db.taskItem.findMany({ where: { taskId: task.id } }),
    db.groupMember.findMany({ where: { studentId: student.id } }),
  ])
  check(
    !sGone && sessGone.length === 0 && taskGone.length === 0 && payGone.length === 0 && noteGone.length === 0
    && gradeGone.length === 0 && vocabGone.length === 0 && schedGone.length === 0 && itemGone.length === 0 && memberGone.length === 0,
    'همهٔ فرزندان (کلاس/تکلیف/آیتم/پرداخت/نکته/نمره/واژه/زمان‌دار/گروه) حذف شدند',
  )

  const tombs = await db.syncTomb.findMany({ where: { refId: { in: [student.id, session.id, task.id, pay.id, note.id, grade.id, vocab.id, sched.id] } } })
  check(tombs.length >= 8, `سنگ‌مزار آبشاری نوشته شد (${tombs.length} از ≥۸)`)

  // idempotency — دوباره حذفِ همان آیدی نباید خطا بدهد
  const delAgain = await deleteStudentHard(student.id)
  check(delAgain === false, 'حذفِ دوبارهٔ آیدیِ نبوده false می‌دهد (نه خطا)')

  // ——— ۶) پاک‌سازی سنگ‌مزارهای تستی ———
  const delTombs = await db.syncTomb.deleteMany({ where: { refId: { in: [student.id, session.id, task.id, pay.id, note.id, grade.id, vocab.id, sched.id] } } })
  check(delTombs.count >= 8, 'سنگ‌مزارهای تستی پاک شدند', `پاک‌شده: ${delTombs.count}`)

  // ——— جمع‌بندی ———
  console.log(`\n${pass} گذشت، ${fail} مردود`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => { console.error('💥 خطای سوئیت:', e); process.exit(1) })
