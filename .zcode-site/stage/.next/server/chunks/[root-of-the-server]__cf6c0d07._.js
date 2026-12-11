module.exports=[2157,(e,T,t)=>{T.exports=e.x("node:fs",()=>require("node:fs"))},50227,(e,T,t)=>{T.exports=e.x("node:path",()=>require("node:path"))},63021,(e,T,t)=>{T.exports=e.x("@prisma/client-2c3a283f134fdcb6",()=>require("@prisma/client-2c3a283f134fdcb6"))},43793,e=>{"use strict";var T=e.i(2157),t=e.i(50227),E=e.i(63021);process.env.DATABASE_URL=function(){let e=process.env.DATABASE_URL;if(e){let t=e.replace(/^file:/,"");if(T.default.existsSync(t))return e}for(let e of[t.default.join(process.cwd(),"db","custom.db"),t.default.join(process.cwd(),"..","db","custom.db")])if(T.default.existsSync(e))return"file:"+e;let E=t.default.join(process.cwd(),"db","custom.db");try{T.default.mkdirSync(t.default.dirname(E),{recursive:!0})}catch{}return"file:"+E}();let a=globalThis.prisma??new E.PrismaClient({log:["error"]}),n=["ALTER TABLE `Student` ADD COLUMN `driveFolderId` TEXT","ALTER TABLE `Task` ADD COLUMN `pairId` TEXT","ALTER TABLE `Task` ADD COLUMN `parentAlertedAt` DATETIME","CREATE INDEX IF NOT EXISTS `Task_pairId` ON `Task` (`pairId`)","ALTER TABLE `Student` ADD COLUMN `birthday` TEXT","ALTER TABLE `Student` ADD COLUMN `xp` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `recordPracticeMin` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `badges` TEXT","ALTER TABLE `Student` ADD COLUMN `silencioUntil` DATETIME","ALTER TABLE `Task` ADD COLUMN `timerStartedAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqDays` INTEGER","ALTER TABLE `Task` ADD COLUMN `extReqNote` TEXT","ALTER TABLE `Task` ADD COLUMN `extStatus` TEXT",`CREATE TABLE IF NOT EXISTS \`BotEvent\` (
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
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `SyncTomb_table_refId_key` ON `SyncTomb` (`table`, `refId`)","CREATE INDEX IF NOT EXISTS `SyncTomb_table_idx` ON `SyncTomb` (`table`)"];for(let e of["Student","Session","SessionFeedback","Task","Resource","TaskItem","Submission","Payment","Package","Expense","Question","Exam","ExamAttempt","GradeEntry","VocabCard","Handout","HandoutAssignment","DailyText","WaitlistEntry","TeacherTodo","ScheduledMessage"])n.push(`ALTER TABLE \`${e}\` ADD COLUMN \`updatedAt\` DATETIME`),n.push(`UPDATE \`${e}\` SET \`updatedAt\` = CAST((julianday(\`updatedAt\`) - 2440587.5) * 86400000 AS INTEGER) WHERE typeof(\`updatedAt\`) = 'text'`),n.push(`UPDATE \`${e}\` SET \`updatedAt\` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE \`updatedAt\` IS NULL`);async function N(){try{await a.$queryRawUnsafe("PRAGMA journal_mode=WAL"),await a.$queryRawUnsafe("PRAGMA busy_timeout=5000"),await a.$queryRawUnsafe("PRAGMA synchronous=NORMAL")}catch{}for(let e of n)try{let T=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(e);if(T){let[,e,t]=T,E=await a.$queryRawUnsafe(`PRAGMA table_info(\`${e}\`)`);if(Array.isArray(E)&&E.some(e=>e.name===t))continue}await a.$executeRawUnsafe(e)}catch(T){let e=T instanceof Error?T.message:String(T);/duplicate column|already exists/i.test(e)||console.warn("[migrate] skipped:",e.slice(0,120))}}let r=globalThis;r.__dkSchemaReady??=N().catch(e=>{console.error("[migrate] failed",e)});let d=r.__dkSchemaReady;e.s(["db",0,a,"schemaReady",0,d])},18622,(e,T,t)=>{T.exports=e.x("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js",()=>require("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js"))},56704,(e,T,t)=>{T.exports=e.x("next/dist/server/app-render/work-async-storage.external.js",()=>require("next/dist/server/app-render/work-async-storage.external.js"))},32319,(e,T,t)=>{T.exports=e.x("next/dist/server/app-render/work-unit-async-storage.external.js",()=>require("next/dist/server/app-render/work-unit-async-storage.external.js"))},24725,(e,T,t)=>{T.exports=e.x("next/dist/server/app-render/after-task-async-storage.external.js",()=>require("next/dist/server/app-render/after-task-async-storage.external.js"))},70406,(e,T,t)=>{T.exports=e.x("next/dist/compiled/@opentelemetry/api",()=>require("next/dist/compiled/@opentelemetry/api"))},93695,(e,T,t)=>{T.exports=e.x("next/dist/shared/lib/no-fallback-error.external.js",()=>require("next/dist/shared/lib/no-fallback-error.external.js"))},69453,e=>{"use strict";var T=e.i(47909),t=e.i(74017),E=e.i(96250),a=e.i(59756),n=e.i(61916),N=e.i(74677),r=e.i(69741),d=e.i(16795),s=e.i(87718),A=e.i(95169),L=e.i(47587),i=e.i(66012),o=e.i(70101),I=e.i(26937),u=e.i(10372),R=e.i(93695);e.i(52474);var O=e.i(220),U=e.i(89171),l=e.i(43793);async function c(){try{let e=await l.db.taskTemplate.findMany({orderBy:{createdAt:"desc"}});return U.NextResponse.json(e.map(e=>({id:e.id,name:e.name,items:JSON.parse(e.items),createdAt:e.createdAt.toISOString()})))}catch(e){return console.error("GET /api/templates error",e),U.NextResponse.json({error:"خطا در دریافت قالب‌ها"},{status:500})}}async function X(e){try{let T=await e.json(),t=String(T.name||"").trim(),E=Array.isArray(T.items)?T.items.map(e=>String(e).trim()).filter(Boolean):[];if(!t)return U.NextResponse.json({error:"نام قالب را بنویس"},{status:400});if(0===E.length)return U.NextResponse.json({error:"قالب باید حداقل یک مورد داشته باشد"},{status:400});let a=await l.db.taskTemplate.create({data:{name:t,items:JSON.stringify(E)}});return U.NextResponse.json({template:{id:a.id,name:a.name,items:E,createdAt:a.createdAt.toISOString()}})}catch(e){return console.error("POST /api/templates error",e),U.NextResponse.json({error:"ذخیرهٔ قالب ناموفق بود"},{status:500})}}async function S(e){try{let{searchParams:T}=new URL(e.url),t=T.get("id")||"";if(!t)return U.NextResponse.json({error:"قالب پیدا نشد"},{status:400});return await l.db.taskTemplate.delete({where:{id:t}}),U.NextResponse.json({ok:!0})}catch(e){return console.error("DELETE /api/templates error",e),U.NextResponse.json({error:"حذف قالب ناموفق بود"},{status:500})}}e.s(["DELETE",()=>S,"GET",()=>c,"POST",()=>X],53804);var D=e.i(53804);let p=new T.AppRouteRouteModule({definition:{kind:t.RouteKind.APP_ROUTE,page:"/api/templates/route",pathname:"/api/templates",filename:"route",bundlePath:""},distDir:".next",relativeProjectDir:"",resolvedPagePath:"[project]/src/app/api/templates/route.ts",nextConfigOutput:"standalone",userland:D}),{workAsyncStorage:C,workUnitAsyncStorage:M,serverHooks:x}=p;function m(){return(0,E.patchFetch)({workAsyncStorage:C,workUnitAsyncStorage:M})}async function F(e,T,E){p.isDev&&(0,a.addRequestMeta)(e,"devRequestTimingInternalsEnd",process.hrtime.bigint());let U="/api/templates/route";U=U.replace(/\/index$/,"")||"/";let l=await p.prepare(e,T,{srcPage:U,multiZoneDraftMode:!1});if(!l)return T.statusCode=400,T.end("Bad Request"),null==E.waitUntil||E.waitUntil.call(E,Promise.resolve()),null;let{buildId:c,params:X,nextConfig:S,parsedUrl:D,isDraftMode:C,prerenderManifest:M,routerServerContext:x,isOnDemandRevalidate:m,revalidateOnlyGenerated:F,resolvedPathname:_,clientReferenceManifest:h,serverActionsManifest:y}=l,f=(0,r.normalizeAppPath)(U),g=!!(M.dynamicRoutes[f]||M.routes[_]),P=async()=>((null==x?void 0:x.render404)?await x.render404(e,T,D,!1):T.end("This page could not be found"),null);if(g&&!C){let e=!!M.routes[_],T=M.dynamicRoutes[f];if(T&&!1===T.fallback&&!e){if(S.experimental.adapterPath)return await P();throw new R.NoFallbackError}}let b=null;!g||p.isDev||C||(b="/index"===(b=_)?"/":b);let B=!0===p.isDev||!g,v=g&&!B;y&&h&&(0,N.setManifestsSingleton)({page:U,clientReferenceManifest:h,serverActionsManifest:y});let k=e.method||"GET",w=(0,n.getTracer)(),Y=w.getActiveScopeSpan(),G={params:X,prerenderManifest:M,renderOpts:{experimental:{authInterrupts:!!S.experimental.authInterrupts},cacheComponents:!!S.cacheComponents,supportsDynamicResponse:B,incrementalCache:(0,a.getRequestMeta)(e,"incrementalCache"),cacheLifeProfiles:S.cacheLife,waitUntil:E.waitUntil,onClose:e=>{T.on("close",e)},onAfterTaskError:void 0,onInstrumentationRequestError:(T,t,E,a)=>p.onRequestError(e,T,E,a,x)},sharedContext:{buildId:c}},K=new d.NodeNextRequest(e),j=new d.NodeNextResponse(T),H=s.NextRequestAdapter.fromNodeNextRequest(K,(0,s.signalFromNodeResponse)(T));try{let N=async e=>p.handle(H,G).finally(()=>{if(!e)return;e.setAttributes({"http.status_code":T.statusCode,"next.rsc":!1});let t=w.getRootSpanAttributes();if(!t)return;if(t.get("next.span_type")!==A.BaseServerSpan.handleRequest)return void console.warn(`Unexpected root span type '${t.get("next.span_type")}'. Please report this Next.js issue https://github.com/vercel/next.js`);let E=t.get("next.route");if(E){let T=`${k} ${E}`;e.setAttributes({"next.route":E,"http.route":E,"next.span_name":T}),e.updateName(T)}else e.updateName(`${k} ${U}`)}),r=!!(0,a.getRequestMeta)(e,"minimalMode"),d=async a=>{var n,d;let s=async({previousCacheEntry:t})=>{try{if(!r&&m&&F&&!t)return T.statusCode=404,T.setHeader("x-nextjs-cache","REVALIDATED"),T.end("This page could not be found"),null;let n=await N(a);e.fetchMetrics=G.renderOpts.fetchMetrics;let d=G.renderOpts.pendingWaitUntil;d&&E.waitUntil&&(E.waitUntil(d),d=void 0);let s=G.renderOpts.collectedTags;if(!g)return await (0,i.sendResponse)(K,j,n,G.renderOpts.pendingWaitUntil),null;{let e=await n.blob(),T=(0,o.toNodeOutgoingHttpHeaders)(n.headers);s&&(T[u.NEXT_CACHE_TAGS_HEADER]=s),!T["content-type"]&&e.type&&(T["content-type"]=e.type);let t=void 0!==G.renderOpts.collectedRevalidate&&!(G.renderOpts.collectedRevalidate>=u.INFINITE_CACHE)&&G.renderOpts.collectedRevalidate,E=void 0===G.renderOpts.collectedExpire||G.renderOpts.collectedExpire>=u.INFINITE_CACHE?void 0:G.renderOpts.collectedExpire;return{value:{kind:O.CachedRouteKind.APP_ROUTE,status:n.status,body:Buffer.from(await e.arrayBuffer()),headers:T},cacheControl:{revalidate:t,expire:E}}}}catch(T){throw(null==t?void 0:t.isStale)&&await p.onRequestError(e,T,{routerKind:"App Router",routePath:U,routeType:"route",revalidateReason:(0,L.getRevalidateReason)({isStaticGeneration:v,isOnDemandRevalidate:m})},!1,x),T}},A=await p.handleResponse({req:e,nextConfig:S,cacheKey:b,routeKind:t.RouteKind.APP_ROUTE,isFallback:!1,prerenderManifest:M,isRoutePPREnabled:!1,isOnDemandRevalidate:m,revalidateOnlyGenerated:F,responseGenerator:s,waitUntil:E.waitUntil,isMinimalMode:r});if(!g)return null;if((null==A||null==(n=A.value)?void 0:n.kind)!==O.CachedRouteKind.APP_ROUTE)throw Object.defineProperty(Error(`Invariant: app-route received invalid cache entry ${null==A||null==(d=A.value)?void 0:d.kind}`),"__NEXT_ERROR_CODE",{value:"E701",enumerable:!1,configurable:!0});r||T.setHeader("x-nextjs-cache",m?"REVALIDATED":A.isMiss?"MISS":A.isStale?"STALE":"HIT"),C&&T.setHeader("Cache-Control","private, no-cache, no-store, max-age=0, must-revalidate");let R=(0,o.fromNodeOutgoingHttpHeaders)(A.value.headers);return r&&g||R.delete(u.NEXT_CACHE_TAGS_HEADER),!A.cacheControl||T.getHeader("Cache-Control")||R.get("Cache-Control")||R.set("Cache-Control",(0,I.getCacheControlHeader)(A.cacheControl)),await (0,i.sendResponse)(K,j,new Response(A.value.body,{headers:R,status:A.value.status||200})),null};Y?await d(Y):await w.withPropagatedContext(e.headers,()=>w.trace(A.BaseServerSpan.handleRequest,{spanName:`${k} ${U}`,kind:n.SpanKind.SERVER,attributes:{"http.method":k,"http.target":e.url}},d))}catch(T){if(T instanceof R.NoFallbackError||await p.onRequestError(e,T,{routerKind:"App Router",routePath:f,routeType:"route",revalidateReason:(0,L.getRevalidateReason)({isStaticGeneration:v,isOnDemandRevalidate:m})},!1,x),g)throw T;return await (0,i.sendResponse)(K,j,new Response(null,{status:500})),null}}e.s(["handler",()=>F,"patchFetch",()=>m,"routeModule",()=>p,"serverHooks",()=>x,"workAsyncStorage",()=>C,"workUnitAsyncStorage",()=>M],69453)}];

//# sourceMappingURL=%5Broot-of-the-server%5D__cf6c0d07._.js.map