import { db } from '@/lib/db'
const todo = await db.teacherTodo.findFirst({ where: { done: false } })
console.log('before:', JSON.stringify(todo?.updatedAt))
await db.teacherTodo.update({ where: { id: todo!.id }, data: { updatedAt: new Date(Date.now() + 60000) } })
const after = await db.teacherTodo.findFirst({ where: { id: todo!.id } })
console.log('after:', JSON.stringify(after?.updatedAt))
const max = await db.teacherTodo.findFirst({ orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } })
console.log('max:', JSON.stringify(max?.updatedAt))
process.exit(0)
