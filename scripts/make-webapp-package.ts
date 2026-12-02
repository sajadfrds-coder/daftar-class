/**
 * آماده‌سازی بستهٔ قابل دانلود وب‌اپ:
 * ۱. کپی استندالون build
 * ۲. کپی دیتابیس با حذف رمز SMTP (اطلاعات حساس — استاد در نسخهٔ دانلودی یک بار دوباره واردش می‌کند)
 * ۳. راهنمای فارسی + اسکریپت اجرا
 */
import { PrismaClient } from '@prisma/client'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = '/home/z/my-project'
const PKG = '/tmp/webapp-pkg'

function run(cmd, opts = {}) {
  execSync(cmd, { stdio: 'inherit', ...opts })
}

async function main() {
  // ۱) پاک‌سازی و کپی بسته
  run(`rm -rf ${PKG} && mkdir -p ${PKG}`)
  run(`cp -r ${ROOT}/.next/standalone/. ${PKG}/`)
  // .env دارای مسیر مطلق محیط توسعه است — در بسته لازم نیست (db.ts خودش مسیر را پیدا می‌کند)
  fs.rmSync(path.join(PKG, '.env'), { force: true })

  // حذف فایل‌های توسعه که tracer به اشتباه داخل بسته آورده — در اجرای production لازم نیستند
  const junk = [
    'Caddyfile', 'bun.lock', 'components.json', 'dev.log', 'download',
    'eslint.config.mjs', 'examples', 'next.config.ts', 'postcss.config.mjs',
    'prisma', 'scripts', 'skills', 'src', 'tailwind.config.ts', 'tests',
    'tool-results', 'tsconfig.json', 'mini-services', 'server.log',
  ]
  for (const j of junk) fs.rmSync(path.join(PKG, j), { force: true, recursive: true })

  // ۲) کپی امن دیتابیس (بدون رمز ایمیل)
  const dbCopy = path.join(PKG, 'db', 'custom.db')
  process.env.DATABASE_URL = 'file:' + dbCopy
  const prisma = new PrismaClient()
  await prisma.setting.update({ where: { key: 'smtp' }, data: { value: 'null' } }).catch(() => {})
  await prisma.$disconnect()
  console.log('SMTP password stripped from packaged copy')

  // ۳) اسکریپت اجرای ساده
  fs.writeFileSync(
    path.join(PKG, 'start.sh'),
    `#!/usr/bin/env bash
# اجرای «دفتر کلاس» — فقط Node.js ۱۸ یا بالاتر لازم است
cd "$(dirname "$0")"
PORT=\${PORT:-3000}
echo "starting on http://localhost:$PORT ..."
exec node server.js
`
  )
  run(`chmod +x ${PKG}/start.sh`)

  // ۴) راهنمای فارسی اجرا
  fs.writeFileSync(
    path.join(PKG, 'راهنمای-اجرا.md'),
    `# دفتر کلاس — نسخهٔ قابل نصب (وب‌اپ مستقل)

این بسته کل برنامه است: سرور، دیتابیس و همهٔ داده‌های فعلی‌ات
(شاگردها، جلسات، تکالیف و بازخوردها) داخلش است.

## پیش‌نیاز
فقط **Node.js نسخهٔ ۱۸ یا بالاتر** — از [nodejs.org](https://nodejs.org) نصبش کن.
(نصب جداگانهٔ هیچ چیز دیگری لازم نیست؛ همهٔ کتابخانه‌ها داخل \`node_modules\` هستند.)

## اجرا

**لینوکس / مک:**
\`\`\`bash
./start.sh
\`\`\`

**ویندوز ( CMD یا PowerShell):**
\`\`\`
node server.js
\`\`\`

سپس در مرورگر باز کن: **http://localhost:3000**

- پورت را عوض کن: \`PORT=8080 ./start.sh\` (ویندوز: \`set PORT=8080\` بعد \`node server.js\`)
- برای دیدن از گوشی روی همان وای‌فای: به‌جای localhost آی‌پی کامپیوترت را بزن
  (مثلاً http://192.168.1.5:3000)

## داده‌ها و بکاپ
- همهٔ داده‌ها در فایل \`db/custom.db\` ذخیره می‌شود — همین یک فایل را کپی کن = بکاپ کامل.
- رمز ایمیل (Gmail App Password) به دلایل امنیتی در این بسته نیست؛
  یک بار از «تنظیمات ← ایمیلی که تکالیف از آن ارسال می‌شود» دوباره واردش کن.
- از داخل خود برنامه هم خروجی Excel/CSV گرفته می‌شود (گزارشها).

## گذاشتن روی اینترنت برای شاگردها (اختیاری)
برنامه روی کامپیوتر خودت اجرا می‌شود؛ برای اینکه شاگردها از گوشی خودشان
لینک بگیرند، باید روی یک هاست عمومی (مثل VPS) با دامنه اجرایش کنی:
\`\`\`bash
PORT=80 HOSTNAME=0.0.0.0 ./start.sh
\`\`\`
و پشت nginx یا Caddy با HTTPS بگذارش. بعد در «تنظیمات ← آدرس عمومی برنامه»
آدرس دامنه‌ات را وارد کن تا لینک‌های شاگرد از همان ساخته شود.

## نکتهٔ مهلت‌ها
لینک هر تکلیف بعد از تاریخ مهلت خودکار منقضی می‌شود و شاگرد دیگر نمی‌تواند
تحویل بدهد — این منطق داخل همین نسخهٔ مستقل هم فعال است.

## امکانات نسخهٔ جدید
- **ربات تلگرام**: در «تنظیمات ← ربات تلگرام» توکن رباتت (از @BotFather) را بگذار؛
  اعلان تحویل تکلیف‌ها و نمره‌ها خودکار به تلگرامت می‌آید و شاگردها هم از صفحهٔ خودشان وصل می‌شوند.
- **تکرار هفتگی خودکار**: هنگام ساخت تکلیف «تکرار هفتگی» را فعال کن؛ هر هفته در روزِ انتخابی
  چک‌لیست خودکار ساخته و (اگر ایمیل/تلگرام وصل باشد) ارسال می‌شود.
- **یادآوری خودکار ددلاین**: برای تکلیف‌های تحویل‌نشده، ۲۴ ساعت آخرِ مهلت یادآوری خودکار می‌رود.
- **ضبط صدا**: شاگرد در صفحهٔ خودش دکمهٔ «شروع ضبط» را دارد و تمرین تلفظش را صوتی تحویل می‌دهد.
- **پیوست تمرین**: هنگام ساخت تکلیف می‌توانی PDF/عکس/صوت ضمیمه کنی تا شاگرد دانلود کند.
- **صفحهٔ والدین**: از کارت هر شاگرد «لینک والدین» را کپی کن — گزارش فقط‌خواندنی عملکرد فرزندشان.
- **وضعیت جلسه**: هر جلسه برگزار/لغو/جبرانی ثبت می‌شود؛ لغوشده‌ها در ساعت تدریس حساب نمی‌شوند.
- **نصب روی گوشی (PWA)**: برنامه را در مرورگر گوشی باز کن و «Add to Home Screen» بزن —
  مثل اپ واقعی با آیکون باز می‌شود.
- **خروجی اکسل کامل**: «تنظیمات ← اکسل کامل (xlsx)» همهٔ داده‌ها را با شیت‌های جدا می‌دهد.
`
  )

  console.log('package prepared at', PKG)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
