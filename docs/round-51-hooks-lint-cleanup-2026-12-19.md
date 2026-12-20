# دور ۵۱ — پاک‌سازیِ lint: شش خطای hooks + چهار directive بی‌استفاده صفر شد (2026-12-19)

## بدهی و زمینه

گزارش دور ۵۰ گفت lint کل مخزن ۱۳ خطای از‌قبل‌موجود دارد و تا پاک نشود، گیتِ lint در CI از روز اول قرمز می‌شود. پیش از این دور:

- `bae80c7` سه خطای `require()` در دو تست قدیمی را رفع کرد،
- `054e4f0` پنج خطای `bot-tools-card.tsx` را (جابه‌جایی ترتیب declaration + قفل موضعی) رفع کرد.

این دور ۶ خطا + ۴ هشدارِ باقی‌مانده را صفر کرد تا **CI بتواند از روز اول سبز باشد**.

## شش خطا — «setState درونِ افکت» (react-hooks/set-state-in-effect؛ قواعد جدید eslint-config-next 16 / react-hooks v6)

### دو رفعِ واقعی (بدون هیچ سرکوبی)

- **`src/hooks/use-mobile.ts`** — به‌جای افکتِ mount + setState، الگوی رسمیِ «شاید به افکت نیاز نداشته باشید» پیاده شد: `useSyncExternalStore` روی مدیاکوئریِ پهنا. اسنپ‌شات سرور `false` است (مثل رفتار سابق در SSR) و مرورگر بعد از هیدریشن مقدار واقعی را می‌گیرد — حتی بدون فلشِ چیدمان، چون اولین رندرِ مرورگر مقدار واقعی را می‌خواند. افکت و `setIsMobile` کلاً حذف شدند.
- **`src/components/teacher/student-360-view.tsx`** — مقداردهیِ پیش‌فرضِ «اولین شاگرد» از افکت به **تنظیم حالت در حین رندر** منتقل شد (الگوی رسمی react.dev برای استخراج مقدار از داده): با فلگِ `defaultPicked`. افکت حذف شد و `useEffect` از import هم رفت. تفاوتِ رفتاریِ یگانه (مستندشده): اگر فهرست شاگردها خالی بیاید و بعد پُر شود، پیش‌فرض همان اولین بارِ پُرشدن قفل می‌شود — مثل قبل، ولی بدون حلقه‌ی افکت.

### پنج قفلِ موضعی با توضیح — برای الگوهای متعارفِ بی‌جایگزین (طبق الگویِ خودِ دورِ `054e4f0`)

- **`src/components/ui/carousel.tsx`** — همگام‌سازیِ اولیهٔ دکمه‌های قبلی/بعدی با api هنگام mount؛ کدِ رسمیِ shadcn و تنها منبعِ مقدار، apiِ emblaست.
- **`src/components/student/student-view.tsx` ×۲** — زبانِ ذخیره‌شده از `localStorage` فقط پس از mount خوانده می‌شود (lazy-initializer با SSR/hydration ناسازگار است)؛ و شمارِ صفِ آفلاین فقط پس از mount از IndexedDB معلوم می‌شود.
- **`src/components/teacher/qr-dialog.tsx`** — بازنشانی وضعیت دیالوگ با تغییرِ student (الگوی reset-on-prop) پیش از تولیدِ QR تازه.
- **`src/components/teacher/chat-dialog.tsx`** — همان الگوی reset-on-prop در چت (بازنشانی پیش از بارگذاری پیام‌های شاگردِ تازه).

## چهار هشدار — directiveهای بی‌استفاده حذف شدند

قواعدِ نسخهٔ تازه دیگر روی این خط‌ها چیزی گزارش نمی‌کردند و directiveها مرده بودند: `export/route.ts`، `student-extras.tsx`، `student-view.tsx`، `qr-dialog.tsx`.

## گیتِ lint سختگیرانه‌تر شد

