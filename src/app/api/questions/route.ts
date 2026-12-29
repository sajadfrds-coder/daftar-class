import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, audit, errorResponse, HttpError } from '@/lib/rbac'
import { QUESTION_TYPE_LABELS } from '@/lib/exams'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON
import {
  QUESTION_CATEGORIES,
  QUESTION_TYPES,
  questionDedupKey,
  planQuestionImport,
  parsePortablePayload,
  buildBankExport,
  portableFilename,
  REPORT_MAX_REJECTED,
} from '@/lib/question-bank-core'  // دور ۸۴ (بند ۸۴ نقشهٔ راه) — بانک سؤال: import/export قابل‌حمل

/**
 * فاز ۲ — بانک سؤال:
 *  GET  → فهرست با فیلتر دسته/سطح/جست‌وجو + آمار؛ ?export=1 → خروجیِ قابل‌حملِ JSON (دور ۸۴)
 *  POST → add | update | delete | bulk_add | import (دور ۸۴ — ورودِ حذفِ تکراری‌دار)
 */

/** کلیدهایِ هویتِ بانکِ قابل‌دیدِ استاد — مبنای حذفِ تکراریِ ورودِ گروهی (دور ۸۴) */
async function existingQuestionKeys(teacherId: string): Promise<Set<string>> {
  const rows = await db.question.findMany({
    where: { OR: [{ teacherId }, { teacherId: null }] },
    select: { text: true, type: true },
  })
  return new Set(rows.map((x) => questionDedupKey({ text: x.text, type: x.type })))
}

