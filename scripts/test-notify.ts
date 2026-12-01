import { buildSubmissionNotifyEmail } from '../src/lib/email'

const content = buildSubmissionNotifyEmail(
  {
    studentName: 'سجاد <آزمایشی>',
    taskTitle: 'تکالیف جلسه ششم',
    dueDate: '2026-11-25T00:00:00.000Z',
    submittedAt: new Date('2026-11-20T14:05:00'),
    items: [
      { text: 'تمرین فعل ser در حال تمام', done: true },
      { text: 'شنیداری پادکست فصل ۲', done: false },
    ],
    driveLink: 'https://drive.google.com/file/d/abc123',
    note: 'سلام استاد، <تست>',
    fileName: 'tarea.pdf',
  },
  'استاد سمیرا',
  'https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run'
)

let failed = 0
function check(label: string, ok: boolean) {
  if (!ok) failed++
  console.log(ok ? 'PASS' : 'FAIL', '—', label)
}

const anchors = (content.html.match(/<a\s/g) || []).length

check('موضوع ایمیل اسم شاگرد و تکلیف را دارد', content.subject.includes('سجاد') && content.subject.includes('جلسه ششم'))
check('دقیقاً ۲ لینک: درایو + دکمهٔ دفتر کلاس', anchors === 2)
check('لینک درایو قابل کلیک است', content.html.includes('href="https://drive.google.com/file/d/abc123"'))
check('آیتم انجام‌شده خط‌خورده است', content.html.includes('text-decoration:line-through'))
check('متن کاربر escape شده (امنیت HTML ایمیل)', content.html.includes('سجاد &lt;آزمایشی&gt;') && content.html.includes('&lt;تست&gt;'))
check('تعداد انجام‌شده با ارقام فارسی: ۱ از ۲', content.html.includes('۱ از ۲'))
check('متن ساده شامل [x] و [ ] است', content.text.includes('[x]') && content.text.includes('[ ]'))
check('متن ساده لینک دفتر کلاس https دارد', content.text.includes('https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run'))
check('متن ساده لینک درایو دارد', content.text.includes('https://drive.google.com/file/d/abc123'))
check('زمان تحویل با ساعت فارسی هست', content.html.includes('ساعت') && content.text.includes('ساعت'))

if (failed > 0) {
  console.error(`FAIL: ${failed} مورد شکست خورد`)
  process.exit(1)
}
console.log('PASS: ایمیل اطلاع‌رسانی تحویل تکلیف درست ساخته می‌شود')
