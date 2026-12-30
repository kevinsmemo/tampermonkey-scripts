'use strict';
// Only the personal extension has Drive write access. Never accept a folder from page messages.
const DAILY_ROOT='1gor1gu6E2KI6e1lpWKO7XlQz-lRa7RN9';
const DAILY_CHANNEL='UC0lbAQVpenvfA2QqzsRtL_g';
const DAILY_REQUEST='yutinghao-public-request.txt', DAILY_RESULT='yutinghao-public-result.txt';
const DAILY_ALARM='yutinghao-public-slides';
const limitedEpisode=/會員|会员|限定|聽友會|听友会|members?[- ’']*only|私人|不公開|未公開/i;

function dailyTarget(request,index){
 const age=Date.now()/1000-request.issued;
 if(!Number.isSafeInteger(request.issued)||age<0||age>=900||request.channel!==DAILY_CHANNEL||
    !ID.test(request.videoId)||!/^[\w-]{12,100}$/.test(request.folderId)||request.folderId===DAILY_ROOT||
    !Number.isInteger(request.count)||request.count<1||request.count>120)throw Error('單集公開請求已過期或不完整');
 const matches=index.videos.filter(v=>v.videoId===request.videoId||v.folderId===request.folderId);
 const v=matches[0];
 if(matches.length!==1||v.videoId!==request.videoId||v.folderId!==request.folderId||
    v.count!==request.count||limitedEpisode.test(v.title))throw Error('公開單集索引不符');
 return v;
}

async function dailyMeta(t,id){
 return json(t,'/files/'+encodeURIComponent(id)+'?fields=id,name,ownedByMe,shared,trashed,parents,mimeType,appProperties,modifiedTime,permissions(type,role,allowFileDiscovery)');
}

async function dailyRead(t,c,name){
 const f=await namedIndexFile(t,c,name);
 if(!f)return null;
 const m=await dailyMeta(t,f.id);
 if(!m.ownedByMe||m.shared||m.trashed||m.parents?.length!==1||m.parents[0]!==c.root||
    Number(f.size)>512000)throw Error('投影片交接檔必須為私人自有檔案');
 return json(t,'/files/'+encodeURIComponent(f.id)+'?alt=media');
}

function dailyImages(items,v){
 const files=Object.create(null);
 if(items.length!==v.count)throw Error('單集檔案數量不符');
 for(const item of items){
  const info=slideFileInfo(item.name);
  if(!info||info.legacy||!item.ownedByMe||item.parents?.length!==1||item.parents[0]!==v.folderId||
     item.mimeType!==mimeForName(item.name)||!SLIDE_ID.test(item.appProperties?.slideId||"")||
     String(info.timestampMs)!==item.appProperties.timestampMs||item.name in files||
     !/^[\w-]{12,100}$/.test(item.id)||!(Number(item.size)>0&&Number(item.size)<=LIMIT))throw Error('含非截圖、來源不明或重複檔案');
  files[item.name]=item.id;
 }
 return files;
}

async function dailySnapshot(t,c,req,cachedIndex=null){
 const v=dailyTarget(req,cachedIndex||await loadRootIndex(t,c));
 const dir=await dailyMeta(t,v.folderId);
 if(dir.id!==v.folderId||dir.parents?.length!==1||dir.parents[0]!==c.root||!dir.ownedByMe||
    dir.trashed||dir.mimeType!==FOLDER||dir.appProperties?.[VIDEO_KEY]!==v.videoId||
    limitedEpisode.test(dir.name))throw Error('單集目錄來源不符');
 const params=new URLSearchParams({q:qstr(dir.id)+' in parents and trashed = false',pageSize:'1000',
  fields:'nextPageToken,incompleteSearch,files(id,name,ownedByMe,parents,mimeType,size,appProperties)'});
 const page=await json(t,'/files?'+params);
 if(page.nextPageToken||page.incompleteSearch||!Array.isArray(page.files))throw Error('Drive 清單不完整');
 return {dir,files:dailyImages(page.files,v)};
}

async function dailyAccess(t,c,req,expectedRequest=req,cachedIndex=null){
 const {dir,files}=await dailySnapshot(t,c,req,cachedIndex);
 const readers=dir.permissions?.filter(p=>p.type==='anyone');
 if(!readers||dir.permissions.some(p=>p.role!=='owner'&&p.type!=='anyone')||readers.some(p=>p.role!=='reader'||p.allowFileDiscovery!==false))throw Error('單集權限異常');
 if(!readers.length){
  if((await records('videoId',req.videoId)).some(r=>r.state!=='cloud'))throw Error('截圖仍在同步');
  if(!cachedIndex){
   const current=await dailyRead(t,c,DAILY_REQUEST);
   if(!current||JSON.stringify(current)!==JSON.stringify(expectedRequest))throw Error('單集請求已變動');
   dailyTarget(req,await loadRootIndex(t,c));
  }
  await json(t,'/files/'+dir.id+'/permissions?fields=id,type,role,allowFileDiscovery',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({type:'anyone',role:'reader',allowFileDiscovery:false})});
 }
 // Read back even when another device already handled this episode.
 const after=await dailySnapshot(t,c,req,cachedIndex);
 if(!after.dir.permissions?.some(p=>p.type==='anyone'&&p.role==='reader'&&p.allowFileDiscovery===false)||
    Object.keys(files).some(name=>files[name]!==after.files[name]))throw Error('公開後檢視權或清單驗證失敗');
 return {...req,files};
}

