# دور ۸۸ — سینک دوطرفهٔ امضادار با میزکار اسپانیایی (Taller Español)

تاریخ: ۲۰۲۶-۱۲-۳۰ · همتا: مخزن `sajadfrds-coder/crm-appclass` (serverSync.ts + server.ts، سرور Express روی Cloud Run)

## قرارداد — قالب v15 مشترک

هر دو طرف همان پروتکل را صحبت می‌کنند؛ میزکار خودش آن را «matching Daftar Kelas spec» پیاده کرده است:

- امضا: `HMAC-SHA256("${timestamp}.${nonce}.${rawBody}")` با راز مشترک `DK_SYNC_SECRET` (حداقل ۸ نویسه؛ فقط env خام، بدون fallback مشتق)
- هدرها: `x-sync-timestamp` (میلی‌ثانیه، پنجرهٔ ±۱۰ دقیقه) · `x-sync-nonce` (۱۶ بایت hex، ضد replay سمت گیرنده) · `x-sync-signature` (۶۴ hex)
- پیلود v15: `{v:15, from, fromId, fp, students, tasks, grades, sessions, handouts, tombs}` — `fp = sha256(JSON(payload بدون fp)).slice(0,16)`
- گیرندهٔ میزکار فقط `students` (سقف ۲۰۰، بدون archived، id/name/level/status/goal/updatedAt با قیص‌های دقیق) را به صندوق ورودی می‌گذارد و `from`/`fp` را ثبت می‌کند؛ پیلودِ `fromId === 'taller_espanol_studio'` را اِکو می‌پندارد و می‌اندازد — شناسهٔ ما `daftar_kelas_web` است.

## آنچه این دور روی main رفت

- `src/lib/taller-sync.ts` — هستهٔ خالص (نگاشت CEFR با پایین‌سوزِ C2→C1، قیص‌های هم‌قرارداد با گیرنده، fp آینهٔ میزکار، امضا، گارد SSRF هم‌قرارداد با میزکار) + فرستندهٔ `pushTaller` + بیکنِ ۶۰ثانیه‌ای با دروازهٔ fp و وقفهٔ ۵دقیقه‌ایِ ناکامی
- `src/app/api/sync/taller/route.ts` — `GET` وضعیت / `POST` «ارسالِ الان»، هر دو با دروازهٔ استاد و no-store
- `src/instrumentation.ts` — `startTallerSyncBeacon` کنار بیکن داخلی
- `src/lib/__tests__/round88-taller-sync.test.ts` — ۳۲ قفل، از جمله شبیه‌ساز کامل گیرندهٔ میزکار (regexهای ts/nonce/sig + HMAC روی رشتهٔ خام) تا سازگاری بایت‌به‌بایت برای همیشه گروگان باشد

## جهت معکوس (میزکار → ما) — از قبل فعال

پیلود v15 میزکار روی `/api/sync/push` خودمان با امضای همان الگوریتم می‌آید و `applySyncPayload` شاگردانش را upsert می‌کند (تأیید زندهٔ HTTP 200 — آخرین ارسال موفق ۹ دی ۱۴۰۵). کلید `tallerSync` (آدرس همتا) عمداً فرّار نیست و بین دو نمونهٔ ما همگرا می‌ماند؛ ترتیب پیکربندی: env `DK_TALLER_BASE_URL` → تنظیم `tallerSync` → آدرس پیش‌فرض همتا.

## تعلیق‌شده برای دور بعد — patch کامل پایین

۱) `src/lib/sync.ts` — کلیدهای وضعیت taller به `VOLATILE_SETTING_KEYS` (مالکیت محلی؛ امروز sync شدنشان بی‌خطر است چون پوش idempotent است و دروازهٔ fp فقط حافظهٔ محلی را می‌خواند — ولی برای تمیزی باید فرّار شوند).
۲) `src/components/teacher/settings-view.tsx` — کارت «همگام‌سازی با میزکار اسپانیایی» (وضعیت + «ارسالِ الان») کنار `SyncStatusCard`.

دلیل تعلیق: کانال push این مخزن (`push_files`) محتوای کامل فایل می‌گیرد و این دو فایل ~۲۶۰KB اند؛ با اعمال patch زیر در دور بعد بدون ریسکِ رونویسی اعمال می‌شود.

