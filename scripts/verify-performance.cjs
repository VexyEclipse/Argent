// Run after npm run build. All network traffic is intercepted.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve("node_modules/playwright-core"));
const origin = "https://argent.test";
const dist=process.argv[3]==="installed"?path.resolve(process.env.USERPROFILE,"Argent-web/site") : path.resolve("dist");
const account = {serverUrl: origin + "/mock", userId:"audit", serverId:"demo", serverName:"Demo", userName:"Demo", accessToken:"fixture"};
const views = [["anime","Anime","tvshows"],["films","Movies","movies"],["tv","Series","tvshows"]]
  .map(([Id,Name,CollectionType])=>({Id,Name,CollectionType,Type:"CollectionFolder"}));
const wrap = Items => ({Items,TotalRecordCount:Items.length,StartIndex:0});
function library(size) {
  const shows = Array.from({length:size}, (_,i)=>({
    Id:"s"+i,Name:"Journey "+i,Type:"Series",ProductionYear:2000+i%25,CommunityRating:6+i%5,
    Genres:["Fantasy","Genre "+i%19],Tags:["Theme "+i%87],Studios:[{Name:"Studio "+i%103}],
    ProviderIds:{Tmdb:String(9000+i)},Status:"Continuing",UserData:{Played:false,IsFavorite:false,UnplayedItemCount:12},
    ChildCount:1,RecursiveItemCount:12,ImageTags:{}
  }));
  const episodes = Array.from({length:size*12},(_,i)=>({
    Id:"e"+i,Type:"Episode",SeriesId:"s"+Math.floor(i/12),IndexNumber:1+i%12,ParentIndexNumber:1,
    Name:"Chapter "+i,UserData:{Played:i===0}
  }));
  return {shows,episodes};
}
async function sample(browser,size,mode,wait) {
  const {shows,episodes}=library(size);
  const tv=mode==="browse";
  const context=await browser.newContext({viewport:tv?{width:1600,height:900}:{width:390,height:844},reducedMotion:"reduce",hasTouch:!tv});
  await context.addInitScript(({account,mode})=>{
    localStorage.setItem("argent.accounts",JSON.stringify([account]));
    localStorage.setItem("argent.activeAccount","demo:audit");
    const hidden=["recommended","personal-1","personal-2","personal-3","discover"];
    if(mode==="off"||mode.startsWith("pins")) hidden.push("genres");
    if(mode.startsWith("pins")){
      const shelves={};
      for (const type of ["audio","subtitle"].slice(0,Number(mode.slice(4)))) {
        shelves[type]={term:"english "+type,label:"English "+type,filter:"all",order:1,
          query:{text:"",kinds:[],genres:[],chips:[],[type]:"english"}};
      }
      localStorage.setItem("argent.shelves.audit",JSON.stringify(shelves));
    }
    if (mode === "vault") {
      const key = "argent.vault.audit@" + encodeURIComponent(account.serverUrl);
      if (!sessionStorage.seeded) {
        localStorage.setItem(key, JSON.stringify({entries:{},removed:{legacy:Date.now()}}));
        sessionStorage.seeded = "1";
      }
      window.peak = 0;
      window.inputs = [];
      setInterval(() => {
        window.peak = Math.max(window.peak, performance.memory?.usedJSHeapSize || 0);
      }, 100);
      window.addEventListener("keydown", () => {
        const start = performance.now();
        requestAnimationFrame(() => window.inputs.push(Math.round(performance.now()-start)));
      });
    }
    if(mode!=="default" && mode!=="vault") localStorage.setItem("argent.homeRows.audit",JSON.stringify({rows:{hidden,at:1,order:[]}}));
    window.tasks=[];
    new PerformanceObserver(list=>list.getEntries().forEach(e=>window.tasks.push([Math.round(e.startTime),e.duration])))
      .observe({type:"longtask",buffered:true});
    const obs=new MutationObserver(()=>{
      if(document.querySelector('main a[href^="/details/"], main a[href^="/play/"]')?.getBoundingClientRect().width) {
        window.card=Math.round(performance.now());
        obs.disconnect();
      }
    });
    obs.observe(document,{subtree:true,childList:true});
  },{account,mode});
  const page=await context.newPage(), requests=[], errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  await context.routeWebSocket("**/*",()=>{});
  await context.route("**/*",async r=>{
    const req=r.request(),url=new URL(req.url()),p=url.pathname,q=url.searchParams;
    if(url.hostname==="fonts.googleapis.com" && mode.startsWith("font")) {
      await new Promise(resolve=>setTimeout(resolve,Number(mode.slice(4))));
      return r.fulfill({contentType:"text/css",body:"/* fixture */"});
    }
    if(url.origin==="https://graphql.anilist.co") return r.fulfill({json:{data:{Page:{media:[],pageInfo:{hasNextPage:false}}}}});
    if(url.origin!==origin) return r.abort();
    if(p.startsWith("/assets/") || p==="/jellyfin-silver.svg") return r.fulfill({path:path.resolve(dist+p)});
    if(req.resourceType()==="document") return r.fulfill({path:path.resolve(dist,"index.html")});
    if(p==="/argent.config.json") return r.fulfill({json:{defaultServerUrl:"/mock"}});
    if(!p.startsWith("/mock/")) return r.abort();
    const k=p.slice(5);
    let data=wrap([]);
    if(k==="/Users/Me") data={Id:"audit",Name:"Demo",ServerId:"demo",Configuration:{},Policy:{IsAdministrator:false}};
    else if(k.startsWith("/DisplayPreferences")) data={CustomPrefs:{}};
    else if(k==="/UserViews") data=wrap(views);
    else if(k==="/Items"){
      const types=q.get("includeItemTypes")?.split(",")||[];
      let picks=types.includes("Episode")?episodes:(!types.length||types.includes("Series"))?shows:[];
      if(q.has("ids")) {const ids=new Set(q.get("ids").split(",")); picks=picks.filter(i=>ids.has(i.Id));}
      if(q.has("isPlayed")) picks=picks.filter(i=>i.UserData.Played===(q.get("isPlayed")==="true"));
      if(["films","tv"].includes(q.get("parentId"))||q.get("isFavorite")==="true"||q.get("filters")==="IsResumable") picks=[];
      const start=Number(q.get("startIndex")),limit=Number(q.get("limit")||999);
      data={TotalRecordCount:picks.length,StartIndex:start,Items:picks.slice(start,start+limit)};
      if(q.get("enableUserData")==="false") data.Items=data.Items.map(({Id,Name,Type,ProductionYear,ProviderIds})=>({Id,Name,Type,ProductionYear,ProviderIds}));
      if(q.get("fields")?.includes("MediaStreams") && types.includes("Episode"))
        data.Items=picks.slice(start,start+limit).map(({Id,SeriesId})=>({Id,SeriesId,MediaStreams:[{Type:"Audio",Language:"eng"},{Type:"Subtitle",Language:"eng"}]}));
    } else if(k==="/Shows/NextUp") data=wrap([episodes[1]]);
    else if(k==="/Genres") data=wrap([{Id:"fantasy",Name:"Fantasy"}]);
    else if(k==="/web/avatars/list.txt") data="";
    else if(k==="/MediaBar/WebConfig") data={};
    else if(k==="/Items/Latest"||k.includes("Sessions")||k.includes("SyncPlay")) data=[];
    requests.push({path:k,method:req.method(),type:q.get("includeItemTypes"),limit:Number(q.get("limit")),parent:q.get("parentId"),rows:data.Items?.length,postChars:req.postData()?.length||0});
    return r.fulfill({json:data});
  });
  if(tv) {
    await page.goto(origin+"/anime?platform=tv",{waitUntil:"domcontentloaded"});
    await page.locator(".grid .card a").first().waitFor({timeout:7500});
    const visible=process.argv[3]==="visible";
    await page.evaluate(visible=>{
      if(visible) {
        const style=document.createElement("style");
        style.textContent=".grid .card { content-visibility:visible !important }";
        document.head.appendChild(style);
      }
      window.delays=[];
      window.traces=[];
      document.addEventListener("keydown",()=>{
        const t=performance.now();
        window.started=t;
        requestAnimationFrame(()=>window.delays.push(Math.round(performance.now()-t)));
      },true);
      window.addEventListener("keydown",()=>window.traces.push([Math.round(performance.now()-window.started),document.activeElement?.getAttribute("href")]));
    },visible);
    for(let i=1;i<=20;i++){
      if(i>1) await page.locator(".browse__sentinel").evaluate(el=>el.scrollIntoView());
      await page.locator(".grid .card").nth(i*60-1).waitFor({state:"attached",timeout:6000});
      if(![1,5,10,20].includes(i)) continue;
      await page.locator(".grid .card a").first().focus();
      await page.waitForTimeout(300);
      await page.evaluate(()=>{window.delays=[];window.traces=[];});
      for(let j=0;j<8;j++){
        await page.keyboard.press(j%2?"ArrowUp":"ArrowDown");
        await page.waitForTimeout(110);
      }
      const sample=await page.evaluate(()=>({cards:document.querySelectorAll(".grid .card").length,
        dom:document.querySelectorAll("*").length,delays:window.delays,traces:window.traces,active:document.activeElement?.getAttribute("href")}));
      assert.deepEqual(errors, []);
      assert.deepEqual(sample.traces.map(([,link])=>link), Array.from({length:8},(_,j)=>j%2?"/details/s0":"/details/s6"));
      assert.equal(sample.delays.length,8);
      console.log(JSON.stringify({visible,...sample,errors}));
    }
    await context.close();
    return;
  }
  const route=mode.startsWith("/hub")?mode:"/";
  await page.goto(origin+route+"?platform=mobile",{waitUntil:"domcontentloaded"});
  if (mode === "vault") {
    await page.waitForTimeout(20200);
    for(let i=0;i<20;i++) {
      await page.keyboard.press("Shift");
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(5200);
  } else await page.waitForTimeout(wait);
  const metrics=await page.evaluate(()=>({
    card:window.card,tasks:window.tasks,dom:document.querySelectorAll("*").length,
    rec:!!document.querySelector(".row--feature"),vaultChars:Math.max(0,...Object.keys(localStorage).filter(k=>k.startsWith("argent.vault.")).map(k=>localStorage.getItem(k).length)),
    snapshot:Object.keys(localStorage).some(k=>k.startsWith("argent.rec.snapshot"))
  }));
  if (mode === "vault") {
    const summary = await page.evaluate(async () => {
      const inventory = await new Promise((resolve, reject) => {
        const open = indexedDB.open("argent-inventory");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction("accounts").objectStore("accounts").getAll();
          read.onerror = () => reject(read.error);
          read.onsuccess = () => { resolve(read.result[0]); db.close(); };
        };
      });
      const entries = Object.values(inventory.entries);
      return {
        count: entries.length, complete: entries.every(row => row.episodes === 12),
        watched: entries.reduce((sum, row) => sum + row.watched, 0),
        migrated: inventory.removed.legacy > 0,
        heapSampleBytes: window.peak, frames: window.inputs,
      };
    });
    console.log(JSON.stringify({summary, tasks:metrics.tasks}));
    assert.equal(summary.count, size);
    assert.ok(summary.complete && summary.migrated);
    assert.equal(summary.watched, 1);
    assert.equal(metrics.vaultChars, 0);
    const saves = () => requests.filter(r => r.method === "POST" && r.path.endsWith("argent-vault")).length;
    const pages = () => requests.filter(r => r.limit === 1500 && r.type === "Episode").length;
    assert.equal(saves(), 1);
    assert.equal(pages(), 40);
    await page.goto(origin+"/hub/health?platform=mobile");
    const button = page.getByRole("button", {name:"Check library", exact:true});
    await button.waitFor({ timeout: 8000 });
    await page.getByText(/5,?000 of 5,?000 titles available/).waitFor({ timeout: 6000 });
    await button.click();
    await page.waitForTimeout(6000);
    assert.equal(pages(), 80);
    assert.ok(await button.isEnabled());
    assert.equal(saves(), 1, "unchanged repeat scan should not publish");
    console.log(JSON.stringify({episodePages:pages(),saves:saves(),errors}));
  }
  if (mode.startsWith("pins")) {
    const scans = () => requests.filter(r => r.type === "Episode,Movie" && r.limit === 500).length;
    assert.equal(scans(), mode === "pins0" ? 0 : 24);
    if (mode === "pins2") {
      const link = page.locator('a[href*="english%20audio" i]').first();
      await link.click({timeout:4000});
      await page.waitForTimeout(1800);
      assert.ok(page.url().includes("/search"));
      assert.equal(scans(), 24, "warm search rescanned tracks");
    }
    console.log(JSON.stringify({mode,trackPages:scans(),errors}));
  }
  assert.deepEqual(errors, []);
  await context.close();
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:["--enable-precise-memory-info"]});
  const scenario = process.argv[2] ?? "all";
  try {
    assert.ok(["all","browse","pins","vault"].includes(scenario));
    if(["all","browse"].includes(scenario)) await sample(browser,1500,"browse",0);
    if(["all","pins"].includes(scenario))
      for(let n=0;n<3;n++) await sample(browser,1000,"pins"+n,5500);
    if(["all","vault"].includes(scenario)) await sample(browser,5000,"vault",0);
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
