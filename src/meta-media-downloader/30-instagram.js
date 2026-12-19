  // Instagram adapter. Separate from the Threads UI and post detection.
  // Implements the download workflow independently; no imported IG Helper
  // or Instagram Download Button implementation, resources or runtime libraries.
  // 8.6.0: Passive response capture for Instagram. Runs at document-start so
  // GraphQL/API JSON payloads already loaded by Instagram itself are captured
  // in memory with zero extra requests, avoiding carousel auto-advance and
  // fixing SPA-navigated Stories that are not embedded in <script> tags.
  const igEarlyCapture=(()=>{
    const installedWindows=new WeakSet();
    const MAX_LEN=4000000,MAX_PENDING=16,MAX_PENDING_CHARS=8000000;
    let pending=[],pendingChars=0,sink=null;
    function sameOrigin(raw,baseOrigin){
      if(!raw)return true;
      try{return new URL(raw,location.href).origin===baseOrigin;}catch(_){return false;}
    }
    function shouldInspect(rawUrl,contentType,baseOrigin){
      if(!sameOrigin(rawUrl,baseOrigin))return false;
      const ct=String(contentType||'').toLowerCase();
      if(ct.includes('json'))return true;
      if(!ct||ct.includes('text/plain')||ct.includes('javascript')){
        try{return /^\/(?:api|graphql|ajax)\b/i.test(new URL(rawUrl,location.href).pathname);}catch(_){return false;}
      }
      return false;
    }
    function push(text,url){
      if(typeof text!=='string'||!text||text.length>MAX_LEN)return;
      if(sink){try{sink(text,url);}catch(_){}return;}
      // Only queue likely media payloads before DOMContentLoaded.
      if(!/carousel_media|edge_sidecar_to_children|image_versions2|video_versions/.test(text))return;
      if(pending.length>=MAX_PENDING||pendingChars+text.length>MAX_PENDING_CHARS){
        while(pending.length&&(pending.length>=MAX_PENDING||pendingChars+text.length>MAX_PENDING_CHARS)){
          pendingChars-=pending.shift().text.length;
        }
      }
      pending.push({text,url});pendingChars+=text.length;
    }
    function install(win){
      if(!win||typeof win!=='object'||installedWindows.has(win))return false;
      installedWindows.add(win);
      const baseOrigin=location.origin;
      try{
        const origFetch=win['fetch'];
        if(typeof origFetch==='function'){
          win['fetch']=function mmdPassiveFetch(...args){
            const reqUrl=typeof args[0]==='string'?args[0]:args[0]?.url||'';
            const promise=origFetch.apply(this,args);
            try{
              if(promise&&typeof promise.then==='function'){
                promise.then(res=>{
                  try{
                    if(!res||!res.ok||typeof res.clone!=='function')return;
                    const resUrl=res.url||reqUrl;
                    const ct=res.headers?.get?.('content-type')||'';
                    if(!shouldInspect(resUrl,ct,baseOrigin))return;
                    res.clone().text().then(text=>push(text,resUrl),()=>{});
                  }catch(_){}
                },()=>{});
              }
            }catch(_){}
            return promise;
          };
        }
      }catch(_){}
      try{
        const XHR=win['XMLHttpRequest'];
        const proto=XHR?.prototype;
        if(proto&&typeof proto.open==='function'&&typeof proto.send==='function'){
          const meta=new WeakMap();
          const origOpen=proto.open,origSend=proto.send;
          proto.open=function mmdPassiveOpen(method,url,...rest){
            try{meta.set(this,{url:typeof url==='string'?url:String(url||''),hooked:false});}catch(_){}
            return origOpen.call(this,method,url,...rest);
          };
          proto.send=function mmdPassiveSend(...args){
            try{
              const info=meta.get(this);
              if(info&&!info.hooked&&typeof this.addEventListener==='function'){
                info.hooked=true;
                this.addEventListener('load',()=>{
                  try{
                    if(this.status<200||this.status>=300)return;
                    if(this.responseType&&this.responseType!=='text')return;
                    const resUrl=this.responseURL||info.url;
                    const ct=typeof this.getResponseHeader==='function'?this.getResponseHeader('content-type')||'':'';
                    if(!shouldInspect(resUrl,ct,baseOrigin))return;
                    push(this.responseText,resUrl);
                  }catch(_){}
                },{passive:true});
              }
            }catch(_){}
            return origSend.apply(this,args);
          };
        }
      }catch(_){}
      return true;
    }
    function connect(fn){
      sink=fn;
      const queued=pending;pending=[];pendingChars=0;
      for(const item of queued){try{fn(item.text,item.url);}catch(_){}}
    }
    return {install,connect,push};
  })();

  function initInstagram() {
    const CLASS='meta-media-ig-tools',bound=new WeakMap();
    const videoFallbacks=new Map(),mediaToolbars=new Map();
    let fallbackLayoutPending=false;
    const gridEntries=new Map();let gridLayer=null,gridFrame=null,gridScrolling=false;
    const css=document.createElement('style');
    css.textContent=[
      '.meta-media-ig-anchor{position:relative!important}',
      '.'+CLASS+'{position:absolute;top:15px;right:15px;display:flex;flex-direction:row;align-items:center;gap:8px;z-index:5;line-height:0;background:rgba(0,0,0,.35);backdrop-filter:none;-webkit-backdrop-filter:none;padding:6px 8px;border-radius:12px;box-shadow:0 4px 12px rgba(0,0,0,.2);border:1px solid rgba(255,255,255,.1);box-sizing:border-box}',
      '.'+CLASS+' button{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;min-width:26px;box-sizing:border-box;padding:4px;border:0;border-radius:6px;background:transparent;color:white;cursor:pointer;line-height:0}',
      '.'+CLASS+' button:hover{background:rgba(255,255,255,.25)}',
      '.'+CLASS+' button:disabled{opacity:.6;cursor:wait}',
      '.'+CLASS+' button:focus-visible{outline:2px solid white;outline-offset:2px}',
      '.'+CLASS+' svg{display:block;width:18px;height:18px;flex:none}',
      '.'+CLASS+'-floating{position:fixed;top:72px;right:18px;z-index:9999}',
      '.'+CLASS+'-story-inset{position:fixed!important;right:auto!important;left:0;top:0;transition:none!important;z-index:2147483000;background:rgba(0,0,0,.45);padding:4px 6px;border:0;border-radius:9px;box-shadow:none}',
      '.'+CLASS+'-story-inset button{width:28px;height:28px;min-width:28px;padding:3px}',
      '.'+CLASS+'-story-inset svg{width:22px;height:22px}',
      '.'+CLASS+'-story-inset[hidden]{display:none!important}',
      '.'+CLASS+'-header{position:static;display:inline-flex;flex-direction:row;align-items:center;justify-content:center;flex:0 0 auto;gap:8px;margin:0 8px 0 0;padding:0;border:0;border-radius:0;box-shadow:none;background:transparent;backdrop-filter:none;-webkit-backdrop-filter:none;z-index:auto}',
      '.'+CLASS+'-header button{color:inherit;width:28px;height:28px;min-width:28px;padding:3px}',
      '.'+CLASS+'-header button:hover{background:rgba(128,128,128,.15)}',
      '.'+CLASS+'-header svg{width:22px;height:22px}',
      '.'+CLASS+'-header button:focus-visible{outline-color:currentColor}',
      '.'+CLASS+'-video-portal{position:fixed!important;top:0;left:0;right:auto;margin:0;z-index:2147483000;pointer-events:auto;flex-direction:row;gap:6px;padding:3px 5px;border-radius:8px}',
      '.'+CLASS+'-media-overlay{position:absolute!important;top:12px;right:12px;z-index:10;background:rgba(0,0,0,.45);padding:4px 6px;border:0;border-radius:9px;box-shadow:none;gap:8px}',
      '.'+CLASS+'-media-overlay button,.'+CLASS+'-video-portal button{width:28px;height:28px;min-width:28px;padding:3px}',
      '.'+CLASS+'-media-overlay svg,.'+CLASS+'-video-portal svg{width:22px;height:22px}',
      '.'+CLASS+'-video-portal{background:rgba(0,0,0,.45);padding:4px 6px;border:0;border-radius:9px;box-shadow:none;gap:8px}',
      '.'+CLASS+'-media-overlay[hidden],.'+CLASS+'-video-portal[hidden]{display:none!important}',
      '.mmd-ig-grid-layer{position:fixed;inset:0;z-index:1000;pointer-events:none;contain:layout style paint;overflow:hidden}',
      '.'+CLASS+'-grid-portal{position:absolute!important;left:0;right:auto;top:0;width:40px;height:36px;padding:4px 6px;gap:0;border:0;border-radius:9px;background:rgba(0,0,0,.55);box-shadow:none;pointer-events:auto;backdrop-filter:none;-webkit-backdrop-filter:none}',
      '.'+CLASS+'-grid-portal button{width:28px;height:28px;min-width:28px;padding:3px}',
      '.'+CLASS+'-grid-portal svg{width:22px;height:22px}',
      '.'+CLASS+'-grid-portal[hidden]{display:none!important}',
      '.mmd-large-icons .'+CLASS+'-grid-portal{width:48px;height:44px}',
      '.mmd-ig-grid-layer.mmd-ig-scrolling{visibility:hidden}',
      '@media(hover:hover){.mmd-hover-thumbs .mmd-ig-grid-layer .'+CLASS+'-grid-portal{opacity:1}.mmd-hover-thumbs .mmd-ig-grid-layer .'+CLASS+'-grid-portal:not(.mmd-grid-hover):not(:focus-within){opacity:0;pointer-events:none}}',
      '.meta-media-ig-more-row{display:flex!important;flex-direction:row!important;align-items:center!important;flex:0 0 auto!important;width:auto!important;min-width:0!important;white-space:nowrap!important}'

    ].join('');
    (document.head||document.documentElement).append(css);
    function icon(button,name){downloadIcon(button,name);}
    const profileNames=/^[A-Za-z0-9._]{1,30}$/;
    const reserved=new Set(['accounts','direct','explore','reels','reel','p','tv','stories','about','developer','privacy','terms','challenge','web','api']);
    let scanPending=false, previousPath=location.pathname;
    const visible=e=>{
      const r=e.getBoundingClientRect();
      return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&
        getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
    };

    function igIdentity(raw) {
      try {
        const u=new URL(raw,location.href);
        if(u.protocol!=='https:'||!(/^(?:www\.)?instagram\.com$/i.test(u.hostname)))return null;
        const m=/^\/(?:(?:[A-Za-z0-9._]+)\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{3,24})\/?$/.exec(u.pathname);
        if(!m)return null;
        return {code:m[2],kind:m[1]==='p'?'p':'reel',path:'/'+(m[1]==='p'?'p':'reel')+'/'+m[2]+'/'};
      }catch(_){return null;}
    }

    function igMediaId(code) {
      if(!/^[A-Za-z0-9_-]{3,24}$/.test(code))return null;
      let result=0n;
      const symbols='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      for(const c of code)result=result*64n+BigInt(symbols.indexOf(c));
      return result.toString();
    }

    function igURLs(root) {
      return new Set([...root.querySelectorAll('a[href]')].map(a=>igIdentity(a.href)?.code).filter(Boolean));
    }

    function postIdentity(card) {
      // Timestamp links are preferred over links appearing inside captions.
      const timeLinks=[...card.querySelectorAll('time')].map(t=>igIdentity(t.closest('a[href]')?.href)).filter(Boolean);
      const ids=timeLinks.length?timeLinks:[...card.querySelectorAll('a[href]')].map(a=>igIdentity(a.href)).filter(Boolean);
      const codes=new Set(ids.map(x=>x.code));
      if(codes.size===1)return ids[0];
      return null;
    }

    function igAsset(raw,type) {
      const url=mediaURL(raw);
      if(!url)return null;
      const u=new URL(url);
      // Only actual media CDN hosts; never save a web page as MP4.
      if(!/(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/i.test(u.hostname))return null;
      if(type==='video'&&!/\.mp4$/i.test(u.pathname))return null;
      return url;
    }

    function igParse(record) {
      if(!record||typeof record!=='object')return {files:[],total:0,missing:0};
      const root=record.media||record;
      const sidecar=root.edge_sidecar_to_children?.edges;
      const attachments=Array.isArray(root.carousel_media)&&root.carousel_media.length
        ?root.carousel_media:Array.isArray(sidecar)&&sidecar.length?sidecar.map(x=>x.node):[root];
      const files=[],seen=new Set();
      let missing=0;
      for(const [position,raw] of attachments.slice(0,30).entries()){
        const item=raw?.node||raw;
        if(!item){missing++;continue;}
        const video=item.is_video===true||Number(item.media_type)===2||
          /Video/i.test(item.__typename||'')||!!item.video_url||!!item.video_versions?.length;
        const type=video?'video':'image';
        const variants=video?item.video_versions:(item.image_versions2?.candidates||item.display_resources);
        const candidates=(Array.isArray(variants)?variants:[]).map(v=>({
          url:igAsset(v?.url||v?.src,type),
          area:(Number(v?.width||v?.config_width)||0)*(Number(v?.height||v?.config_height)||0)
        })).filter(x=>x.url).sort((a,b)=>b.area-a.area);
        const url=candidates[0]?.url||igAsset(video?item.video_url:item.display_url,type);
        if(!url){missing++;continue;}
        const key=new URL(url).pathname;
        if(seen.has(key))continue;
        seen.add(key);
        const aliases=[...new Set([url,...candidates.map(v=>v.url)].map(u=>new URL(u).pathname))];
        const posterVariants=item.image_versions2?.candidates||item.display_resources||[];
        const posters=video?[item.display_url,item.thumbnail_src,
          ...(Array.isArray(posterVariants)?posterVariants.map(v=>v?.url||v?.src):[])]
          .map(u=>igAsset(u,'image')).filter(Boolean).map(u=>new URL(u).pathname):[];
        files.push({type,url,position:position+1,aliases,posters});
      }
      return {files,total:attachments.length,missing,
        owner:root.user?.username||root.owner?.username||null,
        taken:root.taken_at||root.taken_at_timestamp||null,
        code:root.code||root.shortcode||null,
        postKind:root.product_type==='clips'?'reel':null,
        caption:typeof root.caption?.text==='string'?root.caption.text:
          typeof root.edge_media_to_caption?.edges?.[0]?.node?.text==='string'?root.edge_media_to_caption.edges[0].node.text:null};
    }

    function igRecordMatches(record,code,id) {
      if(!record||typeof record!=='object')return false;
      const found=record.code||record.shortcode;
      if(found&&code)return found===code;
      const pk=record.pk||record.id;
      return !!id&&typeof pk!=='number'&&String(pk||'').split('_')[0]===id;
    }

    // A reel record containing only its cover is not complete, even if
    // its single image would satisfy the generic media completeness test.
    function completeIGPost(data,identity){
      if(!completeMediaRecord(data))return false;
      return identity.kind!=='reel'||!!exactReelFile(data);
    }
    function preferIGRecord(current,candidate,identity){
      if(!candidate?.files?.length)return current;
      if(identity.kind==='reel'){
        const a=current?.files?.some(f=>f.type==='video'),b=candidate.files.some(f=>f.type==='video');
        if(a!==b)return b?candidate:current;
      }
      return better(current,candidate);
    }
    const igJsonSourceSupported=(()=>{
      let ok=false;
      try{JSON.parse('{"pk":1234567890123456789}',(k,v,ctx)=>{if(k==='pk'&&ctx?.source==='1234567890123456789')ok=true;return v;});}catch(_){}
      return ok;
    })();
    function parseStoryJSON(str){
      // A numeric Instagram ID can exceed Number.MAX_SAFE_INTEGER.
      if(!/"(?:pk|id)"\s*:\s*\d{16,}/.test(str))return JSON.parse(str);
      if(igJsonSourceSupported)return JSON.parse(str,(key,value,ctx)=>
        (key==='pk'||key==='id')&&typeof value==='number'&&/^\d{16,}$/.test(ctx?.source||'')?ctx.source:value);
      // Fallback for engines without JSON.parse source access (e.g. older Safari).
      return JSON.parse(str.replace(/([{,]\s*"(?:pk|id)"\s*:\s*)(\d{16,})(?=[,\s}\]])/g,'$1"$2"'));
    }
    function createIGPassiveCache(){
      const posts=new Map(),stories=new Map(),storyReels=new Map();
      const MAX_POSTS=64,MAX_STORIES=128,MAX_REELS=32,MAX_LEN=4000000;
      function lruSet(map,key,value,max){
        if(map.has(key))map.delete(key);
        map.set(key,value);
        while(map.size>max)map.delete(map.keys().next().value);
      }
      function cachePost(raw){
        const code=raw.code||raw.shortcode;
        if(typeof code!=='string'||!/^[A-Za-z0-9_-]{3,24}$/.test(code))return;
        const parsed=igParse(raw);
        if(!parsed.files.length)return;
        const prev=posts.get(code);
        const identity={code,kind:parsed.postKind==='reel'?'reel':'p'};
        const next=prev?preferIGRecord(prev,parsed,identity):parsed;
        lruSet(posts,code,next,MAX_POSTS);
      }
      function cacheStoryItem(item,ownerHint){
        if(!item||typeof item!=='object')return;
        const id=String(item.pk||item.id||'').split('_')[0];
        if(!/^\d+$/.test(id))return;
        const parsed=igParse(item);
        if(parsed.files.length!==1||parsed.missing)return;
        const dash=parsed.files[0].type==='video'?dashBest(item.video_dash_manifest):null;
        const files=dash?[{...parsed.files[0],dash}]:parsed.files;
        const prev=stories.get(id);
        const owner=parsed.owner||ownerHint||prev?.owner||null;
        const entry={...parsed,files,owner,total:1,missing:0,photoWithMusic:photoWithMusic(item,dash)};
        lruSet(stories,id,entry,MAX_STORIES);
        if(owner){
          let set=storyReels.get(owner);
          if(!set){set=new Set();lruSet(storyReels,owner,set,MAX_REELS);}
          set.add(id);
        }
      }
      function ingestObject(root){
        if(!root||typeof root!=='object')return;
        let count=0;
        (function visit(x,depth){
          if(!x||typeof x!=='object'||depth>40||++count>40000)return;
          if(Array.isArray(x)){for(const y of x)visit(y,depth+1);return;}
          if(Array.isArray(x.items)&&x.user?.username){
            for(const item of x.items)
              if(item&&(item.product_type==='story'||item.expiring_at))cacheStoryItem(item,x.user.username);
          }
          if((x.product_type==='story'||x.expiring_at)&&(x.pk||x.id)&&(x.image_versions2||x.video_versions)){
            cacheStoryItem(x,x.user?.username||x.owner?.username||null);
          }else if((x.code||x.shortcode)&&(Array.isArray(x.carousel_media)||Array.isArray(x.edge_sidecar_to_children?.edges)||
            x.video_versions?.length||x.video_url||x.image_versions2?.candidates?.length||x.display_url)){
            cachePost(x);
          }
          for(const [k,v] of Object.entries(x))if(k!=='video_versions'&&k!=='image_versions2')visit(v,depth+1);
        })(root,0);
      }
      function parseChunk(str){
        const trimmed=str.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;/,'').trim();
        if(!trimmed||trimmed[0]!=='{'&&trimmed[0]!=='[')return null;
        return parseStoryJSON(trimmed);
      }
      function ingestText(text){
        if(typeof text!=='string'||!text||text.length>MAX_LEN)return false;
        if(!/carousel_media|edge_sidecar_to_children|image_versions2|video_versions/.test(text))return false;
        try{
          const obj=parseChunk(text);
          if(obj){ingestObject(obj);return true;}
        }catch(_){}
        // Handle newline-delimited JSON payloads sometimes returned by IG endpoints.
        if(text.includes('\n')){
          let ok=false;
          for(const line of text.split('\n')){
            if(!/carousel_media|edge_sidecar_to_children|image_versions2|video_versions/.test(line))continue;
            try{const obj=parseChunk(line);if(obj){ingestObject(obj);ok=true;}}catch(_){}
          }
          return ok;
        }
        return false;
      }
      function getPost(code){return code&&posts.get(code)||null;}
      function getStory(identity){
        if(!identity||identity.highlight)return null;
        if(identity.id)return stories.get(identity.id)||null;
        const set=storyReels.get(identity.owner);
        if(!set||set.size!==1)return null;
        const [onlyId]=set;
        return stories.get(onlyId)||null;
      }
      return {ingestText,ingestObject,getPost,getStory,
        stats:()=>({posts:posts.size,stories:stories.size})};
    }
    const passiveCache=createIGPassiveCache();
    igEarlyCapture.connect(passiveCache.ingestText);
    function igCollect(doc,identity) {
      let best={files:[],total:0,missing:0};
      const id=identity.id||igMediaId(identity.code||'');
      for(const el of doc.querySelectorAll('script[type="application/json"],script[type="application/ld+json"]')){
        const str=el.textContent||'';
        if(str.length>4000000||!(identity.code&&str.includes(identity.code)||id&&str.includes(id)))continue;
        let obj;try{obj=identity.owner?parseStoryJSON(str):JSON.parse(str)}catch(_){continue;}
        let count=0;
        function visit(x,depth){
          if(!x||typeof x!=='object'||depth>32||++count>25000)return;
          if(Array.isArray(x)){for(const y of x)visit(y,depth+1);return;}
          if(igRecordMatches(x,identity.code,id)){
            const p=igParse(x);
            best=preferIGRecord(best,p,identity);
          }
          for(const [k,v] of Object.entries(x))if(k!=='video_versions'&&k!=='image_versions2')visit(v,depth+1);
        }
        visit(obj,0);
      }
      return best;
    }

    // Passive safety mode: never issue authenticated web/API requests.

    function igDom(scope,onlyVisible=false){
      const result=[],seen=new Set();
      const videos=[...scope.querySelectorAll('video')].filter(v=>!onlyVisible||visible(v));
      const posters=new Set(videos.map(v=>v.poster).filter(Boolean).map(u=>{try{return new URL(u).pathname}catch(_){return ''}}));
      let missing=0;
      for(const node of scope.querySelectorAll('img,video')){
        if(onlyVisible&&!visible(node))continue;
        const video=node.tagName==='VIDEO',r=node.getBoundingClientRect();
        if(!video){
          if(node.closest('header,nav,aside')||/profile picture|avatar|頭像|大頭貼/i.test(node.alt||''))continue;
          if(r.width<150||r.height<110)continue;
          // An image inside the same player may be its poster.
          if(node.parentElement?.querySelector('video'))continue;
        }
        const url=igAsset(directURL(node),video?'video':'image');
        if(!url){if(video)missing++;continue;}
        const key=new URL(url).pathname;
        if(!video&&posters.has(key))continue;
        if(seen.has(key))continue;
        seen.add(key);result.push({type:video?'video':'image',url});
      }
      return {files:result,total:result.length+missing,missing,domOnly:true};
    }

    function better(a,b){
      if(!b?.files?.length)return a;
      if(!a?.files?.length)return b;
      const av=a.files.filter(f=>f.type==='video').length,bv=b.files.filter(f=>f.type==='video').length;
      // A verified native video must not be replaced by a poster.
      if(bv<av)return a;
      if(bv>av||b.files.length>a.files.length)return b;
      if(b.files.length===a.files.length&&a.domOnly&&!b.domOnly)return b;
      return a;
    }

    // Carousel auto-advance (8.1.0). Instagram mounts only ~3 slides at a
    // time, so "download all" steps through the post's own Next control and
    // records each visible slide. The script still sends no requests; the
    // clicks only trigger Instagram's own lazy loading. Completeness is proved
    // by reaching the end (Next gone), never by guessing from mounted slides.
    const CAROUSEL_NEXT='[aria-label="Next"],[aria-label="下一步"],[aria-label="下一張"],[aria-label="下一個"]';
    const CAROUSEL_PREV='[aria-label="Go back"],[aria-label="Go Back"],[aria-label="Previous"],[aria-label="上一步"],[aria-label="上一張"],[aria-label="上一個"],[aria-label="返回"]';
    const CAROUSEL_MAX=20;
    let carouselBusy=0;
    function carouselControl(frame,scope,selector){
      // Search outward from the media frame, but stay inside this post.
      for(let p=frame;p&&(p===scope||scope.contains(p));p=p.parentElement){
        const hit=[...p.querySelectorAll(selector)].find(b=>visible(b)&&!b.disabled&&!b.closest('.'+CLASS));
        if(hit)return hit;
        if(p===scope)break;
      }
      return null;
    }
    function slideKey(s){return s?s.path||s.poster||s.node:null;}
    async function carouselStep(frame,scope,selector){
      const button=carouselControl(frame,scope,selector);
      if(!button)return false;
      const before=captureCurrent(frame);
      button.click();
      for(let t=0;t<30;t++){
        await new Promise(r=>setTimeout(r,100));
        const now=captureCurrent(frame);
        if(now&&(slideKey(now)!==slideKey(before)||now.node!==before?.node)){
          // Give the newly mounted image a moment to settle its src.
          if(now.type==='image'&&!now.node.complete)continue;
          return true;
        }
      }
      return false;
    }
    // Pure merge: ordered slide snapshots + (possibly partial) embedded record.
    function mergeCarouselSlides(slides,embedded,complete){
      const files=[],missingPositions=[];
      slides.forEach((s,i)=>{
        const exact=embedded?.files?.length?matchCurrent(s,embedded):null;
        if(exact)files.push({...exact,position:i+1});
        else if(s?.url)files.push({type:s.type,url:s.url,position:i+1});
        else missingPositions.push(i+1);
      });
      const missing=missingPositions.length+(complete?0:1);
      return {...(embedded||{}),files,total:slides.length,missing,missingPositions,
        carouselIncomplete:!complete,domOnly:false};
    }
    async function collectCarousel(scope,frame,embedded){
      if(!frame?.isConnected)return null;
      if(!carouselControl(frame,scope,CAROUSEL_NEXT)&&!carouselControl(frame,scope,CAROUSEL_PREV))return null;
      carouselBusy++;
      let back=0,slides=[],complete=false;
      try{
        // Rewind to the first slide so positions are real ordinals.
        while(back<CAROUSEL_MAX&&await carouselStep(frame,scope,CAROUSEL_PREV))back++;
        if(carouselControl(frame,scope,CAROUSEL_PREV))return null;
        for(;;){
          const snap=captureCurrent(frame);
          if(!snap)break;
          slides.push({type:snap.type,url:snap.url,path:snap.path,poster:snap.poster});
          // Decide completeness before restoring the user's position.
          if(!carouselControl(frame,scope,CAROUSEL_NEXT)){complete=true;break;}
          if(slides.length>=CAROUSEL_MAX)break;
          if(!await carouselStep(frame,scope,CAROUSEL_NEXT))break;
        }
        // Return to the slide the user was viewing.
        for(let i=slides.length-1;i>back;i--)if(!await carouselStep(frame,scope,CAROUSEL_PREV))break;
      }finally{carouselBusy--;scheduleIG();}
      if(settings.debug)runtime.log('ig-carousel',(complete?'complete':'incomplete')+':'+slides.length);
      return slides.length?mergeCarouselSlides(slides,embedded,complete):null;
    }

    // Anchor the controls to the stable media viewport, not an individual slide.
    function mediaNodes(scope){
      return [...scope.querySelectorAll('img,video')].filter(n=>{
        if(n.closest('header,nav,aside')||/profile picture|avatar|頭像|大頭貼/i.test(n.alt||''))return false;
        const a=n.closest('article'),owner=scope.closest('article');
        if(a&&owner&&a!==owner)return false;
        const r=n.getBoundingClientRect(),style=getComputedStyle(n);
        return r.width>=150&&r.height>=110&&style.display!=='none'&&style.visibility!=='hidden';
      });
    }
    function mediaHost(scope){
      const nodes=mediaNodes(scope).sort((a,b)=>{
        const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();
        return y.width*y.height-x.width*x.height;
      });
      const media=nodes[0];
      if(!media)return null;
      const r=media.getBoundingClientRect(),ul=media.closest('li')?.parentElement;
      const origin=ul?.tagName==='UL'&&scope.contains(ul)?ul:media;
      let host=null;
      for(let n=origin.parentElement;n&&scope.contains(n);n=n.parentElement){
        if(n.matches('li,ul,picture,img,video,header,nav,aside'))continue;
        const q=n.getBoundingClientRect();
        if(q.width>=r.width*.75&&q.width<=r.width*1.35&&
           q.height>=r.height*.75&&q.height<=r.height*1.35)host=n;
        if(host&&(q.width>r.width*1.35||q.height>r.height*1.35))break;
        if(n===scope)break;
      }
      return host;
    }
    function intersection(a,b){
      const left=Math.max(a.left,b.left),right=Math.min(a.right,b.right);
      const top=Math.max(a.top,b.top),bottom=Math.min(a.bottom,b.bottom);
      return {left,right,top,bottom,width:Math.max(0,right-left),height:Math.max(0,bottom-top)};
    }
    function clippedRect(node,frame){
      let r=intersection(node.getBoundingClientRect(),frame.getBoundingClientRect());
      for(let p=node.parentElement;p&&p!==frame;p=p.parentElement){
        const css=getComputedStyle(p),q=p.getBoundingClientRect();
        const x=/hidden|clip|auto|scroll/.test(css.overflowX),y=/hidden|clip|auto|scroll/.test(css.overflowY);
        if(x||y)r=intersection(r,{left:x?q.left:r.left,right:x?q.right:r.right,top:y?q.top:r.top,bottom:y?q.bottom:r.bottom});
      }
      return r;
    }
    function mediaPath(raw){
      if(!raw)return null;
      try{return new URL(raw).pathname;}catch(_){return null;}
    }
    function chooseVisible(entries){
      const videos=entries.filter(x=>x.type==='video');
      const candidates=entries.filter(x=>x.type==='video'||!videos.some(v=>{
        const overlap=intersection(x.rect,v.rect);
        return overlap.width*overlap.height>=Math.min(x.area,v.area)*.75;
      }));
      candidates.sort((a,b)=>b.area-a.area||b.ratio-a.ratio);
      const best=candidates[0],second=candidates[1];
      if(!best)return null;
      if(second&&second.area>=best.area*.85){
        const overlap=intersection(best.rect,second.rect);
        const path=mediaPath(best.url),other=mediaPath(second.url);
        const sameSource=!!path&&path===other;
        if(!sameSource&&overlap.width*overlap.height<Math.min(best.area,second.area)*.75)return null;
        if(!sameSource&&best.type===second.type)return null;
      }
      return best;
    }
    function captureCurrent(frame){
      if(!frame?.isConnected)return null;
      const entries=[];
      for(const node of mediaNodes(frame)){
        const full=node.getBoundingClientRect(),rect=clippedRect(node,frame);
        const area=rect.width*rect.height,ratio=area/(full.width*full.height);
        if(ratio<.45||area<15000)continue;
        const type=node.tagName==='VIDEO'?'video':'image',url=igAsset(directURL(node),type);
        entries.push({node,type,url,rect,area,ratio,poster:mediaPath(node.poster),path:mediaPath(url)});
      }
      const selected=chooseVisible(entries);
      if(!selected)return null;
      const slide=selected.node.closest('li'),list=slide?.parentElement;
      if(list?.tagName==='UL'&&frame.contains(list)){
        const slides=[...list.children].filter(x=>x.tagName==='LI'&&x.getBoundingClientRect().width>64&&x.querySelector('img,video'));
        selected.index=slides.indexOf(slide);selected.slideCount=slides.length;
      }
      return selected;
    }
    function matchCurrent(snapshot,data){
      if(!snapshot||!data?.files?.length||data.domOnly)return null;
      const candidates=data.files.filter(f=>f.type===snapshot.type);
      const matched=candidates.filter(f=>
        (snapshot.path&&(f.aliases||[mediaPath(f.url)]).includes(snapshot.path))||
        (snapshot.poster&&(f.posters||[]).includes(snapshot.poster)));
      if(matched.length===1)return matched[0];
      if(matched.length>1)return null;
      // Match by ordinal only if all real slides are mounted and metadata is complete.
      if(snapshot.slideCount>1&&data.total===snapshot.slideCount&&
         data.files.length===data.total&&!data.missing&&snapshot.index>=0){
        const indexed=data.files.find(f=>f.position===snapshot.index+1);
        if(indexed?.type===snapshot.type)return indexed;
      }
      if(data.total===1&&data.files.length===1&&!data.missing&&
         candidates.length===1&&!snapshot.slideCount)return candidates[0];
      return null;
    }
    // A direct Reel route can identify the active player even if the
    // continuous feed does not render a permalink inside that player.
    function selectRouteReel(entries,height){
      const mid=height/2;
      const candidates=entries.filter(e=>e.rect.top<=mid&&e.rect.bottom>=mid&&
        e.rect.width>=120&&e.rect.height>=Math.min(180,height*.35)&&e.area>=20000);
      const best=chooseVisible(candidates);
      if(!best)return null;
      for(const e of candidates){
        if(e===best)continue;
        const r=intersection(e.rect,best.rect);
        if(e.area>=best.area*.65&&r.width*r.height<.75*Math.min(e.area,best.area))return null;
      }
      return best;
    }
    function activeRouteReel(){
      const identity=igIdentity(location.href);
      if(!identity||identity.kind!=='reel')return null;
      const vp={left:0,top:0,right:innerWidth,bottom:innerHeight},entries=[];
      const root=document.querySelector('main,[role="main"]')||document.body;
      for(const node of mediaNodes(root)){
        if(node.closest('[role="dialog"],[aria-modal="true"]')||/audio image/i.test(node.alt||''))continue;
        const full=node.getBoundingClientRect(),rect=intersection(full,vp);
        const area=rect.width*rect.height,ratio=area/(full.width*full.height);
        if(ratio<.5||area<20000)continue;
        const type=node.tagName==='VIDEO'?'video':'image',url=igAsset(directURL(node),type);
        entries.push({node,type,url,path:mediaPath(url),poster:mediaPath(node.poster),rect,area,ratio});
      }
      const selected=selectRouteReel(entries,innerHeight);
      return selected?{identity,...selected}:null;
    }
    function activeReelFor(snapshot,scope){
      if(!snapshot?.node?.isConnected)return null;
      const active=activeRouteReel();
      if(!active)return null;
      if(active.node!==snapshot.node){
        const a=active.rect,b=snapshot.node.getBoundingClientRect(),r=intersection(a,b);
        if(r.width*r.height<.85*Math.min(a.width*a.height,b.width*b.height))return null;
        if(active.node.parentElement!==snapshot.node.parentElement&&
           !(scope?.contains(active.node)&&scope.contains(snapshot.node)))return null;
      }
      const local=scope&&postIdentity(scope);
      if(local&&local.code!==active.identity.code)return null;
      return active.identity;
    }
    function exactReelFile(data){
      if(!data||data.domOnly||data.missing||data.total!==1||data.files?.length!==1)return null;
      const file=data.files[0];
      return file.type==='video'&&igAsset(file.url,'video')?file:null;
    }
    async function resolveActiveReel(snapshot,scope,expected=null){
      const id=activeReelFor(snapshot,scope);
      if(!id||expected&&expected.code!==id.code)return null;
      const exact=uniqueVideoIdentity(snapshot);
      if(exact&&exact.code!==id.code)return null;
      const data=await gridPostData(id),file=exactReelFile(data);
      if(activeReelFor(snapshot,scope)?.code!==id.code||igIdentity(location.href)?.code!==id.code)return null;
      if(!file){if(settings.debug)runtime.log('reel-route','no-exact-video');return null;}
      if(settings.debug)runtime.log('reel-route','exact-video');
      return {...data,code:id.code,postKind:'reel',files:[{...file,position:1}],total:1,missing:0};
    }

    // A direct /p/<code>/ page may contain a separate recommendation grid
    // in the same main element. Find the smallest locally identified post,
    // rather than treating every permalink in main as the primary post.
    function routePostLinks(scope,identity){
      const links=[...scope.querySelectorAll('a[href]')];
      return links.filter(a=>igIdentity(a.href)?.code===identity.code);
    }
    function routeMediaNodes(scope,identity){
      return mediaNodes(scope).filter(node=>{
        const link=node.closest('a[href]');
        const id=link&&igIdentity(link.href);
        return !id||id.code===identity.code;
      });
    }
    function routePostFrame(scope,identity){
      const nodes=routeMediaNodes(scope,identity);
      if(!nodes.length)return null;
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
      const entries=nodes.map(node=>{
        const full=node.getBoundingClientRect();
        const rect=intersection(clippedRect(node,scope),viewport);
        const area=rect.width*rect.height;
        const type=node.tagName==='VIDEO'?'video':'image';
        return {node,rect,area,ratio:area/(full.width*full.height),type,url:directURL(node)};
      }).filter(e=>e.area>=15000&&e.ratio>=.4);
      const selected=chooseVisible(entries);
      if(!selected)return null;
      const node=selected.node,full=node.getBoundingClientRect();
      let frame=null;
      // Include the carousel viewport if its dimensions match the active
      // slide, but never include a broad post/comment/recommendation panel.
      for(let p=node.parentElement;p&&scope.contains(p);p=p.parentElement){
        if(p.matches('li,ul,picture,img,video,header,nav,aside'))continue;
        const r=p.getBoundingClientRect();
        if(r.width>=full.width*.75&&r.width<=full.width*1.35&&
           r.height>=full.height*.75&&r.height<=full.height*1.35&&
           [...igURLs(p)].every(code=>code===identity.code)){
          const other=routeMediaNodes(p,identity).some(n=>{
            if(n===node)return false;
            const q=intersection(clippedRect(n,p),viewport);
            const overlap=intersection(q,selected.rect);
            return q.width*q.height>=selected.area*.65&&
              overlap.width*overlap.height<Math.min(q.width*q.height,selected.area)*.75;
          });
          if(!other)frame=p;
        }
        if(p===scope)break;
      }
      return frame;
    }
    function directPostTarget(root,identity){
      if(!root||identity?.kind!=='p')return null;
      const candidates=[];
      const anchors=routePostLinks(root,identity).filter(a=>!a.querySelector('img,video'));
      // Timestamp permalinks and plain canonical links both work, even
      // when Instagram renders the direct post without an article element.
      for(const a of anchors){
        for(let p=a.parentElement;p&&root.contains(p);p=p.parentElement){
          const codes=igURLs(p);
          if(codes.size!==1||!codes.has(identity.code))break;
          const frame=routePostFrame(p,identity);
          if(frame){candidates.push({scope:p,frame});break;}
          if(p===root)break;
        }
      }
      const unique=candidates.filter((c,i)=>candidates.findIndex(x=>x.frame===c.frame)===i);
      if(unique.length===1)return unique[0];
      if(unique.length>1){
        // Nested matches of the same carousel are allowed; disjoint
        // media regions are not. Never guess between separate posts.
        const outer=unique.find(c=>unique.every(x=>c.frame.contains(x.frame)));
        return outer||null;
      }
      return null;
    }
    function validDirectPostTarget(target,identity){
      const {scope,frame}=target;
      if(!scope.isConnected||!frame.isConnected||!scope.contains(frame)||
         igIdentity(location.href)?.code!==identity.code)return false;
      const codes=igURLs(scope);
      return codes.size===1&&codes.has(identity.code)&&routeMediaNodes(frame,identity).length>0;
    }
    function bindDirectPost(root,identity){
      const target=directPostTarget(root,identity);
      if(!target)return false;
      const {scope,frame}=target;
      const existing=[...mediaToolbars.values()].find(e=>e.group.isConnected&&(e.host===frame||e.host.contains(frame)||frame.contains(e.host))&&
        e.group.dataset.metaMediaKey==='post:'+identity.code&&e.validate());
      if(existing)return true;
      controls(scope,'post:'+identity.code,()=>resolveCurrent(scope,identity,frame,true),null,{
        host:frame,more:postMoreControl(scope,frame),
        allResolver:()=>resolvePost(scope,identity,frame,frame),
        validate:()=>validDirectPostTarget(target,identity)
      });
      return true;
    }

    async function resolveCurrent(scope,identity,frame,exactFirst=false){
      const snapshot=captureCurrent(frame);
      if(!snapshot)return {files:[],missing:1};
      if(identity.kind==='reel'&&activeReelFor(snapshot,scope)?.code===identity.code){
        const data=await resolveActiveReel(snapshot,scope,identity);if(data)return data;
        if(snapshot.type==='image')return {files:[],missing:1};
      }
      if(identity.kind==='reel'&&snapshot.type==='image'){
        const exact=uniqueVideoIdentity(snapshot);
        if(exact&&exact.code!==identity.code)return {files:[],missing:1};
        const data=await gridPostData(identity),file=exactReelFile(data);
        return {...data,files:file?[file]:[],missing:file?0:1,code:identity.code};
      }
      const embedded=igCollect(document,identity);
      const passive=passiveCache.getPost(identity.code);
      const merged=completeIGPost(embedded,identity)?embedded:completeIGPost(passive,identity)?passive:better(embedded,passive||{files:[],total:0,missing:0});
      let file=matchCurrent(snapshot,merged),record=merged;
      // On direct carousel pages, check the loaded exact record before falling
      // back to the displayed URL, so the original quality and ordinal
      // can be recovered. img_index is only a navigation hint; never
      // use it as proof of which image the user is currently viewing.
      if(!file&&exactFirst){
        const exact=await gridPostData(identity);
        file=matchCurrent(snapshot,exact);
        if(file)record=exact;
      }
      if(!file&&snapshot.url)file={type:snapshot.type,url:snapshot.url,
        position:null};
      if(file)return {...record,files:[file],missing:0,code:identity.code};
      const resolved=await resolvePost(scope,identity,exactFirst?frame:scope);
      file=matchCurrent(snapshot,resolved);
      return {...resolved,files:file?[file]:[],missing:file?0:1,code:identity.code};
    }

    async function resolvePost(scope,identity,domScope=scope,frame=null){
      if(identity.kind==='reel'){
        const active=activeRouteReel();
        if(active?.identity.code===identity.code&&scope.contains(active.node)){
          const data=await resolveActiveReel(active,scope,identity);if(data)return data;
        }
      }
      let best=igDom(domScope);
      if(best.missing&&best.files.every(f=>f.type==='image'))best={...best,files:[]};
      const embedded=igCollect(document,identity);
      const passive=passiveCache.getPost(identity.code);
      const exactRecord=completeIGPost(embedded,identity)?embedded:
        completeIGPost(passive,identity)?passive:better(embedded,passive||{files:[],total:0,missing:0});
      // Prefer the verified complete exact-post record (from embedded script
      // JSON or passively captured responses) to DOM heuristics and carousel
      // auto-advance. No extra requests and no jumping slides.
      if(exactRecord.files.length&&exactRecord.total===exactRecord.files.length&&!exactRecord.missing&&
         exactRecord.files.filter(f=>f.type==='video').length>=best.files.filter(f=>f.type==='video').length&&
         (identity.kind!=='reel'||exactRecord.files.some(f=>f.type==='video')))
        return exactRecord;
      // Incomplete record on a carousel: step through the slides instead of
      // reporting a partial result from the ~3 mounted slides. Only the
      // explicit "download all" callers pass a frame; the current-media
      // fallback must never move the user's carousel.
      if(frame&&identity.kind!=='reel'){
        const carousel=await collectCarousel(scope,frame,exactRecord);
        if(carousel?.files.length)return carousel;
      }
      best=better(best,exactRecord);
      // Incomplete local records stay incomplete; no remote fallback.
      // DOM cannot prove that hidden carousel slides were captured.
      if(best.domOnly&&domScope.querySelector('button[aria-label="Next"],[aria-label="Next"],[aria-label="下一步"],[aria-label="下一張"]'))
        best={...best,missing:Math.max(1,best.missing)};
      if(identity.kind==='reel'&&!best.files.some(f=>f.type==='video'))return {...best,files:[],missing:Math.max(1,best.missing||0)};
      return best;
    }

    function storyScope(){
      const options=[...document.querySelectorAll('section')].filter(s=>visible(s)&&s.querySelector('video,img'));
      const candidates=options.filter(s=>[...s.querySelectorAll('video,img')].some(n=>visible(n)&&n.getBoundingClientRect().height>180));
      return candidates.length===1?candidates[0]:null;
    }

    function storyIdentity(){
      const m=/^\/stories\/([^/]+)(?:\/(\d+))?\/?$/.exec(location.pathname);
      if(!m)return null;
      return {owner:m[1],id:m[1]==='highlights'?null:m[2]||null,highlight:m[1]==='highlights',groupId:m[1]==='highlights'?m[2]||null:null,key:location.pathname};
    }

    // A visible story target becomes one file only with a direct CDN URL;
    // blob: videos stay unresolved rather than falling back to a poster.
    function storyTargetFile(target){
      if(!target?.node)return null;
      const url=igAsset(directURL(target.node),target.type);
      if(url)return {files:[{type:target.type,url}],missing:0,domOnly:true};
      return target.type==='video'?{files:[],missing:1}:null;
    }
    // 8.3.0: a story URL without an item id still ships the owner's reel in
    // the page JSON ({user:{username}, items:[...]}). Photo+music stories are
    // videos played as blob:, but the item carries progressive MP4s (720p,
    // with audio). Use it only when exactly one item matches; never guess.
    function storyReelPick(roots,identity){
      if(!identity||identity.highlight)return null;
      const items=new Map();
      for(const root of roots){
        let count=0;
        (function visit(x,depth){
          if(!x||typeof x!=='object'||depth>40||++count>25000)return;
          if(Array.isArray(x)){for(const y of x)visit(y,depth+1);return;}
          if(Array.isArray(x.items)&&x.user?.username===identity.owner)
            for(const item of x.items)
              if(item&&(item.product_type==='story'||item.expiring_at))items.set(String(item.pk||item.id),item);
          for(const [k,v] of Object.entries(x))if(k!=='video_versions'&&k!=='image_versions2')visit(v,depth+1);
        })(root,0);
      }
      const all=[...items.values()];
      const pick=identity.id?all.filter(i=>String(i.pk||i.id||'').split('_')[0]===identity.id):all;
      if(pick.length!==1)return null;
      const parsed=igParse(pick[0]);
      if(parsed.files.length!==1||parsed.missing)return null;
      const dash=parsed.files[0].type==='video'?dashBest(pick[0].video_dash_manifest):null;
      const files=dash?[{...parsed.files[0],dash}]:parsed.files;
      return {...parsed,files,owner:parsed.owner||identity.owner,total:1,missing:0,photoWithMusic:photoWithMusic(pick[0],dash)};
    }
    // 8.5.0: Instagram stores "photo + music" as media_type 2 with no flag.
    // Observed signal: the DASH video runs at 1 fps (frameRate="16384/16384")
    // and ~25 kbps at 1080p; real stories run 24-60 fps at Mbps rates. Frame
    // rate decides when present; bitrate counts only with a music sticker.
    function photoWithMusic(item,dash){
      if(!dash||Number(item?.media_type)!==2)return false;
      if(dash.fps>0)return dash.fps<=2;
      return dash.bandwidth>0&&dash.bandwidth<150000&&!!item.story_music_stickers?.length;
    }
    // Highest DASH video (by height, then bandwidth) plus the best audio of
    // an on-demand manifest; both must be direct CDN MP4 files.
    function dashBest(manifest){
      if(typeof manifest!=='string'||manifest.length>200000)return null;
      const decode=s=>s.replace(/&(amp|lt|gt|quot|apos|#39);/g,(_,e)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'"})[e]);
      const reps=[...manifest.matchAll(/<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/g)].map(m=>{
        const attr=k=>(new RegExp('\\b'+k+'="([^"]*)"').exec(m[1])||[])[1];
        const base=(/<BaseURL>([^<]+)<\/BaseURL>/.exec(m[2])||[])[1];
        const rate=/^(\d+)(?:\/(\d+))?$/.exec(attr('frameRate')||''),fps=rate?Number(rate[1])/Number(rate[2]||1):0;
        return {mime:attr('mimeType'),height:Number(attr('height'))||0,bw:Number(attr('bandwidth'))||0,fps,
          url:base?igAsset(decode(base.trim()),'video'):null};
      }).filter(r=>r.url);
      const best=(type,key)=>reps.filter(r=>r.mime===type).sort((a,b)=>key(b)-key(a))[0];
      const video=best('video/mp4',r=>r.height*1e9+r.bw),audio=best('audio/mp4',r=>r.bw);
      return video&&audio?{video:video.url,audio:audio.url,height:video.height,fps:video.fps,bandwidth:video.bw}:null;
    }
    function storyJSONRoots(doc){
      const roots=[];
      for(const el of doc.querySelectorAll('script[type="application/json"]')){
        const str=el.textContent||'';
        if(str.length>4000000||!str.includes('image_versions2')&&!str.includes('video_versions'))continue;
        try{roots.push(parseStoryJSON(str));}catch(_){}
      }
      return roots;
    }
    // scan() runs often; parse the page JSON at most every 3 s per story
    // until it proves photo + music (SPA navigation may load it later).
    let stillProbe={key:null,value:false,at:0};
    function storyIsPhotoWithMusic(identity){
      if(!identity)return false;
      const now=Date.now();
      if(stillProbe.key!==identity.key||!stillProbe.value&&now-stillProbe.at>3000){
        const hit=storyReelPick(storyJSONRoots(document),identity)||passiveCache.getStory(identity);
        stillProbe={key:identity.key,at:now,value:!!hit?.photoWithMusic};
      }
      return stillProbe.value;
    }
    async function retryStory(read,valid,wait){
      const first=await read();
      if(first?.files?.length||!valid())return first;
      await wait();
      return valid()?read():{files:[],missing:1};
    }
    async function resolveStory(scope,identity){
      if(identity.id){
        const p=igCollect(document,identity);
        if(p.files.length===1)return p;
        const cached=passiveCache.getStory(identity);
        if(cached?.files?.length===1)return cached;
      }
      // Desktop side previews of other stories are also large visible media,
      // so "exactly one section/file" failed even for photos. Use the same
      // centred target the toolbar is anchored to.
      const direct=storyTargetFile(storyTarget());
      if(direct?.files.length)return direct;
      const reel=storyReelPick(storyJSONRoots(document),identity)||passiveCache.getStory(identity);
      if(reel)return reel;
      if(direct)return direct;
      // Highlight ID is not the current story ID; never guess from unrelated items.
      if(!scope)return {files:[],missing:1};
      const d=igDom(scope,true);
      const vids=d.files.filter(f=>f.type==='video');
      if(vids.length===1)return {files:vids,missing:0,domOnly:true};
      if(d.missing||d.files.length!==1)return {files:[],missing:1};
      return d;
    }

    function profileScope(){
      const m=/^\/([A-Za-z0-9._]{1,30})\/?$/.exec(location.pathname);
      if(!m||reserved.has(m[1]))return null;
      const headers=[...document.querySelectorAll('main header')].filter(visible);
      if(headers.length!==1)return null;
      const h=headers[0];
      const pics=[...h.querySelectorAll('img')].filter(i=>/profile picture|avatar|頭像|大頭貼/i.test(i.alt||'')&&visible(i));
      if(pics.length!==1)return null;
      return {scope:h,img:pics[0],owner:m[1]};
    }

    function username(scope,record){
      if(record?.owner&&profileNames.test(record.owner))return record.owner;
      const a=scope?.querySelector('header a[href^="/"]');
      const n=a?.getAttribute('href')?.replace(/^\/|\/$/g,'');
      return n&&profileNames.test(n)&&!reserved.has(n)?n:'Instagram';
    }
    function timestamp(scope,record){
      const taken=Number(record?.taken);
      if(Number.isFinite(taken)&&taken>0){
        const d=new Date(taken*1000),pad=n=>String(n).padStart(2,'0');
        return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('')+'_'+[pad(d.getHours()),pad(d.getMinutes()),pad(d.getSeconds())].join('');
      }
      return getTimestamp(scope||document);
    }

    // Find the actual native post menu, including a label on its inner SVG.
    // The media frame is retained for current-slide detection, independently
    // of where the two controls are mounted.
    function postMoreControl(scope,frame){
      const owner=scope.closest('article');
      const box=scope.getBoundingClientRect();
      const mediaTop=Math.min(...mediaNodes(frame).map(n=>n.getBoundingClientRect().top));
      const mediaY=Number.isFinite(mediaTop)?mediaTop:frame.getBoundingClientRect().top;
      const headerBand=Math.min(110,Math.max(64,frame.getBoundingClientRect().height*.16));
      const seen=new Set(),candidates=[];
      for(const el of scope.querySelectorAll('button,[role="button"],[aria-label],svg[aria-label],svg title')){
        const label=[el.getAttribute('aria-label'),el.getAttribute('title'),
          el.tagName.toLowerCase()==='title'?el.textContent:null].filter(Boolean);
        if(!label.some(x=>/^(?:more(?: options| actions)?|post options|options|更多(?:選項|操作)?|其他選項|更多選擇|⋯|…|\.{3})$/i.test(x.trim())))continue;
        const control=el.closest('button,[role="button"]');
        if(!control||seen.has(control)||!scope.contains(control)||control.closest('.'+CLASS))continue;
        if(owner&&control.closest('article')!==owner)continue;
        const r=control.getBoundingClientRect();
        if(r.width<12||r.height<12||r.width>80||r.height>80)continue;
        // Only header menus above (or immediately alongside the top of)
        // this media, not comment menus and player controls farther below.
        const cy=r.top+r.height/2;
        const inHeader=!!control.closest('header');
        // Video-first cards place the header over the player. Permit its
        // bounded upper band, but reject lower player and comment menus.
        if(cy<box.top-4||cy>mediaY+headerBand||r.right<box.left+box.width*.55)continue;
        seen.add(control);
        candidates.push({control,header:inHeader,cy,right:r.right});
      }
      candidates.sort((a,b)=>Number(b.header)-Number(a.header)||a.cy-b.cy||b.right-a.right);
      return candidates[0]?.control||null;
    }
    function menuInsertion(more,scope){
      // Prefer an existing dedicated menu wrapper. Keep the native React
      // control in place and insert siblings without moving it.
      const parent=more.parentElement;
      if(!parent||!scope.contains(parent))return null;
      return {anchor:more,parent};
    }

    function controls(scope,key,resolver,owner,options={}){
      const {host=scope,floating=false,validate=()=>true,allResolver=null,more=null,portal=false,thumbnail=false,gridPortal=false,stillResolver=null}=options;
      if((thumbnail||key.startsWith('avatar:'))?!settings.thumbnails:!settings.fullMedia)return;
      const mediaOverlay=!floating&&!portal&&!gridPortal&&!key.startsWith('avatar:');
      // Post buttons belong to the media, never the native header menu.
      const slot=!mediaOverlay&&!gridPortal&&more?menuInsertion(more,scope):null;
      const existing=scope?bound.get(scope):null;
      if(existing?.key===key&&existing.group.isConnected&&existing.host===host&&(mediaOverlay||existing.more===more)&&
         (!slot||existing.group.parentElement===slot.parent))return existing.group;
      if(existing){mediaToolbars.delete(existing.group);existing.group.remove();existing.row?.classList.remove('meta-media-ig-more-row');}
      if(!floating&&(!host||!host.isConnected))return;
      // If the native menu wrapper is unavailable, retain the media overlay.
      const group=document.createElement('div');
      group.className=CLASS+(gridPortal?' '+CLASS+'-grid-portal':portal?' '+CLASS+'-video-portal':floating?' '+CLASS+'-floating':mediaOverlay?' '+CLASS+'-media-overlay':slot?' '+CLASS+'-header':'');
      group.dataset.metaMediaKey=key;
      if(thumbnail)group.classList.add('meta-media-ig-grid-thumb');
      const current=document.createElement('button');
      current.type='button';current.dataset.action='current';
      const all=allResolver&&!key.startsWith('story:')?document.createElement('button'):null;
      const titles={current:key.startsWith('story:')?'下載目前限時動態':'下載當前圖片／影片',all:'下載此貼文全部圖片／影片'};
      current.title=titles.current;current.setAttribute('aria-label',titles.current);
      icon(current,'current');group.append(current);
      if(all){
        all.type='button';all.dataset.action='all';all.title=titles.all;
        all.setAttribute('aria-label',titles.all);icon(all,'all');group.append(all);
      }
      // 8.5.0: photo + music stories also offer a still image of the frame.
      const still=stillResolver?document.createElement('button'):null;
      if(still){
        still.type='button';still.dataset.action='still';still.title=still.ariaLabel='存成圖片（從 1080p 畫面擷取 PNG）';
        still.setAttribute('aria-label',still.title);icon(still,'still');group.append(still);
      }
      const buttons=[current,all,still].filter(Boolean);
      let busy=false;
      async function act(event,mode){
        if(!trustedDownload(event))return;
        event.preventDefault();event.stopPropagation();
        if(busy)return;
        if(!validate()){
          current.title='頁面已切換，請重新選取目前貼文';scheduleIG();return;
        }
        const button=mode==='all'?all:mode==='still'?still:current;
        if(!button)return;
        busy=true;for(const b of buttons)b.disabled=true;
        const currentPath=location.pathname;
        const job=runtime.start(downloadJobKey('IG',key,mode,
          mode==='current'&&!floating&&!portal?captureCurrent(host):null));
        if(!job){busy=false;for(const b of buttons)b.disabled=false;button.title='已在下載中';return;}
        let outcome='cancelled',message='下載已取消';
        icon(button,'busy');button.title='解析中…';
        try{
          const data=await (mode==='all'?allResolver():mode==='still'?stillResolver():resolver());
          if(currentPath!==location.pathname||!group.isConnected||!validate())return;
          const files=data?.files||[];
          if(!files.length){
            outcome='resolve-failed';message=key.startsWith('story:')?'找不到這則限動的下載來源，請直接開啟該則網址並暫停後重試。':'無法辨識可下載的媒體';
            icon(button,'error');
            button.title=key.startsWith('story:')?message:'安全模式：目前頁面未載入可辨識媒體，請手動開啟貼文或播放影片再試。';return;
          }
          const known=key.startsWith('post:')?key.slice(5):null;
          const code=known||data.code||null;
          const story=key.startsWith('story:'),avatar=key.startsWith('avatar:');
          const account=owner||data.owner||(scope.closest('article')?username(scope,data):null);
          const source=story?'https://www.instagram.com'+currentPath:
            avatar?'https://www.instagram.com/'+encodeURIComponent(owner)+'/':
            code&&/^[A-Za-z0-9_-]{3,24}$/.test(code)?
              'https://www.instagram.com/'+(igIdentity(location.href)?.code===code?
                igIdentity(location.href).kind:data.postKind==='reel'?'reel':'p')+'/'+code+'/':null;
          const common={platform:'IG',account:account==='Instagram'?null:account,code:story||avatar?null:code,
            source,published:postDate(data.taken)||(scope.closest('article')?metadataTime(scope):null),
            caption:data.caption||null,total:data.domOnly?null:data.total,
            kind:story?(currentPath.startsWith('/stories/highlights/')?'highlight':'story'):avatar?'avatar':'post',
            downloadedAt:new Date().toISOString()};
          const stillValid=()=>currentPath===location.pathname&&group.isConnected&&validate();
          if(!withinDownloadLimit(files)){outcome='limit';message='單次下載超過 20 個檔案，請逐一下載';button.title=message;icon(button,'error');return;}
          let originalOnly=0;
          for(let i=0;i<files.length;i++){
            button.title='下載 '+(i+1)+'/'+files.length;
            if(!stillValid())return;
            runtime.progress(job,i+1,files.length);
            const ordinal=files[i].position||(common.total===1||avatar?1:null);
            const status=await (mode==='still'?saveStill(files[i],{...common,ordinal},stillValid):saveMedia(files[i],{...common,ordinal},stillValid));
            if(status==='cancelled')return;if(status==='original')originalOnly++;
          }
          outcome=data.missing?'partial':'done';
          const lost=data.missingPositions?.length?'第 '+data.missingPositions.join('、')+' 張':'';
          message=data.missing?(data.carouselIncomplete?'部分完成：輪播未能翻到最後一張'+(lost?'，'+lost+'無法取得':''):
            lost?'部分完成：'+lost+'無法取得':'部分完成：部分媒體無法取得'):'已下載 '+files.length+' 個媒體'+(originalOnly?'（'+originalOnly+' 個原檔）':'');
          icon(button,data.missing?'error':'done');
          button.title=data.missing?message:'已下載 '+files.length+' 個媒體'+(originalOnly?'（'+originalOnly+' 個保留原檔，未寫入新中繼資料）':'');
        }catch(error){outcome=error?.mmdDenied?'media-restricted':'unexpected-error';message=error?.mmdDenied?'媒體存取受限，已停止本頁下載':'下載失敗，已停止本次工作（Metadata 可在選單關閉）';icon(button,'error');button.title=message;}
        finally{runtime.finish(job,outcome,message);setTimeout(()=>{
          busy=false;for(const b of buttons)b.disabled=false;
          icon(current,'current');if(all)icon(all,'all');if(still)icon(still,'still');
        },2200);}
      }
      group.addEventListener('pointerdown',e=>e.stopPropagation());
      current.addEventListener('click',e=>{e.stopImmediatePropagation();act(e,'current');});
      if(all)all.addEventListener('click',e=>{e.stopImmediatePropagation();act(e,'all');});
      if(still)still.addEventListener('click',e=>{e.stopImmediatePropagation();act(e,'still');});
      let row=null;
      if(gridPortal){group.hidden=true;ensureGridLayer().appendChild(group);}
      else if(floating||portal)document.body.append(group);
      else if(slot){
        const {parent,anchor}=slot;
        const style=getComputedStyle(parent);
        // If this is a dedicated menu wrapper, make room for the buttons;
        // otherwise preserve the site's existing header layout.
        if(parent.children.length===1||parent.classList.contains('meta-media-ig-more-row')){
          parent.classList.add('meta-media-ig-more-row');row=parent;
        }
        const reversed=getComputedStyle(parent).flexDirection==='row-reverse';
        if(reversed)anchor.after(group);else anchor.before(group);
      }
      else{
        if(getComputedStyle(host).position==='static')host.classList.add('meta-media-ig-anchor');
        host.append(group);
      }
      if(scope)bound.set(scope,{key,group,host,more,row});
      if(mediaOverlay){
        const entry={group,scope,host,validate};mediaToolbars.set(group,entry);
        positionMediaOverlay(entry);
      }
      return group;
    }

    // Without a permalink, resolve only the exact current video's CDN
    // path or poster against a uniquely identified embedded record.
    function uniqueVideoIdentity(snapshot,doc=document){
      if(!snapshot||!['video','image'].includes(snapshot.type))return null;
      const paths=new Set([snapshot.path,snapshot.poster].filter(Boolean));
      if(!paths.size)return null;
      const matches=new Map();
      for(const script of doc.querySelectorAll('script[type="application/json"],script[type="application/ld+json"]')){
        const raw=script.textContent||'';
        if(raw.length>4000000||![...paths].some(p=>raw.includes(p)||raw.includes(p.replace(/\//g,'\\/'))))continue;
        let obj;try{obj=JSON.parse(raw)}catch(_){continue;}
        let visited=0;
        function walk(x,depth){
          if(!x||typeof x!=='object'||depth>32||++visited>25000)return;
          if(Array.isArray(x)){for(const child of x)walk(child,depth+1);return;}
          const code=x.code||x.shortcode;
          if(typeof code==='string'&&/^[A-Za-z0-9_-]{3,24}$/.test(code)&&
             (x.video_versions||x.video_url||x.carousel_media||x.edge_sidecar_to_children)){
            const data=igParse(x);
            const files=data.files.filter(file=>file.type==='video'&&
              ((snapshot.path&&(snapshot.type==='image'?file.posters||[]:file.aliases||[]).includes(snapshot.path))||
               (snapshot.poster&&(file.posters||[]).includes(snapshot.poster))));
            if(files.length===1)matches.set(code,{code,data,file:files[0]});
          }
          for(const [k,v] of Object.entries(x))if(k!=='video_versions'&&k!=='image_versions2')walk(v,depth+1);
        }
        walk(obj,0);
      }
      return matches.size===1?[...matches.values()][0]:null;
    }
    async function resolveUnidentifiedVideo(frame,all=false){
      const snapshot=captureCurrent(frame);
      if(!snapshot)return {files:[],missing:1};
      const routed=await resolveActiveReel(snapshot,frame);if(routed)return routed;
      const exact=uniqueVideoIdentity(snapshot);
      if(exact){
        if(all)return {...exact.data,missing:Math.max(exact.data.missing||0,exact.data.total-exact.data.files.length)};
        return {...exact.data,files:[exact.file],missing:0,code:exact.code};
      }
      // A direct URL establishes only the current media, not completeness.
      if(snapshot.type==='video'&&snapshot.url)return {files:[{type:'video',url:snapshot.url,position:null}],missing:all?1:0};
      return {files:[],missing:1};
    }
    function bindUnidentifiedVideo(scope,frame){
      const videos=mediaNodes(frame).filter(n=>n.tagName==='VIDEO');
      if(videos.length!==1)return;
      const video=videos[0];
      const more=postMoreControl(scope,frame);
      controls(scope,'unidentified-video',()=>resolveUnidentifiedVideo(frame),null,{
        host:frame,more,allResolver:()=>resolveUnidentifiedVideo(frame,true),
        validate:()=>scope.isConnected&&frame.isConnected&&scope.contains(frame)&&video.isConnected&&
          frame.contains(video)&&mediaNodes(frame).filter(n=>n.tagName==='VIDEO').length===1
      });
    }
    function standaloneVideoScope(video){
      const vr=video.getBoundingClientRect();
      let fallback=null;
      for(let n=video.parentElement,depth=0;n&&depth<12&&!n.matches('body,html,main,article,[role="main"]');n=n.parentElement,depth++){
        const r=n.getBoundingClientRect();
        if(n.querySelectorAll('video').length!==1||igURLs(n).size>1)break;
        if(r.width>vr.width*1.6||r.height>vr.height*1.65)break;
        if(r.width<vr.width*.8||r.height<vr.height*.8)continue;
        if(!fallback)fallback=n;
        if(postMoreControl(n,n))return n;
      }
      return fallback;
    }

    function playableRect(video){
      if(!video?.isConnected||video.closest('nav,aside'))return null;
      const r=video.getBoundingClientRect(),css=getComputedStyle(video);
      if(r.width<120||r.height<100||css.display==='none'||css.visibility==='hidden')return null;
      const clip=intersection(r,{left:0,top:0,right:innerWidth,bottom:innerHeight});
      if(clip.width<100||clip.height<80)return null;
      // Skip players hidden by a carousel's clipping container.
      for(let p=video.parentElement;p&&p!==document.body;p=p.parentElement){
        const style=getComputedStyle(p),q=p.getBoundingClientRect();
        const x=/hidden|clip|auto|scroll/.test(style.overflowX),y=/hidden|clip|auto|scroll/.test(style.overflowY);
        if((x&&(r.right<=q.left||r.left>=q.right))||(y&&(r.bottom<=q.top||r.top>=q.bottom)))return null;
      }
      return r;
    }
    function videoSnapshot(video){
      const url=igAsset(directURL(video),'video');
      return {node:video,type:'video',url,path:mediaPath(url),poster:mediaPath(video.poster)};
    }
    function localVideoTarget(video){
      // Discover a nearby native menu and exact post link when available;
      // neither is required for rendering the fallback toolbar.
      const article=video.closest('article,[role="article"]');
      const vr=video.getBoundingClientRect();
      let scope=video.parentElement,menu=null;
      for(let n=video.parentElement,depth=0;n&&depth<16&&n!==document.body&&n!==document.documentElement;depth++,n=n.parentElement){
        if(n.matches('main,[role="main"]'))break;
        if(n.querySelectorAll('video').length!==1)break;
        const q=n.getBoundingClientRect();
        if(q.width>vr.width*1.8||q.height>vr.height*2.1)break;
        if(q.width>=vr.width*.75&&q.height>=vr.height*.75){
          scope=n;
          const candidate=postMoreControl(n,n);
          if(candidate){menu=candidate;break;}
        }
        if(n===article)break;
      }
      if(article&&article.querySelectorAll('video').length===1){
        const id=postIdentity(article);
        if(id||!menu)scope=article;
      }
      const id=scope?postIdentity(scope):null;
      return {scope,menu:menu||(scope?postMoreControl(scope,scope):null),id};
    }
    async function resolveVideoElement(video,all=false){
      if(!playableRect(video))return {files:[],missing:1};
      const snap=videoSnapshot(video),target=localVideoTarget(video);
      const routed=await resolveActiveReel(snap,target.scope,target.id);if(routed)return routed;
      if(target.id){
        const embedded=igCollect(document,target.id);
        const match=matchCurrent(snap,embedded);
        if(all&&match&&embedded.files.length===embedded.total&&!embedded.missing)return embedded;
        if(!all&&match)return {...embedded,files:[match],missing:0,code:target.id.code};
        if(all||!snap.url){
          const frame=mediaHost(target.scope)||video.parentElement;
          const data=await resolvePost(target.scope,target.id);
          const exact=matchCurrent(snap,data);
          if(all&&exact&&!data.domOnly)return {...data,missing:Math.max(data.missing||0,data.total-data.files.length)};
          if(!all&&exact)return {...data,files:[exact],missing:0,code:target.id.code};
        }
      }
      const exact=uniqueVideoIdentity(snap);
      if(exact){
        if(all)return {...exact.data,missing:Math.max(exact.data.missing||0,exact.data.total-exact.data.files.length)};
        return {...exact.data,files:[exact.file],missing:0,code:exact.code};
      }
      if(snap.url)return {files:[{type:'video',url:snap.url,position:null}],missing:all?1:0};
      return {files:[],missing:1};
    }
    function normalVideoToolbar(video){
      // Do not exclude videos merely because they are inside <article>.
      // Only a connected, visible toolbar for this actual player counts.
      for(let p=video.parentElement;p&&p!==document.body;p=p.parentElement){
        const entry=bound.get(p);
        if(entry?.group.isConnected&&!entry.group.classList.contains(CLASS+'-video-portal')&&
           entry.host?.contains(video)){
          const overlay=mediaToolbars.get(entry.group);
          if(overlay?.anchorHidden&&overlay.validate())return true;
          if(!visible(entry.group))continue;
          const r=entry.group.getBoundingClientRect();
          const x=r.left+r.width/2,y=r.top+r.height/2;
          const top=document.elementFromPoint(x,y);
          if(top&&entry.group.contains(top))return true;
        }
      }
      return false;
    }
    function igPaintedBounds(node,clip){
      const box=node.getBoundingClientRect(),st=getComputedStyle(node);
      const video=node.tagName==='VIDEO';
      const painted=paintedMediaRect(box,video?node.videoWidth:node.naturalWidth,
        video?node.videoHeight:node.naturalHeight,st.objectFit,st.objectPosition);
      return intersection(painted,clip);
    }
    // Layout only. Never use player size to infer download identity.
    let reelFocus=null;
    function focusedPlayer(entries,height){
      let best=null,area=0;
      for(const {video,rect} of entries){
        if(!rect||rect.top>height/2||rect.bottom<height/2)continue;
        const size=rect.width*rect.height;
        if(size>area){best=video;area=size;}
      }
      return best;
    }
    function reelView(){
      return igIdentity(location.href)?.kind==='reel'||/^\/reels\/?$/.test(location.pathname);
    }
    function positionMediaOverlay(entry){
      const {scope,host,group}=entry;
      if(!group.isConnected||!host.isConnected||!scope.isConnected){mediaToolbars.delete(group);group.remove();return;}
      if(!entry.validate()){group.hidden=true;return;}
      let selected=captureCurrent(host);
      // During slide transitions keep the all-media control attached to the
      // largest painted slide. This is layout only, never download selection.
      if(!selected){
        selected=(host.matches('a[href]')?[...host.querySelectorAll('img,video')]:mediaNodes(host)).map(node=>({node,rect:clippedRect(node,host)}))
          .sort((a,b)=>b.rect.width*b.rect.height-a.rect.width*a.rect.height)[0];
      }
      if(!selected||(reelFocus&&selected.node!==reelFocus)){group.hidden=true;return;}
      const media=igPaintedBounds(selected.node,selected.node.getBoundingClientRect());
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
      const clip=intersection(intersection(media,selected.rect),viewport);
      entry.anchorHidden=!mediaTopVisible(media,clip,viewport);
      if(entry.anchorHidden||media.width<80||media.height<45){group.hidden=true;return;}
      group.hidden=false;
      const {w,h}=viewerToolbarSizes(group);
      if(media.width<w||media.height<h){group.hidden=true;return;}
      const menu=postMoreControl(scope,host)?.getBoundingClientRect();
      const pos=mediaInsetPosition(media,clip,w,h,menu);
      if(!pos){group.hidden=true;return;}
      // Keep the ordinary Instagram media host; no reparenting on scroll.
      const parent=group.offsetParent||host,box=parent.getBoundingClientRect();
      // Absolute coordinates are relative to the actual containing block,
      // not the article header or the full media wrapper.
      const left=Math.round(pos.left-box.left-(parent.clientLeft||0)+(parent.scrollLeft||0))+'px';
      const top=Math.round(pos.top-box.top-(parent.clientTop||0)+(parent.scrollTop||0))+'px';
      if(group.style.right!=='auto')group.style.right='auto';
      if(group.style.left!==left)group.style.left=left;
      if(group.style.top!==top)group.style.top=top;
    }
    function positionVideoFallback(video,entry){
      const r=playableRect(video);
      if(!r||normalVideoToolbar(video)){entry.group.hidden=true;return;}
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
      const media=igPaintedBounds(video,r);
      const clip=intersection(intersection(media,clippedRect(video,document.body)),viewport);
      if(!mediaTopVisible(media,clip,viewport)||media.width<80||media.height<45){entry.group.hidden=true;return;}
      entry.group.hidden=false;
      const {w,h}=viewerToolbarSizes(entry.group);
      if(media.width<w||media.height<h){entry.group.hidden=true;return;}
      const menu=localVideoTarget(video).menu?.getBoundingClientRect();
      const pos=mediaInsetPosition(media,clip,w,h,menu);
      if(!pos){entry.group.hidden=true;return;}
      const hit=document.elementFromPoint(clip.left+clip.width/2,clip.top+clip.height/2);
      const dialog=hit?.closest('[role="dialog"],[aria-modal="true"]');
      if(dialog&&!dialog.contains(video)){entry.group.hidden=true;return;}
      entry.group.style.right='auto';
      entry.group.style.left=Math.round(pos.left)+'px';
      entry.group.style.top=Math.round(pos.top)+'px';
    }
    // Layout only: do not change the story download resolver. Prefer the
    // central active media, not smaller neighbouring story preview tiles.
    function chooseStoryLayout(entries,viewport){
      const mid=(viewport.left+viewport.right)/2;
      const minHeight=Math.max(180,(viewport.bottom-viewport.top)*.35);
      const candidates=entries.filter(e=>e.rect.width>=120&&e.rect.height>=minHeight&&
        e.rect.left<=mid&&e.rect.right>=mid);
      candidates.sort((a,b)=>b.rect.width*b.rect.height-a.rect.width*a.rect.height||
        Math.abs((a.rect.left+a.rect.right)/2-mid)-Math.abs((b.rect.left+b.rect.right)/2-mid));
      const best=candidates[0];
      if(!best)return null;
      return candidates.find(e=>e.type==='video'&&(()=>{
        const overlap=intersection(e.rect,best.rect);
        return overlap.width*overlap.height>=.8*best.rect.width*best.rect.height;
      })())||best;
    }
    function storyInsetPosition(rect,w,h){
      if(rect.width<w||rect.height<h)return null;
      const gx=Math.min(12,(rect.width-w)/2);
      // Reserve the native header, progress bar, playback/menu controls
      // and duration label above the button.
      const gy=Math.min(108,Math.max(12,Math.round(rect.height*.14)),rect.height-h);
      return {left:rect.right-w-gx,top:rect.top+gy};
    }
    function storyTarget(){
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
      const entries=[];
      for(const node of document.querySelectorAll('img,video')){
        if(node.closest('nav,aside,header,.'+CLASS)||/profile picture|avatar|頭像|大頭貼/i.test(node.alt||''))continue;
        const st=getComputedStyle(node);
        if(st.display==='none'||st.visibility==='hidden'||Number(st.opacity)===0)continue;
        const box=node.getBoundingClientRect(),clip=intersection(box,viewport);
        if(clip.width<120||clip.height<180)continue;
        const rect=igPaintedBounds(node,clip);
        if(rect.width<120||rect.height<180)continue;
        const stack=document.elementsFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2);
        // Some players use pointer-events:none. Their geometry remains
        // valid even if the video element is absent from the hit-test stack.
        if(stack.includes(node)&&stack.slice(0,stack.indexOf(node)).some(el=>/^(IMG|VIDEO)$/.test(el.tagName)&&el.parentElement!==node.parentElement))continue;
        entries.push({node,rect,type:node.tagName==='VIDEO'?'video':'image'});
      }
      return chooseStoryLayout(entries,viewport);
    }
    // Confirm changed geometry after the slide has settled. Never chase
    // intermediate animation frames or accumulate small rounding errors.
    const storyAnchors=new WeakMap();
    function positionStoryToolbar(group,attempt=0){
      if(!group?.isConnected)return;
      const prev=storyAnchors.get(group);
      if(group.dataset.metaMediaKey!=='story:'+location.pathname){
        if(prev?.timer)clearTimeout(prev.timer);
        storyAnchors.delete(group);
        group.hidden=true;return;
      }
      const target=storyTarget();
      group.hidden=!target;
      const pos=target&&storyInsetPosition(target.rect,group.offsetWidth||40,group.offsetHeight||36);
      if(!pos){
        if(prev?.timer)clearTimeout(prev.timer);
        storyAnchors.delete(group);
        group.hidden=true;return;
      }
      const left=Math.round(pos.left),top=Math.round(pos.top);
      if(prev&&Math.abs(left-prev.left)<=2&&Math.abs(top-prev.top)<=2){
        if(prev.timer){group.hidden=true;return;}
        group.style.left=prev.left+'px';
        group.style.top=prev.top+'px';
        return;
      }
      group.hidden=true;
      if(prev?.timer)clearTimeout(prev.timer);
      if(attempt>=6){storyAnchors.delete(group);return;}
      const next={left,top};
      storyAnchors.set(group,next);
      next.timer=setTimeout(()=>{
        next.timer=null;
        positionStoryToolbar(group,attempt+1);
      },120);
    }
    function reconcileVideoFallbacks(){
      fallbackLayoutPending=false;
      const players=settings.fullMedia&&!storyIdentity()?[...document.querySelectorAll('video')]:[];
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
      reelFocus=reelView()?focusedPlayer(players.map(video=>{
        const box=playableRect(video);
        return {video,rect:box&&intersection(box,viewport)};
      }),innerHeight):null;
      scheduleGridLayout();
      for(const entry of mediaToolbars.values()){
        if(!entry.group.isConnected||!entry.host.isConnected||!entry.scope.isConnected){
          mediaToolbars.delete(entry.group);entry.group.remove();continue;
        }
        if(nearViewport(entry.host,innerHeight*.5))positionMediaOverlay(entry);
        else{entry.anchorHidden=true;entry.group.hidden=true;}
      }
      if(storyIdentity()){
        for(const entry of videoFallbacks.values())entry.group.remove();
        videoFallbacks.clear();
        positionStoryToolbar(document.querySelector('.'+CLASS+'-story-inset'));
        return;
      }
      if(!settings.fullMedia)return;
      for(const [video,entry] of videoFallbacks){
        if(!video.isConnected||!entry.group.isConnected){
          entry.group.remove();videoFallbacks.delete(video);
        }
      }
      // Scan all actual video elements, including recommendations and dialogs
      // outside <main>. Never fetch anything simply to show a button.
      for(const video of players){
        let entry=videoFallbacks.get(video);
        if((reelFocus&&video!==reelFocus)||!playableRect(video)){
          if(entry)entry.group.hidden=true;
          continue;
        }
        if(!entry&&normalVideoToolbar(video))continue;
        if(!entry){
          const group=controls(video,'video-fallback',()=>resolveVideoElement(video),null,{
            host:video,portal:true,allResolver:()=>resolveVideoElement(video,true),
            validate:()=>!!playableRect(video)&&video.isConnected
          });
          if(!group)continue;
          entry={group};videoFallbacks.set(video,entry);
        }
        positionVideoFallback(video,entry);
      }
    }
    function scheduleVideoFallbacks(){
      if(fallbackLayoutPending)return;
      fallbackLayoutPending=true;
      requestAnimationFrame(reconcileVideoFallbacks);
    }

    function gridPostData(identity){
      return runtime.resolve(location.origin+':ig-grid:'+identity.code,()=>localGridPostData(identity),data=>completeIGPost(data,identity));
    }
    async function localGridPostData(identity){
      let best=igCollect(document,identity);
      if(completeIGPost(best,identity))return {...best,code:identity.code};
      // Canonical metadata is usable only from the currently loaded exact post.
      const canonical=document.querySelector('link[rel="canonical"]')?.getAttribute('href')||
        document.querySelector('meta[property="og:url"]')?.getAttribute('content');
      const mp4=videoFromCanonicalMeta(document);
      if((!best.files.length||identity.kind==='reel'&&!best.files.some(f=>f.type==='video'))&&
         igIdentity(location.href)?.code===identity.code&&igIdentity(canonical)?.code===identity.code&&mp4){
        const url=igAsset(mp4,'video');
        if(url)best={files:[{type:'video',url,position:1}],total:1,missing:0,postKind:'reel'};
      }
      if(identity.kind==='reel'&&!exactReelFile(best)){
        if(settings.debug)runtime.log('reel-record','no-complete-mp4');
        return {...best,code:identity.code,files:[],missing:Math.max(1,best.missing||0)};
      }
      return {...best,code:identity.code,missing:Math.max(best.missing||0,best.total-best.files.length)};
    }
    function gridCurrent(data,identity,cover){
      const matches=data.files.filter(file=>cover&&
        ((file.aliases||[mediaPath(file.url)]).includes(cover)||(file.posters||[]).includes(cover)));
      let file=matches.length===1?matches[0]:null;
      if(identity.kind==='reel'&&file?.type!=='video')file=null;
      if(!file&&data.total===1&&data.files.length===1&&!data.missing&&
         (identity.kind!=='reel'||data.files[0].type==='video'))file=data.files[0];
      if(!file&&matches.length===0&&identity.kind==='p'&&data.total===data.files.length&&!data.missing)
        file=data.files.find(f=>f.position===1)||null;
      return {...data,files:file?[file]:[],missing:file?0:1};
    }
    // Grid/profile UI lives outside React-owned links and headers. Never
    // change their positioning, size, children or classes. No network
    // request is triggered by discovery or layout.
    function ensureGridLayer(){
      if(gridLayer?.isConnected)return gridLayer;
      gridLayer=document.createElement('div');gridLayer.className='mmd-ig-grid-layer';
      document.body.appendChild(gridLayer);return gridLayer;
    }
    function removeGridEntry(entry){
      entry.group.remove();gridEntries.delete(entry.scope);
      if(bound.get(entry.scope)?.group===entry.group)bound.delete(entry.scope);
    }
    function gridGeometry(entry){
      const {scope,node,group,valid}=entry;
      if(!scope.isConnected||!node.isConnected||!group.isConnected||!valid())return {remove:true};
      if(gridScrolling||!readyGridNode(node)||!nearViewport(node))return null;
      if(document.querySelector('[role="dialog"],[aria-modal="true"]'))return null;
      const css=getComputedStyle(node);
      if(css.display==='none'||css.visibility==='hidden'||Number(css.opacity)===0)return null;
      const full=node.getBoundingClientRect(),rect=igPaintedBounds(node,full);
      let clip=intersection(rect,{left:0,top:0,right:innerWidth,bottom:innerHeight});
      for(let p=node.parentElement;p&&p!==document.body;p=p.parentElement){
        const st=getComputedStyle(p),r=p.getBoundingClientRect();
        const x=/hidden|clip|auto|scroll/.test(st.overflowX),y=/hidden|clip|auto|scroll/.test(st.overflowY);
        if(x||y)clip=intersection(clip,{left:x?r.left:clip.left,right:x?r.right:clip.right,top:y?r.top:clip.top,bottom:y?r.bottom:clip.bottom});
      }
      const w=settings.largeIcons?48:40,h=settings.largeIcons?44:36;
      const pos=gridCorner(rect,clip,w,h);
      if(!pos)return null;
      // Don't place a button on sticky headers, dialogs or other media.
      const top=document.elementsFromPoint(pos.left+w/2,pos.top+h/2).find(el=>!el.closest('.mmd-ig-grid-layer'));
      return top&&scope.contains(top)?pos:null;
    }
    function layoutGrid(){
      gridFrame=null;
      const blocked=reelView()||storyIdentity();
      const plans=[...gridEntries.values()].map(entry=>({entry,pos:blocked?null:gridGeometry(entry)}));
      for(const {entry,pos} of plans){
        if(pos?.remove){removeGridEntry(entry);continue;}
        const group=entry.group;
        if(group.hidden!==!pos)group.hidden=!pos;
        if(!pos)continue;
        const transform='translate3d('+pos.left+'px,'+pos.top+'px,0)';
        if(group.style.transform!==transform)group.style.transform=transform;
      }
    }
    function scheduleGridLayout(){
      if(!gridEntries.size||gridFrame!==null)return;
      gridFrame=requestAnimationFrame(layoutGrid);
    }
    function bindGrid(scope,node,key,resolver,owner,valid){
      if(!readyGridNode(node))return;
      const existing=gridEntries.get(scope);
      if(existing&&existing.node===node&&existing.key===key&&existing.group.isConnected)return;
      if(existing)removeGridEntry(existing);
      const group=controls(scope,key,resolver,owner,{host:node,validate:valid,thumbnail:true,gridPortal:true});
      if(!group)return;
      gridEntries.set(scope,{scope,node,key,group,valid});
      scheduleGridLayout();
    }
    function clearGrid(){
      for(const entry of gridEntries.values())removeGridEntry(entry);
      gridLayer?.remove();gridLayer=null;
    }

    function scanGridThumbnails(){
      for(const link of document.querySelectorAll('a[href*="/p/"],a[href*="/reel/"],a[href*="/reels/"]')){
        if(link.closest('article,header,nav,aside,[role="dialog"],[aria-modal="true"]')||!nearViewport(link,innerHeight))continue;
        const id=igIdentity(link.href);
        if(!id)continue;
        const images=[...link.querySelectorAll('img,video')].filter(n=>{
          const r=n.getBoundingClientRect();
          return r.width>=110&&r.height>=100&&!/profile picture|avatar|頭像|大頭貼/i.test(n.alt||'');
        });
        if(images.length!==1)continue;
        const node=images[0],r=node.getBoundingClientRect();
        if(r.width>innerWidth*.95||r.height>innerHeight*1.5)continue;
        const valid=()=>link.isConnected&&node.isConnected&&link.contains(node)&&igIdentity(link.href)?.code===id.code;
        bindGrid(link,node,'post:'+id.code,async()=>{
          const cover=mediaPath(node.tagName==='VIDEO'?node.poster:directURL(node));
          const data=await gridPostData(id);
          return gridCurrent(data,id,cover);
        },null,valid);
      }
    }

    function scan(){
      scanPending=false;
      if(previousPath!==location.pathname){
        for(const entry of videoFallbacks.values())entry.group.remove();
        videoFallbacks.clear();mediaToolbars.clear();clearGrid();
        document.querySelectorAll('.'+CLASS).forEach(e=>e.remove());
        document.querySelectorAll('.meta-media-ig-more-row').forEach(e=>e.classList.remove('meta-media-ig-more-row'));
        previousPath=location.pathname;
      }
      const story=storyIdentity();
      if(story){
        scheduleVideoFallbacks();
        const s=storyScope();
        const key='story:'+story.key;
        let group=document.querySelector('.'+CLASS+'[data-meta-media-key="'+CSS.escape(key)+'"]');
        const stillResolver=storyIsPhotoWithMusic(story)?async()=>{
          const data=storyReelPick(storyJSONRoots(document),story)||passiveCache.getStory(story);
          return data?.photoWithMusic?data:{files:[],missing:1};
        }:null;
        if(group&&!!group.querySelector('[data-action="still"]')!==!!stillResolver){group.remove();group=null;}
        if(!group)group=controls(s||document.body,key,()=>retryStory(
          ()=>resolveStory(storyScope(),story),
          ()=>!!story.id&&group?.isConnected&&location.pathname===story.key,
          ()=>new Promise(done=>setTimeout(done,650))),story.highlight?null:story.owner,{floating:true,validate:()=>storyIdentity()?.key===story.key,stillResolver});
        if(group){
          group.classList.add(CLASS+'-story-inset');
          positionStoryToolbar(group);
        }
        return;
      }
      for(const entry of gridEntries.values())if(!entry.valid()||!entry.group.isConnected)removeGridEntry(entry);
      const profile=profileScope();
      if(profile){
        const {scope,img,owner}=profile;
        bindGrid(scope,img,'avatar:'+owner,async()=>{
          const url=igAsset(directURL(img),'image');
          return {files:url?[{type:'image',url}]:[],missing:url?0:1};
        },owner,()=>scope.isConnected&&img.isConnected&&scope.contains(img)&&location.pathname.replace(/\/$/,'')==='/'+owner);
      }
      const articles=[...document.querySelectorAll('article')];
      const route=igIdentity(location.href);
      if(!route&&settings.thumbnails)scanGridThumbnails();
      scheduleGridLayout();
      if(!settings.fullMedia)return;
      const directBound=route?.kind==='p'&&bindDirectPost(document.querySelector('main,[role="main"]')||document.body,route);
      for(const article of articles){
        if(!nearViewport(article,innerHeight))continue;
        const id=postIdentity(article);
        if(directBound&&id?.code===route.code)continue;
        const frame=mediaHost(article);
        if(!frame)continue;
        if(!id){bindUnidentifiedVideo(article,frame);continue;}
        const more=postMoreControl(article,frame);
        // Missing menu labels must not suppress the download controls.
        controls(article,'post:'+id.code,()=>resolveCurrent(article,id,frame),null,{
          host:frame,more,allResolver:()=>resolvePost(article,id,article,frame),
          validate:()=>article.isConnected&&frame.isConnected&&article.contains(frame)&&postIdentity(article)?.code===id.code
        });
      }
      // Direct reel/post route without an article: accept only an unambiguous
      // main scope. Do not guess which video on an endless Reels feed is active.
      if(route&&!directBound&&!articles.some(a=>postIdentity(a)?.code===route.code)){
        const main=document.querySelector('main');
        if(main&&!articles.length&&igURLs(main).size<=1&&
           (!igURLs(main).size||igURLs(main).has(route.code))&&
           [...main.querySelectorAll('video')].filter(visible).length<=1){
          const frame=mediaHost(main);
          if(frame)controls(main,'post:'+route.code,()=>resolveCurrent(main,route,frame),null,{
            host:frame,more:postMoreControl(main,frame),allResolver:()=>resolvePost(main,route,main,frame),
            validate:()=>main.isConnected&&frame.isConnected&&main.contains(frame)&&igIdentity(location.href)?.code===route.code&&igURLs(main).size<=1&&(!igURLs(main).size||igURLs(main).has(route.code))
          });
        }
      }
      // A paused Reel may only have a cover element until playback starts.
      if(route?.kind==='reel'){
        const active=activeRouteReel();
        if(active?.identity.code===route.code&&active.type==='image'){
          const node=active.node;
          let scope=null,already=false;
          for(let p=node.parentElement,d=0;p&&p!==document.body&&d<12;p=p.parentElement,d++){
            if(bound.get(p)?.group.isConnected){already=true;break;}
            if(p.matches('main,[role="main"],article'))break;
            const r=p.getBoundingClientRect(),q=node.getBoundingClientRect();
            if(r.width>=q.width*.9&&r.width<=q.width*1.1&&r.height>=q.height*.9&&r.height<=q.height*1.1&&
               p.matches('div,span,figure')&&getComputedStyle(p).position!=='static'&&!scope)scope=p;
          }
          if(!already&&scope){
            const valid=()=>node.isConnected&&scope.contains(node)&&activeReelFor({node},scope)?.code===route.code;
            const resolve=async()=>await resolveActiveReel({node,type:'image',path:mediaPath(directURL(node))},scope,route)||{files:[],missing:1};
            controls(scope,'post:'+route.code,resolve,null,{host:scope,allResolver:resolve,validate:valid});
          }
        }
      }
      // Continuous and suggested Reels can lack article and timestamp links.
      // Resolve a small, unique player scope, never the whole feed.
      for(const video of document.querySelectorAll('main video,[role="main"] video')){
        if(video.closest('article')||!visible(video))continue;
        if(route&&bound.get(document.querySelector('main'))?.group.isConnected)continue;
        let alreadyBound=false;
        for(let p=video.parentElement;p&&p!==document.body;p=p.parentElement){
          if(bound.get(p)?.group.isConnected){alreadyBound=true;break;}
        }
        if(alreadyBound)continue;
        const scope=standaloneVideoScope(video);
        if(!scope||scope.querySelector('.'+CLASS))continue;
        const id=postIdentity(scope);
        const frame=mediaHost(scope)||scope;
        if(!id){bindUnidentifiedVideo(scope,frame);continue;}
        controls(scope,'post:'+id.code,()=>resolveCurrent(scope,id,frame),null,{
          host:frame,more:postMoreControl(scope,frame),allResolver:()=>resolvePost(scope,id,scope,frame),
          validate:()=>scope.isConnected&&frame.isConnected&&scope.contains(frame)&&postIdentity(scope)?.code===id.code
        });
      }
    }
    function scheduleIG(){
      // Slide changes during carousel collection must not rebuild the toolbar
      // (a rebuilt group fails the isConnected check and silently aborts).
      if(carouselBusy)return;
      scheduleVideoFallbacks();
      if(scanPending)return;
      scanPending=true;setTimeout(()=>{try{scan();}finally{scheduleVideoFallbacks();}},250);
    }
    let igScrollTimer=null;
    const ownIG=n=>n?.nodeType===1&&!!n.closest('.'+CLASS+',.mmd-runtime-notice,.mmd-ig-grid-layer');
    new MutationObserver(records=>{
      if(records.some(r=>!ownIG(r.target)&&[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!ownIG(n))))scheduleIG();
    }).observe(document.body,{childList:true,subtree:true});
    window.addEventListener('popstate',scheduleIG);
    window.navigation?.addEventListener('currententrychange',scheduleIG);
    window.addEventListener('resize',scheduleIG,{passive:true});
    window.addEventListener('scroll',()=>{
      if(gridEntries.size&&!gridScrolling){gridScrolling=true;gridLayer?.classList.add('mmd-ig-scrolling');}
      scheduleVideoFallbacks();
      if(igScrollTimer!==null)clearTimeout(igScrollTimer);
      igScrollTimer=setTimeout(()=>{igScrollTimer=null;gridScrolling=false;gridLayer?.classList.remove('mmd-ig-scrolling');scheduleGridLayout();scheduleIG();},180);
    },{passive:true,capture:true});
    document.addEventListener('transitionend',e=>{if(!ownIG(e.target))scheduleVideoFallbacks();},true);
    document.addEventListener('pointerover',e=>{
      if(!settings.hoverOnly||!gridEntries.size)return;
      for(const entry of gridEntries.values())entry.group.classList.toggle('mmd-grid-hover',entry.scope.contains(e.target)||entry.group.contains(e.target));
    },{passive:true});
    document.addEventListener('load',e=>{if(e.target?.tagName==='IMG')scheduleIG();},true);
    for(const event of ['loadedmetadata','loadeddata','play','playing','resize'])document.addEventListener(event,e=>{if(e.target?.tagName==='VIDEO')scheduleIG();},true);
    scheduleIG();
    console.info('[Meta Media Downloader] 8.6.0 Instagram loaded');
  }

