# نقشهٔ راه بهینه‌سازی «دفتر» — ممیزی کامل کد

- **مخزن:** sajadfrds-coder/daftar-class — نسخهٔ 0.2.1
- **دامنهٔ ممیزی:** ~۶۰٬۰۰۰ خط TypeScript در ۲۱۴ فایل (۳.۶MB سورس)، ۷۴ مسیر API، ۶ لایهٔ مستقل
- **روش:** ۶ ممیزی موازی خط‌به‌خط (امنیت/API، داده و سینک، ربات و زمان‌بند، هوش مصنوعی، فرانت استاد، فرانت شاگرد + مالی) + اسکن خودکار الگوهای پرخطر
- **نتیجهٔ کل:** **۱۳ باگ بحرانی (P0) + ۴۵ باگ مهم (P1) + ~۸۶ مشکل متوسط (P2) ≈ ۱۴۶ مورد** → **۳۰ مرحلهٔ اصلاحی در ۶ فاز**

---

## وضعیت سلامت لایه‌ها (۰ تا ۱۰)

| لایه | نمره | P0 | P1 | P2 | بزرگ‌ترین مشکل |
|---|---|---|---|---|---|
| API و احراز هویت | 5.5 | 4 | 6 | ~20 | جداسازی دادهٔ اساتید فقط ظاهری است (~۱۵ مسیر بدون ownership check) |
| داده، سینک، بکاپ | 4.5 | 4 | 15 | 21 | سینک دانش‌آموز/جلسه ستون‌های گمشده دارد → هم‌گرایی تضمین نمی‌شود |
| ربات تلگرام و زمان‌بند | 5.0 | 1 | 5 | ~20 | سرور UTC است ولی اپ تهران‌محور → همهٔ ساعت‌ها ۳.۵ ساعت جابجاست |
| هوش مصنوعی | 6.0 | 1 | 6 | ~18 | دکمه‌های تأیید فیدبک روزانه در تلگرام مرده‌اند (هندلر ندارند) |
| فرانت‌اندد استاد | 7.0 | 1 | 8 | ~12 | دکمهٔ تغییر رمز برای حساب‌های رمزدار همیشه غیرفعال است |
| فرانت شاگرد/والد، مالی، درایو | 6.0 | 1 | 5 | ~15 | پرداخت پکیج بدون paidAt → بدهی و درآمد برای همیشه غلط حساب می‌شود |

---

## قوانین پیشروی (اصول کار)

1. هر مرحله = یک کامیت مستقل با پیام مشخص؛ هیچ مرحله‌ای شروع نمی‌شود مگر قبلی وریفای شده باشد.
2. هر مرحله دارای «معیار پذیرش» است — قبل از کامیت چک می‌شود.
3. اولویت: صحت پول و زمان → امنیت → هم‌گرایی داده → قابلیت‌های شکسته → عملکرد → بهداشت کد.
4. هر رفراکتور بدون تغییر رفتار (behavior-preserving) است؛ تغییر رفتار فقط با ذکر صریح.
5. بعد از هر فاز: build + smoke test کامل.

---

## فاز ۱ — باگ‌های بحرانی P0 (مراحل ۱ تا ۸)

### مرحله ۱ — ساعت سرور: تهران نه UTC
- **باگ:** سرور UTC اجرا می‌شود (`telegram.ts:2492`، `jalali.ts:34-40`، `telegram-v6.ts:92,231-237` با `getHours()/setHours()` لوکال) → همهٔ کارت‌های کلاس، `/clase`، پارسر «فردا ۱۷» و برچسب تاریخ جلالی ۳:۳۰ ساعت جابجا؛ در بازهٔ ۰۰:۰۰–۰۳:۳۰ تهران تاریخ یک روز پر می‌پرد. نیمهٔ scheduler با `Intl` تهران حساب می‌کند → دو نیمهٔ سیستم با هم نمی‌خوانند.
- **کارها:** `TZ=Asia/Tehran` در start script/.env؛ محافظتِ `hhmm`/`parsePersianDateTime`/`getJalaliParts` با timezone صریح؛ هم‌ترازی پنجرهٔ نیمه‌شب تکرارشدهٔ ۴گانه (ai.ts:158، diario.ts:115، daily-texts:27، telegram-v5:625، gamify:32) در یک helper واحد.
- **معیار پذیرش:** ساخت جلسهٔ «۱۷:۰۰ فردا» دقیقاً ۱۷:۰۰ تهران ذخیره شود؛ آزمایش جهش تاریخ ۰۰:۳۰.
- **حجم:** کوچک.
- **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** ماژول جدید `src/lib/tz.ts` (tehranParts/tehranInstant/tehranMidnight/tehranDayKey) + محافظتِ getJalaliParts/jalaliToDate/persianWeekStart/persianMonthStart/daysDiff و hhmm و parsePersianDateTime و پایانِ روزِ مهلت (۲۳:۵۹ تهران) و todayInbox و studentDayStats و gamify dayKey + ادغام ۴ پنجرهٔ نیمه‌شب تکراری در helper واحد (ai.ts/diario.ts/daily-texts/telegram-v5.ts) + `TZ=Asia/Tehran` در اسکریپت‌های dev/start. تست پذیرش (scripts/test_tz_stage1.ts): «فردا ۱۷» و جهش ۰۰:۳۰ با TZ=UTC و Asia/Tehran و America/New_York هر سه سبز — یعنی لایهٔ زمان از env مستقل است.

### مرحله ۲ — مالی: پرداخت پکیج بدون paidAt
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** `paidAt: new Date()` در ساختِ پرداختِ خودکارِ خریدِ پکیج (api/finance/route.ts) + backfill idempotent در DDL بوتِ db.ts (UPDATE Payment SET paidAt=createdAt WHERE approved AND paidAt IS NULL). سقف‌ها قبلاً سر جایشان بودند و وریفای شد: discountPercent (۰–۱۰۰) و hourlyRate (≥۰ با num()) در set_student_rate. تست پذیرش (دیتابیسِ تستیِ ایزوله): بازتولید باگ → backfill فقط ردیفِ معیوب را می‌گیرد → paid/debt/درآمد ماه درست؛ فروش جدیدِ پکیج همان لحظه در دفتر. clampِ سینک به مرحلهٔ ۷ (ستون‌های گمشدهٔ سینک) موکول شد — الان اصلاً سینک نمی‌شوند.


- **باگ:** `api/finance/route.ts:~200` — پرداخت خودکارِ فروش پکیج `approved` ولی بدون `paidAt` ساخته می‌شود؛ چون `finance.ts:193,278` با `paidAt >=` فیلتر می‌کند، قیمت پکیج هرگز در `paid` و `monthIncome` حساب نمی‌شود → بدهی شاگرد غلط و درآمد کم‌نمایی.
- **کارها:** ستادن `paidAt: new Date()` هنگام ساخت؛ مهاجرت backfill برای رکوردهای موجود؛ clamp `discountPercent` (۰–۱۰۰) و `hourlyRate` (≥۰) در نوشتن و سینک (`finance.ts:212`).
- **معیار پذیرش:** فروش پکیج → بدهی همان لحظه صفر، درآمد ماه درست.
- **حجم:** کوچک.

