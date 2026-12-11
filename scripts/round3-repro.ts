// ریشه‌یابی مینیمال: چرا treqext → عدد، در DB نمی‌نشیند؟
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'

const FAKE = '9900770011'
let uid = 0
const cb = (d: string): TelegramUpdate => ({ updateId: 771100 + uid++, chatId: FAKE, chatName: 'ت', text: d, isCallback: true, callbackId: 'R' + uid, messageId: 555000 + uid })
const txt = (t: string): TelegramUpdate => ({ updateId: 771100 + uid++, chatId: FAKE, chatName: 'ت', text: t, isCallback: false })

const s = await db.student.create({ data: { name: 'داور۳-ریپرو', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'), telegramChatId: FAKE } })
const t = await db.task.create({ data: { studentId: s.id, title: 'ریپرو', dueDate: new Date(Date.now() + 86400000) } })
try {
  console.log('— step 1: callback treqext —')
  await processUpdate(cb(`treqext:${t.id}`))
  console.log('— step 2: text «۳» —')
  await processUpdate(txt('۳'))
  const after = await db.task.findUnique({ where: { id: t.id } })
  console.log('— نتیجه:', JSON.stringify({ extReqAt: after?.extReqAt, extReqDays: after?.extReqDays, extStatus: after?.extStatus }))
} finally {
  await db.student.delete({ where: { id: s.id } })
  console.log('پاک شد')
  await db.$disconnect()
}
