// Real Chromium DOM/iframe regression using synthetic loopback pages.
// GM APIs are stubs; this is not an installed Tampermonkey acceptance test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const source=readFileSync(new URL('../scripts/page-video-downloader.user.js',import.meta.url),'utf8');
const chrome=process.env.PVD_CHROME||['google-chrome','chromium','chromium-browser'].find(x=>spawnSync(x,['--version'],{stdio:'ignore'}).status===0);
async function until(fn,label,ms=15000){
  const end=Date.now()+ms;let last;
  while(Date.now()<end){try{const v=await fn();if(v)return v;}catch(e){last=e;}await sleep(100);}
  throw Error('Timed out: '+label+(last?' ('+last.message+')':''));
}
async function listen(handler){
  const server=createServer(handler);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {server,origin:'http://127.0.0.1:'+server.address().port};
}
const html=(res,body)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(body);};
function apiStub(top,approved,owned=[]){
  return '<script>let approvals='+JSON.stringify(approved)+';const listeners=new Map();'+
    'let owned='+JSON.stringify(owned)+';window.unsafeWindow=window;window.GM_getValue=(k,d)=>k==="pvd-enabled-origins-v1"?'+JSON.stringify([top])+':k==="pvd-approved-frames-v1"?approvals:k==="pvd-owned-discovery-v1"?owned:d;'+
    'window.GM_setValue=()=>{};window.GM_registerMenuCommand=()=>{};window.GM_download=()=>{throw Error("Unexpected download")};'+
    'window.GM_addValueChangeListener=(k,f)=>{listeners.set(k,f);return listeners.size};'+
    'window.revokeOwnedForTest=()=>{owned=[];listeners.get("pvd-owned-discovery-v1")?.()};window.revokeForTest=()=>{approvals=[];listeners.get("pvd-approved-frames-v1")?.()};</script>';
}
const probe='<script>function controls(){return [...document.querySelectorAll("[data-pvd-control]")].filter(x=>!x.hidden&&x.style.transform.startsWith("translate3d(")).length}'+
  'window.addEventListener("message",e=>{if(e.source!==parent)return;if(e.data==="revoke")window.revokeForTest();if(e.data==="inspect"||e.data==="revoke")parent.postMessage({testFixture:true,controls:controls()}, "*")});</script>';
