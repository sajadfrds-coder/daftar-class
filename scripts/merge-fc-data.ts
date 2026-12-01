/**
 * ادغام داده‌های نسخهٔ زندهٔ FC (که استاد از پنل علی‌بابا باز کرده) با دیتابیس لوکال.
 *
 * چرا لازم است: استاد تا امروز برنامه را از پنل علی‌بابا (آدرس داخلی fcapp.run) باز می‌کرده
 * و داده‌های جدیدش (مثل تسک‌های امروز و تنظیم ایمیل) فقط روی دیتابیسِ همان نسخه ثبت شده است.
 * نسخهٔ اصلی برنامه (هم برای استاد و هم برای شاگرد) روی آدرس عمومی preview است.
 * این اسکریپت رکوردهایی را که فقط روی FC وجود دارند به دیتابیس لوکال اضافه می‌کند تا
 * هیچ داده‌ای با دیپلوی بعدی از بین نرود.
 *
 * نکته: فقط «رکوردهای جدید» اضافه می‌شوند؛ رکوردهای مشترک دست نمی‌خورند
 * (نسخهٔ لوکال برای شاگرد جدیدتر است — تحویل‌ها اینجاست).
 * رمز SMTP عمداً منتقل نمی‌شود (اطلاعات حساس؛ استاد یک بار در تنظیمات واردش می‌کند).
 */
import { PrismaClient } from '@prisma/client'

const FC_BASE = 'https://rcfapmgd-deploy-tkaxhlcemc.cn-hongkong-vpc.fcapp.run'

const prisma = new PrismaClient()

async function main() {
  const r = await fetch(`${FC_BASE}/api/data`, { signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`FC /api/data: HTTP ${r.status}`)
  const snap = (await r.json()) as {
    students: { id: string; name: string; email: string | null; level: string | null; notes: string | null; token: string; createdAt: string }[]
    sessions: { id: string; studentId: string; date: string; durationMin: number; topics: string; notes: string | null; createdAt: string }[]
    tasks: {
      id: string; studentId: string; title: string; dueDate: string | null; status: string
      sentAt: string | null; sentVia: string | null; createdAt: string
      items: { id: string; text: string; order: number; done: boolean }[]
      submission: {
        id: string; taskId: string; driveLink: string | null; note: string | null; fileName: string | null
        filePath: string | null; quality: number | null; feedback: string | null
        submittedAt: string; checkedAt: string | null
      } | null
    }[]
    settings: { teacherName: string }
  }

  let addedStudents = 0, addedSessions = 0, addedTasks = 0, updatedTasks = 0

  // --- شاگردها ---
  for (const s of snap.students) {
    const exists = await prisma.student.findUnique({ where: { id: s.id } })
    if (!exists) {
      await prisma.student.create({
        data: {
          id: s.id, name: s.name, email: s.email, level: s.level, notes: s.notes,
          token: s.token, createdAt: new Date(s.createdAt),
        },
      })
      addedStudents++
    } else if (!exists.email && s.email) {
      // ایمیل/سطح فقط وقتی پر می‌شود که لوکال خالی باشد
      await prisma.student.update({
        where: { id: s.id },
        data: { email: s.email, level: exists.level || s.level },
      })
    }
  }

  // --- جلسات ---
  for (const s of snap.sessions) {
    const exists = await prisma.session.findUnique({ where: { id: s.id } })
    if (!exists) {
      await prisma.session.create({
        data: {
          id: s.id, studentId: s.studentId, date: new Date(s.date),
          durationMin: s.durationMin, topics: s.topics, notes: s.notes,
          createdAt: new Date(s.createdAt),
        },
      })
      addedSessions++
    }
  }

  // --- تکالیف ---
  for (const t of snap.tasks) {
    const exists = await prisma.task.findUnique({ where: { id: t.id } })
    if (!exists) {
      await prisma.task.create({
        data: {
          id: t.id, studentId: t.studentId, title: t.title,
          dueDate: t.dueDate ? new Date(t.dueDate) : null,
          status: t.status,
          sentAt: t.sentAt ? new Date(t.sentAt) : null,
          sentVia: t.sentVia,
          createdAt: new Date(t.createdAt),
        },
      })
      for (const i of t.items) {
        await prisma.taskItem.create({
          data: {
            id: i.id, taskId: t.id, text: i.text, order: i.order, done: i.done,
            doneAt: i.done ? new Date(t.submission?.submittedAt ?? t.createdAt) : null,
          },
        })
      }
      if (t.submission) {
        const sub = t.submission
        await prisma.submission.create({
          data: {
            id: sub.id, taskId: t.id, driveLink: sub.driveLink, note: sub.note,
            fileName: sub.fileName, filePath: sub.filePath, quality: sub.quality,
            feedback: sub.feedback, submittedAt: new Date(sub.submittedAt),
            checkedAt: sub.checkedAt ? new Date(sub.checkedAt) : null,
          },
        })
      }
      addedTasks++
    } else {
      // مشترک: فقط اگر FC بعداً ایمیلِ تسک را فرستاده باشد، sentAt/sentVia را به‌روز کن
      const fcSent = t.sentAt ? new Date(t.sentAt).getTime() : 0
      const localSent = exists.sentAt ? exists.sentAt.getTime() : 0
      if (fcSent > localSent && (exists.sentVia !== t.sentVia || exists.sentAt?.toISOString() !== t.sentAt)) {
        await prisma.task.update({
          where: { id: t.id },
          data: { sentAt: t.sentAt ? new Date(t.sentAt) : exists.sentAt, sentVia: t.sentVia ?? exists.sentVia },
        })
        updatedTasks++
      }
    }
  }

  // --- نام استاد ---
  const localTeacher = await prisma.setting.findUnique({ where: { key: 'teacherName' } })
  if (snap.settings.teacherName && (!localTeacher || JSON.parse(localTeacher.value) !== snap.settings.teacherName)) {
    await prisma.setting.upsert({
      where: { key: 'teacherName' },
      update: { value: JSON.stringify(snap.settings.teacherName) },
      create: { key: 'teacherName', value: JSON.stringify(snap.settings.teacherName) },
    })
  }

  const [students, sessions, tasks, subs] = await Promise.all([
    prisma.student.count(), prisma.session.count(), prisma.task.count(), prisma.submission.count(),
  ])
  console.log(`ادغام انجام شد: +${addedStudents} شاگرد، +${addedSessions} جلسه، +${addedTasks} تکلیف، ~${updatedTasks} به‌روز`)
  console.log(`وضعیت نهایی دیتابیس لوکال: شاگرد=${students} جلسه=${sessions} تکلیف=${tasks} تحویل=${subs}`)
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error('MERGE FAILED:', e)
    await prisma.$disconnect()
    process.exit(1)
  })
