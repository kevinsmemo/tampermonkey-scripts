// DOM lifecycle checks for the timeline download button.
// Run: node tests/twitter-media-downloader-buttons.test.cjs
// Uses local Chrome when available; live x.com is not required.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'../scripts/twitter-media-downloader.user.js'),'utf8');
const userscript=source.split('==/UserScript==')[1];
assert.ok(userscript&&userscript.includes('function bindCard'),'userscript body');

const chromePath=['google-chrome','google-chrome-stable','chromium','chromium-browser']
  .map(name=>{try{return require('node:child_process').execFileSync('which',[name],{encoding:'utf8'}).trim();}catch(_){return '';}})
  .find(Boolean);
if(!chromePath){
  console.log('skip: Chrome is required for tweet button lifecycle checks');
  process.exit(0);
}

const fixture=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;font:14px sans-serif}
article{width:560px;padding:12px}
.media-outer,[data-testid="videoPlayer"],[data-testid="videoComponent"]{position:relative;width:480px;height:270px;background:#111}
video,.poster{width:480px;height:270px;display:block}
[role="group"]{display:flex;align-items:center;gap:18px;margin-top:10px}
[role="group"]>button,[role="group"]>a{width:36px;height:36px}
.space-between-bar{display:flex;align-items:center;justify-content:space-between;width:560px;margin-top:10px}
.space-between-bar button{width:36px;height:36px}
.trail{display:flex;align-items:center}
</style></head><body><div id="timeline"></div>
<script>
window.GM_getValue=()=>({metadata:false,progress:false,debug:false});
window.GM_setValue=()=>{};
window.__downloads=[];
window.GM_download=o=>{window.__downloads.push(o.url||o.name);o.onload&&o.onload();};
window.GM_xmlhttpRequest=o=>{
  const url=String(o.url||'');
  if(url.includes('tweet-result')&&url.includes('3234567890123456789')){
    const body=JSON.stringify({id_str:'3234567890123456789',user:{screen_name:'test'},created_at:'2026-12-29T20:25:22.000Z',text:'photos',mediaDetails:[
      {type:'photo',media_url_https:'https://pbs.twimg.com/media/aaa?format=jpg&name=small'},
      {type:'photo',media_url_https:'https://pbs.twimg.com/media/bbb?format=jpg&name=small'}
    ]});
    o.onload&&o.onload({status:200,finalUrl:url,responseText:body});
    return;
  }
  o.onerror&&o.onerror();
};
window.GM_registerMenuCommand=()=>{};
function fakeImg(src){
  const img=document.createElement('img');
  img.className='poster';img.src=src;img.alt='Video thumbnail';
  Object.defineProperty(img,'complete',{configurable:true,get(){return true;}});
  Object.defineProperty(img,'naturalWidth',{configurable:true,get(){return 480;}});
  Object.defineProperty(img,'naturalHeight',{configurable:true,get(){return 270;}});
  return img;
}
function mountPlayer(outer,id){
  outer.innerHTML='';
  const player=document.createElement('div');
  player.setAttribute('data-testid','videoPlayer');
  const component=document.createElement('div');
  component.setAttribute('data-testid','videoComponent');
  const video=document.createElement('video');
  video.poster='https://pbs.twimg.com/ext_tw_video_thumb/'+id+'/pu/img/poster.jpg';
  video.src='https://video.twimg.com/ext_tw_video/'+id+'/pu/vid/1280x720/clip.mp4';
  component.appendChild(video);
  component.appendChild(fakeImg(video.poster));
  player.appendChild(component);
  outer.appendChild(player);
}
function mountBar(article,id){
  const old=article.querySelector('[role="group"]');
  if(old)old.remove();
  const bar=document.createElement('div');
  bar.setAttribute('role','group');
  for(const [testid,label] of [['reply','Reply'],['retweet','Repost'],['like','Like']]){
    const b=document.createElement('button');
    b.setAttribute('data-testid',testid);b.setAttribute('aria-label',label);bar.appendChild(b);
  }
  const analytics=document.createElement('a');
  analytics.href='https://x.com/test/status/'+id+'/analytics';
  analytics.textContent='12';bar.appendChild(analytics);
  const share=document.createElement('button');
  share.setAttribute('aria-label','Share post');bar.appendChild(share);
  article.appendChild(bar);
}
function fakePhoto(key){
  const img=document.createElement('img');
  img.src='https://pbs.twimg.com/media/'+key+'?format=jpg&name=small';
  Object.defineProperty(img,'complete',{configurable:true,get(){return true;}});
  Object.defineProperty(img,'naturalWidth',{configurable:true,get(){return 400;}});
  Object.defineProperty(img,'naturalHeight',{configurable:true,get(){return 300;}});
  return img;
}
function makePhotoTweet(id){
  const article=document.createElement('article');
  article.setAttribute('data-testid','tweet');
  article.setAttribute('role','article');
  const permalink=document.createElement('a');
  permalink.href='https://x.com/test/status/'+id;
  permalink.appendChild(document.createElement('time'));
  article.appendChild(permalink);
  const row=document.createElement('div');
  row.style.display='flex';
  for(const [key,left] of [['aaa','-220px'],['bbb','0px']]){
    const photo=document.createElement('div');
    photo.setAttribute('data-testid','tweetPhoto');
    photo.style.cssText='position:relative;width:200px;height:160px;margin-left:'+left;
    photo.appendChild(fakePhoto(key));
    row.appendChild(photo);
  }
  article.appendChild(row);
  mountBar(article,id);
  return article;
}
function mountGif(article,href,thumbOnly){
  const link=document.createElement('a');
  link.href=href;
  if(thumbOnly){
    const img=document.createElement('img');
    img.src='https://pbs.twimg.com/tweet_video_thumb/HaqJsFSWUAIt7cC.jpg';
    Object.defineProperty(img,'complete',{configurable:true,get(){return true;}});
    Object.defineProperty(img,'naturalWidth',{configurable:true,get(){return 396;}});
    Object.defineProperty(img,'naturalHeight',{configurable:true,get(){return 360;}});
    link.appendChild(img);
  }else{
    const player=document.createElement('div');
    player.setAttribute('data-testid','videoPlayer');
    const video=document.createElement('video');
    video.poster='https://pbs.twimg.com/tweet_video_thumb/HaqJsFSWUAIt7cC.jpg';
    video.src='https://video.twimg.com/tweet_video/HaqJsFSWUAIt7cC.mp4';
    player.appendChild(video);
    link.appendChild(player);
  }
  article._outer.appendChild(link);
}
function makeGifTweet(id,href,thumbOnly){
  const article=makeTweet(id,{noBar:true});
  article._outer.innerHTML='';
  mountGif(article,href,thumbOnly);
  mountBar(article,id);
  return article;
}
function makeQuoteTweet(id,opts={}){
  const article=document.createElement('article');
  article.setAttribute('data-testid','tweet');
  article.setAttribute('role','article');
  const permalink=document.createElement('a');
  permalink.href='https://x.com/test/status/'+id;
  permalink.appendChild(document.createElement('time'));
  article.appendChild(permalink);
  if(opts.nested){
    const frame=document.createElement('div');
    frame.setAttribute('data-slot','embedded-tweet-frame');
    const inner=document.createElement('article');
    inner.setAttribute('data-testid','tweet');
    inner.setAttribute('role','article');
    const innerLink=document.createElement('a');
    innerLink.href='https://x.com/other/status/999';
    innerLink.appendChild(document.createElement('time'));
    inner.appendChild(innerLink);
    const photo=document.createElement('a');
    photo.href='https://x.com/other/status/999/photo/1';
    photo.setAttribute('data-testid','tweetPhoto');
    photo.appendChild(fakePhoto('quoted'));
    inner.appendChild(photo);
    frame.appendChild(inner);
    article.appendChild(frame);
  }else{
    const quote=document.createElement('div');
    quote.setAttribute('role','link');
    quote.setAttribute('data-testid','quoteTweet');
    const text=document.createElement('div');
    text.setAttribute('data-testid','tweetText');
    text.textContent='quoted post';
    quote.appendChild(text);
    const quotedLink=document.createElement('a');
    quotedLink.href='https://x.com/other/status/999';
    quotedLink.appendChild(document.createElement('time'));
    quote.appendChild(quotedLink);
    const photo=document.createElement('a');
    photo.href='https://x.com/other/status/999/photo/1';
    photo.setAttribute('data-testid','tweetPhoto');
    photo.appendChild(fakePhoto('quoted'));
    quote.appendChild(photo);
    article.appendChild(quote);
  }
  mountBar(article,id);
  return article;
}
function makeReplyTweet(id,opts={}){
  const article=document.createElement('article');
  article.setAttribute('data-testid','tweet');
  article.setAttribute('role','article');
  const permalink=document.createElement('a');
  permalink.href='https://x.com/test/status/'+id;
  permalink.appendChild(document.createElement('time'));
  article.appendChild(permalink);
  const replyTo=document.createElement('div');
  const parent=document.createElement('a');
  parent.href='https://x.com/other/status/999';
  parent.textContent='Replying to @other';
  replyTo.appendChild(parent);
  article.appendChild(replyTo);
  article._outer=document.createElement('div');
  article.appendChild(article._outer);
  if(opts.gif)mountGif(article,'https://x.com/amx_zaxtr/status/2137672392860389458/video/1');
  else{
    const photo=document.createElement('a');
    photo.href='https://x.com/test/status/'+id+'/photo/1';
    photo.setAttribute('data-testid','tweetPhoto');
    photo.appendChild(fakePhoto('reply'));
    article._outer.appendChild(photo);
  }
  mountBar(article,id);
  if(opts.pluralReply){
    const reply=article.querySelector('[data-testid="reply"]');
    reply.removeAttribute('data-testid');
    reply.setAttribute('aria-label','11 Replies');
  }
  return article;
}
function makeNewUiGifTweet(id,sourceHref){
  const article=document.createElement('article');
  // Live X wraps the GIF, timestamp, and Views permalink together. The
  // action row sits outside that column, so identity must keep those
  // permalinks even though the same column also contains the video.
  const column=document.createElement('div');
  column.className='flex flex-col gap-3';
  const text=document.createElement('div');
  text.textContent='reused gif';
  column.appendChild(text);
  const media=document.createElement('div');
  media.style.cssText='position:relative;width:396px;height:360px;background:#111';
  const video=document.createElement('video');
  video.poster='https://pbs.twimg.com/tweet_video_thumb/HaqJsFSWUAIt7cC.jpg';
  video.src='https://video.twimg.com/tweet_video/HaqJsFSWUAIt7cC.mp4';
  media.appendChild(video);
  const overlay=document.createElement('div');
  overlay.setAttribute('data-press-control','');
  const badge=document.createElement('div');
  badge.textContent='GIF';
  overlay.appendChild(badge);
  const source=document.createElement('a');
  source.href=sourceHref;
  source.textContent='ZaxtR';
  overlay.appendChild(source);
  media.appendChild(overlay);
  column.appendChild(media);
  const permalink=document.createElement('a');
  permalink.href='https://x.com/test/status/'+id;
  permalink.textContent='9:05 AM · Dec 29, 2026';
  column.appendChild(permalink);
  const views=document.createElement('a');
  views.href='https://x.com/test/status/'+id;
  views.textContent='1.3M Views';
  column.appendChild(views);
  article.appendChild(column);
  const bar=document.createElement('div');
  bar.setAttribute('role','group');
  bar.className='space-between-bar';
  bar.setAttribute('aria-label','781 replies, 3950 reposts, 32786 likes, 5034 bookmarks, 1329179 views');
  for(const label of ['781 Replies. Reply','3950 reposts. Repost','32786 Likes. Like']){
    const b=document.createElement('button');
    b.setAttribute('aria-label',label);bar.appendChild(b);
  }
  const trail=document.createElement('div');
  trail.className='trail';
  const bookmark=document.createElement('button');
  bookmark.setAttribute('aria-label','Bookmark');
  const share=document.createElement('button');
  share.setAttribute('aria-label','Share');
  trail.appendChild(bookmark);trail.appendChild(share);
  bar.appendChild(trail);
  article.appendChild(bar);
  return article;
}
function makeTweet(id,opts={}){
  const article=document.createElement('article');
  article.setAttribute('data-testid','tweet');
  article.setAttribute('role','article');
  const permalink=document.createElement('a');
  permalink.href='https://x.com/test/status/'+id;
  permalink.appendChild(document.createElement('time'));
  article.appendChild(permalink);
  const outer=document.createElement('div');
  outer.className='media-outer';
  article.appendChild(outer);
  article._outer=outer;
  if(opts.staticPlayer){
    mountPlayer(outer,id);
    outer.style.position='static';
    outer.querySelector('[data-testid="videoPlayer"]').style.position='static';
    outer.querySelector('[data-testid="videoComponent"]').style.position='static';
  }else mountPlayer(outer,id);
  if(!opts.noBar)mountBar(article,id);
  return article;
}
function snapshot(){
  const groups=[...document.querySelectorAll('.kevin-xmd')];
  return {
    total:groups.length,
    overlays:document.querySelectorAll('.kevin-xmd-overlay').length,
    actions:document.querySelectorAll('.kevin-xmd-actions').length,
    downloadButtons:[...document.querySelectorAll('.kevin-xmd button')].filter(b=>/下載/.test(b.title||'')).length,
    titles:[...document.querySelectorAll('.kevin-xmd-actions button')].filter(b=>!b.hidden).map(b=>b.title),
    gif:(()=>{
      const b=document.querySelector('.kevin-xmd-actions .kevin-xmd-gif');
      if(!b||b.hidden)return null;
      const svg=b.querySelector('svg');
      const box=el=>{const r=el.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
      const current=document.querySelector('.kevin-xmd-actions button[title="下載當前媒體"]');
      const all=document.querySelector('.kevin-xmd-actions button[title="下載此貼文全部媒體"]');
      const share=document.querySelector('[role="group"] button[aria-label="Share post"],[role="group"] button[aria-label="Share"]');
      const gap=(a,c)=>a&&c?Math.round(c.getBoundingClientRect().left-a.getBoundingClientRect().right):null;
      return {
        text:(b.textContent||'').trim(),
        hasSvg:!!svg,
        color:getComputedStyle(b).color,
        button:box(b),
        svg:svg?box(svg):null,
        current:current?box(current):null,
        all:all?box(all):null,
        share:share?box(share):null,
        currentSvg:current?.querySelector('svg')?box(current.querySelector('svg')):null,
        gaps:{shareGif:gap(share,b),gifCurrent:gap(b,current),currentAll:gap(current,all)}
      };
    })(),
    sameNode:window.__control?document.querySelector('.kevin-xmd-actions')===window.__control:false,
    placements:groups.map(g=>({
      overlay:g.classList.contains('kevin-xmd-overlay'),
      actions:g.classList.contains('kevin-xmd-actions'),
      parent:g.parentElement&&(g.parentElement.getAttribute('data-testid')||g.parentElement.getAttribute('role')||g.parentElement.className),
      afterShare:!!g.previousElementSibling&&/share|分享/i.test(g.previousElementSibling.getAttribute('aria-label')||g.previousElementSibling.getAttribute('title')||'')
    })),
    downloads:window.__downloads.slice()
  };
}
window.__run=async function(script){
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const steps=[];
  const record=async (name,ms=400)=>{await wait(ms);steps.push({name,...snapshot()});};
  const tweet=makeTweet('1234567890123456789');
  document.getElementById('timeline').appendChild(tweet);
  const el=document.createElement('script');el.textContent=script;document.body.appendChild(el);
  await record('initial');
  window.__control=document.querySelector('.kevin-xmd-actions');
  mountPlayer(tweet._outer,'1234567890123456789');
  steps.push({name:'player-replaced-immediate',...snapshot()});
  await record('player-replaced');
  const like=tweet.querySelector('[data-testid="like"]');
  like.setAttribute('aria-label','Liked');
  tweet.querySelector('a[href*="/analytics"]').textContent='13';
  await wait(0);
  steps.push({name:'action-updated-microtask',...snapshot()});
  await record('action-updated');
  const liveBar=tweet.querySelector('[role="group"]');
  const kept=[...liveBar.childNodes];
  liveBar.replaceChildren(...kept.filter(n=>!(n.classList&&n.classList.contains('kevin-xmd'))));
  steps.push({name:'control-stripped-immediate',...snapshot()});
  await wait(0);
  steps.push({name:'control-stripped-microtask',...snapshot()});
  await record('control-stripped');
  const reply=tweet.querySelector('[data-testid="reply"]');
  reply.remove();
  await wait(0);
  steps.push({name:'reply-missing-microtask',...snapshot()});
  await record('reply-missing');
  mountBar(tweet,'1234567890123456789');
  await wait(0);
  steps.push({name:'bar-restored-microtask',...snapshot()});
  await record('bar-restored');
  mountBar(tweet,'1234567890123456789');
  steps.push({name:'bar-replaced-immediate',...snapshot()});
  await wait(0);
  steps.push({name:'bar-replaced-microtask',...snapshot()});
  await record('bar-replaced');
  mountPlayer(tweet._outer,'1234567890123456789');
  mountBar(tweet,'1234567890123456789');
  steps.push({name:'full-rerender-immediate',...snapshot()});
  await wait(0);
  steps.push({name:'full-rerender-microtask',...snapshot()});
  await record('full-rerender');
  document.getElementById('timeline').innerHTML='';
  await wait(200);
  const fallback=makeTweet('2234567890123456789',{staticPlayer:true});
  document.getElementById('timeline').appendChild(fallback);
  await record('fallback-static-player');
  document.getElementById('timeline').innerHTML='';
  window.__downloads=[];
  await wait(200);
  const photos=makePhotoTweet('3234567890123456789');
  document.getElementById('timeline').appendChild(photos);
  await record('multi-photo');
  photos.querySelector('.kevin-xmd-actions button[title="下載當前媒體"]').click();
  for(let i=0;i<20&&window.__downloads.length<1;i++)await wait(50);
  await record('multi-photo-current');
  window.__downloads=[];
  photos.querySelector('.kevin-xmd-actions button[title="下載此貼文全部媒體"]').click();
  for(let i=0;i<20&&window.__downloads.length<2;i++)await wait(50);
  await record('multi-photo-all');
  const extra=async(name,node)=>{
    document.getElementById('timeline').innerHTML='';
    window.__control=null;
    await wait(200);
    document.getElementById('timeline').appendChild(node);
    await record(name);
  };
  await extra('gif-foreign-permalink',makeGifTweet('2137923890345349300','https://x.com/amx_zaxtr/status/2137672392860389458/video/1'));
  await extra('gif-thumb-only',makeGifTweet('2137923890345349301','https://x.com/liuxq9109/status/2137923890345349301/video/1',true));
  await extra('quote-quoted-media',makeQuoteTweet('4234567890123456789'));
  await extra('quote-nested-article',makeQuoteTweet('5234567890123456789',{nested:true}));
  await extra('reply-foreign-gif',makeReplyTweet('6234567890123456789',{gif:true}));
  await extra('reply-plural-label',makeReplyTweet('7234567890123456789',{pluralReply:true}));
  await extra('new-ui-reused-gif',makeNewUiGifTweet('2137837490728022041','https://x.com/AmX_ZaxTr/status/2137672392860389458'));
  await extra('new-ui-own-gif',makeNewUiGifTweet('2137912431292866978','https://x.com/QiaoKeKai999/status/2137912431292866978'));
  return steps;
};
</script></body></html>`;

function cdp(ws){
  let id=0;const pending=new Map();
  ws.addEventListener('message',ev=>{
    const msg=JSON.parse(ev.data);
    if(msg.id&&pending.has(msg.id)){
      const {resolve,reject}=pending.get(msg.id);pending.delete(msg.id);
      msg.error?reject(new Error(JSON.stringify(msg.error))):resolve(msg.result);
    }
  });
  return (method,params={})=>new Promise((resolve,reject)=>{
    const n=++id;pending.set(n,{resolve,reject});
    ws.send(JSON.stringify({id:n,method,params}));
  });
}

async function waitChrome(port){
  for(let i=0;i<40;i++){
    try{
      const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
      const page=pages.find(p=>p.type==='page')||pages[0];
      if(page?.webSocketDebuggerUrl)return page.webSocketDebuggerUrl;
    }catch(_){}
    await new Promise(r=>setTimeout(r,150));
  }
  throw new Error('chrome debug port did not open');
}

(async()=>{
  const port=9333+Math.floor(Math.random()*200);
  const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'xmd-btn-'));
  const chrome=spawn(chromePath,['--headless=new','--disable-gpu','--no-sandbox','--remote-debugging-port='+port,'--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  let n=0;const check=(ok,label)=>{assert.ok(ok,label);n++;};
  try{
    const ws=new WebSocket(await waitChrome(port));
    await new Promise((res,rej)=>{ws.addEventListener('open',res);ws.addEventListener('error',rej);});
    const send=cdp(ws);
    await send('Page.enable');await send('Runtime.enable');
    const frameId=(await send('Page.getFrameTree')).frameTree.frame.id;
    await send('Page.setDocumentContent',{frameId,html:fixture});
    const evaluated=await send('Runtime.evaluate',{expression:'window.__run('+JSON.stringify(userscript)+')',awaitPromise:true,returnByValue:true});
    if(evaluated.exceptionDetails)throw new Error(evaluated.exceptionDetails.text+' '+JSON.stringify(evaluated.exceptionDetails.exception||{}));
    const steps=evaluated.result.value;
    const byName=Object.fromEntries(steps.map(s=>[s.name,s]));
    const oneVisible=step=>step.total===1&&step.downloadButtons>=2;
    const pair=step=>step.titles.includes('下載當前媒體')&&step.titles.includes('下載此貼文全部媒體');
    const onActionRow=step=>oneVisible(step)&&pair(step)&&step.overlays===0&&step.actions===1&&step.placements.every(p=>p.actions&&(p.parent==='group'||p.afterShare));
    const staysMounted=step=>onActionRow(step)&&step.sameNode;
    check(onActionRow(byName.initial),'single-video tweet shows current and all download buttons beside Share');
    check(byName.initial.overlays===0,'timeline control is not placed on the video');
    check(staysMounted(byName['player-replaced-immediate']),'player re-render leaves the same action-row control mounted');
    check(staysMounted(byName['player-replaced']),'download control stays beside Share after the video player is replaced');
    check(staysMounted(byName['action-updated-microtask'])&&staysMounted(byName['action-updated']),'like and analytics updates keep the same download control mounted');
    check(byName['control-stripped-immediate'].overlays===0,'stripping the action-row control does not spawn a video overlay');
    check(staysMounted(byName['control-stripped-microtask'])&&staysMounted(byName['control-stripped']),'stripped action-row control is remounted as the same node');
    check(staysMounted(byName['reply-missing-microtask'])&&staysMounted(byName['reply-missing']),'temporary reply-button loss does not remove the download control');
    check(onActionRow(byName['bar-restored-microtask'])&&onActionRow(byName['bar-restored']),'download control returns beside Share after the action row is restored');
    check(byName['bar-replaced-immediate'].overlays===0&&byName['bar-replaced-immediate'].total<=1,'action-row re-render does not spawn a video overlay');
    check(onActionRow(byName['bar-replaced-microtask'])&&onActionRow(byName['bar-replaced']),'download control returns beside Share after the action row is replaced');
    check(byName['full-rerender-immediate'].overlays===0&&byName['full-rerender-immediate'].total<=1,'full tweet re-render does not spawn a video overlay');
    check(onActionRow(byName['full-rerender-microtask'])&&onActionRow(byName['full-rerender']),'download control returns beside Share after player and action row are both replaced');
    check(onActionRow(byName['fallback-static-player']),'static video still uses the action-row control beside Share');
    check(onActionRow(byName['multi-photo']),'multi-photo tweet shows current and all download buttons beside Share');
    check(byName['multi-photo-current'].downloads.length===1&&/media\/bbb/.test(byName['multi-photo-current'].downloads[0]),'current download saves the visible photo');
    check(byName['multi-photo-all'].downloads.length===2&&byName['multi-photo-all'].downloads.some(u=>/media\/aaa/.test(u))&&byName['multi-photo-all'].downloads.some(u=>/media\/bbb/.test(u)),'all download saves every photo on the post');
    check(onActionRow(byName['gif-foreign-permalink'])&&byName['gif-foreign-permalink'].titles.includes('下載 GIF（轉檔）'),'GIF whose media permalink names the original post still shows action-row buttons');
    const gifUi=byName['gif-foreign-permalink'].gif;
    check(gifUi&&gifUi.hasSvg&&gifUi.text===''&&gifUi.color==='rgb(113, 118, 123)','timeline GIF control is a gray icon, not a text label');
    check(gifUi.button.w===gifUi.current.w&&gifUi.button.h===gifUi.current.h&&gifUi.button.w===gifUi.all.w&&gifUi.button.h===gifUi.all.h,'GIF, current, and all buttons are the same size');
    check(gifUi.share&&gifUi.button.w===gifUi.share.w&&gifUi.button.h===gifUi.share.h&&gifUi.current.w===gifUi.share.w&&gifUi.all.w===gifUi.share.w,'GIF, current, and all buttons match the Share button size');
    check(gifUi.svg.w===gifUi.currentSvg.w&&gifUi.svg.h===gifUi.currentSvg.h,'GIF icon matches the download icon size');
    check(gifUi.gaps.shareGif===gifUi.gaps.gifCurrent&&gifUi.gaps.gifCurrent===gifUi.gaps.currentAll&&gifUi.gaps.shareGif>0,'Share, GIF, current, and all keep equal gaps');
    check(onActionRow(byName['gif-thumb-only']),'GIF thumbnail without a player still shows action-row buttons');
    check(onActionRow(byName['quote-quoted-media']),'quote tweet with only quoted media shows action-row buttons');
    check(onActionRow(byName['quote-nested-article']),'quote tweet with a nested quoted article shows action-row buttons');
    check(onActionRow(byName['reply-foreign-gif']),'reply that reuses another post GIF shows action-row buttons');
    check(onActionRow(byName['reply-plural-label']),'reply action row labelled Replies still shows action-row buttons');
    check(onActionRow(byName['new-ui-reused-gif'])&&byName['new-ui-reused-gif'].titles.includes('下載 GIF（轉檔）'),'new X UI reused GIF with a foreign source label still shows GIF, current, and all buttons');
    check(byName['new-ui-reused-gif'].placements.every(p=>p.afterShare),'reused GIF controls sit immediately after Share');
    const reusedUi=byName['new-ui-reused-gif'].gif;
    check(reusedUi&&reusedUi.share&&reusedUi.button.w===reusedUi.share.w&&reusedUi.current.w===reusedUi.share.w&&reusedUi.all.w===reusedUi.share.w,'reused GIF buttons match the Share button size');
    check(reusedUi.gaps.shareGif===reusedUi.gaps.gifCurrent&&reusedUi.gaps.gifCurrent===reusedUi.gaps.currentAll&&reusedUi.gaps.shareGif>0&&reusedUi.gaps.shareGif<=12,'reused GIF keeps a small equal gap after Share');
    check(onActionRow(byName['new-ui-own-gif'])&&byName['new-ui-own-gif'].titles.includes('下載 GIF（轉檔）'),'new X UI original GIF shows GIF, current, and all buttons');
    const ownUi=byName['new-ui-own-gif'].gif;
    check(ownUi&&ownUi.gaps.shareGif===ownUi.gaps.gifCurrent&&ownUi.gaps.gifCurrent===ownUi.gaps.currentAll&&ownUi.gaps.shareGif>0&&ownUi.gaps.shareGif<=12,'space-between action rows keep a small equal gap instead of the stretched native gaps');
    check(byName['new-ui-own-gif'].placements.every(p=>p.afterShare),'original GIF controls sit immediately after Share');
    ws.close();
    console.log(n+' button lifecycle checks passed');
  }finally{
    chrome.kill('SIGKILL');
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:50});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
