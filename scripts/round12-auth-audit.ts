/**
 * دور ۱۲ — ممیزی احراز هویت همهٔ مسیرهای API:
 * هر route را از نظر وجود «دروازهٔ ورود» بررسی می‌کند:
 *   - teacherOnly / teacherContext / currentTeacher / loginRequired  → محافظت‌شده
 *   - توکن شاگرد/والد (s=, p=, token, parentToken, studentToken)     → قابلیت-محور (by design)
 *   - امن داخلی (TELEGRAM_SECRET, sync key, driver OAuth state)      → بستگی به پیاده‌سازی
 * خروجی: مسیرهای کاملاً بی‌حافظ + مسیرهای توکن‌دار که write انجام می‌دهند
 */
import * as fs from 'fs'
import * as path from 'path'

const API_ROOT = '/home/z/my-project/src/app/api'

const AUTH_MARKERS = [
  'teacherOnly', 'teacherContext', 'currentTeacher', 'loginRequired',
  'requireRole', 'TEACHER_COOKIE',
]
const TOKEN_MARKERS = [
  "searchParams.get('s')", "body.s", "body.token", 'parentToken', "searchParams.get('p')",
  'student.token', 'params.token', "searchParams.get('t')", 'x-api-key', 'SYNC_KEY', 'secret',
  'webhookSecret', 'state',
]

function walk(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else if (e.name === 'route.ts') out.push(p)
  }
  return out
}

const rows: { route: string; auth: string; verbs: string }[] = []
for (const file of walk(API_ROOT)) {
  const rel = path.relative(API_ROOT, file).replace('/route.ts', '').replace('route.ts', '')
  const src = fs.readFileSync(file, 'utf8')
  const hasAuth = AUTH_MARKERS.some(m => src.includes(m))
  const tokenHits = TOKEN_MARKERS.filter(m => src.includes(m))
  const verbs = [...src.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD)/g)].map(m => m[1]).join(',')
  let label: string
  if (hasAuth) label = 'AUTH'
  else if (tokenHits.length) label = 'token:' + tokenHits.join('|')
  else label = 'NONE'
  rows.push({ route: rel, auth: label, verbs })
}

console.log('=== مسیرهای بدون دروازهٔ کامل ===')
for (const r of rows.filter(r => r.auth !== 'AUTH')) {
  console.log(`${r.auth.padEnd(30)} ${r.verbs.padEnd(25)} /api/${r.route}`)
}
console.log(`\nمجموع: ${rows.length} مسیر | محافظت‌شده: ${rows.filter(r => r.auth === 'AUTH').length}`)
