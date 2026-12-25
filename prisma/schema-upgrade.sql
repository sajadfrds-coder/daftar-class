-- ————————————————————————————————————————————————
--  دور ۷۰ — پیام‌رسانی فوق‌قوی: ارتقای دیتابیس SQLite موجود
-- ————————————————————————————————————————————————
--
--  سه ستون تازه روی ChatMessage (اولویت/وضعیت/تیکت) + دو ایندکس تازه.
--
--  دیتابیس تازه: `prisma db push` (یا migrate) همین‌ها را از schema می‌سازد.
--  این اسکریپت برای نمونه‌های «زنده» است که می‌خواهند دیتای موجود دست‌نخورده بماند.
--
--  اجرا (یک‌بار):
--    sqlite3 db/custom.db < prisma/schema-upgrade.sql
--  یا معادل پنل:
--    bunx prisma db push
--
--  اگر ستون/ایندکس از قبل باشد، خطای duplicate بی‌خطر است — ادامه بده.
--  (SQLite دستور ADD COLUMN IF NOT EXISTS ندارد؛ prisma db push خودش idempotent است.)

ALTER TABLE "ChatMessage" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE "ChatMessage" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'sent';
ALTER TABLE "ChatMessage" ADD COLUMN "ticketId" TEXT REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "ChatMessage_ticketId_idx" ON "ChatMessage"("ticketId");
CREATE INDEX IF NOT EXISTS "ChatMessage_studentId_status_idx" ON "ChatMessage"("studentId", "status");
