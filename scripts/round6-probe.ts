/** دور ۶ — پروب: echo یکسان چه بلایی سر ردیف می‌آورد؟ */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { applySyncPayload, type SyncPayload } from '@/lib/sync'

const s = await db.student.create({
  data: {
    name: 'پروب۶', email: `r6probe${Date.now()}@x.com`, level: 'B1',
    token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
  },
})
const t = await db.task.create({
  data: { studentId: s.id, title: 'نسخهٔ آ', dueDate: new Date(Date.now() + 86_400_000) },
})
console.log('created:', JSON.stringify(j(t)))

const local = (await db.task.findUnique({ where: { id: t.id } }))!
const localJson = JSON.parse(JSON.stringify(local))
console.log('localJson.updatedAt:', localJson.updatedAt)

const payload: SyncPayload = { v: 15, from: 'test', fp: 'x', tasks: [localJson] }
const st = await applySyncPayload(payload)
console.log('stats:', JSON.stringify(st))

const after = await db.task.findUnique({ where: { id: t.id } })
console.log('after:', JSON.stringify(j(after)))
console.log('after.updatedAt type:', typeof after?.updatedAt, after?.updatedAt instanceof Date)

function j(v: unknown) { return JSON.parse(JSON.stringify(v, (_k, val) => (val instanceof Date ? val.toISOString() : val))) }

await db.student.delete({ where: { id: s.id } }).catch(() => {})
await db.$disconnect()
