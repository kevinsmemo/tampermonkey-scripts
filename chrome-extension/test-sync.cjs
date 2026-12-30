// Guards: one bad video/image never starves others; global errors stop the batch; manual sync drains more.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{webcrypto}=require('node:crypto');
const ev=()=>({addListener(){}}),A='AAAAAAAAAAA',B='BBBBBBBBBBB';
function load(){
 const store={config:{root:'root',owner:'me',scope:'s'}};
 const chrome={storage:{local:{get:async k=>{const o={};for(const x of [k].flat())if(x in store)o[x]=store[x];return o;},set:async x=>Object.assign(store,x),remove:async k=>{for(const x of [k].flat())delete store[x];}}},
  alarms:{create:async()=>{},clear:async()=>{},get:async()=>null,onAlarm:ev()},identity:{},runtime:{getManifest:()=>({}),onStartup:ev(),onInstalled:ev(),onMessage:ev()},action:{onClicked:ev()},tabs:{onRemoved:ev(),onUpdated:ev()}};
 const ctx=vm.createContext({chrome,crypto:webcrypto,URL,URLSearchParams,Blob,AbortSignal,structuredClone,console,setTimeout,clearTimeout,atob,btoa,indexedDB:{}});
 ctx.importScripts=(...f)=>f.forEach(x=>vm.runInContext(fs.readFileSync(__dirname+'/'+x,'utf8'),ctx));
 vm.runInContext(fs.readFileSync(__dirname+'/worker.js','utf8'),ctx);
 ctx.auth=async()=>'t';ctx.checkRoot=async()=>({});
 return {ctx,store};
}
const http=status=>Object.assign(Error('Google Drive HTTP '+status),{status});
function queueOf(items,{dir=()=>{},up=()=>{}}={}){
 const e=load(),q=items.map(([videoId,name])=>({videoId,name,title:'片名'+videoId[0],state:'pending'}));e.q=q;e.dirCalls=[];e.tried=[];
 e.ctx.records=async()=>[...q];e.ctx.pendingCount=async()=>q.length;
 e.ctx.ensureVideoDir=async(t,c,v)=>{e.dirCalls.push(v);dir(v);return 'd';};
 e.ctx.uploadOne=async(t,c,r)=>{e.tried.push(r.name);up(r);q.splice(q.indexOf(r),1);};
 return e;
}
const many=(v,n)=>Array.from({length:n},(_,i)=>[v,v[0]+i]);
async function meetingDeletion(){
 const {ctx}=load();
 const id=webcrypto.randomUUID();
 const images=[1,2,3].map(number=>({number,id,slideId:webcrypto.randomUUID(),name:'00-00-00-00'+number+'.png',data:new Blob([String(number)])}));
 const rows=images.map(item=>({key:item.name,timestampMs:item.number,slideId:item.slideId,
   state:item.number===3?'pending':'cloud',driveId:item.number===3?'':'file'+item.number}));
 const files=rows.slice(0,2).map(row=>({id:row.driveId,appProperties:{slideId:row.slideId},
   name:row.key,parents:['folder'],mimeType:'image/png',trashed:false}));
 files.push({...files[0],id:'unrelated',appProperties:{slideId:webcrypto.randomUUID()}});
 // Earlier meeting archives only had the original PNG and timestamp.
 delete images[0].slideId;
 ctx.read=async(store,key)=>images.find(image=>image.name===key)?.data;
 ctx.videoDirs=async()=>['folder'];
 ctx.children=async()=>files;
 ctx.records=async()=>rows;
 ctx.markIndexDirty=ctx.reconcileAlarm=async()=>{};
 let removed=false,offline=true;
 const deleted=[];
 ctx.tx=async(stores,mode,fn)=>fn({objectStore:store=>({delete:key=>{if(store==='meta')deleted.push(key);}})},()=>{});
 Object.assign(vm.runInContext('meetingArchive',ctx),{images:async()=>images,remove:async()=>{removed=true;}});
 const patches=[];
 ctx.json=async(token,path,options)=>{
   const file=files.find(item=>path.startsWith('/files/'+item.id+'?'));
   if(options){
     assert.equal(options.method,'PATCH');
     assert.equal(JSON.parse(options.body).trashed,true);
     if(offline&&file.id==='file2')throw Error('offline');
     patches.push(file.id);
     file.trashed=true;
   }
   return file;
 };
 const request={id,numbers:[1,2,3]};
 await assert.rejects(ctx.deleteMeetingImages({...request,numbers:[1]}),/已變更/);
 await assert.rejects(ctx.deleteMeetingImages(request),/offline/);
 assert.equal(removed,false);
 assert.deepEqual(deleted,[]);
 offline=false;
 const result=await ctx.deleteMeetingImages(request);
 assert.equal(result.pending,1);
 assert.deepEqual(patches,['file1','file2']);
 assert.equal(files[2].trashed,false);
 assert.equal(removed,true);
 assert.deepEqual(deleted,rows.map(row=>row.key));
 console.log('PASS: meeting deletion, legacy identity, same-name isolation, stale snapshot, partial failure, retry and pending cancellation');
}
(async()=>{
 await meetingDeletion();
 {const e=queueOf([...many(A,10),...many(B,3)],{dir:v=>{if(v===A)throw Error('資料夾衝突');}});const s=await e.ctx.flush();
  assert.equal(s.pending,10);assert.deepEqual(e.dirCalls,[A,B]);assert.equal(s.syncErrorKind,'video');assert.match(s.syncError,/片名A.*資料夾衝突/);assert.equal(s.lastUploadCount,3);assert.equal(s.checkError,'');
  assert.deepEqual([...e.store.indexDirtyIds],[B]);}
 {const e=queueOf(many(A,4),{up:r=>{if(r.name==='A0')throw Error('找不到離線原圖');}});const s=await e.ctx.flush();assert.equal(s.pending,1);assert.equal(s.syncErrorKind,'video');}
 for(const err of [http(401),http(403),http(429),http(503),Object.assign(Error('x'),{name:'TimeoutError'}),new TypeError('Failed to fetch')]){
  const e=queueOf([...many(A,2),...many(B,2)],{up:()=>{throw err;}});const s=await e.ctx.flush();assert.equal(e.tried.length,1,String(err));assert.equal(s.pending,4);assert.equal(s.syncErrorKind,'global');}
 {const e=queueOf([...many(A,3),...many(B,1)],{up:r=>{if(r.videoId===A)throw http(404);}});await e.ctx.flush();assert.deepEqual(e.tried,['A0','B0']);}
 {const e=queueOf(many(A,40));let s=await e.ctx.flush();assert.equal(s.pending,35);s=await e.ctx.flush(true,30);assert.equal(s.pending,5);s=await e.ctx.flush();assert.equal(s.pending,0);assert.equal(s.syncError,'');}
 {const e=load();Object.assign(e.store,{indexDirtyIds:[A,B],indexDirtyFirstAt:1,indexDirtyLastAt:1});let saved=0,out;
  e.ctx.records=async()=>[];e.ctx.pendingCount=async()=>0;e.ctx.children=async()=>[];
  e.ctx.loadRootIndex=async()=>({videos:[{videoId:A,title:'old',count:7,folderId:'fa',updatedAt:1}]});e.ctx.saveRootIndex=async(t,c,d)=>{saved++;out=d;};
  e.ctx.allVideoFolders=async(t,c,v)=>{if(v===A)throw Error('衝突');return [{id:'fb',name:'B'}];};
  await e.ctx.syncCloudIndex();assert.equal(saved,1);assert.deepEqual([...out.videos].map(v=>[v.videoId,v.count]),[[A,7],[B,0]]);
  assert.deepEqual([...e.store.indexDirtyIds],[A]);assert.ok(e.store.indexRetryAt>Date.now());assert.equal(e.store.syncHealth.indexError,'衝突');
  e.store.indexDirtyIds=[A,B];e.store.indexDirtyFirstAt=e.store.indexDirtyLastAt=1;e.store.indexRetryAt=0;
  e.ctx.allVideoFolders=async()=>{throw http(503);};await e.ctx.syncCloudIndex();assert.equal(saved,1);assert.deepEqual([...e.store.indexDirtyIds],[A,B]);}
 // Keep time deterministic at the exact boundary and exercise both checks before PATCH.
 {
  const {ctx,store}=load(),week=7*86400000,folderId='folder123456';
  let now=1700000000000,patches=0,reads=0,pending=false,page={files:[]};
  ctx.Date=class extends Date{static now(){return now;}};
  store.config.scope='https://www.googleapis.com/auth/drive';
  const row={videoId:A,count:0,folderId};
  const dir={id:folderId,mimeType:'application/vnd.google-apps.folder',ownedByMe:true,shared:false,
   trashed:false,parents:['root'],appProperties:{youtubeVideoId:A},modifiedTime:new Date(now).toISOString()};
  ctx.loadRootIndex=async()=>({videos:[row]});
  ctx.records=async()=>pending?[{state:'pending'}]:[];
  ctx.json=async(t,path,opts)=>{
   if(opts){
    assert.equal(opts.method,'PATCH');assert.deepEqual(JSON.parse(opts.body),{trashed:true});
    assert.equal(path,'/files/'+folderId+'?fields=id,trashed');
    assert.deepEqual([...store.indexDirtyIds],[A]);patches++;return {id:folderId,trashed:true};
   }
   if(path.startsWith('/files?')){reads++;return page;}
   return dir;
  };
  const run=()=>ctx.cleanEmptyFolders();
  await run();now+=week;await run();assert.equal(patches,0);
  now++;pending=true;await run();pending=false;await run();
  assert.equal(patches,0);
  for(const blocked of [{files:[{id:'note'}]},{files:[],nextPageToken:'more'},{files:[],incompleteSearch:true},{}]){
   now+=week+1;page=blocked;await run();page={files:[]};await run();assert.equal(patches,0);
  }
  for(const change of [{shared:true},{ownedByMe:false},{parents:['other']},{appProperties:{youtubeVideoId:B}},{trashed:true}]){
   const original={...dir};now+=week+1;Object.assign(dir,change);await run();Object.assign(dir,original);await run();assert.equal(patches,0);
  }
  now+=week+1;dir.modifiedTime=new Date(now).toISOString();await run();assert.equal(patches,0);
  now+=week+1;const initial=reads;
  ctx.records=async()=>reads===initial+2?[{state:'pending'}]:[];
  await run();assert.equal(patches,0);
  await run();now+=week+1;await run();assert.equal(patches,1);
  assert.equal(Object.keys(store.emptySince).length,0);
  console.log('PASS: seven-day grace, child files, incomplete lists, identity, ownership, pending race and trash reconciliation');
 }
 console.log('PASS: bad video/image isolated, folder tested once, global errors stop, 404 rechecks, batch limits, index isolated');
})().catch(e=>{console.error(e);process.exitCode=1;});
