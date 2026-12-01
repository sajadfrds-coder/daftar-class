// تست منطق «آدرس عمومی برنامه» — resolvePublicBaseUrl
import { DEFAULT_PUBLIC_BASE_URL, resolvePublicBaseUrl } from '../src/lib/public-url'

let failed = 0
function check(label: string, got: unknown, expected: unknown) {
  const ok = got === expected
  if (!ok) failed++
  console.log(
    ok ? 'PASS' : 'FAIL',
    '—',
    label,
    ok ? '' : `got=${JSON.stringify(got)} expected=${JSON.stringify(expected)}`
  )
}

// تنظیم نشده → پیش‌فرض دیپلوی (آدرس عمومی)
check('null → آدرس عمومی پیش‌فرض', resolvePublicBaseUrl(null), DEFAULT_PUBLIC_BASE_URL)
check('undefined → آدرس عمومی پیش‌فرض', resolvePublicBaseUrl(undefined), DEFAULT_PUBLIC_BASE_URL)
check('پیش‌فرض خودش عمومی است', DEFAULT_PUBLIC_BASE_URL.startsWith('https://'), true)

// خالی → خودکار (null = همان آدرس جاری)
check("'' → null (خودکار)", resolvePublicBaseUrl(''), null)
check("'   ' → null (خودکار)", resolvePublicBaseUrl('   '), null)

// آدرس عمومی معتبر
check('https عمومی', resolvePublicBaseUrl('https://example.com'), 'https://example.com')
check('اسلش انتهایی و فاصله حذف شود', resolvePublicBaseUrl('  https://example.com/  '), 'https://example.com')
check('http به https ارتقا می‌یابد', resolvePublicBaseUrl('http://example.com'), 'https://example.com')

// آدرس‌های داخلی/خراب → null (لینک ساخته‌شده باز نمی‌شود)
check('دامنهٔ -vpc.fcapp.run (داخلی) → null', resolvePublicBaseUrl('https://x-deploy.cn-hongkong-vpc.fcapp.run'), null)
check('localhost → null', resolvePublicBaseUrl('http://localhost:3000'), null)
check('IP خصوصی → null', resolvePublicBaseUrl('http://192.168.1.5:3000'), null)
check('آدرس خراب → null', resolvePublicBaseUrl('نه-آدرس'), null)

if (failed > 0) {
  console.error(`FAIL: ${failed} مورد`)
  process.exit(1)
}
console.log('PASS: منطق آدرس عمومی درست کار می‌کند')
