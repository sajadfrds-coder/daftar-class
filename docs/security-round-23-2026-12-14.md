# دور ۲۳ — اعمال ممیزی سوم (گزارش ایستای ۱۶ دسامبر ۲۰۲۶)

این سند وضعیت اعمال گزارش ممیزی «daftar-class-current-audit.md» (ممیزی سوم، شاخهٔ main) را ثبت می‌کند.
کامیت مرتبط: `83765c5` — بیلد و تایپ‌چک پاس، سرور با bun ری‌استارت و تست‌های دودی شد.

## اعمال‌شده (کد + بیلد + تست زنده)

**P0-1 — افشای کامل Backup:**
- ✅ `GET/POST /api/backup` فقط برای **مالک** (owner) با `teacherContext` + `canManageOrg` — قبلاً هر استاد واردشده (حتی فقط‌خواندن) کل بکاپ را می‌گرفت.
- ✅ خروجی بکاپ بدون راز: رکورد شاگرد با **allowlist فیلد** صریح — `token`/`parentToken` حذف شد (تأیید زنده: ۱۱ شاگرد، هیچ توکنی در خروجی نیست).
- ✅ تنظیمات حساس از خروجی حذف شدند: `telegram`, `telegramSeenChats`, `smtp`, `drive`, `dk_session_secret`, `dk_setup_code`, `botPinHash`, `vapidKeys`, `aiFallbackKeys` + الگوی احتیاطی (کلیدِ راز‌مانند هرگز صادر نمی‌شود).
- ✅ هر دو عمل در `AuditLog` ثبت می‌شوند (`backup-export` / `backup-import`).
- ✅ بکاپ خودکار شبانه (`autobackup.ts`) از همان builder استفاده می‌کند → فایل‌های `db/backups/auto-*.json` هم دیگر راز ندارند.

**P0-2 — Import بکاپ:**
- ✅ Owner-only؛ اعتبارسنجی ساختار (`app === 'daftar-kelass'`، آرایه‌ها، سقف ۵۰٬۰۰۰ رکورد/مدل)؛ سقف حجم ۲۰MB (413).
- ✅ **allowlist/سیاه‌فهرست کلیدهای حساس در Import** — کلیدهای نشست/راه‌اندازی/تلگرام/SMTP/درایو/AI هرگز از فایل وارد نمی‌شوند (شمارش‌شده در پاسخ `settingsSkipped`).
- ✅ کل بازیابی داخل **یک `$transaction`** (timeout 120s) — یا همه یا هیچ.
- ✅ شاگردهای بازیابی‌شده **توکن تازه ۲۵۶-بیتی** می‌گیرند (چرخش اجباری — توکن قبلی در دست هر کسی که فایل را دیده ممکن است).

**P0-3 — IDOR ویرایش/حذف شاگرد:**
- ✅ `PATCH/DELETE /api/students/[id]` با `teacherContext` + scope: استاد معمولی فقط `teacherId === ctx.id`؛ مالک همه؛ ۴۰۴ برای رکورد خارج از scope؛ نقش فقط‌خواندن ۴۰۳.

**P0-4 — ناسازگاری Tombstone/حذف:**
- ✅ حذف شاگرد + ثبت همهٔ سنگ‌مزارها در **یک تراکنش اتمیک** (`entombStudentCascadeTx` — خطای tombstone کل عملیات را fail می‌کند، دیگر بی‌صدا نمی‌شود).
- ✅ **گارد سوابق مالی**: اگر Payment/Package وجود دارد، حذف با ۴۰۹ و پیام روشن رد می‌شود (سیاست Retention جداگانه — دیگر واگرایی دو DB ممکن نیست).

**P1-5 — توکن شاگرد بی‌مالک:**
- ✅ `/api/student-tokens` + تلگرام (`testStudent`/`sendToStudent`/`shareResource`): رکورد `teacherId=null` فقط برای مالک — قبلاً شرط `s.teacherId && ...` رکورد orphan را رد می‌کرد.

