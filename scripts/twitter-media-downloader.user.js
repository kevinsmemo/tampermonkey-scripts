// ==UserScript==
// @name         Twitter Media Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      1.2.17
// @description  Download original X/Twitter photos and available MP4 videos, locally and on demand.
// @match        https://x.com/*
// @match        https://www.x.com/*
// @match        https://twitter.com/*
// @match        https://www.twitter.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      cdn.syndication.twimg.com
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @updateURL    https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/twitter-media-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/twitter-media-downloader.user.js
// ==/UserScript==
(() => {
  'use strict';
  const VERSION='1.2.17', CLASS='kevin-xmd', LIMIT=64*1024*1024;
  const TWEET='article[data-testid="tweet"],[data-testid="tweet"][role="article"],article[role="article"],article';
  // Ignore obsolete GIF preferences; only the explicit GIF button converts.
  const prefs=()=>({metadata:true,progress:true,debug:false,...(()=>{
    try{const v=GM_getValue('xmd-settings',{}),out={};for(const k of ['metadata','progress','debug'])if(typeof v[k]==='boolean')out[k]=v[k];return out;}catch(_){return {};}
  })()});
  let settings=prefs();
  const diagnostics=[],cache=new Map(),inflight=new Map(),jobs=new Set();
  function log(stage,status){
    diagnostics.push({time:new Date().toISOString(),stage,status});
    if(diagnostics.length>60)diagnostics.shift();
  }
  // Pure media/identity helpers. No credential, request header, or page
  // network interception. The embed endpoint is first-party and anonymous.
  function identity(raw){
    const m=/^(?:https:\/\/(?:www\.)?(?:x\.com|twitter\.com))?\/(?:([A-Za-z0-9_]{1,15})\/status|i\/(?:web\/)?status)\/(\d{1,25})(?:\/(photo|video)\/(\d{1,2}))?\/?(?:[?#].*)?$/.exec(String(raw||''));
    return m?{user:m[1]?.toLowerCase()==='i'?null:m[1]||null,id:m[2],viewer:m[3]||null,index:m[4]?Number(m[4]):null}:null;
  }
  function photo(raw){
    const m=/^https:\/\/pbs\.twimg\.com\/media\/([A-Za-z0-9_-]+)(?:\.(jpg|jpeg|png|webp|gif))?(?::(?:orig|large|medium|small|thumb|\d+x\d+))?(?:\?([^#]*))?$/i.exec(String(raw||''));
    if(!m)return null;
    const fmt=(m[3]||'').match(/(?:^|&)format=(jpg|jpeg|png|webp|gif)(?:&|$)/i)?.[1]||m[2];
    if(!fmt)return null;
    const ext=fmt.toLowerCase()==='jpeg'?'jpg':fmt.toLowerCase();
    return {key:m[1],url:'https://pbs.twimg.com/media/'+m[1]+'?format='+ext+'&name=orig',ext};
  }
  function posterKey(raw){
    const m=/^https:\/\/pbs\.twimg\.com\/((?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|media)\/[A-Za-z0-9_./-]+?)(?:\.(?:jpg|jpeg|png|webp))?(?::[A-Za-z0-9]+)?(?:\?[^#]*)?$/i.exec(String(raw||''));
    return m?m[1]:null;
  }
  function mp4(raw){
    const m=/^https:\/\/video\.twimg\.com\/(?:[A-Za-z0-9_.%~/-]+)\.mp4(?:\?[^#\s]*)?$/i.exec(String(raw||''));
    return m?String(raw):null;
  }
  function videoKey(raw){
    const u=mp4(raw);if(!u)return null;
    const path=u.split('?')[0];
    return /\/(?:ext_tw_video|amplify_video)\/(\d+)\//.exec(path)?.[1]||/\/tweet_video\/([^/]+)\.mp4$/.exec(path)?.[1]||path;
  }
  function bestVideo(variants){
    if(!Array.isArray(variants))return null;
    return variants.map(v=>({url:mp4(v?.url||v?.src),type:v?.content_type||v?.type,rate:Number(v?.bitrate)||0,
      pixels:(()=>{const m=/\/(\d{2,5})x(\d{2,5})\//.exec(v?.url||v?.src||'');return m?Number(m[1])*Number(m[2]):0;})()}))
      .filter(v=>v.url&&(!v.type||v.type==='video/mp4'))
      .sort((a,b)=>b.rate-a.rate||b.pixels-a.pixels)[0]?.url||null;
  }
  function parseRecord(data,id){
    if(!data||data.__typename==='TweetTombstone'||String(data.id_str||'')!==id.id)return null;
    const user=data.user?.screen_name;
    if(!/^[A-Za-z0-9_]{1,15}$/.test(user||'')||(id.user&&user.toLowerCase()!==id.user.toLowerCase()))return null;
    let list=Array.isArray(data.mediaDetails)&&data.mediaDetails.length?data.mediaDetails:null;
    if(!list&&Array.isArray(data.photos)&&data.photos.length&&!data.video)list=data.photos.map(p=>({type:'photo',media_url_https:p.url}));
    if(!list&&data.video&&!data.photos?.length)list=[{type:'video',media_url_https:data.video.poster,video_info:{variants:data.video.variants}}];
    if(!list)return null;
    const files=[];let missing=0;
    for(const [i,m] of list.entries()){
      if(m?.type==='photo'){
        const p=photo(m.media_url_https);if(p)files.push({...p,type:'photo',position:i+1});else missing++;
      }else if(m?.type==='video'||m?.type==='animated_gif'){
        const url=bestVideo(m.video_info?.variants);
        if(url)files.push({type:m.type,url,ext:'mp4',key:videoKey(url),poster:posterKey(m.media_url_https),position:i+1});else missing++;
      }else missing++;
    }
    return {id:id.id,user,published:iso(data.created_at),caption:typeof data.text==='string'?data.text:null,files,total:list.length,missing};
  }
  function iso(raw){const n=Date.parse(raw||'');return Number.isFinite(n)?new Date(n).toISOString():null;}
  function dateTW(raw){const d=iso(raw);return d?new Date(Date.parse(d)+28800000).toISOString().slice(0,10).replace(/-/g,''):'unknown-date';}
  function hash(s){let h=2166136261;for(const c of String(s||''))h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0).toString(16).padStart(8,'0');}
  function filename(record,file){
    const user=/^[A-Za-z0-9_]{1,15}$/.test(record.user||'')?record.user:'unknown';
    const n=file.position?String(file.position).padStart(2,'0'):'NA-'+hash(file.key||file.url);
    return [dateTW(record.published),'X',user,record.id,n].join('_')+'.'+file.ext;
  }
  function matchFile(record,snap){
    if(!record||!snap)return null;
    const isVideo=f=>f.type==='video'||f.type==='animated_gif';
    const matches=record.files.filter(f=>snap.type==='photo'?f.type==='photo'&&snap.key&&snap.key===f.key:
      isVideo(f)&&((snap.key&&snap.key===f.key)||(snap.poster&&snap.poster===f.poster)));
    if(matches.length===1)return matches[0];
    if(matches.length>1)return null;
    // A sole video can be selected only from the exact complete tweet
    // when a verified video tile (not a generic image) belongs to it.
    if(snap.type==='video'&&snap.verified&&!snap.key&&!snap.poster&&record.total===1&&!record.missing&&record.files.length===1&&isVideo(record.files[0]))return record.files[0];
    return null;
  }
  function request(url,host,type,maxBytes,timeout=18000,signal=null,headers=null){
    return new Promise((resolve,reject)=>{
      let handle,timer,done=false;
      const finish=(err,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',onabort);err?reject(Error(err)):resolve(value);};
      const abort=reason=>{finish(reason);try{handle?.abort();}catch(_){}};
      const onabort=()=>abort('gif-cancelled');
      if(signal?.aborted){onabort();return;}
      signal?.addEventListener('abort',onabort,{once:true});
      try{
        timer=setTimeout(()=>abort('timeout'),timeout);
        handle=GM_xmlhttpRequest({method:'GET',url,anonymous:true,responseType:type,timeout,headers:headers||undefined,
          onprogress:e=>{if(e.loaded>maxBytes||e.lengthComputable&&e.total>maxBytes)abort('size-limit');},
          onload:r=>{
            if(r.status!==200)return finish('http-'+r.status);
            if(!new RegExp('^https://'+host.replace(/\./g,'\\.')+'/').test(r.finalUrl||url))return finish('redirect');
            const body=type==='arraybuffer'?r.response:r.responseText;
            if(!body||(type==='arraybuffer'?body.byteLength:body.length)>maxBytes)return finish('size-limit');
            finish(null,body);
          },onerror:()=>finish('network'),ontimeout:()=>finish('timeout'),onabort:()=>finish('aborted')});
      }catch(_){finish('request-error');}
    });
  }
  // tweet-result now rejects the old token-only URL. The extra query values
  // follow the public embed signature; Origin is the embed host, not a login.
  function syndicationSignature(id){
    let seed=9;
    for(const c of String(id))seed=Math.imul(seed^c.charCodeAt(0),9**9);
    seed^=seed>>>9;
    const rand=()=>{
      let h=seed+=0x6d2b79f5;
      h=Math.imul(h^(h>>>15),h|1);
      h^=h+Math.imul(h^(h>>>7),h|61);
      return ((h^(h>>>14))>>>0)/2**32;
    };
    const byte=()=>Math.floor(rand()*256);
    const range=(lo,hi)=>Number(((byte()*(hi-lo))/255+lo).toFixed(2));
    const params={};
    for(let i=0;i<range(4,10);i++){
      const name=rand().toString(36).slice(2,8);
      const digits=String(Number(id)*byte()).slice(-range(7,15)).split('e')[0]||'-1';
      const reversed=[...digits].reverse().join('').replace(/0/g,'');
      params[name]=(Number(reversed)*Math.PI).toString(36).replace('.','8');
    }
    return params;
  }
  function syndicationURL(id){
    const token=((Number(id)/1e15)*Math.PI).toString(36).replace(/[0.]/g,'');
    const url=new URL('https://cdn.syndication.twimg.com/tweet-result');
    url.searchParams.set('id',id);url.searchParams.set('lang','en');url.searchParams.set('token',token);
    for(const [name,value] of Object.entries(syndicationSignature(id)))url.searchParams.set(name,value);
    return url.toString();
  }
  async function fetchRecord(id){
    const key=id.id+':'+(id.user||'').toLowerCase(),now=Date.now();
    for(const [k,v] of cache)if(v.until<=now)cache.delete(k);
    if(cache.has(key)){if(settings.debug)log('cache','hit');return cache.get(key).record;}
    if(inflight.has(key)){if(settings.debug)log('cache','coalesced');return inflight.get(key);}
    const load=(async()=>{
      try{
        // Public embed token calculation documented by react-tweet; no
        // authentication token or account information is read.
        const raw=await request(syndicationURL(id.id),'cdn.syndication.twimg.com','text',2*1024*1024,18000,null,{Origin:'https://platform.twitter.com'});
        const record=parseRecord(JSON.parse(raw),id);
        if(record?.files.length&&!record.missing){
          if(cache.size>=32)cache.delete(cache.keys().next().value);
          cache.set(key,{record,until:Date.now()+30000});
        }
        log('resolve',record?.files.length?'record':'unavailable');
        return record;
      }catch(e){log('resolve',/^(http-\d+|timeout|size-limit|network|redirect)$/.test(e.message)?e.message:'unavailable');return null;}
    })().finally(()=>inflight.delete(key));
    inflight.set(key,load);return load;
  }

  function xmlText(v) {
    return String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'')
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  }

  function xmpPacket(meta) {
    const fields={Platform:meta.platform,Account:meta.account,PostID:meta.code,PostURL:meta.source,
      PublishedAt:meta.published,MediaOrdinal:meta.ordinal,MediaTotal:meta.total,
      DownloadedAt:meta.downloadedAt,DownloaderVersion:'1.1.1',MediaKind:meta.kind};
    const custom=Object.entries(fields).filter(([,v])=>v!==null&&v!==undefined&&v!=='')
      .map(([k,v])=>'<mmd:'+k+'>'+xmlText(v)+'</mmd:'+k+'>').join('');
    const description=meta.caption?'<dc:description><rdf:Alt><rdf:li xml:lang="x-default">'+xmlText(meta.caption)+'</rdf:li></rdf:Alt></dc:description>':'';
    const creator=meta.account&&meta.account!=='unknown'?'<dc:creator><rdf:Seq><rdf:li>'+xmlText(meta.account)+'</rdf:li></rdf:Seq></dc:creator>':'';
    const source=meta.source?'<dc:source>'+xmlText(meta.source)+'</dc:source>':'';
    return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'+
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:mmd="https://github.com/kevinsmemo/tampermonkey-scripts/ns/twitter/1.0/">'+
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


  function download(url,name){
    return new Promise((resolve,reject)=>{
      try{GM_download({url,name,anonymous:true,saveAs:false,onload:resolve,onerror:reject,ontimeout:reject});}catch(e){reject(e);}
    });
  }
  // Local GIF89a encoder. Adaptive per-frame palettes and bounded LZW.
  // Keep histogram precision and total sampled pixels bounded for browser use.
  const GIF_OUTPUT_LIMIT=96*1024*1024,GIF_INPUT_LIMIT=64*1024*1024;
  const GIF_MAX_SIDE=4096,GIF_MAX_FRAME_PIXELS=4194304,GIF_MAX_TOTAL_PIXELS=160000000;
  let gifJob=null;
  // Read only bounded ISO BMFF box headers and the video track's sample timing.
  // stts + ctts reconstruct presentation order; common elst maps media time to movie time.
  function mp4FrameRate(raw){
    try{
      const v=new DataView(raw),len=v.byteLength;
      let budget=10000;
      function children(start,end){
        const out=[];
        for(let p=start;p<end;){
          if(--budget<0||end-p<8)throw Error('box');
          let size=v.getUint32(p),header=8;
          const type=String.fromCharCode(v.getUint8(p+4),v.getUint8(p+5),v.getUint8(p+6),v.getUint8(p+7));
          if(size===1){if(end-p<16)throw Error('box');size=v.getUint32(p+8)*4294967296+v.getUint32(p+12);header=16;}
          else if(size===0)size=end-p;
          if(!Number.isSafeInteger(size)||size<header||size>end-p)throw Error('box');
          out.push({type,start:p+header,end:p+size});p+=size;
        }
        return out;
      }
      const sub=(b,type)=>b&&children(b.start,b.end).find(x=>x.type===type);
      const root={start:0,end:len},top=children(root.start,root.end),moov=top.find(b=>b.type==='moov');
      if(!moov)return null;
      for(const trak of children(moov.start,moov.end).filter(b=>b.type==='trak')){
        const mdia=sub(trak,'mdia'),handler=sub(mdia,'hdlr'),mdhd=sub(mdia,'mdhd');
        if(!handler||handler.end-handler.start<12||v.getUint32(handler.start+8)!==0x76696465||!mdhd)continue;
        if(mdhd.end-mdhd.start<4)continue;
        const version=v.getUint8(mdhd.start),off=version===0?12:version===1?20:-1;
        if(off<0||mdhd.end-mdhd.start<off+4)continue;
        const scale=v.getUint32(mdhd.start+off),stbl=sub(sub(mdia,'minf'),'stbl'),stts=sub(stbl,'stts');
        if(!scale||!stts||stts.end-stts.start<8||v.getUint8(stts.start)!==0)continue;
        const entries=v.getUint32(stts.start+4);
        if(!entries||entries>100000||entries>(stts.end-stts.start-8)/8)continue;
        let samples=0,ticks=0,delta0=0,constant=true;
        for(let i=0;i<entries;i++){
          const pos=stts.start+8+i*8,n=v.getUint32(pos),delta=v.getUint32(pos+4);
          if(!n||!delta)throw Error('timing');
          if(!i)delta0=delta;else if(delta!==delta0)constant=false;
          samples+=n;ticks+=n*delta;
          if(samples>10000000||!Number.isSafeInteger(ticks))throw Error('timing');
        }
        const fps=samples*scale/ticks;
        if(Number.isFinite(fps)&&fps>=0.1&&fps<=240){
          const timing={fps,constant,samples,duration:ticks/scale};
          // Do not expand large tables or guess fragmented presentation order.
          if(samples<=10000&&!top.some(b=>b.type==='moof')&&!sub(moov,'mvex')){
            try{
              const pts=[];let dts=0;
              for(let i=0;i<entries;i++){
                const p=stts.start+8+i*8,n=v.getUint32(p),delta=v.getUint32(p+4);
                for(let j=0;j<n;j++){pts.push(dts);dts+=delta;}
              }
              const ctts=sub(stbl,'ctts');
              if(ctts){
                if(ctts.end-ctts.start<8)throw Error('ctts');
                const ver=v.getUint8(ctts.start),n=v.getUint32(ctts.start+4);
                if(ver>1||!n||n>(ctts.end-ctts.start-8)/8||n>samples)throw Error('ctts');
                let index=0;
                for(let i=0;i<n;i++){
                  const p=ctts.start+8+i*8,count=v.getUint32(p),offset=ver===1?v.getInt32(p+4):v.getUint32(p+4);
                  if(!count||count>samples-index)throw Error('ctts');
                  for(let j=0;j<count;j++)pts[index++]+=offset;
                }
                if(index!==samples)throw Error('ctts');
              }
              pts.sort((a,b)=>a-b);
              if(pts.some((p,i)=>!Number.isSafeInteger(p)||(i>0&&p<=pts[i-1])))throw Error('pts');
              let start=0,end=ticks;
              const elst=sub(sub(trak,'edts'),'elst');
              if(elst){
                // One normal-speed media edit only; complex/empty edits fall back.
                if(elst.end-elst.start<8||v.getUint32(elst.start+4)!==1)throw Error('elst');
                const ver=v.getUint8(elst.start),p=elst.start+8;
                if(ver>1||elst.end-p<(ver===1?20:12))throw Error('elst');
                const mvhd=sub(moov,'mvhd');
                if(!mvhd||mvhd.end-mvhd.start<4)throw Error('mvhd');
                const mv=v.getUint8(mvhd.start),o=mv===0?12:mv===1?20:-1;
                if(o<0||mvhd.end-mvhd.start<o+4)throw Error('mvhd');
                const movieScale=v.getUint32(mvhd.start+o);
                const seg=ver===1?Number(v.getBigUint64(p)):v.getUint32(p);
                start=ver===1?Number(v.getBigInt64(p+8)):v.getInt32(p+4);
                const rate=v.getUint32(p+(ver===1?16:8));
                if(!movieScale||!Number.isSafeInteger(seg)||!Number.isSafeInteger(start)||start<0||!seg||rate!==0x10000)throw Error('elst');
                end=start+seg*scale/movieScale;
              }else if(ctts&&pts[0]!==0){
                // Without an edit, a nonzero initial composition time is ambiguous.
                throw Error('offset');
              }
              if(!Number.isFinite(end)||end<=start||pts[0]>start||pts[pts.length-1]>=end&&pts[0]>=end)throw Error('range');
              const starts=[0];
              // Clip the first displayed frame at the edit start, and ignore trimmed frames.
              for(const p of pts)if(p>start&&p<end)starts.push((p-start)/scale);
              const duration=(end-start)/scale;
              if(duration>0&&duration<=30.1&&starts[starts.length-1]<duration)timing.presentation={starts,duration};
            }catch(_){/* Unsupported presentation mapping: retain cadence fallback. */}
          }
          return timing;
        }
      }
    }catch(_){/* Unsupported, fragmented or malformed MP4: use bounded fallback. */}
    return null;
  }
  function gifPlan(width,height,duration,timing=null){
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
       !Number.isFinite(duration)||duration<=0||duration>30)throw Error('gif-duration-or-size');
    const fps=timing&&Number.isFinite(timing.fps)&&timing.fps>=0.1&&timing.fps<=240?timing.fps:12;
    // Keep the frame/pixel budget; favor native cadence for short animations.
    // Only trust sample count for a constant-rate track matching browser duration.
    const exact=timing?.constant&&Math.abs(timing.duration-duration)<=Math.min(0.02,0.25/fps)&&
      Number.isSafeInteger(timing.samples)&&timing.samples>0&&Math.abs(timing.samples-duration*fps)<0.51;
    const limit=Math.max(1,Math.min(240,Math.floor(duration*30+1e-6)||1));
    let count=Math.max(1,Math.min(limit,exact?timing.samples:Math.round(duration*fps))),frames=null;
    const presentation=timing?.presentation;
    // Preserve the original display intervals when the GIF timing and resource
    // budget can represent them. Round cumulative boundaries, not each delay.
    if(presentation&&Math.abs(presentation.duration-duration)<=0.015&&
       presentation.starts.length<=limit&&presentation.starts.length>0){
      const starts=presentation.starts,ends=[...starts.slice(1),duration];
      const candidate=starts.map((start,i)=>({start,end:ends[i]}));
      if(candidate.every(f=>f.start>=0&&f.end>f.start&&Math.round(f.end*100)-Math.round(f.start*100)>=2)){
        frames=candidate;count=frames.length;
      }
    }
    // Never silently resize a GIF in quality-first mode. Reject before allocating
    // the canvas if source dimensions or total work exceed safe local limits.
    if(width>GIF_MAX_SIDE||height>GIF_MAX_SIDE||width*height>GIF_MAX_FRAME_PIXELS||
       width*height*count>GIF_MAX_TOTAL_PIXELS)throw Error('gif-resolution-limit');
    return {width,height,count,duration,frames};
  }
  function gifTarget(plan,i){
    const frame=plan.frames?.[i];
    return frame?(frame.start+frame.end)/2:(i+.5)*plan.duration/plan.count;
  }
  function gifDelay(plan,i){
    const frame=plan.frames?.[i];
    if(frame)return Math.round(frame.end*100)-Math.round(frame.start*100);
    const total=Math.max(plan.count*2,Math.round(plan.duration*100));
    return Math.round(total*(i+1)/plan.count)-Math.round(total*i/plan.count);
  }
  // Reuse a preceding palette only when it improves temporal fidelity without
  // increasing the current frame's measured weighted RGB error.
  function gifTemporalChoice(rgba,current,previous,alternate){
    if(!previous||!alternate||previous.rgba.length!==rgba.length||
       previous.indices.length!==current.indices.length)return current;
    let currentError=0,alternateError=0,currentTemporal=0,alternateTemporal=0,stable=0;
    for(let j=0,i=0;j<current.indices.length;j++,i+=4){
      const a=current.indices[j]*3,b=alternate.indices[j]*3,p=previous.indices[j]*3;
      const dr=rgba[i]-previous.rgba[i],dg=rgba[i+1]-previous.rgba[i+1],db=rgba[i+2]-previous.rgba[i+2];
      const quiet=Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db))<=4;
      if(quiet)stable++;
      for(let c=0;c<3;c++){
        const weight=c===0?2:c===1?4:1,src=rgba[i+c];
        const x=current.palette[a+c]-src,y=alternate.palette[b+c]-src;
        currentError+=weight*x*x;alternateError+=weight*y*y;
        if(quiet){
          const before=previous.palette[p+c]-previous.rgba[i+c];
          currentTemporal+=weight*(x-before)**2;
          alternateTemporal+=weight*(y-before)**2;
        }
      }
    }
    return stable>=current.indices.length*.25&&alternateError<=currentError&&
      currentTemporal>0&&alternateTemporal<currentTemporal*.95?alternate:current;
  }
  function gifQuantize(rgba,previous=null){
    if(!rgba.length||rgba.length%4)throw Error('gif-empty');
    const n=rgba.length/4,indices=new Uint8Array(n),palette=new Uint8Array(768);
    // Exact palette when the frame already has at most 256 distinct colors.
    const exact=new Map();let overflow=false;
    for(let i=0,j=0;i<rgba.length;i+=4,j++){
      const key=(rgba[i]<<16)|(rgba[i+1]<<8)|rgba[i+2];
      let index=exact.get(key);
      if(index===undefined){
        index=exact.size;if(index===256){overflow=true;break;}
        exact.set(key,index);palette.set(rgba.subarray(i,i+3),index*3);
      }
      indices[j]=index;
    }
    if(!overflow)return {palette,indices,colors:exact.size};
    // Weighted median cut over 5-bit RGB bins; palette entries are means
    // of original 8-bit values, not the coarse histogram coordinates.
    const counts=new Uint32Array(32768),rs=new Uint32Array(32768),gs=new Uint32Array(32768),bs=new Uint32Array(32768);
    const keyOf=(r,g,b)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);
    for(let i=0;i<rgba.length;i+=4){
      const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=keyOf(r,g,b);
      counts[k]++;rs[k]+=r;gs[k]+=g;bs[k]+=b;
    }
    const bins=[];
    for(let k=0;k<counts.length;k++)if(counts[k])bins.push({k,n:counts[k],r:rs[k]/counts[k],g:gs[k]/counts[k],b:bs[k]/counts[k]});
    function box(items){
      let n=0,r0=255,g0=255,b0=255,r1=0,g1=0,b1=0;
      for(const p of items){n+=p.n;r0=Math.min(r0,p.r);r1=Math.max(r1,p.r);g0=Math.min(g0,p.g);g1=Math.max(g1,p.g);b0=Math.min(b0,p.b);b1=Math.max(b1,p.b);}
      const ranges=[r1-r0,g1-g0,b1-b0],max=Math.max(...ranges);
      return {items,n,axis:['r','g','b'][ranges.indexOf(max)],score:items.length>1?n*max*max:0};
    }
    const boxes=[box(bins)];
    while(boxes.length<256){
      let best=-1,score=0;
      for(let i=0;i<boxes.length;i++)if(boxes[i].score>score){best=i;score=boxes[i].score;}
      if(best<0)break;
      const {items,n,axis}=boxes[best];
      items.sort((a,b)=>a[axis]-b[axis]||a.k-b.k);
      let split=0,sum=0;
      while(split<items.length-1&&sum<n/2)sum+=items[split++].n;
      split=Math.max(1,Math.min(items.length-1,split));
      boxes[best]=box(items.slice(0,split));boxes.push(box(items.slice(split)));
    }
    for(let i=0;i<boxes.length;i++){
      let r=0,g=0,b=0;
      for(const p of boxes[i].items){r+=p.r*p.n;g+=p.g*p.n;b+=p.b*p.n;}
      const n=boxes[i].n;
      palette[i*3]=Math.round(r/n);palette[i*3+1]=Math.round(g/n);palette[i*3+2]=Math.round(b/n);
    }
    // Refine the initial palette against a finer 6-bit histogram when its
    // occupied-bin count is bounded. Dense frames retain the 5-bit histogram.
    // Each Lloyd iteration minimizes weighted squared RGB error for these bins.
    const fineKey=(r,g,b)=>((r>>2)<<12)|((g>>2)<<6)|(b>>2);
    const fc=new Uint32Array(262144),fr=new Uint32Array(262144),fg=new Uint32Array(262144),fb=new Uint32Array(262144),used=[];
    let fine=true;
    for(let i=0;i<rgba.length;i+=4){
      const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=fineKey(r,g,b);
      if(fc[k]===0){used.push(k);if(used.length>32768){fine=false;break;}}
      fc[k]++;fr[k]+=r;fg[k]+=g;fb[k]+=b;
    }
    const points=fine?used.map(k=>({k,n:fc[k],r:fr[k]/fc[k],g:fg[k]/fc[k],b:fb[k]/fc[k]})):bins;
    const map=new Uint8Array(fine?262144:32768),colors=boxes.length;
    function assign(){
      for(const p of points){
        let best=0,dist=Infinity;
        for(let i=0;i<colors;i++){
          const dr=p.r-palette[i*3],dg=p.g-palette[i*3+1],db=p.b-palette[i*3+2];
          const delta=2*dr*dr+4*dg*dg+db*db;
          if(delta<dist){dist=delta;best=i;}
        }
        map[p.k]=best;
      }
    }
    assign();
    const sums=new Float64Array(colors*4);
    for(const p of points){
      const j=map[p.k]*4;sums[j]+=p.n;sums[j+1]+=p.r*p.n;sums[j+2]+=p.g*p.n;sums[j+3]+=p.b*p.n;
    }
    for(let i=0;i<colors;i++){
      const j=i*4,n=sums[j];
      if(n){palette[i*3]=Math.round(sums[j+1]/n);palette[i*3+1]=Math.round(sums[j+2]/n);palette[i*3+2]=Math.round(sums[j+3]/n);}
    }
    assign();
    const key=fine?fineKey:keyOf;
    // A bounded exact RGB lookup avoids forcing distinct colors within a
    // histogram bin to the same palette entry. Dense scenes keep the bin map.
    const rgb=(r,g,b)=>(r<<16)|(g<<8)|b;
    const distinct=new Map();let exactLookup=true;
    for(let i=0;i<rgba.length;i+=4){
      const k=rgb(rgba[i],rgba[i+1],rgba[i+2]);
      if(!distinct.has(k)){
        if(distinct.size===32768){exactLookup=false;distinct.clear();break;}
        distinct.set(k,0);
      }
    }
    function nearest(r,g,b,pal,count){
      let best=0,error=Infinity;
      for(let i=0;i<count;i++){
        const dr=r-pal[i*3],dg=g-pal[i*3+1],db=b-pal[i*3+2],e=2*dr*dr+4*dg*dg+db*db;
        if(e<error){error=e;best=i;}
      }
      return best;
    }
    if(exactLookup){
      for(const k of distinct.keys())distinct.set(k,nearest(k>>16,(k>>8)&255,k&255,palette,colors));
      for(let i=0,j=0;i<rgba.length;i+=4,j++)indices[j]=distinct.get(rgb(rgba[i],rgba[i+1],rgba[i+2]));
    }else{
      for(let i=0,j=0;i<rgba.length;i+=4,j++)indices[j]=map[key(rgba[i],rgba[i+1],rgba[i+2])];
    }
    const current={palette,indices,colors};
    if(!previous||previous.rgba.length!==rgba.length||!Number.isInteger(previous.colors)||previous.colors<1||previous.colors>256)return current;
    // Avoid a second palette pass after scene changes. The final decision
    // still evaluates every pixel, not just this inexpensive preflight.
    let comparable=0,quiet=0;
    for(let i=0;i<rgba.length;i+=128){
      comparable++;
      if(Math.max(Math.abs(rgba[i]-previous.rgba[i]),Math.abs(rgba[i+1]-previous.rgba[i+1]),Math.abs(rgba[i+2]-previous.rgba[i+2]))<=4)quiet++;
    }
    if(quiet<comparable*.25)return current;
    const altIndices=new Uint8Array(n),altPalette=previous.palette;
    if(exactLookup){
      for(const k of distinct.keys())distinct.set(k,nearest(k>>16,(k>>8)&255,k&255,altPalette,previous.colors));
      for(let i=0,j=0;i<rgba.length;i+=4,j++)altIndices[j]=distinct.get(rgb(rgba[i],rgba[i+1],rgba[i+2]));
    }else{
      for(const p of points)map[p.k]=nearest(p.r,p.g,p.b,altPalette,previous.colors);
      for(let i=0,j=0;i<rgba.length;i+=4,j++)altIndices[j]=map[key(rgba[i],rgba[i+1],rgba[i+2])];
    }
    return gifTemporalChoice(rgba,current,previous,{palette:altPalette,indices:altIndices,colors:previous.colors});
  }
  // GIF LZW uses 9–12-bit codes, growing after the decoder catches up.
  function gifLZW(pixels){
    if(!pixels.length)throw Error('gif-empty');
    const bytes=new Uint8Array(Math.ceil((pixels.length*2+3)*12/8));
    let size=0,bits=0,acc=0,next=258,width=9,dict=new Map();
    const emit=code=>{acc|=code<<bits;bits+=width;while(bits>=8){bytes[size++]=acc&255;acc>>>=8;bits-=8;}};
    emit(256);let prefix=pixels[0];
    for(let i=1;i<pixels.length;i++){
      const value=pixels[i],key=(prefix<<8)|value,found=dict.get(key);
      if(found!==undefined){prefix=found;continue;}
      emit(prefix);
      if(next===(1<<width)&&width<12)width++;
      if(next<4096)dict.set(key,next++);
      else{emit(256);dict.clear();next=258;width=9;}
      prefix=value;
    }
    emit(prefix);if(next===(1<<width)&&width<12)width++;emit(257);if(bits)bytes[size++]=acc&255;
    return bytes.slice(0,size);
  }
  function gifBlocks(bytes){
    const result=new Uint8Array(bytes.length+Math.ceil(bytes.length/255)+1);
    let n=0;
    for(let i=0;i<bytes.length;i+=255){const block=bytes.subarray(i,i+255);result[n++]=block.length;result.set(block,n);n+=block.length;}
    result[n]=0;return result;
  }
  function gifHeader(w,h){
    const word=n=>[n&255,n>>8];
    return [Uint8Array.from([71,73,70,56,57,97,...word(w),...word(h),0x70,0,0]),
      Uint8Array.from([0x21,0xff,11,78,69,84,83,67,65,80,69,50,46,48,3,1,0,0,0])];
  }
  // w/h/left/top describe the frame rectangle; disposal 1 keeps earlier pixels under it.
  function gifFrame(w,h,delay,indices,palette,left=0,top=0,transparent=-1){
    if(indices.length!==w*h||palette.length!==768||!(transparent>=-1&&transparent<256))throw Error('gif-frame-size');
    const word=n=>[n&255,n>>8],t=transparent>=0;
    return [Uint8Array.from([0x21,0xf9,4,t?5:4,...word(delay),t?transparent:0,0,0x2c,...word(left),...word(top),...word(w),...word(h),0x87]),palette,Uint8Array.of(8),
      gifBlocks(gifLZW(indices))];
  }
  // Delta frame: same quantized image, smaller encoding. A pixel is left transparent only
  // when its quantized RGB equals the RGB already displayed, so every composited frame is
  // pixel-identical to a full frame. Encoding is cropped to the changed rectangle.
  function gifDelta(w,h,indices,palette,previous){
    const pi=previous?.indices,pp=previous?.palette;
    if(!pi||!pp||pi.length!==indices.length||pp.length!==768)return null;
    const changed=new Uint8Array(indices.length);
    let x0=w,y0=h,x1=-1,y1=-1;
    for(let y=0,j=0;y<h;y++)for(let x=0;x<w;x++,j++){
      const a=indices[j]*3,b=pi[j]*3;
      if(palette[a]!==pp[b]||palette[a+1]!==pp[b+1]||palette[a+2]!==pp[b+2]){
        changed[j]=1;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
      }
    }
    // Identical frame: keep its delay with one transparent pixel instead of merging frames.
    if(x1<0){x0=y0=x1=y1=0;}
    const rw=x1-x0+1,rh=y1-y0+1,out=new Uint8Array(rw*rh),used=new Uint8Array(256);
    for(let y=y0;y<=y1;y++)for(let x=x0,j=y*w+x0;x<=x1;x++,j++)if(changed[j])used[indices[j]]=1;
    // Without a free palette slot, unchanged pixels keep their (identical-colour) index.
    const transparent=used.indexOf(0);
    for(let y=y0,k=0;y<=y1;y++)for(let x=x0,j=y*w+x0;x<=x1;x++,j++,k++)out[k]=changed[j]||transparent<0?indices[j]:transparent;
    return {left:x0,top:y0,width:rw,height:rh,indices:out,transparent};
  }
  // The worker uses exactly the same local encoder functions as the fallback.
  // No external code, fetch, or page-supplied source is involved.
  function gifEncodeFrame(rgba,w,h,delay,previous){
    const quantized=gifQuantize(rgba,previous),d=gifDelta(w,h,quantized.indices,quantized.palette,previous);
    const parts=d?gifFrame(d.width,d.height,delay,d.indices,quantized.palette,d.left,d.top,d.transparent):
      gifFrame(w,h,delay,quantized.indices,quantized.palette);
    return {previous:{...quantized,rgba},parts};
  }
  function gifWorkerSource(){
    const functions=[gifTemporalChoice,gifQuantize,gifLZW,gifBlocks,gifFrame,gifDelta,gifEncodeFrame];
    return "'use strict';\n"+functions.map(fn=>fn.toString()).join('\n')+
      "\nlet previous=null; self.onmessage=function(event){"+
      "try{const {buffer,w,h,delay}=event.data;"+
      "const result=gifEncodeFrame(new Uint8ClampedArray(buffer),w,h,delay,previous);"+
      "previous=result.previous;const parts=result.parts;"+
      // Keep palette ownership in the worker for temporal reuse.
      "self.postMessage({parts},parts.filter((p,i)=>i!==1).map(p=>p.buffer));"+
      // Encoder faults are reported as encode errors, never as startup failures.
      "}catch(e){self.postMessage({error:/^gif-(?:empty|frame-size)$/.test(e&&e.message)?e.message:'gif-encode'});}};"+
      // Handshake: proves the script was allowed to load and run before any frame is transferred.
      "\nself.postMessage({ready:true});";
  }
  // Startup is separate from encoding: a silent worker (blocked or stalled without an
  // error event) must fall back quickly instead of consuming the 180 s conversion budget.
  const GIF_WORKER_START_MS=5000;
  function createGifWorker(signal,deadline,startMs=GIF_WORKER_START_MS){
    if(typeof Worker!=='function'||typeof Blob!=='function'||typeof URL==='undefined'||typeof URL.createObjectURL!=='function'||signal.aborted)return null;
    let worker,url;
    try{
      url=URL.createObjectURL(new Blob([gifWorkerSource()],{type:'text/javascript'}));
      worker=new Worker(url);
    }catch(_){if(url)URL.revokeObjectURL(url);return null;}
    let pending=null,closed=false,started=false,startTimer=null,settleReady;
    const ready=new Promise((resolve,reject)=>{settleReady=(err)=>{clearTimeout(startTimer);startTimer=null;err?reject(Error(err)):resolve();};});
    ready.catch(()=>{});
    function close(reason='gif-cancelled'){
      if(closed)return;
      closed=true;signal.removeEventListener('abort',abort);
      worker.onmessage=worker.onerror=worker.onmessageerror=null;
      worker.terminate();URL.revokeObjectURL(url);
      if(!started)settleReady(reason==='gif-cancelled'||reason==='gif-timeout'?reason:'gif-worker-start');
      if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(Error(reason));}
    }
    const abort=()=>close();
    signal.addEventListener('abort',abort,{once:true});
    const fail=()=>close(started?'gif-worker':'gif-worker-start');
    worker.onerror=e=>{e.preventDefault?.();fail();};
    worker.onmessageerror=fail;
    worker.onmessage=e=>{
      const data=e.data;
      if(!started){
        if(data?.ready===true){started=true;settleReady();}else fail();
        return;
      }
      if(!pending)return;
      if(typeof data?.error==='string'){close(/^gif-(?:empty|frame-size|encode)$/.test(data.error)?data.error:'gif-encode');return;}
      const parts=data?.parts;
      if(!Array.isArray(parts)||parts.length!==4||parts.some(p=>!(p instanceof Uint8Array))){
        close('gif-worker');return;
      }
      const p=pending;pending=null;clearTimeout(p.timer);p.resolve(parts);
    };
    startTimer=setTimeout(()=>close('gif-worker-start'),Math.max(0,Math.min(startMs,deadline-Date.now())));
    function encode(rgba,w,h,delay){
      if(closed||signal.aborted)return Promise.reject(Error(signal.aborted?'gif-cancelled':'gif-worker'));
      if(!started||pending)return Promise.reject(Error('gif-worker'));
      const remaining=deadline-Date.now();
      if(remaining<=0){close('gif-timeout');return Promise.reject(Error('gif-timeout'));}
      return new Promise((resolve,reject)=>{
        pending={resolve,reject,timer:setTimeout(()=>close('gif-timeout'),remaining)};
        try{
          const buffer=rgba.byteOffset===0&&rgba.byteLength===rgba.buffer.byteLength?rgba.buffer:rgba.slice().buffer;
          worker.postMessage({buffer,w,h,delay},[buffer]);
        }catch(_){close('gif-worker');}
      });
    }
    return {ready,encode,close};
  }
  function waitVideo(video,event,ready,action,deadline,signal){
    return new Promise((resolve,reject)=>{
      let timer,finished=false;
      const finish=err=>{if(finished)return;finished=true;clearTimeout(timer);signal.removeEventListener('abort',onabort);video.removeEventListener(event,onready);video.removeEventListener('error',onerror);err?reject(Error(err)):resolve();};
      const onready=()=>{if(ready())finish();};
      const onerror=()=>finish('gif-decode');
      const onabort=()=>finish('gif-cancelled');
      if(signal.aborted){onabort();return;}
      const remaining=Math.min(10000,deadline-Date.now());
      if(remaining<=0){reject(Error('gif-timeout'));return;}
      signal.addEventListener('abort',onabort,{once:true});video.addEventListener(event,onready);video.addEventListener('error',onerror);
      timer=setTimeout(()=>finish('gif-timeout'),remaining);
      try{action?.();if(ready())finish();}catch(_){finish('gif-decode');}
    });
  }
  async function convertGif(raw,signal,isConnected=()=>true){
    const deadline=Date.now()+180000;
    const url=URL.createObjectURL(new Blob([raw],{type:'video/mp4'}));
    const video=document.createElement('video'),canvas=document.createElement('canvas');
    video.muted=true;video.playsInline=true;video.preload='auto';
    let encoder=null;
    try{
      await waitVideo(video,'loadeddata',()=>video.readyState>=2,()=>{video.src=url;video.load();},deadline,signal);
      const plan=gifPlan(video.videoWidth,video.videoHeight,video.duration,mp4FrameRate(raw));
      canvas.width=plan.width;canvas.height=plan.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
      if(!ctx)throw Error('gif-canvas');
      const parts=gifHeader(plan.width,plan.height);let size=parts.reduce((n,p)=>n+p.length,0),previous=null;
      encoder=createGifWorker(signal,deadline);
      if(encoder){
        try{await encoder.ready;}
        catch(e){
          // Only a worker that never became ready falls back; no frame has been transferred yet.
          // Errors after the handshake are reported, so temporal palette state is never lost silently.
          if(signal.aborted||e.message!=='gif-worker-start')throw e;
          encoder.close();encoder=null;log('gif','worker-fallback');notify('GIF 改用相容模式轉檔');
        }
      }
      log('gif',encoder?'worker':'main-thread');
      for(let i=0;i<plan.count;i++){
        if(signal.aborted||!isConnected())throw Error('gif-cancelled');
        if(Date.now()>deadline)throw Error('gif-timeout');
        const target=gifTarget(plan,i);
        await waitVideo(video,'seeked',()=>!video.seeking&&video.readyState>=2&&Math.abs(video.currentTime-target)<.002,()=>{video.currentTime=target;},deadline,signal);
        ctx.drawImage(video,0,0,plan.width,plan.height);
        let frame;
        const delay=gifDelay(plan,i);
        const rgba=ctx.getImageData(0,0,plan.width,plan.height).data;
        if(encoder)frame=await encoder.encode(rgba,plan.width,plan.height,delay);
        else{
          const result=gifEncodeFrame(rgba,plan.width,plan.height,delay,previous);
          previous=result.previous;frame=result.parts;
        }
        if(signal.aborted||!isConnected())throw Error('gif-cancelled');
        for(const p of frame){size+=p.length;if(size>GIF_OUTPUT_LIMIT)throw Error('gif-output-limit');parts.push(p);}
        if(i%8===0||i===plan.count-1)notify('GIF 轉檔中 '+(i+1)+' / '+plan.count);
        await new Promise(r=>setTimeout(r,0));
      }
      if(signal.aborted||!isConnected())throw Error('gif-cancelled');
      parts.push(Uint8Array.of(0x3b));
      return new Blob(parts,{type:'image/gif'});
    }finally{
      encoder?.close();video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);canvas.width=0;canvas.height=0;
    }
  }
  async function save(record,file){
    const name=filename(record,file);
    if(settings.metadata&&['jpg','png','mp4'].includes(file.ext)){
      let blob=null;
      try{
        const host=file.ext==='mp4'?'video.twimg.com':'pbs.twimg.com';
        const raw=await request(file.url,host,'arraybuffer',LIMIT,25000);
        const packet=xmpPacket({platform:'X',account:record.user,code:record.id,source:'https://x.com/'+(record.user||'i/web')+'/status/'+record.id,
          published:record.published,caption:record.caption,ordinal:file.position,total:record.total,
          downloadedAt:new Date().toISOString(),kind:file.type});
        const result=xmpEmbed(new Uint8Array(raw),packet,true);
        if(result?.parts&&result.ext==='.'+file.ext)blob=new Blob(result.parts,{type:result.mime});
      }catch(_){log('metadata','original-fallback');}
      if(blob){try{await download(blob,name);log('metadata','embedded');return true;}catch(_){log('metadata','save-fallback');}}
    }
    await download(file.url,name);return false;
  }
  // DOM ownership is based on the timestamp permalink and local media
  // link. Do not resolve quoted posts through the parent tweet.
  function uniqueIdentity(ids){
    const map=new Map(ids.filter(Boolean).map(id=>[id.id,id]));
    return map.size===1?[...map.values()][0]:null;
  }
  function withinQuote(node,card){
    for(let p=node;p&&p!==card;p=p.parentElement){
      if(p.matches('[data-testid="quoteTweet"],[data-testid="quotedTweet"],[data-slot="embedded-tweet-frame"]'))return true;
      if(p!==card&&p.matches(TWEET)&&card.contains(p))return true;
      if(p.matches('[role="link"]')&&p.querySelector('[data-testid="tweetText"]')&&p.querySelector('a[href*="/status/"]'))return true;
    }
    return false;
  }
  function actionBar(card){
    const reply='[data-testid="reply"],button[aria-label*="回覆"],button[aria-label*="Reply" i],button[aria-label*="Replies" i]';
    const groups=[...card.querySelectorAll('[role="group"]')].filter(n=>n.closest(TWEET)===card&&!withinQuote(n,card)&&n.querySelector(reply));
    if(groups.length===1)return groups[0];
    if(groups.length>1)return groups.find(g=>g.querySelector('a[href*="/analytics"]'))||null;
    return null;
  }
  function inMediaChrome(node,card){
    // Only the player and GIF overlay count as media chrome. New X cards
    // wrap the video, timestamp, and Views permalink in one column, so an
    // ancestor that merely contains a video is still this post's own link.
    for(let p=node;p&&p!==card;p=p.parentElement){
      if(p.matches('video,[data-press-control],[data-testid="tweetPhoto"],[data-testid="videoPlayer"],[data-testid="videoComponent"],[data-testid="videoPlayerContainer"]'))return true;
    }
    return false;
  }
  function preferredIdentity(ids){
    const unique=uniqueIdentity(ids);if(unique)return unique;
    const counts=new Map();
    for(const id of ids.filter(Boolean))counts.set(id.id,(counts.get(id.id)||0)+1);
    let best=null,bestCount=0,tied=false;
    for(const [id,count] of counts){
      if(count>bestCount){best=id;bestCount=count;tied=false;}
      else if(count===bestCount)tied=true;
    }
    return !tied&&best?ids.find(id=>id.id===best):null;
  }
  function cardIdentity(card){
    const bar=actionBar(card);
    // The analytics link belongs to the outer action row, even if a quote
    // contributes its own timestamp and permalink to this article.
    if(bar){
      const ids=[...bar.querySelectorAll('a[href*="/analytics"]')].map(a=>identity(a.href.replace(/\/analytics\/?(?:[?#].*)?$/,'')));
      const id=uniqueIdentity(ids);if(id)return id;
    }
    const times=[...card.querySelectorAll('time')].filter(t=>t.closest(TWEET)===card&&!withinQuote(t,card))
      .map(t=>identity(t.closest('a[href]')?.href)).filter(id=>id&&!id.viewer);
    const timed=uniqueIdentity(times);if(timed)return timed;
    if(times.length)return preferredIdentity(times);
    // New X cards use timestamp and Views permalinks, and reused GIFs add a
    // foreign /status/ source label. Identify the card by its own permalink
    // and keep going when a second status ID is present.
    const links=[...card.querySelectorAll('a[href*="/status/"]')].filter(n=>n.closest(TWEET)===card&&!withinQuote(n,card)&&!inMediaChrome(n,card))
      .map(n=>identity(n.href)).filter(id=>id&&!id.viewer);
    return preferredIdentity(links);
  }
  function tileOwned(tile,card,id){
    if(tile.closest(TWEET)!==card||withinQuote(tile,card))return false;
    for(let p=tile;p&&p!==card;p=p.parentElement){
      const link=p.matches('a[href]')&&identity(p.href);
      // Reused GIFs and videos keep the original post's /video/ or /photo/
      // permalink. Quoted media is already excluded by withinQuote.
      if(link&&link.id!==id.id&&!link.viewer)return false;
      if(p.matches('[role="link"]')){
        const links=[...p.querySelectorAll('a[href*="/status/"]')].map(a=>identity(a.href)).filter(Boolean);
        // A local media wrapper may be role=link without any anchor.
        // Reject explicit conflicting post links, not absent links.
        if(links.some(x=>x.id!==id.id&&!x.viewer))return false;
      }
    }
    return true;
  }
  function gifFromThumb(raw,verified){
    const poster=posterKey(raw),m=/^tweet_video_thumb\/([A-Za-z0-9_-]+)/i.exec(poster||'');
    return m?{type:'video',key:m[1],poster,url:'https://video.twimg.com/tweet_video/'+m[1]+'.mp4',verified}:null;
  }
  function snapshot(tile,verified){
    const v=tile.matches('video')?tile:tile.querySelector('video');
    const player=!!v||tile.matches('[data-testid="videoPlayer"],[data-testid="videoComponent"],[data-testid="videoPlayerContainer"]')||!!tile.querySelector('[data-testid="videoPlayer"],[data-testid="videoComponent"],[data-testid="videoPlayerContainer"]')||
      /^(影片縮圖|视频缩略图|video thumbnail)$/i.test(tile.matches('img')?tile.alt:tile.querySelector('img')?.alt||'');
    const img=tile.matches('img')?tile:tile.querySelector('img[src*="pbs.twimg.com/"]');
    if(player){
      const direct=mp4(v?.currentSrc)||mp4(v?.src)||mp4(v?.querySelector('source')?.src);
      const poster=posterKey(v?.poster)||posterKey(img?.currentSrc||img?.src);
      const gif=gifFromThumb(v?.poster||img?.currentSrc||img?.src,verified);
      return {type:'video',key:videoKey(direct)||gif?.key||null,poster:poster||gif?.poster||null,url:direct||gif?.url||null,verified};
    }
    if(!img||!img.complete||!img.naturalWidth)return null;
    const gif=gifFromThumb(img.currentSrc||img.src,verified);if(gif)return gif;
    const p=photo(img.currentSrc||img.src);
    return p?{...p,type:'photo',verified}:null;
  }
  function mediaTiles(root,owned){
    const selector='[data-testid="tweetPhoto"],[data-testid="videoPlayer"],[data-testid="videoComponent"],[data-testid="videoPlayerContainer"],a[href*="/photo/"],a[href*="/video/"],video,img[src*="pbs.twimg.com/media/"],img[src*="pbs.twimg.com/ext_tw_video_thumb/"],img[src*="pbs.twimg.com/amplify_video_thumb/"],img[src*="pbs.twimg.com/tweet_video_thumb/"]';
    const all=[...root.querySelectorAll(selector)].filter(t=>owned(t)&&snapshot(t,true));
    // Prefer the actual photo link/player wrapper, not its inner image.
    return all.filter(t=>!all.some(p=>p!==t&&p.contains(t)));
  }
  function quotedRoot(card){
    return card.querySelector('[data-testid="quoteTweet"],[data-testid="quotedTweet"],[data-slot="embedded-tweet-frame"]')
      ||[...card.querySelectorAll('article,[role="link"]')].find(n=>n!==card&&card.contains(n)&&withinQuote(n,card)&&(n.matches('article')||n.querySelector('[data-testid="tweetText"]')))
      ||null;
  }
  function tiles(card,id){
    const own=mediaTiles(card,t=>tileOwned(t,card,id));
    if(own.length)return own;
    const quote=quotedRoot(card);
    return quote?mediaTiles(quote,t=>quote.contains(t)&&snapshot(t,true)):[];
  }
  function visibleArea(tile){
    const r=tile.getBoundingClientRect();
    return Math.max(0,Math.min(r.right,innerWidth)-Math.max(r.left,0))*Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0));
  }
  function visibleTile(card,id){
    const media=tiles(card,id);if(!media.length)return null;
    return media.slice().sort((a,b)=>visibleArea(b)-visibleArea(a)||0)[0];
  }
  function timelineSnaps(card,id){
    const media=tiles(card,id),current=visibleTile(card,id);
    const ordered=current?[current,...media.filter(t=>t!==current)]:media;
    return ordered.map(t=>snapshot(t,tileOwned(t,card,id))).filter(Boolean);
  }
  function sameBox(a,b){
    return Math.abs(a.left-b.left)<4&&Math.abs(a.top-b.top)<4&&Math.abs(a.right-b.right)<4&&Math.abs(a.bottom-b.bottom)<4;
  }
  function hostFor(tile,limit){
    const r=tile.getBoundingClientRect();
    if(r.width<80||r.height<70)return null;
    // Use an existing positioned single-media wrapper only; never modify
    // site's CSS, reparent its media, or use a scrolling floating portal.
    for(let n=tile,d=0;n&&n!==limit&&d<8;n=n.parentElement,d++){
      if(!n.matches('div,span,figure,a')||!sameBox(r,n.getBoundingClientRect()))continue;
      const st=getComputedStyle(n);
      if(st.position!=='static'&&st.display!=='contents'&&st.display!=='inline')return n;
    }
    return null;
  }
  function domRecord(id,card,snaps){
    const files=[],seen=new Set();
    for(const snap of snaps){
      if(!snap?.verified||!snap.url||!snap.key||seen.has(snap.key))continue;
      seen.add(snap.key);files.push({type:snap.type,url:snap.url,ext:snap.type==='video'?'mp4':snap.ext,key:snap.key,position:null});
    }
    const time=card&&[...card.querySelectorAll('time[datetime]')].find(t=>identity(t.closest('a[href]')?.href)?.id===id.id);
    const textNode=card&&[...card.querySelectorAll('[data-testid="tweetText"]')].find(t=>tileOwned(t,card,id));
    return {id:id.id,user:id.user,published:iso(time?.dateTime),caption:textNode?.innerText||null,
      files,total:null,missing:true};
  }
  let notice=null,noticeTimer=null;
  function notify(msg){
    if(!settings.progress)return;
    if(!notice){notice=document.createElement('div');notice.className=CLASS+'-notice';notice.setAttribute('role','status');}
    if(!notice.isConnected)document.body.appendChild(notice);
    notice.textContent=msg;clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>notice?.remove(),4000);
  }
  // X's GIF CDN paths are positive local hints. Unknown video tiles may offer
  // the explicit button, but conversion requires exact animated_gif identity.
  function gifSource(snap){
    return !!(snap?.verified&&snap.type==='video'&&mp4(snap.url)&&/^https:\/\/video\.twimg\.com\/tweet_video\//i.test(snap.url));
  }
  function gifButtonFor(snap){
    if(!snap?.verified||snap.type!=='video')return false;
    if(gifSource(snap)||/^tweet_video_thumb\//i.test(snap.poster||''))return true;
    if(/^https:\/\/video\.twimg\.com\/(?:ext_tw_video|amplify_video)\//i.test(snap.url||'')||
       /^(?:ext_tw_video_thumb|amplify_video_thumb)\//i.test(snap.poster||''))return false;
    return true;
  }
  function gifFile(record,snap){
    const exact=matchFile(record,snap);
    if(exact)return exact.type==='animated_gif'&&mp4(exact.url)?exact:null;
    // Direct fallback only for an unambiguous verified GIF CDN path, never
    // a guessed source or a conflicting syndication record.
    if((!record||!record.files.length)&&gifSource(snap)&&snap.key)return {type:'animated_gif',url:snap.url,ext:'mp4',key:snap.key,position:null};
    return null;
  }
  async function actGif(event,id,getSnaps,card,button,valid){
    event.preventDefault();event.stopImmediatePropagation();
    if(gifJob?.button===button){gifJob.controller.abort();return;}
    if(gifJob){notify('已有 GIF 轉檔進行中');return;}
    if(!valid())return;
    const snap=getSnaps()[0];
    if(!gifButtonFor(snap)){notify('此媒體不是可辨識的動態 GIF');return;}
    const controller=new AbortController(),signal=controller.signal;
    gifJob={button,controller};button.textContent='取消';button.title='取消 GIF 轉檔';button.setAttribute('aria-label',button.title);
    try{
      notify('解析 GIF 媒體中…');
      let record=await fetchRecord(id);
      if(signal.aborted||!valid())throw Error('gif-cancelled');
      const file=gifFile(record,snap);
      if(!file){notify('無法確認動態 GIF；請使用一般下載鍵');return;}
      if(!record?.files.length)record=domRecord(id,card,[snap]);
      const raw=await request(file.url,'video.twimg.com','arraybuffer',GIF_INPUT_LIMIT,60000,signal);
      if(signal.aborted||!valid())throw Error('gif-cancelled');
      const blob=await convertGif(raw,signal,()=>button.isConnected);
      if(signal.aborted||!valid())throw Error('gif-cancelled');
      await download(blob,filename(record,{...file,ext:'gif'}));
      log('gif','converted');notify('GIF 已下載');
    }catch(e){
      const status=signal.aborted?'gif-cancelled':/^(?:gif-[a-z-]+|size-limit|timeout)$/.test(e?.message||'')?e.message:'conversion-failed';
      log('gif',status);
      notify(status==='gif-cancelled'?'GIF 轉檔已取消':status==='gif-worker'?'GIF 背景編碼失敗；請重試或使用 MP4 下載鍵':/^gif-(?:encode|empty|frame-size)$/.test(status)?'GIF 影格編碼失敗；請使用 MP4 下載鍵':status==='gif-resolution-limit'?'GIF 原始解析度超出安全轉檔預算；未降低畫質，請使用 MP4 下載鍵':status==='gif-duration-or-size'||status==='size-limit'||status==='gif-output-limit'?'GIF 超出轉檔限制；請使用 MP4 下載鍵':'GIF 轉檔失敗；請使用 MP4 下載鍵');
    }finally{
      gifJob=null;paintGif(button);
    }
  }
  async function act(event,id,mode,getSnaps,card,button,valid){
    event.preventDefault();event.stopImmediatePropagation();
    if(!valid())return;
    const snaps=getSnaps(),snap=snaps[0];
    if(mode==='current'&&!snap){notify('無法辨識目前媒體');return;}
    const key=id.id+':'+mode+(mode==='current'?':'+(snap.key||snap.poster||'video'):'');
    if(jobs.has(key))return;
    jobs.add(key);button.disabled=true;notify('解析媒體中…');
    try{
      let record=await fetchRecord(id),files=[];
      if(!valid()){notify('頁面已切換，下載取消');return;}
      if(mode==='current'){
        const exact=matchFile(record,snap);
        if(exact){files=[exact];if(settings.debug)log('match','exact');}
        else if(snap.verified&&snap.url&&(!record||!record.files.length)){
          record=domRecord(id,card,[snap]);files=record.files;if(settings.debug)log('match','direct-dom');
        }
      }else{
        if(record?.files.length)files=record.files;
        else{record=domRecord(id,card,snaps);files=record.files;}
      }
      if(!files.length){log('download','unresolved');notify('無法取得可下載的原始媒體');return;}
      let failed=0,embedded=0;
      for(let i=0;i<files.length;i++){
        notify('下載中 '+(i+1)+' / '+files.length);
        try{if(await save(record,files[i]))embedded++;}catch(_){failed++;log('save','failed');}
      }
      log('download',failed?'failed':record.missing?'partial':'done');
      notify(failed?'下載 '+(files.length-failed)+' / '+files.length+'，部分失敗':
        mode==='all'&&record.missing?'已下載 '+files.length+' 個，未能確認完整貼文':
        '已下載 '+files.length+' 項媒體'+(settings.metadata?'（'+embedded+' 個內嵌 Metadata）':''));
    }catch(_){log('download','unexpected-error');notify('下載失敗，請查看診斷紀錄');}
    finally{jobs.delete(key);button.disabled=false;}
  }
  const icon=(all)=>all?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16H6a4.5 4.5 0 0 1-.5-9A6.5 6.5 0 0 1 18 8a4 4 0 0 1 0 8h-1M12 11v10m-4-4 4 4 4-4"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>';
  const gifIcon='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5.5C3 4.119 4.12 3 5.5 3h13C19.88 3 21 4.119 21 5.5v13c0 1.381-1.12 2.5-2.5 2.5h-13C4.12 21 3 19.881 3 18.5v-13zM5.5 5c-.28 0-.5.224-.5.5v13c0 .276.22.5.5.5h13c.28 0 .5-.224.5-.5v-13c0-.276-.22-.5-.5-.5h-13zM18 10.711V9.25h-3.74v5.5h1.44v-1.719h1.7V11.57h-1.7v-.859H18zM11.79 9.25h1.44v5.5h-1.44v-5.5zm-3.07 1.375c.34 0 .77.172 1.02.43l1.03-.86c-.51-.601-1.28-.945-2.05-.945C7.19 9.25 6 10.453 6 12s1.19 2.75 2.72 2.75c.85 0 1.54-.344 2.05-.945v-2.149H8.38v1.032H9.4v.515c-.17.086-.42.172-.68.172-.76 0-1.36-.602-1.36-1.375 0-.688.6-1.375 1.36-1.375z"/></svg>';
  function paintGif(button){
    button.innerHTML=gifIcon;button.title='下載 GIF（轉檔）';button.setAttribute('aria-label',button.title);
  }
  function shareControl(bar){
    return [...bar.querySelectorAll('button,[role="button"],a')].find(n=>/share|分享/i.test(n.getAttribute('aria-label')||n.getAttribute('title')||''))||null;
  }
  // Keep a small fixed gap. New X action rows use space-between, so the
  // stretched Reply/Repost/Like distances are not the Share-to-download gap.
  const ACTION_GAP=4;
  function placeActionGroup(group,bar){
    const share=shareControl(bar);
    if(share)share.after(group);
    else bar.appendChild(group);
  }
  // Match the Share control so GIF, current, and all stay the same size,
  // with the same gap from Share through the three download buttons.
  function syncActionRow(group,bar){
    if(!group||!bar||group.classList.contains(CLASS+'-overlay'))return;
    const share=shareControl(bar);if(!share)return;
    const sr=share.getBoundingClientRect();
    if(sr.width<8||sr.height<8)return;
    const w=Math.round(sr.width)+'px',h=Math.round(sr.height)+'px';
    for(const b of group.querySelectorAll('button')){b.style.width=w;b.style.height=h;}
    const shareSvg=share.querySelector('svg');
    if(shareSvg){
      const sw=Math.round(shareSvg.getBoundingClientRect().width),sh=Math.round(shareSvg.getBoundingClientRect().height);
      if(sw>0&&sh>0)for(const svg of group.querySelectorAll('svg')){svg.style.width=sw+'px';svg.style.height=sh+'px';}
    }
    group.style.gap=ACTION_GAP+'px';
    group.style.marginLeft='0px';
    for(let i=0;i<3;i++){
      const current=Math.round(group.getBoundingClientRect().left-share.getBoundingClientRect().right);
      const delta=ACTION_GAP-current;
      if(!delta)break;
      group.style.marginLeft=((parseFloat(group.style.marginLeft)||0)+delta)+'px';
    }
  }
  const entries=new Map();let viewerEntry=null;
  function makeGroup(id,modes,getSnaps,card,valid,overlay){
    const group=document.createElement('span');group.className=CLASS+(overlay?' '+CLASS+'-overlay':' '+CLASS+'-actions');
    group.addEventListener('pointerdown',e=>e.stopPropagation());
    for(const mode of modes){
      const b=document.createElement('button');b.type='button';b.title=mode==='all'?'下載此貼文全部媒體':'下載當前媒體';b.setAttribute('aria-label',b.title);b.innerHTML=icon(mode==='all');
      b.addEventListener('click',e=>act(e,id,mode,getSnaps,card,b,valid),true);group.appendChild(b);
    }
    if(modes.includes('current')){
      const b=document.createElement('button');b.type='button';b.className=CLASS+'-gif';paintGif(b);
      b.addEventListener('click',e=>actGif(e,id,getSnaps,card,b,valid),true);
      group.insertBefore(b,group.firstChild);
      syncGifButton(group,getSnaps()[0]);
    }
    return group;
  }
  function syncGifButton(group,snap){
    const b=group.querySelector('.'+CLASS+'-gif');
    if(b)b.hidden=!gifButtonFor(snap)&&gifJob?.button!==b;
  }
  function removeEntry(key){const e=entries.get(key);e?.group.remove();entries.delete(key);}
  function bindCard(card){
    const id=cardIdentity(card),old=entries.get(card);
    // Identity and the action row can disappear for a frame while X hydrates.
    // Keep a still-mounted control instead of removing it and flashing it back.
    if(!id){if(old&&!old.group.isConnected)removeEntry(card);return;}
    const media=tiles(card,id);
    const valid=()=>card.isConnected&&cardIdentity(card)?.id===id.id;
    // Timeline control stays on the action row beside Share. Do not attach
    // it to the video player; X replaces that subtree and the overlay vanishes.
    for(const [key,e] of entries)if(e.card===card&&key!==card)removeEntry(key);
    if(old&&old.id!==id.id)removeEntry(card);
    const entry=entries.get(card),bar=actionBar(card);
    if(!media.length){
      if(entry?.group.isConnected)return;
      if(entry&&bar){placeActionGroup(entry.group,bar);entry.host=bar;syncActionRow(entry.group,bar);}
      return;
    }
    if(!bar)return;
    if(entry&&entry.id===id.id){
      if(entry.group.previousElementSibling!==shareControl(bar))placeActionGroup(entry.group,bar);
      entry.host=bar;entry.card=card;entry.count=media.length;
      syncGifButton(entry.group,timelineSnaps(card,id)[0]);
      syncActionRow(entry.group,bar);
      return;
    }
    const group=makeGroup(id,['current','all'],()=>timelineSnaps(card,id),card,valid,false);
    placeActionGroup(group,bar);syncActionRow(group,bar);entries.set(card,{id:id.id,group,host:bar,card,count:media.length});
  }
  function activeViewer(id){
    const roots=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"],[data-testid="swipe-to-dismiss"]')];
    const candidates=[];
    for(const root of roots){
      for(const node of root.querySelectorAll('img,video')){
        const r=node.getBoundingClientRect();
        if(r.width<120||r.height<120||r.left>innerWidth/2||r.right<innerWidth/2||r.bottom<=0||r.top>=innerHeight)continue;
        const snap=snapshot(node,true);if(!snap||id.viewer==='video'&&snap.type!=='video'||id.viewer==='photo'&&snap.type!=='photo')continue;
        const center=document.elementsFromPoint((Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2);
        if(!center.includes(node))continue;
        if(!candidates.some(x=>x.node===node))candidates.push({node,root,area:r.width*r.height});
      }
    }
    candidates.sort((a,b)=>b.area-a.area);
    if(!candidates.length||candidates[1]?.area>=candidates[0].area*.8)return null;
    return candidates[0];
  }
  function syncViewer(){
    const id=identity(location.href),v=id?.viewer&&activeViewer(id);
    if(!v){viewerEntry?.group.remove();viewerEntry=null;return;}
    const host=hostFor(v.node.parentElement,v.root.parentElement);
    if(!host){viewerEntry?.group.remove();viewerEntry=null;return;}
    if(viewerEntry?.id===id.id&&viewerEntry.node===v.node&&viewerEntry.group.isConnected){syncGifButton(viewerEntry.group,snapshot(v.node,true));return;}
    viewerEntry?.group.remove();
    const valid=()=>identity(location.href)?.id===id.id&&activeViewer(identity(location.href))?.node===v.node;
    const group=makeGroup(id,['current','all'],()=>[snapshot(v.node,true)],null,valid,true);
    host.appendChild(group);viewerEntry={id:id.id,node:v.node,group};
  }
  // Incremental discovery. No whole-page scan on scroll. Own DOM mutations
  // are ignored; IntersectionObserver activates only nearby tweet cards.
  const watched=new Set(),pending=new Set();let observer=null,timer=null;
  function own(n){return n?.nodeType===1&&!!n.closest('.'+CLASS+',.'+CLASS+'-notice');}
  function watch(card){
    if(!card||watched.has(card))return;
    watched.add(card);observer?.observe(card);if(!observer||near(card))pending.add(card);
  }
  function discover(root){
    if(root.matches?.(TWEET))watch(root);
    root.querySelectorAll?.(TWEET).forEach(watch);
  }
  function near(card){const r=card.getBoundingClientRect();return r.bottom>=-innerHeight&&r.top<=innerHeight*2;}
  function schedule(){if(timer===null)timer=setTimeout(scan,120);}
  function scan(){
    timer=null;
    for(const card of watched)if(!card.isConnected){observer?.unobserve(card);watched.delete(card);pending.delete(card);}
    for(const [key,e] of entries){
      if(!e.card?.isConnected){removeEntry(key);continue;}
      const ident=cardIdentity(e.card)?.id;
      if(ident&&ident!==e.id){pending.add(e.card);removeEntry(key);continue;}
      // Keep the same control node when X disconnects it; bindCard reattaches it.
      if(!e.group.isConnected||!e.host?.isConnected)pending.add(e.card);
    }
    const batch=[...pending];pending.clear();for(const card of batch)if(card.isConnected&&near(card))bindCard(card);
    syncViewer();
  }
  function lostControl(n){return n?.nodeType===1&&(n.classList?.contains(CLASS)||!!n.querySelector?.('.'+CLASS));}
  function mutation(records){
    let changed=false;
    for(const r of records){
      const lost=[...r.removedNodes].some(lostControl);
      if(own(r.target)&&!lost)continue;
      if(!lost&&![...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!own(n)))continue;
      changed=true;
      for(const n of r.addedNodes)if(n.nodeType===1&&!own(n))discover(n);
      const card=r.target.closest?.(TWEET)||[...entries.values()].find(e=>e.host===r.target||e.group===r.target)?.card;
      if(card){watch(card);if(near(card)||lost)pending.add(card);}
    }
    if(changed){
      // Reattach the same control in the observer turn. Recreating it, or
      // ignoring X removing only our node, is what made the button flash.
      for(const card of pending)if(card.isConnected&&near(card))bindCard(card);
      schedule();
    }
  }
  function start(){
    const style=document.createElement('style');
    style.textContent='.'+CLASS+'{display:inline-flex;align-items:center;gap:4px;box-sizing:border-box;line-height:1;flex-shrink:0}.'+CLASS+'-overlay{position:absolute;right:12px;top:12px;z-index:3;padding:3px;background:rgba(0,0,0,.55);border-radius:8px;color:white}.'+CLASS+' button{border:0;background:transparent;color:inherit;width:28px;height:28px;display:grid;place-items:center;cursor:pointer;padding:3px;border-radius:5px}.'+CLASS+'-actions .'+CLASS+'-gif{color:#71767b}.'+CLASS+' button[hidden]{display:none}.'+CLASS+' button:hover{background:rgba(128,128,128,.25)}.'+CLASS+' button:disabled{opacity:.45;cursor:wait}.'+CLASS+' svg{width:22px;height:22px;pointer-events:none}.'+CLASS+'-actions{color:inherit}.'+CLASS+'-notice{position:fixed;bottom:18px;right:18px;z-index:2147483000;background:#202020;color:#fff;padding:10px 14px;border-radius:8px;font:13px system-ui;pointer-events:none;max-width:80vw}';
    document.head.appendChild(style);
    if(typeof IntersectionObserver==='function')observer=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting)pending.add(e.target);if(pending.size)schedule();},{rootMargin:'100% 0px'});
    discover(document);schedule();
    new MutationObserver(mutation).observe(document.body,{childList:true,subtree:true});
    document.addEventListener('load',e=>{const c=e.target.closest?.(TWEET);if(c){pending.add(c);schedule();}else if(identity(location.href)?.viewer)schedule();},true);
    document.addEventListener('loadedmetadata',e=>{const c=e.target.closest?.(TWEET);if(c){pending.add(c);schedule();}else schedule();},true);
    window.addEventListener('popstate',schedule);window.addEventListener('resize',()=>{for(const c of watched)if(near(c))pending.add(c);schedule();},{passive:true});
    let route=location.href;
    // Lightweight route detection for SPA navigation; no periodic DOM scan.
    setInterval(()=>{if(location.href!==route){route=location.href;schedule();}},500);
    if(!observer)window.addEventListener('scroll',()=>{for(const c of watched)if(near(c))pending.add(c);schedule();},{passive:true});
    if(typeof GM_registerMenuCommand==='function'){
      for(const [k,label] of [['metadata','內嵌 Metadata'],['progress','下載通知'],['debug','Debug Mode']]){
        GM_registerMenuCommand(label+'：'+(settings[k]?'開啟':'關閉'),()=>{settings={...prefs(),[k]:!prefs()[k]};GM_setValue('xmd-settings',settings);alert(label+'已'+(settings[k]?'開啟':'關閉')+'，重新整理可更新選單文字。');});
      }
      GM_registerMenuCommand('檢查腳本執行狀態',()=>{
        const cards=[...document.querySelectorAll(TWEET)].filter(c=>near(c));
        const identified=cards.filter(c=>cardIdentity(c));
        const media=identified.reduce((n,c)=>n+tiles(c,cardIdentity(c)).length,0);
        alert('Twitter Media Downloader '+VERSION+'\n附近貼文：'+cards.length+'\n已辨識貼文：'+identified.length+'\n已辨識媒體：'+media+'\n下載工具列：'+document.querySelectorAll('.'+CLASS).length);
      });
      GM_registerMenuCommand('查看診斷紀錄',()=>alert(diagnostics.length?JSON.stringify(diagnostics,null,2):'尚無紀錄'));
    }
    console.info('[Twitter Media Downloader] '+VERSION+' loaded');
  }
  start();
})();
