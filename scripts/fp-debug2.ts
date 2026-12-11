import { db } from '@/lib/db'
const todos = await db.teacherTodo.findMany({ select: { id: true, title: true, updatedAt: true } })
for (const t of todos) console.log('row:', t.title?.slice(0, 20), JSON.stringify(t.updatedAt))
const raw = await db.$queryRawUnsafe('SELECT id, title, updatedAt FROM TeacherTodo ORDER BY updatedAt DESC LIMIT 3')
for (const r of raw as any[]) console.log('raw-max:', r.title?.slice(0, 20), r.updatedAt)
process.exit(0)
