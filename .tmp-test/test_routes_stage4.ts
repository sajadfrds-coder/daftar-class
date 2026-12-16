/**
 * Acceptance test — AUDIT-ROADMAP مرحلهٔ ۴ (مسیرهای باز + نشت توکن شاگرد)
 * معیار پذیرش: «بدون کوکی → 401؛ استاد A روی شاگرد استاد B → 404؛ پاسخ‌ها بدون token/parentToken»
 * اجرا: DATABASE_URL="file:/tmp/routes-test.db" bun .tmp-test/test_routes_stage4.ts
 */
import { PrismaClient } from '@prisma/client'
import { POST as tasksPOST } from '../src/app/api/tasks/route'
import { PATCH as studentPATCH, DELETE as studentDELETE } from '../src/app/api/students/[id]/route'
import { setTeacherCookie } from '../src/lib/teachers'

const db = new PrismaClient({ log: ['error'] })
let failed = 0
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) {
    failed++
    console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)
  } else {
    console.log(`ok   ${name}`)
  }
}

async function cookieFor(teacherId: string): Promise<string> {
  const res = new Response()
  await setTeacherCookie(res, { id: teacherId, sessionVersion: 0 })
  return res.headers.get('set-cookie')!.split(';')[0]
}

async function main() {
  const a = await db.teacher.create({ data: { name: 'A-' + Date.now(), passwordHash: '-', role: 'teacher' } })
  const b = await db.teacher.create({ data: { name: 'B-' + Date.now(), passwordHash: '-', role: 'teacher' } })
  const v = await db.teacher.create({ data: { name: 'V-' + Date.now(), passwordHash: '-', role: 'viewer' } })
  const sa = await db.student.create({ data: { name: 'شاگردِ A', token: 'tokA' + Date.now(), teacherId: a.id } })
  const sb = await db.student.create({ data: { name: 'شاگردِ B', token: 'tokB' + Date.now(), teacherId: b.id } })
  const cA = await cookieFor(a.id)
  const cB = await cookieFor(b.id)
  const cV = await cookieFor(v.id)
  const mkReq = (cookie: string | null, body: unknown) =>
    new Request('http://localhost/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    })

  // ——— tasks POST ———
  const noAuth = await tasksPOST(mkReq(null, { studentId: sb.id, title: 'x', items: ['الف'] }))
  eq('tasks: no cookie → 401', noAuth.status, 401)

  const cross = await tasksPOST(mkReq(cB, { studentId: sa.id, title: 'x', items: ['الف'] }))
  eq('tasks: teacher B on student of A → 404', cross.status, 404)

  const viewer = await tasksPOST(mkReq(cV, { studentId: sb.id, title: 'x', items: ['الف'] }))
  eq('tasks: viewer → 403', viewer.status, 403)

  const okA = await tasksPOST(mkReq(cA, { studentId: sa.id, title: 'تکلیف آزمایشی', items: ['مرور واژه‌ها'] }))
  eq('tasks: owner on own student → 200', okA.status, 200)

  // ——— students PATCH ———
  const patchCross = await studentPATCH(
    new Request('http://localhost/api/students/x', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cA },
      body: JSON.stringify({ name: 'هک' }),
    }),
    { params: Promise.resolve({ id: sb.id }) }
  )
  eq('students PATCH: A on B student → 404', patchCross.status, 404)

  const patchOk = await studentPATCH(
    new Request('http://localhost/api/students/x', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: cB },
      body: JSON.stringify({ name: 'شاگردِ B ویرایش‌شده' }),
    }),
    { params: Promise.resolve({ id: sb.id }) }
  )
  const patchBody = await patchOk.json()
  eq('students PATCH: owner of row → 200', patchOk.status, 200)
  eq('students PATCH response has NO token', 'token' in (patchBody.student ?? {}), false)
  eq('students PATCH response has NO parentToken', 'parentToken' in (patchBody.student ?? {}), false)
  eq('students PATCH kept editable fields', patchBody.student?.name, 'شاگردِ B ویرایش‌شده')

  // ——— students DELETE ———
  const delCross = await studentDELETE(
    new Request('http://localhost/api/students/x', { method: 'DELETE', headers: { cookie: cA } }),
    { params: Promise.resolve({ id: sb.id }) }
  )
  eq('students DELETE: A on B student → 404', delCross.status, 404)

  const delOk = await studentDELETE(
    new Request('http://localhost/api/students/x', { method: 'DELETE', headers: { cookie: cB } }),
    { params: Promise.resolve({ id: sb.id }) }
  )
  eq('students DELETE: owner of row → 200', delOk.status, 200)

  // ——— cleanup ———
  await db.student.deleteMany({ where: { id: { in: [sa.id] } } }).catch(() => {})
  await db.task.deleteMany({ where: { studentId: sa.id } }).catch(() => {})
  await db.student.delete({ where: { id: sa.id } }).catch(() => {})
  await db.teacher.deleteMany({ where: { id: { in: [a.id, b.id, v.id] } } }).catch(() => {})
}

main()
  .catch((e) => {
    console.error('TEST ERROR', e)
    process.exitCode = 2
  })
  .finally(async () => {
    await db.$disconnect()
    if (failed > 0) process.exitCode = 1
  })
