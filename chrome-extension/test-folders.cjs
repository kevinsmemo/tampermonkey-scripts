// Guards: deleted folders are recreated; moved/mismatched folders and API errors never create one.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{webcrypto}=require('node:crypto');
const VID='AAAAAAAAAAA',ROOT='root_folder_1',OLD='old_folder_1',FOLDER='application/vnd.google-apps.folder';
const ev=()=>({addListener(){}});
function load(reply,{dirty=false,pending=false}={}){
 const posts=[],saved=[],store={config:{root:ROOT,owner:'me',scope:'s',rootName:'R'},...(dirty?{indexDirtyIds:[VID],indexDirtyFirstAt:1,indexDirtyLastAt:1}:{})};
 const chrome={storage:{local:{get:async k=>{const o={};for(const x of [k].flat())if(x in store)o[x]=store[x];return o;},set:async x=>Object.assign(store,x),remove:async k=>{for(const x of [k].flat())delete store[x];}}},
  alarms:{create:async()=>{},clear:async()=>{},get:async()=>null,onAlarm:ev()},identity:{getAuthToken:async()=>'tok',removeCachedAuthToken:async()=>{}},
  runtime:{getManifest:()=>({oauth2:{client_id:'x'}}),onStartup:ev(),onInstalled:ev(),onMessage:ev(),onConnect:ev()},action:{onClicked:ev()},tabs:{onRemoved:ev(),onUpdated:ev()}};
 const res=(b,status=200)=>new Response(typeof b==='string'?b:JSON.stringify(b),{status});
 const index={schema_version:1,root_id:ROOT,generated_at:1,videos:[{videoId:VID,title:'T',count:1,folderId:OLD,updatedAt:1}]};
 const fetch=async(url,o={})=>{
  const u=new URL(url),p=u.pathname,m=o.method||'GET';
  if(p.startsWith('/upload/')){saved.push(o.body instanceof Blob?await o.body.text():o.body);return res({id:'idx'+(saved.length-1),name:'x'});}
  if(m==='POST'){const b=JSON.parse(o.body);posts.push(b);return res({id:'new_folder_1',...b});}
  if(p.endsWith('/about'))return res({user:{permissionId:'me'}});
  if(p.endsWith('/files')){const q=u.searchParams.get('q');
   if(q.includes("name = 'index.json'"))return res({files:[{id:'idx0',name:'index.json',mimeType:'application/json',size:'100',parents:[ROOT]}]});
   if(q.includes("name = 'INDEX.md'"))return res({files:[{id:'idx1',name:'INDEX.md',mimeType:'text/markdown',size:'100',parents:[ROOT]}]});
   return res({files:[]});}
  if(p.endsWith('/idx0'))return res(index);
  if(p.endsWith('/'+ROOT))return res({id:ROOT,name:'R',mimeType:FOLDER,trashed:false});
  if(p.endsWith('/'+OLD))return res(reply.body||{},reply.status||200);
  throw Error('unexpected '+m+' '+url);
 };
 const ctx=vm.createContext({chrome,crypto:webcrypto,fetch,URL,URLSearchParams,Blob,Response,AbortSignal,structuredClone,console,setTimeout,clearTimeout,atob,btoa,TextEncoder,TextDecoder,indexedDB:{}});
 ctx.self=ctx;ctx.globalThis=ctx;ctx.importScripts=(...f)=>f.forEach(x=>vm.runInContext(fs.readFileSync(__dirname+'/'+x,'utf8'),ctx));
 vm.runInContext(fs.readFileSync(__dirname+'/worker.js','utf8'),ctx);
 // IndexedDB is not under test.
 ctx.records=async i=>pending&&i==='state'?[{videoId:VID}]:[];
 return {ctx,posts,saved,store,c:store.config};
}
const meta=x=>({body:{id:OLD,name:'T',mimeType:FOLDER,parents:[ROOT],trashed:false,...x}});
(async()=>{
 for(const [label,r] of [['trashed',meta({trashed:true})],['404',{status:404}]]){
  const e=load(r);assert.equal(await e.ctx.ensureVideoDir('t',e.c,VID,'T'),'new_folder_1',label);
  assert.equal(e.posts.length,1);assert.deepEqual(e.posts[0].parents,[ROOT]);assert.equal(e.posts[0].appProperties.youtubeVideoId,VID);
 }
 for(const [label,r,re] of [['moved',meta({parents:['elsewhere']}),/已移動或辨識衝突/],['mismatch',meta({appProperties:{youtubeVideoId:'BBBBBBBBBBB'}}),/已移動或辨識衝突/],['403',{status:403},/HTTP 403/],['500',{status:500},/HTTP 500/]]){
  const e=load(r);await assert.rejects(e.ctx.ensureVideoDir('t',e.c,VID,'T'),re,label);assert.equal(e.posts.length,0,label);
 }
 {const e=load(meta({appProperties:{youtubeVideoId:VID}}));assert.equal(await e.ctx.ensureVideoDir('t',e.c,VID,'T'),OLD);assert.equal(e.posts.length,0);}
 for(const pending of [false,true]){
  const e=load(meta({trashed:true}),{dirty:true,pending});await e.ctx.syncCloudIndex();
  assert.equal(e.store.syncHealth.indexError,'');assert.deepEqual(JSON.parse(e.saved[0]).videos,[]);
  assert.equal(!!e.store.indexDirtyIds,pending);
 }
 console.log('PASS: trashed/404 recreate, healthy reuse, moved/mismatch/403/500 stop without creating, stale index row removed, pending ID kept dirty');
})().catch(e=>{console.error(e);process.exitCode=1;});