### مرحله ۳ — نشت اسرار در بکاپ (۲×P0)
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** فهرست واحدِ `SECRET_SETTING_KEYS` در backup-data.ts (dk_session_secret، dk_setup_code، telegram، smtp، drive، vapidKeys، aiFallbackKeys، instanceId، seeded، botPinHash)؛ حذفِ اسرار در مبدأِ payload (پوششِ /api/backup و autobackup شبانه)، فیلترِ همان کلیدها در drive/backup + حذفِ parentToken از بکاپ درایو؛ گیتِ مالکِ ۴۰۳ روی GET و POST بکاپ؛ restoreِ فایلِ حاوی کلید حیاتی با ۴۰۰ و ذکرِ نام کلیدها رد می‌شود (findSecretKeys). توجه سازگاری: بکاپ‌های قدیمیِ حاوی کلید حیاتی دیگر مستقیم بازیابی نمی‌شوند — کلیدها باید از فایل حذف شوند. تست پذیرش روی دیتابیس تستی: خروجی payload بدون هیچ secret و بدون passwordHash، تنظیماتِ غیرمحرمانه سالم، بلاک‌لیستِ restore.


- **باگ:** `api/backup/route.ts` GET (~L20-23) بکاپ کامل شامل `passwordHash` همهٔ اساتید و `Setting`ها (شامل `dk_session_secret` = کلید امضای کوکی، توکن تلگرام، رمز SMTP) به هر استادِ واردشده می‌دهد؛ POST restore (~L206-218) رشتهٔ خام هر Setting را upsert می‌کند → جایگزینی secret با مقدار معلوم مهاجم = جعل کوکی مالک. `drive/backup` هم فقط `smtp` را مستثنی می‌کند (بقیهٔ اسرار به درایو می‌روند).
- **کارها:** GET بکاپ فقط owner + حذف/ماسک `passwordHash` و کلیدهای امنیتی؛ restore با blocklist کلیدهای حیاتی (`dk_session_secret`, `dk_setup_code`, `instanceId`, `seeded`, smtp/telegram/drive/vapid)؛ redaction در `backup-data.ts:75`؛ redaction در `drive/backup`.
- **معیار پذیرش:** خروجی بکاپ بدون هیچ secret؛ restore فایل حاوی کلید حیاتی را رد می‌کند.
- **حجم:** متوسط.

### مرحله ۴ — مسیرهای باز و نشت توکن شاگرد
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** helper مرکزیِ `assertOwnedStudent` در rbac.ts (الگوی ۴۰۴، owner همه را می‌بیند)؛ POST /api/tasks که کاملاً باز بود (void teacher) → teacherContext + canWrite + مالکیتِ تک‌تکِ studentIdها؛ students/[id] PATCH/DELETE → scoping ۴۰۴ + گیتِ canWrite (viewer → ۴۰۳) + DTO بدون token/parentToken؛ catchها به errorResponse (۴۰۱/۴۰۳/۴۰۴ درست). تست پذیرش روی دیتابیس تستی با کوکیِ واقعاً امضاشده (setTeacherCookie): بدون کوکی ۴۰۱، استادِ دیگر ۴۰۴، viewer ۴۰۳، پاسخِ PATCH بدون توکن. stripِ توکن در «همهٔ» پاسخ‌های دیگر → مرحلهٔ ۱۱ (خروجی‌ها) و مراحل بعدی مسیربه‌مسیر.


- **باگ:** `api/tasks/route.ts:56,93` — `currentTeacher` گرفته ولی دور ریخته (`void teacher`)؛ POST تکلیف کاملاً باز است و برای هر studentId هر کسی می‌سازد. `api/students/[id]/route.ts:12-15,130,137-147` — PATCH/DELETE بدون scoping و بدون canWrite؛ پاسخ PATCH ردیف کامل شامل `token` و `parentToken` است → تصاحب پنل شاگرد/والد استاد دیگر.
- **کارها:** `teacherContext` + `canWrite` + بررسی مالکیت studentId در POST tasks؛ scoping 404 در students/[id] + DTO بدون توکن؛ strip هر دو توکن در همهٔ پاسخ‌ها.
- **معیار پذیرش:** curl بدون کوکی → 401؛ استاد A روی شاگرد استاد B → 404؛ پاسخ‌ها بدون token/parentToken.
- **حجم:** کوچک.

### مرحله ۵ — دکمهٔ تغییر رمز همیشه قفل است + SMTP بی‌صدا خراب می‌شود
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** شرطِ دکمهٔ رمز → `(!currentHasPassword && lockPw !== lockPw2)` (فیلدِ تکرار فقط برای حسابِ بی‌رمز رندر می‌شود)؛ فرمِ EmailCard از data.settings پیش‌پر می‌شود (smtpUser/smtpHost/smtpPort به پاسخِ /api/settings و /api/data و تایپِ AppData اضافه شد — رمز هرگز برنمی‌گردد)؛ گاردِ client + ردِ ۴۰۰ سمت سرور برای smtpِ بی‌user؛ حفظِ رمزِ قبلی هنگامِ passِ خالی که از قبل در سرور بود وریفای شد. وریفای: tsc + eslint سبز؛ تستِ دستیِ UI در smoke-end-of-phase.


- **باگ:** `settings-view.tsx:~2035` — شرط `lockPw !== lockPw2` همیشه نادرست است چون فیلد تکرار رمز فقط وقتی `!currentHasPassword` رندر می‌شود (L2024) → برای حساب رمزدار دکمه برای همیشه disabled. `settings-view.tsx:263-306` — فرم SMTP prefill نمی‌شود؛ ذخیرهٔ خالی `smtpUser` را خالی می‌کند و `smtpConfigured=false` با toast موفقیت → ایمیل بی‌صدا می‌میرد.
- **کارها:** شرط درست `(!currentHasPassword && lockPw !== lockPw2)`؛ prefill فرم از GET /api/settings + اعتبارسنجی user غیرخالی.
- **معیار پذیرش:** تغییر رمز روی حساب رمزدار کار کند؛ SMTP ذخیره‌شده بعد از باز کردن فرم دست‌نخورده بماند.
- **حجم:** کوچک.

