/**
 * دور ۱۶ — کلید تازهٔ Gemini (پروژهٔ espa-517513 که Vertex در آن روشن شد) را
 * از مسیر خودِ اپ ذخیره می‌کند — saveFallbackKeys — تا کش اپ هم باطل شود و
 * سینک خودکار آن را به ابر ببرد. کلید هرگز لاگ نمی‌شود.
 *
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/round16-key-swap.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { saveFallbackKeys, getFallbackKeys, maskFallbackKeys, isValidGeminiKeyFormat } from '../src/lib/ai-providers'

async function main() {
  const newKey = process.argv[2]?.trim() || ''
  if (!newKey) { console.log('✗ کلید را به‌عنوان آرگومان بده'); process.exit(1) }
  if (!isValidGeminiKeyFormat(newKey)) {
    console.log(`✗ فرمت کلید ناشناس («${newKey.slice(0, 4)}…») — انتظار AIza… یا AQ.…`)
    process.exit(1)
  }
  const old = await getFallbackKeys()
  console.log(`کلید قبلی: ${old.gemini ? `•••${old.gemini.slice(-4)} (${old.gemini.length} نویسه)` : '—'}`)
  const saved = await saveFallbackKeys({ gemini: newKey })
  const m = maskFallbackKeys(saved)
  console.log(`کلید نو ذخیره شد: ${m.gemini} — فرمت: ${newKey.startsWith('AQ.') ? 'تازه AQ.Ab' : 'قدیمی AIza'}`)
  process.exit(0)
}
void main()
