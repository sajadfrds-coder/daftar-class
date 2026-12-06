module.exports=[2157,(t,e,a)=>{e.exports=t.x("node:fs",()=>require("node:fs"))},50227,(t,e,a)=>{e.exports=t.x("node:path",()=>require("node:path"))},63021,(t,e,a)=>{e.exports=t.x("@prisma/client-2c3a283f134fdcb6",()=>require("@prisma/client-2c3a283f134fdcb6"))},1249,43108,69948,t=>{"use strict";var e=t.i(2157),a=t.i(50227),n=t.i(63021);process.env.DATABASE_URL=function(){let t=process.env.DATABASE_URL;if(t){let a=t.replace(/^file:/,"");if(e.default.existsSync(a))return t}for(let t of[a.default.join(process.cwd(),"db","custom.db"),a.default.join(process.cwd(),"..","db","custom.db")])if(e.default.existsSync(t))return"file:"+t;let n=a.default.join(process.cwd(),"db","custom.db");try{e.default.mkdirSync(a.default.dirname(n),{recursive:!0})}catch{}return"file:"+n}();let i=globalThis.prisma??new n.PrismaClient({log:["error"]}),T=["ALTER TABLE `Student` ADD COLUMN `driveFolderId` TEXT","ALTER TABLE `Task` ADD COLUMN `pairId` TEXT","ALTER TABLE `Task` ADD COLUMN `parentAlertedAt` DATETIME","CREATE INDEX IF NOT EXISTS `Task_pairId` ON `Task` (`pairId`)","ALTER TABLE `Student` ADD COLUMN `birthday` TEXT","ALTER TABLE `Student` ADD COLUMN `xp` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `recordPracticeMin` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `badges` TEXT","ALTER TABLE `Student` ADD COLUMN `silencioUntil` DATETIME","ALTER TABLE `Task` ADD COLUMN `timerStartedAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqDays` INTEGER","ALTER TABLE `Task` ADD COLUMN `extReqNote` TEXT","ALTER TABLE `Task` ADD COLUMN `extStatus` TEXT",`CREATE TABLE IF NOT EXISTS \`BotEvent\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `Resource_title` ON `Resource` (`title`)"];async function s(){for(let t of T)try{let e=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(t);if(e){let[,t,a]=e,n=await i.$queryRawUnsafe(`PRAGMA table_info(\`${t}\`)`);if(Array.isArray(n)&&n.some(t=>t.name===a))continue}await i.$executeRawUnsafe(t)}catch(e){let t=e instanceof Error?e.message:String(e);/duplicate column|already exists/i.test(t)||console.warn("[migrate] skipped:",t.slice(0,120))}}let r=globalThis;function E(t){return t.trim().replace(/\/+$/,"")}function d(t){try{let e=new URL(t);return"http:"===e.protocol||"https:"===e.protocol}catch{return!1}}function l(t){try{let e=new URL(t).hostname;if("localhost"===e||"127.0.0.1"===e||"::1"===e||e.endsWith(".local")||e.includes("-vpc.")||e.endsWith(".aliyuncs.com")||e.endsWith(".internal")||/^10\./.test(e)||/^192\.168\./.test(e)||/^172\.(1[6-9]|2\d|3[01])\./.test(e)||/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(e))return!0;return!1}catch{return!0}}function o(t){let e=t.headers,a=e.get("x-forwarded-host")||e.get("host")||"localhost:3000",n=a.includes("localhost")||a.includes("127.0.0.1"),i=e.get("x-forwarded-proto")||(n?"http":"https");return"http"!==i||n||(i="https"),`${i}://${a}`}function c(t){if(null==t)return E("https://daftar-kelas-md6f.zai-ai.site");let e=String(t).trim();return!e||!d(e)||l(e)?null:E(e.replace(/^http:\/\//i,"https://"))}r.__dkSchemaReady??=s().catch(t=>{console.error("[migrate] failed",t)}),r.__dkSchemaReady,t.s(["db",0,i],43108),t.s(["getRequestOrigin",()=>o,"isInternalUrl",()=>l,"isValidHttpUrl",()=>d,"normalizeBaseUrl",()=>E],69948);let u=new Map;async function N(t){let e=u.get(t);if(e&&e.expiresAt>Date.now())return e.value;let a=await i.setting.findUnique({where:{key:t}}),n=a?(()=>{try{return JSON.parse(a.value)}catch{return null}})():null;return u.set(t,{value:n,expiresAt:Date.now()+6e4}),n}async function A(t,e){let a=JSON.stringify(e);await i.setting.upsert({where:{key:t},update:{value:a},create:{key:t,value:a}}),u.delete(t)}function L(){u.clear()}async function I(){return await N("teacherName")||"استاد"}async function f(){return N("smtp")}async function S(){return N("drive")}async function U(){return c(await N("publicBaseUrl"))}async function O(t){let e=await N("publicBaseUrl");if(null!=e){let t=c(e);if(t)return t}let a=o(t);return l(a)&&c(null)||a}async function R(){return N("publicBaseUrl")}t.s(["clearSettingsCache",()=>L,"effectivePublicBaseUrl",()=>O,"getDrive",()=>S,"getPublicBaseUrl",()=>U,"getPublicBaseUrlRaw",()=>R,"getSetting",()=>N,"getSmtp",()=>f,"getTeacherName",()=>I,"setSetting",()=>A],1249)},72472,t=>{"use strict";var e=t.i(43108),a=t.i(1249);async function n(t){try{if(await e.db.botEvent.create({data:{kind:t.kind,title:t.title.slice(0,200),chatId:t.chatId??null,studentId:t.studentId??null,detail:t.detail?t.detail.slice(0,1e3):null}}),.05>Math.random()){let t=await e.db.botEvent.count();if(t>2e3){let a=await e.db.botEvent.findMany({orderBy:{at:"asc"},take:t-2e3,select:{id:!0}});await e.db.botEvent.deleteMany({where:{id:{in:a.map(t=>t.id)}}}).catch(()=>{})}}}catch{}}async function i(t){let a=Math.min(200,Math.max(1,t?.take??60)),n=t?.kind?{kind:t.kind}:{};return(await e.db.botEvent.findMany({where:n,orderBy:{at:"desc"},take:a})).map(t=>({id:t.id,kind:t.kind,chatId:t.chatId,studentId:t.studentId,title:t.title,detail:t.detail,at:t.at.toISOString()}))}let T={day:"",apiCalls:0,sent:0,failed:0},s=null;function r(){let t=new Date;return`${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`}function E(){T.day!==r()&&o(),T.day=r(),T.apiCalls+=1}function d(){T.day!==r()&&o(),T.day=r(),T.sent+=1}function l(){T.day!==r()&&o(),T.day=r(),T.failed+=1}async function o(){let t=T.day||r(),{apiCalls:a,sent:n,failed:i}=T;if(0!==a||0!==n||0!==i)try{await e.db.botUsage.upsert({where:{day:t},update:{apiCalls:{increment:a},sent:{increment:n},failed:{increment:i}},create:{day:t,apiCalls:a,sent:n,failed:i}})}catch{}}function c(){s||(s=setInterval(()=>{o()},6e4))}async function u(t=7){let a=(await e.db.botUsage.findMany({orderBy:{day:"desc"},take:t})).map(t=>({day:t.day,apiCalls:t.apiCalls,sent:t.sent,failed:t.failed})),n=r();if(T.day===n&&(T.apiCalls||T.sent||T.failed)){let t=a.find(t=>t.day===n);t?(t.apiCalls+=T.apiCalls,t.sent+=T.sent,t.failed+=T.failed):a.unshift({day:n,apiCalls:T.apiCalls,sent:T.sent,failed:T.failed})}return a}async function N(t){try{await e.db.botOutbox.create({data:{chatId:t.chatId,kind:t.kind??"text",html:t.html??null,filePath:t.filePath??null,caption:t.caption??null,fileName:t.fileName??null,lastError:t.lastError?.slice(0,300)??null,nextTryAt:new Date(Date.now()+3e5)}}),n({kind:"outbox",title:"پیام ناموفق به صف تحویل مجدد رفت",chatId:t.chatId,detail:t.lastError||void 0})}catch{}}async function A(){try{return await e.db.botOutbox.count({where:{sentAt:null}})}catch{return 0}}async function L(t){await e.db.botOutbox.update({where:{id:t},data:{sentAt:new Date}}).catch(()=>{})}async function I(t,a,n){let i=[5,15,45,120,360,720,1440].map(t=>6e4*t),T=i[Math.min(a-1,i.length-1)]??864e5;await e.db.botOutbox.update({where:{id:t},data:{attempts:a,lastError:n.slice(0,300),nextTryAt:new Date(Date.now()+T)}}).catch(()=>{})}let f={weeklyChart:!0,playlist:!0,resourceSuggest:!0,streakGuard:!0,parentInstant:!0,birthday:!0,autoSessionSummary:!0,sessionSurvey:!0,pairNotify:!0,xpEnabled:!0};async function S(){let t=await (0,a.getSetting)("botFeatures");return{...f,...t||{}}}async function U(t){let e={...await S()};for(let a of Object.keys(f))void 0!==t[a]&&(e[a]=!!t[a]);return await (0,a.setSetting)("botFeatures",e),e}async function O(){return await (0,a.getSetting)("botPinHash")||null}async function R(e){let n=String(e||"").trim();if(""===n)return await (0,a.setSetting)("botPinHash",null),!0;if(!/^\d{4,6}$/.test(n.replace(/[۰-۹]/g,t=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(t)))))return!1;let{createHash:i}=await t.A(85685),T=n.replace(/[۰-۹]/g,t=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(t)));return await (0,a.setSetting)("botPinHash",i("sha256").update(`dk-bot-pin:${T}`).digest("hex")),!0}async function p(e){let a=await O();if(!a)return!0;let{createHash:n}=await t.A(85685),i=String(e||"").trim().replace(/[۰-۹]/g,t=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(t)));return n("sha256").update(`dk-bot-pin:${i}`).digest("hex")===a}t.s(["bumpApiCall",()=>E,"bumpFailed",()=>l,"bumpSent",()=>d,"enqueueOutbox",()=>N,"getBotFeatures",()=>S,"getBotPinHash",()=>O,"getBotUsage",()=>u,"listBotEvents",()=>i,"logBotEvent",()=>n,"markOutboxDone",()=>L,"markOutboxFailed",()=>I,"outboxPendingCount",()=>A,"saveBotFeatures",()=>U,"setBotPin",()=>R,"startUsageFlusher",()=>c,"verifyBotPin",()=>p])},85685,t=>{t.v(e=>Promise.all(["server/chunks/[externals]_crypto_c412f66b._.js"].map(e=>t.l(e))).then(()=>e(54799)))}];

//# sourceMappingURL=%5Broot-of-the-server%5D__9a251b45._.js.map