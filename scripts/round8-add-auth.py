#!/usr/bin/env python3
"""دور ۸ — افزودن دروازهٔ teacherOnly به همهٔ handlerهای استاد-تنها.

برای هر فایل هدف:
  ۱) import { teacherOnly } از '@/lib/rbac' اضافه می‌شود (اگر نبود)
  ۲) اولین خط بدنهٔ هر export async function GET/POST/... که request دارد،
     دروازه می‌گیرد؛ handler بدون پارامترِ request پارامتر می‌گیرد.
"""
import re, sys

FILES = [
    "src/app/api/reset/route.ts",
    "src/app/api/settings/route.ts",
    "src/app/api/settings/test-smtp/route.ts",
    "src/app/api/backup/route.ts",
    "src/app/api/export/xlsx/route.ts",
    "src/app/api/students/[id]/route.ts",
    "src/app/api/students/[id]/photo/route.ts",
    "src/app/api/tasks/[id]/route.ts",
    "src/app/api/tasks/[id]/attachments/route.ts",
    "src/app/api/tasks/[id]/feedback-audio/route.ts",
    "src/app/api/tasks/[id]/telegram/route.ts",
    "src/app/api/sessions/route.ts",
    "src/app/api/sessions/[id]/route.ts",
    "src/app/api/sessions/[id]/confirm/route.ts",
    "src/app/api/finance/route.ts",
    "src/app/api/grades/route.ts",
    "src/app/api/groups/route.ts",
    "src/app/api/messages/route.ts",
    "src/app/api/todos/route.ts",
    "src/app/api/copy-schedule/route.ts",
    "src/app/api/organization/route.ts",
    "src/app/api/templates/route.ts",
    "src/app/api/handouts/route.ts",
    "src/app/api/handouts/assignments/route.ts",
    "src/app/api/telegram/route.ts",
    "src/app/api/student-drive/status/route.ts",
]

GATE = ("    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود\n"
        "    const deny = await teacherOnly(request)\n"
        "    if (deny) return deny\n")

sig_re = re.compile(
    r"export async function (GET|POST|PUT|PATCH|DELETE)\(\s*"
    r"(?:(_)?request: Request(?:\s*,\s*\{ params \}: \w+\s*\|\s*\{[^}]*\})?)?\s*"
    r"(?:,\s*\{[^}]*\}\s*)?\)\s*(?::\s*[^{]+)?\{\n"
)

def patch(path: str) -> tuple[int, bool]:
    with open(path, encoding="utf-8") as f:
        src = f.read()
    if "teacherOnly" in src:
        return 0, False  # قبلاً پچ شده
    n = 0
    def add_gate(m):
        nonlocal n
        n += 1
        prefix = m.group(0)
        return prefix + GATE
    out = sig_re.sub(add_gate, src)
    if n == 0:
        return 0, False
    # import teacherOnly — بعد از اولین import
    imp = "import { teacherOnly } from '@/lib/rbac'\n"
    if imp not in out:
        lines = out.split("\n")
        # اولین خط import موجود
        for i, ln in enumerate(lines):
            if ln.startswith("import "):
                lines.insert(i, imp.rstrip("\n"))
                break
        else:
            lines.insert(0, imp.rstrip("\n"))
        out = "\n".join(lines)
    with open(path, "w", encoding="utf-8") as f:
        f.write(out)
    return n, True

total = 0
for p in FILES:
    try:
        n, changed = patch(p)
        total += n
        print(f"{'✓' if changed else '-'} {n} handler(s): {p}")
    except FileNotFoundError:
        print(f"✗ NOT FOUND: {p}")
print("TOTAL GATED:", total)
