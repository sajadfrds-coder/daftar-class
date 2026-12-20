# دور ۵۴ — بستنِ خطِ CI: workflowِ کاملِ شش‌گیت + همگام‌سازیِ اسکریپت (2026-12-20)

## بدهیِ قدیمی

از دورهای امنیتیِ اولیه قرار بود گیتِ CI روی مخزن فرود بیاید؛ حتی اسکریپتِ `scripts/add-ci-workflow.sh` از قبل ساخته شده بود. اما دو مانع:

1. **مجوزِ Workflows**: اپِ OAuthِ متصل به دستیار اجازهٔ نوشتن در `.github/workflows/` ندارد (این مجوز فقط از سمت سازندهٔ اپ فعال می‌شود)، پس push از طریقِ API هرگز برای این مسیر کار نمی‌کند و فایل باید محلیاً ساخته و توسط خودِ مالکِ مخزن push شود.
2. **workflowِ ناقصِ اسکریپت**: heredocِ اسکریپت فقط سه گیت داشت — `prisma generate`، `tsc --noEmit`، `lint` — بدون `bun test` و بدون `bun run build`. یعنی حتی اگر اجرا می‌شد، CI از شکستنِ تست‌ها و شکستنِ build چشم‌پوشی می‌کرد.

## فیکس

### ۱) `.github/workflows/ci.yml` (جدید) — هر شش گیت، به ترتیب

```
bun install --frozen-lockfile → bun run db:generate → bunx tsc --noEmit
→ bun run lint → bun test → bun run build
```

- تریگرها: `push` روی `main` + همهٔ `pull_request`ها؛ با `concurrency` تا هر push تازه، اجرای قبلی را لغو کند (صرفهٔ مینِتِ رایگان).
- `env: TZ: Asia/Tehran` روی کلِ job — اپ و اسکریپت‌های dev/start همیشه با تهران کار می‌کنند؛ تست‌های تاریخ/پول (دورهای ۴۶ و بعد) نباید روی CI با UTC نشکنند.
- `bun run lint` خودش با `--max-warnings 0` بسته شده (دورِ ۵۱) — پس CI همان گیتِ سخت‌گیرانهٔ محلی را اجرا می‌کند.
- `timeout-minutes: 20` و runner `ubuntu-latest`.

### ۲) همگام‌سازیِ `scripts/add-ci-workflow.sh`

heredocِ اسکریپت عیناً همان `ci.yml` شد (شش گیت + TZ + concurrency). اسکریپت مثل قبل no-op است وقتی فایل موجود باشد — حالا بیشترِ اهمیتش «نسخهٔ مرجع» بودن است.

### ۳) مسیرِ فرودِ فایل روی مخزن

فایل مستقیماً در مخزن فرود میآید. اگر روزی push از طریقِ API به‌خاطر مجوزِ Workflows رد شد، جبرانش یک دستور است: `bash scripts/add-ci-workflow.sh && git push` — اسکریپت وقتی فایل موجود باشد no-op است و heredocِاش عیناً همین ci.yml است.

## قفلِ رگرسیون — `src/lib/__tests__/round54-ci.test.ts` (۲ تست)

1. **ci.yml شش گیت را به‌ترتیب دارد** — ترتیبِ گیت‌ها بخشی از قرارداد است (مثلاً lint باید پس از tsc بیاید و build در انتها باشد)؛ به‌علاوه تریگرِ `push/main` + `pull_request`، `TZ: Asia/Tehran`، نبودنِ باگِ `branches: ain]`، و بسته‌بودنِ همهٔ `${{` در همان خط.
2. **heredocِ اسکریپت == ci.yml** — مقایسهٔ کاملِ رشته‌ای؛ اگر کسی در آینده یکی را تغییر دهد و دیگری را نه، تست قرمز می‌شود. یعنی اسکریپت دیگر نمی‌تواند workflowِ ناقصِ سه‌گیت تولید کند.

## صحت‌سنجی

- `bun run lint` (eslint . --max-warnings 0): سبز
- `bunx tsc --noEmit`: سبز
- `bun test`: **۱۱۲ تست** (پس از ادغام با دورِ مالکِ `5c9e4be` + ۲ قفلِ این دور) — سبز
- `bun run build`: سبز

## تغییر فایل‌ها

- `.github/workflows/ci.yml` (جدید) — workflowِ کاملِ شش‌گیت
- `scripts/add-ci-workflow.sh` — همگام‌سازیِ heredoc با ci.yml + به‌روزرسانیِ پیامِ کامیت
- `src/lib/__tests__/round54-ci.test.ts` (جدید) — ۲ قفلِ این دور
- `docs/round-54-ci-pipeline-2026-12-20.md` (جدید) — همین سند
