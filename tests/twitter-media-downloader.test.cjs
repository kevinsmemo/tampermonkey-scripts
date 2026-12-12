// Dependency-free tests. Run: node tests/twitter-media-downloader.test.cjs
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../scripts/twitter-media-downloader.user.js'),'utf8');
const marker='  start();\n})();';
assert.ok(source.includes(marker));
const instrument=source.replace(marker,'  return {identity,photo,mp4,posterKey,bestVideo,parseRecord,filename,matchFile,xmpPacket,xmpEmbed,videoKey,sameBox,uniqueIdentity,cardIdentity,tileOwned,prefs,save};\n})();').replace('(() => {','return (() => {');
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
check(!a.tileOwned(foreignMedia,card,{id:'123'}),'other tweet media excluded');
check(a.uniqueIdentity([{id:'1'},{id:'2'}])===null,'ambiguous identity rejected');
check(source.includes('檢查腳本執行狀態'),'runtime status menu');


// Animated GIFs use the existing MP4 download path without re-encoding.
check(!/convertGif|gifModeFor|GIF_OUTPUT_LIMIT|GIF_INPUT_LIMIT|gifLZW|GIF 格式/.test(source),'conversion implementation and menu removed');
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
check(source.includes("// @version      1.1.2")&&source.includes("const VERSION='1.1.2'"),'version consistent');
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
  console.log(n+' regression checks passed');
}
testDownload().catch(error=>{console.error(error);process.exitCode=1;});
