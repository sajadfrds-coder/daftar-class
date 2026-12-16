import { NextResponse } from 'next/server'
import { checkEgress } from '@/lib/ai-providers'

/**
 * تشخیص مسیر خروج سرور (نسخهٔ ۲۵) — عمومی و بی‌رمز:
 *  • کشور و شهرِ آی‌پی خروجی (آی‌پی ماسک‌شده — دو بایت اول)
 *  • Google AI از این سرور آزاد است یا منطقه‌محدود؟
 *  • Google API عمومی (درایو) و api.telegram.org
 * هیچ کلید یا رمزی جایی نمی‌رود — فقط جواب بله/خیر و کد وضعیت.
 * برای پنل استاد، صفحهٔ وضعیت ربات و تشخیص «چرا Gemini جواب نمی‌دهد».
 */
export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get('force') === '1'
  try {
    const info = await checkEgress(force)
    return NextResponse.json(info, { headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    return NextResponse.json(
      { at: Date.now(), error: e instanceof Error ? e.message : 'unknown' },
      { status: 500, headers: { 'cache-control': 'no-store' } }
    )
  }
}
