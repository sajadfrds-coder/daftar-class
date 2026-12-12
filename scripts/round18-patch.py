#!/usr/bin/env python3
"""دور ۱۸ (تکمیل) — پچ دقیق pollinations: fail-fast روی سهمیهٔ روزانهٔ IP + نوت صادق."""
import re

PATH = '/home/z/my-project/src/lib/ai-providers.ts'
src = open(PATH, encoding='utf-8').read()
orig = src

# ۱) fail-fast سهمقهٔ روزانه: خط dailyCap + رد فوری، بدون تلاش‌های بی‌فایده
needle = """            const limited = /402|429|FREE_LIMIT|[Rr]etry after/i.test(msg)
            const modelGone = /404|not found/i.test(msg)"""
addition = """            const limited = /402|429|FREE_LIMIT|[Rr]etry after/i.test(msg)
            // دور ۱۸ (تکمیل): سهمقهٔ روزانهٔ IP («100 replies a day … resets at 00:00 UTC»)
            // با خواب ۶ث و تلاش مجدد حل نمی‌شود — تا ۱۶ ساعت دیگر! قبلاً زنجیره تا ۳۶
            // ثانیه روی همان سهمقهٔ مرده می‌خوابید (۲ مدل × ۳ تلاش × ۶ث). حالا فوری رد می‌شود.
            const dailyCap = /free limit reached|replies a day|resets at/i.test(msg)
            const modelGone = /404|not found/i.test(msg)
            if (dailyCap) throw e"""
assert src.count(needle) == 1, f'needle count = {src.count(needle)}'
src = src.replace(needle, addition)

# ۲) نوت صادق: واقعیت زندهٔ ۲۰۲۶-۱۲-۱۳ = ۱۰۰ پاسخ/روز برای هر IP (اگر از قبل اعمال شده، رد می‌شود)
src, n2 = re.subn(
    r"note: 'بدون توکن: هر ۴۵ ثانیه یک پاسخ[^']*'",
    "note: 'بدون توکن: ۱۰۰ پاسخ در روز برای هر IP (ریست نیم‌شب UTC) — با توکن رایگان نامحدود می‌شود'",
    src,
)
print(f'note replacements = {n2} (0 یعنی از قبل اعمال شده)')

assert src != orig
open(PATH, 'w', encoding='utf-8').write(src)
print('OK: pollinations fail-fast + نوت روزانه اعمال شد')
