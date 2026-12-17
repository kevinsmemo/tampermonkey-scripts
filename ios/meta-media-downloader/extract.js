// Meta Media Downloader for iOS 1.0.0 — passive, one visible media per run.
// No network, storage, cookie access, injected scripts or synthetic clicks.
(() => {
  'use strict';
  const fail = message => { throw new Error(message); };
  function postKey(raw) {
    try {
      const u = new URL(raw, location.href);
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
      const host = u.hostname;
      let m;
      if (['instagram.com','www.instagram.com'].includes(host)) {
        m = /^\/(?:[\w.]+\/)?(?:p|reel)\/([\w-]{3,32})\/?$/.exec(u.pathname);
        return m ? 'ig:' + m[1] : null;
      }
      if (['threads.com','www.threads.com','threads.net','www.threads.net'].includes(host)) {
        m = /^\/@([\w.]+)\/post\/([\w-]{3,32})(?:\/media)?\/?$/.exec(u.pathname);
        return m ? 'threads:' + m[1].toLowerCase() + ':' + m[2] : null;
      }
    } catch (_) {}
    return null;
  }
  function mediaURL(raw, video) {
    try {
      if (!raw) return null;
      const u = new URL(raw);
      if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return null;
      if (!['fbcdn.net','cdninstagram.com'].some(h => u.hostname === h || u.hostname.endsWith('.'+h))) return null;
      if (!(video ? /\.mp4$/i : /\.(?:jpe?g|png|webp|avif|gif)$/i).test(u.pathname)) return null;
      return u.href;
    } catch (_) { return null; }
  }
  function visible(node) {
    const r = node.getBoundingClientRect(), s = getComputedStyle(node);
    if (s.display === 'none' || s.visibility !== 'visible' || Number(s.opacity) === 0 || r.width < 120 || r.height < 100) return false;
    let left = Math.max(0,r.left), top = Math.max(0,r.top), right = Math.min(innerWidth,r.right), bottom = Math.min(innerHeight,r.bottom);
    for (let p=node.parentElement; p; p=p.parentElement) {
      const css=getComputedStyle(p), b=p.getBoundingClientRect();
      if (css.display==='none' || css.visibility==='hidden' || Number(css.opacity)===0) return false;
      if (/hidden|clip|scroll|auto/.test(css.overflowX)) { left=Math.max(left,b.left); right=Math.min(right,b.right); }
      if (/hidden|clip|scroll|auto/.test(css.overflowY)) { top=Math.max(top,b.top); bottom=Math.min(bottom,b.bottom); }
    }
    const area=Math.max(0,right-left)*Math.max(0,bottom-top);
    return area >= 12000 && area >= r.width*r.height*0.5;
  }
  const key = postKey(location.href);
  if (!key) fail('請在 Safari 開啟單一 Instagram 或 Threads 貼文。');
  const cards = Array.from(document.querySelectorAll('article,[role="article"]'));
  // Require a matching permalink owned by the card, not a nested quoted post.
  const exact = cards.filter(card => Array.from(card.querySelectorAll('a[href]')).some(a => a.closest('article,[role="article"]')===card && postKey(a.href)===key));
  if (exact.length!==1) fail('無法確認唯一貼文；請開啟原始貼文後再試。');
  const card=exact[0];
  const items=Array.from(card.querySelectorAll('video,img')).filter(n => n.closest('article,[role="article"]')===card && !n.closest('header,nav,aside,footer') && visible(n));
  const videos=items.filter(n=>n.tagName==='VIDEO');
  let candidates;
  if (videos.length) {
    if (videos.length!==1 || videos[0].readyState<2) fail('影片尚未載入或畫面有多部影片。');
    // Never substitute a poster for an unsupported/blob video.
    candidates=[mediaURL(videos[0].currentSrc,true)];
  } else {
    candidates=items.filter(n=>n.tagName==='IMG' && n.complete && n.naturalWidth>=120 && n.naturalHeight>=100 && !/avatar|profile picture|頭像|大頭貼/i.test(n.alt||'')).map(n=>mediaURL(n.currentSrc,false));
  }
  // Ambiguity or unrecognized source fails closed, without any request.
  if (candidates.some(u=>!u)) fail('目前媒體沒有可安全辨識的直連。');
  const unique=[...new Set(candidates)];
  if (unique.length!==1) fail('請只讓一張圖片或一部影片清楚顯示在畫面中。');
  completion(unique[0]);
})();
