# ارتقای اساسی — Major Upgrade

## ماژول‌های جدید

### ۱) core.ts — زیرساخت هسته (۳۵۲ خط)
- **RateLimiter**: محدودیت نرخ با sliding window
- **retry**: تلاش مجدد با backoff نمایی + jitter
- **withTimeout**: سقف زمانی
- **measure + getMetrics**: سنجش کارایی هر عملیات (avg/min/max/error-rate)
- **auditLog**: ممیزی همهٔ تغییرات در جدول AuditLog موجود
- **batchCreate**: درج گروهی اتمیک
- **healthCheck**: سلامت دیتابیس + حافظه + uptime
- **CircuitBreaker**: قطع خودکار سرویس خطادار

### ۲) search.ts — جستجوی سراسری (۱۲۷ خط)
- جستجو در: شاگردها، تکالیف، جلسات، منابع، جزوه‌ها
- با یک query در همهٔ موجودیت‌ها
- خروجی یکپارچه

### ۳) data-export.ts — خروجی داده (۲۰۹ خط)
- **CSV + JSON** برای: شاگردها، جلسات، تکالیف، پرداخت‌ها
- **Full Backup**: کل دیتابیس در یک JSON
- Escape صحیح CSV (کاما، نقل قول، خط جدید)
- تا ۵۰۰۰ رکورد

### ۴) API Endpoints
| مسیر | توضیح |
|---|---|
| `GET /api/system/health` | سلامت + متریک + breaker |
| `GET /api/system/search?q=...` | جستجوی سراسری (rate limited) |
| `GET /api/system/export?type=...&format=csv` | خروجی CSV/JSON دانلود |
| `GET /api/system/metrics` | متریک‌های عملکرد |
| `DELETE /api/system/metrics` | ریست متریک |

## بهبود ماژول‌های موجود
- attendance.ts: +auditLog (ممیزی هر تغییر وضعیت حضور)
- class-calendar.ts: +auditLog (ممیزی هر تغییر وضعیت جلسه)

## استفاده

### Rate Limiting
```ts
import { rateLimit } from '@/lib/core'

const rl = rateLimit(`myKey:${userId}`, 30, 60_000)
if (!rl.allowed) return error
```

### Retry
```ts
import { retry } from '@/lib/core'

const data = await retry(() => fetchExternalApi(), {
  maxRetries: 3,
  baseDelayMs: 500,
})
```

### Circuit Breaker
```ts
import { circuitBreaker } from '@/lib/core'

const result = await circuitBreaker('external-api', () => callApi(), {
  threshold: 5,
  resetTimeoutMs: 60_000,
})
```

### Metrics
```ts
import { measure, getMetrics } from '@/lib/core'

const result = await measure('my-operation', () => doWork())
const all = getMetrics() // { avgMs, errorRate, ... }
```
