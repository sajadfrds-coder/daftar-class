// ریپرو ۲: tmin / tcustom / ent با فرمت واقعی + دیباگ DB
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'

const FAKE = '9900880022'
let uid = 0
const cb = (d: string): TelegramUpdate => ({ updateId: 882200 + uid++, chatId: FAKE, chatName: 'ت', text: d, isCallback: true, callbackId: 'R' + uid, messageId: 666000 + uid })
const txt = (t: string): TelegramUpdate => ({ updateId: 882200 + uid++, chatId: FAKE, chatName: 'ت', text: t, isCallback: false })

const s = await db.student.create({ data: { name: 'داور۳-ریپرو۲', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'), telegramChatId: FAKE } })
const t = await db.task.create({ data: { studentId: s.id, title: 'ریپرو۲', dueDate: new Date(Date.now() + 86400000) } })
try {
  console.log('— ۱) tmin سریع —')
  await processUpdate(cb(`tmin:${t.id}:45`))
  let a = await db.task.findUnique({ where: { id: t.id } })
  console.log('بعد از tmin:', JSON.stringify({ timeSpentMin: a?.timeSpentMin, timeReportedAt: a?.timeReportedAt }))

  console.log('— ۲) tcustom گفتگو —')
  await processUpdate(cb(`tcustom:${t.id}`))
  await processUpdate(txt('۲۵ دقیقه'))
  a = await db.task.findUnique({ where: { id: t.id } })
  console.log('بعد از tcustom+متن:', JSON.stringify({ timeSpentMin: a?.timeSpentMin }))

  console.log('— ۳) ent تحویل —')
  await processUpdate(cb(`ent:${t.id}`))
  await processUpdate(txt('تمامش کردم'))
  a = await db.task.findUnique({ where: { id: t.id } })
  const sub = await db.submission.findFirst({ where: { taskId: t.id } })
  console.log('بعد از ent+متن:', JSON.stringify({ status: a?.status, sub: sub ? { note: sub.note } : null }))
} finally {
  await db.student.delete({ where: { id: s.id } })
  console.log('پاک شد')
  await db.$disconnect()
}
