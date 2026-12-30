// Dependency-free tests. Run: node tests/twitter-media-downloader.test.cjs
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../scripts/twitter-media-downloader.user.js'),'utf8');
const marker='  start();\n})();';
assert.ok(source.includes(marker));
const instrument=source.replace(marker,'  return {identity,photo,mp4,posterKey,bestVideo,parseRecord,filename,matchFile,xmpPacket,xmpEmbed,videoKey,sameBox,uniqueIdentity,cardIdentity,tileOwned,prefs,save,gifSource,gifButtonFor,gifFile,mp4FrameRate,gifPlan,gifTarget,gifDelay,gifQuantize,gifTemporalChoice,gifLZW,gifBlocks,gifHeader,gifFrame,gifDelta,gifEncodeFrame,gifWorkerSource,createGifWorker,makeGroup,syndicationURL,syndicationSignature};\n})();').replace('(() => {','return (() => {');
const a=new Function('GM_getValue',instrument)(()=>({}));
let n=0;function check(ok,label){assert.ok(ok,label);n++;}
const id=a.identity('https://x.com/test/status/1234567890123456789/photo/3?s=20');
const p='https://pbs.twimg.com/media/abc?format=jpg&name=small',p2='https://pbs.twimg.com/media/def.png';
const v1='https://video.twimg.com/ext_tw_video/123/pu/vid/320x180/a.mp4',v2='https://video.twimg.com/ext_tw_video/123/pu/vid/1280x720/b.mp4';
const raw={id_str:id.id,user:{screen_name:'test'},created_at:'2026-11-23T18:00:00Z',text:'test',mediaDetails:[{type:'photo',media_url_https:p},{type:'video',media_url_https:'https://pbs.twimg.com/ext_tw_video_thumb/123/pu/img/a.jpg',video_info:{variants:[{url:v1,content_type:'video/mp4',bitrate:128},{url:v2,content_type:'video/mp4',bitrate:2048}]}},{type:'photo',media_url_https:p2}],quoted_tweet:{mediaDetails:[{type:'photo',media_url_https:'https://pbs.twimg.com/media/quote.jpg'}]}};
const r=a.parseRecord(raw,id);
check(id.id==='1234567890123456789'&&id.index===3,'route');
check(a.identity('https://twitter.com/test/status/123')?.id==='123','legacy host');
check(a.identity('https://x.com/i/web/status/123')?.user===null,'i/web route');
check(a.identity('https://x.com/i/status/123')?.user===null,'i route');
check(!a.identity('https://evil.com/test/status/123'),'external link rejected');
check(a.photo(p)?.url.endsWith('name=orig'),'original quality');
check(a.photo(p2)?.ext==='png','PNG');
check(!a.photo('https://pbs.twimg.com.evil.test/media/abc.jpg'),'spoof host');
check(!a.mp4('https://video.twimg.com/test.m3u8'),'manifest rejected');
check(a.bestVideo(raw.mediaDetails[1].video_info.variants)===v2,'highest bitrate');
check(r?.files.length===3&&r.files[1].url===v2,'mixed media');
check(r.files.every(f=>f.key!=='quote'),'quote excluded');
check(!a.parseRecord({...raw,id_str:'999'},id),'wrong ID');
check(!a.parseRecord({...raw,user:{screen_name:'other'}},id),'wrong author');
check(!a.parseRecord({...raw,__typename:'TweetTombstone'},id),'tombstone');
check(a.matchFile(r,{type:'photo',key:'def'})?.position===3,'match photo');
check(a.matchFile(r,{type:'video',poster:'ext_tw_video_thumb/123/pu/img/a'})?.position===2,'match video');
check(!a.matchFile(r,{type:'video',verified:true}),'ambiguous video');
check(a.parseRecord({...raw,mediaDetails:[{type:'video',video_info:{variants:[]}}]},id)?.missing===1,'partial record');
check(a.filename(r,r.files[0])==='20261124_X_test_1234567890123456789_01.jpg','Taiwan date and post ID');
const gif=a.parseRecord({...raw,mediaDetails:[{type:'animated_gif',video_info:{variants:[{url:v2}]}}]},id);
check(gif?.files[0].type==='animated_gif'&&gif.files[0].ext==='mp4','GIF stored as MP4');
check(a.matchFile(gif,{type:'video',verified:true})?.url===v2,'unique video');
const packet=a.xmpPacket({account:'test',caption:'<測試>&',platform:'X'});
const jpeg=Uint8Array.from([255,216,255,224,0,4,0,0,255,218,0,2,1,2,255,217]);
const j=a.xmpEmbed(jpeg,packet);
check(packet.includes('&lt;測試&gt;&amp;')&&j?.ext==='.jpg'&&a.xmpEmbed(j.bytes,packet)===null,'JPEG XMP and existing metadata');
check(!source.includes('host.style'),'no host style mutation');
check(!source.includes('unsafeWindow')&&!source.includes('document.cookie'),'no credentials or page hook');
check([...source.matchAll(/\/\/ @connect\s+(\S+)/g)].map(m=>m[1]).join(',')==='cdn.syndication.twimg.com,pbs.twimg.com,video.twimg.com','host allowlist');

// A quoted timestamp must not suppress the outer tweet's own media.
const card={querySelectorAll(sel){if(sel==='[role="group"]')return [bar];if(sel==='time')return [outerTime,quoteTime];return [];},matches:()=>false};
const node=(parent,href='',role=false)=>({parentElement:parent,href,closest:()=>card,matches:sel=>role?sel==='[role="link"]':sel==='a[href]'&&!!href,querySelector:()=>null,querySelectorAll:()=>[]});
const outerTime=node(card),quoteTime=node(card);
outerTime.closest=sel=>sel==='a[href]'?{href:'https://x.com/test/status/123'}:card;
quoteTime.closest=sel=>sel==='a[href]'?{href:'https://x.com/other/status/999'}:card;
const bar={closest:()=>card,parentElement:card,matches:()=>false,querySelector:()=>({}),querySelectorAll:()=>[{href:'https://x.com/test/status/123/analytics'}]};
check(a.cardIdentity(card)?.id==='123','analytics identifies outer tweet despite quote timestamp');
const local=node(card,'',true),media=node(local);
check(a.tileOwned(media,card,{id:'123'}),'role-link media without nested permalink allowed');
const foreign=node(card,'https://x.com/other/status/999/photo/1'),foreignMedia=node(foreign);
check(a.tileOwned(foreignMedia,card,{id:'123'}),'reused media permalink from the original post stays owned by this card');
const quoted=node(card,'https://x.com/other/status/999/photo/1'),quotedMedia=node(quoted);
quoted.matches=sel=>sel==='[data-testid="quoteTweet"],[data-testid="quotedTweet"],[data-slot="embedded-tweet-frame"]'||sel==='[role="link"]'||(sel==='a[href]');
quoted.querySelector=sel=>sel==='[data-testid="tweetText"]'||sel==='a[href*="/status/"]'?{}:null;
check(!a.tileOwned(quotedMedia,card,{id:'123'}),'quoted tweet media stays excluded from the outer post');
check(a.uniqueIdentity([{id:'1'},{id:'2'}])===null,'ambiguous identity rejected');
check(source.includes('檢查腳本執行狀態'),'runtime status menu');


