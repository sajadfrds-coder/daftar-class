# دور ۵۹ — فاز ۴ (بالغ‌سازی مهندسی) شروع شد: برشِ اولِ شکستن telegram.ts + CI سبز

- **تاریخ:** ۲۰ آذر ۱۴۰۵ (2026-12-20)
- **جای در نقشهٔ راه:** ترتیبِ تأییدشدهٔ کاربر: فاز ۲ ← فاز ۴ ← فاز ۳ ← فاز ۵ ← فاز ۱. فاز ۲ در دورهای ۵۷–۵۸ بسته شد؛ این دور = **اولین دورِ فاز ۴**.
- **هدف فاز ۴ (قرارداد):** معماری قابل‌نگهداشت و تستِ رفتاری به‌جای source-scan؛ telegram.ts ماژولار؛ i18n کامل؛ صفر alert().

---

## ۱) چرا این دور؟ دو مسدودِ روی راه

### الف) CI روی دور ۵۸ قرمز بود — گیتِ Test شکست می‌خورد
اجرا #۵ روی کامیت `dbdfcf0` (دور ۵۸) در گیتِ Test شکست خورد، در حالی که همان ۱۶۷ تست محلی سبز بود.
**علت ریشه‌ای:** فایل `.env` (و `DATABASE_URL` داخلش) gitignored است؛ در رانرِ CI وجود ندارد. تست‌های
رفتاری که به Prisma/SQLite واقعی می‌خورند، بدون آن متغیر نمی‌خوانند.

**اثبات با شبیه‌سازی محلی** (بدون `.env` + دیتابیس تازه + `prisma db push`): ۱۶۷/۱۶۷ سبز و بیلد هم سبز.
**درمان در `ci.yml`:**
- متغیر محیطی job: `DATABASE_URL: file:/tmp/daftar-ci.db`
- گیتِ تازه «Prepare test DB» (پیش از Test): `bunx prisma db push --skip-generate`
- `scripts/add-ci-workflow.sh` (بازتولیدِ workflow) همگام شد — قفلِ heredoc==ci.yml (دور ۵۴) پابرجا ماند.

یادداشت روش‌شناختی: «باگِ یاملِ ain]» که جلسات قبل شکایت می‌شد، خطای نمایشِ واقعی نبود — `od -c`
ثابت کرد بایت‌های فایل همیشه `branches: [main]` بوده‌اند؛ رندرِ ترمینال دنبالهٔ `[m` را می‌بلعد.

### ب) telegram.ts — تک‌فایلِ ۶۸۷۳ خطی، سنگین‌ترین بدهی فاز ۴
نقشهٔ راه: «شکستن telegram.ts به ماژول‌های router/handlers/media + رجیستری اعلامی callback — ۲۴ ساعت».
رجیستری از قبل (دور ۵۷) موجود است. این دور **اولین برش** است: لایهٔ حمل‌ونقل.

## ۲) برشِ اول: `src/lib/telegram-core.ts` (۱۶۷۰ خط)

**چه چیزی جابه‌جا شد** (رفتار ۱:۱ حفظ، بدون هیچ تغییری در منطق):
- تنظیمات/رمزنگاری: `getTelegram`/`saveTelegram`/کلید ENC + مالکِ کد-قفل (`OWNER_TELEGRAM_CHAT_ID`)
- انتقال: `tg()` + رلهٔ ابری + سلامتِ شبکه + `BotInfo` + `setupBotMenu` + `explainTelegramError`
- ارسال: خانوادهٔ `sendCore`/`sendTelegramHtml`/`sendTelegramFile`/`downloadTelegramFile`/`bulk`/`splitTelegramText`
- کیبورد/پنل: `mainKeyboard`/`moreMenuKeyboard`/`teacherMenuButtons`/`backRow`/`menuKeyboardFor`/`deliverPanel`/حافظهٔ «پنل یگانه»
- ابزارها: `answerCallback`/`sendChatAction`/`runWithTyping`/`deleteTelegramMessage`/`maskPhones`/دفترچهٔ آیدی‌ها/ضد-تکرار آپدیت/`isPublicDeploy`
- نوعِ مرکزی `TelegramUpdate`

