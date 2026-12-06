module.exports=[1249,43108,69948,t=>{"use strict";var e=t.i(2157),n=t.i(50227),T=t.i(63021);process.env.DATABASE_URL=function(){let t=process.env.DATABASE_URL;if(t){let n=t.replace(/^file:/,"");if(e.default.existsSync(n))return t}for(let t of[n.default.join(process.cwd(),"db","custom.db"),n.default.join(process.cwd(),"..","db","custom.db")])if(e.default.existsSync(t))return"file:"+t;let T=n.default.join(process.cwd(),"db","custom.db");try{e.default.mkdirSync(n.default.dirname(T),{recursive:!0})}catch{}return"file:"+T}();let r=globalThis.prisma??new T.PrismaClient({log:["error"]}),a=["ALTER TABLE `Student` ADD COLUMN `driveFolderId` TEXT","ALTER TABLE `Task` ADD COLUMN `pairId` TEXT","ALTER TABLE `Task` ADD COLUMN `parentAlertedAt` DATETIME","CREATE INDEX IF NOT EXISTS `Task_pairId` ON `Task` (`pairId`)","ALTER TABLE `Student` ADD COLUMN `birthday` TEXT","ALTER TABLE `Student` ADD COLUMN `xp` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `recordPracticeMin` INTEGER NOT NULL DEFAULT 0","ALTER TABLE `Student` ADD COLUMN `badges` TEXT","ALTER TABLE `Student` ADD COLUMN `silencioUntil` DATETIME","ALTER TABLE `Task` ADD COLUMN `timerStartedAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqAt` DATETIME","ALTER TABLE `Task` ADD COLUMN `extReqDays` INTEGER","ALTER TABLE `Task` ADD COLUMN `extReqNote` TEXT","ALTER TABLE `Task` ADD COLUMN `extStatus` TEXT",`CREATE TABLE IF NOT EXISTS \`BotEvent\` (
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
  )`,"CREATE INDEX IF NOT EXISTS `Resource_title` ON `Resource` (`title`)"];async function i(){for(let t of a)try{let e=/^ALTER TABLE `(\w+)` ADD COLUMN `(\w+)`/.exec(t);if(e){let[,t,n]=e,T=await r.$queryRawUnsafe(`PRAGMA table_info(\`${t}\`)`);if(Array.isArray(T)&&T.some(t=>t.name===n))continue}await r.$executeRawUnsafe(t)}catch(e){let t=e instanceof Error?e.message:String(e);/duplicate column|already exists/i.test(t)||console.warn("[migrate] skipped:",t.slice(0,120))}}let E=globalThis;function l(t){return t.trim().replace(/\/+$/,"")}function s(t){try{let e=new URL(t);return"http:"===e.protocol||"https:"===e.protocol}catch{return!1}}function u(t){try{let e=new URL(t).hostname;if("localhost"===e||"127.0.0.1"===e||"::1"===e||e.endsWith(".local")||e.includes("-vpc.")||e.endsWith(".aliyuncs.com")||e.endsWith(".internal")||/^10\./.test(e)||/^192\.168\./.test(e)||/^172\.(1[6-9]|2\d|3[01])\./.test(e)||/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(e))return!0;return!1}catch{return!0}}function o(t){let e=t.headers,n=e.get("x-forwarded-host")||e.get("host")||"localhost:3000",T=n.includes("localhost")||n.includes("127.0.0.1"),r=e.get("x-forwarded-proto")||(T?"http":"https");return"http"!==r||T||(r="https"),`${r}://${n}`}function N(t){if(null==t)return l("https://daftar-kelas-md6f.zai-ai.site");let e=String(t).trim();return!e||!s(e)||u(e)?null:l(e.replace(/^http:\/\//i,"https://"))}E.__dkSchemaReady??=i().catch(t=>{console.error("[migrate] failed",t)}),E.__dkSchemaReady,t.s(["db",0,r],43108),t.s(["getRequestOrigin",()=>o,"isInternalUrl",()=>u,"isValidHttpUrl",()=>s,"normalizeBaseUrl",()=>l],69948);let d=new Map;async function c(t){let e=d.get(t);if(e&&e.expiresAt>Date.now())return e.value;let n=await r.setting.findUnique({where:{key:t}}),T=n?(()=>{try{return JSON.parse(n.value)}catch{return null}})():null;return d.set(t,{value:T,expiresAt:Date.now()+6e4}),T}async function A(t,e){let n=JSON.stringify(e);await r.setting.upsert({where:{key:t},update:{value:n},create:{key:t,value:n}}),d.delete(t)}function L(){d.clear()}async function f(){return await c("teacherName")||"استاد"}async function I(){return c("smtp")}async function D(){return c("drive")}async function S(){return N(await c("publicBaseUrl"))}async function U(t){let e=await c("publicBaseUrl");if(null!=e){let t=N(e);if(t)return t}let n=o(t);return u(n)&&N(null)||n}async function R(){return c("publicBaseUrl")}t.s(["clearSettingsCache",()=>L,"effectivePublicBaseUrl",()=>U,"getDrive",()=>D,"getPublicBaseUrl",()=>S,"getPublicBaseUrlRaw",()=>R,"getSetting",()=>c,"getSmtp",()=>I,"getTeacherName",()=>f,"setSetting",()=>A],1249)},12252,t=>{"use strict";var e;let n=[-61,9,38,199,426,686,756,818,1111,1181,1210,1635,2060,2097,2192,2262,2324,2394,2456,3178],T=n[0],r=n[n.length-1]-1;function a(t,e,n){let T=function(t){let{gy:e,march:n}=o(t);return{gy:e,march:n}}(t);return s(T.gy,3,T.march)+(e-1)*31-~~(e/7)*(e-7)+n-1}let i=a(T,1,1),E=a(r,12,(e=0,0===function(t){if(!Number.isFinite(t)||t<T||t>r)throw RangeError(`Invalid Jalaali year ${t}: must be a finite number between ${T} and ${r} (inclusive)`);let e=n[0],a=0,i=0;for(let T=1;T<n.length&&(i=(a=n[T])-e,!(t<a));T+=1)e=a;return N(i,t-e)}(r)?30:29));function l(t){if(t<i||t>E)throw RangeError(`Invalid Julian Day number ${t}: outside the supported Jalaali range [${T}, ${r}]`);let e=Math.min(u(t).gy-621,r),n=function(t){let{gy:e,march:n,jump:T,n:r}=o(t);return{leap:N(T,r),gy:e,march:n}}(e),a=t-s(n.gy,3,n.march);if(a>=0){if(a<=185)return{jy:e,jm:1+~~(a/31),jd:d(a,31)+1};a-=186}else e-=1,a+=179,1===n.leap&&(a+=1);return{jy:e,jm:7+~~(a/30),jd:d(a,30)+1}}function s(t,e,n){let T=~~((t+~~((e-8)/6)+100100)*1461/4)+~~((153*d(e+9,12)+2)/5)+n-0x2139f58;return T-~~(3*~~((t+100100+~~((e-8)/6))/100)/4)+752}function u(t){let e=4*t+0x84e7d5f,n=5*~~(d(e=e+4*~~(3*~~((4*t+0xaeb3908)/146097)/4)-3908,1461)/4)+308,T=~~(d(n,153)/5)+1,r=d(~~(n/153),12)+1;return{gy:~~(e/1461)-100100+~~((8-r)/6),gm:r,gd:T}}function o(t){if(!Number.isFinite(t)||t<T||t>r)throw RangeError(`Invalid Jalaali year ${t}: must be a finite number between ${T} and ${r} (inclusive)`);let e=t+621,a=-14,i=n[0],E=0,l=0;for(let e=1;e<n.length&&(l=(E=n[e])-i,!(t<E));e+=1)a=a+8*~~(l/33)+~~(d(l,33)/4),i=E;let s=t-i;a=a+8*~~(s/33)+~~((d(s,33)+3)/4),4===d(l,33)&&l-s==4&&(a+=1);let u=~~(e/4)-~~((~~(e/100)+1)*3/4)-150;return{gy:e,march:20+a-u,jump:l,n:s}}function N(t,e){let n=e;t-e<6&&(n=e-t+33*~~((t+4)/33));let T=d(d(n+1,33)-1,4);return -1===T&&(T=4),T}function d(t,e){return t-~~(t/e)*e}let c=["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"],A=["یکشنبه","دوشنبه","سه‌شنبه","چهارشنبه","پنج‌شنبه","جمعه","شنبه"];function L(t){let e=["۰","۱","۲","۳","۴","۵","۶","۷","۸","۹"];return String(t).replace(/[0-9]/g,t=>e[Number(t)])}function f(t){let e=t.getFullYear(),n=t.getMonth()+1,T=t.getDate(),r=e instanceof Date?l(s(e.getFullYear(),e.getMonth()+1,e.getDate())):l(s(e,n,T));return{jy:r.jy,jm:r.jm,jd:r.jd}}function I(t,e,n){let T=u(a(t,e,n));return new Date(T.gy,T.gm-1,T.gd,12,0,0)}function D(t){let e="string"==typeof t?new Date(t):t;if(isNaN(e.getTime()))return"";let{jy:n,jm:T,jd:r}=f(e);return L(`${n}/${String(T).padStart(2,"0")}/${String(r).padStart(2,"0")}`)}function S(t){let e="string"==typeof t?new Date(t):t;if(isNaN(e.getTime()))return"";let{jy:n,jm:T,jd:r}=f(e);return`${L(r)} ${c[T-1]} ${L(n)}`}function U(t){let e="string"==typeof t?new Date(t):t;return isNaN(e.getTime())?"":`${A[e.getDay()]} ${S(e)}`}function R(t){return A[t.getDay()]}let g=["شنبه","یکشنبه","دوشنبه","سه‌شنبه","چهارشنبه","پنج‌شنبه","جمعه"];function O(t){return(t.getDay()+1)%7}function p(t){let e=O(t);return new Date(t.getFullYear(),t.getMonth(),t.getDate()-e,0,0,0,0)}function h(t){return g[t]??""}function m(t){let e=t.replace(/[۰-۹]/g,t=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(t))).replace(/[.\-]/g,"/").split("/").map(t=>parseInt(t,10));if(3!==e.length||e.some(t=>isNaN(t)))return null;let[n,T,r]=e;if(T<1||T>12||r<1||r>31||n<1300||n>1500)return null;let a=I(n,T,r);return isNaN(a.getTime())?null:a}function M(t){let{jy:e,jm:n}=f(t);return`${e}/${String(n).padStart(2,"0")}`}function X(t){let{jy:e,jm:n}=f(t),T=I(e,n,1);return T.setHours(0,0,0,0),T}function y(t){let[e,n]=t.split("/").map(t=>parseInt(t,10));return`${c[n-1]} ${L(e)}`}function C(t,e=new Date){let{jy:n,jm:T}=f(e),r=[],a=n,i=T;for(let e=0;e<t;e++)r.unshift(`${a}/${String(i).padStart(2,"0")}`),0==(i-=1)&&(i=12,a-=1);return r}function F(t){let e=Math.floor(t/60),n=t%60;return 0===e?`${L(n)} دقیقه`:0===n?`${L(e)} ساعت`:`${L(e)} ساعت و ${L(n)} دقیقه`}function b(t){return L(String(Math.round(10*t)/10).replace(".","٫"))}function w(t,e){return Math.round((new Date(t.getFullYear(),t.getMonth(),t.getDate()).getTime()-new Date(e.getFullYear(),e.getMonth(),e.getDate()).getTime())/864e5)}function B(t,e=new Date){let n=w("string"==typeof t?new Date(t):t,e);return 0===n?"امروز":1===n?"فردا":-1===n?"دیروز":n<0?`${L(-n)} روز پیش`:`${L(n)} روز دیگر`}function _(t,e=new Date){let n="string"==typeof t?new Date(t):t,T=n.getTime()-e.getTime();if(T<=0)return"مهلت تمام شد";if(T<36e5){let t=Math.max(1,Math.floor(T/6e4));return`فقط ${L(t)} دقیقه مانده!`}let r=Math.floor(T/36e5);return r<24?`فقط ${L(r)} ساعت مانده`:B(n,e)}t.s(["JALALI_MONTHS",0,c,"PERSIAN_WEEKDAYS",0,g,"daysDiff",()=>w,"dueCountdownLabel",()=>_,"faDigits",()=>L,"formatDuration",()=>F,"formatHours",()=>b,"formatJalali",()=>D,"formatJalaliLong",()=>S,"formatJalaliWithWeekday",()=>U,"getJalaliParts",()=>f,"getWeekdayName",()=>R,"jalaliMonthKey",()=>M,"jalaliMonthLabel",()=>y,"jalaliToDate",()=>I,"lastJalaliMonths",()=>C,"parseJalaliInput",()=>m,"persianMonthStart",()=>X,"persianWeekStart",()=>p,"persianWeekdayIndex",()=>O,"persianWeekdayLabel",()=>h,"relativeDayLabel",()=>B],12252)}];

//# sourceMappingURL=src_lib_c98a933a._.js.map