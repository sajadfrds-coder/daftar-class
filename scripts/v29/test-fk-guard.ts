/**
 * دور ۴ — تست گارد جامع ارجاع (FK) در سینک دو-جهته
 *
 * بازتولید خطای زندهٔ production: نمونهٔ ابر رکوردهای پیش-FK دارد و هر پوش
 * ۷۶+ prisma:error «taskEdit.upsert FK violation» می‌ریخت.
 *
 * روی دیتابیس تستِ ایزوله (file:/tmp/v29.db) اجرا می‌شود — دادهٔ production دست‌نخورده.
 */
process.env.DATABASE_URL = process.env.V29_DB ?? 'file:/tmp/v29.db'

const { db } = await import('@/lib/db')
const { applySyncPayload, buildSyncPayload } = await import('@/lib/sync')
const { entomb } = await import('@/lib/tombstones')

let pass = 0
let fail = 0
const ok = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${extra ? ' — ' + extra : ''}`) }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`) }
}

// ——— آماده‌سازی: شاگرد S1 + تکلیف T1 + سنگ‌مزار T2 ———
await db.student.create({ data: { id: 'S1', name: 'زهرا تست', token: 'tok_v29', xp: 0 } })
await db.task.create({ data: { id: 'T1', studentId: 'S1', title: 'تمرین اول' } })
await entomb('tasks', ['T2']) // پدرِ سنگ‌مزارشده — در DB نیست
const NOW = new Date().toISOString()
const FUTURE = new Date(Date.now() + 3600_000).toISOString() // برای LWW

const payload = {
  v: 15 as const,
  from: 'cloud',
  fromId: 'v29-test-instance',
  fp: 'test-fp',
  students: [{ id: 'S1', name: 'زهرا تست', token: 'tok_v29', xp: 1, createdAt: NOW, updatedAt: FUTURE }],
  tasks: [
    { id: 'T1', studentId: 'S1', title: 'تمرین اول ویرایش‌شده', status: 'pending', createdAt: NOW, updatedAt: FUTURE },
    { id: 'T2', studentId: 'S1', title: 'تکلیف سنگ‌مزار', status: 'pending', createdAt: NOW, updatedAt: FUTURE }, // باید رد شود (tomb)
  ],
  sessions: [{ id: 'SES_G', studentId: 'GHOST', date: NOW, durationMin: 60, topics: 'x', createdAt: NOW, updatedAt: FUTURE }],
  items: [{ id: 'I_G', taskId: 'GHOST', text: 'x', order: 0, done: false, updatedAt: FUTURE }],
  submissions: [{ id: 'SUB_G', taskId: 'GHOST', submittedAt: NOW, updatedAt: FUTURE }],
  attachments: [{ id: 'ATT_G', taskId: 'GHOST', fileName: 'f', filePath: '/x', createdAt: NOW }],
  // 🔥 باگ زندهٔ production — ویرایشِ تکلیفِ ناموجود
  edits: [
    { id: 'E1', taskId: 'T1', summary: 'تغییر مهلت', at: NOW },
    { id: 'E2', taskId: 'GHOST', summary: 'یتیم', at: NOW },
    { id: 'E3', taskId: 'T2', summary: 'پدرِ سنگ‌مزار', at: NOW },
  ],
  payments: [{ id: 'PAY_G', studentId: 'GHOST', amount: 100, paidAt: NOW, status: 'approved', updatedAt: FUTURE }],
  attempts: [{ id: 'AT_G', examId: 'EXGHOST', startedAt: NOW, updatedAt: FUTURE }],
  handoutAssignments: [{ id: 'HA_G', studentId: 'GHOST', handoutId: 'HGHOST', createdAt: NOW, updatedAt: FUTURE }],
  dailyTexts: [{ id: 'DT_G', studentId: 'GHOST', content: 'x', at: NOW, updatedAt: FUTURE }],
  notes: [{ id: 'N_G', studentId: 'GHOST', text: 'x', createdAt: NOW }],
  gconnections: [{ id: 'GC_G', studentId: 'GHOST', googleEmail: 'x@x', refreshToken: 'r', connectedAt: NOW }],
  sfeedbacks: [{ id: 'SF_G', sessionId: 'SESGHOST', rating: 5, createdAt: NOW, updatedAt: FUTURE }],
  members: [{ id: 'M_G', groupId: 'GGHOST', studentId: 'GHOST', createdAt: NOW }],
  groups: [{ id: 'GRP_G', name: 'گروه ارواح', capacity: 6, createdAt: NOW }],
  conversations: [{ id: 'CONV1', role: 'user', mode: 'tutor', content: 'سلام', at: NOW }], // بدون FK — باید اعمال شود
} as Parameters<typeof applySyncPayload>[0]

console.log('— تطبیق payload با ۱۳ فرزندِ یتیم/سنگ‌مزار + ۱ معتبر —')
const stats = await applySyncPayload(payload)
console.log('  stats:', JSON.stringify(stats))

