'use strict';
importScripts('jobs.js','bridge.js');
// Tokens stay in the extension service worker. No external messaging.
const API='https://www.googleapis.com/drive/v3',UPLOAD='https://www.googleapis.com/upload/drive/v3/files';
const FOLDER='application/vnd.google-apps.folder',LIMIT=24*1024*1024,FILE_SCOPE='https://www.googleapis.com/auth/drive.file',ALL_SCOPE='https://www.googleapis.com/auth/drive';
const ID=/^[A-Za-z0-9_-]{11}$/;
const LEGACY_NAME=/^slide_(\d{13})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_(direct|tab)_(quick|normal)\.png$/;
const SIMPLE_NAME=/^(\d{2,})-(\d{2})-(\d{2})-(\d{3})(?:_(\d{2,}))?\.(png|webp)$/;
const SLIDE_MIMES=new Set(['image/png','image/webp']);
const NAME={test:name=>validSlideName(name)};
function mimeForName(name){return String(name||'').toLowerCase().endsWith('.webp')?'image/webp':'image/png';}
function extForName(name){return String(name||'').toLowerCase().endsWith('.webp')?'webp':'png';}
const SIDECAR_NAME='slides.json',SIDECAR_MAX=1024*1024,NOTES_NAME='notes.json',NOTES_MAX=256*1024,NOTES_PREFIX='dg-slides-notes-v1:';
const SLIDE_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function slideFileInfo(name){
 const legacy=LEGACY_NAME.exec(String(name));
 if(legacy)return {timestampMs:Number(legacy[1]),slideId:legacy[2],source:legacy[3],mode:legacy[4],legacy:true,ext:'png'};
 const m=SIMPLE_NAME.exec(String(name));if(!m)return null;
 const hh=Number(m[1]),mm=Number(m[2]),ss=Number(m[3]),ms=Number(m[4]);
 if(hh>99999||mm>59||ss>59||ms>999||m[5]&&Number(m[5])<2)return null;
 const timestampMs=((hh*60+mm)*60+ss)*1000+ms;
 return Number.isSafeInteger(timestampMs)?{timestampMs,sequence:Number(m[5]||1),legacy:false,ext:m[6]}:null;
}
function validSlideName(name){return !!slideFileInfo(name);}
function slideTimeName(ms,sequence=1,ext='png'){
 if(!Number.isSafeInteger(ms)||ms<0||ms>99999*3600000+3599999)throw Error('Invalid slide timestamp');
 const pad=(n,size)=>String(n).padStart(size,'0');
 const h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60;
 const safeExt=ext==='webp'?'webp':'png';
 return pad(h,2)+'-'+pad(m,2)+'-'+pad(s,2)+'-'+pad(ms%1000,3)+(sequence>1?'_'+pad(sequence,2):'')+'.'+safeExt;
}