// Animated GIFs use the existing MP4 download path without re-encoding.
check(!/gifModeFor|GIF 格式/.test(source),'automatic conversion and format menu stay removed');
check(!('gifMode' in a.prefs()),'default settings no longer include GIF mode');
for(const gifMode of ['gif','both','mp4']){
  const legacy=new Function('GM_getValue',instrument)(()=>({gifMode,metadata:false,progress:false,debug:true}));
  check(!('gifMode' in legacy.prefs())&&!legacy.prefs().metadata&&!legacy.prefs().progress&&legacy.prefs().debug,'legacy preference ignored; other preferences preserved: '+gifMode);
}
const variants=[{url:v1,bitrate:128},{url:v2,bitrate:2048}];
const animated=a.parseRecord({...raw,mediaDetails:[{type:'animated_gif',video_info:{variants}}]},id);
check(animated.files[0].url===v2&&a.filename(animated,animated.files[0]).endsWith('.mp4'),'animated GIF selects highest bitrate and MP4 filename');
check(a.photo('https://pbs.twimg.com/media/original.gif')?.ext==='gif','native GIF image unchanged');
check(source.includes("if(await save(record,files[i]))embedded++"),'single and all downloads share direct save path');
check(source.includes("// @version      1.2.18")&&source.includes("const VERSION='1.2.18'"),'version consistent');
check(/makeGroup\(id,\['current','all'\]/.test(source)&&source.includes('function visibleTile('),'timeline action row offers current and all downloads');
check(source.includes('https://platform.twitter.com')&&/function syndicationSignature\(/.test(source),'syndication lookup sends the embed origin and tweet signature');
const kings=a.identity('https://x.com/KingsShowYoo/status/2138008496797057486');
const kingsPoster='https://pbs.twimg.com/amplify_video_thumb/2138007928984756224/img/Km7GTwuztVcW84b3.jpg';
const kingsBest='https://video.twimg.com/amplify_video/2138007928984756224/vid/avc1/1080x1080/7hJBUqvtacv9l47I.mp4';
const kingsRecord=a.parseRecord({id_str:kings.id,user:{screen_name:'KingsShowYoo'},created_at:'2026-12-29T20:25:22.000Z',text:'video',mediaDetails:[{type:'video',media_url_https:kingsPoster,video_info:{variants:[{url:'https://video.twimg.com/amplify_video/2138007928984756224/vid/avc1/320x320/rOR3i_4tXzcGPoFJ.mp4',content_type:'video/mp4',bitrate:432000},{url:kingsBest,content_type:'video/mp4',bitrate:8768000},{url:'https://video.twimg.com/amplify_video/2138007928984756224/pl/e2sfI5-8JfJBblv0.m3u8',content_type:'application/x-mpegURL'}]}}]},kings);
check(kingsRecord?.files[0]?.url===kingsBest,'status video tweet selects the highest progressive MP4');
check(a.matchFile(kingsRecord,{type:'video',verified:true,poster:a.posterKey(kingsPoster),key:null,url:null})?.url===kingsBest,'blob video tile still matches the syndication MP4 by poster');
const kingsLookup=new URL(a.syndicationURL(kings.id));
check(kingsLookup.origin==='https://cdn.syndication.twimg.com'&&kingsLookup.searchParams.get('id')===kings.id&&[...kingsLookup.searchParams.keys()].some(k=>!['id','lang','token'].includes(k)),'syndication URL includes tweet signature parameters');
// Independent variable-width GIF decoder; verify transitions, dictionary resets,
// and the end code after a width boundary.
function decodeGif(bytes){
  let pos=0,acc=0,bits=0,dict=[],prev=null,next=258,width=9,output=[],maxWidth=9,clears=0;
  while(pos<bytes.length||bits>=width){
    while(bits<width&&pos<bytes.length){acc|=bytes[pos++]<<bits;bits+=8;}
    if(bits<width)break;
    const code=acc&((1<<width)-1);acc>>>=width;bits-=width;
    if(code===256){dict=Array.from({length:256},(_,i)=>[i]);prev=null;next=258;width=9;clears++;continue;}
    if(code===257)return {output,maxWidth,clears};
    const entry=code===next&&prev?[...prev,prev[0]]:dict[code];
    if(!entry)throw Error('invalid LZW '+code);
    for(const x of entry)output.push(x);
    if(prev&&next<4096){dict[next++]=[...prev,entry[0]];if(next===(1<<width)&&width<12)width++;maxWidth=Math.max(maxWidth,width);}
    prev=entry;
  }
  throw Error('missing end code');
}
function oldLzwLength(pixels){
  let next=258,dict=new Map(),codes=1,prefix=pixels[0];
  for(let i=1;i<pixels.length;i++){
    const v=pixels[i],k=(prefix<<8)|v,f=dict.get(k);
    if(f!==undefined){prefix=f;continue;}
    codes++;if(next<510)dict.set(k,next++);else{codes++;dict.clear();next=258;}prefix=v;
  }
  return Math.ceil((codes+2)*9/8);
}
let seed=12345;const noisy=Uint8Array.from({length:40000},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24;});
const decoded=decodeGif(a.gifLZW(noisy));
check(decoded.output.length===noisy.length&&decoded.output.every((v,i)=>v===noisy[i]),'GIF LZW random data round-trip');
check(decoded.maxWidth===12&&decoded.clears>1,'all code widths and full dictionary resets');
const solid=new Uint8Array(10000).fill(42),compressed=a.gifLZW(solid);
check(compressed.length<solid.length&&decodeGif(compressed).output.every(v=>v===42),'GIF LZW repeated colors');
for(const n of [1,254,255,256,257,258,766,767,768,769,1790,1791,1792,3838,3839,3840]){
  const p=noisy.slice(0,n),o=decodeGif(a.gifLZW(p)).output;check(o.length===n&&o.every((v,i)=>v===p[i]),'LZW boundary '+n);
}
const pattern=Uint8Array.from({length:200000},(_,i)=>(Math.floor(i/200)+Math.floor((i%200)/8))%64);
check(a.gifLZW(pattern).length<oldLzwLength(pattern)*0.75,'structured pixels compress at least 25% smaller');
// Synthetic MP4 boxes; no private media is committed.
const join=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;};
const u32=(...nums)=>{const a=new Uint8Array(nums.length*4),v=new DataView(a.buffer);nums.forEach((n,i)=>v.setUint32(i*4,n));return a;};
const str=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
const box=(name,...payload)=>{const body=join(...payload);return join(u32(body.length+8),str(name),body);};
function track(type,scale,entries,version=0,opts={}){
  const mdhd=version===1?u32(0x01000000,0,0,0,0,scale,0,0):u32(0,0,0,scale,0);
  const stts=box('stts',u32(0,entries.length,...entries.flat()));
  const extras=opts.ctts?[box('ctts',u32(opts.cttsVersion===1?0x01000000:0,opts.ctts.length,...opts.ctts.flat()))]:[];
  const edts=opts.edit?[box('edts',box('elst',u32(opts.editVersion===1?0x01000000:0,1,...opts.edit)))]:[];
  return box('trak',...edts,box('mdia',box('mdhd',mdhd),box('hdlr',u32(0,0),str(type)),box('minf',box('stbl',stts,...extras))));
}
const movie=(...tracks)=>box('moov',box('mvhd',u32(0,0,0,1000,0)),...tracks).buffer;
const native=a.mp4FrameRate(movie(track('soun',48000,[[100,1024]]),track('vide',1000,[[32,100]])));
check(native?.fps===10&&native.constant&&native.samples===32&&native.duration===3.2,'video track cadence not audio');
const vfr=a.mp4FrameRate(movie(track('vide',1000,[[10,40],[10,60]],1)));
check(vfr?.fps===20&&!vfr.constant,'variable frame cadence average and mdhd v1');
check(a.mp4FrameRate(movie(track('vide',1000,[[5,0]])))===null,'zero delta rejected');
check(a.mp4FrameRate(new Uint8Array([0,0,0,99,109,111,111,118]).buffer)===null,'malformed box rejected');
check(a.mp4FrameRate(movie(track('soun',1000,[[10,100]])))===null,'no video cadence fallback');
const nativePlan=a.gifPlan(480,494,3.2,native);
check(nativePlan.count===32&&nativePlan.width===480&&nativePlan.height===494,'10 fps native cadence and resolution');
check(a.gifPlan(320,240,2,{fps:25,constant:true,duration:2,samples:50}).count===50,'25 fps preserved');
check(a.gifPlan(320,240,2,{fps:60,constant:true,duration:2,samples:120}).count===60,'30 fps cap');
check(a.gifPlan(720,720,30,{fps:30}).count===240,'frame budget');
check(a.gifPlan(320,240,3.2,null).count===38,'unknown cadence uses 12 fps fallback');
check(Array.from({length:nativePlan.count},(_,i)=>a.gifDelay(nativePlan,i)).every(d=>d===10),'10 fps exact GIF frame delays');
// Exact VFR, composition ordering, edit mapping, GIF centisecond rounding.
const varied=a.mp4FrameRate(movie(track('vide',1000,[[1,40],[1,160],[1,80],[1,120]])));
const variedPlan=a.gifPlan(320,240,.4,varied);
check(variedPlan.count===4&&!!variedPlan.frames,'VFR retains native frames');
check(variedPlan.frames.map((f,i)=>a.gifDelay(variedPlan,i)).join(',')==='4,16,8,12','VFR preserves unequal display delays');
check(variedPlan.frames.map((f,i)=>Math.round(a.gifTarget(variedPlan,i)*1000)).join(',')==='20,120,240,340','sample within each presentation interval');
const signed=a.mp4FrameRate(movie(track('vide',1000,[[4,100]],0,{ctts:[[1,0],[1,100],[1,-100],[1,0]],cttsVersion:1})));
check(signed.presentation.starts.join(',')==='0,0.1,0.2,0.3','signed composition offsets reordered');
const edited=a.mp4FrameRate(movie(track('vide',1000,[[4,100]],0,{ctts:[[1,200],[1,300],[1,100],[1,200]],edit:[400,200,0x10000]})));
check(edited.presentation.starts.join(',')==='0,0.1,0.2,0.3'&&edited.presentation.duration===.4,'unsigned composition offsets with edit mapping');
const trimmed=a.mp4FrameRate(movie(track('vide',1000,[[5,100]],0,{edit:[250,150,0x10000]})));
const trimPlan=a.gifPlan(320,240,.25,trimmed);
check(trimPlan.frames.map((f,i)=>a.gifDelay(trimPlan,i)).join(',')==='5,10,10','partial first frame and trimmed last frame');
const edit64=a.mp4FrameRate(movie(track('vide',1000,[[5,100]],1,{editVersion:1,edit:[0,250,0,150,0x10000]})));
check(edit64.presentation.duration===.25,'64-bit edit list');
const badCtts=a.mp4FrameRate(movie(track('vide',1000,[[4,100]],0,{ctts:[[3,0]]})));
check(badCtts.fps===10&&!badCtts.presentation,'incomplete composition table falls back');
const noEdit=a.mp4FrameRate(movie(track('vide',1000,[[4,100]],0,{ctts:[[4,100]]})));
check(!noEdit.presentation,'nonzero presentation start without edit falls back');
const emptyEdit=a.mp4FrameRate(movie(track('vide',1000,[[4,100]],0,{edit:[400,0xffffffff,0x10000]})));
check(!emptyEdit.presentation,'empty edit falls back');
const wrongRate=a.mp4FrameRate(movie(track('vide',1000,[[4,100]],0,{edit:[400,0,0x20000]})));
check(!wrongRate.presentation,'non-unit playback rate falls back');
const fragment=join(new Uint8Array(movie(track('vide',1000,[[4,100]]))),box('moof')).buffer;
check(!a.mp4FrameRate(fragment).presentation,'fragmented track falls back');
const short=a.mp4FrameRate(movie(track('vide',1000,[[1,10],[1,190]])));
check(!a.gifPlan(320,240,.2,short).frames,'unrepresentable short delay falls back');
check(!a.gifPlan(320,240,.5,varied).frames,'browser duration mismatch falls back');
const ntsc=a.mp4FrameRate(movie(track('vide',30000,[[30,1001]])));
const ntscPlan=a.gifPlan(320,240,1.001,ntsc);
check(ntscPlan.count===30&&ntscPlan.frames.reduce((sum,f,i)=>sum+a.gifDelay(ntscPlan,i),0)===100,'cumulative rounding avoids timing drift');
check(ntscPlan.frames.every((f,i)=>[3,4].includes(a.gifDelay(ntscPlan,i))),'NTSC 3/4 centisecond delays');
const fast=a.mp4FrameRate(movie(track('vide',1000,[[60,20]])));
check(!a.gifPlan(320,240,1.2,fast).frames&&a.gifPlan(320,240,1.2,fast).count===36,'high frame rate respects budget');
const plan=a.gifPlan(1920,1080,3,{fps:25,constant:true,duration:3,samples:75});
check(plan.width===1920&&plan.height===1080&&plan.count===75,'full HD source dimensions retained');
check(Array.from({length:plan.count},(_,i)=>a.gifDelay(plan,i)).reduce((x,y)=>x+y,0)===300,'exact total GIF timing');
const portrait=a.gifPlan(1080,1920,2,{fps:30,constant:true,duration:2,samples:60});
check(portrait.width===1080&&portrait.height===1920,'portrait dimensions retained');
const high=a.gifPlan(2560,1440,1,{fps:30,constant:true,duration:1,samples:30});
check(high.width===2560&&high.height===1440,'1440p dimensions retained');
function rejectsResolution(w,h,d,timing){try{a.gifPlan(w,h,d,timing);return false;}catch(e){return e.message==='gif-resolution-limit';}}
check(rejectsResolution(1920,1080,12,null),'oversized work rejects rather than silently downscales');
check(rejectsResolution(3840,2160,1,null),'per-frame memory guard');
check(rejectsResolution(4097,100,1,null),'dimension guard');
check(rejectsResolution(1024,1024,30,{fps:30}),'total work guard');
let longRejected=false;try{a.gifPlan(200,200,31);}catch(_){longRejected=true;}
check(longRejected,'long input rejected rather than truncated');
const exact=a.gifQuantize(Uint8Array.from([173,119,91,255,174,120,92,255,173,119,91,255]));
check(exact.indices.join(',')==='0,1,0'&&exact.palette.slice(0,6).join(',')==='173,119,91,174,120,92','exact colors preserved when <=256');
const gradient=new Uint8Array(48*48*4);
for(let i=0;i<48*48;i++){gradient[i*4]=100+i%48;gradient[i*4+1]=70+Math.floor(i/48);gradient[i*4+2]=40+(i%48+Math.floor(i/48))%48;gradient[i*4+3]=255;}
const adaptive=a.gifQuantize(gradient);
let adaptiveError=0,fixedError=0;
for(let i=0;i<adaptive.indices.length;i++)for(let c=0;c<3;c++){
  const v=gradient[i*4+c],step=c===2?3:7;
  adaptiveError+=(v-adaptive.palette[adaptive.indices[i]*3+c])**2;
  fixedError+=(v-Math.round(Math.round(v*step/255)*255/step))**2;
}
check(adaptiveError<fixedError/4,'adaptive palette reduces synthetic gradient squared error by at least 75%');
check(adaptive.palette.length===768&&adaptive.indices.length===48*48,'palette and indices bounded');
const again=a.gifQuantize(gradient);
check(again.palette.every((v,i)=>v===adaptive.palette[i])&&again.indices.every((v,i)=>v===adaptive.indices[i]),'deterministic palette');
// Compare with the previous algorithm on a deterministic photographic-style
// gradient; verify refinement and fine-bin nearest mapping, not output size.
const fineGradient=new Uint8Array(96*96*4);
for(let y=0;y<96;y++)for(let x=0;x<96;x++){
  const i=(y*96+x)*4;
  fineGradient[i]=Math.round(80+x*1.3+8*Math.sin(y/9));
  fineGradient[i+1]=Math.round(55+y*1.4+7*Math.cos(x/10));
  fineGradient[i+2]=Math.round(42+(x+y)*.6+6*Math.sin((x+y)/13));
  fineGradient[i+3]=255;
}
const previousQuantize=new Function("  function gifQuantize(rgba){\n    if(!rgba.length||rgba.length%4)throw Error('gif-empty');\n    const n=rgba.length/4,indices=new Uint8Array(n),palette=new Uint8Array(768);\n    // Exact palette when the frame already has at most 256 distinct colors.\n    const exact=new Map();let overflow=false;\n    for(let i=0,j=0;i<rgba.length;i+=4,j++){\n      const key=(rgba[i]<<16)|(rgba[i+1]<<8)|rgba[i+2];\n      let index=exact.get(key);\n      if(index===undefined){\n        index=exact.size;if(index===256){overflow=true;break;}\n        exact.set(key,index);palette.set(rgba.subarray(i,i+3),index*3);\n      }\n      indices[j]=index;\n    }\n    if(!overflow)return {palette,indices};\n    // Weighted median cut over 5-bit RGB bins; palette entries are means\n    // of original 8-bit values, not the coarse histogram coordinates.\n    const counts=new Uint32Array(32768),rs=new Uint32Array(32768),gs=new Uint32Array(32768),bs=new Uint32Array(32768);\n    const keyOf=(r,g,b)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);\n    for(let i=0;i<rgba.length;i+=4){\n      const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=keyOf(r,g,b);\n      counts[k]++;rs[k]+=r;gs[k]+=g;bs[k]+=b;\n    }\n    const bins=[];\n    for(let k=0;k<counts.length;k++)if(counts[k])bins.push({k,n:counts[k],r:rs[k]/counts[k],g:gs[k]/counts[k],b:bs[k]/counts[k]});\n    function box(items){\n      let n=0,r0=255,g0=255,b0=255,r1=0,g1=0,b1=0;\n      for(const p of items){n+=p.n;r0=Math.min(r0,p.r);r1=Math.max(r1,p.r);g0=Math.min(g0,p.g);g1=Math.max(g1,p.g);b0=Math.min(b0,p.b);b1=Math.max(b1,p.b);}\n      const ranges=[r1-r0,g1-g0,b1-b0],max=Math.max(...ranges);\n      return {items,n,axis:['r','g','b'][ranges.indexOf(max)],score:items.length>1?n*max*max:0};\n    }\n    const boxes=[box(bins)];\n    while(boxes.length<256){\n      let best=-1,score=0;\n      for(let i=0;i<boxes.length;i++)if(boxes[i].score>score){best=i;score=boxes[i].score;}\n      if(best<0)break;\n      const {items,n,axis}=boxes[best];\n      items.sort((a,b)=>a[axis]-b[axis]||a.k-b.k);\n      let split=0,sum=0;\n      while(split<items.length-1&&sum<n/2)sum+=items[split++].n;\n      split=Math.max(1,Math.min(items.length-1,split));\n      boxes[best]=box(items.slice(0,split));boxes.push(box(items.slice(split)));\n    }\n    for(let i=0;i<boxes.length;i++){\n      let r=0,g=0,b=0;\n      for(const p of boxes[i].items){r+=p.r*p.n;g+=p.g*p.n;b+=p.b*p.n;}\n      const n=boxes[i].n;\n      palette[i*3]=Math.round(r/n);palette[i*3+1]=Math.round(g/n);palette[i*3+2]=Math.round(b/n);\n    }\n    // Map occupied histogram bins to their nearest adaptive color once.\n    const map=new Uint8Array(32768);\n    for(const p of bins){\n      let best=0,dist=Infinity;\n      for(let i=0;i<boxes.length;i++){\n        const dr=p.r-palette[i*3],dg=p.g-palette[i*3+1],db=p.b-palette[i*3+2];\n        const d=2*dr*dr+4*dg*dg+db*db;\n        if(d<dist){dist=d;best=i;}\n      }\n      map[p.k]=best;\n    }\n    for(let i=0,j=0;i<rgba.length;i+=4,j++)indices[j]=map[keyOf(rgba[i],rgba[i+1],rgba[i+2])];\n    return {palette,indices};\n  }\n\nreturn gifQuantize;")();
function weightedError(rgba,q){
  let e=0;for(let j=0;j<q.indices.length;j++){const k=q.indices[j]*3,i=j*4;
    e+=2*(rgba[i]-q.palette[k])**2+4*(rgba[i+1]-q.palette[k+1])**2+(rgba[i+2]-q.palette[k+2])**2;
  }return e;
}
const prior=previousQuantize(fineGradient),refined=a.gifQuantize(fineGradient);
check(weightedError(fineGradient,refined)<=weightedError(fineGradient,prior),'refinement does not regress weighted color error');
const allColors=new Uint8Array(64*64*64*4);
for(let i=0;i<allColors.length/4;i++){allColors[i*4]=(i>>12)*4;allColors[i*4+1]=((i>>6)&63)*4;allColors[i*4+2]=(i&63)*4;allColors[i*4+3]=255;}
const dense=a.gifQuantize(allColors);
check(dense.indices.length===allColors.length/4&&dense.palette.length===768,'dense fine histogram falls back safely');
check(weightedError(allColors,dense)<=weightedError(allColors,previousQuantize(allColors)),'dense fallback retains or improves weighted color error');
// Exact RGB mapping and temporal selection regression fixtures.
const baseline125=new Function("  function gifQuantize(rgba){\n    if(!rgba.length||rgba.length%4)throw Error('gif-empty');\n    const n=rgba.length/4,indices=new Uint8Array(n),palette=new Uint8Array(768);\n    // Exact palette when the frame already has at most 256 distinct colors.\n    const exact=new Map();let overflow=false;\n    for(let i=0,j=0;i<rgba.length;i+=4,j++){\n      const key=(rgba[i]<<16)|(rgba[i+1]<<8)|rgba[i+2];\n      let index=exact.get(key);\n      if(index===undefined){\n        index=exact.size;if(index===256){overflow=true;break;}\n        exact.set(key,index);palette.set(rgba.subarray(i,i+3),index*3);\n      }\n      indices[j]=index;\n    }\n    if(!overflow)return {palette,indices};\n    // Weighted median cut over 5-bit RGB bins; palette entries are means\n    // of original 8-bit values, not the coarse histogram coordinates.\n    const counts=new Uint32Array(32768),rs=new Uint32Array(32768),gs=new Uint32Array(32768),bs=new Uint32Array(32768);\n    const keyOf=(r,g,b)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);\n    for(let i=0;i<rgba.length;i+=4){\n      const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=keyOf(r,g,b);\n      counts[k]++;rs[k]+=r;gs[k]+=g;bs[k]+=b;\n    }\n    const bins=[];\n    for(let k=0;k<counts.length;k++)if(counts[k])bins.push({k,n:counts[k],r:rs[k]/counts[k],g:gs[k]/counts[k],b:bs[k]/counts[k]});\n    function box(items){\n      let n=0,r0=255,g0=255,b0=255,r1=0,g1=0,b1=0;\n      for(const p of items){n+=p.n;r0=Math.min(r0,p.r);r1=Math.max(r1,p.r);g0=Math.min(g0,p.g);g1=Math.max(g1,p.g);b0=Math.min(b0,p.b);b1=Math.max(b1,p.b);}\n      const ranges=[r1-r0,g1-g0,b1-b0],max=Math.max(...ranges);\n      return {items,n,axis:['r','g','b'][ranges.indexOf(max)],score:items.length>1?n*max*max:0};\n    }\n    const boxes=[box(bins)];\n    while(boxes.length<256){\n      let best=-1,score=0;\n      for(let i=0;i<boxes.length;i++)if(boxes[i].score>score){best=i;score=boxes[i].score;}\n      if(best<0)break;\n      const {items,n,axis}=boxes[best];\n      items.sort((a,b)=>a[axis]-b[axis]||a.k-b.k);\n      let split=0,sum=0;\n      while(split<items.length-1&&sum<n/2)sum+=items[split++].n;\n      split=Math.max(1,Math.min(items.length-1,split));\n      boxes[best]=box(items.slice(0,split));boxes.push(box(items.slice(split)));\n    }\n    for(let i=0;i<boxes.length;i++){\n      let r=0,g=0,b=0;\n      for(const p of boxes[i].items){r+=p.r*p.n;g+=p.g*p.n;b+=p.b*p.n;}\n      const n=boxes[i].n;\n      palette[i*3]=Math.round(r/n);palette[i*3+1]=Math.round(g/n);palette[i*3+2]=Math.round(b/n);\n    }\n    // Refine the initial palette against a finer 6-bit histogram when its\n    // occupied-bin count is bounded. Dense frames retain the 5-bit histogram.\n    // Each Lloyd iteration minimizes weighted squared RGB error for these bins.\n    const fineKey=(r,g,b)=>((r>>2)<<12)|((g>>2)<<6)|(b>>2);\n    const fc=new Uint32Array(262144),fr=new Uint32Array(262144),fg=new Uint32Array(262144),fb=new Uint32Array(262144),used=[];\n    let fine=true;\n    for(let i=0;i<rgba.length;i+=4){\n      const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=fineKey(r,g,b);\n      if(fc[k]===0){used.push(k);if(used.length>32768){fine=false;break;}}\n      fc[k]++;fr[k]+=r;fg[k]+=g;fb[k]+=b;\n    }\n    const points=fine?used.map(k=>({k,n:fc[k],r:fr[k]/fc[k],g:fg[k]/fc[k],b:fb[k]/fc[k]})):bins;\n    const map=new Uint8Array(fine?262144:32768),colors=boxes.length;\n    function assign(){\n      for(const p of points){\n        let best=0,dist=Infinity;\n        for(let i=0;i<colors;i++){\n          const dr=p.r-palette[i*3],dg=p.g-palette[i*3+1],db=p.b-palette[i*3+2];\n          const delta=2*dr*dr+4*dg*dg+db*db;\n          if(delta<dist){dist=delta;best=i;}\n        }\n        map[p.k]=best;\n      }\n    }\n    assign();\n    const sums=new Float64Array(colors*4);\n    for(const p of points){\n      const j=map[p.k]*4;sums[j]+=p.n;sums[j+1]+=p.r*p.n;sums[j+2]+=p.g*p.n;sums[j+3]+=p.b*p.n;\n    }\n    for(let i=0;i<colors;i++){\n      const j=i*4,n=sums[j];\n      if(n){palette[i*3]=Math.round(sums[j+1]/n);palette[i*3+1]=Math.round(sums[j+2]/n);palette[i*3+2]=Math.round(sums[j+3]/n);}\n    }\n    assign();\n    const key=fine?fineKey:keyOf;\n    for(let i=0,j=0;i<rgba.length;i+=4,j++)indices[j]=map[key(rgba[i],rgba[i+1],rgba[i+2])];\n    return {palette,indices};\n  }\n\nreturn gifQuantize;")();
const detailed=new Uint8Array(128*128*4);
for(let y=0;y<128;y++)for(let x=0;x<128;x++){
  const i=(y*128+x)*4;detailed[i]=Math.round(30+x*1.6);detailed[i+1]=Math.round(30+y*1.6);detailed[i+2]=(x*3+y*5)%128;detailed[i+3]=255;
}
const q125=baseline125(detailed),q126=a.gifQuantize(detailed);
check(weightedError(detailed,q126)<weightedError(detailed,q125),'exact RGB nearest mapping improves over 1.2.5 on detailed fixture');
check(weightedError(allColors,a.gifQuantize(allColors))===weightedError(allColors,baseline125(allColors)),'dense fallback unchanged');
const rgbRow=Uint8Array.of(100,100,100,255,100,100,100,255);
function qColor(value){const palette=new Uint8Array(768);palette.set([value,value,value]);return {palette,indices:Uint8Array.of(0,0),colors:1};}
const previous={...qColor(99),rgba:rgbRow};
const fresh=qColor(101),reuse=qColor(99);
check(a.gifTemporalChoice(rgbRow,fresh,previous,reuse)===reuse,'equal color error with lower flicker reuses previous palette');
const sharper=qColor(100);
check(a.gifTemporalChoice(rgbRow,sharper,previous,reuse)===sharper,'never sacrifice measured RGB accuracy for continuity');
check(a.gifTemporalChoice(rgbRow,reuse,previous,fresh)===reuse,'reject worse flicker');
const scene=Uint8Array.of(200,200,200,255,200,200,200,255);
check(a.gifTemporalChoice(scene,fresh,previous,reuse)===fresh,'scene change does not reuse palette');
const exactTemporal=a.gifQuantize(rgbRow,previous);
check(weightedError(rgbRow,exactTemporal)===0&&exactTemporal.colors===1,'exact color path takes precedence');
const shifted=detailed.slice();for(let i=0;i<shifted.length;i+=4)shifted[i]=Math.min(255,shifted[i]+1);
const independent=a.gifQuantize(shifted),stable=a.gifQuantize(shifted,{...q126,rgba:detailed});
check(weightedError(shifted,stable)<=weightedError(shifted,independent),'sequence does not increase current frame color error');
check(stable.indices.length===shifted.length/4,'temporal sequence output dimensions unchanged');
const full=a.gifPlan(480,494,3.2);
check(full.width===480&&full.height===494,'small source dimensions preserved');
const header=a.gifHeader(2,1),frame=a.gifFrame(2,1,8,Uint8Array.of(0,1),exact.palette);
check(String.fromCharCode(...header[0].slice(0,6))==='GIF89a'&&!(header[0][10]&128),'GIF89a without global palette');
check(header[1][16]===0&&header[1][17]===0,'infinite loop');
check(frame[0][0]===0x21&&frame[0][8]===0x2c&&frame[0][17]===0x87&&frame[1].length===768&&frame[2][0]===8&&frame[3][frame[3].length-1]===0,'frame includes local color table');
let blocks=[];for(let p=0;frame[3][p];){const n=frame[3][p++];blocks.push(...frame[3].slice(p,p+n));p+=n;}
check(decodeGif(blocks).output.join(',')==='0,1','local palette frame indices round-trip');
const gs={type:'video',verified:true,url:'https://video.twimg.com/tweet_video/abc.mp4',key:'abc',poster:'tweet_video_thumb/abc'};
check(a.gifButtonFor(gs)&&a.gifSource(gs),'GIF source shows explicit button');
check(a.gifButtonFor({type:'video',verified:true,poster:'tweet_video_thumb/abc'}),'GIF poster shows explicit button');
check(!a.gifButtonFor({type:'video',verified:true,url:v2}),'ordinary video hides explicit button');
check(!a.gifButtonFor({type:'photo',verified:true,url:p}),'photo hides explicit button');
check(a.gifButtonFor({type:'video',verified:true}),'unclassified video can request exact identification');
check(!a.gifButtonFor({...gs,verified:false}),'unverified tile rejected');
check(a.gifFile(animated,{type:'video',verified:true})?.url===v2,'exact animated record resolves');
check(a.gifFile(r,{type:'video',verified:true,key:'123'})===null,'ordinary record rejected');
check(a.gifFile(null,gs)?.url===gs.url,'verified direct GIF fallback');
check(a.gifFile(r,gs)===null,'conflicting record blocks direct fallback');
check(a.gifFile(null,{...gs,url:'https://evil.test/tweet_video/abc.mp4'})===null,'untrusted source blocked');
check(source.includes("e=>actGif(e,id,getSnaps,card,b,valid)")&&source.includes("if(await save(record,files[i]))embedded++"),'explicit and ordinary actions separated');
// Verify actual button order in a minimal synthetic DOM, including the viewer.
function fakeElement(){
  return {children:[],className:'',hidden:false,innerHTML:'',textContent:'',setAttribute(){},addEventListener(){},
    appendChild(node){this.children.push(node);},
    insertBefore(node,ref){const i=this.children.indexOf(ref);if(ref===null)this.children.push(node);else if(i>=0)this.children.splice(i,0,node);else throw Error('missing reference');},
    get firstChild(){return this.children[0]||null;},
    querySelector(sel){return this.children.find(n=>'.'+n.className===sel)||null;}};
}
const ui=new Function('GM_getValue','document',instrument)(()=>({}),{createElement:fakeElement});
const gifIcon=btn=>typeof btn.innerHTML==='string'&&btn.innerHTML.includes('<svg')&&btn.innerHTML.includes('viewBox="0 0 24 24"')&&!String(btn.textContent||'').includes('GIF');
const thumb=ui.makeGroup(id,['current'],()=>[gs],null,()=>true,true);
check(thumb.children.length===2&&gifIcon(thumb.children[0])&&thumb.children[0].title==='下載 GIF（轉檔）'&&thumb.children[1].title==='下載當前媒體','GIF icon left of current download');
const viewer=ui.makeGroup(id,['current','all'],()=>[gs],null,()=>true,true);
check(viewer.children.map(b=>b.title).join('|')==='下載 GIF（轉檔）|下載當前媒體|下載此貼文全部媒體','viewer GIF, current, all order');
check(gifIcon(viewer.children[0]),'viewer GIF uses the same icon button');
const ordinary=ui.makeGroup(id,['current'],()=>[{type:'video',verified:true,url:v2}],null,()=>true,true);
check(ordinary.children[0].hidden&&ordinary.children[1].title==='下載當前媒體','ordinary video still hides GIF');
const all=ui.makeGroup(id,['all'],()=>[gs],null,()=>true,false);
check(all.children.length===1&&all.children[0].title==='下載此貼文全部媒體','all-only action unchanged');
const timeline=ui.makeGroup(id,['current','all'],()=>[{type:'photo',verified:true,url:p}],null,()=>true,false);
check(timeline.children.filter(b=>!b.hidden).map(b=>b.title).join('|')==='下載當前媒體|下載此貼文全部媒體','timeline action row current then all');
check(!source.includes('button.kevin-xmd-gif{width:32px;font:600 11px system-ui}'),'GIF is no longer a wider text button');
check(!source.includes('#71767b'),'timeline GIF icon is not dimmed gray');
check(!source.includes('function syncActionRow(')&&!source.includes('function shareControl('),'timeline buttons are not sized or spaced from Share');
const timelineGif=ui.makeGroup(id,['current','all'],()=>[gs],null,()=>true,false);
check(timelineGif.children.filter(b=>!b.hidden).map(b=>b.title).join('|')==='下載 GIF（轉檔）|下載當前媒體|下載此貼文全部媒體','timeline action row is GIF, current, then all');
// Delta frames: decode and composite the whole GIF, then require every displayed frame
// to equal the full-frame quantized image (palette[indices]) pixel for pixel.
function compositeGif(bytes){
  const w=bytes[6]|bytes[7]<<8,h=bytes[8]|bytes[9]<<8,canvas=new Uint8Array(w*h*3),frames=[],rects=[];
  let p=13+19,transparent=-1;
  while(p<bytes.length){
    const b=bytes[p];
    if(b===0x3b)break;
    if(b===0x21){
      if(bytes[p+1]===0xf9){transparent=bytes[p+3]&1?bytes[p+6]:-1;check(((bytes[p+3]>>2)&7)===1,'delta frames use disposal 1');}
      p+=2;while(bytes[p])p+=bytes[p]+1;p++;continue;
    }
    if(b!==0x2c)throw Error('bad block '+b);
    const word=o=>bytes[p+o]|bytes[p+o+1]<<8,left=word(1),top=word(3),fw=word(5),fh=word(7);
    if(!(bytes[p+9]&0x80))throw Error('missing local palette');
    const palette=bytes.subarray(p+10,p+10+768);p+=10+768+1;
    const data=[];while(bytes[p]){const n=bytes[p++];for(let k=0;k<n;k++)data.push(bytes[p+k]);p+=n;}p++;
    const idx=decodeGif(data).output;
    if(idx.length!==fw*fh||left+fw>w||top+fh>h)throw Error('frame rect');
    for(let y=0;y<fh;y++)for(let x=0;x<fw;x++){
      const v=idx[y*fw+x];if(v===transparent)continue;
      const o=((top+y)*w+left+x)*3;canvas[o]=palette[v*3];canvas[o+1]=palette[v*3+1];canvas[o+2]=palette[v*3+2];
    }
    frames.push(canvas.slice());rects.push({left,top,fw,fh,transparent});transparent=-1;
  }
  return {frames,rects};
}
function testDelta(){
  const W=96,H=96,seq=[fineGradient];
  const square=fineGradient.slice();for(let y=40;y<52;y++)for(let x=10;x<30;x++){const i=(y*W+x)*4;square[i]=255;square[i+1]=0;square[i+2]=0;}
  seq.push(square,square.slice());
  const shifted=square.map((v,i)=>i%4===0?Math.min(255,v+1):v);seq.push(shifted);
  // 256 distinct colours: an exact palette with no free slot for transparency.
  const full256=new Uint8Array(W*H*4);for(let j=0;j<W*H;j++){const c=j%256;full256.set([c,255-c,(c*7)%256,255],j*4);}
  seq.push(full256);const nudged=full256.slice();nudged.set([1,254,7,255],0);seq.push(nudged);
  let previous=null,fullPrev=null;const parts=[...a.gifHeader(W,H)],expected=[];let fullSize=0,deltaSize=0;
  for(const rgba of seq){
    const r=a.gifEncodeFrame(rgba,W,H,8,previous);
    const q=r.previous,img=new Uint8Array(W*H*3);
    for(let j=0;j<W*H;j++)img.set(q.palette.subarray(q.indices[j]*3,q.indices[j]*3+3),j*3);
    expected.push(img);
    fullSize+=join(...a.gifFrame(W,H,8,q.indices,q.palette)).length;deltaSize+=join(...r.parts).length;
    parts.push(...r.parts);previous=r.previous;
  }
  parts.push(Uint8Array.of(0x3b));
  const {frames,rects}=compositeGif(join(...parts));
  check(frames.length===seq.length,'delta GIF keeps every frame');
  check(frames.every((f,i)=>f.every((v,k)=>v===expected[i][k])),'every composited delta frame equals the full-frame quantized image');
  check(rects[0].left===0&&rects[0].top===0&&rects[0].fw===W&&rects[0].fh===H&&rects[0].transparent<0,'first frame is a full opaque frame');
  check(rects[1].left<=10&&rects[1].top<=40&&rects[1].left+rects[1].fw>=30&&rects[1].top+rects[1].fh>=52,'changed area is inside the encoded rectangle');
  // Exact-colour frames (<=256 colours) keep unchanged pixels' RGB, so the crop is tight.
  const tile=new Uint8Array(W*H*4);for(let j=0;j<W*H;j++){const c=(j%W>>3)*16;tile.set([c,c,200,255],j*4);}
  const tileSquare=tile.slice();for(let y=40;y<52;y++)for(let x=10;x<30;x++)tileSquare.set([255,0,0,255],(y*W+x)*4);
  const t0=a.gifEncodeFrame(tile,W,H,8,null),t1=a.gifEncodeFrame(tileSquare,W,H,8,t0.previous),d=t1.parts[0];
  const word=o=>d[o]|d[o+1]<<8;
  check(word(9)===10&&word(11)===40&&word(13)===20&&word(15)===12,'exact-colour change is cropped to its bounding rectangle');
  check(rects[2].fw===1&&rects[2].fh===1&&rects[2].transparent>=0,'identical frame keeps its delay as one transparent pixel');
  check(rects[5].fw===1&&rects[5].fh===1&&rects[5].transparent>=0,'single changed pixel stays a 1x1 frame');
  const allUsed=a.gifDelta(2,1,Uint8Array.of(0,1),(()=>{const p=new Uint8Array(768);p.set([9,9,9],3);return p;})(),{indices:Uint8Array.of(0,0),palette:new Uint8Array(768)});
  check(allUsed.left===1&&allUsed.width===1&&allUsed.indices[0]===1,'only the changed pixel is encoded');
  const noSlotPalette=new Uint8Array(768);for(let i=0;i<256;i++)noSlotPalette.set([i,i,i],i*3);
  // 258 pixels: changed pixels use all 256 indices; pixel 128 is unchanged (same RGB via another entry).
  const noSlotIdx=Uint8Array.from({length:258},(_,i)=>i<256?i:i===256?0:128);
  const prevPalette=new Uint8Array(768);for(let i=0;i<256;i++)prevPalette.set([1,2,3],i*3);prevPalette.set([128,128,128],15);
  const prevIdx=new Uint8Array(258);prevIdx[128]=5;
  const noSlot=a.gifDelta(258,1,noSlotIdx,noSlotPalette,{indices:prevIdx,palette:prevPalette});
  check(noSlot.transparent===-1&&noSlot.width===258&&noSlot.indices.every((v,k)=>v===noSlotIdx[k]),'no transparency when every palette slot is in use; unchanged pixels keep their index');
  check(a.gifDelta(4,1,new Uint8Array(4),new Uint8Array(768),{indices:new Uint8Array(3),palette:new Uint8Array(768)})===null,'size mismatch encodes a full frame');
  check(deltaSize<fullSize*0.75,'delta frames shrink a mostly static sequence ('+deltaSize+' vs '+fullSize+' bytes)');
}
testDelta();
// Worker code is self-contained and byte-identical to the synchronous encoder.
function fakeSignal(){
  const listeners=new Set();
  return {aborted:false,addEventListener(type,fn){listeners.add(fn);},removeEventListener(type,fn){listeners.delete(fn);},
    abort(){this.aborted=true;for(const fn of [...listeners])fn();},get listenerCount(){return listeners.size;}};
}
async function testWorker(){
  const workerSource=a.gifWorkerSource();
  const frames=[fineGradient, fineGradient.map((v,i)=>i%4===0?Math.min(255,v+1):v)];
  const flat=parts=>Array.from(join(...parts));
  let previous=null;const expected=[];
  for(const rgba of frames){const r=a.gifEncodeFrame(rgba,96,96,8,previous);previous=r.previous;expected.push(flat(r.parts));}
  let sent,transferList;const self={postMessage(data,transfer){sent=data;transferList=transfer;}};
  new Function('self',workerSource)(self);
  check(sent?.ready===true,'worker announces readiness after loading');
  for(let i=0;i<frames.length;i++){
    self.onmessage({data:{buffer:frames[i].slice().buffer,w:96,h:96,delay:8}});
    check(flat(sent.parts).join(',')===expected[i].join(','),'worker encoder byte parity frame '+i);
    check(transferList.length===3&&!transferList.includes(sent.parts[1].buffer),'palette stays available for temporal reuse');
  }
  const revoked=[];let constructed=0,terminated=0,lastWorker=null;
  class TextBlob{constructor(parts){this.source=parts.join('');}}
  const mockURL={createObjectURL(blob){return blob.source;},revokeObjectURL(url){revoked.push(url);}};
  class FakeWorker{
    // Deliver asynchronously like a real worker, so the top-level ready message is not lost.
    constructor(source){constructed++;lastWorker=this;this.self={postMessage:(data)=>queueMicrotask(()=>this.onmessage?.({data}))};new Function('self',source)(this.self);}
    postMessage(data,transfer){this.transfer=transfer;this.self.onmessage({data});}
    terminate(){terminated++;}
  }
  const factory=(WorkerClass)=>new Function('GM_getValue','Worker','URL','Blob',instrument)(()=>({}),WorkerClass,mockURL,TextBlob).createGifWorker;
  const signal=fakeSignal(),encoder=factory(FakeWorker)(signal,Date.now()+10000);
  await encoder.ready;
  const data=frames[0].slice();
  check(flat(await encoder.encode(data,96,96,8)).join(',')===expected[0].join(','),'worker client receives identical bytes');
  check(lastWorker.transfer[0]===data.buffer,'RGBA buffer passed as transferable');
  encoder.close();encoder.close();
  check(terminated===1&&revoked.length===1&&signal.listenerCount===0,'worker cleanup is idempotent');
  class Blocked{constructor(){throw Error('CSP');}}
  check(factory(Blocked)(fakeSignal(),Date.now()+10000)===null&&revoked.length===2,'constructor failure releases URL and selects fallback');
  class Pending extends FakeWorker{postMessage(){}}
  const sig=fakeSignal(),waiting=factory(Pending)(sig,Date.now()+10000);
  await waiting.ready;
  const promise=waiting.encode(frames[0].slice(),96,96,8);
  sig.abort();let cancelled=false;try{await promise;}catch(e){cancelled=e.message==='gif-cancelled';}
  check(cancelled&&sig.listenerCount===0&&terminated===2,'abort terminates pending worker and rejects');
  const failSig=fakeSignal(),failing=factory(Pending)(failSig,Date.now()+10000);
  await failing.ready;
  const failure=failing.encode(frames[0].slice(),96,96,8);
  lastWorker.onerror({preventDefault(){}});let failed=false;try{await failure;}catch(e){failed=e.message==='gif-worker';}
  check(failed&&failSig.listenerCount===0&&terminated===3,'async worker error releases resources');
  // Startup and encoding failures are distinct: only a worker that never becomes ready falls back.
  const rejection=async promise=>{try{await promise;return 'resolved';}catch(e){return e.message;}};
  class Silent{constructor(){lastWorker=this;}postMessage(){}terminate(){terminated++;}}
  let before=terminated,started=Date.now();
  const silentSig=fakeSignal(),silent=factory(Silent)(silentSig,Date.now()+180000,40);
  check(await rejection(silent.ready)==='gif-worker-start'&&Date.now()-started<2000,'silent worker fails startup quickly, not after the 180 s budget');
  check(terminated===before+1&&silentSig.listenerCount===0&&await rejection(silent.encode(frames[0].slice(),96,96,8))==='gif-worker','silent worker is cleaned up and cannot encode');
  before=terminated;
  const earlySig=fakeSignal(),early=factory(Silent)(earlySig,Date.now()+10000);
  lastWorker.onerror({preventDefault(){}});
  check(await rejection(early.ready)==='gif-worker-start'&&terminated===before+1&&earlySig.listenerCount===0,'error before readiness is a startup failure');
  const shortSig=fakeSignal(),short=factory(Silent)(shortSig,Date.now()+30,60000);started=Date.now();
  check(await rejection(short.ready)==='gif-worker-start'&&Date.now()-started<2000,'startup wait is bounded by the conversion deadline');
  const abortSig=fakeSignal(),aborting=factory(Silent)(abortSig,Date.now()+10000);
  abortSig.abort();
  check(await rejection(aborting.ready)==='gif-cancelled','abort before readiness reports cancellation');
  before=terminated;
  const badSig=fakeSignal(),bad=factory(FakeWorker)(badSig,Date.now()+10000);
  await bad.ready;
  check(await rejection(bad.encode(frames[0].slice(),95,96,8))==='gif-frame-size'&&terminated===before+1&&badSig.listenerCount===0,'encoder error after readiness is reported as an encode error');
  class Garbage extends FakeWorker{constructor(source){super(source);this.self.postMessage({error:'<script>'});}}
  const garbageSig=fakeSignal(),garbage=factory(Garbage)(garbageSig,Date.now()+10000);
  check(await rejection(garbage.ready)==='resolved','ready precedes later messages');
  const oddSig=fakeSignal(),odd=factory(class extends FakeWorker{postMessage(){queueMicrotask(()=>this.onmessage?.({data:{error:'<script>'}}));}})(oddSig,Date.now()+10000);
  await odd.ready;
  check(await rejection(odd.encode(frames[0].slice(),96,96,8))==='gif-encode','unknown worker error codes are normalised');
  garbage.close();
  check(source.includes("if(signal.aborted||e.message!=='gif-worker-start')throw e;")&&!source.includes('i!==0')&&source.includes("encoder?.close();video.pause()"),'convertGif falls back only on startup failure; worker always cleaned');
  // Run a real isolated thread in Node CI as well as the deterministic fake.
  if(typeof process!=='undefined'&&process.versions?.node){
    const {Worker:NodeWorker}=require('node:worker_threads');
    class NodeAdapter{
      constructor(source){
        const bootstrap="const {parentPort}=require('node:worker_threads');const self={postMessage:(...args)=>parentPort.postMessage(...args)};parentPort.on('message',data=>self.onmessage({data}));\n";
        this.worker=new NodeWorker(bootstrap+source,{eval:true});
        this.worker.on('message',data=>this.onmessage?.({data}));this.worker.on('error',error=>this.onerror?.(error));
      }
      postMessage(data,transfer){this.worker.postMessage(data,transfer);}
      terminate(){this.worker.terminate();}
    }
    const real=factory(NodeAdapter)(fakeSignal(),Date.now()+30000);
    try{
      await real.ready;
      check(true,'real thread completes the readiness handshake');
      for(let i=0;i<frames.length;i++){
        const buffer=frames[i].slice(),promise=real.encode(buffer,96,96,8);
        check(buffer.byteLength===0,'real thread transfers RGBA ownership '+i);
        check(flat(await promise).join(',')===expected[i].join(','),'real thread byte parity '+i);
      }
    }finally{real.close();}
  }
}
async function testDownload(){
  const downloads=[];
  const direct=new Function('GM_getValue','GM_download',instrument)(()=>({metadata:false,gifMode:'both'}),opts=>{downloads.push(opts);opts.onload();});
  check(await direct.save(animated,animated.files[0])===false,'direct MP4 save without metadata');
  check(downloads.length===1&&downloads[0].url===v2&&downloads[0].name.endsWith('.mp4'),'one source MP4 download even with old both preference');
  const photoRecord=a.parseRecord({...raw,mediaDetails:[{type:'photo',media_url_https:p}]},id);
  await direct.save(photoRecord,photoRecord.files[0]);
  check(downloads.length===2&&downloads[1].url.endsWith('name=orig')&&downloads[1].name.endsWith('.jpg'),'original photo download unaffected');
  await direct.save(r,r.files[1]);
  check(downloads.length===3&&downloads[2].url===v2&&downloads[2].name.endsWith('.mp4'),'ordinary video download unaffected');
  const fallback=new Function('GM_getValue','GM_download','GM_xmlhttpRequest',instrument)(()=>({metadata:true}),opts=>{downloads.push(opts);opts.onload();},opts=>opts.onerror());
  check(await fallback.save(animated,animated.files[0])===false&&downloads.length===4&&downloads[3].url===v2,'metadata request failure falls back to source MP4');
  await testWorker();
  console.log(n+' regression checks passed');
}
testDownload().catch(error=>{console.error(error);process.exitCode=1;});
