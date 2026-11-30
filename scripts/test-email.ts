import { buildEmailContent } from '../src/lib/email'

const content = buildEmailContent(
  {
    studentName: 'سارا',
    taskTitle: 'تکالیف جلسه ششم',
    dueDate: '2026-11-25T00:00:00.000Z',
    items: [
      { id: 'i1', text: 'تمرین فعل ser در حال تمام' },
      { id: 'i2', text: 'شنیداری پادکست فصل ۲' },
    ],
  },
  'استاد سمیرا',
  'https://preview-example.space-z.ai',
  'token123'
)

const anchorCount = (content.html.match(/<a\s/g) || []).length
console.log('--- بررسی قالب ایمیل جدید ---')
console.log('تعداد لینک‌ها در HTML (باید فقط ۱ باشد — دکمه ورود):', anchorCount)
console.log('آیتم‌ها لینک نیستند؟', !content.html.includes('item=i1') && !content.html.includes('item=i2'))
console.log('چک‌باکس تصویری هست؟', content.html.includes('border-radius:4px'))
console.log('متن ساده شامل [ ] هست؟', content.text.includes('[ ]'))
console.log('لینک شاگرد در متن ساده:', content.text.includes('https://preview-example.space-z.ai/?s=token123'))

if (anchorCount !== 1) {
  console.error('FAIL: باید فقط یک لینک (دکمه) در ایمیل باشد')
  process.exit(1)
}
if (content.html.includes('item=')) {
  console.error('FAIL: هنوز لینک per-item وجود دارد')
  process.exit(1)
}
console.log('PASS: ایمیل چک‌لیست ساده است — فقط یک دکمه ورود به صفحه شاگرد')
