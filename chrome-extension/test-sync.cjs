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
(async()=>{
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
 console.log('PASS: bad video/image isolated, folder tested once, global errors stop, 404 rechecks, batch limits, index isolated');
})().catch(e=>{console.error(e);process.exitCode=1;});
