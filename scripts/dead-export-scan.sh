#!/usr/bin/env bash
# dead-export-scan.sh — ردیابِ کاندیدهای «خروجیِ مرده» (دور ۶۱ — فاز ۴)
#
# چه می‌کند؟ نمادهایی که از src/lib صادر (export) می‌شوند اما هیچ ارجاعی
# به آن‌ها در هیچ فایلِ ts/tsx دیگری از src نیست — یعنی احتمالاً «خروجیِ»
# شان مرده است (خودِ کد ممکن است زنده باشد و فقط exportِ اضافه داشته باشد).
#
# چرا «کاندید» و نه «حکم»؟ این ابزار heuristic است و موارد زیر را نمی‌بیند:
#  - ارجاعِ پویا:  (await import('./x')).someName  ← با نامِ خاصیت دیده می‌شود،
#    اما دسترسیِ پویا با کلیدِ رشته‌ای دیده نمی‌شود.
#  - export * از ماژول دیگر (باز-صادرِ بی‌نام) در زنجیره‌ها.
#  - استفاده در فایل‌های بیرونِ src (مثلاً اسکریپت‌های مستقل).
# پس قبل از حذفِ هر مورد، دستی بررسی کنید؛ این ابزار درِ حذفِ خودکار باز نمی‌کند.
#
# خروجیِ دورِ ۶۱: صفر موردِ حذفِ مطمئنِ جدید. ابزار برای پویشِ دورهای بعدی
# در جای خود می‌ماند (ابزارِ دیباگ است؛ در CI اجرا نمی‌شود).
#
# اجرا از ریشهٔ مخزن:
#   bash scripts/dead-export-scan.sh
set -euo pipefail

if [ ! -d .git ] || [ ! -d src/lib ]; then
  echo "خطا: این اسکریپت را از ریشهٔ مخزن اجرا کنید (جایی که src/lib هست)." >&2
  exit 1
fi

# نمادهای صادرشده از یک فایل را برمی‌گرداند (هر نماد در یک خط).
#  - اعلان‌ها:  export [async] function/const/let/var/class/interface/type/enum NAME
#  - فهرست‌ها: export { a, b as c, type d } [from './x']   (حتی چندخطی)
#  - export default عمداً نادیده گرفته می‌شود (بی‌نام است).
extract_exports() {
  awk '
    function emit_list(s,   inner, items, i, t) {
      sub(/^[^{]*\{/, "", s)
      sub(/\}.*/, "", s)
      n = split(s, items, /,/)
      for (i = 1; i <= n; i++) {
        t = items[i]
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", t)
        sub(/^[[:space:]]*type[[:space:]]+/, "", t)
        sub(/[[:space:]]+as([[:space:]]|$).*$/, "", t)
        if (t ~ /^[A-Za-z_][A-Za-z0-9_]*$/ && t != "default") print t
      }
    }
    BEGIN { inblock = 0; buf = "" }
    {
      line = $0
      if (inblock) {
        buf = buf " " line
        if (line ~ /\}/) { inblock = 0; emit_list(buf); buf = "" }
        next
      }
      if (line ~ /^[[:space:]]*export[[:space:]]*\{/ && line !~ /\}/) {
        inblock = 1; buf = line; next
      }
      if (line ~ /^[[:space:]]*export[[:space:]]*\{/ && line ~ /\}/) {
        emit_list(line); next
      }
      if (line ~ /^[[:space:]]*export[[:space:]]+(async[[:space:]]+)?(function\*?|const|let|var|class|interface|type|enum)[[:space:]]+[A-Za-z_]/) {
        t = line
        sub(/^[[:space:]]*export[[:space:]]+/, "", t)
        sub(/^(async[[:space:]]+)?(function\*?|const|let|var|class|interface|type|enum)[[:space:]]+/, "", t)
        name = t
        sub(/[^A-Za-z0-9_].*$/, "", name)
        if (name != "" && name != "default") print name
      }
    }
  ' "$1"
}

total=0
scanned=0

# فقط سطحِ بالای src/lib (API مشترک)؛ __tests__ منبعِ export نیست و فایل‌های
# تست به‌عنوان «محل استفاده» در جست‌وجو حساب می‌شوند.
for f in $(find src/lib -maxdepth 1 -name '*.ts' | LC_ALL=C sort); do
  syms=$(extract_exports "$f")
  [ -z "$syms" ] && continue
  scanned=$((scanned + 1))
  hits=""
  while IFS= read -r sym; do
    if ! grep -rIlw --include='*.ts' --include='*.tsx' -e "$sym" src 2>/dev/null \
        | grep -vxF "$f" | grep -q .; then
      hits="${hits}  ${sym}\n"
    fi
  done <<EOF
$syms
EOF
  if [ -n "$hits" ]; then
    echo "── $f"
    printf '%b' "$hits"
    total=$((total + $(printf '%b' "$hits" | wc -l)))
  fi
done

echo
if [ "$total" -eq 0 ]; then
  echo "✓ هیچ کاندیدِ خروجیِ مرده‌ای پیدا نشد (از ${scanned} فایلِ src/lib)."
else
  echo "؟ ${total} کاندید از ${scanned} فایلِ src/lib — قبل از حذف، دستی بررسی کنید."
fi

# ابزارِ دیباگ است: همیشه exit 0 — قرمز/سبزِ CI به دستِ هیچ‌کس نیست.
exit 0
