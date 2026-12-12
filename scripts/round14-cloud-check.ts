/**
 * دور ۱۴ — تأیید زندهٔ دوسویی روی ابر:
 *  ۱) شاگرد خانوادهٔ تستی در سندباکس ساخته می‌شود (بدون notify — source مستقیم)
 *  ۲) beacon تا ۲۰ ثانیه او را به ابر می‌برد
 *  ۳) ابر: ?f=<مُهرخورده> → ۲۰۰ (سینک + کدِ تازه)؛ ?f=<خام> → ۴۰۴ (گارد زندهٔ دور ۱۴)
 *  ۴) سندباکس: ?f=<خام> → ۴۰۴ (کنترل هم‌ارزی)
 *  ۵) پاک‌سازی با سنگ‌مزار — هر دو سو
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { familyPublicId } from '@/lib/family'
import { entombStudentCascade } from '@/lib/tombstones'

const CLOUD = 'https://daftar-kelas-md6f.zai-ai.site'
const LOCAL = 'http://localhost:3000'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const fk = 'r14cloudfam-' + randomBytes(3).toString('hex')
const pub = await familyPublicId(fk)

let s
try {
  s = await db.student.create({
    data: {
      name: 'داور۱۴ ابر', email: `r14cloud${Date.now()}@x.com`, level: 'B1',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
      familyKey: fk,
    },
  })
  console.log('شاگرد خانواده ساخته شد؛ چشم‌به‌راه سینک ابر…')

  // ——— ۲) صبر برای push ———
  let cloudStamped = -1
  for (let i = 0; i < 8; i++) {
    await sleep(2500)
    const r = await fetch(`${CLOUD}/api/parent-view?f=${encodeURIComponent(pub)}`)
    cloudStamped = r.status
    if (r.status === 200) break
  }
  const cloudPlain = await fetch(`${CLOUD}/api/parent-view?f=${encodeURIComponent(fk)}`).then((r) => r.status)
  const localPlain = await fetch(`${LOCAL}/api/parent-view?f=${encodeURIComponent(fk)}`).then((r) => r.status)

  const P = (ok: boolean, name: string, detail = '') =>
    console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`)
  P(cloudStamped === 200, 'ابر: شناسهٔ مُهرخورده → ۲۰۰ (سینک + کد تازه)', `status=${cloudStamped}`)
  P(cloudPlain === 404, 'ابر: کلید خام → ۴۰۴ (گارد دور ۱۴ زنده — پیش از این دور ۲۰۰/نشت بود)', `status=${cloudPlain}`)
  P(localPlain === 404, 'سندباکس: کلید خام → ۴۰۴', `status=${localPlain}`)

  if (cloudStamped !== 200 || cloudPlain !== 404 || localPlain !== 404) {
    console.log('!! تأیید ابر کامل نشد')
  }
} finally {
  if (s) {
    await entombStudentCascade(s.id).catch(() => {})
    await db.student.deleteMany({ where: { id: s.id } }).catch(() => {})
    console.log('🧹 پاک‌سازی با سنگ‌مزار — beacon حذف را به ابر هم می‌برد')
  }
}
process.exit(0)
