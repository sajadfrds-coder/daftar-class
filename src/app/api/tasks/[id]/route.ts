import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, HttpError, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { getTelegram, sendStoredTelegramFile, escapeTelegramHtml } from '@/lib/telegram'
import { notifyParentsOfCheck } from '@/lib/messaging'
import { sendPushToTeachers } from '@/lib/push'
import { getPublicBaseUrl } from '@/lib/settings'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { studentNotifOn } from '@/lib/notif-prefs'
import { notifyStudentTaskResult } from '@/lib/homework-notify'  // دور ۸۴ — قیفِ مقاومِ نتیجه
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

interface Params {
  params: Promise<{ id: string }>
}

// مرحلهٔ ۹ ممیزی (P1) — whitelist وضعیت تکلیف؛ body.status آزاد نباشد
const TASK_STATUSES = ['pending', 'submitted', 'checked']

export async function PATCH(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const { id } = await params
    const body = await safeJson<Record<string, any>>(request)

    const task = await db.task.findUnique({
      where: { id },
      include: { submission: true, student: true },
    })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۹ ممیزی (P1) — تکلیفِ استادِ دیگر = 404؛ viewer = 403
    await assertOwnedStudent(teacher, task.studentId)

    const data: Record<string, unknown> = {}
    const changes: string[] = []
    if (body.status !== undefined) {
      if (!TASK_STATUSES.includes(String(body.status)))
        return NextResponse.json({ error: 'وضعیت تکلیف نامعتبر است' }, { status: 400 })
      data.status = String(body.status)
    }
    if (body.title !== undefined) {
      data.title = String(body.title).trim()
      if (data.title !== task.title) changes.push('عنوان')
    }
    if (body.sentAt !== undefined) data.sentAt = body.sentAt ? new Date(body.sentAt) : null
    if (body.sentVia !== undefined) data.sentVia = body.sentVia || null
    // مهلت تحویل قابل تغییر است — برای «تمدید مهلت» تکلیف‌های عقب‌افتاده
    if (body.dueDate !== undefined) {
      data.dueDate = body.dueDate ? new Date(body.dueDate) : null
      // تمدید مهلت = شروع دوبارهٔ یادآوری خودکار (هر دو مرحله)
      data.remindedAt = null
      data.reminderCount = 0
      changes.push('مهلت')
    }
    // تکرار هفتگی قابل ویرایش است
    if (body.recurring !== undefined) {
      data.recurring = Boolean(body.recurring)
      if (body.recurring) {
        if (Number.isInteger(body.recurringWeekday))
          data.recurringWeekday = Math.min(6, Math.max(0, Number(body.recurringWeekday)))
        if (Number.isInteger(body.recurringDueDays))
          data.recurringDueDays = Math.min(14, Math.max(0, Number(body.recurringDueDays)))
        changes.push('تکرار هفتگی')
      } else {
        data.recurringWeekday = null
        data.recurringDueDays = null
      }
    }
    // ویرایش تکلیف وابسته
    if (body.dependsOnTaskId !== undefined) {
      const depId = body.dependsOnTaskId ? String(body.dependsOnTaskId) : null
      if (depId) {
        const dep = await db.task.findUnique({ where: { id: depId } })
        if (!dep || dep.studentId !== task.studentId) {
          return NextResponse.json({ error: 'تکلیف مبنا باید متعلق به همین شاگرد باشد' }, { status: 400 })
        }
      }
      data.dependsOnTaskId = depId
      changes.push('وابستگی')
    }

    // ثبت بازخورد و کیفیت روی submission
    const subData: Record<string, unknown> = {}
    if (body.quality !== undefined) {
      subData.quality = body.quality === null ? null : parseInt(String(body.quality), 10)
      changes.push('نمره')
    }
    if (body.feedback !== undefined) {
      subData.feedback = body.feedback ? String(body.feedback).trim() : null
      changes.push('بازخورد')
    }

    const becomingChecked = body.status === 'checked' && task.status !== 'checked'
    if (becomingChecked) subData.checkedAt = new Date()

    if (Object.keys(subData).length > 0 && task.submission) {
      await db.submission.update({ where: { taskId: id }, data: subData })
    }

    const updated = await db.task.update({ where: { id }, data })

    // تاریخچهٔ تغییرات
    if (changes.length > 0) {
      await db.taskEdit.create({
        data: { taskId: id, summary: `ویرایش: ${changes.join('، ')}` },
      }).catch(() => {})
    }
    if (becomingChecked) {
      await db.taskEdit.create({
        data: {
          taskId: id,
          summary: task.submission
            ? `بررسی شد${task.submission.quality !== undefined && body.quality !== undefined ? ` — نمرهٔ ${body.quality}/۵` : ''}`
            : 'بررسی شد',
        },
      }).catch(() => {})
    }

    // اعلان تلگرام به شاگرد وقتی تکلیف نمره‌گذاری شد
    if (becomingChecked) {
      try {
        const student = task.student
        const sub = await db.submission.findUnique({ where: { taskId: id } })
        // دور ۸۴ — قیفِ مقاومِ نتیجه: ماتریسِ کامل (ربات + کلیدِ سراسری استاد +
        // برگهٔ خودِ شاگرد) داخلِ قیف است و شکستِ مستقیم به صفِ BotOutbox می‌رود —
        // قبلاً sendTelegramMessage خام بود و شکستش فقط console.error می‌شد
        await notifyStudentTaskResult(
          { telegramChatId: student.telegramChatId, notifPrefs: student.notifPrefs },
          {
            studentName: student.name,
            taskTitle: task.title,
            kind: 'checked',
            quality: sub?.quality ?? null,
            feedback: sub?.feedback ?? null,
            hasFeedbackAudio: Boolean(sub?.feedbackAudioPath),
          }
        )
        // ★ بازخورد صوتی استاد، خودِ فایل صوت در تلگرام شاگرد (۲۰)
        // sendStoredTelegramFile خطای گذرا را خودش به صفِ BotOutbox می‌برد (دور ۶۳)
        if (sub?.feedbackAudioPath && student.telegramChatId) {
          const tgNow = await getTelegram()
          if (tgNow?.botToken && tgNow.notifyChecks !== false && studentNotifOn(student, 'taskChecks')) {
            void sendStoredTelegramFile(
              student.telegramChatId,
              sub.feedbackAudioPath,
              sub.feedbackAudioName || 'بازخورد-صوتی',
              { caption: `🔊 بازخورد صوتی استاد برای «${escapeTelegramHtml(task.title)}»` }
            ).catch(() => {})
          }
        }
      } catch (e) {
        console.error('checked telegram notify failed', e)
      }

      // ★ اعلان به والدین (ایمیل/تلگرام والدین) — اگر راه ارتباطی ثبت شده باشد
      try {
        const student = task.student
        if (student.parentEmail || student.parentChatId) {
          const sub = await db.submission.findUnique({ where: { taskId: id } })
          const origin = (await getPublicBaseUrl()) || ''
          await notifyParentsOfCheck({
            studentName: student.name,
            parentEmail: student.parentEmail,
            parentChatId: student.parentChatId,
            taskTitle: task.title,
            quality: (sub?.quality ?? (body.quality !== undefined ? Number(body.quality) : null)) as number | null,
            feedback: (sub?.feedback ?? (body.feedback ? String(body.feedback) : null)) as string | null,
            origin,
            parentToken: student.parentToken,
          })
        }
      } catch (e) {
        console.error('parents check notify failed', e)
      }

      // اعلان مرورگر به استادهای دیگر/همین استاد (برای همگام‌سازی چند-دستگاه)
      // دور ۱۲: قلمرو — فقط اشتراک‌های استادِ صاحبِ شاگرد
      sendPushToTeachers({
        title: '✅ تکلیف بررسی شد',
        body: `${task.student.name} — «${task.title}»`,
        url: '/',
      }, task.student.teacherId).catch(() => {})
    }

    void kickSync() // سینک فوری: وضعیت/نمره/بازخورد تکلیف همان لحظه به ربات می‌رسد
    return NextResponse.json({ task: updated })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const { id } = await params
    const task = await db.task.findUnique({ where: { id }, include: { student: true } })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۹ ممیزی (P1) — حذفِ تکلیفِ استادِ دیگر = 404؛ viewer = 403
    await assertOwnedStudent(teacher, task.studentId)
    // تکالیف وابسته به این تکلیف آزاد می‌شوند
    await db.task.updateMany({ where: { dependsOnTaskId: id }, data: { dependsOnTaskId: null } })
    const kids = await db.taskItem.findMany({ where: { taskId: id }, select: { id: true } })
    const sub = await db.submission.findUnique({ where: { taskId: id }, select: { id: true } })
    const edits = await db.taskEdit.findMany({ where: { taskId: id }, select: { id: true } })
    const atts = await db.taskAttachment.findMany({ where: { taskId: id }, select: { id: true } })
    await entomb('tasks', [id])
    await entomb('items', kids.map((r) => r.id))
    await entomb('submissions', sub ? [sub.id] : [])
    await entomb('edits', edits.map((r) => r.id))
    // دور ۴ — پیوست‌ها هم سنگ‌مزار: بدون این، echo ابر پیوستِ تکلیفِ حذف‌شده را
    // احیا می‌کرد و FK می‌زد.
    await entomb('attachments', atts.map((r) => r.id))
    await db.task.delete({ where: { id } })
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
