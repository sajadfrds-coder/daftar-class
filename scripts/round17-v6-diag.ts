/**
 * دور ۱۷ — تشخیص: جریان ثبت کلاسِ v6 روی سرور زنده قدم‌به‌قدم.
 * شاگرد تستی + چت جعلی؛ بعد از هر گام، پاسخِ سرور (کارت‌های ردیف صف تلگرام
 * به چت جعلی) و جلسه‌های شاگرد چاپ می‌شود تا ببینیم کجای زنجیره می‌میرد.
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const BASE = 'http://localhost:3000'
const FAKE_TEACHER = '-999000222'

let updateId = Math.floor(Date.now() / 1000)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function getTelegramSettings() {
  const row = await db.setting.findUnique({ where: { key: 'telegram' } })
  return row ? JSON.parse(row.value) : null
}

async function sendUpdate(payload: unknown): Promise<void> {
  const r = await fetch(`${BASE}/api/telegram/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-telegram-bot-api-secret-token': (await getTelegramSettings()).webhookSecret || '',
    },
    body: JSON.stringify(payload),
  })
  if (r.status !== 200) throw new Error(`webhook HTTP ${r.status}`)
}

async function sendText(chatId: string, text: string) {
  await sendUpdate({ update_id: ++updateId, message: { message_id: updateId, text, chat: { id: Number(chatId), first_name: 'تست' } } })
}
async function sendCallback(chatId: string, data: string) {
  await sendUpdate({
    update_id: ++updateId,
    callback_query: { id: `cb-test-${updateId}`, data, message: { message_id: updateId, chat: { id: Number(chatId) } }, from: { first_name: 'تست' } },
  })
}

async function dump(tag: string, studentId: string) {
  const rows = await db.botOutbox.findMany({
    where: { chatId: FAKE_TEACHER },
    orderBy: { id: 'desc' },
    take: 2,
    select: { html: true, createdAt: true },
  })
  const sessions = await db.session.findMany({ where: { studentId }, select: { date: true, topics: true, durationMin: true } })
  console.log(`\n— ${tag} — جلسه‌ها: ${sessions.length}`)
  for (const s of sessions) console.log('   session:', s.date?.toISOString(), s.durationMin, s.topics)
  for (const r of rows) console.log('   آخرین کارت به چت جعلی:', (r.html || '').replace(/\n/g, ' ⏎ ').slice(0, 160))
}

async function main() {
  const student = await db.student.create({
    data: { name: 'یتیم د۱۷ دیاگ', level: 'A1', token: 'diag' + Date.now(), parentToken: 'pdiag' + Date.now(), telegramChatId: '-999000111' },
  })
  const original = JSON.parse((await db.setting.findUnique({ where: { key: 'telegram' } }))!.value)
  await db.setting.update({ where: { key: 'telegram' }, data: { value: JSON.stringify({ ...original, teacherChatId: FAKE_TEACHER }) } })
  console.log('۶۵ ثانیه صبر برای انقضای کش سرور…')
  await sleep(65_000)

  await sendText(FAKE_TEACHER, '/panel')
  await sleep(4000)
  await dump('بعد از /panel', student.id)

  await sendCallback(FAKE_TEACHER, 'v6:session_new')
  await sleep(4000)
  await dump('بعد از v6:session_new', student.id)

  await sendCallback(FAKE_TEACHER, `v6:spick:session:${student.id}`)
  await sleep(4000)
  await dump('بعد از spick (انتظار: پرامپت تاریخ)', student.id)

  await sendText(FAKE_TEACHER, 'فردا ساعت 17:30')
  await sleep(5000)
  await dump('بعد از متن تاریخ (انتظار: پرسش مدت)', student.id)

  await sendCallback(FAKE_TEACHER, 'v6:sdur:60')
  await sleep(4000)
  await dump('بعد از مدت ۶۰ (انتظار: پرسش موضوع)', student.id)

  await sendText(FAKE_TEACHER, 'گرامر pretérito + مکالمه')
  // پرس‌وجوی طولانی: جریان چند送ِ ناموفق به چت جعلی دارد؛ زمانِ واقعی می‌سنجیم
  const t0 = Date.now()
  let sess: { date: Date; topics: string; durationMin: number } | null = null
  while (Date.now() - t0 < 120_000) {
    const s = await db.session.findFirst({ where: { studentId: student.id }, select: { date: true, topics: true, durationMin: true } })
    if (s) { sess = s; break }
    await sleep(1000)
  }
  console.log(`\nجلسه پس از ${Math.round((Date.now() - t0) / 1000)}ث ${sess ? 'ساخته شد ✅' : 'ساخته نشد ✗'}`)
  if (sess) console.log('   ', sess.date?.toISOString(), sess.durationMin, sess.topics)

  // پاک‌سازی
  await db.student.delete({ where: { id: student.id } }).catch(() => {})
  await db.botOutbox.deleteMany({ where: { chatId: FAKE_TEACHER } }).catch(() => {})
  await db.setting.update({ where: { key: 'telegram' }, data: { value: JSON.stringify(original) } })
  console.log('\n🧹 پاک‌سازی شد')
  process.exit(0)
}
void main()
