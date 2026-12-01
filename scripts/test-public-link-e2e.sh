#!/bin/bash
# E2E: لینک‌های شاگرد باید از «آدرس عمومی» ساخته شوند — حتی وقتی برنامه از آدرس داخلی باز شده باشد
set -u
cd /home/z/my-project
BASE=http://localhost:3000
INTERNAL_HOST='rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run'
PUBLIC='https://preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai'
FAIL=0
ok()   { echo "PASS — $1"; }
bad()  { echo "FAIL — $1"; FAIL=1; }

# جستجو در متن ایمیل با در نظر گرفتن شکستگی‌های quoted-printable (=\r\n و =3D)
qpgrep() {
  python3 -c "
import sys
data = open('/tmp/last-email.txt','rb').read().decode('utf-8','replace')
data = data.replace('=\r\n','').replace('=\n','').replace('=3D','=')
sys.exit(0 if sys.argv[1] in data else 1)
" "$1"
}

echo "== 0) شروع SMTP ساختگی =="
bun scripts/fake-smtp.ts > /tmp/fake-smtp.log 2>&1 &
SMTP_PID=$!
sleep 1.5

echo "== 1) /api/data باید آدرس عمومی پیش‌فرض را برگرداند =="
PUB=$(curl -sS "$BASE/api/data" --max-time 15 | python3 -c "import sys,json;print(json.load(sys.stdin)['settings']['publicBaseUrl'] or '')")
[ "$PUB" = "$PUBLIC" ] && ok "publicBaseUrl = آدرس عمومی ($PUB)" || bad "publicBaseUrl=[$PUB]"

echo "== 2) تنظیم SMTP ساختگی =="
curl -sS -X POST "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d '{"smtp":{"host":"127.0.0.1","port":1025,"user":"teacher@test.local","pass":"x","from":"teacher@test.local"}}' \
  --max-time 10 > /dev/null && ok "SMTP ساختگی ذخیره شد" || bad "ذخیره SMTP"

echo "== 3) تسک آزمایشی =="
# پاک‌سازی احتمالی اجرای قبلی
OLD_IDS=$(curl -sS "$BASE/api/data" --max-time 15 | python3 -c "import sys,json;d=json.load(sys.stdin);print(' '.join(t['id'] for t in d['tasks'] if t['title']=='تست E2E لینک عمومی'))" 2>/dev/null || true)
for oid in $OLD_IDS; do curl -sS -X DELETE "$BASE/api/tasks/$oid" --max-time 10 > /dev/null 2>&1 || true; done
DATA=$(curl -sS "$BASE/api/data" --max-time 15)
SARA_ID=$(echo "$DATA" | python3 -c "import sys,json;d=json.load(sys.stdin);print([s['id'] for s in d['students'] if s['name']=='سارا احمدی'][0])")
SARA_TOKEN=$(echo "$DATA" | python3 -c "import sys,json;d=json.load(sys.stdin);print([s['token'] for s in d['students'] if s['name']=='سارا احمدی'][0])")
TASK=$(curl -sS -X POST "$BASE/api/tasks" -H 'Content-Type: application/json' \
  -d "{\"studentId\":\"$SARA_ID\",\"title\":\"تست E2E لینک عمومی\",\"items\":[\"مورد یک\",\"مورد دو\"]}" --max-time 10)
TASK_ID=$(echo "$TASK" | python3 -c "import sys,json;print(json.load(sys.stdin)['task']['id'])")
ITEM_IDS=$(curl -sS "$BASE/api/data" --max-time 15 | python3 -c "import sys,json;d=json.load(sys.stdin);print(','.join(i['id'] for t in d['tasks'] if t['id']=='$TASK_ID' for i in t['items']))")
[ -n "$TASK_ID" ] && [ -n "$ITEM_IDS" ] && ok "تسک ساخته شد ($TASK_ID، $(echo "$ITEM_IDS" | tr ',' '\n' | wc -l) مورد)" || bad "ساخت تسک"

echo "== 4) ارسال ایمیل با هدر Host داخلی (شبیه باز شدن برنامه از پنل) =="
rm -f /tmp/last-email.txt
RESP=$(curl -sS -X POST "$BASE/api/send-email" -H 'Content-Type: application/json' -H "Host: $INTERNAL_HOST" \
  -d "{\"taskId\":\"$TASK_ID\"}" --max-time 20)
echo "   پاسخ: $RESP"
echo "$RESP" | python3 -c "import sys,json;d=json.load(sys.stdin);sys.exit(0 if d.get('sent') else 1)" \
  && ok "با آدرس عمومی، ارسال از پنل/آدرس داخلی هم انجام می‌شود" || bad "ارسال با Host داخلی"