### مرحله ۶ — دکمه‌های تأیید فیدبک روزانه در تلگرام مرده‌اند
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** وریفایِ مجدد: هندلرِ سه callback (`dtok:/dtregen:/dtno:`) در واقع از قبل در `telegram-v5.ts:handleV5Callback` پیاده و در `processUpdate` سیم‌کشی شده بود (یافتهٔ ممیزی کهنه بود — grep فقط telegram.ts را پوشانده بود). اما دو باگِ واقعی روی همان مسیر رفع شد: (۱) **تصاحب اتمیک** با الگوی exams/take اضافه شد — `updateMany` شرطِ `status:'pending_approval'` را اتمیک چک می‌کند؛ دکمهٔ دوبل دیگر فیدبک را دوبار به شاگرد نمی‌فرستد و بازتولیدِ موازی دو job نمی‌سازد (claim فقط از pending_approval می‌گذرد و row را «pending» قفل می‌کند؛ شکستِ AI وضعیت را برمی‌گرداند تا فیدبک قبلی قابل تایید بماند). (۲) `sent = Boolean(r)` که همیشه درست بود → حالا فقط `r.ok` واقعی «ارسال‌شده» شمرده می‌شود و استاد پیامِ درست می‌گیرد.
- **باگ:** `diario.ts:235-239` — کارت تأیید استاد callbackهای `dtok:`/`dtregen:`/`dtno:` می‌فرستد ولی **هیچ هندلری در کل مخزن این پیشوندها را نمی‌گیرد** (grep-verified)؛ چون `aiFeedbackApproval` پیش‌فرض روشن است (ai.ts:119-121)، هر متن روزانه در `pending_approval` می‌ماند و شاگرد هرگز فیدبک نمی‌گیرد مگر استاد اتفاقی از پنل وب استفاده کند.
- **کارها:** پیاده‌سازی هندلر سه callback (تأیید → ارسال فیدبک به شاگرد + status=feedbacked؛ regenerate → job جدید؛ رد → status=rejected) با الگوی claim اتمیک (الگوی exams/take:137-143).
- **معیار پذیرش:** از تلگرام: متن روزانه شاگرد → فیدبک با یک دکمه می‌رسد.
- **حجم:** متوسط.

### مرحله ۷ — سینک Student: ۱۸ ستون گمشده
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** هر ۱۸ ستون (`badges, photoPath, hourlyRate, discountPercent, billingStart, tags, learningStyle, analysis, aiMode, goal, materials, birthYear, monthlyGoalMinutes, recordPracticeMin, silencioUntil, driveFolderId, debtRemindedAt, referredBy`) به data/upsert مسیر apply اضافه شد (payload از قبل ردیفِ کامل `db.student.findMany` را می‌فرستد — فقط مسیرِ apply کم می‌گذاشت). تستِ پذیرش روی دیتابیس تستی با اجرای واقعیِ `applySyncPayload`: همهٔ ۱۸ ستون فرود می‌آیند، null شدنِ فیلد روی همتا هم سینک می‌شود، echo با مُهر برابر بازنویسی نمی‌کند (هم‌گرایی)، و fingerprint قبل/بعدِ سینک تغییر می‌کند — واگراییِ نامرئیِ قبلی (badges/photoPath در s4 ولی بی‌اثر در apply) حالا قابل‌تشخیص و قابل‌رفع است (scripts/test_sync_student_stage7.ts — ۲۴/۲۴ سبز).
- **باگ:** `sync.ts:643-655` — upsert شاگرد فقط ~۱۵ فیلد را می‌فرستد؛ `badges, photoPath, hourlyRate, discountPercent, billingStart, tags, learningStyle, analysis, aiMode, goal, materials, birthYear, monthlyGoalMinutes, recordPracticeMin, silencioUntil, driveFolderId, debtRemindedAt, referredBy` هرگز بین دو نمونه منتقل نمی‌شوند — `badges`/`photoPath` در fingerprint هم هستند (s4) → دو نمونه برای همیشه واگرا؛ نرخ ساعتی/تخفیف در ابر غلط.
- **کارها:** افزودن همهٔ ستون‌ها به data و update در sync؛ تست واگرایی.
- **معیار پذیرش:** ویرایش نرخ ساعتی لوکال → بعد از سینک در ابر درست؛ fingerprint صفر delta.
- **حجم:** متوسط.

### مرحله ۸ — سینک Session (حضور) + resurrection جلسه
> **✔ اجرا شد (۱۴۰۴/۰۹/۲۶):** پنج ستونِ جاافتاده (`attendance, lateMin, attendanceNote, substituteName, makeupForId`) به upsert مسیر apply اضافه شد و fingerprint جدول Session با s5 (مجموعِ lateMin + طولِ attendance/attendanceNote/substituteName) و s6 (شمارِ makeupForId) پوشش داده شد — ثبتِ غیبت دیگر بین دو نمونه گم نمی‌شود و واگرایی‌اش قابل‌تشخیص است. DELETE جلسه در `api/sessions/[id]` قبل از حذف، جلسه و نظرسنجی SessionFeedback آن را سنگ‌مزار می‌کند (`entomb('sessions')` + `entomb('sfeedbacks')`) — پیابرِ ابر دیگر جلسهٔ حذف‌شده را احیا نمی‌کند. تستِ پذیرش روی applySyncPayload واقعی: سینکِ غیبت/تأخیر/استاد جایگزین/جبرانیِ مرجع، echo روی جلسهٔ سنگ‌مزاری‌شده احیا نمی‌کند، tombstone از همتا حذف را به این نمونه هم می‌پیچاند و نظرسنجی با جلسه پاک می‌شود (scripts/test_sync_session_stage8.ts — ۱۵/۱۵ سبز).
- **باگ:** `sync.ts:661-670` — `attendance, lateMin, attendanceNote, substituteName, makeupForId` نه در upsert نه در fingerprint (s1-s4) → حضور و غیاب ثبت‌شده در یک نمونه به نمونهٔ دیگر نمی‌رسد. `api/sessions/[id]/route.ts:~185` — DELETE جلسه بدون `entomb('sessions')` → پیابر آن را برمی‌گرداند (با SessionFeedback کَسکِید).
- **کارها:** افزودن فیلدها به upsert و FP agg؛ tombstone جلسه (+feedback) قبل از delete.
- **معیار پذیرش:** حذف جلسه در یک نمونه → در نمونهٔ دیگر هم حذف؛ ثبت غیبت → سینک می‌شود.
- **حجم:** کوچک.

---

## فاز ۲ — امنیت و جداسازی داده P1 (مراحل ۹ تا ۱۵)

### مرحله ۹ — گیت مالکیت مشترک (اولین مسیرهای P1)
- **باگ:** الگوی تکراری: `teacherOnly()` = احراز هویت، نه مجوز؛ استاد A می‌تواند رکورد استاد B را با id بخواند/بنویسد. `sessions/[id]` (L22,57,175-185)، `tasks/[id]` (L23-27,179) + `body.status` بدون whitelist.
- **کارها:** helper `ownedStudentOr404(ctx, studentId)` و `ownedRowOr404` در rbac؛ اعمال روی sessions/[id] (GET/PATCH/DELETE)، tasks/[id] (PATCH/DELETE) + whitelist وضعیت تکلیف (`pending|submitted|checked`).
- **معیار پذیرش:** دسترسی id اشتباه → 404 برای غیر-owner؛ viewer → 403.
- **حجم:** متوسط.

