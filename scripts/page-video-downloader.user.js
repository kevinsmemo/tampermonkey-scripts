// ==UserScript==
// @name         Page Video Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      1.0.1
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
  const KEY = 'pvd-enabled-origins-v1';
  const origin = location.origin;
  function enabledOrigins() {
    const values = GM_getValue(KEY, []);
    return Array.isArray(values) ? values.filter(x => typeof x === 'string') : [];
  }
  function mediaURL(raw, base, mime = '') {
    if (!raw) return null;
    try {
      const url = new URL(raw, base);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
      const match = url.pathname.match(/\.(mp4|webm|mov|m4v|ogv)$/i);
      const formats = {'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/ogg':'ogv','video/x-m4v':'m4v'};
      const ext = match ? match[1].toLowerCase() : formats[mime.split(';')[0].trim().toLowerCase()];
      if (!ext || /\.(m3u8|mpd)$/i.test(url.pathname)) return null;
      return {url:url.href, ext};
    } catch (_) { return null; }
  }
  function sourceFor(video, base) {
    if (video.mediaKeys || video.srcObject) return null;
    const sources = [...video.querySelectorAll('source[src]')];
    if (video.currentSrc) {
      const declared = sources.find(s => s.src === video.currentSrc);
      return mediaURL(video.currentSrc, base, declared?.type || video.getAttribute('type') || '');
    }
    return mediaURL(video.getAttribute('src'),base,video.getAttribute('type') || '') ||
      sources.map(s=>mediaURL(s.src,base,s.type||'')).find(Boolean) || null;
  }
  function chooseVideo(videos, width, height) {
    const candidates = videos.map(video => {
      const r = video.getBoundingClientRect();
      const area = Math.max(0,Math.min(r.right,width)-Math.max(r.left,0)) *
        Math.max(0,Math.min(r.bottom,height)-Math.max(r.top,0));
      return {video,area,playing:!video.paused&&!video.ended};
    }).filter(x=>x.area>10000).sort((a,b)=>Number(b.playing)-Number(a.playing)||b.area-a.area);
    if (!candidates.length) return null;
    const [a,b] = candidates;
    if (b && a.playing===b.playing && b.area>=a.area*.85) return null;
    return a.video;
  }
  let host=null,button=null,busy=false;
  function message(value) { if(button){button.textContent=value;button.title=value;} }
  function mount() {
    if (host || !document.body) return;
    host=document.createElement('div');
    Object.assign(host.style,{position:'fixed',right:'16px',bottom:'16px',zIndex:'2147483000'});
    const shadow=host.attachShadow({mode:'closed'});
    const style=document.createElement('style');
    style.textContent='button{font:14px system-ui,sans-serif;border:1px solid #777;border-radius:8px;background:#222;color:#fff;padding:10px 14px;cursor:pointer;max-width:260px}button:disabled{opacity:.7;cursor:wait}';
    button=document.createElement('button');button.type='button';button.textContent='下載影片';
    button.addEventListener('click',download);
    shadow.append(style,button);document.body.appendChild(host);
  }
  function download() {
    if (!enabledOrigins().includes(origin) || busy) return;
    const video=chooseVideo([...document.querySelectorAll('video')],innerWidth,innerHeight);
    if(!video){message('找不到唯一可見影片');return;}
    const media=sourceFor(video,location.href);
    if(!media){message('非直接影片來源或受保護');return;}
    const title=(document.title||'video').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,100)||'video';
    const name=title+'.'+media.ext;
    busy=true;button.disabled=true;message('正在下載…');
    const finish=label=>{busy=false;if(button){button.disabled=false;message(label);}};
    try {
      GM_download({url:media.url,name,saveAs:true,onload:()=>finish('下載完成'),
        onerror:()=>finish('下載失敗：來源或瀏覽器限制'),ontimeout:()=>finish('下載逾時')});
    } catch (_) { finish('下載失敗'); }
  }
  GM_registerMenuCommand('啟用／停用目前網站',()=>{
    const set=new Set(enabledOrigins());
    if(set.has(origin)){set.delete(origin);GM_setValue(KEY,[...set]);host?.remove();host=null;button=null;}
    else{set.add(origin);GM_setValue(KEY,[...set]);mount();}
  });
  if(enabledOrigins().includes(origin)) mount();
})();
