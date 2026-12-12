process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { fallbackChat } from '../src/lib/ai-providers'
async function main() {
  try {
    const r = await fallbackChat([{ role: 'user', content: 'سلام — فقط یک کلمه جواب بده' }], { maxTokens: 12, timeoutMs: 45_000 })
    console.log(`OK provider=${r.provider} ${r.durationMs}ms «${r.text.slice(0, 40)}»`)
  } catch (e) {
    console.log('FULL-ERROR:', e instanceof Error ? e.message : String(e))
  }
}
main()