### مرحله ۱۰ — مالکیتِ بقیهٔ مسیرها (شستِ شاگرد/جزوه/متن روزانه)
- **باگ‌ها:** `handouts` GET/PATCH/DELETE، `handouts/assignments:35-38` (شاگرد چک نمی‌شود)، `daily-texts:105-112,190+,267+` (فید همهٔ اساتید + mutation بدون مالکیت)، `tasks/[id]/attachments` و `feedback-audio` و `telegram` (L39,85 / L20,83 / L29,35)، `students/[id]/photo:21,58`، `student-drive/status` + `student-drive.ts:471-475`، `ai/route.ts` (feed:53-54، clear_chat:202-205، apply:440-453، teacher_digest:329، batch_risk:380).
- **کارها:** اعمال همان helper مرحلهٔ ۹ روی همهٔ موارد بالا (owner می‌بیند همه را).
- **معیار پذیرش:** اسکن grep «مسیر با studentId بدون ownership check» → صفر.
- **حجم:** بزرگ.

### مرحله ۱۱ — خروجی‌ها: نشت parentToken و دادهٔ همهٔ اساتید — ✅ اعمال شد (کامیت‌های مراحل ۱۰–۱۱+۱۲)
- **باگ‌ها:** `api/export/route.ts:228-239` — `token` حذف می‌شود ولی `parentToken` نه؛ کوئری‌ها بدون teacherId (همچنین `export/xlsx:13` و `export-builder.ts:19-24`) → هر استاد همهٔ اساتید را می‌گیرد.
- **کارها:** strip هر دو توکن؛ فیلتر teacherId (owner استثنا) در export JSON، xlsx و builder.
- **معیار پذیرش:** خروجی JSON/XLSX استاد معمولی فقط شاگردهای خودش، بدون هیچ توکن.
- **حجم:** کوچک.

### مرحله ۱۲ — نقش viewer و حالت خانواده — ✅ اعمال شد (۱۲ گیت canWrite + مُهر HMAC + f= والد خانواده)
- **باگ‌ها:** viewer در ~۱۰ مسیر می‌نویسد (`settings:41-44`، `resources:82,126`، `templates:29-31,55-66`، `push:73`، `waitlist`، `drive/disconnect`، `sessions/[id]/confirm:18-31`)؛ `report-card:32-33` familyKey خام بدون HMAC (برچسب خانواده قابل حدس است)؛ `parent-finance.tsx:53` + `parent-message:23` پیام والد در حالت خانواده همیشه 404 (الگوی `f=` جا مانده).
- **کارها:** canWrite روی همهٔ mutationها؛ `verifyFamilyPublicId` در report-card؛ پشتیبانی `f=` در parent-message؛ حذف دکمه‌های نوشتن در UI برای viewer (مرحلهٔ ۲۴ UI هم).
- **معیار پذیرش:** viewer فقط خواندنی؛ برچسب خانوادهٔ حدسی گزارش نمی‌دهد؛ والد خانواده پیام بفرستد.
- **حجم:** متوسط.

### مرحله ۱۳ — نشست، توکن و رمزنگاری — ✅ اعمال شد (app-crypto + per-account rate limit + secureCompare فاکتور + TTL کش)
- **باگ‌ها:** `auth/route.ts:52-55` — rate-limit با `X-Forwarded-For` قابل جعل است؛ `files/[name]:71` و `finance/invoice/[id]:47` مقایسهٔ توکن با `!==` به‌جای `secureCompare`؛ `student-drive.ts:38` — کلید AES پیش‌فرض هاردکد (`daftar-kelas-bot-enc-default-v1`) برای refresh_token گوگل شاگرد + fallback plaintext در L49-51؛ `drive/exchange` توکن استاد plaintext در Setting؛ `family.ts:24-30` کش secret بدون TTL؛ `telegram.ts:2429` مقایسهٔ webhookSecret با `!==`.
- **کارها:** IP از proxy معتبر یا سقف خطا per-account؛ `secureCompare` همه‌جا؛ کلید AES در Setting ساخته/مigrated شود و fallback حذف؛ رمزنگاری drive-settings؛ TTL کش؛ secureCompare در webhook.
- **معیار پذیرش:** چرخش XFF → محدودیت پابرجا؛ بدون env کلید، رمزنگاری با کلید DB کار می‌کند.
- **حجم:** متوسط.

### مرحله ۱۴ — ضدتزریق (تلگرام HTML، ایمیل، نمرهٔ AI) — ✅ اعمال شد (escape در ۶ سایت + نشانگرِ پرامپت تصحیح + clamp نمره + whitelist سطح/سبک + حفظ نشانگرِ apply)
- **باگ‌ها:** `scheduler.ts:671,919,1020` (خروجی AI و نام شاگرد خام در HTML)، `telegram-v5.ts:947,1071,1105`، بیلدرهای `telegram.ts:2455-2477` خام (تلهٔ آینده)، `scheduler.ts:265-269,345-348,439-444` ایمیل بدون esc؛ `ai.ts:1994-1998` — پاسخ شاگرد در آزمون بدون sanitize به پرامپت تصحیح می‌رود (دستیاری نمرهٔ خودش)؛ `api/ai:477-523` نمرهٔ AI بدون clamp (منفی/>۱۰۰ در کارنامه).
- **کارها:** `escapeTelegramHtml` در همهٔ سایت‌ها؛ استفادهٔ مجدد از `esc()` ایمیل؛ sanitize + جداکنندهٔ دادهٔ شاگرد در gradeOpenAnswer؛ clamp نمره‌ها؛ validation CEFR برای level (ai:543-548) و learningStyle (407-418).
- **معیار پذیرش:** نام شاگرد حاوی `<b>` پیام را نمی‌شکند؛ نمرهٔ آزمون خارج از ۰–۱۰۰ ذخیره نمی‌شود.
- **حجم:** متوسط.

### مرحله ۱۵ — PII و سرصفحه‌های امنیتی — ✅ اعمال شد (کانال لاگ فقط-رویداد بدون فوروارد + ماسک شماره + زنجیرهٔ seenChats + nosniff/no-store روی مسیرهای توکن‌دار)
- **باگ‌ها:** `telegram.ts:1427-1432` + `mirrorToLogChannel:1152-1196` — فوروارد کامل پیام شاگردان (متن+رسانه) به کانال بیرونی به‌صورت پیش‌فرض؛ `telegramSeenChats:931-950` snippets خام در Setting + race در read-modify-write؛ `files/[name]:86-89` بدون `nosniff`؛ `invoice:133` و `report-card:200` بدون `no-store`.
- **کارها:** رد فوروارد رسانه/ماسک شماره در mirror؛ TTL/زنجیرهٔ ذخیره برای seenChats؛ سرصفحه‌ها روی همهٔ مسیرهای توکن‌دار.
- **معیار پذیرش:** کانال لاگ فقط رویداد، نه محتوای خصوصی؛ پاسخ‌های شخصی no-store.
- **حجم:** کوچک.

