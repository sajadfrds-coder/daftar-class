// ریپرو ۳: توالی کامل flows (همان ترتیب تست اصلی) — پیدا کردن نقطهٔ واگرایی
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'

const FAKE = '9900990033'
let uid = 0
const cb = (d: string): TelegramUpdate => ({ updateId: 993300 + uid++, chatId: FAKE, chatName: 'ت', text: d, isCallback: true, callbackId: 'R' + uid, messageId: 777000 + uid })
const txt = (t: string): TelegramUpdate => ({ updateId: 993300 + uid++, chatId: FAKE, chatName: 'ت', text: t, isCallback: false })

const s = await db.student.create({ data: { name: 'داور۳-ریپرو۳', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'), telegramChatId: FAKE } })
const t = await db.task.create({ data: { studentId: s.id, title: 'جریان دور۳', dueDate: new Date(Date.now() + 86400000), items: { create: [{ text: 'تمرین الف', order: 0 }] } } })
const q = async (label: string) => {
  const a = await db.task.findUnique({ where: { id: t.id } })
  const sub = await db.submission.findFirst({ where: { taskId: t.id } })
  console.log(label, JSON.stringify({ ext: a?.extReqDays, st: a?.status, time: a?.timeSpentMin, sub: !!sub }))
}
try {
  await processUpdate(cb(`treqext:${t.id}`))
  await processUpdate(txt('۳ روز لطفاً'))
  await q('۱.بعد تمدید:')
  await processUpdate(cb(`treqext:${t.id}`))
  await processUpdate(txt('نمیدونم'))
  await processUpdate(txt('۵'))
  await q('۲.بعد تمدید دوم:')
  await processUpdate(cb(`tmin:${t.id}:45`))
  await q('۳.بعد tmin:')
  await processUpdate(cb(`tcustom:${t.id}`))
  await processUpdate(txt('۲۵ دقیقه تمرین کردم'))
  await q('۴.بعد tcustom:')
  await processUpdate(cb(`ent:${t.id}`))
  await processUpdate(txt('تمامش کردم، ضمیمه هم دارد'))
  await q('۵.بعد تحویل:')
} finally {
  await db.student.delete({ where: { id: s.id } })
  console.log('پاک شد')
  await db.$disconnect()
}
