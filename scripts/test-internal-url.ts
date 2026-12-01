import { isInternalUrl } from '../src/lib/url'

let failed = 0
function check(label: string, ok: boolean) {
  if (!ok) failed++
  console.log(ok ? 'PASS' : 'FAIL', '—', label)
}

// آدرس‌های داخلی — روی گوشی شاگرد باز نمی‌شوند
check('دامنهٔ VPC دیپلوی (fcapp.run با -vpc):', isInternalUrl('https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run'))
check('localhost:', isInternalUrl('http://localhost:3000'))
check('IP خصوصی 192.168:', isInternalUrl('http://192.168.1.5:3000'))
check('IP داخلی 10.x:', isInternalUrl('http://10.0.0.8'))
check('IP داخلی CGNAT 100.118:', isInternalUrl('http://100.118.36.1'))
check('دامنهٔ aliyuncs داخلی:', isInternalUrl('https://cn-hongkong-fc-hk-mongkok-internal.fc.aliyuncs.com'))
check('آدرس خراب:', isInternalUrl('نه-آدرس-است'))

// آدرس‌های عمومی — باید قبول شوند
check('دامنهٔ پیش‌نمایش space-z.ai:', !isInternalUrl('https://preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai'))
check('دامنهٔ عمومی fcapp (بدون -vpc):', !isInternalUrl('https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong.fcapp.run'))
check('example.com:', !isInternalUrl('https://example.com'))
check('google.com:', !isInternalUrl('https://google.com'))

if (failed > 0) {
  console.error(`FAIL: ${failed} مورد`)
  process.exit(1)
}
console.log('PASS: تشخیص آدرس داخلی/عمومی درست کار می‌کند')