sleep 1
qpgrep "https://preview-chat-1c3f995e" \
  && ok "لینک داخل ایمیل = آدرس عمومی" || bad "لینک ایمیل عمومی نیست"
qpgrep "$SARA_TOKEN" \
  && ok "لینک ایمیل شامل توکن شاگرد است" || bad "توکن در لینک نیست"
qpgrep "$INTERNAL_HOST" \
  && bad "لینک داخلی هنوز در ایمیل هست!" || ok "هیچ لینک داخلی‌ای در ایمیل نیست"

echo "== 5) حالت «خودکار» (بدون آدرس عمومی) + Host داخلی → باید بلاک شود =="
curl -sS -X POST "$BASE/api/settings" -H 'Content-Type: application/json' -d '{"publicBaseUrl":""}' --max-time 10 > /dev/null
RESP2=$(curl -sS -X POST "$BASE/api/send-email" -H 'Content-Type: application/json' -H "Host: $INTERNAL_HOST" \
  -d "{\"taskId\":\"$TASK_ID\"}" --max-time 20)
echo "   پاسخ: $RESP2"
echo "$RESP2" | python3 -c "import sys,json;d=json.load(sys.stdin);sys.exit(0 if d.get('reason')=='internal-origin' and not d.get('sent') else 1)" \
  && ok "بدون آدرس عمومی، ارسالِ از آدرس داخلی بلاک می‌شود" || bad "بلاک نشد!"

echo "== 6) ذخیره آدرس داخلی در تنظیمات باید رد شود =="
curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d "{\"publicBaseUrl\":\"https://$INTERNAL_HOST\"}" --max-time 10 > /tmp/setting-code.txt
CODE=$(cat /tmp/setting-code.txt)
[ "$CODE" = "400" ] && ok "آدرس داخلی در تنظیمات رد شد (400)" || bad "آدرس داخلی رد نشد ($CODE)"

echo "== 7) حذف تنظیم → برگشت به پیش‌فرض =="
bun -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.setting.delete({where:{key:'publicBaseUrl'}}).catch(()=>{}).finally(()=>p.\$disconnect());" 2>/dev/null
sleep 0.5
PUB2=$(curl -sS "$BASE/api/data" --max-time 15 | python3 -c "import sys,json;print(json.load(sys.stdin)['settings']['publicBaseUrl'] or '')")
[ "$PUB2" = "$PUBLIC" ] && ok "پس از حذف تنظیم، پیش‌فرض عمومی برمی‌گردد" || bad "پیش‌فرض برنگشت [$PUB2]"

echo "== 8) تحویل شاگرد → ایمیل اطلاع‌رسانی استاد با لینک عمومی =="
rm -f /tmp/last-email.txt
SUB=$(curl -sS -X POST "$BASE/api/student-view/submit" -H 'Content-Type: application/json' \
  -H "Host: $INTERNAL_HOST" \
  -d "{\"token\":\"$SARA_TOKEN\",\"taskId\":\"$TASK_ID\",\"itemIds\":[\"$(echo "$ITEM_IDS" | cut -d, -f1)\"],\"driveLink\":\"https://drive.google.com/file/d/e2e\",\"note\":\"تست\"}" \
  --max-time 25)
echo "   پاسخ: $SUB"
echo "$SUB" | python3 -c "import sys,json;d=json.load(sys.stdin);sys.exit(0 if d.get('ok') and d.get('notified') else 1)" \
  && ok "تحویل ثبت و ایمیل اطلاع‌رسانی رفت" || bad "تحویل/اطلاع‌رسانی"
sleep 1
qpgrep "$PUBLIC" \
  && ok "لینک دفتر کلاس در ایمیل استاد = آدرس عمومی" || bad "لینک ایمیل استاد عمومی نیست"

echo "== 9) پاک‌سازی =="
curl -sS -X DELETE "$BASE/api/tasks/$TASK_ID" --max-time 10 > /dev/null && ok "تسک آزمایشی حذف شد" || bad "حذف تسک"
curl -sS -X POST "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d '{"smtp":{"host":"smtp.gmail.com","port":465,"user":"","pass":"","from":""}}' --max-time 10 > /dev/null
SMTP_OK=$(curl -sS "$BASE/api/settings" --max-time 10 | python3 -c "import sys,json;print(json.load(sys.stdin)['smtpConfigured'])")
[ "$SMTP_OK" = "False" ] && ok "SMTP آزمایشی پاک شد" || bad "SMTP پاک نشد"
kill $SMTP_PID 2>/dev/null

echo
if [ "$FAIL" = "0" ]; then echo "ALL PASS"; else echo "SOME TESTS FAILED"; exit 1; fi
