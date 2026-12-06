module.exports=[2157,(e,t,T)=>{t.exports=e.x("node:fs",()=>require("node:fs"))},50227,(e,t,T)=>{t.exports=e.x("node:path",()=>require("node:path"))},63021,(e,t,T)=>{t.exports=e.x("@prisma/client-2c3a283f134fdcb6",()=>require("@prisma/client-2c3a283f134fdcb6"))},1249,43108,69948,e=>{"use strict";var t=e.i(2157),T=e.i(50227),E=e.i(63021);process.env.DATABASE_URL=function(){let e=process.env.DATABASE_URL;if(e){let T=e.replace(/^file:/,"");if(t.default.existsSync(T))return e}for(let e of[T.default.join(process.cwd(),"db","custom.db"),T.default.join(process.cwd(),"..","db","custom.db")])if(t.default.existsSync(e))return"file:"+e;let E=T.default.join(process.cwd(),"db","custom.db");try{t.default.mkdirSync(T.default.dirname(E),{recursive:!0})}catch{}return"file:"+E}();let n=globalThis.prisma??new E.PrismaClient({log:["error"]}),s=["ALTER TABLE `Student` ADD COLUMN `driveFolderId` TEXT","ALTER TABLE `Task` ADD COLUMN `pairId` TEXT","ALTER TABLE `Task` ADD COLUMN `parentAlertedAt` DATETIME","CREATE INDEX IF NOT EXISTS `Task_pairId` ON `Task` (`pairId`)","ALTER TABLE `Student` ADD COLUMN `birthday` TEXT","ALTER TABLE `Student` ADD COLUMN `xp` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `recordPracticeMin` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `badges` TEXT","ALTER TABLE `Student` ADD COLUMN `silencioUntil` DATETIME","ALTER TABLE `Task` ADD COLUMN `timerStartedAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqDays` INTEGER","ALTER TABLE `Task` ADD COLUMN `extReqNote` TEXT","ALTER TABLE `Task` ADD COLUMN `extStatus` TEXT",`CREATE TABLE IF NOT EXISTS \`BotEvent\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `Resource_title` ON `Resource` (`title`)"];async function a(){for(let e of s)try{let t=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(e);if(t){let[,e,T]=t,E=await n.$queryRawUnsafe(`PRAGMA table_info(\`${e}\`)`);if(Array.isArray(E)&&E.some(e=>e.name===T))continue}await n.$executeRawUnsafe(e)}catch(t){let e=t instanceof Error?t.message:String(t);/duplicate column|already exists/i.test(e)||console.warn("[migrate] skipped:",e.slice(0,120))}}let i=globalThis;function r(e){return e.trim().replace(/\/+$/,"")}function N(e){try{let t=new URL(e);return"http:"===t.protocol||"https:"===t.protocol}catch{return!1}}function A(e){try{let t=new URL(e).hostname;if("localhost"===t||"127.0.0.1"===t||"::1"===t||t.endsWith(".local")||t.includes("-vpc.")||t.endsWith(".aliyuncs.com")||t.endsWith(".internal")||/^10\./.test(t)||/^192\.168\./.test(t)||/^172\.(1[6-9]|2\d|3[01])\./.test(t)||/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(t))return!0;return!1}catch{return!0}}function L(e){let t=e.headers,T=t.get("x-forwarded-host")||t.get("host")||"localhost:3000",E=T.includes("localhost")||T.includes("127.0.0.1"),n=t.get("x-forwarded-proto")||(E?"http":"https");return"http"!==n||E||(n="https"),`${n}://${T}`}function d(e){if(null==e)return r("https://daftar-kelas-md6f.zai-ai.site");let t=String(e).trim();return!t||!N(t)||A(t)?null:r(t.replace(/^http:\/\//i,"https://"))}i.__dkSchemaReady??=a().catch(e=>{console.error("[migrate] failed",e)}),i.__dkSchemaReady,e.s(["db",0,n],43108),e.s(["getRequestOrigin",()=>L,"isInternalUrl",()=>A,"isValidHttpUrl",()=>N,"normalizeBaseUrl",()=>r],69948);let l=new Map;async function c(e){let t=l.get(e);if(t&&t.expiresAt>Date.now())return t.value;let T=await n.setting.findUnique({where:{key:e}}),E=T?(()=>{try{return JSON.parse(T.value)}catch{return null}})():null;return l.set(e,{value:E,expiresAt:Date.now()+6e4}),E}async function o(e,t){let T=JSON.stringify(t);await n.setting.upsert({where:{key:e},update:{value:T},create:{key:e,value:T}}),l.delete(e)}function u(){l.clear()}async function I(){return await c("teacherName")||"استاد"}async function U(){return c("smtp")}async function R(){return c("drive")}async function O(){return d(await c("publicBaseUrl"))}async function S(e){let t=await c("publicBaseUrl");if(null!=t){let e=d(t);if(e)return e}let T=L(e);return A(T)&&d(null)||T}async function D(){return c("publicBaseUrl")}e.s(["clearSettingsCache",()=>u,"effectivePublicBaseUrl",()=>S,"getDrive",()=>R,"getPublicBaseUrl",()=>O,"getPublicBaseUrlRaw",()=>D,"getSetting",()=>c,"getSmtp",()=>U,"getTeacherName",()=>I,"setSetting",()=>o],1249)}];

//# sourceMappingURL=%5Broot-of-the-server%5D__75090e76._.js.map