`package.json`: `"lint": "eslint ."` → `"lint": "eslint . --max-warnings 0"` — از این پس نه‌فقط خطا بلکه **هشدارِ تازه** هم گیت را قرمز می‌کند؛ پوسیدگیِ تدریجیِ lint مسدود شد. (این همان چیزی است که `ci.yml` اجرا می‌کند: `bun run lint`.)

## بازگردانیِ دو واژهٔ کامنتِ `route.ts`

push دور ۵۰ از طریق API (که متن فایل را بازنویسی می‌کند) دو واژهٔ کامنت را جابه‌جا کرده بود؛ این دور به متنِ اصلیِ پیش از push بازگشت: «دست می‌زند» → «دست می‌کند» و «همگرا می‌شود» → «همگرا می‌کند». (mode فایل هم 755→644 شد که با ابزارهای API قابل بازگشت نیست؛ برای فایلِ route-source بدون هیچ اثر عملی.)

## قفل رگرسیون — `src/lib/__tests__/round51-lint.test.ts` (۳ تست)

1. **eslint با `--max-warnings 0` روی هر ۸ فایلِ پاک‌شده** — باید برای همیشه صفر خطا/هشدار بمانند (حدود ۴.۵ ثانیه).
2. **use-mobile واقعاً مهاجرت کرده** — `useSyncExternalStore` دارد و دیگر `setIsMobile`/`useEffect` ندارد (نه سرکوب).
3. **قفل‌های موضعی دقیقاً ۵ تا و همه با توضیح** — شمارشِ `eslint-disable…set-state-in-effect --` در carousel/student-view/qr-dialog/chat-dialog قفل شد؛ قفلِ بی‌توضیح ممنوع.

## تأیید

- `bun run lint` (eslint . --max-warnings 0): **۰ خطا، ۰ هشدار** — سبز
- `tsc --noEmit` — سبز
- `bun test`: **۹۹ تست** (۹۶ قبلی + ۳ قفلِ این دور) — سبز
- `next build` (استندالون) — سبز

## تغییر فایل‌ها

- `src/hooks/use-mobile.ts` — بازنویسی با useSyncExternalStore
- `src/components/teacher/student-360-view.tsx` — حذف افکتِ پیش‌فرض؛ تنظیم حالت در حین رندر
- `src/components/ui/carousel.tsx`، `src/components/student/student-view.tsx`، `src/components/teacher/qr-dialog.tsx`، `src/components/teacher/chat-dialog.tsx` — ۵ قفل موضعیِ مستندشده
- `src/components/student/student-extras.tsx`، `src/app/api/export/route.ts`، student-view، qr-dialog — حذف directiveهای بی‌استفاده
- `src/app/api/realtime/route.ts` — بازگردانی دو واژهٔ کامنتِ اصلی
- `package.json` — گیتِ lint با `--max-warnings 0`
- `src/lib/__tests__/round51-lint.test.ts` (جدید) — ۳ قفل

## رِبیسِ میان‌دور (مهم)

در حینِ push این دور، دورِ ۴۵ چت (`954b1e9` — فایل‌های تازهٔ `chat-dialog.tsx` و مسیرهای chat) روی main نشست؛ رِبیس تمیز بود (تغییرها در نواحیِ جدا). همان یک خطای تازهٔ set-state-in-effect در `chat-dialog.tsx:129` هم با همان الگویِ این دور (قفلِ موضعیِ reset-on-prop با توضیح) صفر شد — پس این دور عملاً ۶ خطای از‌قبل‌موجود + ۱ خطای تازهٔ میان‌دور را پاک کرد.

## گام بعدی

`ci.yml` هنوز push نشده (اپِ وصل‌شده اجازهٔ نوشتن در `.github/workflows/` ندارد؛ اسکریپتِ `scripts/add-ci-workflow.sh` باید یک‌بار محلی اجرا و push شود). حالا که lint/typecheck/test/build همگی سبزند، **CI از روز اول سبز می‌شود**.