```diff
diff --git a/src/components/teacher/settings-view.tsx b/src/components/teacher/settings-view.tsx
index 38c98ddc..6aedb7b3 100755
--- a/src/components/teacher/settings-view.tsx
+++ b/src/components/teacher/settings-view.tsx
@@ -68,6 +68,7 @@ export default function SettingsView() {
       <ExportCard />
       <SystemStatusCard />
       <SyncStatusCard />
+      <TallerSyncCard />
       <DangerCard />
     </div>
   )
@@ -2530,3 +2531,114 @@ function SyncStatusCard() {
     </Card>
   )
 }
+
+/**
+ * کارت «همگام‌سازی با میزکار اسپانیایی» (دور ۸۸):
+ * همتای این برنامه اپ جدا (Taller Español، مخزن crm-appclass) است؛ تغییر
+ * شاگردها خودکار هر یک دقیقه به‌صورت اسنپ‌شات امضادار (HMAC-SHA256، قالب
+ * v15) به /api/sync/push آن میزکار می‌رود و شاگردانش به صندوق ورودیِ ما
+ * از مسیر /api/sync/push خودمان می‌آید. این کارت وضعیت را نشان می‌دهد و
+ * دکمهٔ «ارسالِ الان» برای فوری‌زدن دارد.
+ */
+interface TallerStatusDto {
+  configured: boolean
+  urlHost: string | null
+  urlIssue: string | null
+  secretConfigured: boolean
+  lastPushAt: number | null
+  lastPushOk: boolean | null
+  lastPushStatus: string | null
+  lastCounts: { students: number } | null
+  lastFp: string | null
+  lastError: string | null
+}
+
+function TallerSyncCard() {
+  const { toast } = useToast()
+  const [st, setSt] = useState<TallerStatusDto | null>(null)
+  const [sending, setSending] = useState(false)
+
+  useEffect(() => {
+    let alive = true
+    const load = () => {
+      fetch('/api/sync/taller')
+        .then((r) => r.json())
+        .then((j) => {
+          if (alive) setSt(j)
+        })
+        .catch(() => {})
+    }
+    load()
+    const t = setInterval(load, 20_000)
+    return () => {
+      alive = false
+      clearInterval(t)
+    }
+  }, [])
+
+  const sendNow = async () => {
+    setSending(true)
+    try {
+      const j = await api<{ ok: boolean; counts: { students: number } }>('/api/sync/taller', { body: {} })
+      toast({ title: `اسنپ‌شات امضادار به میزکار رفت — ${faDigits(j.counts.students)} شاگرد` })
+    } catch (e) {
+      toast({ title: 'ارسال به میزکار ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
+    } finally {
+      setSending(false)
+      fetch('/api/sync/taller')
+        .then((r) => r.json())
+        .then((j) => setSt(j))
+        .catch(() => {})
+    }
+  }
+
+  const ready = st?.configured && st?.secretConfigured
+  return (
+    <Card className="rounded-xl">
+      <CardHeader className="pb-3">
+        <CardTitle className="text-base flex items-center gap-2">
+          <Globe className="w-4 h-4 text-primary" />
+          همگام‌سازی با میزکار اسپانیایی (Taller Español)
+        </CardTitle>
+      </CardHeader>
+      <CardContent className="space-y-2">
+        {!st && <p className="text-sm text-muted-foreground">در حال دریافت…</p>}
+        {st && (
+          <>
+            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
+              <StatusItem
+                label="وضعیت اتصال"
+                value={ready ? 'آماده ✅' : st.urlIssue ? `ناقص (${st.urlIssue})` : 'ناقص'}
+              />
+              <StatusItem label="میزکار همتا" value={st.urlHost ?? '—'} />
+              <StatusItem
+                label="راز مشترک (DK_SYNC_SECRET)"
+                value={st.secretConfigured ? 'تنظیم شده ✅' : 'تنظیم نشده'}
+              />
+              <StatusItem
+                label="آخرین ارسال"
+                value={st.lastPushAt ? `${ago(st.lastPushAt)} · ${st.lastPushOk ? 'موفق' : 'ناموفق'}` : 'هنوز'}
+              />
+            </div>
+            {st.lastCounts && (
+              <StatusItem label="شاگردانِ آخرین اسنپ‌شات" value={faDigits(st.lastCounts.students)} />
+            )}
+            {st.lastError && (
+              <p className="text-xs text-amber-600 dark:text-amber-400">
+                آخرین خطا: {st.lastError}
+              </p>
+            )}
+            <p className="text-[11px] text-muted-foreground">
+              دوطرفه: شاگردهای این‌جا امضادار به صندوق ورودی میزکار می‌روند و شاگردان میزکار از مسیر
+              /api/sync/push خودمان وارد کتابخانه می‌شوند؛ تغییر شاگردان تا یک دقیقه بعد خودکار می‌رود — این دکمه برای فوری‌زدن است.
+            </p>
+            <Button size="sm" variant="outline" onClick={sendNow} disabled={sending || !ready}>
+              <Send className="w-3.5 h-3.5 mr-1" />
+              {sending ? 'در حال ارسال…' : 'ارسالِ الان'}
+            </Button>
+          </>
+        )}
+      </CardContent>
+    </Card>
+  )
+}

diff --git a/src/lib/sync.ts b/src/lib/sync.ts
index d9693870..715ad5e8 100755
--- a/src/lib/sync.ts
+++ b/src/lib/sync.ts
@@ -44,6 +44,11 @@ const VOLATILE_SETTING_KEYS = new Set([
   'lastBirthdayDay', 'lastStreakGuardDay', 'botPinHash', 'aiParentReportWeek',
   'teacherReplyTarget', 'lastMaintenanceAt', 'seeded', 'lastDriveHealthAt',
   'syncPushedCount', 'syncPulledCount',
+  // دور ۸۸ — وضعیت سینک میزکار اسپانیایی مالِ همین نمونه است (مثل شمارنده‌های
+  // بیکن؛ اگر سینک شوند، وضعیتِ یک نمونه روی دیگری بازنویسی می‌شود). کلیدِ
+  // پیکربندی «tallerSync» عمداً فرّار نیست — آدرس همتا بین دو نمونه همگرا می‌ماند.
+  'tallerLastPushAt', 'tallerLastPushOk', 'tallerLastPushStatus',
+  'tallerLastPushCounts', 'tallerLastPushFp', 'tallerLastPushError',
   // دور ۱۳ — دو پرچم جاافتاده از نسخهٔ ۲۵/۶: تمام پرچم‌های «یک‌بار در روز/هفته»
   // فرّارند (lastBirthdayDay و aiParentReportWeek و...) اما این دو یاد رفته
   // بودند. سینکِ تنظیمات کورکورانه «آخرین پوش برنده» است (بدون LWW) — پس هر
```
