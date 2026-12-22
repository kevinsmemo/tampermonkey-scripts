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
