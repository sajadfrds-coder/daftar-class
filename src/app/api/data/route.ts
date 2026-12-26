import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSmtp, getDrive, getTeacherName, effectivePublicBaseUrl, getPublicBaseUrlRaw } from '@/lib/settings'
import { getTelegram, getBotUsername } from '@/lib/telegram'
import { runMaintenanceThrottled } from '@/lib/scheduler'
import { ensureDefaultTeacher, currentTeacher, listTeachers } from '@/lib/teachers'
import type { AppData, StudentStats, StudentWithStats, TaskDTO } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * فاز ۲ (۱۵) — seed از مسیرهای داغ خارج شد: فقط در instrumentation هنگام بالاآمدن
 * سرور اجرا می‌شود (و /api/reset برای reseed). این‌جا فقط استادِ پیش‌فرض نگه داشته
 * شده که خودش هم سبک شده (مرحلهٔ ۱۴) و حداکثر هر ۶۰ ثانیه یک‌بار کامل اجرا می‌شود.
 * اولین درخواستِ پروسه همیشه اجرا می‌شود (پوششِ اگر instrumentation در محیطی بالا نیامده باشد).
 */
const BOOTSTRAP_INTERVAL_MS = 60_000
let bootstrapLastOk = 0

async function bootstrapIfNeeded(): Promise<void> {
  if (Date.now() - bootstrapLastOk < BOOTSTRAP_INTERVAL_MS) return
  await ensureDefaultTeacher()
  bootstrapLastOk = Date.now()
}

/** دور ۲۱ — پارس ایمن قالب تکلیف: JSON خراب = فهرست خالی، نه کرش ۵۰۰ */
function safeTemplateItems(raw: string): string[] {
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    console.warn('[data] قالب تکلیف با JSON خراب نادیده گرفته شد')
    return []
  }
}

/**
 * دسترسی‌های تفصیلی شاگرد (نسخهٔ ۱۴) — ستون permissions ممکن است در دیتابیس‌های
 * قدیمی هنوز نباشد؛ با SQL خام می‌خوانیم تا به نسخهٔ کلاینت پرایما وابسته نباشد.
 * اگر ستون وجود نداشت، null برمی‌گردد (پیش‌فرض = همه فعال) و پس از db push
 * خودکار مقدار واقعی می‌آید. فقط خطای «no such column» کش می‌شود (خطای قفل نه).
 */
let studentPermsColumnMissing = false

async function fetchStudentPermissions(teacherId: string): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (studentPermsColumnMissing) return out
  try {
    const rows = await db.$queryRawUnsafe(
      'SELECT id, permissions FROM Student WHERE teacherId = ? AND archived = 0',
      teacherId
    ) as { id: string; permissions: string | null }[]
    for (const r of rows) out.set(r.id, r.permissions)
  } catch (e) {
    if (/no such column/i.test(e instanceof Error ? e.message : String(e))) studentPermsColumnMissing = true
  }
  return out
}

