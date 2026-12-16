# قابلیت‌های تکمیلی — Extra Features Pack

## قابلیت‌ها (۱۰ مورد)

### ۱) کارنامهٔ دوره‌ای (Report Card)
- خلاصهٔ کامل شاگرد در یک دوره (حضور، تکالیف، نمرات، XP، زنجیره)
- توصیهٔ خودکار بر اساس عملکرد
- خروجی تلگرام + JSON

### ۲) ماتریس شایستگی (Competency Matrix)
- ردیفن / نوشتن / صحبت / شنیدن / گرامر / واژگان
- نمرهٔ هر مهارت + سطح CEFR
- سطح کلی

### ۳) پیگیری برنامهٔ درسی (Curriculum Tracker)
- کدام درس‌ها تدریس شده
- نرخ پوشش
- فهرست جزوه‌ها با وضعیت

### ۴) اهداف یادگیری (Goals Tracker)
- ایجاد هدف شخصی برای شاگرد
- پیگیری پیشرفت (۰-۱۰۰٪)
- پیام تبریک خودکار هنگام تکمیل

### ۵) اطلاع‌رسانی گروهی (Bulk Notification)
- پیام به همه / سطح / فعال‌ها
- تلگرام + ایمیل + هر دو
- ضد فلود

### ۶) پیشنهاد گروه مطالعه (Study Group Recommender)
- جفت‌بندی هوشمند بر اساس سطح + XP
- جفت قوی+ضعیف برای کمک متقابل
- جفت هم‌سطح برای تمرین گفتاری

### ۷) یادآور پرداخت هوشمند (Payment Reminder)
- شاگردهای بدهکار با پرداخت معوق
- یادآور به شاگرد + والد
- ضد اسپم (هر ۳ روز یک‌بار)

### ۸) خلاصهٔ پایان ترم (End-of-Term Summary)
- کل شاگردها، فعال، جدید، ریزش
- جلسات، ساعات تدریس، نرخ حضور
- میانگین نمره، درآمد، بدهی
- شاگردهای برتر + در معرض ریزش

### ۹) گواهی پایان دوره (Certificate)
- نام، سطح، دوره، تاریخ، ساعات، نمره
- شناسهٔ یکتا
- خروجی تلگرام

### ۱۰) API کامل
- GET + POST برای همهٔ قابلیت‌ها

## API
```
GET /api/extra-features?action=report_card&studentId=<id>&format=telegram
GET /api/extra-features?action=competency&studentId=<id>
GET /api/extra-features?action=curriculum&studentId=<id>
GET /api/extra-features?action=goals&studentId=<id>
GET /api/extra-features?action=study_groups
GET /api/extra-features?action=term_summary&format=telegram
GET /api/extra-features?action=certificate&studentId=<id>&format=telegram
GET /api/extra-features?action=payment_reminders
POST /api/extra-features { action: 'create_goal', studentId, title, targetDate }
POST /api/extra-features { action: 'update_goal', studentId, goalId, progress }
POST /api/extra-features { action: 'bulk_notify', message, target, level, via }
```

## تست
```bash
bun scripts/test-extra-features.ts
```
