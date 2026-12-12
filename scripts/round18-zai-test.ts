process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'
import { aiComplete } from '../src/lib/ai'
async function main() {
  const t0 = Date.now()
  try {
    const text = await aiComplete([{ role: 'user', content: 'سلام — فقط یک کلمه جواب بده' }], { maxTokens: 20 })
    console.log(`ZAI-E2E: OK ${Date.now() - t0}ms «${text.slice(0, 50)}»`)
  } catch (e) {
    console.log('ZAI-FAIL:', e instanceof Error ? e.message : String(e))
  }
}
main()
