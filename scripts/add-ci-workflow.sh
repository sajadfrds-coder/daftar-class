#!/usr/bin/env bash
# افزودن workflow «CI» (typecheck + lint) به GitHub Actions.
#
# چرا این اسکریپت؟ اپِ OAuthِ متصل به دستیار اجازهٔ نوشتن در .github/workflows/
# را ندارد (مجوز Workflows فقط از سمت سازندهٔ اپ قابل فعال‌کردن است)؛ بنابراین
# فایل باید یک‌بار به‌صورت محلی ساخته و push شود. بعد از ساخت، این اسکریپت
# دیگر کاری نمی‌کند (no-op).
#
# اجرا از ریشهٔ مخزن:
#   bash scripts/add-ci-workflow.sh && git push
set -euo pipefail

DEST=".github/workflows/ci.yml"

if [ ! -d .git ] || [ ! -f bun.lock ]; then
  echo "خطا: این اسکریپت را از ریشهٔ مخزن اجرا کنید (جایی که bun.lock هست)." >&2
  exit 1
fi

if [ -f "$DEST" ]; then
  echo "«$DEST» از قبل موجود است؛ کاری انجام نشد."
  exit 0
fi

mkdir -p .github/workflows

cat > "$DEST" <<'EOF'
name: CI

on:
  push:
    branches: [main]
  pull_request:

concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  checks:
    name: typecheck & lint
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4

      - name: Setup Bun
        uses: oven-sh/setup-bun@v2
        with:
          bun-version: latest

      - name: Install dependencies
        run: bun install --frozen-lockfile

      - name: Generate Prisma client
        run: bun run db:generate

      - name: Typecheck
        run: bunx tsc --noEmit

      - name: Lint
        run: bun run lint
EOF

git add "$DEST"
git commit -m "ci: افزودن GitHub Actions — prisma generate + tsc --noEmit + eslint (bun)"

echo "انجام شد: «$DEST» ساخته و کامیت شد. حالا push کنید:"
echo "  git push"
