module.exports=[54799,(T,E,e)=>{E.exports=T.x("crypto",()=>require("crypto"))},2157,(T,E,e)=>{E.exports=T.x("node:fs",()=>require("node:fs"))},50227,(T,E,e)=>{E.exports=T.x("node:path",()=>require("node:path"))},63021,(T,E,e)=>{E.exports=T.x("@prisma/client-2c3a283f134fdcb6",()=>require("@prisma/client-2c3a283f134fdcb6"))},43793,T=>{"use strict";var E=T.i(2157),e=T.i(50227),t=T.i(63021);process.env.DATABASE_URL=function(){let T=process.env.DATABASE_URL;if(T){let e=T.replace(/^file:/,"");if(E.default.existsSync(e))return T}for(let T of[e.default.join(process.cwd(),"db","custom.db"),e.default.join(process.cwd(),"..","db","custom.db")])if(E.default.existsSync(T))return"file:"+T;let t=e.default.join(process.cwd(),"db","custom.db");try{E.default.mkdirSync(e.default.dirname(t),{recursive:!0})}catch{}return"file:"+t}();let N=globalThis.prisma??new t.PrismaClient({log:["error"]}),a=["ALTER TABLE `Student` ADD COLUMN `driveFolderId` TEXT","ALTER TABLE `Task` ADD COLUMN `pairId` TEXT","ALTER TABLE `Task` ADD COLUMN `parentAlertedAt` DATETIME","CREATE INDEX IF NOT EXISTS `Task_pairId` ON `Task` (`pairId`)","ALTER TABLE `Student` ADD COLUMN `birthday` TEXT","ALTER TABLE `Student` ADD COLUMN `xp` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `recordPracticeMin` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `badges` TEXT","ALTER TABLE `Student` ADD COLUMN `silencioUntil` DATETIME","ALTER TABLE `Task` ADD COLUMN `timerStartedAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqDays` INTEGER","ALTER TABLE `Task` ADD COLUMN `extReqNote` TEXT","ALTER TABLE `Task` ADD COLUMN `extStatus` TEXT",`CREATE TABLE IF NOT EXISTS \`BotEvent\` (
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
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `SyncTomb_table_refId_key` ON `SyncTomb` (`table`, `refId`)","CREATE INDEX IF NOT EXISTS `SyncTomb_table_idx` ON `SyncTomb` (`table`)"];for(let T of["Student","Session","SessionFeedback","Task","Resource","TaskItem","Submission","Payment","Package","Expense","Question","Exam","ExamAttempt","GradeEntry","VocabCard","Handout","HandoutAssignment","DailyText","WaitlistEntry","TeacherTodo","ScheduledMessage"])a.push(`ALTER TABLE \`${T}\` ADD COLUMN \`updatedAt\` DATETIME`),a.push(`UPDATE \`${T}\` SET \`updatedAt\` = CAST((julianday(\`updatedAt\`) - 2440587.5) * 86400000 AS INTEGER) WHERE typeof(\`updatedAt\`) = 'text'`),a.push(`UPDATE \`${T}\` SET \`updatedAt\` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE \`updatedAt\` IS NULL`);async function n(){try{await N.$queryRawUnsafe("PRAGMA journal_mode=WAL"),await N.$queryRawUnsafe("PRAGMA busy_timeout=5000"),await N.$queryRawUnsafe("PRAGMA synchronous=NORMAL")}catch{}for(let T of a)try{let E=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(T);if(E){let[,T,e]=E,t=await N.$queryRawUnsafe(`PRAGMA table_info(\`${T}\`)`);if(Array.isArray(t)&&t.some(T=>T.name===e))continue}await N.$executeRawUnsafe(T)}catch(E){let T=E instanceof Error?E.message:String(E);/duplicate column|already exists/i.test(T)||console.warn("[migrate] skipped:",T.slice(0,120))}}let A=globalThis;A.__dkSchemaReady??=n().catch(T=>{console.error("[migrate] failed",T)});let L=A.__dkSchemaReady;T.s(["db",0,N,"schemaReady",0,L])},18622,(T,E,e)=>{E.exports=T.x("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js",()=>require("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js"))},56704,(T,E,e)=>{E.exports=T.x("next/dist/server/app-render/work-async-storage.external.js",()=>require("next/dist/server/app-render/work-async-storage.external.js"))},32319,(T,E,e)=>{E.exports=T.x("next/dist/server/app-render/work-unit-async-storage.external.js",()=>require("next/dist/server/app-render/work-unit-async-storage.external.js"))},24725,(T,E,e)=>{E.exports=T.x("next/dist/server/app-render/after-task-async-storage.external.js",()=>require("next/dist/server/app-render/after-task-async-storage.external.js"))},70406,(T,E,e)=>{E.exports=T.x("next/dist/compiled/@opentelemetry/api",()=>require("next/dist/compiled/@opentelemetry/api"))},93695,(T,E,e)=>{E.exports=T.x("next/dist/shared/lib/no-fallback-error.external.js",()=>require("next/dist/shared/lib/no-fallback-error.external.js"))},31040,T=>{"use strict";let E=[-61,9,38,199,426,686,756,818,1111,1181,1210,1635,2060,2097,2192,2262,2324,2394,2456,3178],e=E[0],t=E[E.length-1]-1;function N(T,N){return N<=6?31:N<=11?30:0===function(T){if(!Number.isFinite(T)||T<e||T>t)throw RangeError(`Invalid Jalaali year ${T}: must be a finite number between ${e} and ${t} (inclusive)`);let N=E[0],a=0,n=0;for(let e=1;e<E.length&&(n=(a=E[e])-N,!(T<a));e+=1)N=a;return i(n,T-N)}(T)?30:29}function a(T,E,e){let t=function(T){let{gy:E,march:e}=I(T);return{gy:E,march:e}}(T);return d(t.gy,3,t.march)+(E-1)*31-~~(E/7)*(E-7)+e-1}let n=a(e,1,1),A=a(t,12,N(t,12));function L(T){if(T<n||T>A)throw RangeError(`Invalid Julian Day number ${T}: outside the supported Jalaali range [${e}, ${t}]`);let E=Math.min(r(T).gy-621,t),N=function(T){let{gy:E,march:e,jump:t,n:N}=I(T);return{leap:i(t,N),gy:E,march:e}}(E),a=T-d(N.gy,3,N.march);if(a>=0){if(a<=185)return{jy:E,jm:1+~~(a/31),jd:s(a,31)+1};a-=186}else E-=1,a+=179,1===N.leap&&(a+=1);return{jy:E,jm:7+~~(a/30),jd:s(a,30)+1}}function d(T,E,e){let t=~~((T+~~((E-8)/6)+100100)*1461/4)+~~((153*s(E+9,12)+2)/5)+e-0x2139f58;return t-~~(3*~~((T+100100+~~((E-8)/6))/100)/4)+752}function r(T){let E=4*T+0x84e7d5f,e=5*~~(s(E=E+4*~~(3*~~((4*T+0xaeb3908)/146097)/4)-3908,1461)/4)+308,t=~~(s(e,153)/5)+1,N=s(~~(e/153),12)+1;return{gy:~~(E/1461)-100100+~~((8-N)/6),gm:N,gd:t}}function I(T){if(!Number.isFinite(T)||T<e||T>t)throw RangeError(`Invalid Jalaali year ${T}: must be a finite number between ${e} and ${t} (inclusive)`);let N=T+621,a=-14,n=E[0],A=0,L=0;for(let e=1;e<E.length&&(L=(A=E[e])-n,!(T<A));e+=1)a=a+8*~~(L/33)+~~(s(L,33)/4),n=A;let d=T-n;a=a+8*~~(d/33)+~~((s(d,33)+3)/4),4===s(L,33)&&L-d==4&&(a+=1);let r=~~(N/4)-~~((~~(N/100)+1)*3/4)-150;return{gy:N,march:20+a-r,jump:L,n:d}}function i(T,E){let e=E;T-E<6&&(e=E-T+33*~~((T+4)/33));let t=s(s(e+1,33)-1,4);return -1===t&&(t=4),t}function s(T,E){return T-~~(T/E)*E}let o=["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"],O=["یکشنبه","دوشنبه","سه‌شنبه","چهارشنبه","پنج‌شنبه","جمعه","شنبه"];function u(T){let E=["۰","۱","۲","۳","۴","۵","۶","۷","۸","۹"];return String(T).replace(/[0-9]/g,T=>E[Number(T)])}function U(T){let E=T.getFullYear(),e=T.getMonth()+1,t=T.getDate(),N=E instanceof Date?L(d(E.getFullYear(),E.getMonth()+1,E.getDate())):L(d(E,e,t));return{jy:N.jy,jm:N.jm,jd:N.jd}}function R(T,E,e){let t=r(a(T,E,e));return new Date(t.gy,t.gm-1,t.gd,12,0,0)}function D(T){let E="string"==typeof T?new Date(T):T;if(isNaN(E.getTime()))return"";let{jy:e,jm:t,jd:N}=U(E);return u(`${e}/${String(t).padStart(2,"0")}/${String(N).padStart(2,"0")}`)}function X(T){let E="string"==typeof T?new Date(T):T;if(isNaN(E.getTime()))return"";let{jy:e,jm:t,jd:N}=U(E);return`${u(N)} ${o[t-1]} ${u(e)}`}function S(T){let E="string"==typeof T?new Date(T):T;return isNaN(E.getTime())?"":`${O[E.getDay()]} ${X(E)}`}function l(T){return O[T.getDay()]}let c=["شنبه","یکشنبه","دوشنبه","سه‌شنبه","چهارشنبه","پنج‌شنبه","جمعه"];function M(T){return(T.getDay()+1)%7}function C(T){let E=M(T);return new Date(T.getFullYear(),T.getMonth(),T.getDate()-E,0,0,0,0)}function F(T){return c[T]??""}function p(T){let E=T.replace(/[۰-۹]/g,T=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(T))).replace(/[.\-]/g,"/").split("/").map(T=>parseInt(T,10));if(3!==E.length||E.some(T=>isNaN(T)))return null;let[a,n,A]=E;if(n<1||n>12||A<1||A>31||a<1300||a>1500||!(a>=e&&a<=t&&n>=1&&n<=12&&A>=1&&A<=N(a,n)))return null;let L=R(a,n,A);return isNaN(L.getTime())?null:L}function _(T){let{jy:E,jm:e}=U(T);return`${E}/${String(e).padStart(2,"0")}`}function m(T){let{jy:E,jm:e}=U(T),t=R(E,e,1);return t.setHours(0,0,0,0),t}function x(T){let[E,e]=T.split("/").map(T=>parseInt(T,10));return`${o[e-1]} ${u(E)}`}function f(T,E=new Date){let{jy:e,jm:t}=U(E),N=[],a=e,n=t;for(let E=0;E<T;E++)N.unshift(`${a}/${String(n).padStart(2,"0")}`),0==(n-=1)&&(n=12,a-=1);return N}function g(T){let E=Math.floor(T/60),e=T%60;return 0===E?`${u(e)} دقیقه`:0===e?`${u(E)} ساعت`:`${u(E)} ساعت و ${u(e)} دقیقه`}function y(T){return u(String(Math.round(10*T)/10).replace(".","٫"))}function h(T,E){return Math.round((new Date(T.getFullYear(),T.getMonth(),T.getDate()).getTime()-new Date(E.getFullYear(),E.getMonth(),E.getDate()).getTime())/864e5)}function b(T,E=new Date){let e=h("string"==typeof T?new Date(T):T,E);return 0===e?"امروز":1===e?"فردا":-1===e?"دیروز":e<0?`${u(-e)} روز پیش`:`${u(e)} روز دیگر`}function P(T,E=new Date){let e="string"==typeof T?new Date(T):T,t=e.getTime()-E.getTime();if(t<=0)return"مهلت تمام شد";if(t<36e5){let T=Math.max(1,Math.floor(t/6e4));return`فقط ${u(T)} دقیقه مانده!`}let N=Math.floor(t/36e5);return N<24?`فقط ${u(N)} ساعت مانده`:b(e,E)}T.s(["JALALI_MONTHS",0,o,"PERSIAN_WEEKDAYS",0,c,"daysDiff",()=>h,"dueCountdownLabel",()=>P,"faDigits",()=>u,"formatDuration",()=>g,"formatHours",()=>y,"formatJalali",()=>D,"formatJalaliLong",()=>X,"formatJalaliWithWeekday",()=>S,"getJalaliParts",()=>U,"getWeekdayName",()=>l,"jalaliMonthKey",()=>_,"jalaliMonthLabel",()=>x,"jalaliToDate",()=>R,"lastJalaliMonths",()=>f,"parseJalaliInput",()=>p,"persianMonthStart",()=>m,"persianWeekStart",()=>C,"persianWeekdayIndex",()=>M,"persianWeekdayLabel",()=>F,"relativeDayLabel",()=>b],31040)}];

//# sourceMappingURL=%5Broot-of-the-server%5D__62a7965d._.js.map