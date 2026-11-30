/**
 * انتقال داده‌های واقعی از نسخهٔ دیپلوی‌شده (fcapp.run) به دیتابیس لوکال (preview)
 * خواندن از /tmp/render/deployed-data.json (خروجی /api/data شامل توکن‌ها)
 */
import { PrismaClient } from '@prisma/client'
import { readFileSync } from 'node:fs'

interface SnapStudent {
  id: string
  name: string
  email: string | null
  level: string | null
  notes: string | null
  token: string
  createdAt: string
}

interface SnapSession {
  id: string
  studentId: string
  date: string
  durationMin: number
  topics: string
  notes: string | null
  createdAt: string
}

interface SnapTask {
  id: string
  studentId: string
  title: string
  dueDate: string | null
  status: string
  sentAt: string | null
  sentVia: string | null
  createdAt: string
  items: { id: string; text: string; order: number; done: boolean }[]
  submission: {
    id: string
    taskId: string
    driveLink: string | null
    note: string | null
    fileName: string | null
    filePath: string | null
    quality: number | null
    feedback: string | null
    submittedAt: string
    checkedAt: string | null
  } | null
}

interface Snap {
  students: SnapStudent[]
  sessions: SnapSession[]
  tasks: SnapTask[]
  settings: { teacherName: string }
}

const prisma = new PrismaClient()

async function main() {
  const snap: Snap = JSON.parse(readFileSync('/tmp/render/deployed-data.json', 'utf8'))

  console.log(
    `منبع: ${snap.students.length} شاگرد، ${snap.sessions.length} جلسه، ${snap.tasks.length} تکلیف`
  )

  // پاک‌سازی کامل داده‌های نمونهٔ لوکال
  await prisma.$transaction([
    prisma.submission.deleteMany(),
    prisma.taskItem.deleteMany(),
    prisma.task.deleteMany(),
    prisma.session.deleteMany(),
    prisma.student.deleteMany(),
  ])

  for (const s of snap.students) {
    await prisma.student.create({
      data: {
        id: s.id,
        name: s.name,
        email: s.email,
        level: s.level,
        notes: s.notes,
        token: s.token,
        createdAt: new Date(s.createdAt),
      },
    })
  }

  for (const s of snap.sessions) {
    await prisma.session.create({
      data: {
        id: s.id,
        studentId: s.studentId,
        date: new Date(s.date),
        durationMin: s.durationMin,
        topics: s.topics,
        notes: s.notes,
        createdAt: new Date(s.createdAt),
      },
    })
  }

  for (const t of snap.tasks) {
    await prisma.task.create({
      data: {
        id: t.id,
        studentId: t.studentId,
        title: t.title,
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
          id: i.id,
          taskId: t.id,
          text: i.text,
          order: i.order,
          done: i.done,
          // doneAt در خروجی API نیست؛ بهترین تقریب: زمان تحویل یا زمان ساخت
          doneAt: i.done ? new Date(t.submission?.submittedAt ?? t.createdAt) : null,
        },
      })
    }
    if (t.submission) {
      const sub = t.submission
      await prisma.submission.create({
        data: {
          id: sub.id,
          taskId: t.id,
          driveLink: sub.driveLink,
          note: sub.note,
          fileName: sub.fileName,
          filePath: sub.filePath,
          quality: sub.quality,
          feedback: sub.feedback,
          submittedAt: new Date(sub.submittedAt),
          checkedAt: sub.checkedAt ? new Date(sub.checkedAt) : null,
        },
      })
    }
  }

  await prisma.setting.upsert({
    where: { key: 'teacherName' },
    update: { value: JSON.stringify(snap.settings.teacherName) },
    create: { key: 'teacherName', value: JSON.stringify(snap.settings.teacherName) },
  })

  const [students, sessions, tasks, items, subs] = await Promise.all([
    prisma.student.count(),
    prisma.session.count(),
    prisma.task.count(),
    prisma.taskItem.count(),
    prisma.submission.count(),
  ])
  console.log(`نتیجهٔ انتقال: شاگرد=${students} جلسه=${sessions} تکلیف=${tasks} مورد=${items} تحویل=${subs}`)
  const sj = await prisma.student.findUnique({ where: { token: '154b231dd4339c6bebfe' } })
  console.log(sj ? `PASS: سجاد با توکن اصلی منتقل شد (id=${sj.id})` : 'FAIL: سجاد پیدا نشد!')
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error('IMPORT FAILED:', e)
    await prisma.$disconnect()
    process.exit(1)
  })
