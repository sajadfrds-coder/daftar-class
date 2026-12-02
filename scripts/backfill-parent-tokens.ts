import { PrismaClient } from '@prisma/client'
import { randomBytes } from 'crypto'

const prisma = new PrismaClient()

async function main() {
  const students = await prisma.student.findMany({ where: { parentToken: null } })
  for (const s of students) {
    await prisma.student.update({
      where: { id: s.id },
      data: { parentToken: randomBytes(16).toString('hex') },
    })
    console.log(`parentToken set for ${s.name}`)
  }
  console.log(`done: ${students.length} students`)
}

main().catch((e) => { console.error(e); process.exit(1) }).finally(() => prisma.$disconnect())
