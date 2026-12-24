'use strict';
// Capture jobs are local to this Chrome profile. Only one owned tab at a time.
const JOB_KEY='dg-slides-jobs-v1', JOB_ALARM='slides-jobs-watchdog';
const JOB_ACTIVE=new Set(['opening','running','paused','saving']);
const JOB_FINAL=new Set(['completed','failed','interrupted','cancelled']);
let jobSerial=Promise.resolve();
function jobQueue(fn){const p=jobSerial.then(fn);jobSerial=p.catch(()=>{});return p;}
function jobVideoId(raw){
 let u;try{u=new URL(String(raw).trim());}catch(_){throw Error('請輸入有效 YouTube 網址');}
 if(u.protocol!=='https:'||u.username||u.password||u.port)throw Error('僅支援 HTTPS YouTube 網址');
 let id;if(u.hostname==='youtu.be')id=u.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
 else if(['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname))id=u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.match(/^\/(?:live|shorts)\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
 if(!/^[A-Za-z0-9_-]{11}$/.test(id||''))throw Error('無法識別 YouTube 影片 ID');return id;
}
async function jobRead(){const raw=(await chrome.storage.local.get(JOB_KEY))[JOB_KEY];return Array.isArray(raw)?raw:[];}
async function jobWrite(rows){await chrome.storage.local.set({[JOB_KEY]:rows});}
function jobChange(j,state,extra={}){Object.assign(j,extra,{state,updatedAt:Date.now()});}
async function jobNext(rows){
 if(rows.some(j=>JOB_ACTIVE.has(j.state)))return;
 const j=rows.find(j=>j.state==='queued');if(!j)return;
 jobChange(j,'opening',{error:'',tabId:null});await jobWrite(rows);
 try{
  // Allocate the tab before navigation so the content script can reliably claim it.
  const tab=await chrome.tabs.create({url:'about:blank',active:false});
  j.tabId=tab.id;await jobWrite(rows);
  await chrome.tabs.update(tab.id,{url:j.url});
 }catch(e){jobChange(j,'failed',{error:String(e.message||e).slice(0,240)});await jobWrite(rows);}
}
async function jobSubmit(m){return jobQueue(async()=>{
 const rows=await jobRead();
 const bridgeId=typeof m.bridgeId==='string'&&/^[0-9a-f-]{36}$/.test(m.bridgeId)?m.bridgeId:null;
 if(bridgeId){const existing=rows.find(j=>j.bridgeId===bridgeId);if(existing)return existing;}
 const videoId=jobVideoId(m.url),mode=m.mode==='subtitle'?'subtitle':'slides';
 const interval=Number(m.interval);if(![1,2,3,5,10].includes(interval))throw Error('掃描間隔無效');
 const format=m.format==='webp'?'webp':'png';
 if(rows.some(j=>j.videoId===videoId&&j.mode===mode&&(j.state==='queued'||JOB_ACTIVE.has(j.state))))throw Error('已有相同影片及模式的未完成任務');
 if(rows.filter(j=>j.state==='queued'||JOB_ACTIVE.has(j.state)).length>=30)throw Error('待處理任務最多 30 個');
 const j={id:crypto.randomUUID(),videoId,url:'https://www.youtube.com/watch?v='+videoId,mode,interval,format,state:'queued',progress:0,count:0,createdAt:Date.now(),updatedAt:Date.now(),tabId:null};
 if(bridgeId)j.bridgeId=bridgeId;
 rows.push(j);while(rows.length>100){const i=rows.findIndex(x=>JOB_FINAL.has(x.state));if(i<0)break;rows.splice(i,1);}
 await jobWrite(rows);await jobNext(rows);return j;
});}
async function jobClaim(sender){return jobQueue(async()=>{
 const rows=await jobRead(),j=rows.find(x=>x.tabId===sender.tab?.id&&JOB_ACTIVE.has(x.state));if(!j)return null;
 let vid;try{vid=jobVideoId(sender.url);}catch(_){return null;}if(vid!==j.videoId)return null;
 // Reloading a running tab cannot resume its in-memory scan safely.
 if(j.state!=='opening'){jobChange(j,'interrupted',{error:'工作分頁重新載入；既有圖片保留，請重新提交'});await jobWrite(rows);await jobNext(rows);return null;}
 return j;
});}
async function jobReport(m,sender){return jobQueue(async()=>{
 const rows=await jobRead(),j=rows.find(x=>x.id===m.jobId&&x.tabId===sender.tab?.id);if(!j||!JOB_ACTIVE.has(j.state))return false;
 let vid;try{vid=jobVideoId(sender.url);}catch(_){}
 if(vid!==j.videoId&&!['cancelled','failed','interrupted'].includes(m.state))return false;
 const states=['running','paused','saving','completed','failed','interrupted','cancelled'];if(!states.includes(m.state))throw Error('無效任務狀態');
 // A late progress message must not undo the saving state.
 if(j.state==='saving'&&['running','paused'].includes(m.state))return false;
 const pct=Number(m.progress), count=Number(m.count);
 jobChange(j,m.state,{progress:Number.isFinite(pct)?Math.max(j.progress,Math.min(100,Math.max(0,pct))):j.progress,count:Number.isSafeInteger(count)&&count>=0?count:j.count,error:String(m.error||'').slice(0,240),title:String(m.title||j.title||'').slice(0,350)});
 await jobWrite(rows);if(JOB_FINAL.has(j.state))await jobNext(rows);return true;
});}
async function jobCancelQueued(id){return jobQueue(async()=>{const rows=await jobRead(),j=rows.find(x=>x.id===id);if(!j||j.state!=='queued')throw Error('只有尚未開始的任務可從此處取消；掃描中請至工作分頁結束掃描');jobChange(j,'cancelled');await jobWrite(rows);await jobNext(rows);return true;});}
async function jobInterrupted(tabId,why){return jobQueue(async()=>{const rows=await jobRead(),j=rows.find(x=>x.tabId===tabId&&JOB_ACTIVE.has(x.state));if(j){jobChange(j,'interrupted',{error:why});await jobWrite(rows);await jobNext(rows);}});}
async function jobWatch(){return jobQueue(async()=>{const rows=await jobRead();for(const j of rows.filter(x=>JOB_ACTIVE.has(x.state))){let tab;try{if(j.tabId!=null)tab=await chrome.tabs.get(j.tabId);}catch(_){}if(!tab||tab.discarded){jobChange(j,'interrupted',{error:'工作分頁已關閉或遭 Chrome 丟棄'});}else if(j.state==='opening'&&Date.now()-j.updatedAt>300000){jobChange(j,'failed',{error:'影片載入超過 5 分鐘，請檢查登入、廣告或網路'});}}await jobWrite(rows);await jobNext(rows);});}
function jobArm(){void chrome.alarms.create(JOB_ALARM,{periodInMinutes:1}).catch(()=>{});}
function jobStartup(){return jobQueue(async()=>{const rows=await jobRead();for(const j of rows){if(JOB_ACTIVE.has(j.state))jobChange(j,'interrupted',{error:'Chrome 或擴充套件已重新啟動；請重新提交',tabId:null});else if(JOB_FINAL.has(j.state))j.tabId=null;}await jobWrite(rows);await jobNext(rows);});}
chrome.alarms.onAlarm.addListener(a=>{if(a.name===JOB_ALARM)void jobWatch().catch(()=>{});});
chrome.tabs.onRemoved.addListener(id=>void jobInterrupted(id,'工作分頁已關閉').catch(()=>{}));
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.discarded)void jobInterrupted(id,'Chrome 已丟棄工作分頁').catch(()=>{});});
chrome.runtime.onStartup.addListener(()=>{jobArm();void jobStartup().catch(()=>{});});
chrome.runtime.onInstalled.addListener(()=>{jobArm();void jobStartup().catch(()=>{});});