---

## فاز ۳ — صحت داده، سینک و بکاپ (مراحل ۱۶ تا ۲۰)

### مرحله ۱۶ — اسکیمای Prisma: drift و قیدها — ✅ اعمال شد (۴ relation + @@unique عضویت + DDL هم‌تراز + ۹ رابطهٔ تازه در heal + P2002-guard در اپ و sync؛ ۳ خطای تایپِ upstream هم رفع شد)
- **باگ‌ها:** `GradeEntry/VocabCard/ScheduledMessage/GroupMember` در schema بدون relation ولی DDL و healer در `db.ts:339-424,683-701` FK می‌سازند → `prisma db push` تازه با healer ناسازگار و هر boot بازسازی؛ `GroupMember` بدون `@@unique([groupId,studentId])` → عضویت تکراری و شمارش دوبل؛ `integrity.ts:37-58` یتیم‌های `ExamAttempt.studentId`، `Exam.studentId/groupId`، `Session.groupId/makeupForId`، `Task.parentTaskId/dependsOnTaskId`، `TeacherTodo.sessionId/studentId` را نمی‌بیند.
- **کارها:** افزودن relationها + unique؛ هم‌ترازی DDL با schema؛ گسترش FK_RELATIONS.
- **معیار پذیرش:** `db push` تازه + boot → صفر rebuild؛ درج عضو تکراری رد می‌شود.
- **حجم:** متوسط (نیاز به مهاجرت).

### مرحله ۱۷ — هم‌گرایی سینک: جداول بدون LWW و فیلدهای گمشده — ✅ اعمال شد (۹ جدول از fw([]) به مسیر LWW + attemptNo + SubmissionHistory/AIJob در payload به‌صورت insert-only با onlyNew + fp هم‌پنجره با payload)
- **باگ‌ها:** `sync.ts:738-748,919-966` — `groups, templates, notes, members, attachments, edits, conversations, gconnections` بدون updatedAt از مسیر `fw()` می‌روند (هر push همه را نگه می‌دارد → آخرین‌نویس‌برندهٔ کور؛ refresh_token گوگل می‌تواند به عقب برگردد)؛ `sync.ts:714-729` — `attemptNo` در Submission upsert نیست؛ `SubmissionHistory` و `AIJob` اصلاً در payload نیستند؛ `sync.ts:106 vs 288` — fp همهٔ AIConversationها ولی payload فقط ۸۰۰تای ۶۰ روز → fp هیچ‌وقت برابر نمی‌شود.
- **کارها:** ستون updatedAt برای آن جداول + مسیر lwwFilter؛ attemptNo؛ افزودن دو جدول (AIJob به‌صورت insert-only)؛ هم‌ترازی پنجرهٔ fp.
- **معیار پذیرش:** push دوطرفهٔ مکرر → delta صفر؛ تاریخچهٔ تحویل مجدد هر دو نمونه.
- **حجم:** بزرگ.

### مرحله ۱۸ — مقاومت سینک: خطاها، سایز، seed — ✅ اعمال شد (ادغام دور ۳۲ + مرحلهٔ ۱۷/۱۸ محلی)
> routeٔ push به مسیر امین واحد verifySyncPushAuth وصل شد (امضای HMAC/nonce که قبلاً فرستنده می‌ساخت ولی گیرنده چک نمی‌کرد!)؛ سقف سایز ۴۱۳ از syncMaxBodyBytes با Buffer.byteLength و زیر آستانهٔ برشِ بدنهٔ زیرساخت (~۱۰MiB — بالاتر request.text() ناتمام می‌ماند و 500 مبهم می‌داد)؛ نسخهٔ payload باز (v>=14 طبق دور ۳۲)؛ seed با claim اتمیک؛ throttling مسیر push هم همین‌جا بسته شد (۳۰/min → ۴۲۹)؛ chunking فرستنده (buildSyncChunks) برای payloadهای بزرگ‌تر از سقف؛ tomb فقط-جدید؛ relay fail-closed (حذف fallback سندباکس هاردکد)؛ lastApplyFailures در sync status. partial-apply/failures و prune سنگ‌مزار از دورهای قبل موجود بود.
- **باگ‌ها:** `sync.ts:439` — `catch {}` بی‌صدا هر upsert خراب را می‌اندازد؛ `~1203` payload نسخهٔ <۱۵ با هشدار اعمال می‌شود؛ `255-295` payload کامل DB هر تغییر بدون سقف؛ `1055,1063` fallback به URL سندباکس هاردکد؛ `seed.ts:23-28` + `data/route.ts:23` — seed check-then-act روی مسیر داغ؛ `sync/push` بدون سقف سایز/rate؛ `tombstones.ts:81-86` re-upsert همهٔ tombها + بدون prune؛ `1150` skew با Date header.
- **کارها:** log+شمارش خطاهای apply؛ رد نسخهٔ قدیمی؛ سقف سایز + chunk؛ relay fail-closed؛ گارد seed با `claimSettingFlag`؛ فقط tombهای جدید + prune؛ throttling مسیر push.
- **معیار پذیرش:** payload بزرگ → 413 با پیام روشن؛ خطای apply در sync status دیده می‌شود.
- **حجم:** بزرگ.

### مرحله ۱۹ — بکاپ: پوشش، قفل، اتمیک — ✅ اعمال شد (دور ۳۲)
> نوشتن اتمیک temp+rename؛ قفل بین‌فراخوانی روی globalThis (زمان‌بند + /api/data)؛ snapshotHealthy با quick_check روی PrismaClient جدا قبل از restore (اسنپ‌شات خراب دیگر جایگزین DB زنده نمی‌شود). پوشش جداول: JSON + اسنپ‌شات ۶-ساعتهٔ کامل از دور ۲۰ موجود بود.
- **باگ‌ها:** `backup-data.ts:9-24` — بکاپ JSON (تنها چیزی که به Drive می‌رود) فقط ۱۱ جدول دارد؛ پرداخت/پکیج/هزینه/سؤال/آزمون/نمره… غایب → مرگ دیسک = از دست رفتن مالی کامل؛ `autobackup.ts:81-116` — قفل بین-پروسه‌ای ندارد؛ `db.ts:53-92` snapshot با unlink-then-VACUUM بدون rename اتمیک → snapshot نیمه‌کاره می‌تواند روی DB زنده کپی شود.
- **کارها:** آپلود `snap-*.db` به Drive یا تکمیل JSON؛ CAS قفل بکاپ؛ write-to-temp + atomic rename + چک سریع قبل restore.
- **معیار پذیرش:** restore از snapshot آسیب‌دیده رد می‌شود؛ بکاپ Drive همهٔ جداول را دارد.
- **حجم:** متوسط.

