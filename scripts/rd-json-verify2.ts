import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

// همان زنجیرهٔ ترمیم جدید (کپی مستقیم منطق src/lib/ai.ts پس از اصلاح)
function escapeRawControlInStrings(s: string): string {
  let out = ''; let inStr = false; let esc = false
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
function repairUnescapedQuotes(s: string): string {
  let out = ''; let inStr = false; let esc = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (!inStr) { if (ch === '"') inStr = true; out += ch; continue }
    if (esc) { esc = false; out += ch; continue }
    if (ch === '\\') { esc = true; out += ch; continue }
    if (ch === '"') {
      let j = i + 1
      while (j < s.length && /\s/.test(s[j])) j++
      const next = j < s.length ? s[j] : ''
      if (next === ',' || next === '}' || next === ']' || next === ':') { inStr = false; out += ch } else { out += '\\"' }
      continue
    }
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
    const repaired = repairUnescapedQuotes(escapeRawControlInStrings(slice))
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":')
    try { return JSON.parse(repaired) as T } catch { return null }
  }
}

async function main() {
  const jobs = await db.aIJob.findMany({
    where: { status: 'done', output: { not: null } },
    orderBy: { at: 'desc' }, take: 120, select: { kind: true, at: true, output: true },
  })
  let ok = 0, fail = 0, total = 0
  const failed: string[] = []
  for (const j of jobs) {
    // فقط خروجی‌هایی که قرار بوده JSON باشند
    if (!/daily_text|audit|writing|speaking|practice|flashcard|exam|exercise|roleplay|placement|grammar|motivation|waitlist|content|curriculum|board|song|digest|handout|parent|homework|interpret|pronunciation|improve/.test(j.kind)) continue
    total++
    const parsed = extractJson<Record<string, unknown>>(j.output || '')
    if (parsed != null) ok++
    else { fail++; failed.push(`${j.at.toISOString().slice(0, 16)} ${j.kind}`) }
  }
  console.log(`خروجی‌های JSON-محور: ${total} | سالم: ${ok} | خراب: ${fail}`)
  if (failed.length) console.log('خراب‌ها:', failed.join(' | '))
}
main().finally(() => db.$disconnect())
