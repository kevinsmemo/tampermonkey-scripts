// ==UserScript==
// @name         Page Video Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      3.5.0
// @description  Detect playable video and download unencrypted HLS VOD with lossless MP4 remux.
// @match        https://*/*
// @match        http://*/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_download
// @grant        unsafeWindow
// @updateURL    https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/page-video-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/page-video-downloader.user.js
// ==/UserScript==

(() => {
  'use strict';
  // 01. Configuration / privacy boundary
  // No cookies, signed media URLs, or download history are persisted.
  const KEY='pvd-disabled-origins-v1', origin=location.origin;
  const topDocument=window.top===window.self;
  const VERSION='3.5.0', INFO_KEY='pvd-info-json-v1', HASH_KEY='pvd-sha256-v1';
  const formats={'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/ogg':'ogv','video/x-m4v':'m4v','video/mpeg':'mpeg'};
  const labels={direct:'直接影片',unknown:'HTTP 影片來源，格式尚未確認',hls:'HLS（M3U8）串流：支援未加密的完整點播影片',dash:'DASH（MPD）串流，暫不支援下載',blob:'Blob／MediaSource：可使用選單「指定 Blob 網址下載」嘗試一般 MP4 Blob，或指定目前影片的 M3U8',drm:'偵測到 MediaKeys 或加密媒體',object:'MediaStream／srcObject，非直接檔案',empty:'播放器尚未提供來源，請先播放',invalid:'不支援的來源格式',iframe:'未找到本頁影片，可能使用 iframe 播放器',none:'未找到可見影片',ambiguous:'有多個可見影片，請使用個別下載按鈕或選單「選擇影片下載」'};
  function disabledOrigins(){
    const value=GM_getValue(KEY,[]);
    return Array.isArray(value)?value.filter(x=>typeof x==='string'):[];
  }
  // Independent frame roots use only browser-provided ancestry, never a
  // referrer or page message. Opaque/sandboxed documents fail closed.
  function exactOrigin(raw){
    try{const u=new URL(raw);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&raw===u.origin?u.origin:null;}catch(_){return null;}
  }
  function framePolicy(own,actual,isTop,ancestors,disabled){
    if(!exactOrigin(own)||own!==actual)return {root:false,allowed:false,top:null};
    if(isTop)return {root:true,allowed:!disabled.includes(own),top:own};
    if(!ancestors.length||ancestors.some(x=>!exactOrigin(x)))return {root:false,allowed:false,top:null};
    const top=ancestors[ancestors.length-1];
    // A same-origin parent owns its descendants via the existing DOM traversal.
    if(ancestors[0]===own)return {root:false,allowed:false,top};
    return {root:true,allowed:![own,...ancestors].some(x=>disabled.includes(x)),top};
  }
  function currentFramePolicy(){
    const ancestors=topDocument?[]:Array.from(location.ancestorOrigins||[]);
    return framePolicy(origin,window.origin??origin,topDocument,ancestors,disabledOrigins());
  }
  const independentRoot=currentFramePolicy().root;
  if(!independentRoot)return;
  function siteAllowed(){return currentFramePolicy().allowed;}
  // 02. Source resolution: classify the actual player URL, never guess CDN paths.
  // The URL is used only for the current job, not for provenance records.
  function classify(raw,base,mime=''){
    if(!raw)return {kind:'empty'};
    try{
      const u=new URL(raw,base);
      const type=mime.split(';')[0].trim().toLowerCase();
      if(u.protocol==='blob:')return {kind:'blob'};
      if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return {kind:'invalid'};
      if(/\.m3u8$/i.test(u.pathname)||/mpegurl/i.test(type))return {kind:'hls',url:u.href};
      if(/\.mpd$/i.test(u.pathname)||type==='application/dash+xml')return {kind:'dash'};
      const match=u.pathname.match(/\.(mp4|webm|mov|m4v|ogv|mpeg)$/i);
      const ext=formats[type]||match?.[1]?.toLowerCase();
      return ext?{kind:'direct',url:u.href,ext}:{kind:'unknown',url:u.href};
    }catch(_){return {kind:'invalid'};}
  }
  const encrypted=new WeakSet();
  // A blob URL is a local player handle, not an HTTP media URL.
  // Resolve only explicitly declared sources on the same video element.
  function declaredHLS(video,base){
    const found=new Map();
    const add=(raw,type='')=>{
      const media=classify(raw,base,type);
      if(media.kind==='hls')found.set(media.url,media);
    };
    add(video.getAttribute('src'),video.getAttribute('type')||'');
    for(const node of video.querySelectorAll('source[src]'))add(node.src||node.getAttribute('src'),node.type||'');
    return [...found.values()];
  }
  function playerBlob(video,base){
    // Never override a nonempty currentSrc or explicit video src with a stale
    // child source. A sole declared source is useful before selection completes.
    let raw=video.currentSrc||video.getAttribute('src')||'';
    if(!raw){
      const sources=[...video.querySelectorAll('source[src]')];
      if(sources.length===1)raw=sources[0].src||sources[0].getAttribute('src')||'';
    }
    return classify(raw,base).kind==='blob'?raw:null;
  }
  // Only accept the current page's exact local object URL, never a remote URL.
  function localBlobURL(raw,base){
    if(typeof raw!=='string'||!raw.startsWith('blob:'))return null;
    try{
      const u=new URL(raw),inner=new URL(raw.slice(5)),page=new URL(base);
      if(u.protocol!=='blob:'||!['https:','http:'].includes(page.protocol)||
         inner.origin!==page.origin||u.origin!==page.origin||inner.username||inner.password||
         u.search||u.hash||inner.search||inner.hash||inner.pathname==='/')return null;
      return u.href===raw?raw:null;
    }catch(_){return null;}
  }
  function blobMatchReport(videos,url,page){
    if(!localBlobURL(url,page))return {kind:'invalid',video:null,count:0};
    const connected=videos.filter(v=>v.isConnected);
    const matches=connected.filter(v=>playerBlob(v,page)===url);
    const count=matches.length,blobCount=connected.filter(v=>playerBlob(v,page)).length;
    const report=(kind,video=null)=>({kind,video,count,blobCount,total:connected.length});
    if(matches.some(v=>v.mediaKeys||encrypted.has(v)))return report('drm');
    if(matches.some(v=>v.srcObject))return report('object');
    if(count>1)return report('ambiguous');
    if(!count)return report('missing');
    return report('ok',matches[0]);
  }
  function matchingBlobVideo(videos,url,page){return blobMatchReport(videos,url,page).video;}
  function blobMatchMessage(report,frames,readable=0,blocked=frames,limited=0){
    const reasons={
      invalid:'網址格式或來源不符',
      drm:'偵測到 MediaKeys 或加密媒體，已停止',
      object:'影片使用 srcObject，並非一般 Blob 檔案',
      ambiguous:'有多個影片使用同一 Blob 網址，無法唯一匹配',
      missing:'可讀取的頁面與同源 iframe 沒有符合此 Blob 網址的影片'
    };
    return 'Blob 匹配失敗：'+(reasons[report.kind]||'未知')+
      '\n可讀取影片：'+(report.total||0)+'\nBlob 影片：'+(report.blobCount||0)+
      '\n精確匹配：'+report.count+'\niframe：'+frames+'\n可讀取 iframe：'+readable+'\n不可讀取或尚未載入：'+blocked+
      (limited?'\n超過掃描限制：'+limited:'')+
      (report.kind==='missing'?'\n請在目前播放的原始頁面重新取得最新網址。跨來源或沙箱 iframe 不支援。':'');
  }
  function sourceFor(video,base,manual=null){
    if(video.mediaKeys||encrypted.has(video))return {kind:'drm'};
    if(video.srcObject)return {kind:'object'};
    const resolveBase=video.ownerDocument?.baseURI||base;
    const sources=[...video.querySelectorAll('source[src]')];
    const blob=playerBlob(video,resolveBase);
    if(blob){
      // A user-selected URL is scoped to this exact video instance, page,
      // and blob handle for a single job. Never save it or infer unrelated URLs.
      if(manual&&manual.video===video&&manual.page===base&&manual.blob===blob&&
         (!manual.documentURL||manual.documentURL===video.ownerDocument?.URL)){
        if(manual.localBlob===true&&manual.url===blob&&localBlobURL(blob,base))
          return {kind:'localblob',url:blob};
        const selected=classify(manual.url,base,manual.hls===true?'application/vnd.apple.mpegurl':'');
        if(selected.kind==='hls')return {...selected,via:'manual'};
      }
      const candidates=declaredHLS(video,resolveBase);
      if(candidates.length===1)return {...candidates[0],via:'declared'};
      return {kind:'blob',candidates:candidates.length};
    }
    if(video.currentSrc){
      const declared=sources.find(s=>s.src===video.currentSrc);
      return classify(video.currentSrc,resolveBase,declared?.type||video.getAttribute('type')||'');
    }
    const src=video.getAttribute('src');
    if(src)return classify(src,resolveBase,video.getAttribute('type')||'');
    if(sources.length===1)return classify(sources[0].src,resolveBase,sources[0].type||'');
    return {kind:'empty'};
  }
  // Read browser-exposed Resource Timing metadata on enabled documents.
  // No hooks, interception, network probes, persistence or URL guessing.
  // A resource entry does NOT prove that a manifest belongs to a player.
  function manifestCandidates(resources,base){
    const found=new Map();
    for(const item of Array.from(resources||[]).slice(-1000).reverse()){
      if(typeof item?.name!=='string'||item.name.length>8192||Number(item.responseStatus)>=400)continue;
      const media=classify(item.name,base,typeof item.contentType==='string'?item.contentType:'');
      if(media.kind!=='hls'&&media.kind!=='dash')continue;
      try{
        const u=new URL(item.name);
        if(!/^https?:\/\//i.test(item.name)||u.hash||u.protocol!=='https:'&&new URL(base).protocol==='https:')continue;
        // Do not show or persist query strings. Preserve exact URL in memory
        // only for the single user-confirmed job.
        if(!found.has(u.href))found.set(u.href,{...media,url:u.href,display:u.origin+u.pathname.slice(0,180)});
      }catch(_){}
      if(found.size>=20)break;
    }
    return [...found.values()];
  }
  // Standalone downloads have no video to associate with the request.
  function ownedManifestURL(raw,page){
    try{
      if(typeof raw!=='string'||raw.length>8192||!/^https?:\/\//i.test(raw))return null;
      const u=new URL(raw),base=new URL(page);
      return u.origin===base.origin&&!u.username&&!u.password&&!u.hash&&!u.search?u.href:null;
    }catch(_){return null;}
  }
  function observedManifestURL(raw,page){
    try{
      if(typeof raw!=='string'||raw.length>8192||!/^https?:\/\//i.test(raw))return null;
      const url=new URL(raw),base=new URL(page);
      return !url.username&&!url.password&&!url.hash&&
        (base.protocol!=='https:'||url.protocol==='https:')?url.href:null;
    }catch(_){return null;}
  }
  function observedManifest(url,text,status,page){
    const safe=observedManifestURL(url,page);
    if(!safe||status!==200||typeof text!=='string'||text.length>1048576||
      !/^\uFEFF?#EXTM3U(?:\r?\n|$)/.test(text)||!/(?:^|\n)#EXT(?:INF:|-X-STREAM-INF:)/.test(text))return null;
    return safe;
  }
  function playlistSummary(text){
    if(/^#EXT-X-STREAM-INF:/m.test(text))return {master:true};
    if(!/^#EXT-X-ENDLIST\r?$/m.test(text))return {};
    const duration=[...text.matchAll(/^#EXTINF:([\d.]+),/gm)].reduce((total,match)=>total+Number(match[1]),0);
    return {duration:positiveNumber(duration)};
  }
  // Preserve native return values and errors, inspect only readable text
  // consumed by the page, do not read or retain authentication data.
  function installManifestObserver(realm,eligible,accept){
    const undo=[],pending=new Set();let active=true;
    const allowed=(url,status)=>{try{return active&&eligible(url,status);}catch(_){return false;}};
    const notify=(url,text,status)=>{if(allowed(url,status))try{accept(url,text,status);}catch(_){}};
    function patch(proto,name,make){
      if(!proto)return;
      try{
        const old=Object.getOwnPropertyDescriptor(proto,name);
        if(!old||typeof old.value!=='function'||!old.writable)return;
        const replacement=make(old.value);
        Object.defineProperty(proto,name,{...old,value:replacement});
        undo.push(()=>{if(proto[name]===replacement)Object.defineProperty(proto,name,old);});
      }catch(_){}
    }
    patch(realm?.Response?.prototype,'text',original=>function(...args){
      const result=Reflect.apply(original,this,args),response=this;
      try{
        if(response.type!=='opaque'&&response.type!=='opaqueredirect'&&allowed(response.url,response.status))
          result.then(text=>{try{notify(response.url,text,response.status);}catch(_){}},()=>{});
      }catch(_){}
      return result;
    });
    patch(realm?.XMLHttpRequest?.prototype,'send',original=>function(...args){
      const xhr=this;
      if(!active||pending.size>=64)return Reflect.apply(original,xhr,args);
      const cleanup=()=>{pending.delete(cleanup);try{xhr.removeEventListener('loadend',done);}catch(_){}};
      const done=()=>{
        cleanup();
        try{
          if(allowed(xhr.responseURL,xhr.status)&&(xhr.responseType===''||xhr.responseType==='text'))
            notify(xhr.responseURL,xhr.responseText,xhr.status);
        }catch(_){}
      };
      try{xhr.addEventListener('loadend',done,{once:true});pending.add(cleanup);}catch(_){return Reflect.apply(original,xhr,args);}
      try{return Reflect.apply(original,xhr,args);}catch(e){cleanup();throw e;}
    });
    return {count:undo.length,stop(){active=false;for(const cleanup of [...pending])cleanup();for(const restore of undo.reverse())try{restore();}catch(_){}}};
  }
  let ownedObserver=null;
  function stopOwnedObserver(){
    if(!ownedObserver)return;
    ownedObserver.stop();ownedObserver=null;
    discoveryContexts.get(document)?.cache.clear();
  }
  function reconcileOwnedObserver(){
    if(!siteAllowed()){stopOwnedObserver();return;}
    if(ownedObserver||typeof unsafeWindow==='undefined')return;
    // A CDN response can already be readable by the player even when its URL
    // has no recognizable extension. Standalone downloads still use ownedManifestURL.
    ownedObserver=installManifestObserver(unsafeWindow,(url,status)=>status===200&&siteAllowed()&&!!observedManifestURL(url,location.href),(url,text,status)=>{
      const safe=observedManifest(url,text,status,location.href),ctx=discoveryContexts.get(document);
      if(!safe||!ctx)return;
      refreshDiscovery(document,ctx);
      ctx.cache.update([{name:safe,contentType:'application/vnd.apple.mpegurl',responseStatus:200}],ctx.page,playlistSummary(text));
      scheduleLayout();
    });
  }
  // The default path uses browser-exposed metadata only.
  function createDiscovery(page){
    const found=new Map();
    return {
      update(items,nextPage,playlist){
        if(nextPage!==page){found.clear();page=nextPage;}
        for(const item of manifestCandidates(items,page).reverse()){
          const summary=playlist||found.get(item.url)?.playlist;
          found.delete(item.url);found.set(item.url,summary?{...item,playlist:summary}:item);
          if(found.size>20)found.delete(found.keys().next().value);
        }
      },
      list(nextPage){
        if(nextPage!==page){found.clear();page=nextPage;}
        return [...found.values()].reverse();
      },
      clear(){found.clear();}
    };
  }
  const discoveryContexts=new Map();
  function refreshDiscovery(doc,ctx){
    if(ctx.page!==doc.URL){
      ctx.page=doc.URL;ctx.cutoff=doc.defaultView.performance.now();ctx.cache.list(ctx.page);
    }
  }
  function startDiscovery(doc){
    if(discoveryContexts.has(doc)||!doc.defaultView)return;
    const win=doc.defaultView;
    const ctx={page:doc.URL,cutoff:0,cache:createDiscovery(doc.URL),observer:null};
    discoveryContexts.set(doc,ctx);
    try{
      ctx.cache.update(win.performance.getEntriesByType('resource'),ctx.page);
      if(typeof win.PerformanceObserver==='function'){
        ctx.observer=new win.PerformanceObserver(list=>{
          if(discoveryContexts.get(doc)!==ctx)return;
          refreshDiscovery(doc,ctx);
          const items=list.getEntries().filter(item=>item.startTime>=ctx.cutoff);
          ctx.cache.update(items,ctx.page);
          if(manifestCandidates(items,ctx.page).length)scheduleLayout();
        });
        ctx.observer.observe({type:'resource',buffered:true});
      }
    }catch(_){ctx.observer?.disconnect();ctx.observer=null;}
  }
  function stopDiscovery(doc){
    const ctx=discoveryContexts.get(doc);
    if(!ctx)return;
    ctx.observer?.disconnect();ctx.cache.clear();discoveryContexts.delete(doc);
  }
  function documentManifests(doc,page){
    const perf=doc?.defaultView?.performance||window.performance;
    const base=doc?.URL||page,ctx=discoveryContexts.get(doc);
    try{
      if(!ctx)return manifestCandidates(perf?.getEntriesByType('resource')||[],base);
      refreshDiscovery(doc,ctx);
      // A bounded cache retains recent manifest entries even after the resource
      // timing buffer fills. Only use entries after the observed route change.
      ctx.cache.update((perf?.getEntriesByType('resource')||[]).filter(item=>item.startTime>=ctx.cutoff),base);
      return ctx.cache.list(base);
    }catch(_){return [];}
  }
  function playerManifests(video,page){return documentManifests(video.ownerDocument,page);}
  function preferredManifest(candidates){
    // Use the master to group renditions of one video. When the player has
    // exposed only media playlists, use the most recently observed candidate.
    return candidates.find(item=>item.playlist?.master)||
      candidates.find(item=>!item.playlist&&/\/master\.m3u8$/i.test(new URL(item.url).pathname))||candidates[0];
  }
  function automaticManifest(video,page,candidates){
    if(!candidates.length)return null;
    // A document-wide manifest is ambiguous when the document has two
    // players. Keep their sources in the regular source selector.
    const doc=video.ownerDocument;
    if([...doc.querySelectorAll('video')].filter(v=>playerBlob(v,doc.URL)).length!==1)return null;
    return manifestChoice(video,page,preferredManifest(candidates));
  }
  function manifestChoice(video,page,candidate){
    return {video,page,blob:playerBlob(video,page),url:candidate.url,hls:true,documentURL:video.ownerDocument.URL};
  }
  function selectManifest(candidates,raw){
    if(typeof raw!=='string'||!/^\d+$/.test(raw.trim()))return null;
    const i=Number(raw.trim());
    return Number.isSafeInteger(i)&&i>=1&&i<=candidates.length?candidates[i-1]:null;
  }
  // Optional menu commands use this numbered selector for ambiguous sources.
  function manifestSelectionPrompt(candidates,fromBlob=false){
    const list=candidates.map((x,i)=>(i+1)+'. '+(x.kind==='hls'?'HLS':'DASH（僅辨識）')+'｜'+x.display).join('\n');
    return {
      message:(fromBlob?'一般 Blob 無法直接讀取。\n':'')+
        '選擇影片來源\n'+list,
      defaultValue:candidates.length===1&&candidates[0].kind==='hls'?'1':''
    };
  }
  function askManifest(video,page,fromBlob=false){
    if(!activeVideo(video)||video.mediaKeys||encrypted.has(video)||video.srcObject)return null;
    const blob=playerBlob(video,page);
    if(!blob)return null;
    const candidates=playerManifests(video,page);
    if(!candidates.length){alert('未找到 HLS／DASH 清單。請開始播放影片後再試一次。');return null;}
    const hls=candidates.filter(x=>x.kind==='hls');
    const automatic=hls.length===1?automaticManifest(video,page,hls):null;
    if(automatic)return automatic;
    const choice=manifestSelectionPrompt(candidates,fromBlob);
    const raw=prompt(choice.message,choice.defaultValue);
    if(raw===null)return null;
    const selected=selectManifest(candidates,raw);
    if(!selected){alert('無效的清單編號');return null;}
    if(selected.kind!=='hls'){alert('已辨識 DASH（MPD），本版尚不支援封裝。');return null;}
    if(location.href!==page||!activeVideo(video)||playerBlob(video,page)!==blob||video.mediaKeys||encrypted.has(video)||video.srcObject){alert('影片來源已變更或受保護');return null;}
    return manifestChoice(video,page,selected);
  }
  // Extensionless media requires a recognized Content-Type via a normal HEAD request.
  async function confirmFormat(media){
    if(media.kind!=='unknown')return media;
    // A single HEAD request only after an explicit download click.
    // Browser CORS applies; no special headers or extra host permissions.
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
      const r=await fetch(media.url,{method:'HEAD',credentials:'same-origin',signal:controller.signal});
      if(!r.ok)return {...media,reason:'HTTP '+r.status};
      const type=r.headers.get('content-type')||'';
      // For extensionless URLs require a recognized video content type.
      if(!formats[type.split(';')[0].trim().toLowerCase()]&&!/mpegurl|dash\+xml/i.test(type))return {...media,reason:'伺服器未確認影片格式'};
      return classify(r.url||media.url,location.href,type);
    }catch(_){return {...media,reason:'無法確認格式（可能為 CORS 或伺服器限制）'};}
    finally{clearTimeout(timer);}
  }
  // 03. HLS playlist parser and transport
  // HLS VOD: bounded, explicit-click, ordinary Fetch/CORS only.
  // No key retrieval, DRM handling, remote services, or playback interception.
  // HLS_LIMIT bounds single files and in-memory MP4 output. Website HLS may use
  // more, because a larger remux hands its output to browser-managed Blobs.
  const HLS_LIMIT=512*1024*1024, HLS_BUFFER_LIMIT=2*1024*1024*1024, HLS_SEGMENTS=4000, HLS_LIST_LIMIT=2*1024*1024;
  class HLSError extends Error {constructor(message,status=0){super(message);this.status=status;}}
  function hlsFail(message,status=0){throw new HLSError(message,status);}
  function hlsURL(raw,base){
    let url;try{url=new URL(raw,base);}catch(_){hlsFail('HLS：無效的媒體網址');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||
       (base.startsWith('https:')&&url.protocol!=='https:'))hlsFail('HLS：不安全的媒體網址');
    return url.href;
  }
  // Parse complete attribute lists; never silently overwrite duplicates or
  // skip malformed tokens. Quoted strings can contain commas (e.g. CODECS).
  function attributes(value){
    const out=Object.create(null),re=/([A-Z0-9-]+)=("[^"\r\n]*"|[^,"\s]+)(,|$)/y;
    let pos=0;
    while(pos<value.length){
      re.lastIndex=pos;
      const m=re.exec(value);
      if(!m||Object.prototype.hasOwnProperty.call(out,m[1]))return null;
      out[m[1]]=m[2].replace(/^"|"$/g,'');pos=re.lastIndex;
      if(m[3]===','&&pos===value.length)return null;
    }
    return pos?out:null;
  }
  // Protection diagnostics are intentionally read-only. Never return key
  // URIs, IVs, raw attributes, or arbitrary server-controlled strings.
  function protectionDiagnostic(line){
    const tag=/^#EXT-X-(KEY|SESSION-KEY)(?::|$)/.exec(line);
    if(!tag)return null;
    const source=tag[1]==='KEY'?'EXT-X-KEY':'EXT-X-SESSION-KEY';
    const malformed=()=>({kind:'malformed',method:'未知',format:'未知',source});
    if(line[tag[0].length-1]!==':')return malformed();
    const attr=attributes(line.slice(tag[0].length));
    if(!attr?.METHOD)return malformed();
    if(attr.METHOD==='NONE'){
      // NONE may not carry key attributes and is invalid for SESSION-KEY.
      return source==='EXT-X-KEY'&&Object.keys(attr).length===1?null:malformed();
    }
    const method=['AES-128','SAMPLE-AES','SAMPLE-AES-CTR','AES-256-GCM','SAMPLE-AES-CENC'].includes(attr.METHOD)?attr.METHOD:'未知加密方式';
    const keyformat=attr.KEYFORMAT??'identity';
    const formats={
      'com.apple.streamingkeydelivery':'FairPlay',
      'com.widevine':'Widevine',
      'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed':'Widevine',
      'com.microsoft.playready':'PlayReady',
      'urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95':'PlayReady'
    };
    if(Object.prototype.hasOwnProperty.call(formats,keyformat))return {kind:'drm_format',method,format:formats[keyformat],source};
    if(keyformat!=='identity')return {kind:'protected_format',method,format:'非 identity（未知保護格式）',source};
    const kind=method==='AES-128'?'aes128':method.startsWith('SAMPLE-AES')?'sample_aes':'unknown';
    return {kind,method,format:'identity',source};
  }
  function protectionMessage(report){
    const labels={
      aes128:'AES-128 整段加密（不必然是 DRM）',
      sample_aes:'樣本層加密（不必然是 DRM）',
      drm_format:'偵測到 DRM 金鑰格式宣告',
      protected_format:'未知的非 identity 金鑰格式',
      unknown:'未知或尚未支援的加密方式',
      malformed:'加密宣告不完整或格式異常'
    };
    return 'HLS：'+labels[report.kind]+'；METHOD='+report.method+'；KEYFORMAT='+report.format+'；'+report.source+'。已停止下載，未取得金鑰或媒體片段。';
  }
  class HLSProtectionError extends HLSError {
    constructor(report){super(protectionMessage(report));this.report=report;}
  }
  // Reject encryption, discontinuities, live playlists and unsupported audio layouts.
  // A master playlist selects the highest resolution, then bandwidth; no silent downgrade.
  function parseHLS(raw,base,explicitQuality=false){
    const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
    if(lines[0]!=='#EXTM3U')hlsFail('HLS：伺服器未回傳有效播放清單');
    for(const l of lines){
      const protection=protectionDiagnostic(l);
      if(protection)throw new HLSProtectionError(protection);
      if(/^#EXT-X-(?:BYTERANGE|DISCONTINUITY|GAP|SKIP|DEFINE|I-FRAMES-ONLY)(?::|$)/.test(l))hlsFail('HLS：此清單使用尚未支援的分段格式');
    }
    if(lines.some(l=>l.startsWith('#EXT-X-STREAM-INF:'))){
      const variants=[],audio=new Map();
      for(const l of lines)if(l.startsWith('#EXT-X-MEDIA:')){
        const a=attributes(l.slice(13));
        if(!a)hlsFail('HLS：影音軌道屬性格式異常');
        if(a.TYPE==='AUDIO'&&a['GROUP-ID']){
          audio.set(a['GROUP-ID'],(audio.get(a['GROUP-ID'])||false)||!!a.URI);
        }
      }
      for(let i=0;i<lines.length;i++)if(lines[i].startsWith('#EXT-X-STREAM-INF:')){
        const a=attributes(lines[i].slice(18));
        if(!a)hlsFail('HLS：畫質屬性格式異常');
        // Ordinary comments may appear between a stream declaration and URI.
        // Never skip another EXT tag or silently discard a malformed variant.
        let j=i+1;
        while(j<lines.length&&lines[j].startsWith('#')&&!lines[j].startsWith('#EXT'))j++;
        const uri=lines[j];
        if(!uri||uri.startsWith('#'))hlsFail('HLS：畫質清單缺少來源');
        const bandwidth=Number(a.BANDWIDTH);
        if(!/^\d+$/.test(a.BANDWIDTH||'')||!Number.isSafeInteger(bandwidth)||bandwidth<=0)
          hlsFail('HLS：畫質頻寬格式異常');
        if(a['AVERAGE-BANDWIDTH']!==undefined&&(!/^\d+$/.test(a['AVERAGE-BANDWIDTH'])||!Number.isSafeInteger(Number(a['AVERAGE-BANDWIDTH']))||Number(a['AVERAGE-BANDWIDTH'])<=0))
          hlsFail('HLS：平均頻寬格式異常');
        if(a.RESOLUTION!==undefined&&(!/^[1-9]\d*x[1-9]\d*$/i.test(a.RESOLUTION)||a.RESOLUTION.split(/x/i).some(x=>!Number.isSafeInteger(Number(x)))))
          hlsFail('HLS：畫質解析度格式異常');
        // Avoid video-only downloads when an external audio rendition is required.
        const externalAudio=!!a.AUDIO&&(!audio.has(a.AUDIO)||audio.get(a.AUDIO));
        if(a.CODECS&&!/(?:avc[13]|hev1|hvc1|vp0[89]|av01|mp4v|dvhe|dvh1)/i.test(a.CODECS)&&!a.RESOLUTION)continue;
        const resolution=/^(\d+)x(\d+)$/i.exec(a.RESOLUTION||'');
        variants.push({url:hlsURL(uri,base),width:Number(resolution?.[1])||0,height:Number(resolution?.[2])||0,
          bandwidth:Number(a['AVERAGE-BANDWIDTH'])||Number(a.BANDWIDTH)||0,externalAudio});
      }
      if(!variants.length)hlsFail('HLS：無可用的單一影音串流（可能使用分離音軌）');
      variants.sort((a,b)=>b.height-a.height||b.width-a.width||b.bandwidth-a.bandwidth);
      if(!explicitQuality&&variants[0].externalAudio)hlsFail('HLS：最高畫質使用分離音軌，暫不支援；未自動降低畫質');
      return {kind:'master',variants};
    }
    const end=lines.indexOf('#EXT-X-ENDLIST');
    if(end<0)hlsFail('HLS：直播或尚未完整的點播清單，不支援');
    if(lines.slice(end+1).some(l=>!l.startsWith('#')||l.startsWith('#EXT')))
      hlsFail('HLS：點播結尾後仍有影音資料');
    let map=null,pending=0,seenSegment=false,duration=0;const segments=[],segmentDurations=[];
    for(const l of lines.slice(1)){
      if(l.startsWith('#EXT-X-MAP:')){
        const a=attributes(l.slice(11));
        if(!a?.URI||a.BYTERANGE||seenSegment)hlsFail('HLS：不支援此初始化片段格式');
        const u=hlsURL(a.URI,base);
        if(map&&map!==u)hlsFail('HLS：多個初始化片段，暫不支援');
        map=u;
      }else if(l.startsWith('#EXTINF:')){
        if(pending)hlsFail('HLS：缺少媒體片段');
        const d=Number(l.slice(8).split(',')[0]);if(!Number.isFinite(d)||d<=0)hlsFail('HLS：媒體片段長度異常');duration+=d;
        pending=d;
      }else if(!l.startsWith('#')){
        if(!pending)hlsFail('HLS：播放清單結構不完整');
        segments.push(hlsURL(l,base));segmentDurations.push(pending);pending=0;seenSegment=true;
        if(segments.length>HLS_SEGMENTS)hlsFail('HLS：片段數超過上限');
      }
    }
    if(!segments.length||pending)hlsFail('HLS：找不到完整媒體片段');
    return {kind:'media',map,segments,duration,segmentDurations,vod:lines.includes('#EXT-X-PLAYLIST-TYPE:VOD')};
  }
  // Validate unencrypted TS packet framing before accepting a downloaded segment.
  function validTS(bytes){
    if(bytes.length<376||bytes.length%188!==0)return false;
    for(let i=0;i<bytes.length;i+=188)if(bytes[i]!==0x47||((bytes[i+3]&0xc0)!==0))return false;
    return true;
  }
  // Some CDNs prepend a PNG. Locate its IEND by walking bounded chunks
  // rather than searching for a sync byte inside arbitrary response data.
  function pngPayloadOffset(bytes){
    const signature=[137,80,78,71,13,10,26,10];
    if(!signature.every((value,index)=>bytes[index]===value))return null;
    const view=new DataView(bytes.buffer,bytes.byteOffset,Math.min(bytes.byteLength,65536));
    let hasImageData=false;
    for(let offset=8;offset+12<=view.byteLength;){
      const size=view.getUint32(offset),type=view.getUint32(offset+4);
      const next=offset+12+size;
      if(next>view.byteLength||(offset===8&&(type!==0x49484452||size!==13)))return null;
      if(type===0x49444154)hasImageData=true; // IDAT
      if(type===0x49454e44)return size===0&&hasImageData?next:null; // IEND
      offset=next;
    }
    return null;
  }
  function tsSegmentPayload(bytes,index){
    if(validTS(bytes))return bytes;
    const offset=pngPayloadOffset(bytes);
    if(offset!==null){
      if(offset===bytes.length)throw new MissingTSSegment(index);
      const payload=bytes.subarray(offset);
      if(validTS(payload))return payload;
    }
    hlsFail('HLS：第 '+index+' 個片段的 MPEG-TS 封包異常或有加密標記');
  }
  class MissingTSSegment extends HLSError {
    constructor(index){super('HLS：第 '+index+' 個片段只有 PNG，伺服器未回傳影片資料');this.index=index;}
  }
  // Lightweight ISO BMFF top-level box validator for fragmented MP4 media.
  function boxTypes(bytes){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),types=[];
    let p=0;
    while(p+8<=bytes.length){
      let size=view.getUint32(p);const type=String.fromCharCode(...bytes.subarray(p+4,p+8));
      if(size===1){if(p+16>bytes.length)return [];size=view.getUint32(p+8)*4294967296+view.getUint32(p+12);if(size<16)return [];}
      if(size===0)size=bytes.length-p;
      if(size<8||p+size>bytes.length||!Number.isSafeInteger(size))return [];
      types.push(type);p+=size;
    }
    return p===bytes.length?types:[];
  }
  function protectedInit(bytes){
    // Conservatively reject known protected sample entries or encryption boxes.
    const marks=['pssh','tenc','encv','enca','sinf'];
    for(let i=4;i+4<=bytes.length;i++){
      if(![112,116,101,115].includes(bytes[i]))continue;
      const type=String.fromCharCode(...bytes.subarray(i,i+4));
      if(marks.includes(type))return true;
    }
    return false;
  }
  function hlsRequestOptions(playlist,signal){
    // Complete manifests and segments use ordinary GET, without Range.
    // Preserve existing credentials policy and browser access controls.
    return {credentials:'same-origin',signal};
  }
  function responseIntegrity(status,range,length,actual,encoding=''){
    const codings=String(encoding||'').trim().toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
    const compressed=codings.some(x=>x!=='identity');
    if(codings.some(x=>!['identity','gzip','x-gzip','deflate','br','zstd'].includes(x)))return 'unknown_encoding';
    if(!Number.isSafeInteger(actual)||actual<=0||!Number.isSafeInteger(length)||length<0)return 'invalid_length';
    if(status!==200&&status!==206)return 'unexpected_status';
    if(status===206){
      // A partial response without an exposed complete range is not proof of
      // a full resource. Do not assemble or retry around partial responses.
      if(!range)return 'missing_range';
      if(compressed)return 'encoded_range';
      const m=/^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(range.trim());
      if(!m||!m.slice(1).every(x=>Number.isSafeInteger(Number(x)))||Number(m[1])!==0||Number(m[2])+1!==Number(m[3])||Number(m[3])!==actual)return 'partial_range';
    }else if(range)return 'unexpected_range';
    // Fetch decodes supported content codings before exposing body bytes.
    // Only waive encoded/decoded length equality for an explicit, supported
    // Content-Encoding on a full 200 response with a clean stream end.
    if(!compressed&&length>0&&length!==actual)return 'length_mismatch';
    return 'ok';
  }
  function completeHLSResponse(status,range,length,actual,encoding=''){
    return responseIntegrity(status,range,length,actual,encoding)==='ok';
  }
  function integrityMessage(reason,status,length,actual,encoding,range){
    const reasons={missing_range:'206 未提供可讀取的 Content-Range',partial_range:'206 不是完整資源範圍',encoded_range:'壓縮的 206 回應無法驗證完整性',unexpected_range:'200 回應含異常 Content-Range',length_mismatch:'宣告長度與讀取長度不符',unknown_encoding:'未支援的內容編碼',invalid_length:'空白或無效長度',unexpected_status:'非預期成功狀態'};
    const enc=String(encoding||'').trim().toLowerCase();
    const shown=/^(identity|gzip|x-gzip|deflate|br|zstd)(\s*,\s*(identity|gzip|x-gzip|deflate|br|zstd))*$/.test(enc)?enc:enc?'其他':'未提供或不可讀取';
    return 'HLS：'+(reasons[reason]||'無法驗證完整資源')+'（HTTP '+status+'；Content-Length '+length+'；實讀 '+actual+'；Content-Encoding '+shown+'；Content-Range '+(range?'有':'無')+'）';
  }
  // Bounded streaming read with per-request timeout and job cancellation.
  // The same reader is reused for optional direct-MP4 metadata embedding.
  async function hlsRead(url,limit,valid,playlist=false,signal=null,localBlob=false,ownedPublic=false,reload=false){
    if(ownedPublic&&!ownedManifestURL(url,location.href))hlsFail('HLS：獨立模式僅允許同源無簽名網址');
    if(!valid())hlsFail('HLS：影片已變更或網站已停用');
    if(localBlob&&!localBlobURL(url,location.href))hlsFail('Blob：必須是目前網站的 Blob 網址');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    const abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    try{
      const options=hlsRequestOptions(playlist,controller.signal);
      if(ownedPublic)Object.assign(options,{credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer'});
      if(reload)options.cache='reload';
      const r=await fetch(url,options);
      if(!r.ok)hlsFail('HLS：伺服器回應 HTTP '+r.status,r.status);
      if(localBlob){
        if(r.url&&r.url!==url)hlsFail('Blob：來源不符');
        if(r.status!==200)hlsFail('Blob：不是完整的檔案回應');
        if((r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='video/mp4')
          hlsFail('Blob：目前僅支援可直接讀取的 MP4 檔案');
      }else if(r.url){
        hlsURL(r.url,url);
        if(ownedPublic&&!ownedManifestURL(r.url,location.href))hlsFail('HLS：獨立模式來源不符');
      }
      const length=Number(r.headers.get('content-length')||0);
      const encoding=r.headers.get('content-encoding')||'',range=r.headers.get('content-range');
      if(length>limit)hlsFail('HLS：超過單次下載容量上限');
      if(!r.body?.getReader)hlsFail('HLS：瀏覽器不支援安全的分段讀取');
      const reader=r.body.getReader(),parts=[];let total=0;
      try{
        while(true){
          if(!valid()){controller.abort();hlsFail('HLS：影片已變更或網站已停用');}
          const {done,value}=await reader.read();if(done)break;
          total+=value.byteLength;
          if(total>limit){controller.abort();hlsFail('HLS：超過單次下載容量上限');}
          parts.push(value);
        }
      }finally{reader.releaseLock();}
      const integrity=responseIntegrity(r.status,range,length,total,encoding);
      if(integrity!=='ok')hlsFail(integrityMessage(integrity,r.status,length,total,encoding,range));
      const bytes=new Uint8Array(total);let offset=0;
      for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
      return {bytes,url:r.url||url};
    }catch(e){
      if(e instanceof HLSError)throw e;
      if(signal?.aborted||!valid())hlsFail('HLS：下載已取消或影片已變更');
      hlsFail(e?.name==='AbortError'?'HLS：讀取逾時':'HLS：讀取失敗（可能為 CORS、網路或存取限制）',-1);
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  // Ordinary Blob objects can be read with standard Fetch. MediaSource handles
  // generally cannot; never intercept SourceBuffers or reconstruct a stream.
  async function readLocalBlob(url,valid,signal,read=hlsRead){
    let fetched;
    try{fetched=await read(url,HLS_LIMIT,valid,false,signal,true);}
    catch(e){
      if(!valid()||signal?.aborted)hlsFail('下載已取消或影片已變更');
      if(e instanceof HLSError&&e.message.startsWith('Blob：'))throw e;
      if(e instanceof HLSError&&e.message.includes('容量上限'))hlsFail('Blob：超過 512 MiB 容量上限');
      // Do not offer alternate sources after an HTTP denial or incomplete response.
      if(e instanceof HLSError&&e.status!==-1)hlsFail('Blob：讀取未通過安全檢查，已停止');
      hlsFail('Blob：無法直接讀取，可能是 MediaSource 串流、網址已失效或瀏覽器限制；請重新播放或使用未加密 M3U8 來源');
    }
    if(!valid()||signal?.aborted)hlsFail('下載已取消或影片已變更');
    const bytes=fetched.bytes,kind=inspectAppendableMP4([bytes]);
    if(!['ok','existing_xmp'].includes(kind))hlsFail('Blob：不是可驗證的完整 MP4 容器');
    if(protectedInit(bytes))hlsFail('Blob：偵測到受保護的媒體標記，不支援');
    return {parts:[bytes],ext:'mp4',mime:'video/mp4'};
  }
  // Retry transient errors only. Do not retry access denials or missing resources.
  function retryable(e){
    return e instanceof HLSError&&(e.status===-1||e.status===408||e.status===429||e.status>=500&&e.status<=599);
  }
  function delay(ms,signal){
    return new Promise((resolve,reject)=>{
      if(signal?.aborted){reject(new HLSError('HLS：下載已取消'));return;}
      let timer;
      const abort=()=>{clearTimeout(timer);reject(new HLSError('HLS：下載已取消'));};
      timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
      signal?.addEventListener('abort',abort,{once:true});
    });
  }
  async function readHLSStage(read,url,limit,valid,stage,playlist=false,signal=null,onRetry=()=>{},pause=delay){
    for(let attempt=0;;attempt++){
      if(!valid()||signal?.aborted)hlsFail('HLS：下載已取消或影片已變更');
      try{return await read(url,limit,valid,playlist,signal);}
      catch(e){
        if(retryable(e)&&attempt<2&&valid()&&!signal?.aborted){
          onRetry(e);await pause(e.status===429?3000*(attempt+1):750*2**attempt,signal);continue;
        }
        if(e instanceof HLSError){
          const message=e.message.replace(/^HLS：/,'');
          const hint=e.status===404?'；請重新整理並播放後重試':'';
          hlsFail('HLS ['+stage+']：'+message+hint,e.status);
        }
        throw e;
      }
    }
  }
  // Fetch manifests first; download media in bounded batches and keep original ordering.
  // Quality selection is an explicit user choice made before the selected
  // child playlist is read. Never retry a different variant on protection errors.
  function chooseHLSQuality(variants,ask){
    if(!variants.length)hlsFail('HLS：沒有可選畫質');
    const candidates=variants.slice(0,50);
    const list=candidates.map((v,i)=>(i+1)+'. '+(v.height?v.width+' × '+v.height:'解析度未宣告')+
      (v.bandwidth?' · '+(v.bandwidth/1000000).toFixed(2)+' Mbps':'')+(v.externalAudio?' · 分離音軌（不支援）':'')).join('\n');
    const raw=ask('選擇 HLS 畫質（最高畫質預設 1；不會自動降低畫質）\n'+list,'1');
    if(raw===null)hlsFail('下載已取消');
    if(typeof raw!=='string'||!/^\d+$/.test(raw.trim()))hlsFail('HLS：無效畫質選項');
    const index=Number(raw.trim())-1;
    if(!Number.isSafeInteger(index)||index<0||index>=candidates.length)hlsFail('HLS：無效畫質選項');
    const selected=candidates[index];
    if(selected.externalAudio)hlsFail('HLS：所選畫質使用分離音軌，暫不支援');
    return selected;
  }
  // An inline choice refers to a freshly read master variant, never its index.
  // Revalidate the exact variant on the normal download path before any segment.
  function matchInlineQuality(variants,chosen){
    const found=variants.find(v=>v.url===chosen.url&&v.width===chosen.width&&v.height===chosen.height&&v.bandwidth===chosen.bandwidth&&!v.externalAudio);
    if(!found||chosen.externalAudio)hlsFail('HLS：畫質清單已變更，請重新選擇');
    return found;
  }
  function inlineChoices(plan,duration=null){
    if(plan.kind==='media')return [{label:'原始畫質',detail:'HLS · '+formatETA(Math.round(plan.duration)),variant:null,disabled:false}];
    return plan.variants.slice(0,50).map((v,i)=>({
      label:(v.height?v.height+'p':'解析度未宣告')+(i===0?' · 最高畫質':''),
      detail:'HLS'+(v.bandwidth?' · '+(v.bandwidth/1000000).toFixed(2)+' Mbps':'')+choiceSize(v,duration)+(v.externalAudio?' · 分離音軌不支援':''),
      variant:v,disabled:v.externalAudio
    }));
  }
  // BANDWIDTH is usually a peak rate, so this is an upper estimate. Warn rather
  // than disable: the real file can still fit the buffered download limit.
  function choiceSize(variant,duration){
    if(!variant.bandwidth||!positiveNumber(duration))return '';
    const bytes=variant.bandwidth*duration/8;
    return ' · 約 '+Math.round(bytes/1048576)+' MiB'+(bytes>HLS_BUFFER_LIMIT?'，可能超過 '+HLS_BUFFER_LIMIT/1073741824+' GiB 上限':'');
  }
  function preferredVariant(variants,duration){
    if(!positiveNumber(duration))return variants[0];
    const compatible=variants.filter(variant=>!variant.externalAudio);
    // Leave headroom for bitrate variation before committing to a rendition.
    return compatible.find(variant=>variant.bandwidth*duration/8<=HLS_LIMIT*.9)||
      compatible.reduce((lowest,variant)=>variant.bandwidth<lowest.bandwidth?variant:lowest,compatible[0])||variants[0];
  }
  function tsRepairInfo(bytes,mux){
    const info=mux.mp2t.tools.inspect(bytes);
    if(!info?.video?.length||!info.audio?.length||info.firstKeyFrame?.dts!==info.video[0].dts)return null;
    // The bundled parser identifies the AVC and AAC PIDs from PAT/PMT.
    const probe=new mux.mp2t.TransportParseStream();
    for(let i=0;i<Math.min(bytes.length,188*256);i+=188){
      probe.push(bytes.subarray(i,i+188));
      const map=probe.programMapTable;
      if(map?.video!=null&&map.audio!=null){
        return {info,program:[probe.pmtPid,map.video,map.audio,...Object.keys(map['timed-metadata']).sort()].join('/')};
      }
    }
    return null;
  }
  function tsClockDelta(a,b){
    const difference=a-b,period=2**33;
    return difference-Math.round(difference/period)*period;
  }
  function alignedTS(candidate,anchors,start,duration){
    if(!candidate||!anchors.length)return false;
    const {info}=candidate,first=info.video[0];
    const span=tsClockDelta(info.video.at(-1).dts,first.dts)/90000;
    if(Math.abs(span-duration)>.2)return false;
    // Equal EXTINF boundaries are only a shortlist. Confirm audio and video
    // clocks against surviving original segments before replacing a gap.
    return anchors.every(anchor=>anchor.data?.program===candidate.program&&['video','audio'].every(track=>{
      const begin=info[track][0],reference=anchor.data.info[track][0];
      const expected=(start-anchor.start)*90000;
      return ['dts','pts'].every(key=>Math.abs(tsClockDelta(begin[key],reference[key])-expected)<=10800);
    }));
  }
  async function repairTSGaps(plan,parts,missing,alternates,readPlan,readPart,active){
    if(!plan.vod||!alternates.length)return [];
    const mux=getMux(),original=parts.slice(),timings=new Map(),repaired=[];
    let start=0;
    const starts=plan.segmentDurations.map(duration=>{const offset=start;start+=duration;return offset;});
    function anchor(index){
      if(!timings.has(index))timings.set(index,tsRepairInfo(original[index],mux));
      return {start:starts[index],data:timings.get(index)};
    }
    const unresolved=new Set(missing);
    for(const variant of alternates){
      if(!unresolved.size||!active())break;
      let alternate;
      try{alternate=await readPlan(variant.url);}catch(_){continue;}
      if(alternate.kind!=='media'||alternate.map||!alternate.vod||alternate.segments.length!==parts.length||
         !alternate.segmentDurations.every((duration,index)=>duration===plan.segmentDurations[index]))continue;
      for(const number of unresolved){
        if(!active())break;
        const i=number-1,neighbors=[];
        for(const direction of [-1,1]){
          let index=i+direction;
          while(index>=0&&index<original.length&&!original[index])index+=direction;
          if(original[index])neighbors.push(index);
        }
        if(!neighbors.length)continue;
        try{
          const payload=tsSegmentPayload(await readPart(alternate.segments[i],number),number);
          if(!alignedTS(tsRepairInfo(payload,mux),neighbors.map(anchor),starts[i],plan.segmentDurations[i]))continue;
          parts[i]=payload;repaired.push(number);unresolved.delete(number);
        }catch(_){/* An unavailable alternate must not replace an original segment. */}
      }
    }
    return repaired.sort((a,b)=>a-b);
  }
  function joinTSContinuity(parts){
    const previous=new Int8Array(8192).fill(-1),shift=new Int8Array(8192);
    for(const bytes of parts){
      shift.fill(-1);
      for(let i=0;i<bytes.length;i+=188){
        const pid=((bytes[i+1]&31)<<8)|bytes[i+2];
        if(pid===8191)continue;
        const header=bytes[i+3],counter=header&15;
        // Keep relative counters within each segment. Shift the first counter
        // to match the preceding segment even when the encoder has changed.
        if(shift[pid]<0)shift[pid]=previous[pid]<0?0:(previous[pid]+Number(!!(header&16))-counter)&15;
        const next=(counter+shift[pid])&15;
        bytes[i+3]=(header&240)|next;previous[pid]=next;
      }
    }
  }
  async function hlsDownload(url,valid,progress,read=hlsRead,controller=new AbortController(),pause=delay,sink=null,pickQuality=null,allowMissingTS=false,durationHint=null){
    let plan=null,quality=null,alternates=[];const visited=new Set(),signal=controller.signal;
    const inline=pickQuality&&typeof pickQuality==='object'?pickQuality:null;
    const active=()=>valid()&&!signal.aborted;
    let workers=6;const backoff=e=>{if(e.status===429||e.status===503)workers=Math.max(1,Math.floor(workers/2));};
    for(let depth=0;depth<4;depth++){
      if(visited.has(url))hlsFail('HLS：播放清單循環');
      visited.add(url);
      // The quality menu has just read this master. Reuse that response: a slow
      // origin can take a minute per read, and signed variant URLs may rotate.
      const r=depth===0&&inline?.master?.source===url?inline.master:await readHLSStage(read,url,HLS_LIST_LIMIT,active,depth===0?'主播放清單':'子播放清單 '+depth,true,signal,backoff,pause);
      plan=parseHLS(new TextDecoder().decode(r.bytes),r.url,typeof pickQuality==='function'||!!inline||!!positiveNumber(durationHint));
      if(plan.kind==='media'){
        if(inline&&depth===0&&inline.variant)hlsFail('HLS：畫質清單已變更，請重新選擇');
        break;
      }
      if(inline){
        if(depth!==0||!inline.variant)hlsFail('HLS：畫質清單已變更或使用巢狀畫質，請重新選擇');
        quality=matchInlineQuality(plan.variants,inline.variant);
      }else quality=typeof pickQuality==='function'?chooseHLSQuality(plan.variants,pickQuality):preferredVariant(plan.variants,durationHint);
      if(quality.externalAudio)hlsFail('HLS：所選畫質使用分離音軌，暫不支援');
      alternates=depth===0?plan.variants.filter(v=>v.url!==quality.url&&!v.externalAudio)
        .sort((a,b)=>Math.abs(a.height-quality.height)-Math.abs(b.height-quality.height)).slice(0,8):[];
      if(!active())hlsFail('HLS：下載已取消或影片已變更');
      url=quality.url;
    }
    if(plan?.kind!=='media')hlsFail('HLS：播放清單層級過多');
    if(sink&&!plan.map)hlsFail('磁碟串流：僅支援 fMP4 HLS；TS 請使用一般下載');
    const limit=sink?8*1024*1024*1024:HLS_BUFFER_LIMIT;
    const parts=sink?[]:new Array(plan.segments.length+(plan.map?1:0)),missingSegments=[];let used=0,done=0;
    let existingXMP=false;
    if(sink)workers=1; // One validated segment at a time, bounded memory.
    async function store(bytes,index){
      if(!active())hlsFail('HLS：下載已取消或影片已變更');
      if(!sink){parts[index]=bytes;return;}
      const boxes=strictStreamBoxes(bytes);
      if(!boxes)hlsFail('磁碟串流：片段格式異常');
      existingXMP=existingXMP||boxes.existingXMP;
      await sink.write(bytes);
    }
    const ext=plan.map?'mp4':'ts',started=Date.now();
    async function take(url,stage,reload=false){
      if(!active())hlsFail('HLS：下載已取消或影片已變更');
      const reader=reload?(...args)=>read(...args,false,false,true):read;
      const r=await readHLSStage(reader,url,Math.min(64*1024*1024,limit-used),active,stage,false,signal,backoff,pause);
      used+=r.bytes.byteLength;
      if(used>limit)hlsFail('HLS：超過下載容量上限（'+limit/1073741824+' GiB），請改選較低畫質');
      return r.bytes;
    }
    if(plan.map){
      const bytes=await take(plan.map,'初始化片段'),types=boxTypes(bytes);
      if(protectedInit(bytes))hlsFail('HLS：偵測到受保護的初始化片段');
      if(!strictStreamBoxes(bytes)||!types.includes('ftyp')||!types.includes('moov'))hlsFail('HLS：不支援的 MP4 初始化片段');
      await store(bytes,0);
    }
    // Bounded batches; concurrent completion order cannot change file order.
    // On throttling reduce subsequent batches. Stop all workers on a fatal error.
    for(let offset=0;offset<plan.segments.length;){
      const end=Math.min(plan.segments.length,offset+workers);
      const tasks=[];
      for(let i=offset;i<end;i++)tasks.push((async()=>{
        const bytes=await take(plan.segments[i],'影片片段 '+(i+1)+'/'+plan.segments.length);
        let payload=bytes;
        if(ext==='ts'){
          try{payload=tsSegmentPayload(bytes,i+1);}
          catch(error){
            if(!allowMissingTS||!(error instanceof MissingTSSegment))throw error;
            // A PNG-only response can be a stale CDN cache entry. Re-fetch
            // the exact rendition once before considering its siblings.
            let fresh=null;
            try{fresh=await take(plan.segments[i],'重讀影片片段 '+(i+1),true);}
            catch(error){if(!active())throw error;}
            payload=null;
            if(fresh){
              try{payload=tsSegmentPayload(fresh,i+1);}
              catch(error){if(!(error instanceof MissingTSSegment))throw error;}
            }
            if(!payload)missingSegments.push(i+1);
          }
        }
        if(ext==='mp4'){
          const types=boxTypes(bytes);
          if(!strictStreamBoxes(bytes)||!types.includes('moof')||!types.includes('mdat')||protectedInit(bytes))
            hlsFail('HLS：第 '+(i+1)+' 個 fMP4 片段格式異常或受保護');
        }
        if(payload)await store(payload,i+(plan.map?1:0));
        done++;progress(done,plan.segments.length,{bytes:used,seconds:Math.max(.001,(Date.now()-started)/1000),workers,quality});
      })());
      try{await Promise.all(tasks);}catch(e){controller.abort();await Promise.allSettled(tasks);throw e;}
      offset=end;
    }
    if(!active())hlsFail('HLS：下載已取消或影片已變更');
    if(missingSegments.length){
      missingSegments.sort((a,b)=>a-b);
      if(missingSegments.length===plan.segments.length)hlsFail('HLS：所有片段都缺少影片資料');
      const readPlan=async address=>{
        const r=await readHLSStage(read,address,HLS_LIST_LIMIT,active,'備用畫質播放清單',true,signal,backoff,pause);
        return parseHLS(new TextDecoder().decode(r.bytes),r.url);
      };
      if(plan.vod&&alternates.length)progress(done,plan.segments.length,{quality,repairing:true});
      const repaired=await repairTSGaps(plan,parts,missingSegments,alternates,readPlan,
        (address,index)=>take(address,'備用畫質片段 '+index),active);
      if(!active())hlsFail('HLS：下載已取消或影片已變更');
      const remaining=missingSegments.filter(number=>!parts[number-1]),available=parts.filter(Boolean);
      if(repaired.length)joinTSContinuity(available);
      return {parts:available,ext,mime:'video/mp2t',quality,
        ...(remaining.length?{missingSegments:remaining}:{duration:plan.duration}),
        ...(repaired.length?{repairedSegments:repaired}:{})};
    }
    return {parts,ext,mime:ext==='ts'?'video/mp2t':'video/mp4',duration:plan.duration,quality,...(sink?{streamed:true,bytes:used,existingXMP}:{})};
  }
  // 04. Lossless remux (third-party dependency; do not hand-edit minified code)
  // Bundled, lazy-loaded Apache-2.0 mux.js v7.1.0.
  // Source: cdnjs/cdnjs ajax/libs/mux.js/7.1.0/mux.min.js
  // License: see vendor/mux-js-7.1.0-LICENSE.txt in this repository.
  let muxLibrary=null;
  function getMux(){
    if(muxLibrary)return muxLibrary;
    const module={exports:{}},exports=module.exports,require=name=>{
      if(name==='global/window')return typeof window==='undefined'?{}:window;
      throw Error('Unexpected dependency');
    };
/*! @name mux.js @version 7.1.0 @license Apache-2.0 */
!function(t,e){"object"==typeof exports&&"undefined"!=typeof module?module.exports=e(require("global/window")):"function"==typeof define&&define.amd?define(["global/window"],e):(t="undefined"!=typeof globalThis?globalThis:t||self).muxjs=e(t.window)}(this,(function(t){"use strict";function e(t){return t&&"object"==typeof t&&"default"in t?t:{default:t}}var i=e(t),n=function(){this.init=function(){var t={};this.on=function(e,i){t[e]||(t[e]=[]),t[e]=t[e].concat(i)},this.off=function(e,i){var n;return!!t[e]&&(n=t[e].indexOf(i),t[e]=t[e].slice(),t[e].splice(n,1),n>-1)},this.trigger=function(e){var i,n,a,r;if(i=t[e])if(2===arguments.length)for(a=i.length,n=0;n<a;++n)i[n].call(this,arguments[1]);else{for(r=[],n=arguments.length,n=1;n<arguments.length;++n)r.push(arguments[n]);for(a=i.length,n=0;n<a;++n)i[n].apply(this,r)}},this.dispose=function(){t={}}}};n.prototype.pipe=function(t){return this.on("data",(function(e){t.push(e)})),this.on("done",(function(e){t.flush(e)})),this.on("partialdone",(function(e){t.partialFlush(e)})),this.on("endedtimeline",(function(e){t.endTimeline(e)})),this.on("reset",(function(e){t.reset(e)})),t},n.prototype.push=function(t){this.trigger("data",t)},n.prototype.flush=function(t){this.trigger("done",t)},n.prototype.partialFlush=function(t){this.trigger("partialdone",t)},n.prototype.endTimeline=function(t){this.trigger("endedtimeline",t)},n.prototype.reset=function(t){this.trigger("reset",t)};var a,r,s,o,d,h,p,u=n,l=9e4;d=function(t,e){return a(o(t,e))},h=function(t,e){return r(s(t),e)},p=function(t,e,i){return s(i?t:t-e)};var c,f=l,g=(a=function(t){return t*l},r=function(t,e){return t*e},s=function(t){return t/l}),m=(o=function(t,e){return t/e},d),y=h,b=p,v=f,S=[96e3,88200,64e3,48e3,44100,32e3,24e3,22050,16e3,12e3,11025,8e3,7350];(c=function(t){var e,i=0;c.prototype.init.call(this),this.skipWarn_=function(t,e){this.trigger("log",{level:"warn",message:"adts skiping bytes "+t+" to "+e+" in frame "+i+" outside syncword"})},this.push=function(n){var a,r,s,o,d,h=0;if(t||(i=0),"audio"===n.type){var p;for(e&&e.length?(s=e,(e=new Uint8Array(s.byteLength+n.data.byteLength)).set(s),e.set(n.data,s.byteLength)):e=n.data;h+7<e.length;)if(255===e[h]&&240==(246&e[h+1])){if("number"==typeof p&&(this.skipWarn_(p,h),p=null),r=2*(1&~e[h+1]),a=(3&e[h+3])<<11|e[h+4]<<3|(224&e[h+5])>>5,d=(o=1024*(1+(3&e[h+6])))*v/S[(60&e[h+2])>>>2],e.byteLength-h<a)break;this.trigger("data",{pts:n.pts+i*d,dts:n.dts+i*d,sampleCount:o,audioobjecttype:1+(e[h+2]>>>6&3),channelcount:(1&e[h+2])<<2|(192&e[h+3])>>>6,samplerate:S[(60&e[h+2])>>>2],samplingfrequencyindex:(60&e[h+2])>>>2,samplesize:16,data:e.subarray(h+7+r,h+a)}),i++,h+=a}else"number"!=typeof p&&(p=h),h++;"number"==typeof p&&(this.skipWarn_(p,h),p=null),e=e.subarray(h)}},this.flush=function(){i=0,this.trigger("done")},this.reset=function(){e=void 0,this.trigger("reset")},this.endTimeline=function(){e=void 0,this.trigger("endedtimeline")}}).prototype=new u;var T,w,_,k=c,U=function(t){var e=t.byteLength,i=0,n=0;this.length=function(){return 8*e},this.bitsAvailable=function(){return 8*e+n},this.loadWord=function(){var a=t.byteLength-e,r=new Uint8Array(4),s=Math.min(4,e);if(0===s)throw new Error("no bytes available");r.set(t.subarray(a,a+s)),i=new DataView(r.buffer).getUint32(0),n=8*s,e-=s},this.skipBits=function(t){var a;n>t?(i<<=t,n-=t):(t-=n,t-=8*(a=Math.floor(t/8)),e-=a,this.loadWord(),i<<=t,n-=t)},this.readBits=function(t){var a=Math.min(n,t),r=i>>>32-a;return(n-=a)>0?i<<=a:e>0&&this.loadWord(),(a=t-a)>0?r<<a|this.readBits(a):r},this.skipLeadingZeros=function(){var t;for(t=0;t<n;++t)if(0!=(i&2147483648>>>t))return i<<=t,n-=t,t;return this.loadWord(),t+this.skipLeadingZeros()},this.skipUnsignedExpGolomb=function(){this.skipBits(1+this.skipLeadingZeros())},this.skipExpGolomb=function(){this.skipBits(1+this.skipLeadingZeros())},this.readUnsignedExpGolomb=function(){var t=this.skipLeadingZeros();return this.readBits(t+1)-1},this.readExpGolomb=function(){var t=this.readUnsignedExpGolomb();return 1&t?1+t>>>1:-1*(t>>>1)},this.readBoolean=function(){return 1===this.readBits(1)},this.readUnsignedByte=function(){return this.readBits(8)},this.loadWord()};(w=function(){var t,e,i=0;w.prototype.init.call(this),this.push=function(n){var a;e?((a=new Uint8Array(e.byteLength+n.data.byteLength)).set(e),a.set(n.data,e.byteLength),e=a):e=n.data;for(var r=e.byteLength;i<r-3;i++)if(1===e[i+2]){t=i+5;break}for(;t<r;)switch(e[t]){case 0:if(0!==e[t-1]){t+=2;break}if(0!==e[t-2]){t++;break}i+3!==t-2&&this.trigger("data",e.subarray(i+3,t-2));do{t++}while(1!==e[t]&&t<r);i=t-2,t+=3;break;case 1:if(0!==e[t-1]||0!==e[t-2]){t+=3;break}this.trigger("data",e.subarray(i+3,t-2)),i=t-2,t+=3;break;default:t+=3}e=e.subarray(i),t-=i,i=0},this.reset=function(){e=null,i=0,this.trigger("reset")},this.flush=function(){e&&e.byteLength>3&&this.trigger("data",e.subarray(i+3)),e=null,i=0,this.trigger("done")},this.endTimeline=function(){this.flush(),this.trigger("endedtimeline")}}).prototype=new u,_={100:!0,110:!0,122:!0,244:!0,44:!0,83:!0,86:!0,118:!0,128:!0,138:!0,139:!0,134:!0},(T=function(){var t,e,i,n,a,r,s,o=new w;T.prototype.init.call(this),t=this,this.push=function(t){"video"===t.type&&(e=t.trackId,i=t.pts,n=t.dts,o.push(t))},o.on("data",(function(s){var o={trackId:e,pts:i,dts:n,data:s,nalUnitTypeCode:31&s[0]};switch(o.nalUnitTypeCode){case 5:o.nalUnitType="slice_layer_without_partitioning_rbsp_idr";break;case 6:o.nalUnitType="sei_rbsp",o.escapedRBSP=a(s.subarray(1));break;case 7:o.nalUnitType="seq_parameter_set_rbsp",o.escapedRBSP=a(s.subarray(1)),o.config=r(o.escapedRBSP);break;case 8:o.nalUnitType="pic_parameter_set_rbsp";break;case 9:o.nalUnitType="access_unit_delimiter_rbsp"}t.trigger("data",o)})),o.on("done",(function(){t.trigger("done")})),o.on("partialdone",(function(){t.trigger("partialdone")})),o.on("reset",(function(){t.trigger("reset")})),o.on("endedtimeline",(function(){t.trigger("endedtimeline")})),this.flush=function(){o.flush()},this.partialFlush=function(){o.partialFlush()},this.reset=function(){o.reset()},this.endTimeline=function(){o.endTimeline()},s=function(t,e){var i,n=8,a=8;for(i=0;i<t;i++)0!==a&&(a=(n+e.readExpGolomb()+256)%256),n=0===a?n:a},a=function(t){for(var e,i,n=t.byteLength,a=[],r=1;r<n-2;)0===t[r]&&0===t[r+1]&&3===t[r+2]?(a.push(r+2),r+=2):r++;if(0===a.length)return t;e=n-a.length,i=new Uint8Array(e);var s=0;for(r=0;r<e;s++,r++)s===a[0]&&(s++,a.shift()),i[r]=t[s];return i},r=function(t){var e,i,n,a,r,o,d,h,p,u,l,c,f=0,g=0,m=0,y=0,b=[1,1];if(i=(e=new U(t)).readUnsignedByte(),a=e.readUnsignedByte(),n=e.readUnsignedByte(),e.skipUnsignedExpGolomb(),_[i]&&(3===(r=e.readUnsignedExpGolomb())&&e.skipBits(1),e.skipUnsignedExpGolomb(),e.skipUnsignedExpGolomb(),e.skipBits(1),e.readBoolean()))for(l=3!==r?8:12,c=0;c<l;c++)e.readBoolean()&&s(c<6?16:64,e);if(e.skipUnsignedExpGolomb(),0===(o=e.readUnsignedExpGolomb()))e.readUnsignedExpGolomb();else if(1===o)for(e.skipBits(1),e.skipExpGolomb(),e.skipExpGolomb(),d=e.readUnsignedExpGolomb(),c=0;c<d;c++)e.skipExpGolomb();if(e.skipUnsignedExpGolomb(),e.skipBits(1),h=e.readUnsignedExpGolomb(),p=e.readUnsignedExpGolomb(),0===(u=e.readBits(1))&&e.skipBits(1),e.skipBits(1),e.readBoolean()&&(f=e.readUnsignedExpGolomb(),g=e.readUnsignedExpGolomb(),m=e.readUnsignedExpGolomb(),y=e.readUnsignedExpGolomb()),e.readBoolean()&&e.readBoolean()){switch(e.readUnsignedByte()){case 1:b=[1,1];break;case 2:b=[12,11];break;case 3:b=[10,11];break;case 4:b=[16,11];break;case 5:b=[40,33];break;case 6:b=[24,11];break;case 7:b=[20,11];break;case 8:b=[32,11];break;case 9:b=[80,33];break;case 10:b=[18,11];break;case 11:b=[15,11];break;case 12:b=[64,33];break;case 13:b=[160,99];break;case 14:b=[4,3];break;case 15:b=[3,2];break;case 16:b=[2,1];break;case 255:b=[e.readUnsignedByte()<<8|e.readUnsignedByte(),e.readUnsignedByte()<<8|e.readUnsignedByte()]}b&&(b[0],b[1])}return{profileIdc:i,levelIdc:n,profileCompatibility:a,width:16*(h+1)-2*f-2*g,height:(2-u)*(p+1)*16-2*m-2*y,sarRatio:b}}}).prototype=new u;var A,D,C,P,x,I,L,O,E,M,R,B,N,F,z,V,G,W,j,q,H,Y,X,K,$,Z,J,Q,tt,et,it,nt,at,rt,st,ot,dt,ht,pt,ut,lt={H264Stream:T,NalByteStream:w},ct={Adts:k,h264:lt},ft=Math.pow(2,32),gt={getUint64:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength);return i.getBigUint64?(e=i.getBigUint64(0))<Number.MAX_SAFE_INTEGER?Number(e):e:i.getUint32(0)*ft+i.getUint32(4)},MAX_UINT32:ft},mt=gt.MAX_UINT32;!function(){var t;if(Y={avc1:[],avcC:[],btrt:[],dinf:[],dref:[],esds:[],ftyp:[],hdlr:[],mdat:[],mdhd:[],mdia:[],mfhd:[],minf:[],moof:[],moov:[],mp4a:[],mvex:[],mvhd:[],pasp:[],sdtp:[],smhd:[],stbl:[],stco:[],stsc:[],stsd:[],stsz:[],stts:[],styp:[],tfdt:[],tfhd:[],traf:[],trak:[],trun:[],trex:[],tkhd:[],vmhd:[]},"undefined"!=typeof Uint8Array){for(t in Y)Y.hasOwnProperty(t)&&(Y[t]=[t.charCodeAt(0),t.charCodeAt(1),t.charCodeAt(2),t.charCodeAt(3)]);X=new Uint8Array(["i".charCodeAt(0),"s".charCodeAt(0),"o".charCodeAt(0),"m".charCodeAt(0)]),$=new Uint8Array(["a".charCodeAt(0),"v".charCodeAt(0),"c".charCodeAt(0),"1".charCodeAt(0)]),K=new Uint8Array([0,0,0,1]),Z=new Uint8Array([0,0,0,0,0,0,0,0,118,105,100,101,0,0,0,0,0,0,0,0,0,0,0,0,86,105,100,101,111,72,97,110,100,108,101,114,0]),J=new Uint8Array([0,0,0,0,0,0,0,0,115,111,117,110,0,0,0,0,0,0,0,0,0,0,0,0,83,111,117,110,100,72,97,110,100,108,101,114,0]),Q={video:Z,audio:J},it=new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,12,117,114,108,32,0,0,0,1]),et=new Uint8Array([0,0,0,0,0,0,0,0]),nt=new Uint8Array([0,0,0,0,0,0,0,0]),at=nt,rt=new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0]),st=nt,tt=new Uint8Array([0,0,0,1,0,0,0,0,0,0,0,0])}}(),A=function(t){var e,i,n=[],a=0;for(e=1;e<arguments.length;e++)n.push(arguments[e]);for(e=n.length;e--;)a+=n[e].byteLength;for(i=new Uint8Array(a+8),new DataView(i.buffer,i.byteOffset,i.byteLength).setUint32(0,i.byteLength),i.set(t,4),e=0,a=8;e<n.length;e++)i.set(n[e],a),a+=n[e].byteLength;return i},D=function(){return A(Y.dinf,A(Y.dref,it))},C=function(t){return A(Y.esds,new Uint8Array([0,0,0,0,3,25,0,0,0,4,17,64,21,0,6,0,0,0,218,192,0,0,218,192,5,2,t.audioobjecttype<<3|t.samplingfrequencyindex>>>1,t.samplingfrequencyindex<<7|t.channelcount<<3,6,1,2]))},z=function(t){return A(Y.hdlr,Q[t])},F=function(t){var e=new Uint8Array([0,0,0,0,0,0,0,2,0,0,0,3,0,1,95,144,t.duration>>>24&255,t.duration>>>16&255,t.duration>>>8&255,255&t.duration,85,196,0,0]);return t.samplerate&&(e[12]=t.samplerate>>>24&255,e[13]=t.samplerate>>>16&255,e[14]=t.samplerate>>>8&255,e[15]=255&t.samplerate),A(Y.mdhd,e)},N=function(t){return A(Y.mdia,F(t),z(t.type),I(t))},x=function(t){return A(Y.mfhd,new Uint8Array([0,0,0,0,(4278190080&t)>>24,(16711680&t)>>16,(65280&t)>>8,255&t]))},I=function(t){return A(Y.minf,"video"===t.type?A(Y.vmhd,tt):A(Y.smhd,et),D(),G(t))},L=function(t,e){for(var i=[],n=e.length;n--;)i[n]=j(e[n]);return A.apply(null,[Y.moof,x(t)].concat(i))},O=function(t){for(var e=t.length,i=[];e--;)i[e]=R(t[e]);return A.apply(null,[Y.moov,M(4294967295)].concat(i).concat(E(t)))},E=function(t){for(var e=t.length,i=[];e--;)i[e]=q(t[e]);return A.apply(null,[Y.mvex].concat(i))},M=function(t){var e=new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,2,0,1,95,144,(4278190080&t)>>24,(16711680&t)>>16,(65280&t)>>8,255&t,0,1,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,64,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,255,255,255,255]);return A(Y.mvhd,e)},V=function(t){var e,i,n=t.samples||[],a=new Uint8Array(4+n.length);for(i=0;i<n.length;i++)e=n[i].flags,a[i+4]=e.dependsOn<<4|e.isDependedOn<<2|e.hasRedundancy;return A(Y.sdtp,a)},G=function(t){return A(Y.stbl,W(t),A(Y.stts,st),A(Y.stsc,at),A(Y.stsz,rt),A(Y.stco,nt))},W=function(t){return A(Y.stsd,new Uint8Array([0,0,0,0,0,0,0,1]),"video"===t.type?ot(t):dt(t))},ot=function(t){var e,i,n=t.sps||[],a=t.pps||[],r=[],s=[];for(e=0;e<n.length;e++)r.push((65280&n[e].byteLength)>>>8),r.push(255&n[e].byteLength),r=r.concat(Array.prototype.slice.call(n[e]));for(e=0;e<a.length;e++)s.push((65280&a[e].byteLength)>>>8),s.push(255&a[e].byteLength),s=s.concat(Array.prototype.slice.call(a[e]));if(i=[Y.avc1,new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,(65280&t.width)>>8,255&t.width,(65280&t.height)>>8,255&t.height,0,72,0,0,0,72,0,0,0,0,0,0,0,1,19,118,105,100,101,111,106,115,45,99,111,110,116,114,105,98,45,104,108,115,0,0,0,0,0,0,0,0,0,0,0,0,0,24,17,17]),A(Y.avcC,new Uint8Array([1,t.profileIdc,t.profileCompatibility,t.levelIdc,255].concat([n.length],r,[a.length],s))),A(Y.btrt,new Uint8Array([0,28,156,128,0,45,198,192,0,45,198,192]))],t.sarRatio){var o=t.sarRatio[0],d=t.sarRatio[1];i.push(A(Y.pasp,new Uint8Array([(4278190080&o)>>24,(16711680&o)>>16,(65280&o)>>8,255&o,(4278190080&d)>>24,(16711680&d)>>16,(65280&d)>>8,255&d])))}return A.apply(null,i)},dt=function(t){return A(Y.mp4a,new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,(65280&t.channelcount)>>8,255&t.channelcount,(65280&t.samplesize)>>8,255&t.samplesize,0,0,0,0,(65280&t.samplerate)>>8,255&t.samplerate,0,0]),C(t))},B=function(t){var e=new Uint8Array([0,0,0,7,0,0,0,0,0,0,0,0,(4278190080&t.id)>>24,(16711680&t.id)>>16,(65280&t.id)>>8,255&t.id,0,0,0,0,(4278190080&t.duration)>>24,(16711680&t.duration)>>16,(65280&t.duration)>>8,255&t.duration,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,64,0,0,0,(65280&t.width)>>8,255&t.width,0,0,(65280&t.height)>>8,255&t.height,0,0]);return A(Y.tkhd,e)},j=function(t){var e,i,n,a,r,s;return e=A(Y.tfhd,new Uint8Array([0,0,0,58,(4278190080&t.id)>>24,(16711680&t.id)>>16,(65280&t.id)>>8,255&t.id,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0])),r=Math.floor(t.baseMediaDecodeTime/mt),s=Math.floor(t.baseMediaDecodeTime%mt),i=A(Y.tfdt,new Uint8Array([1,0,0,0,r>>>24&255,r>>>16&255,r>>>8&255,255&r,s>>>24&255,s>>>16&255,s>>>8&255,255&s])),92,"audio"===t.type?(n=H(t,92),A(Y.traf,e,i,n)):(a=V(t),n=H(t,a.length+92),A(Y.traf,e,i,n,a))},R=function(t){return t.duration=t.duration||4294967295,A(Y.trak,B(t),N(t))},q=function(t){var e=new Uint8Array([0,0,0,0,(4278190080&t.id)>>24,(16711680&t.id)>>16,(65280&t.id)>>8,255&t.id,0,0,0,1,0,0,0,0,0,0,0,0,0,1,0,1]);return"video"!==t.type&&(e[e.length-1]=0),A(Y.trex,e)},ut=function(t,e){var i=0,n=0,a=0,r=0;return t.length&&(void 0!==t[0].duration&&(i=1),void 0!==t[0].size&&(n=2),void 0!==t[0].flags&&(a=4),void 0!==t[0].compositionTimeOffset&&(r=8)),[0,0,i|n|a|r,1,(4278190080&t.length)>>>24,(16711680&t.length)>>>16,(65280&t.length)>>>8,255&t.length,(4278190080&e)>>>24,(16711680&e)>>>16,(65280&e)>>>8,255&e]},pt=function(t,e){var i,n,a,r,s,o;for(e+=20+16*(r=t.samples||[]).length,a=ut(r,e),(n=new Uint8Array(a.length+16*r.length)).set(a),i=a.length,o=0;o<r.length;o++)s=r[o],n[i++]=(4278190080&s.duration)>>>24,n[i++]=(16711680&s.duration)>>>16,n[i++]=(65280&s.duration)>>>8,n[i++]=255&s.duration,n[i++]=(4278190080&s.size)>>>24,n[i++]=(16711680&s.size)>>>16,n[i++]=(65280&s.size)>>>8,n[i++]=255&s.size,n[i++]=s.flags.isLeading<<2|s.flags.dependsOn,n[i++]=s.flags.isDependedOn<<6|s.flags.hasRedundancy<<4|s.flags.paddingValue<<1|s.flags.isNonSyncSample,n[i++]=61440&s.flags.degradationPriority,n[i++]=15&s.flags.degradationPriority,n[i++]=(4278190080&s.compositionTimeOffset)>>>24,n[i++]=(16711680&s.compositionTimeOffset)>>>16,n[i++]=(65280&s.compositionTimeOffset)>>>8,n[i++]=255&s.compositionTimeOffset;return A(Y.trun,n)},ht=function(t,e){var i,n,a,r,s,o;for(e+=20+8*(r=t.samples||[]).length,a=ut(r,e),(i=new Uint8Array(a.length+8*r.length)).set(a),n=a.length,o=0;o<r.length;o++)s=r[o],i[n++]=(4278190080&s.duration)>>>24,i[n++]=(16711680&s.duration)>>>16,i[n++]=(65280&s.duration)>>>8,i[n++]=255&s.duration,i[n++]=(4278190080&s.size)>>>24,i[n++]=(16711680&s.size)>>>16,i[n++]=(65280&s.size)>>>8,i[n++]=255&s.size;return A(Y.trun,i)},H=function(t,e){return"audio"===t.type?ht(t,e):pt(t,e)};var yt,bt,vt,St,Tt,wt,_t,kt={ftyp:P=function(){return A(Y.ftyp,X,K,X,$)},mdat:function(t){return A(Y.mdat,t)},moof:L,moov:O,initSegment:function(t){var e,i=P(),n=O(t);return(e=new Uint8Array(i.byteLength+n.byteLength)).set(i),e.set(n,i.byteLength),e}},Ut=function(t){return t>>>0},At=function(t){var e="";return e+=String.fromCharCode(t[0]),e+=String.fromCharCode(t[1]),e+=String.fromCharCode(t[2]),e+=String.fromCharCode(t[3])},Dt=Ut,Ct=function t(e,i){var n,a,r,s,o,d=[];if(!i.length)return null;for(n=0;n<e.byteLength;)a=Dt(e[n]<<24|e[n+1]<<16|e[n+2]<<8|e[n+3]),r=At(e.subarray(n+4,n+8)),s=a>1?n+a:e.byteLength,r===i[0]&&(1===i.length?d.push(e.subarray(n+8,s)):(o=t(e.subarray(n+8,s),i.slice(1))).length&&(d=d.concat(o))),n=s;return d},Pt=function(t){for(var e=0,i=String.fromCharCode(t[e]),n="";"\0"!==i;)n+=i,e++,i=String.fromCharCode(t[e]);return n+=i},xt=gt.getUint64,It=function(t,e){var i="\0"!==e.scheme_id_uri,n=0===t&&Lt(e.presentation_time_delta)&&i,a=1===t&&Lt(e.presentation_time)&&i;return!(t>1)&&n||a},Lt=function(t){return void 0!==t||null!==t},Ot=function(t){var e,i,n,a,r,s,o,d=4,h=t[0];if(0===h)d+=(e=Pt(t.subarray(d))).length,d+=(i=Pt(t.subarray(d))).length,n=(p=new DataView(t.buffer)).getUint32(d),d+=4,r=p.getUint32(d),d+=4,s=p.getUint32(d),d+=4,o=p.getUint32(d),d+=4;else if(1===h){var p;n=(p=new DataView(t.buffer)).getUint32(d),d+=4,a=xt(t.subarray(d)),d+=8,s=p.getUint32(d),d+=4,o=p.getUint32(d),d+=4,d+=(e=Pt(t.subarray(d))).length,d+=(i=Pt(t.subarray(d))).length}var u={scheme_id_uri:e,value:i,timescale:n||1,presentation_time:a,presentation_time_delta:r,event_duration:s,id:o,message_data:new Uint8Array(t.subarray(d,t.byteLength))};return It(h,u)?u:void 0},Et=function(t,e,i,n){return t||0===t?t/e:n+i/e},Mt=function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:t[0],flags:new Uint8Array(t.subarray(1,4)),trackId:i.getUint32(4)},a=1&n.flags[2],r=2&n.flags[2],s=8&n.flags[2],o=16&n.flags[2],d=32&n.flags[2],h=65536&n.flags[0],p=131072&n.flags[0];return e=8,a&&(e+=4,n.baseDataOffset=i.getUint32(12),e+=4),r&&(n.sampleDescriptionIndex=i.getUint32(e),e+=4),s&&(n.defaultSampleDuration=i.getUint32(e),e+=4),o&&(n.defaultSampleSize=i.getUint32(e),e+=4),d&&(n.defaultSampleFlags=i.getUint32(e)),h&&(n.durationIsEmpty=!0),!a&&p&&(n.baseDataOffsetIsMoof=!0),n},Rt=function(t){return{isLeading:(12&t[0])>>>2,dependsOn:3&t[0],isDependedOn:(192&t[1])>>>6,hasRedundancy:(48&t[1])>>>4,paddingValue:(14&t[1])>>>1,isNonSyncSample:1&t[1],degradationPriority:t[2]<<8|t[3]}},Bt=function(t){var e,i={version:t[0],flags:new Uint8Array(t.subarray(1,4)),samples:[]},n=new DataView(t.buffer,t.byteOffset,t.byteLength),a=1&i.flags[2],r=4&i.flags[2],s=1&i.flags[1],o=2&i.flags[1],d=4&i.flags[1],h=8&i.flags[1],p=n.getUint32(4),u=8;for(a&&(i.dataOffset=n.getInt32(u),u+=4),r&&p&&(e={flags:Rt(t.subarray(u,u+4))},u+=4,s&&(e.duration=n.getUint32(u),u+=4),o&&(e.size=n.getUint32(u),u+=4),h&&(1===i.version?e.compositionTimeOffset=n.getInt32(u):e.compositionTimeOffset=n.getUint32(u),u+=4),i.samples.push(e),p--);p--;)e={},s&&(e.duration=n.getUint32(u),u+=4),o&&(e.size=n.getUint32(u),u+=4),d&&(e.flags=Rt(t.subarray(u,u+4)),u+=4),h&&(1===i.version?e.compositionTimeOffset=n.getInt32(u):e.compositionTimeOffset=n.getUint32(u),u+=4),i.samples.push(e);return i},Nt=Ut,Ft=gt.getUint64,zt=function(t){var e={version:t[0],flags:new Uint8Array(t.subarray(1,4))};return 1===e.version?e.baseMediaDecodeTime=Ft(t.subarray(4)):e.baseMediaDecodeTime=Nt(t[4]<<24|t[5]<<16|t[6]<<8|t[7]),e},Vt=function(t,e,i){if(!t)return-1;for(var n=i;n<t.length;n++)if(t[n]===e)return n;return-1},Gt=3,Wt=function(t,e,i){var n,a="";for(n=e;n<i;n++)a+="%"+("00"+t[n].toString(16)).slice(-2);return a},jt=function(t,e,i){return decodeURIComponent(Wt(t,e,i))},qt=function(t,e,i){return unescape(Wt(t,e,i))},Ht=function(t){return t[0]<<21|t[1]<<14|t[2]<<7|t[3]},Yt={APIC:function(t){var e,i,n=1;t.data[0]===Gt&&((e=Vt(t.data,0,n))<0||(t.mimeType=qt(t.data,n,e),n=e+1,t.pictureType=t.data[n],n++,(i=Vt(t.data,0,n))<0||(t.description=jt(t.data,n,i),n=i+1,"--\x3e"===t.mimeType?t.url=qt(t.data,n,t.data.length):t.pictureData=t.data.subarray(n,t.data.length))))},"T*":function(t){t.data[0]===Gt&&(t.value=jt(t.data,1,t.data.length).replace(/\0*$/,""),t.values=t.value.split("\0"))},TXXX:function(t){var e;t.data[0]===Gt&&-1!==(e=Vt(t.data,0,1))&&(t.description=jt(t.data,1,e),t.value=jt(t.data,e+1,t.data.length).replace(/\0*$/,""),t.data=t.value)},"W*":function(t){t.url=qt(t.data,0,t.data.length).replace(/\0.*$/,"")},WXXX:function(t){var e;t.data[0]===Gt&&-1!==(e=Vt(t.data,0,1))&&(t.description=jt(t.data,1,e),t.url=qt(t.data,e+1,t.data.length).replace(/\0.*$/,""))},PRIV:function(t){var e;for(e=0;e<t.data.length;e++)if(0===t.data[e]){t.owner=qt(t.data,0,e);break}t.privateData=t.data.subarray(e+1),t.data=t.privateData}},Xt={parseId3Frames:function(t){var e,i=10,n=0,a=[];if(!(t.length<10||t[0]!=="I".charCodeAt(0)||t[1]!=="D".charCodeAt(0)||t[2]!=="3".charCodeAt(0))){n=Ht(t.subarray(6,10)),n+=10,64&t[5]&&(i+=4,i+=Ht(t.subarray(10,14)),n-=Ht(t.subarray(16,20)));do{if((e=Ht(t.subarray(i+4,i+8)))<1)break;var r={id:String.fromCharCode(t[i],t[i+1],t[i+2],t[i+3]),data:t.subarray(i+10,i+e+10)};r.key=r.id,Yt[r.id]?Yt[r.id](r):"T"===r.id[0]?Yt["T*"](r):"W"===r.id[0]&&Yt["W*"](r),a.push(r),i+=10,i+=e}while(i<n);return a}},parseSyncSafeInteger:Ht,frameParsers:Yt},Kt=Ut,$t=function(t){return("00"+t.toString(16)).slice(-2)},Zt=gt.getUint64,Jt=Xt.parseId3Frames;yt=function(t){return Ct(t,["moov","trak"]).reduce((function(t,e){var i,n,a,r,s;return(i=Ct(e,["tkhd"])[0])?(n=i[0],r=Kt(i[a=0===n?12:20]<<24|i[a+1]<<16|i[a+2]<<8|i[a+3]),(s=Ct(e,["mdia","mdhd"])[0])?(a=0===(n=s[0])?12:20,t[r]=Kt(s[a]<<24|s[a+1]<<16|s[a+2]<<8|s[a+3]),t):null):null}),{})},bt=function(t,e){var n=Ct(e,["moof","traf"]).reduce((function(e,n){var a,r,s=Ct(n,["tfhd"])[0],o=Kt(s[4]<<24|s[5]<<16|s[6]<<8|s[7]),d=t[o]||9e4,h=Ct(n,["tfdt"])[0],p=new DataView(h.buffer,h.byteOffset,h.byteLength);return"bigint"==typeof(a=1===h[0]?Zt(h.subarray(4,12)):p.getUint32(4))?r=a/i.default.BigInt(d):"number"!=typeof a||isNaN(a)||(r=a/d),r<Number.MAX_SAFE_INTEGER&&(r=Number(r)),r<e&&(e=r),e}),1/0);return"bigint"==typeof n||isFinite(n)?n:0},vt=function(t,e){var n,a=Ct(e,["moof","traf"]),r=0,s=0;if(a&&a.length){var o=Ct(a[0],["tfhd"])[0],d=Ct(a[0],["trun"])[0],h=Ct(a[0],["tfdt"])[0];if(o)n=Mt(o).trackId;if(h)r=zt(h).baseMediaDecodeTime;if(d){var p=Bt(d);p.samples&&p.samples.length&&(s=p.samples[0].compositionTimeOffset||0)}}var u=t[n]||9e4;"bigint"==typeof r&&(s=i.default.BigInt(s),u=i.default.BigInt(u));var l=(r+s)/u;return"bigint"==typeof l&&l<Number.MAX_SAFE_INTEGER&&(l=Number(l)),l},St=function(t){var e=Ct(t,["moov","trak"]),i=[];return e.forEach((function(t){var e=Ct(t,["mdia","hdlr"]),n=Ct(t,["tkhd"]);e.forEach((function(t,e){var a,r,s=At(t.subarray(8,12)),o=n[e];"vide"===s&&(r=0===(a=new DataView(o.buffer,o.byteOffset,o.byteLength)).getUint8(0)?a.getUint32(12):a.getUint32(20),i.push(r))}))})),i},Tt=function(t){var e=Ct(t,["moov","trak"]),i=[];return e.forEach((function(t){var e,n,a={},r=Ct(t,["tkhd"])[0];r&&(n=(e=new DataView(r.buffer,r.byteOffset,r.byteLength)).getUint8(0),a.id=0===n?e.getUint32(12):e.getUint32(20));var s=Ct(t,["mdia","hdlr"])[0];if(s){var o=At(s.subarray(8,12));a.type="vide"===o?"video":"soun"===o?"audio":o}var d=Ct(t,["mdia","minf","stbl","stsd"])[0];if(d){var h=d.subarray(8);a.codec=At(h.subarray(4,8));var p,u=Ct(h,[a.codec])[0];u&&(/^[asm]vc[1-9]$/i.test(a.codec)?(p=u.subarray(78),"avcC"===At(p.subarray(4,8))&&p.length>11?(a.codec+=".",a.codec+=$t(p[9]),a.codec+=$t(p[10]),a.codec+=$t(p[11])):a.codec="avc1.4d400d"):/^mp4[a,v]$/i.test(a.codec)?(p=u.subarray(28),"esds"===At(p.subarray(4,8))&&p.length>20&&0!==p[19]?(a.codec+="."+$t(p[19]),a.codec+="."+$t(p[20]>>>2&63).replace(/^0/,"")):a.codec="mp4a.40.2"):a.codec=a.codec.toLowerCase())}var l=Ct(t,["mdia","mdhd"])[0];l&&(a.timescale=wt(l)),i.push(a)})),i},_t=function(t,e){return void 0===e&&(e=0),Ct(t,["emsg"]).map((function(t){var i=Ot(new Uint8Array(t)),n=Jt(i.message_data);return{cueTime:Et(i.presentation_time,i.timescale,i.presentation_time_delta,e),duration:Et(i.event_duration,i.timescale),frames:n}}))};var Qt,te={findBox:Ct,parseType:At,timescale:yt,startTime:bt,compositionStartTime:vt,videoTrackIds:St,tracks:Tt,getTimescaleFromMediaHeader:wt=function(t){var e=0===t[0]?12:20;return Kt(t[e]<<24|t[e+1]<<16|t[e+2]<<8|t[e+3])},getEmsgID3:_t},ee=function(t,e){var i={size:0,flags:{isLeading:0,dependsOn:1,isDependedOn:0,hasRedundancy:0,degradationPriority:0,isNonSyncSample:1}};return i.dataOffset=e,i.compositionTimeOffset=t.pts-t.dts,i.duration=t.duration,i.size=4*t.length,i.size+=t.byteLength,t.keyFrame&&(i.flags.dependsOn=2,i.flags.isNonSyncSample=0),i},ie=function(t){var e,i,n=[],a=[];for(a.byteLength=0,a.nalCount=0,a.duration=0,n.byteLength=0,e=0;e<t.length;e++)"access_unit_delimiter_rbsp"===(i=t[e]).nalUnitType?(n.length&&(n.duration=i.dts-n.dts,a.byteLength+=n.byteLength,a.nalCount+=n.length,a.duration+=n.duration,a.push(n)),(n=[i]).byteLength=i.data.byteLength,n.pts=i.pts,n.dts=i.dts):("slice_layer_without_partitioning_rbsp_idr"===i.nalUnitType&&(n.keyFrame=!0),n.duration=i.dts-n.dts,n.byteLength+=i.data.byteLength,n.push(i));return a.length&&(!n.duration||n.duration<=0)&&(n.duration=a[a.length-1].duration),a.byteLength+=n.byteLength,a.nalCount+=n.length,a.duration+=n.duration,a.push(n),a},ne=function(t){var e,i,n=[],a=[];for(n.byteLength=0,n.nalCount=0,n.duration=0,n.pts=t[0].pts,n.dts=t[0].dts,a.byteLength=0,a.nalCount=0,a.duration=0,a.pts=t[0].pts,a.dts=t[0].dts,e=0;e<t.length;e++)(i=t[e]).keyFrame?(n.length&&(a.push(n),a.byteLength+=n.byteLength,a.nalCount+=n.nalCount,a.duration+=n.duration),(n=[i]).nalCount=i.length,n.byteLength=i.byteLength,n.pts=i.pts,n.dts=i.dts,n.duration=i.duration):(n.duration+=i.duration,n.nalCount+=i.length,n.byteLength+=i.byteLength,n.push(i));return a.length&&n.duration<=0&&(n.duration=a[a.length-1].duration),a.byteLength+=n.byteLength,a.nalCount+=n.nalCount,a.duration+=n.duration,a.push(n),a},ae=function(t){var e;return!t[0][0].keyFrame&&t.length>1&&(e=t.shift(),t.byteLength-=e.byteLength,t.nalCount-=e.nalCount,t[0][0].dts=e.dts,t[0][0].pts=e.pts,t[0][0].duration+=e.duration),t},re=function(t,e){var i,n,a,r,s,o=e||0,d=[];for(i=0;i<t.length;i++)for(r=t[i],n=0;n<r.length;n++)s=r[n],o+=(a=ee(s,o)).size,d.push(a);return d},se=function(t){var e,i,n,a,r,s,o=0,d=t.byteLength,h=t.nalCount,p=new Uint8Array(d+4*h),u=new DataView(p.buffer);for(e=0;e<t.length;e++)for(a=t[e],i=0;i<a.length;i++)for(r=a[i],n=0;n<r.length;n++)s=r[n],u.setUint32(o,s.data.byteLength),o+=4,p.set(s.data,o),o+=s.data.byteLength;return p},oe=function(t,e){var i,n=[];return i=ee(t,e||0),n.push(i),n},de=function(t){var e,i,n=0,a=t.byteLength,r=t.length,s=new Uint8Array(a+4*r),o=new DataView(s.buffer);for(e=0;e<t.length;e++)i=t[e],o.setUint32(n,i.data.byteLength),n+=4,s.set(i.data,n),n+=i.data.byteLength;return s},he=[33,16,5,32,164,27],pe=[33,65,108,84,1,2,4,8,168,2,4,8,17,191,252],ue=function(t){for(var e=[];t--;)e.push(0);return e},le=function(){if(!Qt){var t={96e3:[he,[227,64],ue(154),[56]],88200:[he,[231],ue(170),[56]],64e3:[he,[248,192],ue(240),[56]],48e3:[he,[255,192],ue(268),[55,148,128],ue(54),[112]],44100:[he,[255,192],ue(268),[55,163,128],ue(84),[112]],32e3:[he,[255,192],ue(268),[55,234],ue(226),[112]],24e3:[he,[255,192],ue(268),[55,255,128],ue(268),[111,112],ue(126),[224]],16e3:[he,[255,192],ue(268),[55,255,128],ue(268),[111,255],ue(269),[223,108],ue(195),[1,192]],12e3:[pe,ue(268),[3,127,248],ue(268),[6,255,240],ue(268),[13,255,224],ue(268),[27,253,128],ue(259),[56]],11025:[pe,ue(268),[3,127,248],ue(268),[6,255,240],ue(268),[13,255,224],ue(268),[27,255,192],ue(268),[55,175,128],ue(108),[112]],8e3:[pe,ue(268),[3,121,16],ue(47),[7]]};e=t,Qt=Object.keys(e).reduce((function(t,i){return t[i]=new Uint8Array(e[i].reduce((function(t,e){return t.concat(e)}),[])),t}),{})}var e;return Qt},ce=function(t,e,i,n){var a,r,s,o,d,h=0,p=0,u=0;if(e.length&&(a=m(t.baseMediaDecodeTime,t.samplerate),r=Math.ceil(f/(t.samplerate/1024)),i&&n&&(h=a-Math.max(i,n),u=(p=Math.floor(h/r))*r),!(p<1||u>f/2))){for((s=le()[t.samplerate])||(s=e[0].data),o=0;o<p;o++)d=e[0],e.splice(0,0,{data:s,dts:d.dts-r,pts:d.pts-r});return t.baseMediaDecodeTime-=Math.floor(y(u,t.samplerate)),u}},fe=function(t,e,i){return e.minSegmentDts>=i?t:(e.minSegmentDts=1/0,t.filter((function(t){return t.dts>=i&&(e.minSegmentDts=Math.min(e.minSegmentDts,t.dts),e.minSegmentPts=e.minSegmentDts,!0)})))},ge=function(t){var e,i,n=[];for(e=0;e<t.length;e++)i=t[e],n.push({size:i.data.byteLength,duration:1024});return n},me=function(t){var e,i,n=0,a=new Uint8Array(function(t){var e,i=0;for(e=0;e<t.length;e++)i+=t[e].data.byteLength;return i}(t));for(e=0;e<t.length;e++)i=t[e],a.set(i.data,n),n+=i.data.byteLength;return a},ye=f,be=function(t){delete t.minSegmentDts,delete t.maxSegmentDts,delete t.minSegmentPts,delete t.maxSegmentPts},ve=function(t,e){var i,n=t.minSegmentDts;return e||(n-=t.timelineStartInfo.dts),i=t.timelineStartInfo.baseMediaDecodeTime,i+=n,i=Math.max(0,i),"audio"===t.type&&(i*=t.samplerate/ye,i=Math.floor(i)),i},Se=function(t,e){"number"==typeof e.pts&&(void 0===t.timelineStartInfo.pts&&(t.timelineStartInfo.pts=e.pts),void 0===t.minSegmentPts?t.minSegmentPts=e.pts:t.minSegmentPts=Math.min(t.minSegmentPts,e.pts),void 0===t.maxSegmentPts?t.maxSegmentPts=e.pts:t.maxSegmentPts=Math.max(t.maxSegmentPts,e.pts)),"number"==typeof e.dts&&(void 0===t.timelineStartInfo.dts&&(t.timelineStartInfo.dts=e.dts),void 0===t.minSegmentDts?t.minSegmentDts=e.dts:t.minSegmentDts=Math.min(t.minSegmentDts,e.dts),void 0===t.maxSegmentDts?t.maxSegmentDts=e.dts:t.maxSegmentDts=Math.max(t.maxSegmentDts,e.dts))},Te=function(t){for(var e=0,i={payloadType:-1,payloadSize:0},n=0,a=0;e<t.byteLength&&128!==t[e];){for(;255===t[e];)n+=255,e++;for(n+=t[e++];255===t[e];)a+=255,e++;if(a+=t[e++],!i.payload&&4===n){if("GA94"===String.fromCharCode(t[e+3],t[e+4],t[e+5],t[e+6])){i.payloadType=n,i.payloadSize=a,i.payload=t.subarray(e,e+a);break}i.payload=void 0}e+=a,n=0,a=0}return i},we=function(t){return 181!==t.payload[0]||49!=(t.payload[1]<<8|t.payload[2])||"GA94"!==String.fromCharCode(t.payload[3],t.payload[4],t.payload[5],t.payload[6])||3!==t.payload[7]?null:t.payload.subarray(8,t.payload.length-1)},_e=function(t,e){var i,n,a,r,s=[];if(!(64&e[0]))return s;for(n=31&e[0],i=0;i<n;i++)r={type:3&e[(a=3*i)+2],pts:t},4&e[a+2]&&(r.ccData=e[a+3]<<8|e[a+4],s.push(r));return s},ke=function(t){for(var e,i,n=t.byteLength,a=[],r=1;r<n-2;)0===t[r]&&0===t[r+1]&&3===t[r+2]?(a.push(r+2),r+=2):r++;if(0===a.length)return t;e=n-a.length,i=new Uint8Array(e);var s=0;for(r=0;r<e;s++,r++)s===a[0]&&(s++,a.shift()),i[r]=t[s];return i},Ue=4,Ae=function t(e){e=e||{},t.prototype.init.call(this),this.parse708captions_="boolean"!=typeof e.parse708captions||e.parse708captions,this.captionPackets_=[],this.ccStreams_=[new Re(0,0),new Re(0,1),new Re(1,0),new Re(1,1)],this.parse708captions_&&(this.cc708Stream_=new Ie({captionServices:e.captionServices})),this.reset(),this.ccStreams_.forEach((function(t){t.on("data",this.trigger.bind(this,"data")),t.on("partialdone",this.trigger.bind(this,"partialdone")),t.on("done",this.trigger.bind(this,"done"))}),this),this.parse708captions_&&(this.cc708Stream_.on("data",this.trigger.bind(this,"data")),this.cc708Stream_.on("partialdone",this.trigger.bind(this,"partialdone")),this.cc708Stream_.on("done",this.trigger.bind(this,"done")))};(Ae.prototype=new u).push=function(t){var e,i,n;if("sei_rbsp"===t.nalUnitType&&(e=Te(t.escapedRBSP)).payload&&e.payloadType===Ue&&(i=we(e)))if(t.dts<this.latestDts_)this.ignoreNextEqualDts_=!0;else{if(t.dts===this.latestDts_&&this.ignoreNextEqualDts_)return this.numSameDts_--,void(this.numSameDts_||(this.ignoreNextEqualDts_=!1));n=_e(t.pts,i),this.captionPackets_=this.captionPackets_.concat(n),this.latestDts_!==t.dts&&(this.numSameDts_=0),this.numSameDts_++,this.latestDts_=t.dts}},Ae.prototype.flushCCStreams=function(t){this.ccStreams_.forEach((function(e){return"flush"===t?e.flush():e.partialFlush()}),this)},Ae.prototype.flushStream=function(t){this.captionPackets_.length?(this.captionPackets_.forEach((function(t,e){t.presortIndex=e})),this.captionPackets_.sort((function(t,e){return t.pts===e.pts?t.presortIndex-e.presortIndex:t.pts-e.pts})),this.captionPackets_.forEach((function(t){t.type<2?this.dispatchCea608Packet(t):this.dispatchCea708Packet(t)}),this),this.captionPackets_.length=0,this.flushCCStreams(t)):this.flushCCStreams(t)},Ae.prototype.flush=function(){return this.flushStream("flush")},Ae.prototype.partialFlush=function(){return this.flushStream("partialFlush")},Ae.prototype.reset=function(){this.latestDts_=null,this.ignoreNextEqualDts_=!1,this.numSameDts_=0,this.activeCea608Channel_=[null,null],this.ccStreams_.forEach((function(t){t.reset()}))},Ae.prototype.dispatchCea608Packet=function(t){this.setsTextOrXDSActive(t)?this.activeCea608Channel_[t.type]=null:this.setsChannel1Active(t)?this.activeCea608Channel_[t.type]=0:this.setsChannel2Active(t)&&(this.activeCea608Channel_[t.type]=1),null!==this.activeCea608Channel_[t.type]&&this.ccStreams_[(t.type<<1)+this.activeCea608Channel_[t.type]].push(t)},Ae.prototype.setsChannel1Active=function(t){return 4096==(30720&t.ccData)},Ae.prototype.setsChannel2Active=function(t){return 6144==(30720&t.ccData)},Ae.prototype.setsTextOrXDSActive=function(t){return 256==(28928&t.ccData)||4138==(30974&t.ccData)||6186==(30974&t.ccData)},Ae.prototype.dispatchCea708Packet=function(t){this.parse708captions_&&this.cc708Stream_.push(t)};var De={127:9834,4128:32,4129:160,4133:8230,4138:352,4140:338,4144:9608,4145:8216,4146:8217,4147:8220,4148:8221,4149:8226,4153:8482,4154:353,4156:339,4157:8480,4159:376,4214:8539,4215:8540,4216:8541,4217:8542,4218:9168,4219:9124,4220:9123,4221:9135,4222:9126,4223:9121,4256:12600},Ce=function(t){return 32<=t&&t<=127||160<=t&&t<=255},Pe=function(t){this.windowNum=t,this.reset()};Pe.prototype.reset=function(){this.clearText(),this.pendingNewLine=!1,this.winAttr={},this.penAttr={},this.penLoc={},this.penColor={},this.visible=0,this.rowLock=0,this.columnLock=0,this.priority=0,this.relativePositioning=0,this.anchorVertical=0,this.anchorHorizontal=0,this.anchorPoint=0,this.rowCount=1,this.virtualRowCount=this.rowCount+1,this.columnCount=41,this.windowStyle=0,this.penStyle=0},Pe.prototype.getText=function(){return this.rows.join("\n")},Pe.prototype.clearText=function(){this.rows=[""],this.rowIdx=0},Pe.prototype.newLine=function(t){for(this.rows.length>=this.virtualRowCount&&"function"==typeof this.beforeRowOverflow&&this.beforeRowOverflow(t),this.rows.length>0&&(this.rows.push(""),this.rowIdx++);this.rows.length>this.virtualRowCount;)this.rows.shift(),this.rowIdx--},Pe.prototype.isEmpty=function(){return 0===this.rows.length||1===this.rows.length&&""===this.rows[0]},Pe.prototype.addText=function(t){this.rows[this.rowIdx]+=t},Pe.prototype.backspace=function(){if(!this.isEmpty()){var t=this.rows[this.rowIdx];this.rows[this.rowIdx]=t.substr(0,t.length-1)}};var xe=function(t,e,i){this.serviceNum=t,this.text="",this.currentWindow=new Pe(-1),this.windows=[],this.stream=i,"string"==typeof e&&this.createTextDecoder(e)};xe.prototype.init=function(t,e){this.startPts=t;for(var i=0;i<8;i++)this.windows[i]=new Pe(i),"function"==typeof e&&(this.windows[i].beforeRowOverflow=e)},xe.prototype.setCurrentWindow=function(t){this.currentWindow=this.windows[t]},xe.prototype.createTextDecoder=function(t){if("undefined"==typeof TextDecoder)this.stream.trigger("log",{level:"warn",message:"The `encoding` option is unsupported without TextDecoder support"});else try{this.textDecoder_=new TextDecoder(t)}catch(e){this.stream.trigger("log",{level:"warn",message:"TextDecoder could not be created with "+t+" encoding. "+e})}};var Ie=function t(e){e=e||{},t.prototype.init.call(this);var i,n=this,a=e.captionServices||{},r={};Object.keys(a).forEach((function(t){i=a[t],/^SERVICE/.test(t)&&(r[t]=i.encoding)})),this.serviceEncodings=r,this.current708Packet=null,this.services={},this.push=function(t){3===t.type?(n.new708Packet(),n.add708Bytes(t)):(null===n.current708Packet&&n.new708Packet(),n.add708Bytes(t))}};Ie.prototype=new u,Ie.prototype.new708Packet=function(){null!==this.current708Packet&&this.push708Packet(),this.current708Packet={data:[],ptsVals:[]}},Ie.prototype.add708Bytes=function(t){var e=t.ccData,i=e>>>8,n=255&e;this.current708Packet.ptsVals.push(t.pts),this.current708Packet.data.push(i),this.current708Packet.data.push(n)},Ie.prototype.push708Packet=function(){var t=this.current708Packet,e=t.data,i=null,n=null,a=0,r=e[a++];for(t.seq=r>>6,t.sizeCode=63&r;a<e.length;a++)n=31&(r=e[a++]),7===(i=r>>5)&&n>0&&(i=r=e[a++]),this.pushServiceBlock(i,a,n),n>0&&(a+=n-1)},Ie.prototype.pushServiceBlock=function(t,e,i){var n,a=e,r=this.current708Packet.data,s=this.services[t];for(s||(s=this.initService(t,a));a<e+i&&a<r.length;a++)n=r[a],Ce(n)?a=this.handleText(a,s):24===n?a=this.multiByteCharacter(a,s):16===n?a=this.extendedCommands(a,s):128<=n&&n<=135?a=this.setCurrentWindow(a,s):152<=n&&n<=159?a=this.defineWindow(a,s):136===n?a=this.clearWindows(a,s):140===n?a=this.deleteWindows(a,s):137===n?a=this.displayWindows(a,s):138===n?a=this.hideWindows(a,s):139===n?a=this.toggleWindows(a,s):151===n?a=this.setWindowAttributes(a,s):144===n?a=this.setPenAttributes(a,s):145===n?a=this.setPenColor(a,s):146===n?a=this.setPenLocation(a,s):143===n?s=this.reset(a,s):8===n?s.currentWindow.backspace():12===n?s.currentWindow.clearText():13===n?s.currentWindow.pendingNewLine=!0:14===n?s.currentWindow.clearText():141===n&&a++},Ie.prototype.extendedCommands=function(t,e){var i=this.current708Packet.data[++t];return Ce(i)&&(t=this.handleText(t,e,{isExtended:!0})),t},Ie.prototype.getPts=function(t){return this.current708Packet.ptsVals[Math.floor(t/2)]},Ie.prototype.initService=function(t,e){var i,n,a=this;return(i="SERVICE"+t)in this.serviceEncodings&&(n=this.serviceEncodings[i]),this.services[t]=new xe(t,n,a),this.services[t].init(this.getPts(e),(function(e){a.flushDisplayed(e,a.services[t])})),this.services[t]},Ie.prototype.handleText=function(t,e,i){var n,a,r,s,o=i&&i.isExtended,d=i&&i.isMultiByte,h=this.current708Packet.data,p=o?4096:0,u=h[t],l=h[t+1],c=e.currentWindow;if(d?(a=[u,l],t++):a=[u],e.textDecoder_&&!o)n=e.textDecoder_.decode(new Uint8Array(a));else if(d){var f=a.map((function(t){return("0"+(255&t).toString(16)).slice(-2)})).join("");n=String.fromCharCode(parseInt(f,16))}else s=De[r=p|u]||r,n=4096&r&&r===s?"":String.fromCharCode(s);return c.pendingNewLine&&!c.isEmpty()&&c.newLine(this.getPts(t)),c.pendingNewLine=!1,c.addText(n),t},Ie.prototype.multiByteCharacter=function(t,e){var i=this.current708Packet.data,n=i[t+1],a=i[t+2];return Ce(n)&&Ce(a)&&(t=this.handleText(++t,e,{isMultiByte:!0})),t},Ie.prototype.setCurrentWindow=function(t,e){var i=7&this.current708Packet.data[t];return e.setCurrentWindow(i),t},Ie.prototype.defineWindow=function(t,e){var i=this.current708Packet.data,n=i[t],a=7&n;e.setCurrentWindow(a);var r=e.currentWindow;return n=i[++t],r.visible=(32&n)>>5,r.rowLock=(16&n)>>4,r.columnLock=(8&n)>>3,r.priority=7&n,n=i[++t],r.relativePositioning=(128&n)>>7,r.anchorVertical=127&n,n=i[++t],r.anchorHorizontal=n,n=i[++t],r.anchorPoint=(240&n)>>4,r.rowCount=15&n,n=i[++t],r.columnCount=63&n,n=i[++t],r.windowStyle=(56&n)>>3,r.penStyle=7&n,r.virtualRowCount=r.rowCount+1,t},Ie.prototype.setWindowAttributes=function(t,e){var i=this.current708Packet.data,n=i[t],a=e.currentWindow.winAttr;return n=i[++t],a.fillOpacity=(192&n)>>6,a.fillRed=(48&n)>>4,a.fillGreen=(12&n)>>2,a.fillBlue=3&n,n=i[++t],a.borderType=(192&n)>>6,a.borderRed=(48&n)>>4,a.borderGreen=(12&n)>>2,a.borderBlue=3&n,n=i[++t],a.borderType+=(128&n)>>5,a.wordWrap=(64&n)>>6,a.printDirection=(48&n)>>4,a.scrollDirection=(12&n)>>2,a.justify=3&n,n=i[++t],a.effectSpeed=(240&n)>>4,a.effectDirection=(12&n)>>2,a.displayEffect=3&n,t},Ie.prototype.flushDisplayed=function(t,e){for(var i=[],n=0;n<8;n++)e.windows[n].visible&&!e.windows[n].isEmpty()&&i.push(e.windows[n].getText());e.endPts=t,e.text=i.join("\n\n"),this.pushCaption(e),e.startPts=t},Ie.prototype.pushCaption=function(t){""!==t.text&&(this.trigger("data",{startPts:t.startPts,endPts:t.endPts,text:t.text,stream:"cc708_"+t.serviceNum}),t.text="",t.startPts=t.endPts)},Ie.prototype.displayWindows=function(t,e){var i=this.current708Packet.data[++t],n=this.getPts(t);this.flushDisplayed(n,e);for(var a=0;a<8;a++)i&1<<a&&(e.windows[a].visible=1);return t},Ie.prototype.hideWindows=function(t,e){var i=this.current708Packet.data[++t],n=this.getPts(t);this.flushDisplayed(n,e);for(var a=0;a<8;a++)i&1<<a&&(e.windows[a].visible=0);return t},Ie.prototype.toggleWindows=function(t,e){var i=this.current708Packet.data[++t],n=this.getPts(t);this.flushDisplayed(n,e);for(var a=0;a<8;a++)i&1<<a&&(e.windows[a].visible^=1);return t},Ie.prototype.clearWindows=function(t,e){var i=this.current708Packet.data[++t],n=this.getPts(t);this.flushDisplayed(n,e);for(var a=0;a<8;a++)i&1<<a&&e.windows[a].clearText();return t},Ie.prototype.deleteWindows=function(t,e){var i=this.current708Packet.data[++t],n=this.getPts(t);this.flushDisplayed(n,e);for(var a=0;a<8;a++)i&1<<a&&e.windows[a].reset();return t},Ie.prototype.setPenAttributes=function(t,e){var i=this.current708Packet.data,n=i[t],a=e.currentWindow.penAttr;return n=i[++t],a.textTag=(240&n)>>4,a.offset=(12&n)>>2,a.penSize=3&n,n=i[++t],a.italics=(128&n)>>7,a.underline=(64&n)>>6,a.edgeType=(56&n)>>3,a.fontStyle=7&n,t},Ie.prototype.setPenColor=function(t,e){var i=this.current708Packet.data,n=i[t],a=e.currentWindow.penColor;return n=i[++t],a.fgOpacity=(192&n)>>6,a.fgRed=(48&n)>>4,a.fgGreen=(12&n)>>2,a.fgBlue=3&n,n=i[++t],a.bgOpacity=(192&n)>>6,a.bgRed=(48&n)>>4,a.bgGreen=(12&n)>>2,a.bgBlue=3&n,n=i[++t],a.edgeRed=(48&n)>>4,a.edgeGreen=(12&n)>>2,a.edgeBlue=3&n,t},Ie.prototype.setPenLocation=function(t,e){var i=this.current708Packet.data,n=i[t],a=e.currentWindow.penLoc;return e.currentWindow.pendingNewLine=!0,n=i[++t],a.row=15&n,n=i[++t],a.column=63&n,t},Ie.prototype.reset=function(t,e){var i=this.getPts(t);return this.flushDisplayed(i,e),this.initService(e.serviceNum,t)};var Le={42:225,92:233,94:237,95:243,96:250,123:231,124:247,125:209,126:241,127:9608,304:174,305:176,306:189,307:191,308:8482,309:162,310:163,311:9834,312:224,313:160,314:232,315:226,316:234,317:238,318:244,319:251,544:193,545:201,546:211,547:218,548:220,549:252,550:8216,551:161,552:42,553:39,554:8212,555:169,556:8480,557:8226,558:8220,559:8221,560:192,561:194,562:199,563:200,564:202,565:203,566:235,567:206,568:207,569:239,570:212,571:217,572:249,573:219,574:171,575:187,800:195,801:227,802:205,803:204,804:236,805:210,806:242,807:213,808:245,809:123,810:125,811:92,812:94,813:95,814:124,815:126,816:196,817:228,818:214,819:246,820:223,821:165,822:164,823:9474,824:197,825:229,826:216,827:248,828:9484,829:9488,830:9492,831:9496},Oe=function(t){return null===t?"":(t=Le[t]||t,String.fromCharCode(t))},Ee=[4352,4384,4608,4640,5376,5408,5632,5664,5888,5920,4096,4864,4896,5120,5152],Me=function(){for(var t=[],e=15;e--;)t.push({text:"",indent:0,offset:0});return t},Re=function t(e,i){t.prototype.init.call(this),this.field_=e||0,this.dataChannel_=i||0,this.name_="CC"+(1+(this.field_<<1|this.dataChannel_)),this.setConstants(),this.reset(),this.push=function(t){var e,i,n,a,r;if((e=32639&t.ccData)!==this.lastControlCode_){if(4096==(61440&e)?this.lastControlCode_=e:e!==this.PADDING_&&(this.lastControlCode_=null),n=e>>>8,a=255&e,e!==this.PADDING_)if(e===this.RESUME_CAPTION_LOADING_)this.mode_="popOn";else if(e===this.END_OF_CAPTION_)this.mode_="popOn",this.clearFormatting(t.pts),this.flushDisplayed(t.pts),i=this.displayed_,this.displayed_=this.nonDisplayed_,this.nonDisplayed_=i,this.startPts_=t.pts;else if(e===this.ROLL_UP_2_ROWS_)this.rollUpRows_=2,this.setRollUp(t.pts);else if(e===this.ROLL_UP_3_ROWS_)this.rollUpRows_=3,this.setRollUp(t.pts);else if(e===this.ROLL_UP_4_ROWS_)this.rollUpRows_=4,this.setRollUp(t.pts);else if(e===this.CARRIAGE_RETURN_)this.clearFormatting(t.pts),this.flushDisplayed(t.pts),this.shiftRowsUp_(),this.startPts_=t.pts;else if(e===this.BACKSPACE_)"popOn"===this.mode_?this.nonDisplayed_[this.row_].text=this.nonDisplayed_[this.row_].text.slice(0,-1):this.displayed_[this.row_].text=this.displayed_[this.row_].text.slice(0,-1);else if(e===this.ERASE_DISPLAYED_MEMORY_)this.flushDisplayed(t.pts),this.displayed_=Me();else if(e===this.ERASE_NON_DISPLAYED_MEMORY_)this.nonDisplayed_=Me();else if(e===this.RESUME_DIRECT_CAPTIONING_)"paintOn"!==this.mode_&&(this.flushDisplayed(t.pts),this.displayed_=Me()),this.mode_="paintOn",this.startPts_=t.pts;else if(this.isSpecialCharacter(n,a))r=Oe((n=(3&n)<<8)|a),this[this.mode_](t.pts,r),this.column_++;else if(this.isExtCharacter(n,a))"popOn"===this.mode_?this.nonDisplayed_[this.row_].text=this.nonDisplayed_[this.row_].text.slice(0,-1):this.displayed_[this.row_].text=this.displayed_[this.row_].text.slice(0,-1),r=Oe((n=(3&n)<<8)|a),this[this.mode_](t.pts,r),this.column_++;else if(this.isMidRowCode(n,a))this.clearFormatting(t.pts),this[this.mode_](t.pts," "),this.column_++,14==(14&a)&&this.addFormatting(t.pts,["i"]),1==(1&a)&&this.addFormatting(t.pts,["u"]);else if(this.isOffsetControlCode(n,a)){var s=3&a;this.nonDisplayed_[this.row_].offset=s,this.column_+=s}else if(this.isPAC(n,a)){var o=Ee.indexOf(7968&e);if("rollUp"===this.mode_&&(o-this.rollUpRows_+1<0&&(o=this.rollUpRows_-1),this.setRollUp(t.pts,o)),o!==this.row_&&o>=0&&o<=14&&(this.clearFormatting(t.pts),this.row_=o),1&a&&-1===this.formatting_.indexOf("u")&&this.addFormatting(t.pts,["u"]),16==(16&e)){var d=(14&e)>>1;this.column_=4*d,this.nonDisplayed_[this.row_].indent+=d}this.isColorPAC(a)&&14==(14&a)&&this.addFormatting(t.pts,["i"])}else this.isNormalChar(n)&&(0===a&&(a=null),r=Oe(n),r+=Oe(a),this[this.mode_](t.pts,r),this.column_+=r.length)}else this.lastControlCode_=null}};Re.prototype=new u,Re.prototype.flushDisplayed=function(t){var e=this,i=function(t){e.trigger("log",{level:"warn",message:"Skipping a malformed 608 caption at index "+t+"."})},n=[];this.displayed_.forEach((function(t,e){if(t&&t.text&&t.text.length){try{t.text=t.text.trim()}catch(t){i(e)}t.text.length&&n.push({text:t.text,line:e+1,position:10+Math.min(70,10*t.indent)+2.5*t.offset})}else null==t&&i(e)})),n.length&&this.trigger("data",{startPts:this.startPts_,endPts:t,content:n,stream:this.name_})},Re.prototype.reset=function(){this.mode_="popOn",this.topRow_=0,this.startPts_=0,this.displayed_=Me(),this.nonDisplayed_=Me(),this.lastControlCode_=null,this.column_=0,this.row_=14,this.rollUpRows_=2,this.formatting_=[]},Re.prototype.setConstants=function(){0===this.dataChannel_?(this.BASE_=16,this.EXT_=17,this.CONTROL_=(20|this.field_)<<8,this.OFFSET_=23):1===this.dataChannel_&&(this.BASE_=24,this.EXT_=25,this.CONTROL_=(28|this.field_)<<8,this.OFFSET_=31),this.PADDING_=0,this.RESUME_CAPTION_LOADING_=32|this.CONTROL_,this.END_OF_CAPTION_=47|this.CONTROL_,this.ROLL_UP_2_ROWS_=37|this.CONTROL_,this.ROLL_UP_3_ROWS_=38|this.CONTROL_,this.ROLL_UP_4_ROWS_=39|this.CONTROL_,this.CARRIAGE_RETURN_=45|this.CONTROL_,this.RESUME_DIRECT_CAPTIONING_=41|this.CONTROL_,this.BACKSPACE_=33|this.CONTROL_,this.ERASE_DISPLAYED_MEMORY_=44|this.CONTROL_,this.ERASE_NON_DISPLAYED_MEMORY_=46|this.CONTROL_},Re.prototype.isSpecialCharacter=function(t,e){return t===this.EXT_&&e>=48&&e<=63},Re.prototype.isExtCharacter=function(t,e){return(t===this.EXT_+1||t===this.EXT_+2)&&e>=32&&e<=63},Re.prototype.isMidRowCode=function(t,e){return t===this.EXT_&&e>=32&&e<=47},Re.prototype.isOffsetControlCode=function(t,e){return t===this.OFFSET_&&e>=33&&e<=35},Re.prototype.isPAC=function(t,e){return t>=this.BASE_&&t<this.BASE_+8&&e>=64&&e<=127},Re.prototype.isColorPAC=function(t){return t>=64&&t<=79||t>=96&&t<=127},Re.prototype.isNormalChar=function(t){return t>=32&&t<=127},Re.prototype.setRollUp=function(t,e){if("rollUp"!==this.mode_&&(this.row_=14,this.mode_="rollUp",this.flushDisplayed(t),this.nonDisplayed_=Me(),this.displayed_=Me()),void 0!==e&&e!==this.row_)for(var i=0;i<this.rollUpRows_;i++)this.displayed_[e-i]=this.displayed_[this.row_-i],this.displayed_[this.row_-i]={text:"",indent:0,offset:0};void 0===e&&(e=this.row_),this.topRow_=e-this.rollUpRows_+1},Re.prototype.addFormatting=function(t,e){this.formatting_=this.formatting_.concat(e);var i=e.reduce((function(t,e){return t+"<"+e+">"}),"");this[this.mode_](t,i)},Re.prototype.clearFormatting=function(t){if(this.formatting_.length){var e=this.formatting_.reverse().reduce((function(t,e){return t+"</"+e+">"}),"");this.formatting_=[],this[this.mode_](t,e)}},Re.prototype.popOn=function(t,e){var i=this.nonDisplayed_[this.row_].text;i+=e,this.nonDisplayed_[this.row_].text=i},Re.prototype.rollUp=function(t,e){var i=this.displayed_[this.row_].text;i+=e,this.displayed_[this.row_].text=i},Re.prototype.shiftRowsUp_=function(){var t;for(t=0;t<this.topRow_;t++)this.displayed_[t]={text:"",indent:0,offset:0};for(t=this.row_+1;t<15;t++)this.displayed_[t]={text:"",indent:0,offset:0};for(t=this.topRow_;t<this.row_;t++)this.displayed_[t]=this.displayed_[t+1];this.displayed_[this.row_]={text:"",indent:0,offset:0}},Re.prototype.paintOn=function(t,e){var i=this.displayed_[this.row_].text;i+=e,this.displayed_[this.row_].text=i};var Be={CaptionStream:Ae,Cea608Stream:Re,Cea708Stream:Ie},Ne={H264_STREAM_TYPE:27,ADTS_STREAM_TYPE:15,METADATA_STREAM_TYPE:21},Fe="shared",ze=function(t,e){var i=1;for(t>e&&(i=-1);Math.abs(e-t)>4294967296;)t+=8589934592*i;return t},Ve=function t(e){var i,n;t.prototype.init.call(this),this.type_=e||Fe,this.push=function(t){"metadata"!==t.type?this.type_!==Fe&&t.type!==this.type_||(void 0===n&&(n=t.dts),t.dts=ze(t.dts,n),t.pts=ze(t.pts,n),i=t.dts,this.trigger("data",t)):this.trigger("data",t)},this.flush=function(){n=i,this.trigger("done")},this.endTimeline=function(){this.flush(),this.trigger("endedtimeline")},this.discontinuity=function(){n=void 0,i=void 0},this.reset=function(){this.discontinuity(),this.trigger("reset")}};Ve.prototype=new u;var Ge,We=Ve,je=ze;(Ge=function(t){var e,i={descriptor:t&&t.descriptor},n=0,a=[],r=0;if(Ge.prototype.init.call(this),this.dispatchType=Ne.METADATA_STREAM_TYPE.toString(16),i.descriptor)for(e=0;e<i.descriptor.length;e++)this.dispatchType+=("00"+i.descriptor[e].toString(16)).slice(-2);this.push=function(t){var e,i,s,o,d;if("timed-metadata"===t.type)if(t.dataAlignmentIndicator&&(r=0,a.length=0),0===a.length&&(t.data.length<10||t.data[0]!=="I".charCodeAt(0)||t.data[1]!=="D".charCodeAt(0)||t.data[2]!=="3".charCodeAt(0)))this.trigger("log",{level:"warn",message:"Skipping unrecognized metadata packet"});else if(a.push(t),r+=t.data.byteLength,1===a.length&&(n=Xt.parseSyncSafeInteger(t.data.subarray(6,10)),n+=10),!(r<n)){for(e={data:new Uint8Array(n),frames:[],pts:a[0].pts,dts:a[0].dts},d=0;d<n;)e.data.set(a[0].data.subarray(0,n-d),d),d+=a[0].data.byteLength,r-=a[0].data.byteLength,a.shift();i=10,64&e.data[5]&&(i+=4,i+=Xt.parseSyncSafeInteger(e.data.subarray(10,14)),n-=Xt.parseSyncSafeInteger(e.data.subarray(16,20)));do{if((s=Xt.parseSyncSafeInteger(e.data.subarray(i+4,i+8)))<1){this.trigger("log",{level:"warn",message:"Malformed ID3 frame encountered. Skipping remaining metadata parsing."});break}if((o={id:String.fromCharCode(e.data[i],e.data[i+1],e.data[i+2],e.data[i+3]),data:e.data.subarray(i+10,i+s+10)}).key=o.id,Xt.frameParsers[o.id]?Xt.frameParsers[o.id](o):"T"===o.id[0]?Xt.frameParsers["T*"](o):"W"===o.id[0]&&Xt.frameParsers["W*"](o),"com.apple.streaming.transportStreamTimestamp"===o.owner){var h=o.data,p=(1&h[3])<<30|h[4]<<22|h[5]<<14|h[6]<<6|h[7]>>>2;p*=4,p+=3&h[7],o.timeStamp=p,void 0===e.pts&&void 0===e.dts&&(e.pts=o.timeStamp,e.dts=o.timeStamp),this.trigger("timestamp",o)}e.frames.push(o),i+=10,i+=s}while(i<n);this.trigger("data",e)}}}).prototype=new u;var qe,He,Ye,Xe=Ge,Ke=We,$e=188;(qe=function(){var t=new Uint8Array($e),e=0;qe.prototype.init.call(this),this.push=function(i){var n,a=0,r=$e;for(e?((n=new Uint8Array(i.byteLength+e)).set(t.subarray(0,e)),n.set(i,e),e=0):n=i;r<n.byteLength;)71!==n[a]||71!==n[r]?(a++,r++):(this.trigger("data",n.subarray(a,r)),a+=$e,r+=$e);a<n.byteLength&&(t.set(n.subarray(a),0),e=n.byteLength-a)},this.flush=function(){e===$e&&71===t[0]&&(this.trigger("data",t),e=0),this.trigger("done")},this.endTimeline=function(){this.flush(),this.trigger("endedtimeline")},this.reset=function(){e=0,this.trigger("reset")}}).prototype=new u,(He=function(){var t,e,i,n;He.prototype.init.call(this),n=this,this.packetsWaitingForPmt=[],this.programMapTable=void 0,t=function(t,n){var a=0;n.payloadUnitStartIndicator&&(a+=t[a]+1),"pat"===n.type?e(t.subarray(a),n):i(t.subarray(a),n)},e=function(t,e){e.section_number=t[7],e.last_section_number=t[8],n.pmtPid=(31&t[10])<<8|t[11],e.pmtPid=n.pmtPid},i=function(t,e){var i,a;if(1&t[5]){for(n.programMapTable={video:null,audio:null,"timed-metadata":{}},i=3+((15&t[1])<<8|t[2])-4,a=12+((15&t[10])<<8|t[11]);a<i;){var r=t[a],s=(31&t[a+1])<<8|t[a+2];r===Ne.H264_STREAM_TYPE&&null===n.programMapTable.video?n.programMapTable.video=s:r===Ne.ADTS_STREAM_TYPE&&null===n.programMapTable.audio?n.programMapTable.audio=s:r===Ne.METADATA_STREAM_TYPE&&(n.programMapTable["timed-metadata"][s]=r),a+=5+((15&t[a+3])<<8|t[a+4])}e.programMapTable=n.programMapTable}},this.push=function(e){var i={},n=4;if(i.payloadUnitStartIndicator=!!(64&e[1]),i.pid=31&e[1],i.pid<<=8,i.pid|=e[2],(48&e[3])>>>4>1&&(n+=e[n]+1),0===i.pid)i.type="pat",t(e.subarray(n),i),this.trigger("data",i);else if(i.pid===this.pmtPid)for(i.type="pmt",t(e.subarray(n),i),this.trigger("data",i);this.packetsWaitingForPmt.length;)this.processPes_.apply(this,this.packetsWaitingForPmt.shift());else void 0===this.programMapTable?this.packetsWaitingForPmt.push([e,n,i]):this.processPes_(e,n,i)},this.processPes_=function(t,e,i){i.pid===this.programMapTable.video?i.streamType=Ne.H264_STREAM_TYPE:i.pid===this.programMapTable.audio?i.streamType=Ne.ADTS_STREAM_TYPE:i.streamType=this.programMapTable["timed-metadata"][i.pid],i.type="pes",i.data=t.subarray(e),this.trigger("data",i)}}).prototype=new u,He.STREAM_TYPES={h264:27,adts:15},(Ye=function(){var t,e=this,i=!1,n={data:[],size:0},a={data:[],size:0},r={data:[],size:0},s=function(t,i,n){var a,r,s=new Uint8Array(t.size),o={type:i},d=0,h=0;if(t.data.length&&!(t.size<9)){for(o.trackId=t.data[0].pid,d=0;d<t.data.length;d++)r=t.data[d],s.set(r.data,h),h+=r.data.byteLength;var p,u,l,c;u=o,c=(p=s)[0]<<16|p[1]<<8|p[2],u.data=new Uint8Array,1===c&&(u.packetLength=6+(p[4]<<8|p[5]),u.dataAlignmentIndicator=0!=(4&p[6]),192&(l=p[7])&&(u.pts=(14&p[9])<<27|(255&p[10])<<20|(254&p[11])<<12|(255&p[12])<<5|(254&p[13])>>>3,u.pts*=4,u.pts+=(6&p[13])>>>1,u.dts=u.pts,64&l&&(u.dts=(14&p[14])<<27|(255&p[15])<<20|(254&p[16])<<12|(255&p[17])<<5|(254&p[18])>>>3,u.dts*=4,u.dts+=(6&p[18])>>>1)),u.data=p.subarray(9+p[8])),a="video"===i||o.packetLength<=t.size,(n||a)&&(t.size=0,t.data.length=0),a&&e.trigger("data",o)}};Ye.prototype.init.call(this),this.push=function(o){({pat:function(){},pes:function(){var t,e;switch(o.streamType){case Ne.H264_STREAM_TYPE:t=n,e="video";break;case Ne.ADTS_STREAM_TYPE:t=a,e="audio";break;case Ne.METADATA_STREAM_TYPE:t=r,e="timed-metadata";break;default:return}o.payloadUnitStartIndicator&&s(t,e,!0),t.data.push(o),t.size+=o.data.byteLength},pmt:function(){var n={type:"metadata",tracks:[]};null!==(t=o.programMapTable).video&&n.tracks.push({timelineStartInfo:{baseMediaDecodeTime:0},id:+t.video,codec:"avc",type:"video"}),null!==t.audio&&n.tracks.push({timelineStartInfo:{baseMediaDecodeTime:0},id:+t.audio,codec:"adts",type:"audio"}),i=!0,e.trigger("data",n)}})[o.type]()},this.reset=function(){n.size=0,n.data.length=0,a.size=0,a.data.length=0,this.trigger("reset")},this.flushStreams_=function(){s(n,"video"),s(a,"audio"),s(r,"timed-metadata")},this.flush=function(){if(!i&&t){var n={type:"metadata",tracks:[]};null!==t.video&&n.tracks.push({timelineStartInfo:{baseMediaDecodeTime:0},id:+t.video,codec:"avc",type:"video"}),null!==t.audio&&n.tracks.push({timelineStartInfo:{baseMediaDecodeTime:0},id:+t.audio,codec:"adts",type:"audio"}),e.trigger("data",n)}i=!1,this.flushStreams_(),this.trigger("done")}}).prototype=new u;var Ze={PAT_PID:0,MP2T_PACKET_LENGTH:$e,TransportPacketStream:qe,TransportParseStream:He,ElementaryStream:Ye,TimestampRolloverStream:Ke,CaptionStream:Be.CaptionStream,Cea608Stream:Be.Cea608Stream,Cea708Stream:Be.Cea708Stream,MetadataStream:Xe};for(var Je in Ne)Ne.hasOwnProperty(Je)&&(Ze[Je]=Ne[Je]);var Qe,ti=Ze,ei=[96e3,88200,64e3,48e3,44100,32e3,24e3,22050,16e3,12e3,11025,8e3,7350],ii=function(t,e){var i=t[e+6]<<21|t[e+7]<<14|t[e+8]<<7|t[e+9];return i=i>=0?i:0,(16&t[e+5])>>4?i+20:i+10},ni=function t(e,i){return e.length-i<10||e[i]!=="I".charCodeAt(0)||e[i+1]!=="D".charCodeAt(0)||e[i+2]!=="3".charCodeAt(0)?i:t(e,i+=ii(e,i))},ai=function(t){return t[0]<<21|t[1]<<14|t[2]<<7|t[3]},ri={isLikelyAacData:function(t){var e=ni(t,0);return t.length>=e+2&&255==(255&t[e])&&240==(240&t[e+1])&&16==(22&t[e+1])},parseId3TagSize:ii,parseAdtsSize:function(t,e){var i=(224&t[e+5])>>5,n=t[e+4]<<3;return 6144&t[e+3]|n|i},parseType:function(t,e){return t[e]==="I".charCodeAt(0)&&t[e+1]==="D".charCodeAt(0)&&t[e+2]==="3".charCodeAt(0)?"timed-metadata":!0&t[e]&&240==(240&t[e+1])?"audio":null},parseSampleRate:function(t){for(var e=0;e+5<t.length;){if(255===t[e]&&240==(246&t[e+1]))return ei[(60&t[e+2])>>>2];e++}return null},parseAacTimestamp:function(t){var e,i,n;e=10,64&t[5]&&(e+=4,e+=ai(t.subarray(10,14)));do{if((i=ai(t.subarray(e+4,e+8)))<1)return null;if("PRIV"===String.fromCharCode(t[e],t[e+1],t[e+2],t[e+3])){n=t.subarray(e+10,e+i+10);for(var a=0;a<n.byteLength;a++)if(0===n[a]){if("com.apple.streaming.transportStreamTimestamp"===unescape(function(t,e,i){var n,a="";for(n=e;n<i;n++)a+="%"+("00"+t[n].toString(16)).slice(-2);return a}(n,0,a))){var r=n.subarray(a+1),s=(1&r[3])<<30|r[4]<<22|r[5]<<14|r[6]<<6|r[7]>>>2;return s*=4,s+=3&r[7]}break}}e+=10,e+=i}while(e<t.byteLength);return null}};(Qe=function(){var t=new Uint8Array,e=0;Qe.prototype.init.call(this),this.setTimestamp=function(t){e=t},this.push=function(i){var n,a,r,s,o=0,d=0;for(t.length?(s=t.length,(t=new Uint8Array(i.byteLength+s)).set(t.subarray(0,s)),t.set(i,s)):t=i;t.length-d>=3;)if(t[d]!=="I".charCodeAt(0)||t[d+1]!=="D".charCodeAt(0)||t[d+2]!=="3".charCodeAt(0))if(255!=(255&t[d])||240!=(240&t[d+1]))d++;else{if(t.length-d<7)break;if(d+(o=ri.parseAdtsSize(t,d))>t.length)break;r={type:"audio",data:t.subarray(d,d+o),pts:e,dts:e},this.trigger("data",r),d+=o}else{if(t.length-d<10)break;if(d+(o=ri.parseId3TagSize(t,d))>t.length)break;a={type:"timed-metadata",data:t.subarray(d,d+o)},this.trigger("data",a),d+=o}n=t.length-d,t=n>0?t.subarray(d):new Uint8Array},this.reset=function(){t=new Uint8Array,this.trigger("reset")},this.endTimeline=function(){t=new Uint8Array,this.trigger("endedtimeline")}}).prototype=new u;var si,oi,di,hi,pi=Qe,ui=["audioobjecttype","channelcount","samplerate","samplingfrequencyindex","samplesize"],li=["width","height","profileIdc","levelIdc","profileCompatibility","sarRatio"],ci=lt.H264Stream,fi=ri.isLikelyAacData,gi=f,mi=function(t,e){e.stream=t,this.trigger("log",e)},yi=function(t,e){for(var i=Object.keys(e),n=0;n<i.length;n++){var a=i[n];"headOfPipeline"!==a&&e[a].on&&e[a].on("log",mi.bind(t,a))}},bi=function(t,e){var i;if(t.length!==e.length)return!1;for(i=0;i<t.length;i++)if(t[i]!==e[i])return!1;return!0},vi=function(t,e,i,n,a,r){return{start:{dts:t,pts:t+(i-e)},end:{dts:t+(n-e),pts:t+(a-i)},prependedContentDuration:r,baseMediaDecodeTime:t}};(oi=function(t,e){var i,n=[],a=0,r=0,s=1/0;i=(e=e||{}).firstSequenceNumber||0,oi.prototype.init.call(this),this.push=function(e){Se(t,e),t&&ui.forEach((function(i){t[i]=e[i]})),n.push(e)},this.setEarliestDts=function(t){a=t},this.setVideoBaseMediaDecodeTime=function(t){s=t},this.setAudioAppendStart=function(t){r=t},this.flush=function(){var o,d,h,p,u,l,c;0!==n.length?(o=fe(n,t,a),t.baseMediaDecodeTime=ve(t,e.keepOriginalTimestamps),c=ce(t,o,r,s),t.samples=ge(o),h=kt.mdat(me(o)),n=[],d=kt.moof(i,[t]),p=new Uint8Array(d.byteLength+h.byteLength),i++,p.set(d),p.set(h,d.byteLength),be(t),u=Math.ceil(1024*gi/t.samplerate),o.length&&(l=o.length*u,this.trigger("segmentTimingInfo",vi(m(t.baseMediaDecodeTime,t.samplerate),o[0].dts,o[0].pts,o[0].dts+l,o[0].pts+l,c||0)),this.trigger("timingInfo",{start:o[0].pts,end:o[0].pts+l})),this.trigger("data",{track:t,boxes:p}),this.trigger("done","AudioSegmentStream")):this.trigger("done","AudioSegmentStream")},this.reset=function(){be(t),n=[],this.trigger("reset")}}).prototype=new u,(si=function(t,e){var i,n,a,r=[],s=[];i=(e=e||{}).firstSequenceNumber||0,si.prototype.init.call(this),delete t.minPTS,this.gopCache_=[],this.push=function(e){Se(t,e),"seq_parameter_set_rbsp"!==e.nalUnitType||n||(n=e.config,t.sps=[e.data],li.forEach((function(e){t[e]=n[e]}),this)),"pic_parameter_set_rbsp"!==e.nalUnitType||a||(a=e.data,t.pps=[e.data]),r.push(e)},this.flush=function(){for(var n,a,o,d,h,p,u,l,c=0;r.length&&"access_unit_delimiter_rbsp"!==r[0].nalUnitType;)r.shift();if(0===r.length)return this.resetStream_(),void this.trigger("done","VideoSegmentStream");if(n=ie(r),(o=ne(n))[0][0].keyFrame||((a=this.getGopForFusion_(r[0],t))?(c=a.duration,o.unshift(a),o.byteLength+=a.byteLength,o.nalCount+=a.nalCount,o.pts=a.pts,o.dts=a.dts,o.duration+=a.duration):o=ae(o)),s.length){var f;if(!(f=e.alignGopsAtEnd?this.alignGopsAtEnd_(o):this.alignGopsAtStart_(o)))return this.gopCache_.unshift({gop:o.pop(),pps:t.pps,sps:t.sps}),this.gopCache_.length=Math.min(6,this.gopCache_.length),r=[],this.resetStream_(),void this.trigger("done","VideoSegmentStream");be(t),o=f}Se(t,o),t.samples=re(o),h=kt.mdat(se(o)),t.baseMediaDecodeTime=ve(t,e.keepOriginalTimestamps),this.trigger("processedGopsInfo",o.map((function(t){return{pts:t.pts,dts:t.dts,byteLength:t.byteLength}}))),u=o[0],l=o[o.length-1],this.trigger("segmentTimingInfo",vi(t.baseMediaDecodeTime,u.dts,u.pts,l.dts+l.duration,l.pts+l.duration,c)),this.trigger("timingInfo",{start:o[0].pts,end:o[o.length-1].pts+o[o.length-1].duration}),this.gopCache_.unshift({gop:o.pop(),pps:t.pps,sps:t.sps}),this.gopCache_.length=Math.min(6,this.gopCache_.length),r=[],this.trigger("baseMediaDecodeTime",t.baseMediaDecodeTime),this.trigger("timelineStartInfo",t.timelineStartInfo),d=kt.moof(i,[t]),p=new Uint8Array(d.byteLength+h.byteLength),i++,p.set(d),p.set(h,d.byteLength),this.trigger("data",{track:t,boxes:p}),this.resetStream_(),this.trigger("done","VideoSegmentStream")},this.reset=function(){this.resetStream_(),r=[],this.gopCache_.length=0,s.length=0,this.trigger("reset")},this.resetStream_=function(){be(t),n=void 0,a=void 0},this.getGopForFusion_=function(e){var i,n,a,r,s,o=1/0;for(s=0;s<this.gopCache_.length;s++)a=(r=this.gopCache_[s]).gop,t.pps&&bi(t.pps[0],r.pps[0])&&t.sps&&bi(t.sps[0],r.sps[0])&&(a.dts<t.timelineStartInfo.dts||(i=e.dts-a.dts-a.duration)>=-1e4&&i<=45e3&&(!n||o>i)&&(n=r,o=i));return n?n.gop:null},this.alignGopsAtStart_=function(t){var e,i,n,a,r,o,d,h;for(r=t.byteLength,o=t.nalCount,d=t.duration,e=i=0;e<s.length&&i<t.length&&(n=s[e],a=t[i],n.pts!==a.pts);)a.pts>n.pts?e++:(i++,r-=a.byteLength,o-=a.nalCount,d-=a.duration);return 0===i?t:i===t.length?null:((h=t.slice(i)).byteLength=r,h.duration=d,h.nalCount=o,h.pts=h[0].pts,h.dts=h[0].dts,h)},this.alignGopsAtEnd_=function(t){var e,i,n,a,r,o,d;for(e=s.length-1,i=t.length-1,r=null,o=!1;e>=0&&i>=0;){if(n=s[e],a=t[i],n.pts===a.pts){o=!0;break}n.pts>a.pts?e--:(e===s.length-1&&(r=i),i--)}if(!o&&null===r)return null;if(0===(d=o?i:r))return t;var h=t.slice(d),p=h.reduce((function(t,e){return t.byteLength+=e.byteLength,t.duration+=e.duration,t.nalCount+=e.nalCount,t}),{byteLength:0,duration:0,nalCount:0});return h.byteLength=p.byteLength,h.duration=p.duration,h.nalCount=p.nalCount,h.pts=h[0].pts,h.dts=h[0].dts,h},this.alignGopsWith=function(t){s=t}}).prototype=new u,(hi=function(t,e){this.numberOfTracks=0,this.metadataStream=e,void 0!==(t=t||{}).remux?this.remuxTracks=!!t.remux:this.remuxTracks=!0,"boolean"==typeof t.keepOriginalTimestamps?this.keepOriginalTimestamps=t.keepOriginalTimestamps:this.keepOriginalTimestamps=!1,this.pendingTracks=[],this.videoTrack=null,this.pendingBoxes=[],this.pendingCaptions=[],this.pendingMetadata=[],this.pendingBytes=0,this.emittedTracks=0,hi.prototype.init.call(this),this.push=function(t){return t.content||t.text?this.pendingCaptions.push(t):t.frames?this.pendingMetadata.push(t):(this.pendingTracks.push(t.track),this.pendingBytes+=t.boxes.byteLength,"video"===t.track.type&&(this.videoTrack=t.track,this.pendingBoxes.push(t.boxes)),void("audio"===t.track.type&&(this.audioTrack=t.track,this.pendingBoxes.unshift(t.boxes))))}}).prototype=new u,hi.prototype.flush=function(t){var e,i,n,a,r=0,s={captions:[],captionStreams:{},metadata:[],info:{}},o=0;if(this.pendingTracks.length<this.numberOfTracks){if("VideoSegmentStream"!==t&&"AudioSegmentStream"!==t)return;if(this.remuxTracks)return;if(0===this.pendingTracks.length)return this.emittedTracks++,void(this.emittedTracks>=this.numberOfTracks&&(this.trigger("done"),this.emittedTracks=0))}if(this.videoTrack?(o=this.videoTrack.timelineStartInfo.pts,li.forEach((function(t){s.info[t]=this.videoTrack[t]}),this)):this.audioTrack&&(o=this.audioTrack.timelineStartInfo.pts,ui.forEach((function(t){s.info[t]=this.audioTrack[t]}),this)),this.videoTrack||this.audioTrack){for(1===this.pendingTracks.length?s.type=this.pendingTracks[0].type:s.type="combined",this.emittedTracks+=this.pendingTracks.length,n=kt.initSegment(this.pendingTracks),s.initSegment=new Uint8Array(n.byteLength),s.initSegment.set(n),s.data=new Uint8Array(this.pendingBytes),a=0;a<this.pendingBoxes.length;a++)s.data.set(this.pendingBoxes[a],r),r+=this.pendingBoxes[a].byteLength;for(a=0;a<this.pendingCaptions.length;a++)(e=this.pendingCaptions[a]).startTime=b(e.startPts,o,this.keepOriginalTimestamps),e.endTime=b(e.endPts,o,this.keepOriginalTimestamps),s.captionStreams[e.stream]=!0,s.captions.push(e);for(a=0;a<this.pendingMetadata.length;a++)(i=this.pendingMetadata[a]).cueTime=b(i.pts,o,this.keepOriginalTimestamps),s.metadata.push(i);for(s.metadata.dispatchType=this.metadataStream.dispatchType,this.pendingTracks.length=0,this.videoTrack=null,this.pendingBoxes.length=0,this.pendingCaptions.length=0,this.pendingBytes=0,this.pendingMetadata.length=0,this.trigger("data",s),a=0;a<s.captions.length;a++)e=s.captions[a],this.trigger("caption",e);for(a=0;a<s.metadata.length;a++)i=s.metadata[a],this.trigger("id3Frame",i)}this.emittedTracks>=this.numberOfTracks&&(this.trigger("done"),this.emittedTracks=0)},hi.prototype.setRemux=function(t){this.remuxTracks=t},(di=function(t){var e,i,n=this,a=!0;di.prototype.init.call(this),t=t||{},this.baseMediaDecodeTime=t.baseMediaDecodeTime||0,this.transmuxPipeline_={},this.setupAacPipeline=function(){var a={};this.transmuxPipeline_=a,a.type="aac",a.metadataStream=new ti.MetadataStream,a.aacStream=new pi,a.audioTimestampRolloverStream=new ti.TimestampRolloverStream("audio"),a.timedMetadataTimestampRolloverStream=new ti.TimestampRolloverStream("timed-metadata"),a.adtsStream=new k,a.coalesceStream=new hi(t,a.metadataStream),a.headOfPipeline=a.aacStream,a.aacStream.pipe(a.audioTimestampRolloverStream).pipe(a.adtsStream),a.aacStream.pipe(a.timedMetadataTimestampRolloverStream).pipe(a.metadataStream).pipe(a.coalesceStream),a.metadataStream.on("timestamp",(function(t){a.aacStream.setTimestamp(t.timeStamp)})),a.aacStream.on("data",(function(r){"timed-metadata"!==r.type&&"audio"!==r.type||a.audioSegmentStream||(i=i||{timelineStartInfo:{baseMediaDecodeTime:n.baseMediaDecodeTime},codec:"adts",type:"audio"},a.coalesceStream.numberOfTracks++,a.audioSegmentStream=new oi(i,t),a.audioSegmentStream.on("log",n.getLogTrigger_("audioSegmentStream")),a.audioSegmentStream.on("timingInfo",n.trigger.bind(n,"audioTimingInfo")),a.adtsStream.pipe(a.audioSegmentStream).pipe(a.coalesceStream),n.trigger("trackinfo",{hasAudio:!!i,hasVideo:!!e}))})),a.coalesceStream.on("data",this.trigger.bind(this,"data")),a.coalesceStream.on("done",this.trigger.bind(this,"done")),yi(this,a)},this.setupTsPipeline=function(){var a={};this.transmuxPipeline_=a,a.type="ts",a.metadataStream=new ti.MetadataStream,a.packetStream=new ti.TransportPacketStream,a.parseStream=new ti.TransportParseStream,a.elementaryStream=new ti.ElementaryStream,a.timestampRolloverStream=new ti.TimestampRolloverStream,a.adtsStream=new k,a.h264Stream=new ci,a.captionStream=new ti.CaptionStream(t),a.coalesceStream=new hi(t,a.metadataStream),a.headOfPipeline=a.packetStream,a.packetStream.pipe(a.parseStream).pipe(a.elementaryStream).pipe(a.timestampRolloverStream),a.timestampRolloverStream.pipe(a.h264Stream),a.timestampRolloverStream.pipe(a.adtsStream),a.timestampRolloverStream.pipe(a.metadataStream).pipe(a.coalesceStream),a.h264Stream.pipe(a.captionStream).pipe(a.coalesceStream),a.elementaryStream.on("data",(function(r){var s;if("metadata"===r.type){for(s=r.tracks.length;s--;)e||"video"!==r.tracks[s].type?i||"audio"!==r.tracks[s].type||((i=r.tracks[s]).timelineStartInfo.baseMediaDecodeTime=n.baseMediaDecodeTime):(e=r.tracks[s]).timelineStartInfo.baseMediaDecodeTime=n.baseMediaDecodeTime;e&&!a.videoSegmentStream&&(a.coalesceStream.numberOfTracks++,a.videoSegmentStream=new si(e,t),a.videoSegmentStream.on("log",n.getLogTrigger_("videoSegmentStream")),a.videoSegmentStream.on("timelineStartInfo",(function(e){i&&!t.keepOriginalTimestamps&&(i.timelineStartInfo=e,a.audioSegmentStream.setEarliestDts(e.dts-n.baseMediaDecodeTime))})),a.videoSegmentStream.on("processedGopsInfo",n.trigger.bind(n,"gopInfo")),a.videoSegmentStream.on("segmentTimingInfo",n.trigger.bind(n,"videoSegmentTimingInfo")),a.videoSegmentStream.on("baseMediaDecodeTime",(function(t){i&&a.audioSegmentStream.setVideoBaseMediaDecodeTime(t)})),a.videoSegmentStream.on("timingInfo",n.trigger.bind(n,"videoTimingInfo")),a.h264Stream.pipe(a.videoSegmentStream).pipe(a.coalesceStream)),i&&!a.audioSegmentStream&&(a.coalesceStream.numberOfTracks++,a.audioSegmentStream=new oi(i,t),a.audioSegmentStream.on("log",n.getLogTrigger_("audioSegmentStream")),a.audioSegmentStream.on("timingInfo",n.trigger.bind(n,"audioTimingInfo")),a.audioSegmentStream.on("segmentTimingInfo",n.trigger.bind(n,"audioSegmentTimingInfo")),a.adtsStream.pipe(a.audioSegmentStream).pipe(a.coalesceStream)),n.trigger("trackinfo",{hasAudio:!!i,hasVideo:!!e})}})),a.coalesceStream.on("data",this.trigger.bind(this,"data")),a.coalesceStream.on("id3Frame",(function(t){t.dispatchType=a.metadataStream.dispatchType,n.trigger("id3Frame",t)})),a.coalesceStream.on("caption",this.trigger.bind(this,"caption")),a.coalesceStream.on("done",this.trigger.bind(this,"done")),yi(this,a)},this.setBaseMediaDecodeTime=function(n){var a=this.transmuxPipeline_;t.keepOriginalTimestamps||(this.baseMediaDecodeTime=n),i&&(i.timelineStartInfo.dts=void 0,i.timelineStartInfo.pts=void 0,be(i),a.audioTimestampRolloverStream&&a.audioTimestampRolloverStream.discontinuity()),e&&(a.videoSegmentStream&&(a.videoSegmentStream.gopCache_=[]),e.timelineStartInfo.dts=void 0,e.timelineStartInfo.pts=void 0,be(e),a.captionStream.reset()),a.timestampRolloverStream&&a.timestampRolloverStream.discontinuity()},this.setAudioAppendStart=function(t){i&&this.transmuxPipeline_.audioSegmentStream.setAudioAppendStart(t)},this.setRemux=function(e){var i=this.transmuxPipeline_;t.remux=e,i&&i.coalesceStream&&i.coalesceStream.setRemux(e)},this.alignGopsWith=function(t){e&&this.transmuxPipeline_.videoSegmentStream&&this.transmuxPipeline_.videoSegmentStream.alignGopsWith(t)},this.getLogTrigger_=function(t){var e=this;return function(i){i.stream=t,e.trigger("log",i)}},this.push=function(t){if(a){var e=fi(t);e&&"aac"!==this.transmuxPipeline_.type?this.setupAacPipeline():e||"ts"===this.transmuxPipeline_.type||this.setupTsPipeline(),a=!1}this.transmuxPipeline_.headOfPipeline.push(t)},this.flush=function(){a=!0,this.transmuxPipeline_.headOfPipeline.flush()},this.endTimeline=function(){this.transmuxPipeline_.headOfPipeline.endTimeline()},this.reset=function(){this.transmuxPipeline_.headOfPipeline&&this.transmuxPipeline_.headOfPipeline.reset()},this.resetCaptions=function(){this.transmuxPipeline_.captionStream&&this.transmuxPipeline_.captionStream.reset()}}).prototype=new u;var Si,Ti,wi,_i={Transmuxer:di,VideoSegmentStream:si,AudioSegmentStream:oi,AUDIO_PROPERTIES:ui,VIDEO_PROPERTIES:li,generateSegmentTimingInfo:vi},ki=gt.getUint64,Ui=gt.getUint64,Ai=function(t){return new Date(1e3*t-20828448e5)},Di=function(t){var e,i,n=new DataView(t.buffer,t.byteOffset,t.byteLength),a=[];for(e=0;e+4<t.length;e+=i)if(i=n.getUint32(e),e+=4,i<=0)a.push("<span style='color:red;'>MALFORMED DATA</span>");else switch(31&t[e]){case 1:a.push("slice_layer_without_partitioning_rbsp");break;case 5:a.push("slice_layer_without_partitioning_rbsp_idr");break;case 6:a.push("sei_rbsp");break;case 7:a.push("seq_parameter_set_rbsp");break;case 8:a.push("pic_parameter_set_rbsp");break;case 9:a.push("access_unit_delimiter_rbsp");break;default:a.push("UNKNOWN NAL - "+t[e]&31)}return a},Ci={avc1:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength);return{dataReferenceIndex:e.getUint16(6),width:e.getUint16(24),height:e.getUint16(26),horizresolution:e.getUint16(28)+e.getUint16(30)/16,vertresolution:e.getUint16(32)+e.getUint16(34)/16,frameCount:e.getUint16(40),depth:e.getUint16(74),config:Si(t.subarray(78,t.byteLength))}},avcC:function(t){var e,i,n,a,r=new DataView(t.buffer,t.byteOffset,t.byteLength),s={configurationVersion:t[0],avcProfileIndication:t[1],profileCompatibility:t[2],avcLevelIndication:t[3],lengthSizeMinusOne:3&t[4],sps:[],pps:[]},o=31&t[5];for(n=6,a=0;a<o;a++)i=r.getUint16(n),n+=2,s.sps.push(new Uint8Array(t.subarray(n,n+i))),n+=i;for(e=t[n],n++,a=0;a<e;a++)i=r.getUint16(n),n+=2,s.pps.push(new Uint8Array(t.subarray(n,n+i))),n+=i;return s},btrt:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength);return{bufferSizeDB:e.getUint32(0),maxBitrate:e.getUint32(4),avgBitrate:e.getUint32(8)}},edts:function(t){return{boxes:Si(t)}},elst:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:i.getUint8(0),flags:new Uint8Array(t.subarray(1,4)),edits:[]},a=i.getUint32(4);for(e=8;a;a--)0===n.version?(n.edits.push({segmentDuration:i.getUint32(e),mediaTime:i.getInt32(e+4),mediaRate:i.getUint16(e+8)+i.getUint16(e+10)/65536}),e+=12):(n.edits.push({segmentDuration:Ui(t.subarray(e)),mediaTime:Ui(t.subarray(e+8)),mediaRate:i.getUint16(e+16)+i.getUint16(e+18)/65536}),e+=20);return n},esds:function(t){return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),esId:t[6]<<8|t[7],streamPriority:31&t[8],decoderConfig:{objectProfileIndication:t[11],streamType:t[12]>>>2&63,bufferSize:t[13]<<16|t[14]<<8|t[15],maxBitrate:t[16]<<24|t[17]<<16|t[18]<<8|t[19],avgBitrate:t[20]<<24|t[21]<<16|t[22]<<8|t[23],decoderConfigDescriptor:{tag:t[24],length:t[25],audioObjectType:t[26]>>>3&31,samplingFrequencyIndex:(7&t[26])<<1|t[27]>>>7&1,channelConfiguration:t[27]>>>3&15}}}},ftyp:function(t){for(var e=new DataView(t.buffer,t.byteOffset,t.byteLength),i={majorBrand:At(t.subarray(0,4)),minorVersion:e.getUint32(4),compatibleBrands:[]},n=8;n<t.byteLength;)i.compatibleBrands.push(At(t.subarray(n,n+4))),n+=4;return i},dinf:function(t){return{boxes:Si(t)}},dref:function(t){return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),dataReferences:Si(t.subarray(8))}},hdlr:function(t){var e={version:new DataView(t.buffer,t.byteOffset,t.byteLength).getUint8(0),flags:new Uint8Array(t.subarray(1,4)),handlerType:At(t.subarray(8,12)),name:""},i=8;for(i=24;i<t.byteLength;i++){if(0===t[i]){i++;break}e.name+=String.fromCharCode(t[i])}return e.name=decodeURIComponent(escape(e.name)),e},mdat:function(t){return{byteLength:t.byteLength,nals:Di(t)}},mdhd:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n=4,a={version:i.getUint8(0),flags:new Uint8Array(t.subarray(1,4)),language:""};return 1===a.version?(n+=4,a.creationTime=Ai(i.getUint32(n)),n+=8,a.modificationTime=Ai(i.getUint32(n)),n+=4,a.timescale=i.getUint32(n),n+=8,a.duration=i.getUint32(n)):(a.creationTime=Ai(i.getUint32(n)),n+=4,a.modificationTime=Ai(i.getUint32(n)),n+=4,a.timescale=i.getUint32(n),n+=4,a.duration=i.getUint32(n)),n+=4,e=i.getUint16(n),a.language+=String.fromCharCode(96+(e>>10)),a.language+=String.fromCharCode(96+((992&e)>>5)),a.language+=String.fromCharCode(96+(31&e)),a},mdia:function(t){return{boxes:Si(t)}},mfhd:function(t){return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),sequenceNumber:t[4]<<24|t[5]<<16|t[6]<<8|t[7]}},minf:function(t){return{boxes:Si(t)}},mp4a:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength),i={dataReferenceIndex:e.getUint16(6),channelcount:e.getUint16(16),samplesize:e.getUint16(18),samplerate:e.getUint16(24)+e.getUint16(26)/65536};return t.byteLength>28&&(i.streamDescriptor=Si(t.subarray(28))[0]),i},moof:function(t){return{boxes:Si(t)}},moov:function(t){return{boxes:Si(t)}},mvex:function(t){return{boxes:Si(t)}},mvhd:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength),i=4,n={version:e.getUint8(0),flags:new Uint8Array(t.subarray(1,4))};return 1===n.version?(i+=4,n.creationTime=Ai(e.getUint32(i)),i+=8,n.modificationTime=Ai(e.getUint32(i)),i+=4,n.timescale=e.getUint32(i),i+=8,n.duration=e.getUint32(i)):(n.creationTime=Ai(e.getUint32(i)),i+=4,n.modificationTime=Ai(e.getUint32(i)),i+=4,n.timescale=e.getUint32(i),i+=4,n.duration=e.getUint32(i)),i+=4,n.rate=e.getUint16(i)+e.getUint16(i+2)/16,i+=4,n.volume=e.getUint8(i)+e.getUint8(i+1)/8,i+=2,i+=2,i+=8,n.matrix=new Uint32Array(t.subarray(i,i+36)),i+=36,i+=24,n.nextTrackId=e.getUint32(i),n},pdin:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength);return{version:e.getUint8(0),flags:new Uint8Array(t.subarray(1,4)),rate:e.getUint32(4),initialDelay:e.getUint32(8)}},sdtp:function(t){var e,i={version:t[0],flags:new Uint8Array(t.subarray(1,4)),samples:[]};for(e=4;e<t.byteLength;e++)i.samples.push({dependsOn:(48&t[e])>>4,isDependedOn:(12&t[e])>>2,hasRedundancy:3&t[e]});return i},sidx:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength),i={version:t[0],flags:new Uint8Array(t.subarray(1,4)),references:[],referenceId:e.getUint32(4),timescale:e.getUint32(8)},n=12;0===i.version?(i.earliestPresentationTime=e.getUint32(n),i.firstOffset=e.getUint32(n+4),n+=8):(i.earliestPresentationTime=ki(t.subarray(n)),i.firstOffset=ki(t.subarray(n+8)),n+=16),n+=2;var a=e.getUint16(n);for(n+=2;a>0;n+=12,a--)i.references.push({referenceType:(128&t[n])>>>7,referencedSize:2147483647&e.getUint32(n),subsegmentDuration:e.getUint32(n+4),startsWithSap:!!(128&t[n+8]),sapType:(112&t[n+8])>>>4,sapDeltaTime:268435455&e.getUint32(n+8)});return i},smhd:function(t){return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),balance:t[4]+t[5]/256}},stbl:function(t){return{boxes:Si(t)}},ctts:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:i.getUint8(0),flags:new Uint8Array(t.subarray(1,4)),compositionOffsets:[]},a=i.getUint32(4);for(e=8;a;e+=8,a--)n.compositionOffsets.push({sampleCount:i.getUint32(e),sampleOffset:i[0===n.version?"getUint32":"getInt32"](e+4)});return n},stss:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:i.getUint8(0),flags:new Uint8Array(t.subarray(1,4)),syncSamples:[]},a=i.getUint32(4);for(e=8;a;e+=4,a--)n.syncSamples.push(i.getUint32(e));return n},stco:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:t[0],flags:new Uint8Array(t.subarray(1,4)),chunkOffsets:[]},a=i.getUint32(4);for(e=8;a;e+=4,a--)n.chunkOffsets.push(i.getUint32(e));return n},stsc:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n=i.getUint32(4),a={version:t[0],flags:new Uint8Array(t.subarray(1,4)),sampleToChunks:[]};for(e=8;n;e+=12,n--)a.sampleToChunks.push({firstChunk:i.getUint32(e),samplesPerChunk:i.getUint32(e+4),sampleDescriptionIndex:i.getUint32(e+8)});return a},stsd:function(t){return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),sampleDescriptions:Si(t.subarray(8))}},stsz:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:t[0],flags:new Uint8Array(t.subarray(1,4)),sampleSize:i.getUint32(4),entries:[]};for(e=12;e<t.byteLength;e+=4)n.entries.push(i.getUint32(e));return n},stts:function(t){var e,i=new DataView(t.buffer,t.byteOffset,t.byteLength),n={version:t[0],flags:new Uint8Array(t.subarray(1,4)),timeToSamples:[]},a=i.getUint32(4);for(e=8;a;e+=8,a--)n.timeToSamples.push({sampleCount:i.getUint32(e),sampleDelta:i.getUint32(e+4)});return n},styp:function(t){return Ci.ftyp(t)},tfdt:zt,tfhd:Mt,tkhd:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength),i=4,n={version:e.getUint8(0),flags:new Uint8Array(t.subarray(1,4))};return 1===n.version?(i+=4,n.creationTime=Ai(e.getUint32(i)),i+=8,n.modificationTime=Ai(e.getUint32(i)),i+=4,n.trackId=e.getUint32(i),i+=4,i+=8,n.duration=e.getUint32(i)):(n.creationTime=Ai(e.getUint32(i)),i+=4,n.modificationTime=Ai(e.getUint32(i)),i+=4,n.trackId=e.getUint32(i),i+=4,i+=4,n.duration=e.getUint32(i)),i+=4,i+=8,n.layer=e.getUint16(i),i+=2,n.alternateGroup=e.getUint16(i),i+=2,n.volume=e.getUint8(i)+e.getUint8(i+1)/8,i+=2,i+=2,n.matrix=new Uint32Array(t.subarray(i,i+36)),i+=36,n.width=e.getUint16(i)+e.getUint16(i+2)/65536,i+=4,n.height=e.getUint16(i)+e.getUint16(i+2)/65536,n},traf:function(t){return{boxes:Si(t)}},trak:function(t){return{boxes:Si(t)}},trex:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength);return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),trackId:e.getUint32(4),defaultSampleDescriptionIndex:e.getUint32(8),defaultSampleDuration:e.getUint32(12),defaultSampleSize:e.getUint32(16),sampleDependsOn:3&t[20],sampleIsDependedOn:(192&t[21])>>6,sampleHasRedundancy:(48&t[21])>>4,samplePaddingValue:(14&t[21])>>1,sampleIsDifferenceSample:!!(1&t[21]),sampleDegradationPriority:e.getUint16(22)}},trun:Bt,"url ":function(t){return{version:t[0],flags:new Uint8Array(t.subarray(1,4))}},vmhd:function(t){var e=new DataView(t.buffer,t.byteOffset,t.byteLength);return{version:t[0],flags:new Uint8Array(t.subarray(1,4)),graphicsmode:e.getUint16(4),opcolor:new Uint16Array([e.getUint16(6),e.getUint16(8),e.getUint16(10)])}}},Pi={inspect:Si=function(t){for(var e,i,n,a,r,s=0,o=[],d=new ArrayBuffer(t.length),h=new Uint8Array(d),p=0;p<t.length;++p)h[p]=t[p];for(e=new DataView(d);s<t.byteLength;)i=e.getUint32(s),n=At(t.subarray(s+4,s+8)),a=i>1?s+i:t.byteLength,(r=(Ci[n]||function(t){return{data:t}})(t.subarray(s+8,a))).size=i,r.type=n,o.push(r),s=a;return o},textify:Ti=function(t,e){var i;return e=e||0,i=new Array(2*e+1).join(" "),t.map((function(t,n){return i+t.type+"\n"+Object.keys(t).filter((function(t){return"type"!==t&&"boxes"!==t})).map((function(e){var n=i+"  "+e+": ",a=t[e];if(a instanceof Uint8Array||a instanceof Uint32Array){var r=Array.prototype.slice.call(new Uint8Array(a.buffer,a.byteOffset,a.byteLength)).map((function(t){return" "+("00"+t.toString(16)).slice(-2)})).join("").match(/.{1,24}/g);return r?1===r.length?n+"<"+r.join("").slice(1)+">":n+"<\n"+r.map((function(t){return i+"  "+t})).join("\n")+"\n"+i+"  >":n+"<>"}return n+JSON.stringify(a,null,2).split("\n").map((function(t,e){return 0===e?t:i+"  "+t})).join("\n")})).join("\n")+(t.boxes?"\n"+Ti(t.boxes,e+1):"")})).join("\n")},parseType:At,findBox:Ct,parseTraf:Ci.traf,parseTfdt:Ci.tfdt,parseHdlr:Ci.hdlr,parseTfhd:Ci.tfhd,parseTrun:Ci.trun,parseSidx:Ci.sidx},xi=Pi.parseTrun,Ii=te.findBox,Li=function(t){var e=Ii(t,["moof","traf"]),i=Ii(t,["mdat"]),n=[];return i.forEach((function(t,i){var a=e[i];n.push({mdat:t,traf:a})})),n},Oi=function(t,e,n){var a=e,r=n.defaultSampleDuration||0,s=n.defaultSampleSize||0,o=n.trackId,d=[];return t.forEach((function(t){var e=xi(t).samples;e.forEach((function(t){void 0===t.duration&&(t.duration=r),void 0===t.size&&(t.size=s),t.trackId=o,t.dts=a,void 0===t.compositionTimeOffset&&(t.compositionTimeOffset=0),"bigint"==typeof a?(t.pts=a+i.default.BigInt(t.compositionTimeOffset),a+=i.default.BigInt(t.duration)):(t.pts=a+t.compositionTimeOffset,a+=t.duration)})),d=d.concat(e)})),d},Ei=ke,Mi=Be.CaptionStream,Ri=Li,Bi=Oi,Ni=function(t,e){for(var i=t,n=0;n<e.length;n++){var a=e[n];if(i<a.size)return a;i-=a.size}return null},Fi=function(t,e){var i={};return Ri(t).forEach((function(t){var n,a=t.mdat,r=t.traf,s=Ct(r,["tfhd"]),o=Mt(s[0]),d=o.trackId,h=Ct(r,["tfdt"]),p=h.length>0?zt(h[0]).baseMediaDecodeTime:0,u=Ct(r,["trun"]);e===d&&u.length>0&&(n=function(t,e,i){var n,a,r,s,o=new DataView(t.buffer,t.byteOffset,t.byteLength),d={logs:[],seiNals:[]};for(a=0;a+4<t.length;a+=r)if(r=o.getUint32(a),a+=4,!(r<=0))switch(31&t[a]){case 6:var h=t.subarray(a+1,a+1+r),p=Ni(a,e);if(n={nalUnitType:"sei_rbsp",size:r,data:h,escapedRBSP:Ei(h),trackId:i},p)n.pts=p.pts,n.dts=p.dts,s=p;else{if(!s){d.logs.push({level:"warn",message:"We've encountered a nal unit without data at "+a+" for trackId "+i+". See mux.js#223."});break}n.pts=s.pts,n.dts=s.dts}d.seiNals.push(n)}return d}(a,Bi(u,p,o),d),i[d]||(i[d]={seiNals:[],logs:[]}),i[d].seiNals=i[d].seiNals.concat(n.seiNals),i[d].logs=i[d].logs.concat(n.logs))})),i},zi=Pi.parseTfdt,Vi=te.getTimescaleFromMediaHeader,Gi=Oi,Wi=Li,ji={generator:kt,probe:te,Transmuxer:_i.Transmuxer,AudioSegmentStream:_i.AudioSegmentStream,VideoSegmentStream:_i.VideoSegmentStream,CaptionParser:function(){var t,e,i,n,a,r,s=!1;this.isInitialized=function(){return s},this.init=function(e){t=new Mi,s=!0,r=!!e&&e.isPartial,t.on("data",(function(t){t.startTime=t.startPts/n,t.endTime=t.endPts/n,a.captions.push(t),a.captionStreams[t.stream]=!0})),t.on("log",(function(t){a.logs.push(t)}))},this.isNewInit=function(t,e){return!(t&&0===t.length||e&&"object"==typeof e&&0===Object.keys(e).length)&&(i!==t[0]||n!==e[i])},this.parse=function(t,r,s){var o;if(!this.isInitialized())return null;if(!r||!s)return null;if(this.isNewInit(r,s))i=r[0],n=s[i];else if(null===i||!n)return e.push(t),null;for(;e.length>0;){var d=e.shift();this.parse(d,r,s)}return(o=function(t,e,i){if(null===e)return null;var n=Fi(t,e)[e]||{};return{seiNals:n.seiNals,logs:n.logs,timescale:i}}(t,i,n))&&o.logs&&(a.logs=a.logs.concat(o.logs)),null!==o&&o.seiNals?(this.pushNals(o.seiNals),this.flushStream(),a):a.logs.length?{logs:a.logs,captions:[],captionStreams:[]}:null},this.pushNals=function(e){if(!this.isInitialized()||!e||0===e.length)return null;e.forEach((function(e){t.push(e)}))},this.flushStream=function(){if(!this.isInitialized())return null;r?t.partialFlush():t.flush()},this.clearParsedCaptions=function(){a.captions=[],a.captionStreams={},a.logs=[]},this.resetCaptionStream=function(){if(!this.isInitialized())return null;t.reset()},this.clearAllCaptions=function(){this.clearParsedCaptions(),this.resetCaptionStream()},this.reset=function(){e=[],i=null,n=null,a?this.clearParsedCaptions():a={captions:[],captionStreams:{},logs:[]},this.resetCaptionStream()},this.reset()},WebVttParser:function(){var t=9e4;this.init=function(e){var i=Ct(e,["moov","trak","mdia","mdhd"])[0];i&&(t=Vi(i))},this.parseSegment=function(e){var i=[],n=Wi(e),a=0;return n.forEach((function(e){var n=e.mdat,r=e.traf,s=Ct(r,["tfdt"])[0],o=Ct(r,["tfhd"])[0],d=Ct(r,["trun"]);if(s){var h=zi(s);a=h.baseMediaDecodeTime}if(d.length&&o){var p=Gi(d,a,o),u=0;p.forEach((function(e){var a=new TextDecoder("utf-8"),r=n.slice(u,u+e.size);Ct(r,["vtte"])[0]?u+=e.size:(Ct(r,["vttc"]).forEach((function(n){var r,s,o=Ct(n,["payl"])[0],d=Ct(n,["sttg"])[0],h=e.pts/t,p=(e.pts+e.duration)/t;if(o)try{r=a.decode(o)}catch(t){console.error(t)}if(d)try{s=a.decode(d)}catch(t){console.error(t)}e.duration&&r&&i.push({cueText:r,start:h,end:p,settings:s})})),u+=e.size)}))}})),i}}};(wi=function(t,e){var i,n=0,a=16384,r=function(t,e){var i,n=t.position+e;n<t.bytes.byteLength||((i=new Uint8Array(2*n)).set(t.bytes.subarray(0,t.position),0),t.bytes=i,t.view=new DataView(t.bytes.buffer))},s=wi.widthBytes||new Uint8Array("width".length),o=wi.heightBytes||new Uint8Array("height".length),d=wi.videocodecidBytes||new Uint8Array("videocodecid".length);if(!wi.widthBytes){for(i=0;i<"width".length;i++)s[i]="width".charCodeAt(i);for(i=0;i<"height".length;i++)o[i]="height".charCodeAt(i);for(i=0;i<"videocodecid".length;i++)d[i]="videocodecid".charCodeAt(i);wi.widthBytes=s,wi.heightBytes=o,wi.videocodecidBytes=d}switch(this.keyFrame=!1,t){case wi.VIDEO_TAG:this.length=16,a*=6;break;case wi.AUDIO_TAG:this.length=13,this.keyFrame=!0;break;case wi.METADATA_TAG:this.length=29,this.keyFrame=!0;break;default:throw new Error("Unknown FLV tag type")}this.bytes=new Uint8Array(a),this.view=new DataView(this.bytes.buffer),this.bytes[0]=t,this.position=this.length,this.keyFrame=e,this.pts=0,this.dts=0,this.writeBytes=function(t,e,i){var n,a=e||0;n=a+(i=i||t.byteLength),r(this,i),this.bytes.set(t.subarray(a,n),this.position),this.position+=i,this.length=Math.max(this.length,this.position)},this.writeByte=function(t){r(this,1),this.bytes[this.position]=t,this.position++,this.length=Math.max(this.length,this.position)},this.writeShort=function(t){r(this,2),this.view.setUint16(this.position,t),this.position+=2,this.length=Math.max(this.length,this.position)},this.negIndex=function(t){return this.bytes[this.length-t]},this.nalUnitSize=function(){return 0===n?0:this.length-(n+4)},this.startNalUnit=function(){if(n>0)throw new Error("Attempted to create new NAL wihout closing the old one");n=this.length,this.length+=4,this.position=this.length},this.endNalUnit=function(t){var e,i;this.length===n+4?this.length-=4:n>0&&(e=n+4,i=this.length-e,this.position=n,this.view.setUint32(this.position,i),this.position=this.length,t&&t.push(this.bytes.subarray(e,e+i))),n=0},this.writeMetaDataDouble=function(t,e){var i;if(r(this,2+t.length+9),this.view.setUint16(this.position,t.length),this.position+=2,"width"===t)this.bytes.set(s,this.position),this.position+=5;else if("height"===t)this.bytes.set(o,this.position),this.position+=6;else if("videocodecid"===t)this.bytes.set(d,this.position),this.position+=12;else for(i=0;i<t.length;i++)this.bytes[this.position]=t.charCodeAt(i),this.position++;this.position++,this.view.setFloat64(this.position,e),this.position+=8,this.length=Math.max(this.length,this.position),++n},this.writeMetaDataBoolean=function(t,e){var i;for(r(this,2),this.view.setUint16(this.position,t.length),this.position+=2,i=0;i<t.length;i++)r(this,1),this.bytes[this.position]=t.charCodeAt(i),this.position++;r(this,2),this.view.setUint8(this.position,1),this.position++,this.view.setUint8(this.position,e?1:0),this.position++,this.length=Math.max(this.length,this.position),++n},this.finalize=function(){var t,i;switch(this.bytes[0]){case wi.VIDEO_TAG:this.bytes[11]=7|(this.keyFrame||e?16:32),this.bytes[12]=e?0:1,t=this.pts-this.dts,this.bytes[13]=(16711680&t)>>>16,this.bytes[14]=(65280&t)>>>8,this.bytes[15]=(255&t)>>>0;break;case wi.AUDIO_TAG:this.bytes[11]=175,this.bytes[12]=e?0:1;break;case wi.METADATA_TAG:this.position=11,this.view.setUint8(this.position,2),this.position++,this.view.setUint16(this.position,10),this.position+=2,this.bytes.set([111,110,77,101,116,97,68,97,116,97],this.position),this.position+=10,this.bytes[this.position]=8,this.position++,this.view.setUint32(this.position,n),this.position=this.length,this.bytes.set([0,0,9],this.position),this.position+=3,this.length=this.position}return i=this.length-11,this.bytes[1]=(16711680&i)>>>16,this.bytes[2]=(65280&i)>>>8,this.bytes[3]=(255&i)>>>0,this.bytes[4]=(16711680&this.dts)>>>16,this.bytes[5]=(65280&this.dts)>>>8,this.bytes[6]=(255&this.dts)>>>0,this.bytes[7]=(4278190080&this.dts)>>>24,this.bytes[8]=0,this.bytes[9]=0,this.bytes[10]=0,r(this,4),this.view.setUint32(this.length,this.length),this.length+=4,this.position+=4,this.bytes=this.bytes.subarray(0,this.length),this.frameTime=wi.frameTime(this.bytes),this}}).AUDIO_TAG=8,wi.VIDEO_TAG=9,wi.METADATA_TAG=18,wi.isAudioFrame=function(t){return wi.AUDIO_TAG===t[0]},wi.isVideoFrame=function(t){return wi.VIDEO_TAG===t[0]},wi.isMetaData=function(t){return wi.METADATA_TAG===t[0]},wi.isKeyFrame=function(t){return wi.isVideoFrame(t)?23===t[11]:!!wi.isAudioFrame(t)||!!wi.isMetaData(t)},wi.frameTime=function(t){var e=t[4]<<16;return e|=t[5]<<8,e|=t[6]<<0,e|=t[7]<<24};var qi=wi,Hi=function t(e){this.numberOfTracks=0,this.metadataStream=e.metadataStream,this.videoTags=[],this.audioTags=[],this.videoTrack=null,this.audioTrack=null,this.pendingCaptions=[],this.pendingMetadata=[],this.pendingTracks=0,this.processedTracks=0,t.prototype.init.call(this),this.push=function(t){return t.content||t.text?this.pendingCaptions.push(t):t.frames?this.pendingMetadata.push(t):("video"===t.track.type&&(this.videoTrack=t.track,this.videoTags=t.tags,this.pendingTracks++),void("audio"===t.track.type&&(this.audioTrack=t.track,this.audioTags=t.tags,this.pendingTracks++)))}};(Hi.prototype=new u).flush=function(t){var e,i,n,a,r={tags:{},captions:[],captionStreams:{},metadata:[]};if(this.pendingTracks<this.numberOfTracks){if("VideoSegmentStream"!==t&&"AudioSegmentStream"!==t)return;if(0===this.pendingTracks&&(this.processedTracks++,this.processedTracks<this.numberOfTracks))return}if(this.processedTracks+=this.pendingTracks,this.pendingTracks=0,!(this.processedTracks<this.numberOfTracks)){for(this.videoTrack?a=this.videoTrack.timelineStartInfo.pts:this.audioTrack&&(a=this.audioTrack.timelineStartInfo.pts),r.tags.videoTags=this.videoTags,r.tags.audioTags=this.audioTags,n=0;n<this.pendingCaptions.length;n++)(i=this.pendingCaptions[n]).startTime=i.startPts-a,i.startTime/=9e4,i.endTime=i.endPts-a,i.endTime/=9e4,r.captionStreams[i.stream]=!0,r.captions.push(i);for(n=0;n<this.pendingMetadata.length;n++)(e=this.pendingMetadata[n]).cueTime=e.pts-a,e.cueTime/=9e4,r.metadata.push(e);r.metadata.dispatchType=this.metadataStream.dispatchType,this.videoTrack=null,this.audioTrack=null,this.videoTags=[],this.audioTags=[],this.pendingCaptions.length=0,this.pendingMetadata.length=0,this.pendingTracks=0,this.processedTracks=0,this.trigger("data",r),this.trigger("done")}};var Yi,Xi,Ki,$i,Zi,Ji,Qi=Hi,tn=function(){var t=this;this.list=[],this.push=function(t){this.list.push({bytes:t.bytes,dts:t.dts,pts:t.pts,keyFrame:t.keyFrame,metaDataTag:t.metaDataTag})},Object.defineProperty(this,"length",{get:function(){return t.list.length}})},en=lt.H264Stream;$i=function(t,e){"number"==typeof e.pts&&(void 0===t.timelineStartInfo.pts?t.timelineStartInfo.pts=e.pts:t.timelineStartInfo.pts=Math.min(t.timelineStartInfo.pts,e.pts)),"number"==typeof e.dts&&(void 0===t.timelineStartInfo.dts?t.timelineStartInfo.dts=e.dts:t.timelineStartInfo.dts=Math.min(t.timelineStartInfo.dts,e.dts))},Zi=function(t,e){var i=new qi(qi.METADATA_TAG);return i.dts=e,i.pts=e,i.writeMetaDataDouble("videocodecid",7),i.writeMetaDataDouble("width",t.width),i.writeMetaDataDouble("height",t.height),i},Ji=function(t,e){var i,n=new qi(qi.VIDEO_TAG,!0);for(n.dts=e,n.pts=e,n.writeByte(1),n.writeByte(t.profileIdc),n.writeByte(t.profileCompatibility),n.writeByte(t.levelIdc),n.writeByte(255),n.writeByte(225),n.writeShort(t.sps[0].length),n.writeBytes(t.sps[0]),n.writeByte(t.pps.length),i=0;i<t.pps.length;++i)n.writeShort(t.pps[i].length),n.writeBytes(t.pps[i]);return n},(Ki=function(t){var e,i=[],n=[];Ki.prototype.init.call(this),this.push=function(e){$i(t,e),t&&(t.audioobjecttype=e.audioobjecttype,t.channelcount=e.channelcount,t.samplerate=e.samplerate,t.samplingfrequencyindex=e.samplingfrequencyindex,t.samplesize=e.samplesize,t.extraData=t.audioobjecttype<<11|t.samplingfrequencyindex<<7|t.channelcount<<3),e.pts=Math.round(e.pts/90),e.dts=Math.round(e.dts/90),i.push(e)},this.flush=function(){var a,r,s,o=new tn;if(0!==i.length){for(s=-1/0;i.length;)a=i.shift(),n.length&&a.pts>=n[0]&&(s=n.shift(),this.writeMetaDataTags(o,s)),(t.extraData!==e||a.pts-s>=1e3)&&(this.writeMetaDataTags(o,a.pts),e=t.extraData,s=a.pts),(r=new qi(qi.AUDIO_TAG)).pts=a.pts,r.dts=a.dts,r.writeBytes(a.data),o.push(r.finalize());n.length=0,e=null,this.trigger("data",{track:t,tags:o.list}),this.trigger("done","AudioSegmentStream")}else this.trigger("done","AudioSegmentStream")},this.writeMetaDataTags=function(e,i){var n;(n=new qi(qi.METADATA_TAG)).pts=i,n.dts=i,n.writeMetaDataDouble("audiocodecid",10),n.writeMetaDataBoolean("stereo",2===t.channelcount),n.writeMetaDataDouble("audiosamplerate",t.samplerate),n.writeMetaDataDouble("audiosamplesize",16),e.push(n.finalize()),(n=new qi(qi.AUDIO_TAG,!0)).pts=i,n.dts=i,n.view.setUint16(n.position,t.extraData),n.position+=2,n.length=Math.max(n.length,n.position),e.push(n.finalize())},this.onVideoKeyFrame=function(t){n.push(t)}}).prototype=new u,(Xi=function(t){var e,i,n=[];Xi.prototype.init.call(this),this.finishFrame=function(n,a){if(a){if(e&&t&&t.newMetadata&&(a.keyFrame||0===n.length)){var r=Zi(e,a.dts).finalize(),s=Ji(t,a.dts).finalize();r.metaDataTag=s.metaDataTag=!0,n.push(r),n.push(s),t.newMetadata=!1,this.trigger("keyframe",a.dts)}a.endNalUnit(),n.push(a.finalize()),i=null}},this.push=function(e){$i(t,e),e.pts=Math.round(e.pts/90),e.dts=Math.round(e.dts/90),n.push(e)},this.flush=function(){for(var a,r=new tn;n.length&&"access_unit_delimiter_rbsp"!==n[0].nalUnitType;)n.shift();if(0!==n.length){for(;n.length;)"seq_parameter_set_rbsp"===(a=n.shift()).nalUnitType?(t.newMetadata=!0,e=a.config,t.width=e.width,t.height=e.height,t.sps=[a.data],t.profileIdc=e.profileIdc,t.levelIdc=e.levelIdc,t.profileCompatibility=e.profileCompatibility,i.endNalUnit()):"pic_parameter_set_rbsp"===a.nalUnitType?(t.newMetadata=!0,t.pps=[a.data],i.endNalUnit()):"access_unit_delimiter_rbsp"===a.nalUnitType?(i&&this.finishFrame(r,i),(i=new qi(qi.VIDEO_TAG)).pts=a.pts,i.dts=a.dts):("slice_layer_without_partitioning_rbsp_idr"===a.nalUnitType&&(i.keyFrame=!0),i.endNalUnit()),i.startNalUnit(),i.writeBytes(a.data);i&&this.finishFrame(r,i),this.trigger("data",{track:t,tags:r.list}),this.trigger("done","VideoSegmentStream")}else this.trigger("done","VideoSegmentStream")}}).prototype=new u,(Yi=function(t){var e,i,n,a,r,s,o,d,h,p,u,l,c=this;Yi.prototype.init.call(this),t=t||{},this.metadataStream=new ti.MetadataStream,t.metadataStream=this.metadataStream,e=new ti.TransportPacketStream,i=new ti.TransportParseStream,n=new ti.ElementaryStream,a=new ti.TimestampRolloverStream("video"),r=new ti.TimestampRolloverStream("audio"),s=new ti.TimestampRolloverStream("timed-metadata"),o=new k,d=new en,l=new Qi(t),e.pipe(i).pipe(n),n.pipe(a).pipe(d),n.pipe(r).pipe(o),n.pipe(s).pipe(this.metadataStream).pipe(l),u=new ti.CaptionStream(t),d.pipe(u).pipe(l),n.on("data",(function(t){var e,i,n;if("metadata"===t.type){for(e=t.tracks.length;e--;)"video"===t.tracks[e].type?i=t.tracks[e]:"audio"===t.tracks[e].type&&(n=t.tracks[e]);i&&!h&&(l.numberOfTracks++,h=new Xi(i),d.pipe(h).pipe(l)),n&&!p&&(l.numberOfTracks++,p=new Ki(n),o.pipe(p).pipe(l),h&&h.on("keyframe",p.onVideoKeyFrame))}})),this.push=function(t){e.push(t)},this.flush=function(){e.flush()},this.resetCaptions=function(){u.reset()},l.on("data",(function(t){c.trigger("data",t)})),l.on("done",(function(){c.trigger("done")}))}).prototype=new u;var nn=function(t,e,i){var n,a,r,s=new Uint8Array(9),o=new DataView(s.buffer);return t=t||0,e=void 0===e||e,i=void 0===i||i,o.setUint8(0,70),o.setUint8(1,76),o.setUint8(2,86),o.setUint8(3,1),o.setUint8(4,(e?4:0)|(i?1:0)),o.setUint32(5,s.byteLength),t<=0?((a=new Uint8Array(s.byteLength+4)).set(s),a.set([0,0,0,0],s.byteLength),a):((n=new qi(qi.METADATA_TAG)).pts=n.dts=0,n.writeMetaDataDouble("duration",t),r=n.finalize().length,(a=new Uint8Array(s.byteLength+r)).set(s),a.set(o.byteLength,r),a)},an={tag:qi,Transmuxer:Yi,getFlvHeader:nn},rn=ti,sn=f,on=function t(e,i){var n=[],a=0,r=0,s=0,o=1/0,d=null,h=null;i=i||{},t.prototype.init.call(this),this.push=function(t){Se(e,t),e&&ui.forEach((function(i){e[i]=t[i]})),n.push(t)},this.setEarliestDts=function(t){r=t},this.setVideoBaseMediaDecodeTime=function(t){o=t},this.setAudioAppendStart=function(t){s=t},this.processFrames_=function(){var t,p,u,l,c;0!==n.length&&0!==(t=fe(n,e,r)).length&&(e.baseMediaDecodeTime=ve(e,i.keepOriginalTimestamps),ce(e,t,s,o),e.samples=ge(t),u=kt.mdat(me(t)),n=[],p=kt.moof(a,[e]),a++,e.initSegment=kt.initSegment([e]),(l=new Uint8Array(p.byteLength+u.byteLength)).set(p),l.set(u,p.byteLength),be(e),null===d&&(h=d=t[0].pts),h+=t.length*(1024*sn/e.samplerate),c={start:d},this.trigger("timingInfo",c),this.trigger("data",{track:e,boxes:l}))},this.flush=function(){this.processFrames_(),this.trigger("timingInfo",{start:d,end:h}),this.resetTiming_(),this.trigger("done","AudioSegmentStream")},this.partialFlush=function(){this.processFrames_(),this.trigger("partialdone","AudioSegmentStream")},this.endTimeline=function(){this.flush(),this.trigger("endedtimeline","AudioSegmentStream")},this.resetTiming_=function(){be(e),d=null,h=null},this.reset=function(){this.resetTiming_(),n=[],this.trigger("reset")}};on.prototype=new u;var dn=on,hn=function t(e,i){var n,a,r,s=0,o=[],d=[],h=null,p=null,u=!0;i=i||{},t.prototype.init.call(this),this.push=function(t){Se(e,t),void 0===e.timelineStartInfo.dts&&(e.timelineStartInfo.dts=t.dts),"seq_parameter_set_rbsp"!==t.nalUnitType||n||(n=t.config,e.sps=[t.data],li.forEach((function(t){e[t]=n[t]}),this)),"pic_parameter_set_rbsp"!==t.nalUnitType||a||(a=t.data,e.pps=[t.data]),o.push(t)},this.processNals_=function(t){var n;for(o=d.concat(o);o.length&&"access_unit_delimiter_rbsp"!==o[0].nalUnitType;)o.shift();if(0!==o.length){var a=ie(o);if(a.length)if(d=a[a.length-1],t&&(a.pop(),a.duration-=d.duration,a.nalCount-=d.length,a.byteLength-=d.byteLength),a.length){if(this.trigger("timelineStartInfo",e.timelineStartInfo),u){if(!(r=ne(a))[0][0].keyFrame){if(!(r=ae(r))[0][0].keyFrame)return o=[].concat.apply([],a).concat(d),void(d=[]);(a=[].concat.apply([],r)).duration=r.duration}u=!1}for(null===h&&(h=a[0].pts,p=h),p+=a.duration,this.trigger("timingInfo",{start:h,end:p}),n=0;n<a.length;n++){var l=a[n];e.samples=oe(l);var c=kt.mdat(de(l));be(e),Se(e,l),e.baseMediaDecodeTime=ve(e,i.keepOriginalTimestamps);var f=kt.moof(s,[e]);s++,e.initSegment=kt.initSegment([e]);var g=new Uint8Array(f.byteLength+c.byteLength);g.set(f),g.set(c,f.byteLength),this.trigger("data",{track:e,boxes:g,sequence:s,videoFrameDts:l.dts,videoFramePts:l.pts})}o=[]}else o=[]}},this.resetTimingAndConfig_=function(){n=void 0,a=void 0,h=null,p=null},this.partialFlush=function(){this.processNals_(!0),this.trigger("partialdone","VideoSegmentStream")},this.flush=function(){this.processNals_(!1),this.resetTimingAndConfig_(),this.trigger("done","VideoSegmentStream")},this.endTimeline=function(){this.flush(),this.trigger("endedtimeline","VideoSegmentStream")},this.reset=function(){this.resetTimingAndConfig_(),d=[],o=[],u=!0,this.trigger("reset")}};hn.prototype=new u;var pn=hn,un=ri.isLikelyAacData,ln=function(t){return t.prototype=new u,t.prototype.init.call(t),t},cn=function(t,e){t.on("data",e.trigger.bind(e,"data")),t.on("done",e.trigger.bind(e,"done")),t.on("partialdone",e.trigger.bind(e,"partialdone")),t.on("endedtimeline",e.trigger.bind(e,"endedtimeline")),t.on("audioTimingInfo",e.trigger.bind(e,"audioTimingInfo")),t.on("videoTimingInfo",e.trigger.bind(e,"videoTimingInfo")),t.on("trackinfo",e.trigger.bind(e,"trackinfo")),t.on("id3Frame",(function(i){i.dispatchType=t.metadataStream.dispatchType,i.cueTime=g(i.pts),e.trigger("id3Frame",i)})),t.on("caption",(function(t){e.trigger("caption",t)}))},fn=function t(e){var i=null,n=!0;e=e||{},t.prototype.init.call(this),e.baseMediaDecodeTime=e.baseMediaDecodeTime||0,this.push=function(t){if(n){var a=un(t);!a||i&&"aac"===i.type?a||i&&"ts"===i.type||(i=function(t){var e={type:"ts",tracks:{audio:null,video:null},packet:new ti.TransportPacketStream,parse:new ti.TransportParseStream,elementary:new ti.ElementaryStream,timestampRollover:new ti.TimestampRolloverStream,adts:new ct.Adts,h264:new ct.h264.H264Stream,captionStream:new ti.CaptionStream(t),metadataStream:new ti.MetadataStream};return e.headOfPipeline=e.packet,e.packet.pipe(e.parse).pipe(e.elementary).pipe(e.timestampRollover),e.timestampRollover.pipe(e.h264),e.h264.pipe(e.captionStream),e.timestampRollover.pipe(e.metadataStream),e.timestampRollover.pipe(e.adts),e.elementary.on("data",(function(i){if("metadata"===i.type){for(var n=0;n<i.tracks.length;n++)e.tracks[i.tracks[n].type]||(e.tracks[i.tracks[n].type]=i.tracks[n],e.tracks[i.tracks[n].type].timelineStartInfo.baseMediaDecodeTime=t.baseMediaDecodeTime);e.tracks.video&&!e.videoSegmentStream&&(e.videoSegmentStream=new pn(e.tracks.video,t),e.videoSegmentStream.on("timelineStartInfo",(function(i){e.tracks.audio&&!t.keepOriginalTimestamps&&e.audioSegmentStream.setEarliestDts(i.dts-t.baseMediaDecodeTime)})),e.videoSegmentStream.on("timingInfo",e.trigger.bind(e,"videoTimingInfo")),e.videoSegmentStream.on("data",(function(t){e.trigger("data",{type:"video",data:t})})),e.videoSegmentStream.on("done",e.trigger.bind(e,"done")),e.videoSegmentStream.on("partialdone",e.trigger.bind(e,"partialdone")),e.videoSegmentStream.on("endedtimeline",e.trigger.bind(e,"endedtimeline")),e.h264.pipe(e.videoSegmentStream)),e.tracks.audio&&!e.audioSegmentStream&&(e.audioSegmentStream=new dn(e.tracks.audio,t),e.audioSegmentStream.on("data",(function(t){e.trigger("data",{type:"audio",data:t})})),e.audioSegmentStream.on("done",e.trigger.bind(e,"done")),e.audioSegmentStream.on("partialdone",e.trigger.bind(e,"partialdone")),e.audioSegmentStream.on("endedtimeline",e.trigger.bind(e,"endedtimeline")),e.audioSegmentStream.on("timingInfo",e.trigger.bind(e,"audioTimingInfo")),e.adts.pipe(e.audioSegmentStream)),e.trigger("trackinfo",{hasAudio:!!e.tracks.audio,hasVideo:!!e.tracks.video})}})),e.captionStream.on("data",(function(i){var n;n=e.tracks.video&&e.tracks.video.timelineStartInfo.pts||0,i.startTime=b(i.startPts,n,t.keepOriginalTimestamps),i.endTime=b(i.endPts,n,t.keepOriginalTimestamps),e.trigger("caption",i)})),(e=ln(e)).metadataStream.on("data",e.trigger.bind(e,"id3Frame")),e}(e),cn(i,this)):(i=function(t){var e={type:"aac",tracks:{audio:null},metadataStream:new ti.MetadataStream,aacStream:new pi,audioRollover:new ti.TimestampRolloverStream("audio"),timedMetadataRollover:new ti.TimestampRolloverStream("timed-metadata"),adtsStream:new k(!0)};return e.headOfPipeline=e.aacStream,e.aacStream.pipe(e.audioRollover).pipe(e.adtsStream),e.aacStream.pipe(e.timedMetadataRollover).pipe(e.metadataStream),e.metadataStream.on("timestamp",(function(t){e.aacStream.setTimestamp(t.timeStamp)})),e.aacStream.on("data",(function(i){"timed-metadata"!==i.type&&"audio"!==i.type||e.audioSegmentStream||(e.tracks.audio=e.tracks.audio||{timelineStartInfo:{baseMediaDecodeTime:t.baseMediaDecodeTime},codec:"adts",type:"audio"},e.audioSegmentStream=new dn(e.tracks.audio,t),e.audioSegmentStream.on("data",(function(t){e.trigger("data",{type:"audio",data:t})})),e.audioSegmentStream.on("partialdone",e.trigger.bind(e,"partialdone")),e.audioSegmentStream.on("done",e.trigger.bind(e,"done")),e.audioSegmentStream.on("endedtimeline",e.trigger.bind(e,"endedtimeline")),e.audioSegmentStream.on("timingInfo",e.trigger.bind(e,"audioTimingInfo")),e.adtsStream.pipe(e.audioSegmentStream),e.trigger("trackinfo",{hasAudio:!!e.tracks.audio,hasVideo:!!e.tracks.video}))})),(e=ln(e)).metadataStream.on("data",e.trigger.bind(e,"id3Frame")),e}(e),cn(i,this)),n=!1}i.headOfPipeline.push(t)},this.flush=function(){i&&(n=!0,i.headOfPipeline.flush())},this.partialFlush=function(){i&&i.headOfPipeline.partialFlush()},this.endTimeline=function(){i&&i.headOfPipeline.endTimeline()},this.reset=function(){i&&i.headOfPipeline.reset()},this.setBaseMediaDecodeTime=function(t){e.keepOriginalTimestamps||(e.baseMediaDecodeTime=t),i&&(i.tracks.audio&&(i.tracks.audio.timelineStartInfo.dts=void 0,i.tracks.audio.timelineStartInfo.pts=void 0,be(i.tracks.audio),i.audioRollover&&i.audioRollover.discontinuity()),i.tracks.video&&(i.videoSegmentStream&&(i.videoSegmentStream.gopCache_=[]),i.tracks.video.timelineStartInfo.dts=void 0,i.tracks.video.timelineStartInfo.pts=void 0,be(i.tracks.video)),i.timestampRollover&&i.timestampRollover.discontinuity())},this.setRemux=function(t){e.remux=t,i&&i.coalesceStream&&i.coalesceStream.setRemux(t)},this.setAudioAppendStart=function(t){i&&i.tracks.audio&&i.audioSegmentStream&&i.audioSegmentStream.setAudioAppendStart(t)},this.alignGopsWith=function(t){}};fn.prototype=new u;var gn={Transmuxer:fn},mn={8:"audio",9:"video",18:"metadata"},yn=function(t){for(var e,i=[];t.byteLength>0;)e=0,i.push("0x"+("00"+t[e++].toString(16)).slice(-2).toUpperCase()),t=t.subarray(1);return i.join(" ")},bn=function(t,e){var i=t[0]&parseInt("00001111",2);return(e=e||{}).frameType=["Unknown","Keyframe (for AVC, a seekable frame)","Inter frame (for AVC, a nonseekable frame)","Disposable inter frame (H.263 only)","Generated keyframe (reserved for server use only)","Video info/command frame"][(t[0]&parseInt("11110000",2))>>>4],e.codecID=i,7===i?function(t,e){var i=t[1]&parseInt("01111111",2)<<16|t[2]<<8|t[3];return(e=e||{}).avcPacketType=["AVC Sequence Header","AVC NALU","AVC End-of-Sequence"][t[0]],e.CompositionTime=t[1]&parseInt("10000000",2)?-i:i,1===t[0]?e.nalUnitTypeRaw=yn(t.subarray(4,100)):e.data=yn(t.subarray(4)),e}(t.subarray(1),e):e},vn=function(t,e){var i=(t[0]&parseInt("11110000",2))>>>4;return(e=e||{}).soundFormat=["Linear PCM, platform endian","ADPCM","MP3","Linear PCM, little endian","Nellymoser 16-kHz mono","Nellymoser 8-kHz mono","Nellymoser","G.711 A-law logarithmic PCM","G.711 mu-law logarithmic PCM","reserved","AAC","Speex","MP3 8-Khz","Device-specific sound"][i],e.soundRate=["5.5-kHz","11-kHz","22-kHz","44-kHz"][(t[0]&parseInt("00001100",2))>>>2],e.soundSize=(t[0]&parseInt("00000010",2))>>>1?"16-bit":"8-bit",e.soundType=t[0]&parseInt("00000001",2)?"Stereo":"Mono",10===i?function(t,e){return(e=e||{}).aacPacketType=["AAC Sequence Header","AAC Raw"][t[0]],e.data=yn(t.subarray(1)),e}(t.subarray(1),e):e},Sn=function(t){var e=function(t){return{tagType:mn[t[0]],dataSize:t[1]<<16|t[2]<<8|t[3],timestamp:t[7]<<24|t[4]<<16|t[5]<<8|t[6],streamID:t[8]<<16|t[9]<<8|t[10]}}(t);switch(t[0]){case 8:vn(t.subarray(11),e);break;case 9:bn(t.subarray(11),e)}return e},Tn={inspectTag:Sn,inspect:function(t){var e,i,n=9,a=[];for(n+=4;n<t.byteLength;)e=t[n+1]<<16,e|=t[n+2]<<8,e|=t[n+3],e+=11,i=t.subarray(n,n+e),a.push(Sn(i)),n+=e+4;return a},textify:function(t){return JSON.stringify(t,null,2)}},wn=function(t){var e=31&t[1];return e<<=8,e|=t[2]},_n=function(t){return!!(64&t[1])},kn=function(t){var e=0;return(48&t[3])>>>4>1&&(e+=t[4]+1),e},Un=function(t){switch(t){case 5:return"slice_layer_without_partitioning_rbsp_idr";case 6:return"sei_rbsp";case 7:return"seq_parameter_set_rbsp";case 8:return"pic_parameter_set_rbsp";case 9:return"access_unit_delimiter_rbsp";default:return null}},An={parseType:function(t,e){var i=wn(t);return 0===i?"pat":i===e?"pmt":e?"pes":null},parsePat:function(t){var e=_n(t),i=4+kn(t);return e&&(i+=t[i]+1),(31&t[i+10])<<8|t[i+11]},parsePmt:function(t){var e={},i=_n(t),n=4+kn(t);if(i&&(n+=t[n]+1),1&t[n+5]){var a;a=3+((15&t[n+1])<<8|t[n+2])-4;for(var r=12+((15&t[n+10])<<8|t[n+11]);r<a;){var s=n+r;e[(31&t[s+1])<<8|t[s+2]]=t[s],r+=5+((15&t[s+3])<<8|t[s+4])}return e}},parsePayloadUnitStartIndicator:_n,parsePesType:function(t,e){switch(e[wn(t)]){case Ne.H264_STREAM_TYPE:return"video";case Ne.ADTS_STREAM_TYPE:return"audio";case Ne.METADATA_STREAM_TYPE:return"timed-metadata";default:return null}},parsePesTime:function(t){if(!_n(t))return null;var e=4+kn(t);if(e>=t.byteLength)return null;var i,n=null;return 192&(i=t[e+7])&&((n={}).pts=(14&t[e+9])<<27|(255&t[e+10])<<20|(254&t[e+11])<<12|(255&t[e+12])<<5|(254&t[e+13])>>>3,n.pts*=4,n.pts+=(6&t[e+13])>>>1,n.dts=n.pts,64&i&&(n.dts=(14&t[e+14])<<27|(255&t[e+15])<<20|(254&t[e+16])<<12|(255&t[e+17])<<5|(254&t[e+18])>>>3,n.dts*=4,n.dts+=(6&t[e+18])>>>1)),n},videoPacketContainsKeyFrame:function(t){for(var e=4+kn(t),i=t.subarray(e),n=0,a=0,r=!1;a<i.byteLength-3;a++)if(1===i[a+2]){n=a+5;break}for(;n<i.byteLength;)switch(i[n]){case 0:if(0!==i[n-1]){n+=2;break}if(0!==i[n-2]){n++;break}a+3!==n-2&&"slice_layer_without_partitioning_rbsp_idr"===Un(31&i[a+3])&&(r=!0);do{n++}while(1!==i[n]&&n<i.length);a=n-2,n+=3;break;case 1:if(0!==i[n-1]||0!==i[n-2]){n+=3;break}"slice_layer_without_partitioning_rbsp_idr"===Un(31&i[a+3])&&(r=!0),a=n-2,n+=3;break;default:n+=3}return i=i.subarray(a),n-=a,a=0,i&&i.byteLength>3&&"slice_layer_without_partitioning_rbsp_idr"===Un(31&i[a+3])&&(r=!0),r}},Dn=je,Cn={};Cn.ts=An,Cn.aac=ri;var Pn=f,xn=188,In=71,Ln=function(t,e,i){for(var n,a,r,s,o=0,d=xn,h=!1;d<=t.byteLength;)if(t[o]!==In||t[d]!==In&&d!==t.byteLength)o++,d++;else{switch(n=t.subarray(o,d),Cn.ts.parseType(n,e.pid)){case"pes":a=Cn.ts.parsePesType(n,e.table),r=Cn.ts.parsePayloadUnitStartIndicator(n),"audio"===a&&r&&(s=Cn.ts.parsePesTime(n))&&(s.type="audio",i.audio.push(s),h=!0)}if(h)break;o+=xn,d+=xn}for(o=(d=t.byteLength)-xn,h=!1;o>=0;)if(t[o]!==In||t[d]!==In&&d!==t.byteLength)o--,d--;else{switch(n=t.subarray(o,d),Cn.ts.parseType(n,e.pid)){case"pes":a=Cn.ts.parsePesType(n,e.table),r=Cn.ts.parsePayloadUnitStartIndicator(n),"audio"===a&&r&&(s=Cn.ts.parsePesTime(n))&&(s.type="audio",i.audio.push(s),h=!0)}if(h)break;o-=xn,d-=xn}},On=function(t,e,i){for(var n,a,r,s,o,d,h,p=0,u=xn,l=!1,c={data:[],size:0};u<t.byteLength;)if(t[p]!==In||t[u]!==In)p++,u++;else{switch(n=t.subarray(p,u),Cn.ts.parseType(n,e.pid)){case"pes":if(a=Cn.ts.parsePesType(n,e.table),r=Cn.ts.parsePayloadUnitStartIndicator(n),"video"===a&&(r&&!l&&(s=Cn.ts.parsePesTime(n))&&(s.type="video",i.video.push(s),l=!0),!i.firstKeyFrame)){if(r&&0!==c.size){for(o=new Uint8Array(c.size),d=0;c.data.length;)h=c.data.shift(),o.set(h,d),d+=h.byteLength;if(Cn.ts.videoPacketContainsKeyFrame(o)){var f=Cn.ts.parsePesTime(o);f?(i.firstKeyFrame=f,i.firstKeyFrame.type="video"):console.warn("Failed to extract PTS/DTS from PES at first keyframe. This could be an unusual TS segment, or else mux.js did not parse your TS segment correctly. If you know your TS segments do contain PTS/DTS on keyframes please file a bug report! You can try ffprobe to double check for yourself.")}c.size=0}c.data.push(n),c.size+=n.byteLength}}if(l&&i.firstKeyFrame)break;p+=xn,u+=xn}for(p=(u=t.byteLength)-xn,l=!1;p>=0;)if(t[p]!==In||t[u]!==In)p--,u--;else{switch(n=t.subarray(p,u),Cn.ts.parseType(n,e.pid)){case"pes":a=Cn.ts.parsePesType(n,e.table),r=Cn.ts.parsePayloadUnitStartIndicator(n),"video"===a&&r&&(s=Cn.ts.parsePesTime(n))&&(s.type="video",i.video.push(s),l=!0)}if(l)break;p-=xn,u-=xn}},En=function(t){var e={pid:null,table:null},i={};for(var n in function(t,e){for(var i,n=0,a=xn;a<t.byteLength;)if(t[n]!==In||t[a]!==In)n++,a++;else{switch(i=t.subarray(n,a),Cn.ts.parseType(i,e.pid)){case"pat":e.pid=Cn.ts.parsePat(i);break;case"pmt":var r=Cn.ts.parsePmt(i);e.table=e.table||{},Object.keys(r).forEach((function(t){e.table[t]=r[t]}))}n+=xn,a+=xn}}(t,e),e.table){if(e.table.hasOwnProperty(n))switch(e.table[n]){case Ne.H264_STREAM_TYPE:i.video=[],On(t,e,i),0===i.video.length&&delete i.video;break;case Ne.ADTS_STREAM_TYPE:i.audio=[],Ln(t,e,i),0===i.audio.length&&delete i.audio}}return i},Mn={inspect:function(t,e){var i;return(i=Cn.aac.isLikelyAacData(t)?function(t){for(var e,i=!1,n=0,a=null,r=null,s=0,o=0;t.length-o>=3;){switch(Cn.aac.parseType(t,o)){case"timed-metadata":if(t.length-o<10){i=!0;break}if((s=Cn.aac.parseId3TagSize(t,o))>t.length){i=!0;break}null===r&&(e=t.subarray(o,o+s),r=Cn.aac.parseAacTimestamp(e)),o+=s;break;case"audio":if(t.length-o<7){i=!0;break}if((s=Cn.aac.parseAdtsSize(t,o))>t.length){i=!0;break}null===a&&(e=t.subarray(o,o+s),a=Cn.aac.parseSampleRate(e)),n++,o+=s;break;default:o++}if(i)return null}if(null===a||null===r)return null;var d=Pn/a;return{audio:[{type:"audio",dts:r,pts:r},{type:"audio",dts:r+1024*n*d,pts:r+1024*n*d}]}}(t):En(t))&&(i.audio||i.video)?(function(t,e){if(t.audio&&t.audio.length){var i=e;(void 0===i||isNaN(i))&&(i=t.audio[0].dts),t.audio.forEach((function(t){t.dts=Dn(t.dts,i),t.pts=Dn(t.pts,i),t.dtsTime=t.dts/Pn,t.ptsTime=t.pts/Pn}))}if(t.video&&t.video.length){var n=e;if((void 0===n||isNaN(n))&&(n=t.video[0].dts),t.video.forEach((function(t){t.dts=Dn(t.dts,n),t.pts=Dn(t.pts,n),t.dtsTime=t.dts/Pn,t.ptsTime=t.pts/Pn})),t.firstKeyFrame){var a=t.firstKeyFrame;a.dts=Dn(a.dts,n),a.pts=Dn(a.pts,n),a.dtsTime=a.dts/Pn,a.ptsTime=a.pts/Pn}}}(i,e),i):null},parseAudioPes_:Ln},Rn={codecs:ct,mp4:ji,flv:an,mp2t:rn,partial:gn};return Rn.mp4.tools=Pi,Rn.flv.tools=Tn,Rn.mp2t.tools=Mn,Rn}));

    return muxLibrary=module.exports;
  }
  function equalBytes(a,b){return a.length===b.length&&a.every((v,i)=>v===b[i]);}
  function hasBoxType(bytes,name){
    for(let i=4;i+4<=bytes.length;i++)if(bytes[i]===name.charCodeAt(0)&&
      bytes[i+1]===name.charCodeAt(1)&&bytes[i+2]===name.charCodeAt(2)&&bytes[i+3]===name.charCodeAt(3))return true;
    return false;
  }
  // Convert compatible AVC/AAC TS to fragmented MP4 without encoding.
  // On unsupported segment boundaries or track changes, the caller keeps original TS.
  async function remuxTS(result,valid,progress,lib=getMux(),yieldNow=()=>delay(0)){
    if(result.ext!=='ts')return result;
    // Above HLS_LIMIT, move each finished fragment into a Blob so the browser can
    // page it out. The source stays available as the TS fallback.
    const large=result.parts.reduce((sum,part)=>sum+part.byteLength,0)>HLS_LIMIT;
    const tx=new lib.mp4.Transmuxer({remux:true,keepOriginalTimestamps:false});
    let init=null,emitted=[],failure=null,total=0;
    const output=[];
    tx.on('data',segment=>emitted.push(segment));
    tx.on('error',()=>{failure=new Error('MP4 remux failed');});
    try{
      for(let i=0;i<result.parts.length;i++){
        if(!valid())hlsFail('HLS：下載已取消或影片已變更');
        const part=result.parts[i],info=lib.mp2t.tools.inspect(part);
        // Fail closed on unsupported/missing tracks or non-independent GOPs.
        if(!info?.video?.length||!info?.firstKeyFrame||
           info.firstKeyFrame.dts!==info.video[0].dts)throw Error('Unsupported video boundary');
        emitted=[];tx.push(part);tx.flush();
        if(failure||emitted.length!==1)throw Error('Missing output');
        const item=emitted[0],expected=info.audio?.length?'combined':'video';
        if(item.type!==expected||!item.initSegment?.length||!item.data?.length)throw Error('Track mismatch');
        const types=boxTypes(item.data);
        if(!types.includes('moof')||!types.includes('mdat'))throw Error('Invalid fragment');
        if(!init){
          init=item.initSegment;
          if(!boxTypes(init).includes('moov')||!hasBoxType(init,'avc1')||
             (info.audio?.length&&!hasBoxType(init,'mp4a')))throw Error('Unsupported codec');
          output.push(large?new Blob([init]):init);total+=init.byteLength;
        }else if(!equalBytes(init,item.initSegment))throw Error('Track configuration changed');
        total+=item.data.byteLength;
        if(total>HLS_BUFFER_LIMIT)throw Error('MP4 size limit');
        // Blob parts cannot be inspected at export time; check the boxes now.
        if(large&&inspectAppendableMP4([init,item.data])!=='ok')throw Error('Invalid fragment');
        output.push(large?new Blob([item.data]):item.data);progress(i+1,result.parts.length);
        if(i%4===3)await yieldNow();
      }
      if(!init||!valid())hlsFail('HLS：下載已取消或影片已變更');
      return {...result,parts:output,ext:'mp4',mime:'video/mp4',remuxed:true,...(large?{container:'ok'}:{})};
    }finally{tx.dispose?.();}
  }
  // 05. Local provenance and export
  // Source identity is the public-facing page, not the expiring media/manifest URL.
  // Keep only explicit, simple identifier query values for query-based video pages.
  const PUBLIC_ID_KEYS=new Set(['v','id','video','video_id','videoid','vid']);
  const HASH_LIMIT=128*1024*1024;
  const XMP_UUID=Uint8Array.from([0xbe,0x7a,0xcf,0xcb,0x97,0xa9,0x42,0xe8,0x9c,0x71,0x99,0x94,0x91,0xe3,0xaf,0xac]);
  function safePageURL(raw){
    try{
      const u=new URL(raw);
      if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return '';
      const params=new URLSearchParams();
      for(const [key,value] of u.searchParams){
        if(PUBLIC_ID_KEYS.has(key)&&/^[A-Za-z0-9_-]{1,128}$/.test(value)&&!params.has(key))params.set(key,value);
      }
      const query=params.toString();
      return u.origin+u.pathname+(query?'?'+query:'');
    }catch(_){return '';}
  }
  function cleanText(value,max=2048){
    // XML 1.0 excludes most control characters and unpaired surrogates.
    return Array.from(String(value??'')).filter(c=>{
      const n=c.codePointAt(0);
      return n===9||n===10||n===13||(n>=32&&n<=0xd7ff)||(n>=0xe000&&n<=0xfffd)||n>=0x10000;
    }).slice(0,max).join('').trim();
  }
  function xml(value){
    return cleanText(value,8192).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
  }
  function positiveNumber(n){return Number.isFinite(n)&&n>0?n:null;}
  function durationLabel(seconds){
    return positiveNumber(seconds)?(Math.ceil(seconds/6)/10).toFixed(1)+' 分鐘':'';
  }
  function snapshotProvenance(video,kind,page=location.href,doc=document){
    const description=doc.querySelector('meta[property="og:description"]')?.content||
      doc.querySelector('meta[name="description"]')?.content||'';
    return {
      schema_version:1,title:cleanText(doc.title||'video',500),
      webpage_url:safePageURL(page),description:cleanText(description,1000),
      downloaded_at:new Date().toISOString(),source_type:kind,
      playback_resolution:video.videoWidth&&video.videoHeight?{width:video.videoWidth,height:video.videoHeight}:null,
      playback_duration_seconds:positiveNumber(video.duration),
      downloader:{name:'Page Video Downloader',version:VERSION}
    };
  }
  function buildInfo(snapshot,result,metadataStatus){
    const resolution=result.quality?.width&&result.quality?.height?
      {width:result.quality.width,height:result.quality.height}:null;
    return {...snapshot,downloaded_at:new Date().toISOString(),container:result.ext,
      resolution,playlist_duration_seconds:positiveNumber(result.duration),
      ...(result.missingSegments?.length?{missing_segments:result.missingSegments}:{}),
      ...(result.repairedSegments?.length?{repaired_segments:result.repairedSegments,mixed_renditions:true}:{}),
      reencoded:false,remuxed:!!result.remuxed,metadata:metadataStatus};
  }
  function makeXMP(info){
    // Adobe XMP Part 3: ISO BMFF top-level uuid box, UTF-8 XMP packet.
    // dc:source is the interoperable source identifier. Custom technical fields
    // stay in the JSON sidecar; do not mislabel download time as recording time.
    const description=[info.description,info.webpage_url?'Source: '+info.webpage_url:'',
      'Downloaded: '+info.downloaded_at,
      'Downloader: '+info.downloader.name+' '+info.downloader.version,
      info.resolution?'Selected resolution: '+info.resolution.width+'x'+info.resolution.height:'',
      info.playlist_duration_seconds?'Playlist duration (s): '+info.playlist_duration_seconds:'',
      'Video/audio re-encoded: no'].filter(Boolean).join('\n');
    const packet='<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'+
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">'+
      '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">'+xml(info.title)+'</rdf:li></rdf:Alt></dc:title>'+
      '<dc:source>'+xml(info.webpage_url)+'</dc:source>'+
      '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">'+xml(description)+'</rdf:li></rdf:Alt></dc:description>'+
      '<dc:format>video/mp4</dc:format><xmp:MetadataDate>'+xml(info.downloaded_at)+'</xmp:MetadataDate>'+
      '<xmp:CreatorTool>'+xml(info.downloader.name+' '+info.downloader.version)+'</xmp:CreatorTool>'+
      '</rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>';
    const payload=new TextEncoder().encode(packet),box=new Uint8Array(24+payload.length);
    const view=new DataView(box.buffer);view.setUint32(0,box.length);
    box.set([0x75,0x75,0x69,0x64],4);box.set(XMP_UUID,8);box.set(payload,24);
    return box;
  }
  function inspectAppendableMP4(parts){
    // Never shift original offsets (stco/co64, tfhd, sidx, etc.).
    // Reject size=0 (extends to EOF), malformed boxes and existing Adobe XMP:
    // appending then would be ambiguous or would hide the new metadata.
    let ftyp=false,moov=false,mdat=false,existing=false;
    for(const part of parts){
      if(!(part instanceof Uint8Array)||!part.byteLength)return 'invalid_mp4';
      const view=new DataView(part.buffer,part.byteOffset,part.byteLength);let pos=0;
      while(pos<part.length){
        if(part.length-pos<8)return 'invalid_mp4';
        let size=view.getUint32(pos),header=8;
        const type=String.fromCharCode(...part.subarray(pos+4,pos+8));
        if(size===0)return 'open_ended_box';
        if(size===1){
          if(part.length-pos<16)return 'invalid_mp4';
          size=view.getUint32(pos+8)*4294967296+view.getUint32(pos+12);header=16;
        }
        if(!Number.isSafeInteger(size)||size<header||size>part.length-pos)return 'invalid_mp4';
        if(type==='uuid'){
          if(size<header+16)return 'invalid_mp4';
          if(XMP_UUID.every((v,i)=>part[pos+header+i]===v))existing=true;
        }
        if(type==='ftyp')ftyp=true;
        if(type==='moov')moov=true;
        if(type==='mdat')mdat=true;
        pos+=size;
      }
    }
    if(!ftyp||!moov||!mdat)return 'invalid_mp4';
    return existing?'existing_xmp':'ok';
  }
  // Disk streaming requires explicitly bounded boxes; a size-zero box would
  // swallow later segments or appended metadata. Inspect each part before write.
  function strictStreamBoxes(bytes){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let p=0,existingXMP=false;
    while(p<bytes.length){
      if(bytes.length-p<8)return null;
      let size=view.getUint32(p),header=8;
      const type=String.fromCharCode(...bytes.subarray(p+4,p+8));
      if(!size)return null;
      if(size===1){
        if(bytes.length-p<16)return null;
        size=view.getUint32(p+8)*4294967296+view.getUint32(p+12);header=16;
      }
      if(!Number.isSafeInteger(size)||size<header||size>bytes.length-p)return null;
      if(type==='uuid'){
        if(size<header+16)return null;
        if(XMP_UUID.every((v,i)=>bytes[p+header+i]===v))existingXMP=true;
      }
      p+=size;
    }
    return p&&p===bytes.length?{existingXMP}:null;
  }
  async function streamExport(handle,run,snapshot,settings,valid){
    if(!valid())hlsFail('下載已取消或影片已變更');
    const sink=await handle.createWritable();
    let closed=false;
    try{
      const result=await run(sink);
      if(!valid())hlsFail('下載已取消或影片已變更');
      const embedded=!result.existingXMP;
      const info=buildInfo(snapshot,result,embedded?'xmp_embedded':'existing_xmp');
      let size=result.bytes;
      if(embedded){const xmp=makeXMP(info);await sink.write(xmp);size+=xmp.length;}
      if(!valid())hlsFail('下載已取消或影片已變更');
      await sink.close();closed=true;
      return {embedded,info:{...info,file_size_bytes:size}};
    }finally{if(!closed)try{await sink.abort();}catch(_){}}
  }
  function prepareExport(result,snapshot){
    // Append a new top-level box only when all original MP4 boxes are bounded.
    // The original bytes are retained unchanged; TS and unsupported containers
    // get a JSON fallback instead of a fake or incorrectly labeled MP4.
    const reason=result.ext==='mp4'?result.container||inspectAppendableMP4(result.parts):'unsupported_container';
    const info=buildInfo(snapshot,result,reason==='ok'?'xmp_embedded':reason);
    const parts=reason==='ok'?[...result.parts,makeXMP(info)]:result.parts;
    const bytes=parts.reduce((sum,p)=>sum+(p.byteLength??p.size),0);
    return {parts,info:{...info,file_size_bytes:bytes},embedded:reason==='ok'};
  }
  async function addDigest(info,blob,enabled,cryptoImpl=globalThis.crypto){
    if(!enabled)return info;
    // WebCrypto digests a complete buffer. Limit optional hashing to prevent
    // a second huge allocation; hashes describe the FINAL exported bytes.
    if(!blob)return {...info,sha256_status:'unavailable_browser_download'};
    if(blob.size>HASH_LIMIT)return {...info,sha256_status:'skipped_size_limit'};
    if(!cryptoImpl?.subtle)return {...info,sha256_status:'unavailable_webcrypto'};
    try{
      const hash=await cryptoImpl.subtle.digest('SHA-256',await blob.arrayBuffer());
      return {...info,sha256:Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join(''),sha256_status:'computed'};
    }catch(_){return {...info,sha256_status:'failed'};}
  }
  function saveBlob(blob,name){
    // Standard browser download. Submission is not proof of disk persistence.
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=name;link.style.display='none';link.dataset.pvdControl='1';
    document.body.appendChild(link);
    try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  }
  function exportSettings(){
    return {json:GM_getValue(INFO_KEY,false)===true,hash:GM_getValue(HASH_KEY,false)===true};
  }
  function shouldSaveInfo(settings,embedded){return settings.json||settings.hash||!embedded;}
  function saveInfo(info,title){
    saveBlob(new Blob([JSON.stringify(info,null,2)+'\n'],{type:'application/json'}),title+'.info.json');
  }
  async function saveMedia(result,title,snapshot,settings,valid,progress=()=>{}){
    const prepared=prepareExport(result,snapshot),blob=new Blob(prepared.parts,{type:result.mime});
    if(settings.hash)progress('計算 SHA-256');
    const info=await addDigest(prepared.info,blob,settings.hash);
    if(!valid())hlsFail('下載已取消或影片已變更');
    saveBlob(blob,title+'.'+result.ext);
    if((!(result.missingSegments?.length||result.repairedSegments?.length)||settings.json||settings.hash)&&shouldSaveInfo(settings,prepared.embedded)){
      try{saveInfo(info,title);}catch(_){alert('影片已交付瀏覽器；來源 JSON 建立失敗。');}
    }
    return prepared.embedded;
  }
  function tsResultSuffix(result){
    const missing=result.missingSegments?.length,repaired=result.repairedSegments?.length;
    if(!missing&&!repaired)return '';
    return '（'+[missing?'缺 '+missing+' 段':'',repaired?'補 '+repaired+' 段・混合畫質':''].filter(Boolean).join('，')+'）';
  }

  // 05b. Offline import for owner-supplied local files and keys.
  // Deliberately separate from the website downloader: no fetch, key URL,
  // browser session, player state, or remote manifest is used by this path.
  function localImportOrigin(page){
    try{
      const u=new URL(page);
      return ['http:','https:'].includes(u.protocol)&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!u.username&&!u.password;
    }catch(_){return false;}
  }
  function localAssetName(name){
    return typeof name==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(name)&&!name.includes('..');
  }
  function localAESPlan(raw){
    if(typeof raw!=='string'||raw.length>HLS_LIST_LIMIT)hlsFail('本機 HLS：播放清單大小異常');
    const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    if(lines[0]!=='#EXTM3U'||lines.at(-1)!=='#EXT-X-ENDLIST')hlsFail('本機 HLS：僅支援完整點播清單');
    let keyName=null,iv=null,sequence=0n,seenSequence=false,pending=null,duration=0;
    const segments=[];
    for(const line of lines.slice(1,-1)){
      if(line.startsWith('#EXT-X-KEY:')){
        if(keyName||segments.length||pending!==null)hlsFail('本機 HLS：僅支援單一 AES-128 金鑰');
        // Strict syntax with a local basename only; no URL, path, key rotation
        // or remote key format. Reuse the protection classifier for duplicates.
        const report=protectionDiagnostic(line),a=attributes(line.slice(11));
        if(report?.kind!=='aes128'||!a||Object.keys(a).some(k=>!['METHOD','URI','IV','KEYFORMAT','KEYFORMATVERSIONS'].includes(k))||
           (a.KEYFORMATVERSIONS!==undefined&&a.KEYFORMATVERSIONS!=='1')||!localAssetName(a.URI)||!a.URI.endsWith('.key'))
          hlsFail('本機 HLS：需要合法持有的本機 .key 檔案與 identity AES-128');
        keyName=a.URI;
        if(a.IV!==undefined){
          if(!/^0x[0-9a-fA-F]{1,32}$/.test(a.IV))hlsFail('本機 HLS：IV 格式異常');
          iv=a.IV.slice(2).padStart(32,'0');
        }
      }else if(line.startsWith('#EXT-X-MEDIA-SEQUENCE:')){
        if(seenSequence||segments.length||pending!==null||!/^#EXT-X-MEDIA-SEQUENCE:\d{1,20}$/.test(line))
          hlsFail('本機 HLS：媒體序號異常');
        seenSequence=true;sequence=BigInt(line.slice(22));
        if(sequence>0xffffffffffffffffn)hlsFail('本機 HLS：媒體序號超出上限');
      }else if(line.startsWith('#EXTINF:')){
        if(!keyName||pending!==null)hlsFail('本機 HLS：媒體片段結構異常');
        const seconds=Number(line.slice(8).split(',')[0]);
        if(!Number.isFinite(seconds)||seconds<=0)hlsFail('本機 HLS：片段長度異常');
        pending=seconds;
      }else if(!line.startsWith('#')){
        if(pending===null||!localAssetName(line)||!line.endsWith('.ts'))hlsFail('本機 HLS：僅接受資料夾內的 MPEG-TS 檔案');
        segments.push(line);duration+=pending;pending=null;
        if(segments.length>HLS_SEGMENTS||sequence+BigInt(segments.length-1)>0xffffffffffffffffn)hlsFail('本機 HLS：片段或序號超出上限');
      }else if(/^#EXT(?:-X-)?/.test(line)&&
        !/^#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS)$/.test(line)){
        hlsFail('本機 HLS：不支援的播放清單標記');
      }
    }
    if(!keyName||!segments.length||pending!==null)hlsFail('本機 HLS：找不到完整加密影音片段');
    return {keyName,iv,sequence,segments,duration};
  }
  async function importLocalAES(raw,readFile,valid,progress=()=>{},cryptoImpl=globalThis.crypto){
    const plan=localAESPlan(raw);
    if(!cryptoImpl?.subtle)hlsFail('本機 HLS：瀏覽器不支援 Web Crypto');
    const active=()=>{if(!valid())hlsFail('下載已取消');};
    active();
    const keyBytes=await readFile(plan.keyName,16);
    let key;
    try{
      active();
      if(keyBytes.byteLength!==16)hlsFail('本機 HLS：AES-128 金鑰必須為 16 bytes');
      key=await cryptoImpl.subtle.importKey('raw',keyBytes,{name:'AES-CBC'},false,['decrypt']);
    }finally{keyBytes.fill(0);}
    const parts=[];let encryptedTotal=0,clearTotal=0;
    for(let i=0;i<plan.segments.length;i++){
      active();
      const bytes=await readFile(plan.segments[i],Math.min(64*1024*1024,HLS_LIMIT-encryptedTotal));
      active();encryptedTotal+=bytes.byteLength;
      if(!bytes.byteLength||bytes.byteLength%16||encryptedTotal>HLS_LIMIT)hlsFail('本機 HLS：加密片段大小異常');
      const ivHex=plan.iv||(plan.sequence+BigInt(i)).toString(16).padStart(32,'0');
      const iv=Uint8Array.from(ivHex.match(/../g),hex=>parseInt(hex,16));
      let clear;
      try{clear=new Uint8Array(await cryptoImpl.subtle.decrypt({name:'AES-CBC',iv},key,bytes));}
      catch(_){hlsFail('本機 HLS：解密失敗，請檢查自有金鑰及檔案完整性');}
      active();clearTotal+=clear.byteLength;
      // CBC has no authentication; padding alone is insufficient. Retain
      // the clear-media structural checks and require lossless MP4 remux.
      if(clearTotal>HLS_LIMIT||!validTS(clear))hlsFail('本機 HLS：解密後的 MPEG-TS 格式異常');
      parts.push(clear);progress(i+1,plan.segments.length);
    }
    return {parts,ext:'ts',mime:'video/mp2t',duration:plan.duration,quality:null};
  }
  let localImportController=null;
  async function runLocalImport(){
    // Localhost is necessary but not sufficient for trust: the user must
    // explicitly enable their own local page and choose their own folder.
    if(!localImportOrigin(location.href)||!siteAllowed())return alert('僅在你自行管理且已啟用的本機 localhost 頁面提供此功能');
    if(localImportController)return;
    if(!window.isSecureContext||typeof window.showDirectoryPicker!=='function')return alert('此瀏覽器不支援本機資料夾選擇');
    const controller=new AbortController();localImportController=controller;
    const page=location.href,valid=()=>!controller.signal.aborted&&location.href===page&&siteAllowed();
    let panel=null;
    try{
      const folder=await window.showDirectoryPicker({mode:'read'});
      if(!valid())hlsFail('下載已取消');
      const names=[];let count=0;
      for await(const [name,handle] of folder.entries()){
        if(!valid())hlsFail('下載已取消');
        if(++count>HLS_SEGMENTS+10)hlsFail('本機 HLS：資料夾檔案數超出上限');
        if(handle.kind==='file'&&localAssetName(name)&&name.endsWith('.m3u8'))names.push(name);
      }
      if(names.length!==1)hlsFail('本機 HLS：資料夾必須包含唯一的 .m3u8 播放清單');
      const readFile=async(name,limit)=>{
        if(!valid()||!localAssetName(name))hlsFail('下載已取消或檔名異常');
        const file=await (await folder.getFileHandle(name,{create:false})).getFile();
        if(!file.size||file.size>limit)hlsFail('本機 HLS：檔案大小超出上限');
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(bytes.byteLength!==file.size||bytes.byteLength>limit)hlsFail('本機 HLS：檔案大小異常');
        return bytes;
      };
      panel=document.createElement('div');
      panel.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647';
      const root=panel.attachShadow({mode:'closed'}),box=document.createElement('div'),label=document.createElement('span'),cancel=document.createElement('button');
      box.style.cssText='padding:12px;background:#222;color:#fff;border:1px solid #777;border-radius:8px;font:14px system-ui;display:flex;gap:12px;align-items:center';
      cancel.textContent='取消';cancel.addEventListener('click',()=>controller.abort(),{once:true});
      label.textContent='讀取自有影音素材';box.append(label,cancel);root.append(box);document.body.append(panel);
      const raw=new TextDecoder().decode(await readFile(names[0],HLS_LIST_LIMIT));
      const result=await importLocalAES(raw,readFile,valid,(i,total)=>{label.textContent='本機解密 '+i+'/'+total;});
      label.textContent='無損 MP4 封裝';
      const mp4=await remuxTS(result,valid,(i,total)=>{label.textContent='MP4 封裝 '+i+'/'+total;});
      if(!valid())hlsFail('下載已取消');
      const title=names[0].slice(0,-5),snapshot={schema_version:1,title,description:'Authorized local AES-128 HLS import',webpage_url:'',downloaded_at:new Date().toISOString(),source_type:'local-aes128-hls',playback_resolution:null,playback_duration_seconds:result.duration,downloader:{name:'Page Video Downloader',version:VERSION}};
      await saveMedia(mp4,title,snapshot,exportSettings(),valid,stage=>{label.textContent=stage;});
    }catch(e){
      if(e?.name!=='AbortError'&&!controller.signal.aborted&&e?.message!=='下載已取消')alert(e instanceof HLSError?e.message:'本機 HLS：讀取或無損封裝失敗');
    }finally{panel?.remove();localImportController=null;}
  }

  // 06. Video selection, per-player state, and UI
  // Keep a single top-level instance. Traverse only ordinary, same-origin
  // frame documents that the browser already permits this page to access.
  function discoverDocuments(root,allowedOrigin){
    const docs=[root],seen=new Set(docs);let frames=0,blocked=0,limited=0;
    function visit(doc,depth){
      for(const el of doc.querySelectorAll('iframe')){
        frames++;
        if(depth>=4||docs.length>=32){limited++;continue;}
        try{
          const child=el.contentDocument;
          if(!child?.body||child.location.origin!==allowedOrigin){blocked++;continue;}
          if(seen.has(child))continue;
          seen.add(child);docs.push(child);visit(child,depth+1);
        }catch(_){blocked++;}
      }
    }
    visit(root,0);return {docs,frames,blocked,limited};
  }
  function allVideos(info=discoverDocuments(document,origin)){
    return info.docs.flatMap(doc=>[...doc.querySelectorAll('video')]);
  }
  function activeVideo(v){
    if(!v?.isConnected)return false;
    const doc=v.ownerDocument;
    if(!doc||doc===document)return true;
    try{
      let child=doc;
      for(let depth=0;depth<4;depth++){
        if(child.location.origin!==origin)return false;
        const el=child.defaultView?.frameElement;
        if(!el?.isConnected||el.contentDocument!==child)return false;
        child=el.ownerDocument;
        if(child===document)return true;
      }
    }catch(_){}
    return false;
  }
  function viewport(v,width=innerWidth,height=innerHeight){
    const w=v.ownerDocument?.defaultView;
    return w&&v.ownerDocument!==document?{width:w.innerWidth,height:w.innerHeight}:{width,height};
  }
  function videoRect(v,width,height){
    const size=viewport(v,width,height);
    return visibleRect(v.getBoundingClientRect(),size.width,size.height);
  }
  // Share viewport geometry between the menu, scan and overlay.
  function visibleRect(r,width,height){
    const left=Math.max(0,r.left),top=Math.max(0,r.top),right=Math.min(width,r.right),bottom=Math.min(height,r.bottom);
    return {left,top,right,bottom,width:Math.max(0,right-left),height:Math.max(0,bottom-top)};
  }
  function videoVisible(video){
    const css=video.ownerDocument?.defaultView?.getComputedStyle(video)||getComputedStyle(video);
    return css.display!=='none'&&css.visibility!=='hidden'&&css.visibility!=='collapse'&&Number(css.opacity)!==0;
  }
  function visibleVideos(videos,width,height){
    return videos.filter(video=>activeVideo(video)&&videoVisible(video)).map(video=>{
      const r=videoRect(video,width,height);
      return {video,r,area:r.width*r.height,playing:!video.paused&&!video.ended};
    }).filter(x=>x.r.width>=80&&x.r.height>=60).sort((a,b)=>Number(b.playing)-Number(a.playing)||b.area-a.area);
  }
  function chooseVideo(videos,width,height){
    const [a,b]=visibleVideos(videos,width,height);
    if(!a)return null;
    return b&&a.playing===b.playing&&b.area>=a.area*.85?null:a.video;
  }
  function selectVideo(candidates,raw){
    if(typeof raw!=='string'||!/^\d+$/.test(raw.trim()))return null;
    const n=Number(raw.trim());
    return Number.isSafeInteger(n)&&n>=1&&n<=candidates.length?candidates[n-1].video:null;
  }
  // One job per video. Jobs contain abort controllers, never credentials or histories.
  const entries=new Map(),busy=new WeakSet(),jobs=new Map(),observed=new Set(),frameContexts=new Map();
  let observer=null,resize=null,timer=null,frame=null,scrollTimer=null,enabled=false;
  // Diagnostics must not depend on an eligible visible player. Count browser-
  // exposed entries only, without issuing requests or printing resource URLs.
  function pageDiagnosticSummary(info,videos,manifestReader,entryMap){
    let hls=0,dash=0,shown=0;
    for(const doc of info.docs){
      for(const item of manifestReader(doc)){
        if(item.kind==='hls')hls++;
        else if(item.kind==='dash')dash++;
      }
    }
    for(const video of videos){
      const entry=entryMap.get(video);
      if(entry?.host?.isConnected&&!entry.host.hidden)shown++;
    }
    return {videos:videos.length,shown,frames:info.frames,readable:Math.max(0,info.docs.length-1),
      blocked:info.blocked,limited:info.limited,hls,dash};
  }
  function pageDiagnosticText(summary){
    const {videos,shown,frames,readable,blocked,limited,hls,dash}=summary;
    const lines=['Page Video Downloader '+VERSION,'網站已啟用',
      '可讀取影片：'+videos+'；顯示按鈕：'+shown,
      'iframe：'+frames+'；可讀取：'+readable+'；不可讀取或未載入：'+blocked,
      '文件候選 HLS：'+hls+'；DASH：'+dash+'（未確認歸屬，不代表可下載）'];
    if(limited)lines.push('超過 iframe 掃描上限：'+limited);
    if(blocked)lines.push('跨來源或沙箱 iframe 不可讀取，未嘗試跨越瀏覽器限制。');
    if(!videos)lines.push('目前未讀取到 HTML5 Video；候選資源偵測仍可獨立進行。');
    if(videos&&!shown)lines.push('已找到影片，但尚未有符合定位及可見性條件的按鈕。');
    return lines.join('\n');
  }
  function pageDiagnostic(){
    const info=discoverDocuments(document,origin),videos=allVideos(info);
    const summary=pageDiagnosticSummary(info,videos,doc=>documentManifests(doc,location.href),entries);
    const details=videos.slice(0,20).map((v,i)=>{
      const e=entries.get(v),r=videoRect(v,innerWidth,innerHeight);
      const reason=isFullscreen()?'全螢幕':!activeVideo(v)||!videoVisible(v)?'影片不可見':
        e?e.host.hidden?(e.reason||'等待畫面更新'):'已顯示':
        r.width<80||r.height<60?'可見區域太小或在視窗外':'尚未建立';
      return (i+1)+'. '+Math.round(r.width)+' × '+Math.round(r.height)+'：'+reason;
    });
    return pageDiagnosticText(summary)+'\nHLS 內容偵測：'+(ownedObserver?.count||0)+' 項監聽'+(topDocument?'\n執行位置：頂層文件':'\n執行位置：獨立播放器文件')+(details.length?'\n'+details.join('\n'):'')+
      (videos.length>20?'\n其餘略':'');
  }
  function diagnostic(video){
    if(video){
      const media=sourceFor(video,location.href);
      let details=labels[media.kind];
      if(media.via==='declared')details+='\n來源：同一播放器明確宣告的 HLS';
      if(media.kind==='blob')details+='\n播放器內可辨識的 HLS 來源數：'+(media.candidates||0)+'\n文件內候選串流清單：'+playerManifests(video,location.href).length+'（未確認歸屬）';
      if(media.url){
        try{const u=new URL(media.url);details+='\n來源（本機顯示，已省略查詢參數）：\n'+u.origin+u.pathname;}
        catch(_){}
      }
      const entry=entries.get(video);
      if(entry?.button.dataset.state==='protected')details+='\n上次下載：'+entry.button.title;
      return details+'\n'+overlayDiagnostic([video]);
    }
    return pageDiagnostic();
  }
  function overlayDiagnostic(videos){
    const lines=videos.slice(0,20).map((v,i)=>{
      const r=videoRect(v,innerWidth,innerHeight),e=entries.get(v);
      const reason=isFullscreen()?'全螢幕':!e?'尚未建立':e.host.hidden?(e.reason||'等待畫面更新'):'已顯示';
      return (i+1)+'. '+Math.round(r.width)+' × '+Math.round(r.height)+(v.ownerDocument&&v.ownerDocument!==document?'（iframe）':'')+'：'+reason;
    });
    return '可見影片：'+videos.length+'\n'+lines.join('\n')+(videos.length>20?'\n其餘略':'');
  }
  function formatETA(sec){
    if(sec>=3600)return Math.floor(sec/3600)+'h '+Math.floor(sec%3600/60)+'m';
    return Math.floor(sec/60)+'m '+sec%60+'s';
  }
  function status(entry,label,protection=null){
    if(!entry)return;
    entry.button.title=label;entry.button.setAttribute('aria-label',label);entry.button.dataset.progress='';
    if(protection){
      entry.label.textContent='受保護';
      entry.detail.textContent=protection.kind==='drm_format'?'DRM 格式':protection.kind==='aes128'?'AES-128':protection.kind==='sample_aes'?'樣本加密':'不支援的加密';
      entry.bar.style.width='0%';entry.button.dataset.state='protected';return;
    }
    entry.label.textContent=label==='下載影片'?'下載':label.includes('已交付')||label.startsWith('下載完成')?'完成':label==='下載已取消'?'已取消':label.startsWith('正在')?'處理中':'重試';
    entry.detail.textContent=label==='下載影片'?'原始畫質':label.startsWith('下載完成')?'檔案已儲存':label.includes('已交付')?label.startsWith('MP4')?'MP4':'原始 TS':label==='下載已取消'?'點擊重新下載':'';
    entry.bar.style.width=label.includes('已交付')||label.startsWith('下載完成')?'100%':'0%';
    entry.button.dataset.state=label==='下載影片'?'idle':label.includes('已交付')||label.startsWith('下載完成')?'done':label.startsWith('正在')?'busy':label==='下載已取消'?'idle':'error';
  }
  // A visible overlay is the notification surface. Menu-only downloads
  // still need one error message when no overlay is available.
  function shouldAlertFailure(entry,notify,protection){
    return !!notify&&(!protection||!entry?.host?.isConnected||entry.host.hidden);
  }
  function updateProgress(entry,label,detail,ratio){
    if(!entry)return;
    entry.label.textContent=label;entry.detail.textContent=detail;
    entry.bar.style.width=Math.max(0,Math.min(100,ratio*100))+'%';
    entry.button.title='點擊取消｜'+label+' '+detail;entry.button.setAttribute('aria-label',entry.button.title);
    entry.button.dataset.state='busy';
    entry.button.dataset.progress=/^\d{1,3}%$/.test(label)?label:'';
  }
  // 07. Download orchestration: source -> transport -> optional remux -> metadata -> export.
  // Snapshot the page before async operations and stop if the associated video changes.
  async function download(video,entry=null,manual=null,disk=false,selectQuality=false,inlineChoice=null){
    if(!enabled||!siteAllowed()||!activeVideo(video)||busy.has(video))return;
    closeQualityMenu();busy.add(video);if(entry)entry.button.disabled=true;
    status(entry,'正在辨識來源');
    const finish=(label,notify=false,protection=null)=>{
      busy.delete(video);jobs.delete(video);if(entry)entry.button.disabled=false;status(entry,label,protection);
      if(shouldAlertFailure(entry,notify,protection))alert(label);
    };
    try{
      const initialPage=location.href;
      let initial=sourceFor(video,initialPage,manual);
      const candidates=!manual&&!disk&&!selectQuality&&initial.kind==='blob'?playerManifests(video,initialPage).filter(x=>x.kind==='hls'):[];
      if(candidates.length){
        manual=automaticManifest(video,initialPage,candidates);
        if(manual)initial=sourceFor(video,initialPage,manual);
      }
      const automaticBlob=!manual&&!disk&&initial.kind==='blob';
      if(automaticBlob){
        const blob=playerBlob(video,initialPage);
        if(localBlobURL(blob,initialPage)){manual={video,page:initialPage,blob,url:blob,localBlob:true};initial=sourceFor(video,initialPage,manual);}
      }
      if(disk&&initial.kind==='blob'){
        manual=askManifest(video,initialPage);
        if(!manual){finish('下載已取消');return;}
        initial=sourceFor(video,initialPage,manual);
      }
      // The picker must be invoked synchronously from the explicit click.
      let fileHandle=null;
      if(disk){
        if(initial.kind!=='hls'){finish('大型磁碟模式僅支援 HLS fMP4',true);return;}
        if(!window.isSecureContext||typeof window.showSaveFilePicker!=='function'){finish('此瀏覽器不支援磁碟串流儲存',true);return;}
        if(exportSettings().hash){finish('磁碟串流不支援 SHA-256，請先關閉雜湊選項',true);return;}
        try{
          fileHandle=await window.showSaveFilePicker({suggestedName:'video.mp4',types:[{description:'MP4',accept:{'video/mp4':['.mp4']}}],excludeAcceptAllOption:true});
        }catch(e){finish(e?.name==='AbortError'?'下載已取消':'無法開啟儲存視窗，請在影片按鈕上使用 Shift + 點擊',e?.name!=='AbortError');return;}
      }
      if(!['direct','unknown','hls','localblob'].includes(initial.kind)){finish(labels[initial.kind],true);return;}
      const media=await confirmFormat(initial),current=sourceFor(video,location.href,manual);
      if(!enabled||location.href!==initialPage||!activeVideo(video)||current.kind==='drm'||current.url!==initial.url){finish('影片來源已變更，請重試',true);return;}
      if(!['direct','hls','localblob'].includes(media.kind)){finish(labels[media.kind]+(media.reason?'：'+media.reason:''),true);return;}
      const snapshot=snapshotProvenance(video,media.kind),settings=exportSettings();
      const title=(document.title||'video').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,100)||'video';
      if(media.kind==='localblob'){
        const page=location.href,controller=new AbortController();
        jobs.set(video,controller);
        if(entry){entry.button.disabled=false;entry.button.title='點擊取消下載';}
        const valid=()=>!controller.signal.aborted&&enabled&&siteAllowed()&&activeVideo(video)&&location.href===page&&sourceFor(video,page,manual).kind==='localblob'&&sourceFor(video,page,manual).url===initial.url;
        updateProgress(entry,'下載 Blob','本機 MP4',0);
        let result;
        try{result=await readLocalBlob(media.url,valid,controller.signal);}
        catch(e){
          // Never offer another source after a protection/validation failure.
          if(automaticBlob&&valid()&&e instanceof HLSError&&e.message.startsWith('Blob：無法直接讀取')){
            finish('一般 Blob 無法直接讀取');
            const next=automaticManifest(video,page,playerManifests(video,page).filter(x=>x.kind==='hls'));
            if(next)return download(video,entry,next);
            alert('這個 Blob 無法直接下載。請播放影片後再試一次。');
            return;
          }
          throw e;
        }
        const embedded=await saveMedia(result,title,snapshot,settings,valid,label=>updateProgress(entry,label,'本機處理',1));
        finish(embedded?'MP4 已交付儲存（XMP）':'MP4 已交付儲存（來源 JSON）');return;
      }
      if(media.kind==='hls'){
        const page=location.href,controller=new AbortController();
        jobs.set(video,controller);
        if(entry){entry.button.disabled=false;entry.button.title='點擊取消下載';}
        const valid=()=>!controller.signal.aborted&&enabled&&siteAllowed()&&activeVideo(video)&&location.href===page&&sourceFor(video,location.href,manual).url===initial.url&&!video.mediaKeys&&!encrypted.has(video);
        const progress=(i,n,p)=>{
          if(p.repairing){updateProgress(entry,'補齊片段','正在核對備用畫質',1);return;}
          const speed=p.bytes/p.seconds,eta=Math.max(0,Math.round(p.seconds*(n-i)/i));
          const quality=p.quality?.height?p.quality.height+'p · ':'';
          updateProgress(entry,Math.round(i/n*100)+'%',quality+(speed/1048576).toFixed(1)+' MiB/s · '+formatETA(eta),i/n);
        };
        if(fileHandle){
          const saved=await streamExport(fileHandle,sink=>hlsDownload(media.url,valid,progress,hlsRead,controller,delay,sink),snapshot,settings,valid);
          if(shouldSaveInfo(settings,saved.embedded)){
            try{saveInfo(saved.info,(fileHandle.name||title+'.mp4').replace(/\.mp4$/i,''));}catch(_){alert('MP4 已儲存，來源 JSON 建立失敗。');}
          }
          finish(saved.embedded?'MP4 已交付儲存（XMP）':'MP4 已交付儲存（來源 JSON）');return;
        }
        const duration=positiveNumber(video.duration)||candidates.find(x=>x.playlist?.duration)?.playlist.duration;
        let result=await hlsDownload(media.url,valid,progress,hlsRead,controller,delay,null,inlineChoice||(selectQuality?(message,defaultValue)=>prompt(message,defaultValue):null),true,duration);
        const suffix=tsResultSuffix(result);
        if(result.repairedSegments?.length){
          // Mixed SPS/sample descriptions cannot share the MP4 initialization
          // segment. Keep the independently decodable TS packets instead.
          await saveMedia(result,title+suffix,snapshot,settings,valid);
          finish('TS 已交付儲存'+suffix);return;
        }
        if(result.ext==='ts'){
          const original=result;
          try{
            updateProgress(entry,'轉為 MP4','無重新編碼',0);
            result=await remuxTS(original,valid,(i,n)=>updateProgress(entry,'封裝 '+Math.round(i/n*100)+'%','原始畫質',i/n));
          }catch(e){
            if(!valid())hlsFail('HLS：下載已取消或影片已變更');
            result=original;
          }
        }
        if(!valid())hlsFail('HLS：下載已取消或影片已變更');
        const embedded=await saveMedia(result,title+suffix,snapshot,settings,valid,label=>updateProgress(entry,label,'本機處理',1));
        finish((result.ext==='mp4'?(embedded?'MP4 已交付儲存（XMP）':'MP4 已交付儲存（來源 JSON）'):'原始 TS 已交付儲存（來源 JSON）')+suffix);return;
      }
      // For direct MP4, try a normal bounded fetch so metadata can be attached.
      // Preserve the established GM_download path when this is unsupported.
      // A denied HTTP response is not a reason to retry via another mechanism.
      if(media.ext==='mp4'){
        const page=location.href,controller=new AbortController();
        jobs.set(video,controller);
        if(entry){entry.button.disabled=false;entry.button.title='點擊取消下載';}
        const valid=()=>!controller.signal.aborted&&enabled&&siteAllowed()&&activeVideo(video)&&location.href===page&&sourceFor(video,location.href,manual).url===initial.url&&!video.mediaKeys&&!encrypted.has(video);
        let fetched=null;
        try{
          updateProgress(entry,'下載 MP4','準備來源資料',0);
          fetched=await hlsRead(media.url,HLS_LIMIT,valid,false,controller.signal);
        }catch(e){
          if(!valid())hlsFail('下載已取消或影片已變更');
          if(e instanceof HLSError&&e.status>=400&&e.status<500)throw e;
          // CORS, capacity, timeout or unsupported fetch: use normal native download.
        }
        if(fetched){
          // Do not save HTML/error payloads mislabeled as video.
          if(inspectAppendableMP4([fetched.bytes])==='invalid_mp4')hlsFail('MP4：伺服器未回傳有效的影片容器');
          if(protectedInit(fetched.bytes))hlsFail('MP4：偵測到受保護的媒體標記，不支援');
          const result={parts:[fetched.bytes],ext:'mp4',mime:'video/mp4'};
          const embedded=await saveMedia(result,title,snapshot,settings,valid,label=>updateProgress(entry,label,'本機處理',1));
          finish(embedded?'MP4 已交付儲存（XMP）':'MP4 已交付儲存（來源 JSON）');return;
        }
        jobs.delete(video);if(entry)entry.button.disabled=true;
      }
      status(entry,'正在下載');
      GM_download({url:media.url,name:title+'.'+media.ext,saveAs:false,
        onload:async()=>{
          // Native download does not expose file bytes. The sidecar records
          // provenance without claiming a checksum or embedded metadata.
          try{
            const info=buildInfo(snapshot,{ext:media.ext},'native_download_sidecar');
            saveInfo(await addDigest(info,null,settings.hash),title);
            finish('下載完成（來源 JSON）');
          }catch(_){finish('下載完成，來源 JSON 建立失敗',true);}
        },onerror:()=>finish('下載失敗：來源或瀏覽器限制',true),ontimeout:()=>finish('下載逾時',true)});
    }catch(e){
      const cancelled=e instanceof HLSError&&(e.message==='下載已取消'||jobs.get(video)?.signal.aborted&&/下載已取消|影片已變更/.test(e.message));
      finish(cancelled?'下載已取消':e instanceof HLSError?e.message:'下載失敗',!cancelled,e instanceof HLSProtectionError?e.report:null);
    }
  }
  // 08. Overlay lifecycle: isolated shadow DOM, no changes to native player CSS.
  function remove(video){
    const e=entries.get(video);
    if(e){if(openQualityEntry===e)closeQualityMenu();jobs.get(video)?.abort();e.host.remove();entries.delete(video);}
  }
  const BUTTON_W=36,BUTTON_H=36;
  const durationBadgeStyle='.duration{position:absolute;right:calc(100% + 5px);top:50%;transform:translateY(-50%);border-radius:4px;background:#111e;color:#fff;padding:3px 6px;font:11px system-ui,sans-serif;white-space:nowrap;pointer-events:none}.duration:empty,:host([data-compact]) .duration{display:none}';
  let openQualityEntry=null;
  // A single open panel keeps multiple players independent and limits listeners.
  // A normal click lists qualities and starts at once when there is only one.
  // Alt-click (advanced) also lists sources and the disk mode.
  // Source labels omit query strings, and media URLs stay in memory.
  function closeQualityMenu(restoreFocus=false){
    const e=openQualityEntry;if(!e)return;
    openQualityEntry=null;
    e.menuController?.abort();e.menuController=null;
    for(const doc of e.menuDocs||[]){
      doc.removeEventListener('pointerdown',e.menuOutside,true);
      doc.removeEventListener('keydown',e.menuEscape,true);
    }
    e.menuDocs=[];e.menuValid=null;
    e.host.removeAttribute('data-panel-open');e.host.style.zIndex='2147483000';e.panel.hidden=true;e.panel.replaceChildren();e.button.setAttribute('aria-expanded','false');
    if(restoreFocus&&!e.host.hidden&&e.host.isConnected)e.button.focus();
  }
  function panelGeometry(p,size){
    const edge=8,gap=6;
    const width=Math.max(0,Math.min(280,Math.floor(size.width)-2*edge));
    const right=Math.min(Math.max(p.left+p.width,edge+width),size.width-edge);
    const below=size.height-p.top-p.height-gap-edge,above=p.top-gap-edge;
    const up=below<150&&above>below;
    return {width,left:Math.round(right-width-p.left),up,maxHeight:Math.max(0,Math.floor(up?above:below))};
  }
  function placeQualityMenu(e,p,size){
    const g=panelGeometry(p,size);
    if(g.width<100||g.maxHeight<60){closeQualityMenu();return;}
    Object.assign(e.panel.style,{width:g.width+'px',left:g.left+'px',maxHeight:g.maxHeight+'px',
      top:g.up?'auto':p.height+6+'px',bottom:g.up?p.height+6+'px':'auto'});
  }
  function qualityRow(e,label,detail,action,disabled=false){
    const doc=e.video.ownerDocument||document,row=doc.createElement('button');
    row.type='button';row.className='option';row.disabled=!!disabled;
    const title=doc.createElement('span'),sub=doc.createElement('span');
    title.className='option-title';title.textContent=label;
    sub.className='option-detail';sub.textContent=detail;
    row.append(title,sub);
    if(action)row.addEventListener('click',ev=>{
      ev.preventDefault();ev.stopPropagation();
      if(openQualityEntry!==e||!e.menuValid?.()){closeQualityMenu();return;}
      closeQualityMenu(true);action();
    });
    e.panel.append(row);return row;
  }
  function qualityNotice(e,text){
    const doc=e.video.ownerDocument||document,node=doc.createElement('div');
    node.className='notice';node.textContent=text;e.panel.replaceChildren(node);
  }
  async function openQualityMenu(e,manual=null,advanced=false){
    if(openQualityEntry===e){closeQualityMenu();return;}
    closeQualityMenu();
    const video=e.video,page=location.href,doc=video.ownerDocument||document,docURL=doc.URL;
    if(!enabled||!siteAllowed()||!activeVideo(video)||busy.has(video)||e.host.hidden)return;
    let initial=sourceFor(video,page,manual);
    const blob=playerBlob(video,page),candidates=initial.kind==='blob'?playerManifests(video,page).filter(x=>x.kind==='hls'):[];
    if(!manual&&initial.kind==='blob'){
      manual=!advanced||candidates.length===1?automaticManifest(video,page,candidates):null;
      if(manual)initial=sourceFor(video,page,manual);
      else if(!candidates.length){download(video,e);return;}
    }
    if(!['hls','blob'].includes(initial.kind)){download(video,e,manual);return;}
    openQualityEntry=e;
    const valid=()=>openQualityEntry===e&&enabled&&siteAllowed()&&activeVideo(video)&&
      location.href===page&&doc.URL===docURL&&!busy.has(video)&&!video.mediaKeys&&!encrypted.has(video)&&!video.srcObject&&
      sourceFor(video,page,manual).kind===initial.kind&&sourceFor(video,page,manual).url===initial.url&&playerBlob(video,page)===blob;
    e.menuValid=valid;e.host.setAttribute('data-panel-open','');e.host.style.zIndex='2147483001';e.panel.hidden=false;e.button.setAttribute('aria-expanded','true');
    e.menuOutside=event=>{if(!event.composedPath().includes(e.host))closeQualityMenu();};
    e.menuEscape=event=>{if(event.key==='Escape'){event.preventDefault();closeQualityMenu(true);}};
    e.menuDocs=[...new Set([doc,document])];
    for(const d of e.menuDocs){
      d.addEventListener('pointerdown',e.menuOutside,true);
      d.addEventListener('keydown',e.menuEscape,true);
    }
    const size=viewport(video),p=corner(video.getBoundingClientRect(),size.width,size.height);
    if(!p){closeQualityMenu();return;}
    placeQualityMenu(e,p,size);
    // A tiny player has no room for choices; keep the click useful.
    if(openQualityEntry!==e&&!advanced){download(video,e,manual);return;}
    if(!valid()){if(openQualityEntry===e)closeQualityMenu();return;}
    if(initial.kind==='blob'){
      qualityNotice(e,'選擇影片來源');
      for(const candidate of candidates)qualityRow(e,candidate.display,'HLS',()=>openQualityMenu(e,manifestChoice(video,page,candidate),advanced));
      qualityRow(e,'下載本機 MP4','一般 Blob 檔案',()=>download(video,e));
      return;
    }
    qualityNotice(e,'正在讀取此影片的畫質…');
    const controller=new AbortController();e.menuController=controller;
    try{
      const r=await readHLSStage(hlsRead,initial.url,HLS_LIST_LIMIT,valid,'主播放清單',true,controller.signal,
        ()=>{if(valid())qualityNotice(e,'伺服器回應較慢，正在重試…');});
      if(!valid()||controller.signal.aborted)return;
      const plan=parseHLS(new TextDecoder().decode(r.bytes),r.url,true),master={...r,source:initial.url};
      if(plan.kind==='media'){download(video,e,manual,false,false,{variant:null,master});return;}
      const duration=positiveNumber(video.duration)||candidates.find(x=>x.playlist?.duration)?.playlist.duration;
      const options=inlineChoices(plan,duration);
      if(options.length===1&&!options[0].disabled){
        download(video,e,manual,false,false,{variant:options[0].variant,master});return;
      }
      qualityNotice(e,'選擇此影片的下載畫質');
      for(const option of options)
        qualityRow(e,option.label,option.detail,()=>download(video,e,manual,false,false,{variant:option.variant,master}),option.disabled);
      if(advanced)qualityRow(e,'大型檔案模式','僅支援 fMP4 HLS',()=>download(video,e,manual,true));
    }catch(err){
      if(!valid()||controller.signal.aborted)return;
      qualityNotice(e,err instanceof HLSError?err.message:'無法讀取畫質清單');
      if(err instanceof HLSProtectionError)status(e,err.message,err.report);
      else qualityRow(e,'重試','重新讀取畫質清單',()=>openQualityMenu(e,manual,advanced));
    }finally{if(e.menuController===controller)e.menuController=null;}
  }
  function create(video,parent){
    // Separate shadow-DOM overlay. Never alter native player layout.
    const doc=video.ownerDocument||document;
    const host=doc.createElement('div');host.dataset.pvdControl='1';
    Object.assign(host.style,{position:'fixed',top:'0',left:'0',zIndex:'2147483000',width:BUTTON_W+'px',height:BUTTON_H+'px',pointerEvents:'auto'});
    const shadow=host.attachShadow({mode:'closed'}),style=doc.createElement('style'),button=doc.createElement('button');
    style.textContent=':host{color-scheme:dark}:host([hidden]){display:none!important}.trigger{box-sizing:border-box;position:relative;display:grid;place-items:center;width:100%;height:100%;border:1px solid #ffffff36;border-radius:50%;background:#111e;color:#fff;font:12px system-ui,sans-serif;cursor:pointer;padding:0;box-shadow:0 2px 8px #0005}.trigger:hover,.trigger:focus-visible{background:#20242b}.trigger:focus-visible{outline:2px solid #8ab4f8;outline-offset:2px}.trigger:disabled{opacity:.7;cursor:wait}.icon{width:18px;height:18px;pointer-events:none}.copy{display:none;position:absolute;right:calc(100% + 6px);top:50%;transform:translateY(-50%);max-width:200px;min-width:max-content;padding:6px 8px;border-radius:6px;background:#111f;color:#fff;box-shadow:0 2px 8px #0005;text-align:left;gap:2px;pointer-events:none}.trigger:hover .copy,.trigger:focus-visible .copy{display:grid}.label{font-size:12px;font-weight:600;white-space:nowrap}.detail{font-size:10px;color:#b6beca;white-space:nowrap}.detail:empty{display:none}.track{position:absolute;left:7px;right:7px;bottom:5px;height:2px;overflow:hidden;border-radius:2px;background:#ffffff18;pointer-events:none}.bar{height:100%;width:0;background:#8ab4f8}.trigger[data-state=idle] .track{display:none}.trigger[data-state=done]{color:#81c995}.trigger[data-state=done] .bar{background:#81c995}.trigger[data-state=error],.trigger[data-state=protected]{color:#f6a5a5}.trigger[data-state=protected] .label,.trigger[data-state=error] .label{color:#f6a5a5}.trigger[data-state=busy]{color:#8ab4f8}.trigger[data-state=busy][data-progress]:not([data-progress=""]) .icon{visibility:hidden}.trigger[data-state=busy][data-progress]:not([data-progress=""])::after{content:attr(data-progress);position:absolute;inset:0;display:grid;place-items:center;font-size:10px;font-weight:600;pointer-events:none}:host([data-compact]) .icon{width:15px;height:15px}:host([data-compact]) .track{left:6px;right:6px;bottom:4px}:host([data-panel-open]) .trigger .copy{display:none}.panel{box-sizing:border-box;position:absolute;overflow:auto;overscroll-behavior:contain;background:#111f;color:#fff;border:1px solid #ffffff33;border-radius:8px;padding:4px;box-shadow:0 4px 18px #0009;font:12px system-ui,sans-serif;text-align:left}.panel[hidden]{display:none!important}.notice{padding:7px 8px;overflow-wrap:anywhere;color:#cbd0d8;font-size:11px}.option{display:grid;gap:3px;box-sizing:border-box;width:100%;border:0;border-radius:5px;background:transparent;color:#fff;padding:7px 8px;text-align:left;cursor:pointer;font:inherit}.option:hover,.option:focus-visible{background:#303640}.option:focus-visible{outline:1px solid #8ab4f8;outline-offset:-1px}.option:disabled{color:#888;cursor:not-allowed}.option-title{font-weight:600}.option-detail{font-size:10px;color:#b6beca;overflow-wrap:anywhere}';
    button.type='button';button.className='trigger';button.setAttribute('aria-expanded','false');
    button.innerHTML='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg><span class="copy"><span class="label"></span><span class="detail"></span></span><span class="track"><span class="bar" style="display:block"></span></span>';
    const panel=doc.createElement('div');panel.className='panel';panel.hidden=true;panel.setAttribute('role','group');panel.setAttribute('aria-label','此影片的下載選項');
    const duration=doc.createElement('span');duration.className='duration';button.append(duration);
    style.textContent+=durationBadgeStyle+'.trigger[data-state=idle]:has(.duration:not(:empty)) .copy{display:none}.trigger:not([data-state=idle]):is(:hover,:focus-visible) .duration,.trigger[data-state=busy] .duration,:host([data-panel-open]) .duration{display:none}';
    const e={host,button,panel,parent:null,video,duration,label:button.querySelector('.label'),detail:button.querySelector('.detail'),bar:button.querySelector('.bar')};
    status(e,'下載影片');
    button.addEventListener('pointerdown',x=>x.stopPropagation());
    button.addEventListener('click',x=>{
      x.preventDefault();x.stopPropagation();
      const job=jobs.get(video);if(job){job.abort();return;}
      if(x.shiftKey===true)download(video,e,null,true);
      else void openQualityMenu(e,null,x.altKey===true);
    });
    panel.addEventListener('pointerdown',x=>x.stopPropagation());panel.addEventListener('click',x=>x.stopPropagation());
    shadow.append(style,button,panel);host.hidden=true;doc.documentElement.appendChild(host);
    entries.set(video,e);
  }
  // Anchor inside the visible part of the video, never outside its bounds.
  function corner(r,width,height){
    const v=visibleRect(r,width,height);
    if(v.width<80||v.height<60)return null;
    const inset=v.width<120||v.height<90?6:8;
    const buttonWidth=Math.min(v.height<90?30:BUTTON_W,Math.floor(v.width)-2*inset);
    const buttonHeight=v.height<90?30:BUTTON_H;
    const right=Math.floor(v.right-inset),left=right-buttonWidth,top=Math.ceil(v.top+inset);
    if(left<v.left||top<v.top||right>v.right||top+buttonHeight>v.bottom)return null;
    return {left,top,width:buttonWidth,height:buttonHeight};
  }
  // Sites often put poster, play and hover layers beside the video in a
  // common player wrapper. Accept a nearby single-video wrapper, not a
  // broad feed container, another player or an unrelated modal.
  function playerLayer(top,video,r){
    if(top===video)return true;
    if(!top)return false;
    const doc=video.ownerDocument||document;
    for(let p=video.parentElement,depth=0;p&&p!==doc.body&&p!==doc.documentElement&&depth<6;p=p.parentElement,depth++){
      if(!p.contains(top))continue;
      const box=p.getBoundingClientRect();
      if(box.width>r.width+Math.max(48,r.width*.25)||box.height>r.height+Math.max(48,r.height*.25))continue;
      if(![...p.querySelectorAll('video')].some(v=>v!==video))return true;
    }
    return false;
  }
  function unobstructed(p,v,r){
    const top=(v.ownerDocument||document).elementsFromPoint(p.left+p.width/2,p.top+p.height/2).find(x=>!own(x));
    return playerLayer(top,v,r);
  }
  function isFullscreen(){
    return [document,...frameContexts.keys()].some(doc=>!!(doc.fullscreenElement||doc.webkitFullscreenElement))||
      [...entries.keys()].some(v=>v.webkitDisplayingFullscreen===true);
  }
  // Show a standalone control only when a download candidate exists.
  let fallbackHost=null,fallbackButton=null,standaloneJob=null;
  function shouldShowFallback(enabled,fullscreen,shown){return enabled&&!fullscreen&&shown===0;}
  // Do not infer attribution or bypass a hidden/protected player.
  function standaloneEligible(){
    // A sibling frame cannot invalidate a manifest observed in this document.
    return enabled&&siteAllowed()&&allVideos().length===0;
  }
  function standaloneCandidates(){
    if(!standaloneEligible())return [];
    const page=location.href;
    return documentManifests(document,page).filter(item=>item.kind==='hls'&&ownedManifestURL(item.url,page));
  }
  async function downloadStandalone(){
    if(standaloneJob){standaloneJob.controller.abort();return;}
    const page=location.href,candidates=standaloneCandidates();
    if(!candidates.length)return;
    const selected=preferredManifest(candidates);
    if(page!==location.href||!standaloneEligible()||!standaloneCandidates().some(x=>x.url===selected.url))return alert('影片來源已變更');
    const controller=new AbortController(),job={controller,page,progress:'…'};
    standaloneJob=job;
    const valid=()=>standaloneJob===job&&!controller.signal.aborted&&location.href===page&&standaloneEligible();
    const progress=(label)=>{job.progress=label;scheduleLayout();};
    const read=(url,limit,check,playlist,signal,_blob,_owned,reload)=>hlsRead(url,limit,check,playlist,signal,false,true,reload);
    const snapshot={schema_version:1,title:cleanText(document.title||'video',500),description:'Authorized standalone HLS',webpage_url:safePageURL(page),downloaded_at:new Date().toISOString(),source_type:'owned-public-hls',playback_resolution:null,playback_duration_seconds:null,downloader:{name:'Page Video Downloader',version:VERSION}};
    const title=(document.title||'video').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,100)||'video';
    scheduleLayout();
    try{
      const duration=candidates.find(x=>x.playlist?.duration)?.playlist.duration;
      let result=await hlsDownload(selected.url,valid,(i,n,state)=>progress(state.repairing?'…':Math.round(i/n*100)+'%'),read,controller,delay,null,null,true,duration);
      const suffix=tsResultSuffix(result);
      if(result.ext==='ts'&&!result.repairedSegments?.length){
        const original=result;
        try{result=await remuxTS(original,valid,()=>progress('MP4'));}
        catch(_){if(!valid())hlsFail('下載已取消');result=original;}
      }
      if(!valid())hlsFail('下載已取消');
      await saveMedia(result,title+suffix,snapshot,exportSettings(),valid,()=>progress('…'));
    }catch(e){if(!controller.signal.aborted||e instanceof HLSError&&!/下載已取消|影片已變更/.test(e.message))alert(e instanceof HLSError?e.message:'獨立 HLS 下載失敗');}
    finally{if(standaloneJob===job)standaloneJob=null;scheduleLayout();}
  }
  function removeFallback(){fallbackHost?.remove();fallbackHost=null;fallbackButton=null;}
  function updateFallback(candidates){
    const job=standaloneJob;
    fallbackHost.dataset.pvdMode=job?'busy':'manifest';
    fallbackButton.firstChild.nodeValue=job?job.progress:'↓';
    fallbackButton.lastElementChild.textContent=job?'':durationLabel(candidates.find(x=>x.playlist?.duration)?.playlist.duration);
    const title=job?'點擊取消下載':'下載影片';
    fallbackButton.title=title;fallbackButton.setAttribute('aria-label',title);
  }
  function syncFallback(fullscreen,shown){
    if(standaloneJob&&!standaloneEligible())standaloneJob.controller.abort();
    const candidates=shouldShowFallback(enabled,fullscreen,shown)?standaloneCandidates():[];
    if(!candidates.length&&(!standaloneJob||standaloneJob.controller.signal.aborted||fullscreen)){removeFallback();return;}
    if(fallbackHost?.isConnected){updateFallback(candidates);return;}
    const host=document.createElement('div');host.dataset.pvdControl='1';
    Object.assign(host.style,{position:'fixed',right:'12px',bottom:'12px',width:'36px',height:'36px',zIndex:'2147482999'});
    const shadow=host.attachShadow({mode:'closed'}),style=document.createElement('style'),button=document.createElement('button');
    style.textContent=':host{color-scheme:dark}button{box-sizing:border-box;width:100%;height:100%;border:1px solid #ffffff36;border-radius:50%;background:#111e;color:white;cursor:pointer;font:600 18px system-ui,sans-serif;box-shadow:0 2px 8px #0005}button:hover,button:focus-visible{background:#303640}button:focus-visible{outline:2px solid #8ab4f8;outline-offset:2px}';
    button.type='button';
    style.textContent+=durationBadgeStyle;
    const duration=document.createElement('span');duration.className='duration';
    button.append(document.createTextNode('↓'),duration);
    button.addEventListener('pointerdown',event=>event.stopPropagation());
    button.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      if(!enabled||!siteAllowed()||isFullscreen())return;
      void downloadStandalone();
    });
    shadow.append(style,button);document.documentElement.appendChild(host);fallbackHost=host;fallbackButton=button;updateFallback(candidates);
  }
  function onFullscreenChange(){
    // Hide synchronously on entry, before the next animation frame.
    if(isFullscreen()){removeFallback();closeQualityMenu();for(const e of entries.values())e.host.hidden=true;}
    scheduleLayout();scheduleScan();
  }
  function layout(){
    frame=null;const plans=[],fullscreen=isFullscreen();
    if(enabled&&!siteAllowed()){stop();return;}
    for(const e of entries.values()){
      const v=e.video;
      let p=null,reason='';
      if(fullscreen)reason='全螢幕';
      else if(!activeVideo(v)||!videoVisible(v))reason='影片不可見';
      else{
        const r=v.getBoundingClientRect();
        const size=viewport(v);
        p=corner(r,size.width,size.height);
        if(!p)reason='可見區域太小或在視窗外';
        else if(!unobstructed(p,v,r)){p=null;reason='其他頁面元素遮擋';}
      }
      plans.push([e,p,reason]);
    }
    for(const [e,p,reason] of plans){
      e.reason=reason;e.host.hidden=!p;
      if(openQualityEntry===e&&(!p||!e.menuValid?.()))closeQualityMenu();
      if(p){
        const width=p.width+'px',height=p.height+'px',transform='translate3d('+p.left+'px,'+p.top+'px,0)';
        if(e.host.style.width!==width)e.host.style.width=width;
        if(e.host.style.height!==height)e.host.style.height=height;
        e.host.toggleAttribute('data-compact',p.width<BUTTON_W||p.height<BUTTON_H);
        const label=durationLabel(e.video.duration);
        if(e.duration.textContent!==label)e.duration.textContent=label;
        if(e.host.style.transform!==transform)e.host.style.transform=transform;
        if(openQualityEntry===e)placeQualityMenu(e,p,viewport(e.video));
      }
    }
    syncFallback(fullscreen,plans.filter(([,p])=>!!p).length);
  }
  function scheduleLayout(){if(enabled&&frame===null)frame=requestAnimationFrame(layout);}
  function scan(){
    timer=null;if(!enabled)return;if(!siteAllowed()){stop();return;}
    const info=discoverDocuments(document,origin);
    syncFrameContexts(info.docs.slice(1));
    const videos=allVideos(info),present=new Set(videos);
    for(const [v,e] of entries){
      if(!present.has(v)||!activeVideo(v)||!e.host.isConnected||e.parent&&!e.parent.contains(v))remove(v);
    }
    for(const v of observed)if(!present.has(v)){videoResize(v)?.unobserve(v);observed.delete(v);}
    for(const v of videos){
      if(!observed.has(v)){observed.add(v);videoResize(v)?.observe(v);}
      const r=v.getBoundingClientRect();
      if(r.width<80||r.height<60)continue;
      if(!entries.has(v))create(v,null);
    }
    scheduleLayout();
  }
  function scheduleScan(){if(enabled&&timer===null)timer=setTimeout(scan,120);}
  function own(n){return n?.nodeType===1&&!!n.closest('[data-pvd-control]');}
  function onScroll(){
    scheduleLayout();
    clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{scheduleScan();},150);
  }
  function onMedia(e){
    if(e.target?.tagName==='VIDEO'){
      if(e.type==='encrypted')encrypted.add(e.target);
      scheduleScan();scheduleLayout();
    }
  }
  function relevantMutation(records){
    return records.some(r=>!own(r.target)&&(r.type==='attributes'?[...observed].some(v=>r.target===v||r.target.contains(v)):[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!own(n))));
  }
  function frameLoad(e){if(e.target?.tagName==='IFRAME')scheduleScan();}
  function videoResize(v){return v.ownerDocument&&v.ownerDocument!==document?frameContexts.get(v.ownerDocument)?.resize:resize;}
  const fullEvents=['fullscreenchange','webkitfullscreenchange','webkitbeginfullscreen','webkitendfullscreen'];
  const mediaEvents=['loadedmetadata','durationchange','play','encrypted'];
  function detachFrame(doc,ctx){
    stopDiscovery(doc);ctx.observer?.disconnect();ctx.resize?.disconnect();
    // A navigated WindowProxy may now be cross-origin; its old document is gone.
    try{ctx.win.removeEventListener('scroll',onScroll,true);ctx.win.removeEventListener('resize',scheduleScan);}catch(_){}
    doc.removeEventListener('load',frameLoad,true);
    for(const event of fullEvents)doc.removeEventListener(event,onFullscreenChange,true);
    for(const event of mediaEvents)doc.removeEventListener(event,onMedia,true);
    frameContexts.delete(doc);
  }
  function syncFrameContexts(docs){
    const wanted=new Set(docs);
    for(const [doc,ctx] of frameContexts)if(!wanted.has(doc))detachFrame(doc,ctx);
    for(const doc of docs){
      if(frameContexts.has(doc)||!doc.defaultView)continue;
      const win=doc.defaultView;
      const ctx={win,observer:null,resize:null};
      // Use the owning document's observers, with top-level cleanup.
      if(typeof win.ResizeObserver==='function')ctx.resize=new win.ResizeObserver(()=>{scheduleLayout();scheduleScan();});
      if(typeof win.MutationObserver==='function'){
        ctx.observer=new win.MutationObserver(records=>{if(relevantMutation(records))scheduleScan();});
        ctx.observer.observe(doc.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden']});
      }
      win.addEventListener('scroll',onScroll,{passive:true,capture:true});
      win.addEventListener('resize',scheduleScan,{passive:true});
      doc.addEventListener('load',frameLoad,true);
      for(const event of fullEvents)doc.addEventListener(event,onFullscreenChange,true);
      for(const event of mediaEvents)doc.addEventListener(event,onMedia,true);
      frameContexts.set(doc,ctx);startDiscovery(doc);
    }
  }
  // Observers/listeners exist only on locally enabled sites, and are removed on disable.
  function start(){
    if(enabled||!siteAllowed()||!document.body)return;enabled=true;startDiscovery(document);
    if(typeof ResizeObserver==='function')resize=new ResizeObserver(()=>{scheduleLayout();scheduleScan();});
    observer=new MutationObserver(records=>{
      if(relevantMutation(records))scheduleScan();
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden']});
    document.addEventListener('load',frameLoad,true);
    window.addEventListener('scroll',onScroll,{passive:true,capture:true});
    window.addEventListener('resize',scheduleScan,{passive:true});
    for(const event of ['fullscreenchange','webkitfullscreenchange','webkitbeginfullscreen','webkitendfullscreen'])document.addEventListener(event,onFullscreenChange,true);
    for(const event of mediaEvents)document.addEventListener(event,onMedia,true);
    scan();
  }
  function stop(){
    enabled=false;stopOwnedObserver();standaloneJob?.controller.abort();removeFallback();closeQualityMenu();for(const doc of [...discoveryContexts.keys()])stopDiscovery(doc);for(const controller of jobs.values())controller.abort();observer?.disconnect();resize?.disconnect();observer=null;resize=null;
    clearTimeout(timer);timer=null;clearTimeout(scrollTimer);scrollTimer=null;observed.clear();
    if(frame!==null)cancelAnimationFrame(frame);frame=null;
    document.removeEventListener('load',frameLoad,true);
    for(const [doc,ctx] of frameContexts)detachFrame(doc,ctx);
    window.removeEventListener('scroll',onScroll,true);window.removeEventListener('resize',scheduleScan);
    for(const event of ['fullscreenchange','webkitfullscreenchange','webkitbeginfullscreen','webkitendfullscreen'])document.removeEventListener(event,onFullscreenChange,true);
    for(const event of mediaEvents)document.removeEventListener(event,onMedia,true);
    for(const v of entries.keys())remove(v);
  }
  // 09. Tampermonkey menu and local settings
  function current(){return chooseVideo(allVideos(),innerWidth,innerHeight);}
  if(topDocument){
  GM_registerMenuCommand('啟用／停用目前網站',()=>{
    const set=new Set(disabledOrigins());
    if(set.has(origin))set.delete(origin);else set.add(origin);
    GM_setValue(KEY,[...set]);reconcile();
  });
  GM_registerMenuCommand('切換額外來源 JSON（預設關閉）',()=>{
    const next=!exportSettings().json;GM_setValue(INFO_KEY,next);
    alert('額外來源 JSON：'+(next?'開啟':'關閉')+'。無法內嵌來源時仍會產生 JSON。');
  });
  GM_registerMenuCommand('切換 SHA-256（預設關閉）',()=>{
    const next=!exportSettings().hash;GM_setValue(HASH_KEY,next);
    alert('SHA-256：'+(next?'開啟':'關閉')+'。啟用時輸出 JSON，雜湊上限 128 MiB。');
  });
  GM_registerMenuCommand('診斷目前影片',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    alert(pageDiagnostic());
  });
  GM_registerMenuCommand('指定 Blob 網址下載',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const page=location.href;
    const videos=allVideos();
    const candidates=[...new Set(videos.map(v=>playerBlob(v,page)).filter(url=>url&&matchingBlobVideo(videos,url,page)))];
    const raw=prompt('請貼上目前頁面中你有權下載的 MP4 Blob 網址。僅本次使用，不儲存網址；MediaSource 串流不支援直接讀取。'+
      (candidates.length===1?'\n已自動填入目前唯一符合條件的 Blob。':''),candidates.length===1?candidates[0]:'');
    if(raw===null)return;
    const url=localBlobURL(raw.trim(),page);
    if(!url)return alert('請輸入目前網站的完整 blob: 網址');
    if(location.href!==page)return alert('頁面已變更，請重試');
    const info=discoverDocuments(document,origin);
    const report=blobMatchReport(allVideos(info),url,page);
    const video=report.video;
    if(!video)return alert(blobMatchMessage(report,info.frames,info.docs.length-1,info.blocked,info.limited));
    if(busy.has(video))return alert('目前影片正在下載');
    download(video,entries.get(video),{video,page,blob:url,url,localBlob:true});
  });
  GM_registerMenuCommand('指定目前影片的 M3U8',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const video=current(),page=location.href;
    if(!video)return alert(diagnostic(null));
    if(busy.has(video))return alert('目前影片正在下載');
    if(video.mediaKeys||encrypted.has(video)||video.srcObject)return alert('不支援受保護或非檔案媒體');
    const blob=playerBlob(video,page);
    if(!blob)return alert('目前播放器不是 Blob 串流，請使用一般下載按鈕');
    const raw=prompt('請貼上你有權下載、且已確認屬於目前影片的未加密 M3U8 播放清單完整網址。網址只用於本次下載，不會儲存。');
    if(!raw)return;
    if(!/^https?:\/\//i.test(raw.trim()))return alert('請輸入完整的 HTTP(S) M3U8 網址');
    const media=classify(raw.trim(),page,'application/vnd.apple.mpegurl');
    if(media.kind!=='hls')return alert('無法辨識 M3U8 播放清單網址');
    try{if(new URL(media.url).hash)throw Error('fragment');hlsURL(media.url,page);}catch(_){return alert('不安全的播放清單網址');}
    if(location.href!==page||!video.isConnected||playerBlob(video,page)!==blob)return alert('影片來源已變更，請重試');
    download(video,entries.get(video),{video,page,blob,url:media.url,hls:true});
  });
  GM_registerMenuCommand('選擇候選串流來源',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const page=location.href,video=current();
    if(!video)return alert(diagnostic(null));
    if(busy.has(video))return alert('目前影片正在下載');
    const selected=askManifest(video,page);
    if(selected)download(video,entries.get(video),selected);
  });
  GM_registerMenuCommand('選擇 HLS 下載畫質',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const page=location.href,video=current();
    if(!video)return alert(diagnostic(null));
    if(busy.has(video))return alert('目前影片正在下載');
    const media=sourceFor(video,page);
    if(media.kind==='blob'){
      const selected=askManifest(video,page);
      if(selected)download(video,entries.get(video),selected,false,true);
    }else if(media.kind==='hls')download(video,entries.get(video),null,false,true);
    else alert('此功能僅支援 HLS 影音串流');
  });
  GM_registerMenuCommand('大型 HLS fMP4 磁碟儲存',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const video=current();if(!video)return alert(diagnostic(null));
    download(video,entries.get(video),null,true);
  });
  if(localImportOrigin(location.href))GM_registerMenuCommand('匯入自有 AES-128 HLS 本機資料夾',()=>{void runLocalImport();});
  GM_registerMenuCommand('取消所有進行中的下載',()=>{for(const controller of jobs.values())controller.abort();localImportController?.abort();standaloneJob?.controller.abort();});
  GM_registerMenuCommand('選擇影片下載',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const page=location.href, candidates=visibleVideos(allVideos(),innerWidth,innerHeight);
    if(!candidates.length)return alert(diagnostic(null));
    const list=candidates.map((x,i)=>(i+1)+'. '+Math.round(x.r.width)+' × '+Math.round(x.r.height)+(x.playing?'（播放中）':'')+'｜'+labels[sourceFor(x.video,page).kind]).join('\n');
    const raw=prompt('請輸入要下載的影片編號：\n'+list,candidates.length===1?'1':'');
    if(raw===null)return;
    if(raw===null)return;
    const video=selectVideo(candidates,raw);
    if(!video)return alert('無效的影片編號');
    if(page!==location.href||!visibleVideos([video],innerWidth,innerHeight).length)return alert('影片已變更或不可見，請重試');
    download(video,entries.get(video));
  });
  GM_registerMenuCommand('下載目前影片',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const video=current();if(video)download(video,entries.get(video));else alert(diagnostic(null));
  });
  }
  // Start Resource Timing collection at document-start; defer DOM work until
  // the body exists. Storage revocation stops each independent root.
  function reconcile(){
    if(!siteAllowed()){
      if(enabled)stop();
      else{stopOwnedObserver();stopDiscovery(document);}
      return;
    }
    startDiscovery(document);
    reconcileOwnedObserver();
    if(document.body)start();
    scheduleLayout();
  }
  function boot(){
    document.addEventListener('DOMContentLoaded',reconcile,{once:true});
    if(typeof GM_addValueChangeListener==='function'){
      GM_addValueChangeListener(KEY,reconcile);
    }
    window.addEventListener('pagehide',()=>{if(enabled)stop();else{stopOwnedObserver();stopDiscovery(document);}});
    window.addEventListener('pageshow',reconcile);
    reconcile();
  }
  if(typeof document!=='undefined')boot();
})();
