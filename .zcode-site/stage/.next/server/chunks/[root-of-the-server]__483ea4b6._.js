module.exports=[2157,(T,E,e)=>{E.exports=T.x("node:fs",()=>require("node:fs"))},50227,(T,E,e)=>{E.exports=T.x("node:path",()=>require("node:path"))},63021,(T,E,e)=>{E.exports=T.x("@prisma/client-2c3a283f134fdcb6",()=>require("@prisma/client-2c3a283f134fdcb6"))},43108,T=>{"use strict";var E=T.i(2157),e=T.i(50227),t=T.i(63021);process.env.DATABASE_URL=function(){let T=process.env.DATABASE_URL;if(T){let e=T.replace(/^file:/,"");if(E.default.existsSync(e))return T}for(let T of[e.default.join(process.cwd(),"db","custom.db"),e.default.join(process.cwd(),"..","db","custom.db")])if(E.default.existsSync(T))return"file:"+T;let t=e.default.join(process.cwd(),"db","custom.db");try{E.default.mkdirSync(e.default.dirname(t),{recursive:!0})}catch{}return"file:"+t}();let N=globalThis.prisma??new t.PrismaClient({log:["error"]}),A=["ALTER TABLE `Student` ADD COLUMN `driveFolderId` TEXT","ALTER TABLE `Task` ADD COLUMN `pairId` TEXT","ALTER TABLE `Task` ADD COLUMN `parentAlertedAt` DATETIME","CREATE INDEX IF NOT EXISTS `Task_pairId` ON `Task` (`pairId`)","ALTER TABLE `Student` ADD COLUMN `birthday` TEXT","ALTER TABLE `Student` ADD COLUMN `xp` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `recordPracticeMin` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `badges` TEXT","ALTER TABLE `Student` ADD COLUMN `silencioUntil` DATETIME","ALTER TABLE `Task` ADD COLUMN `timerStartedAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqDays` INTEGER","ALTER TABLE `Task` ADD COLUMN `extReqNote` TEXT","ALTER TABLE `Task` ADD COLUMN `extStatus` TEXT",`CREATE TABLE IF NOT EXISTS \`BotEvent\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`kind\` TEXT NOT NULL,
    \`chatId\` TEXT,
    \`studentId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`detail\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `BotEvent_kind_at_idx` ON `BotEvent` (`kind`, `at`)","CREATE INDEX IF NOT EXISTS `BotEvent_at_idx` ON `BotEvent` (`at`)",`CREATE TABLE IF NOT EXISTS \`BotOutbox\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`chatId\` TEXT NOT NULL,
    \`kind\` TEXT NOT NULL DEFAULT 'text',
    \`html\` TEXT,
    \`filePath\` TEXT,
    \`caption\` TEXT,
    \`fileName\` TEXT,
    \`attempts\` INTEGER NOT NULL DEFAULT 0,
    \`nextTryAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`lastError\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`sentAt\` DATETIME
  )`,"CREATE INDEX IF NOT EXISTS `BotOutbox_nextTryAt_idx` ON `BotOutbox` (`nextTryAt`)",`CREATE TABLE IF NOT EXISTS \`BotUsage\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`day\` TEXT NOT NULL,
    \`apiCalls\` INTEGER NOT NULL DEFAULT 0,
    \`sent\` INTEGER NOT NULL DEFAULT 0,
    \`failed\` INTEGER NOT NULL DEFAULT 0
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `BotUsage_day_key` ON `BotUsage` (`day`)",`CREATE TABLE IF NOT EXISTS \`StudentNote\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`text\` TEXT NOT NULL,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \`StudentNote_studentId_fkey\` FOREIGN KEY (\`studentId\`) REFERENCES \`Student\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,"CREATE INDEX IF NOT EXISTS `StudentNote_studentId_idx` ON `StudentNote` (`studentId`)",`CREATE TABLE IF NOT EXISTS \`ScheduledMessage\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`subject\` TEXT,
    \`text\` TEXT NOT NULL,
    \`at\` DATETIME NOT NULL,
    \`target\` TEXT NOT NULL DEFAULT 'all',
    \`studentId\` TEXT,
    \`level\` TEXT,
    \`sentAt\` DATETIME,
    \`sentCount\` INTEGER NOT NULL DEFAULT 0,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `ScheduledMessage_at_idx` ON `ScheduledMessage` (`at`)","CREATE INDEX IF NOT EXISTS `Submission_submittedAt_idx` ON `Submission` (`submittedAt`)",`CREATE TABLE IF NOT EXISTS \`SessionFeedback\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`sessionId\` TEXT NOT NULL,
    \`rating\` INTEGER NOT NULL,
    \`comment\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \`SessionFeedback_sessionId_fkey\` FOREIGN KEY (\`sessionId\`) REFERENCES \`Session\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `SessionFeedback_sessionId_key` ON `SessionFeedback` (`sessionId`)",`CREATE TABLE IF NOT EXISTS \`Resource\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`title\` TEXT NOT NULL,
    \`description\` TEXT,
    \`tags\` TEXT,
    \`fileName\` TEXT NOT NULL,
    \`filePath\` TEXT NOT NULL,
    \`sizeBytes\` INTEGER NOT NULL DEFAULT 0,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `Resource_title` ON `Resource` (`title`)","ALTER TABLE `Teacher` ADD COLUMN `role` TEXT NOT NULL DEFAULT 'owner'","ALTER TABLE `Teacher` ADD COLUMN `orgId` TEXT","ALTER TABLE `Student` ADD COLUMN `hourlyRate` INTEGER","ALTER TABLE `Student` ADD COLUMN `discountPercent` INTEGER","ALTER TABLE `Student` ADD COLUMN `billingStart` DATETIME","ALTER TABLE `Student` ADD COLUMN `debtRemindedAt` DATETIME","ALTER TABLE `Student` ADD COLUMN `tags` TEXT","ALTER TABLE `Student` ADD COLUMN `learningStyle` TEXT","ALTER TABLE `Student` ADD COLUMN `analysis` TEXT","ALTER TABLE `Student` ADD COLUMN `aiMode` BOOLEAN NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `referredBy` TEXT","ALTER TABLE `Session` ADD COLUMN `groupId` TEXT","ALTER TABLE `Session` ADD COLUMN `billable` BOOLEAN NOT NULL DEFAULT 1","CREATE INDEX IF NOT EXISTS `Session_groupId_idx` ON `Session` (`groupId`)",`CREATE TABLE IF NOT EXISTS \`Organization\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`name\` TEXT NOT NULL,
    \`plan\` TEXT NOT NULL DEFAULT 'solo',
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,`CREATE TABLE IF NOT EXISTS \`AuditLog\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`actorId\` TEXT,
    \`actorName\` TEXT,
    \`action\` TEXT NOT NULL,
    \`entity\` TEXT NOT NULL,
    \`entityId\` TEXT,
    \`detail\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `AuditLog_at_idx` ON `AuditLog` (`at`)","CREATE INDEX IF NOT EXISTS `AuditLog_entity_idx` ON `AuditLog` (`entity`)",`CREATE TABLE IF NOT EXISTS \`Payment\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `Payment_studentId_paidAt_idx` ON `Payment` (`studentId`, `paidAt`)","CREATE INDEX IF NOT EXISTS `Payment_status_idx` ON `Payment` (`status`)",`CREATE TABLE IF NOT EXISTS \`Package\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `Package_studentId_status_idx` ON `Package` (`studentId`, `status`)",`CREATE TABLE IF NOT EXISTS \`Expense\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`amount\` INTEGER NOT NULL,
    \`category\` TEXT,
    \`note\` TEXT,
    \`spentAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `Expense_spentAt_idx` ON `Expense` (`spentAt`)",`CREATE TABLE IF NOT EXISTS \`Question\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `Question_category_level_idx` ON `Question` (`category`, `level`)",`CREATE TABLE IF NOT EXISTS \`Exam\` (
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
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `Exam_token_key` ON `Exam` (`token`)","CREATE INDEX IF NOT EXISTS `Exam_status_idx` ON `Exam` (`status`)",`CREATE TABLE IF NOT EXISTS \`ExamAttempt\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `ExamAttempt_examId_idx` ON `ExamAttempt` (`examId`)","CREATE INDEX IF NOT EXISTS `ExamAttempt_studentId_idx` ON `ExamAttempt` (`studentId`)",`CREATE TABLE IF NOT EXISTS \`GradeEntry\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`title\` TEXT NOT NULL,
    \`score\` REAL NOT NULL,
    \`maxScore\` REAL NOT NULL DEFAULT 20,
    \`kind\` TEXT NOT NULL DEFAULT 'exam',
    \`note\` TEXT,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `GradeEntry_studentId_at_idx` ON `GradeEntry` (`studentId`, `at`)",`CREATE TABLE IF NOT EXISTS \`VocabCard\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `VocabCard_studentId_nextReviewAt_idx` ON `VocabCard` (`studentId`, `nextReviewAt`)",`CREATE TABLE IF NOT EXISTS \`AIJob\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `AIJob_status_at_idx` ON `AIJob` (`status`, `at`)","CREATE INDEX IF NOT EXISTS `AIJob_kind_at_idx` ON `AIJob` (`kind`, `at`)",`CREATE TABLE IF NOT EXISTS \`WaitlistEntry\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `WaitlistEntry_status_idx` ON `WaitlistEntry` (`status`)",`CREATE TABLE IF NOT EXISTS \`TeacherTodo\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `TeacherTodo_teacherId_done_idx` ON `TeacherTodo` (`teacherId`, `done`)",`CREATE TABLE IF NOT EXISTS \`StudentGroup\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`name\` TEXT NOT NULL,
    \`level\` TEXT,
    \`capacity\` INTEGER NOT NULL DEFAULT 6,
    \`note\` TEXT,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,`CREATE TABLE IF NOT EXISTS \`GroupMember\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`groupId\` TEXT NOT NULL,
    \`studentId\` TEXT NOT NULL,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `GroupMember_groupId_idx` ON `GroupMember` (`groupId`)","CREATE INDEX IF NOT EXISTS `GroupMember_studentId_idx` ON `GroupMember` (`studentId`)","ALTER TABLE `AIJob` ADD COLUMN `durationMs` INTEGER","ALTER TABLE `AIJob` ADD COLUMN `retries` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `AIJob` ADD COLUMN `tokensIn` INTEGER","ALTER TABLE `AIJob` ADD COLUMN `tokensOut` INTEGER","ALTER TABLE `AIJob` ADD COLUMN `feedback` INTEGER",`CREATE TABLE IF NOT EXISTS \`AIConversation\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT,
    \`teacherId\` TEXT,
    \`chatId\` TEXT,
    \`role\` TEXT NOT NULL,
    \`mode\` TEXT NOT NULL DEFAULT 'tutor',
    \`content\` TEXT NOT NULL,
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `AIConversation_studentId_at_idx` ON `AIConversation` (`studentId`, `at`)","CREATE INDEX IF NOT EXISTS `AIConversation_teacherId_at_idx` ON `AIConversation` (`teacherId`, `at`)","CREATE INDEX IF NOT EXISTS `AIConversation_chatId_at_idx` ON `AIConversation` (`chatId`, `at`)",`CREATE TABLE IF NOT EXISTS \`Handout\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`teacherId\` TEXT,
    \`title\` TEXT NOT NULL,
    \`level\` TEXT,
    \`tags\` TEXT,
    \`content\` TEXT NOT NULL,
    \`analysis\` TEXT,
    \`analyzedAt\` DATETIME,
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE INDEX IF NOT EXISTS `Handout_teacherId_createdAt_idx` ON `Handout` (`teacherId`, `createdAt`)",`CREATE TABLE IF NOT EXISTS \`DailyText\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`content\` TEXT NOT NULL,
    \`source\` TEXT NOT NULL DEFAULT 'panel',
    \`aiFeedback\` TEXT,
    \`aiScore\` INTEGER,
    \`aiJobId\` TEXT,
    \`status\` TEXT NOT NULL DEFAULT 'pending',
    \`at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \`DailyText_studentId_fkey\` FOREIGN KEY (\`studentId\`) REFERENCES \`Student\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,"CREATE INDEX IF NOT EXISTS `DailyText_studentId_at_idx` ON `DailyText` (`studentId`, `at`)","CREATE INDEX IF NOT EXISTS `DailyText_at_idx` ON `DailyText` (`at`)","ALTER TABLE `DailyText` ADD COLUMN `aiTeacherNote` TEXT","ALTER TABLE `DailyText` ADD COLUMN `aiMeta` TEXT",`CREATE TABLE IF NOT EXISTS \`HandoutAssignment\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`studentId\` TEXT NOT NULL,
    \`handoutId\` TEXT NOT NULL,
    \`status\` TEXT NOT NULL DEFAULT 'active',
    \`source\` TEXT NOT NULL DEFAULT 'teacher',
    \`createdAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \`HandoutAssignment_studentId_fkey\` FOREIGN KEY (\`studentId\`) REFERENCES \`Student\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT \`HandoutAssignment_handoutId_fkey\` FOREIGN KEY (\`handoutId\`) REFERENCES \`Handout\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `HandoutAssignment_studentId_handoutId_key` ON `HandoutAssignment` (`studentId`, `handoutId`)","CREATE INDEX IF NOT EXISTS `HandoutAssignment_studentId_idx` ON `HandoutAssignment` (`studentId`)","CREATE INDEX IF NOT EXISTS `HandoutAssignment_handoutId_idx` ON `HandoutAssignment` (`handoutId`)",`CREATE TABLE IF NOT EXISTS \`SyncTomb\` (
    \`id\` TEXT NOT NULL PRIMARY KEY,
    \`table\` TEXT NOT NULL,
    \`refId\` TEXT NOT NULL,
    \`deletedAt\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `SyncTomb_table_refId_key` ON `SyncTomb` (`table`, `refId`)","CREATE INDEX IF NOT EXISTS `SyncTomb_table_idx` ON `SyncTomb` (`table`)"];for(let T of["Student","Session","SessionFeedback","Task","Resource","TaskItem","Submission","Payment","Package","Expense","Question","Exam","ExamAttempt","GradeEntry","VocabCard","Handout","HandoutAssignment","DailyText","WaitlistEntry","TeacherTodo","ScheduledMessage"])A.push(`ALTER TABLE \`${T}\` ADD COLUMN \`updatedAt\` DATETIME`),A.push(`UPDATE \`${T}\` SET \`updatedAt\` = CAST((julianday(\`updatedAt\`) - 2440587.5) * 86400000 AS INTEGER) WHERE typeof(\`updatedAt\`) = 'text'`),A.push(`UPDATE \`${T}\` SET \`updatedAt\` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE \`updatedAt\` IS NULL`);async function L(){try{await N.$queryRawUnsafe("PRAGMA journal_mode=WAL"),await N.$queryRawUnsafe("PRAGMA busy_timeout=5000"),await N.$queryRawUnsafe("PRAGMA synchronous=NORMAL")}catch{}for(let T of A)try{let E=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(T);if(E){let[,T,e]=E,t=await N.$queryRawUnsafe(`PRAGMA table_info(\`${T}\`)`);if(Array.isArray(t)&&t.some(T=>T.name===e))continue}await N.$executeRawUnsafe(T)}catch(E){let T=E instanceof Error?E.message:String(E);/duplicate column|already exists/i.test(T)||console.warn("[migrate] skipped:",T.slice(0,120))}}let d=globalThis;d.__dkSchemaReady??=L().catch(T=>{console.error("[migrate] failed",T)}),d.__dkSchemaReady,T.s(["db",0,N])},6193,7149,T=>{"use strict";var E=T.i(43108);let e=[{key:"tasks",label:"📚 تکالیف",desc:"فهرست تکالیف، چک‌لیست، تایمر و تحویل از ربات و پنل"},{key:"clase",label:"📅 کلاس‌ها",desc:"جلسهٔ بعدی، تقویم و تایید وقت کلاس"},{key:"diario",label:"📝 متن روزانه",desc:"تمرین نوشتار روزانه با فیدبک هوشمند — تنها بخش AI شاگرد"},{key:"tarjetas",label:"🃏 فلش‌کارت",desc:"مرور لغات لایتنر داخل ربات"},{key:"examen",label:"🧪 آزمون‌ها",desc:"آزمون‌های باز از ربات و پنل"},{key:"biblioteca",label:"📚 کتابخانه",desc:"منابع مشترک: صوت، PDF، ویدئو"},{key:"finanzas",label:"💳 مالی",desc:"شهریه، بدهی، ثبت پرداخت و پکیج‌ها"},{key:"progreso",label:"📊 پیشرفت",desc:"آمار، نمودارها، حضور جلسات و XP"},{key:"notas",label:"🗒 یادداشت‌ها",desc:"نکته‌های شخصی شاگرد در ربات"},{key:"drive",label:"📁 گوگل درایو",desc:"ثبت جیمیل و ساخت خودکار تکالیف در درایو"}],t=[{key:"students",label:"👥 شاگردها",desc:"دیدن و مدیریت شاگردها"},{key:"sessions",label:"🗓 جلسات",desc:"ثبت و مدیریت جلسات کلاس"},{key:"tasks",label:"📋 تکالیف",desc:"تعریف و بررسی تکالیف"},{key:"finance",label:"💰 مالی",desc:"پرداخت‌ها، بدهی، پکیج و هزینه‌ها"},{key:"exams",label:"🧪 آزمون‌ها",desc:"بانک سؤال و آزمون‌ها"},{key:"ai",label:"🤖 دستیار AI",desc:"کارهای هوشمند و کلیدهای پشتیبان"},{key:"resources",label:"📚 کتابخانه",desc:"منابع مشترک و جزوات"},{key:"reports",label:"📊 گزارش‌ها",desc:"تحلیل‌ها، نمودارها و خروجی‌ها"},{key:"broadcast",label:"📣 ارسال گروهی",desc:"پیام به همهٔ شاگردها از ربات/پنل"},{key:"settings",label:"⚙️ تنظیمات",desc:"تنظیمات ربات، ایمیل، درایو و ظاهر"},{key:"org",label:"🏛 آموزشگاه",desc:"مدیریت اساتید و دسترسی‌ها (فقط مالک)"}];function N(T,E){let e={};for(let T of E)e[T.key]=!0;if(!T)return e;try{let t=JSON.parse(T);for(let T of E)e[T.key]=void 0===t[T.key]||!!t[T.key]}catch{}return e}function A(T){return JSON.stringify(T)}function L(T,E){return T.map(T=>({...T,value:!1!==E[T.key]}))}function d(T){return N(T?.permissions,e)}function a(T,E){return!!T&&!1!==d(T)[E]}async function I(T){return E.db.student.findFirst({where:{telegramChatId:T,archived:!1},select:{id:!0,name:!0,token:!0,aiMode:!0,teacherId:!0,email:!0,level:!0,permissions:!0}})}function s(T){let E=N(T?.permissions,t);if(T?.role==="owner")for(let T of t)E[T.key]=!0;return E}function n(T,E,e){return!(!T||e?.write&&"viewer"===T.role)&&!1!==s(T)[E]}T.s(["STUDENT_PERM_DEFS",0,e,"TEACHER_PERM_DEFS",0,t,"parsePerms",()=>N,"permList",()=>L,"serializePerms",()=>A],7149),T.s(["studentByChatId",()=>I,"studentCan",()=>a,"studentPerms",()=>d,"teacherCan",()=>n,"teacherPerms",()=>s],6193)},37623,T=>{"use strict";var E=T.i(6193),e=T.i(7149);T.s(["STUDENT_PERM_DEFS",()=>e.STUDENT_PERM_DEFS,"TEACHER_PERM_DEFS",()=>e.TEACHER_PERM_DEFS,"parsePerms",()=>e.parsePerms,"permList",()=>e.permList,"serializePerms",()=>e.serializePerms,"studentByChatId",()=>E.studentByChatId,"studentCan",()=>E.studentCan,"studentPerms",()=>E.studentPerms,"teacherCan",()=>E.teacherCan,"teacherPerms",()=>E.teacherPerms])}];

//# sourceMappingURL=%5Broot-of-the-server%5D__483ea4b6._.js.map