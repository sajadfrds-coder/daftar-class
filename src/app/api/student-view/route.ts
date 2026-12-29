import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { getBotUsername, autoSyncThrottled } from '@/lib/telegram'
import { persianMonthStart } from '@/lib/jalali'
import { monthlyPoints } from '@/lib/analytics'
import { studentPerms } from '@/lib/permissions'

/** پاسخ این مسیر شخصیِ شاگرد است (توکن در URL) — هرگز کش نشود */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

// رتبهٔ کلاس نیاز به اسکن تحویل‌های همهٔ شاگردها دارد — پرهزینه است.
// چون صفحه هر ۶۰ ثانیه رفرش می‌شود، نتیجهٔ اسکن ۳۰ ثانیه در حافظه می‌ماند
// تا رفرش‌های پی‌درپی صفحات شاگردها سبک بمانند (امتیاز خود شاگرد همیشه تازه محاسبه می‌شود).
const RANK_TTL_MS = 30_000
let classRankCache: { at: number; pts: Map<string, number>; total: number } | null = null

export async function GET(request: Request) {
  try {
    await schemaReady
    // اگر شاگرد همین الان از تلگرام برگشته باشد (پس از زدن Start)،
    // سینک اهرم‌شده گفتگوی او را وصل می‌کند — بدون دخالت استاد
    autoSyncThrottled().catch(() => {})
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })

    // کل رکورد شاگرد لازم است (permissions برای گیت دسترسی‌ها، نسخهٔ ۱۴).
    // ستون‌های اضافی فقط یک ردیف‌اند — انتقال JSON همان trimmed می‌ماند.
    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    const [tasks, teacherName, telegramBotUsername, sessions, upcoming] = await Promise.all([
      // فقط فیلدهایی که صفحهٔ شاگرد واقعاً رندر می‌کند — نه کل رکورد تکلیف
      // (فیلدهای حذف‌شده: sentAt / order / doneAt / audioName / feedbackAudioName …)
      db.task.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          dueDate: true,
          status: true,
          createdAt: true,
          dependsOnTaskId: true,
          pairId: true,
          parentTaskId: true,
          items: {
            orderBy: { order: 'asc' },
            select: { id: true, text: true, done: true, difficulty: true, confidence: true },
          },
          submission: {
            select: {
              driveLink: true,
              note: true,
              fileName: true,
              audioPath: true,
              feedbackAudioPath: true,
              practiceSeconds: true,
              submittedAt: true,
              feedback: true,
              quality: true,
              // دور ۸۱ — بنرِ «برگشت برای اصلاح» در کارت شاگرد
              attemptNo: true,
              returnedAt: true,
              revisionNote: true,
              // دور ۸۳ — وضعیت آینهٔ درایوِ خودِ شاگرد
              studentDriveLink: true,
              // دور ۸۷ — فایل‌های تحویلِ چندفایلی (SubmissionFile) برای
              // فهرستِ «فایل‌های ارسال‌شده» در کارت شاگرد
              files: {
                orderBy: { fileNumber: 'asc' },
                select: {
                  fileName: true,
                  filePath: true,
                  fileSize: true,
                  mimeType: true,
                  driveLink: true,
                  fileNumber: true,
                },
              },
            },
          },
          attachments: { select: { id: true, fileName: true, filePath: true } },
        },
      }),
      getTeacherName(),
      // با کش درون‌حافظه‌ای — دیگر هر باز شدن صفحهٔ شاگرد منتظر api.telegram.org نمی‌ماند
      getBotUsername().catch(() => null),
      db.session.findMany({
        where: { studentId: student.id, status: { in: ['held', 'makeup'] } },
        orderBy: { date: 'desc' },
        take: 6,
        include: { feedback: true },
      }),
      // کلاس‌های پیش‌رو + وضعیت تایید (نسخهٔ ۶: بعد از تایید شاگرد در پروفایل ثبت می‌شود)
      db.session.findMany({
        where: { studentId: student.id, date: { gte: new Date() }, status: { not: 'canceled' } },
        orderBy: { date: 'asc' },
        take: 4,
      }),
    ])

    // پیوستهای تکلیف مادر برای نسخههای هفتگی هم نمایش داده میشود
    const parentIds = [...new Set(tasks.map((t) => t.parentTaskId).filter(Boolean) as string[])]
    const parentAttachments = parentIds.length
      ? await db.taskAttachment.findMany({
          where: { taskId: { in: parentIds } },
          select: { taskId: true, id: true, fileName: true, filePath: true },
        })
      : []
    const attMap = new Map(parentAttachments.map((a) => [a.taskId, a]))

    // هم‌تمرینیهای تکالیف جفتی — نام شاگردهای دیگر با همان pairId
    const pairIds = [...new Set(tasks.map((t) => t.pairId).filter(Boolean) as string[])]
    const pairTasks = pairIds.length
      ? await db.task.findMany({
          where: { pairId: { in: pairIds }, studentId: { not: student.id }, student: { teacherId: student.teacherId } },
          select: { pairId: true, student: { select: { name: true } } },
        })
      : []
    const pairPartners = new Map<string, string[]>()
    for (const pt of pairTasks) {
      const list = pairPartners.get(pt.pairId!) || []
      if (!list.includes(pt.student.name)) list.push(pt.student.name)
      pairPartners.set(pt.pairId!, list)
    }

    // تکلیف وابسته — قفل تا تحویلِ تکلیف مبنا
    const taskById = new Map(tasks.map((t) => [t.id, t]))
    const isLocked = (t: (typeof tasks)[number]): { locked: boolean; lockedByTitle: string | null } => {
      if (!t.dependsOnTaskId) return { locked: false, lockedByTitle: null }
      const dep = taskById.get(t.dependsOnTaskId)
      // دور ۲۲ (P1-7) fail-closed: اگر تکلیفِ مبنا حذف/گم شده، تکلیف وابسته «قفل» می‌ماند —
      // ناسازگاری داده نباید مرحله‌ای را خودکار باز کند (قبلاً باز می‌شد)
      if (!dep) return { locked: true, lockedByTitle: null }
      // اگر تکلیف مبنا تحویل یا بررسی شده → باز است
      if (dep.status === 'submitted' || dep.status === 'checked') {
        return { locked: false, lockedByTitle: null }
      }
      return { locked: true, lockedByTitle: dep.title }
    }

    // مجموع دقیقههای تمرین این ماه شمسی (هدف ماهانه)
    const monthStart = persianMonthStart(new Date())
    const monthPracticeMinutes = Math.round(
      tasks
        .filter((t) => t.submission && new Date(t.submission.submittedAt) >= monthStart)
        .reduce((sum, t) => sum + (t.submission?.practiceSeconds ?? 0), 0) / 60
    )

    // رتبهٔ ماه شمسی در کلاس — امتیاز همهٔ شاگردها با همین روش محاسبه می‌شود
    // (اسکن کلاس با کش ۳۰ ثانیه‌ای سبک شده؛ امتیاز خود شاگرد همیشه تازه است)
    let rank = classRankCache && Date.now() - classRankCache.at < RANK_TTL_MS ? classRankCache : null
    if (!rank) {
      const classStudents = await db.task.findMany({
        where: {
          status: { not: 'pending' },
          submission: { submittedAt: { gte: monthStart } },
          // دور ۲۱: رتبه فقط در کلاسِ همین استاد محاسبه می‌شود، نه کل سامانه
          student: { teacherId: student.teacherId, archived: false },
        },
        select: { studentId: true, dueDate: true, submission: { select: { submittedAt: true, quality: true } } },
      })
      const ptsByStudent = new Map<string, number>()
      for (const t of classStudents) {
        if (!t.submission) continue
        let pts = (ptsByStudent.get(t.studentId) || 0) + 10
        if (t.submission.quality) pts += t.submission.quality * 5
        if (t.dueDate && t.submission.submittedAt <= t.dueDate) pts += 5
        ptsByStudent.set(t.studentId, pts)
      }
      // همهٔ شاگردهای کلاس در شمارش رتبه حاضرند (حتی بی‌امتیاز)
      const allClassStudents = await db.student.findMany({
        where: { archived: false, teacherId: student.teacherId },
        select: { id: true },
      })
      rank = {
        at: Date.now(),
        pts: ptsByStudent,
        total: new Set(allClassStudents.map((s) => s.id)).size,
      }
      classRankCache = rank
    }
    const myPoints = monthlyPoints(
      tasks.map((t) => ({
        id: t.id,
        studentId: student.id,
        studentName: student.name,
        title: t.title,
        status: t.status,
        dueDate: t.dueDate?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
        items: [],
        submission: t.submission
          ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality }
          : null,
      })),
      monthStart.toISOString()
    )
    const ptsByStudent = rank.pts
    ptsByStudent.set(student.id, myPoints)
    const ranked = [...ptsByStudent.entries()].sort((a, b) => b[1] - a[1])
    const myRank = ranked.findIndex(([id]) => id === student.id) + 1

    // نظرسنجی آخرین جلسه — اگر در ۱۰ روز گذشته باشد و هنوز نظر نداده
    const TEN_DAYS = 10 * 24 * 3600 * 1000
    const surveyTarget = sessions.find(
      (s) => !s.feedback && Date.now() - s.date.getTime() <= TEN_DAYS && s.date.getTime() <= Date.now()
    )

    // وضعیت گوگل درایو شخصی شاگرد (نسخهٔ ۱۵) — فقط وضعیت و شمار فایل‌ها لازم است.
    // ممکن است PrismaClient این محیط هنوز مدل GoogleConnection را نداشته باشد
    // (کلاینت/دیتابیس قدیمی‌تر از اسکیما) — دسترسیِ امن: اتصال «قطع» فرض می‌شود
    // و صفحهٔ شاگرد هرگز به‌خاطر درایو نمی‌شکند.
    const gconnModel = (
      db as unknown as {
        googleConnection?: {
          findUnique: (args: {
            where: { studentId: string }
            select: { status: true; filesCount: true }
          }) => Promise<{ status: string; filesCount: number } | null>
        }
      }
    ).googleConnection
    const gconn = gconnModel
      ? await gconnModel
          .findUnique({
            where: { studentId: student.id },
            select: { status: true, filesCount: true },
          })
          .catch(() => null)
      : null

    return NextResponse.json(
      {
        name: student.name,
        level: student.level,
        teacherName,
        monthlyGoalMinutes: student.monthlyGoalMinutes,
        monthPracticeMinutes,
        telegramBotUsername,
        telegramConnected: Boolean(student.telegramChatId),
        // گوگل درایو شخصی — وصل است یا نه + تعداد فایل‌ها (ایمیل نمایش داده نمی‌شود)
        googleDrive: gconn && gconn.status === 'active'
          ? { connected: true, filesCount: gconn.filesCount }
          : { connected: false, filesCount: 0 },
        // دسترسی‌های تفصیلی این شاگرد (نسخهٔ ۱۴) — بخش خاموش از صفحه حذف می‌شود
        permissions: studentPerms(student),
        // رتبهٔ ماه در کلاس (امتیاز در هدر از دادهٔ تکالیف خودِ شاگرد محاسبه می‌شود)
        monthRank: { rank: myRank, total: rank.total },
        // کلاس‌های پیش‌رو + وضعیت تایید شاگرد
        upcomingSessions: upcoming.map((s) => ({
          id: s.id,
          date: s.date.toISOString(),
          topics: s.topics,
          durationMin: s.durationMin,
          confirmStatus: s.confirmStatus,
        })),
        // جلسهای که نظر میخواهد
        feedbackRequest: surveyTarget
          ? { sessionId: surveyTarget.id, date: surveyTarget.date.toISOString(), topics: surveyTarget.topics }
          : null,
      tasks: tasks.map((t) => {
        const attachments = [
          ...t.attachments,
          ...(t.parentTaskId && attMap.has(t.parentTaskId) ? [attMap.get(t.parentTaskId)!] : []),
        ]
        const lock = isLocked(t)
        return {
          id: t.id,
          title: t.title,
          dueDate: t.dueDate?.toISOString() ?? null,
          status: t.status,
          locked: lock.locked,
          lockedByTitle: lock.lockedByTitle,
          // همتمرینیهای تمرین جفتی
          pairPartners: t.pairId ? pairPartners.get(t.pairId) || [] : [],
          items: t.items.map((i) => ({
            id: i.id,
            text: i.text,
            done: i.done,
            difficulty: i.difficulty,
            confidence: i.confidence,
          })),
          attachments: attachments.map((a) => ({ id: a.id, fileName: a.fileName, filePath: a.filePath })),
          submission: t.submission
            ? {
                driveLink: t.submission.driveLink,
                note: t.submission.note,
                fileName: t.submission.fileName,
                audioPath: t.submission.audioPath,
                feedbackAudioPath: t.submission.feedbackAudioPath,
                practiceSeconds: t.submission.practiceSeconds,
                submittedAt: t.submission.submittedAt.toISOString(),
                feedback: t.submission.feedback,
                quality: t.submission.quality,
                // دور ۸۷ (۳/۴) — ترمیمِ نگاشتِ جامانده: این چهار فیلد از دور ۸۱/۸۳
                // در select بودند ولی از پاسخ JSON حذف شده بودند — بنرِ «برگشت
                // برای اصلاح» و نشانِ آینهٔ درایو در کارتِ وب هرگز دیده نمی‌شدند
                attemptNo: t.submission.attemptNo,
                returnedAt: t.submission.returnedAt?.toISOString() ?? null,
                revisionNote: t.submission.revisionNote,
                studentDriveLink: t.submission.studentDriveLink,
                // دور ۸۷ — فایل‌های تحویلِ چندفایلی (خالی = تحویلِ بدون فایل)
                files: t.submission.files.map((f) => ({
                  fileName: f.fileName,
                  filePath: f.filePath,
                  fileSize: f.fileSize,
                  mimeType: f.mimeType,
                  driveLink: f.driveLink,
                  fileNumber: f.fileNumber,
                })),
              }
            : null,
        }
      }),
      },
      { headers: NO_STORE }
    )
  } catch (e) {
    console.error('GET /api/student-view error', e)
    return NextResponse.json({ error: 'خطا در دریافت اطلاعات' }, { status: 500, headers: NO_STORE })
  }
}
