import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { currentTeacher } from '@/lib/teachers'
import { getVapidPublicKey } from '@/lib/push'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/** اشتراک اعلان مرورگر استاد (Web Push) — دور ۱۲: فقط استادِ واردشده */

export async function GET(request: Request) {
  try {
    const teacher = await currentTeacher(request)
    if (!teacher) {
      return NextResponse.json(
        { error: 'برای این کار باید وارد شوی', loginRequired: true },
        { status: 401 }
      )
    }
    const publicKey = await getVapidPublicKey()
    return NextResponse.json({ publicKey })
  } catch (e) {
    console.error('GET /api/push error', e)
    return NextResponse.json({ error: 'دریافت کلید اعلان ناموفق بود' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: اشتراک ناشناس یعنی کانال نشت اعلان‌های استاد
    // (نام شاگرد/تکلیف به مرورگر مهاجم می‌رفت)
    const teacher = await currentTeacher(request)
    if (!teacher) {
      return NextResponse.json(
        { error: 'برای این کار باید وارد شوی', loginRequired: true },
        { status: 401 }
      )
    }
    const body = await safeJson<Record<string, any>>(request)
    const endpoint = String(body.endpoint || '')
    const keys = body.keys as { p256dh?: string; auth?: string } | undefined
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return NextResponse.json({ error: 'اشتراک نامعتبر است' }, { status: 400 })
    }
    const existing = await db.pushSubscription.findUnique({ where: { endpoint } })
    if (existing) {
      // دور ۴۱ — مالکیت endpoint: اشتراکِ ثبت‌شدهٔ استادِ دیگر قابل تصاحب نیست —
      // قبلاً هر استادِ واردشده می‌توانست با POSTِ همان endpoint، teacherId را به
      // خودش بازنویسی کند (نشتِ اعلان‌ها/DoS). اشتراکِ قدیمیِ بی‌مالک (null —
      // پیش از دور ۱۲) برای نخستین استادِ واردشده قابل ادعاست، مثل بقیهٔ منابع.
      if (existing.teacherId && existing.teacherId !== teacher.id) {
        return NextResponse.json({ error: 'این اشتراک متعلق به حساب دیگری است' }, { status: 409 })
      }
      await db.pushSubscription.update({
        where: { endpoint },
        // دور ۱۲ — مالکیت اشتراک ثبت می‌شود تا اعلان‌ها فقط به استادِ خودش برود
        data: { p256dh: keys.p256dh, auth: keys.auth, teacherId: teacher.id },
      })
    } else {
      await db.pushSubscription.create({
        data: { endpoint, p256dh: keys.p256dh, auth: keys.auth, teacherId: teacher.id },
      })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/push error', e)
    return NextResponse.json({ error: 'ثبت اشتراک اعلان ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const teacher = await currentTeacher(request)
    if (!teacher) {
      return NextResponse.json(
        { error: 'برای این کار باید وارد شوی', loginRequired: true },
        { status: 401 }
      )
    }
    const body = await safeJson<Record<string, any>>(request).catch(() => ({} as Record<string, any>))
    const endpoint = String(body.endpoint || '')
    if (endpoint) {
      // دور ۴۱ — مالکیت‌سنجی حذف: قبلاً هر استادِ واردشده می‌توانست با endpoint،
      // اشتراکِ استادِ دیگر را حذف کند (DoS اعلان‌ها). اکنون فقط اشتراکِ خودش
      // + اشتراک‌های قدیمیِ بی‌مالک (همان قلمروِ ارسالِ sendPushToTeachers)
      await db.pushSubscription.deleteMany({
        where: { endpoint, OR: [{ teacherId: teacher.id }, { teacherId: null }] },
      })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/push error', e)
    return NextResponse.json({ error: 'حذف اشتراک ناموفق بود' }, { status: 500 })
  }
}
