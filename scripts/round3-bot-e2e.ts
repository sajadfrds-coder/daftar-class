/**
 * دور ۳ — تست عمیق ربات: تمام دستورهای متنی + تمام صفحات منو
 * شاگرد تستی با chatId جعلی ساخته می‌شود تا هندلرها تا انتای منطق اجرا شوند؛
 * فقط ارسال نهایی fail می‌شود (chat not found — caught در خود کتابخانه).
 * هیچ پیامی به کاربر واقعی نمی‌رود.
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { entombStudentCascade } from '@/lib/tombstones'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'

const FAKE_CHAT = '9900110022'
const MARK = 'داور۳'
let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`❌ ${name} — ${detail}`) }
}
let uid = 0
const txt = (text: string): TelegramUpdate => ({
  updateId: 990100 + uid++, chatId: FAKE_CHAT, chatName: 'تست دور۳', text, isCallback: false,
})
const cb = (data: string): TelegramUpdate => ({
  updateId: 990100 + uid++, chatId: FAKE_CHAT, chatName: 'تست دور۳', text: data,
  isCallback: true, callbackId: 'R3CB' + uid, messageId: 777000 + uid,
})

async function run(name: string, u: TelegramUpdate): Promise<void> {
  const t0 = Date.now()
  try {
    await processUpdate(u)
    const ms = Date.now() - t0
    if (ms > 25_000) check(false, name, `کند: ${ms}ms`)
    else check(true, name)
  } catch (e) {
    check(false, name, (e as Error).message.slice(0, 120))
  }
}

// ——— آماده‌سازی: شاگرد تستی + تکلیف فعال ———
let studentId = ''
let taskId = ''
try {
  const s = await db.student.create({
    data: {
      name: `${MARK} نیما تست`, email: 'r3bot@example.com', level: 'B1',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
      telegramChatId: FAKE_CHAT,
    },
  })
  studentId = s.id
  const t = await db.task.create({
    data: {
      studentId, title: 'تکلیف دور۳', dueDate: new Date(Date.now() + 86_400_000),
      items: { create: [{ text: 'مورد الف', order: 0 }, { text: 'مورد ب', order: 1 }] },
    },
  })
  taskId = t.id
  console.log(`— شاگرد تستی: ${studentId.slice(0, 8)} / تکلیف: ${taskId.slice(0, 8)} —`)
} catch (e) {
  console.error('آماده‌سازی نشد:', (e as Error).message)
  process.exit(1)
}

try {
  // ========= فاز ۱: دستورهای متنی شاگرد =========
  await run('متن /start بدون کد', txt('/start'))
  await run('متن /myid', txt('/myid'))
  await run('متن /راهنما', txt('/راهنما'))
  await run('متن /منو', txt('/menu'))
  await run('متن /تکلیف', txt('/تکلیف'))
  await run('متن /کلاس', txt('/کلاس'))
  await run('متن /پیشرفت', txt('/پیشرفت'))
  await run('متن /حضور', txt('/حضور'))
  await run('متن /یادداشت‌ها', txt('/یادداشت‌ها'))
  await run('متن /کتابخانه', txt('/کتابخانه'))
  await run('متن /تحویل', txt('/تحویل'))
  await run('متن /نمودار', txt('/نمودار'))
  await run('متن /خروجی', txt('/خروجی'))
  await run('متن /پرداخت', txt('/پرداخت'))
  await run('متن /لغت', txt('/لغت'))
  await run('متن /آزمون', txt('/آزمون'))
  await run('متن /سکوت', txt('/سکوت'))
  await run('متن /تقویم', txt('/تقویم'))
  await run('متن /مالی', txt('/مالی'))
  await run('متن /دستیار', txt('/دستیار'))
  await run('متن /پنل (شاگرد → رد)', txt('/پنل'))
  await run('متن آزاد ناشناس', txt('سلام ربات'))

  // ========= فاز ۲: صفحات منو (callback) =========
  const pages = ['home', 'tasks', 'clase', 'study', 'finanzas', 'me', 'settings', 'help', 'drive']
  for (const p of pages) await run(`منو mn:${p}`, cb(`mn:${p}`))

  // ========= فاز ۳: جریان تحویل (عمق منطق) =========
  await run('جزئیات تکلیف', cb(`tk:${taskId}`))
  const items = await db.taskItem.findMany({ where: { taskId }, orderBy: { order: 'asc' } })
  if (items.length >= 2) {
    await run('تیک آیتم اول', cb(`tki:${items[0].id}`))
    const after = await db.taskItem.findUnique({ where: { id: items[0].id } })
    check(after?.done === true, 'تیک آیتم در DB ثبت شد', `done=${after?.done}`)
    await run('تیک آیتم دوم', cb(`tki:${items[1].id}`))
  } else check(false, 'آیتم‌های تکلیف ساخته شدند', `count=${items.length}`)

  // شروع تایمر و توقف (پیشوند واقعی ttstart/ttstop)
  await run('شروع تایمر ttstart', cb(`ttstart:${taskId}`))
  await run('توقف تایمر ttstop', cb(`ttstop:${taskId}`))

  // درخواست تمدید مهلت (پیشوند واقعی treqext)
  await run('درخواست تمدید treqext', cb(`treqext:${taskId}`))
  await run('پاسخ عدد ۲ روز', txt('۲'))
  const tAfter = await db.task.findUnique({ where: { id: taskId } })
  check(tAfter?.extReqAt != null, 'extReqAt در DB ثبت شد', String(tAfter?.extReqAt))

  // ========= فاز ۴: تغییر وضعیت‌های واقعی DB =========
  // untick → باید برگردد
  if (items.length >= 1) {
    await run('untick آیتم', cb(`tki:${items[0].id}`))
    const back = await db.taskItem.findUnique({ where: { id: items[0].id } })
    check(back?.done === false, 'untick در DB ثبت شد', `done=${back?.done}`)
  }

  console.log(`\n===== دور ۳ (بات): ${pass} موفق | ${fail} خطا =====`)
  if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 130)))
} finally {
  // ——— پاک‌سازی: حذف کامل شاگرد تستی (cascade می‌برد) ———
  try {
        await entombStudentCascade(studentId)
await db.student.delete({ where: { id: studentId } })
    console.log('🧹 شاگرد تستی پاک شد (cascade)')
  } catch (e) {
    console.log('🧹 پاک‌سازی:', (e as Error).message.slice(0, 100))
  }
  await db.$disconnect()
}
process.exit(fail === 0 ? 0 : 1)
