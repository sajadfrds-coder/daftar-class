/**
 * Probe: does the SDK accept thinking: {type:'enabled'} for chat.completions?
 * Used by v12 smoke test — prints a short reply.
 */
import ZAI from 'z-ai-web-dev-sdk'

async function main() {
  const zai = await ZAI.create()
  const started = Date.now()
  const r = (await zai.chat.completions.create({
    messages: [
      { role: 'system', content: 'فارسی روان و کوتاه جواب بده.' },
      { role: 'user', content: 'تفاوت ser و estar را در یک جمله بگو.' },
    ],
    temperature: 0.7,
    max_tokens: 300,
    thinking: { type: 'enabled' },
  })) as { choices?: { message?: { content?: string } }[] }
  const out = r.choices?.[0]?.message?.content || '(empty)'
  console.log('THINKING OK in', Date.now() - started, 'ms')
  console.log('reply:', out.slice(0, 200))
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
