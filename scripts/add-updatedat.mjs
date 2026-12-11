import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const TABLES = ['Student','Session','SessionFeedback','Task','Resource','TaskItem','Submission',
  'Payment','Package','Expense','Question','Exam','ExamAttempt','GradeEntry','VocabCard',
  'Handout','HandoutAssignment','DailyText','WaitlistEntry','TeacherTodo','ScheduledMessage']
let added = 0, existed = 0
for (const t of TABLES) {
  const cols = await db.$queryRawUnsafe(`PRAGMA table_info(\`${t}\`)`)
  if (!cols.some((c) => c.name === 'updatedAt')) {
    await db.$executeRawUnsafe(`ALTER TABLE \`${t}\` ADD COLUMN \`updatedAt\` DATETIME`)
    added++
  } else existed++
  // backfill — idempotent
  await db.$executeRawUnsafe(`UPDATE \`${t}\` SET \`updatedAt\` = CURRENT_TIMESTAMP WHERE \`updatedAt\` IS NULL`)
}
console.log(`added=${added} existed=${existed}`)
await db.$queryRawUnsafe('PRAGMA journal_mode=WAL')
console.log('WAL set')
await db.$disconnect()
