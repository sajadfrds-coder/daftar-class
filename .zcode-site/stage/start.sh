#!/usr/bin/env bash
# ZCode Sites start.sh — دفتر کلاس (Next.js standalone)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"

# این نمونهٔ «منتشرشدهٔ عمومی» است: ارسال ربات دارد اما حقِ Poll آپدیت‌ها را
# ندارد — آپدیت‌ها فقط روی نمونهٔ اصلی (سندباکس) خوانده می‌شوند تا جنگِ ۴۰۹
# تلگرام و گم‌شدن آپدیت‌ها پیش نیاید.
export TELEGRAM_POLL_DISABLED=1

# ذخیرهٔ قابل‌نوشتن (موقتی) — دیتابیس، آپلود‌های لوکال و بکاپ‌ها اینجا زندگی می‌کنند
export DATA_DIR="${DATA_DIR:-$PWD/data}"
mkdir -p "$DATA_DIR/db"

# بار اول: دیتابیس از اسنپشاتِ بستهٔ منتشرشده کپی می‌شود
if [ ! -f "$DATA_DIR/db/custom.db" ]; then
  cp ./db-seed/custom.db "$DATA_DIR/db/custom.db"
fi

# همهٔ مسیرهای «db/…» برنامه (دیتابیس، uploads ، backups) به $DATA_DIR هدایت می‌شوند
rm -rf ./db
ln -s "$DATA_DIR/db" ./db

export DATABASE_URL="file:$DATA_DIR/db/custom.db"

# ——— فونت فارسی برای نمودارهای ربات (Vazirmatn از node_modules) ———
# رندر SVG→PNG با sharp/librsvg به فونت فارسی نیاز دارد؛ best-effort:
FONT_DIR="$HOME/.local/share/fonts"
mkdir -p "$FONT_DIR"
for f in node_modules/vazirmatn/fonts/ttf/Vazirmatn-Regular.ttf node_modules/vazirmatn/fonts/ttf/Vazirmatn-Bold.ttf; do
  [ -f "$f" ] && cp -f "$f" "$FONT_DIR/" 2>/dev/null || true
done
command -v fc-cache >/dev/null 2>&1 && fc-cache -f "$FONT_DIR" >/dev/null 2>&1 || true

exec node server.js