function child(res,top,approved,playlist){
  const cors=playlist?
    '<script>window.prompt=message=>{parent.postMessage({fixturePrompt:message},"*");return null};'+
    'document.querySelector("video").src=URL.createObjectURL(new MediaSource());'+
    'fetch('+JSON.stringify(playlist)+').then(response=>response.text()).then(text=>parent.postMessage({fixtureBody:text},"*"));</script>':'';
  html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top,approved,playlist?approved:[])+
    '<script src="/pvd.js"></script><style>body{margin:0}video{display:block;width:280px;height:160px;background:#555}</style><body><video></video>'+probe+cors);
}
function sendJS(res){
  res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store'});
  res.end(source);
}
function cdp(socket){
  let seq=0;const pending=new Map();
  socket.addEventListener('message',e=>{
    const msg=JSON.parse(e.data);const task=pending.get(msg.id);
    if(task){pending.delete(msg.id);msg.error?task.reject(Error(msg.error.message)):task.resolve(msg.result);}
  });
  return (method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));
  });
}
function findNode(node,predicate){
  if(predicate(node))return node;
  for(const child of [...(node.children||[]),...(node.shadowRoots||[]),...(node.contentDocument?[node.contentDocument]:[])]){
    const match=findNode(child,predicate);
    if(match)return match;
  }
}
test('Chromium: frame authorization, revocation and missing download button reproduction', {timeout:90000,skip:!chrome&&process.env.PVD_REQUIRE_BROWSER!=='1'}, async()=>{
  assert.ok(chrome,'Chromium/Chrome is required');
  let top,player,denied,proc,socket;
  const profile=mkdtempSync(join(tmpdir(),'pvd-chromium-'));
  try{
    player=await listen((req,res)=>{
      if(req.url==='/pvd.js')return sendJS(res);
      return child(res,top.origin,[[top.origin,player.origin]],req.url==='/cors-child'?top.origin+'/cross-manifest?format=hls-fixture':null);
    });
    denied=await listen((req,res)=>req.url==='/pvd.js'?sendJS(res):child(res,top.origin,[[top.origin,player.origin]]));
    top=await listen((req,res)=>{
      if(req.url==='/pvd.js')return sendJS(res);
      if(req.url==='/same')return child(res,top.origin,[[top.origin,player.origin]]);
      if(req.url==='/setup'){
        return html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top.origin,[])+
          '<script>window.setupWrites={};window.GM_setValue=(key,value)=>{window.setupWrites[key]=value};'+
          'window.alert=()=>{};window.confirm=()=>window.acceptSetup===true;'+
          'window.prompt=(message,initial)=>{window.lastPrompt={message,initial};return initial};</script>'+
          '<script src="/pvd.js"></script><body>'+
          '<iframe src="'+denied.origin+'/child" width="320" height="180"></iframe>');
      }
      if(req.url==='/cors'){
        return html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top.origin,[[top.origin,player.origin]])+
          '<script>window.addEventListener("message",event=>{if(event.origin!=='+JSON.stringify(player.origin)+')return;'+
          'if(event.data?.fixturePrompt)window.corsPrompt=event.data.fixturePrompt;if(event.data?.fixtureBody)window.corsBody=event.data.fixtureBody});</script>'+
          '<script src="/pvd.js"></script><body><iframe src="'+player.origin+'/cors-child" width="320" height="180"></iframe>');
      }
      if(req.url==='/repro'||req.url==='/fixed'){
        // No video element: a real successful page fetch without a player.
        return html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top.origin,[],req.url==='/fixed'?[[top.origin,top.origin]]:[])+
          '<script>window.alert=msg=>{window.lastDiagnostic=String(msg)};window.prompt=msg=>{window.lastPrompt=String(msg);return null};window.originalText=Response.prototype.text;</script>'+
          '<script src="/pvd.js"></script><body><main>Owned fixture without HTML5 video</main>'+
          (req.url==='/fixed'?'<iframe title="Unrelated frame" src="about:blank"></iframe>':'')+
          '<script>window.fixtureReady=(async()=>{const names=["/fixture.m3u8","/opaque-manifest"];window.fetchedBodies=await Promise.all(names.map(async name=>{const r=await fetch(name);if(!r.ok)throw Error("fixture");return r.text()}));return true})();</script>');
      }
      if(req.url==='/fixture.m3u8'||req.url==='/opaque-manifest'||req.url==='/cross-manifest?format=hls-fixture'){
        const headers={'content-type':req.url==='/fixture.m3u8'?'application/vnd.apple.mpegurl':'text/plain','cache-control':'no-store'};
        if(req.url.startsWith('/cross-manifest'))headers['access-control-allow-origin']=player.origin;
        res.writeHead(200,headers);
        return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nowned-segment.ts\n#EXT-X-ENDLIST\n');
      }
      const approved=[[top.origin,player.origin]];
      html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top.origin,approved)+
        '<script src="/pvd.js"></script><style>iframe{display:block;width:320px;height:180px;border:0;margin:2px}</style><body>'+
        '<iframe id="same" src="/same"></iframe><iframe id="allowed" src="'+player.origin+'/child"></iframe>'+
        '<iframe id="denied" src="'+denied.origin+'/child"></iframe>'+
        '<iframe id="opaque" sandbox="allow-scripts" src="'+player.origin+'/child"></iframe>'+
        '<script>window.reports={};window.addEventListener("message",e=>{if(!e.data?.testFixture)return;for(const id of ["same","allowed","denied","opaque"]){const f=document.getElementById(id);if(e.source===f.contentWindow)reports[id]=e.data.controls}});'+
        'window.inspectFrames=()=>{for(const f of document.querySelectorAll("iframe"))f.contentWindow.postMessage("inspect","*");return reports};</script>');
    });
    proc=spawn(chrome,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--window-size=1000,1000','--remote-debugging-port=0','--user-data-dir='+profile,top.origin+'/'],{stdio:'ignore'});
    const portFile=join(profile,'DevToolsActivePort');
    const port=await until(()=>existsSync(portFile)&&readFileSync(portFile,'utf8').split('\n')[0],'DevTools port');
    const target=await until(async()=>{const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();return tabs.find(t=>t.type==='page'&&t.url.startsWith(top.origin));},'fixture tab');
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
    const send=cdp(socket);
    const evaluate=async expression=>{const v=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(v.exceptionDetails)throw Error(v.exceptionDetails.text);return v.result.value;};
    async function clickAt({x,y}){
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
    }
    async function clickNode(predicate,label){
      const node=await until(async()=>findNode((await send('DOM.getDocument',{depth:-1,pierce:true})).root,predicate),label);
      const {model}=await send('DOM.getBoxModel',{nodeId:node.nodeId});
      const quad=model.border;
      await clickAt({x:(quad[0]+quad[4])/2,y:(quad[1]+quad[5])/2});
    }
    const report=await until(async()=>{
      const data=await evaluate('window.inspectFrames?.()');
      return data&&data.same===1&&data.allowed===1&&data.denied===0&&data.opaque===0?data:false;
    },'one control per allowed document and none in denied/opaque documents');
    assert.deepEqual(report,{same:1,allowed:1,denied:0,opaque:0});
    assert.equal(await evaluate('(()=>{try{return !!document.getElementById("allowed").contentDocument?.body}catch{return false}})()'),false,'parent cannot read cross-origin DOM');
    await evaluate('delete reports.allowed;document.getElementById("allowed").contentWindow.postMessage("revoke","*")');
    await until(async()=>{const data=await evaluate('window.inspectFrames()');return data.allowed===0&&data.same===1;},'revocation removes independent control without touching same-origin control');

    // Reproduce the missing download button independently of iframe approval.
    await send('Page.navigate',{url:top.origin+'/repro'});
    await until(async()=>await evaluate('location.pathname==="/repro"&&window.fetchedBodies?.length===2'),'both owned playlists fetched');
    const resources=await until(async()=>{
      const items=await evaluate('performance.getEntriesByType("resource").filter(x=>/fixture\\.m3u8$|opaque-manifest$/.test(x.name)).map(x=>({path:new URL(x.name).pathname,mime:x.contentType||"",status:x.responseStatus}))');
      return items?.length===2?items:false;
    },'both resource timing entries present');
    assert.ok((await evaluate('window.fetchedBodies')).every(x=>x.startsWith('#EXTM3U')));
    const point=await until(async()=>await evaluate('(()=>{const controls=[...document.querySelectorAll("[data-pvd-control]")].filter(x=>!x.hidden);if(controls.length!==1)return null;const h=controls[0];if(h.style.transform.startsWith("translate3d("))return null;const r=h.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()'),'only fallback diagnostic button present');
    assert.equal(await evaluate('document.querySelectorAll("video").length'),0);
    await clickAt(point);
    const diagnostic=await until(async()=>await evaluate('window.lastDiagnostic'),'click fallback and collect diagnostic');
    assert.match(diagnostic,/可讀取影片：0；顯示按鈕：0/);
    assert.match(diagnostic,/文件候選 HLS：1；DASH：0/);
    console.log('REPRO: both playlist bodies start with #EXTM3U, yet only one is detected and no download control is shown.');
    console.log('REPRO_RESOURCE_METADATA: '+JSON.stringify(resources));
    console.log('REPRO_DIAGNOSTIC: '+diagnostic.replace(/\n/g,' | '));
    assert.equal(await evaluate('Response.prototype.text===window.originalText'),true,'default does not patch the page');
    await send('Page.navigate',{url:top.origin+'/fixed'});
    await until(async()=>await evaluate('location.pathname==="/fixed"&&window.fetchedBodies?.length===2'),'authorized page fetches both manifests');
    assert.equal(await evaluate('document.querySelectorAll("iframe").length'),1);
    const fixedPoint=await until(async()=>await evaluate('(()=>{const h=document.querySelector("[data-pvd-mode=manifest]");if(!h)return null;const r=h.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()'),'standalone HLS control appears despite unrelated iframe');
    await clickAt(fixedPoint);
    const choices=await until(async()=>await evaluate('window.lastPrompt'),'standalone selection opens');
    assert.match(choices,/\/fixture\.m3u8/);
    assert.match(choices,/\/opaque-manifest/);
    assert.equal(await evaluate('Response.prototype.text===window.originalText'),false);
    await evaluate('window.revokeOwnedForTest()');
    await until(async()=>await evaluate('!!document.querySelector("[data-pvd-mode=diagnostic]")&&Response.prototype.text===window.originalText'),'opt-out restores diagnostic and original API');
    console.log('FIX: both owned playlists recognized; independent download selection visible; opt-out restored native API.');
    await send('Page.navigate',{url:top.origin+'/setup'});
    await until(async()=>await evaluate('location.pathname==="/setup"&&document.querySelector("iframe")?.getBoundingClientRect().width>0'),'unapproved player is visible');
    const setupPoint=await until(async()=>await evaluate('(()=>{const h=document.querySelector("[data-pvd-mode=frame-setup]");if(!h)return null;const r=h.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()'),'unapproved visible player offers setup');
    await clickAt(setupPoint);
    const setupPrompt=await until(async()=>await evaluate('window.lastPrompt'),'setup opens authorization prompt');
    assert.ok(setupPrompt.message.includes(denied.origin));
    assert.equal(setupPrompt.initial,denied.origin,'single visible origin is preselected');
    assert.deepEqual(await evaluate('window.setupWrites'),{},'cancelled confirmation leaves preferences untouched');
    await evaluate('window.acceptSetup=true');
    await clickAt(setupPoint);
    assert.deepEqual(await evaluate('window.setupWrites'),{
      'pvd-owned-discovery-v1':[[top.origin,denied.origin]],
      'pvd-approved-frames-v1':[[top.origin,denied.origin]],
    });
    await send('Page.navigate',{url:top.origin+'/cors'});
    await until(async()=>await evaluate('window.corsBody?.startsWith("#EXTM3U")'),'approved player reads cross-origin text playlist');
    await clickNode(node=>node.nodeName==='BUTTON'&&node.attributes?.includes('trigger'),'video download control in the player');
    await clickNode(node=>node.nodeName==='BUTTON'&&findNode(node,item=>item.nodeValue==='手動確認 HLS 來源'),'HLS candidate menu action');
    const corsPrompt=await until(async()=>await evaluate('window.corsPrompt'),'CORS playlist appears among player candidates');
    assert.ok(corsPrompt.includes(top.origin+'/cross-manifest'));
    assert.doesNotMatch(corsPrompt,/\?format=|hls-fixture/);
  }finally{
    socket?.close();if(proc){proc.kill('SIGTERM');await Promise.race([new Promise(resolve=>proc.once('exit',resolve)),sleep(1500)]);if(proc.exitCode===null)proc.kill('SIGKILL');}
    for(const item of [top,player,denied])if(item)await new Promise(resolve=>item.server.close(resolve));
    rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200});
  }
});
