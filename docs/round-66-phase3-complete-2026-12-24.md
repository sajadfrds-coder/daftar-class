# دور ۶۶ — «فاز ۳ نقشهٔ ۱۰۰ کامل»: خطاهای استاندارد، N+1 تحلیلی‌ها، محدودهٔ teacher

- **تاریخ:** ۳ دی ۱۴۰۵ (2026-12-24) — استقرار ساعت ~۲۲:۳۰ تهران
- **درخواست کاربر:** «یک اپگرید فوق فوق فوق ینگین بده با تمام سهمیه ات» (ادامهٔ مستقیمِ همان درخواستی که دور ۶۵ را ساخت)
- **ادامهٔ نقشه:** دور ۶۵ «باقی فاز ۳ (۲۱/۲۴/۲۵/۲۶/۲۸/۳۰) برای دور بعد» را وعده داده بود — این دور همان وعده را وفا می‌کند + یک باگ زندهٔ همان روز (BACKUP_DIR).

---

## ۰) زمینهٔ عملیاتی همان روز (قبل از کد)

- بازیافت سندباکس ۰۱:۱۴ (شنگهای) → `db/custom.db` به دادهٔ نمونه برگشت؛ دور ۶۵ بازیابی دستی + خود-بازیابی + اسنپ‌شات ۳۰دقیقه‌ای دو-مکانی را ساخت و مستقر کرد (پینگِ پیش از این دور: `ok:true, bot.configured, queue:0, snaps:6, tmpSnaps:2`).
- **یافتهٔ زندهٔ جدید این دور:** استقرارِ دور ۶۵ با `cwd=.next/standalone` اجرا شده بود و `BACKUP_DIR` از `process.cwd()` ساخته می‌شد → JSON-های `auto-*.json` داخلِ بیلدآرتیفکت (`.next/standalone/db/backups`) می‌نشستند و هر rebuild پاکشان می‌کرد؛ `auto-2026-12-23.json` همان روز عملاً زائل شد. رفع در §۴.

## ۱) مرحلهٔ ۲۶ — محدودهٔ دادهٔ نقش teacher در analytics (نشت بین اساتید)

- **باگ:** `getAnalyticsDashboard()` و `predictDropout()` فقط با گارد `teacherOnly` محافظت بودند اما **هیچ scoping نداشتند** — استادِ عادی در آموزشگاهِ چنداستادی، آمار و ریسکِ «شاگردهای همهٔ اساتید» (با نام و جزئیات) را می‌دید؛ کش هم تک‌تونِ بی‌کلید بود.
- **رفع:** هر دو امضای `scope` گرفتند (`DashboardScope` / `DropoutScope`)؛ فیلتر مالکیت روی **همهٔ** پرس‌وجوها (شمارش‌ها، سینک رابطه‌ای `student→teacher`، نمرات، تحویل‌ها، متن روزانه، روند ماهانه/هفتگی، سطح‌ها)؛ **کش بر دامنه** (الگوی `teacher-report`)؛ مسیرهای API با `teacherContext`: غیرمالک → `ctx.id`، مالک/ربات → نمای کل.

## ۲) مرحلهٔ ۲۵ — N+1 در analytics و report-card

| محل | قبل | بعد |
|---|---|---|
| dropout-predictor | به‌ازای هر شاگرد: `gradeEntry.findMany` (take 5) + `submission.findFirst` → **۲N+1** | دو پرس‌وجوی دسته‌ای (`studentId IN` / `taskId IN` + نگاشت taskId→studentId) + برش در حافظه — خروجی همان |
| teacher-report | `attendanceStatsFor(s.id)` در topStudents و atRiskStudents → **۲N** | `attendanceStatsBatch(ids)`: یک findMany مرتب نزولی + بازتولید دقیقِ همان منطق (۱۰ جلسهٔ اخیر held/makeup، فقط غیبت‌های ثبت‌شده، بی‌ثبتی = ۱۰۰) |
| analytics-dashboard | `groupBy(level)` سپس به‌ازای هر سطح یک `findMany` با includeهای سنگین | یک findMany واحد + گروه‌بندی/میانگین در حافظه |
| روند ماهانه/هفتگی | حلقه‌های کراندار (۶×۴ و ۸×۴ پرس‌وجو) — ثابت و پشت کش ۱۰دقیقه‌ای | دست‌نخورده (کران‌دار، نه N+1ِ وابسته به N شاگرد) |

## ۳) مراحل ۲۱/۲۴/۲۸/۳۰ — استانداردسازی خطا + لاگ ساخت‌یافته

