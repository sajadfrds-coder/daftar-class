/**
 * تست منوی تو در تو نسخهٔ ۱۵: ناوبری mn:، صفحهٔ درایو، قطع اتصال
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

const t = await db.setting.findUnique({ where: { key: 'telegram' } })
const realTeacher = t ? JSON.parse(t.value).teacherChatId : null
const realToken = t ? JSON.parse(t.value).botToken : null
// جت استاد را جعلی کن تا پیام واقعی نرود
if (t) {
  const v = JSON.parse(t.value)
  v.teacherChatId = '-999111222'
  await db.setting.update({ where: { key: 'telegram' }, data: { value: JSON.stringify(v) } })
}

// شاگرد تست
const s = await db.student.create({
  data: {
    name: 'شاگرد تست منو',
    token: 'menutest-token-v15',
    telegramChatId: '-999111333',
  },
})
console.log('شاگرد تست ساخته شد:', s.id)

async function fire(chatId: string, text: string) {
  const r = await fetch('http://localhost:3000/api/telegram/relay', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      // رمز رله
      'x-telegram-relay-secret': JSON.parse((await db.setting.findUnique({ where: { key: 'telegram' } })).value).webhookSecret,
    },
    body: JSON.stringify({ update_id: Date.now(), message: { chat: { id: Number(chatId) }, text } }),
  })
  return r.status
}

const studentChat = s.telegramChatId!
// ۱) منوی خانهٔ شاگرد
console.log('mn:home →', await fire(studentChat, '__cb__mn:home'))
await new Promise(r => setTimeout(r, 1500))
// ۲) صفحهٔ تنظیمات
console.log('mn:settings →', await fire(studentChat, '__cb__mn:settings'))
await new Promise(r => setTimeout(r, 1500))
// ۳) صفحهٔ درایو (بدون پیکربندی → پیام «استاد هنوز پیکربندی نکرده»)
console.log('mn:drive →', await fire(studentChat, '__cb__mn:drive'))
await new Promise(r => setTimeout(r, 1500))
// ۴) قطع اتصال (نباید خطا بدهد حتی وقتی اتصالی نیست)
console.log('gdrive:disconnect →', await fire(studentChat, '__cb__gdrive:disconnect'))
await new Promise(r => setTimeout(r, 1500))
// ۵) صفحهٔ درایو دوباره (بعد از قطع)
console.log('mn:drive (بعد از قطع) →', await fire(studentChat, '__cb__mn:drive'))
await new Promise(r => setTimeout(r, 1500))

// پاکسازی
await db.student.delete({ where: { id: s.id } })
if (t && realTeacher) {
  const v = JSON.parse((await db.setting.findUnique({ where: { key: 'telegram' } })).value)
  v.teacherChatId = realTeacher
  await db.setting.update({ where: { key: 'telegram' }, data: { value: JSON.stringify(v) } })
}
console.log('پاکسازی انجام شد ✓')
process.exit(0)
