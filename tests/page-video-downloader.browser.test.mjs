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
function apiStub(top){
  return '<script>const values=new Map(),listeners=new Map(),key="pvd-disabled-origins-v1";'+
    'window.unsafeWindow=window;window.GM_getValue=(k,d)=>values.has(k)?values.get(k):d;'+
    'window.GM_setValue=(k,v)=>{const old=values.get(k);values.set(k,v);listeners.get(k)?.(k,old,v,true)};'+
    'window.GM_registerMenuCommand=()=>{};window.GM_download=()=>{throw Error("Unexpected GM download")};'+
    'window.GM_addValueChangeListener=(k,f)=>{listeners.set(k,f);return listeners.size};'+
    'window.disableSiteForTest=()=>window.GM_setValue(key,['+JSON.stringify(top)+']);'+
    'window.originalText=Response.prototype.text;window.downloads=[];window.prompts=[];window.confirmations=[];window.alerts=[];'+
    'window.alert=msg=>window.alerts.push(String(msg));window.prompt=msg=>{window.prompts.push(String(msg));return "1"};'+
    'window.confirm=msg=>{window.confirmations.push(String(msg));return false};'+
    'const clickAnchor=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){'+
    'if(this.download&&this.href.startsWith("blob:"))window.downloads.push(this.download);else clickAnchor.call(this)};</script>';
}
const probe='<script>function controls(){return [...document.querySelectorAll("[data-pvd-control]")].filter(x=>!x.hidden&&x.style.transform.startsWith("translate3d(")).length}'+
  'window.addEventListener("message",e=>{if(e.source!==parent)return;if(e.data==="disable")window.disableSiteForTest();if(e.data==="inspect"||e.data==="disable")'+
  'parent.postMessage({testFixture:true,controls:controls(),restored:Response.prototype.text===originalText,downloads,prompts,confirmations,alerts},"*")});</script>';
