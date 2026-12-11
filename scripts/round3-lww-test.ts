/**
 * دور ۳ — تست واحد LWW در applySyncPayload
 * ۱) ردیفِ کهنه‌تر از محلی → رد شود (دادهٔ تازه محلی حفظ می‌شود)
 * ۲) ردیفِ تازه‌تر → اعمال شود
 * ۳) شاگردِ کهنه با اتصالِ جدید تلگرام → فقط فیلد اتصال ادغا شود
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { applySyncPayload, type SyncPayload } from '@/lib/sync'

let pass = 0, fail = 0
const check = (ok: boolean, name: string, detail = '') => {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; console.log(`❌ ${name} — ${detail}`) }
}

const s = await db.student.create({ data: { name: 'داور۳-LWW', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex') } })
const t = await db.task.create({ data: { studentId: s.id, title: 'عنوان تازه محلی', dueDate: new Date(Date.now() + 86400000) } })
try {
  // ۱) payload کهنه — ردیف محلی تازه‌تر است
  const staleTask = {
    id: t.id, studentId: s.id, title: 'عنوان کهنه از ابر', status: 'pending',
    updatedAt: new Date(Date.now() - 120_000).toISOString(),
  }
  const p1 = { v: 15, from: 'cloud', fp: 'x', students: [], tasks: [staleTask], items: [] } as unknown as SyncPayload
  await applySyncPayload(p1)
  const after1 = await db.task.findUnique({ where: { id: t.id } })
  check(after1?.title === 'عنوان تازه محلی', 'LWW: ردیف کهنه رد شد', `title=${after1?.title}`)

  // ۲) payload تازه — اعمال شود
  const freshTask = {
    ...staleTask,
    title: 'عنوان تازه‌تر از ابر',
    updatedAt: new Date(Date.now() + 120_000).toISOString(),
  }
  await applySyncPayload({ v: 15, from: 'cloud', fp: 'x', students: [], tasks: [freshTask], items: [] } as unknown as SyncPayload)
  const after2 = await db.task.findUnique({ where: { id: t.id } })
  check(after2?.title === 'عنوان تازه‌تر از ابر', 'LWW: ردیف تازه اعمال شد', `title=${after2?.title}`)

  // ۳) شاگرد کهنه + اتصال جدید → فقط اتصال ادغا شود
  const now = new Date()
  await db.student.update({ where: { id: s.id }, data: { name: 'نام تازه محلی' } }) // محلی را تازه کن
  const staleStudent = {
    id: s.id, name: 'نام کهنه از ابر', token: s.token, status: 'active', xp: 0,
    telegramChatId: '9900-LWW-LINK',
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
  }
  await applySyncPayload({ v: 15, from: 'cloud', fp: 'x', students: [staleStudent], tasks: [], items: [] } as unknown as SyncPayload)
  const after3 = await db.student.findUnique({ where: { id: s.id } })
  check(after3?.name === 'نام تازه محلی', 'LWW شاگرد: نام محلی حفظ شد', `name=${after3?.name}`)
  check(after3?.telegramChatId === '9900-LWW-LINK', 'LWW شاگرد: اتصال تلگرام ادغا شد', `tg=${after3?.telegramChatId}`)

  console.log(`\n===== LWW: ${pass} موفق | ${fail} خطا =====`)
} finally {
  await db.student.delete({ where: { id: s.id } })
  console.log('🧹 پاک شد')
  await db.$disconnect()
}
process.exit(fail === 0 ? 0 : 1)
