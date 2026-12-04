#!/usr/bin/env bash
# ZCode Sites start.sh — دفتر کلاس (Next.js standalone)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"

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

exec node server.js
