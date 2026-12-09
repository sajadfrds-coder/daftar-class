// راستی‌آزمایی آفلاین extractJson جدید روی خروجی‌های خراب واقعی (بدون فراخوانی API)
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

// همان منطق جدید extractJson (کپی مستقیم از src/lib/ai.ts پس از اصلاح)
function escapeRawControlInStrings(s: string): string {
  let out = ''
  let inStr = false
  let esc = false
  for (const ch of s) {
    if (!inStr) { if (ch === '"') inStr = true; out += ch; continue }
    if (esc) { esc = false; out += ch; continue }
    if (ch === '\\') { esc = true; out += ch; continue }
    if (ch === '"') { inStr = false; out += ch; continue }
    if (ch === '\n') { out += '\\n'; continue }
    if (ch === '\r') { out += '\\r'; continue }
    if (ch === '\t') { out += '\\t'; continue }
    out += ch
  }
  return out
}
function extractJson<T>(raw: string): T | null {
  if (!raw) return null
  const cleaned = raw.replace(/```json|```/g, '').trim()
  const candidates = [cleaned.indexOf('['), cleaned.indexOf('{')].filter((i) => i >= 0)
  if (candidates.length === 0) return null
  const start = Math.min(...candidates)
  const end = Math.max(cleaned.lastIndexOf(']'), cleaned.lastIndexOf('}'))
  if (end <= start) return null
  const slice = cleaned.slice(start, end + 1)
  try { return JSON.parse(slice) as T } catch {
    const repaired = escapeRawControlInStrings(slice)
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":')
    try { return JSON.parse(repaired) as T } catch { return null }
  }
}

async function main() {
  // همهٔ خروجی‌های ذخیره‌شدهٔ daily_text* — قبل و بعد
  const jobs = await db.aIJob.findMany({
    where: { kind: { startsWith: 'daily_text' }, status: 'done' },
    orderBy: { at: 'desc' }, take: 20, select: { kind: true, at: true, output: true },
  })
  let fail = 0, ok = 0
  for (const j of jobs) {
    const parsed = extractJson<Record<string, unknown>>(j.output || '')
    const good = parsed != null
    good ? ok++ : fail++
    console.log(`${j.at.toISOString().slice(0, 16)} | ${j.kind.padEnd(18)} | ${good ? '✓ parse شد' : '✗ هنوز خراب'}`)
  }
  console.log(`\nنتیجه: ${ok} سالم / ${fail} خراب از ${jobs.length}`)
}
main().finally(() => db.$disconnect())