async function dailyPoll(){
 const c=await config();
 if(c?.root!==DAILY_ROOT)return;
 if(c.scope!==ALL_SCOPE)throw Error('無法列出非擴充套件建立的檔案，停止公開');
 const t=await auth(c);
 const root=await dailyMeta(t,c.root);
 if(root.id!==DAILY_ROOT||!root.ownedByMe||root.shared||root.trashed||root.mimeType!==FOLDER)throw Error('投影片根目錄必須為私人自有資料夾');
 const req=await dailyRead(t,c,DAILY_REQUEST);
 if(!req||Date.now()/1000-req.issued>=900)return;
 const reply=await dailyRead(t,c,DAILY_RESULT);
 // Batch mode lets one-off backfills process multiple public episodes in a single 5-min alarm tick.
 if(Array.isArray(req.batch)){
  if(req.channel!==DAILY_CHANNEL||!req.batch.length||req.batch.length>60)throw Error('批次請求不合法');
  if(reply?.issued===req.issued&&reply.channel===DAILY_CHANNEL&&Array.isArray(reply.batch))return;
  if(typeof syncCloudIndex==='function'&&chrome?.storage?.local?.get){
   const dirty=await chrome.storage.local.get(['indexDirtyIds']);
   if(Array.isArray(dirty?.indexDirtyIds)&&req.batch.some(item=>dirty.indexDirtyIds.includes(item.videoId)))await syncCloudIndex(true);
  }
  // Load index once and run 4 episodes concurrently so 26+ episodes finish in ~20s (well under MV3 SW timeout).
  const cachedIndex=await loadRootIndex(t,c);
  const results=[];
  for(let i=0;i<req.batch.length;i+=4){
   const chunk=req.batch.slice(i,i+4);
   const settled=await Promise.all(chunk.map(async item=>{
    try{
     return {ok:true,...await dailyAccess(t,c,{...item,issued:req.issued,channel:req.channel},req,cachedIndex)};
    }catch(e){
     return {ok:false,videoId:item?.videoId||'',folderId:item?.folderId||'',error:String(e?.message||e)};
    }
   }));
   results.push(...settled);
  }
  await uploadTextFile(t,c,DAILY_RESULT,'text/plain',JSON.stringify({issued:req.issued,channel:req.channel,batch:results}));
  return;
 }
 if(reply?.issued===req.issued&&reply.videoId===req.videoId&&reply.folderId===req.folderId&&reply.count===req.count)return;
 // Flush a dirty index immediately only when a live request targets this video, avoiding extra polling.
 if(typeof syncCloudIndex==='function'&&chrome?.storage?.local?.get){
  const dirty=await chrome.storage.local.get(['indexDirtyIds']);
  if(Array.isArray(dirty?.indexDirtyIds)&&dirty.indexDirtyIds.includes(req.videoId))await syncCloudIndex(true);
 }
 const result=await dailyAccess(t,c,req);
 await uploadTextFile(t,c,DAILY_RESULT,'text/plain',JSON.stringify(result));
}

function armDailySlides(){
 return chrome.alarms.create(DAILY_ALARM,{delayInMinutes:1,periodInMinutes:5});
}
chrome.runtime.onStartup.addListener(armDailySlides);
chrome.runtime.onInstalled.addListener(armDailySlides);
chrome.alarms.onAlarm.addListener(a=>{
 if(a.name===DAILY_ALARM)void queue(dailyPoll).catch(e=>console.error('游庭皓公開投影片失敗',e));
});

