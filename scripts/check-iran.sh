#!/bin/bash
# بررسی دسترسی عمومی به URL از نودهای جهانی + ایران (check-host.net)
URL="$1"
[ -z "$URL" ] && URL='https://preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai/api/student-view?s=154b231dd4339c6bebfe'

ENC=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$URL")
REQ_ID=$(curl -sS "https://check-host.net/check-http?host=${ENC}&max_nodes=50" -H 'Accept: application/json' --max-time 20 | python3 -c "import sys,json;print(json.load(sys.stdin)['request_id'])")
echo "request_id=$REQ_ID"
sleep 12
curl -sS "https://check-host.net/check-result/${REQ_ID}" -H 'Accept: application/json' --max-time 30 | python3 - "$REQ_ID" <<'PYEOF'
import sys, json
d = json.load(sys.stdin)
ok, fail, done = 0, 0, 0
ir_lines, other_fail = [], []
for node, r in sorted(d.items()):
    if r is None:
        continue
    done += 1
    loc = node.split('.')[0]
    try:
        code = r[0][2] if isinstance(r[0], list) and len(r[0]) > 2 else None
    except Exception:
        code = None
    t = r[1] if len(r) > 1 else None
    if code == 200:
        ok += 1
    else:
        fail += 1
        other_fail.append(f'{node:30} FAIL code={code} time={t}s')
    if loc.startswith('ir'):
        ir_lines.append(f'{node:30} {"OK " if code==200 else "FAIL"} code={code} time={t}s')
print('=== IRAN nodes ===')
print('\n'.join(ir_lines) if ir_lines else '(no data yet)')
print('=== other failures ===')
print('\n'.join(other_fail) if other_fail else '(none)')
print(f'=== summary: responded={done} OK={ok} FAIL={fail} (node total={len(d)})')
PYEOF
