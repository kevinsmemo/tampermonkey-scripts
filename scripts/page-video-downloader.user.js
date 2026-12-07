// ==UserScript==
// @name         Page Video Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      1.1.0
// @description  Save direct HTML5 video files on locally enabled sites.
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
  const labels={direct:'直接影片',unknown:'HTTP 影片來源，格式尚未確認',hls:'HLS（M3U8）串流，暫不支援下載',dash:'DASH（MPD）串流，暫不支援下載',blob:'Blob／MediaSource 串流，無法直接儲存',drm:'偵測到 MediaKeys 或加密媒體',object:'MediaStream／srcObject，非直接檔案',empty:'播放器尚未提供來源，請先播放',invalid:'不支援的來源格式',iframe:'未找到本頁影片，可能使用 iframe 播放器',none:'未找到可見影片',ambiguous:'有多個可見影片，請使用個別下載按鈕'};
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
      if(/\.m3u8$/i.test(u.pathname)||/mpegurl/i.test(type))return {kind:'hls'};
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
    if(video)return labels[sourceFor(video,location.href).kind];
    const all=[...document.querySelectorAll('video')];
    if(!all.length)return labels[document.querySelector('iframe')?'iframe':'none'];
    return all.some(v=>{const r=v.getBoundingClientRect();return r.width>=120&&r.height>=90&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;})?labels.ambiguous:labels.none;
  }
  function status(entry,label){
    if(entry){entry.button.title=label;entry.button.setAttribute('aria-label',label);entry.button.textContent=label==='下載影片'?'↓':label==='下載完成'?'✓':'!';}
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
      if(!['direct','unknown'].includes(initial.kind)){finish(labels[initial.kind],true);return;}
      const media=await confirmFormat(initial),current=sourceFor(video,location.href);
      if(!enabled||!video.isConnected||current.kind==='drm'||current.url!==initial.url){finish('影片來源已變更，請重試',true);return;}
      if(media.kind!=='direct'){finish(labels[media.kind]+(media.reason?'：'+media.reason:''),true);return;}
      const title=(document.title||'video').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,100)||'video';
      status(entry,'正在下載');
      GM_download({url:media.url,name:title+'.'+media.ext,saveAs:true,
        onload:()=>finish('下載完成'),onerror:()=>finish('下載失敗：來源或瀏覽器限制',true),ontimeout:()=>finish('下載逾時',true)});
    }catch(_){finish('下載失敗',true);}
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