### مرحله ۲۰ — حذف شاگرد: تصمیم نهایی cascade/restrict — ✅ اعمال شد (upstream + تأیید دور ۳۲)
> Payment/Package → onDelete: Cascade هم‌سا با کامنت؛ حذف در $transaction اتمیک با entombStudentCascadeTx + purgeStudentNonFkChildren (هر دو مسیر API و v6).
- **باگ:** schema (Restrict روی Payment/Package) با کامنت و رفتار مورد انتظار در تضاد؛ `students/[id]:147` و `telegram-v6:1960` پرداخت/پکیج را قبل از حذف پاک نمی‌کنند → یا FK violation (۵۰۰) یا در دیتابیس‌های بی-FK، orphanهایی که `healOrphans` بی‌صدا **تاریخچهٔ مالی را حذف می‌کند**.
- **کارها:** تصمیم کاری: حذف با آرشیو مالی (entomb کامل پرداخت/پکیج قبل از delete) یا مسدودسازی UI با پیام روشن؛ sync tombstoneها؛ تست هر دو مسیر.
- **معیار پذیرش:** حذف شاگرد دارای پرداخت → یا خطای معنادار یا حذف کامل بدون orphan.
- **حجم:** متوسط.

---

## فاز ۴ — قابلیت‌های شکسته و ایمنی عملیات (مراحل ۲۱ تا ۲۵)

### مرحله ۲۱ — وب‌هوک تلگرام: offset و رهبری HA — ✅ اعمال شد (دور ۳۱)
> offset مسیر وب‌هوک/رله در `telegram-ha.ts` پس از پردازش موفق persist می‌شود (هر دو شاخه: رلهٔ موفق + پردازش محلی) — هم‌راستا با الگوی دور ۲۲ در Poll. جزء «lease زمان‌دار به‌جای رهبری freshness» به دور بعد موکول شد (رفتار فعلی پس از failover ظرف یک چرخهٔ ۳۰ دقیقه‌ای همگرا می‌شود).
- **باگ‌ها:** `handleWebhookUpdate` (telegram.ts:2425-2446) مرده است و مسیرهای زنده (telegram-ha:142-172، relay) هرگز offset را ذخیره نمی‌کنند → بعد از removeWebhook/leader takeover، همهٔ آپدیت‌ها از offset کهنه تکرار می‌شوند (پاسخ‌های دوبلهٔ انبوه)؛ `telegram-ha:127-130` — رهبری همیشه main؛ در failover هر دو leader تا یک چرخهٔ ۳۰ دقیقه‌ای؛ webhook پس از 200 بدون persist → at-most-once.
- **کارها:** ذخیرهٔ offset در مسیر وب‌هوک/relay؛ lease زمان‌دار در DB به‌جای freshness؛ (اختیاری) inbox table قبل از 200.
- **معیار پذیرش:** قطع/وصل وب‌هوک → صفر پاسخ دوبله.
- **حجم:** متوسط.

### مرحله ۲۲ — مسابقهٔ CAS: یادآوری‌ها و مهرهای زمان‌بند — ✅ اعمال شد (دور ۳۱)
> claim اتمیک `updateMany` شرطی در sendScheduledMessages (sentAt:null + پس‌دادن claim در شکست تحویل — پنجرهٔ ۷ روزهٔ دور ۱۷ حفظ شد)، یادآوری بدهی (claim روی خودِ پنجرهٔ هفتگی debtRemindedAt) و هشدار پکیج (alertedAt:null)؛ سه مُهر هفتگی scheduler (گزارش والدین/چارت/پلی‌لیست) به «پس از ارسال» منتقل شد. جزء «unique (parentTaskId, dueDate-day) تکلیف تکرارشونده» و «recordPracticeMin تراکنشی» به دور بعد موکول شد.
- **باگ‌ها:** `telegram.ts:4709-4758` — sendScheduledMessages مهر بعد از ارسال → دوبلهٔ broadcast؛ `telegram-v5:1060,1077,1086,1106` — یادآوری بدهی/پکیج read-then-stamp → دوبلهٔ پیام مالی؛ `telegram.ts:2794` — recordPracticeMin خارج از transaction؛ `scheduler.ts:78-103` — تکلیف تکرارشونده بدون unique/CAS؛ `scheduler.ts:948,990,1175,1259` — مهر «انجام شد» **قبل از** ارسال → crash وسط حلقه = از دست رفتن آن روز/هفته.
- **کارها:** الگوی claim اتمیک واحد (`updateMany where sentAt: null`) در همه؛ conditional update برای رکورد تمرین؛ unique `(parentTaskId, dueDate-day)`؛ مهر پس از ارسال.
- **معیار پذیرش:** اجرای موازی دو نمونه روی دادهٔ آزمایشی → صفر پیام دوبله.
- **حجم:** متوسط.

### مرحله ۲۳ — تأییدِ عملیات مخرب در UI — ✅ اعمال شد (دور ۳۲)
> هوک واحد useConfirmAction + CONFIRM_TEXTS فارسی؛ ۱۳ دکمهٔ حذف در ۵ نما (پرداخت/پکیج/هزینه/آزمون/سؤال/نمره/استاد/گروه/انتظار/منبع/تکلیف) + گیت تأیید ارتقا به owner. جزء «پنهان‌سازی کامل دکمه‌ها از viewer در UI» به مرحلهٔ ۳۰ موکول شد (گیت canWrite سمت API از دور ۲۳ بسته است).
- **باگ:** ~۲۰ دکمهٔ حذف بدون confirm: `tasks-view:813-820` (تکلیف با تاریخچهٔ تحویل!)، `finance-view:357,391,432` (پول!)، `exams-view:167,222,283`، `academy-view:226,241` (ارتقا به owner و حذف استاد با یک کلیک!)، `resources-view:171-183` (+خطای خاموش)؛ برخی بدون busy-gate.
- **کارها:** کامپوننت مشترک ConfirmButton/useConfirm؛ اعمال روی همه؛ گیت viewer در UI (خواندن `data.currentTeacher.role`).
- **معیار پذیرش:** هیچ حذف/ارتقایی بدون confirm اجرا نمی‌شود؛ viewer هیچ دکمهٔ نوشتن نمی‌بیند.
- **حجم:** متوسط.

