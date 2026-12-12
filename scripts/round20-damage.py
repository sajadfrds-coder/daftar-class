import sqlite3
con = sqlite3.connect('/home/z/my-project/db/custom.db')
cur = con.cursor()

print('=== ScheduledMessage زنده ===')
rows = list(cur.execute('SELECT id, target, studentId, substr(text,1,40), at, sentAt FROM ScheduledMessage ORDER BY at'))
for r in rows:
    print(r)
print('تعداد:', len(rows))

print('\n=== سنگ‌مزارهای scheduled ===')
tombs = list(cur.execute('SELECT refId, deletedAt FROM SyncTomb WHERE "table"=?', ('scheduled',)))
for t in tombs:
    print(t)
print('تعداد:', len(tombs))
con.close()