const key=(vid,name)=>vid+'/'+name;
const HISTORY_PREFIX='dg-slides-history-v2:',HISTORY_LIST_KEY='dg-slides-history-ids-v2';
const VIDEO_DIR_TTL=5*60*1000;
const videoDirCache=new Map();
const VIDEO_KEY='youtubeVideoId',INDEX_NAME='index.json',INDEX_MD='INDEX.md',INDEX_MAX=3*1024*1024,INDEX_INTERVAL=15*60*1000,INDEX_IDLE=5*60*1000,INDEX_MAX_WAIT=30*60*1000,INDEX_RETRY=5*60*1000;
let dbPromise,serial=Promise.resolve(),writeSerial=Promise.resolve();
function queueWrite(fn){const p=writeSerial.then(fn);writeSerial=p.catch(()=>{});return p;}
function queue(fn){const p=serial.then(fn);serial=p.catch(()=>{});return p;}
function openDB(){return dbPromise??=new Promise((resolve,reject)=>{const r=indexedDB.open('slides-originals-v1',1);r.onupgradeneeded=()=>{const db=r.result,meta=db.createObjectStore('meta',{keyPath:'key'});meta.createIndex('videoId','videoId');meta.createIndex('state','state');db.createObjectStore('bytes');};r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result);});}
async function tx(stores,mode,fn){const db=await openDB();return new Promise((resolve,reject)=>{try{const t=db.transaction(stores,mode);let result;t.oncomplete=()=>resolve(result);t.onabort=t.onerror=()=>reject(t.error||Error('local storage error'));fn(t,v=>{result=v;});}catch(e){reject(e);}});}
function read(store,k){return tx([store],'readonly',(t,done)=>{const r=t.objectStore(store).get(k);r.onsuccess=()=>done(r.result);});}
function records(index,k){return tx(['meta'],'readonly',(t,done)=>{const os=t.objectStore('meta'),r=index?os.index(index).getAll(k):os.getAll();r.onsuccess=()=>done(r.result);});}
function saveRecord(r,blob){return tx(['meta','bytes'],'readwrite',(t,done)=>{t.objectStore('meta').put(r);if(blob)t.objectStore('bytes').put(blob,r.key);done(r);});}
async function config(){return (await chrome.storage.local.get('config')).config||null;}
let syncRunning=false,immediateSyncQueued=false,automaticRetryAfter=0;
function pendingCount(){return tx(['meta'],'readonly',(t,done)=>{const r=t.objectStore('meta').index('state').count('pending');r.onsuccess=()=>done(r.result);});}
// Isolated extension storage replaces the previous youtube.com localStorage index.
function normalizeHistoryRow(v){
 if(!ID.test(v?.videoId||'')||!Number.isSafeInteger(v.count)||v.count<0||v.count>1000000)throw Error('Invalid history row');
 const folderId=typeof v.folderId==='string'&&/^[A-Za-z0-9_-]{10,150}$/.test(v.folderId)?v.folderId:'';
 return {videoId:v.videoId,count:v.count,title:typeof v.title==='string'?v.title.slice(0,350):'',updatedAt:Number.isFinite(v.updatedAt)&&v.updatedAt>0?Math.min(v.updatedAt,Date.now()+60000):0,...(folderId?{folderId}:{})};
}
function historyStorageKey(id){return HISTORY_PREFIX+id;}
async function historySnapshot(){
 // Read only the history keyset; do not deserialize unrelated cloud index/health data.
 const manifest=await chrome.storage.local.get(HISTORY_LIST_KEY);
 const ids=Array.isArray(manifest[HISTORY_LIST_KEY])?manifest[HISTORY_LIST_KEY].filter(v=>ID.test(v)):null;
 const all=ids?await chrome.storage.local.get(ids.map(historyStorageKey)):await chrome.storage.local.get(null);
 const rows=[];
 for(const [key,value] of Object.entries(all)){
  if(!key.startsWith(HISTORY_PREFIX))continue;
  try{const id=key.slice(HISTORY_PREFIX.length),r=normalizeHistoryRow({...value,videoId:id});rows.push(r);}catch(_){}
 }
 return rows;
}
async function historyUpsert(rows){
 if(!Array.isArray(rows)||rows.length>500)throw Error('Too many history rows');
 const requested=rows.map(normalizeHistoryRow),keys=requested.map(r=>historyStorageKey(r.videoId));
 const previous=await chrome.storage.local.get([...keys,HISTORY_LIST_KEY]),updates={},merged=[];
 const storedIds=Array.isArray(previous[HISTORY_LIST_KEY])?previous[HISTORY_LIST_KEY].filter(v=>ID.test(v)):[];
 const allIds=new Set(storedIds);
 for(const r of requested){
  const key=historyStorageKey(r.videoId),prior=previous[key];
  allIds.add(r.videoId);
  const same=prior&&Number.isSafeInteger(prior.count)&&prior.count>=0?prior:null;
  const title=r.title||(same?.title||'');
  const folderId=r.folderId||(same?.folderId||'');
  const result={count:Math.max(r.count,same?.count||0),title,updatedAt:Math.max(r.updatedAt,same?.updatedAt||0),...(folderId?{folderId}:{})};
  if(!same||JSON.stringify(result)!==JSON.stringify(same))updates[key]=result;
  merged.push({videoId:r.videoId,...result});
  previous[key]=result;
 }
 if(!Array.isArray(previous[HISTORY_LIST_KEY])||allIds.size!==storedIds.length)updates[HISTORY_LIST_KEY]=[...allIds];
 if(Object.keys(updates).length)await chrome.storage.local.set(updates);
 return merged;
}
async function updateHealth(patch){const old=(await chrome.storage.local.get('syncHealth')).syncHealth||{};await chrome.storage.local.set({syncHealth:{...old,...patch}});}
async function state(){
 const c=await config(),pending=await pendingCount(),data=await chrome.storage.local.get(['lastSync','syncHealth']),health=data.syncHealth||{};
 return {connected:!!c,pending,mode:c?.mode||'',lastSync:data.lastSync||'',syncing:syncRunning,indexError:health.indexError||'',lastCheckedAt:health.lastCheckedAt||0,lastUploadedAt:health.lastUploadedAt||0,lastUploadCount:health.lastUploadCount||0,checkError:health.checkError||'',syncError:health.syncError||'',syncErrorKind:health.syncErrorKind||'',clientConfigured:!!chrome.runtime.getManifest().oauth2?.client_id};
}
async function details(){const c=await config();return {...await state(),root:c?.root||'',rootName:c?.rootName||''};}
async function verifyConnection(){
 const c=await config();if(!c)throw Error('尚未登入 Google Drive');
 try{const t=await auth(c);await checkRoot(t,c);await updateHealth({lastCheckedAt:Date.now(),checkError:''});}
 catch(e){await updateHealth({checkError:String(e?.message||e).slice(0,240)});throw e;}
 return state();
}
function qstr(s){return "'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";}
async function token(scope,interactive=false){if(!chrome.runtime.getManifest().oauth2?.client_id)throw Error('擴充套件缺少 OAuth Client ID 設定');const r=await chrome.identity.getAuthToken({interactive,scopes:[scope]});const value=typeof r==='string'?r:r?.token;if(!value)throw Error('尚未授權 Google 帳號');if(r?.grantedScopes&&!r.grantedScopes.includes(scope))throw Error('未取得需要的 Drive 權限');return value;}
const authVerifyCache=new Map(),rootVerifyCache=new Map(),videoDirsListCache=new Map();
function clearRuntimeCaches(){authVerifyCache.clear();rootVerifyCache.clear();videoDirsListCache.clear();videoDirCache.clear();}
async function fetchApi(t,url,opts={}){
 const res=await fetch(url,{...opts,headers:{...opts.headers,Authorization:'Bearer '+t},signal:AbortSignal.timeout(30000)});
 if(!res.ok){if(res.status===401){authVerifyCache.delete(t);await chrome.identity.removeCachedAuthToken({token:t}).catch(()=>{});}throw Object.assign(Error('Google Drive HTTP '+res.status),{status:res.status});}
 return res;
}
// Account, quota, server or network trouble affects every video, so stop the whole batch.
// Anything else belongs to one video or image and must not block the rest of the queue.
function isGlobalError(e){return [401,403,429].includes(e?.status)||e?.status>=500||['TypeError','TimeoutError','AbortError','NetworkError'].includes(e?.name);}
async function json(t,path,opts={}){return (await fetchApi(t,API+path,opts)).json();}
async function owner(t){const info=await json(t,'/about?fields=user(permissionId)');if(!info.user?.permissionId)throw Error('無法驗證 Drive 帳號');return info.user.permissionId;}
async function auth(c,useCache=false){
 if(!c)throw Error('尚未連接 Google Drive');
 const t=await token(c.scope);
 if(useCache){
  const hit=authVerifyCache.get(t);
  if(hit&&hit.owner===c.owner&&hit.expires>Date.now())return t;
 }
 const who=await owner(t);
 if(who!==c.owner)throw Error('登入帳號不是原本連接的帳號；停止同步');
 authVerifyCache.set(t,{owner:who,expires:Date.now()+VIDEO_DIR_TTL});
 return t;
}
async function list(t,q){let out=[],page;do{const p=new URLSearchParams({q:"trashed = false and ("+q+")",fields:'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,trashed,appProperties)',pageSize:'1000',spaces:'drive'});if(page)p.set('pageToken',page);const r=await json(t,'/files?'+p);out.push(...(r.files||[]));page=r.nextPageToken;}while(page);return out;}
async function children(t,parent,extra){return list(t,qstr(parent)+' in parents'+(extra?' and '+extra:''));}
async function folder(t,parent,name,create=false){const matches=await children(t,parent,"mimeType = "+qstr(FOLDER)+" and name = "+qstr(name));if(matches.length>1)throw Error('重複資料夾 '+name+'；請至 Drive 整理');if(matches[0])return matches[0].id;if(!create)return null;const f=await json(t,'/files?fields=id,name',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,mimeType:FOLDER,parents:[parent]})});return f.id;}
async function checkRoot(t,c,useCache=false){
 const ck=c.owner+':'+c.root;
 if(useCache){
  const hit=rootVerifyCache.get(ck);
  if(hit&&hit>Date.now())return {id:c.root,name:c.rootName};
 }
 const f=await json(t,'/files/'+encodeURIComponent(c.root)+'?fields=id,name,mimeType,trashed');
 if(f.id!==c.root||f.trashed||f.mimeType!==FOLDER||typeof f.name!=='string'||!f.name)throw Error('指定資料夾已無法存取或不是資料夾，停止同步');
 // Drive folder IDs, not user-editable names, identify the connection.
 if(f.name!==c.rootName){
  const installed=await config();
  if(installed?.root===c.root&&installed.owner===c.owner)
   await chrome.storage.local.set({config:{...installed,rootName:f.name}});
 }
 rootVerifyCache.set(ck,Date.now()+VIDEO_DIR_TTL);
 return f;
}
// Human-readable folders use private Drive metadata as their stable identity.
function cleanVideoTitle(title,vid){
 // Preserve meaningful punctuation, while making file names safe for Windows/macOS sync.
 let name=String(title||'').normalize('NFC').replace(/\s*-\s*YouTube\s*$/i,'');
 name=name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ');
 name=name.replace(/^(\d{4})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[(（]([一二三四五六日天])[)）]/,(_,y,m,d,week)=>
  `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}（${week}） `);
 name=name.replace(/[\\/]/g,'／').replace(/:/g,'：').replace(/\?/g,'？').replace(/\*/g,'＊')
  .replace(/"/g,'＂').replace(/</g,'〈').replace(/>/g,'〉').replace(/\|/g,'｜')
  .replace(/〖/g,'【').replace(/〗/g,'】').replace(/\s+/g,' ').trim().replace(/^[.\s]+|[.\s]+$/g,'');
 if(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(name))name='_'+name;
 name=Array.from(name).slice(0,108).join('').replace(/[.\s]+$/g,'');
 return name||vid;
}
function folderIdFor(r){const v=r?.appProperties?.[VIDEO_KEY];return ID.test(v||'')?v:ID.test(r?.name||'')?r.name:null;}
async function ensureFolderTag(t,dir,vid){
 if(dir.appProperties?.[VIDEO_KEY]===vid)return dir;
 if(dir.appProperties?.[VIDEO_KEY])throw Error('資料夾影片 ID 與索引衝突：'+dir.id);
 const patched=await json(t,'/files/'+encodeURIComponent(dir.id)+'?fields=id,name,mimeType,parents,trashed,appProperties',{
  method:'PATCH',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({appProperties:{...(dir.appProperties||{}),[VIDEO_KEY]:vid}})
 });
 if(patched.id!==dir.id||patched.appProperties?.[VIDEO_KEY]!==vid)throw Error('無法寫入隱藏影片 ID：'+dir.id);
 return patched;
}
async function allVideoFolders(t,c,vid){
 const roots=[c.root],legacy=await folder(t,c.root,'slides-v1');if(legacy)roots.push(legacy);
 const found=[],seen=new Set();
 for(const root of roots){
  const named=await children(t,root,'mimeType = '+qstr(FOLDER)+' and name = '+qstr(vid));
  const tagged=await children(t,root,'mimeType = '+qstr(FOLDER)+' and appProperties has { key = '+qstr(VIDEO_KEY)+' and value = '+qstr(vid)+' }');
  if(tagged.length>1)throw Error('同一影片有多個標記資料夾，請先整理 Google Drive');
  for(const f of [...tagged,...named]){
   if(f.appProperties?.[VIDEO_KEY]&&f.appProperties[VIDEO_KEY]!==vid)throw Error('影片 ID 中繼資料衝突');
   if(!seen.has(f.id)){seen.add(f.id);found.push(f);}
  }
 }
 // Existing ID-only folders might have been renamed from Drive's UI. Recover them
 // by stable Drive file ID before any code path is allowed to create a new folder.
 if(!found.length){
  const index=await loadRootIndex(t,c).catch(()=>null);
  const row=index?.videos.find(v=>v.videoId===vid&&v.folderId);
  if(row){
   // Why: index.json keeps the row after a folder is deleted in Drive. Trashed, or purged
   // later (404), means "no folder", so uploads can recreate it instead of blocking the
   // queue forever. Moved or mismatched folders still exist and must keep failing below.
   const meta=await json(t,'/files/'+encodeURIComponent(row.folderId)+'?fields=id,name,mimeType,parents,trashed,appProperties')
    .catch(e=>{if(e?.status===404)return null;throw e;});
   if(!meta||meta.trashed)return found;
   if(meta.id!==row.folderId||meta.mimeType!==FOLDER||
      !meta.parents?.some(p=>roots.includes(p))||
      (meta.appProperties?.[VIDEO_KEY]&&meta.appProperties[VIDEO_KEY]!==vid))
    throw Error('雲端索引的影片資料夾已移動或辨識衝突：'+vid);
   found.push(await ensureFolderTag(t,meta,vid));
  }
 }
 return found;
}
async function videoDirs(t,c,vid,useCache=false){
 const ck=c.root+':'+vid;
 if(useCache){
  const hit=videoDirsListCache.get(ck);
  if(hit&&hit.expires>Date.now())return hit.ids;
 }
 const ids=(await allVideoFolders(t,c,vid)).map(f=>f.id);
 if(ids.length)videoDirsListCache.set(ck,{ids,expires:Date.now()+VIDEO_DIR_TTL});
 return ids;
}
async function chooseDisplayName(t,parent,title,vid,excluding=null){
 const base=cleanVideoTitle(title,vid);
 for(let i=1;i<=99;i++){
  const suffix=i===1?'':' ('+i+')';
  const name=Array.from(base).slice(0,108-suffix.length).join('')+suffix;
  const found=await children(t,parent,'mimeType = '+qstr(FOLDER)+' and name = '+qstr(name));
  if(found.every(f=>f.id===excluding))return name;
 }
 throw Error('影片標題重複過多，已停止建立資料夾');
}
async function ensureVideoDir(t,c,vid,title){
 const cached=videoDirCache.get(vid);
 if(cached?.root===c.root&&cached.expires>Date.now())return cached.id;
 const found=await allVideoFolders(t,c,vid);
 if(found.length){
  videoDirCache.set(vid,{id:found[0].id,root:c.root,expires:Date.now()+VIDEO_DIR_TTL});
  return found[0].id;
 }
 const name=await chooseDisplayName(t,c.root,title,vid);
 const file=await json(t,'/files?fields=id,name,appProperties',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,mimeType:FOLDER,parents:[c.root],appProperties:{[VIDEO_KEY]:vid}})});
 if(!file.id||file.name!==name||file.appProperties?.[VIDEO_KEY]!==vid)throw Error('建立資料夾後無法驗證影片 ID，請重新同步');
 videoDirCache.set(vid,{id:file.id,root:c.root,expires:Date.now()+VIDEO_DIR_TTL});
 return file.id;
}
async function legacyCandidates(t,c){
 const roots=[c.root],legacy=await folder(t,c.root,'slides-v1');if(legacy)roots.push(legacy);
 const result=[];
 for(const root of roots)for(const f of await children(t,root,'mimeType = '+qstr(FOLDER))){
  if(!ID.test(f.name)||f.appProperties?.[VIDEO_KEY])continue;
  const rows=await records('videoId',f.name);
  const raw=rows.find(r=>typeof r.title==='string'&&r.title.trim())?.title||'';
  const title=raw?cleanVideoTitle(raw,f.name):'';
  result.push({folderId:f.id,videoId:f.name,title,parent:root,ready:!!title&&title!==f.name});
 }
 return result;
}
async function previewNames(){
 const c=await config();if(!c)throw Error('尚未連接 Google Drive');
 const t=await auth(c);await checkRoot(t,c);
 const rows=await legacyCandidates(t,c);
 return {ready:rows.filter(r=>r.ready).length,missingTitle:rows.filter(r=>!r.ready).length,folders:rows.map(({videoId,title,ready})=>({videoId,title,ready})),pending:await pendingCount()};
}
async function migrateNames(m){
 const c=await config();if(!c)throw Error('尚未連接 Google Drive');
 if(await pendingCount())throw Error('仍有待上傳的圖片，請先完成同步');
 const t=await auth(c);await checkRoot(t,c);
 const rows=await legacyCandidates(t,c);let renamed=0,skipped=0;
 const titles=m?.titles&&typeof m.titles==='object'&&!Array.isArray(m.titles)?m.titles:{};
 for(const r of rows){
  if(Object.prototype.hasOwnProperty.call(titles,r.videoId)&&typeof titles[r.videoId]==='string'&&titles[r.videoId].trim()){
   r.title=cleanVideoTitle(titles[r.videoId].slice(0,350),r.videoId);
   r.ready=r.title!==r.videoId;
  }
  if(!r.ready){skipped++;continue;}
  const old=await json(t,'/files/'+encodeURIComponent(r.folderId)+'?fields=id,name,mimeType,parents,trashed,appProperties');
  if(old.trashed||old.mimeType!==FOLDER||old.name!==r.videoId||!old.parents?.includes(r.parent)||old.appProperties?.[VIDEO_KEY])throw Error('資料夾在整理期間發生變化，已停止；已整理 '+renamed+' 個');
  const siblings=await allVideoFolders(t,c,r.videoId);
  if(siblings.some(f=>f.id!==r.folderId&&f.appProperties?.[VIDEO_KEY]))throw Error('同一影片已存在標記資料夾，已停止；已整理 '+renamed+' 個');
  const newName=await chooseDisplayName(t,r.parent,r.title,r.videoId,r.folderId);
  const changed=await json(t,'/files/'+encodeURIComponent(r.folderId)+'?fields=id,name,appProperties',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:newName,appProperties:{[VIDEO_KEY]:r.videoId}})});
  if(changed.id!==r.folderId||changed.name!==newName||changed.appProperties?.[VIDEO_KEY]!==r.videoId)throw Error('更新後無法驗證隱藏 ID，已整理 '+renamed+' 個');
  renamed++;
 }
 return {renamed,skipped};
}
function slideMetaFromDrive(vid,r,sidecar){
 const parsed=slideFileInfo(r.name),props=r.appProperties||{},archived=sidecar?.get(r.id);
 if(!parsed)return null;
 const timestampMs=Number(props.timestampMs??archived?.timestampMs??parsed.timestampMs);
 if(!Number.isSafeInteger(timestampMs)||timestampMs<0||timestampMs>359999999999)return null;
 const slideId=props.slideId||archived?.slideId||parsed.slideId||'';
 const source=props.source||archived?.source||parsed.source||'';
 const mode=props.mode||archived?.mode||parsed.mode||'';
 const capturedAt=props.capturedAt||archived?.capturedAt||'';
 return {timestampMs,slideId:SLIDE_ID.test(slideId)?slideId:'',source:['direct','tab'].includes(source)?source:'',mode:['quick','normal'].includes(mode)?mode:'',capturedAt:typeof capturedAt==='string'?capturedAt.slice(0,50):'',legacyName:archived?.legacyName||''};
}
function cloudMeta(vid,r,sidecar){
 const meta=slideMetaFromDrive(vid,r,sidecar);
 return {key:key(vid,r.name),videoId:vid,name:r.name,size:Number(r.size)||0,modified:Date.parse(r.modifiedTime)||0,driveId:r.id,state:'cloud',...meta};
}
async function slideSidecar(t,files,vid){
 const found=files.filter(f=>f.name===SIDECAR_NAME);
 if(!found.length)return null;
 if(found.length!==1||found[0].mimeType!=='application/json'||Number(found[0].size)>SIDECAR_MAX)throw Error('slides.json 重複或太大，已停止同步');
 const raw=await (await fetchApi(t,API+'/files/'+encodeURIComponent(found[0].id)+'?alt=media')).text();
 if(raw.length>SIDECAR_MAX)throw Error('slides.json 超過上限');
 const data=JSON.parse(raw);
 if(data.schema_version!==1||data.video_id!==vid||!Array.isArray(data.slides)||data.slides.length>10000)throw Error('slides.json 格式不符');
 const mapped=new Map();
 for(const v of data.slides){if(!v||typeof v.driveId!=='string'||typeof v.timestampMs!=='number'||!Number.isSafeInteger(v.timestampMs)||v.timestampMs<0||mapped.has(v.driveId))throw Error('slides.json 含無效或重複圖片紀錄');mapped.set(v.driveId,v);}
 return mapped;
}
async function remoteVideo(t,c,vid){
 const result=new Map();
 for(const dir of await videoDirs(t,c,vid)){
  const files=await children(t,dir),sidecar=await slideSidecar(t,files,vid);
  for(const r of files){
   if(!NAME.test(r.name)||!SLIDE_MIMES.has(r.mimeType))continue;
   if(result.has(r.name)&&result.get(r.name).driveId!==r.id)throw Error('雲端同名 PNG 重複，請先整理');
   result.set(r.name,cloudMeta(vid,r,sidecar));
  }
 }
 return [...result.values()];
}
async function migrateLocalName(old,r){
 if(old.name===r.name)return old;
 if(old.state==='pending')return old;
 const existing=await read('meta',r.key);
 if(existing){if(existing.driveId!==r.driveId)throw Error('新檔名已被不同圖片佔用');return existing;}
 return tx(['meta','bytes'],'readwrite',(t,done)=>{
  const meta=t.objectStore('meta'),bytes=t.objectStore('bytes');
  const target=meta.get(r.key);target.onsuccess=()=>{
   if(target.result){t.abort();return;}
   const original=bytes.get(old.key);original.onsuccess=()=>{
    const updated={...old,...r,key:r.key,name:r.name,state:'cloud'};
    meta.put(updated);meta.delete(old.key);
    if(original.result){bytes.put(original.result,r.key);bytes.delete(old.key);}
    done(updated);
   };
  };
 });
}
async function addRemote(r){
 let old=await read('meta',r.key);
 if(!old){
  const siblings=await records('videoId',r.videoId);
  const prior=siblings.find(x=>x.driveId===r.driveId&&x.key!==r.key)||
   (r.legacyName?siblings.find(x=>x.name===r.legacyName&&x.state!=='pending'&&!x.driveId):null);
  if(prior)old=await migrateLocalName(prior,r);
 }
 if(old?.state==='pending')return old;
 if(old?.driveId&&old.driveId!==r.driveId)throw Error('檔案識別變更，保留本機資料');
 // Keep the same verified local PNG even if Google Drive's rename changed modifiedTime.
 if(old&&old.size!==r.size&&await read('bytes',r.key))return old;
 const next={...old,...r,title:old?.title||''};await saveRecord(next);return next;
}
// Root-level index is advisory metadata. PNGs and their Drive file IDs remain authoritative.
function validateIndex(raw,c){
 if(!raw||raw.schema_version!==1||raw.root_id!==c.root||!Array.isArray(raw.videos)||raw.videos.length>100000)throw Error('雲端 index.json 格式或資料夾不符');
 const seen=new Set(),videos=[];
 for(const v of raw.videos){
  if(!ID.test(v?.videoId||'')||!Number.isSafeInteger(v.count)||v.count<0||v.count>1000000||seen.has(v.videoId)||typeof v.title!=='string'||v.title.length>350||typeof v.folderId!=='string'||v.folderId.length>150||!Number.isFinite(v.updatedAt)||v.updatedAt<0)throw Error('雲端 index.json 含無效影片紀錄');
  seen.add(v.videoId);videos.push({videoId:v.videoId,title:v.title,count:v.count,folderId:v.folderId,updatedAt:v.updatedAt});
 }
 return {schema_version:1,root_id:c.root,generated_at:Number(raw.generated_at)||0,videos};
}
async function namedIndexFile(t,c,name){
 const files=await children(t,c.root,'name = '+qstr(name));
 if(files.length>1)throw Error('發現多個 '+name+'，為避免索引衝突已停止寫入');
 if(files.length&&files[0].mimeType!==(name===INDEX_NAME?'application/json':'text/markdown'))throw Error(name+' 類型與預期不符');
 return files[0]||null;
}
async function loadRootIndex(t,c){
 const f=await namedIndexFile(t,c,INDEX_NAME);if(!f)return null;
 if(Number(f.size)>INDEX_MAX)throw Error('index.json 大小超過安全上限');
 const response=await fetchApi(t,API+'/files/'+encodeURIComponent(f.id)+'?alt=media');
 const raw=await response.text();if(raw.length>INDEX_MAX)throw Error('index.json 內容超過上限');
 let data;try{data=JSON.parse(raw);}catch(_){throw Error('index.json 格式無法解析');}
 return validateIndex(data,c);
}
async function uploadTextFile(t,c,name,mime,text){
 const file=await namedIndexFile(t,c,name),blob=new Blob([text],{type:mime});
 if(file){
  const changed=await (await fetchApi(t,UPLOAD+'/'+encodeURIComponent(file.id)+'?uploadType=media&fields=id,name,size',{method:'PATCH',headers:{'Content-Type':mime},body:blob})).json();
  if(changed.id!==file.id)throw Error('更新 '+name+' 後驗證失敗');
 }else{
  const boundary='ix_'+crypto.randomUUID().replace(/-/g,'');
  const payload=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify({name,mimeType:mime,parents:[c.root]})+'\r\n--'+boundary+'\r\nContent-Type: '+mime+'\r\n\r\n',blob,'\r\n--'+boundary+'--\r\n']);
  const result=await (await fetchApi(t,UPLOAD+'?uploadType=multipart&fields=id,name',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body:payload})).json();
  if(!result.id||result.name!==name)throw Error('建立 '+name+' 失敗');
 }
}
function humanIndex(data){
 const lines=['# YouTube Slides 索引','','- 最後更新：'+new Date(data.generated_at).toLocaleString('zh-TW',{hour12:false}),'- 影片數量：'+data.videos.length,'- 圖片數量：'+data.videos.reduce((n,v)=>n+v.count,0),'','## 影片列表','','| 日期 | 影片標題 | 截圖 | YouTube |','|:--|:--|--:|:--|'];
 function splitTitle(v){
  const raw=cleanVideoTitle(v.title||v.videoId,v.videoId).replace(/[\r\n|\[\]]/g,' ').trim();
  const m=raw.match(/^(\d{4})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*(?:[(（][一二三四五六日天][)）])?\s*/);
  const date=m?m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'):'—';
  // Date is shown in its own column; never lose the full title in index.json.
  const title=(m?raw.slice(m[0].length):raw).trim()||raw;
  return {date,title:title.replace(/\|/g,'｜')};
 }
 const sorted=[...data.videos].sort((a,b)=>{
  const da=splitTitle(a).date,db=splitTitle(b).date;
  return (db==='—'?'':db).localeCompare(da==='—'?'':da)||b.updatedAt-a.updatedAt||a.videoId.localeCompare(b.videoId);
 });
 for(const v of sorted){
  const {date,title}=splitTitle(v);
  const label=v.folderId?'['+title+'](https://drive.google.com/drive/folders/'+encodeURIComponent(v.folderId)+')':title;
  lines.push('| '+date+' | '+label+' | '+v.count+' | [觀看](https://www.youtube.com/watch?v='+encodeURIComponent(v.videoId)+') |');
 }
 lines.push('','- 此檔案自動產生，請勿直接修改；實際圖片以 Google Drive 內 PNG 為準。');
 return lines.join('\n')+'\n';
}
async function saveRootIndex(t,c,data){
 const snapshot=validateIndex({...data,generated_at:Date.now()},c);
 snapshot.generated_at=Date.now();
 const raw=JSON.stringify(snapshot,null,2)+'\n';
 if(raw.length>INDEX_MAX)throw Error('索引資料超過安全上限，停止更新');
 await uploadTextFile(t,c,INDEX_NAME,'application/json',raw);
 await uploadTextFile(t,c,INDEX_MD,'text/markdown',humanIndex(snapshot));
 await chrome.storage.local.set({indexCache:snapshot,indexCheckedAt:Date.now()});
 return snapshot;
}
function localIndexRows(){
 return records().then(items=>{
  const groups=new Map();
  for(const r of items){if(!ID.test(r.videoId||''))continue;let group=groups.get(r.videoId);if(!group){group={videoId:r.videoId,count:0,title:'',updatedAt:0};groups.set(r.videoId,group);}group.count++;if(r.title&&r.title!==r.videoId)group.title=r.title;group.updatedAt=Math.max(group.updatedAt,r.modified||0);}
  return [...groups.values()];
 });
}
async function summarizeIndex(snapshot){
 const rows=new Map((snapshot?.videos||[]).map(v=>[v.videoId,{videoId:v.videoId,title:v.title,count:v.count,updatedAt:v.updatedAt,...(v.folderId?{folderId:v.folderId}:{}) }]));
 for(const v of await localIndexRows()){
  const current=rows.get(v.videoId);
  if(!current)rows.set(v.videoId,v);
  else{current.count=Math.max(current.count,v.count);if(!current.title&&v.title)current.title=v.title;current.updatedAt=Math.max(current.updatedAt,v.updatedAt);}
 }
 return [...rows.values()];
}
async function scanRootIndex(t,c){
 const prior=await loadRootIndex(t,c).catch(()=>null),priorTitles=new Map((prior?.videos||[]).map(v=>[v.videoId,v.title]));
 const byFolder=new Map((prior?.videos||[]).filter(v=>v.folderId).map(v=>[v.folderId,v.videoId]));
 const roots=[c.root],legacy=await folder(t,c.root,'slides-v1');if(legacy)roots.push(legacy);
 const map=new Map(),now=Date.now();
 for(const root of roots){
  const dirs=await children(t,root,'mimeType = '+qstr(FOLDER));
  for(const dir of dirs){
   const tagged=folderIdFor(dir),priorVid=byFolder.get(dir.id);
   if(tagged&&priorVid&&tagged!==priorVid)throw Error('索引對應的影片 ID 與資料夾標記不同：'+dir.id);
   const vid=tagged||priorVid;if(!vid)continue;
   if(!tagged)await ensureFolderTag(t,dir,vid);
   let record=map.get(vid);if(!record){record={videoId:vid,title:ID.test(dir.name)?'':dir.name,count:0,folderId:dir.id,updatedAt:0,names:new Map()};map.set(vid,record);}
   const found=await children(t,dir.id);
   for(const item of found){
    if(!NAME.test(item.name)||!SLIDE_MIMES.has(item.mimeType))continue;
    const existing=record.names.get(item.name);if(existing&&existing!==item.id)throw Error('同一影片存在重複 PNG 名稱：'+vid);
    record.names.set(item.name,item.id);
    record.updatedAt=Math.max(record.updatedAt,Date.parse(item.modifiedTime)||now);
   }
  }
 }
 const locals=new Map((await localIndexRows()).map(r=>[r.videoId,r]));
 return {schema_version:1,root_id:c.root,generated_at:now,videos:[...map.values()].map(({names,...v})=>({...v,title:locals.get(v.videoId)?.title||v.title||priorTitles.get(v.videoId)||'',count:names.size,updatedAt:v.updatedAt||now}))};
}
async function cloudIndex(forceScan=false,quick=false){
 const c=await config();if(!c)return {rows:await localIndexRows(),warning:'尚未連接 Google Drive',source:'local',state:await state()};
 let snapshot=null,source='local',warning='';
 try{
  const cache=await chrome.storage.local.get(['indexCache','indexCheckedAt']);
  if(quick&&cache.indexCache?.root_id===c.root&&Date.now()-(cache.indexCheckedAt||0)<INDEX_INTERVAL){snapshot=validateIndex(cache.indexCache,c);source='cache';}
  else{
   const t=await auth(c);await checkRoot(t,c);
   if(forceScan){snapshot=await scanRootIndex(t,c);snapshot=await saveRootIndex(t,c,snapshot);source='rebuild';}
   else{
    snapshot=await loadRootIndex(t,c);
    if(!snapshot&&!quick){snapshot=await scanRootIndex(t,c);snapshot=await saveRootIndex(t,c,snapshot);source='rebuild';}
    else if(snapshot){source='index';await chrome.storage.local.set({indexCache:snapshot,indexCheckedAt:Date.now()});}
    else source='local';
   }
  }
 }catch(e){warning='雲端索引暫不可用，保留本機資料：'+String(e?.message||e).slice(0,160);}
 return {rows:await summarizeIndex(snapshot),source,generatedAt:snapshot?.generated_at||0,warning,state:await state()};
}
// Keep the dirty ledger in durable Chrome storage. Timers are reconstructed after restarts.
function dirtyIndexState(stored,now=Date.now()){
 const ids=[...new Set((Array.isArray(stored?.indexDirtyIds)?stored.indexDirtyIds:[]).filter(v=>ID.test(v)))];
 const firstAt=Number.isFinite(stored?.indexDirtyFirstAt)&&stored.indexDirtyFirstAt>0?Math.min(stored.indexDirtyFirstAt,now):now;
 const lastAt=Number.isFinite(stored?.indexDirtyLastAt)&&stored.indexDirtyLastAt>0?Math.min(stored.indexDirtyLastAt,now):now;
 const retryAt=Number.isFinite(stored?.indexRetryAt)&&stored.indexRetryAt>0?stored.indexRetryAt:0;
 return {ids,firstAt,lastAt,retryAt};
}
function indexDueAt(d){
 return Math.max(Math.min(d.lastAt+INDEX_IDLE,d.firstAt+INDEX_MAX_WAIT),d.retryAt||0);
}
async function armDirtyIndex(d){
 if(!d.ids.length){await chrome.alarms.clear('slides-index');return;}
 // Chrome alarm scheduling is best effort; never rely on an unload handler.
 await chrome.alarms.create('slides-index',{when:Math.max(Date.now()+30000,indexDueAt(d))});
}
async function markIndexDirty(ids,activity=true){
 const old=dirtyIndexState(await chrome.storage.local.get(['indexDirtyIds','indexDirtyFirstAt','indexDirtyLastAt','indexRetryAt']));
 const added=[...new Set(ids)].filter(v=>ID.test(v));
 if(!added.length&&!old.ids.length)return;
 const now=Date.now(),all=[...new Set([...old.ids,...added])];
 const firstAt=old.ids.length?old.firstAt:now;
 const lastAt=activity?now:(old.ids.length?old.lastAt:now);
 const next={ids:all,firstAt,lastAt,retryAt:old.retryAt};
 await chrome.storage.local.set({indexDirtyIds:all,indexDirtyFirstAt:firstAt,indexDirtyLastAt:lastAt,indexRetryAt:old.retryAt});
 await armDirtyIndex(next);
}
async function syncCloudIndex(){
 const stored=await chrome.storage.local.get(['indexDirtyIds','indexDirtyFirstAt','indexDirtyLastAt','indexRetryAt']);
 const current=dirtyIndexState(stored),ids=current.ids;
 if(!ids.length){await chrome.alarms.clear('slides-index');return;}
 if(Date.now()+1000<indexDueAt(current)){await armDirtyIndex(current);return;}
 try{
   const c=await config();if(!c){await chrome.alarms.clear('slides-index');return;}
   const t=await auth(c);await checkRoot(t,c);
   const failed=new Map();
   let snapshot=await loadRootIndex(t,c);
   if(!snapshot)snapshot=await scanRootIndex(t,c);
   else{
     const map=new Map(snapshot.videos.map(v=>[v.videoId,v]));
     for(const vid of ids)try{
       const rows=await records('videoId',vid),old=map.get(vid);
       const folders=await allVideoFolders(t,c,vid);
       // Deleted in Drive: drop the stale row. IDs with pending images stay dirty (see remaining).
       if(!folders.length){map.delete(vid);continue;}
       const names=new Map();
       for(const f of folders)for(const item of await children(t,f.id)){
         if(!NAME.test(item.name)||!SLIDE_MIMES.has(item.mimeType))continue;
         if(names.has(item.name)&&names.get(item.name)!==item.id)throw Error('影片資料夾內發現重複檔名，已停止更新索引');
         names.set(item.name,item.id);
       }
       const title=rows.find(r=>r.title&&r.title!==vid)?.title||old?.title||(!ID.test(folders[0].name)?folders[0].name:'');
       map.set(vid,{videoId:vid,title,count:names.size,folderId:folders[0].id,updatedAt:Date.now()});
     }catch(e){if(isGlobalError(e))throw e;failed.set(vid,String(e?.message||e));}
     snapshot.videos=[...map.values()];
   }
   if(failed.size<ids.length)await saveRootIndex(t,c,snapshot);
   // The index is a snapshot of uploaded PNGs. Retain dirty video IDs with in-flight local PNGs.
   const pendingVideos=new Set((await records('state','pending')).map(r=>r.videoId));
   const remaining=ids.filter(vid=>pendingVideos.has(vid)||failed.has(vid));
   if(remaining.length){
     const now=Date.now(),retryAt=failed.size?now+INDEX_RETRY:0;
     const next={ids:remaining,firstAt:now,lastAt:now,retryAt};
     await chrome.storage.local.set({indexDirtyIds:remaining,indexDirtyFirstAt:now,indexDirtyLastAt:now,indexRetryAt:retryAt});
     await armDirtyIndex(next);
   }else{
     await chrome.storage.local.remove(['indexDirtyIds','indexDirtyFirstAt','indexDirtyLastAt','indexRetryAt']);
     await chrome.alarms.clear('slides-index');
   }
   await updateHealth({indexError:[...failed.values()].join('；').slice(0,200)});
 }catch(e){
   const retryAt=Date.now()+INDEX_RETRY;
   await updateHealth({indexError:String(e?.message||e).slice(0,200)});
   await chrome.storage.local.set({indexRetryAt:retryAt});
   await armDirtyIndex({...current,retryAt});
 }
}
async function listLocal(vid){
 const local=await records('videoId',vid);
 return {files:local.map(r=>({name:r.name,size:r.size,modified:r.modified,timestampMs:r.timestampMs,slideId:r.slideId,source:r.source,mode:r.mode,capturedAt:r.capturedAt})),warning:'',state:await state()};
}
async function catalog(vid){
 const c=await config();let warning='';
 if(c)try{const t=await auth(c,true);await checkRoot(t,c,true);for(const r of await remoteVideo(t,c,vid))await addRemote(r);}catch(e){warning='雲端暫不可用，使用本機索引：'+e.message;}
 const local=await records('videoId',vid);return {files:local.map(r=>({name:r.name,size:r.size,modified:r.modified,timestampMs:r.timestampMs,slideId:r.slideId,source:r.source,mode:r.mode,capturedAt:r.capturedAt})),warning,state:await state()};
}
function decode64(raw,expectedExt='png'){
 if(typeof raw!=='string'||raw.length>Math.ceil(LIMIT/3)*4+4)throw Error('Image exceeds 24 MiB');
 const b=Uint8Array.from(atob(raw),v=>v.charCodeAt(0));
 if(b.length>LIMIT)throw Error('Image exceeds 24 MiB');
 const isPng=b.length>=8&&b.slice(0,8).join(',')==='137,80,78,71,13,10,26,10';
 const isWebp=b.length>=12&&b[0]===82&&b[1]===73&&b[2]===70&&b[3]===70&&b[8]===87&&b[9]===69&&b[10]===66&&b[11]===80;
 if(expectedExt==='webp'){if(!isWebp)throw Error('Invalid WebP');return new Blob([b],{type:'image/webp'});}
 if(!isPng)throw Error('Invalid PNG');
 return new Blob([b],{type:'image/png'});
}
async function encode64(blob){if(blob.size>LIMIT)throw Error('Image exceeds 24 MiB');const b=new Uint8Array(await blob.arrayBuffer());let str='';for(let i=0;i<b.length;i+=32768)str+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(str);}
async function equal(a,b){if(!a||a.size!==b.size)return false;const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',await a.arrayBuffer()),crypto.subtle.digest('SHA-256',await b.arrayBuffer())]);return new Uint8Array(x).every((v,i)=>v===new Uint8Array(y)[i]);}
async function put(m){
 const parsed=slideFileInfo(m.name);if(!parsed)throw Error('Invalid slide name');
 const blob=decode64(m.data,parsed.ext);
 if(!parsed.legacy&&!SLIDE_ID.test(m.slideId||''))throw Error('Missing slide identity');
 let name=m.name,k=key(m.videoId,name),old=await read('meta',k);
 if(old&&old.slideId&&old.slideId===m.slideId){
  const prior=await read('bytes',k);
  if(!prior||!await equal(prior,blob))throw Error('同一圖片識別碼對應不同檔案');
  return {saved:true,name};
 }
 if(old&&parsed.legacy){const prior=await read('bytes',k);if(!prior||!await equal(prior,blob))throw Error('舊檔名已存在，未覆寫');return {saved:true,name};}
 if(old){
  for(let serial=2;serial<=9999;serial++){
   name=slideTimeName(parsed.timestampMs,serial,parsed.ext);k=key(m.videoId,name);
   if(!await read('meta',k))break;
   if(serial===9999)throw Error('同一時間點圖片過多，無法建立唯一名稱');
  }
 }
 const record={key:k,videoId:m.videoId,name,title:String(m.title||'').slice(0,350),size:blob.size,modified:Date.now(),state:'pending',timestampMs:parsed.timestampMs,slideId:m.slideId||parsed.slideId||'',source:['direct','tab'].includes(m.source)?m.source:parsed.source||'',mode:['quick','normal'].includes(m.mode)?m.mode:parsed.mode||'',capturedAt:typeof m.capturedAt==='string'?m.capturedAt.slice(0,50):''};
 await saveRecord(record,blob);return {saved:true,name};
}
async function get(m){
 const k=key(m.videoId,m.name),r=await read('meta',k);if(!r)throw Error('檔案不在已建立的索引內');
 const local=await read('bytes',k);if(local)return {data:await encode64(local),modified:r.modified,mime:local.type||mimeForName(m.name)};
 if(!r.driveId)throw Error('本機檔案不存在');
 const c=await config(),t=await auth(c,true);await checkRoot(t,c,true);
 const allowed=await videoDirs(t,c,m.videoId,true);
 const meta=await json(t,'/files/'+encodeURIComponent(r.driveId)+'?fields=id,name,mimeType,size,modifiedTime,parents,trashed');
 if(meta.trashed||meta.name!==m.name||!SLIDE_MIMES.has(meta.mimeType)||!meta.parents?.some(p=>allowed.includes(p)))throw Error('雲端檔案不在選定的影片資料夾');
 if(Number(meta.size)>LIMIT)throw Error('Image exceeds 24 MiB');
 const downloaded=await (await fetchApi(t,API+'/files/'+encodeURIComponent(r.driveId)+'?alt=media')).blob();
 // Cache verified cloud image locally so reopening the same video is instant.
 try{await tx(['bytes'],'readwrite',(tr,done)=>{tr.objectStore('bytes').put(downloaded,k);done(true);});}catch(_){}
 return {data:await encode64(downloaded),modified:Date.parse(meta.modifiedTime)||r.modified||0,mime:meta.mimeType||mimeForName(m.name)};
}
async function deleteSlide(m){
 const k=key(m.videoId,m.name),r=await read('meta',k);
 let trashedCloud=false;
 const c=await config();
 if(r?.driveId||c){
  if(r?.driveId&&!c)throw Error('已上傳雲端的截圖需連線 Google Drive 才能一併刪除。');
  if(c){
   const t=await auth(c);await checkRoot(t,c);
   const allowed=await videoDirs(t,c,m.videoId);
   let targetId=r?.driveId||'';
   if(targetId){
    let meta=null;
    try{
     meta=await json(t,'/files/'+encodeURIComponent(targetId)+'?fields=id,name,mimeType,parents,trashed');
    }catch(e){
     if(!String(e?.message||'').includes('HTTP 404'))throw e;
    }
    if(meta&&!meta.trashed){
     if(!SLIDE_MIMES.has(meta.mimeType)||!meta.parents?.some(p=>allowed.includes(p)))
      throw Error('雲端檔案不在對應影片資料夾，已取消刪除。');
     await json(t,'/files/'+encodeURIComponent(targetId)+'?fields=id,trashed',{
      method:'PATCH',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({trashed:true})
     });
     trashedCloud=true;
    }
   }else if(allowed.length){
    for(const dir of allowed){
     const matches=await children(t,dir,'(mimeType = '+qstr('image/png')+' or mimeType = '+qstr('image/webp')+') and name = '+qstr(m.name));
     for(const f of matches){
      await json(t,'/files/'+encodeURIComponent(f.id)+'?fields=id,trashed',{
       method:'PATCH',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({trashed:true})
      });
      trashedCloud=true;
     }
    }
   }
  }
 }
 if(r){
  await tx(['meta','bytes'],'readwrite',(t,done)=>{
   t.objectStore('meta').delete(k);
   t.objectStore('bytes').delete(k);
   done(true);
  });
 }
 const remaining=(await records('videoId',m.videoId)).length;
 const hk=historyStorageKey(m.videoId),prev=(await chrome.storage.local.get(hk))[hk];
 if(prev){
  await chrome.storage.local.set({[hk]:{...prev,count:remaining,updatedAt:Date.now()}});
 }
 if(trashedCloud){
  try{await markIndexDirty([m.videoId]);}catch(_){}
 }
 await reconcileAlarm();
 return {deleted:true,trashedCloud,remaining,state:await state()};
}
async function loadNotes(vid){
 const keyName=NOTES_PREFIX+vid;
 const localRaw=(await chrome.storage.local.get(keyName))[keyName];
 const local=localRaw&&typeof localRaw==='object'&&!Array.isArray(localRaw)?{...localRaw}:{};
 const c=await config();
 if(!c)return {notes:local,source:'local'};
 try{
  const t=await auth(c,true);await checkRoot(t,c,true);
  const dirs=await videoDirs(t,c,vid,true);
  if(!dirs.length)return {notes:local,source:'local'};
  const files=await children(t,dirs[0],'name = '+qstr(NOTES_NAME)+' and mimeType = '+qstr('application/json'));
  if(!files.length)return {notes:local,source:'local'};
  if(Number(files[0].size)>NOTES_MAX)return {notes:local,source:'local'};
  const raw=await (await fetchApi(t,API+'/files/'+encodeURIComponent(files[0].id)+'?alt=media')).text();
  if(raw.length>NOTES_MAX)return {notes:local,source:'local'};
  const data=JSON.parse(raw);
  if(data?.schema_version!==1||data?.video_id!==vid||!data?.notes||typeof data.notes!=='object')return {notes:local,source:'local'};
  const merged={...local};
  for(const [k,v] of Object.entries(data.notes)){
   if(typeof v==='string'&&v.trim())merged[k]=v.slice(0,300);
  }
  await chrome.storage.local.set({[keyName]:merged});
  return {notes:merged,source:'cloud'};
 }catch(_){
  return {notes:local,source:'local'};
 }
}
async function saveNotes(m){
 const vid=m.videoId,keyName=NOTES_PREFIX+vid;
 const clean={};
 if(m.notes&&typeof m.notes==='object'&&!Array.isArray(m.notes)){
  for(const [k,v] of Object.entries(m.notes)){
   if(typeof k==='string'&&k.length<=120&&typeof v==='string'&&v.trim())clean[k]=v.slice(0,300);
  }
 }
 await chrome.storage.local.set({[keyName]:clean});
 const c=await config();
 if(!c)return {saved:true,synced:false};
 const t=await auth(c,true);await checkRoot(t,c,true);
 const dirs=await videoDirs(t,c,vid,true);
 if(!dirs.length)return {saved:true,synced:false};
 const dir=dirs[0];
 const payloadText=JSON.stringify({schema_version:1,video_id:vid,updated_at:Date.now(),notes:clean},null,2)+'\n';
 if(payloadText.length>NOTES_MAX)throw Error('備註資料超過上限');
 const files=await children(t,dir,'name = '+qstr(NOTES_NAME)+' and mimeType = '+qstr('application/json'));
 const blob=new Blob([payloadText],{type:'application/json'});
 if(files.length){
  await fetchApi(t,UPLOAD+'/'+encodeURIComponent(files[0].id)+'?uploadType=media&fields=id',{method:'PATCH',headers:{'Content-Type':'application/json'},body:blob});
 }else if(Object.keys(clean).length){
  const boundary='nt_'+crypto.randomUUID().replace(/-/g,'');
  const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify({name:NOTES_NAME,mimeType:'application/json',parents:[dir]})+'\r\n--'+boundary+'\r\nContent-Type: application/json\r\n\r\n',blob,'\r\n--'+boundary+'--\r\n']);
  await fetchApi(t,UPLOAD+'?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
 }
 return {saved:true,synced:true};
}
async function index(){return cloudIndex(false,false);}
async function indexQuick(){return cloudIndex(false,true);}
async function rebuildIndex(){return cloudIndex(true,false);}
// Suspend cloud-specific work on logout, without deleting locally captured PNGs.
const CLOUD_DIRTY_KEYS=['indexDirtyIds','indexDirtyFirstAt','indexDirtyLastAt','indexRetryAt'];
async function reauthorize(){
 const c=await config();if(!c)throw Error('尚未綁定 Google Drive；請先登入。');
 // This must not try to run 'connect(existing)' without its required folder URL.
 await chrome.identity.clearAllCachedAuthTokens();
 const t=await token(c.scope,true);
 if(await owner(t)!==c.owner)throw Error('重新授權的 Google 帳號與既有資料不同。請登出後選擇正確的帳號。');
 await checkRoot(t,c);
 await updateHealth({checkError:'',syncError:'',lastCheckedAt:Date.now()});
 return {...await state(),reauthorized:true};
}
async function disconnect(){
 if(syncRunning)throw Error('圖片仍在同步，請待本批次結束後再登出。');
 const old=await config(),pending=await pendingCount();
 const dirty=await chrome.storage.local.get(CLOUD_DIRTY_KEYS);
 if(old)await chrome.storage.local.set({previousDriveConnection:{
  owner:old.owner,root:old.root,rootName:old.rootName,mode:old.mode,scope:old.scope,
  dirty,disconnectedAt:Date.now()
 }});
 let credentialError='';
 try{await chrome.identity.clearAllCachedAuthTokens();}
 catch(e){credentialError=String(e?.message||e).slice(0,150);}
 await chrome.storage.local.remove(['config',...CLOUD_DIRTY_KEYS,'indexCache','indexCheckedAt']);
 await chrome.alarms.clear('slides-sync');await chrome.alarms.clear('slides-index');
 clearRuntimeCaches();automaticRetryAfter=0;
 await updateHealth({checkError:'',syncError:'',indexError:'',lastCheckedAt:0});
 await chrome.storage.local.set({lastSync:''});
 return {...await state(),signedOut:true,credentialError,pending};
}
async function discoverDefaultRoot(t){
 const byName=await list(t,'mimeType = '+qstr(FOLDER)+' and (name = '+qstr('YouTube Slides')+' or name = '+qstr('YouTube Slides - API')+')');
 if(byName.length===1){
  return {root:byName[0].id,rootName:byName[0].name};
 }
 if(byName.length>1){
  const candidates=[];
  for(const f of byName.slice(0,20)){
   const items=await children(t,f.id).catch(()=>[]);
   candidates.push({id:f.id,name:f.name,modifiedTime:f.modifiedTime||'',itemCount:items.length});
  }
  candidates.sort((a,b)=>b.itemCount-a.itemCount||String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
  return {candidates};
 }
 return null;
}
async function connect(m){
 const current=await config();
 const prior=(await chrome.storage.local.get('previousDriveConnection')).previousDriveConnection||null;
 const action=m.mode==='existing'?'existing':m.mode==='create'?'create':m.mode==='useVisible'?'useVisible':m.mode==='new'?'legacyNew':'auto';
 const mode=action==='existing'?'existing':action==='legacyNew'?'new':'auto';
 const scope=ALL_SCOPE;
 // Only an explicit existing-folder action can rebind a previous installation.
 if(current&&action!=='existing'&&mode!==current.mode)throw Error('已綁定資料夾；重新授權請使用上方按鈕，不能以其他模式覆寫現有設定。');
 if(current&&action==='create')throw Error('已有資料夾綁定，無法建立新資料夾。請先確認現有設定。');
 const t=await token(scope,true),who=await owner(t);
 if(current&&current.owner!==who)throw Error('此安裝已綁定另一個 Google 帳號；不會將本機圖片轉送到其他帳號。');
 if(!current&&prior&&prior.owner!==who&&await pendingCount())
  throw Error('本機仍有前一個 Google 帳號的待上傳圖片。請重新登入原帳號，避免將圖片傳到其他人的 Drive。');
 if(current&&action!=='existing'){
  await checkRoot(t,current);
  await updateHealth({lastCheckedAt:Date.now(),checkError:''});
  return {...await state(),setupAction:'unchanged'};
 }
 let root,rootName,setupAction='found';
 if(action==='existing'){
  const raw=String(m.folder||'').trim(),id=raw.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1]||raw;
  if(!/^[A-Za-z0-9_-]{10,150}$/.test(id))throw Error('請輸入 Google Drive 資料夾網址或 ID');
  const r=await json(t,'/files/'+encodeURIComponent(id)+'?fields=id,name,mimeType,trashed');
  if(r.trashed||r.mimeType!==FOLDER||!r.id)throw Error('指定的 Google Drive 資料夾不存在或無法存取');
  root=r.id;rootName=r.name;
  if(current&&root!==current.root){
   if(!m.replaceExisting)throw Error('切換資料夾需要明確確認，原本的圖片不會自動合併。');
   if(syncRunning)throw Error('目前正在同步，請待同步結束後再切換。');
   const pending=await pendingCount();
   if(pending)throw Error('此裝置尚有 '+pending+' 張圖片待同步；為避免遺失或誤傳，尚不能切換。');
   await checkRoot(t,current);
   const sourceContents=await children(t,current.root);
   if(sourceContents.length)throw Error('目前綁定的資料夾不是空的，尚不能自動切換；請先檢查兩邊資料並決定如何合併。');
   const dirty=(await chrome.storage.local.get('indexDirtyIds')).indexDirtyIds||[];
   if(Array.isArray(dirty)&&dirty.length)throw Error('原資料夾仍有尚未完成的索引更新，請先完成同步。');
   setupAction='switched';
  }else if(current){
   await checkRoot(t,current);
   await updateHealth({lastCheckedAt:Date.now(),checkError:''});
   return {...await state(),setupAction:'unchanged'};
  }
 }else if(action==='legacyNew'){
  throw Error('舊版專用模式已停用，請改用自動尋找或指定既有資料夾。');
 }else if(action==='useVisible'){
  const id=String(m.folder||'').trim();
  if(!/^[A-Za-z0-9_-]{10,150}$/.test(id))throw Error('無效的資料夾 ID');
  const r=await json(t,'/files/'+encodeURIComponent(id)+'?fields=id,name,mimeType,trashed');
  if(r.trashed||r.mimeType!==FOLDER||!r.id)throw Error('選擇的資料夾已不存在或無法存取，請重新檢查 Google Drive。');
  root=r.id;rootName=r.name;
 }else if(action==='create'){
  const found=await discoverDefaultRoot(t);
  if(found?.root||found?.candidates?.length)throw Error('Google Drive 內已存在 YouTube Slides 資料夾，請直接連接現有資料夾。');
  rootName='YouTube Slides';
  const created=await json(t,'/files?fields=id,name,mimeType',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:rootName,mimeType:FOLDER,parents:['root']})});
  if(!created.id||created.name!==rootName||created.mimeType!==FOLDER)throw Error('新資料夾建立後驗證失敗，請檢查 Google Drive。');
  root=created.id;setupAction='created';
 }else{
  const found=await discoverDefaultRoot(t);
  if(found?.root){root=found.root;rootName=found.rootName;}
  else if(found?.candidates?.length){
   return {...await state(),setupAction:'pickCandidate',candidates:found.candidates};
  }else{
   return {...await state(),setupAction:'needsChoice',emptyCandidate:''};
  }
 }
 if(!root)throw Error('無法確認 Google Drive 資料夾，尚未儲存連線設定');
 // Never transfer pending PNGs to a different folder, even if it is owned by the
 // same account. A disconnected binding remembers where the pending files belong.
 const samePrior=!current&&prior&&prior.owner===who&&prior.root===root;
 if(!current&&prior&&!samePrior&&await pendingCount())
  throw Error('本機有前一個資料夾的待上傳圖片。請重新連回原資料夾完成同步，避免誤傳圖片。');
 await checkRoot(t,{root,rootName});
 await chrome.storage.local.set({config:{root,rootName,mode,scope,owner:who}});
 if((current&&setupAction==='switched')||(!current&&prior)){
  videoDirCache.clear();
  await chrome.storage.local.remove(['indexCache','indexCheckedAt']);
 }
 if(!current&&samePrior&&prior.dirty&&typeof prior.dirty==='object'){
  const restore={};for(const key of CLOUD_DIRTY_KEYS)if(Object.hasOwn(prior.dirty,key))restore[key]=prior.dirty[key];
  if(Object.keys(restore).length)await chrome.storage.local.set(restore);
 }
 await updateHealth({lastCheckedAt:Date.now(),checkError:'',syncError:'',indexError:''});
 return {...await state(),setupAction,root,rootName};
}