export async function GET(request: Request) {
  try {
    // استادِ جاری — داده‌ها فقط از او دیده می‌شود (حالت چند-استاد)
    // دور ۲۱: احراز هویت **قبل از** بوت‌استرپ/عملیات جانبی انجام می‌شود
    const teacher = await currentTeacher(request)
    if (!teacher) {
      return NextResponse.json({ loginRequired: true }, { status: 401 })
    }

    await bootstrapIfNeeded()

    // تکالیف هفتگی و یادآوری‌های خودکار — حداکثر هر ۱۰ دقیقه، نه در هر Poll
    runMaintenanceThrottled().catch(() => {})

    // سه کوئری مستقل (بدون تودرتوییِ تکراری) و گروه‌بندی در حافظه —
    // قبلاً جلسات و تکالیف هر شاگرد دو بار (هم داخل student هم جدا) لود می‌شدند
    const [students, sessionsRaw, tasksRaw, teacherName, smtp, drive, publicBaseUrl, publicBaseUrlRaw, templatesRaw, telegram, telegramBotUsername, teachers, permsById] = await Promise.all([
      // فقط ستون‌هایی که واقعاً به کلاینت می‌روند — ستون‌های سنگین شاگرد
      // (analysis، tags، learningStyle، …) دیگر از SQLite خوانده نمی‌شوند
      db.student.findMany({
        where: { archived: false, teacherId: teacher.id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, name: true, email: true, level: true, notes: true,
          // دور ۲۲ (P0): توکن شاگرد/والد دیگر در payload عمومی داشبورد نمی‌آید —
          // فقط از /api/student-tokens با احراز هویت و در لحظهٔ نیاز (QR، کپی لینک، ایمیل) گرفته می‌شود
          telegramChatId: true, createdAt: true, birthYear: true, goal: true, materials: true,
          photoPath: true, status: true, monthlyGoalMinutes: true, parentEmail: true, parentChatId: true,
          familyKey: true, teacherId: true, birthday: true, xp: true, recordPracticeMin: true,
          badges: true, silencioUntil: true,
        },
      }),
      db.session.findMany({
        // دور ۲۱: هم‌ساز با فیلتر شاگردها — جلسات شاگردان آرشیوشده دیگر در خروجی اصلی نیست
        where: { student: { teacherId: teacher.id, archived: false } },
        orderBy: { date: 'desc' },
        select: {
          id: true, studentId: true, date: true, durationMin: true, topics: true, notes: true,
          status: true, createdAt: true, confirmStatus: true, confirmNote: true,
        },
      }),
      db.task.findMany({
        where: { student: { teacherId: teacher.id, archived: false } },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, studentId: true, title: true, dueDate: true, status: true, sentAt: true, sentVia: true,
          recurring: true, recurringWeekday: true, recurringDueDays: true, parentTaskId: true,
          remindedAt: true, reminderCount: true, dependsOnTaskId: true, pairId: true, tgSentAt: true,
          timeSpentMin: true, timeReportedAt: true, createdAt: true,
          // به‌جای کل رکورد شاگرد (include) فقط نام/ایمیل لازم است —
          // قبلاً فیلدهای سنگین مثل analysis با هر تکلیف تکرار می‌شد
          student: { select: { name: true, email: true } },
          items: {
            orderBy: { order: 'asc' },
            select: { id: true, text: true, order: true, done: true, difficulty: true, confidence: true },
          },
          submission: {
            select: {
              id: true, taskId: true, driveLink: true, note: true, fileName: true, filePath: true,
              quality: true, feedback: true, audioPath: true, audioName: true, practiceSeconds: true,
              feedbackAudioPath: true, feedbackAudioName: true, submittedAt: true, checkedAt: true,
              // دور ۸۱ — بازگشت برای اصلاح + نوبت تحویل
              attemptNo: true, returnedAt: true, revisionNote: true,
            },
          },
          attachments: { select: { id: true, fileName: true, filePath: true } },
          edits: { orderBy: { at: 'desc' }, take: 30, select: { id: true, summary: true, at: true } },
        },
      }),
      getTeacherName(),
      getSmtp(),
      getDrive(),
      effectivePublicBaseUrl(request),
      getPublicBaseUrlRaw(),
      db.taskTemplate.findMany({ orderBy: { createdAt: 'desc' } }),
      getTelegram(),
      getBotUsername(),
      listTeachers(),
      fetchStudentPermissions(teacher.id),
    ])

    // گروه‌بندی در حافظه
    const sessionsByStudent = new Map<string, typeof sessionsRaw>()
    for (const s of sessionsRaw) {
      const list = sessionsByStudent.get(s.studentId)
      if (list) list.push(s)
      else sessionsByStudent.set(s.studentId, [s])
    }
    const tasksByStudent = new Map<string, typeof tasksRaw>()
    for (const t of tasksRaw) {
      const list = tasksByStudent.get(t.studentId)
      if (list) list.push(t)
      else tasksByStudent.set(t.studentId, [t])
    }
    const studentNameById = new Map(students.map((s) => [s.id, s.name]))

    const studentsOut: StudentWithStats[] = students.map((s) => {
      const sTasks = tasksByStudent.get(s.id) ?? []
      const sSessions = (sessionsByStudent.get(s.id) ?? []).slice().sort((a, b) => b.date.getTime() - a.date.getTime())
      const qualities = sTasks
        .map((t) => t.submission?.quality)
        .filter((q): q is number => typeof q === 'number')
      // جلسات لغوشده ساعت تدریس حساب نمیشوند
      const heldSessions = sSessions.filter((x) => x.status !== 'canceled')
      const stats: StudentStats = {
        totalMin: heldSessions.reduce((sum, x) => sum + x.durationMin, 0),
        sessionCount: heldSessions.length,
        canceledCount: sSessions.filter((x) => x.status === 'canceled').length,
        taskCount: sTasks.length,
        submittedCount: sTasks.filter((t) => t.status === 'submitted').length,
        checkedCount: sTasks.filter((t) => t.status === 'checked').length,
        pendingCount: sTasks.filter((t) => t.status === 'pending').length,
        avgQuality: qualities.length
          ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
          : null,
        lastSessionDate: heldSessions[0]?.date?.toISOString() ?? null,
      }
      return {
        id: s.id,
        name: s.name,
        email: s.email,
        level: s.level,
        notes: s.notes,
        telegramChatId: s.telegramChatId,
        createdAt: s.createdAt.toISOString(),
        birthYear: s.birthYear,
        goal: s.goal,
        materials: s.materials,
        photoPath: s.photoPath,
        status: s.status,
        monthlyGoalMinutes: s.monthlyGoalMinutes,
        parentEmail: s.parentEmail,
        parentChatId: s.parentChatId,
        familyKey: s.familyKey,
        teacherId: s.teacherId,
        // ——— ربات نسخهٔ ۴ ———
        birthday: s.birthday,
        xp: s.xp,
        recordPracticeMin: s.recordPracticeMin,
        badges: s.badges,
        silencioUntil: s.silencioUntil ? s.silencioUntil.toISOString() : null,
        // ——— دسترسی‌های تفصیلی (نسخهٔ ۱۴) ———
        permissions: permsById.get(s.id) ?? null,
        stats,
      }
    })

    const sessions = sessionsRaw.map((s) => ({
      id: s.id,
      studentId: s.studentId,
      studentName: studentNameById.get(s.studentId) ?? '',
      date: s.date.toISOString(),
      durationMin: s.durationMin,
      topics: s.topics,
      notes: s.notes,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
      confirmStatus: s.confirmStatus ?? null,
      // confirmSentAt / confirmAnswerAt از payload حذف شدند — هیچ مصرف‌کننده‌ای در
      // کلاینت ندارند (فقط ربات در دیتابیس می‌نویسد) و SessionDTO آن‌ها optional است.
      confirmNote: s.confirmNote ?? null,
    }))

    const tasks: TaskDTO[] = tasksRaw.map((t) => ({
      id: t.id,
      studentId: t.studentId,
      studentName: t.student.name,
      studentEmail: t.student.email,
      title: t.title,
      dueDate: t.dueDate?.toISOString() ?? null,
      status: t.status as TaskDTO['status'],
      sentAt: t.sentAt?.toISOString() ?? null,
      sentVia: t.sentVia,
      recurring: t.recurring,
      recurringWeekday: t.recurringWeekday,
      recurringDueDays: t.recurringDueDays,
      parentTaskId: t.parentTaskId,
      remindedAt: t.remindedAt?.toISOString() ?? null,
      reminderCount: t.reminderCount,
      dependsOnTaskId: t.dependsOnTaskId,
      pairId: t.pairId,
      tgSentAt: t.tgSentAt?.toISOString() ?? null,
      timeSpentMin: t.timeSpentMin ?? null,
      timeReportedAt: t.timeReportedAt?.toISOString() ?? null,
      attachments: t.attachments.map((a) => ({ id: a.id, fileName: a.fileName, filePath: a.filePath })),
      createdAt: t.createdAt.toISOString(),
      items: t.items.map((i) => ({ id: i.id, text: i.text, order: i.order, done: i.done, difficulty: i.difficulty, confidence: i.confidence })),
      edits: t.edits.map((e) => ({ id: e.id, summary: e.summary, at: e.at.toISOString() })),
      submission: t.submission
        ? {
            id: t.submission.id,
            taskId: t.submission.taskId,
            driveLink: t.submission.driveLink,
            note: t.submission.note,
            fileName: t.submission.fileName,
            filePath: t.submission.filePath,
            quality: t.submission.quality,
            feedback: t.submission.feedback,
            audioPath: t.submission.audioPath,
            audioName: t.submission.audioName,
            practiceSeconds: t.submission.practiceSeconds,
            feedbackAudioPath: t.submission.feedbackAudioPath,
            feedbackAudioName: t.submission.feedbackAudioName,
            submittedAt: t.submission.submittedAt.toISOString(),
            checkedAt: t.submission.checkedAt?.toISOString() ?? null,
          }
        : null,
    }))

    const data: AppData = {
      students: studentsOut,
      sessions,
      tasks,
      templates: templatesRaw.map((tpl) => ({
        id: tpl.id,
        name: tpl.name,
        // دور ۲۱: JSON خراب دیگر کل داشبورد را با ۵۰۰ نمی‌شکند — قالب معیوب عملاً خالی می‌شود
        items: safeTemplateItems(tpl.items),
        createdAt: tpl.createdAt.toISOString(),
      })),
      teachers,
      currentTeacher: teacher,
      settings: {
        teacherName,
        smtpConfigured: Boolean(smtp && smtp.user && smtp.pass),
        smtpFrom: smtp?.from || smtp?.user || null,
        // مرحلهٔ ۵ ممیزی: برای پیش‌پرکردنِ فرم SMTP (رمز هرگز برنمی‌گردد)
        smtpUser: smtp?.user || null,
        smtpHost: smtp?.host || 'smtp.gmail.com',
        smtpPort: smtp?.port || 465,
        driveConfigured: Boolean(drive && drive.clientId && drive.clientSecret),
        driveConnected: Boolean(drive && drive.refreshToken),
        publicBaseUrl,
        publicBaseUrlRaw,
        telegramConfigured: Boolean(telegram && telegram.botToken),
        telegramBotUsername,
        telegramChannelConfigured: Boolean(telegram && telegram.botToken && telegram.channelChatId),
      },
    }

    // دادهٔ شخصی هر استاد است — هیچ لایه‌ای (مرورگر/پروکسی) نباید کشش کند
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('GET /api/data error', e)
    return NextResponse.json({ error: 'خطا در دریافت داده‌ها' }, { status: 500 })
  }
}
