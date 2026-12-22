  // Facebook adapter (8.7.0): videos and Reels already loaded by the page.
  // Every download is bound to an exact numeric video ID; a player whose ID
  // cannot be proved gets no button. No requests are made to facebook.com.
  const FB_MEDIA_RE=/dash_manifest|playable_url|browser_native_(?:hd|sd)_url|progressive_url/;
  const fbVideoId=raw=>/^\d{8,25}$/.test(String(raw??''))?String(raw):null;
  function fbIdFromURL(raw){
    let url;
    try{url=new URL(raw,location.href);}catch(_){return null;}
    if(!/^(?:www\.)?facebook\.com$/i.test(url.hostname))return null;
    const path=/^\/(?:reel|(?:[^/]+\/)?videos(?:\/[^/]+)?)\/(\d{8,25})\/?$/.exec(url.pathname);
    if(path)return path[1];
    if(!/^\/watch\/?$/.test(url.pathname))return null;
    return fbVideoId((/[?&]v=(\d+)(?:[&#]|$)/.exec(url.href)||[])[1]);
  }
  function createFBCache(){
    const videos=new Map(),details=new Map(),MAX=200;
    function put(map,id,patch){
      const next={...(map.get(id)||{})};
      for(const [k,v] of Object.entries(patch))if(v)next[k]=v;
      map.delete(id);map.set(id,next);
      while(map.size>MAX)map.delete(map.keys().next().value);
    }
    const mp4=raw=>{const u=typeof raw==='string'?mediaURL(raw):null;return u&&/\.mp4$/i.test(new URL(u).pathname)?u:null;};
    function delivery(x){
      // videoDeliveryLegacyFields, older flat fields, and the newer result list.
      const list=(x.videoDeliveryResponseResult||x).progressive_urls;
      const progressive=quality=>Array.isArray(list)?mp4(list.find(p=>p?.metadata?.quality===quality)?.progressive_url):null;
      const url=mp4(x.browser_native_hd_url)||mp4(x.playable_url_quality_hd)||progressive('HD')||
        mp4(x.browser_native_sd_url)||mp4(x.playable_url)||progressive('SD');
      const dash=parseDashManifest(x.dash_manifest_xml_string)||parseDashManifest(x.dash_manifest)||parseDashManifest(x.playlist);
      return {url,dash};
    }
    function ingestObject(root){
      let count=0;
      (function visit(x,depth,parentId,actor){
        if(!x||typeof x!=='object'||depth>90||++count>300000)return;
        if(Array.isArray(x)){for(const y of x)visit(y,depth+1,parentId,actor);return;}
        const own=fbVideoId(x.id),id=own||parentId;
        if(id){
          const found=delivery(x);
          if(found.url||found.dash)put(videos,id,found);
        }
        // Nearest author wins, so a shared post keeps the original author.
        const name=x.video_owner?.name||x.actors?.[0]?.name||x.owner?.name;
        if(typeof name==='string')actor=name;
        if(own&&(x.__typename==='Video'||x.videoDeliveryLegacyFields)&&actor)put(details,own,{owner:actor});
        const target=fbVideoId(x.video?.id);
        if(target&&typeof x.video_owner?.name==='string')put(details,target,{owner:x.video_owner.name});
        const story=own&&x.creation_story;
        if(story&&typeof story==='object')put(details,own,{taken:story.creation_time,caption:story.message?.text});
        // An ID only carries into its own delivery fields, never into siblings.
        for(const [k,v] of Object.entries(x))
          visit(v,depth+1,own&&/^videoDelivery/.test(k)?own:/^videoDelivery/.test(k)?parentId:null,actor);
      })(root,0,null,null);
    }
    function ingestText(text){
      if(typeof text!=='string'||!FB_MEDIA_RE.test(text))return false;
      const parse=s=>{
        const body=s.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;/,'').trim();
        if(body[0]!=='{'&&body[0]!=='[')return false;
        try{ingestObject(parseMetaJSON(body));return true;}catch(_){return false;}
      };
      if(parse(text))return true;
      // GraphQL @defer responses are newline-delimited JSON.
      let ok=false;
      for(const line of text.split('\n'))if(line&&parse(line))ok=true;
      return ok;
    }
    function get(id){
      const v=videos.get(id);
      // DASH alone has no safe fallback with sound, so require a direct file.
      if(!v?.url)return null;
      const d=details.get(id)||{};
      return {id,file:{type:'video',url:v.url,...(v.dash?{dash:v.dash}:{})},owner:d.owner||null,taken:d.taken||null,caption:d.caption||null};
    }
    return {ingestText,ingestObject,get};
  }

  function initFacebook(){
    const CLASS='meta-media-fb-tools',cache=createFBCache(),groups=new Map(),scanned=new WeakSet();
    igEarlyCapture.connect(cache.ingestText);
    const css=document.createElement('style');
    css.textContent=[
      '.'+CLASS+'{position:fixed;left:0;top:0;z-index:2147483000;display:flex;padding:4px 6px;border-radius:9px;background:rgba(0,0,0,.45);line-height:0}',
      '.'+CLASS+'[hidden]{display:none!important}',
      '.'+CLASS+' button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;min-width:28px;padding:3px;box-sizing:border-box;border:0;border-radius:6px;background:transparent;color:#fff;cursor:pointer}',
      '.'+CLASS+' button:hover{background:rgba(255,255,255,.25)}',
      '.'+CLASS+' button:disabled{opacity:.6;cursor:wait}',
      '.'+CLASS+' button:focus-visible{outline:2px solid #fff;outline-offset:2px}',
      '.'+CLASS+' svg{display:block;width:22px;height:22px}',
      '.mmd-large-icons .'+CLASS+' button{width:36px;height:36px;min-width:36px}',
      '.mmd-large-icons .'+CLASS+' svg{width:26px;height:26px}'
    ].join('');
    (document.head||document.documentElement).append(css);

    function scanScripts(){
      for(const el of document.querySelectorAll('script[type="application/json"]')){
        if(scanned.has(el))continue;
        scanned.add(el);cache.ingestText(el.textContent||'');
      }
    }
    function resolve(id){
      if(!cache.get(id))scanScripts();
      return cache.get(id);
    }
    // Sole linked video ID around a player; stop once another player appears.
    function linkedId(video){
      for(let node=video.parentElement,i=0;node&&node!==document.body&&i<25;node=node.parentElement,i++){
        if(node.querySelectorAll('video').length>1)return null;
        const ids=new Set([...node.querySelectorAll('a[href]')].map(a=>fbIdFromURL(a.href)).filter(Boolean));
        if(ids.size)return ids.size===1?[...ids][0]:null;
      }
      return null;
    }
    function visiblePlayers(){
      const found=[];
      for(const video of document.querySelectorAll('video')){
        const r=video.getBoundingClientRect();
        const w=Math.min(r.right,innerWidth)-Math.max(r.left,0),h=Math.min(r.bottom,innerHeight)-Math.max(r.top,0);
        if(w>=160&&h>=120)found.push({video,rect:r,area:w*h});
      }
      return found.sort((a,b)=>b.area-a.area);
    }
    function identify(players){
      // /videos/ID and /watch?v=ID players carry no ID of their own. Trust the
      // route only while the page has one player: further down a watch page the
      // largest player is a different video than the one in the address.
      const route=document.querySelectorAll('video').length===1?fbIdFromURL(location.href):null;
      for(const p of players)
        p.id=fbVideoId(p.video.closest('[data-video-id]')?.getAttribute('data-video-id'))||route||linkedId(p.video);
      return players.filter(p=>p.id);
    }
    function build(video,id){
      const group=document.createElement('div'),button=document.createElement('button');
      group.className=CLASS;group.hidden=true;button.type='button';
      const label='下載影片（最高畫質）';
      button.title=label;button.setAttribute('aria-label',label);downloadIcon(button,'current');group.append(button);
      group.addEventListener('pointerdown',e=>e.stopPropagation());
      button.addEventListener('click',async event=>{
        event.preventDefault();event.stopImmediatePropagation();
        if(!trustedDownload(event)||button.disabled)return;
        const job=runtime.start(downloadJobKey('FB',id,'all'));
        if(!job)return;
        button.disabled=true;downloadIcon(button,'busy');
        let outcome='unexpected-error',message='下載失敗，已停止本次工作';
        try{
          const data=resolve(id);
          if(!data){outcome='resolve-failed';message='頁面未載入這支影片的資料，請重新整理後再試';}
          else{
            runtime.progress(job,1,1);
            const status=await saveMedia(data.file,{platform:'FB',account:data.owner,code:id,
              source:'https://www.facebook.com/watch/?v='+id,published:postDate(data.taken),caption:data.caption,
              total:1,ordinal:1,kind:'video',downloadedAt:new Date().toISOString()});
            outcome='done';
            message=status==='merged'?'已下載最高畫質影片':data.file.dash?'已下載影片（無法合併最高畫質，改存一般畫質）':'已下載影片';
          }
        }catch(error){if(error?.mmdDenied){outcome='media-restricted';message='媒體存取受限，已停止本頁下載';}}
        finally{
          runtime.finish(job,outcome,message);
          button.title=message;downloadIcon(button,outcome==='done'?'done':'error');
          setTimeout(()=>{button.disabled=false;button.title=label;downloadIcon(button,'current');},2200);
        }
      });
      document.body.append(group);
      return {id,group,video};
    }
    function place(entry,rect){
      const g=entry.group;g.hidden=false;
      const w=g.offsetWidth||40,h=g.offsetHeight||36;
      // Reels keep pause, mute and menu in the upper right; sit below them.
      const top=rect.top+(/^\/reel\//.test(location.pathname)?52:12),left=rect.right-w-12;
      const x=Math.min(left,innerWidth-w-8),y=Math.max(top,8);
      if(x<rect.left||y+h>Math.min(rect.bottom,innerHeight)){g.hidden=true;return;}
      // Hide under dialogs and the sticky page header.
      const top1=document.elementsFromPoint(x+w/2,y+h/2).find(e=>!g.contains(e));
      if(!top1||top1.closest('[role="banner"]')||top1.closest('[role="dialog"]')!==entry.video.closest('[role="dialog"]')){g.hidden=true;return;}
      g.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px)';
    }
    function layout(){
      const live=new Map();
      if(settings.fullMedia&&document.body)for(const p of identify(visiblePlayers()))live.set(p.video,p);
      for(const [video,entry] of groups)if(live.get(video)?.id!==entry.id){entry.group.remove();groups.delete(video);}
      for(const [video,p] of live){
        let entry=groups.get(video);
        if(!entry||!entry.group.isConnected){entry?.group.remove();entry=build(video,p.id);groups.set(video,entry);}
        place(entry,p.rect);
      }
    }
    let pending=false;
    const schedule=()=>{if(pending)return;pending=true;setTimeout(()=>{pending=false;layout();},120);};
    new MutationObserver(records=>{
      // Ignore this script's own toolbar changes, or layout would loop.
      if(records.some(r=>!r.target.closest?.('.'+CLASS)&&![...r.addedNodes,...r.removedNodes].some(n=>n.classList?.contains(CLASS))))schedule();
    }).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['data-video-id']});
    window.addEventListener('scroll',schedule,{passive:true,capture:true});
    window.addEventListener('resize',schedule,{passive:true});
    window.addEventListener('popstate',schedule);
    // Card and dialog animations finish without a DOM change.
    window.addEventListener('transitionend',schedule,{passive:true,capture:true});
    schedule();
    console.info('[Meta Media Downloader] 8.7.0 Facebook loaded');
  }

