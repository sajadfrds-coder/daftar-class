/**
 * پروب R&D — کدام response_format برای TTS کار می‌کند؟
 * خطای فعلی: 400/1214 «不支持当前response_format值»
 */
import ZAI from 'z-ai-web-dev-sdk'

async function probe(name: string, body: Record<string, unknown>) {
  const zai = await ZAI.create()
  try {
    const response = (await zai.audio.tts.create(body)) as unknown as Response
    if (!response.ok) {
      const txt = await response.text()
      console.log(`  [${name}] ✗ HTTP ${response.status}: ${txt.slice(0, 120)}`)
      return
    }
    const buf = Buffer.from(await response.arrayBuffer())
    const ct = response.headers.get('content-type') || '?'
    console.log(`  [${name}] ✓ موفق | bytes:${buf.length} | content-type:${ct} | شروع:${buf.subarray(0, 8).toString('hex')}`)
  } catch (e) {
    console.log(`  [${name}] ✗ خطا: ${e instanceof Error ? e.message.slice(0, 150) : String(e).slice(0, 150)}`)
  }
}

async function main() {
  console.log('پروب TTS با مقادیر مختلف response_format:')
  await probe('بدون response_format', { input: 'Hola, buenos días.', voice: 'tongtong' })
  await probe('wav', { input: 'Hola.', voice: 'tongtong', response_format: 'wav' })
  await probe('mp3', { input: 'Hola.', voice: 'tongtong', response_format: 'mp3' })
  await probe('pcm', { input: 'Hola.', voice: 'tongtong', response_format: 'pcm' })
}
main().catch((e) => { console.error(e); process.exit(1) })
