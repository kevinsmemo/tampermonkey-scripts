// Guards the public build: login asks for drive.file only, creates or finds its own folder,
// and never sends pending images to another account. Run after build.mjs.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{webcrypto}=require('node:crypto');
const D=__dirname+'/dist/',FOLDER='application/vnd.google-apps.folder',NAME=JSON.parse(fs.readFileSync(__dirname+'/config.json')).name,ev=()=>({addListener(){}});
function load({who='me',folders=[],store={},pending=0,dead=[]}={}){
 const scopes=[],posts=[],queries=[];
 const chrome={storage:{local:{get:async k=>{const o={};for(const x of [k].flat())if(x in store)o[x]=store[x];return o;},set:async x=>Object.assign(store,x),remove:async k=>{for(const x of [k].flat())delete store[x];}}},
  alarms:{create:async()=>{},clear:async()=>{},get:async()=>null,onAlarm:ev()},identity:{getAuthToken:async o=>{scopes.push(...o.scopes);return {token:'t',grantedScopes:o.scopes};},removeCachedAuthToken:async()=>{},clearAllCachedAuthTokens:async()=>{}},
  runtime:{getManifest:()=>({oauth2:{client_id:'x'}}),onStartup:ev(),onInstalled:ev(),onMessage:ev(),onConnect:ev()},action:{onClicked:ev()},tabs:{onRemoved:ev(),onUpdated:ev()}};
 const res=(b,status=200)=>new Response(JSON.stringify(b),{status}),all=[...folders];
 const fetch=async(url,o={})=>{const u=new URL(url),p=u.pathname;
  if(o.method==='POST'){const b=JSON.parse(o.body);posts.push(b);const f={id:'created_folder',trashed:false,...b};all.push(f);return res(f);}
  if(p.endsWith('/about'))return res({user:{permissionId:who}});
  if(p.endsWith('/files')){const q=u.searchParams.get('q');queries.push(q);return res({files:q.includes("name = '"+NAME+"'")?all.filter(f=>f.name===NAME&&!f.trashed):[]});}
  const id=p.split('/').pop(),f=all.find(x=>x.id===id);return f&&!dead.includes(id)?res({trashed:false,...f}):res({},404);};
 const ctx=vm.createContext({chrome,crypto:webcrypto,fetch,URL,URLSearchParams,Blob,Response,AbortSignal,structuredClone,console,setTimeout,clearTimeout,atob,btoa,TextEncoder,TextDecoder,indexedDB:{}});
 ctx.self=ctx;ctx.globalThis=ctx;ctx.importScripts=(...f)=>f.forEach(x=>vm.runInContext(fs.readFileSync(D+x,'utf8'),ctx));
 vm.runInContext(fs.readFileSync(D+'worker.js','utf8'),ctx);ctx.pendingCount=async()=>pending;ctx.records=async()=>[];
 return {ctx,scopes,posts,store};
}
const dir=(id,x={})=>({id,name:NAME,mimeType:FOLDER,...x});
(async()=>{
 let e=load(),r=await e.ctx.connect({mode:'auto'});
 assert.equal(r.setupAction,'created');assert.equal(e.posts.length,1);assert.equal(e.posts[0].name,NAME);assert.equal(e.store.config.scope,'https://www.googleapis.com/auth/drive.file');
 await e.ctx.verifyConnection();await e.ctx.reauthorize();r=await e.ctx.connect({mode:'auto'});assert.equal(r.setupAction,'unchanged');assert.equal(e.posts.length,1);
 assert.deepEqual([...new Set(e.scopes)],['https://www.googleapis.com/auth/drive.file']);
 e=load({folders:[dir('my_folder_1')]});r=await e.ctx.connect({mode:'auto'});assert.equal(r.setupAction,'found');assert.equal(e.store.config.root,'my_folder_1');assert.equal(e.posts.length,0);
 e=load({folders:[dir('my_folder_1'),dir('my_folder_2')]});r=await e.ctx.connect({mode:'auto'});assert.equal(r.setupAction,'pickCandidate');assert.equal(r.candidates.length,2);assert.ok(!e.store.config);
 await e.ctx.connect({mode:'useVisible',folder:'my_folder_2'});assert.equal(e.store.config.root,'my_folder_2');
 // A renamed folder is still the same folder after logging out and in again.
 const prior={owner:'me',root:'my_folder_1',rootName:NAME,dirty:{indexDirtyIds:['AAAAAAAAAAA']}};
 e=load({folders:[dir('my_folder_1',{name:'課程'})],store:{previousDriveConnection:prior},pending:3});await e.ctx.connect({mode:'auto'});assert.equal(e.store.config.root,'my_folder_1');assert.equal(e.store.config.rootName,'課程');assert.deepEqual(e.store.indexDirtyIds,['AAAAAAAAAAA']);assert.equal(e.posts.length,0);
 for(const gone of [{folders:[dir('my_folder_1',{trashed:true})]},{folders:[]}]){e=load({...gone,store:{previousDriveConnection:prior},pending:3});r=await e.ctx.connect({mode:'auto'});assert.equal(r.setupAction,'created');assert.ok(!e.store.indexDirtyIds);}
 e=load({who:'other',store:{previousDriveConnection:prior},pending:1});await assert.rejects(e.ctx.connect({mode:'auto'}),/原帳號/);assert.equal(e.posts.length,0);
 e=load({who:'other',store:{config:{owner:'me',root:'my_folder_1'}}});await assert.rejects(e.ctx.connect({mode:'auto'}),/另一個 Google 帳號/);
 const m=JSON.parse(fs.readFileSync(D+'manifest.json'));assert.ok(!m.key&&!m.optional_host_permissions);assert.deepEqual(m.host_permissions,['https://www.googleapis.com/*']);
 // Settings summary: logged-out users keep seeing reclaimable cache and never a false "no images".
 const src=fs.readFileSync(D+'options.js','utf8'),i=src.indexOf('function drawStorage'),el={},c=vm.createContext({snapshot:{connected:false},lastStats:null,$:()=>el,formatBytes:n=>n+' B'});
 vm.runInContext(src.slice(i,src.indexOf('\n}',i)+2),c);
 const say=(connected,x)=>{c.snapshot={connected};c.drawStorage({totalMeta:0,pendingCount:0,pendingBytes:0,cachedCloudCount:0,cachedCloudBytes:0,...x});return el.textContent;};
 assert.equal(say(false,{}),'還沒有圖片');assert.match(say(false,{totalMeta:4,cachedCloudCount:4,cachedCloudBytes:9}),/4 張已同步，可安全清理/);
 assert.match(say(false,{totalMeta:5,pendingCount:2,cachedCloudCount:3}),/2 張圖片只存在這台電腦.*3 張已同步/);assert.equal(say(false,{totalMeta:4}),'沒有可清理的圖片');assert.match(say(true,{totalMeta:2,pendingCount:2}),/2 張待上傳/);
 console.log('PASS: drive.file only, folder created/found/picked, renamed folder kept, deleted folder recreated, other account blocked');
})().catch(e=>{console.error(e);process.exitCode=1;});
