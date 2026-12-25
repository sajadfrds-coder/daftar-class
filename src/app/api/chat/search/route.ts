import { NextResponse } from 'next/server'
import { schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { searchChatMessages } from '@/lib/chat-pins'

/**
 * دور ۶۹ — جست‌وجوی متنی در تاریخچهٔ گفتگو (سمت استاد).
 *
 * GET ?studentId=…&q=… → حداکثر ۵۰ نتیجهٔ تازه (جدیدترین اول)
 *
 * عبارت خالی = نتیجهٔ خالی. جست‌وجو بی‌حساس‌به‌حرف است (SQLite contains
 * حساس‌به‌حرف است؛ فیلتر نهایی در chat-pins با JS انجام می‌شود).
 * پیام‌های حذف‌شده (دور ۶۹) در نتایج نمی‌آیند.
 */

const NO_STORE = { 'Cache-Control': 'no-store, private' } as const

export async function GET(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')
    const q = (searchParams.get('q') || '').slice(0, 100)
    if (!studentId) {
      return NextResponse.json({ error: 'studentId الزامی است' }, { status: 400, headers: NO_STORE })
    }
    const teacher = await teacherContext(request)
    await assertOwnedStudent(teacher, studentId)
    const hits = await searchChatMessages(studentId, q)
    return NextResponse.json({ ok: true, hits }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}