- **دروازهٔ مرکزی ارتقا یافت** (`rbac.ts`): `errorResponse(e, { scope, fallback, extra })` — HttpError→کد وضعیتِ خودش (نه ۵۰۰یِ همه‌جا)، P2002→409 / P2003→400 / P2025→404، پیام فارسی استاندارد یا fallbackِ خودِ مسیر، `extra` برای فیلدهای هم‌نشین (`ok:false` مسیرهای سینک)، همهٔ شاخه‌ها `no-store`.
- **لاگ ساخت‌یافته (۳۰):** `logApiError(scope, e)` — یک خطِ JSON قابل‌گرِپ در run.log: `{"t","lvl":"error","src":"api","scope","err","code","frame"}` — جایگزینِ `console.error` با شیء خام.
- **کدومد مکانیکی** (`scripts/round66-codemod.py`): ۱۰ نقطهٔ «`error: e.message خام`» در ۸ فایل (sync/status، sync/push، class-calendar×2، smart-reminders×3، advanced-reminders×2، system/search، system/export) → `errorResponse` با scopeِ استنتاجی از متد و مسیر.
- **دستی:** سه مسیر تحلیلی بازنویسی کامل (دامنه + دروازهٔ خطا)؛ `analytics` و `report-card` با fallbackِ فارسی خودشان؛ **۴۰۱ استاندارد** (`«برای این کار باید وارد شوی» + loginRequired`) در report-card هم‌قاموسِ rbac — وریفای زنده: هر سه مسیر بدون کوکی همین شکل را برمی‌گردانند (۴۰۱).
- **باقی‌ماندهٔ مستند:** ~۱۱ سایتِ شکلِ `const message = e instanceof Error…` (درایو/یوتیوب/SMTP/بکاپِ POST — پیام‌های اختصاصی مسیرند اما خام) و مسیر تشخیصیِ egress-check — برای دور بعد.

## ۴) باگ همان‌روز — BACKUP_DIR دنبال دیتابیس، نه cwd

`autobackup.ts`: `path.join(process.cwd(), 'db', 'backups')` → `path.join(path.dirname(databaseFilePath()), 'backups')` — هم‌قاموسِ `snapshotSqlite`؛ JSON-ها دیگر گروگانِ cwd/بیلد نیستند.

## ۵) قفل‌ها (۳۲۳ تست — مجموع از ۳۰۹ دور ۶۵)

`round66-phase3.test.ts` (۱۴ تست):
- **رفتاری (۴):** errorResponse (HttpError→۴۰۴/no-store؛ نگاشت پرایسما؛ fallback؛ extra) + logApiError (خطِ JSON با scope/code/err).
- **سورس — دامنه (۲):** امضا/فیلتر/کشِ بر دامنه در دو ماژول + سیم‌کشی `ctx.role === 'owner' ? null : ctx.id` در دو مسیر.
- **سورس — N+1 (۳):** حلقهٔ شاگردانِ ریزش بدون `await db.`؛ حذف `attendanceStatsFor` و وجود batch؛ حذف حلقهٔ per-level/`groupBy` داشبورد.
- **سورس — استاندارد خطا (۴):** هیچ `error: e instanceof Error ? e.message` در هیچ route.ts (جز egress-check تشخیصی)؛ شکل ok:false سینک‌ها؛ fallbackهای analytics/report-card؛ ۴۰۱ استاندارد.
- **سورس — BACKUP_DIR (۱).**

## ۶) گیت‌ها و استقرار

| گیت | نتیجه |
|---|---|
| tsc --noEmit | سبز |
| eslint . --max-warnings 0 | سبز |
| bun test | **۳۲۳/۳۲۳** |
| next build (standalone) | سبز |
| استقرار (bun + TELEGRAM_POLL_DISABLED=1، دستور استاندارد نگهبان با cwd=/home/z/my-project) | پینگ: `ok:true, db:true, bot.configured:true, blind:false, queue:0` + بوتِ زمان‌بندها در run.log + ۴۰۱ استانداردِ هر سه مسیر تحلیلی وریفای زنده |

## ۷) وضعیت فازها پس از این دور

- **فاز ۳ نقشهٔ ۱۰۰: کامل** (۲۱…۳۰ همگی ✓ — ۲۲/۲۳/۲۹ از دورهای قبل، شش قلم این دور).
- بعد: **فاز ۴ (۳۱–۴۰) — دیباگ ربات تلگرام** (بازسازی telegram.ts، صف outbox با backoff، …).
