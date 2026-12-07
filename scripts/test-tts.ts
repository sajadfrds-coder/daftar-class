/** TTS — بررسی Response خام */
import ZAI from 'z-ai-web-dev-sdk'

async function main() {
  const zai = await ZAI.create()
  const response = (await zai.audio.tts.create({ input: 'Hola, buenos días.', voice: 'tongtong' })) as unknown as Response
  console.log('status:', response.status)
  console.log('content-type:', response.headers.get('content-type'))
  const buf = Buffer.from(await response.arrayBuffer())
  console.log('bytes:', buf.length)
  console.log('magic:', buf.subarray(0, 12).toString('hex'))
}
main().catch((e) => { console.error('FATAL', e); process.exit(1) })
