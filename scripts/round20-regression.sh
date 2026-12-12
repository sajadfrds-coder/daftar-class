#!/bin/bash
# دور ۲۰ — رگرسیون کامل پس از تعمیر گارد FK
cd /home/z/my-project
export DATABASE_URL=file:/home/z/my-project/db/custom.db
export NODE_ENV=production

SUITES=(
  round3-lww-test
  round3-flows-e2e
  test-v6-e2e
  round9-auth-e2e
  round11-integrity-e2e
  round12-auth-e2e
  round12-sync-revive
  round13-e2e
  round14-e2e
  round15-e2e
  round16-e2e
  round17-e2e
  round19-e2e
  round20-repro
  round20-e2e
  smoke-bot
)

declare -A RESULTS
for s in "${SUITES[@]}"; do
  out=$(timeout 300 bun "scripts/${s}.ts" 2>&1)
  code=$?
  summary=$(echo "$out" | grep -E "=====|موفق" | tail -1)
  fkerr=$(echo "$out" | grep -c "prisma:error" || true)
  RESULTS[$s]="$code|$summary|fkerr=$fkerr"
  echo "[$s] exit=$code | $summary | prisma_error_count=$fkerr"
done

echo ""
echo "———— خلاصه ————"
total_fail=0
for s in "${SUITES[@]}"; do
  IFS='|' read -r code summary fk <<< "${RESULTS[$s]}"
  if [ "$code" != "0" ]; then
    total_fail=$((total_fail+1))
    echo "❌ $s: exit=$code"
  else
    echo "✅ $s"
  fi
done
echo "سوئیت‌های شکسته: $total_fail"
