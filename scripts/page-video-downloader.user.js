// ==UserScript==
// @name         Page Video Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      1.2.2
// @description  Save direct HTML5 files and unencrypted HLS VOD on locally enabled sites.
// @match        https://*/*
// @match        http://*/*
// @noframes
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_download
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self) return;
  const KEY='pvd-enabled-origins-v1', origin=location.origin;
  const formats={'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/ogg':'ogv','video/x-m4v':'m4v','video/mpeg':'mpeg'};
  const labels={direct:'直接影片',unknown:'HTTP 影片來源，格式尚未確認',hls:'HLS（M3U8）串流：支援未加密的完整點播影片',dash:'DASH（MPD）串流，暫不支援下載',blob:'Blob／MediaSource 串流，無法直接儲存',drm:'偵測到 MediaKeys 或加密媒體',object:'MediaStream／srcObject，非直接檔案',empty:'播放器尚未提供來源，請先播放',invalid:'不支援的來源格式',iframe:'未找到本頁影片，可能使用 iframe 播放器',none:'未找到可見影片',ambiguous:'有多個可見影片，請使用個別下載按鈕'};
  function enabledOrigins(){
    const value=GM_getValue(KEY,[]);
    return Array.isArray(value)?value.filter(x=>typeof x==='string'):[];
  }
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
  function sourceFor(video,base){
    if(video.mediaKeys||encrypted.has(video))return {kind:'drm'};
    if(video.srcObject)return {kind:'object'};
    const sources=[...video.querySelectorAll('source[src]')];
    if(video.currentSrc){
      const declared=sources.find(s=>s.src===video.currentSrc);
      return classify(video.currentSrc,base,declared?.type||video.getAttribute('type')||'');
    }
    const src=video.getAttribute('src');
    if(src)return classify(src,base,video.getAttribute('type')||'');
    if(sources.length===1)return classify(sources[0].src,base,sources[0].type||'');
    return {kind:'empty'};
  }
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
  // HLS VOD: bounded, explicit-click, ordinary Fetch/CORS only.
  // No key retrieval, DRM handling, remote services, or playback interception.
  const HLS_LIMIT=512*1024*1024, HLS_SEGMENTS=4000, HLS_LIST_LIMIT=2*1024*1024;
  class HLSError extends Error {}
  function hlsFail(message){throw new HLSError(message);}
  function hlsURL(raw,base){
    let url;try{url=new URL(raw,base);}catch(_){hlsFail('HLS：無效的媒體網址');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||
       (base.startsWith('https:')&&url.protocol!=='https:'))hlsFail('HLS：不安全的媒體網址');
    return url.href;
  }
  function attributes(value){
    const out={};const re=/(?:^|,)([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;while((m=re.exec(value)))out[m[1]]=m[2].replace(/^"|"$/g,'');
    return out;
  }
  function parseHLS(raw,base){
    const lines=raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
    if(lines[0]!=='#EXTM3U')hlsFail('HLS：伺服器未回傳有效播放清單');
    for(const l of lines){
      if(/^#EXT-X-(?:KEY|SESSION-KEY):/.test(l)&&attributes(l.slice(l.indexOf(':')+1)).METHOD!=='NONE')hlsFail('HLS：加密或受保護串流，不支援');
      if(/^#EXT-X-(?:BYTERANGE|DISCONTINUITY|GAP|SKIP|DEFINE|I-FRAMES-ONLY)(?::|$)/.test(l))hlsFail('HLS：此清單使用尚未支援的分段格式');
    }
    if(lines.some(l=>l.startsWith('#EXT-X-STREAM-INF:'))){
      const variants=[],audio=new Map();
      for(const l of lines)if(l.startsWith('#EXT-X-MEDIA:')){
        const a=attributes(l.slice(13));
        if(a.TYPE==='AUDIO'&&a['GROUP-ID']){
          audio.set(a['GROUP-ID'],(audio.get(a['GROUP-ID'])||false)||!!a.URI);
        }
      }
      for(let i=0;i<lines.length;i++)if(lines[i].startsWith('#EXT-X-STREAM-INF:')){
        const a=attributes(lines[i].slice(18)),uri=lines[i+1];
        if(!uri||uri.startsWith('#'))continue;
        // Avoid video-only downloads when an external audio rendition is required.
        if(a.AUDIO&&(!audio.has(a.AUDIO)||audio.get(a.AUDIO)))continue;
        if(a.CODECS&&!/(?:avc[13]|hev1|hvc1|vp0[89]|av01|mp4v|dvhe|dvh1)/i.test(a.CODECS)&&!a.RESOLUTION)continue;
        variants.push({url:hlsURL(uri,base),bandwidth:Number(a.BANDWIDTH)||0});
      }
      if(!variants.length)hlsFail('HLS：無可用的單一影音串流（可能使用分離音軌）');
      variants.sort((a,b)=>b.bandwidth-a.bandwidth);
      return {kind:'master',variants};
    }
    if(!lines.includes('#EXT-X-ENDLIST'))hlsFail('HLS：直播或尚未完整的點播清單，不支援');
    let map=null,pending=false,seenSegment=false;const segments=[];
    for(const l of lines.slice(1)){
      if(l.startsWith('#EXT-X-MAP:')){
        const a=attributes(l.slice(11));
        if(!a.URI||a.BYTERANGE||seenSegment)hlsFail('HLS：不支援此初始化片段格式');
        const u=hlsURL(a.URI,base);
        if(map&&map!==u)hlsFail('HLS：多個初始化片段，暫不支援');
        map=u;
      }else if(l.startsWith('#EXTINF:')){
        if(pending)hlsFail('HLS：缺少媒體片段');
        pending=true;
      }else if(!l.startsWith('#')){
        if(!pending)hlsFail('HLS：播放清單結構不完整');
        segments.push(hlsURL(l,base));pending=false;seenSegment=true;
        if(segments.length>HLS_SEGMENTS)hlsFail('HLS：片段數超過上限');
      }
    }
    if(!segments.length||pending)hlsFail('HLS：找不到完整媒體片段');
    return {kind:'media',map,segments};
  }
  function validTS(bytes){
    if(bytes.length<376||bytes.length%188!==0)return false;
    for(let i=0;i<bytes.length;i+=188)if(bytes[i]!==0x47||((bytes[i+3]&0xc0)!==0))return false;
    return true;
  }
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
    const options={credentials:'same-origin',signal};
    // Standard open-ended byte range, as used by media clients.
    // Do not modify credentials, referrer, URL or access permissions.
    if(playlist)options.headers={Range:'bytes=0-'};
    return options;
  }
  function completeHLSResponse(status,range,length,actual){
    if(length>0&&length!==actual)return false;
    if(status!==206||!range)return true;
    const m=/^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(range.trim());
    return !!m&&Number(m[1])===0&&Number(m[2])+1===Number(m[3])&&Number(m[3])===actual;
  }
  async function hlsRead(url,limit,valid,playlist=false){
    if(!valid())hlsFail('HLS：影片已變更或網站已停用');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    try{
      const r=await fetch(url,hlsRequestOptions(playlist,controller.signal));
      if(!r.ok)hlsFail('HLS：伺服器回應 HTTP '+r.status);
      if(r.url)hlsURL(r.url,url);
      const length=Number(r.headers.get('content-length')||0);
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
      if(!completeHLSResponse(r.status,r.headers.get('content-range'),length,total))hlsFail('HLS：伺服器僅提供不完整的資源');
      const bytes=new Uint8Array(total);let offset=0;
      for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
      return {bytes,url:r.url||url};
    }catch(e){
      if(e instanceof HLSError)throw e;
      hlsFail(e?.name==='AbortError'?'HLS：讀取逾時':'HLS：讀取失敗（可能為 CORS、網路或存取限制）');
    }finally{clearTimeout(timer);}
  }
  // Identify which request failed without exposing the media URL or tokens.
  async function readHLSStage(read,url,limit,valid,stage,playlist=false){
    try{return await read(url,limit,valid,playlist);}
    catch(e){
      if(e instanceof HLSError){
        const message=e.message.replace(/^HLS：/,'');
        const hint=/HTTP 404\b/.test(message)?'；請重新整理頁面並播放後重試，若仍失敗則該資源可能已失效':'';
        hlsFail('HLS ['+stage+']：'+message+hint);
      }
      throw e;
    }
  }
  async function hlsDownload(url,valid,progress,read=hlsRead){
    let plan=null;const visited=new Set();
    for(let depth=0;depth<4;depth++){
      if(visited.has(url))hlsFail('HLS：播放清單循環');
      visited.add(url);
      const r=await readHLSStage(read,url,HLS_LIST_LIMIT,valid,depth===0?'主播放清單':'子播放清單 '+depth,true);
      plan=parseHLS(new TextDecoder().decode(r.bytes),r.url);
      if(plan.kind==='media')break;
      url=plan.variants[0].url;
    }
    if(plan?.kind!=='media')hlsFail('HLS：播放清單層級過多');
    const parts=[];let used=0;const ext=plan.map?'mp4':'ts';
    async function take(url,stage){
      if(!valid())hlsFail('HLS：影片已變更或網站已停用');
      const r=await readHLSStage(read,url,Math.min(64*1024*1024,HLS_LIMIT-used),valid,stage);
      used+=r.bytes.byteLength;
      if(used>HLS_LIMIT)hlsFail('HLS：超過 512 MiB 下載上限');
      return r.bytes;
    }
    if(plan.map){
      const bytes=await take(plan.map,'初始化片段'),types=boxTypes(bytes);
      if(protectedInit(bytes))hlsFail('HLS：偵測到受保護的初始化片段');
      if(!types.includes('ftyp')||!types.includes('moov'))hlsFail('HLS：不支援的 MP4 初始化片段');
      parts.push(bytes);
    }
    for(let i=0;i<plan.segments.length;i++){
      const bytes=await take(plan.segments[i],'影片片段 '+(i+1)+'/'+plan.segments.length);
      if(ext==='ts'?!validTS(bytes):!boxTypes(bytes).includes('moof')||!boxTypes(bytes).includes('mdat'))hlsFail('HLS：媒體片段格式異常或受保護，未儲存不完整影片');
      parts.push(bytes);progress(i+1,plan.segments.length);
    }
    if(!valid())hlsFail('HLS：影片已變更或網站已停用');
    return {parts,ext,mime:ext==='ts'?'video/mp2t':'video/mp4'};
  }
  function saveHLS(result,title){
    const blob=new Blob(result.parts,{type:result.mime}),url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=title+'.'+result.ext;
    link.style.display='none';link.dataset.pvdControl='1';document.body.appendChild(link);
    try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  }

  function chooseVideo(videos,width,height){
    const candidates=videos.map(video=>{
      const r=video.getBoundingClientRect();
      const area=Math.max(0,Math.min(r.right,width)-Math.max(r.left,0))*Math.max(0,Math.min(r.bottom,height)-Math.max(r.top,0));
      return {video,area,playing:!video.paused&&!video.ended};
    }).filter(x=>x.area>10000).sort((a,b)=>Number(b.playing)-Number(a.playing)||b.area-a.area);
    if(!candidates.length)return null;
    const [a,b]=candidates;
    return b&&a.playing===b.playing&&b.area>=a.area*.85?null:a.video;
  }
  function sameBox(a,b){
    return ['top','right','bottom','left'].every(k=>Math.abs(a[k]-b[k])<=3);
  }
  function nativeHost(video){
    const r=video.getBoundingClientRect();
    if(r.width<120||r.height<90)return null;
    // Only reuse an existing, already-positioned wrapper with the same
    // bounds. No style/class changes to the original video or its parent.
    for(let p=video.parentElement,d=0;p&&p!==document.body&&d<8;p=p.parentElement,d++){
      if(!p.matches('div,section,figure,article'))continue;
      const css=getComputedStyle(p);
      if(css.position==='static'||css.display==='contents'||!sameBox(r,p.getBoundingClientRect()))continue;
      if([...p.querySelectorAll('video')].some(v=>v!==video))continue;
      return p;
    }
    return null;
  }
  const entries=new Map(),busy=new WeakSet();
  let observer=null,resize=null,timer=null,frame=null,scrollTimer=null,scrolling=false,enabled=false;
  function diagnostic(video){
    if(video){
      const media=sourceFor(video,location.href);
      let details=labels[media.kind];
      if(media.url){
        try{const u=new URL(media.url);details+='\n來源（本機顯示，已省略查詢參數）：\n'+u.origin+u.pathname;}
        catch(_){}
      }
      return details;
    }
    const all=[...document.querySelectorAll('video')];
    if(!all.length)return labels[document.querySelector('iframe')?'iframe':'none'];
    return all.some(v=>{const r=v.getBoundingClientRect();return r.width>=120&&r.height>=90&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;})?labels.ambiguous:labels.none;
  }
  function status(entry,label){
    if(entry){entry.button.title=label;entry.button.setAttribute('aria-label',label);entry.button.textContent=label==='下載影片'?'↓':(label==='下載完成'||label==='已交付瀏覽器儲存')?'✓':'!';}
  }
  async function download(video,entry=null){
    if(!enabled||!enabledOrigins().includes(origin)||!video?.isConnected||busy.has(video))return;
    busy.add(video);if(entry)entry.button.disabled=true;
    status(entry,'正在辨識來源');
    const finish=(label,notify=false)=>{
      busy.delete(video);if(entry)entry.button.disabled=false;status(entry,label);
      if(notify)alert(label);
    };
    try{
      const initial=sourceFor(video,location.href);
      if(!['direct','unknown','hls'].includes(initial.kind)){finish(labels[initial.kind],true);return;}
      const media=await confirmFormat(initial),current=sourceFor(video,location.href);
      if(!enabled||!video.isConnected||current.kind==='drm'||current.url!==initial.url){finish('影片來源已變更，請重試',true);return;}
      if(!['direct','hls'].includes(media.kind)){finish(labels[media.kind]+(media.reason?'：'+media.reason:''),true);return;}
      const title=(document.title||'video').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,100)||'video';
      if(media.kind==='hls'){
        const page=location.href;
        const valid=()=>enabled&&enabledOrigins().includes(origin)&&video.isConnected&&location.href===page&&sourceFor(video,location.href).url===initial.url&&!video.mediaKeys&&!encrypted.has(video);
        const result=await hlsDownload(media.url,valid,(i,n)=>{
          status(entry,'HLS 下載中 '+i+'/'+n);
          if(entry)entry.button.textContent=Math.round(i/n*100)+'%';
        });
        saveHLS(result,title);finish('已交付瀏覽器儲存');return;
      }
      status(entry,'正在下載');
      GM_download({url:media.url,name:title+'.'+media.ext,saveAs:true,
        onload:()=>finish('下載完成'),onerror:()=>finish('下載失敗：來源或瀏覽器限制',true),ontimeout:()=>finish('下載逾時',true)});
    }catch(e){finish(e instanceof HLSError?e.message:'下載失敗',true);}
  }
  function remove(video){
    const e=entries.get(video);
    if(e){e.host.remove();resize?.unobserve(video);entries.delete(video);}
  }
  function create(video,parent){
    const host=document.createElement('div');
    host.dataset.pvdControl='1';
    Object.assign(host.style,{position:parent?'absolute':'fixed',top:parent?'12px':'0',right:parent?'12px':'auto',left:parent?'auto':'0',zIndex:parent?'10':'2147483000',width:'40px',height:'36px',pointerEvents:'auto'});
    const shadow=host.attachShadow({mode:'closed'}),style=document.createElement('style'),button=document.createElement('button');
    style.textContent='button{box-sizing:border-box;width:40px;height:36px;border:0;border-radius:8px;background:rgba(0,0,0,.65);color:#fff;font:24px system-ui;cursor:pointer;padding:0}button:disabled{opacity:.6;cursor:wait}';
    button.type='button';
    const e={host,button,parent,video};status(e,'下載影片');
    button.addEventListener('pointerdown',x=>x.stopPropagation());
    button.addEventListener('click',x=>{x.preventDefault();x.stopPropagation();download(video,e);});
    shadow.append(style,button);
    if(!parent)host.hidden=true;
    (parent||document.body).appendChild(host);
    entries.set(video,e);resize?.observe(video);
  }
  function corner(r,width,height){
    const left=r.right-52,top=r.top+12;
    if(r.width<120||r.height<90||left<0||top<0||left+40>width||top+36>height)return null;
    return {left:Math.round(left),top:Math.round(top)};
  }
  function layout(){
    frame=null;
    const plans=[];
    for(const e of entries.values()){
      if(e.parent)continue;
      const v=e.video;
      if(scrolling||!v.isConnected||document.fullscreenElement){plans.push([e,null]);continue;}
      const r=v.getBoundingClientRect(),p=corner(r,innerWidth,innerHeight);
      if(p){
        const top=document.elementsFromPoint(p.left+20,p.top+18).find(x=>!x.closest('[data-pvd-control]'));
        if(top!==v&&!v.parentElement?.contains(top)) {plans.push([e,null]);continue;}
      }
      plans.push([e,p]);
    }
    for(const [e,p] of plans){
      e.host.hidden=!p;
      if(p){const transform='translate3d('+p.left+'px,'+p.top+'px,0)';if(e.host.style.transform!==transform)e.host.style.transform=transform;}
    }
  }
  function scheduleLayout(){if(enabled&&frame===null)frame=requestAnimationFrame(layout);}
  function scan(){
    timer=null;if(!enabled)return;
    for(const [v,e] of entries){
      if(!v.isConnected||!e.host.isConnected||e.parent&&!e.parent.contains(v))remove(v);
    }
    for(const v of document.querySelectorAll('video')){
      const r=v.getBoundingClientRect();
      if(r.width<120||r.height<90)continue;
      if(!entries.has(v))create(v,nativeHost(v));
    }
    scheduleLayout();
  }
  function scheduleScan(){if(enabled&&timer===null)timer=setTimeout(scan,120);}
  function own(n){return n?.nodeType===1&&!!n.closest('[data-pvd-control]');}
  function onScroll(){
    scrolling=true;
    for(const e of entries.values())if(!e.parent)e.host.hidden=true;
    clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{scrolling=false;scheduleLayout();scheduleScan();},150);
  }
  function onMedia(e){
    if(e.target?.tagName==='VIDEO'){
      if(e.type==='encrypted')encrypted.add(e.target);
      scheduleScan();scheduleLayout();
    }
  }
  function start(){
    if(enabled)return;enabled=true;
    if(typeof ResizeObserver==='function')resize=new ResizeObserver(()=>{scheduleLayout();scheduleScan();});
    observer=new MutationObserver(records=>{
      if(records.some(r=>!own(r.target)&&[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!own(n))))scheduleScan();
    });
    observer.observe(document.body,{subtree:true,childList:true});
    window.addEventListener('scroll',onScroll,{passive:true,capture:true});
    window.addEventListener('resize',scheduleScan,{passive:true});
    document.addEventListener('fullscreenchange',scheduleLayout);
    for(const event of ['loadedmetadata','play','encrypted'])document.addEventListener(event,onMedia,true);
    scan();
  }
  function stop(){
    enabled=false;observer?.disconnect();resize?.disconnect();observer=null;resize=null;
    clearTimeout(timer);timer=null;clearTimeout(scrollTimer);scrolling=false;
    if(frame!==null)cancelAnimationFrame(frame);frame=null;
    window.removeEventListener('scroll',onScroll,true);window.removeEventListener('resize',scheduleScan);
    document.removeEventListener('fullscreenchange',scheduleLayout);
    for(const event of ['loadedmetadata','play','encrypted'])document.removeEventListener(event,onMedia,true);
    for(const v of entries.keys())remove(v);
  }
  function current(){return chooseVideo([...document.querySelectorAll('video')],innerWidth,innerHeight);}
  GM_registerMenuCommand('啟用／停用目前網站',()=>{
    const set=new Set(enabledOrigins());
    if(set.has(origin)){set.delete(origin);GM_setValue(KEY,[...set]);stop();}
    else{set.add(origin);GM_setValue(KEY,[...set]);start();}
  });
  GM_registerMenuCommand('診斷目前影片',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    alert(diagnostic(current()));
  });
  GM_registerMenuCommand('下載目前影片',()=>{
    if(!enabled)return alert('請先啟用目前網站');
    const video=current();if(video)download(video,entries.get(video));else alert(diagnostic(null));
  });
  if(enabledOrigins().includes(origin))start();
})();
