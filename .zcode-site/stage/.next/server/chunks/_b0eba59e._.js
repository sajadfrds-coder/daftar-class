module.exports=[57615,e=>{"use strict";function t(e){return`${e.getFullYear()}-${e.getMonth()}-${e.getDate()}`}function a(e){let a=new Set;for(let n of e)n.submission&&a.add(t(new Date(n.submission.submittedAt)));let n=0,i=new Date,r=new Date(i);if(!a.has(t(r))&&(r=new Date(i.getTime()-864e5),!a.has(t(r))))return 0;for(;a.has(t(r));)n+=1,r=new Date(r.getTime()-864e5);return n}function n(e){var t;let n=e.filter(e=>e.submission),i=0,r=0;for(let e of n){let t=e.submission;i+=10,t.quality&&t.quality>0&&(i+=5*t.quality),e.dueDate&&new Date(t.submittedAt).getTime()<=new Date(e.dueDate).getTime()&&(i+=5,r+=1)}let s=a(e);i+=3*Math.min(s,14);let o=0===(t=n.map(e=>e.submission.quality).filter(e=>"number"==typeof e&&e>0)).length?null:t.reduce((e,t)=>e+t,0)/t.length,l=[{id:"first",label:"اولین قدم",icon:"🌱",hint:"اولین تحویل",earned:n.length>=1},{id:"five",label:"پنج‌تایی",icon:"🖐️",hint:"۵ تحویل",earned:n.length>=5},{id:"ten",label:"ده‌تایی",icon:"🔟",hint:"۱۰ تحویل",earned:n.length>=10},{id:"punctual",label:"سر وقت",icon:"⏰",hint:"۵ تحویل به‌موقع",earned:r>=5},{id:"quality",label:"کیفیت طلایی",icon:"🌟",hint:"میانگین نمره ۴+",earned:null!==o&&o>=4},{id:"streak3",label:"سه روز پیوسته",icon:"🔥",hint:"زنجیرهٔ ۳ روزه",earned:s>=3},{id:"streak7",label:"هفتهٔ کامل",icon:"🏆",hint:"زنجیرهٔ ۷ روزه",earned:s>=7}],d=Math.floor(i/100)+1,u=100-i%100;return{points:i,level:d,toNextLevel:u,streakDays:s,badges:l}}e.s(["computeGamify",()=>n,"computeStreak",()=>a])},50419,e=>{"use strict";var t=e.i(47909),a=e.i(74017),n=e.i(96250),i=e.i(59756),r=e.i(61916),s=e.i(74677),o=e.i(69741),l=e.i(16795),d=e.i(87718),u=e.i(95169),p=e.i(47587),c=e.i(66012),h=e.i(70101),g=e.i(26937),f=e.i(10372),m=e.i(93695);e.i(52474);var b=e.i(220),x=e.i(43793),v=e.i(59776),y=e.i(31040),w=e.i(57615);function R(e){return e.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}async function k(e,t){let a=await x.db.student.findUnique({where:{id:e},include:{sessions:{where:{status:{in:["held","makeup"]}}},tasks:{include:{submission:!0}}}});if(!a)return null;let n=a.tasks.filter(e=>e.createdAt>=t),i=n.filter(e=>e.submission),r=i.filter(e=>e.dueDate&&e.submission.submittedAt<=e.dueDate),s=i.map(e=>e.submission.quality).filter(e=>"number"==typeof e&&e>0),o=(0,w.computeGamify)(a.tasks.map(e=>({status:e.status,dueDate:e.dueDate?.toISOString()??null,submission:e.submission?{submittedAt:e.submission.submittedAt.toISOString(),quality:e.submission.quality}:null}))),l={pending:"در انتظار",submitted:"تحویل داده",checked:"بررسی شد"};return{name:a.name,level:a.level,sessionsHeld:a.sessions.filter(e=>e.date>=t).length,hours:Math.round(a.sessions.filter(e=>e.date>=t).reduce((e,t)=>e+t.durationMin,0)/60*10)/10,tasksThisMonth:n.length,submittedThisMonth:i.length,onTimeRate:i.length?Math.round(r.length/i.length*100):null,avgQuality:s.length?Math.round(s.reduce((e,t)=>e+t,0)/s.length*10)/10:null,points:o.points,streakDays:o.streakDays,monthTasks:n.slice(0,25).map(e=>({title:e.title,status:l[e.status]||e.status,quality:e.submission?.quality??null,due:e.dueDate?(0,y.formatJalali)(e.dueDate):"—",submitted:e.submission?(0,y.formatJalali)(e.submission.submittedAt):"—"}))}}async function D(e){try{await x.schemaReady;let{searchParams:t}=new URL(e.url),a=t.get("p")||"",n=t.get("f")||"";if(!a&&!n)return new Response("لینک نامعتبر است",{status:400});let i=await (0,v.getTeacherName)(),r=(0,y.persianMonthStart)(new Date),{jy:s,jm:o}=(0,y.getJalaliParts)(new Date),l=`${["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"][o-1]} ${s}`,d=[];if(n)d=(await x.db.student.findMany({where:{familyKey:n,archived:!1},orderBy:{createdAt:"asc"},select:{id:!0}})).map(e=>e.id);else{let e=await x.db.student.findUnique({where:{parentToken:a},select:{id:!0}});d=e?[e.id]:[]}let u=(await Promise.all(d.map(e=>k(e,r)))).filter(e=>null!==e);if(0===u.length)return new Response("لینک پیدا نشد",{status:404});y.jalaliMonthKey;let p=u.map(e=>`
      <section class="card">
        <h2>${R(e.name)}${e.level?` <span class="lvl">سطح ${R(e.level)}</span>`:""}</h2>
        <div class="grid">
          <div><b>${(0,y.faDigits)(e.sessionsHeld)}</b><span>جلسهٔ این ماه</span></div>
          <div><b>${(0,y.faDigits)(e.hours)}</b><span>ساعت کلاس</span></div>
          <div><b>${(0,y.faDigits)(e.submittedThisMonth)}/${(0,y.faDigits)(e.tasksThisMonth)}</b><span>تکلیف تحویل</span></div>
          <div><b>${null!==e.onTimeRate?`${(0,y.faDigits)(e.onTimeRate)}٪`:"—"}</b><span>به‌موقع</span></div>
          <div><b>${null!==e.avgQuality?`${(0,y.faDigits)(e.avgQuality)}/۵`:"—"}</b><span>میانگین نمره</span></div>
          <div><b>${(0,y.faDigits)(e.points)}</b><span>امتیاز کل</span></div>
        </div>
        <p class="streak">زنجیرهٔ تمرین: ${(0,y.faDigits)(e.streakDays)} روز پیوسته</p>
        ${e.monthTasks.length?`<table>
              <thead><tr><th>تکلیف</th><th>مهلت</th><th>تحویل</th><th>وضعیت</th><th>نمره</th></tr></thead>
              <tbody>
                ${e.monthTasks.map(e=>`<tr><td>${R(e.title)}</td><td>${e.due}</td><td>${e.submitted}</td><td>${R(e.status)}</td><td>${e.quality?`${(0,y.faDigits)(e.quality)}/۵`:"—"}</td></tr>`).join("")}
              </tbody>
            </table>`:'<p class="empty">در این ماه تکلیفی ثبت نشده است</p>'}
      </section>`).join(""),c=`<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>گزارش ماهانه — ${R(l)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Vazirmatn, sans-serif;
    background: #faf6f0; color: #1c1917; padding: 24px; line-height: 1.9; }
  .wrap { max-width: 720px; margin: 0 auto; }
  header.page { text-align: center; padding: 28px 16px; border-radius: 20px;
    background: linear-gradient(135deg, #b3542e, #8a3d1f); color: #fff; margin-bottom: 20px; }
  header.page h1 { font-size: 20px; margin-bottom: 4px; }
  header.page p { font-size: 13px; opacity: .9; }
  .card { background: #fff; border: 1px solid #e7e1d8; border-radius: 16px;
    padding: 20px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(0,0,0,.04); }
  .card h2 { font-size: 16px; margin-bottom: 12px; color: #7c2d12; }
  .lvl { font-size: 12px; font-weight: 400; color: #9a6a55; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
  .grid div { background: #faf6f0; border-radius: 10px; padding: 8px 6px; text-align: center; }
  .grid b { display: block; font-size: 15px; }
  .grid span { font-size: 11px; color: #8a7a6d; }
  .streak { font-size: 12px; color: #b45309; background: #fef3c7; display: inline-block;
    padding: 3px 12px; border-radius: 99px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
  th { background: #faf6f0; color: #7c2d12; font-weight: 600; }
  th, td { border: 1px solid #eee5da; padding: 6px 8px; text-align: right; }
  tr:nth-child(even) td { background: #fdfbf7; }
  .empty { font-size: 12px; color: #a8a29e; text-align: center; padding: 14px; }
  .print-bar { text-align: center; margin: 6px 0 18px; }
  .print-bar button { font: inherit; font-size: 14px; background: #b3542e; color: #fff; border: 0;
    border-radius: 12px; padding: 10px 26px; cursor: pointer; }
  footer { text-align: center; font-size: 11px; color: #a8a29e; padding: 14px; }
  @media print {
    body { background: #fff; padding: 0; }
    .print-bar { display: none; }
    .card { break-inside: avoid; box-shadow: none; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="page">
    <h1>گزارش کلاس اسپانیایی — ${R(l)}</h1>
    <p>استاد ${R(i)} \xb7 تاریخ گزارش: ${(0,y.formatJalali)(new Date)}</p>
  </header>
  <div class="print-bar"><button onclick="window.print()">چاپ / ذخیرهٔ PDF</button></div>
  ${p}
  <footer>این گزارش به‌صورت خودکار از دفتر کلاس ساخته شده است.</footer>
</div>
</body>
</html>`;return new Response(c,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}})}catch(e){return console.error("GET /api/parent-report error",e),new Response("خطا در ساخت گزارش",{status:500})}}e.s(["GET",()=>D],31299);var E=e.i(31299);let T=new t.AppRouteRouteModule({definition:{kind:a.RouteKind.APP_ROUTE,page:"/api/parent-report/route",pathname:"/api/parent-report",filename:"route",bundlePath:""},distDir:".next",relativeProjectDir:"",resolvedPagePath:"[project]/src/app/api/parent-report/route.ts",nextConfigOutput:"standalone",userland:E}),{workAsyncStorage:$,workUnitAsyncStorage:C,serverHooks:A}=T;function q(){return(0,n.patchFetch)({workAsyncStorage:$,workUnitAsyncStorage:C})}async function S(e,t,n){T.isDev&&(0,i.addRequestMeta)(e,"devRequestTimingInternalsEnd",process.hrtime.bigint());let x="/api/parent-report/route";x=x.replace(/\/index$/,"")||"/";let v=await T.prepare(e,t,{srcPage:x,multiZoneDraftMode:!1});if(!v)return t.statusCode=400,t.end("Bad Request"),null==n.waitUntil||n.waitUntil.call(n,Promise.resolve()),null;let{buildId:y,params:w,nextConfig:R,parsedUrl:k,isDraftMode:D,prerenderManifest:E,routerServerContext:$,isOnDemandRevalidate:C,revalidateOnlyGenerated:A,resolvedPathname:q,clientReferenceManifest:S,serverActionsManifest:M}=v,P=(0,o.normalizeAppPath)(x),N=!!(E.dynamicRoutes[P]||E.routes[q]),O=async()=>((null==$?void 0:$.render404)?await $.render404(e,t,k,!1):t.end("This page could not be found"),null);if(N&&!D){let e=!!E.routes[q],t=E.dynamicRoutes[P];if(t&&!1===t.fallback&&!e){if(R.experimental.adapterPath)return await O();throw new m.NoFallbackError}}let U=null;!N||T.isDev||D||(U="/index"===(U=q)?"/":U);let _=!0===T.isDev||!N,H=N&&!_;M&&S&&(0,s.setManifestsSingleton)({page:x,clientReferenceManifest:S,serverActionsManifest:M});let I=e.method||"GET",z=(0,r.getTracer)(),j=z.getActiveScopeSpan(),F={params:w,prerenderManifest:E,renderOpts:{experimental:{authInterrupts:!!R.experimental.authInterrupts},cacheComponents:!!R.cacheComponents,supportsDynamicResponse:_,incrementalCache:(0,i.getRequestMeta)(e,"incrementalCache"),cacheLifeProfiles:R.cacheLife,waitUntil:n.waitUntil,onClose:e=>{t.on("close",e)},onAfterTaskError:void 0,onInstrumentationRequestError:(t,a,n,i)=>T.onRequestError(e,t,n,i,$)},sharedContext:{buildId:y}},K=new l.NodeNextRequest(e),G=new l.NodeNextResponse(t),B=d.NextRequestAdapter.fromNodeNextRequest(K,(0,d.signalFromNodeResponse)(t));try{let s=async e=>T.handle(B,F).finally(()=>{if(!e)return;e.setAttributes({"http.status_code":t.statusCode,"next.rsc":!1});let a=z.getRootSpanAttributes();if(!a)return;if(a.get("next.span_type")!==u.BaseServerSpan.handleRequest)return void console.warn(`Unexpected root span type '${a.get("next.span_type")}'. Please report this Next.js issue https://github.com/vercel/next.js`);let n=a.get("next.route");if(n){let t=`${I} ${n}`;e.setAttributes({"next.route":n,"http.route":n,"next.span_name":t}),e.updateName(t)}else e.updateName(`${I} ${x}`)}),o=!!(0,i.getRequestMeta)(e,"minimalMode"),l=async i=>{var r,l;let d=async({previousCacheEntry:a})=>{try{if(!o&&C&&A&&!a)return t.statusCode=404,t.setHeader("x-nextjs-cache","REVALIDATED"),t.end("This page could not be found"),null;let r=await s(i);e.fetchMetrics=F.renderOpts.fetchMetrics;let l=F.renderOpts.pendingWaitUntil;l&&n.waitUntil&&(n.waitUntil(l),l=void 0);let d=F.renderOpts.collectedTags;if(!N)return await (0,c.sendResponse)(K,G,r,F.renderOpts.pendingWaitUntil),null;{let e=await r.blob(),t=(0,h.toNodeOutgoingHttpHeaders)(r.headers);d&&(t[f.NEXT_CACHE_TAGS_HEADER]=d),!t["content-type"]&&e.type&&(t["content-type"]=e.type);let a=void 0!==F.renderOpts.collectedRevalidate&&!(F.renderOpts.collectedRevalidate>=f.INFINITE_CACHE)&&F.renderOpts.collectedRevalidate,n=void 0===F.renderOpts.collectedExpire||F.renderOpts.collectedExpire>=f.INFINITE_CACHE?void 0:F.renderOpts.collectedExpire;return{value:{kind:b.CachedRouteKind.APP_ROUTE,status:r.status,body:Buffer.from(await e.arrayBuffer()),headers:t},cacheControl:{revalidate:a,expire:n}}}}catch(t){throw(null==a?void 0:a.isStale)&&await T.onRequestError(e,t,{routerKind:"App Router",routePath:x,routeType:"route",revalidateReason:(0,p.getRevalidateReason)({isStaticGeneration:H,isOnDemandRevalidate:C})},!1,$),t}},u=await T.handleResponse({req:e,nextConfig:R,cacheKey:U,routeKind:a.RouteKind.APP_ROUTE,isFallback:!1,prerenderManifest:E,isRoutePPREnabled:!1,isOnDemandRevalidate:C,revalidateOnlyGenerated:A,responseGenerator:d,waitUntil:n.waitUntil,isMinimalMode:o});if(!N)return null;if((null==u||null==(r=u.value)?void 0:r.kind)!==b.CachedRouteKind.APP_ROUTE)throw Object.defineProperty(Error(`Invariant: app-route received invalid cache entry ${null==u||null==(l=u.value)?void 0:l.kind}`),"__NEXT_ERROR_CODE",{value:"E701",enumerable:!1,configurable:!0});o||t.setHeader("x-nextjs-cache",C?"REVALIDATED":u.isMiss?"MISS":u.isStale?"STALE":"HIT"),D&&t.setHeader("Cache-Control","private, no-cache, no-store, max-age=0, must-revalidate");let m=(0,h.fromNodeOutgoingHttpHeaders)(u.value.headers);return o&&N||m.delete(f.NEXT_CACHE_TAGS_HEADER),!u.cacheControl||t.getHeader("Cache-Control")||m.get("Cache-Control")||m.set("Cache-Control",(0,g.getCacheControlHeader)(u.cacheControl)),await (0,c.sendResponse)(K,G,new Response(u.value.body,{headers:m,status:u.value.status||200})),null};j?await l(j):await z.withPropagatedContext(e.headers,()=>z.trace(u.BaseServerSpan.handleRequest,{spanName:`${I} ${x}`,kind:r.SpanKind.SERVER,attributes:{"http.method":I,"http.target":e.url}},l))}catch(t){if(t instanceof m.NoFallbackError||await T.onRequestError(e,t,{routerKind:"App Router",routePath:P,routeType:"route",revalidateReason:(0,p.getRevalidateReason)({isStaticGeneration:H,isOnDemandRevalidate:C})},!1,$),N)throw t;return await (0,c.sendResponse)(K,G,new Response(null,{status:500})),null}}e.s(["handler",()=>S,"patchFetch",()=>q,"routeModule",()=>T,"serverHooks",()=>A,"workAsyncStorage",()=>$,"workUnitAsyncStorage",()=>C],50419)}];

//# sourceMappingURL=_b0eba59e._.js.map