ok('تکلیف معتبر اعمال شد', stats.tasks === 1)
ok('تکلیفِ سنگ‌مزار رد شد (tasks=1 نه 2)', stats.tasks === 1)
ok('ویرایش معتبر اعمال شد (edits=1)', stats.edits === 1)
ok('ویرایشِ یتیم + ویرایشِ پدرِ سنگ‌مزار رد شد (edits=1 نه 3)', stats.edits === 1)
ok('جلسهٔ یتیم رد شد', !stats.sessions)
ok('آیتم یتیم رد شد', !stats.items)
ok('تحویلِ یتیم رد شد', !stats.submissions)
ok('پیوستِ یتیم رد شد', !stats.attachments)
ok('پرداختِ یتیم رد شد', !stats.payments)
ok('امتحانِ یتیم رد شد', !stats.attempts)
ok('تکلیفِ درس‌نامهٔ یتیم رد شد', !stats.handoutAssignments)
ok('متن روزانهٔ یتیم رد شد', !stats.dailyTexts)
ok('یادداشت یتیم رد شد', !stats.notes)
ok('اتصال درایوی یتیم رد شد', !stats.gconnections)
ok('نظرسنجیِ جلسهٔ یتیم رد شد', !stats.sfeedbacks)
ok('عضوِ گروه یتیم رد شد', !stats.members)
ok('گروهِ بدون عضو معتبر اعمال شد', stats.groups === 1)
ok('گفتگو بدون FK اعمال شد', stats.conversations === 1)

// ——— تأیید DB ———
const t1 = await db.task.findUnique({ where: { id: 'T1' } })
const t2 = await db.task.findUnique({ where: { id: 'T2' } })
const e1 = await db.taskEdit.findUnique({ where: { id: 'E1' } })
const e2 = await db.taskEdit.findUnique({ where: { id: 'E2' } })
const e3 = await db.taskEdit.findUnique({ where: { id: 'E3' } })
const s1 = await db.student.findUnique({ where: { id: 'S1' } })
ok('T1 در DB با عنوان جدید', t1?.title === 'تمرین اول ویرایش‌شده')
ok('T2 (سنگ‌مزار) در DB نیست', t2 === null)
ok('E1 در DB هست', e1 !== null)
ok('E2 (یتیم) در DB نیست', e2 === null)
ok('E3 (پدرِ سنگ‌مزار) در DB نیست', e3 === null)
ok('S1 با xp جدید از payload', s1?.xp === 1)

// ——— سمت فرستنده: payload خروجی نباید فرزندِ یتیم داشته باشد ———
console.log('— تست فرستنده (buildSyncPayload) —')
// GroupMember رابطهٔ FK ندارد — حذف گروه، عضو را یتیمِ واقعی می‌گذارد؛
// همان وضعیتِ رکوردهای پیش-FK نمونهٔ ابر.
await db.studentGroup.create({ data: { id: 'GRP_DEAD', name: 'گروه مرده' } })
await db.studentGroup.create({ data: { id: 'GRP_LIVE', name: 'گروه زنده' } })
await db.groupMember.create({ data: { id: 'M_ORPHAN', groupId: 'GRP_DEAD', studentId: 'S1' } })
await db.groupMember.create({ data: { id: 'M_LIVE', groupId: 'GRP_LIVE', studentId: 'S1' } })
await db.studentGroup.delete({ where: { id: 'GRP_DEAD' } }) // بدون FK — M_ORPHAN یتیم می‌ماند
const orphanCheck = await db.groupMember.findMany({ select: { id: true } })
ok('یتیم واقعی در DB ساخته شد', orphanCheck.some((r) => r.id === 'M_ORPHAN'))
{
  const out = await buildSyncPayload('test-fp')
  const orphanMembers = (out.members ?? []).filter((x: Record<string, unknown>) => x.id === 'M_ORPHAN')
  const liveMembers = (out.members ?? []).filter((x: Record<string, unknown>) => x.id === 'M_LIVE')
  ok('payload فرستنده عضوِ یتیم را شامل نمی‌شود', orphanMembers.length === 0)
  ok('payload فرستنده عضوِ معتبر را دارد', liveMembers.length === 1)
}

// ——— والدِ تازه‌رسیده در payload ———
console.log('— تست والدِ تازه‌رسیده در payload (ترتیب والد→فرزند) —')
const p2 = {
  ...payload,
  tasks: [{ id: 'T9', studentId: 'S1', title: 'تکلیف جدید', status: 'pending', createdAt: NOW, updatedAt: FUTURE }],
  edits: [{ id: 'E9', taskId: 'T9', summary: 'تازه', at: NOW }],
  items: [], submissions: [], attachments: [], payments: [], attempts: [],
  handoutAssignments: [], dailyTexts: [], notes: [], gconnections: [], sfeedbacks: [], members: [], groups: [], conversations: [],
} as Parameters<typeof applySyncPayload>[0]
const st2 = await applySyncPayload(p2)
ok('ویرایشِ تکلیفِ تازه در همان payload اعمال شد', st2.edits === 1 && st2.tasks === 1)

console.log(`\nنتیجه: ${pass} ✓ / ${fail} ✗`)
await db.$disconnect()
if (fail > 0) process.exit(1)