### مرحله ۲۴ — باگ‌های خردِ فرانت‌اندد — ✅ اعمال شد (دور ۳۲)
> count ژنراتورها per-kind؛ رنگ پای‌چارت از همان آرایهٔ فیلترشده؛ ساعت هفته فقط جلسات held/makeup گذشته؛ بازهٔ سال جلالی ±۸؛ توست ۵ ثانیه (قبلاً ۱۷ دقیقه!)؛ set-state-in-effect پیش‌نویس tasks-view. باقیمانده: error boundary صفحه‌ها و کش توکن بعد از خروج به مرحلهٔ ۳۰.
- **باگ‌ها:** `ai-view:970,991` — state مشترک count بین ژنراتورها (دورهٔ ۸ جلسه → مدت ۸ دقیقه!)؛ `charts.tsx:123 vs 130` — رنگ پای‌چارت با آرایهٔ unfiltered؛ `dashboard:38-42` — ساعت هفته شامل جلسات آینده؛ `schedule/page` و `student360/page` — بدون error boundary (crash = صفحهٔ سفید)؛ `client.ts:154-169` — کش توکن شاگرد بعد از خروج پاک نمی‌شود؛ `jalali-date-input:19` — بازهٔ سال فقط ±۳؛ `new-session:139-148` — deliverTask بدون publicBaseUrl؛ toast delay یک میلیون میلی‌ثانیه.
- **کارها:** اصلاح تک‌تک با آیتم‌های بالا.
- **معیار پذیرش:** تست دستی هر سناریو بعد از فیکس.
- **حجم:** متوسط.

### مرحله ۲۵ — AI: تایم‌اوت، بودجه، نگهداری — ✅ اعمال شد (دور ۳۱)
> withTimeout برای هر سه مودالیتی (بینایی ۱۸۰ث / TTS ۹۰ث هر دو مسیر 1214 / ASR ۱۲۰ث — الگوی race-تایمر aiCompleteRaw)؛ 401/کلید-باطل fail-fast در isTransient (استثنای «missing x-token» ترنزینت ماند)؛ reaper از دل checkBudget (هر ۵ دقیقه: pending قدیمی‌تر از ۱۵ دقیقه → error). جزء «deadline کلی زنجیرهٔ fallback»، prune زمانی AIConversation و تصمیم cost به دور بعد موکول شد.
- **باگ‌ها:** `ai.ts:444-456,508-522,566` — vision/TTS/ASR بدون تایم‌اوت (رکورد pending برای همیشه)؛ `392-408` — زنجیرهٔ fallback بدون deadline کلی (تا ~۲۰+ دقیقه)؛ `236-241` — 401 ترنزینت حساب می‌شود؛ `589-621` — reaper ندارد؛ `775-795` — AIConversation رشد بی‌کران؛ `AIJob.cost` ستون مرده؛ بودجه = شمارش ردیف.
- **کارها:** تایم‌اوت برای هر سه مودالیتی + AbortController؛ deadline کلی زنجیره؛ 401 → fail سریع؛ job نگهداری stale pending → error؛ prune زمانی؛ تصمیم cost (پر کردن از tokens یا حذف ستون).
- **معیار پذیرش:** هیچ درخواست AI بی‌کران آویزان نمی‌ماند؛ AIConversation قدیمی‌تر از N روز حذف می‌شود.
- **حجم:** متوسط.

---

## فاز ۵ — عملکرد و نگهداری داده (مراحل ۲۶ تا ۲۷)

### مرحله ۲۶ — N+1 و aggregateهای غلط — ✅ اعمال شد (دور ۳۱)
> N+1 مالی حذف شد (syncPackages دو کوئری گروهی + studentsFinanceBatch جدید: ~۷۰۰ کوئری → ~۱۰ با حفظ بیت‌به‌بیتِ منطق پوشش/نرخ/ledgerStart)؛ take:500 چارت درآمد/هزینه → پنجرهٔ شمسیِ صریح ۷ ماه؛ analytics: orderBy date:desc + مرتب‌سازی نزولی rowsByStudent (رفع باگ P0 «همه در خطر ریزش»)؛ parent-view: آمار از aggregate/count دقیق (نه سقف take:20)؛ report-card: گارد norm20 ضد NaN. جزء «تک‌کوئری beacon سینک» به دور بعد موکول شد.
- **باگ‌ها:** `finance.ts:264-307` — studentFinance ×N شاگرد (~۵ کوئری هرکدام) + درآمد از `take: 500` (ماه‌های سنگین از چارت می‌افتند)؛ `analytics/route.ts:77-80,146-147` — held[0] بدون orderBy = قدیمی‌ترین جلسه → همهٔ شاگردها «در خطر ریزش»!؛ `parent-view:26-29,73` — آمار والد از `take: 20` (plateau)؛ `sync.ts:150-170` — beacon هر ۵ ثانیه ۲۴ کوئری sequential؛ `report-card:74,98` — تقسیم بر maxScore=0 → NaN.
- **کارها:** groupBy ماه در SQL؛ orderBy date desc؛ _count/_sum والد؛ تک‌کوئری beacon؛ گارد maxScore.
- **معیار پذیرش:** زمان پاسخ finance/analytics نصف یا بهتر؛ چرتکهٔ ریزش واقعی.
- **حجم:** متوسط.

### مرحله ۲۷ — نگهداری جدول‌ها و فایل‌ها — ✅ اعمال شد (دور ۳۳)
> pruneGrowthTables روزانه در چرخهٔ نگهداری: AuditLog/AIJob/SubmissionHistory ۱۸۰ روز + BotOutbox ارسالی ۳۰ روز (BotEvent از قبل ۲۰۰۰ ردیف)؛ getSetting مقدار JSON خراب را لاگ می‌کند و دیگر کش نمی‌شود؛ پیوست با کلید لوکال در سینک دیگر بی‌صدا upsert نمی‌شود — در failures گزارش می‌شود تا فایل روی درایو برود. resolveDatabaseUrl از دور ۲۱ هشدار بلند دارد.
- **باگ‌ها:** `AuditLog` و `AIJob` بدون prune (`bot-stats:36-42` فقط BotEvent را ۲۰۰۰ نگه می‌دارد)؛ `storage.ts:122-150` — کلیدهای لوکال روی پیابر بی‌معنا (پیوست‌های شکسته بعد از سینک)؛ `db.ts:18-43` — resolveDatabaseUrl بی‌صدا DB دیگری انتخاب می‌کند؛ `settings.ts:14-21` — کش خطای JSON.parse.
- **کارها:** prune زمان‌بندشده؛ ممنوعیت سینک کلیدهای local؛ fail-loud مسیر DB؛ عدم کش خطای پارس.
- **معیار پذیرش:** رشد AuditLog مهار؛ پیوست شکسته بعد از سینک گزارش می‌شود.
- **حجم:** کوچک.

---

## فاز ۶ — بهداشت کد و انتشار (مراحل ۲۸ تا ۳۰)

### مرحله ۲۸ — حذف کد مرده (~۳۰۰-۲۷۰۰ خط) — ✅ اعمال شد (دور ۳۳؛ بخش اثبات‌پذیر)
> حذف: ui/chart.tsx (۳۵۴ خط، تنها dangerouslySetInnerHTML، صفر import) + studentChat (۹۲ خط، صفر صداکننده — helperهای زنده‌اش نگه داشته شدند) + pollTextKeyboard (مسیر متنی مردهٔ نظرسنجی)؛ handleWebhookUpdate قبلاً در دور ۲۹ حذف شده بود. ۹ کپی clipboard و AIJob.cost به مرحلهٔ ۲۹/تصمیم بعدی موکول (cost در sync.ts خوانده می‌شود — حذف ستون نیاز به مهاجرت اسکیما دارد).
- **کارها:** `ui/chart.tsx` (۳۵۴ خط، تنها `dangerouslySetInnerHTML` مخزن، بلااستفاده)، `handleWebhookUpdate`، `pollTextKeyboard`، `handleV5Media` استاب، `studentChat` + ۵ helper یتیمش در ai.ts (~۳۰۰ خط)، `AIJob.cost` (تصمیم مرحلهٔ ۲۵)، ۹ کپی clipboard → یک `copyText()`.
- **معیار پذیرش:** build سبز؛ grep «import از فایل‌های حذفشده» → صفر.
- **حجم:** کوچک.

