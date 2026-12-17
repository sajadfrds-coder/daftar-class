# دور ۳۲ — دیباگ کامل: مقاومت سینک، بکاپ اتمیک، ایمنی UI (۲۰۲۶-۱۲-۱۷)

> ادامهٔ `AUDIT-ROADMAP.md` — این دور مراحل **۱۸، ۱۹، ۲۳، ۲۴** را می‌بندد،
> باقیمانده‌های دور ۳۱ را تمام می‌کند، و مرحلهٔ ۲۰ را که upstream کامل کرده بود
> تأیید و تیک می‌زند. هر فیکس با شاهدِ کد و «چرا»ی دقیق.

## ۰) کشف جانبی: بیلد main بعد از کامیت مرحلهٔ ۱۷ خراب بود

کامیت upstream مرحلهٔ ۱۷ هفت مدل (StudentGroup/GroupMember/StudentNote/
TaskAttachment/TaskTemplate/TaskEdit/AIConversation) را به `SYNC_UPDATED_AT_TABLES`
و LWW برد ولی `prisma generate` اجرا نشده بود → **۲۸ خطای TS2322/TS2353** روی
`src/lib/sync.ts` (کلاینت تولیدشده `updatedAt` را نمی‌شناخت). با `prisma generate`
درست شد — این یعنی هر CI/بیلد بعد از آن کامیت fail می‌شد.

## ۱) مرحلهٔ ۱۸ — مقاومت سینک

### ۱-۱) لایهٔ امضای HMAC ساخته شده بود ولی به گیرنده وصل نبود (P0 امنیتی)
`sync/push/route.ts` هنوز فقط `x-sync-secret` قدیمی (webhookSecret تلگرام) را
چک می‌کرد؛ فرستنده `buildSyncAuthHeaders` (امضا + timestamp + nonce) می‌ساخت
که سمت receive **هرگز بررسی نمی‌شد** — یعنی push قابل replay و وابسته به رازی
که باید چرخش بیاید. فیکس: route حالا از `verifySyncPushAuth` واحد استفاده
می‌کند (امضای HMAC ترجیحی + مسیر گذار legacy که با `DK_SYNC_ALLOW_LEGACY=0`
بسته می‌شود)؛ 401 با کد دقیق (`bad-signature`/`replayed`/`stale-timestamp`…).

### ۱-۲) سقف سایز payload
`syncMaxBodyBytes()` (helper دور ۲۳) هیچ مصرف‌کننده‌ای نداشت. حالا body با
`request.text()` خوانده و از سقف (۲۵MB پیش‌فرض، env `DK_SYNC_MAX_BYTES`)
بیشتر باشد → **413** با پیام راهنما.

### ۱-۳) نسخهٔ payload سفت بود
route فقط `v===14||v===15` می‌پذیرفت → بالا‌بردن نسخهٔ فرستنده، گیرنده را
فوراً می‌شکست. `SyncPayload.v` به `number` باز شد؛ گیرنده `v>=14` را
اعمال می‌کند و `ingestSyncPush` خودش LWW/onlyNew هر نسخه را می‌فهمد.

### ۱-۴) seed check-then-act
دو درخواست/پروسهٔ هم‌زمان دیتای دمو **دوبل** می‌ساختند. حالا: `create`
با کلید یکتای `seeded` = claim اتمیک (بازنده P2002 می‌گیرد)؛ شکستِ seed =
پس‌دادن claim تا بوت بعدی دوباره بتواند.

### ۱-۵) مواردی که بررسی شد و از قبل حل بود
partial-apply + `failures` در ACK (دور ۲۳)؛ prune سنگ‌مزار با TTL ۱۸۰ روز
(فاز ۲/۱۶)؛ جبران کجی ساعت همتا با Date header (دور ۶)؛ fallback relay فقط
با `relayUrl` تنظیم‌شده + `TELEGRAM_POLL_DISABLED` (شاخهٔ default فقط در حالت
cloud فعال است).

## ۲) مرحلهٔ ۱۹ — بکاپ: پوشش، قفل، اتمیک

| باگ | فیکس |
|---|---|
| `writeFile` مستقیم روی فایل نهایی — کرش وسط نوشتن = JSON نیمه‌کاره که بعداً restore می‌شود | temp + `rename` (اتمیک روی همان filesystem) |
| دو مسیر فراخوانی هم‌زمان (زمان‌بند + `/api/data`) بدون قفل — یکی نسخهٔ نیمهٔ دیگری را می‌پوشاند | قفل روی `globalThis.__dkAutoBackupRunning`؛ بازنده با log رد می‌شود |
| `restoreFromSnapshot` اسنپ‌شات را بی‌چک روی DB زنده کپی می‌کرد — اسنپ‌شاتِ خودش خراب = «بازیابی» به فایل خراب دیگر | `snapshotHealthy()`: PrismaClient جدا با datasource به فایل اسنپ‌شات، `PRAGMA quick_check(1)`؛ فقط «ok» پذیرفته می‌شود |