async function renamePendingRecord(r,name){
 if(name===r.name)return r;
 if(await read('meta',key(r.videoId,name)))throw Error('目標檔名已存在於本機');
 const next={...r,name,key:key(r.videoId,name)};
 return tx(['meta','bytes'],'readwrite',(t,done)=>{
  const meta=t.objectStore('meta'),bytes=t.objectStore('bytes');
  const image=bytes.get(r.key);image.onsuccess=()=>{
   if(!image.result){t.abort();return;}
   meta.put(next);meta.delete(r.key);bytes.put(image.result,next.key);bytes.delete(r.key);done(next);
  };
 });
}
async function uploadOne(t,c,record){
 let r=record;
 const blob=await read('bytes',r.key);if(!blob)throw Error('找不到離線原圖');
 const dir=await ensureVideoDir(t,c,r.videoId,r.title),parsed=slideFileInfo(r.name);
 if(!parsed)throw Error('Unknown slide filename');
 // Older pending items were created before the metadata schema existed.
 r={...r,timestampMs:Number.isSafeInteger(r.timestampMs)?r.timestampMs:parsed.timestampMs,slideId:r.slideId||parsed.slideId||crypto.randomUUID(),source:r.source||parsed.source||'direct',mode:r.mode||parsed.mode||'normal'};
 let uploaded=null;
 for(let tries=0;tries<9999;tries++){
  const matches=await children(t,dir,'name = '+qstr(r.name));
  if(matches.length){
   const matched=matches.find(f=>f.appProperties?.slideId&&f.appProperties.slideId===r.slideId);
   if(matched){if(Number(matched.size)!==blob.size||!await equal(await (await fetchApi(t,API+'/files/'+encodeURIComponent(matched.id)+'?alt=media')).blob(),blob))throw Error('圖片識別碼重複，內容不同');uploaded=matched;break;}
   if(parsed.legacy){
    if(matches.length!==1||matches[0].mimeType!=='image/png'||Number(matches[0].size)!==blob.size)throw Error('舊圖片同名衝突，已停止');
    if(!await equal(await (await fetchApi(t,API+'/files/'+encodeURIComponent(matches[0].id)+'?alt=media')).blob(),blob))throw Error('舊圖片同名衝突，已停止');uploaded=matches[0];break;
   }
   const candidate=slideTimeName(r.timestampMs,tries+2,parsed.ext);
   if(await read('meta',key(r.videoId,candidate)))continue;
   r=await renamePendingRecord(r,candidate);continue;
  }
  const mime=mimeForName(r.name);
  const props={slideId:r.slideId,timestampMs:String(r.timestampMs),source:r.source||'direct',mode:r.mode||'normal',capturedAt:r.capturedAt||new Date(r.modified).toISOString()};
  const boundary='dg_'+crypto.randomUUID().replace(/-/g,'');
  const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify({name:r.name,mimeType:mime,parents:[dir],appProperties:props})+'\r\n--'+boundary+'\r\nContent-Type: '+mime+'\r\n\r\n',blob,'\r\n--'+boundary+'--\r\n']);
  uploaded=await (await fetchApi(t,UPLOAD+'?uploadType=multipart&fields=id,name,size,modifiedTime,appProperties',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body})).json();
  if(!uploaded.id||uploaded.name!==r.name||Number(uploaded.size)!==blob.size)throw Error('Google Drive 未完整確認上傳');
  // Google Drive allows duplicate names. Detect a racing upload and preserve both images.
  const sameName=await children(t,dir,'name = '+qstr(r.name));
  if(sameName.length>1){
   if(parsed.legacy)throw Error('舊版雲端檔名競爭，請人工檢查');
   const used=new Set((await children(t,dir)).map(f=>f.name));
   let newName='';for(let serial=2;serial<=9999;serial++){
    const candidate=slideTimeName(r.timestampMs,serial,parsed.ext);
    if(!used.has(candidate)&&!await read('meta',key(r.videoId,candidate))){newName=candidate;break;}
   }
   if(!newName)throw Error('圖片名稱衝突無法解決');
   const change=await json(t,'/files/'+encodeURIComponent(uploaded.id)+'?fields=id,name',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:newName})});
   if(change.id!==uploaded.id||change.name!==newName)throw Error('雲端重複檔名修復失敗');
   r=await renamePendingRecord(r,newName);uploaded.name=newName;
  }
  break;
 }
 if(!uploaded)throw Error('無法取得唯一雲端圖片名稱');
 await saveRecord({...r,state:'cloud',driveId:uploaded.id,modified:Date.parse(uploaded.modifiedTime)||r.modified});
}
async function arm(){if(await config()&&!await chrome.alarms.get('slides-sync'))await chrome.alarms.create('slides-sync',{periodInMinutes:1});}
async function reconcileAlarm(){
 if(await config()&&await pendingCount())await arm();else{await chrome.alarms.clear('slides-sync');if(await config()&&await pendingCount())await arm();}
}
const SYNC_BATCH=5,SYNC_NOW_BATCH=30,SYNC_DEADLINE=2*60*1000;
function syncFailureText(failures){
 const first=failures.values().next().value;
 return ((failures.size>1?failures.size+' 支影片有圖片無法同步，例如':'')+'「'+Array.from(first.title).slice(0,60).join('')+'」：'+first.message).slice(0,240);
}
// limit: background batches stay small; a manual sync drains more. The deadline keeps one
// message well under Chrome's 5-minute service worker event limit; the alarm resumes the rest.
async function flush(checkWhenEmpty=false,limit=SYNC_BATCH){
 const c=await config();if(!c)return state();
 const pending=await records('state','pending');
 if(!pending.length){await reconcileAlarm();if(checkWhenEmpty)await verifyConnection();return state();}
 syncRunning=true;let uploaded=0,verified=false;const uploadedIds=new Set(),ready=new Set(),blocked=new Set(),failures=new Map(),startedAt=Date.now();
 try{
  const t=await auth(c);await checkRoot(t,c);verified=true;
  await updateHealth({lastCheckedAt:Date.now(),checkError:''});
  for(const r of pending){
   if(uploaded>=limit||Date.now()-startedAt>SYNC_DEADLINE)break;
   const vid=r.videoId;if(blocked.has(vid))continue;
   try{
    if(!ready.has(vid)){
     // A folder problem blocks every image of this video, so test it once.
     try{await ensureVideoDir(t,c,vid,r.title);}catch(e){blocked.add(vid);throw e;}
     // Mark durably BEFORE uploading, closing the crash window between upload and index scheduling.
     await markIndexDirty([vid],false);ready.add(vid);
    }
    await uploadOne(t,c,r);uploaded++;uploadedIds.add(vid);
   }catch(e){
    if(isGlobalError(e))throw e;
    // The cached folder may have been deleted meanwhile; look it up again next time.
    if(e?.status===404){videoDirCache.delete(vid);videoDirsListCache.delete(c.root+':'+vid);blocked.add(vid);}
    if(!failures.has(vid))failures.set(vid,{title:r.title||vid,message:String(e?.message||e)});
   }
  }
  await updateHealth({syncError:failures.size?syncFailureText(failures):'',syncErrorKind:failures.size?'video':'',...(uploaded?{lastUploadedAt:Date.now(),lastUploadCount:uploaded}:{})});
  await chrome.storage.local.set({lastSync:(failures.size?'部分圖片待處理 ':'同步批次完成 ')+new Date().toLocaleString()});
 }catch(e){
  const message=String(e?.message||e).slice(0,240);
  await updateHealth({syncError:message,syncErrorKind:'global',...(!verified?{checkError:message}:{}),...(uploaded?{lastUploadedAt:Date.now(),lastUploadCount:uploaded}:{})});
  await chrome.storage.local.set({lastSync:'待同步：'+message});
 }finally{syncRunning=false;if(uploadedIds.size)try{await markIndexDirty(uploadedIds);}catch(e){await updateHealth({indexError:'索引排程失敗：'+String(e?.message||e).slice(0,160)}).catch(()=>{});}await reconcileAlarm();}
 return state();
}
// After a durable local write, coalesce immediate Drive uploads.
function requestImmediateSync(){
 if(immediateSyncQueued||Date.now()<automaticRetryAfter)return;
 immediateSyncQueued=true;
 void queue(async()=>{
  try{
   for(let round=0;round<3;round++){
    const before=await pendingCount();if(!before)break;
    const result=await flush();
    // One stuck video reports an error while others still progress; back off only when stalled.
    if(result.pending>=before){if(result.syncError)automaticRetryAfter=Date.now()+60000;break;}
   }
  }catch(_){automaticRetryAfter=Date.now()+60000;}
  finally{immediateSyncQueued=false;}
 }).catch(()=>{immediateSyncQueued=false;});
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='slides-sync')void queue(()=>flush()).catch(()=>{});if(a.name==='slides-index')void queue(syncCloudIndex).catch(()=>{});});
// Folder timestamps do not tell us when the last child disappeared.
const EMPTY_GRACE=7*86400000;
async function emptyFolderStamp(t,c,v){
 const dir=await json(t,'/files/'+encodeURIComponent(v.folderId)+'?fields=id,mimeType,parents,trashed,ownedByMe,shared,modifiedTime,appProperties');
 if(dir.id!==v.folderId||dir.mimeType!==FOLDER||dir.trashed!==false||dir.ownedByMe!==true||
    dir.shared!==false||dir.parents?.length!==1||dir.parents[0]!==c.root||
    dir.appProperties?.[VIDEO_KEY]!==v.videoId||!Date.parse(dir.modifiedTime))return null;
 // Include notes, subfolders and unknown files. An incomplete response proves nothing.
 const p=new URLSearchParams({q:qstr(dir.id)+' in parents and trashed = false',pageSize:'1',fields:'files(id),nextPageToken,incompleteSearch'});
 const page=await json(t,'/files?'+p);
 if(page.incompleteSearch||page.nextPageToken||!Array.isArray(page.files)||page.files.length)return null;
 if((await records('videoId',v.videoId)).some(r=>r.state!=='cloud'))return null;
 return dir.modifiedTime;
}
async function cleanEmptyFolders(){
 const c=await config();
 // drive.file can hide children created outside the extension.
 if(!c||c.scope!==ALL_SCOPE)return;
 const t=await auth(c);await checkRoot(t,c);
 const snapshot=await loadRootIndex(t,c);
 const previous=(await chrome.storage.local.get('emptySince')).emptySince||{};
 const next={},errors=[];
 for(const v of snapshot?.videos||[]){
  if(v.count!==0||!/^[-\w]{10,}$/.test(v.folderId)||v.folderId===c.root||
     snapshot.videos.some(x=>x!==v&&x.folderId===v.folderId))continue;
  const k=JSON.stringify([c.owner,c.root,v.videoId,v.folderId]);
  try{
   const stamp=await emptyFolderStamp(t,c,v);
   if(!stamp)continue;
   const now=Date.now(),old=previous[k];
   if(old?.stamp!==stamp||!Number.isSafeInteger(old.since)||old.since<=0||old.since>now){
    next[k]={stamp,since:now};continue;
   }
   if(now-old.since<=EMPTY_GRACE){next[k]=old;continue;}
   const latest=await loadRootIndex(t,c);
   const matches=latest?.videos.filter(x=>x.folderId===v.folderId);
   if(matches?.length!==1||matches[0].videoId!==v.videoId||matches[0].count!==0)continue;
   // Persist reconciliation before PATCH so an interrupted response cannot strand either index.
   await markIndexDirty([v.videoId]);
   await queueWrite(async()=>{
    if(await emptyFolderStamp(t,c,v)!==stamp)return;
    videoDirCache.delete(v.videoId);videoDirsListCache.delete(c.root+':'+v.videoId);
    const result=await json(t,'/files/'+encodeURIComponent(v.folderId)+'?fields=id,trashed',{
     method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trashed:true})
    });
    if(result.id!==v.folderId||!result.trashed)throw Error('未確認資料夾已移至垃圾桶');
   });
  }catch(e){
   if(isGlobalError(e))throw e;
   errors.push(v.videoId+' '+e.message);
  }
 }
 await chrome.storage.local.set({emptySince:next});
 if(errors.length)throw Error(errors.join('；'));
}
function armCleanup(){
 return chrome.alarms.create('slides-cleanup',{delayInMinutes:1,periodInMinutes:1440});
}
chrome.alarms.onAlarm.addListener(a=>{
 if(a.name==='slides-cleanup')void queue(cleanEmptyFolders).catch(e=>console.error('投影片空資料夾清理失敗',e));
});
chrome.runtime.onStartup.addListener(armCleanup);
chrome.runtime.onInstalled.addListener(armCleanup);
const resumePending=()=>void queue(async()=>{
 const pending=await records('state','pending');
 if(pending.length&&await config()){
   await arm();
   // A previous process may have stopped after persisting a PNG or after a Drive upload.
   await markIndexDirty(new Set(pending.map(r=>r.videoId)),false);
 }
 const dirty=dirtyIndexState(await chrome.storage.local.get(['indexDirtyIds','indexDirtyFirstAt','indexDirtyLastAt','indexRetryAt']));
 if(await config())await armDirtyIndex(dirty);
}).catch(()=>{});
chrome.runtime.onStartup.addListener(resumePending);
chrome.runtime.onInstalled.addListener(resumePending);
chrome.action.onClicked.addListener(()=>void chrome.runtime.openOptionsPage());
async function storageStats(){
 const allMeta=await records();
 return tx(['bytes'],'readonly',(t,done)=>{
  const bytesStore=t.objectStore('bytes');
  let pendingCount=0,pendingBytes=0,cloudCount=0,cachedCloudCount=0,cachedCloudBytes=0;
  let remaining=allMeta.length;
  if(!remaining){done({totalMeta:0,pendingCount:0,pendingBytes:0,cloudCount:0,cachedCloudCount:0,cachedCloudBytes:0});return;}
  for(const r of allMeta){
   if(r.state==='pending')pendingCount++;
   else if(r.state==='cloud')cloudCount++;
   const req=bytesStore.get(r.key);
   req.onsuccess=()=>{
    const b=req.result;
    const sz=b&&typeof b.size==='number'?b.size:0;
    if(sz>0){
     if(r.state==='pending')pendingBytes+=sz;
     else if(r.state==='cloud'&&r.driveId){cachedCloudCount++;cachedCloudBytes+=sz;}
    }
    if(--remaining===0)done({totalMeta:allMeta.length,pendingCount,pendingBytes,cloudCount,cachedCloudCount,cachedCloudBytes});
   };
   req.onerror=()=>{
    if(--remaining===0)done({totalMeta:allMeta.length,pendingCount,pendingBytes,cloudCount,cachedCloudCount,cachedCloudBytes});
   };
  }
 });
}
async function clearSyncedCache(){
 if(syncRunning)throw Error('目前正在同步中，請待同步結束後再清理本機快取。');
 const allMeta=await records();
 const targets=allMeta.filter(r=>r.state==='cloud'&&typeof r.driveId==='string'&&r.driveId.length>0);
 let clearedCount=0,clearedBytes=0;
 if(targets.length){
  await tx(['bytes'],'readwrite',(t,done)=>{
   const bytesStore=t.objectStore('bytes');
   let remaining=targets.length;
   for(const r of targets){
    const req=bytesStore.get(r.key);
    req.onsuccess=()=>{
     const b=req.result;
     if(b&&typeof b.size==='number'){
      clearedCount++;clearedBytes+=b.size;
      bytesStore.delete(r.key);
     }
     if(--remaining===0)done(true);
    };
    req.onerror=()=>{if(--remaining===0)done(true);};
   }
  });
 }
 return {clearedCount,clearedBytes,stats:await storageStats()};
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||!m||typeof m.type!=='string')return false;
 const options=sender.url===chrome.runtime.getURL('options.html'),yt=/^https:\/\/(?:www|m)\.youtube\.com\//.test(sender.url||'');
 if(!options&&!yt)return false;if(['jobSubmit','jobList','jobCancelQueued','bridgeSettings','bridgeSet','bridgePoll'].includes(m.type)&&!options)return false;if(['jobClaim','jobReport','panelJobList','panelJobSubmit'].includes(m.type)&&(!yt||sender.frameId!==0))return false;if(['connect','logout','reauthorize','syncNow','details','verify','previewNames','migrateNames','storageStats','clearSyncedCache'].includes(m.type)&&!options)return false;
 if(['put','get','list','listLocal','deleteSlide','loadNotes','saveNotes'].includes(m.type)&&(!ID.test(m.videoId||'')||(['put','get','deleteSlide'].includes(m.type)&&!NAME.test(m.name||'')))){reply({ok:false,error:'Invalid video or filename'});return false;}
 (async()=>{let data;switch(m.type){
 case 'bridgeSettings':data=await bridgeSettings();break;
 case 'bridgeSet':data=await bridgeSet(m);break;
 case 'bridgePoll':await bridgePoll();data=await bridgeSettings();break;
 case 'jobSubmit':data=await jobSubmit({url:m.url,mode:m.mode,interval:m.interval,format:m.format});jobArm();break;
 case 'jobList':data=await jobRead();break;
 case 'panelJobSubmit':data=await jobSubmit({url:m.url,mode:m.mode,interval:m.interval,format:m.format});jobArm();data={id:data.id,state:data.state};break;
 case 'panelJobList':data=(await jobRead()).slice(-12).reverse().map(({videoId,title,state,progress,count,error})=>({videoId,title,state,progress,count,error}));break;
 case 'jobCancelQueued':data=await jobCancelQueued(m.jobId);break;
 case 'jobClaim':data=await jobClaim(sender);break;
 case 'jobReport':data=await jobReport(m,sender);break;
 case 'status':data=await state();break;
 case 'details':data=await details();break;
 case 'verify':data=await queue(verifyConnection);break;
 case 'previewNames':data=await queue(previewNames);break;
 case 'migrateNames':data=await queue(()=>migrateNames(m));break;
 case 'storageStats':data=await storageStats();break;
 case 'clearSyncedCache':data=await queue(clearSyncedCache);break;
 case 'options':await chrome.runtime.openOptionsPage();data=true;break;
 case 'connect':data=await queue(()=>connect(m));await arm();await armDirtyIndex(dirtyIndexState(await chrome.storage.local.get(CLOUD_DIRTY_KEYS)));void queue(flush).catch(()=>{});break;
 case 'logout':data=await queue(disconnect);break;
 case 'reauthorize':data=await queue(reauthorize);break;
 case 'put':data=await queueWrite(()=>put(m));try{await arm();}catch(_){}requestImmediateSync();break;
 case 'deleteSlide':data=await queue(()=>deleteSlide(m));break;
 case 'loadNotes':data=await loadNotes(m.videoId);break;
 case 'saveNotes':data=await queue(()=>saveNotes(m));break;
 case 'listLocal':data=await listLocal(m.videoId);break;
 case 'list':data=await queue(()=>catalog(m.videoId));break;
 case 'get':data=await get(m);break;
 case 'index':data=await queue(index);break;
 case 'indexQuick':data=await queue(indexQuick);break;
 case 'historySnapshot':data=await historySnapshot();break;
 case 'historyUpsert':data=await queueWrite(()=>historyUpsert(m.rows));break;

 case 'rebuildIndex':data=await queue(rebuildIndex);break;
 case 'sync':data=await queue(flush);break;
 case 'syncNow':data=await queue(()=>flush(true,SYNC_NOW_BATCH));break;
 default:throw Error('Unsupported operation');}reply({ok:true,data});})().catch(e=>reply({ok:false,error:String(e.message||e).slice(0,240)}));return true;
});
