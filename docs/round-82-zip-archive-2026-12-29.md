# دور ۸۲ — بستهٔ تصحیحِ ZIP (بخش ۳/۴+۴/۴): API آرشیو + ستون‌های بایگانی + UI + ۲۱ قفل (۲۰۲۶-۱۲-۲۹)

- **جای در نقشهٔ راه:** ادامهٔ دور ۸۲ پس از ۱/۴+۲/۴ (ZIP writer خالص + DDL آرشیو که روی main نشسته‌اند) — این پوش لایهٔ API و UI و قفل‌های همان بسته را می‌بندد. صفرِ قابلیتِ تازهٔ خارج از نقشه (i18n، پنلِ والد، TLS/HSTS همچنان به تعویق).

## ۱) چه چیزی فرود آمد — ۱۲ فایل، ≈۱۶۷KB

- **schema.prisma:** DriveExchange + `archived`/`archivedAt` + ایندکس `[archived, createdAt]` — دوقلوی DDL در drive-exchange-archive-schema.ts؛ **db.ts عمداً دست‌نخورده ماند** (بایت‌پایداریِ SHA1 76eb20a9).
- **POST /api/drive-exchange/archive (جدید):** teacherOnly + canWrite + safeJson + parseArchiveIds (سقفِ ۵۰ شناسه؛ سقفِ مجموعِ حجم ۳۰۰MB) → buildExchangeArchive → خودِ ZIP در پاسخ + سرصفحه‌های X-Archive-Archived/X-Archive-Skipped؛ maxDuration=120.
- **GET list:** پارامتر `archived=exclude|only` — تب‌های فعال بایگانی‌شده‌ها را حذف می‌کنند، تبِ بایگانی فقط آن‌ها؛ آمار هم‌مرز با فیلتر.
- **drive-exchange.ts:** buildExchangeArchive — بازیابی بایت از کلیدِ ذخیره (drv-… یا hex.ext)، ZIP پوشه‌ای «شاگرد/جهت_تاریخ_نام»، علامت‌گذاریِ archived فقط برای ردیف‌هایی که واقعاً در بسته نشستند (skip = بایگانی نمی‌شود)؛ مالکیت هم‌مرزِ listExchanges.
- **drive-bulk-core.ts:** ARCHIVE_MAX_IDS=50، ARCHIVE_MAX_TOTAL_BYTES=۳۰۰MB، parseArchiveIds (فرمتِ cuid)، zipEntryPath، sourceLabel('web').
- **zip.ts (تمیزکاریِ ۲/۴):** حذف نوشتنِ تکراری LFH، شمارشِ EOCD با count واقعی، پاک‌سازیِ قطعه‌به‌قطعهٔ نامِ مدخل — ساختارِ پوشه‌ای با جداکنندهٔ واقعی زنده می‌ماند.
- **instrumentation.ts:** بوتِ ensureExchangeArchiveSchema — idempotent + fail-soft، قبل از هر مسیر و زمان‌بند.
- **drive-exchange-schema.ts:** پلِ DDL هم ستون‌های آرشیو را می‌رساند (فایلِ خواهر بدونِ import ایستایی — ضدِ حلقه).
- **drive-view.tsx:** انتخابِ چند سند (سقف ۵۰) + دکمهٔ «بستهٔ تصحیح (ZIP)» + دانلود با نامِ فارسی (filename*) + تبِ «بایگانی‌شده» + نشانِ بایگانی روی ردیف‌ها.
- **round82-zip-archive.test.ts (جدید، ۲۱ قفل):** CRC-32 با بردارهای شناخته‌شده، مُهرِ زمانِ DOS، پاک‌سازیِ نام (پیمایش مسیر/کنترل‌کاراکتر)، سازندهٔ ZIP (امضا/CRC/یکتاسازی/پرچمِ UTF-8/EOCD)، ساختارِ پوشه‌ای، پارس/سقفِ شناسه‌ها، برچسبِ منبع.
- **tsconfig.json:** exclude += `download` — شاهدهای محلیِ download/ واردِ tsc نمی‌شوند.

## ۲) گیت‌ها

- tsc ۰ / eslint ۰ / bun test ۴۴۷/۴۴۷ (۱۸٬۶۱۵ expect، ۴۵ فایل، ~۱۵ث؛ TZ=Asia/Tehran) / next build ✓ — روی درختِ همین پوش (eca6a1db).
- نکتهٔ تکرارشونده: بدونِ TZ=Asia/Tehran فقط تستِ round75 (هم‌ارزیِ tehranInstant در مرزِ سال) سرخ می‌شود — setHours/setDate وابستهٔ ساعتِ پروسس است.

## ۳) پروتکلِ پوش و شاهدها

- شاخهٔ r82-zip34 از main؛ هر فایل: push_files → curl raw + cmp + sha1sum با دیسک — هر ۱۲ فایل در نهایت بایت‌به‌بایت برابر شدند.
- **درسِ ترانویسیِ تازه — الگوی `[\\"',]`:** کلاسِ regex با «بک‌اسلش×۲ + آپوستروف + کوت» در سه پوشِ پیاپی خراب فرود آمد: بارِ اول `"` کامل حذف شد (۳۰٬۸۳۵ به‌جای ۳۰٬۸۳۶)، بارِ دوم و سوم ترتیبِ `'`/`"` برعکس شد (cmp دو بایتِ جابه‌جا را نشان داد). ترمیمِ نهایی: بازچینِ «آپوستروف پیش از کوت». جمعِ درس: بعد از هر پوش، cmp حکمِ نهایی است — «به‌نظرِ درست» هیچ ارزشی ندارد؛ JSON-گریزِ این الگو باید همیشه با شمارشِ بایت تأیید شود.

## ۴) وضعیت

- PR: r82-zip34 → main؛ پس از CI سبز، squash-merge. شاهدِ نهایی: `git show origin/main:<path>` ×۱۲ برابرِ دیسک + curl raw main.
