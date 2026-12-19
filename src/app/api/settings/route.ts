import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { getSmtp, getDrive, getTeacherName, effectivePublicBaseUrl, getPublicBaseUrlRaw, setSetting, getSetting, setDriveSettings } from '@/lib/settings'
import { isInternalUrl, isValidHttpUrl, normalizeBaseUrl } from '@/lib/url'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل
import type { DriveSettings, SmtpSettings } from '@/lib/types'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const [teacherName, smtp, drive, publicBaseUrl, publicBaseUrlRaw, taskDriveOn, quickLoginRec] = await Promise.all([
      getTeacherName(),
      getSmtp(),
      getDrive(),
      effectivePublicBaseUrl(request),
      getPublicBaseUrlRaw(),
      getSetting<boolean>('taskDriveOn'),
      getSetting<{ enabled?: boolean }>('dk_quick_login'),
    ])
    return NextResponse.json({
      teacherName,
      // دور ۵۲: ورود سریع بدون رمز — پیش‌فرض روشن (درخواست مالک)؛ با سوییچ خاموش می‌شود
      quickLoginOn: quickLoginRec?.enabled !== false,
      smtpConfigured: Boolean(smtp && smtp.user && smtp.pass),
      smtpFrom: smtp?.from || smtp?.user || null,
      smtpUser: smtp?.user || null,
      smtpHost: smtp?.host || 'smtp.gmail.com',
      smtpPort: smtp?.port || 465,
      driveConfigured: Boolean(drive && drive.clientId && drive.clientSecret),
      driveConnected: Boolean(drive && drive.refreshToken),
      driveTeacherEmail: drive?.teacherEmail || '',
      // دور ۴۱ — برای پیش‌پُر شدن فرم (کلیدها داخل کد/دیتابیس — نمایش فقط برای استاد)
      driveClientId: drive?.clientId || '',
      taskDriveOn: taskDriveOn !== false,
      publicBaseUrl,
      publicBaseUrlRaw,
    })
  } catch (e) {
    console.error('GET /api/settings error', e)
    return NextResponse.json({ error: 'خطا در دریافت تنظیمات' }, { status: 500 })
  }
}

export async function POST(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
    const _t12 = await teacherContext(request)
    if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
    const body = await safeJson<Record<string, any>>(request)

    if (body.teacherName !== undefined) {
      await setSetting('teacherName', String(body.teacherName).trim() || 'استاد')
    }

    // سند تکلیف در درایو شاگرد (نسخهٔ ۱۱)
    if (body.taskDriveOn !== undefined) {
      await setSetting('taskDriveOn', Boolean(body.taskDriveOn))
    }

    // ——— دور ۵۲: سوییچ ورود سریع بدون رمز ———
    if (body.quickLoginOn !== undefined) {
      await setSetting('dk_quick_login', { enabled: Boolean(body.quickLoginOn) })
    }

    // آدرس عمومی برنامه — همهٔ لینک‌های شاگرد از آن ساخته می‌شود
    if (body.publicBaseUrl !== undefined) {
      const raw = String(body.publicBaseUrl).trim()
      if (!raw) {
        // خالی = «خودکار»: لینک‌ها از همان آدرسی ساخته می‌شوند که برنامه از آن باز شده
        await setSetting('publicBaseUrl', '')
      } else {
        if (!isValidHttpUrl(raw) || isInternalUrl(raw)) {
          return NextResponse.json(
            {
              error:
                'این آدرس روی اینترنت عمومی باز نمی‌شود (داخلی یا نامعتبر است) — آدرس عمومی‌ای بگذار که روی گوشی شاگرد باز شود، مثل https://…',
            },
            { status: 400 }
          )
        }
        await setSetting('publicBaseUrl', normalizeBaseUrl(raw.replace(/^http:\/\//i, 'https://')))
      }
    }

    if (body.smtp) {
      const s = body.smtp
      const smtp: SmtpSettings = {
        host: String(s.host || 'smtp.gmail.com').trim(),
        port: parseInt(String(s.port || 465), 10),
        user: String(s.user || '').trim(),
        pass: String(s.pass || ''),
        from: String(s.from || s.user || '').trim(),
      }
      // اگر رمز خالی بود، رمز قبلی حفظ شود
      if (!smtp.pass) {
        const prev = await getSmtp()
        if (prev) smtp.pass = prev.pass
      }
      // مرحلهٔ ۵ ممیزی: ذخیرهٔ smtpِ بی‌user با toastِ موفقیت یعنی smtpConfigured=false
      // و مرگِ بی‌صدای ایمیل — سرور هم رد می‌کند (کلاینت فقط نخستین خط دفاعی است)
      if (!smtp.user) {
        return NextResponse.json({ error: 'برای ذخیرهٔ تنظیمات ایمیل، آدرس جیمیل لازم است' }, { status: 400 })
      }
      await setSetting('smtp', smtp)
    }

    if (body.drive) {
      const d = body.drive
      const prev = await getDrive()
      const drive: DriveSettings = {
        clientId: String(d.clientId || '').trim(),
        clientSecret: String(d.clientSecret || '').trim(),
        refreshToken: d.keepRefreshToken && prev ? prev.refreshToken : undefined,
        // جیمیل استاد برای هم‌رسانی پوشه‌های درایوِ شاگردها (نسخهٔ ۱۵) — حفظ می‌شود مگر آن‌که صریحاً عوض/حذف شود
        teacherEmail: d.teacherEmail !== undefined ? String(d.teacherEmail).trim() : prev?.teacherEmail,
      }
      // مرحلهٔ ۱۳ ممیزی: نوشتن از نقطهٔ واحدِ رمزکننده
      await setDriveSettings(drive)
    }

    // سینک فوری (نسخهٔ ۱۵): آدرس عمومی/تنظیمات تازه همان لحظه به نمونهٔ دیگر می‌رود
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/settings error', e)
    return NextResponse.json({ error: 'ذخیره تنظیمات ناموفق بود' }, { status: 500 })
  }
}
