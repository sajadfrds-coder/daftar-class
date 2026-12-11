import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasources: { db: { url: 'file:/home/z/my-project/db/custom.db' } } })
const rows = await db.$queryRawUnsafe(`SELECT p.id, p.studentId, p.amount, p.createdAt FROM Payment p LEFT JOIN Student s ON p.studentId=s.id WHERE s.id IS NULL`)
console.log(JSON.stringify(rows, null, 1))
await db.$disconnect()