### مرحله ۲۹ — یکپارچه‌سازی تکرارها و جداسازی ai.ts — ✅ اعمال شد (دور ۳۴)
> ai.ts تک‌پارچهٔ ۳۴۳۴ خطی به ۷ ماژول با مرز روشن تفکیک شد: ai/core (تنظیمات/بودجه) + ai/providers (فراخوانی مدل) + ai/memory (حافظه/زمینه) + ai/chat (گفتگوی استاد) + ai/generators (مولدها) + ai/scope (موتور محدوده) + ai/feedback (فیدبک روزانه) + barrel در ai.ts — همهٔ importهای `@/lib/ai` بدون تغییر کار می‌کنند؛ سه رشتهٔ «قاعدهٔ محدوده» کپی‌شده → ثابت واحد SCOPE_RULE_*؛ دایجست هفتگی دوبل (v5 + scheduler) → buildTeacherWeeklyDigestSummary مشترک؛ درخت منوی پنل استاد دوبل (v6 + telegram.ts) → teacherPanelButtons در bot-menu.
- **کارها:** چهار منوی استاد (telegram.ts:1258، bot-menu:159، v6:746، v5:861) → یک درخت صفحهٔ bot-menu؛ دو دایجست هفتگی (v5:1010 و scheduler:879) → یکی؛ scaffold مشترک SettingsCard برای ۱۳ کارت settings-view؛ تقسیم ai.ts (۳۴۵۹ خط) به ai-core / ai-scope / ai-feedback / ai-generators / ai-multimodal / ai-memory؛ قوانین scope دوبل → ثابت واحد.
- **معیار پذیرش:** رفتار ربات تغییری نکند (smoke test کامندها)؛ ai.ts به ۶ ماژول < ۸۰۰ خط.
- **حجم:** بزرگ.

### مرحله ۳۰ — اعتبارسنجی و تست مسیرهای بحرانی — ✅ اعمال شد (دور ۳۳+۳۴؛ کامل)
> دور ۳۳: throttling sync/push ۶۰/دقیقه؛ گیت viewer در UI (۱۴ دکمه در ۵ نما)؛ error boundary دو صفحه؛ clearStudentTokensCache بعد از خروج. دور ۳۴: zod روی بدنهٔ ۴ مسیر نوشتن (tasks/students/sessions/finance — api-schemas.ts با پیام‌های فارسی قبلی)؛ ۳۳ تست واحد سبز (تخصیص پکیج مالی به‌صورت هستهٔ خالص allocatePackageCoverage جدا و تست‌شده، جلالی، LWW با offset همتا، حضور، موتور محدودهٔ AI، اسکیماهای zod)؛ کشف و رفع باگ واقعی: جداکنندهٔ هزارگان فارسی/عربی (٬ ،) در مبلغ پرداخت نرمال نمی‌شد؛ تک‌کوئری beacon (مرحلهٔ ۲۶ باقیمانده): counts ۳۰→۱ + mutableState ۲۳→۱ + fingerprint ۲۰→۱ کوئری.
> throttling sync/push: ۶۰/دقیقه per-IP → 429 + retry-after (از rateLimit موجود)؛ گیت viewer در UI: useCanWrite بر پایهٔ currentTeacher.role — ۱۴ دکمهٔ حذف/نوشتن در ۵ نما پنهان می‌شوند (API از دور ۲۳ بسته بود)؛ error boundary برای صفحات schedule/student360 (برخلاف app.tsx مرز نداشتند)؛ clearStudentTokensCache بعد از خروج (توکن‌های شاگرد در Map ماژول‌سطحی می‌ماند و استاد بعدی همان تب به آن‌ها می‌رسید). باقیمانده: zod روی بدنهٔ APIها + تست‌های واحد + تک‌کوئری beacon.
- **کارها:** zod روی بدنهٔ APIهای نوشتن (شروع از tasks/students/sessions/finance)؛ whitelistهای enum باقی‌مانده؛ تست‌های واحد برای: محاسبات مالی (finance.ts)، LWW سینک، جلالی (jalali.ts)، حضور (attendance.ts)، claim آزمون؛ پاک‌سازی TODOهای ثبت‌شده در ممیزی؛ به‌روزرسانی README/docs.
- **معیار پذیرش:** `bun test` سبز + `bun run build` سبز + lint بدون خطای حیاتی.
- **حجم:** بزرگ.

---

## پیوست — مهم‌ترین باگ‌ها به ترتیب اثر کاربر

| # | شرح | فایل | فاز/مرحله |
|---|---|---|---|
| 1 | ساعت‌ها ۳.۵ ساعت جابجا، تاریخ یک روز پر می‌پرد | telegram.ts:2492, jalali.ts | ۱/۱ |
| 2 | بدهی/درآمد پکیج غلط برای همیشه | finance/route.ts:200 | ۱/۲ |
| 3 | فیدبک روزانهٔ شاگرد هرگز نمی‌رسد | diario.ts:235 | ۱/۶ |
| 4 | تغییر رمز ناممکن است | settings-view:2035 | ۱/۵ |
| 5 | سرقت کوکی مالک از بکاپ | backup/route.ts | ۱/۳ |
| 6 | شاگرد استاد دیگر با id قابل تغییر است | students/[id] | ۱/۴ |
| 7 | حضور و غیاب بین دو نمونه سینک نمی‌شود | sync.ts:661 | ۱/۸ |
| 8 | نرخ/تخفیف/XP بین دو نمونه واگرا | sync.ts:643 | ۱/۷ |
| 9 | تکلیف حذف‌شده دوباره ظاهر می‌شود | sessions/[id]:185 | ۱/۸ |
| 10 | همهٔ شاگردها «در خطر ریزش» نشان داده می‌شوند | analytics:147 | ۵/۲۶ |

**مجموع:** ۳۰ مرحله — برآورد: فاز ۱ (~۵ جلسهٔ کاری)، فاز ۲ (~۷)، فاز ۳ (~۶)، فاز ۴ (~۶)، فاز ۵ (~۳)، فاز ۶ (~۵).

> قانون اجرا: در هر مرحله «تحلیل → فیکس → وریفای معیار پذیرش → کامیت → push»؛ گزارش کوتاه هر مرحله در همین فایل تیک می‌خورد.
