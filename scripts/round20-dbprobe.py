import sqlite3
con = sqlite3.connect('/home/z/my-project/db/custom.db')
cur = con.cursor()
rows = list(cur.execute('SELECT "table", refId, deletedAt FROM SyncTomb WHERE refId LIKE ?', ('r20%',)))
for r in rows:
    print('TOMB:', r)
print('--- tombstones r20 above ---')
sched = list(cur.execute('SELECT id, text, studentId FROM ScheduledMessage WHERE id LIKE ?', ('r20e%',)))
for s in sched:
    print('SCHED:', s)
print('--- scheduled rows above ---')
con.close()
