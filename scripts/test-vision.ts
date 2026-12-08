/** تست بینایی هوشمند — عکس تمرین با دو غلط عمدی اسپانیایی */
import ZAI from 'z-ai-web-dev-sdk'
import fs from 'node:fs'

async function main() {
  const zai = await ZAI.create()
  const b64 = fs.readFileSync('/tmp/hw_test.jpg').toString('base64')
  const completion = (await zai.chat.completions.createVision({
    model: 'glm-4.5v',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'این عکس تمرین نوشتار اسپانیایی یک شاگرد سطح A2 است. متن را دقیق بخوان، غلط‌ها را فهرست کن (غلط → درست → توضیح فارسی)، نمره از ۲۰ بده و نسخهٔ اصلاح‌شده را بنویس. فارسی توضیح بده.' },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      },
    ],
    thinking: { type: 'disabled' },
  })) as { choices?: { message?: { content?: string } }[] }
  const out = completion.choices?.[0]?.message?.content ?? '(خالی)'
  console.log('--- VISION OUTPUT ---')
  console.log(out.slice(0, 900))
}
main().catch((e) => { console.error('FATAL', e); process.exit(1) })
