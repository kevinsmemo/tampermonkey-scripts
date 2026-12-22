// ==UserScript==
// @name         Meta Media Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      8.7.0
// @description  Download already-loaded Threads, Instagram and Facebook media in passive safety mode.
// @author       StevenJon0826 (original); kevinsmemo (maintenance)
// @homepageURL  https://github.com/kevinsmemo/tampermonkey-scripts
// @match        https://www.threads.com/*
// @match        https://threads.com/*
// @match        https://www.threads.net/*
// @match        https://threads.net/*
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @match        https://www.facebook.com/*
// @match        https://facebook.com/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      fbcdn.net
// @connect      cdninstagram.com
// @noframes
// @run-at       document-start
// @updateURL    none
// @downloadURL  none
// @license      MIT
// ==/UserScript==

/*
 * Based on Threads.net Media Downloader v5, original script 508541
 * https://greasyfork.org/en/scripts/508541-threads-net-media-downloader-v5
 *
 * Original author (script metadata): StevenJon0826
 * Greasy Fork publisher: d1 shakeyou
 * Maintained adaptation: Copyright (c) 2026 kevinsmemo
 *
 * Released under the MIT License.
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

(() => {
  'use strict';

  const CONFIG = Object.freeze({
    scanDelayMs: 170,
  });
  const BTN = 'tm-threads-v5-download';
  const POST_LINK = 'a[href*="/post/"]';
  const MEDIA_SELECTOR = 'picture img, a[href*="/media"] img, video';
  const ALLOWED_HOSTS = ['fbcdn.net', 'cdninstagram.com'];
  const installed = new WeakMap();
  const MORE_GAP = 8;
  const VIEWER='tm-threads-media-viewer',THUMB='tm-threads-media-thumb';
  const thumbnailEntries=new Map();
  const THUMB_LAYER='mmd-threads-thumb-layer';
  let scrollDiscovery=null;
  const watchedThreadAnchors=new Set(),pendingThreadAnchors=new Set();
  const threadCardCache=new WeakMap(),threadEntriesByCard=new WeakMap();
  let threadObserver=null,fullThreadDiscovery=true;
  let viewerEntry=null, viewerOrigin=null, viewerTimer=null;
  let viewerResizeObserver=null, observedViewerMedia=null;
  // Private per-script Tampermonkey settings.
  const SETTING_DEFAULTS=Object.freeze({metadata:false,thumbnails:true,fullMedia:true,progress:true,debug:false,hoverOnly:false,largeIcons:false});
  const SETTINGS_KEY='mmd-settings-v1';
  function normalizeSettings(value){
    const out={...SETTING_DEFAULTS};
    if(value&&typeof value==='object')for(const key of Object.keys(out))
      if(key!=='metadata'&&typeof value[key]==='boolean')out[key]=value[key];
    // Legacy metadata=true was the default, not explicit consent.
    out.metadata=value?.metadataOptIn===true;
    return Object.freeze(out);
  }
  function loadSettings(){
    try{return normalizeSettings(typeof GM_getValue==='function'?GM_getValue(SETTINGS_KEY,{}):{});}
    catch(_){return normalizeSettings(null);}
  }
  const settings=loadSettings();
  function registerSettings(){
    if(typeof GM_registerMenuCommand!=='function'||typeof GM_setValue!=='function')return;
    const labels={metadata:'內嵌 Metadata',thumbnails:'縮圖下載按鈕',fullMedia:'完整媒體下載按鈕',
      progress:'下載進度通知',debug:'Debug Mode',hoverOnly:'縮圖滑鼠懸停顯示',largeIcons:'大型下載圖示'};
    for(const [key,label] of Object.entries(labels)){
      GM_registerMenuCommand(label+'：'+(settings[key]?'開啟':'關閉'),()=>{
        const next={...loadSettings()};next[key]=!next[key];GM_setValue(SETTINGS_KEY,{...next,metadataOptIn:next.metadata});
        alert(label+' 已'+(next[key]?'開啟':'關閉')+'。重新整理頁面後生效。');
      });
    }
    GM_registerMenuCommand('查看本次診斷紀錄',()=>{
      const report=runtime.report();alert(report.length?JSON.stringify(report,null,2):'尚無下載診斷紀錄。');
    });
    GM_registerMenuCommand('重設預設設定',()=>{
      GM_setValue(SETTINGS_KEY,{...SETTING_DEFAULTS});alert('已恢復預設設定，重新整理頁面後生效。');
    });
  }
  function applyMediaPreferences(){
    const root=document.documentElement;
    if(settings.largeIcons)root.classList.add('mmd-large-icons');
    if(settings.hoverOnly)root.classList.add('mmd-hover-thumbs');
    const style=document.createElement('style');
    style.textContent=[
      '.mmd-large-icons .tm-threads-v5-download button,.mmd-large-icons .meta-media-ig-tools button{width:36px!important;height:36px!important;min-width:36px!important}',
      '.mmd-large-icons .tm-threads-v5-download svg,.mmd-large-icons .meta-media-ig-tools svg{width:26px!important;height:26px!important}',
      '.mmd-large-icons .tm-threads-media-thumb{width:48px!important;height:44px!important}',
      '@media(hover:hover){.mmd-hover-thumbs .tm-threads-media-thumb,.mmd-hover-thumbs .meta-media-ig-grid-thumb{opacity:0}.mmd-hover-thumbs :hover>.tm-threads-media-thumb,.mmd-hover-thumbs :hover>.meta-media-ig-grid-thumb,.mmd-hover-thumbs .tm-threads-media-thumb:focus-within,.mmd-hover-thumbs .meta-media-ig-grid-thumb:focus-within{opacity:1}}'
    ].join('');
    (document.head||root).appendChild(style);
  }

  // Shared runtime: bounded in-memory cache and non-sensitive diagnostics.
  const runtime=(()=>{
    const cache=new Map(),inflight=new Map(),jobs=new Map(),diagnostics=[];
    const ttl=30000,maxCache=32,maxLog=60;
    let notice=null,hideTimer=null,restricted=false;
    function log(stage,status){
      diagnostics.push({time:new Date().toISOString(),stage,status});
      if(diagnostics.length>maxLog)diagnostics.shift();
    }
    async function resolve(key,loader,complete){
      const now=Date.now();
      for(const [k,v] of cache)if(v.until<=now)cache.delete(k);
      if(cache.has(key)){if(settings.debug)log('cache','hit');return cache.get(key).value;}
      if(inflight.has(key)){if(settings.debug)log('cache','coalesced');return inflight.get(key);}
      if(settings.debug)log('cache','miss');
      const promise=Promise.resolve().then(loader).then(value=>{
        if(complete(value)){
          if(cache.size>=maxCache)cache.delete(cache.keys().next().value);
          cache.set(key,{value,until:Date.now()+ttl});
        }
        return value;
      }).finally(()=>inflight.delete(key));
      inflight.set(key,promise);return promise;
    }
    function render(message){
      if(!settings.progress||!document.body||captureMode)return;
      if(!notice){
        notice=document.createElement('div');notice.className='mmd-runtime-notice';
        notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
        Object.assign(notice.style,{position:'fixed',right:'18px',bottom:'18px',zIndex:'2147483000',
          padding:'10px 14px',borderRadius:'9px',background:'rgba(20,20,20,.92)',color:'#fff',
          font:'13px system-ui,sans-serif',pointerEvents:'none',maxWidth:'min(360px,80vw)'});
      }
      if(!notice.isConnected)document.body.appendChild(notice);
      if(hideTimer!==null)clearTimeout(hideTimer);
      notice.textContent=message;
      if(!jobs.size)hideTimer=setTimeout(()=>{notice?.remove();hideTimer=null;},3500);
    }
    function start(key){
      if(restricted){render('媒體存取受限，已停止本頁下載');return null;}
      if(jobs.size){render('已有下載工作進行中');return null;}
      const id={key};jobs.set(key,id);log('resolve','started');render('正在解析媒體…');return id;
    }
    function progress(id,index,total){if(id&&jobs.get(id.key)===id)render('下載中 '+index+' / '+total);}
    function finish(id,status,message){
      if(!id||jobs.get(id.key)!==id)return;
      jobs.delete(id.key);if(status==='media-restricted')restricted=true;log('download',status);render(message);
    }
    return {resolve,log,start,progress,finish,report:()=>diagnostics.map(x=>({...x}))};
  })();
  function completeMediaRecord(data){
    return !!data?.files?.length&&data.total===data.files.length&&!data.missing&&!data.unavailableVideos&&!data.domOnly;
  }
  function stableHash(value){
    let h=2166136261;
    for(const c of String(value||''))h=Math.imul(h^c.charCodeAt(0),16777619);
    return (h>>>0).toString(16).padStart(8,'0');
  }
  function downloadJobKey(platform,code,mode,snapshot){
    return platform+':'+code+':'+mode+(mode==='current'?':'+stableHash(snapshot?.path||snapshot?.poster||snapshot?.url||'unknown'):'');
  }

  const metadataLimit = 64 * 1024 * 1024;
  const MAX_POST_FILES = 20;
  function trustedDownload(event){return event?.isTrusted===true;}
  function withinDownloadLimit(files){return Array.isArray(files)&&files.length<=MAX_POST_FILES;}
  let scanTimer = null;
  let captureMode = false;
  let captureStartedAt = 0;
  let capturePreviewSeen = false;
  let captureCheckTimer = null;

  // Shared media and metadata helpers.
  function downloadIcon(button,name){
    const icons={
    current:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
    all:'<path d="M7 17H6a5 5 0 0 1-1-9.9A7 7 0 0 1 18 8a4.5 4.5 0 0 1 1 8.9h-2M12 11v10m-4-4 4 4 4-4"/>',
    done:'<path d="m5 12 4 4L19 6"/>',
    error:'<path d="M12 4v10m0 4v1"/>',
    busy:'<path d="M12 3a9 9 0 1 1-9 9"/>',
    still:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m21 16-5-5-9 8"/>'
    };
    button.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';
  }

  function mediaURL(raw) {
    if (!raw) return null;
    try {
      const url = new URL(raw, location.href);
      if (url.protocol !== 'https:') return null;
      const host = url.hostname.toLowerCase();
      if (!ALLOWED_HOSTS.some(s => host === s || host.endsWith('.' + s))) return null;
      if (/\.(?:m3u8|mpd|m4s|ts)$/i.test(url.pathname)) return null;
      return url.href;
    } catch (_) { return null; }
  }

  function bestSrcset(srcset) {
    if (!srcset) return null;
    const items = srcset.split(',').map(text => {
      const [url, desc = ''] = text.trim().split(/\s+/);
      const n = Number.parseFloat(desc);
      const score = Number.isFinite(n) ?
        (desc.endsWith('w') ? n : desc.endsWith('x') ? n * 1000 : 0) : 0;
      return { url: mediaURL(url), score };
    }).filter(x => x.url);
    items.sort((a, b) => b.score - a.score);
    return items[0]?.url || null;
  }

  function directURL(element) {
    if (element.tagName === 'VIDEO') {
      const sources = [...element.querySelectorAll('source[src]')].map(el => el.src);
      return [element.currentSrc, element.src, ...sources].map(mediaURL).find(Boolean) || null;
    }
    let url = bestSrcset(element.getAttribute('srcset') || element.srcset);
    if (!url) {
      const picture = element.closest('picture');
      if (picture) {
        const variants = [...picture.querySelectorAll('source[srcset]')]
          .map(el => bestSrcset(el.srcset)).filter(Boolean);
        url = variants[0] || null;
      }
    }
    return url || mediaURL(element.currentSrc || element.src);
  }

  function videoFromCanonicalMeta(doc) {
    const selectors = [
      'meta[property="og:video:secure_url"]',
      'meta[property="og:video:url"]',
      'meta[property="og:video"]',
      'meta[name="twitter:player:stream"]',
    ];
    for (const selector of selectors) {
      const node = doc.querySelector(selector);
      const raw = node?.getAttribute('content');
      const url = mediaURL(raw);
      if (url && /\.mp4$/i.test(new URL(url).pathname)) return url;
    }
    return null;
  }

  function safeFilenameSegment(input, fallback = 'Threads') {
    return (String(input || fallback).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_').slice(0, 60) || fallback);
  }

  function getTimestamp(card) {
    const raw = card.querySelector('time[datetime]')?.getAttribute('datetime');
    const date = new Date(raw || Date.now());
    const d = Number.isNaN(date.getTime()) ? new Date() : date;
    const pad = n => String(n).padStart(2, '0');
    return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('') +
      '_' + [pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join('');
  }

  function mediaExtension(url, type) {
    const match = /\.(mp4|jpg|jpeg|png|gif|webp|avif)$/i.exec(new URL(url).pathname);
    return match ? '.' + match[1].toLowerCase() : type === 'video' ? '.mp4' : '.jpg';
  }

  function downloadOne(url, filename) {
    return new Promise((resolve, reject) => {
      try {
        GM_download({
          url, name: filename, saveAs: false,
          onload: resolve, onerror: error=>{
            // Some managers expose HTTP status, others only a generic error.
            const status=Number(error?.status||error?.details?.status||error?.response?.status);
            reject([401,403,429].includes(status)?Object.assign(new Error('Media access restricted'),{mmdDenied:true}):new Error('Download failed'));
          },
          ontimeout: () => reject(new Error('Download timed out')),
        });
      } catch (error) { reject(error); }
    });
  }

  function threadsMediaPath(raw) {
    if (!raw) return null;
    try { return new URL(raw).pathname; } catch (_) { return null; }
  }

  function mediaFileStem(path) {
    if (!path) return null;
    const m = /\/([^/?#]+\.[a-z0-9]{2,5})$/i.exec(path);
    return m ? m[1].toLowerCase() : null;
  }

  function metaMediaIdFromCode(code) {
    if (!/^[A-Za-z0-9_-]{3,24}$/.test(code || '')) return null;
    let result = 0n;
    const symbols = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (const c of code) result = result * 64n + BigInt(symbols.indexOf(c));
    return result.toString();
  }

  const metaJsonSourceSupported = (() => {
    let ok = false;
    try {
      JSON.parse('{"pk":1234567890123456789}', (k, v, ctx) => {
        if (k === 'pk' && ctx?.source === '1234567890123456789') ok = true;
        return v;
      });
    } catch (_) {}
    return ok;
  })();

  function parseMetaJSON(str) {
    // Numeric Meta media IDs (19 digits) exceed Number.MAX_SAFE_INTEGER.
    if (!/"(?:pk|id)"\s*:\s*\d{16,}/.test(str)) return JSON.parse(str);
    if (metaJsonSourceSupported) {
      return JSON.parse(str, (key, value, ctx) =>
        (key === 'pk' || key === 'id') && typeof value === 'number' && /^\d{16,}$/.test(ctx?.source || '') ? ctx.source : value);
    }
    return JSON.parse(str.replace(/([{,]\s*"(?:pk|id)"\s*:\s*)(\d{16,})(?=[,\s}\]])/g, '$1"$2"'));
  }

  // Highest DASH video (by height, then bandwidth) plus best audio from an
  // on-demand MPD manifest; both must be direct Meta CDN MP4 files.
  function parseDashManifest(manifest) {
    if (typeof manifest !== 'string' || manifest.length > 250000) return null;
    const decode = s => s.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" })[e]);
    const mp4Url = raw => {
      const u = mediaURL(raw);
      return u && /\.mp4$/i.test(new URL(u).pathname) ? u : null;
    };
    const reps = [...manifest.matchAll(/<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/g)].map(m => {
      const attr = k => (new RegExp('\\b' + k + '="([^"]*)"').exec(m[1]) || [])[1];
      const base = (/<BaseURL>([^<]+)<\/BaseURL>/.exec(m[2]) || [])[1];
      const rate = /^(\d+)(?:\/(\d+))?$/.exec(attr('frameRate') || ''), fps = rate ? Number(rate[1]) / Number(rate[2] || 1) : 0;
      return {
        mime: attr('mimeType'), height: Number(attr('height')) || 0, bw: Number(attr('bandwidth')) || 0, fps,
        url: base ? mp4Url(decode(base.trim())) : null
      };
    }).filter(r => r.url);
    const best = (type, key) => reps.filter(r => r.mime === type).sort((a, b) => key(b) - key(a))[0];
    const video = best('video/mp4', r => r.height * 1e9 + r.bw), audio = best('audio/mp4', r => r.bw);
    return video && audio ? { video: video.url, audio: audio.url, height: video.height, fps: video.fps, bandwidth: video.bw } : null;
  }

  function threadsIntersection(a,b) {
    const left=Math.max(a.left,b.left),right=Math.min(a.right,b.right),
      top=Math.max(a.top,b.top),bottom=Math.min(a.bottom,b.bottom);
    return {left,right,top,bottom,width:Math.max(0,right-left),height:Math.max(0,bottom-top)};
  }

  function postDate(value) {
    if(value===null||value===undefined||value==='')return null;
    const n=typeof value==='number'||/^\d{10,13}$/.test(String(value))?Number(value):null;
    const d=new Date(n===null?value:n<1e12?n*1000:n);
    return Number.isFinite(d.getTime())&&d.getUTCFullYear()>=2000&&d.getTime()<=Date.now()+86400000?d.toISOString():null;
  }

  function twDate(value) {
    const iso=postDate(value);
    return iso?new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,10).replace(/-/g,''):'unknown-date';
  }

  function metadataTime(scope) {
    const dates=[...scope.querySelectorAll('time[datetime]')].map(t=>postDate(t.getAttribute('datetime'))).filter(Boolean);
    const distinct=[...new Set(dates)];
    return distinct.length===1?distinct[0]:null;
  }

  function mediaName(file,meta,extension) {
    const clean=s=>safeFilenameSegment(s,'unknown').replace(/[. ]+$/,'')||'unknown';
    const ordinal=Number.isInteger(meta.ordinal)&&meta.ordinal>0?String(meta.ordinal).padStart(2,'0'):'NA';
    // Unknown ordinal must not be fabricated. A short stable path hash
    // prevents different unknown attachments from sharing a filename.
    let suffix=ordinal;
    if(ordinal==='NA'){
      suffix+='-'+stableHash(threadsMediaPath(file.url));
    }
    const postKey=meta.code&&/^[A-Za-z0-9_-]{1,40}$/.test(String(meta.code))?
      String(meta.code):'m'+stableHash(meta.source||threadsMediaPath(file.url));
    return [twDate(meta.published),meta.platform,clean(meta.account),postKey,suffix].join('_')+extension;
  }

  function xmlText(v) {
    return String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'')
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  }

  function xmpPacket(meta) {
    const fields={Platform:meta.platform,Account:meta.account,PostID:meta.code,PostURL:meta.source,
      PublishedAt:meta.published,MediaOrdinal:meta.ordinal,MediaTotal:meta.total,
      DownloadedAt:meta.downloadedAt,DownloaderVersion:'8.7.0',MediaKind:meta.kind};
    const custom=Object.entries(fields).filter(([,v])=>v!==null&&v!==undefined&&v!=='')
      .map(([k,v])=>'<mmd:'+k+'>'+xmlText(v)+'</mmd:'+k+'>').join('');
    const description=meta.caption?'<dc:description><rdf:Alt><rdf:li xml:lang="x-default">'+xmlText(meta.caption)+'</rdf:li></rdf:Alt></dc:description>':'';
    const creator=meta.account&&meta.account!=='unknown'?'<dc:creator><rdf:Seq><rdf:li>'+xmlText(meta.account)+'</rdf:li></rdf:Seq></dc:creator>':'';
    const source=meta.source?'<dc:source>'+xmlText(meta.source)+'</dc:source>':'';
    return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'+
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:mmd="https://github.com/kevinsmemo/tampermonkey-scripts/ns/1.0/">'+
      creator+description+source+custom+'</rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>';
  }

  function ascii(bytes,offset,n){
    return String.fromCharCode(...bytes.subarray(offset,offset+n));
  }

  function joinBytes(...parts){
    const out=new Uint8Array(parts.reduce((n,b)=>n+b.length,0));
    let p=0;for(const b of parts){out.set(b,p);p+=b.length;}return out;
  }

  function crc32(bytes){
    let c=0xffffffff;
    for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}
    return (c^0xffffffff)>>>0;
  }

  function xmpEmbed(bytes,packet,partsOnly=false){
    const encoder=new TextEncoder(),payload=encoder.encode(packet),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(payload.length>60000||bytes.length<12)return null;
    if(bytes[0]===255&&bytes[1]===216){
      let p=2,insert=2,scan=false;
      while(p+4<=bytes.length){
        if(bytes[p]!==255)return null;
        const marker=bytes[p+1];
        if(marker===0xda){scan=true;break;}
        if(marker===0xd9)break;
        const len=view.getUint16(p+2);
        if(len<2||p+2+len>bytes.length)return null;
        if(marker===0xe1&&ascii(bytes,p+4,Math.min(len-2,35)).startsWith('http://ns.adobe.com/xap/1.0/'))return null;
        if(marker===0xe1&&ascii(bytes,p+4,Math.min(len-2,35)).startsWith('http://ns.adobe.com/xmp/extension/'))return null;
        if(marker===0xe0||marker===0xe1)insert=p+2+len;
        p+=2+len;
      }
      if(!scan||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return null;
      const data=joinBytes(encoder.encode('http://ns.adobe.com/xap/1.0/\0'),payload);
      const header=new Uint8Array(4);header.set([255,225]);new DataView(header.buffer).setUint16(2,data.length+2);
      const parts=[bytes.subarray(0,insert),header,data,bytes.subarray(insert)];
      return {...(partsOnly?{parts}:{bytes:joinBytes(...parts)}),ext:'.jpg',mime:'image/jpeg'};
    }
    if(bytes[0]===137&&ascii(bytes,1,3)==='PNG'&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10){
      let p=8,insert=-1,hasHeader=false;
      while(p+12<=bytes.length){
        const len=view.getUint32(p),type=ascii(bytes,p+4,4);
        if(len>bytes.length-p-12)return null;
        if(type==='IHDR'&&p===8&&len===13)hasHeader=true;
        if(['iTXt','tEXt','zTXt'].includes(type)&&ascii(bytes,p+8,Math.min(len,17))==='XML:com.adobe.xmp')return null;
        if(type==='IEND'){if(len!==0||p+12!==bytes.length)return null;insert=p;break;}
        p+=12+len;
      }
      if(!hasHeader||insert<0)return null;
      const data=joinBytes(encoder.encode('XML:com.adobe.xmp\0\0\0\0\0'),payload);
      const chunk=new Uint8Array(data.length+12),dv=new DataView(chunk.buffer);
      dv.setUint32(0,data.length);chunk.set(encoder.encode('iTXt'),4);chunk.set(data,8);
      dv.setUint32(8+data.length,crc32(chunk.subarray(4,8+data.length)));
      const parts=[bytes.subarray(0,insert),chunk,bytes.subarray(insert)];
      return {...(partsOnly?{parts}:{bytes:joinBytes(...parts)}),ext:'.png',mime:'image/png'};
    }
    // ISO BMFF MP4: append top-level Adobe XMP UUID, never move mdat/moov.
    // Reject zero-size, extended-size, or malformed boxes and existing UUID
    // XMP to avoid changing the meaning of any original byte offsets.
    if(ascii(bytes,4,4)==='ftyp'){
      const uuid=new Uint8Array([0xbe,0x7a,0xcf,0xcb,0x97,0xa9,0x42,0xe8,0x9c,0x71,0x99,0x94,0x91,0xe3,0xaf,0xac]);
      // Some producers put an XMP UUID inside moov/udta rather than at
      // the top level. Conservatively preserve those files as-is.
      for(let at=bytes.indexOf(uuid[0]);at>=0;at=bytes.indexOf(uuid[0],at+1)){
        if(at+uuid.length<=bytes.length&&uuid.every((v,i)=>v===bytes[at+i]))return null;
      }
      let p=0,moov=false,mdat=false;
      while(p+8<=bytes.length){
        const size=view.getUint32(p),type=ascii(bytes,p+4,4);
        if(size<8||size>bytes.length-p)return null;
        if(type==='uuid'&&size>=24&&uuid.every((v,i)=>v===bytes[p+8+i]))return null;
        if(type==='moov')moov=true;if(type==='mdat')mdat=true;
        p+=size;
      }
      if(p!==bytes.length||!moov||!mdat)return null;
      const box=new Uint8Array(24+payload.length);new DataView(box.buffer).setUint32(0,box.length);
      box.set(encoder.encode('uuid'),4);box.set(uuid,8);box.set(payload,24);
      const parts=[bytes,box];
      return {...(partsOnly?{parts}:{bytes:joinBytes(...parts)}),ext:'.mp4',mime:'video/mp4'};
    }
    return null;
  }

  // Merge one video-only and one audio-only fragmented MP4 (DASH on-demand,
  // one track each, default-base-is-moof) into a single two-track fMP4.
  // Fragments are moved byte-for-byte (no re-encoding); only track IDs,
  // fragment sequence numbers, durations and the audio edit-list timescale
  // are rewritten. Returns null for any layout it cannot prove safe.
  function mergeDashTracks(videoBytes,audioBytes){
    const u32=(b,p)=>((b[p]<<24)>>>0)+(b[p+1]<<16)+(b[p+2]<<8)+b[p+3];
    const u64=(b,p)=>u32(b,p)*4294967296+u32(b,p+4);
    const w32=(b,p,v)=>{b[p]=v>>>24&255;b[p+1]=v>>>16&255;b[p+2]=v>>>8&255;b[p+3]=v&255;};
    const w64=(b,p,v)=>{w32(b,p,Math.floor(v/4294967296));w32(b,p+4,v%4294967296);};
    const type=(b,p)=>String.fromCharCode(b[p+4],b[p+5],b[p+6],b[p+7]);
    function list(b,s,e){
      const out=[];
      for(let p=s;p<e;){
        if(p+8>e)return null;
        let size=u32(b,p),hdr=8;
        if(size===1){if(p+16>e)return null;size=u64(b,p+8);hdr=16;}else if(size===0)size=e-p;
        if(size<hdr||p+size>e)return null;
        out.push({type:type(b,p),start:p,end:p+size,body:p+hdr});p+=size;
      }
      return out;
    }
    const kids=(b,x)=>list(b,x.body,x.end)||[];
    const one=(arr,t)=>{const hit=(arr||[]).filter(x=>x.type===t);return hit.length===1?hit[0]:null;};
    const bytes=(b,x)=>b.slice(x.start,x.end);
    function box(t,parts){
      const len=8+parts.reduce((n,p)=>n+p.length,0),out=new Uint8Array(len);
      w32(out,0,len);for(let i=0;i<4;i++)out[4+i]=t.charCodeAt(i);
      let o=8;for(const p of parts){out.set(p,o);o+=p.length;}
      return out;
    }
    function parse(b){
      const top=list(b,0,b.length);if(!top)return null;
      const ftyp=one(top,'ftyp'),moov=one(top,'moov');if(!ftyp||!moov)return null;
      const mk=kids(b,moov),mvhd=one(mk,'mvhd'),trak=one(mk,'trak'),mvex=one(mk,'mvex');
      if(!mvhd||!trak||!mvex||mk.filter(x=>x.type==='trak').length!==1)return null;
      const mdia=one(kids(b,trak),'mdia'),mdhd=mdia&&one(kids(b,mdia),'mdhd');if(!mdhd)return null;
      const edited=!!one(kids(b,trak),'edts');
      const ts=(x)=>u32(b,x.body+(b[x.body]?20:12));
      const frags=[];
      for(let i=0;i<top.length;i++){
        const x=top[i];
        if(x.type!=='moof')continue;
        const mdat=top[i+1];if(!mdat||mdat.type!=='mdat')return null;
        const traf=one(kids(b,x),'traf'),tf=traf&&kids(b,traf),tfhd=one(tf,'tfhd'),tfdt=one(tf,'tfdt');
        if(!tfhd||!tfdt||kids(b,x).filter(y=>y.type==='traf').length!==1)return null;
        const flags=u32(b,tfhd.body)&0xffffff;
        // An absolute base-data-offset would break once fragments move.
        if(flags&1||!(flags&0x20000))return null;
        // Composition offsets (B-frames) without an edit list rely on the
        // dropped sidx for the start time; merging would shift A/V sync.
        for(const run of tf.filter(y=>y.type==='trun'))if((u32(b,run.body)&0x800)&&!edited)return null;
        const base=b[tfdt.body]?u64(b,tfdt.body+4):u32(b,tfdt.body+4);
        frags.push({moof:x,mdat,tfhd,base});
      }
      if(!frags.length)return null;
      let duration=0;
      const sidx=one(top,'sidx');
      if(sidx){
        // version/flags, reference_ID, timescale, earliest time + first offset
        // (32 or 64 bit), reserved, reference_count, then 12-byte references.
        const v=b[sidx.body],sts=u32(b,sidx.body+8),q=sidx.body+(v?32:24),n=(b[q-2]<<8)+b[q-1];
        for(let i=0;i<n;i++)duration+=u32(b,q+i*12+4);
        duration=sts?duration/sts:0;
      }
      return {b,ftyp,moov,mk,mvhd,trak,mvex,movieTs:ts(mvhd),trackTs:ts(mdhd),frags,duration};
    }
    const v=parse(videoBytes),a=parse(audioBytes);
    if(!v||!a||!v.movieTs||!v.trackTs||!a.movieTs||!a.trackTs)return null;
    const vb=v.b,ab=a.b;
    const vTrak=one(kids(vb,v.trak),'tkhd');
    const vid=u32(vb,vTrak.body+(vb[vTrak.body]?20:12)),aid=vid===1?2:1;
    const total=Math.max(v.duration,a.duration);
    // Movie header: next_track_ID and total duration in the video movie timescale.
    const mvhd=bytes(vb,v.mvhd),mv0=v.mvhd.body-v.mvhd.start,mvv=mvhd[mv0];
    if(mvv)w64(mvhd,mv0+24,Math.round(total*v.movieTs));else w32(mvhd,mv0+16,Math.round(total*v.movieTs));
    w32(mvhd,mvhd.length-4,Math.max(vid,aid)+1);
    // Audio trak: new track ID; edit-list segment durations use the movie timescale.
    const aTrak=bytes(ab,a.trak),off=a.trak.start;
    for(const x of kids(ab,a.trak)){
      if(x.type==='tkhd'){const p=x.body-off;w32(aTrak,p+(aTrak[p]?20:12),aid);}
      if(x.type==='edts'){
        const elst=one(kids(ab,x),'elst');
        if(elst){
          const p=elst.body-off,ver=aTrak[p],n=u32(aTrak,p+4);
          for(let i=0;i<n;i++){
            const q=p+8+i*(ver?20:12),d=ver?u64(aTrak,q):u32(aTrak,q),r=Math.round(d*v.movieTs/a.movieTs);
            if(ver)w64(aTrak,q,r);else w32(aTrak,q,r);
          }
        }
      }
    }
    // Movie extends: patched mehd, both trex boxes.
    const vMvex=kids(vb,v.mvex),aTrex=one(kids(ab,a.mvex),'trex'),vTrex=one(vMvex,'trex');
    if(!aTrex||!vTrex)return null;
    const trexA=bytes(ab,aTrex);w32(trexA,aTrex.body-aTrex.start+4,aid);
    const mvexParts=[];
    for(const x of vMvex){
      if(x.type==='mehd'){
        const m=bytes(vb,x),p=x.body-x.start;
        if(m[p])w64(m,p+4,Math.round(total*v.movieTs));else w32(m,p+4,Math.round(total*v.movieTs));
        mvexParts.push(m);
      }else if(x.type==='trex')mvexParts.push(bytes(vb,x),trexA);
      else mvexParts.push(bytes(vb,x));
    }
    const moovParts=[];
    for(const x of v.mk){
      if(x.type==='mvhd')moovParts.push(mvhd);
      else if(x.type==='trak')moovParts.push(bytes(vb,x),aTrak);
      else if(x.type==='mvex')moovParts.push(box('mvex',mvexParts));
      else moovParts.push(bytes(vb,x));
    }
    // Interleave fragments by decode time; renumber mfhd sequence numbers.
    const frags=[...v.frags.map(f=>({...f,src:vb,t:f.base/v.trackTs,k:0})),
      ...a.frags.map(f=>({...f,src:ab,t:f.base/a.trackTs,k:1}))].sort((x,y)=>x.t-y.t||x.k-y.k);
    const out=[bytes(vb,v.ftyp),box('moov',moovParts)];
    frags.forEach((f,i)=>{
      const moof=bytes(f.src,f.moof),mfhd=one(list(moof,8,moof.length),'mfhd');
      if(!mfhd)throw Error('mfhd');
      w32(moof,mfhd.body+4,i+1);
      if(f.k)w32(moof,f.tfhd.body-f.moof.start+4,aid);
      out.push(moof,f.src.subarray(f.mdat.start,f.mdat.end));
    });
    const len=out.reduce((n,p)=>n+p.length,0),result=new Uint8Array(len);
    let o=0;for(const p of out){result.set(p,o);o+=p.length;}
    return result;
  }

  function metadataHost(raw){
    try{const u=new URL(raw);return u.protocol==='https:'&&/(?:^|\.)(?:fbcdn\.net|cdninstagram\.com)$/i.test(u.hostname);}catch(_){return false;}
  }

  function readMediaForMetadata(url){
    return new Promise((resolve,reject)=>{
      if(typeof GM_xmlhttpRequest!=='function'||!metadataHost(url)){resolve(null);return;}
      let request,finished=false;
      const done=v=>{if(!finished){finished=true;resolve(v);}};
      try{
        request=GM_xmlhttpRequest({method:'GET',url,responseType:'arraybuffer',anonymous:true,timeout:25000,
          onprogress:e=>{if(e.loaded>metadataLimit||(e.lengthComputable&&e.total>metadataLimit)){done(null);try{request?.abort();}catch(_){}}},
          onload:r=>{
            if(finished)return;
            if([401,403,429].includes(r.status)){finished=true;reject(Object.assign(new Error('Media access restricted'),{mmdDenied:true}));return;}
            done(r.status===200&&metadataHost(r.finalUrl||url)&&r.response instanceof ArrayBuffer&&r.response.byteLength<=metadataLimit?new Uint8Array(r.response):null);
          },
          onerror:()=>done(null),ontimeout:()=>done(null),onabort:()=>done(null)});
      }catch(_){done(null);}
    });
  }

  // 8.5.0: decode one frame of a CDN video locally and return it as PNG.
  // The page's own decoder renders the frame; PNG adds no second lossy step.
  function videoFrame(bytes,timeout=20000){
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));
      const v=document.createElement('video');
      let timer=0,finished=false;
      // Detach handlers first: clearing src fires error/emptied events.
      const done=(err,blob)=>{if(finished)return;finished=true;clearTimeout(timer);v.onerror=v.onseeked=v.onloadeddata=null;
        v.removeAttribute('src');v.load();URL.revokeObjectURL(url);err?reject(err):resolve(blob);};
      timer=setTimeout(()=>done(new Error('Frame timed out')),timeout);
      v.muted=true;v.playsInline=true;v.preload='auto';
      v.onerror=()=>done(new Error('Frame decode failed'));
      v.onloadeddata=()=>{
        // A photo story is static; 0.5 s avoids an empty first frame on
        // players that paint late, and stays inside even 1 s clips.
        const t=Math.min(0.5,(v.duration||1)/2);
        v.onseeked=()=>{
          if(!v.videoWidth||!v.videoHeight){done(new Error('Frame has no size'));return;}
          const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;
          c.getContext('2d').drawImage(v,0,0);
          c.toBlob(b=>b?done(null,b):done(new Error('PNG encode failed')),'image/png');
        };
        v.currentTime=t;
      };
      v.src=url;
    });
  }

  async function saveStill(file,meta,valid=()=>true){
    // Prefer the highest DASH video track (no audio needed for a frame).
    const sources=[file.dash?.video,file.url].filter((u,i,a)=>u&&metadataHost(u)&&a.indexOf(u)===i);
    if(!sources.length)throw Error('Only HTTPS Meta CDN media is allowed');
    let png=null;
    for(const src of sources){
      const raw=await readMediaForMetadata(src);
      if(!valid())return 'cancelled';
      if(!raw)continue;
      try{png=await videoFrame(raw);}catch(_){png=null;}
      if(!valid())return 'cancelled';
      if(png)break;
    }
    if(!png)throw new Error('Still frame failed; no automatic retry');
    let parts=[png];
    if(settings.metadata){
      const result=xmpEmbed(new Uint8Array(await png.arrayBuffer()),xmpPacket(meta),true);
      if(result?.mime==='image/png')parts=result.parts;
    }
    if(!valid())return 'cancelled';
    await downloadOne(new Blob(parts,{type:'image/png'}),mediaName(file,meta,'.png'));
    runtime.log('still','png');return 'still';
  }

  async function saveMedia(file,meta,valid=()=>true){
    if(!metadataHost(file.url))throw Error('Only HTTPS Meta CDN media is allowed');
    const ext=mediaExtension(file.url,file.type);
    if(!valid())return 'cancelled';
    // Highest quality (8.4.0): separate DASH video/audio from the same CDN,
    // read anonymously and merged locally without re-encoding. Any read or
    // merge failure falls back to the progressive file (a 401/403/429 still
    // stops the job). Two reads, the same files the native player loads.
    if(file.dash&&metadataHost(file.dash.video)&&metadataHost(file.dash.audio)){
      const video=await readMediaForMetadata(file.dash.video);
      if(!valid())return 'cancelled';
      const audio=video&&await readMediaForMetadata(file.dash.audio);
      if(!valid())return 'cancelled';
      const merged=video&&audio?mergeDashTracks(video,audio):null;
      if(merged&&merged.length<=metadataLimit){
        const result=settings.metadata?xmpEmbed(merged,xmpPacket(meta),true):null;
        const ok=result&&result.mime==='video/mp4';
        await downloadOne(new Blob(ok?result.parts:[merged],{type:'video/mp4'}),mediaName(file,meta,'.mp4'));
        runtime.log('dash','merged-'+(file.dash.height||'?'));return 'merged';
      }
      runtime.log('dash','fallback-progressive');
    }
    // Metadata is explicit opt-in. Save the bytes already read; never retry over the network.
    if(settings.metadata&&['.jpg','.jpeg','.png','.mp4'].includes(ext)){
      const raw=await readMediaForMetadata(file.url);
      if(!valid())return 'cancelled';
      if(!raw)throw new Error('Metadata read failed; no automatic retry');
      const result=xmpEmbed(raw,xmpPacket(meta),true);
      const embedded=result&&((file.type==='video')===(result.mime==='video/mp4'));
      const mime=ext==='.mp4'?'video/mp4':ext==='.png'?'image/png':'image/jpeg';
      const blob=new Blob(embedded?result.parts:[raw],{type:embedded?result.mime:mime});
      await downloadOne(blob,mediaName(file,meta,embedded?result.ext:ext));
      runtime.log('metadata',embedded?'embedded':'original');return embedded?'metadata':'original';
    }
    await downloadOne(file.url,mediaName(file,meta,ext));
    runtime.log('metadata',settings.metadata?'original':'disabled');return 'original';
  }

  function nearViewport(node,margin=0){
    const r=node.getBoundingClientRect();
    return r.width>0&&r.height>0&&r.right>0&&r.left<innerWidth&&
      r.bottom> -margin&&r.top<innerHeight+margin;
  }

  function paintedMediaRect(box,iw,ih,fit='fill',position='50% 50%'){
    if(!(iw>0&&ih>0&&box.width>0&&box.height>0)||!['contain','scale-down','none'].includes(fit))return box;
    const scale=fit==='none'?1:Math.min(box.width/iw,box.height/ih,fit==='scale-down'?1:Infinity);
    const w=iw*scale,h=ih*scale;
    const offset=(token,free,axis)=>{
      if(token==='center')return free/2;
      if(token===(axis==='x'?'left':'top'))return 0;
      if(token===(axis==='x'?'right':'bottom'))return free;
      if(/^-?[\d.]+%$/.test(token))return free*parseFloat(token)/100;
      if(/^-?[\d.]+px$/.test(token))return parseFloat(token);
      return free/2;
    };
    let parts=String(position).trim().split(/\s+/);
    if(parts.length===1)parts=/^(top|bottom)$/.test(parts[0])?['50%',parts[0]]:[parts[0],'50%'];
    if(parts.length!==2)parts=['50%','50%'];
    if(/^(top|bottom)$/.test(parts[0])||/^(left|right)$/.test(parts[1]))parts.reverse();
    const left=box.left+offset(parts[0],box.width-w,'x'),top=box.top+offset(parts[1],box.height-h,'y');
    return threadsIntersection(box,{left,top,right:left+w,bottom:top+h});
  }

  // Expanded viewers only: use the painted media edge, not the browser
  // corner. Do not resize the player or modify the native layout.
  // The original media corner must remain visible. Never turn a clipped
  // media rectangle into a new anchor at the viewport's top edge.
  function mediaTopVisible(media,clip,viewport){
    return media.width>0&&media.height>0&&clip.width>0&&clip.height>0&&
      media.top>=viewport.top&&media.top<viewport.bottom&&
      clip.top<=media.top+1&&clip.right>=media.right-1;
  }
  // One shared top-right inset for both expanded viewers and regular
  // Instagram media. Use the original painted edge, never a viewport edge.
  // Only a native close/menu control may shift the toolbar down the same
  // right edge. If the complete toolbar cannot fit, hide it.
  function mediaInsetPosition(media,clip,w,h,menu=null){
    if(!media||!clip||![media.left,media.top,media.right,media.bottom,clip.left,clip.top,clip.right,clip.bottom,w,h].every(Number.isFinite)||
       w<=0||h<=0||media.width<w||media.height<h||clip.width<=0||clip.height<=0||
       clip.top>media.top+1||clip.right<media.right-1)return null;
    const gx=Math.min(12,(media.width-w)/2),gy=Math.min(12,(media.height-h)/2);
    const left=Math.round(media.right-w-gx);
    let top=Math.round(media.top+gy);
    if(menu){
      const hit=threadsIntersection({left:left-4,right:left+w+4,top:top-4,bottom:top+h+4},menu);
      if(hit.width&&hit.height)top=Math.ceil(menu.bottom+8);
    }
    if(left<Math.max(media.left,clip.left)||left+w>Math.min(media.right,clip.right)||
       top<Math.max(media.top,clip.top)||top+h>Math.min(media.bottom,clip.bottom))return null;
    return {left,top};
  }
  function viewerToolbarSizes(group){
    const st=getComputedStyle(group),px=v=>parseFloat(v)||0;
    const buttons=[...group.querySelectorAll('button')];
    const widths=buttons.map(n=>n.offsetWidth),heights=buttons.map(n=>n.offsetHeight);
    const padX=px(st.paddingLeft)+px(st.paddingRight)+px(st.borderLeftWidth)+px(st.borderRightWidth);
    const padY=px(st.paddingTop)+px(st.paddingBottom)+px(st.borderTopWidth)+px(st.borderBottomWidth);
    const gap=px(st.gap)*Math.max(0,buttons.length-1);
    return {w:widths.reduce((a,b)=>a+b,0)+gap+padX,h:Math.max(0,...heights)+padY};
  }
  // Shared Instagram/Threads thumbnail readiness and original-corner geometry.
  function readyGridNode(node){
    if(!node?.isConnected)return false;
    if(node.tagName==='IMG')return node.complete===true&&node.naturalWidth>0&&node.naturalHeight>0;
    if(node.tagName==='VIDEO')return node.readyState>=1&&node.videoWidth>0&&node.videoHeight>0;
    return false;
  }
  function gridCorner(rect,visible,w,h){
    if(rect.width<w+8||rect.height<h+8)return null;
    const x=rect.right-w-12,y=rect.top+12;
    if(x<visible.left||y<visible.top||x+w>visible.right||y+h>visible.bottom)return null;
    return {left:Math.round(x),top:Math.round(y)};
  }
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

  console.info('[Meta Media Downloader] 8.7.0 Threads loaded');
  }

  // Instagram adapter. Separate from the Threads UI and post detection.
  // Implements the download workflow independently; no imported IG Helper
  // or Instagram Download Button implementation, resources or runtime libraries.
  // 8.6.0: Passive response capture for Instagram. Runs at document-start so
  // GraphQL/API JSON payloads already loaded by Instagram itself are captured
  // in memory with zero extra requests, avoiding carousel auto-advance and
  // fixing SPA-navigated Stories that are not embedded in <script> tags.
  const igEarlyCapture=(()=>{
    const installedWindows=new WeakSet();
    const MAX_LEN=12000000,MAX_PENDING=16,MAX_PENDING_CHARS=12000000;
    const EARLY_MEDIA_RE=/carousel_media|edge_sidecar_to_children|image_versions2|video_versions|linked_inline_media|video_dash_manifest|dash_manifest|progressive_urls|playable_url|browser_native_hd_url/;
    let pending=[],pendingChars=0;
    const sinks=[];
    function sameOrigin(raw,baseOrigin){
      if(!raw)return true;
      try{return new URL(raw,location.href).origin===baseOrigin;}catch(_){return false;}
    }
    function shouldInspect(rawUrl,contentType,baseOrigin){
      if(!sameOrigin(rawUrl,baseOrigin))return false;
      const ct=String(contentType||'').toLowerCase();
      if(/^(?:image|video|audio|font|application\/octet-stream)\b/.test(ct))return false;
      if(ct.includes('json')||ct.includes('javascript'))return true;
      try{
        const p=new URL(rawUrl,location.href).pathname;
        if(/^\/(?:api|graphql|ajax|__ajax__)\b/i.test(p))return true;
      }catch(_){}
      return false;
    }
    function push(text,url){
      if(typeof text!=='string'||!text||text.length>MAX_LEN)return;
      if(sinks.length){for(const fn of sinks){try{fn(text,url);}catch(_){}}return;}
      // Only queue likely media payloads before DOMContentLoaded.
      if(!EARLY_MEDIA_RE.test(text))return;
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
      if(typeof fn!=='function')return;
      if(!sinks.includes(fn))sinks.push(fn);
      const queued=pending;pending=[];pendingChars=0;
      for(const item of queued){for(const s of sinks){try{s(item.text,item.url);}catch(_){}}}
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

    function igMediaId(code){return metaMediaIdFromCode(code);}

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
    function parseStoryJSON(str){return parseMetaJSON(str);}
    function createIGPassiveCache(){
      const posts=new Map(),postsById=new Map(),stories=new Map(),storyReels=new Map();
      const MAX_POSTS=64,MAX_STORIES=128,MAX_REELS=32,MAX_LEN=12000000;
      function lruSet(map,key,value,max){
        if(map.has(key))map.delete(key);
        map.set(key,value);
        while(map.size>max)map.delete(map.keys().next().value);
      }
      function cachePost(raw){
        const code=raw.code||raw.shortcode;
        const validCode=typeof code==='string'&&/^[A-Za-z0-9_-]{3,24}$/.test(code)?code:null;
        const rawPk=raw.pk||raw.id;
        const pk=typeof rawPk!=='number'?String(rawPk||'').split('_')[0]:'';
        const validId=/^\d{15,}$/.test(pk)?pk:(validCode?igMediaId(validCode):null);
        if(!validCode&&!validId)return;
        const parsed=igParse(raw);
        if(!parsed.files.length)return;
        const identity={code:validCode,kind:parsed.postKind==='reel'?'reel':'p'};
        if(validCode){
          const prev=posts.get(validCode);
          lruSet(posts,validCode,prev?preferIGRecord(prev,parsed,identity):parsed,MAX_POSTS);
        }
        if(validId){
          const prev=postsById.get(validId);
          lruSet(postsById,validId,prev?preferIGRecord(prev,parsed,identity):parsed,MAX_POSTS);
        }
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
          }else if((x.code||x.shortcode||x.pk||x.id)&&(Array.isArray(x.carousel_media)||Array.isArray(x.edge_sidecar_to_children?.edges)||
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
      function getPost(code){
        if(!code)return null;
        return posts.get(code)||postsById.get(igMediaId(code))||null;
      }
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
        if(str.length>20000000||!(identity.code&&str.includes(identity.code)||id&&str.includes(id)))continue;
        let obj;try{obj=parseStoryJSON(str)}catch(_){continue;}
        let count=0;
        function visit(x,depth){
          if(!x||typeof x!=='object'||depth>80||++count>250000)return;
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
    function dashBest(manifest){return parseDashManifest(manifest);}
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
    console.info('[Meta Media Downloader] 8.7.0 Instagram loaded');
  }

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

  const isInstagramHost=/^(?:www\.)?instagram\.com$/i.test(location.hostname);
  const isFacebookHost=/^(?:www\.)?facebook\.com$/i.test(location.hostname);
  try{igEarlyCapture.install(typeof unsafeWindow!=='undefined'?unsafeWindow:window);}catch(_){}
  function bootMetaMedia(){
    registerSettings();applyMediaPreferences();
    if(isInstagramHost)initInstagram();
    else if(isFacebookHost)initFacebook();
    else initThreads();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bootMetaMedia,{once:true});
  else bootMetaMedia();
})();
