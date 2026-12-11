#!/usr/bin/env python3
"""دور ۱ — افزودن kickSync به مسیرهای نوشتنِ پنل (سینک فوری استاد→ابر/ربات)."""
import re

FILES = [
    "src/app/api/students/route.ts",
    "src/app/api/students/[id]/route.ts",
    "src/app/api/tasks/route.ts",
    "src/app/api/tasks/[id]/route.ts",
    "src/app/api/sessions/route.ts",
    "src/app/api/sessions/[id]/route.ts",
    "src/app/api/finance/route.ts",
    "src/app/api/grades/route.ts",
    "src/app/api/todos/route.ts",
    "src/app/api/vocab/route.ts",
    "src/app/api/daily-texts/route.ts",
    "src/app/api/exams/route.ts",
    "src/app/api/questions/route.ts",
    "src/app/api/handouts/route.ts",
    "src/app/api/waitlist/route.ts",
    "src/app/api/groups/route.ts",
    "src/app/api/student-view/submit/route.ts",
    "src/app/api/copy-schedule/route.ts",
    "src/app/api/parent-message/route.ts",
]

MUT = ("POST", "PATCH", "PUT", "DELETE")
RETN = re.compile(r"^(\s*)return NextResponse\.json\(\{\s*ok:\s*true")
FN = re.compile(r"^export async function (GET|POST|PATCH|PUT|DELETE)\b")
IMPORT = re.compile(r"^import\b")

for path in FILES:
    try:
        src = open(path, encoding="utf-8").read()
    except FileNotFoundError:
        print(f"SKIP (not found): {path}")
        continue
    if "kickSync" in src:
        print(f"SKIP (already): {path}")
        continue

    lines = src.split("\n")
    # آخرین import سطح اول — بعدش import جدید
    last_import = None
    for i, line in enumerate(lines[:80]):
        if IMPORT.match(line):
            last_import = i
    if last_import is None:
        print(f"SKIP (no imports): {path}")
        continue
    lines.insert(last_import + 1, "import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل")

    out = []
    cur_fn = None
    kicked = 0
    for line in lines:
        m = FN.match(line)
        if m:
            cur_fn = m.group(1)
        if cur_fn in MUT and RETN.match(line):
            indent = RETN.match(line).group(1)
            out.append(indent + "void kickSync()")
            kicked += 1
        out.append(line)

    open(path, "w", encoding="utf-8").write("\n".join(out))
    print(f"OK {path}: import + {kicked} kick(s)")
print("done")
