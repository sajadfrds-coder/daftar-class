/**
 * دور ۲۰ — دفن مصنوع دور ۱۷ روی ابر (شاگرد چت‌مرده + پیام زمان‌دارش)
 */
import { db } from '@/lib/db'
import { entomb, entombStudentCascade } from '@/lib/tombstones'

const S17 = 'cmxlnjail0000t0flwawx67p0'
const M17 = 'cmxlnjaio0001t0fltmmd2l3r'

await entombStudentCascade(S17)
await entomb('scheduled', [M17])
await db.student.deleteMany({ where: { id: S17 } })
console.log('داور۱۷ + پیامش دفن شد')
await db.$disconnect()
process.exit(0)