**P1-6 — اطلاعات سراسری تلگرام:**
- ✅ `GET /api/telegram` برای غیر مالک DTO حداقلی (فقط وضعیت اتصال) — بدون شناسه چت استاد/چنل/لاگ، بدون وضعیت وب‌هوک، بدون seenChats.
- ✅ `snippet` متن پیام کاربران از همهٔ پاسخ‌ها حذف شد (حریم خصوصی).
- ✅ `sendDirect` فقط مالک + ثبت AuditLog؛ `broadcast` هم AuditLog گرفت.

**P1-7 — Sync بدون حفاظت:**
- ✅ push امضادار: `x-sync-signature` = HMAC-SHA256(`timestamp.nonce.body`) + پنجرهٔ ۱۰ دقیقه + nonce یک‌بارمصرف (cache ۱۵ دقیقه) + مقایسهٔ constant-time + **سقف حجم بدنه** (۲۵MB، env `DK_SYNC_MAX_BYTES`).
- ✅ کلید اختصاصی سینک: env `DK_SYNC_SECRET` یا مشتق domain-separated از `dk_session_secret` — دیگر از `webhookSecret` (رازِ لو رفته در بکاپ‌ها) مشتق نمی‌شود.
- ✅ مسیر قدیمی `x-sync-secret` فقط گذار (constant-time + هشدار لاگ) — با env `DK_SYNC_ALLOW_LEGACY=0` بسته می‌شود.
- ✅ تست زنده: امضای معتبر → ۲۰۰؛ همان nonce دوباره → ۴۰۱ `replayed`؛ راز غلط → ۴۰۱.

**P1-8 — ACK موفق روی payload ناقص:**
- ✅ `applySyncPayload` رکوردهای شکست‌خورده را جمع می‌کند (`SyncFailure[]` — حذف سنگ‌مزاری و تنظیمات هم)؛ `ingestSyncPush` در صورت شکست، `ok:false` + `failed[]` + `syncLastError` برمی‌گرداند — ACK دروغgin دیگر وجود ندارد.

**P1-10 — Setup:**
- ✅ کد راه‌اندازی **در لاگ چاپ نمی‌شود** — در فایل `db/setup-code.txt` (cwd اجرا = `.next/standalone/db/`) با مجوز 600 نوشته و با مصرف حذف می‌شود.

**اقدام عملیاتی این دور (فراتر از کد):**
- 🔴 چرخش `dk_session_secret` در **هر دو** DB (زندهٔ استندالون + بذر) اجرا شد — راز قدیمی در بکاپ‌های tracked لو رفته بود. همهٔ کوکی‌های استاد باطل شدند؛ ورود با «راه‌اندازی اولیه» (کد از `setup-code.txt`) و تعیین رمز.
- 🔴 فایل‌های راز‌دار از tracking git خارج شدند: ۱۲ بکاپ خودکار JSON + ۳ اسنپ‌شات DB + `app.db` + WAL/SHM + کپی‌های corrupt + آپلود — و الگوهای gitignore اضافه شد. `db/custom.db` (بذر استقرار) می‌ماند ولی با راز چرخش‌یافته commit شد.

## باقی‌مانده (خارج از این دور)
- P1-9: سینک افزایشی (outbox/cursor) به‌جای فول‌اسنپ‌شات + صفحه‌بندی داده‌ها.
- P1-11/12/13: سخت‌سازی بازیابی DB خراب (بدون snapshot → read-only، نه DB تازه)، اتصال repair به readiness، مسیر Volume صریح در Production.
- P2-14: تفکیک seed DB از runtime DB (الان هر `bun run build` دیتابیس زندهٔ استندالون را با بذر ریشه بازنویسی می‌کند — داده با سینک از ابر ترمیم می‌شود ولی باید تمیز شود).
- P2-16: معماری چندسازمانی (Organization ↔ Teacher FK و ownership کامل).
- چرخش‌های عملیاتی باقی‌مانده: توکن ربات (BotFather)، `webhookSecret` (هر دو نمونه هم‌زمان)، رمز SMTP، `vapidKeys`، کلیدهای AI — تاریخچهٔ git آنها را نگه داشته؛ بعد از push این کامیت توکن GitHub را **revoke** کنید.
- تست‌های منفی چنداستادی/CI — دور بعد.
