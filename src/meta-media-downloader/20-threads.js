  // Threads adapter.
  function initThreads(){
  const thumbnailActions=new WeakMap();
  const style = document.createElement('style');
  style.textContent = [
    '.'+BTN+'{position:absolute!important;display:inline-flex!important;flex-direction:row;align-items:center;justify-content:center;gap:8px;z-index:100;margin:0!important;padding:0;border:0;background:transparent;box-shadow:none;box-sizing:border-box;line-height:0;white-space:nowrap;right:12px;top:8px}',
    '.'+BTN+' button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;min-width:28px;box-sizing:border-box;padding:3px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;line-height:0}',
    '.'+BTN+' button:hover{background:rgba(128,128,128,.15)}',
    '.'+BTN+' button:disabled{opacity:.6;cursor:wait}',
    '.'+BTN+' button:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
    '.'+BTN+' svg{display:block;width:22px;height:22px;flex:none}',
    '[role="dialog"] .'+BTN+':not(.'+VIEWER+'),[aria-modal="true"] .'+BTN+':not(.'+VIEWER+'){display:none!important}',
    '.'+BTN+'.'+VIEWER+'{position:fixed!important;top:18px;right:18px;z-index:2147483000;color:white;background:rgba(0,0,0,.45);padding:4px 6px;border-radius:9px;pointer-events:auto}',
    '.'+VIEWER+'.mmd-side-vertical{flex-direction:column!important}',
    '.'+VIEWER+'[hidden]{display:none!important}',
    '.'+THUMB_ANCHOR+'{position:relative}',
    '.'+BTN+'.'+THUMB+'{position:absolute!important;right:12px;left:auto;top:12px;z-index:100;width:40px;height:36px;color:white;background:rgba(0,0,0,.55);padding:4px 6px;border-radius:9px;pointer-events:auto}',
    'body.tm-threads-viewer-open .'+THUMB+'{display:none!important}',
    '.'+THUMB+'[hidden]{display:none!important}',
    '.'+THUMB+',.'+THUMB+' button{pointer-events:auto!important}',
    '.'+THUMB+' svg,.'+THUMB+' svg *{pointer-events:none!important}',
    '.'+THUMB+' button:hover{background:rgba(255,255,255,.22)}'
  ].join('');
  (document.head || document.documentElement).appendChild(style);



  function identityFrom(href) {
    try {
      const url = new URL(href, location.href);
      if (!/^(?:www\.)?threads\.(?:com|net)$/i.test(url.hostname)) return null;
      const match = /^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(url.pathname);
      return match ? { user: match[1], code: match[2] } : null;
    } catch (_) { return null; }
  }







  // Use a post's own carousel_media list: each entry is one attachment,
  // while video_versions 101/102/103 are quality choices for that attachment.
  function parseNativeMedia(record) {
    const nested = record.media;
    const hasNestedMedia = nested && typeof nested === 'object' &&
      (Array.isArray(nested.carousel_media) || Array.isArray(nested.video_versions) ||
       !!nested.image_versions2);
    const root = hasNestedMedia ? nested : record;
    const carousel = Array.isArray(root.carousel_media) && root.carousel_media.length > 0;
    const attachments = carousel ? root.carousel_media : [root];
    const files = [], seen = new Set();
    let unavailableVideos = 0;
    for (const [position,raw] of attachments.slice(0, 30).entries()) {
      const item = raw?.node || raw?.media || raw;
      if (!item || typeof item !== 'object') continue;
      const versions = Array.isArray(item.video_versions) ? item.video_versions : [];
      const isVideo = versions.length > 0 || Number(item.media_type) === 2 ||
        String(item.media_type || '').toUpperCase() === 'VIDEO' ||
        item.is_video===true || !!item.video_url;
      let url = null;
      if (isVideo) {
        const candidates = versions.map((v, i) => ({
          url: mediaURL(v?.url || v?.src),
          pixels: (Number(v?.width) || 0) * (Number(v?.height) || 0), i
        })).filter(v => v.url).sort((a, b) => b.pixels - a.pixels || a.i - b.i);
        url = candidates[0]?.url || mediaURL(item.video_url);
        if (!url) unavailableVideos++;
      } else {
        const candidates = Array.isArray(item.image_versions2?.candidates)
          ? item.image_versions2.candidates : [];
        const images = candidates.map((v, i) => ({
          url: mediaURL(v?.url || v?.src),
          pixels: (Number(v?.width) || 0) * (Number(v?.height) || 0), i
        })).filter(v => v.url).sort((a, b) => b.pixels - a.pixels || a.i - b.i);
        url = images[0]?.url || mediaURL(item.image_versions2?.url);
      }
      if (!url) continue;
      const parsed = new URL(url);
      const key = parsed.origin + parsed.pathname;
      if (seen.has(key)) continue;
      seen.add(key);
      const aliases = [...new Set([url,...(isVideo?versions:
        (Array.isArray(item.image_versions2?.candidates)?item.image_versions2.candidates:[]))
        .map(v=>mediaURL(v?.url||v?.src)).filter(Boolean)].map(threadsMediaPath).filter(Boolean))];
      const posters = isVideo ? (Array.isArray(item.image_versions2?.candidates)?
        item.image_versions2.candidates:[]).map(v=>mediaURL(v?.url||v?.src)).filter(Boolean)
        .map(threadsMediaPath).filter(Boolean) : [];
      files.push({ type: isVideo ? 'video' : 'image', url, aliases, posters, position:position+1 });
    }
    return { files, total: attachments.length, unavailableVideos, carousel };
  }

  // Threads stores an explicitly attached Instagram post/reel in
  // text_post_app_info.linked_inline_media. Never follow share_info,
  // containing_thread or direct_replies: those are different posts.
  function parsePostRecord(record) {
    const native = parseNativeMedia(record);
    const postMeta={published:postDate(record.taken_at||record.taken_at_timestamp||record.media?.taken_at),
      caption:typeof record.caption?.text==='string'?record.caption.text:
        typeof record.media?.caption?.text==='string'?record.media.caption.text:null};
    native.postMeta=postMeta;
    const linked = record.text_post_app_info?.linked_inline_media ||
      record.linked_inline_media || record.media?.text_post_app_info?.linked_inline_media;
    if (!linked || typeof linked !== 'object' || native.carousel ||
        native.files.some(file => file.type === 'video')) return native;
    const items = Array.isArray(linked) ? linked : [linked];
    const results = items.slice(0,30).map(item => parseNativeMedia(item?.node || item));
    const files = [], seen = new Set();
    for (const item of results) {
      for (const file of item.files) {
        if (seen.has(file.url)) continue;
        seen.add(file.url); files.push(file);
      }
    }
    const videoFiles = files.filter(file => file.type === 'video');
    if(results.length>1)files.forEach((file,i)=>{file.position=results.every(r=>r.files.length===r.total)?i+1:null;});
    const unavailableVideos = results.reduce((sum,r) => sum + r.unavailableVideos,0);
    if (videoFiles.length) return {
      files, total:results.reduce((sum,r) => sum+r.total,0),
      unavailableVideos, carousel:results.some(r=>r.carousel)||items.length>1,
      linked:true,postMeta
    };
    // A linked video without a usable URL is not a downloadable still image.
    if (unavailableVideos) return {files:[],total:0,unavailableVideos,carousel:false,linked:true,postMeta};
    if (!native.files.length && files.length)
      return {files,total:files.length,unavailableVideos:0,carousel:files.length>1,linked:true,postMeta};
    return {...native,linked:true};
  }

  function collectStructuredPost(doc, postCode) {
    let best = { files: [], total: 0, unavailableVideos: 0, carousel: false };
    const scripts = doc.querySelectorAll(
      'script[type="application/json"],script[type="application/ld+json"]'
    );
    for (const script of scripts) {
      const content = script.textContent || '';
      if (content.length > 4000000 || !content.includes(postCode) ||
          !/(video_versions|carousel_media|image_versions2|linked_inline_media)/.test(content)) continue;
      let root;
      try { root = JSON.parse(content); } catch (_) { continue; }
      let seen = 0;
      function walk(node, depth) {
        if (!node || typeof node !== 'object' || depth > 32 || ++seen > 25000) return;
        if (Array.isArray(node)) {
          for (const child of node) walk(child, depth + 1);
          return;
        }
        const code = node.code || node.shortcode || node.post_code || node.postCode;
        if (code === postCode) {
          const candidate = parsePostRecord(node);
          const score = (candidate.carousel ? 1000 : 0) + candidate.files.length * 20 + candidate.total;
          const current = (best.carousel ? 1000 : 0) + best.files.length * 20 + best.total;
          const videoCount = p => p.files.filter(file=>file.type==='video').length;
          if ((candidate.files.length && (videoCount(candidate)>videoCount(best) ||
                (videoCount(candidate)===videoCount(best) && score>current))) ||
              (!best.files.length && candidate.linked && !best.linked)) best = candidate;
        }
        for (const [key, value] of Object.entries(node)) {
          if (key !== 'video_versions' && key !== 'image_versions2') walk(value, depth + 1);
        }
      }
      walk(root, 0);
    }
    return best;
  }

  // Canonical post pages may expose one original MP4 in Open Graph metadata
  // even when the dynamic player uses a blob: URL. This stays on the same
  // Threads origin and only accepts permitted HTTPS media hosts.


  function permalinkPostMedia(identity){
    return runtime.resolve(location.origin+':threads:'+identity.user+':'+identity.code,
      ()=>fetchPermalinkPostMedia(identity),completeMediaRecord);
  }
  async function fetchPermalinkPostMedia(identity) {
    // Same-origin, explicit-click GET. No proxy or third-party downloader.
    try {
      const path = '/@' + encodeURIComponent(identity.user) + '/post/' +
        encodeURIComponent(identity.code);
      const response = await fetch(new URL(path, location.origin), {
        method: 'GET', credentials: 'same-origin',
        redirect: 'error', cache: 'no-store', headers: { Accept: 'text/html' }
      });
      if (!response.ok) return null;
      const html = await response.text();
      if (html.length > 8000000) return null;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const structured = collectStructuredPost(doc, identity.code);
      if (structured.carousel || structured.files.some(file => file.type === 'video'))
        return structured;
      // Use og:video only on the explicitly requested canonical post page,
      // never from the current feed or an unrelated suggested post.
      const mp4 = videoFromCanonicalMeta(doc);
      return mp4 ? {
        files: [{ type: 'video', url: mp4 }],
        total: 1, unavailableVideos: 0, carousel: false, linked: structured.linked, postMeta:structured.postMeta
      } : structured;
    } catch (_) {
      return null;
    }
  }







  function belongsToPost(element, identity, card) {
    if (!card.contains(element)) return false;
    const mediaLink = element.closest('a[href*="/media"]');
    if (mediaLink) {
      const mediaOwner = identityFrom(mediaLink.href);
      if (mediaOwner && mediaOwner.code !== identity.code) return false;
    }
    // Nested quoted posts and linked replies may themselves be articles. Do
    // not mistake their media for the active reply's own media.
    for (let node = element.parentElement; node && node !== card;
         node = node.parentElement) {
      if (!node.matches('article,[role="article"]')) continue;
      const codes = postTimeCodes(node);
      if (codes.size && !codes.has(identity.code)) return false;
    }
    if (element.tagName === 'VIDEO') return true;
    if (/profile picture|avatar|頭像|大頭貼/i.test(element.alt || '')) return false;
    if (mediaLink) return true;
    const rect = element.getBoundingClientRect();
    return rect.width >= 150 && rect.height >= 110 &&
      !element.closest('header,nav,aside');
  }

  function instagramEmbedPresent(card) {
    // Only recognize actual video/reel URLs or a rendered Instagram logo,
    // never a random mention of Instagram in the post text.
    if (card.querySelector('[aria-label="Instagram logo"],[alt="Instagram logo"],[aria-label="Instagram 標誌"],[alt="Instagram 標誌"]')) return true;
    return [...card.querySelectorAll('a[href],iframe[src]')].some(el => {
      try {
        const u = new URL(el.getAttribute('href') || el.getAttribute('src'),location.href);
        return u.protocol==='https:' && /^(?:www\.)?instagram\.com$/i.test(u.hostname) &&
          /^\/(?:reel|reels|tv)\/[A-Za-z0-9_-]+(?:\/|$)/.test(u.pathname);
      } catch (_) { return false; }
    });
  }

  async function mediaInPost(card, identity) {
    const codes = postTimeCodes(card);
    if (codes.size !== 1 || !codes.has(identity.code))
      return {result:[],unavailableVideos:0,ambiguous:true};
    const instagram = instagramEmbedPresent(card);
    const nodes = [...card.querySelectorAll(MEDIA_SELECTOR)]
      .filter(node => belongsToPost(node, identity, card));
    const domFiles = [], seen = new Set();
    let unresolvedDOMVideos = 0;
    const videoCount = nodes.filter(node => node.tagName === 'VIDEO').length;
    for (const node of nodes) {
      const type = node.tagName === 'VIDEO' ? 'video' : 'image';
      const url = directURL(node);
      if (!url) {
        if (type === 'video') unresolvedDOMVideos++;
        continue;
      }
      const parsed = new URL(url);
      const key = parsed.origin + parsed.pathname;
      if (seen.has(key)) continue;
      seen.add(key);
      domFiles.push({ type, url });
    }

    let structured = collectStructuredPost(document, identity.code);
    const carouselControls = !!card.querySelector(
      '[aria-roledescription="carousel"],button[aria-label*="Next"],' +
      'button[aria-label*="next"],button[aria-label*="下一"],'+
      '[data-testid*="carousel"]'
    );
    // Embedded players may have no video element until playback begins.
    // In that case the previous version skipped the permalink fallback.
    if (!domFiles.length || instagram || structured.linked ||
        ((videoCount > 0 || carouselControls) && (!structured.carousel ||
         structured.unavailableVideos || structured.total < videoCount))) {
      const remote = await permalinkPostMedia(identity);
      if (remote) {
        const rank = p => (p.carousel ? 1000 : 0) + p.files.length * 20 + p.total;
        const videos = p => p.files.filter(f=>f.type==='video').length;
        if (videos(remote)>videos(structured) ||
            (videos(remote)===videos(structured) && rank(remote)>rank(structured)) ||
            (!structured.files.length && remote.linked)) structured = remote;
      }
    }
    // Carousel record preserves order and off-screen attachments. With only a
    // single structured item, use DOM instead when it exposes more actual URLs.
    const structuredVideos = structured.files.filter(f => f.type === 'video').length;
    const directVideos = domFiles.filter(f => f.type === 'video').length;
    // Never replace a real reply video with a static parent/preview image.
    const useStructured = structured.files.length > 0 &&
      structuredVideos >= directVideos &&
      (structured.carousel || structured.files.length >= domFiles.length ||
       (structuredVideos>directVideos && (structured.linked || instagram || videoCount>0)));
    const result = useStructured ? structured.files : domFiles;
    const embedded = Boolean(instagram || structured.linked);
    // Never report a video as downloaded when only its poster was obtained.
    if (!structured.carousel && !result.some(f=>f.type==='video') &&
        (instagram || videoCount>0 || (structured.linked && structured.unavailableVideos>0))) {
      return {result:[],unavailableVideos:Math.max(1,structured.unavailableVideos),
        embedded:true};
    }
    return {result,embedded,postMeta:structured.postMeta,total:useStructured?structured.total:null,
      unavailableVideos:useStructured?structured.unavailableVideos:unresolvedDOMVideos};
  }







  function chooseThreadMedia(entries) {
    const videos=entries.filter(x=>x.type==='video');
    const candidates=entries.filter(x=>x.type==='video'||!videos.some(v=>{
      const r=threadsIntersection(x.rect,v.rect);
      return r.width*r.height>=Math.min(x.area,v.area)*.75;
    })).sort((a,b)=>b.area-a.area||b.ratio-a.ratio);
    const first=candidates[0],second=candidates[1];
    if(!first)return null;
    if(second&&second.area>=first.area*.85&&
       !(first.path&&first.path===second.path&&first.type===second.type))return null;
    return first;
  }

  function captureThreadMedia(card,identity) {
    const entries=[];
    for(const node of card.querySelectorAll(MEDIA_SELECTOR)){
      if(!belongsToPost(node,identity,card))continue;
      const full=node.getBoundingClientRect(),css=getComputedStyle(node);
      if(full.width<80||full.height<80||css.display==='none'||css.visibility==='hidden')continue;
      let rect=threadsIntersection(full,card.getBoundingClientRect());
      for(let p=node.parentElement;p&&p!==card;p=p.parentElement){
        const st=getComputedStyle(p),r=p.getBoundingClientRect();
        const x=/hidden|clip|auto|scroll/.test(st.overflowX),y=/hidden|clip|auto|scroll/.test(st.overflowY);
        if(x||y)rect=threadsIntersection(rect,{left:x?r.left:rect.left,right:x?r.right:rect.right,
          top:y?r.top:rect.top,bottom:y?r.bottom:rect.bottom});
      }
      const area=rect.width*rect.height,ratio=area/(full.width*full.height);
      if(area<6400||ratio<.45)continue;
      const type=node.tagName==='VIDEO'?'video':'image',url=directURL(node);
      entries.push({node,type,url,path:threadsMediaPath(url),poster:threadsMediaPath(node.poster),rect,area,ratio});
    }
    return chooseThreadMedia(entries);
  }

  function selectThreadCurrent(snapshot,files,proof=null) {
    if(!snapshot)return null;
    const candidates=files.map((file,index)=>({file,index})).filter(({file})=>file.type===snapshot.type);
    const matches=candidates.filter(({file})=>
      (snapshot.path&&(threadsMediaPath(file.url)===snapshot.path||(file.aliases||[]).includes(snapshot.path)))||
      (snapshot.poster&&(file.posters||[]).includes(snapshot.poster)));
    if(matches.length===1)return {...matches[0].file,ordinal:matches[0].file.position||null};
    if(matches.length>1)return null;
    // An exact complete one-attachment post is not ambiguous, even when
    // its actual player has only a blob URL and a transformed/no poster.
    // Never infer the current slide from a partial multi-attachment record.
    if(snapshot.type==='video'&&proof?.total===1&&!proof.partial&&!proof.unavailableVideos&&
       files.length===1&&candidates.length===1&&!snapshot.url)
      return {...candidates[0].file,ordinal:candidates[0].file.position||1};
    // A verified direct media URL is sufficient; never guess a different
    // slide from a list of videos, even if only one of them has a usable URL.
    if(snapshot.url)return {type:snapshot.type,url:snapshot.url,ordinal:null};
    return null;
  }

  // Shared local metadata writer. No re-encoding, no external libraries.
  // Existing XMP is left untouched rather than destructively replaced.














  async function downloadPost(event,card,identity,group,button,mode,viewer=null,thumb=null) {
    event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
    const buttons=[...group.querySelectorAll('button')];
    if(buttons.some(b=>b.disabled)||captureMode||(!viewer&&viewerEntry))return;
    const valid=()=>!captureMode&&group.isConnected&&(viewer?viewerValid(viewer):
      validCard(card,identity)&&(!thumb||thumb.isConnected&&belongsToPost(thumb,identity,card)));
    if(!valid())return;
    // Freeze the visible attachment at click time, not after fetching data.
    const snapshot=mode==='current'?(viewer?viewerSnapshot(viewer.root):
      thumb?threadThumbSnapshot(thumb):captureThreadMedia(card,identity)):null;
    if(mode==='current'&&!snapshot){
      button.title='無法辨識當前媒體：請將輪播停在一張圖片或影片後重試';
      downloadIcon(button,'error');
      setTimeout(()=>downloadIcon(button,mode),2200);
      return;
    }
    const job=runtime.start(downloadJobKey('Threads',identity.code,mode,snapshot));
    if(!job)return;
    buttons.forEach(b=>b.disabled=true);
    let failures=0,outcome='cancelled',message='下載已取消';
    try{
      downloadIcon(button,'busy');button.title='解析中…';
      const data=viewer?await viewerData(viewer,snapshot):await mediaInPost(card,identity);
      if(!valid()||data.ambiguous)return;
      let selected=mode==='current'?selectThreadCurrent(snapshot,data.result,data):null;
      if(thumb&&mode==='current'&&snapshot.type==='image'){
        const videoMatches=data.result.filter(file=>file.type==='video'&&snapshot.path&&
          (file.posters||[]).includes(snapshot.path));
        if(videoMatches.length===1)selected=videoMatches[0];
        else if(videoMatches.length>1||snapshot.videoCover||data.embedded){
          const vids=data.result.filter(file=>file.type==='video');
          selected=(data.embedded||snapshot.videoCover)&&data.total===1&&!data.partial&&!data.unavailableVideos&&vids.length===1&&data.result.length===1?vids[0]:null;
        }
      }
      const files=mode==='current'?(selected?[selected]:[]):data.result;
      if(!files.length){
        outcome='resolve-failed';message='無法辨識可下載的媒體';
        downloadIcon(button,'error');
        button.title=data.embedded?'轉貼影片沒有可辨識的直連':
          mode==='current'?'無法安全辨識目前媒體，請播放影片或切換輪播後重試':
          '找不到可下載的媒體直連，請開啟原始貼文再試';
        return;
      }
      const published=data.postMeta?.published||(validCard(card,identity)?metadataTime(card):null);
      const common={platform:'Threads',account:identity.user,code:identity.code,
        source:'https://www.threads.com/@'+encodeURIComponent(identity.user)+'/post/'+encodeURIComponent(identity.code),
        published,caption:data.postMeta?.caption||null,total:data.total,kind:'post',downloadedAt:new Date().toISOString()};
      let originalOnly=0;
      for(let i=0;i<files.length;i++){
        if(!valid())return;
        const file=files[i];
        button.title='下載 '+(i+1)+'/'+files.length;
        runtime.progress(job,i+1,files.length);
        try{
          const status=await saveMedia(file,{...common,ordinal:file.position||file.ordinal||
            (data.total===1?1:null)},valid);
          if(status==='cancelled')return;
          if(status==='original')originalOnly++;
        }catch(_){failures++;runtime.log('save','failed');}
      }
      const partial=mode==='all'&&(data.unavailableVideos||data.partial);
      outcome=failures?'save-failed':partial?'partial':'done';
      message=failures?'下載失敗 '+failures+'/'+files.length:partial?'部分完成：部分媒體無法取得':'已下載 '+files.length+' 個媒體'+(originalOnly?'（'+originalOnly+' 個原檔）':'');
      downloadIcon(button,failures||partial?'error':'done');
      button.title=failures?'下載失敗 '+failures+'/'+files.length:
        partial?'部分完成：未能確認全部媒體':'已下載 '+files.length+' 個媒體'+(originalOnly?'（'+originalOnly+' 個保留原檔，未寫入新中繼資料）':'');
    }catch(_){
      outcome='unexpected-error';message='下載失敗';downloadIcon(button,'error');button.title=message;
    }finally{
      runtime.finish(job,outcome,message);
      setTimeout(()=>{
        if(!group.isConnected)return;
        buttons.forEach(b=>{b.disabled=false;downloadIcon(b,b.dataset.action);});
      },2600);
    }
  }

  function isTimeLink(anchor) {
    const identity = identityFrom(anchor.href);
    if (!identity || /\/media\/?$/i.test(new URL(anchor.href).pathname)) return false;
    const label = (anchor.textContent || '').trim();
    return !!anchor.querySelector('time') || /^\d+\s*(s|m|h|d|w|mo|y|秒|分鐘|小時|天|週|月|年)$/i.test(label) ||
      !!anchor.querySelector('[datetime]');
  }

  function hasActions(node) {
    return !!node.querySelector(
      '[aria-label="Like"],[aria-label="讚"],[aria-label="Reply"],' +
      '[aria-label="回覆"],[aria-label="Repost"],[aria-label="轉發"],' +
      '[aria-label="Share"],[aria-label="分享"]'
    );
  }

  function postTimeCodes(container) {
    const codes = new Set();
    for (const link of container.querySelectorAll(POST_LINK)) {
      if (!isTimeLink(link)) continue;
      const code = identityFrom(link.href)?.code;
      if (code) codes.add(code);
      if (codes.size > 1) break;
    }
    return codes;
  }

  function findCard(anchor, identity) {
    // Do not blindly return anchor.closest('article'): Threads may use one
    // semantic article for the parent post AND the whole reply thread.
    // The selected node must contain exactly one *timestamp* post identity.
    // Ordinary links and media URLs pointing to a parent post are not headers.
    let node = anchor.parentElement;
    let bestWithActions = null;
    let bestWithMedia = null;
    for (let depth = 0; depth < 18 && node &&
         node !== document.body && node !== document.documentElement;
         depth++, node = node.parentElement) {
      const codes = postTimeCodes(node);
      if (codes.size > 1 || (codes.size && !codes.has(identity.code))) break;
      const bounds = node.getBoundingClientRect();
      if (bounds.width < 190 || bounds.height < 80) continue;
      const hasMedia = !!node.querySelector(MEDIA_SELECTOR);
      const actions = hasActions(node);
      // Prefer the first sufficiently complete post component. Never expand
      // into an ancestor that includes another reply's timestamp.
      if (actions && (hasMedia || depth >= 3) && !bestWithActions) {
        bestWithActions = node;
      }
      if (hasMedia && !bestWithMedia) bestWithMedia = node;
    }
    return bestWithActions || bestWithMedia;
  }

  function findMoreControl(card,anchor) {
    const pattern=/^(?:more(?: options| actions)?|post options|更多(?:選項|操作)?|其他選項|options|⋯|…|•••|\.{3})$/i;
    const time=anchor.getBoundingClientRect(),c=card.getBoundingClientRect();
    const candidates=new Set();
    for(const el of card.querySelectorAll('button,[role="button"],[aria-label],svg title')){
      const labels=[el.getAttribute('aria-label'),el.getAttribute('title'),
        el.tagName.toLowerCase()==='title'||el.matches('button,[role="button"]')?el.textContent:null];
      if(!labels.some(x=>pattern.test(String(x||'').trim())))continue;
      const control=el.closest('button,[role="button"]');
      if(!control||!card.contains(control)||control.closest('.'+BTN))continue;
      const r=control.getBoundingClientRect();
      if(r.width<10||r.height<10||r.width>80||r.height>80||
         Math.abs(r.top-time.top)>70||r.right<c.left+c.width*.5)continue;
      candidates.add(control);
    }
    return [...candidates].sort((a,b)=>{
      const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();
      return Math.abs(ar.top-time.top)-Math.abs(br.top-time.top)||br.right-ar.right;
    })[0]||null;
  }

  function threadActionPosition(cardRect,menuRect,width,height,scrollTop=0) {
    if(!menuRect)return {right:12,top:8};
    return {right:Math.max(8,Math.round(cardRect.right-menuRect.left+MORE_GAP)),
      top:Math.max(0,Math.round(menuRect.top-cardRect.top+scrollTop+(menuRect.height-height)/2))};
  }

  // Keep the native menu in its original location. No translations to undo
  // during Copy as image. Place the two compact icons immediately to its left.
  function layoutHeaderActions(card,group,more) {
    if(!card.isConnected||!group.isConnected)return;
    if(getComputedStyle(card).position==='static')card.style.position='relative';
    const c=card.getBoundingClientRect(),r=group.getBoundingClientRect();
    const m=more?.isConnected?more.getBoundingClientRect():null;
    const pos=threadActionPosition(c,m,r.width||64,r.height||28,card.scrollTop);
    group.style.right=pos.right+'px';group.style.top=pos.top+'px';
  }

  // Threads "Copy as image" can capture a DOM clone containing custom
  // userscript buttons. Remove ours BEFORE Threads handles that user action.
  // In addition, never inject Download into a preview modal.
  function isCopyAsImageAction(target) {
    if (!(target instanceof Element)) return false;
    const pattern = /^(copy as image|copy image|複製為圖片|複製成圖片|以圖片形式複製|複製圖片|复制为图片|复制成图片)$/i;
    // Threads sometimes uses custom DIV controls instead of native buttons.
    // Check only the nearest few ancestors so a whole menu isn't mistaken
    // for the "Copy as image" action.
    let node = target;
    for (let i = 0; node && i < 5; i++, node = node.parentElement) {
      const labels = [node.getAttribute('aria-label'), node.getAttribute('title'), node.textContent];
      if (labels.some(value => {
        const label = String(value || '').trim().replace(/\s+/g, ' ');
        return label.length <= 80 && pattern.test(label);
      })) return true;
      if (node.matches('body,[role="menu"],[role="dialog"]')) break;
    }
    return false;
  }

  function isCopyPreviewVisible() {
    const controls = document.querySelectorAll('button,label,[role="checkbox"],[role="switch"]');
    for (const control of controls) {
      const name = (control.textContent || '').trim();
      if (/^(show metrics|顯示數據|顯示統計|顯示指標|显示数据)$/i.test(name)) {
        const box = control.getBoundingClientRect();
        if (box.width && box.height) return true;
      }
    }
    // Ignore the original share menu; it can also have role="dialog".
    // Only the preview itself (metrics / Auto / Copy controls) counts.
    const modals = document.querySelectorAll('[role="dialog"],[aria-modal="true"]');
    for (const modal of modals) {
      const content = (modal.textContent || '').toLowerCase();
      if (modal.getBoundingClientRect().width &&
          (content.includes('show metrics') ||
           (content.includes('auto') && content.includes('copy')))) return true;
    }
    return false;
  }

  function finishCopyCapture() {
    if (!captureMode) return;
    captureMode = false;
    capturePreviewSeen = false;
    if (captureCheckTimer) clearTimeout(captureCheckTimer);
    captureCheckTimer = null;
    fullThreadDiscovery=true;schedule();
  }

  function checkCopyCapture() {
    if (!captureMode) return;
    const previewVisible = isCopyPreviewVisible();
    if (previewVisible) capturePreviewSeen = true;
    // The preview may be created asynchronously. Keep buttons removed until
    // it closes; recover after 15 seconds if a preview never appears.
    if ((capturePreviewSeen && !previewVisible) ||
        (!capturePreviewSeen && Date.now() - captureStartedAt > 15000)) {
      finishCopyCapture();
      return;
    }
    captureCheckTimer = setTimeout(checkCopyCapture, 450);
  }

  function beginCopyCapture() {
    if (captureMode) return;
    captureMode = true;
    captureStartedAt = Date.now();
    capturePreviewSeen = false;
    if (scanTimer !== null) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    // Physical removal, rather than just CSS hiding, prevents inclusion in
    // screenshots even if the renderer ignores external stylesheets.
    document.querySelectorAll('.' + BTN+',.mmd-runtime-notice').forEach(button => button.remove());
    stopViewerObservation();
    for(const entry of thumbnailEntries.values())removeThumb(entry);
    viewerEntry=null;viewerOrigin=null;document.body.classList.remove('tm-threads-viewer-open');
    checkCopyCapture();
  }

  // Capture listeners run ahead of React's click handlers and screenshot
  // generation. Keyboard activation is supported too.
  document.addEventListener('pointerdown', event => {
    if (isCopyAsImageAction(event.target)) beginCopyCapture();
  }, true);
  document.addEventListener('click', event => {
    if (isCopyAsImageAction(event.target)) beginCopyCapture();
  }, true);
  document.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') &&
        isCopyAsImageAction(event.target)) beginCopyCapture();
  }, true);

  function threadThumbSnapshot(node){
    const type=node.tagName==='VIDEO'?'video':'image',url=directURL(node);
    const tile=node.closest('a[href*="/media"]')||node.parentElement;
    const videoCover=type==='image'&&!!tile?.querySelector('svg[aria-label*="Play" i], [aria-label*="Play video" i], [aria-label*="播放影片"], [aria-label*="播放視頻"]');
    return {node,type,url,path:threadsMediaPath(url),poster:threadsMediaPath(node.poster),videoCover};
  }

  function thumbFullRect(node){
    const r=node.getBoundingClientRect(),st=getComputedStyle(node);
    return r.width>=100&&r.height>=90&&st.display!=='none'&&st.visibility!=='hidden'?r:null;
  }
  function threadThumbNodes(card,identity){
    const candidates=[];
    // Discover full slide bounds, including horizontally clipped slides.
    // A partially visible slide must keep its real corner, not acquire a
    // new corner at the carousel viewport edge.
    for(const node of card.querySelectorAll('img,video')){
      if(!belongsToPost(node,identity,card)||/profile picture|avatar|頭像|大頭貼/i.test(node.alt||''))continue;
      const rect=thumbFullRect(node);
      if(rect)candidates.push({node,rect});
    }
    const videos=candidates.filter(x=>x.node.tagName==='VIDEO');
    return candidates.filter(x=>x.node.tagName==='VIDEO'||!videos.some(v=>{
      const r=threadsIntersection(x.rect,v.rect);
      return r.width*r.height>=Math.min(x.rect.width*x.rect.height,v.rect.width*v.rect.height)*.75;
    })).map(x=>x.node);
  }
  function sameThumbBox(a,b){
    const dx=Math.max(3,a.width*.015),dy=Math.max(3,a.height*.015);
    return Math.abs(a.left-b.left)<=dx&&Math.abs(a.right-b.right)<=dx&&
      Math.abs(a.top-b.top)<=dy&&Math.abs(a.bottom-b.bottom)<=dy;
  }
  function safeStaticThumbHost(host){
    // Only a small single-media wrapper can be made relative. Never change
    // an entire post or a wrapper that positions native overlay controls
    // against some outside containing block.
    if(!host.matches('div,span,li,figure')||host.matches('[role="button"],[role="link"]'))return false;
    for(const child of host.querySelectorAll('*')){
      if(child.closest('.'+BTN))continue;
      const style=getComputedStyle(child);
      if(style.position==='fixed'||style.position==='sticky')return false;
      if(style.position==='absolute'&&(!child.offsetParent||!host.contains(child.offsetParent)))return false;
    }
    return true;
  }
  function thumbHost(node,card){
    const full=thumbFullRect(node);
    if(!full)return null;
    let fallback=null,positioned=null;
    // Do not place buttons in <picture>, <video> or the whole card.
    // Prefer an already positioned native container of exactly one slide.
    for(let host=node.parentElement,depth=0;host&&host!==card&&depth<10;host=host.parentElement,depth++){
      if(!host.matches('div,span,li,figure,a'))continue;
      if(!sameThumbBox(full,host.getBoundingClientRect()))continue;
      const other=[...host.querySelectorAll('img,video')].some(n=>{
        if(n===node)return false;
        const r=thumbFullRect(n);
        return r&&!sameThumbBox(full,r);
      });
      if(other)continue;
      const css=getComputedStyle(host);
      if(css.display==='contents'||css.display==='inline')continue;
      // Prefer the outermost already-positioned wrapper of this one slide.
      // Inner media layers can sit under carousel interaction overlays.
      if(css.position!=='static')positioned={host,owned:host.classList.contains(THUMB_ANCHOR)};
      else if(!fallback&&safeStaticThumbHost(host))fallback={host,owned:true};
    }
    return positioned||fallback;
  }
  function removeThumb(entry){
    thumbnailActions.delete(entry.group);
    entry.group.remove();thumbnailEntries.delete(entry.node);
    threadEntriesByCard.get(entry.card)?.delete(entry);
    if(entry.owned&&!entry.host.querySelector('.'+THUMB))entry.host.classList.remove(THUMB_ANCHOR);
  }
  function thumbEntryValid(entry,card,identity){
    return entry?.group.isConnected&&entry.node.isConnected&&entry.host.isConnected&&
      entry.host.contains(entry.node)&&entry.group.parentElement===entry.host&&
      entry.card===card&&samePost(entry.identity,identity);
  }
  // React's ancestor capture handlers can run before a listener attached
  // directly to a button. Dispatch from window capture for our own
  // registered thumbnail only; never intercept native media clicks by
  // coordinates. Preserve normal button focus and keyboard activation.
  // Some carousel slides have an additional transparent media hit layer.
  // A coordinate fallback is allowed only when the browser hit stack
  // actually contains one registered, visible toolbar at that point.
  // Never consume real native action buttons, other cards or clipped tiles.
  function thumbHitAction(event,actions,hitStack){
    if(!['pointerdown','pointerup','mousedown','mouseup','click','dblclick','auxclick'].includes(event.type)||
       !Number.isFinite(event.clientX)||!Number.isFinite(event.clientY)||
       (event.type==='click'&&event.detail===0))return null;
    const stack=hitStack(event.clientX,event.clientY);
    const target=event.target;
    if(!target?.closest)return null;
    const nativeControl=target.closest('button,[role="button"],a[href],input,select,textarea,[role="menuitem"]');
    // Only plain media hit surfaces or explicit media-viewer links qualify.
    if(nativeControl&&!nativeControl.matches('a[href*="/media"]'))return null;
    const groups=[...new Set(stack.map(n=>n.closest?.('.'+THUMB)).filter(g=>g&&actions.has(g)&&g.isConnected&&!g.hidden))];
    if(groups.length!==1)return null;
    const group=groups[0],action=actions.get(group),entry=action.entry;
    if(!entry||!entry.card.contains(target)||!entry.host.isConnected||!entry.node.isConnected||
       !entry.host.contains(entry.node)||group.parentElement!==entry.host||
       !stack.includes(entry.node)&&!entry.host.contains(target))return null;
    const r=group.getBoundingClientRect(),m=entry.node.getBoundingClientRect();
    const x=event.clientX,y=event.clientY;
    if(x<r.left||x>=r.right||y<r.top||y>=r.bottom||
       x<m.left||x>=m.right||y<m.top||y>=m.bottom)return null;
    // A modal/menu covering the post must retain its own interaction.
    if(target.closest('[role="dialog"],[aria-modal="true"],[role="menu"]'))return null;
    return group;
  }
  function guardThreadThumbEvent(event,actions,hitStack=null){
    if((event.type==='keydown'||event.type==='keyup')&&
       event.key!=='Enter'&&event.key!==' '&&event.key!=='Spacebar')return false;
    const path=typeof event.composedPath==='function'?event.composedPath():[];
    const group=path.find(n=>actions.has(n))||
      event.target?.closest?.('.'+THUMB)||
      (hitStack?thumbHitAction(event,actions,hitStack):null);
    const action=group&&actions.get(group);
    if(!action||!group.isConnected)return false;
    event.stopImmediatePropagation();
    if(event.type==='click'||event.type==='dblclick'||event.type==='auxclick'){
      event.preventDefault();
      if(event.type==='click'&&(event.button===undefined||event.button===0))action(event);
    }
    return true;
  }
  function attach(anchor,visited){
    if(!settings.thumbnails||captureMode||anchor.closest('[role="dialog"],[aria-modal="true"]')||!isTimeLink(anchor))return;
    if(!nearViewport(anchor,innerHeight*2))return;
    const identity=identityFrom(anchor.href);
    let cached=threadCardCache.get(anchor),card=cached?.code===identity.code?cached.card:null;
    if(!card?.isConnected||!card.contains(anchor)||!validCard(card,identity)){
      card=findCard(anchor,identity);
      if(card)threadCardCache.set(anchor,{code:identity.code,card});
    }
    if(!validCard(card,identity)||visited.has(card))return;
    visited.add(card);
    const nodes=threadThumbNodes(card,identity);
    // Clean recycled or replaced nodes before adding a new local button.
    let cardEntries=threadEntriesByCard.get(card);
    if(!cardEntries){cardEntries=new Set();threadEntriesByCard.set(card,cardEntries);}
    for(const entry of cardEntries){
      if(!nodes.includes(entry.node)||!thumbEntryValid(entry,card,identity))removeThumb(entry);
    }
    for(const node of nodes){
      const existing=thumbnailEntries.get(node);
      if(thumbEntryValid(existing,card,identity))continue;
      if(existing)removeThumb(existing);
      const slot=thumbHost(node,card);
      // If there is no safe one-media containing block, omit the thumbnail
      // button rather than reintroduce a drifting viewport overlay. The
      // full media viewer remains available.
      if(!slot||slot.host.querySelector('.'+THUMB))continue;
      const {host,owned}=slot;
      if(owned)host.classList.add(THUMB_ANCHOR);
      const group=document.createElement('div');group.className=BTN+' '+THUMB;
      const button=document.createElement('button');button.type='button';button.dataset.action='current';
      button.title='下載此圖片／影片';button.setAttribute('aria-label',button.title);downloadIcon(button,'current');
      const entry={node,card,identity,group,host,owned};
      const action=e=>downloadPost(e,card,identity,group,button,'current',null,node);
      action.entry=entry;thumbnailActions.set(group,action);
      group.appendChild(button);
      host.appendChild(group);
      thumbnailEntries.set(node,entry);cardEntries.add(entry);
    }
  }

  // Separate viewer controls from feed controls. Resolve identity only from
  // a canonical media route, exact viewer links, or an explicit media click.
  function validCard(card,id){
    if(!card?.isConnected||!id)return false;
    const codes=postTimeCodes(card);
    return codes.size===1&&codes.has(id.code);
  }
  function samePost(a,b){return !!a&&!!b&&a.code===b.code&&a.user.toLowerCase()===b.user.toLowerCase();}
  function viewerRoute(raw){
    try{const u=new URL(raw,location.href);
      return /\/post\/[A-Za-z0-9_-]+\/media(?:\/|$)/.test(u.pathname)?identityFrom(u.href):null;
    }catch(_){return null;}
  }
  function viewerRect(node){
    const r=node.getBoundingClientRect(),st=getComputedStyle(node);
    if(st.display==='none'||st.visibility==='hidden'||Number(st.opacity)===0)return null;
    const q=threadsIntersection(r,{left:0,top:0,right:innerWidth,bottom:innerHeight});
    return q.width>=100&&q.height>=100?q:null;
  }
  function viewerClose(root){
    const pat=/^(?:close(?: media viewer| media| viewer| image| photo| video| dialog)?|dismiss|exit(?: full screen| fullscreen)?|back|關閉(?:媒體檢視器|媒體|圖片|影片|檢視器|對話框)?|返回|关闭)$/i;
    for(const n of root.querySelectorAll('button,[role="button"],[aria-label],svg title')){
      if(![n.getAttribute('aria-label'),n.getAttribute('title'),n.tagName.toLowerCase()==='title'?n.textContent:null].some(x=>pat.test(String(x||'').trim())))continue;
      const b=n.closest('button,[role="button"]')||n,r=b.getBoundingClientRect();
      if(r.width>=12&&r.height>=12&&r.width<=100&&r.height<=100)return b;
    }
    return null;
  }
  function viewerSnapshot(root){
    const entries=[];
    for(const node of root.querySelectorAll('img,video')){
      if(node.closest('nav,aside,header,.'+BTN)||/profile picture|avatar|頭像|大頭貼/i.test(node.alt||''))continue;
      const full=node.getBoundingClientRect();let rect=viewerRect(node);
      if(!rect||full.width<150||full.height<110)continue;
      for(let p=node.parentElement;p&&p!==root;p=p.parentElement){
        const st=getComputedStyle(p),r=p.getBoundingClientRect();
        const x=/hidden|clip|auto|scroll/.test(st.overflowX),y=/hidden|clip|auto|scroll/.test(st.overflowY);
        if(x||y)rect=threadsIntersection(rect,{left:x?r.left:rect.left,right:x?r.right:rect.right,top:y?r.top:rect.top,bottom:y?r.bottom:rect.bottom});
      }
      const area=rect.width*rect.height,ratio=area/(full.width*full.height);
      if(area<16000||ratio<.4)continue;
      const hit=[[.5,.5],[.25,.5],[.75,.5]].some(([x,y])=>{
        const stack=document.elementsFromPoint(rect.left+x*rect.width,rect.top+y*rect.height);
        const top=stack.find(e=>!e.closest('.'+BTN));
        if(!top||!root.contains(top)||!stack.includes(node))return false;
        return !stack.slice(0,stack.indexOf(node)).some(e=>/^(IMG|VIDEO)$/.test(e.tagName));
      });
      if(!hit)continue;
      const type=node.tagName==='VIDEO'?'video':'image',url=directURL(node);
      if(type==='image'&&!url)continue;
      entries.push({node,type,url,path:threadsMediaPath(url),poster:threadsMediaPath(node.poster),rect,area,ratio});
    }
    return chooseThreadMedia(entries);
  }
  function viewerLink(root){
    const ids=new Map();
    for(const a of root.querySelectorAll(POST_LINK)){
      const id=identityFrom(a.href);
      if(id&&(isTimeLink(a)||viewerRoute(a.href)))ids.set(id.code,id);
    }
    return ids.size===1?[...ids.values()][0]:null;
  }
  function findViewer(){
    if(captureMode||isCopyPreviewVisible())return null;
    const route=viewerRoute(location.href),options=[];
    const add=(root,explicit)=>{
      if(options.some(x=>x.root===root)||root.closest('[role="menu"]'))return;
      const r=viewerRect(root),close=viewerClose(root);
      if(!r||r.width<Math.min(300,innerWidth*.65)||r.height<Math.min(240,innerHeight*.5)||
         (!close&&!route)||root.querySelector('[contenteditable="true"],textarea,input[type="text"]'))return;
      const snapshot=viewerSnapshot(root);
      if(snapshot)options.push({root,close,snapshot,explicit});
    };
    for(const root of document.querySelectorAll('[role="dialog"],[aria-modal="true"]'))add(root,true);
    if(route||viewerEntry||viewerOrigin&&Date.now()-viewerOrigin.at<8000){
      for(const node of document.querySelectorAll('img,video')){
        if(!viewerRect(node))continue;
        for(let p=node.parentElement,d=0;p&&p!==document.body&&d<15;p=p.parentElement,d++){
          const r=p.getBoundingClientRect();
          if(getComputedStyle(p).position==='fixed'&&r.width>=innerWidth*.5&&r.height>=innerHeight*.5){add(p,false);break;}
        }
      }
    }
    if(route&&!options.length)for(const main of document.querySelectorAll('main,[role="main"]'))if(viewerClose(main))add(main,false);
    options.sort((a,b)=>Number(b.explicit)-Number(a.explicit)||b.snapshot.area-a.snapshot.area);
    const first=options[0];if(!first)return null;
    if(options.some(x=>x!==first&&!x.root.contains(first.root)&&!first.root.contains(x.root)&&x.snapshot.area>=first.snapshot.area*.85))return null;
    return first;
  }
  function rememberMediaClick(event){
    if(captureMode||viewerEntry||!(event.target instanceof Element)||event.target.closest('.'+BTN+',[role="dialog"],[role="menu"]'))return;
    const target=event.target,link=target.closest('a[href*="/media"]');
    let media=target.closest('img,video')||link?.querySelector('img,video')||target.closest('picture')?.querySelector('img');
    if(!media){
      for(let n=target,d=0;n&&d<5;n=n.parentElement,d++){
        const list=[...n.querySelectorAll('img,video')].filter(m=>{
          const r=m.getBoundingClientRect();return r.width>=150&&r.height>=110&&event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom;
        });
        if(list.length===1){media=list[0];break;}if(list.length>1)break;
      }
    }
    if(!media||/profile picture|avatar|頭像|大頭貼/i.test(media.alt||''))return;
    if(media.getBoundingClientRect().width<100||media.getBoundingClientRect().height<100)return;
    let id=viewerRoute(link?.href||media.closest('a[href*="/media"]')?.href||''),card=null;
    for(let p=media.parentElement,d=0;p&&p!==document.body&&d<18;p=p.parentElement,d++){
      const codes=postTimeCodes(p);if(codes.size>1)break;if(codes.size!==1)continue;
      const time=[...p.querySelectorAll(POST_LINK)].find(isTimeLink),found=time&&identityFrom(time.href);
      if(!found||(id&&!samePost(id,found)))break;
      if(!belongsToPost(media,found,p))continue;
      id=found;card=findCard(time,found)||p;if(!card.contains(media)||!validCard(card,id))card=p;break;
    }
    if(id){viewerOrigin={id,card:validCard(card,id)?card:null,at:Date.now()};schedule();}
  }
  function resolveViewerIdentity(root){
    const route=viewerRoute(location.href),local=viewerLink(root);
    if(route&&local&&!samePost(route,local))return null;
    if(route||local)return route||local;
    if(viewerEntry?.root===root)return viewerEntry.id;
    return viewerOrigin&&Date.now()-viewerOrigin.at<8000?viewerOrigin.id:null;
  }
  function viewerValid(entry){
    if(captureMode||viewerEntry!==entry||!entry.root.isConnected||!entry.group.isConnected||isCopyPreviewVisible())return false;
    const route=viewerRoute(location.href),local=viewerLink(entry.root);
    if((route&&!samePost(route,entry.id))||(local&&!samePost(local,entry.id))||(entry.routeBound&&!route))return false;
    return !!viewerRect(entry.root)&&!!viewerSnapshot(entry.root);
  }
  function preferViewerRecord(current,remote){
    if(!remote?.files?.length)return current;
    const videos=p=>p.files.filter(f=>f.type==='video').length;
    const rank=p=>Number(!!p.carousel)*1000+p.files.length*20+p.total;
    if(videos(remote)>videos(current)||
       (videos(remote)===videos(current)&&rank(remote)>rank(current)))return remote;
    return current;
  }
  async function viewerData(entry,snapshot){
    const id=entry.id,card=entry.card;
    let data=null;
    if(validCard(card,id)){
      data=await mediaInPost(card,id);
      if(!data.ambiguous&&data.total===data.result.length&&data.total>0&&!data.unavailableVideos&&
        (!snapshot||selectThreadCurrent(snapshot,data.result,data)?.ordinal))return data;
    }
    let exact=collectStructuredPost(document,id.code);
    const exactComplete=exact.files.length>0&&exact.total===exact.files.length&&!exact.unavailableVideos;
    const knownCurrent=!snapshot||!!selectThreadCurrent(snapshot,exact.files,exact)?.ordinal;
    if(!exactComplete||!knownCurrent||(!snapshot&&!exact.carousel)){
      const remote=await permalinkPostMedia(id);
      exact=preferViewerRecord(exact,remote);
    }
    const active=snapshot||viewerSnapshot(entry.root);
    if(exact.files.length){
      // A visible video player proves a still-only record is insufficient.
      // In particular, Download all must not report a poster as the video.
      if(active?.type==='video'&&!exact.files.some(f=>f.type==='video')){
        if(data?.result?.some(f=>f.type==='video'))return {...data,partial:true};
        return {result:active.url?[{type:'video',url:active.url,position:null}]:[],total:null,
          unavailableVideos:active.url?0:1,partial:true,postMeta:exact.postMeta,embedded:exact.linked};
      }
      return {result:exact.files,total:exact.total,postMeta:exact.postMeta,embedded:exact.linked,
        unavailableVideos:exact.unavailableVideos,partial:exact.total>exact.files.length};
    }
    if(data?.result?.length)return {...data,partial:true};
    const current=snapshot||viewerSnapshot(entry.root);
    return {result:current?.url?[{type:current.type,url:current.url,position:null}]:[],total:null,
      unavailableVideos:current?.type==='video'&&!current.url?1:0,partial:true};
  }
  function stopViewerObservation(){
    viewerResizeObserver?.disconnect();observedViewerMedia=null;
  }
  function removeViewer(){
    stopViewerObservation();
    if(viewerEntry){viewerEntry.group.remove();viewerEntry=null;}
    document.body.classList.remove('tm-threads-viewer-open');
  }
  // A replaced element can span the viewport while object-fit:contain
  // displays a much smaller image/video inside it. Measure the painted
  // content, not the full element's letterboxed bounds.

  function actualViewerBounds(snapshot){
    const n=snapshot.node,box=n.getBoundingClientRect(),st=getComputedStyle(n);
    const isVideo=n.tagName==='VIDEO';
    const iw=isVideo?n.videoWidth:n.naturalWidth,ih=isVideo?n.videoHeight:n.naturalHeight;
    return paintedMediaRect(box,iw,ih,st.objectFit,st.objectPosition);
  }
  function viewerToolbarPosition(media,viewport,w,h,close=null){
    // Always keep the entire toolbar within the painted visible media.
    // Adapt the inset for small images without moving into the black margin.
    const r=threadsIntersection(media,viewport);
    const gx=Math.min(12,Math.max(0,(r.width-w)/2));
    const gy=Math.min(12,Math.max(0,(r.height-h)/2));
    const right=r.right-w-gx,left=r.left+gx,top=r.top+gy;
    const candidates=[
      {left:right,top},
      {left:left,top},
      {left:right,top:Math.min(r.bottom-h-gy,top+h+12)},
      {left:left,top:Math.min(r.bottom-h-gy,top+h+12)}
    ];
    const fits=p=>p.left>=r.left&&p.top>=r.top&&p.left+w<=r.right&&p.top+h<=r.bottom;
    const avoids=p=>{
      if(!close)return true;
      const overlap=threadsIntersection({left:p.left-4,top:p.top-4,right:p.left+w+4,bottom:p.top+h+4},close);
      return !overlap.width||!overlap.height;
    };
    return candidates.find(p=>fits(p)&&avoids(p))||
      candidates.find(fits)||{left:r.left,top:r.top};
  }
  function positionViewer(entry,candidate){
    const node=candidate.snapshot.node;
    if(observedViewerMedia!==node&&typeof ResizeObserver==='function'){
      stopViewerObservation();
      viewerResizeObserver=new ResizeObserver(scheduleViewer);
      viewerResizeObserver.observe(node);
      if(candidate.root!==node)viewerResizeObserver.observe(candidate.root);
      observedViewerMedia=node;
    }
    const media=actualViewerBounds(candidate.snapshot);
    const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
    const clip=threadsIntersection(media,candidate.snapshot.rect);
    if(!mediaTopVisible(media,clip,viewport)){entry.group.hidden=true;return;}
    entry.group.hidden=false;
    const close=candidate.close?.getBoundingClientRect(),{w,h,stack}=viewerToolbarSizes(entry.group);
    const outside=outsideMediaPosition(media,viewport,w,h,[close,...viewerObstacles(candidate.root,media,BTN)],stack);
    const pos=outside||viewerToolbarPosition(media,viewport,w,h,close);
    entry.group.classList.toggle('mmd-side-vertical',!!outside?.vertical);
    entry.group.style.right='auto';entry.group.style.left=Math.round(pos.left)+'px';
    entry.group.style.top=Math.round(pos.top)+'px';
  }
  function syncViewer(){
    if(!settings.fullMedia||captureMode||isCopyPreviewVisible()){removeViewer();return;}
    const candidate=findViewer();
    if(!candidate){
      if(viewerEntry&&viewerRect(viewerEntry.root)&&(viewerEntry.routeBound?viewerRoute(location.href):viewerClose(viewerEntry.root))){
        viewerEntry.group.hidden=true;return;
      }
      if(viewerEntry)viewerOrigin=null;
      removeViewer();return;
    }
    const id=resolveViewerIdentity(candidate.root);
    if(!id){removeViewer();return;}
    if(viewerEntry?.root===candidate.root&&samePost(viewerEntry.id,id)&&viewerEntry.group.isConnected){
      viewerEntry.group.hidden=false;positionViewer(viewerEntry,candidate);return;
    }
    removeViewer();
    const group=document.createElement('div');group.className=BTN+' '+VIEWER;
    const card=samePost(viewerOrigin?.id,id)&&validCard(viewerOrigin.card,id)?viewerOrigin.card:null;
    const entry={root:candidate.root,id,card,group,routeBound:!!viewerRoute(location.href)};
    for(const mode of ['current','all']){
      const button=document.createElement('button');button.type='button';button.dataset.action=mode;
      const label=mode==='current'?'下載當前圖片／影片':'下載此貼文全部圖片／影片';
      button.title=label;button.setAttribute('aria-label',label);downloadIcon(button,mode);
      button.addEventListener('click',e=>downloadPost(e,card,id,group,button,mode,entry),true);group.appendChild(button);
    }
    document.body.appendChild(group);viewerEntry=entry;document.body.classList.add('tm-threads-viewer-open');positionViewer(entry,candidate);
  }
  function viewerMayBeOpen(){
    return settings.fullMedia&&!!(viewerEntry||viewerRoute(location.href)||
      viewerOrigin&&Date.now()-viewerOrigin.at<8000||
      document.querySelector('[role="dialog"],[aria-modal="true"]'));
  }
  function scheduleViewer(){
    if(viewerTimer!==null||!viewerMayBeOpen())return;
    viewerTimer=setTimeout(()=>{viewerTimer=null;syncViewer();},90);
  }
  function onThreadScroll(){
    scheduleViewer();
    // Discover new cards once scrolling settles; local CSS moves existing buttons natively.
    if(scrollDiscovery!==null)clearTimeout(scrollDiscovery);
    if(!threadObserver)scrollDiscovery=setTimeout(()=>{scrollDiscovery=null;fullThreadDiscovery=true;schedule();},180);
  }
  function ownThreadNode(node){
    return node?.nodeType===1&&!!node.closest('.'+BTN+',.mmd-runtime-notice');
  }
  function relevantThreadMutation(records){
    return records.some(r=>!ownThreadNode(r.target)&&
      [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!ownThreadNode(n)));
  }
  function watchThreadAnchor(anchor){
    if(!isTimeLink(anchor)||ownThreadNode(anchor))return;
    if(!watchedThreadAnchors.has(anchor)){
      watchedThreadAnchors.add(anchor);threadObserver?.observe(anchor);
    }
    if(!threadObserver||nearViewport(anchor,innerHeight*2))pendingThreadAnchors.add(anchor);
  }
  function discoverThreadAnchors(root){
    if(root?.nodeType!==1&&root!==document)return;
    if(root.matches?.(POST_LINK))watchThreadAnchor(root);
    for(const anchor of root.querySelectorAll(POST_LINK))watchThreadAnchor(anchor);
  }
  function dirtyThreadMedia(node){
    // Resolve only the nearest post-sized ancestor containing one timestamp.
    // Existing cached card identities remain validated again before use.
    for(let p=node?.nodeType===1?node:node?.parentElement,d=0;p&&p!==document.body&&d<12;p=p.parentElement,d++){
      const links=[...p.querySelectorAll(POST_LINK)].filter(isTimeLink);
      const codes=new Set(links.map(a=>identityFrom(a.href)?.code));
      if(codes.size>1)break;
      if(links.length){for(const a of links){threadCardCache.delete(a);watchThreadAnchor(a);}break;}
    }
  }
  function handleThreadMutations(records){
    if(!relevantThreadMutation(records))return;
    for(const r of records){
      if(ownThreadNode(r.target))continue;
      const changed=[...r.addedNodes,...r.removedNodes].filter(n=>n.nodeType===1&&!ownThreadNode(n));
      if(!changed.length)continue;
      for(const n of r.addedNodes)if(n.nodeType===1&&!ownThreadNode(n))discoverThreadAnchors(n);
      dirtyThreadMedia(r.target);
    }
    schedule();
  }
  function scan() {
    scanTimer=null;
    if(captureMode)return;
    if(fullThreadDiscovery){
      fullThreadDiscovery=false;discoverThreadAnchors(document);
    }
    for(const anchor of watchedThreadAnchors){
      if(!anchor.isConnected){threadObserver?.unobserve(anchor);watchedThreadAnchors.delete(anchor);pendingThreadAnchors.delete(anchor);}
    }
    for(const entry of thumbnailEntries.values()){
      if(!entry.node.isConnected||!entry.card.isConnected||!entry.group.isConnected||
         !entry.host.contains(entry.node)||!entry.card.contains(entry.host))removeThumb(entry);
    }
    const visited=new Set(),pending=[...pendingThreadAnchors];pendingThreadAnchors.clear();
    for(const anchor of pending)if(anchor.isConnected)attach(anchor,visited);
    if(viewerMayBeOpen())syncViewer();
  }

  function schedule() {
    if (scanTimer !== null) return;
    scanTimer = window.setTimeout(scan, CONFIG.scanDelayMs);
  }

  if(document.body){
    if(settings.thumbnails){
      // Window capture precedes document and React root capture. Pointer
      // and keyboard events keep their native defaults (including focus
      // and generating a click); only actual click activation downloads.
      for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','dblclick','auxclick','keydown','keyup']){
        window.addEventListener(type,e=>guardThreadThumbEvent(e,thumbnailActions,(x,y)=>document.elementsFromPoint(x,y)),{capture:true,passive:type==='touchstart'||type==='touchend'});
      }
    }
    if(typeof IntersectionObserver==='function'){
      threadObserver=new IntersectionObserver(entries=>{
        for(const e of entries)if(e.isIntersecting)pendingThreadAnchors.add(e.target);
        if(pendingThreadAnchors.size)schedule();
      },{rootMargin:'200% 0px'});
    }
    document.addEventListener('click',e=>{
      if(viewerEntry&&e.target instanceof Element){
        const close=viewerClose(viewerEntry.root);
        if(close&&(close===e.target||close.contains(e.target))){
          removeViewer();viewerOrigin=null;schedule();return;
        }
      }
      rememberMediaClick(e);
    },true);
    document.addEventListener('scroll',onThreadScroll,{passive:true,capture:true});
    document.addEventListener('transitionend',e=>{
      if(!ownThreadNode(e.target)&&viewerMayBeOpen())scheduleViewer();
    },true);
    document.addEventListener('loadedmetadata',e=>{
      if(e.target?.tagName==='VIDEO'&&nearViewport(e.target,innerHeight)){dirtyThreadMedia(e.target);scheduleViewer();schedule();}
    },true);
    document.addEventListener('resize',e=>{if(e.target?.tagName==='VIDEO'){dirtyThreadMedia(e.target);scheduleViewer();schedule();}},true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&viewerEntry){removeViewer();viewerOrigin=null;}if(['ArrowLeft','ArrowRight','Escape'].includes(e.key))scheduleViewer();},true);
    new MutationObserver(handleThreadMutations).observe(document.body,{childList:true,subtree:true});
    document.addEventListener('load', event => {
      if ((event.target?.tagName === 'IMG' || event.target?.tagName === 'VIDEO')&&nearViewport(event.target,innerHeight)){dirtyThreadMedia(event.target);schedule();}
    }, true);
    window.addEventListener('popstate',()=>{fullThreadDiscovery=true;schedule();});
    window.addEventListener('resize',()=>{fullThreadDiscovery=true;scheduleViewer();schedule();},{passive:true});
    schedule();
  }

  console.info('[Meta Media Downloader] 7.0.8 Threads loaded');
  }