/** ساختِ سؤال‌های پذیرفته‌شدهٔ برنامهٔ ورود — مشترک بین import و bulk_add */
async function createAccepted(teacherId: string, accepted: ReturnType<typeof planQuestionImport>['accepted']): Promise<number> {
  for (const q of accepted) {
    await db.question.create({
      data: {
        teacherId,
        category: q.category,
        type: q.type,
        text: q.text,
        options: q.options ? JSON.stringify(q.options) : null,
        answer: q.answer,
        explanation: q.explanation,
        tags: q.tags,
        level: q.level,
      },
    })
  }
  return accepted.length
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)

    // دور ۸۴ — خروجیِ قابل‌حملِ بانک: snapshot کاملِ متن/گزینه/پاسخ/تگ‌ها
    // (پشتیبان‌گیری و انتقالِ بانک بین حساب‌ها؛ مشترک‌ها هم داخلش هستند)
    if (searchParams.get('export') === '1') {
      const rows = await db.question.findMany({
        where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      })
      const at = new Date()
      const payload = buildBankExport(rows, at)
      return new NextResponse(JSON.stringify(payload, null, 2), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(portableFilename('bank', 'خروجی', at))}`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const category = searchParams.get('category') || ''
    const level = searchParams.get('level') || ''
    const q = (searchParams.get('q') || '').trim()

    const questions = await db.question.findMany({
      where: {
        OR: [{ teacherId: teacher.id }, { teacherId: null }],
        ...(category && category !== 'all' ? { category } : {}),
        ...(level && level !== 'all' ? { level } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    })

    const filtered = q
      ? questions.filter((x) => x.text.toLowerCase().includes(q.toLowerCase()) || (x.tags || '').includes(q))
      : questions

    const byCategory: Record<string, number> = {}
    for (const x of questions) byCategory[x.category] = (byCategory[x.category] || 0) + 1

    return NextResponse.json({
      questions: filtered.map((x) => ({
        id: x.id,
        category: x.category,
        level: x.level,
        type: x.type,
        typeLabel: QUESTION_TYPE_LABELS[x.type] || x.type,
        text: x.text,
        options: x.options ? (JSON.parse(x.options) as string[]) : null,
        answer: x.answer,
        explanation: x.explanation,
        tags: x.tags,
        createdAt: x.createdAt.toISOString(),
      })),
      byCategory,
      total: questions.length,
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')
    // دور ۸۴ — سقفِ بدنه برای ورودِ گروهی تا ۵۰۰ سؤال از ۲۵۶KB به ۵۱۲KB؛ بقیهٔ actions هم‌سقفِ قبل
    const body = await safeJson<Record<string, any>>(request, 512_000)
    const action = String(body.action || '')

    const CATEGORIES = QUESTION_CATEGORIES
    const TYPES = QUESTION_TYPES

    if (action === 'add' || action === 'update') {
      const text = String(body.text || '').trim()
      if (!text) throw new HttpError(400, 'متن سؤال را بنویس')
      const category = CATEGORIES.includes(body.category) ? body.category : 'mixed'
      const type = TYPES.includes(body.type) ? body.type : 'mc'
      let options: string[] | null = null
      if (type === 'mc') {
        const raw = Array.isArray(body.options) ? body.options.map((o: unknown) => String(o).trim()).filter(Boolean) : []
        if (raw.length < 2) throw new HttpError(400, 'سؤال چندگزینه‌ای حداقل ۲ گزینه می‌خواهد')
        options = raw.slice(0, 6)
      }
      const answer = String(body.answer ?? '').trim() || null
      if (type !== 'open' && !answer) throw new HttpError(400, 'پاسخ درست را مشخص کن')

      const data = {
        category,
        type,
        text: text.slice(0, 1000),
        options: options ? JSON.stringify(options) : null,
        answer,
        explanation: body.explanation ? String(body.explanation).slice(0, 1000) : null,
        tags: body.tags ? String(body.tags).slice(0, 200) : null,
        level: body.level ? String(body.level) : null,
      }

      if (action === 'add') {
        const q = await db.question.create({ data: { ...data, teacherId: teacher.id } })
        void kickSync()
        return NextResponse.json({ ok: true, id: q.id })
      }
      const id = String(body.id || '')
      const existing = await db.question.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'سؤال پیدا نشد')
      if (!existing.teacherId && teacher.role !== 'owner') throw new HttpError(403, 'سؤال مشترک فقط با حساب مالک قابل ویرایش است')
      await db.question.update({ where: { id }, data })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const existing = await db.question.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'سؤال پیدا نشد')
      // اپدیت فوق‌سنگین — سؤال مشترک (بدون مالک) فقط مالک سازمان می‌تواند تغییر دهد؛
      // قبلاً هر استاد با دسترسی نوشتن می‌توانست سؤال/آزمونِ همه را خراب کند
      if (!existing.teacherId && teacher.role !== 'owner') throw new HttpError(403, 'سؤال مشترک فقط با حساب مالک قابل حذف است')
      await entomb('questions', [id])
      // اپدیت فوق‌سنگین — جاروی آزمون‌های ارجاع‌دار: حذف سؤال قبلاً questionIds همهٔ
      // آزمون‌ها را یتیم می‌گذاشت؛ شمارش سؤال دروغ می‌گفت و نمرهٔ دو شاگرد که یکی
      // قبل و یکی بعد از حذف شروع کرده بود با مخرج‌های مختلف محاسبه می‌شد
      const exams = await db.exam.findMany({ select: { id: true, questionIds: true } }).catch(() => [])
      for (const ex of exams) {
        try {
          const ids = JSON.parse(ex.questionIds || '[]') as string[]
          if (!ids.includes(id)) continue
          const cleaned = ids.filter((x) => x !== id)
          await db.exam.update({ where: { id: ex.id }, data: { questionIds: JSON.stringify(cleaned) } })
        } catch { /* JSON خراب این آزمون را رد می‌کنیم */ }
      }
      await db.question.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'bulk_add' || action === 'import') {
      // دور ۸۴ — ورودِ گروهی از AI/فایل/چسباندنِ خروجی: همه از یک برنامه می‌گذرند —
      // حذفِ تکراری (داخلِ دسته و مقابلِ بانک)، سقفِ ۵۰۰، گزارشِ ردِ آیتم‌به‌آیتم.
      // قبلاً bulk_add هر بارِ paste یک نسخهٔ دوبله می‌ساخت و بدونِ سقف و بی‌گزارش بود.
      const rawItems: unknown[] = Array.isArray(body.items) ? body.items : []
      if (typeof body.file === 'string' && body.file.trim()) {
        // چسباندنِ خودِ فایلِ خروجیِ بانک (round-trip کاملِ export → import)
        const parsed = parsePortablePayload(body.file, 'bank')
        if (!parsed.ok) throw new HttpError(400, parsed.reason)
        rawItems.push(...parsed.value.questions)
      }
      const plan = planQuestionImport(rawItems, await existingQuestionKeys(teacher.id))
      const created = await createAccepted(teacher.id, plan.accepted)
      await audit({
        actor: teacher,
        action: action === 'import' ? 'question_import' : 'question_bulk',
        entity: 'Question',
        detail: `${created} ساخته / ${plan.duplicateCount} تکراری / ${plan.rejected.length} رد`,
      })
      void kickSync()
      return NextResponse.json({
        ok: true,
        created,
        skippedDuplicates: plan.duplicateCount,
        overLimit: plan.overLimitCount,
        rejectedTotal: plan.rejected.length,
        rejected: plan.rejected.slice(0, REPORT_MAX_REJECTED),
      })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
