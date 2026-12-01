import { buildEmailContent, getOrigin } from '../src/lib/email'

// --- getOrigin: باید http را به https ارتقا دهد (به‌جز localhost) ---
function fakeReq(headers: Record<string, string>): Request {
  return new Request('http://x/', { headers })
}

const cases: { headers: Record<string, string>; expected: string }[] = [
  { headers: { host: 'rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run' }, expected: 'https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run' },
  { headers: { host: 'rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run', 'x-forwarded-proto': 'http' }, expected: 'https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run' },
  { headers: { host: 'localhost:3000' }, expected: 'http://localhost:3000' },
  { headers: { host: 'example.com', 'x-forwarded-proto': 'https' }, expected: 'https://example.com' },
]

let failed = 0
for (const c of cases) {
  const got = getOrigin(fakeReq(c.headers))
  const ok = got === c.expected
  if (!ok) failed++
  console.log(ok ? 'PASS' : 'FAIL', JSON.stringify(c.headers), '=>', got)
}

// --- قالب ایمیل: فقط یک لینک، بدون لینک آیتم ---
const content = buildEmailContent(
  { studentName: 'سجاد', taskTitle: 'تست', dueDate: null, items: [{ id: 'i1', text: 'مورد ۱' }] },
  'استاد سمیرا',
  'https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run',
  'tok'
)
const anchors = (content.html.match(/<a\s/g) || []).length
console.log(anchors === 1 ? 'PASS' : 'FAIL', 'تعداد لینک ایمیل:', anchors)
console.log(content.text.includes('https://rcfapmgd') ? 'PASS' : 'FAIL', 'متن ساده https دارد')

process.exit(failed === 0 && anchors === 1 ? 0 : 1)