function child(res,top,playlist){
  const cors=playlist?
    '<script>const video=document.querySelector("video");video.src=URL.createObjectURL(new MediaSource());'+
    'Object.defineProperty(video,"duration",{value:2784});'+
    'fetch('+JSON.stringify(playlist)+').then(response=>response.text()).then(text=>parent.postMessage({fixtureBody:text},"*"));</script>':'';
  html(res,'<!doctype html><meta charset="utf-8"><title>Embedded fixture</title>'+apiStub(top)+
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
test('Chromium: automatic frame and HLS discovery, download and site opt-out', {timeout:90000,skip:!chrome&&process.env.PVD_REQUIRE_BROWSER!=='1'}, async()=>{
  assert.ok(chrome,'Chromium/Chrome is required');
  let top,player,proc,socket,send;
  const requests=new Map();
  const profile=mkdtempSync(join(tmpdir(),'pvd-chromium-'));
  try{
    player=await listen((req,res)=>{
      if(req.url==='/pvd.js')return sendJS(res);
      const playlist=req.url==='/quality-child'?'/quality-master.m3u8':req.url==='/gap-child'?'/gap.m3u8':req.url==='/cors-child'?'/cross-manifest?format=hls-fixture':null;
      return child(res,top.origin,playlist?top.origin+playlist:null);
    });
    top=await listen((req,res)=>{
      requests.set(req.url,(requests.get(req.url)||0)+1);
      if(req.url==='/pvd.js')return sendJS(res);
      if(req.url==='/same')return child(res,top.origin);
      if(req.url==='/cors'||req.url==='/gaps'||req.url==='/qualities'){
        const childPath=req.url==='/qualities'?'/quality-child':req.url==='/gaps'?'/gap-child':'/cors-child';
        return html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top.origin)+
          '<script>window.addEventListener("message",event=>{if(event.origin!=='+JSON.stringify(player.origin)+')return;'+
          'if(event.data?.testFixture)window.playerReport=event.data;if(event.data?.fixtureBody)window.corsBody=event.data.fixtureBody});</script>'+
          '<script src="/pvd.js"></script><body><iframe id="player" src="'+player.origin+childPath+'" width="320" height="180"></iframe>');
      }
      if(req.url==='/gap.m3u8'||req.url==='/missing.png'||req.url==='/clear.ts'){
        res.writeHead(200,{'content-type':req.url==='/gap.m3u8'?'application/vnd.apple.mpegurl':'application/octet-stream',
          'cache-control':'no-store','access-control-allow-origin':player.origin});
        if(req.url==='/gap.m3u8')return res.end('#EXTM3U\n#EXTINF:2,\nmissing.png\n#EXTINF:2,\nclear.ts\n#EXT-X-ENDLIST\n');
        if(req.url==='/missing.png')return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64'));
        const packets=Buffer.alloc(376);packets[0]=packets[188]=0x47;return res.end(packets);
      }
      if(req.url==='/single'||req.url==='/multiple'){
        const names=req.url==='/single'?['/opaque-manifest']:['/fixture.m3u8','/opaque-manifest'];
        return html(res,'<!doctype html><meta charset="utf-8"><title>Standalone fixture</title>'+apiStub(top.origin)+
          '<script src="/pvd.js"></script><body><iframe title="Unrelated frame" src="about:blank"></iframe>'+
          '<script>Promise.all('+JSON.stringify(names)+'.map(async name=>{const r=await fetch(name);if(!r.ok)throw Error("fixture");return r.text()})).then(bodies=>window.fetchedBodies=bodies);</script>');
      }
      if(req.url==='/fixture.m3u8'||req.url==='/opaque-manifest'||req.url==='/cross-manifest?format=hls-fixture'){
        const headers={'content-type':req.url==='/fixture.m3u8'?'application/vnd.apple.mpegurl':'text/plain','cache-control':'no-store'};
        if(req.url.startsWith('/cross-manifest'))headers['access-control-allow-origin']=player.origin;
        res.writeHead(200,headers);
        return res.end('#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nfixture.m4s\n#EXT-X-ENDLIST\n');
      }
      if(/^\/quality-(?:master|high|low)\.m3u8$/.test(req.url)){
        res.writeHead(200,{'content-type':'application/vnd.apple.mpegurl','cache-control':'no-store','access-control-allow-origin':player.origin});
        if(req.url==='/quality-master.m3u8')return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1920x1080\nquality-high.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=1280x720\nquality-low.m3u8\n');
        return res.end('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nfixture.m4s\n#EXT-X-ENDLIST\n');
      }
      if(req.url==='/init.mp4'||req.url==='/fixture.m4s'){
        const types=req.url==='/init.mp4'?['ftyp','moov']:['moof','mdat'];
        // Minimal unencrypted boxes for validating download and export wiring.
        const boxes=Buffer.alloc(types.length*8);
        types.forEach((type,index)=>{boxes.writeUInt32BE(8,index*8);boxes.write(type,index*8+4);});
        res.writeHead(200,{'content-type':'video/mp4','cache-control':'no-store','access-control-allow-origin':player.origin});
        return res.end(boxes);
      }
      html(res,'<!doctype html><meta charset="utf-8">'+apiStub(top.origin)+
        '<script src="/pvd.js"></script><style>iframe{display:block;width:320px;height:180px;border:0;margin:2px}</style><body>'+
        '<iframe id="same" src="/same"></iframe><iframe id="embedded" src="'+player.origin+'/child"></iframe>'+
        '<iframe id="opaque" sandbox="allow-scripts" src="'+player.origin+'/child"></iframe>'+
        '<script>window.reports={};window.addEventListener("message",e=>{if(!e.data?.testFixture)return;for(const id of ["same","embedded","opaque"]){const f=document.getElementById(id);if(e.source===f.contentWindow)reports[id]=e.data}});'+
        'window.inspectFrames=()=>{for(const f of document.querySelectorAll("iframe"))f.contentWindow.postMessage("inspect","*");return reports};</script>');
    });
    proc=spawn(chrome,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-breakpad','--disable-crash-reporter','--no-first-run','--no-default-browser-check','--window-size=1000,1000','--remote-debugging-port=0','--user-data-dir='+profile,top.origin+'/'],{stdio:'ignore'});
    const portFile=join(profile,'DevToolsActivePort');
    const port=await until(()=>existsSync(portFile)&&readFileSync(portFile,'utf8').split('\n')[0],'DevTools port');
    const target=await until(async()=>{const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();return tabs.find(t=>t.type==='page'&&t.url.startsWith(top.origin));},'fixture tab');
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
    send=cdp(socket);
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
      const value=await evaluate('window.inspectFrames?.()');
      return value?.same?.controls===1&&value.embedded?.controls===1&&value.opaque?.controls===0?value:false;
    },'same-origin and ordinary embedded players each get a control by default');
    assert.equal(report.embedded.restored,false,'ordinary frame observes HLS by default');
    assert.equal(report.opaque.restored,true,'opaque frame keeps the native API');
    assert.equal(await evaluate('document.getElementById("embedded").contentDocument'),null,'parent cannot read cross-origin DOM');
    assert.equal(await evaluate('Response.prototype.text===window.originalText'),false,'site observes HLS by default');

    await evaluate('window.disableSiteForTest();window.reports={};for(const frame of document.querySelectorAll("iframe"))frame.contentWindow.postMessage("disable","*")');
    await until(async()=>{
      const value=await evaluate('window.inspectFrames()');
      return value.same?.controls===0&&value.embedded?.controls===0&&value.embedded.restored===true;
    },'site opt-out removes both player controls and restores the frame API');
    assert.equal(await evaluate('Response.prototype.text===window.originalText'),true,'site opt-out restores the top document API');
    assert.equal(await evaluate('document.querySelectorAll("[data-pvd-control]").length'),0,'site opt-out removes the fallback control');

    const isManifestControl=node=>node.attributes?.includes('data-pvd-mode')&&node.attributes.includes('manifest');
    await send('Page.navigate',{url:top.origin+'/single'});
    await until(async()=>await evaluate('location.pathname==="/single"&&window.fetchedBodies?.[0].startsWith("#EXTM3U")'),'standalone page reads an extensionless playlist');
    assert.equal(await evaluate('document.querySelectorAll("iframe").length'),1);
    assert.equal(await evaluate('document.querySelectorAll("video").length'),0);
    await clickNode(isManifestControl,'standalone HLS control appears despite unrelated iframe');
    await until(async()=>await evaluate('window.downloads?.some(name=>name.endsWith(".mp4"))'),'one click submits standalone MP4');
    assert.deepEqual(await evaluate('({prompts,confirmations})'),{prompts:[],confirmations:[]});

    await send('Page.navigate',{url:top.origin+'/multiple'});
    await until(async()=>await evaluate('location.pathname==="/multiple"&&window.fetchedBodies?.length===2'),'standalone page reads two playlists');
    await clickNode(isManifestControl,'download control for several standalone HLS candidates');
    await until(async()=>await evaluate('window.downloads?.some(name=>name.endsWith(".mp4"))'),'one click submits an MP4 when two candidates are available');
    const selection=await evaluate('({downloads,prompts,confirmations,alerts})');
    assert.equal(selection.downloads.length,1);
    assert.deepEqual(selection.prompts,[]);
    assert.deepEqual(selection.confirmations,[]);
    assert.deepEqual(selection.alerts,[]);

    await send('Page.navigate',{url:top.origin+'/cors'});
    await until(async()=>await evaluate('window.corsBody?.startsWith("#EXTM3U")'),'embedded player reads its cross-origin text playlist');
    await until(async()=>{
      const {root}=await send('DOM.getDocument',{depth:-1,pierce:true});
      const matchingLabel=node=>node.children?.some(child=>child.nodeValue?.includes('46.4 分鐘'));
      const control=findNode(root,node=>node.attributes?.includes('data-pvd-control')&&findNode(node,matchingLabel));
      if(!control)return false;
      const label=findNode(control,matchingLabel);
      const {object}=await send('DOM.resolveNode',{nodeId:label.nodeId});
      try{
        const {result}=await send('Runtime.callFunctionOn',{objectId:object.objectId,
          functionDeclaration:'function(){return this.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})}',returnByValue:true});
        return result.value;
      }finally{await send('Runtime.releaseObject',{objectId:object.objectId});}
    },'embedded download control visibly shows 46.4 分鐘 before interaction');
    assert.equal(requests.get('/cross-manifest?format=hls-fixture'),1,'discovery does not probe the observed URL');
    const before=requests.get('/fixture.m4s')||0;
    await clickNode(node=>node.nodeName==='BUTTON'&&node.attributes?.includes('trigger'),'download control in ordinary embedded player');
    const exported=await until(async()=>{
      const value=await evaluate('document.getElementById("player").contentWindow.postMessage("inspect","*");window.playerReport');
      return value?.downloads.some(name=>name.endsWith('.mp4'))?value:false;
    },'one click submits the cross-origin MP4');
    assert.equal(requests.get('/fixture.m4s'),before+1);
    assert.equal(requests.get('/cross-manifest?format=hls-fixture'),2,'one click reads a single-quality playlist once');
    assert.deepEqual(exported.prompts,[]);
    assert.deepEqual(exported.confirmations,[]);

    await send('Page.navigate',{url:top.origin+'/qualities'});
    await until(async()=>await evaluate('location.pathname==="/qualities"&&window.corsBody?.startsWith("#EXTM3U")'),'embedded player with two qualities loads');
    const masterReads=requests.get('/quality-master.m3u8'),isTrigger=node=>node.nodeName==='BUTTON'&&node.attributes?.includes('trigger');
    const hasText=text=>node=>node.nodeName==='BUTTON'&&node.attributes?.includes('option')&&!!findNode(node,child=>child.nodeValue?.startsWith(text));
    await clickNode(isTrigger,'download control opens the quality menu');
    await until(async()=>{const {root}=await send('DOM.getDocument',{depth:-1,pierce:true});return findNode(root,hasText('1080p'))&&findNode(root,hasText('720p'));},'menu lists both qualities');
    const inspectQuality='document.getElementById("player").contentWindow.postMessage("inspect","*");window.playerReport';
    assert.deepEqual((await until(async()=>await evaluate(inspectQuality),'quality frame report')).downloads,[],'no download starts before a choice');
    assert.equal(requests.get('/quality-low.m3u8'),undefined);
    await clickNode(hasText('720p'),'720p option');
    const chosen=await until(async()=>{const value=await evaluate(inspectQuality);return value?.downloads.length?value:false;},'one choice submits the file');
    assert.equal(chosen.downloads.length,1);
    assert.deepEqual([chosen.prompts,chosen.confirmations,chosen.alerts],[[],[],[]]);
    assert.equal(requests.get('/quality-low.m3u8'),1);
    assert.equal(requests.get('/quality-high.m3u8'),undefined,'the other quality is never read');
    assert.equal(requests.get('/quality-master.m3u8'),masterReads+1,'the menu response is reused by the download');

    await send('Page.navigate',{url:top.origin+'/gaps'});
    await until(async()=>await evaluate('location.pathname==="/gaps"&&window.corsBody?.startsWith("#EXTM3U")'),'embedded player with a missing TS segment loads');
    await clickNode(node=>node.nodeName==='BUTTON'&&node.attributes?.includes('trigger'),'download available TS from the initial control');
    const playerReport='document.getElementById("player").contentWindow.postMessage("inspect","*");window.playerReport';
    const partial=await until(async()=>{
      const value=await evaluate(playerReport);
      return value?.downloads.some(name=>name.endsWith('（缺 1 段）.ts'))?value:false;
    },'first click submits partial TS with an explicit missing-segment filename');
    assert.equal(partial.downloads.length,1,'default preferences submit a single file');
    assert.deepEqual(partial.prompts,[]);
    assert.deepEqual(partial.confirmations,[]);
    assert.deepEqual(partial.alerts,[]);
  }finally{
    if(proc&&proc.exitCode===null&&proc.signalCode===null){
      const exited=new Promise(resolve=>proc.once('exit',resolve));
      // Graceful shutdown releases child-process profile locks on Windows.
      if(send)void send('Browser.close').catch(()=>{});
      await Promise.race([exited,sleep(1500)]);
      if(proc.exitCode===null&&proc.signalCode===null){
        proc.kill('SIGKILL');
        await Promise.race([exited,sleep(1500)]);
      }
    }
    socket?.close();
    for(const item of [top,player])if(item)await new Promise(resolve=>item.server.close(resolve));
    await until(()=>{rmSync(profile,{recursive:true,force:true});return true;},'temporary Chrome profile removal',12000);
  }
});
