/**
 * دور ۳ — بخش ۲: جریان‌های گفتگویی ربات (two-step flows)
 * هر جریان: دکمه/دستور → حالت گفتگو → پاسخ متنی → بررسی DB
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { entombStudentCascade } from '@/lib/tombstones'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'

const FAKE_CHAT = '9900330044'
let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`❌ ${name} — ${detail}`) }
}
let uid = 0
const txt = (text: string): TelegramUpdate => ({ updateId: 990500 + uid++, chatId: FAKE_CHAT, chatName: 'ت', text, isCallback: false })
const cb = (data: string): TelegramUpdate => ({ updateId: 990500 + uid++, chatId: FAKE_CHAT, chatName: 'ت', text: data, isCallback: true, callbackId: 'R3B' + uid, messageId: 888000 + uid })

async function run(name: string, u: TelegramUpdate): Promise<void> {
  try { await processUpdate(u); check(true, name) }
  catch (e) { check(false, name, (e as Error).message.slice(0, 120)) }
}

let studentId = '', taskId = ''
const s = await db.student.create({
  data: {
    name: 'داور۳ الف', email: 'r3flow@example.com', level: 'B1',
    token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
    telegramChatId: FAKE_CHAT,
  },
})
studentId = s.id
const t = await db.task.create({
  data: {
    studentId, title: 'جریان دور۳', dueDate: new Date(Date.now() + 86_400_000),
    items: { create: [{ text: 'تمرین الف', order: 0 }] },
  },
})
taskId = t.id
console.log(`— شاگرد: ${studentId.slice(0, 8)} —`)

try {
  // ========= ۱) تمدید مهلت: دکمه → عدد =========
  await run('treqext: درخواست تمدید', cb(`treqext:${taskId}`))
  await run('پاسخ متنی عدد ۳', txt('۳ روز لطفاً'))
  {
    const t2 = await db.task.findUnique({ where: { id: taskId } })
    check(t2?.extReqAt != null && t2?.extReqDays === 3, 'extReqAt + extReqDays=۳ در DB', `at=${t2?.extReqAt} days=${t2?.extReqDays}`)
    check(t2?.extStatus === 'pending', 'extStatus=pending', t2?.extStatus ?? 'null')
    check((t2?.extReqNote ?? '') === 'روز لطفاً' || t2?.extReqNote != null, 'یادداشت درخواست ثبت شد', JSON.stringify(t2?.extReqNote))
  }

  // عدد نامعتبر → باید دوباره بپرسد و حالت بماند
  await run('treqext: دوباره + عدد نامعتبر', cb(`treqext:${taskId}`))
  await run('پاسخ غیرعددی', txt('نمیدونم'))
  {
    const t2 = await db.task.findUnique({ where: { id: taskId } })
    check(t2?.extReqDays === 3, 'عدد نامعتبر DB را خراب نکرد', `days=${t2?.extReqDays}`)
  }
  await run('پاسخ معتبر دوم ۵', txt('۵'))

  // ========= ۲) ثبت زمان تمرین: t:time → t:min → عدد دقیقه =========
  await run('ttime شروع پرسش زمان', cb(`ttime:${taskId}`))
  await run('tmin ۴۵ دقیقه', cb(`tmin:${taskId}:45`))
  {
    const t2 = await db.task.findUnique({ where: { id: taskId } })
    check(t2?.timeSpentMin === 45, 'timeSpentMin=۴۵ در DB', String(t2?.timeSpentMin))
  }

  // زمان سفارشی: گفتگوی متنی
  await run('tcustom → گفتگو', cb(`tcustom:${taskId}`))
  await run('متن ۲۵ دقیقه', txt('۲۵ دقیقه تمرین کردم'))
  {
    const t2 = await db.task.findUnique({ where: { id: taskId } })
    check(t2?.timeSpentMin === 25, 'timeSpentMin=۲۵ (custom) در DB', String(t2?.timeSpentMin))
  }

  // ========= ۳) تحویل متنی: تحویل → انتخاب → متن =========
  await run('انتخاب تکلیف برای تحویل', cb(`ent:${taskId}`))
  await run('متن توضیح تحویل', txt('تمامش کردم، ضمیمه هم دارد'))
  {
    const sub = await db.submission.findFirst({ where: { taskId }, orderBy: { submittedAt: 'desc' } })
    check(sub != null, 'Submission ساخته شد', sub?.id ?? 'null')
    check(sub?.note === 'تمامش کردم، ضمیفه هم دارد' || (sub?.note ?? '').includes('تمامش کردم'), 'یادداشت تحویل ثبت شد', JSON.stringify(sub?.note))
    const t2 = await db.task.findUnique({ where: { id: taskId } })
    check(t2?.status === 'submitted', 'وضعیت تکلیف=submitted', t2?.status ?? 'null')
  }

  // ========= ۴) دستور متنی زمان: بعد از تکلیف ناتمام =========
  const t3 = await db.task.create({ data: { studentId, title: 'زمان شخصی', dueDate: new Date(Date.now() + 3 * 86_400_000) } })
  await run('ttime برای تکلیف دوم', cb(`ttime:${t3.id}`))
  await run('tcustom دومی', cb(`tcustom:${t3.id}`))
  await run('متن ۶۰ دقیقه', txt('۶۰'))
  {
    const t4 = await db.task.findUnique({ where: { id: t3.id } })
    check(t4?.timeSpentMin === 60, 'زمان ۶۰ ثبت شد', String(t4?.timeSpentMin))
  }

  console.log(`\n===== دور ۳ بخش ۲: ${pass} موفق | ${fail} خطا =====`)
  if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 130)))
} finally {
  try {     await entombStudentCascade(studentId)
await db.student.delete({ where: { id: studentId } }); console.log('🧹 پاک‌سازی شد') }
  catch (e) { console.log('🧹', (e as Error).message.slice(0, 80)) }
  // دور ۷ — ردیف‌های صف اعلان که با چتِ ساختگیِ این تست ساخته شده‌اند را پاک کن؛
  // قبلاً در دیتابیس زنده می‌ماندند و ساعت‌ها «chat not found» تکرار می‌شد
  try { await db.botOutbox.deleteMany({ where: { chatId: FAKE_CHAT } }) } catch { /* بی‌اهمیت */ }
  await db.$disconnect()
}
process.exit(fail === 0 ? 0 : 1)
