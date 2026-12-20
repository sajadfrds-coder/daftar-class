#!/usr/bin/env bash
# تست صحت scripts/add-ci-workflow.sh — در مخزن موقت شبیه‌سازی‌شده
#
# چون اپِ OAuthِ دستیار اجازهٔ نوشتن مستقیم در .github/workflows/ ندارد
# (مجوز Workflows از سمت سازندهٔ اپ باید اضافه شود)، فایل CI با اسکریپت
# یک‌بارمصرف ساخته می‌شود. این تست رفتار آن اسکریپت را قفل می‌کند:
#
#   ۱) ساخت .github/workflows/ci.yml و کامیت آن در مخزن موقت
#   ۲) سلامت محتوا — کلیدهای لازم، دست‌نخوردگی عبارات ${‌{ }}، تعداد stepها
#   ۳) اجرای دوم no-op است و کامیت جدید نمی‌سازد
#   ۴) تمیز ماندن git status بعد از اجرا
#
# اجرا از هر جایی: bash tests/ci-workflow-script-check.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/add-ci-workflow.sh"
DEST=".github/workflows/ci.yml"

if [ ! -f "$SCRIPT" ]; then
  echo "FAIL: $SCRIPT پیدا نشد." >&2
  exit 1
fi

# سلامت نگارشی خود اسکریپت
bash -n "$SCRIPT"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
MOCK="$TMP/mock-repo"
mkdir -p "$MOCK"
cd "$MOCK"

git init -q -b main .
git config user.email ci-check@example.com
git config user.name "CI Check"
: > bun.lock
git add bun.lock
git commit -qm "init"

# --- ۱) اجرای اول: باید فایل بسازد و کامیت کند ---
bash "$SCRIPT" >/dev/null

if [ ! -f "$DEST" ]; then
  echo "FAIL: $DEST ساخته نشد." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "FAIL: تغییرات کامیت‌نشده باقی ماند." >&2
  exit 1
fi
if [ "$(git rev-list --count HEAD)" -ne 2 ] \
   || ! git show HEAD --name-only --format= | grep -qxF "$DEST"; then
  echo "FAIL: کامیت جدیدی برای $DEST ساخته نشد." >&2
  exit 1
fi

# --- ۲) سلامت محتوای workflow ---
# heredoc کوتیشن‌دار نباید ${‌{ }} را بسط دهد
if ! grep -qF '${{ github.workflow }}' "$DEST"; then
  echo "FAIL: عبارت \${{ github.workflow }} حذف یا بسط یافت." >&2
  exit 1
fi
if ! grep -qF '${{ github.ref }}' "$DEST"; then
  echo "FAIL: عبارت \${{ github.ref }} حذف یا بسط یافت." >&2
  exit 1
fi
for needle in 'name: CI' 'branches: \[main\]' 'pull_request' 'cancel-in-progress: true' \
              'bun install --frozen-lockfile' 'db:generate' 'tsc --noEmit' 'bun run lint'; do
  if ! grep -q -- "$needle" "$DEST"; then
    echo "FAIL: «$needle» در workflow پیدا نشد." >&2
    exit 1
  fi
done
STEP_COUNT="$(grep -c -E '^[[:space:]]*- (uses|name):' "$DEST" || true)"
if [ "$STEP_COUNT" -lt 6 ]; then
  echo "FAIL: تعداد stepها ($STEP_COUNT) کمتر از حد انتظار است." >&2
  exit 1
fi

# --- ۳) اجرای دوم: no-op ---
BEFORE="$(git rev-parse HEAD)"
bash "$SCRIPT" >/dev/null
if [ "$(git rev-parse HEAD)" != "$BEFORE" ]; then
  echo "FAIL: اجرای دوم کامیت جدید ساخت." >&2
  exit 1
fi

echo "PASS: add-ci-workflow.sh — ساخت/کامیت، محتوای workflow، no-op بودن اجرای دوم — همه سبز."
