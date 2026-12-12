import sqlite3, time, uuid

con = sqlite3.connect('/home/z/my-project/db/custom.db')
cur = con.cursor()

# ۱) بازگردانی حالت باز استاد واقعی (قربانی: هش kv9-bb از echo سوئیت دور ۹)
cur.execute("UPDATE Teacher SET passwordHash='-', updatedAt=? WHERE id='cmx64xcr40000lw8kozw12t2u'", (int(time.time()*1000),))
print('main teacher restored to open:', cur.rowcount)

# ۲) دفن استادهای تستی (echo نداشته باشند)
test_ids = [r[0] for r in cur.execute("SELECT id FROM Teacher WHERE name LIKE 'آزمایش دور۹%' OR name LIKE 'ر۱۲-استاد-ب'")]
now = int(time.time()*1000)
for tid in test_ids:
    cur.execute('INSERT INTO SyncTomb (id, "table", refId, deletedAt) VALUES (?, ?, ?, ?)', ('tomb-r20t-' + uuid.uuid4().hex[:14], 'teachers', tid, now))
    cur.execute('DELETE FROM Teacher WHERE id=?', (tid,))
    print('entombed+deleted:', tid)
con.commit()
con.close()
print('باقی‌مانده:')
con = sqlite3.connect('/home/z/my-project/db/custom.db')
for r in con.execute('SELECT id, name, passwordHash FROM Teacher'):
    print(r)
con.close()
