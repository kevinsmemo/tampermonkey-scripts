'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ev={addListener(){}};
const ctx=vm.createContext({chrome:{alarms:{onAlarm:ev},runtime:{onInstalled:ev,onStartup:ev}},
 URLSearchParams,console,LIMIT:24000000,ID:/^[\w-]{11}$/,FOLDER:'folder',VIDEO_KEY:'youtubeVideoId',
 qstr:x=>"'"+x+"'",mimeForName:()=> 'image/png'});
const worker=fs.readFileSync(__dirname+'/worker.js','utf8');
vm.runInContext(worker.slice(worker.indexOf('const LEGACY_NAME='),worker.indexOf('function validSlideName')),ctx);
vm.runInContext(fs.readFileSync(__dirname+'/daily-slides.js','utf8'),ctx);
const c={root:vm.runInContext('DAILY_ROOT',ctx)};
const req={channel:vm.runInContext('DAILY_CHANNEL',ctx),issued:Math.floor(Date.now()/1000),videoId:'abcdefghijk',folderId:'folder_123456',count:1};
const v={...req,title:'早晨財經速解讀'};
const dir={id:req.folderId,parents:[c.root],name:v.title,mimeType:'folder',ownedByMe:true,appProperties:{youtubeVideoId:req.videoId},permissions:[]};
const file={name:'00-04-06-936.png',id:'slide_123456789',mimeType:'image/png',size:'512',ownedByMe:true,parents:[dir.id],appProperties:{slideId:'12345678-1234-1234-1234-123456789012',timestampMs:'246936'}};
let calls=0;
ctx.loadRootIndex=async()=>({videos:[v]});
ctx.dailyMeta=async()=>dir;
ctx.dailyRead=async()=>req;
ctx.records=async()=>[];
ctx.json=async(t,path,opts)=>{
 if(!opts)return {files:[file]};
 assert.equal(path,'/files/'+dir.id+'/permissions?fields=id,type,role,allowFileDiscovery');
 assert.deepEqual(JSON.parse(opts.body),{type:'anyone',role:'reader',allowFileDiscovery:false});
 calls++;dir.permissions=[JSON.parse(opts.body)];
};
(async()=>{
 for(const invalid of [{channel:'other'},{folderId:c.root},{issued:0},{videoId:'wrong'}])
  assert.throws(()=>ctx.dailyTarget({...req,...invalid},{videos:[v]}));
 assert.throws(()=>ctx.dailyTarget(req,{videos:[v,v]}));
 assert.throws(()=>ctx.dailyTarget(req,{videos:[{...v,title:'會員限定'}]}));
 for(const invalid of [{name:'notes.json'},{mimeType:'folder'},{parents:[c.root]},{ownedByMe:false},{appProperties:{}}])
  assert.throws(()=>ctx.dailyImages([{...file,...invalid}],v));
 dir.appProperties.youtubeVideoId='other';
 await assert.rejects(ctx.dailyAccess('t',c,req));
 assert.equal(calls,0);
 dir.appProperties.youtubeVideoId=req.videoId;
 assert.equal((await ctx.dailyAccess('t',c,req)).files[file.name],file.id);
 await ctx.dailyAccess('t',c,req);
 assert.equal(calls,1);
 // Event-driven flush: dirty video in an active request triggers syncCloudIndex(true) once.
 let flushed=0,uploaded=null;
 ctx.config=async()=>({root:c.root,scope:'https://www.googleapis.com/auth/drive'});
 ctx.ALL_SCOPE='https://www.googleapis.com/auth/drive';
 ctx.auth=async()=>'t';
 ctx.dailyMeta=async(t,id)=>id===c.root?{id:c.root,ownedByMe:true,shared:false,trashed:false,mimeType:'folder'}:dir;
 ctx.dailyRead=async(t,cfg,name)=>name==='yutinghao-public-request.txt'?req:null;
 ctx.chrome.storage={local:{get:async()=>({indexDirtyIds:[req.videoId]})}};
 ctx.syncCloudIndex=async force=>{assert.equal(force,true);flushed++;};
 ctx.uploadTextFile=async(t,cfg,name,mime,body)=>{uploaded={name,body:JSON.parse(body)};};
 await ctx.dailyPoll();
 assert.equal(flushed,1);
 assert.equal(uploaded.name,'yutinghao-public-result.txt');
 assert.equal(uploaded.body.files[file.name],file.id);
 // Regression: namedIndexFile must accept text/plain for .txt handoff files and still reject mismatches.
 ctx.INDEX_NAME='index.json';
 vm.runInContext(worker.slice(worker.indexOf('async function namedIndexFile'),worker.indexOf('async function loadRootIndex')),ctx);
 let mockMime='text/plain';
 ctx.children=async()=>[{id:'handoff_1',mimeType:mockMime}];
 assert.equal((await ctx.namedIndexFile('t',c,'yutinghao-public-request.txt')).id,'handoff_1');
 assert.equal((await ctx.namedIndexFile('t',c,'yutinghao-public-result.txt','text/plain')).id,'handoff_1');
 mockMime='text/markdown';
 await assert.rejects(ctx.namedIndexFile('t',c,'yutinghao-public-request.txt'));
 assert.equal((await ctx.namedIndexFile('t',c,'INDEX.md')).id,'handoff_1');
 mockMime='application/json';
 assert.equal((await ctx.namedIndexFile('t',c,'index.json')).id,'handoff_1');
 // Batch mode: processes valid items and isolates per-item failures in a single poll.
 const batchReq={issued:req.issued,channel:req.channel,batch:[{videoId:req.videoId,folderId:req.folderId,count:req.count},{videoId:'bad_id',folderId:req.folderId,count:1}]};
 dir.permissions=[];
 ctx.dailyRead=async(t,cfg,name)=>name==='yutinghao-public-request.txt'?batchReq:null;
 ctx.chrome.storage={local:{get:async()=>({indexDirtyIds:[]})}};
 uploaded=null;
 await ctx.dailyPoll();
 assert.equal(uploaded.name,'yutinghao-public-result.txt');
 assert.equal(uploaded.body.batch.length,2);
 assert.equal(uploaded.body.batch[0].ok,true);
 assert.equal(uploaded.body.batch[0].files[file.name],file.id);
 assert.equal(uploaded.body.batch[1].ok,false);
 console.log('single episode ACL and rerun OK');
})().catch(e=>{console.error(e);process.exitCode=1;});

