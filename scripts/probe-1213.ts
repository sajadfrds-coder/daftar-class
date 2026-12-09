/**
 * پروب خطای ۴۰۰/1213 («未正常接收到prompt参数») — کدام حالت پیام باعث می‌شود؟
 */
import ZAI from 'z-ai-web-dev-sdk'

async function probe(name: string, messages: { role: 'system' | 'user' | 'assistant'; content: string }[]) {
  const zai = await ZAI.create()
  try {
    const completion = (await zai.chat.completions.create({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: 0.1,
      max_tokens: 30,
      thinking: { type: 'disabled' },
    })) as { choices?: { message?: { content?: string } }[] }
    console.log(`  [${name}] ✓ موفق: ${(completion.choices?.[0]?.message?.content || '(خالی)').slice(0, 60)}`)
  } catch (e) {
    console.log(`  [${name}] ✗ خطا: ${e instanceof Error ? e.message.slice(0, 150) : String(e).slice(0, 150)}`)
  }
}

async function main() {
  console.log('پروب حالت‌های مختلف پیام:')
  await probe('نرمال: system+user', [
    { role: 'system', content: 'تو دستیار هستی' },
    { role: 'user', content: 'سلام' },
  ])
  await probe('user خالی', [
    { role: 'system', content: 'تو دستیار هستی' },
    { role: 'user', content: '' },
  ])
  await probe('فقط system', [
    { role: 'system', content: 'تو دستیار هستی' },
  ])
  await probe('آرایهٔ خالی', [])
  await probe('فقط فاصله', [
    { role: 'system', content: 'تو دستیار هستی' },
    { role: 'user', content: '   ' },
  ])
}
main().catch((e) => { console.error(e); process.exit(1) })
