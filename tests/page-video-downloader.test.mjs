// Offline unit/transport tests; no browser, real media URLs, credentials or dependencies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { webcrypto, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

const source = readFileSync(new URL('../scripts/page-video-downloader.user.js', import.meta.url), 'utf8');
const anchor = "  if(typeof document!=='undefined')boot();";
assert.equal(source.split(anchor).length, 2, 'test export anchor must occur exactly once');
const names = 'ownedManifestURL,observedManifest,installManifestObserver,disabledOrigins,exactOrigin,framePolicy,classify,sourceFor,parseHLS,validTS,boxTypes,protectedInit,completeHLSResponse,HLSError,readHLSStage,hlsDownload,safePageURL,cleanText,xml,inspectAppendableMP4,prepareExport,addDigest,shouldSaveInfo,getMux,corner,isFullscreen,onFullscreenChange,layout,entries,visibleRect,visibleVideos,selectVideo,playerLayer,localBlobURL,matchingBlobVideo,readLocalBlob,hlsRead,blobMatchReport,blobMatchMessage,playerBlob,discoverDocuments,allVideos,activeVideo,viewport,manifestCandidates,createDiscovery,selectManifest,strictStreamBoxes,streamExport,responseIntegrity,hlsRequestOptions,protectionDiagnostic,protectionMessage,chooseHLSQuality,manifestSelectionPrompt,HLSProtectionError,status,updateProgress,shouldAlertFailure,inlineChoices,matchInlineQuality,panelGeometry,pageDiagnosticSummary,pageDiagnosticText,shouldShowFallback,remuxTS,localImportOrigin,localAESPlan,importLocalAES';
const window = {}; window.top = window.self = window;
const page = 'https://example.invalid/watch?v=abc';
const sandbox = {
  window, location: new URL(page), URL, URLSearchParams, Uint8Array, DataView,
  TextEncoder, TextDecoder, AbortController, Blob, crypto: webcrypto,
  setTimeout, clearTimeout, GM_getValue: (_key, fallback) => fallback,
  getComputedStyle: v=>v.css||{display:'block',visibility:'visible',opacity:'1'},
  GM_registerMenuCommand: () => {}, fetch: () => { throw Error('Unexpected network request'); }
};
// Expose private helpers in a test-only copy. The installed script is not altered.
runInNewContext(source.replace(anchor, '  globalThis.pvdTest = {' + names + '};\n' + anchor), sandbox, {filename: 'page-video-downloader.user.js'});
const p = sandbox.pvdTest;
const plain = value => JSON.parse(JSON.stringify(value));
const enc = new TextEncoder();
const ts = id => { const b = new Uint8Array(376); b[0] = b[188] = 0x47; b[1] = id; return b; };
const box = (type, payload = new Uint8Array()) => {
  const b = new Uint8Array(8 + payload.length);
  new DataView(b.buffer).setUint32(0, b.length);
  b.set(enc.encode(type), 4); b.set(payload, 8); return b;
};
const base = 'https://example.invalid/hls/index.m3u8';
const media = '#EXTM3U\n#EXTINF:2,\na.ts\n#EXTINF:3,\nb.ts\n#EXT-X-ENDLIST';
const snapshot = {
  title: 'A & B', webpage_url: page, description: 'x < y',
  downloaded_at: '2026-01-01T00:00:00.000Z',
  downloader: {name:'Page Video Downloader',version:source.match(/^\/\/ @version\s+(\S+)$/m)?.[1]}
};

