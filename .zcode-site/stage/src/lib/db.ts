import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

/**
 * مسیر دیتابیس را در لحظهٔ اجرا پیدا می‌کند تا برنامه در هر محیطی بالا بیاید:
 *
 * ۱. اگر DATABASE_URL ست شده باشد و فایلش واقعاً وجود داشته باشد → همان.
 * ۲. اگر فایلِ env وجود نداشته باشد (مثلاً آدرس مطلقِ محیط توسعهٔ قبلی)،
 *    دنبال `db/custom.db` در پوشهٔ جاری و یک پوشه بالاتر می‌گردیم
 *    (نسخهٔ استندالون برنامه با دیتابیس کنارش بسته‌بندی می‌شود).
 * ۳. اگر هیچ‌جا نبود، پوشهٔ db کنار برنامه ساخته می‌شود و دیتابیس آنجا ساخته خواهد شد.
 *
 * دلیل: آدرس مطلق مثل `file:/home/z/.../custom.db` فقط داخل محیط توسعه معتبر است؛
 * در نسخهٔ منتشرشده (publish) چنین مسیری وجود ندارد و بدون این منطق،
 * هر درخواست دیتابیس با خطا شکست می‌خورد.
 */
function resolveDatabaseUrl(): string {
  const envUrl = process.env.DATABASE_URL
  if (envUrl) {
    const file = envUrl.replace(/^file:/, '')
    if (fs.existsSync(file)) return envUrl
  }

  const candidates = [
    path.join(process.cwd(), 'db', 'custom.db'),
    path.join(process.cwd(), '..', 'db', 'custom.db'),
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return 'file:' + c
  }

  const fallback = path.join(process.cwd(), 'db', 'custom.db')
  try {
    fs.mkdirSync(path.dirname(fallback), { recursive: true })
  } catch {
    /* دیتابیس ممکن است پیش‌تر توسط پرایما ساخته شود */
  }
  return 'file:' + fallback
}

process.env.DATABASE_URL = resolveDatabaseUrl()

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // لاگ کوئری فقط در توسعه؛ در نسخهٔ منتشرشده فقط خطاها
    log: process.env.NODE_ENV === 'production' ? ['error'] : ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
