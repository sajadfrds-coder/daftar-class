/**
 * دور ۱۲ — تأیید زندهٔ احیای سینک دو-جهته پس از رفع برخورد instanceId:
 *  ۱) ساخت todo نشانگر در سندباکس (ر۱۲-بالا) → باید در ابر ظاهر شود
 *  ۲) ساخت todo نشانگر در ابر (ر۱۲-پایین) → باید در سندباکس ظاهر شود
 *  ۳) حذف هر دو نشانگر از هر دو سو با سنگ‌مزار (API → entomb + delete)
 *  ۴) تأیید نهایی: هیچ نشانگری در هیچ سویی نمانده
 */
import { PrismaClient } from '@prisma/client'

const LOCAL = 'http://localhost:3000'
const CLOUD = 'https://daftar-kelas-md6f.zai-ai.site'
const db = new PrismaClient()

const MARK_UP = 'ر۱۲-سینک-بالا'
const MARK_DOWN = 'ر۱۲-سینک-پایین'

let pass = 0
let fail = 0
const check = (c: boolean, n: string, d = '') => {
  if (c) { pass++; console.log('  ✅ ' + n) } else { fail++; console.log('  ❌ ' + n + ' — ' + d) }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call(base: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}

async function findBothMarks() {
  const rows = await db.teacherTodo.findMany({
    where: { title: { contains: 'ر۱۲-سینک' } },
    select: { id: true, title: true },
  })
  return {
    up: rows.find((r) => r.title === MARK_UP) ?? null,
    down: rows.find((r) => r.title === MARK_DOWN) ?? null,
  }
}

async function cloudTodoTitles(): Promise<string[]> {
  const r = await call(CLOUD, 'GET', '/api/todos')
  const open = (r.json.open ?? []) as { title?: string }[]
  const done = (r.json.done ?? []) as { title?: string }[]
  return [...open, ...done].map((t) => t.title || '')
}

async function main() {
  console.log('— گام ۱: ساخت نشانگر در سندباکس')
  const up = await call(LOCAL, 'POST', '/api/todos', {
    action: 'add',
    title: MARK_UP,
    kind: 'todo',
  })
  check(up.status === 200, 'ساخت todo محلی', JSON.stringify(up.json).slice(0, 80))

  console.log('— گام ۲: ساخت نشانگر در ابر (از طریق API عمومی ابر)')
  const down = await call(CLOUD, 'POST', '/api/todos', {
    action: 'add',
    title: MARK_DOWN,
    kind: 'todo',
  })
  check(down.status === 200, 'ساخت todo ابری', JSON.stringify(down.json).slice(0, 80))

  console.log('— گام ۳: انتظار برای بیکن (۳ چرخهٔ ۵ثانیه‌ای)...')
  await sleep(18_000)

  console.log('— گام ۴: راستی‌آزمایی')
  const localRows = await findBothMarks()
  check(!!localRows.up, 'سندباکس: نشانگر بالای خودش را دارد')
  check(!!localRows.down, 'سندباکس: نشانگر پایین از ابر رسید (ابر→سندباکس زنده)', 'موجود نیست')

  const cloudTitles = await cloudTodoTitles()
  check(cloudTitles.includes(MARK_UP), 'ابر: نشانگر بالا از سندباکس رسید (سندباکس→ابر زنده)', 'فهرست: ' + cloudTitles.slice(0, 3).join('،'))
  check(cloudTitles.includes(MARK_DOWN), 'ابر: نشانگر پایینِ خودش را دارد')

  console.log('— گام ۵: پاک‌سازی دو-سویه با سنگ‌مزار (از API)')
  const all = await findBothMarks()
  for (const t of [all.up, all.down]) {
    if (t) await call(LOCAL, 'POST', '/api/todos', { action: 'delete', id: t.id }).catch(() => {})
  }
  // اگر ابر نسخهٔ خودش را ساخته باشد با id خودش؛ از ابر هم حذف می‌کنیم
  const cloudAfter = await cloudTodoTitles()
  for (const title of [MARK_UP, MARK_DOWN]) {
    if (cloudAfter.includes(title)) {
      const r = await call(CLOUD, 'GET', '/api/todos')
      const merged = [
        ...((r.json.open ?? []) as { id?: string; title?: string }[]),
        ...((r.json.done ?? []) as { id?: string; title?: string }[]),
      ]
      const hit = merged.find((t) => t.title === title)
      if (hit?.id) await call(CLOUD, 'POST', '/api/todos', { action: 'delete', id: hit.id })
    }
  }
  await sleep(12_000)

  console.log('— گام ۶: تأیید نهایی پاکی')
  const localFinal = await findBothMarks()
  const cloudFinal = await cloudTodoTitles()
  check(!localFinal.up && !localFinal.down, 'سندباکس: هیچ نشانگری نماند')
  check(
    !cloudFinal.includes(MARK_UP) && !cloudFinal.includes(MARK_DOWN),
    'ابر: هیچ نشانگری نماند (حذف با سنگ‌مزار پیچید)',
    'باقی: ' + cloudFinal.filter((t) => t.includes('ر۱۲')).join('،')
  )

  console.log(`\n===== دور ۱۲ (احیای سینک): ${pass} موفق | ${fail} خطا =====`)
  if (fail > 0) process.exit(1)
}

main()
  .catch((e) => { console.error('💥', e); process.exit(1) })
  .finally(() => db.$disconnect())
