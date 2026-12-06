#!/usr/bin/env bash
# ساخت مرحلهٔ (stage) انتشار ZCode Sites از خروجی standalone برنامهٔ «دفتر کلاس»
# استفاده: bash scripts/restage-site.sh
set -euo pipefail
cd /home/z/my-project

STAGE=.zcode-site/stage
rm -rf "$STAGE"
mkdir -p "$STAGE/db-seed"

# ——— همگام‌سازی قبل از انتشار ———
# هر deploy نسخهٔ ابری را با seed از نو راه‌اندازی می‌کند؛ اگر دیتای زندهٔ ابر
# (شاگرد جدید و…) از قبل با DB محلی ادغام نشود، در این انتشار از بین می‌رود.
# شکست این مرحله انتشار را متوقف نمی‌کند (از نسخهٔ محلی استفاده می‌شود).
node scripts/merge-cloud-backup.mjs || echo "WARN: ادغام دیتای ابر انجام نشد — با نسخهٔ محلی ادامه می‌دهیم"

cd .next/standalone
cp -r server.js package.json node_modules .next public prisma src "$OLDPWD/$STAGE/"
# seed از DB تازهٔ سندباکس برداشته می‌شود (نه اسنپشات زمانِ build) تا ادغام لحظه‌ای لحاظ شود
cp "$OLDPWD/db/custom.db" "$OLDPWD/$STAGE/db-seed/custom.db"
# محافظ ربات در seed: توکن بماند (برای ارسال) ولی Poll خاموش شود
cd "$OLDPWD"
node scripts/scrub-stage-db.mjs

cat > "$STAGE/start.sh" << 'EOF'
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
EOF
chmod +x "$STAGE/start.sh"

# نکتهٔ حیاتی: بسته‌بندیِ سایت، پوشه‌ها را با realpath یکتا می‌کند؛ اگر symlinkهای
# تربوپک (.next/node_modules/@prisma/client-<hash> → node_modules/@prisma/client)
# بمانند، مسیر واقعیِ node_modules/@prisma/client از بسته حذف می‌شود و موتور
# پرایسما در ابر بالا نمی‌آید. پس همهٔ symlinkها به کپی واقعی تبدیل می‌شوند.
find "$STAGE" -type l | while read -r link; do
  target=$(readlink -f "$link")
  rm "$link"
  cp -r "$target" "$link"
done

echo "stage ready: $(du -sh "$STAGE" | cut -f1), files: $(find "$STAGE" -type f | wc -l), symlinks left: $(find "$STAGE" -type l | wc -l)"
