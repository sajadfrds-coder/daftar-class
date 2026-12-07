#!/usr/bin/env python3
# افزودن DDL نسخهٔ ۵ (فازهای ۰-۴) به src/lib/db.ts — قبل از بستن آرایهٔ DDL
import re

path = '/home/z/my-project/src/lib/db.ts'
src = open(path, encoding='utf-8').read()

# فقط یک‌بار اضافه شود
if 'نسخهٔ ۵' in src:
    print('already patched')
    raise SystemExit(0)

DDL = r'''  // ————— نسخهٔ ۵: فازهای ۰ تا ۴ (سازمان، مالی، آزمون، AI، تجاری) —————
  `ALTER TABLE \`Teacher\` ADD COLUMN \`role\` TEXT NOT NULL DEFAULT 'owner'`,
  `ALTER TABLE \`Teacher\` ADD COLUMN \`orgId\` TEXT`,
  `ALTER TABLE \`Student\` ADD COLUMN \`hourlyRate\` INTEGER`,
  `ALTER TABLE \`Student\` ADD COLUMN \`discountPercent\` INTEGER`,
  `ALTER TABLE \`Student\` ADD COLUMN \`billingStart\` DATETIME`,
  `ALTER TABLE \`Student\` ADD COLUMN \`debtRemindedAt\` DATETIME`,
  `ALTER TABLE \`Student\` ADD COLUMN \`tags\` TEXT`,
  `ALTER TABLE \`Student\` ADD COLUMN \`learningStyle\` TEXT`,
  `ALTER TABLE \`Student\` ADD COLUMN \`analysis\` TEXT`,
  `ALTER TABLE \`Student\` ADD COLUMN \`aiMode\` BOOLEAN NOT NULL DEFAULT 0`,
  `ALTER TABLE \`Student\` ADD COLUMN \`referredBy\` TEXT`,
  `ALTER TABLE \`Session\` ADD COLUMN \`groupId\` TEXT`,
  `ALTER TABLE \`Session\` ADD COLUMN \`billable\` BOOLEAN NOT NULL DEFAULT 1`,
  `CREATE INDEX IF NOT EXISTS \`Session_groupId_idx\` ON \`Session\` (\`groupId\`)`,
  `CREATE TABLE IF NOT EXISTS \`Organization\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`name\` TEXT NOT NULL,
    \`plan\` TEXT NOT NULL DEFAULT 'solo',
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS \`AuditLog\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`actorId\` TEXT,
    \`actorName\` TEXT,
    \`action\` TEXT NOT NULL,
    \`entity\` TEXT NOT NULL,
    \`entityId\` TEXT,
    \`detail\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`AuditLog_at_idx\` ON \`AuditLog\` (\`at\`)`,
  `CREATE INDEX IF NOT EXISTS \`AuditLog_entity_idx\` ON \`AuditLog\` (\`entity\`)`,
  `CREATE TABLE IF NOT EXISTS \`Payment\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`teacherId\` TEXT,
    \`amount\` INTEGER NOT NULL,
    \`kind\` TEXT NOT NULL DEFAULT 'tuition',
    \`method\` TEXT,
    \`status\` TEXT NOT NULL DEFAULT 'approved',
    \`source\` TEXT NOT NULL DEFAULT 'panel',
    \`receiptPath\` TEXT,
    \`note\` TEXT,
    \`dueAt\` DATETIME,
    \`paidAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`Payment_studentId_paidAt_idx\` ON \`Payment\` (\`studentId\`, \`paidAt\`)`,
  `CREATE INDEX IF NOT EXISTS \`Payment_status_idx\` ON \`Payment\` (\`status\`)`,
  `CREATE TABLE IF NOT EXISTS \`Package\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`teacherId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`sessionsCount\` INTEGER NOT NULL,
    \`price\` INTEGER NOT NULL DEFAULT 0,
    \`usedCount\` INTEGER NOT NULL DEFAULT 0,
    \`usedSessionIds\` TEXT,
    \`status\` TEXT NOT NULL DEFAULT 'active',
    \`note\` TEXT,
    \`alertedAt\` DATETIME,
    \`purchasedAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`expiresAt\` DATETIME
  )`,
  `CREATE INDEX IF NOT EXISTS \`Package_studentId_status_idx\` ON \`Package\` (\`studentId\`, \`status\`)`,
  `CREATE TABLE IF NOT EXISTS \`Expense\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`amount\` INTEGER NOT NULL,
    \`category\` TEXT,
    \`note\` TEXT,
    \`spentAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`Expense_spentAt_idx\` ON \`Expense\` (\`spentAt\`)`,
  `CREATE TABLE IF NOT EXISTS \`Question\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`category\` TEXT NOT NULL DEFAULT 'mixed',
    \`level\` TEXT,
    \`type\` TEXT NOT NULL DEFAULT 'mc',
    \`text\` TEXT NOT NULL,
    \`options\` TEXT,
    \`answer\` TEXT,
    \`explanation\` TEXT,
    \`audioPath\` TEXT,
    \`tags\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`Question_category_level_idx\` ON \`Question\` (\`category\`, \`level\`)`,
  `CREATE TABLE IF NOT EXISTS \`Exam\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`studentId\` TEXT,
    \`groupId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`kind\` TEXT NOT NULL DEFAULT 'quiz',
    \`level\` TEXT,
    \`status\` TEXT NOT NULL DEFAULT 'open',
    \`durationMin\` INTEGER,
    \`shuffle\` BOOLEAN NOT NULL DEFAULT 0,
    \`showAnswers\` BOOLEAN NOT NULL DEFAULT 1,
    \`questionIds\` TEXT NOT NULL,
    \`levelBands\` TEXT,
    \`token\` TEXT NOT NULL,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS \`Exam_token_key\` ON \`Exam\` (\`token\`)`,
  `CREATE INDEX IF NOT EXISTS \`Exam_status_idx\` ON \`Exam\` (\`status\`)`,
  `CREATE TABLE IF NOT EXISTS \`ExamAttempt\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`examId\` TEXT NOT NULL,
    \`studentId\` TEXT NOT NULL,
    \`answers\` TEXT,
    \`score\` REAL,
    \`autoScore\` REAL,
    \`suggestedLevel\` TEXT,
    \`feedback\` TEXT,
    \`startedAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`finishedAt\` DATETIME,
    CONSTRAINT \`ExamAttempt_examId_fkey\` FOREIGN KEY (\`examId\`) REFERENCES \`Exam\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS \`ExamAttempt_examId_idx\` ON \`ExamAttempt\` (\`examId\`)`,
  `CREATE INDEX IF NOT EXISTS \`ExamAttempt_studentId_idx\` ON \`ExamAttempt\` (\`studentId\`)`,
  `CREATE TABLE IF NOT EXISTS \`GradeEntry\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`title\` TEXT NOT NULL,
    \`score\` REAL NOT NULL,
    \`maxScore\` REAL NOT NULL DEFAULT 20,
    \`kind\` TEXT NOT NULL DEFAULT 'exam',
    \`note\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`GradeEntry_studentId_at_idx\` ON \`GradeEntry\` (\`studentId\`, \`at\`)`,
  `CREATE TABLE IF NOT EXISTS \`VocabCard\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`front\` TEXT NOT NULL,
    \`back\` TEXT NOT NULL,
    \`example\` TEXT,
    \`box\` INTEGER NOT NULL DEFAULT 0,
    \`streak\` INTEGER NOT NULL DEFAULT 0,
    \`nextReviewAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`source\` TEXT NOT NULL DEFAULT 'manual',
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`VocabCard_studentId_nextReviewAt_idx\` ON \`VocabCard\` (\`studentId\`, \`nextReviewAt\`)`,
  `CREATE TABLE IF NOT EXISTS \`AIJob\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`studentId\` TEXT,
    \`chatId\` TEXT,
    \`kind\` TEXT NOT NULL,
    \`prompt\` TEXT NOT NULL,
    \`output\` TEXT,
    \`status\` TEXT NOT NULL DEFAULT 'pending',
    \`action\` TEXT,
    \`applied\` TEXT,
    \`cost\` INTEGER NOT NULL DEFAULT 1,
    \`error\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`AIJob_status_at_idx\` ON \`AIJob\` (\`status\`, \`at\`)`,
  `CREATE INDEX IF NOT EXISTS \`AIJob_kind_at_idx\` ON \`AIJob\` (\`kind\`, \`at\`)`,
  `CREATE TABLE IF NOT EXISTS \`WaitlistEntry\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`name\` TEXT NOT NULL,
    \`phone\` TEXT,
    \`level\` TEXT,
    \`source\` TEXT NOT NULL DEFAULT 'manual',
    \`status\` TEXT NOT NULL DEFAULT 'waitlist',
    \`trialAt\` DATETIME,
    \`note\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`WaitlistEntry_status_idx\` ON \`WaitlistEntry\` (\`status\`)`,
  `CREATE TABLE IF NOT EXISTS \`TeacherTodo\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`done\` BOOLEAN NOT NULL DEFAULT 0,
    \`kind\` TEXT NOT NULL DEFAULT 'todo',
    \`dueAt\` DATETIME,
    \`sessionId\` TEXT,
    \`studentId\` TEXT,
    \`note\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`TeacherTodo_teacherId_done_idx\` ON \`TeacherTodo\` (\`teacherId\`, \`done\`)`,
  `CREATE TABLE IF NOT EXISTS \`StudentGroup\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`name\` TEXT NOT NULL,
    \`level\` TEXT,
    \`capacity\` INTEGER NOT NULL DEFAULT 6,
    \`note\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS \`GroupMember\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`groupId\` TEXT NOT NULL,
    \`studentId\` TEXT NOT NULL,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS \`GroupMember_groupId_idx\` ON \`GroupMember\` (\`groupId\`)`,
  `CREATE INDEX IF NOT EXISTS \`GroupMember_studentId_idx\` ON \`GroupMember\` (\`studentId\`)`,
]
'''

# پیدا کردن انتهای آرایهٔ DDL: آخرین \`]` قبل از async function ensureSchema
marker = "  `CREATE INDEX IF NOT EXISTS \\`Resource_title\\` ON \\`Resource\\` (\\`title\\`)`,\n]"
new = src.replace(
    "  `CREATE INDEX IF NOT EXISTS \\`Resource_title\\` ON \\`Resource\\` (\\`title\\`)`,\n]",
    "  `CREATE INDEX IF NOT EXISTS \\`Resource_title\\` ON \\`Resource\\` (\\`title\\`)`,\n" + DDL,
    1,
)
if new == src:
    raise SystemExit('marker not found — DDL not patched')

open(path, 'w', encoding='utf-8').write(new)
print('DDL patched OK')
