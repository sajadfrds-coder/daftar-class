import struct

DB = '/home/z/my-project/db/custom.db'
with open(DB,'rb') as f:
    data = f.read()

for vid in ['cmxlkanvy0007t00ag7c3nqkw','cmxlmgtgm0007t0dt7rerax3i','cmxk3wxdf0007oc8xt6ni0qz8']:
    needle = vid.encode()
    start = 0
    print(f'=== {vid[:14]} ===')
    while True:
        i = data.find(needle, start)
        if i < 0: break
        start = i + 1
        # بافت: ۶۴ بایت قبل و بعد
        pre = data[max(0,i-64):i]
        post = data[i+len(needle):i+len(needle)+64]
        print(f'offset {i}: pre={pre!r}')
        print(f'          post={post!r}')
    print()
