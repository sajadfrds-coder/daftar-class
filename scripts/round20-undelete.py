#!/usr/bin/env python3
# دور ۲۰ — بازیابی ردیف‌های ScheduledMessage نابودشده از صفحات خام DB/WAL
# روش: اسکن هر صفحهٔ ۴۰۹۶ی در فایل اصلی و هر فریم WAL؛ یافتن id قربانی؛
# بازسازی رکورد ۱۱ستونی با پارس varint (سلول leaf جدول) و اعتبارسنجی col0==id
import struct

DB = '/home/z/my-project/db/custom.db'
WAL = '/home/z/my-project/db/custom.db-wal'

VICTIMS = [
 'cmxk3wxdf0007oc8xt6ni0qz8','cmxk3yhfl0007ocfkrgib6kj3','cmxk50ua60007oc3atn58bd6s',
 'cmxk5ct400007oc7nsjc4kiye','cmxk5rnov0007occ1wd83sj81','cmxk5rryh0007ocev7b0gtfae',
 'cmxk5ry3n0007ocg9i301sasg','cmxk5x51w0007oc0d45wb99h1','cmxk5x7xg0007oc1fubsuq6fq',
 'cmxk646030007ocgterydckk1','cmxkccnq30007ocuy4bil4jcq','cmxkdcwls0007octev7ljfgty',
 'cmxkdqyfo0007ocrzjebhyt7w','cmxkevy920007ocsihwtqkzfa','cmxkfmwsj0007ocsvo0331xsh',
 'cmxkgl4xn0007ocikmscbgr0e','cmxkgu3um0007oc748w90msni','cmxlkanvy0007t00ag7c3nqkw',
 'cmxlktz2s0007t03aliq4u0iy','cmxlmgtgm0007t0dt7rerax3i',
]

def read_varint(buf, off):
    n = 0
    for i in range(9):
        b = buf[off + i]
        if i == 8:
            n = (n << 8) | b
            return n, off + 9
        n = (n << 7) | (b & 0x7F)
        if not (b & 0x80):
            return n, off + i + 1
    return n, off + 9

def serial_len(st):
    if st >= 12:
        return (st - 13) // 2 if st % 2 == 1 else (st - 12) // 2
    return {0:0,1:1,2:2,3:3,4:4,5:6,6:8,7:8,8:0,9:0}.get(st,0)

def decode(buf, off, st):
    L = serial_len(st)
    if st == 0: return None, off
    if 1 <= st <= 6:
        v = int.from_bytes(buf[off:off+L],'big',signed=True)
        return v, off+L
    if st == 7:
        return struct.unpack('>d', buf[off:off+8])[0], off+8
    if st == 8: return 0, off
    if st == 9: return 1, off
    if st >= 12 and st % 2 == 0:  # BLOB
        return buf[off:off+L], off+L
    if st >= 13:  # TEXT
        return buf[off:off+L].decode('utf-8', 'replace'), off+L
    return None, off

def try_parse_cell(page, cell_start, id_off, want_id):
    """cell در cell_start شروع می‌شود؛ col0 باید روی id_off بنشیند و == want_id"""
    try:
        payload, p1 = read_varint(page, cell_start)
        rowid, p2 = read_varint(page, p1)
        hdr_sz, h1 = read_varint(page, p2)
        if hdr_sz < 2 or hdr_sz > 60: return None
        serials = []
        hp = h1
        while hp < p2 + hdr_sz:
            st, hp2 = read_varint(page, hp)
            serials.append(st)
            hp = hp2
        if len(serials) != 11: return None
        # body شروع: p2 + hdr_sz (hdr_sz خودش شامل varint سایزش)
        body = p2 + hdr_sz
        if body != id_off: return None
        # col0 باید text به طول want_id باشد
        if serials[0] != 2*len(want_id)+13: return None
        vals = []
        bo = body
        for st in serials:
            v, bo = decode(page, bo, st)
            vals.append(v)
        if vals[0] != want_id: return None
        return {'payload': payload, 'rowid': rowid, 'vals': vals}
    except Exception:
        return None

def scan_page(page, want_id):
    # همهٔ رخدادهای id در صفحه
    out = []
    start = 0
    while True:
        i = page.find(want_id.encode(), start)
        if i < 0: break
        start = i + 1
        # سلول از حداکثر ۱۸۰ بایت قبل شروع می‌شود
        for cs in range(max(0, i - 180), i):
            r = try_parse_cell(page, cs, i, want_id)
            if r:
                out.append(r)
                break
    return out

def load_pages():
    pages = []
    with open(DB,'rb') as f:
        data = f.read()
    # page size
    ps = struct.unpack('>H', data[16:18])[0]
    if ps == 1: ps = 65536
    npages = (len(data) - 100) // ps
    for p in range(npages):
        pages.append(('db', p, data[100 + p*ps: 100 + (p+1)*ps]))
    # wal
    try:
        with open(WAL,'rb') as f:
            wal = f.read()
        if len(wal) >= 32:
            wps = struct.unpack('>I', wal[8:12])[0]
            if wps in (512,1024,2048,4096,8192,16384,32768,65536):
                ps2 = wps
                fh = 32
                n = (len(wal) - fh) // (ps2 + 24)
                for k in range(n):
                    off = fh + k*(ps2+24)
                    pgno = struct.unpack('>I', wal[off:off+4])[0]
                    pages.append(('wal', pgno, wal[off+24:off+24+ps2]))
    except FileNotFoundError:
        pass
    return pages

pages = load_pages()
print(f'صفحات قابل‌اسکن: {len(pages)}')

recovered = {}
for vid in VICTIMS:
    hits = []
    for src, pno, page in pages:
        for r in scan_page(page, vid):
            r['_src'] = f'{src}:p{pno}'
            hits.append(r)
    # آخرین/معتبرترین: sentAt ممکن است null یا زمان باشد؛ updatedAt بزرگ‌ترین = آخرین نسخه
    if hits:
        best = max(hits, key=lambda h: (h['vals'][10] or 0))
        recovered[vid] = best
        v = best['vals']
        print(f"✓ {vid} ({best['_src']}) text={str(v[2])[:45]!r} at={v[3]} target={v[4]} sentAt={v[6]} sentCount={v[7]}")
    else:
        print(f"✗ {vid} پیدا نشد")

print(f'\nبازیابی‌شده: {len(recovered)}/{len(VICTIMS)}')
import json
with open('/tmp/recovered-scheduled.json','w',encoding='utf-8') as f:
    json.dump({k: v['vals'] for k,v in recovered.items()}, f, ensure_ascii=False, indent=1)
print('نوشته شد: /tmp/recovered-scheduled.json')
