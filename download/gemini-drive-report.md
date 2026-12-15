# گزارش فنی: خطای «Access blocked» در اتصال Google Drive — برنامهٔ دفتر کلاس

> این گزارش برای دادن به یک دستیار هوش مصنوعی (Gemini) نوشته شده تا راه‌حل دقیق را پیشنهاد دهد.
> همهٔ جزئیات فنی واقعی و از روی سرورِ در حال اجرا استخراج شده‌اند.

---

## ۱) معرفی سیستم

- یک اپ مدیریت کلاس زبان خصوصی (Next.js 14 App Router, Node runtime, مستقر روی هاست)
- آدرس عمومی اپ: `https://daftar-kelas-md6f.zai-ai.site`
- کارکرد هدف: اتصال Google Drive (OAuth 2.0) به دو صورت:
  1. **معلم** اکانت Google خودش را وصل کند → بکاپ کامل دیتای اپ در Drive معلم + ساخت فولدر/سند برای تکالیف.
  2. **هر دانش‌آموز** جداگانه Drive خودش را وصل کند (با state token امن) → تحویل تکالیف خودکار در Drive خودش و اشتراک‌گذاری فقط-خواندنی با جیمیل معلم.

## ۲) پیاده‌سازی فعلی OAuth (سمت سرور، بدون کتابخانهٔ googleapis — fetch خالص)

- **Authorization endpoint:** `https://accounts.google.com/o/oauth2/v2/auth`
- **Token endpoint:** `https://oauth2.googleapis.com/token`
- **Scope:** `https://www.googleapis.com/auth/drive.file`
- **response_type:** `code` — **access_type:** `offline` — **prompt:** `consent`
- **login_hint** هم ارسال می‌شود (جیمیل معلم) تا حساب درست از همان اول انتخاب شود.

**Redirect URI ثبت‌شده و ارسالی (هر دو یکسان و عمومی):**
```
https://daftar-kelas-md6f.zai-ai.site/?drive_callback=1
```

**Client ID (OAuth Client از نوع Web application):**
```
241975408158-gl2fmmo59gv47ue3jmis5c6fk40a9dgc.apps.googleusercontent.com
```
(Client Secret هم موجود و صحیح است؛ در این گزارش عمداً درج نشده.)

**نمونهٔ لینک اتصال که اپ می‌سازد:**
```
https://accounts.google.com/o/oauth2/v2/auth?client_id=241975408158-gl2fmmo59gv47ue3jmis5c6fk40a9dgc.apps.googleusercontent.com&redirect_uri=https%3A%2F%2Fdaftar-kelas-md6f.zai-ai.site%2F%3Fdrive_callback%3D1&response_type=code&access_type=offline&prompt=consent&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file&login_hint=<GMAIL>
```

## ۳) خطای دقیق مشاهده‌شده

روی صفحهٔ اجازهٔ گوگل (accounts.google.com)، **قبل از هر ریدایرکتی**، این پیام نمایش داده می‌شود:

> **Access blocked: zai-ai.site has not completed the Google verification process**
> Error 403: access_denied

نکته: «zai-ai.site» اسمی است که در OAuth consent screen برای این پروژهٔ Google Cloud ثبت شده (App name).

## ۴) شواهد از سرور (تأییدشده)

- **هیچ ریدایرکتی به اپ برنگشته**: در لاگ سرور هیچ درخواستی به `/api/drive/exchange` ثبت نشده؛ یعنی گوگل قبل از رسیدن به callback بلاک کرده.
- **refresh_token در دیتابیس وجود ندارد** → اتصال هرگز کامل نشده.
- تولید لینک اتصال (`/api/drive/auth-url`) سالم کار می‌کند و JSON برمی‌گرداند.
- صفحهٔ callback و منطق تعویض کد (code → refresh_token) پیاده و تست‌شده است — فقط هیچ‌وقت کد دریافت نشده تا تعویض شود.

## ۵) فرضیهٔ اصلی (تأییدشده با جست‌وجو)

- برنامه در Google Cloud Console روی OAuth consent screen با publishing status = **Testing** است.
- در حالت Testing، گوگل فقط اکانت‌های داخل فهرست **Test users** را عبور می‌دهد — حتی مالکِ خود پروژه هم اگر در فهرست نباشد بلاک می‌شود.
- پیام دقیق «has not completed the Google verification process» = اپ در Testing است و اکانتِ وارد‌شده در Test users نیست.

## ۶) آنچه از تو می‌خواهم (سؤال‌ها برای Gemini)

1. **دقیق‌ترین مسیر** در Google Cloud Console نسخهٔ ۲۰۲۵ (که OAuth consent screen زیر Google Auth Platform / صفحهٔ Audience است) برای حل دائمی این خطا چیست؟ گام‌به‌گام با نام دقیق دکمه‌ها/منوها.
2. برای یک اپ خصوصی کلاسی (فقط چند اکانت معلم و دانش‌آموز خودمان، بدون کاربر عمومی) کدام بهتر است:
   - (الف) **Publish to production** با هشدار unverified (کاربر با Advanced ← Go to app عبور می‌کند)، یا
   - (ب) ماندن در Testing و افزودن همهٔ جیمیل‌ها به **Test users**؟
   آیا با scope فقط `drive.file` (نه scope حساس) و publish به production، خطر تأیید/تعلیق پروژه از طرف گوگل وجود دارد؟
3. آیا در حالت Testing، refresh token ها واقعاً هر ۷ روز منقضی می‌شوند و کاربر باید دوباره consent بدهد؟ دقیق توضیح بده.
4. آیا علت دیگری هست که دقیقاً همین پیام «Access blocked: … has not completed the Google verification process» را تولید کند (مثلاً API disabled، گوگل ورک‌اسپیس، تنظیم Internal/External، يا localStorage third-party)? لیست کن و بگو چطور هر کدام را رد/تأیید کنیم.
5. اگر بعد از Publish به production، هنگام consent این خطا آمد: «You can't sign in to this app because it violates Google policy» یا هر خطای دیگر، ترتیب اقدام چیست؟
6. اسم نمایش‌داده‌شده در پیام خطا («zai-ai.site») همان فیلد **App information ← App name** در OAuth consent screen است؟ اگر بخواهیم بهتر دیده شود چه تنظیمی لازم است؟

## ۷) اطلاعات تکمیلی محیط

- هاست: پشت reverse proxy با HTTPS معتبر، دامنهٔ `*.zai-ai.site`، آدرسِ callback دقیقاً همان است که در Credentials ثبت شده (با `/?drive_callback=1`).
- مرورگر: Chrome دسکتاپ، اکانت گوگلِ همان جیمیل معلم (`login_hint` هم پاس می‌شود).
- Google Drive API در همان پروژه Enable است (اپ قبلاً با همین client_id وارد مرحلهٔ consent شده و پیام بلاکِ verification دیده).
- هیچ خطای `redirect_uri_mismatch` یا `invalid_client` دریافت نشده — یعنی redirect URI و کلاینت‌آیدی سرِحال شناخته می‌شوند؛ بلاک فقط در مرحلهٔ verification/consent است.

---

**خلاصهٔ یک‌خطی:** OAuth flow سمت سرور کامل و سالم است؛ گوگل در صفحهٔ consent اپِ Testing را بلاک می‌کند («has not completed the Google verification process») چون اکانت در Test users نیست یا اپ publish نشده. راه‌حل دقیق و گام‌به‌گام در کنسول Google Cloud (نسخهٔ فعلی UI) را می‌خواهیم — با توصیهٔ صریح که برای این اپ خصوصیِ کلاس، Testing+Test-users بهتر است یا Publish-to-production.
