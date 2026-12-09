/**
 * پروب R&D — چرا extractJson روی خروجی daily_text شکست می‌خورد؟
 * خروجی خام آخرین job موفق را از DB می‌گیرد و مرحله‌به‌مرحله parse می‌کند.
 */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

function extractJsonStep(raw: string): { stage: string; ok: boolean; err?: string } {
  let cleaned = raw.replace(/```json|```/g, '').trim()
  const candidates = [cleaned.indexOf('['), cleaned.indexOf('{')].filter((i) => i >= 0)
  if (candidates.length === 0) return { stage: 'no-bracket', ok: false }
  const start = Math.min(...candidates)
  const end = Math.max(cleaned.lastIndexOf(']'), cleaned.lastIndexOf('}'))
  if (end <= start) return { stage: 'no-end', ok: false }
  const slice = cleaned.slice(start, end + 1)
  try {
    JSON.parse(slice)
    return { stage: 'direct', ok: true }
  } catch (e1) {
    const err1 = e1 instanceof Error ? e1.message : String(e1)
    const repaired = slice
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":')
    try {
      JSON.parse(repaired)
      return { stage: 'repaired', ok: true, err: err1 }
    } catch (e2) {
      const err2 = e2 instanceof Error ? e2.message : String(e2)
      // آیا مشکل newline خام داخل رشته است؟
      const inString = slice
        .replace(/"(?:[^"\\]|\\.)*"/g, '""') // رشته‌های سالم را خالی کن
        .replace(/[\r\n]+/g, '␤') // newlineهای باقی‌مانده = داخل رشتهٔ سالم‌نشده
      const rawNewlines = /␤/.test(inString)
      return { stage: 'failed', ok: false, err: `${err1} | بعد از ترمیم: ${err2} | newline-داخل-رشته: ${rawNewlines}` }
    }
  }
}

async function main() {
  const jobs = await db.aIJob.findMany({
    where: { kind: { startsWith: 'daily_text' }, status: 'done', output: { not: null } },
    orderBy: { at: 'desc' },
    take: 12,
    select: { kind: true, at: true, output: true },
  })
  for (const j of jobs) {
    const raw = j.output || ''
    const r = extractJsonStep(raw)
    console.log(`${j.at.toISOString().slice(0, 16)} | ${j.kind} | len:${raw.length} | ${r.ok ? 'OK' : 'FAIL'} | مرحله: ${r.stage}${r.err ? ` | خطا: ${r.err.slice(0, 160)}` : ''}`)
    // نمونهٔ نقض را ذخیره کن
    if (!r.ok && r.stage === 'failed') {
      // پیدا کردن اولین جای مشکل
      const m = raw.match(/.\{"/) 
      console.log(`   ابتدای خروجی: ${JSON.stringify(raw.slice(0, 120))}`)
      console.log(`   پایان خروجی: ${JSON.stringify(raw.slice(-120))}`)
    }
  }
}
main().finally(() => db.$disconnect())