پوشش جداول: JSON بکاپ از دور ۲۰ به بعد scheduled دارد؛ اسنپ‌شات sqlite
(VACUUM INTO) هم هر ۶ ساعت همهٔ ۴۵ جدول را دارد — پوشش کامل است، مشکل فقط
اتمیک بودن restore/write بود.

## ۳) مرحلهٔ ۲۰ — تأیید و تیک

Upstream کامل کرده بود: `Payment`/`Package` → `onDelete: Cascade` هم‌سا با
کامنت؛ حذف در `$transaction` با `entombStudentCascadeTx` + سنگ‌مزارِ همهٔ
فرزندان بدون-FK (`purgeStudentNonFkChildren`)؛ مسیر v6 هم همان پروتکل.
تیک خورد.

## ۴) باقیمانده‌های دور ۳۱ (وعده‌شده در سند دور ۳۱)

- **تکلیف تکرارشونده دوبل:** دو نمونهٔ زمان‌بند هر دو `findFirst` خالی
  می‌دیدند و هر دو نسخهٔ هفته را می‌ساختند → claim اتمیک با
  `claimSettingFlag('recurring:<masterId>:<تاریخ جلالی وقوع>')`.
- **رکورد تمرین مسابقه‌ای:** read-then-write → CAS با
  `updateMany({ recordPracticeMin: prev })`؛ پیام تبریک فقط برای برنده.
- **prune AIConversation:** append-only بود و بی‌سقف می‌رسید → در reaper
  موجود (از دل `checkBudget`، هر ۵ دقیقه) حذف ردیف‌های قدیمی‌تر از ۹۰ روز
  (پنجرهٔ سینک ۶۰ روز + ۳۰ روز حاشیه).

## ۵) مرحلهٔ ۲۳ — تأیید عملیات مخرب در UI

هوک واحد `useConfirmAction` + `CONFIRM_TEXTS` (فارسی، per-عملیات):
`src/components/confirm-action.tsx`. اعمال روی **۱۳ دکمه** در ۵ نما:
- finance-view: حذف پرداخت / پکیج / هزینه (پول!)
- exams-view: حذف آزمون / سؤال / نمره
- academy-view: حذف استاد / گروه / ردیف انتظار + **گیت ارتقا به owner**
  (Select قبل از `set_role: owner` تأیید می‌گیرد)
- resources-view: حذف منبع
- tasks-view: حذف تکلیف (با تاریخچهٔ تحویل)

## ۶) مرحلهٔ ۲۴ — باگ‌های خرد فرانت

| باگ | فیکس |
|---|---|
| ai-view: یک `count` مشترک بین همهٔ ژنراتورها — «۸ جلسهٔ» دوره می‌شد «۸ بازیکن»، مدت ۶۰ دقیقه‌ای می‌شد ۶۰ تمرین | state per-kind با پیش‌فرض معنادار (جلسه ۶۰ / دوره ۸ / بازی ۴ / عادی ۵) |
| charts: Pie از `data.filter` ولی Cellها از `data` کامل — با اولین دستهٔ صفر همهٔ رنگ‌ها جابه‌جا | یک `visible` مشترک + key معنادار |
| dashboard: «ساعت تدریس این هفته» جلسات آینده و لغو را هم با duration می‌شمارد | فقط `held`/`makeup` گذشتهٔ ۷ روز |
| jalali-date-input: بازهٔ سال فقط ۵ سال | ±۸ سال (۱۷ گزینه) |
| use-toast: `TOAST_REMOVE_DELAY = 1000000` — توست ۱۷ دقیقه می‌ماند و با LIMIT=1 توست بعدی جایگزین نمی‌شد | ۵ ثانیه (استاندارد shadcn) |
| tasks-view (کشف جانبی، خطای eslint موجود روی main): setStateهای همگام در effect | خواندن پیش‌نویس همان‌جا، اعمال state در `queueMicrotask` |

## وریفای

- `bunx prisma generate` → کلاینت هم‌سا با اسکیمای مرحلهٔ ۱۷
- `bunx tsc --noEmit` → **صفر خطا** (شامل رفع ۲۸ خطای pre-existing upstream)
- `bunx eslint` روی هر ۱۹ فایل تغییریافته → **صفر خطا/هشدار**

## فایل‌های تغییریافته

`src/app/api/sync/push/route.ts` · `src/lib/sync.ts` · `src/lib/seed.ts` ·
`src/lib/autobackup.ts` · `src/lib/db.ts` · `src/lib/scheduler.ts` ·
`src/lib/telegram.ts` · `src/lib/ai.ts` · `src/components/confirm-action.tsx` (جدید) ·
`finance-view` · `exams-view` · `academy-view` · `resources-view` · `tasks-view` ·
`ai-view` · `dashboard` (در `src/components/teacher/`) ·
`src/components/jalali-date-input.tsx` · `src/components/charts.tsx` ·
`src/hooks/use-toast.ts`
