#!/bin/bash
# اسکن همهٔ کامی‌ها برای ردیف‌های ScheduledMessage (main db + wal بازپخش‌شونده)
cd /home/z/my-project
mkdir -p /tmp/scan
for c in $(git rev-list --all -- db/custom.db | head -60); do
  git show $c:db/custom.db > /tmp/scan/probe.db 2>/dev/null || continue
  git show $c:db/custom.db-wal > /tmp/scan/probe.db-wal 2>/dev/null || true
  git show $c:db/custom.db-shm > /tmp/scan/probe.db-shm 2>/dev/null || true
  out=$(python3 -c "
import sqlite3
con = sqlite3.connect('/tmp/scan/probe.db')
cur = con.cursor()
try:
    n = cur.execute('SELECT COUNT(*) FROM ScheduledMessage').fetchone()[0]
    t = cur.execute(\"SELECT COUNT(*) FROM SyncTomb WHERE \\\"table\\\"='scheduled'\").fetchone()[0]
    print(f'{n} {t}')
except Exception as e:
    print('ERR')
con.close()
" 2>/dev/null)
  d=$(git log -1 --format='%ci' $c)
  echo "$c | $d | rows/tombs = $out"
done
