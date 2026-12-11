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
  )`,"CREATE UNIQUE INDEX IF NOT EXISTS `SyncTomb_table_refId_key` ON `SyncTomb` (`table`, `refId`)","CREATE INDEX IF NOT EXISTS `SyncTomb_table_idx` ON `SyncTomb` (`table`)"];for(let e of["Student","Session","SessionFeedback","Task","Resource","TaskItem","Submission","Payment","Package","Expense","Question","Exam","ExamAttempt","GradeEntry","VocabCard","Handout","HandoutAssignment","DailyText","WaitlistEntry","TeacherTodo","ScheduledMessage"])n.push(`ALTER TABLE \`${e}\` ADD COLUMN \`updatedAt\` DATETIME`),n.push(`UPDATE \`${e}\` SET \`updatedAt\` = CAST((julianday(\`updatedAt\`) - 2440587.5) * 86400000 AS INTEGER) WHERE typeof(\`updatedAt\`) = 'text'`),n.push(`UPDATE \`${e}\` SET \`updatedAt\` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE \`updatedAt\` IS NULL`);async function N(){try{await a.$queryRawUnsafe("PRAGMA journal_mode=WAL"),await a.$queryRawUnsafe("PRAGMA busy_timeout=5000"),await a.$queryRawUnsafe("PRAGMA synchronous=NORMAL")}catch{}for(let e of n)try{let T=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(e);if(T){let[,e,t]=T,E=await a.$queryRawUnsafe(`PRAGMA table_info(\`${e}\`)`);if(Array.isArray(E)&&E.some(e=>e.name===t))continue}await a.$executeRawUnsafe(e)}catch(T){let e=T instanceof Error?T.message:String(T);/duplicate column|already exists/i.test(e)||console.warn("[migrate] skipped:",e.slice(0,120))}}let d=globalThis;d.__dkSchemaReady??=N().catch(e=>{console.error("[migrate] failed",e)});let A=d.__dkSchemaReady;e.s(["db",0,a,"schemaReady",0,A])},93695,(e,T,t)=>{T.exports=e.x("next/dist/shared/lib/no-fallback-error.external.js",()=>require("next/dist/shared/lib/no-fallback-error.external.js"))},18622,(e,T,t)=>{T.exports=e.x("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js",()=>require("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js"))},56704,(e,T,t)=>{T.exports=e.x("next/dist/server/app-render/work-async-storage.external.js",()=>require("next/dist/server/app-render/work-async-storage.external.js"))},32319,(e,T,t)=>{T.exports=e.x("next/dist/server/app-render/work-unit-async-storage.external.js",()=>require("next/dist/server/app-render/work-unit-async-storage.external.js"))},70406,(e,T,t)=>{T.exports=e.x("next/dist/compiled/@opentelemetry/api",()=>require("next/dist/compiled/@opentelemetry/api"))},22734,(e,T,t)=>{T.exports=e.x("fs",()=>require("fs"))},49602,e=>{"use strict";var T=e.i(47909),t=e.i(74017),E=e.i(96250),a=e.i(59756),n=e.i(61916),N=e.i(74677),d=e.i(69741),A=e.i(16795),r=e.i(87718),s=e.i(95169),L=e.i(47587),i=e.i(66012),o=e.i(70101),I=e.i(26937),u=e.i(10372),R=e.i(93695);e.i(52474);var O=e.i(220),l=e.i(22734);async function U(e){if(e.signal.aborted)return new Response(null,{status:499,headers:{"Cache-Control":"no-store"}});let T=function(){let e=process.env.DATABASE_URL||"",T=/^file:(.+?)(\?.*)?$/.exec(e);if(!T)return[];let t=T[1].replace(/^\/+/,"/");return[t,`${t}-wal`,`${t}-journal`]}(),t=new TextEncoder,E="",a=null,n=null;return new Response(new ReadableStream({start(N){let d=e=>{try{N.enqueue(t.encode(e))}catch{}};d("retry: 4000\n\n"),d(`event: hello
data: {"ok":true}

`),a=setInterval(()=>{try{let e=T.map(e=>{try{let T=(0,l.statSync)(e);return`${Math.floor(T.mtimeMs)}:${T.size}`}catch{return"-"}}).join("|");e!==E?(E=e,d(`event: sync
data: {"v":${Date.now()}}

`)):d(": ping\n\n")}catch{}},1500);let A=()=>{a&&clearInterval(a),n&&clearTimeout(n);try{N.close()}catch{}};e.signal.addEventListener("abort",A,{once:!0}),n=setTimeout(A,6e5)},cancel(){a&&clearInterval(a),n&&clearTimeout(n)}}),{headers:{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-store, no-transform",Connection:"keep-alive","X-Accel-Buffering":"no"}})}e.i(43793),e.s(["GET",()=>U,"dynamic",0,"force-dynamic","runtime",0,"nodejs"],37116);var c=e.i(37116);let X=new T.AppRouteRouteModule({definition:{kind:t.RouteKind.APP_ROUTE,page:"/api/realtime/route",pathname:"/api/realtime",filename:"route",bundlePath:""},distDir:".next",relativeProjectDir:"",resolvedPagePath:"[project]/src/app/api/realtime/route.ts",nextConfigOutput:"standalone",userland:c}),{workAsyncStorage:D,workUnitAsyncStorage:S,serverHooks:C}=X;function p(){return(0,E.patchFetch)({workAsyncStorage:D,workUnitAsyncStorage:S})}async function M(e,T,E){X.isDev&&(0,a.addRequestMeta)(e,"devRequestTimingInternalsEnd",process.hrtime.bigint());let l="/api/realtime/route";l=l.replace(/\/index$/,"")||"/";let U=await X.prepare(e,T,{srcPage:l,multiZoneDraftMode:!1});if(!U)return T.statusCode=400,T.end("Bad Request"),null==E.waitUntil||E.waitUntil.call(E,Promise.resolve()),null;let{buildId:c,params:D,nextConfig:S,parsedUrl:C,isDraftMode:p,prerenderManifest:M,routerServerContext:F,isOnDemandRevalidate:x,revalidateOnlyGenerated:_,resolvedPathname:m,clientReferenceManifest:h,serverActionsManifest:y}=U,f=(0,d.normalizeAppPath)(l),P=!!(M.dynamicRoutes[f]||M.routes[m]),g=async()=>((null==F?void 0:F.render404)?await F.render404(e,T,C,!1):T.end("This page could not be found"),null);if(P&&!p){let e=!!M.routes[m],T=M.dynamicRoutes[f];if(T&&!1===T.fallback&&!e){if(S.experimental.adapterPath)return await g();throw new R.NoFallbackError}}let b=null;!P||X.isDev||p||(b="/index"===(b=m)?"/":b);let v=!0===X.isDev||!P,B=P&&!v;y&&h&&(0,N.setManifestsSingleton)({page:l,clientReferenceManifest:h,serverActionsManifest:y});let k=e.method||"GET",w=(0,n.getTracer)(),Y=w.getActiveScopeSpan(),G={params:D,prerenderManifest:M,renderOpts:{experimental:{authInterrupts:!!S.experimental.authInterrupts},cacheComponents:!!S.cacheComponents,supportsDynamicResponse:v,incrementalCache:(0,a.getRequestMeta)(e,"incrementalCache"),cacheLifeProfiles:S.cacheLife,waitUntil:E.waitUntil,onClose:e=>{T.on("close",e)},onAfterTaskError:void 0,onInstrumentationRequestError:(T,t,E,a)=>X.onRequestError(e,T,E,a,F)},sharedContext:{buildId:c}},K=new A.NodeNextRequest(e),H=new A.NodeNextResponse(T),q=r.NextRequestAdapter.fromNodeNextRequest(K,(0,r.signalFromNodeResponse)(T));try{let N=async e=>X.handle(q,G).finally(()=>{if(!e)return;e.setAttributes({"http.status_code":T.statusCode,"next.rsc":!1});let t=w.getRootSpanAttributes();if(!t)return;if(t.get("next.span_type")!==s.BaseServerSpan.handleRequest)return void console.warn(`Unexpected root span type '${t.get("next.span_type")}'. Please report this Next.js issue https://github.com/vercel/next.js`);let E=t.get("next.route");if(E){let T=`${k} ${E}`;e.setAttributes({"next.route":E,"http.route":E,"next.span_name":T}),e.updateName(T)}else e.updateName(`${k} ${l}`)}),d=!!(0,a.getRequestMeta)(e,"minimalMode"),A=async a=>{var n,A;let r=async({previousCacheEntry:t})=>{try{if(!d&&x&&_&&!t)return T.statusCode=404,T.setHeader("x-nextjs-cache","REVALIDATED"),T.end("This page could not be found"),null;let n=await N(a);e.fetchMetrics=G.renderOpts.fetchMetrics;let A=G.renderOpts.pendingWaitUntil;A&&E.waitUntil&&(E.waitUntil(A),A=void 0);let r=G.renderOpts.collectedTags;if(!P)return await (0,i.sendResponse)(K,H,n,G.renderOpts.pendingWaitUntil),null;{let e=await n.blob(),T=(0,o.toNodeOutgoingHttpHeaders)(n.headers);r&&(T[u.NEXT_CACHE_TAGS_HEADER]=r),!T["content-type"]&&e.type&&(T["content-type"]=e.type);let t=void 0!==G.renderOpts.collectedRevalidate&&!(G.renderOpts.collectedRevalidate>=u.INFINITE_CACHE)&&G.renderOpts.collectedRevalidate,E=void 0===G.renderOpts.collectedExpire||G.renderOpts.collectedExpire>=u.INFINITE_CACHE?void 0:G.renderOpts.collectedExpire;return{value:{kind:O.CachedRouteKind.APP_ROUTE,status:n.status,body:Buffer.from(await e.arrayBuffer()),headers:T},cacheControl:{revalidate:t,expire:E}}}}catch(T){throw(null==t?void 0:t.isStale)&&await X.onRequestError(e,T,{routerKind:"App Router",routePath:l,routeType:"route",revalidateReason:(0,L.getRevalidateReason)({isStaticGeneration:B,isOnDemandRevalidate:x})},!1,F),T}},s=await X.handleResponse({req:e,nextConfig:S,cacheKey:b,routeKind:t.RouteKind.APP_ROUTE,isFallback:!1,prerenderManifest:M,isRoutePPREnabled:!1,isOnDemandRevalidate:x,revalidateOnlyGenerated:_,responseGenerator:r,waitUntil:E.waitUntil,isMinimalMode:d});if(!P)return null;if((null==s||null==(n=s.value)?void 0:n.kind)!==O.CachedRouteKind.APP_ROUTE)throw Object.defineProperty(Error(`Invariant: app-route received invalid cache entry ${null==s||null==(A=s.value)?void 0:A.kind}`),"__NEXT_ERROR_CODE",{value:"E701",enumerable:!1,configurable:!0});d||T.setHeader("x-nextjs-cache",x?"REVALIDATED":s.isMiss?"MISS":s.isStale?"STALE":"HIT"),p&&T.setHeader("Cache-Control","private, no-cache, no-store, max-age=0, must-revalidate");let R=(0,o.fromNodeOutgoingHttpHeaders)(s.value.headers);return d&&P||R.delete(u.NEXT_CACHE_TAGS_HEADER),!s.cacheControl||T.getHeader("Cache-Control")||R.get("Cache-Control")||R.set("Cache-Control",(0,I.getCacheControlHeader)(s.cacheControl)),await (0,i.sendResponse)(K,H,new Response(s.value.body,{headers:R,status:s.value.status||200})),null};Y?await A(Y):await w.withPropagatedContext(e.headers,()=>w.trace(s.BaseServerSpan.handleRequest,{spanName:`${k} ${l}`,kind:n.SpanKind.SERVER,attributes:{"http.method":k,"http.target":e.url}},A))}catch(T){if(T instanceof R.NoFallbackError||await X.onRequestError(e,T,{routerKind:"App Router",routePath:f,routeType:"route",revalidateReason:(0,L.getRevalidateReason)({isStaticGeneration:B,isOnDemandRevalidate:x})},!1,F),P)throw T;return await (0,i.sendResponse)(K,H,new Response(null,{status:500})),null}}e.s(["handler",()=>M,"patchFetch",()=>p,"routeModule",()=>X,"serverHooks",()=>C,"workAsyncStorage",()=>D,"workUnitAsyncStorage",()=>S],49602)}];

//# sourceMappingURL=%5Broot-of-the-server%5D__23eaec99._.js.map