test('no sites are excluded by default', () => assert.equal(p.disabledOrigins().length, 0));
test('classify direct, HLS, DASH, blob and unsafe URLs', () => {
  for (const [url,kind] of [['a.mp4','direct'],['a.m3u8','hls'],['a.mpd','dash'],['blob:abc','blob'],['javascript:alert(1)','invalid'],['https://user:pass@example.invalid/a.mp4','invalid']])
    assert.equal(p.classify(url,base).kind,kind);
});
test('reject player with mediaKeys even if a direct URL exists', () => {
  assert.equal(p.sourceFor({mediaKeys:{},currentSrc:'https://example.invalid/a.mp4'},page).kind,'drm');
});
test('finite HLS resolves relative segment URLs and duration', () => {
  const r=p.parseHLS(media,base);
  assert.equal(r.kind,'media'); assert.equal(r.duration,5);
  assert.deepEqual(plain(r.segments),['https://example.invalid/hls/a.ts','https://example.invalid/hls/b.ts']);
});
test('highest resolution then bandwidth', () => {
  const m='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=1280x720\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080\nmid.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\nhigh.m3u8';
  assert.equal(p.parseHLS(m,base).variants[0].url,'https://example.invalid/hls/high.m3u8');
});
test('highest external-audio variant is rejected, not silently downgraded', () => {
  const m='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=1280x720\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=200,RESOLUTION=1920x1080,AUDIO="a"\nhigh.m3u8';
  assert.throws(()=>p.parseHLS(m,base),/分離音軌/);
});
test('reject encryption, live, discontinuity and insecure segment URLs', () => {
  for(const m of [media.replace('#EXTINF:2,','#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:2,'),media.replace('#EXT-X-ENDLIST',''),media.replace('#EXTINF:2,','#EXT-X-DISCONTINUITY\n#EXTINF:2,'),media.replace('a.ts','http://example.invalid/a.ts')])
    assert.throws(()=>p.parseHLS(m,base));
});
test('TS framing and scrambling flags', () => {
  const b=ts(1);assert.equal(p.validTS(b),true);
  b[3]=0x80;assert.equal(p.validTS(b),false);
  assert.equal(p.validTS(new Uint8Array(10)),false);
});
test('MP4 boxes and protected initialization markers', () => {
  assert.deepEqual(plain(p.boxTypes(box('moof'))),['moof']);
  const malformed=box('mdat');new DataView(malformed.buffer).setUint32(0,4);
  assert.equal(p.boxTypes(malformed).length,0);
  assert.equal(p.protectedInit(box('pssh')),true);
});
test('complete visible HTTP range versus truncated resource', () => {
  assert.equal(p.completeHLSResponse(206,'bytes 0-9/10',10,10),true);
  assert.equal(p.completeHLSResponse(206,'bytes 0-4/10',5,5),false);
  assert.equal(p.completeHLSResponse(200,null,10,9),false);
});
test('206 without exposed range fails closed',()=>{
  assert.equal(p.completeHLSResponse(206,null,10,10),false);
  assert.equal(p.responseIntegrity(206,null,10,10),'missing_range');
  assert.equal(p.completeHLSResponse(206,'bytes 0-9/10',10,10,'gzip'),false);
  assert.equal(p.completeHLSResponse(200,'bytes 0-9/10',10,10),false);
});
test('explicit full compressed responses compare decoded bytes correctly',()=>{
  for(const coding of ['gzip','br','deflate','zstd'])assert.equal(p.completeHLSResponse(200,null,10,30,coding),true);
  assert.equal(p.completeHLSResponse(200,null,10,30,''),false);
  assert.equal(p.completeHLSResponse(200,null,10,30,'identity'),false);
  assert.equal(p.completeHLSResponse(200,null,10,30,'unknown'),false);
  assert.equal(p.completeHLSResponse(200,null,10,0,'gzip'),false);
  assert.equal(p.completeHLSResponse(204,null,0,0),false);
  assert.equal(p.hlsRequestOptions(true,null).headers,undefined);
  assert.equal(p.hlsRequestOptions(true,null).credentials,'same-origin');
});
test('retry temporary failures twice; do not retry 404 or 403', async () => {
  for (const [status,expected] of [[503,3],[429,3],[404,1],[403,1]]) {
    let calls=0;
    await assert.rejects(p.readHLSStage(async()=>{calls++;throw new p.HLSError('test',status);},base,100,()=>true,'fixture',false,null,()=>{},async()=>{}));
    assert.equal(calls,expected);
  }
});
test('already cancelled job makes no request', async () => {
  const controller=new AbortController();controller.abort();
  let calls=0;
  await assert.rejects(p.readHLSStage(async()=>{calls++;},base,100,()=>true,'fixture',false,controller.signal));
  assert.equal(calls,0);
});
test('parallel completion preserves manifest order', async () => {
  let active=0,peak=0;
  const read=async url=>{
    if(url===base)return {url,bytes:enc.encode(media)};
    active++;peak=Math.max(peak,active);
    const a=url.endsWith('a.ts');
    await new Promise(resolve=>setTimeout(resolve,a?20:1));
    active--;return {url,bytes:ts(a?1:2)};
  };
  const r=await p.hlsDownload(base,()=>true,()=>{},read);
  assert.equal(peak,2);assert.equal(r.ext,'ts');
  assert.deepEqual(Array.from(r.parts,b=>b[1]),[1,2]);
});
test('safe provenance strips tokens and fragment', () => {
  assert.equal(p.safePageURL(page+'&token=secret&signature=secret#fragment'),page);
  assert.equal(p.safePageURL('https://user:pass@example.invalid/a'),'');
});
test('XML escapes punctuation and removes invalid control characters', () => {
  assert.equal(p.xml('A & <B>\u0000'),'A &amp; &lt;B&gt;');
});
test('append XMP without modifying original MP4 parts', () => {
  const parts=[box('ftyp'),box('moov'),box('mdat',Uint8Array.of(1,2,3))];
  const original=parts.map(b=>b.slice());
  const r=p.prepareExport({parts,ext:'mp4'},snapshot);
  assert.equal(r.embedded,true);assert.equal(r.parts.length,4);
  for(let i=0;i<parts.length;i++)assert.deepEqual(r.parts[i],original[i]);
  const xmp=r.parts[3];
  assert.equal(new DataView(xmp.buffer).getUint32(0),xmp.length);
  assert.equal(Buffer.from(xmp.subarray(8,24)).toString('hex'),'be7acfcb97a942e89c71999491e3afac');
  assert.match(new TextDecoder().decode(xmp.subarray(24)),/<dc:source>https:\/\/example.invalid\/watch\?v=abc<\/dc:source>/);
  assert.equal(p.inspectAppendableMP4(r.parts),'existing_xmp');
  assert.equal(p.prepareExport({parts:r.parts,ext:'mp4'},snapshot).embedded,false);
});
test('TS, open-ended MP4 and malformed MP4 require sidecar', () => {
  assert.equal(p.prepareExport({parts:[ts(1)],ext:'ts'},snapshot).embedded,false);
  const open=box('mdat');new DataView(open.buffer).setUint32(0,0);
  assert.equal(p.inspectAppendableMP4([box('ftyp'),box('moov'),open]),'open_ended_box');
  assert.equal(p.inspectAppendableMP4([box('mdat')]),'invalid_mp4');
  assert.equal(p.shouldSaveInfo({json:false,hash:false},false),true);
  assert.equal(p.shouldSaveInfo({json:false,hash:false},true),false);
});
test('SHA-256 covers final bytes; unavailable and size limit are explicit', async () => {
  const info=await p.addDigest({},new Blob(['abc']),true);
  assert.equal(info.sha256,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal((await p.addDigest({},null,true)).sha256_status,'unavailable_browser_download');
  assert.equal((await p.addDigest({},{size:128*1024*1024+1},true)).sha256_status,'skipped_size_limit');
});
test('bundled mux.js loads without a network dependency', () => {
  assert.equal(typeof p.getMux().mp4.Transmuxer,'function');
  assert.equal(typeof p.getMux().mp2t.tools.inspect,'function');
});

const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
test('download button stays inside the top-right corner even when outside space is available',()=>{
  assert.deepEqual(plain(p.corner(rect(100,50,320,180),1280,720)),{left:376,top:58,width:36,height:36});
  assert.deepEqual(plain(p.corner(rect(100,50,120,90),1280,720)),{left:176,top:58,width:36,height:36});
  assert.deepEqual(plain(p.corner(rect(100,50,80,60),1280,720)),{left:144,top:56,width:30,height:30});
  assert.equal(p.corner(rect(100,50,79,60),1280,720),null);
  assert.deepEqual(plain(p.corner(rect(100,50,100,80),1280,720)),{left:164,top:56,width:30,height:30});
  assert.deepEqual(plain(p.corner(rect(1100,50,320,180),1280,720)),{left:1236,top:58,width:36,height:36});
  assert.deepEqual(plain(p.corner(rect(100,-30,320,180),1280,720)),{left:376,top:8,width:36,height:36});
});
test('fullscreen hides all controls immediately and exit restores their original anchors',()=>{
  const makeVideo=(left)=>({isConnected:true,duration:2784,getBoundingClientRect:()=>rect(left,50,320,180)});
  const v=makeVideo(100),w=makeVideo(500);
  const state=video=>({video,duration:{textContent:''},host:{hidden:true,style:{},toggleAttribute(){}}});
  const e=state(v),f=state(w);
  const doc={fullscreenElement:null,webkitFullscreenElement:null,elementsFromPoint:x=>[x<500?v:w]};
  v.nodeType=w.nodeType=1;v.closest=w.closest=()=>null;
  Object.assign(sandbox,{document:doc,innerWidth:1280,innerHeight:720});
  p.entries.set(v,e);p.entries.set(w,f);
  try{
    p.layout();
    assert.equal(e.host.hidden,false);assert.equal(f.host.hidden,false);
    assert.equal(e.host.style.transform,'translate3d(376px,58px,0)');
    assert.equal(e.duration.textContent,'46.4 分鐘');
    for(const key of ['fullscreenElement','webkitFullscreenElement']){
      doc[key]=v;p.onFullscreenChange();
      assert.equal(e.host.hidden,true);assert.equal(f.host.hidden,true);
      p.layout();assert.equal(e.host.hidden,true);
      doc[key]=null;p.onFullscreenChange();p.layout();
      assert.equal(e.host.hidden,false);assert.equal(f.host.hidden,false);
    }
    v.webkitDisplayingFullscreen=true;p.onFullscreenChange();
    assert.equal(e.host.hidden,true);assert.equal(f.host.hidden,true);
    v.webkitDisplayingFullscreen=false;p.onFullscreenChange();p.layout();
    assert.equal(e.host.hidden,false);
    doc.elementsFromPoint=()=>[{closest:()=>null}];p.layout();
    assert.equal(e.host.hidden,true);assert.equal(f.host.hidden,true);
  }finally{p.entries.clear();delete sandbox.document;}
});
test('fullscreen listeners have matching cleanup and hidden hosts enforce display none',()=>{
  assert.ok(source.includes("['fullscreenchange','webkitfullscreenchange','webkitbeginfullscreen','webkitendfullscreen'])document.addEventListener(event,onFullscreenChange,true)"));
  assert.ok(source.includes("['fullscreenchange','webkitfullscreenchange','webkitbeginfullscreen','webkitendfullscreen'])document.removeEventListener(event,onFullscreenChange,true)"));
  assert.ok(source.includes(':host([hidden]){display:none!important}'));
});

test('metadata, runtime and maintenance guide share the same valid release version',()=>{
  const metadata=source.slice(0,source.indexOf('// ==/UserScript=='));
  const versions=[...metadata.matchAll(/^\/\/ @version\s+(\S+)$/gm)];
  assert.equal(versions.length,1,'exactly one metadata version');
  const version=versions[0][1];
  assert.match(version,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const runtime=[...source.matchAll(/\bconst VERSION='([^']+)'/g)];
  assert.equal(runtime.length,1,'exactly one runtime version');
  assert.equal(runtime[0][1],version);
  const guide=readFileSync(new URL('../PAGE-VIDEO-DOWNLOADER.md',import.meta.url),'utf8');
  assert.equal(guide.match(/^Version (\S+) \(/m)?.[1],version);
});

test('poster layer in a nearby single-video wrapper is accepted, unrelated and shared-feed layers are not',()=>{
  const r=rect(100,50,320,180),poster={},other={},v={};
  const wrapper={getBoundingClientRect:()=>r,contains:x=>x===poster||x===v,querySelectorAll:()=>[v]};
  v.parentElement={contains:()=>false,parentElement:wrapper};
  sandbox.document={body:{},documentElement:{}};
  try{
    assert.equal(p.playerLayer(poster,v,r),true);
    assert.equal(p.playerLayer(other,v,r),false);
    wrapper.querySelectorAll=()=>[v,{}];
    assert.equal(p.playerLayer(poster,v,r),false);
    wrapper.querySelectorAll=()=>[v];wrapper.getBoundingClientRect=()=>rect(0,0,1200,700);
    assert.equal(p.playerLayer(poster,v,r),false);
  }finally{delete sandbox.document;}
});
test('manual selection accepts visible small videos but rejects hidden and invalid choices',()=>{
  const make=(left,w,h,css)=>({isConnected:true,paused:true,getBoundingClientRect:()=>rect(left,20,w,h),css});
  const a=make(10,80,60),b=make(150,120,90),c=make(300,300,200,{display:'none',visibility:'visible',opacity:'1'});
  const list=p.visibleVideos([a,b,c],1280,720);
  assert.equal(list.length,2);assert.equal(p.selectVideo(list,'1'),b);assert.equal(p.selectVideo(list,'2'),a);
  for(const bad of ['', '0','3','1.5','1e0',null])assert.equal(p.selectVideo(list,bad),null);
});

const localURL='blob:https://example.invalid/00000000-0000-4000-8000-000000000001';
const blobVideo=(url=localURL)=>({isConnected:true,currentSrc:url,querySelectorAll:()=>[],getAttribute:()=>null});
test('explicit Blob only matches one same-origin unprotected video and its exact page/handle',()=>{
  assert.equal(p.localBlobURL(localURL,page),localURL);
  for(const raw of ['https://example.invalid/a.mp4','blob:https://other.invalid/a','blob:null/a',localURL+'#x',localURL+'?x=1','blob:https://user@example.invalid/a'])
    assert.equal(p.localBlobURL(raw,page),null);
  const v=blobVideo(),manual={video:v,page,blob:localURL,url:localURL,localBlob:true};
  assert.equal(p.matchingBlobVideo([v,blobVideo('blob:https://example.invalid/other')],localURL,page),v);
  assert.equal(p.matchingBlobVideo([v,blobVideo()],localURL,page),null);
  assert.equal(p.sourceFor(v,page).kind,'blob');
  assert.equal(p.sourceFor(v,page,manual).kind,'localblob');
  assert.equal(p.sourceFor(v,page+'#changed',manual).kind,'blob');
  v.mediaKeys={};assert.equal(p.matchingBlobVideo([v],localURL,page),null);
  assert.equal(p.sourceFor(v,page,manual).kind,'drm');
});
const concatBlobParts=parts=>Uint8Array.from(parts.flatMap(x=>Array.from(x)));
test('local Blob accepts bounded complete MP4 bytes, rejects protected or incomplete containers and MSE failures',async()=>{
  const bytes=concatBlobParts([box('ftyp'),box('moov'),box('mdat',Uint8Array.of(1,2,3))]);
  const result=await p.readLocalBlob(localURL,()=>true,null,async(url,limit,valid,playlist,signal,local)=>{
    assert.equal(url,localURL);assert.equal(limit,512*1024*1024);assert.equal(playlist,false);assert.equal(local,true);
    return {bytes};
  });
  assert.equal(result.ext,'mp4');assert.deepEqual(result.parts[0],bytes);
  await assert.rejects(p.readLocalBlob(localURL,()=>true,null,async()=>({bytes:box('mdat')})),/完整 MP4/);
  const protectedBytes=concatBlobParts([box('ftyp'),box('moov',box('pssh')),box('mdat')]);
  await assert.rejects(p.readLocalBlob(localURL,()=>true,null,async()=>({bytes:protectedBytes})),/受保護/);
  await assert.rejects(p.readLocalBlob(localURL,()=>true,null,async()=>{throw new TypeError('Failed to fetch');}),/MediaSource/);
  await assert.rejects(p.readLocalBlob(localURL,()=>false,null,async()=>({bytes})),/取消/);
});
test('Blob transport rejects other MIME, partial response and oversized content before reading',async()=>{
  const original=sandbox.fetch;
  const response=(type,status=200,length='0')=>({ok:true,url:localURL,status,headers:{get:k=>k==='content-type'?type:k==='content-length'?length:null},body:{getReader(){throw Error('must not read rejected data');}}});
  try{
    for(const [res,pattern] of [[response('text/html'),/MP4/],[response('video/mp4',206),/完整/],[response('video/mp4',200,'536870913'),/容量上限/]]){
      sandbox.fetch=async()=>res;
      await assert.rejects(p.hlsRead(localURL,512*1024*1024,()=>true,false,null,true),pattern);
    }
    const bytes=concatBlobParts([box('ftyp'),box('moov'),box('mdat')]);
    let reads=0;
    sandbox.fetch=async()=>({...response('video/mp4',200,String(bytes.length)),body:{getReader:()=>({read:async()=>reads++===0?{done:false,value:bytes}:{done:true},releaseLock(){}})}});
    const result=await p.hlsRead(localURL,512*1024*1024,()=>true,false,null,true);
    assert.deepEqual(Array.from(result.bytes),Array.from(bytes));
  }finally{sandbox.fetch=original;}
});

test('Blob matching distinguishes missing, duplicate, protected and non-file players without exposing URLs',()=>{
  const a=blobVideo(),b=blobVideo();
  const other=blobVideo('blob:https://example.invalid/another');
  let report=p.blobMatchReport([other],localURL,page);
  assert.equal(report.kind,'missing');assert.equal(report.total,1);assert.equal(report.blobCount,1);assert.equal(report.count,0);
  const message=p.blobMatchMessage(report,2);
  assert.match(message,/iframe：2/);assert.match(message,/精確匹配：0/);assert.ok(!message.includes(localURL));
  report=p.blobMatchReport([a,b],localURL,page);assert.equal(report.kind,'ambiguous');assert.equal(report.count,2);
  b.mediaKeys={};report=p.blobMatchReport([a,b],localURL,page);assert.equal(report.kind,'drm');assert.equal(report.video,null);
  delete b.mediaKeys;a.srcObject={};assert.equal(p.blobMatchReport([a],localURL,page).kind,'object');
  delete a.srcObject;assert.equal(p.blobMatchReport([a],localURL,page).video,a);
});
test('sole declared Blob source is recognized only when currentSrc and explicit src are empty',()=>{
  const v=blobVideo('');
  v.querySelectorAll=()=>[{src:localURL}];
  assert.equal(p.playerBlob(v,page),localURL);
  assert.equal(p.matchingBlobVideo([v],localURL,page),v);
  v.currentSrc='https://example.invalid/current.mp4';
  assert.equal(p.playerBlob(v,page),null);
  v.currentSrc='';v.getAttribute=()=> 'https://example.invalid/explicit.mp4';
  assert.equal(p.playerBlob(v,page),null);
  v.getAttribute=()=>null;v.querySelectorAll=()=>[{src:localURL},{src:'blob:https://example.invalid/other'}];
  assert.equal(p.playerBlob(v,page),null);
});

test('same-origin iframe discovery respects browser access and frame bounds',()=>{
  const v={isConnected:true},w={isConnected:true};
  const origin='https://example.invalid';
  const make=(videos,frames,locationOrigin=origin)=>({body:{},location:{origin:locationOrigin},querySelectorAll:q=>q==='video'?videos:frames});
  const nested=make([w],[]),child=make([v],[{contentDocument:nested}]);
  const cross=make([],[],'https://other.invalid');
  const root=make([], [{contentDocument:child},{contentDocument:cross},{contentDocument:null},{get contentDocument(){throw Error('blocked');}}]);
  const info=p.discoverDocuments(root,origin);
  assert.equal(info.docs.length,3);assert.equal(info.frames,5);assert.equal(info.blocked,3);
  assert.deepEqual(Array.from(p.allVideos(info)),[v,w]);
  sandbox.document=root;
  try{
    const outer={isConnected:true,contentDocument:child,ownerDocument:root};
    child.defaultView={frameElement:outer,innerWidth:640,innerHeight:360};
    v.ownerDocument=child;
    assert.equal(p.activeVideo(v),true);
    assert.deepEqual(plain(p.viewport(v,1280,720)),{width:640,height:360});
    outer.contentDocument=make([],[]);
    assert.equal(p.activeVideo(v),false);
  }finally{delete sandbox.document;}
});
test('frame relative video sources resolve against the owning document',()=>{
  const v={ownerDocument:{baseURI:'https://example.invalid/embed/'},currentSrc:'',getAttribute:k=>k==='src'?'clip.mp4':null,querySelectorAll:()=>[]};
  assert.equal(p.sourceFor(v,page).url,'https://example.invalid/embed/clip.mp4');
});

test('resource candidates are limited, deduplicated, query-redacted, and not auto-attributed',()=>{
  const items=[
    {name:'https://example.invalid/old.m3u8?token=old',responseStatus:403},
    {name:'https://example.invalid/ok.m3u8?token=synthetic'},
    {name:'https://example.invalid/ok.m3u8?token=synthetic'},
    {name:'https://example.invalid/video.mpd'},
    {name:'http://example.invalid/downgrade.m3u8'},
    {name:'https://example.invalid/not-video.ts'},
    {name:'https://user:secret@example.invalid/a.m3u8'}
  ];
  const found=p.manifestCandidates(items,page);
  assert.equal(found.length,2);
  assert.equal(found[0].kind,'dash');
  assert.equal(found[1].kind,'hls');
  assert.ok(!found[1].display.includes('token'));
  assert.equal(p.selectManifest(found,'2'),found[1]);
  assert.equal(p.selectManifest(found,'0'),null);
  assert.equal(p.selectManifest(found,'1.5'),null);
  assert.equal(p.manifestCandidates(Array.from({length:100},(_,i)=>({name:'https://example.invalid/'+i+'.m3u8'})),page).length,20);
});
test('strict streaming boxes refuse open-ended and malformed parts',()=>{
  const bytes=box('mdat');
  assert.ok(p.strictStreamBoxes(bytes));
  new DataView(bytes.buffer).setUint32(0,0);
  assert.equal(p.strictStreamBoxes(bytes),null);
  assert.equal(p.strictStreamBoxes(Uint8Array.of(0,0,0)),null);
});
test('disk HLS writes fMP4 in order and does not accumulate output parts',async()=>{
  const manifest='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\na.m4s\n#EXTINF:2,\nb.m4s\n#EXT-X-ENDLIST';
  const init=concatBlobParts([box('ftyp'),box('moov')]);
  const a=concatBlobParts([box('moof'),box('mdat',Uint8Array.of(1))]);
  const b=concatBlobParts([box('moof'),box('mdat',Uint8Array.of(2))]);
  const written=[],read=async url=>({url,bytes:url===base?enc.encode(manifest):url.endsWith('init.mp4')?init:url.endsWith('a.m4s')?a:b});
  const result=await p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{}, {write:async bytes=>written.push(bytes)});
  assert.equal(result.parts.length,0);assert.equal(result.streamed,true);
  assert.deepEqual(written,[init,a,b]);assert.equal(result.bytes,init.length+a.length+b.length);
});
test('stream export commits on success and aborts on failure',async()=>{
  const written=[];let close=0,abort=0;
  const handle={createWritable:async()=>({write:async x=>written.push(x),close:async()=>close++,abort:async()=>abort++})};
  const result=await p.streamExport(handle,async sink=>{await sink.write(box('mdat'));return {ext:'mp4',bytes:8,existingXMP:false};},snapshot,{},()=>true);
  assert.equal(close,1);assert.equal(abort,0);assert.equal(result.embedded,true);assert.equal(written.length,2);
  await assert.rejects(p.streamExport(handle,async()=>{throw Error('failure');},snapshot,{},()=>true),/failure/);
  assert.equal(abort,1);assert.equal(close,1);
});

test('Blob HTTP rejection and incomplete responses never trigger alternate-source discovery',async()=>{
  for(const status of [403,404,0]){
    await assert.rejects(p.readLocalBlob(localURL,()=>true,null,async()=>{throw new p.HLSError('synthetic rejection',status);}),/安全檢查/);
  }
});

test('manifest transport accepts decoded full gzip but rejects partial and unproven responses',async()=>{
  const original=sandbox.fetch,url=base,bytes=enc.encode('#EXTM3U\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST');
  const mock=(status,headers)=>{let reads=0;return {ok:true,status,url,headers:{get:k=>headers[k]??null},body:{getReader:()=>({read:async()=>reads++===0?{done:false,value:bytes}:{done:true},releaseLock(){}})}};};
  try{
    sandbox.fetch=async(u,opts)=>{assert.equal(u,url);assert.equal(opts.headers,undefined);return mock(200,{'content-length':'15','content-encoding':'gzip'});};
    const result=await p.hlsRead(url,1024,()=>true,true);
    assert.deepEqual(Array.from(result.bytes),Array.from(bytes));
    sandbox.fetch=async()=>mock(206,{'content-length':String(bytes.length)});
    await assert.rejects(p.hlsRead(url,1024,()=>true,true),/206 未提供可讀取的 Content-Range/);
    sandbox.fetch=async()=>mock(200,{'content-length':'15'});
    await assert.rejects(p.hlsRead(url,1024,()=>true,true),/宣告長度與讀取長度不符/);
    sandbox.fetch=async()=>({ok:false,status:403});
    await assert.rejects(p.hlsRead(url,1024,()=>true,true),e=>e.status===403);
  }finally{sandbox.fetch=original;}
});

test('HLS protection diagnosis distinguishes known and unknown methods without leaking secrets',()=>{
  const cases=[
    ['#EXT-X-KEY:METHOD=AES-128,URI="https://example.invalid/key?token=synthetic-secret"','aes128','AES-128','identity'],
    ['#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"','sample_aes','SAMPLE-AES','identity'],
    ['#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI="key"','sample_aes','SAMPLE-AES-CTR','identity'],
    ['#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery",URI="synthetic"','drm_format','SAMPLE-AES','FairPlay'],
    ['#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",URI="key"','drm_format','SAMPLE-AES','Widevine'],
    ['#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.microsoft.playready",URI="key"','drm_format','SAMPLE-AES','PlayReady'],
    ['#EXT-X-KEY:METHOD=AES-128,KEYFORMAT="synthetic-secret",URI="key"','protected_format','AES-128','非 identity（未知保護格式）'],
    ['#EXT-X-KEY:METHOD=synthetic-secret,URI="key"','unknown','未知加密方式','identity']
  ];
  for(const [line,kind,method,format] of cases){
    const report=p.protectionDiagnostic(line);
    assert.equal(report.kind,kind);assert.equal(report.method,method);assert.equal(report.format,format);
    assert.ok(!JSON.stringify(report).includes('synthetic-secret'));
    assert.ok(!p.protectionMessage(report).includes('synthetic-secret'));
    assert.throws(()=>p.parseHLS(media.replace('#EXTINF:2,',line+'\n#EXTINF:2,'),base),/已停止下載/);
  }
  assert.equal(p.protectionDiagnostic('#EXT-X-KEY:METHOD=NONE'),null);
  assert.equal(p.protectionDiagnostic('#EXTINF:2,'),null);
  assert.equal(p.parseHLS(media.replace('#EXTINF:2,','#EXT-X-KEY:METHOD=NONE\n#EXTINF:2,'),base).kind,'media');
});
test('malformed and duplicate protection declarations fail closed',()=>{
  for(const line of ['#EXT-X-KEY','#EXT-X-KEY:','#EXT-X-KEY:URI="key"','#EXT-X-KEY:METHOD=AES-128,METHOD=NONE','#EXT-X-KEY:METHOD=NONE,URI="key"','#EXT-X-SESSION-KEY:METHOD=NONE','#EXT-X-KEY:METHOD=NONE,','#EXT-X-KEY:METHOD=NONE,invalid']){
    assert.equal(p.protectionDiagnostic(line).kind,'malformed');
    assert.throws(()=>p.parseHLS(media.replace('#EXTINF:2,',line+'\n#EXTINF:2,'),base),/加密宣告/);
  }
});
test('protected media and master playlists stop after manifest read, before any key or segment request',async()=>{
  for(const manifest of [
    media.replace('#EXTINF:2,','#EXT-X-KEY:METHOD=AES-128,URI="synthetic.key"\n#EXTINF:2,'),
    '#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery",URI="synthetic.key"\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=640x360\nchild.m3u8'
  ]){
    const calls=[];
    const read=async url=>{calls.push(url);return {url,bytes:enc.encode(manifest)};};
    await assert.rejects(p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{}),/已停止下載/);
    assert.deepEqual(calls,[base]);
  }
});

test('explicit quality selection is bounded, validates input and omits source URLs',()=>{
  const variants=[
    {url:'https://example.invalid/high.m3u8?token=synthetic',width:1920,height:1080,bandwidth:3000000,externalAudio:false},
    {url:'https://example.invalid/low.m3u8',width:1280,height:720,bandwidth:1500000,externalAudio:false},
    {url:'https://example.invalid/audio.m3u8',width:640,height:360,bandwidth:1000000,externalAudio:true}
  ];
  assert.equal(p.chooseHLSQuality(variants,(message,value)=>{assert.equal(value,'1');assert.ok(!message.includes('example.invalid'));assert.ok(message.includes('1080'));return '2';}),variants[1]);
  for(const invalid of ['0','4','1.5','1e0','99999999999999999999'])assert.throws(()=>p.chooseHLSQuality(variants,()=>invalid),/無效畫質/);
  assert.throws(()=>p.chooseHLSQuality(variants,()=>null),/取消/);
  assert.throws(()=>p.chooseHLSQuality(variants,()=> '3'),/分離音軌/);
});
test('one-click HLS selects a compatible rendition that fits the estimated download budget',async()=>{
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2358308,RESOLUTION=1080x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=985845,RESOLUTION=720x720\nmedium.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=456504,RESOLUTION=480x480\nlow.m3u8';
  const child='#EXTM3U\n#EXTINF:2,\nsegment.ts\n#EXT-X-ENDLIST',calls=[];
  const read=async url=>{
    calls.push(new URL(url).pathname);
    if(url===base)return {url,bytes:enc.encode(master)};
    if(url.endsWith('/medium.m3u8'))return {url,bytes:enc.encode(child)};
    if(url.endsWith('/segment.ts'))return {url,bytes:ts(1)};
    throw Error('unexpected read');
  };
  const result=await p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{},null,null,true,2779.2);
  assert.equal(result.quality.height,720);
  assert.deepEqual(calls,['/hls/index.m3u8','/hls/medium.m3u8','/hls/segment.ts']);
});
test('explicit HLS choice downloads only the selected clear variant and does not fall back when it is protected',async()=>{
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720\nlow.m3u8';
  const child='#EXTM3U\n#EXTINF:2,\nsegment.ts\n#EXT-X-ENDLIST';
  const calls=[];
  const read=async url=>{
    calls.push(url);
    if(url===base)return {url,bytes:enc.encode(master)};
    if(url.endsWith('/low.m3u8'))return {url,bytes:enc.encode(child)};
    if(url.endsWith('/segment.ts'))return {url,bytes:ts(1)};
    throw Error('unexpected read');
  };
  const result=await p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{},null,()=> '2');
  assert.equal(result.quality.height,720);
  assert.equal(result.parts.length,1);
  assert.equal(calls.length,3);
  assert.ok(!calls.some(url=>url.endsWith('/high.m3u8')));
  calls.length=0;
  const blocked=async url=>{
    calls.push(url);
    return {url,bytes:enc.encode(url===base?master:child.replace('#EXTINF:2,','#EXT-X-KEY:METHOD=AES-128,URI="synthetic.key"\n#EXTINF:2,'))};
  };
  await assert.rejects(p.hlsDownload(base,()=>true,()=>{},blocked,new AbortController(),async()=>{},null,()=> '2'),/已停止下載/);
  assert.equal(calls.length,2);
  assert.ok(calls[1].endsWith('/low.m3u8'));
});

