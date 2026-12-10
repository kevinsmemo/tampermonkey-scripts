// Dependency-free regression fixtures; no live social-media requests.
async function runSuite(source) {
  let n=0;
  function check(ok,label){if(!ok)throw Error(label);n++;}
  new Function(source);check(true,'syntax');
  class Enc{encode(s){return Uint8Array.from(unescape(encodeURIComponent(s)),c=>c.charCodeAt(0));}}
  class U{
    constructor(raw,base){
      if(typeof raw!=='string'||!raw)throw Error('URL');
      const v=raw.startsWith('/')?String(base).replace(/^(https?:\/\/[^/]+).*$/,'$1')+raw:raw;
      const m=/^(https?):\/\/([^/?#]+)(\/[^?#]*)?(.*)$/.exec(v);
      if(!m)throw Error('URL');
      this.href=v;this.protocol=m[1]+':';this.hostname=m[2];this.pathname=m[3]||'/';this.origin=m[1]+'://'+m[2];
    }
  }
  const loc={hostname:'www.threads.com',origin:'https://www.threads.com',href:'https://www.threads.com/',pathname:'/'};
  const instrumented=source.replace('  function initThreads(){','  function initThreads(){ return {selectThreadCurrent,preferViewerRecord,sameThumbBox,viewerToolbarPosition,guardThreadThumbEvent,thumbHitAction};')
    .replace('  function initInstagram() {','  function initInstagram() { return {igParse,storyGroupData,gridCurrent,chooseStoryLayout,selectRouteReel,exactReelFile,readyGridNode,gridCorner,completeIGPost,preferIGRecord,igCollect,uniqueVideoIdentity,igIdentity,matchCurrent};')
    .replace('  registerSettings();applyMediaPreferences();','  return {settings,normalizeSettings,runtime,completeMediaRecord,mediaName,mediaURL,xmpPacket,xmpEmbed,postDate,twDate,outsideMediaPosition,mediaTopVisible,initThreads,initInstagram};');
  // The original userscript is an IIFE; return its result from the wrapper.
  const code=instrumented.replace('(() => {','return (() => {');
  const api=new Function('GM_getValue','document','location','URL','TextEncoder',code)(()=>({metadata:false,debug:true,extra:'ignored'}),{body:null},loc,U,Enc);
  const th=api.initThreads(),ig=api.initInstagram();
  check(api.settings.metadata===false&&api.settings.debug&&!('extra' in api.settings),'settings validation');
  check(api.normalizeSettings({metadata:'false'}).metadata===true,'settings defaults');
  check(api.mediaURL('https://s.fbcdn.net/a.mp4')!==null,'allowed media');
  check(api.mediaURL('https://fbcdn.net.evil.test/a.mp4')===null,'deny spoofed domain');
  check(api.mediaURL('https://s.fbcdn.net/a.m3u8')===null,'reject streaming manifest');
  const file={type:'video',url:'https://s.fbcdn.net/a.mp4',position:1},still={type:'image',url:'https://s.fbcdn.net/a.jpg',position:1};
  const snap={type:'video',url:null,path:null,poster:null};
  check(th.selectThreadCurrent(snap,[file],{total:1})?.url===file.url,'single blob video');
  check(th.selectThreadCurrent(snap,[file],{total:2})===null,'no ambiguous carousel guess');
  check(th.selectThreadCurrent(snap,[still],{total:1})===null,'no poster substitution');
  check(th.preferViewerRecord({files:[file],total:1},{files:[still],total:1}).files[0]===file,'keep video record');
  const meta={published:'2026-11-23T18:00:00Z',platform:'Threads',account:'user',code:'ABC123',ordinal:2};
  check(api.mediaName(file,meta,'.mp4')==='20261124_Threads_user_ABC123_02.mp4','Taiwan date and filename');
  check(api.mediaName(file,meta,'.mp4')!==api.mediaName(file,{...meta,code:'DEF456'},'.mp4'),'post filename isolation');
  check(api.twDate(null)==='unknown-date','unknown date not invented');
  const packet=api.xmpPacket({...meta,caption:'<測試>&'});
  check(packet.includes('&lt;測試&gt;&amp;'),'escaped XMP');
  const box=(type,data=[])=>{const b=new Uint8Array(8+data.length);new DataView(b.buffer).setUint32(0,b.length);b.set(new Enc().encode(type),4);b.set(data,8);return b;};
  const mp4=Uint8Array.from([...box('ftyp',[105,115,111,109]),...box('moov'),...box('mdat',[1,2,3])]);
  const result=api.xmpEmbed(mp4,packet),parts=api.xmpEmbed(mp4,packet,true);
  check(result?.ext==='.mp4'&&mp4.every((v,i)=>v===result.bytes[i]),'MP4 original bytes unchanged');
  check(parts.parts[0]===mp4&&!parts.bytes,'no additional full-file concatenation');
  check(api.xmpEmbed(result.bytes,packet)===null,'preserve existing XMP');
  const jpeg=Uint8Array.from([255,216,255,224,0,4,0,0,255,218,0,2,1,2,255,217]);
  const j=api.xmpEmbed(jpeg,packet);check(j?.ext==='.jpg'&&api.xmpEmbed(j.bytes,packet)===null,'JPEG and existing XMP');
  const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
  check(th.sameThumbBox(rect(0,0,300,400),rect(1,1,300,400)),'single slide anchor');
  check(!th.sameThumbBox(rect(0,0,300,400),rect(0,0,600,400)),'not whole carousel');
  const p=th.viewerToolbarPosition(rect(375,0,900,896),rect(0,0,1650,896),76,36);
  check(p.left===1187&&p.top===12,'viewer inset fallback unchanged');
  const viewport=rect(0,0,1650,896),portrait=rect(375,0,900,896);
  const side=api.outsideMediaPosition(portrait,viewport,76,36);
  check(side?.side==='right'&&side.left===1287&&side.top===0,'expanded toolbar right and exactly top aligned');
  const rightOccupied=rect(1280,0,100,60);
  const shifted=api.outsideMediaPosition(portrait,viewport,76,36,[rightOccupied]);
  check(shifted?.side==='left'&&shifted.top===0,'native action control avoided without drifting vertically');
  check(api.outsideMediaPosition(rect(800,0,850,896),viewport,76,36)?.side==='left','left margin fallback');
  check(api.outsideMediaPosition(rect(0,0,1650,650),viewport,76,36)===null,'no side margin: retain local fallback rather than move down');
  check(api.outsideMediaPosition(viewport,viewport,76,36)===null,'no free margin leaves existing inset fallback');
  check(api.outsideMediaPosition(rect(20,20,100,100),rect(0,0,60,60),76,36)===null,'small viewport safely rejected');
  const tall=rect(400,40,780,1000);
  const moved=rect(400,10,780,1000);
  check(api.outsideMediaPosition(tall,viewport,76,36)?.top===40,'true top before scroll');
  check(api.outsideMediaPosition(moved,viewport,76,36)?.top===10,'scroll follows real media top');
  check(api.outsideMediaPosition(rect(400,-100,780,1000),viewport,76,36)===null,'scrolled-off top never pins toolbar to viewport');
  check(!api.mediaTopVisible(tall,rect(400,80,780,800),viewport),'ancestor-clipped top rejected');
  const narrow=rect(20,30,900,800),narrowVP=rect(0,0,990,900);
  const stacked=api.outsideMediaPosition(narrow,narrowVP,76,36,[],{width:40,height:72});
  check(stacked?.side==='right'&&stacked.vertical&&stacked.top===30,'narrow right margin stacks at original top');
  check(source.includes("right:12px;left:auto;top:12px;z-index:100"),'Threads thumbnail corner unchanged');
  check(source.includes("const pos=gridCorner(rect,clip,w,h)"),'IG grid positioning unchanged');
  check(source.includes("group.classList.remove(CLASS+'-expanded-side')"),'IG local toolbar restored');
  const thumbGroup={isConnected:true},thumbButton={},thumbSVG={},nativeImage={};
  const actions=new WeakMap();let activations=0;
  actions.set(thumbGroup,()=>activations++);
  const evt=(type,path,extra={})=>({type,button:0,key:'',stopped:false,prevented:false,
    composedPath:()=>path,stopImmediatePropagation(){this.stopped=true;},
    preventDefault(){this.prevented=true;},...extra});
  let e=evt('pointerdown',[thumbSVG,thumbButton,thumbGroup]);
  check(th.guardThreadThumbEvent(e,actions)&&e.stopped&&!e.prevented&&activations===0,'thumbnail pointer capture preserves native focus');
  e=evt('pointerup',[thumbButton,thumbGroup]);
  check(th.guardThreadThumbEvent(e,actions)&&e.stopped&&activations===0,'thumbnail pointer up cannot trigger native viewer');
  e=evt('click',[thumbSVG,thumbButton,thumbGroup]);
  check(th.guardThreadThumbEvent(e,actions)&&e.stopped&&e.prevented&&activations===1,'thumbnail icon click downloads once before ancestor handlers');
  e=evt('click',[thumbGroup]);
  check(th.guardThreadThumbEvent(e,actions)&&activations===2,'toolbar padding activates its single download');
  e=evt('click',[nativeImage]);
  check(!th.guardThreadThumbEvent(e,actions)&&!e.stopped&&!e.prevented&&activations===2,'native image click still opens viewer');
  e=evt('keydown',[thumbButton,thumbGroup],{key:'Enter'});
  check(th.guardThreadThumbEvent(e,actions)&&e.stopped&&!e.prevented&&activations===2,'keyboard keeps native button activation');
  e=evt('keydown',[thumbButton,thumbGroup],{key:'Tab'});
  check(!th.guardThreadThumbEvent(e,actions)&&!e.stopped,'tab navigation unaffected');
  e=evt('dblclick',[thumbButton,thumbGroup]);
  check(th.guardThreadThumbEvent(e,actions)&&e.prevented&&activations===2,'double click does not invoke another handler');
  e=evt('auxclick',[thumbButton,thumbGroup],{button:1});
  check(th.guardThreadThumbEvent(e,actions)&&e.prevented&&activations===2,'middle click cannot open native viewer');
  actions.delete(thumbGroup);
  e=evt('click',[thumbButton,thumbGroup]);
  check(!th.guardThreadThumbEvent(e,actions)&&activations===2,'removed thumbnail action no longer captured');
  check(source.includes('window.addEventListener(type,e=>guardThreadThumbEvent')&&source.includes('{capture:true,passive:'),'window capture installed');
  check(source.includes("action.entry=entry;thumbnailActions.set(group,action)")&&!source.includes("button.addEventListener('click',e=>downloadPost(e,card,identity,group,button,'current',null,node)"),'single activation route');
  // A second-slide interaction layer can receive the native event even
  // though the actual download button is present underneath in the hit stack.
  const secondGroup={isConnected:true,hidden:false,getBoundingClientRect:()=>rect(260,20,40,36)};
  const secondNode={isConnected:true,getBoundingClientRect:()=>rect(100,0,212,250)};
  const surface={closest:()=>null},otherSurface={closest:()=>null};
  const host={isConnected:true,contains:n=>n===secondNode||n===surface};
  secondGroup.parentElement=host;
  const card={contains:n=>n===surface};
  const groupHit={closest:()=>secondGroup};
  const secondAction=()=>activations++;
  secondAction.entry={card,host,node:secondNode};
  actions.set(secondGroup,secondAction);
  const hits=()=>[surface,groupHit,secondNode];
  e=evt('click',[surface],{target:surface,clientX:270,clientY:30,detail:1});
  check(th.guardThreadThumbEvent(e,actions,hits)&&e.prevented&&activations===3,'second slide transparent layer activates only registered toolbar');
  e=evt('click',[surface],{target:surface,clientX:200,clientY:30,detail:1});
  check(!th.guardThreadThumbEvent(e,actions,hits)&&activations===3,'outside toolbar keeps native action');
  e=evt('click',[otherSurface],{target:otherSurface,clientX:270,clientY:30,detail:1});
  check(!th.guardThreadThumbEvent(e,actions,hits),'unrelated post rejected');
  const nativePanorama={closest:q=>q.startsWith('button')?{matches:()=>false}:null};
  card.contains=n=>n===surface||n===nativePanorama;
  e=evt('click',[nativePanorama],{target:nativePanorama,clientX:270,clientY:30,detail:1});
  check(!th.guardThreadThumbEvent(e,actions,hits),'native panorama control not hijacked');
  e=evt('click',[surface],{target:surface,clientX:270,clientY:30,detail:1});
  check(!th.guardThreadThumbEvent(e,actions,()=>[surface,secondNode]),'clipped or absent toolbar rejected');
  secondGroup.hidden=true;
  check(!th.guardThreadThumbEvent(e,actions,hits),'hidden toolbar rejected');
  secondGroup.hidden=false;
  e=evt('click',[surface],{target:surface,clientX:270,clientY:30,detail:0});
  check(!th.guardThreadThumbEvent(e,actions,hits),'keyboard or synthetic native click not redirected by coordinates');
  check(source.includes('return positioned||fallback;'),'prefer outer single-slide positioned wrapper');
  const loaded={isConnected:true,tagName:'IMG',complete:true,naturalWidth:200,naturalHeight:300};
  check(ig.readyGridNode(loaded),'loaded grid image');
  check(!ig.readyGridNode({...loaded,complete:false}),'unloaded grid image rejected');
  check(!ig.readyGridNode({...loaded,naturalWidth:0}),'broken grid image rejected');
  check(!ig.readyGridNode({...loaded,isConnected:false}),'detached grid image rejected');
  const tile=rect(100,200,250,300);
  check(ig.gridCorner(tile,tile,40,36)?.left===298,'grid button uses true right edge');
  check(ig.gridCorner(tile,rect(100,200,200,300),40,36)===null,'clipped grid corner hidden rather than shifted');
  check(ig.gridCorner(tile,rect(100,230,250,270),40,36)===null,'scroll clipped top hidden');
  check(source.includes('if(gridPortal){group.hidden=true;ensureGridLayer().appendChild(group);}')&&source.includes('gridPortal:true'),'grid portal bypasses native host mutation');
  check(source.includes('mmd-ig-grid-layer.mmd-ig-scrolling{visibility:hidden}'),'grid hidden while scrolling');
  const reelEntry=(type,left,top,width,height,url)=>({type,rect:rect(left,top,width,height),area:width*height,ratio:1,url});
  const active=reelEntry('video',400,100,400,650,file.url);
  const cover=reelEntry('image',400,100,400,650,still.url);
  const nextReel=reelEntry('video',400,800,400,100,file.url);
  check(ig.selectRouteReel([nextReel,active],900)===active,'active reel excludes next');
  check(ig.selectRouteReel([cover,active],900)===active,'active reel video over poster');
  check(ig.selectRouteReel([active,reelEntry('video',850,100,400,650,file.url)],900)===null,'ambiguous reel rejected');
  check(ig.exactReelFile({files:[file],total:1})===file,'exact reel video');
  check(ig.exactReelFile({files:[still],total:1})===null,'reel cover not downloaded');
  check(ig.exactReelFile({files:[file],total:2})===null,'partial reel rejected');
  check(ig.exactReelFile({files:[file],total:1,domOnly:true})===null,'unverified reel rejected');
  const reelId={code:'DgfGpO_xH4_',kind:'reel',path:'/reel/DgfGpO_xH4_/'};
  const coverOnly={files:[still],total:1,missing:0};
  const videoOnly={files:[file],total:1,missing:0};
  check(!ig.completeIGPost(coverOnly,reelId),'complete-looking cover is not a complete reel');
  check(ig.completeIGPost(videoOnly,reelId),'exact reel is complete');
  check(ig.completeIGPost(coverOnly,{kind:'p'}),'ordinary image remains complete');
  check(ig.preferIGRecord(coverOnly,videoOnly,reelId)===videoOnly,'prefer exact video over earlier cover');
  check(ig.preferIGRecord(videoOnly,coverOnly,reelId)===videoOnly,'later cover cannot replace reel');
  const coverRecord={code:reelId.code,display_url:still.url};
  const videoRecord={code:reelId.code,is_video:true,video_url:file.url,display_url:still.url};
  const fixtureDoc={querySelectorAll:()=>[{textContent:JSON.stringify([coverRecord,videoRecord])}]};
  check(ig.igCollect(fixtureDoc,reelId).files[0]?.type==='video','collect exact reel even when cover appears first');
  check(ig.uniqueVideoIdentity({type:'image',path:'/a.jpg'},fixtureDoc)?.code===reelId.code,'identify reel from paused cover');
  const conflictDoc={querySelectorAll:()=>[{textContent:JSON.stringify([videoRecord,{...videoRecord,code:'OtherReel'}])}]};
  check(ig.uniqueVideoIdentity({type:'image',path:'/a.jpg'},conflictDoc)===null,'shared cover across reels rejected');
  const queryId=ig.igIdentity('https://www.instagram.com/p/DgkryeGE85A/?img_index=3&knvt=abc');
  check(queryId?.code==='DgkryeGE85A'&&queryId.path==='/p/DgkryeGE85A/','query parameters do not change post identity');
  check(ig.igIdentity('https://www.instagram.com/yaokuo/p/DgkryeGE85A/')?.code===queryId.code,'owner-prefixed permalink');
  const third={type:'image',url:'https://s.fbcdn.net/third.jpg',position:3,aliases:['/third.jpg']};
  const second={type:'image',url:'https://s.fbcdn.net/second.jpg',position:2,aliases:['/second.jpg']};
  const album={files:[still,second,third],total:3,missing:0};
  check(ig.matchCurrent({type:'image',path:'/third.jpg'},album)===third,'actual third slide matches exact media');
  check(ig.matchCurrent({type:'image',path:'/second.jpg'},album)===second,'actual slide overrides stale URL index');
  check(ig.matchCurrent({type:'image',path:'/unmatched.jpg'},album)===null,'unknown slide is not guessed');
  // Test scoped discovery with a recommendation outside the primary post.
  const start=source.indexOf('    function routePostLinks('),end=source.indexOf('    function validDirectPostTarget(',start);
  function E(parent=null,ids=[],media=false){return {parentElement:parent,ids,media,children:[],contains(n){for(let x=n;x;x=x.parentElement)if(x===this)return true;return false;},querySelectorAll(){return this.links||[];}}}
  const main=E(null,['DgkryeGE85A','OtherPost']),post=E(main,['DgkryeGE85A'],true),footer=E(post,['DgkryeGE85A']),link=E(footer),recommend=E(main,['OtherPost'],true);
  link.href='https://www.instagram.com/yaokuo/p/DgkryeGE85A/';link.querySelector=()=>null;main.links=[link];
  const scoped=source.slice(start,end).replace(/    function routePostFrame\(scope,identity\)\{[\s\S]*?\n    function directPostTarget\(/,'    function routePostFrame(scope,identity){return scope.media?scope:null;}\n    function directPostTarget(');
  const target=new Function('igIdentity','igURLs',scoped+'return directPostTarget;')(ig.igIdentity,n=>new Set(n.ids));
  check(target(main,queryId)?.scope===post,'primary post selected despite recommendations');
  post.ids.push('OtherPost');check(target(main,queryId)===null,'ambiguous primary scope rejected');post.ids.pop();
  post.media=false;check(target(main,queryId)===null,'never use recommendation-only media');post.media=true;
  const imageItem={pk:'101',user:{username:'a',pk:'10'},image_versions2:{candidates:[{url:'https://s.cdninstagram.com/1.jpg',width:100,height:100}]}};
  const videoItem={pk:'102',user:{username:'a',pk:'10'},media_type:2,video_versions:[{url:'https://s.cdninstagram.com/2.mp4',width:100,height:100}]};
  const group={id:'10',user:{username:'a',pk:'10'},items:[imageItem,videoItem]};
  const story={owner:'a',id:'101',highlight:false};
  check(ig.storyGroupData(group,story)?.files.length===2,'same owner story batch');
  check(ig.storyGroupData(group,{...story,owner:'b'})===null,'other owner rejected');
  check(ig.storyGroupData(group,{...story,id:'999'})===null,'wrong story rejected');
  check(ig.storyGroupData({...group,id:'highlight:900'},{highlight:true,groupId:'900'})?.files.length===2,'exact highlight');
  let calls=0;const loader=async()=>{calls++;return {files:[file],total:1}};
  await Promise.all([api.runtime.resolve('fixture',loader,api.completeMediaRecord),api.runtime.resolve('fixture',loader,api.completeMediaRecord)]);
  await api.runtime.resolve('fixture',loader,api.completeMediaRecord);
  check(calls===1,'cache coalescing');
  let misses=0;const partial=async()=>{misses++;return {files:[file],total:2}};
  await api.runtime.resolve('partial',partial,api.completeMediaRecord);
  await api.runtime.resolve('partial',partial,api.completeMediaRecord);
  check(misses===2,'partial not cached');
  const job=api.runtime.start('same');check(!!job&&!api.runtime.start('same'),'duplicate job lock');
  api.runtime.finish(job,'done','done');const next=api.runtime.start('same');check(!!next,'job released');api.runtime.finish(next,'done','done');
  check(api.runtime.report().every(x=>Object.keys(x).sort().join(',')==='stage,status,time'),'diagnostic schema excludes URL and credentials');
  // Startup smoke tests on an empty mocked DOM. Real website acceptance
  // remains separate; this detects initialization and adapter dispatch errors.
  for(const hostname of ['www.threads.com','www.instagram.com']){
    const timers=[],styles=[],logs=[];
    const doc={body:{appendChild(){},append(){},querySelectorAll:()=>[]},documentElement:{classList:{add(){}},appendChild(){}},
      head:{appendChild:e=>styles.push(e.textContent),append:e=>styles.push(e.textContent)},createElement:()=>({textContent:''}),addEventListener(){},querySelectorAll:()=>[],querySelector:()=>null};
    class M{constructor(fn){this.fn=fn}observe(){}}
    const win={addEventListener(){},setTimeout(fn){timers.push(fn);return timers.length;}};
    new Function('document','location','window','MutationObserver','setTimeout','clearTimeout','requestAnimationFrame','console','URL','TextEncoder',source)(
      doc,{hostname,origin:'https://'+hostname,href:'https://'+hostname+'/',pathname:'/'},win,M,win.setTimeout,()=>{},win.setTimeout,{info:x=>logs.push(x)},U,Enc);
    check(styles.length>=2&&timers.length>0&&logs.some(x=>x.includes(hostname.includes('instagram')?'Instagram loaded':'Threads loaded')),'startup '+hostname);
  }
  return n;
}
if(typeof module!=='undefined'&&require.main===module){
  const fs=require('node:fs'),path=require('node:path');
  runSuite(fs.readFileSync(path.join(__dirname,'../scripts/meta-media-downloader.user.js'),'utf8'))
    .then(n=>console.log(n+' regression checks passed')).catch(e=>{console.error(e);process.exitCode=1;});
}
