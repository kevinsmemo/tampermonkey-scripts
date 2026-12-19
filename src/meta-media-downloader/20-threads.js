  // Threads adapter.
  function initThreads(){
  let thumbLayer=null,thumbFrame=null,thumbScrolling=false;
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
    '.'+VIEWER+'[hidden]{display:none!important}',
    '.'+THUMB_LAYER+'{position:fixed;inset:0;z-index:1000;pointer-events:none;contain:layout style paint;overflow:hidden}',
    '.'+BTN+'.'+THUMB+'{position:absolute!important;left:0;right:auto;top:0;width:40px;height:36px;padding:4px 6px;gap:0;border:0;border-radius:9px;background:rgba(0,0,0,.55);box-shadow:none;color:white;pointer-events:auto;backdrop-filter:none}',
    '.'+THUMB+'[hidden]{display:none!important}',
    'body.tm-threads-viewer-open .'+THUMB_LAYER+',.'+THUMB_LAYER+'.mmd-threads-scrolling{visibility:hidden}',
    '.'+THUMB+' button:hover{background:rgba(255,255,255,.25)}',
    '.'+THUMB+' svg,.'+THUMB+' svg *{pointer-events:none}',
    '@media(hover:hover){.mmd-hover-thumbs .'+THUMB_LAYER+' .'+THUMB+'{opacity:1}.mmd-hover-thumbs .'+THUMB_LAYER+' .'+THUMB+':not(.mmd-grid-hover):not(:focus-within){opacity:0;pointer-events:none}}'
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
      (Array.isArray(nested.carousel_media) || Array.isArray(nested.edge_sidecar_to_children?.edges) ||
       Array.isArray(nested.video_versions) || !!nested.video_dash_manifest || !!nested.image_versions2);
    const root = hasNestedMedia ? nested : record;
    const sidecar = root.edge_sidecar_to_children?.edges;
    const carouselList = Array.isArray(root.carousel_media) && root.carousel_media.length > 0
      ? root.carousel_media
      : Array.isArray(sidecar) && sidecar.length > 0 ? sidecar.map(x => x?.node || x) : null;
    const carousel = !!carouselList;
    const attachments = carouselList || [root];
    const files = [], seen = new Set();
    let unavailableVideos = 0;
    for (const [position,raw] of attachments.slice(0, 30).entries()) {
      const item = raw?.node || raw?.media || raw;
      if (!item || typeof item !== 'object') continue;
      const versions = Array.isArray(item.video_versions) ? item.video_versions : [];
      const prog = Array.isArray(item.progressive_urls) ? item.progressive_urls : [];
      const directVideoFields = [
        item.playable_url_quality_hd, item.browser_native_hd_url, item.hd_src,
        item.video_url, item.playable_url, item.browser_native_sd_url, item.sd_src
      ];
      const isVideo = versions.length > 0 || prog.length > 0 ||
        Number(item.media_type) === 2 ||
        String(item.media_type || '').toUpperCase() === 'VIDEO' ||
        /Video/i.test(item.__typename || '') ||
        item.is_video === true ||
        !!(item.video_dash_manifest || item.dash_manifest) ||
        directVideoFields.some(Boolean);
      let url = null, dash = null;
      if (isVideo) {
        const candidates = [
          ...versions.map((v, i) => ({
            url: mediaURL(v?.url || v?.src),
            pixels: (Number(v?.width) || 0) * (Number(v?.height) || 0), i
          })),
          ...prog.map((v, i) => ({
            url: mediaURL(v?.progressive_url || v?.url),
            pixels: /hd/i.test(v?.metadata?.quality || v?.quality || '') ? 2000000 : 500000,
            i: versions.length + i
          }))
        ].filter(v => v.url).sort((a, b) => b.pixels - a.pixels || a.i - b.i);
        url = candidates[0]?.url || directVideoFields.map(mediaURL).find(Boolean) || null;
        dash = parseDashManifest(item.video_dash_manifest || item.dash_manifest);
        if (!url && dash?.video) url = dash.video;
        if (!url) unavailableVideos++;
      } else {
        const candidates = Array.isArray(item.image_versions2?.candidates)
          ? item.image_versions2.candidates
          : Array.isArray(item.display_resources) ? item.display_resources : [];
        const images = candidates.map((v, i) => ({
          url: mediaURL(v?.url || v?.src),
          pixels: (Number(v?.width || v?.config_width) || 0) * (Number(v?.height || v?.config_height) || 0), i
        })).filter(v => v.url).sort((a, b) => b.pixels - a.pixels || a.i - b.i);
        url = images[0]?.url || [
          item.image_versions2?.url, item.display_url, item.thumbnail_src, item.image?.uri
        ].map(mediaURL).find(Boolean) || null;
      }
      if (!url) continue;
      const parsed = new URL(url);
      const key = parsed.origin + parsed.pathname;
      if (seen.has(key)) continue;
      seen.add(key);
      const rawVariants = isVideo
        ? [...versions.map(v => v?.url || v?.src), ...prog.map(v => v?.progressive_url || v?.url), ...directVideoFields]
        : [...(Array.isArray(item.image_versions2?.candidates) ? item.image_versions2.candidates : []),
           ...(Array.isArray(item.display_resources) ? item.display_resources : [])].map(v => v?.url || v?.src);
      const aliases = [...new Set([url, ...rawVariants.map(mediaURL).filter(Boolean)]
        .map(threadsMediaPath).filter(Boolean))];
      const additional = item.image_versions2?.additional_candidates;
      const extraPosters = additional && typeof additional === 'object'
        ? Object.values(additional).map(v => v?.url || v?.src) : [];
      const posterSources = isVideo ? [
        ...(Array.isArray(item.image_versions2?.candidates) ? item.image_versions2.candidates.map(v => v?.url || v?.src) : []),
        ...extraPosters,
        ...(Array.isArray(item.display_resources) ? item.display_resources.map(v => v?.url || v?.src) : []),
        item.image_versions2?.url, item.display_url, item.thumbnail_src, item.thumbnail_url,
        item.preferred_thumbnail?.image?.uri
      ] : [];
      const posters = [...new Set(posterSources.map(mediaURL).filter(Boolean)
        .map(threadsMediaPath).filter(Boolean))];
      const entry = { type: isVideo ? 'video' : 'image', url, aliases, posters, position: position + 1 };
      if (dash && url === dash.video) entry.dash = dash;
      files.push(entry);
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

  function betterStructured(best, candidate) {
    const score = (candidate.carousel ? 1000 : 0) + candidate.files.length * 20 + candidate.total;
    const current = (best.carousel ? 1000 : 0) + best.files.length * 20 + best.total;
    const videoCount = p => p.files.filter(file=>file.type==='video').length;
    if ((candidate.files.length && (videoCount(candidate)>videoCount(best) ||
          (videoCount(candidate)===videoCount(best) && score>current))) ||
        (!best.files.length && candidate.linked && !best.linked)) return candidate;
    return best;
  }

  const THREAD_MEDIA_RE = /(video_versions|carousel_media|edge_sidecar_to_children|image_versions2|linked_inline_media|video_dash_manifest|dash_manifest|progressive_urls|playable_url|browser_native_hd_url)/;

  function threadRecordMatches(node, postCode, mediaId) {
    if (!node || typeof node !== 'object') return false;
    const code = node.code || node.shortcode || node.post_code || node.postCode;
    if (code && postCode) return code === postCode;
    const pk = node.pk || node.id;
    return !!mediaId && typeof pk !== 'number' && String(pk || '').split('_')[0] === mediaId;
  }

  function hasThreadMediaFields(node) {
    return !!(node.video_versions?.length || node.carousel_media?.length ||
      node.edge_sidecar_to_children?.edges?.length ||
      node.image_versions2?.candidates?.length || node.display_resources?.length ||
      node.video_dash_manifest || node.dash_manifest || node.progressive_urls?.length ||
      node.playable_url || node.playable_url_quality_hd || node.browser_native_hd_url ||
      node.video_url || node.display_url ||
      node.text_post_app_info?.linked_inline_media || node.linked_inline_media ||
      (node.media && typeof node.media === 'object' && hasThreadMediaFields(node.media)));
  }

  function createThreadPassiveCache() {
    const posts = new Map(), postsById = new Map(), MAX_POSTS = 128, MAX_LEN = 12000000;
    const empty = () => ({ files: [], total: 0, unavailableVideos: 0, carousel: false });
    function lruSet(map, key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      while (map.size > MAX_POSTS) map.delete(map.keys().next().value);
    }
    function store(map, key, candidate) {
      if (!key) return;
      const prev = map.get(key) || empty();
      const next = betterStructured(prev, candidate);
      if (next !== prev || !map.has(key)) lruSet(map, key, next);
    }
    function ingestObject(root) {
      if (!root || typeof root !== 'object') return;
      let seen = 0;
      (function walk(node, depth) {
        if (!node || typeof node !== 'object' || depth > 80 || ++seen > 120000) return;
        if (Array.isArray(node)) { for (const child of node) walk(child, depth + 1); return; }
        const code = node.code || node.shortcode || node.post_code || node.postCode;
        const validCode = typeof code === 'string' && /^[A-Za-z0-9_-]{3,24}$/.test(code) ? code : null;
        const rawPk = node.pk || node.id;
        const pk = typeof rawPk !== 'number' ? String(rawPk || '').split('_')[0] : '';
        const validId = /^\d{15,}$/.test(pk) ? pk : (validCode ? metaMediaIdFromCode(validCode) : null);
        if ((validCode || validId) && hasThreadMediaFields(node)) {
          const candidate = parsePostRecord(node);
          if (candidate.files.length || candidate.linked) {
            store(posts, validCode, candidate);
            store(postsById, validId, candidate);
          }
        }
        for (const [key, value] of Object.entries(node)) {
          if (key !== 'video_versions' && key !== 'image_versions2') walk(value, depth + 1);
        }
      })(root, 0);
    }
    function ingestText(text) {
      if (typeof text !== 'string' || !text || text.length > MAX_LEN || !THREAD_MEDIA_RE.test(text)) return false;
      const parseChunk = s => {
        const trimmed = s.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;/, '').trim();
        if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
        return parseMetaJSON(trimmed);
      };
      try { const obj = parseChunk(text); if (obj) { ingestObject(obj); return true; } } catch (_) {}
      if (text.includes('\n')) {
        let ok = false;
        for (const line of text.split('\n')) {
          if (!THREAD_MEDIA_RE.test(line)) continue;
          try { const obj = parseChunk(line); if (obj) { ingestObject(obj); ok = true; } } catch (_) {}
        }
        return ok;
      }
      return false;
    }
    function get(postCode) {
      if (!postCode) return null;
      const byCode = posts.get(postCode);
      const mediaId = metaMediaIdFromCode(postCode);
      const byId = mediaId ? postsById.get(mediaId) : null;
      if (byCode && byId) return betterStructured(byCode, byId);
      return byCode || byId || null;
    }
    return { ingestText, get };
  }
  const threadPassiveCache = createThreadPassiveCache();
  if (typeof igEarlyCapture !== 'undefined' && typeof igEarlyCapture.connect === 'function') {
    igEarlyCapture.connect(threadPassiveCache.ingestText);
  }

  function collectStructuredPost(doc, postCode) {
    const mediaId = metaMediaIdFromCode(postCode);
    let best = threadPassiveCache.get(postCode) || { files: [], total: 0, unavailableVideos: 0, carousel: false };
    const scripts = doc.querySelectorAll(
      'script[type="application/json"],script[type="application/ld+json"]'
    );
    for (const script of scripts) {
      const content = script.textContent || '';
      if (!content || content.length > 20000000) continue;
      if (!content.includes(postCode) && !(mediaId && content.includes(mediaId))) continue;
      if (!THREAD_MEDIA_RE.test(content)) continue;
      let root;
      try { root = parseMetaJSON(content); } catch (_) { continue; }
      let seen = 0;
      function walk(node, depth) {
        if (!node || typeof node !== 'object' || depth > 80 || ++seen > 250000) return;
        if (Array.isArray(node)) {
          for (const child of node) walk(child, depth + 1);
          return;
        }
        if (threadRecordMatches(node, postCode, mediaId)) {
          best = betterStructured(best, parsePostRecord(node));
        }
        for (const [key, value] of Object.entries(node)) {
          if (key !== 'video_versions' && key !== 'image_versions2') walk(value, depth + 1);
        }
      }
      walk(root, 0);
    }
    if (!best.files.length && !best.carousel) {
      const routeId = viewerRoute(location.href) || identityFrom(location.href);
      if (routeId?.code === postCode && typeof doc.querySelector === 'function') {
        const metaVideo = videoFromCanonicalMeta(doc);
        if (metaVideo) best = { files: [{ type: 'video', url: metaVideo, aliases: [threadsMediaPath(metaVideo)], posters: [], position: 1 }], total: 1, unavailableVideos: 0, carousel: false };
      }
    }
    return best;
  }

  // Passive safety mode: use only media already exposed by the current page.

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

    const structured = collectStructuredPost(document, identity.code);
    const carouselControls = !!card.querySelector(
      '[aria-roledescription="carousel"],button[aria-label*="Next"],' +
      'button[aria-label*="next"],button[aria-label*="下一"],'+
      '[data-testid*="carousel"]'
    );
    // No permalink requests: preserve only verified locally available records.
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







  function inferThreadVideoPoster(videoNode, boundary) {
    const direct = threadsMediaPath(videoNode?.poster);
    if (direct) return direct;
    if (!videoNode?.parentElement) return null;
    const vRect = typeof videoNode.getBoundingClientRect === 'function' ? videoNode.getBoundingClientRect() : null;
    for (let p = videoNode.parentElement, d = 0; p && p !== boundary && p !== document.body && d < 6; p = p.parentElement, d++) {
      if (p.querySelectorAll('video').length > 1 || p.querySelectorAll('a[href*="/media"]').length > 1) break;
      const imgs = [...p.querySelectorAll('img')].filter(img => !/profile picture|avatar|頭像|大頭貼/i.test(img.alt || ''));
      const paths = [];
      for (const img of imgs) {
        const path = threadsMediaPath(directURL(img));
        if (!path) continue;
        if (vRect && vRect.width > 0 && vRect.height > 0 && typeof img.getBoundingClientRect === 'function') {
          const iRect = img.getBoundingClientRect();
          if (iRect.width > 0 && iRect.height > 0) {
            const inter = threadsIntersection(vRect, iRect);
            if (inter.width * inter.height >= Math.min(vRect.width * vRect.height, iRect.width * iRect.height) * 0.6) return path;
          }
        }
        if (!paths.includes(path)) paths.push(path);
      }
      if (paths.length === 1) return paths[0];
      if (paths.length > 1) break;
    }
    return null;
  }

  function inferSlideOrdinal(node, boundary) {
    for (let p = node?.parentElement, d = 0; p && p !== boundary && p !== document.body && d < 8; p = p.parentElement, d++) {
      if (p.tagName === 'LI' && p.parentElement && /^(UL|OL)$/.test(p.parentElement.tagName)) {
        const items = [...p.parentElement.children].filter(el => el.tagName === 'LI');
        if (items.length >= 2) {
          const idx = items.indexOf(p);
          if (idx >= 0) return { slideIndex: idx, mountedCount: items.length };
        }
        break;
      }
    }
    return null;
  }

  function chooseThreadMedia(entries) {
    const videos=entries.filter(x=>x.type==='video');
    for(const v of videos){
      if(v.poster)continue;
      const cover=entries.find(x=>x.type==='image'&&x.path&&(()=>{
        const r=threadsIntersection(x.rect,v.rect);
        return r.width*r.height>=Math.min(x.area,v.area)*.75;
      })());
      if(cover)v.poster=cover.path;
    }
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
      const poster=type==='video'?inferThreadVideoPoster(node,card):threadsMediaPath(node.poster);
      const ord=inferSlideOrdinal(node,card);
      entries.push({node,type,url,path:threadsMediaPath(url),poster,rect,area,ratio,...(ord||{})});
    }
    return chooseThreadMedia(entries);
  }

  function posterMatchesFile(posterPath, file) {
    if (!posterPath || !file) return false;
    const list = file.posters || [];
    if (list.includes(posterPath)) return true;
    const stem = mediaFileStem(posterPath);
    return !!stem && list.some(p => mediaFileStem(p) === stem);
  }

  function pathMatchesFile(mediaPath, file) {
    if (!mediaPath || !file) return false;
    if (threadsMediaPath(file.url) === mediaPath || (file.aliases || []).includes(mediaPath)) return true;
    const stem = mediaFileStem(mediaPath);
    if (!stem) return false;
    return mediaFileStem(threadsMediaPath(file.url)) === stem ||
      (file.aliases || []).some(p => mediaFileStem(p) === stem);
  }

  function selectThreadCurrent(snapshot,files,proof=null) {
    if(!snapshot)return null;
    const candidates=files.map((file,index)=>({file,index})).filter(({file})=>file.type===snapshot.type);
    const exactMatches=candidates.filter(({file})=>
      (snapshot.path&&(threadsMediaPath(file.url)===snapshot.path||(file.aliases||[]).includes(snapshot.path)))||
      (snapshot.poster&&(file.posters||[]).includes(snapshot.poster)));
    if(exactMatches.length===1)return {...exactMatches[0].file,ordinal:exactMatches[0].file.position||null};
    if(exactMatches.length>1)return null;
    const stemMatches=candidates.filter(({file})=>
      pathMatchesFile(snapshot.path,file)||posterMatchesFile(snapshot.poster,file));
    if(stemMatches.length===1)return {...stemMatches[0].file,ordinal:stemMatches[0].file.position||null};
    if(stemMatches.length>1)return null;
    const completePost=!!(proof&&typeof proof.total==='number'&&proof.total>0&&
      proof.total===files.length&&!proof.partial&&!proof.unavailableVideos);
    // An exact complete post with a single video attachment is unambiguous
    // (including a complete carousel of 1 video + N photos), even when the
    // player has only a blob URL and no DOM poster. Never infer from an
    // incomplete multi-attachment record where missing items could be videos.
    if(snapshot.type==='video'&&completePost&&candidates.length===1&&!snapshot.url)
      return {...candidates[0].file,ordinal:candidates[0].file.position||1};
    if(snapshot.type==='video'&&completePost&&!snapshot.url&&
       Number.isInteger(snapshot.slideIndex)&&snapshot.mountedCount===proof.total&&
       files[snapshot.slideIndex]?.type==='video')
      return {...files[snapshot.slideIndex],ordinal:files[snapshot.slideIndex].position||(snapshot.slideIndex+1)};
    // A verified direct media URL is sufficient; never guess a different
    // slide from a list of videos, even if only one of them has a usable URL.
    if(snapshot.url)return {type:snapshot.type,url:snapshot.url,ordinal:null};
    return null;
  }

  // Shared local metadata writer. No re-encoding, no external libraries.
  // Existing XMP is left untouched rather than destructively replaced.














  async function downloadPost(event,card,identity,group,button,mode,viewer=null,thumb=null) {
    if(!trustedDownload(event))return;
    event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
    const buttons=[...group.querySelectorAll('button')];
    if(buttons.some(b=>b.disabled)||captureMode||(!viewer&&viewerEntry))return;
    const valid=()=>!captureMode&&group.isConnected&&(viewer?viewerValid(viewer):
      validCard(card,identity)&&(!thumb||thumb.isConnected&&belongsToPost(thumb,identity,card)));
    if(!valid())return;
    // Freeze the visible attachment at click time, not after fetching data.
    const snapshot=mode==='current'?(viewer?viewerSnapshot(viewer.root):
      thumb?threadThumbSnapshot(thumb,card,identity):captureThreadMedia(card,identity)):null;
    if(mode==='current'&&!snapshot){
      button.title='無法辨識當前媒體：請將輪播停在一張圖片或影片後重試';
      downloadIcon(button,'error');
      setTimeout(()=>downloadIcon(button,mode),2200);
      return;
    }
    const job=runtime.start(downloadJobKey('Threads',identity.code,mode,snapshot));
    if(!job)return;
    buttons.forEach(b=>b.disabled=true);
    let outcome='cancelled',message='下載已取消';
    try{
      downloadIcon(button,'busy');button.title='解析中…';
      const data=viewer?await viewerData(viewer,snapshot):await mediaInPost(card,identity);
      if(!valid()||data.ambiguous)return;
      let selected=mode==='current'?selectThreadCurrent(snapshot,data.result,data):null;
      if(thumb&&mode==='current'&&snapshot.type==='image'){
        const exactVideo=data.result.filter(file=>file.type==='video'&&snapshot.path&&
          (file.posters||[]).includes(snapshot.path));
        const videoMatches=exactVideo.length?exactVideo:data.result.filter(file=>file.type==='video'&&
          posterMatchesFile(snapshot.path,file));
        if(videoMatches.length===1)selected=videoMatches[0];
        else if(videoMatches.length>1||snapshot.videoCover||data.embedded){
          const vids=data.result.filter(file=>file.type==='video');
          const complete=typeof data.total==='number'&&data.total>0&&data.total===data.result.length&&!data.partial&&!data.unavailableVideos;
          selected=(data.embedded||snapshot.videoCover)&&complete&&vids.length===1?vids[0]:null;
        }
      }
      const files=mode==='current'?(selected?[selected]:[]):data.result;
      if(!files.length){
        const vids=data.result.filter(f=>f.type==='video').length;
        runtime.log('threads-resolve',[
          viewer?'viewer':thumb?'thumb':'card',mode,
          snapshot?snapshot.type:'none',
          'r'+data.result.length,'t'+(data.total??'x'),'v'+vids,
          'p'+(snapshot?.poster?1:0),'u'+(data.unavailableVideos||0)
        ].join(':'));
        outcome='resolve-failed';message='無法辨識可下載的媒體';
        downloadIcon(button,'error');
        button.title=data.embedded?'轉貼影片沒有可辨識的直連':
          mode==='current'?'無法安全辨識目前媒體，請播放影片或切換輪播後重試':
          '安全模式：找不到已載入的媒體，請手動開啟原始貼文或播放影片';
        return;
      }
      const published=data.postMeta?.published||(validCard(card,identity)?metadataTime(card):null);
      const common={platform:'Threads',account:identity.user,code:identity.code,
        source:'https://www.threads.com/@'+encodeURIComponent(identity.user)+'/post/'+encodeURIComponent(identity.code),
        published,caption:data.postMeta?.caption||null,total:data.total,kind:'post',downloadedAt:new Date().toISOString()};
      if(!withinDownloadLimit(files)){outcome='limit';message='單次下載超過 20 個檔案，請逐一下載';button.title=message;downloadIcon(button,'error');return;}
      let originalOnly=0;
      for(let i=0;i<files.length;i++){
        if(!valid())return;
        const file=files[i];
        button.title='下載 '+(i+1)+'/'+files.length;
        runtime.progress(job,i+1,files.length);
        {
          const status=await saveMedia(file,{...common,ordinal:file.position||file.ordinal||
            (data.total===1?1:null)},valid);
          if(status==='cancelled')return;
          if(status==='original')originalOnly++;
        }
      }
      const partial=mode==='all'&&(data.unavailableVideos||data.partial);
      outcome=partial?'partial':'done';
      message=partial?'部分完成：部分媒體無法取得':'已下載 '+files.length+' 個媒體'+(originalOnly?'（'+originalOnly+' 個原檔）':'');
      downloadIcon(button,partial?'error':'done');
      button.title=partial?'部分完成：未能確認全部媒體':'已下載 '+files.length+' 個媒體'+(originalOnly?'（'+originalOnly+' 個保留原檔，未寫入新中繼資料）':'');
    }catch(error){
      outcome=error?.mmdDenied?'media-restricted':'unexpected-error';message=error?.mmdDenied?'媒體存取受限，已停止本頁下載':'下載失敗，已停止本次工作（Metadata 可在選單關閉）';downloadIcon(button,'error');button.title=message;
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
    clearThumbLayer();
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

  function threadThumbSnapshot(node,card=null,identity=null){
    const type=node.tagName==='VIDEO'?'video':'image',url=directURL(node);
    const tile=node.closest('a[href*="/media"]')||node.parentElement;
    const videoCover=type==='image'&&!!tile?.querySelector('svg[aria-label*="Play" i], [aria-label*="Play video" i], [aria-label*="播放影片"], [aria-label*="播放視頻"]');
    const poster=type==='video'?inferThreadVideoPoster(node,card):threadsMediaPath(node.poster);
    let ord=inferSlideOrdinal(node,card);
    if(!ord&&card&&identity){
      const all=threadThumbNodes(card,identity);
      const idx=all.indexOf(node);
      if(idx>=0&&all.length>=2)ord={slideIndex:idx,mountedCount:all.length};
    }
    return {node,type,url,path:threadsMediaPath(url),poster,videoCover,...(ord||{})};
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
  // Same isolated portal architecture as the Instagram profile grid.
  // Buttons are siblings of the site application, not nested in native
  // media links or React carousel hit surfaces. Only their own click
  // handlers can request downloads.
  function ensureThumbLayer(){
    if(thumbLayer?.isConnected)return thumbLayer;
    thumbLayer=document.createElement('div');
    thumbLayer.className=THUMB_LAYER;
    document.body.appendChild(thumbLayer);
    if(thumbScrolling)thumbLayer.classList.add('mmd-threads-scrolling');
    return thumbLayer;
  }
  function removeThumb(entry){
    entry.group.remove();thumbnailEntries.delete(entry.node);
    threadEntriesByCard.get(entry.card)?.delete(entry);
  }
  function clearThumbLayer(){
    for(const entry of thumbnailEntries.values())removeThumb(entry);
    thumbLayer?.remove();thumbLayer=null;
  }
  function thumbEntryValid(entry,card,identity){
    return !!(entry?.group.isConnected&&entry.node.isConnected&&entry.card.isConnected&&
      entry.card.contains(entry.node)&&entry.group.parentElement===thumbLayer&&
      entry.card===card&&samePost(entry.identity,identity));
  }
  function thumbVisiblePosition(entry,viewport){
    const {node,card}=entry;
    const css=getComputedStyle(node);
    if(css.display==='none'||css.visibility==='hidden'||Number(css.opacity)===0)return null;
    const full=node.getBoundingClientRect(),video=node.tagName==='VIDEO';
    const rect=paintedMediaRect(full,video?node.videoWidth:node.naturalWidth,
      video?node.videoHeight:node.naturalHeight,css.objectFit,css.objectPosition);
    let clip=threadsIntersection(threadsIntersection(rect,card.getBoundingClientRect()),viewport);
    for(let n=node.parentElement;n&&n!==document.body;n=n.parentElement){
      const st=getComputedStyle(n),r=n.getBoundingClientRect();
      const x=/hidden|clip|auto|scroll/.test(st.overflowX),y=/hidden|clip|auto|scroll/.test(st.overflowY);
      if(x||y)clip=threadsIntersection(clip,{left:x?r.left:clip.left,right:x?r.right:clip.right,top:y?r.top:clip.top,bottom:y?r.bottom:clip.bottom});
    }
    const w=settings.largeIcons?48:40,h=settings.largeIcons?44:36;
    const pos=gridCorner(rect,clip,w,h);
    if(!pos)return null;
    // As on IG, hit testing is a layout visibility check, never a way to
    // intercept another control's click. Do not cover sticky headers,
    // another post, a native menu, or an actual action button.
    const stack=document.elementsFromPoint(pos.left+w/2,pos.top+h/2);
    const top=stack.find(el=>!el.closest('.'+THUMB_LAYER));
    if(!top||!card.contains(top)||top.closest('header,nav,aside,[role="menu"],[role="dialog"],[aria-modal="true"]'))return null;
    const control=top.closest('button,[role="button"],a[href]');
    if(control&&!control.contains(node)&&!node.contains(control))return null;
    // The image/video may have a native transparent click layer above it.
    // Require its own media to be in the hit stack or contain the hit.
    if(!stack.includes(node)&&!node.contains(top)&&!top.contains(node))return null;
    return pos;
  }
  function thumbGeometry(entry){
    if(!thumbEntryValid(entry,entry.card,entry.identity))return {remove:true};
    if(thumbScrolling||captureMode||viewerEntry||
       !readyGridNode(entry.node)||!nearViewport(entry.node))return null;
    if(document.querySelector('[role="dialog"],[aria-modal="true"]'))return null;
    if(!validCard(entry.card,entry.identity)||!belongsToPost(entry.node,entry.identity,entry.card))return {remove:true};
    return thumbVisiblePosition(entry,{left:0,top:0,right:innerWidth,bottom:innerHeight});
  }
  function layoutThumbs(){
    thumbFrame=null;
    const plans=[...thumbnailEntries.values()].map(entry=>({entry,pos:thumbGeometry(entry)}));
    for(const {entry,pos} of plans){
      if(pos?.remove){removeThumb(entry);continue;}
      const group=entry.group;
      if(group.hidden!==!pos)group.hidden=!pos;
      if(!pos)continue;
      const transform='translate3d('+pos.left+'px,'+pos.top+'px,0)';
      if(group.style.transform!==transform)group.style.transform=transform;
    }
    if(!thumbnailEntries.size){thumbLayer?.remove();thumbLayer=null;}
  }
  function scheduleThumbLayout(){
    if(!thumbnailEntries.size||thumbFrame!==null)return;
    thumbFrame=requestAnimationFrame(layoutThumbs);
  }
  function bindThumbAction(group,button,activate){
    group.addEventListener('pointerdown',e=>e.stopPropagation());
    button.addEventListener('click',e=>{
      e.preventDefault();e.stopImmediatePropagation();e.stopPropagation();
      if(trustedDownload(e)&&!button.disabled&&!group.hidden&&group.isConnected)activate(e);
    });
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
    const nodes=threadThumbNodes(card,identity).filter(readyGridNode);
    let cardEntries=threadEntriesByCard.get(card);
    if(!cardEntries){cardEntries=new Set();threadEntriesByCard.set(card,cardEntries);}
    for(const entry of cardEntries){
      if(!nodes.includes(entry.node)||!thumbEntryValid(entry,card,identity))removeThumb(entry);
    }
    for(const node of nodes){
      const existing=thumbnailEntries.get(node);
      if(thumbEntryValid(existing,card,identity))continue;
      if(existing)removeThumb(existing);
      const group=document.createElement('div');group.className=BTN+' '+THUMB;group.hidden=true;
      const button=document.createElement('button');button.type='button';button.dataset.action='current';
      button.title='下載此圖片／影片';button.setAttribute('aria-label',button.title);downloadIcon(button,'current');
      bindThumbAction(group,button,e=>downloadPost(e,card,identity,group,button,'current',null,node));
      group.appendChild(button);
      ensureThumbLayer().appendChild(group);
      const entry={node,card,identity,group};
      thumbnailEntries.set(node,entry);cardEntries.add(entry);
    }
    scheduleThumbLayout();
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
      const poster=type==='video'?inferThreadVideoPoster(node,root):threadsMediaPath(node.poster);
      const ord=inferSlideOrdinal(node,root);
      entries.push({node,type,url,path:threadsMediaPath(url),poster,rect,area,ratio,...(ord||{})});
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
  function allowViewerEditor(root,route,snapshot,viewportHeight){
    // Threads' split-panel media viewer mounts a Reply input inside the same
    // dialog. Allow it on /media routes or when the media itself dominates the
    // viewport; still reject compose dialogs with small attachment previews.
    if(!root?.querySelector?.('[contenteditable="true"],textarea,input[type="text"]'))return true;
    return !!route||!!(snapshot&&snapshot.rect.height>=viewportHeight*.45&&snapshot.rect.width>=200);
  }
  function findViewer(){
    if(captureMode||isCopyPreviewVisible())return null;
    const route=viewerRoute(location.href),options=[];
    const add=(root,explicit)=>{
      if(options.some(x=>x.root===root)||root.closest('[role="menu"]'))return;
      const r=viewerRect(root),close=viewerClose(root);
      if(!r||r.width<Math.min(300,innerWidth*.65)||r.height<Math.min(240,innerHeight*.5)||(!close&&!route))return;
      const snapshot=viewerSnapshot(root);
      if(!snapshot||!allowViewerEditor(root,route,snapshot,innerHeight))return;
      options.push({root,close,snapshot,explicit});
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
    const exact=collectStructuredPost(document,id.code);
    // Do not re-request the permalink for an incomplete viewer record.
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
    const clip=threadsIntersection(threadsIntersection(media,candidate.snapshot.rect),viewport);
    if(!mediaTopVisible(media,clip,viewport)){entry.group.hidden=true;return;}
    entry.group.hidden=false;
    const close=candidate.close?.getBoundingClientRect(),{w,h}=viewerToolbarSizes(entry.group);
    const pos=mediaInsetPosition(media,clip,w,h,close);
    if(!pos){entry.group.hidden=true;return;}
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
    viewerTimer=setTimeout(()=>{viewerTimer=null;syncViewer();scheduleThumbLayout();},90);
  }
  function onThreadScroll(){
    scheduleViewer();
    // Match IG: hide portal during scrolling rather than let the button
    // lag behind its own original media corner.
    if(!thumbScrolling){thumbScrolling=true;thumbLayer?.classList.add('mmd-threads-scrolling');}
    if(scrollDiscovery!==null)clearTimeout(scrollDiscovery);
    scrollDiscovery=setTimeout(()=>{
      scrollDiscovery=null;thumbScrolling=false;
      // Keep layer hidden until the next layout has committed its positions.
      layoutThumbs();thumbLayer?.classList.remove('mmd-threads-scrolling');
      if(!threadObserver){fullThreadDiscovery=true;schedule();}
    },180);
  }
  function ownThreadNode(node){
    return node?.nodeType===1&&!!node.closest('.'+BTN+',.mmd-runtime-notice,.'+THUMB_LAYER);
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
      if(!thumbEntryValid(entry,entry.card,entry.identity))removeThumb(entry);
    }
    const visited=new Set(),pending=[...pendingThreadAnchors];pendingThreadAnchors.clear();
    for(const anchor of pending)if(anchor.isConnected)attach(anchor,visited);
    if(viewerMayBeOpen())syncViewer();
    scheduleThumbLayout();
  }

  function schedule() {
    if (scanTimer !== null) return;
    scanTimer = window.setTimeout(scan, CONFIG.scanDelayMs);
  }

  if(document.body){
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
      if(!ownThreadNode(e.target)){scheduleViewer();scheduleThumbLayout();}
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
    window.addEventListener('resize',()=>{fullThreadDiscovery=true;scheduleThumbLayout();scheduleViewer();schedule();},{passive:true});
    document.addEventListener('pointerover',e=>{
      if(!settings.hoverOnly||!thumbnailEntries.size)return;
      for(const entry of thumbnailEntries.values()){
        const hovered=entry.group.contains(e.target)||entry.node.contains(e.target)||
          (entry.card.contains(e.target)&&(()=>{
            const r=entry.node.getBoundingClientRect();
            return e.clientX>=r.left&&e.clientX<r.right&&e.clientY>=r.top&&e.clientY<r.bottom;
          })());
        entry.group.classList.toggle('mmd-grid-hover',hovered);
      }
    },{passive:true});
    schedule();
  }

  console.info('[Meta Media Downloader] 8.6.1 Threads loaded');
  }