test('optional source selection only asks which source and hides URL parameters',()=>{
  const hls={kind:'hls',display:'https://example.invalid/clear.m3u8',url:'https://example.invalid/clear.m3u8?token=synthetic'};
  const dash={kind:'dash',display:'https://example.invalid/clear.mpd'};
  const one=p.manifestSelectionPrompt([hls],true);
  assert.equal(one.defaultValue,'1');
  assert.match(one.message,/Blob 無法直接讀取/);
  assert.match(one.message,/選擇影片來源/);
  assert.ok(!one.message.includes('synthetic'));
  assert.equal(p.manifestSelectionPrompt([hls,dash]).defaultValue,'');
  assert.equal(p.manifestSelectionPrompt([dash]).defaultValue,'');
  assert.equal(p.selectManifest([hls],null),null);
  assert.doesNotMatch(source,/\bconfirm\(/);
});

test('protection is a distinct error and uses inline status when an overlay is visible',()=>{
  const manifest=media.replace('#EXTINF:2,','#EXT-X-KEY:METHOD=AES-128,URI="fixture.key"\n#EXTINF:2,');
  let error;
  try{p.parseHLS(manifest,base);}catch(e){error=e;}
  assert.ok(error instanceof p.HLSProtectionError);
  assert.equal(error.report.kind,'aes128');
  const entry={host:{isConnected:true,hidden:false},button:{dataset:{},setAttribute(){}},label:{},detail:{},bar:{style:{}}};
  p.status(entry,error.message,error.report);
  assert.equal(entry.label.textContent,'受保護');
  assert.equal(entry.detail.textContent,'AES-128');
  assert.equal(entry.button.dataset.state,'protected');
  assert.ok(!entry.button.title.includes('fixture.key'));
  assert.equal(p.shouldAlertFailure(entry,true,error.report),false);
  assert.equal(p.shouldAlertFailure(entry,true,null),true);
  entry.host.hidden=true;
  assert.equal(p.shouldAlertFailure(entry,true,error.report),true);
  assert.equal(p.shouldAlertFailure(null,true,error.report),true);
  p.status(entry,'正在辨識來源');
  assert.equal(entry.button.dataset.state,'busy');
});

test('generated real media: authorized offline AES fixture, clear HLS export and protected HLS rejection', {timeout:45000}, async ctx=>{
  // No outside media or network. A disposable key exists only for our own
  // generated fixture; this does not add decryption or key retrieval to PVD.
  if(['ffmpeg','ffprobe'].some(bin=>spawnSync(bin,['-version'],{stdio:'ignore',timeout:5000}).status!==0)){
    if(process.env.PVD_REQUIRE_FFMPEG==='1')assert.fail('Required FFmpeg/ffprobe not installed');
    ctx.skip('FFmpeg/ffprobe not installed');return;
  }
  const dir=mkdtempSync(join(tmpdir(),'pvd-fixture-'));
  const ff=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error',...args],{cwd:dir,timeout:15000,stdio:'pipe',maxBuffer:4*1024*1024});
  const probe=(file)=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height,duration:format=duration','-of','json',file],{cwd:dir,timeout:10000,encoding:'utf8'}));
  try{
    ff(['-f','lavfi','-i','testsrc2=size=160x90:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-g','25','-sc_threshold','0','-c:a','aac','-f','hls','-hls_time','2','-hls_playlist_type','vod','-hls_segment_filename','clear-%02d.ts','clear.m3u8']);
    const playlist=readFileSync(join(dir,'clear.m3u8'),'utf8');
    const plan=p.parseHLS(playlist,base);
    assert.equal(plan.kind,'media');
    assert.equal(plan.segments.length,1);
    const clear=readFileSync(join(dir,'clear-00.ts'));
    assert.ok(p.validTS(clear));
    const key=randomBytes(16),iv=randomBytes(16);
    let encryptedFixture,offlineResult;
    try{
      const cipher=createCipheriv('aes-128-cbc',key,iv);
      encryptedFixture=Buffer.concat([cipher.update(clear),cipher.final()]);
      const decipher=createDecipheriv('aes-128-cbc',key,iv);
      assert.deepEqual(Buffer.concat([decipher.update(encryptedFixture),decipher.final()]),clear);
      const manifest=playlist.replace('#EXTINF:','#EXT-X-KEY:METHOD=AES-128,URI="fixture.key",IV=0x'+iv.toString('hex')+'\n#EXTINF:');
      offlineResult=await p.importLocalAES(manifest,async(name)=>{
        if(name==='fixture.key')return Uint8Array.from(key);
        assert.equal(name,'clear-00.ts');return Uint8Array.from(encryptedFixture);
      },()=>true);
      assert.deepEqual(Buffer.from(offlineResult.parts[0]),clear);
    }finally{key.fill(0);iv.fill(0);}
    assert.notDeepEqual(encryptedFixture,clear);
    const protectedPlaylist=playlist.replace('#EXTINF:','#EXT-X-KEY:METHOD=AES-128,URI="fixture.key"\n#EXTINF:');
    const calls=[];
    await assert.rejects(p.hlsDownload(base,()=>true,()=>{},async url=>{
      calls.push(url);
      assert.equal(url,base,'must stop before any other request');
      return {url,bytes:enc.encode(protectedPlaylist)};
    }),e=>e instanceof p.HLSProtectionError&&e.report.kind==='aes128');
    assert.deepEqual(calls,[base]);
    const result=await p.hlsDownload(base,()=>true,()=>{},async url=>{
      if(url===base)return {url,bytes:enc.encode(playlist)};
      assert.equal(url,plan.segments[0]);return {url,bytes:Uint8Array.from(clear)};
    });
    const mp4=await p.remuxTS(offlineResult,()=>true,()=>{});
    assert.deepEqual(Buffer.from(result.parts[0]),Buffer.from(offlineResult.parts[0]));
    assert.equal(mp4.ext,'mp4');
    const prepared=p.prepareExport(mp4,snapshot);
    assert.equal(prepared.embedded,true);
    const output=Buffer.concat(prepared.parts.map(x=>Buffer.from(x)));
    assert.ok(output.includes(Buffer.from('dc:source')));
    writeFileSync(join(dir,'result.mp4'),output);
    const info=probe('result.mp4');
    const video=info.streams.find(s=>s.codec_type==='video');
    const audio=info.streams.find(s=>s.codec_type==='audio');
    assert.equal(video?.codec_name,'h264');
    assert.equal(audio?.codec_name,'aac');
    assert.equal(video.width,160);assert.equal(video.height,90);
    assert.ok(Math.abs(Number(info.format.duration)-2)<0.35);
    // Decode both tracks, not just inspect container headers.
    ff(['-xerror','-i','result.mp4','-map','0:v:0','-map','0:a:0','-f','null','-']);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('offline import accepts only owner-provided local assets and rejects remote/key rotation/DRM',()=>{
  const input='#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:42\n#EXT-X-KEY:METHOD=AES-128,URI="owned.key"\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST';
  const plan=p.localAESPlan(input);
  assert.equal(plan.keyName,'owned.key');assert.equal(plan.sequence,42n);
  assert.equal(p.localImportOrigin('http://localhost:8000/'),true);
  assert.equal(p.localImportOrigin('http://127.0.0.1:8000/'),true);
  assert.equal(p.localImportOrigin('https://localhost.example.invalid/'),false);
  assert.equal(p.localImportOrigin('https://example.invalid/'),false);
  for(const bad of [
    input.replace('owned.key','https://example.invalid/owned.key'),
    input.replace('owned.key','../owned.key'),
    input.replace('a.ts','https://example.invalid/a.ts'),
    input.replace('a.ts','../a.ts'),
    input.replace('METHOD=AES-128','METHOD=SAMPLE-AES'),
    input.replace('METHOD=AES-128','METHOD=AES-128,KEYFORMAT="com.apple.streamingkeydelivery"'),
    input.replace('#EXTINF:2,','#EXT-X-KEY:METHOD=AES-128,URI="other.key"\n#EXTINF:2,'),
    input.replace('#EXTINF:2,','#EXT-X-DISCONTINUITY\n#EXTINF:2,'),
    input.replace('#EXT-X-ENDLIST','')
  ])assert.throws(()=>p.localAESPlan(bad),/本機 HLS/);
  assert.throws(()=>p.parseHLS(input,base),e=>e instanceof p.HLSProtectionError);
});
test('offline AES decrypts own synthetic segments with explicit or sequence IV, validates size and cancellation',async()=>{
  const key=randomBytes(16),clear=ts(7);
  for(const explicit of [true,false]){
    const iv=Buffer.alloc(16);iv[15]=explicit?5:42;
    const cipher=createCipheriv('aes-128-cbc',key,iv);
    const encrypted=Buffer.concat([cipher.update(clear),cipher.final()]);
    const manifest='#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:42\n#EXT-X-KEY:METHOD=AES-128,URI="owned.key"'+(explicit?',IV=0x5':'')+'\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST';
    const calls=[],keyCopy=Uint8Array.from(key);
    const read=async(name,limit)=>{calls.push(name);assert.ok(limit>0);return name==='owned.key'?keyCopy:Uint8Array.from(encrypted);};
    const result=await p.importLocalAES(manifest,read,()=>true);
    assert.deepEqual(Array.from(result.parts[0]),Array.from(clear));
    assert.deepEqual(calls,['owned.key','a.ts']);
    assert.ok(keyCopy.every(x=>x===0));
    await assert.rejects(p.importLocalAES(manifest,async(name)=>name==='owned.key'?new Uint8Array(15):Uint8Array.from(encrypted),()=>true),/16 bytes/);
    await assert.rejects(p.importLocalAES(manifest,async(name)=>name==='owned.key'?Uint8Array.from(key):new Uint8Array(15),()=>true),/大小異常/);
    await assert.rejects(p.importLocalAES(manifest,async()=>{throw Error('unexpected read');},()=>false),/取消/);
  }
  key.fill(0);
});

test('resource discovery recognizes exposed HLS MIME even without extension',()=>{
  const candidates=p.manifestCandidates([
    {name:'https://example.invalid/media?id=synthetic',contentType:'application/vnd.apple.mpegurl'},
    {name:'https://example.invalid/denied',contentType:'application/vnd.apple.mpegurl',responseStatus:403},
    {name:'https://user:secret@example.invalid/hidden',contentType:'application/vnd.apple.mpegurl'},
    {name:'http://example.invalid/downgrade',contentType:'application/vnd.apple.mpegurl'},
    {name:'https://example.invalid/ordinary',contentType:'application/json'}
  ],page);
  assert.equal(candidates.length,1);
  assert.equal(candidates[0].kind,'hls');
  assert.equal(candidates[0].display,'https://example.invalid/media');
});
test('discovery cache is bounded, deduplicated and cleared on navigation',()=>{
  const cache=p.createDiscovery(page);
  cache.update(Array.from({length:30},(_,i)=>({name:'https://example.invalid/'+i+'.m3u8'})),page);
  assert.equal(cache.list(page).length,20);
  cache.update([{name:'https://example.invalid/new.m3u8'},{name:'https://example.invalid/new.m3u8'}],page);
  assert.match(cache.list(page)[0].url,/new\.m3u8$/);
  assert.equal(cache.list(page).length,20);
  const next='https://example.invalid/another';
  assert.equal(cache.list(next).length,0);
  cache.update([{name:'https://example.invalid/another.m3u8'}],next);
  assert.equal(cache.list(next).length,1);
  cache.clear();assert.equal(cache.list(next).length,0);
});
test('HLS rejects nonpositive or malformed segment duration',()=>{
  for(const value of ['0','-1','Infinity','abc'])assert.throws(()=>p.parseHLS(media.replace('EXTINF:2','EXTINF:'+value),base),p.HLSError);
});
test('generated multi-segment clear HLS: ordered download, remux and complete decode',{timeout:60000},async ctx=>{
  if(['ffmpeg','ffprobe'].some(bin=>spawnSync(bin,['-version'],{stdio:'ignore',timeout:5000}).status!==0)){
    if(process.env.PVD_REQUIRE_FFMPEG==='1')assert.fail('Required FFmpeg/ffprobe not installed');
    ctx.skip('FFmpeg/ffprobe not installed');return;
  }
  const dir=mkdtempSync(join(tmpdir(),'pvd-multi-'));
  const ff=args=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error',...args],{cwd:dir,timeout:20000,stdio:'pipe',maxBuffer:4*1024*1024});
  try{
    ff(['-f','lavfi','-i','testsrc2=size=160x90:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','6','-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-g','25','-sc_threshold','0','-c:a','aac','-f','hls','-hls_time','2','-hls_playlist_type','vod','-hls_segment_filename','part-%02d.ts','multi.m3u8']);
    const raw=readFileSync(join(dir,'multi.m3u8'),'utf8');
    const plan=p.parseHLS(raw,base);
    assert.equal(plan.segments.length,3);
    const original=Array.from(plan.segments,url=>readFileSync(join(dir,new URL(url).pathname.split('/').pop())));
    const result=await p.hlsDownload(base,()=>true,()=>{},async url=>{
      if(url===base)return {url,bytes:enc.encode(raw)};
      const index=plan.segments.indexOf(url);assert.ok(index>=0);
      return {url,bytes:Uint8Array.from(original[index])};
    });
    assert.deepEqual(Array.from(result.parts,x=>Buffer.from(x)),original);
    const mp4=await p.remuxTS(result,()=>true,()=>{});
    const prepared=p.prepareExport(mp4,snapshot);
    assert.equal(prepared.embedded,true);
    writeFileSync(join(dir,'multi.mp4'),Buffer.concat(prepared.parts.map(x=>Buffer.from(x))));
    const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,width,height:format=duration','-of','json','multi.mp4'],{cwd:dir,encoding:'utf8',timeout:10000}));
    assert.ok(info.streams.some(x=>x.codec_name==='h264'&&x.width===160&&x.height===90));
    assert.ok(info.streams.some(x=>x.codec_name==='aac'));
    assert.ok(Math.abs(Number(info.format.duration)-6)<0.4);
    ff(['-xerror','-i','multi.mp4','-map','0:v:0','-map','0:a:0','-f','null','-']);

    // Force the large-output path with a tiny limit in a separate copy.
    const small={...sandbox,window:{}};small.window.top=small.window.self=small.window;
    const limit='HLS_LIMIT=512*1024*1024';assert.equal(source.split(limit).length,2);
    runInNewContext(source.replace(limit,'HLS_LIMIT=1024').replace(anchor,'globalThis.largeTest={remuxTS,prepareExport};'+anchor),small);
    const large=await small.largeTest.remuxTS(result,()=>true,()=>{});
    const largeExport=small.largeTest.prepareExport(large,snapshot);
    assert.ok(large.parts.every(part=>part instanceof Blob));
    assert.equal(largeExport.embedded,true);
    assert.equal(largeExport.info.file_size_bytes,prepared.info.file_size_bytes);
    assert.deepEqual(Buffer.from(await new Blob(large.parts).arrayBuffer()),Buffer.concat(mp4.parts.map(x=>Buffer.from(x))),'Blob output is byte-identical');

    // A missing segment keeps its place on the timeline instead of shortening it.
    const gap=await p.remuxTS({...result,parts:[result.parts[0],result.parts[2]],missingSegments:[2]},()=>true,()=>{});
    assert.equal(gap.ext,'mp4');
    writeFileSync(join(dir,'gap.mp4'),Buffer.concat(gap.parts.map(x=>Buffer.from(x))));
    ff(['-xerror','-i','gap.mp4','-map','0:v:0','-map','0:a:0','-f','null','-']);
    for(const track of ['v:0','a:0']){
      const times=execFileSync('ffprobe',['-v','error','-select_streams',track,'-show_entries','packet=dts_time','-of','csv=p=0','gap.mp4'],{cwd:dir,encoding:'utf8',timeout:10000}).trim().split(/\r?\n/).map(parseFloat);
      const steps=times.slice(1).map((time,index)=>time-times[index]);
      assert.ok(steps.every(step=>step>0));
      assert.ok(Math.abs(Math.max(...steps)-2)<0.1,'2-second gap remains in '+track);
    }

    assert.match(raw,/^#EXT-X-PLAYLIST-TYPE:VOD$/m);
    const primary=new URL('primary/variant.m3u8',base).href;
    const alternate=new URL('alternate/variant.m3u8',base).href;
    const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=160x90,CODECS="avc1.42c01f,mp4a.40.2"\n'+
      'primary/variant.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=160x90,CODECS="avc1.42c01f,mp4a.40.2"\nalternate/variant.m3u8';
    const files=new Map(plan.segments.map((url,index)=>[new URL(url).pathname.split('/').pop(),index]));
    const alternateMiddle=Uint8Array.from(original[1]);
    // A donor rendition can increment its packet counters independently.
    for(let offset=3;offset<alternateMiddle.length;offset+=188){
      const header=alternateMiddle[offset];
      alternateMiddle[offset]=(header&0xf0)|((header+3)&0x0f);
    }
    async function recover(alternatePlaylist,requests=[]){
      const read=async url=>{
        requests.push(url);
        if(url===base)return {url,bytes:enc.encode(master)};
        if(url===primary)return {url,bytes:enc.encode(raw)};
        if(url===alternate)return {url,bytes:enc.encode(alternatePlaylist)};
        const path=new URL(url).pathname;
        const index=files.get(path.split('/').pop());
        assert.notEqual(index,undefined);
        const bytes=index!==1?Uint8Array.from(original[index]):path.includes('/alternate/')?alternateMiddle:pngPrefix;
        return {url,bytes};
      };
      return p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),undefined,null,null,true);
    }
    await ctx.test('recovers a PNG-only gap from an aligned same-master rendition',async()=>{
      const repaired=await recover(raw);
      assert.equal(repaired.ext,'ts');
      assert.deepEqual(Array.from(repaired.repairedSegments||[]),[2]);
      assert.deepEqual(Array.from(repaired.missingSegments||[]),[]);
      const withoutCounters=bytes=>Buffer.from(bytes).map((value,index)=>index%188===3?value&0xf0:value);
      assert.deepEqual(Array.from(repaired.parts,withoutCounters),original.map(withoutCounters));
      const continuity=new Map();
      for(const part of repaired.parts)for(let offset=0;offset<part.length;offset+=188){
        const pid=((part[offset+1]&0x1f)<<8)|part[offset+2],header=part[offset+3];
        if(pid===0x1fff)continue;
        const previous=continuity.get(pid),current=header&0x0f;
        if(previous!==undefined)assert.equal(current,(previous+Number(!!(header&0x10)))&0x0f,'continuous packet counter for PID '+pid);
        continuity.set(pid,current);
      }
      writeFileSync(join(dir,'repaired.ts'),Buffer.concat(repaired.parts));
      ff(['-xerror','-i','repaired.ts','-map','0:v:0','-map','0:a:0','-f','null','-']);
    });
    await ctx.test('does not use a shifted or protected alternate rendition',async()=>{
      const cases=[
        raw.replace(/^#EXTINF:[^,\r\n]+,/m,'#EXTINF:3,'),
        raw.replace('#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-KEY:METHOD=AES-128,URI="blocked.key"'),
      ];
      for(const blocked of cases){
        const requests=[];
        const incomplete=await recover(blocked,requests);
        assert.deepEqual(Array.from(incomplete.repairedSegments||[]),[]);
        assert.deepEqual(Array.from(incomplete.missingSegments||[]),[2]);
        assert.ok(!requests.some(url=>url.includes('/alternate/')&&url.endsWith('.ts')),'does not request segments from an incompatible playlist');
      }
    });
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('master playlist accepts ordinary comments and quoted comma attributes without losing top quality',()=>{
  const m='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=200,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"\n# ordinary comment\nhigh.m3u8';
  assert.equal(p.parseHLS(m,base).variants[0].height,1080);
  assert.equal(p.parseHLS(m,base).variants[0].url,new URL('high.m3u8',base).href);
});
test('malformed master attributes and missing variant URLs never silently select a lower quality',()=>{
  const valid='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=640x360\nlow.m3u8\n';
  for(const suffix of [
    '#EXT-X-STREAM-INF:BANDWIDTH=200,BANDWIDTH=1\nhigh.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,garbage,RESOLUTION=1920x1080\nhigh.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=0\nhigh.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,AVERAGE-BANDWIDTH=NaN\nhigh.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,RESOLUTION=1920x0\nhigh.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=200',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1.640028,mp4a.40.2\nhigh.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,\nhigh.m3u8'
  ])assert.throws(()=>p.parseHLS(valid+suffix,base),p.HLSError);
});
test('VOD rejects duplicate map attributes and media beyond end marker',()=>{
  assert.throws(()=>p.parseHLS(media.replace('#EXTINF:2,','#EXT-X-MAP:URI="init.mp4",URI="other.mp4"\n#EXTINF:2,'),base),p.HLSError);
  assert.throws(()=>p.parseHLS(media+'\n#EXTINF:1,\nextra.ts',base),p.HLSError);
  assert.throws(()=>p.parseHLS(media+'\n#EXT-X-ENDLIST',base),p.HLSError);
  assert.equal(p.parseHLS(media+'\n# ordinary comment',base).segments.length,2);
});
// One complete 1 x 1 RGBA PNG ending at byte 70, including the IEND CRC.
const pngPrefix=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64'));
test('PNG-prefixed HLS media exports just the original clear TS packets in order',async()=>{
  const wrapped=ts(1),plainTS=ts(2);
  const read=async url=>({url,bytes:url===base?enc.encode(media):url.endsWith('a.ts')?concatBlobParts([pngPrefix,wrapped]):plainTS});
  const result=await p.hlsDownload(base,()=>true,()=>{},read);
  assert.equal(result.ext,'ts');
  assert.deepEqual(Array.from(result.parts),[wrapped,plainTS]);
});
test('PNG-prefixed HLS rejects image-only responses, invalid PNG boundaries and scrambled TS',async()=>{
  const clear=ts(1),scrambled=ts(2),wrongSignature=pngPrefix.slice();
  scrambled[188+3]=0x80;
  wrongSignature[0]=0;
  const cases=[
    ['image only',pngPrefix],
    ['invalid signature',concatBlobParts([wrongSignature,clear])],
    ['missing IDAT',concatBlobParts([pngPrefix.subarray(0,33),pngPrefix.subarray(-12),clear])],
    ['truncated end chunk',concatBlobParts([pngPrefix.subarray(0,pngPrefix.length-1),clear])],
    ['scrambled second packet',concatBlobParts([pngPrefix,scrambled])],
  ];
  const manifest=enc.encode(media);
  for(const [description,bytes] of cases){
    const read=async url=>({url,bytes:url===base?manifest:url.endsWith('a.ts')?bytes:clear});
    await assert.rejects(p.hlsDownload(base,()=>true,()=>{},read),p.HLSError,description);
    if(description!=='image only'){
      await assert.rejects(p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),undefined,null,null,true),p.HLSError,description);
    }
  }
});
test('PNG-only gaps require opt-in and surviving TS remains in playlist order',async()=>{
  const manifest=enc.encode('#EXTM3U\n#EXTINF:2,\na.ts\n#EXTINF:3,\nb.ts\n#EXTINF:1,\nc.ts\n#EXT-X-ENDLIST');
  const first=ts(1),last=ts(3);
  const segments=new Map([
    ['a.ts',concatBlobParts([pngPrefix,first])],
    ['b.ts',pngPrefix],
    ['c.ts',last],
  ]);
  const read=async url=>({url,bytes:url===base?manifest:segments.get(new URL(url).pathname.split('/').at(-1))});
  await assert.rejects(p.hlsDownload(base,()=>true,()=>{},read),p.HLSError);
  const result=await p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),undefined,null,null,true);
  assert.equal(result.ext,'ts');
  assert.deepEqual(Array.from(result.parts),[first,last]);
  assert.deepEqual(Array.from(result.missingSegments),[2]);
});
test('re-fetch the same rendition before repairing a PNG-only gap',async()=>{
  const packets=ts(42),attempts=[];
  const read=async(url,_limit,_valid,_playlist,_signal,_blob,_public,reload)=>{
    if(url===base)return {url,bytes:enc.encode('#EXTM3U\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST')};
    attempts.push([url,!!reload]);
    return {url,bytes:reload?packets:pngPrefix};
  };
  const result=await p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),undefined,null,null,true);
  assert.deepEqual(attempts,[['https://example.invalid/hls/a.ts',false],['https://example.invalid/hls/a.ts',true]]);
  assert.deepEqual(result.parts[0],packets);
  assert.equal(result.repairedSegments,undefined);
  assert.equal(result.missingSegments,undefined);
});
test('PNG-only playlist rejects partial export when all segments are missing',async()=>{
  const manifest=enc.encode(media);
  const read=async url=>({url,bytes:url===base?manifest:pngPrefix});
  await assert.rejects(p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),undefined,null,null,true),p.HLSError);
});
test('both fMP4 output modes reject open-ended and protected fragments',async()=>{
  const manifest='#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\na.m4s\n#EXT-X-ENDLIST';
  const init=concatBlobParts([box('ftyp'),box('moov')]);
  const open=box('mdat',Uint8Array.of(1));
  new DataView(open.buffer).setUint32(0,0);
  const cases=[concatBlobParts([box('moof'),open]),concatBlobParts([box('moof'),box('pssh'),box('mdat',Uint8Array.of(1))])];
  for(const bytes of cases)for(const disk of [false,true]){
    const written=[];
    const read=async url=>({url,bytes:url===base?enc.encode(manifest):url.endsWith('init.mp4')?init:bytes});
    await assert.rejects(p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{},disk?{write:async part=>written.push(part)}:null),p.HLSError);
    assert.equal(written.length,disk?1:0);
  }
});
test('generated real fMP4 HLS: buffered and disk outputs agree and decode',{timeout:60000},async ctx=>{
  if(['ffmpeg','ffprobe'].some(bin=>spawnSync(bin,['-version'],{stdio:'ignore',timeout:5000}).status!==0)){
    if(process.env.PVD_REQUIRE_FFMPEG==='1')assert.fail('Required FFmpeg/ffprobe not installed');
    ctx.skip('FFmpeg/ffprobe not installed');return;
  }
  const dir=mkdtempSync(join(tmpdir(),'pvd-fmp4-'));
  const ff=args=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error',...args],{cwd:dir,timeout:20000,stdio:'pipe',maxBuffer:4*1024*1024});
  try{
    ff(['-f','lavfi','-i','testsrc2=size=160x90:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','6','-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-g','25','-sc_threshold','0','-c:a','aac','-f','hls','-hls_time','2','-hls_playlist_type','vod','-hls_segment_type','fmp4','-hls_segment_filename','part-%02d.m4s','multi.m3u8']);
    const raw=readFileSync(join(dir,'multi.m3u8'),'utf8'),plan=p.parseHLS(raw,base);
    assert.equal(plan.segments.length,3);assert.ok(plan.map);
    const read=async url=>({url,bytes:url===base?enc.encode(raw):Uint8Array.from(readFileSync(join(dir,new URL(url).pathname.split('/').pop())))});
    const buffered=await p.hlsDownload(base,()=>true,()=>{},read);
    const prepared=p.prepareExport(buffered,snapshot);
    assert.equal(prepared.embedded,true);
    const written=[];
    const result=await p.streamExport({createWritable:async()=>({write:async bytes=>written.push(bytes),close:async()=>{},abort:async()=>{}})},sink=>p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{},sink),snapshot,{},()=>true);
    assert.equal(result.embedded,true);
    // Each export has its own completion time in XMP; compare original media
    // bytes independently and verify both metadata packets.
    assert.deepEqual(Array.from(prepared.parts.slice(0,-1),x=>Buffer.from(x)),written.slice(0,-1).map(x=>Buffer.from(x)));
    for(const parts of [prepared.parts,written]){
      assert.ok(Buffer.from(parts.at(-1)).includes(Buffer.from('dc:source')));
      assert.ok(Buffer.from(parts.at(-1)).includes(Buffer.from('xmp:MetadataDate')));
    }
    writeFileSync(join(dir,'result.mp4'),Buffer.concat(prepared.parts.map(x=>Buffer.from(x))));
    writeFileSync(join(dir,'disk.mp4'),Buffer.concat(written.map(x=>Buffer.from(x))));
    for(const name of ['result.mp4','disk.mp4'])ff(['-xerror','-i',name,'-map','0:v:0','-map','0:a:0','-f','null','-']);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('circular overlay retains progress, status text, accessibility and resets percent on completion',()=>{
  const button={dataset:{},setAttribute(name,value){this[name]=value;}};
  const entry={button,label:{},detail:{},bar:{style:{}}};
  p.status(entry,'下載影片');
  assert.equal(button.dataset.state,'idle');
  assert.equal(button.dataset.progress,'');
  assert.equal(entry.label.textContent,'下載');
  assert.equal(entry.detail.textContent,'原始畫質');
  p.updateProgress(entry,'65%','1080p · 5.2 MiB/s',.65);
  assert.equal(button.dataset.state,'busy');
  assert.equal(button.dataset.progress,'65%');
  assert.equal(entry.bar.style.width,'65%');
  assert.match(button['aria-label'],/點擊取消/);
  p.updateProgress(entry,'封裝 MP4','本機處理',1);
  assert.equal(button.dataset.progress,'');
  p.status(entry,'MP4 已交付儲存（XMP）');
  assert.equal(button.dataset.state,'done');
  assert.equal(button.dataset.progress,'');
  assert.equal(entry.bar.style.width,'100%');
  assert.match(source,/border-radius:50%/);
  assert.ok(source.includes('.trigger:hover .copy,.trigger:focus-visible .copy'));
  assert.ok(source.includes('content:attr(data-progress)'));
});

test('inline choices preserve descending quality, label unsupported audio, and do not display URLs',()=>{
  const master='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO="a"\nhigh.m3u8?token=synthetic\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nlow.m3u8';
  const plan=p.parseHLS(master,base,true),options=p.inlineChoices(plan);
  assert.equal(options.length,2);
  assert.match(options[0].label,/1080p.*最高畫質/);
  assert.equal(options[0].disabled,true);
  assert.match(options[0].detail,/分離音軌/);
  assert.equal(options[1].disabled,false);
  assert.equal(options[1].label,'720p');
  assert.ok(options.every(x=>!x.label.includes('synthetic')&&!x.detail.includes('synthetic')));
  const single=p.inlineChoices(p.parseHLS(media,base,true));
  assert.equal(single.length,1);assert.equal(single[0].variant,null);assert.match(single[0].detail,/0m 5s/);
});
test('inline quality uses exact current variant rather than stale ordinal, and rejects changed/protected plans before media requests',async()=>{
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nlow.m3u8';
  const chosen=p.parseHLS(master,base,true).variants[1],calls=[];
  const child='#EXTM3U\n#EXTINF:2,\nsegment.ts\n#EXT-X-ENDLIST';
  const readWith=raw=>async url=>{
    calls.push(url);
    if(url===base)return {url,bytes:enc.encode(raw)};
    if(url.endsWith('/low.m3u8'))return {url,bytes:enc.encode(child)};
    if(url.endsWith('/segment.ts'))return {url,bytes:ts(1)};
    throw Error('unexpected read');
  };
  const result=await p.hlsDownload(base,()=>true,()=>{},readWith(master),new AbortController(),async()=>{},null,{variant:chosen});
  assert.equal(result.quality.height,720);assert.equal(calls.length,3);
  for(const raw of [
    master.replace('low.m3u8','changed.m3u8'),
    master.replace('BANDWIDTH=2000000','BANDWIDTH=2100000'),
    master.replace('#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720','#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,AUDIO="a"'),
    child,
    master.replace('#EXTM3U','#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="synthetic.key"')
  ]){
    calls.length=0;
    await assert.rejects(p.hlsDownload(base,()=>true,()=>{},readWith(raw),new AbortController(),async()=>{},null,{variant:chosen}),p.HLSError);
    assert.deepEqual(calls,[base]);
  }
  calls.length=0;
  await assert.rejects(p.hlsDownload(base,()=>true,()=>{},readWith(master),new AbortController(),async()=>{},null,{variant:null}),p.HLSError);
  assert.deepEqual(calls,[base]);
});
test('quality choices estimate size from the known duration and warn near the buffered limit',()=>{
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=24000000,RESOLUTION=1920x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1048576,RESOLUTION=1280x720\nlow.m3u8';
  const plan=p.parseHLS(master,base,true),options=p.inlineChoices(plan,800);
  assert.match(options[0].detail,/2289 MiB，可能超過 2 GiB 上限/);
  assert.equal(options[0].disabled,false);
  assert.match(options[1].detail,/約 100 MiB$/);
  assert.ok(p.inlineChoices(plan).every(x=>!x.detail.includes('MiB')));
});
test('website HLS over 512 MiB completes and still stops at 2 GiB',async()=>{
  // One shared buffer keeps the test small while every segment counts in full.
  const size=Math.floor(60*1048576/188)*188,segment=new Uint8Array(size);
  for(let i=0;i<size;i+=188)segment[i]=0x47;
  const list=count=>'#EXTM3U\n'+Array.from({length:count},(_,i)=>'#EXTINF:2,\ns'+i+'.ts\n').join('')+'#EXT-X-ENDLIST';
  const run=count=>p.hlsDownload(base,()=>true,()=>{},async url=>({url,bytes:url===base?enc.encode(list(count)):segment}),new AbortController(),async()=>{});
  const result=await run(10);
  assert.equal(result.parts.length,10);
  await assert.rejects(run(36),/2 GiB.*較低畫質/);
});
test('a menu choice reuses its master only for the same source and still validates it',async()=>{
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nlow.m3u8';
  const variant=p.parseHLS(master,base,true).variants[1],calls=[];
  const read=async url=>{calls.push(url);return {url,bytes:url===base?enc.encode(master):url.endsWith('/low.m3u8')?enc.encode('#EXTM3U\n#EXTINF:2,\nsegment.ts\n#EXT-X-ENDLIST'):ts(1)};};
  const run=inline=>p.hlsDownload(base,()=>true,()=>{},read,new AbortController(),async()=>{},null,inline);
  const kept={url:base,source:base,bytes:enc.encode(master)};
  assert.equal((await run({variant,master:kept})).quality.height,720);
  assert.ok(!calls.includes(base));
  calls.length=0;await run({variant,master:{...kept,source:base+'?other'}});
  assert.equal(calls[0],base);
  calls.length=0;
  await assert.rejects(run({variant,master:{...kept,bytes:enc.encode(master.replace('#EXTM3U','#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="synthetic.key"'))}}),p.HLSError);
  assert.deepEqual(calls,[]);
});
test('quality panel geometry fits narrow viewports and flips above near bottom',()=>{
  const p1={left:25,top:20,width:36,height:36};
  const g=p.panelGeometry(p1,{width:320,height:180});
  assert.equal(g.width,280);assert.equal(g.up,false);
  assert.ok(p1.left+g.left>=8);assert.ok(p1.left+g.left+g.width<=312);
  const p2={left:270,top:350,width:36,height:36},up=p.panelGeometry(p2,{width:320,height:400});
  assert.equal(up.up,true);assert.ok(up.maxHeight>200);
  const p3={left:10,top:10,width:30,height:30},n=p.panelGeometry(p3,{width:140,height:160});
  assert.equal(n.width,124);assert.equal(p3.left+n.left,8);
});

test('diagnostic fallback only appears on enabled non-fullscreen pages without visible controls',()=>{
  assert.equal(p.shouldShowFallback(true,false,0),true);
  assert.equal(p.shouldShowFallback(false,false,0),false);
  assert.equal(p.shouldShowFallback(true,true,0),false);
  assert.equal(p.shouldShowFallback(true,false,1),false);
});
test('page diagnostics count resource candidates even with no accessible videos and omit private URLs',()=>{
  const top={},child={};
  const info={docs:[top,child],frames:3,blocked:2,limited:0};
  const resources=new Map([[top,[{kind:'hls',url:'https://example.invalid/synthetic?token=private'}]],[child,[{kind:'hls'},{kind:'dash'}]]]);
  let calls=0;
  const summary=p.pageDiagnosticSummary(info,[],doc=>{calls++;return resources.get(doc);},new Map());
  assert.equal(calls,2);
  assert.deepEqual(plain(summary),{videos:0,shown:0,frames:3,readable:1,blocked:2,limited:0,hls:2,dash:1});
  const msg=p.pageDiagnosticText(summary);
  assert.match(msg,/文件候選 HLS：2；DASH：1/);
  assert.match(msg,/未確認歸屬/);
  assert.match(msg,/未讀取到 HTML5 Video/);
  assert.ok(!msg.includes('https://'));
  assert.ok(!msg.includes('private'));
});
test('diagnostics distinguish inaccessible or hidden overlays from visible ones',()=>{
  const a={},b={},c={},d={},info={docs:[{}],frames:0,blocked:0,limited:0};
  const entries=new Map([[a,{host:{isConnected:true,hidden:true}}],[b,{host:{isConnected:false,hidden:false}}],[c,{host:{isConnected:true,hidden:false}}]]);
  const summary=p.pageDiagnosticSummary(info,[a,b,c,d],()=>[],entries);
  assert.equal(summary.videos,4);assert.equal(summary.shown,1);
  assert.match(p.pageDiagnosticText({...summary,shown:0}),/尚未有符合定位及可見性條件/);
});

test('cross-origin frames start automatically unless the site or an ancestor is disabled',()=>{
  const top='https://parent.example.invalid',player='https://player.example.invalid',nested='https://nested.example.invalid';
  const check=(own,actual,isTop,ancestors,disabled=[])=>plain(p.framePolicy(own,actual,isTop,ancestors,disabled));
  assert.deepEqual(check(top,top,true,[]),{root:true,allowed:true,top});
  assert.equal(check(top,top,true,[],[top]).allowed,false);
  assert.deepEqual(check(player,player,false,[top]),{root:true,allowed:true,top});
  assert.equal(check(player,player,false,[top],[top]).allowed,false);
  assert.equal(check(player,player,false,[top],[player]).allowed,false);
  assert.equal(check(player,player,false,[player,top]).root,false);
  assert.equal(check(nested,nested,false,[player,top],[player]).allowed,false);
  assert.equal(check(nested,nested,false,[player,top]).allowed,true);
  assert.equal(check(player,'null',false,[top]).root,false);
  assert.equal(check(player,player,false,[]).root,false);
  assert.equal(check(player,player,false,['null',top]).root,false);
  assert.equal(p.exactOrigin('https://player.example.invalid/a'),null);
  assert.equal(p.exactOrigin('https://user@player.example.invalid'),null);
});
test('frame metadata enables early isolated execution without network privilege escalation',()=>{
  const metadata=source.slice(0,source.indexOf('// ==/UserScript=='));
  assert.match(metadata,/\/\/ @run-at\s+document-start/);
  assert.doesNotMatch(metadata,/@noframes|@connect|@require|GM_xmlhttpRequest/);
  assert.match(metadata,/@grant\s+GM_addValueChangeListener/);
  assert.ok(source.includes("GM_addValueChangeListener(KEY,reconcile)"));
  assert.ok(source.includes("document.addEventListener('DOMContentLoaded',reconcile,{once:true})"));
});

test('readable HLS responses can identify CDN playlists while standalone URLs remain unsigned and same-origin',()=>{
  const url='https://example.invalid/playlist';
  assert.equal(p.observedManifest(url,media,200,page),url);
  for(const detected of ['https://other.invalid/playlist',url+'?format=hls']){
    assert.equal(p.observedManifest(detected,media,200,page),detected);
    assert.equal(p.ownedManifestURL(detected,page),null);
  }
  for(const bad of ['http://other.invalid/playlist',url+'#x','https://user:pass@example.invalid/playlist','data:text/plain,x'])
    assert.equal(p.observedManifest(bad,media,200,page),null);
  assert.equal(p.observedManifest(url,media,403,page),null);
  assert.equal(p.observedManifest(url,'hello',200,page),null);
  assert.equal(p.observedManifest(url,media+'x'.repeat(1048576),200,page),null);
});
test('passive response observer preserves native results and restores originals',async()=>{
  class R{constructor(url,text){this.url=url;this.body=text;this.status=200;this.type='basic';}text(){return Promise.resolve(this.body);}}
  const original=R.prototype.text,found=[];
  const observer=p.installManifestObserver({Response:R},(u,s)=>s===200&&!!p.ownedManifestURL(u,page),(u,t,s)=>{const v=p.observedManifest(u,t,s,page);if(v)found.push(v);});
  assert.equal(observer.count,1);
  assert.equal(await new R('https://example.invalid/playlist',media).text(),media);
  await new R('https://other.invalid/playlist',media).text();
  await new R('https://example.invalid/no','ordinary text').text();
  assert.deepEqual(found,['https://example.invalid/playlist']);
  observer.stop();assert.equal(R.prototype.text,original);
  await new R('https://example.invalid/another',media).text();
  assert.equal(found.length,1);
});
test('standalone transport rejects unrelated origins and signed URLs before fetch',async()=>{
  for(const url of ['https://other.invalid/playlist','https://example.invalid/playlist?token=x'])
    await assert.rejects(p.hlsRead(url,100,()=>true,true,null,false,true),/同源無簽名/);
});
