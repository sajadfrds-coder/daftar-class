/** دور ۵ — تایید چرخهٔ واقعی push/pull بدون revert */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
const s = await db.student.create({ data: { name: 'چک-دوردو', email: `r5tw${Date.now()}@x.com`, level: 'A1', token: randomBytes(8).toString('hex') } })
console.log('ساخته شد:', s.id.slice(0, 8))
await new Promise((r) => setTimeout(r, 8000))
const ok = await db.student.findUnique({ where: { id: s.id } })
console.log('۸ ثانیه بعد هنوز موجود؟', ok ? 'بله ✅' : 'نه ❌ (echo حذفش کرد)')
await db.student.delete({ where: { id: s.id } }).catch(() => {})
await db.$disconnect()