**سه ارجاعِ متقابل چطور حل شد:**
1. سه‌تاییِ ضد-تکرار (processedIds/markProcessed/invalidate) → رفتند در هسته (خالص‌اند).
2. `isPublicDeploy` → رفت در هسته (یک خط، فقط env).
3. `retryOutbox` (زنجیرهٔ دیتای صف — بیرون از قلمرو هسته) → **وارونگی وابستگی**: هسته
   `netRecoveryHook` دارد؛ `telegram.ts` خودش را تازه اولِ بار وصل می‌کند
   (`setNetRecoveryHook(() => retryOutbox())`). لایه‌ها یک‌طرفه ماندند.

**قیدهای معماری برقرار:**
- یک‌طرفه: `telegram-core.ts` هرگز از `telegram.ts` import نمی‌کند (قفل تست).
- فاساد: `telegram.ts` با `export * from './telegram-core'` همان سطحِ صادراتِ قبلی را می‌دهد —
  هر ۴۱ فراخوان (satelliteها + ۷۴ مسیر API) بدون یک خط تغییر کار می‌کنند.
- ساکن‌های ماژول (کش‌ها/صف ضد-فلود/دفترچه/حافظهٔ پنل) تک‌نمونه در هسته ماندند — همه از همان یک نمونه.

**اندازه‌ها:** telegram.ts ۶۸۷۳ → **۵۲۷۲** خط؛ telegram-core.ts = **۱۶۷۰** خط.
روتر (`processUpdate`) و همهٔ هندلرها و دکمه‌ها دست‌نخورده — قفل‌های source-scanِ دورهای ۵۴/۵۵/۵۷
روی روتر همین‌جا می‌مانند و همان‌طور سبزند (فقط دو قفلِ مالک/ getTelegram در دور ۵۴ به فایلِ تازه اشاره می‌کنند).

## ۳) قفل‌های تازه (۱۳ تست — مجموع ۱۸۰ سبز)

- `round59-ci-db.test.ts` (۳): DATABASE_URL در job؛ گیتِ db push پیش از bun test؛ heredoc==ci.yml.
- `round59-phase4-core.test.ts` (۱۰): **رفتاری** برای لایهٔ هسته —
  `normalizeChatId` (ارقام فارسی/عربی→لاتین)، `isValidTelegramChatId`، `escapeTelegramHtml`،
  `maskPhones`، ضد-تکرارِ `markProcessed` (idempotency + پاک‌سازی)، `isOwnerChat` (گیتِ مالکِ کد-قفل)،
  `isPublicDeploy`؛ + ساختاری: فاسادِ `export *`، یک‌طرفه بودن هسته، صادرات کلیدی سر جایشان.
- `round54-owner.test.ts` به‌روز شد: قفل مالک به فایلِ تازه اشاره می‌کند + فاساد قفل شد.

## ۴) گیت‌ها و استقرار

| گیت | نتیجه |
|---|---|
| tsc --noEmit | سبز |
| lint (max-warnings 0) | سبز |
| bun test | **۱۸۰/۱۸۰** |
| next build (standalone) | سبز |
| استقرار + /api/ping | `ok:true, db:true, queue:0` — زمان‌بندها بالا آمدند |

## ۵) باقیِ بستهٔ فاز ۴ (برش‌های بعدی)

1. برش دوم: هندلرهای دامنه‌ای از telegram.ts بیرون (media/submission/chat-inbox → ماژول‌های خودشان) — به‌عنوان الگوی همین برش.
2. تست رفتاری UI و مسیرهای API حیاتی (testing-library/Playwright) — ۲۱ ساعت.
3. انتقال آمار سنگین گزارش‌ها به سرور/SQL.
4. i18n دوزبانه + حذف ۵ alert() + فارسی‌سازی خطاهای خام.
5. تست رفتاری پنج زمان‌بند؛ بستن مسیر legacy سینک؛ PWA network-first.

هر برش با همین قاعده: تست رگرسیون قبل و بعد، کامیت مستقل، CI سبز.
