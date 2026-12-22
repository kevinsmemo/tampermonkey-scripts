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
  const instrumented=source.replace('  const threadPassiveCache = createThreadPassiveCache();','  const threadPassiveCache = createThreadPassiveCache(); return {threadPassiveCache,parsePostRecord,collectStructuredPost,chooseThreadMedia,allowViewerEditor,selectThreadCurrent,preferViewerRecord,bindThumbAction,readyGridNode,gridCorner};')
    .replace('    igEarlyCapture.connect(passiveCache.ingestText);','    igEarlyCapture.connect(passiveCache.ingestText); return {passiveCache,resolvePost,resolveStory,storyInsetPosition,parseStoryJSON,retryStory,focusedPlayer,igParse,gridCurrent,chooseStoryLayout,selectRouteReel,exactReelFile,readyGridNode,gridCorner,completeIGPost,preferIGRecord,igCollect,uniqueVideoIdentity,igIdentity,matchCurrent,mergeCarouselSlides,storyTargetFile,storyReelPick,dashBest,photoWithMusic};')
    .replace('    registerSettings();applyMediaPreferences();','    return {createFBCache,fbIdFromURL,metaMediaIdFromCode,mediaFileStem,parseDashManifest,igEarlyCapture,mergeDashTracks,settings,normalizeSettings,runtime,completeMediaRecord,mediaName,mediaURL,xmpPacket,xmpEmbed,trustedDownload,withinDownloadLimit,postDate,twDate,mediaInsetPosition,mediaTopVisible,initThreads,initInstagram};')
    .replace('  else bootMetaMedia();','  else return bootMetaMedia();');
  // The original userscript is an IIFE; return its result from the wrapper.
  const code=instrumented.replace('(() => {','return (() => {');
  const api=new Function('GM_getValue','document','location','URL','TextEncoder',code)(()=>({metadata:false,debug:true,extra:'ignored'}),{body:null,head:{append(){},appendChild(){}},documentElement:{append(){},appendChild(){}},createElement:()=>({textContent:''})},loc,U,Enc);
  const th=api.initThreads(),ig=api.initInstagram();
  check(api.settings.metadata===false&&api.settings.debug&&!('extra' in api.settings),'settings validation');
  check(api.normalizeSettings({metadata:'false'}).metadata===false,'settings defaults');
  check(!api.normalizeSettings({metadata:true}).metadata&&api.normalizeSettings({metadataOptIn:true}).metadata,'explicit metadata opt-in, legacy default off');
  check(!api.trustedDownload({isTrusted:false})&&api.trustedDownload({isTrusted:true}),'trusted user action only');
  check(api.withinDownloadLimit(Array(20))&&!api.withinDownloadLimit(Array(21)),'per-post file limit');
  check(!/resolveAllStories|storyBatches|groupActions|KeyK|KeyI|window\.open\(/.test(source),'removed story bulk and shortcuts');
  check(api.mediaURL('https://s.fbcdn.net/a.mp4')!==null,'allowed media');
  check(api.mediaURL('https://fbcdn.net.evil.test/a.mp4')===null,'deny spoofed domain');
  check(api.mediaURL('https://s.fbcdn.net/a.m3u8')===null,'reject streaming manifest');
  check(api.mediaURL('https://www.threads.com/@a/post/ABC')===null,'reject Threads web page as media');
  check(api.mediaURL('https://www.instagram.com/p/ABC/')===null,'reject Instagram web page as media');
  check(!/\bfetch\s*\(|\/api\/v1\/|X-IG-App-ID|credentials\s*:/.test(source),'no authenticated or web fetch paths');
  check(!/\b(?:XMLHttpRequest|WebSocket|sendBeacon)\s*\(/.test(source),'no native background request APIs');
  check(source.includes('anonymous:true')&&source.includes('metadataHost(url)'),'CDN metadata reads remain anonymous and restricted');
  const file={type:'video',url:'https://s.fbcdn.net/a.mp4',position:1},still={type:'image',url:'https://s.fbcdn.net/a.jpg',position:1};
  const snap={type:'video',url:null,path:null,poster:null};
  check(th.selectThreadCurrent(snap,[file],{total:1})?.url===file.url,'single blob video');
  check(th.selectThreadCurrent(snap,[file],{total:2})===null,'no ambiguous carousel guess');
  check(th.selectThreadCurrent(snap,[still],{total:1})===null,'no poster substitution');
  // 8.6.0: Threads split-panel media viewer with inline Reply input.
  const editorDialog={querySelector:s=>/contenteditable|textarea|input/.test(s)?{}:null};
  const plainDialog={querySelector:()=>null};
  check(th.allowViewerEditor(plainDialog,null,null,900)===true,'dialog without editor allowed');
  check(th.allowViewerEditor(editorDialog,{code:'ABC'},null,900)===true,'/media route allows inline reply input');
  check(th.allowViewerEditor(editorDialog,null,{rect:{width:500,height:720}},900)===true,'split-panel viewer with dominant media allows inline reply input');
  check(th.allowViewerEditor(editorDialog,null,{rect:{width:220,height:180}},900)===false,'compose dialog with small attachment preview stays rejected');
  // 8.6.0 & 8.6.1: Threads passive cache, pk-only Relay records, DASH-only videos, and carousel blob video matching.
  check(api.metaMediaIdFromCode('DhIFsu-GJxL')==='4055516528770587723','Threads shortcode decodes to exact 19-digit numeric pk');
  const pkOnlyJson='{"__bbox":{"result":{"data":{"media":{"pk":4055516528770587723,"carousel_media":[{"media_type":2,"image_versions2":{"additional_candidates":{"first_frame":{"url":"https://s.fbcdn.net/v/t51.71878-15/s640x640/cover_dan.jpg"}}},"video_versions":[{"url":"https://s.fbcdn.net/v/dan1.mp4","width":1080,"height":1920}]},{"media_type":1,"image_versions2":{"candidates":[{"url":"https://s.fbcdn.net/v/dan2.jpg","width":1080,"height":1920}]}}]}}}}}';
  const pkFromDoc=th.collectStructuredPost({querySelectorAll:()=>[{textContent:pkOnlyJson}],querySelector:()=>null},'DhIFsu-GJxL');
  check(pkFromDoc.files.length===2&&pkFromDoc.total===2&&pkFromDoc.files[0].type==='video','collectStructuredPost resolves pk-only 19-digit Threads carousel record');
  check(pkFromDoc.files[0].posters.some(p=>p.endsWith('/cover_dan.jpg')),'parseNativeMedia collects additional_candidates.first_frame poster');
  check(th.selectThreadCurrent(snap,pkFromDoc.files,{total:2})?.url.endsWith('/dan1.mp4'),'complete 1-video + 1-photo carousel selects unambiguous blob video without poster');
  const twoVideos=[
    {type:'video',url:'https://s.fbcdn.net/v/v1.mp4',posters:['/v/t51.71878-15/s640x640/frame_one.jpg'],position:1},
    {type:'video',url:'https://s.fbcdn.net/v/v2.mp4',posters:['/v/t51.71878-15/s640x640/frame_two.jpg'],position:2}
  ];
  check(th.selectThreadCurrent({...snap,poster:'/v/t51.2885-15/frame_two.jpg'},twoVideos,{total:2})?.url.endsWith('/v2.mp4'),'2-video carousel matches sibling poster across CDN size directories by filename stem');
  check(th.selectThreadCurrent({...snap,slideIndex:1,mountedCount:2},twoVideos,{total:2})?.url.endsWith('/v2.mp4'),'2-video carousel matches exact mounted slide ordinal when all slides mounted');
  check(th.selectThreadCurrent({...snap,slideIndex:1,mountedCount:2},[...twoVideos,{type:'video',url:'https://s.fbcdn.net/v/v3.mp4',posters:[],position:3}],{total:3})===null,'never guess slide ordinal when mounted slide count is partial');
  const chosen=th.chooseThreadMedia([
    {type:'video',url:null,path:null,poster:null,rect:{left:0,top:0,right:300,bottom:500},area:150000,ratio:1},
    {type:'image',url:'https://s.fbcdn.net/v/sibling_cover.jpg',path:'/v/sibling_cover.jpg',poster:null,rect:{left:0,top:0,right:300,bottom:500},area:150000,ratio:1}
  ]);
  check(chosen?.type==='video'&&chosen.poster==='/v/sibling_cover.jpg','chooseThreadMedia inherits poster from overlapping cover img');
  const dashOnlyThreads=th.parsePostRecord({code:'DASHONLY',media_type:2,video_dash_manifest:'<MPD><Period><AdaptationSet><Representation mimeType="video/mp4" height="1920" bandwidth="4000000"><BaseURL>https://s.fbcdn.net/dash_v.mp4</BaseURL></Representation><Representation mimeType="audio/mp4" bandwidth="128000"><BaseURL>https://s.fbcdn.net/dash_a.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>'});
  check(dashOnlyThreads.files.length===1&&dashOnlyThreads.files[0].dash?.audio.endsWith('/dash_a.mp4')&&dashOnlyThreads.unavailableVideos===0,'Threads DASH-only video resolves with video+audio tracks');
  check(th.threadPassiveCache.ingestText('{"data":{"media":{"pk":4055516528770587723,"progressive_urls":[{"progressive_url":"https://s.fbcdn.net/prog_hd.mp4","metadata":{"quality":"HD"}}]}}}')===true,'threadPassiveCache ingests pk-only Comet progressive_urls payload');
  check(th.threadPassiveCache.get('DhIFsu-GJxL')?.files[0]?.url.endsWith('/prog_hd.mp4'),'threadPassiveCache looks up pk-only record by shortcode');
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
  check(th.readyGridNode===ig.readyGridNode&&th.gridCorner===ig.gridCorner,'shared IG and Threads thumbnail geometry');
  const viewport=rect(0,0,1650,896),portrait=rect(375,0,900,896);
  const inset=api.mediaInsetPosition(portrait,portrait,76,36);
  check(inset?.left===1187&&inset.top===12,'expanded toolbar at original right inset');
  const menu=rect(1180,0,90,60);
  const shifted=api.mediaInsetPosition(portrait,portrait,76,36,menu);
  check(shifted?.left===1187&&shifted.top===68,'native close avoided along same right edge');
  check(api.mediaInsetPosition(portrait,portrait,76,36,rect(1180,0,90,890))===null,'hide rather than cover native close or move left');
  check(api.mediaInsetPosition(viewport,viewport,76,36)?.left===1562,'full viewport media uses inner corner');
  check(api.mediaInsetPosition(rect(0,0,60,60),rect(0,0,60,60),76,36)===null,'small media safely rejected');
  const tall=rect(400,40,780,1000),moved=rect(400,10,780,1000);
  check(api.mediaInsetPosition(tall,rect(400,40,780,856),76,36)?.top===52,'original top before scroll');
  check(api.mediaInsetPosition(moved,rect(400,10,780,886),76,36)?.top===22,'scroll follows original media top');
  check(api.mediaInsetPosition(rect(400,-100,780,1000),rect(400,0,780,896),76,36)===null,'scrolled-off top never sticks');
  check(api.mediaInsetPosition(tall,rect(400,80,780,800),76,36)===null,'ancestor-clipped top rejected');
  check(!api.mediaTopVisible(tall,rect(400,80,780,800),viewport),'anchor visibility preserved');
  check(api.mediaInsetPosition(tall,rect(400,40,730,800),76,36)===null,'clipped right edge never shifts left');
  check(api.mediaInsetPosition(rect(400,850,780,1000),rect(400,850,780,46),76,36)===null,'bottom-clipped toolbar hidden');
  check(api.mediaInsetPosition(portrait,portrait,NaN,36)===null,'invalid size rejected');
  check(!source.includes('outsideMediaPosition')&&!source.includes('mmd-side-vertical')&&!source.includes('expandedIGLayout'),'obsolete external positioning removed');
  check(source.includes('mediaInsetPosition(media,clip,w,h,close)')&&source.includes('mediaInsetPosition(media,clip,w,h,menu)'),'both platform viewers share inset geometry');
  check(source.includes('ensureThumbLayer().appendChild(group)'),'Threads thumbnails isolated from native carousel');
  check(source.includes("const pos=gridCorner(rect,clip,w,h)"),'IG grid positioning unchanged');
  check(!source.includes("CLASS+'-expanded-side'"),'IG expanded toolbar no longer reparented');
  const first=rect(0,0,250,300),nextTile=rect(260,0,250,300);
  check(th.gridCorner(first,first,40,36)?.left===198,'first thumbnail has own corner');
  check(th.gridCorner(nextTile,nextTile,40,36)?.left===458,'second thumbnail has own corner');
  check(th.gridCorner(nextTile,rect(260,0,180,300),40,36)===null,'partially clipped second thumbnail hidden');
  check(th.gridCorner(rect(260,-80,250,300),rect(260,0,250,220),40,36)===null,'no sticky thumbnail on scroll');
  const callbacks=[];
  function control(){return {hidden:false,isConnected:true,disabled:false,handlers:{},addEventListener(type,fn){this.handlers[type]=fn;}};}
  const groups=[control(),control()],buttons=[control(),control()];
  for(let i=0;i<2;i++)th.bindThumbAction(groups[i],buttons[i],()=>callbacks.push(i));
  const click=(isTrusted=true)=>({isTrusted,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.immediate=true;}});
  buttons[0].handlers.click(click(false));check(callbacks.length===0,'synthetic click rejected');
  let evt=click();buttons[0].handlers.click(evt);
  check(callbacks.join(',')==='0'&&evt.prevented&&evt.stopped&&evt.immediate,'first portal button direct action');
  evt=click();buttons[1].handlers.click(evt);
  check(callbacks.join(',')==='0,1','second portal button independent direct action');
  buttons[1].disabled=true;buttons[1].handlers.click(click());
  check(callbacks.length===2,'disabled download not repeated');
  buttons[1].disabled=false;groups[1].hidden=true;buttons[1].handlers.click(click());
  check(callbacks.length===2,'hidden toolbar cannot activate');
  groups[1].hidden=false;groups[1].isConnected=false;buttons[1].handlers.click(click());
  check(callbacks.length===2,'detached toolbar cannot activate');
  check(!source.includes('guardThreadThumbEvent')&&!source.includes('thumbHitAction'),'no global click redirection');
  check(source.includes('mmd-threads-scrolling{visibility:hidden}')&&source.includes('layoutThumbs();thumbLayer?.classList.remove'),'hide during scroll until geometry updated');
  check(source.includes('clearThumbLayer();'),'copy capture removes portal');
  check(source.includes('if(!readyGridNode')||source.includes('.filter(readyGridNode)'),'wait for loaded thumbnail');
  check(!source.includes('tm-threads-thumbnail-anchor'),'no native thumbnail positioning class');
  const loaded={isConnected:true,tagName:'IMG',complete:true,naturalWidth:200,naturalHeight:300};
  const tiles=Array.from({length:15},(_,j)=>({video:j+1,rect:rect(j%5*260,Math.floor(j/5)*370,250,350)}));
  const paused={video:'paused',rect:rect(340,4,560,1000)};
  check(ig.focusedPlayer([...tiles,paused],1020)==='paused','paused reel wins over 15 tiles');
  check(ig.focusedPlayer([{...paused,rect:rect(340,-800,560,1000)},{...paused,video:'next'}],1020)==='next','advance reel');
  check(ig.focusedPlayer([{video:'hidden',rect:null}],1020)===null,'no stale focus');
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
  let calls=0;const loader=async()=>{calls++;return {files:[file],total:1}};
  await Promise.all([api.runtime.resolve('fixture',loader,api.completeMediaRecord),api.runtime.resolve('fixture',loader,api.completeMediaRecord)]);
  await api.runtime.resolve('fixture',loader,api.completeMediaRecord);
  check(calls===1,'cache coalescing');
  let misses=0;const partial=async()=>{misses++;return {files:[file],total:2}};
  await api.runtime.resolve('partial',partial,api.completeMediaRecord);
  await api.runtime.resolve('partial',partial,api.completeMediaRecord);
  check(misses===2,'partial not cached');
  // Verify the actual CDN metadata denial path with mocked transport, no network.
  const restrictedCode=source.replace('    registerSettings();applyMediaPreferences();','    return {saveMedia};').replace('  else bootMetaMedia();','  else return bootMetaMedia();').replace('(() => {','return (() => {');
  for(const status of [401,403,429]){
    let reads=0,saves=0,denied=false;
    const safeApi=new Function('GM_xmlhttpRequest','GM_download','GM_getValue','document','location','URL','TextEncoder',restrictedCode)(
      options=>{reads++;if(!options.anonymous)throw Error('nonanonymous');options.onload({status});},()=>{saves++;},()=>({metadataOptIn:true}),{body:null},loc,U,Enc);
    try{await safeApi.saveMedia(file,meta);}catch(e){denied=e.mmdDenied===true;}
    check(denied&&reads===1&&saves===0,'restricted CDN '+status+' does not retry original download');
  }
  const job=api.runtime.start('same');check(!!job&&!api.runtime.start('same')&&!api.runtime.start('other'),'single job lock across different posts');
  api.runtime.finish(job,'done','done');const next=api.runtime.start('same');check(!!next,'job released');api.runtime.finish(next,'done','done');
  const blocked=api.runtime.start('blocked');api.runtime.finish(blocked,'media-restricted','blocked');check(!api.runtime.start('another'),'denial stops further jobs in document');
  check(api.runtime.report().every(x=>Object.keys(x).sort().join(',')==='stage,status,time'),'diagnostic schema excludes URL and credentials');
  // Transport fixtures: no network, no fallback after any failed read or save.
  for(const scenario of ['direct','read-error','blob-error','raw-blob']){
    let reads=0,saves=0,failed=false,last=null;
    class B{constructor(parts,options){this.parts=parts;this.type=options.type;}}
    const a=new Function('GM_xmlhttpRequest','GM_download','GM_getValue','document','location','URL','TextEncoder','Blob',restrictedCode)(
      options=>{reads++;if(scenario==='read-error')options.onerror();else options.onload({status:200,response:new Uint8Array([1,2,3]).buffer});},
      options=>{saves++;last=options.url;if(scenario==='blob-error')options.onerror({});else options.onload();},
      ()=>({metadataOptIn:scenario!=='direct'}),{body:null},loc,U,Enc,B);
    try{await a.saveMedia(file,meta);}catch(_){failed=true;}
    check(reads===(scenario==='direct'?0:1)&&saves===(scenario==='read-error'?0:1)&&failed===['read-error','blob-error'].includes(scenario),'one transport path '+scenario);
    if(scenario==='raw-blob')check(last instanceof B&&last.parts[0][0]===1,'preserve original bytes when metadata unsupported');
  }
  // 8.1.0 carousel auto-advance: pure merge of ordered slide snapshots.
  {
    const img=n=>({type:'image',url:'https://s.cdninstagram.com/'+n+'.jpg',path:'/'+n+'.jpg',poster:null});
    const all=ig.mergeCarouselSlides([img('a'),img('b'),img('c')],{files:[],total:0,missing:0},true);
    check(all.files.length===3&&all.total===3&&!all.missing&&!all.domOnly&&all.files.map(f=>f.position).join()==='1,2,3','carousel complete ordered');
    const blob={type:'video',url:null,path:null,poster:'/v.jpg'};
    const rec={files:[{type:'video',url:'https://s.cdninstagram.com/v.mp4',aliases:['/v.mp4'],posters:['/v.jpg'],position:7}],total:3,missing:2,owner:'o'};
    const mixed=ig.mergeCarouselSlides([img('a'),blob,img('c')],rec,true);
    check(mixed.files.length===3&&!mixed.missing&&mixed.files[1].url.endsWith('v.mp4')&&mixed.files[1].position===2&&mixed.owner==='o','carousel blob video recovered from partial record');
    const lost=ig.mergeCarouselSlides([img('a'),blob,img('c')],{files:[],total:0,missing:0},true);
    check(lost.files.length===2&&lost.missing===1&&lost.missingPositions.join()==='2'&&!lost.carouselIncomplete,'carousel unresolved video reported by slide');
    const cut=ig.mergeCarouselSlides([img('a'),img('b')],null,false);
    check(cut.missing===1&&cut.carouselIncomplete&&cut.files.length===2,'carousel not reaching end stays partial');
    check(source.includes('if(carouselBusy)return;')&&source.includes("if(frame&&identity.kind!=='reel')"),'carousel pauses rescans; current download never advances');
  }
  // 8.2.0 story download uses the toolbar's own centred target.
  {
    const el=(tag,src)=>({tagName:tag,src,currentSrc:src,srcset:'',getAttribute:()=>null,closest:()=>null,querySelectorAll:()=>[]});
    const photo=ig.storyTargetFile({type:'image',node:el('IMG','https://s.cdninstagram.com/story.jpg')});
    check(photo?.files.length===1&&photo.files[0].type==='image'&&!photo.missing,'story photo from centred target');
    const blob=ig.storyTargetFile({type:'video',node:el('VIDEO','blob:https://www.instagram.com/x')});
    check(blob&&!blob.files.length&&blob.missing===1,'story blob video stays unresolved, no poster substitution');
    const mp4=ig.storyTargetFile({type:'video',node:el('VIDEO','https://s.cdninstagram.com/s.mp4')});
    check(mp4?.files[0]?.type==='video','story direct mp4 video');
    check(ig.storyTargetFile(null)===null&&ig.storyTargetFile({type:'image',node:el('IMG','https://evil.test/a.jpg')})===null,'no target or non-CDN image falls through');
    check(source.includes('const direct=storyTargetFile(storyTarget());')&&source.includes('const target=storyTarget();'),'toolbar and download share one story target');
  }
  // 8.3.0 embedded story reel fallback for blob: videos (photo + music).
  {
    const item=(pk,mp4)=>({pk,product_type:'story',expiring_at:1,media_type:2,has_audio:true,
      image_versions2:{candidates:[{url:'https://s.cdninstagram.com/c'+pk+'.jpg',width:640,height:1136}]},
      video_versions:[{type:101,url:'https://s.cdninstagram.com/'+mp4+'.mp4'}],user:{pk:'1'}});
    const reel=(owner,items)=>({data:{reels:[{id:'9',user:{username:owner},items}]}});
    const id={owner:'ocean',id:null,highlight:false};
    const big='9007199254740993123';
    const raw=JSON.stringify(item('placeholder','exact')).replace('"placeholder"',big);
    check(ig.igCollect({querySelectorAll:()=>[{textContent:raw}]},{...id,id:big}).files[0]?.url.endsWith('exact.mp4'),'numeric story ID exact');
    check(!ig.igCollect({querySelectorAll:()=>[{textContent:raw}]},{...id,id:'9007199254740993124'}).files.length,'nearby ID rejected');
    let calls=0,active=true;
    const read=()=>({files:++calls===2?['ok']:[]});
    check((await ig.retryStory(read,()=>active,async()=>{})).files.length===1&&calls===2,'late story');
    calls=0;
    check(!(await ig.retryStory(read,()=>active,async()=>{active=false})).files.length&&calls===1,'stop on navigation');
    check(source.includes('-story-inset{position:fixed!important;right:auto!important;left:0;top:0;'),'story CSS allows media positioning');
    const box={width:360,height:640,right:880,top:40};
    {
      const queue=new Map(),route={pathname:'/stories/example/1/'};
      let seq=0,rect={...box};
      const place=new Function('storyInsetPosition','storyTarget','location','setTimeout','clearTimeout',
        source.slice(source.indexOf('    const storyAnchors='),source.indexOf('    function reconcileVideoFallbacks'))+';return positionStoryToolbar;')(
          ig.storyInsetPosition,()=>({rect}),route,fn=>{queue.set(++seq,fn);return seq;},id=>queue.delete(id));
      const tick=()=>{const fn=queue.get(seq);queue.delete(seq);fn();};
      const group={isConnected:true,dataset:{metaMediaKey:'story:'+route.pathname},style:{},offsetWidth:40,offsetHeight:36};
      place(group);place(group);
      check(group.hidden&&queue.size===1,'one pending story measurement');
      rect.right=790;tick();
      check(group.hidden&&!group.style.left,'no intermediate position during slide');
      rect.right=760;tick();tick();
      check(!group.hidden&&group.style.left==='708px'&&!queue.size,'settled story position');
      rect.right+=2;rect.top--;place(group);
      check(!group.hidden&&group.style.left==='708px'&&group.style.top==='130px','ignore minor jitter');
      rect.right=900;place(group);tick();
      check(!group.hidden&&group.style.left==='848px','re-anchor on resize');
      rect.right=720;place(group);route.pathname='/';tick();
      check(group.hidden&&!queue.size,'skip stale story after navigation');
    }
    const pos=ig.storyInsetPosition(box,40,36);
    check(pos.left===828&&pos.top===130,'story right edge and header clearance');
    const moved=ig.storyInsetPosition({...box,right:720,top:10},80,36);
    check(moved.left===628&&moved.top===100,'story follows moved media and toolbar size');
    check(!ig.storyInsetPosition(box,361,36)&&!ig.storyInsetPosition(box,40,641),'hide oversized controls');
    const one=ig.storyReelPick([reel('ocean',[item('11','a')])],id);
    check(one?.files.length===1&&one.files[0].type==='video'&&one.files[0].url.endsWith('a.mp4')&&!one.missing&&one.owner==='ocean','story reel single item gives MP4 with audio');
    check(ig.storyReelPick([reel('ocean',[item('11','a'),item('12','b')])],id)===null,'story reel never guesses among several items');
    check(ig.storyReelPick([reel('ocean',[item('11','a'),item('12','b')])],{...id,id:'12'})?.files[0].url.endsWith('b.mp4'),'story reel item chosen by URL id');
    check(ig.storyReelPick([reel('other',[item('11','a')])],id)===null,'story reel ignores other owners');
    check(ig.storyReelPick([reel('ocean',[item('11','a')])],{...id,highlight:true})===null,'highlights never use owner reel');
  }
  // 8.4.0 highest-quality story: DASH manifest selection and fMP4 merge.
  {
    const rep=(mime,h,bw,url)=>'<Representation mimeType="'+mime+'"'+(h?' height="'+h+'"':'')+' bandwidth="'+bw+'"><BaseURL>'+url+'</BaseURL></Representation>';
    const mpd='<MPD>'+rep('video/mp4',640,10,'https://s.cdninstagram.com/v640.mp4?a=1&amp;b=2')+rep('video/mp4',1920,30,'https://s.cdninstagram.com/v1920.mp4?a=1&amp;b=2')+
      rep('video/mp4',1280,20,'https://s.cdninstagram.com/v1280.mp4')+rep('audio/mp4',0,80,'https://s.cdninstagram.com/aud.mp4')+'</MPD>';
    const best=ig.dashBest(mpd);
    check(best?.height===1920&&best.video.endsWith('v1920.mp4?a=1&b=2')&&best.audio.endsWith('aud.mp4'),'DASH picks highest video, best audio, decodes entities');
    check(ig.dashBest(mpd.replace(/audio\/mp4/,'text/vtt'))===null&&ig.dashBest(rep('video/mp4',1920,1,'https://evil.test/v.mp4')+rep('audio/mp4',0,1,'https://s.cdninstagram.com/a.mp4'))===null,'DASH needs CDN video and audio');
    const it={pk:'11',product_type:'story',expiring_at:1,media_type:2,video_dash_manifest:mpd,
      image_versions2:{candidates:[{url:'https://s.cdninstagram.com/c.jpg',width:1,height:1}]},video_versions:[{url:'https://s.cdninstagram.com/p720.mp4'}]};
    const picked=ig.storyReelPick([{user:{username:'ocean'},items:[it]}],{owner:'ocean',id:null,highlight:false});
    check(picked?.files[0].url.endsWith('p720.mp4')&&picked.files[0].dash?.height===1920,'story keeps progressive fallback and attaches DASH');
    // Minimal synthetic fragmented MP4 boxes.
    const be=(n,len=4)=>{const a=[];for(let i=len-1;i>=0;i--)a.push(Math.floor(n/2**(8*i))&255);return a;};
    const bx=(t,...parts)=>{const body=parts.flat();return [...be(8+body.length),...[...t].map(c=>c.charCodeAt(0)),...body];};
    const fb=(t,v,flags,...rest)=>bx(t,[v,...be(flags,3)],...rest);
    const trak=(id,ts,edts)=>bx('trak',fb('tkhd',0,3,be(0),be(0),be(id),be(0),be(0),Array(60).fill(0)),
      ...(edts?[bx('edts',fb('elst',0,0,be(1),be(edts),be(5),be(1<<16)))]:[]),
      bx('mdia',fb('mdhd',0,0,be(0),be(0),be(ts),be(0),[0,0,0,0])));
    const file=(id,ts,movieTs,frags,{edts=0,tfFlags=0x20000,trFlags=1}={})=>new Uint8Array([
      ...bx('ftyp',[...'iso6'].map(c=>c.charCodeAt(0)),be(0)),
      ...bx('moov',fb('mvhd',0,0,be(0),be(0),be(movieTs),be(0),Array(76).fill(0),be(id+1)),trak(id,ts,edts),
        bx('mvex',fb('mehd',0,0,be(0)),fb('trex',0,0,be(id),be(1),be(0),be(0),be(0)))),
      ...fb('sidx',0,0,be(1),be(ts),be(0),be(0),[0,0],[0,1],be(0),be(ts*frags.length),be(0)),
      ...frags.flatMap(([t,payload],i)=>[...bx('moof',fb('mfhd',0,0,be(i+1)),bx('traf',fb('tfhd',0,tfFlags,be(id)),fb('tfdt',1,0,be(t,8)),fb('trun',0,trFlags,be(1),be(0)))),...bx('mdat',payload)])]);
    const read=(b,p)=>b[p]*16777216+(b[p+1]<<16)+(b[p+2]<<8)+b[p+3];
    const find=(b,t,from=0)=>{for(let i=from;i<b.length-4;i++)if(String.fromCharCode(b[i],b[i+1],b[i+2],b[i+3])===t)return i-4;return -1;};
    const all=(b,t)=>{const o=[];for(let p=find(b,t);p>=0;p=find(b,t,p+8))o.push(p);return o;};
    const v=file(1,16384,16384,[[0,[1,1,1]],[16384,[2,2]]]),a=file(1,44100,44100,[[0,[9]],[22050,[8]],[44100,[7]]],{edts:44100});
    const m=api.mergeDashTracks(v,a);
    check(m&&all(m,'trak').length===2&&all(m,'trex').length===2,'merge two traks and trex');
    const tk=all(m,'tkhd').map(p=>read(m,p+20)),ids=all(m,'tfhd').map(p=>read(m,p+12)),seq=all(m,'mfhd').map(p=>read(m,p+12));
    check(tk.join()==='1,2'&&ids.join()==='1,2,2,1,2'&&seq.join()==='1,2,3,4,5','track IDs remapped, fragments interleaved by time, renumbered');
    const mv=find(m,'mvhd');
    check(read(m,mv+104)===3&&read(m,mv+24)===3*16384,'mvhd next track and duration');
    const el=find(m,'elst');check(read(m,el+16)===16384,'audio edit list rescaled to movie timescale');
    const md=all(m,'mdat').map(p=>[...m.subarray(p+8,p+read(m,p))].join('')).join('|');
    check(md==='111|9|8|22|7'&&find(m,'sidx')<0,'mdat payloads unchanged, sidx dropped');
    check(api.mergeDashTracks(file(1,90000,1000,[[0,[1]]],{tfFlags:0x20001}),a)===null,'reject absolute base data offset');
    check(api.mergeDashTracks(file(1,90000,1000,[[0,[1]]],{trFlags:0x801}),a)===null,'reject composition offsets without edit list');
    check(api.mergeDashTracks(file(1,90000,1000,[[0,[1]]],{trFlags:0x801,edts:1000}),a)!==null,'accept composition offsets with edit list');
    check(api.mergeDashTracks(v.subarray(0,40),a)===null,'reject non-fragmented input');
    // 8.5.0 photo + music detection.
    const music={media_type:2,story_music_stickers:[{id:'1'}]};
    check(ig.photoWithMusic(music,{fps:1,bandwidth:24963})===true,'1 fps DASH video is a photo with music');
    check(ig.photoWithMusic(music,{fps:30,bandwidth:24963})===false,'real frame rate wins over low bitrate');
    check(ig.photoWithMusic(music,{fps:0,bandwidth:30000})===true&&ig.photoWithMusic({media_type:2},{fps:0,bandwidth:30000})===false,'bitrate fallback needs a music sticker');
    check(ig.photoWithMusic({media_type:1},{fps:1,bandwidth:1})===false&&ig.photoWithMusic(music,null)===false,'photos and no DASH are never flagged');
    const mpd1=mpd.replace('height="1920"','height="1920" frameRate="16384/16384"');
    const photo=ig.storyReelPick([{user:{username:'ocean'},items:[{...it,video_dash_manifest:mpd1,story_music_stickers:[{id:'1'}]}]}],{owner:'ocean',id:null,highlight:false});
    check(photo?.photoWithMusic===true&&photo.files[0].dash.fps===1&&picked.photoWithMusic===false,'story reel reports photo with music from manifest');
    // 8.6.0: passive capture caches carousels and SPA stories with zero extra requests.
    const longId='4055582510594747266';
    const parsedLong=ig.parseStoryJSON('{"pk":'+longId+',"id":"'+longId+'_99"}');
    check(String(parsedLong.pk)===longId,'parseStoryJSON preserves 19-digit numeric pk');
    const carouselJSON=JSON.stringify({data:{xdt_api__v1__media__shortcode__web_info:{items:[{
      code:'CAR860',taken_at:1700000000,user:{username:'creator'},
      carousel_media:[
        {media_type:1,image_versions2:{candidates:[{url:'https://s.cdninstagram.com/c1.jpg',width:1080,height:1350}]}},
        {media_type:1,image_versions2:{candidates:[{url:'https://s.cdninstagram.com/c2.jpg',width:1080,height:1350}]}},
        {media_type:2,video_versions:[{url:'https://s.cdninstagram.com/c3.mp4',width:1080,height:1350}]}
      ]
    }]}}});
    check(ig.passiveCache.ingestText('for (;;);'+carouselJSON)===true,'passive cache parses for(;;); JSON prefix');
    const cachedCarousel=ig.passiveCache.getPost('CAR860');
    check(cachedCarousel?.files?.length===3&&cachedCarousel.total===3&&!cachedCarousel.missing,'passive cache stores complete 3-slide carousel');
    const spaStoryJSON='{"user":{"username":"yea_wu"},"items":[{"pk":'+longId+',"product_type":"story","media_type":2,"video_versions":[{"url":"https://s.cdninstagram.com/story720.mp4","width":720,"height":1280}],"video_dash_manifest":'+JSON.stringify(mpd1)+',"story_music_stickers":[{"id":"1"}]}]}';
    check(ig.passiveCache.ingestText(spaStoryJSON)===true,'passive cache parses 19-digit SPA story JSON');
    const cachedStory=ig.passiveCache.getStory({owner:'yea_wu',id:longId,highlight:false});
    check(cachedStory?.files?.length===1&&cachedStory.photoWithMusic===true&&cachedStory.owner==='yea_wu','passive cache indexes story by exact 19-digit id');
    check(ig.passiveCache.getStory({owner:'yea_wu',id:null,highlight:false})?.files?.length===1,'passive cache resolves single-item owner story without id');
    check(ig.passiveCache.getStory({owner:'yea_wu',id:'999',highlight:true})===null,'passive cache never returns story for highlight');
    check(ig.passiveCache.ingestText('{"ok":true}')===false,'passive cache ignores non-media JSON');
    // Verify early fetch hook ignores cross-origin / non-JSON and captures same-origin JSON via clone().
    const capLoc={hostname:'www.instagram.com',origin:'https://www.instagram.com',href:'https://www.instagram.com/',pathname:'/'};
    const prevOrig=loc.origin,prevHref=loc.href,prevHost=loc.hostname;
    loc.hostname=capLoc.hostname;loc.origin=capLoc.origin;loc.href=capLoc.href;
    let cloned=0;
    const fakeWin={
      fetch:async(url)=>{
        if(String(url).includes('evil.example'))return {ok:true,url:'https://evil.example/api/v1/x',headers:{get:()=>'application/json'},clone(){cloned++;return {text:async()=>'{}'};}};
        if(String(url).includes('/p/X/'))return {ok:true,url:'https://www.instagram.com/p/X/',headers:{get:()=>'text/html'},clone(){cloned++;return {text:async()=>'<html></html>'};}};
        return {ok:true,url:'https://www.instagram.com/graphql/query',headers:{get:()=>'application/json'},clone(){cloned++;return {text:async()=>'{"data":{"shortcode_media":{"shortcode":"HOOK1","edge_sidecar_to_children":{"edges":[{"node":{"display_url":"https://s.cdninstagram.com/h1.jpg"}},{"node":{"display_url":"https://s.cdninstagram.com/h2.jpg"}}]}}}}'};}};
      }
    };
    check(api.igEarlyCapture.install(fakeWin)===true&&api.igEarlyCapture.install(fakeWin)===false,'early passive capture installs once per window');
    await fakeWin.fetch('https://evil.example/api/v1/x');
    await fakeWin.fetch('https://www.instagram.com/p/X/');
    await fakeWin.fetch('/graphql/query');
    await new Promise(r=>setTimeout(r,20));
    check(cloned===1&&ig.passiveCache.getPost('HOOK1')?.files?.length===2,'early fetch hook captures only same-origin JSON via clone()');
    loc.hostname=prevHost;loc.origin=prevOrig;loc.href=prevHref;
    check(source.includes('@run-at       document-start')&&source.includes('@grant        unsafeWindow'),'manifest declares document-start and unsafeWindow');
    check(source.includes('completeIGPost(passive,identity)'),'resolvePost uses complete passive cache before carousel auto-advance');
    check(source.includes('passiveCache.getStory(identity)'),'resolveStory checks passive story cache for SPA stories');
  }
  // 8.7.0 Facebook: exact video IDs only, DASH plus progressive fallback.
  {
    const A='1540621768164362',B='1540621768164399',cdn='https://video.xx.fbcdn.net/';
    const mpd='<MPD><Representation mimeType="video/mp4" width="1280" height="720" bandwidth="9"><BaseURL>'+cdn+'v720.mp4</BaseURL></Representation><Representation mimeType="video/mp4" width="1920" height="1080" bandwidth="8"><BaseURL>'+cdn+'v1080.mp4?x=1&amp;y=2</BaseURL></Representation><Representation mimeType="audio/mp4" bandwidth="5"><BaseURL>'+cdn+'aud.mp4</BaseURL></Representation></MPD>';
    const reel={data:{video:{id:A,creation_story:{id:'UzpfS',creation_time:1797912398,message:{text:'cap'},
      short_form_video_context:{video:{id:A},video_owner:{name:'Author'},playback_video:{id:A,videoDeliveryLegacyFields:{id:A,dash_manifest_xml_string:mpd,browser_native_sd_url:cdn+'sd.mp4',browser_native_hd_url:cdn+'hd.mp4'}}}}}}};
    const c=api.createFBCache();
    check(c.ingestText(JSON.stringify(reel))&&c.get(A)?.file.dash.height===1080&&c.get(A).file.dash.video.endsWith('v1080.mp4?x=1&y=2')&&c.get(A).file.url.endsWith('hd.mp4'),'Facebook Reel resolves 1080p DASH and HD fallback');
    check(c.get(A).owner==='Author'&&c.get(A).taken===1797912398&&c.get(A).caption==='cap','Facebook Reel owner, time and caption');
    check(c.get(B)===null,'Facebook unknown video ID stays unresolved');
    const n=api.createFBCache();
    const line=(id,f)=>JSON.stringify({data:{node:{actors:[{name:'Sharer'}],attached_story:{actors:[{name:'Original'}],media:{__typename:'Video',id,...f}}}}});
    check(n.ingestText('for (;;);'+line(A,{playable_url:cdn+'a.mp4'})+'\n'+line(B,{videoDeliveryResponseFragment:{videoDeliveryResponseResult:{progressive_urls:[{progressive_url:cdn+'b-sd.mp4',metadata:{quality:'SD'}},{progressive_url:cdn+'b-hd.mp4',metadata:{quality:'HD'}}]}}})),'Facebook newline-delimited GraphQL parsed');
    check(n.get(A)?.file.url.endsWith('/a.mp4')&&n.get(B)?.file.url.endsWith('b-hd.mp4')&&n.get(A).owner==='Original','Facebook videos stay separate; shared post keeps original author');
    const bad=api.createFBCache();
    bad.ingestText(JSON.stringify({id:A,browser_native_hd_url:'https://evil.test/x.mp4',playable_url:'https://www.facebook.com/x.mp4'}));
    bad.ingestText(JSON.stringify({id:B,dash_manifest_xml_string:mpd}));
    bad.ingestText(JSON.stringify({id:'1540621768164300',other:{playable_url:cdn+'orphan.mp4'}}));
    check(bad.get(A)===null&&bad.get(B)===null&&bad.get('1540621768164300')===null,'Facebook rejects foreign hosts, DASH without fallback and unbound URLs');
    const f='https://www.facebook.com';
    check(['/reel/'+A,'/reel/'+A+'/?s=1','/someone/videos/'+A+'/?idorvanity=1','/someone/videos/a-title/'+A+'/','/watch/?v='+A+'&ref=x'].every(p=>api.fbIdFromURL(f+p)===A),'Facebook video routes');
    check(['/someone/posts/'+A,'/groups/'+A+'/','/photo/?fbid='+A,'/watch/'].every(p=>api.fbIdFromURL(f+p)===null)&&api.fbIdFromURL('https://evil.test/reel/'+A)===null,'Facebook non-video routes rejected');
    check(/@match        https:\/\/www\.facebook\.com\/\*/.test(source)&&!/@connect      facebook\.com/.test(source),'Facebook page match without facebook.com requests');
  }
  // Startup smoke tests on an empty mocked DOM. Real website acceptance
  // remains separate; this detects initialization and adapter dispatch errors.
  for(const hostname of ['www.threads.com','www.instagram.com','www.facebook.com']){
    const timers=[],styles=[],logs=[];
    const doc={body:{appendChild(){},append(){},querySelectorAll:()=>[]},documentElement:{classList:{add(){}},appendChild(){}},
      head:{appendChild:e=>styles.push(e.textContent),append:e=>styles.push(e.textContent)},createElement:()=>({textContent:''}),addEventListener(){},querySelectorAll:()=>[],querySelector:()=>null};
    class M{constructor(fn){this.fn=fn}observe(){}}
    const win={addEventListener(){},setTimeout(fn){timers.push(fn);return timers.length;}};
    new Function('document','location','window','MutationObserver','setTimeout','clearTimeout','requestAnimationFrame','console','URL','TextEncoder',source)(
      doc,{hostname,origin:'https://'+hostname,href:'https://'+hostname+'/',pathname:'/'},win,M,win.setTimeout,()=>{},win.setTimeout,{info:x=>logs.push(x)},U,Enc);
    check(styles.length>=2&&timers.length>0&&logs.some(x=>x.includes(hostname.includes('instagram')?'Instagram loaded':hostname.includes('facebook')?'Facebook loaded':'Threads loaded')),'startup '+hostname);
  }
  // document-start deferral smoke test: waits for DOMContentLoaded when loading.
  {
    let onReady=null;const logs=[];
    const doc={readyState:'loading',body:{appendChild(){},append(){},querySelectorAll:()=>[]},documentElement:{classList:{add(){}},appendChild(){}},
      head:{appendChild(){},append(){}},createElement:()=>({textContent:''}),
      addEventListener(type,fn){if(type==='DOMContentLoaded')onReady=fn;},querySelectorAll:()=>[],querySelector:()=>null};
    class M{observe(){}}
    const win={addEventListener(){},setTimeout:()=>1};
    new Function('document','location','window','MutationObserver','setTimeout','clearTimeout','requestAnimationFrame','console','URL','TextEncoder','unsafeWindow',source)(
      doc,{hostname:'www.instagram.com',origin:'https://www.instagram.com',href:'https://www.instagram.com/',pathname:'/'},win,M,win.setTimeout,()=>{},win.setTimeout,{info:x=>logs.push(x)},U,Enc,win);
    check(typeof onReady==='function'&&logs.length===0&&typeof win.fetch==='undefined','defers UI boot until DOMContentLoaded without inventing fetch');
    onReady();
    check(logs.some(x=>x.includes('8.7.0 Instagram loaded')),'boots Instagram 8.7.0 on DOMContentLoaded');
  }
  return n;
}
if(typeof module!=='undefined'&&require.main===module){
  const fs=require('node:fs'),path=require('node:path');
  runSuite(fs.readFileSync(path.join(__dirname,'../scripts/meta-media-downloader.user.js'),'utf8'))
    .then(n=>console.log(n+' regression checks passed')).catch(e=>{console.error(e);process.exitCode=1;});
}
