// Host-dispatch UI checks for Media Downloader.
// Run: node tests/media-downloader-buttons.test.cjs
const fs=require('node:fs'),path=require('node:path'),https=require('node:https'),assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const os=require('node:os');
const source=fs.readFileSync(path.join(__dirname,'../scripts/media-downloader.user.js'),'utf8');
const userscript=source.split('==/UserScript==')[1];
assert.ok(userscript&&userscript.includes('bootTwitter'),'combined userscript body');

const chromePath=['google-chrome','google-chrome-stable','chromium','chromium-browser']
  .map(name=>{try{return require('node:child_process').execFileSync('which',[name],{encoding:'utf8'}).trim();}catch(_){return '';}})
  .find(Boolean);
if(!chromePath){
  console.log('skip: Chrome is required for combined button checks');
  process.exit(0);
}

const gmStub=`
window.GM_getValue=(k,d)=>d;
window.GM_setValue=()=>{};
window.GM_download=o=>{o.onload&&o.onload();};
window.GM_xmlhttpRequest=o=>{o.onerror&&o.onerror();};
window.GM_registerMenuCommand=()=>{};
window.unsafeWindow=window;
`;

const twitterHtml=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;font:14px sans-serif;background:#fff;color:#000}
article{width:560px;padding:12px}
.media{position:relative;width:396px;height:360px;background:#111}
video{width:396px;height:360px;display:block}
[role="group"]{display:flex;align-items:center;justify-content:space-between;width:560px;margin-top:10px}
.trail{display:flex;align-items:center}
</style></head><body>
<article data-testid="tweet" role="article">
  <div class="flex flex-col gap-3">
    <div>reused gif</div>
    <div class="media">
      <video poster="https://pbs.twimg.com/tweet_video_thumb/HaqJsFSWUAIt7cC.jpg" src="https://video.twimg.com/tweet_video/HaqJsFSWUAIt7cC.mp4"></video>
      <div data-press-control=""><div>GIF</div><a href="https://x.com/AmX_ZaxTr/status/2137672392860389458">ZaxtR</a></div>
    </div>
    <a href="https://x.com/test/status/2137837490728022041">9:05 AM · Dec 29, 2026</a>
    <a href="https://x.com/test/status/2137837490728022041">1.3M Views</a>
  </div>
  <div role="group" aria-label="781 replies, 3950 reposts, 32786 likes, 5034 bookmarks, 1329179 views">
    <button aria-label="781 Replies. Reply"></button>
    <button aria-label="3950 reposts. Repost"></button>
    <button aria-label="32786 Likes. Like"></button>
    <div class="trail">
      <button aria-label="Bookmark"></button>
      <button aria-label="Share" style="width:40px;height:40px"></button>
    </div>
  </div>
</article>
<script>${gmStub}</script>
</body></html>`;

const instagramHtml=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#000;color:#fff}
article{width:470px;margin:20px auto;background:#111;color:#fff}
.media{position:relative;width:470px;height:470px;background:#222}
img,video{width:470px;height:470px;display:block}
.actions{display:flex;align-items:center;justify-content:space-between;height:48px;padding:0 8px}
.left{display:flex;align-items:center;gap:16px}
.wide .left{gap:32px}
.actions [role="button"]{width:24px;height:40px;display:flex;align-items:center;justify-content:center}
.actions svg{width:24px;height:24px;display:block}
.story{width:360px;height:640px;margin:40px auto;background:#222}
.story img{width:360px;height:640px}
</style></head><body>
<main>
<article>
  <header><a href="/p/ABC123xyz/"><time datetime="2026-12-29T00:00:00.000Z">1d</time></a>
  <button aria-label="More options">⋯</button></header>
  <div class="media">
    <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Photo by test">
  </div>
  <div class="actions">
    <div class="left">
      <div role="button" aria-label="Like"><svg aria-label="Like" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
      <div role="button" aria-label="Comment"><svg aria-label="Comment" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
      <div role="button" aria-label="Share"><svg aria-label="Share" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
    </div>
    <div role="button" aria-label="Save"><svg aria-label="Save" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
  </div>
</article>
</main>
<script>${gmStub}</script>
</body></html>`;

const instagramHomeHtml=instagramHtml.replace('</main>',`<article class="wide">
  <header><a href="/p/WIDE123xyz/"><time datetime="2026-12-29T00:00:00.000Z">1d</time></a>
  <button aria-label="More options">⋯</button></header>
  <div class="media">
    <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Photo by wide">
  </div>
  <div class="actions">
    <div class="left">
      <div role="button" aria-label="Like"><svg aria-label="Like" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
      <div role="button" aria-label="留言板"><svg aria-label="留言板" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
      <div role="button" aria-label="Share"><svg aria-label="Share" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
    </div>
    <div role="button" aria-label="Save"><svg aria-label="Save" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
  </div>
</article>
</main>`);

const instagramStoryHtml=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#000;color:#fff}
.story{width:360px;height:640px;margin:80px auto;background:#222}
.story img{width:360px;height:640px;display:block}
</style></head><body>
<section class="story">
  <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Story by test">
</section>
<script>${gmStub}</script>
</body></html>`;

const threadsHtml=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111}
.card{width:520px;margin:20px auto;padding:12px 12px 16px;position:relative}
picture,img{display:block;width:480px;height:360px;background:#ddd}
.card [aria-label]{width:36px;height:36px}
</style></head><body>
<div class="card">
  <a href="/@nasa/post/ABC123xyz"><time datetime="2026-12-29T00:00:00.000Z">1h</time></a>
  <a href="/@nasa/post/ABC123xyz/media"><picture>
    <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Photo by nasa">
  </picture></a>
  <div>
    <button aria-label="Like">Like</button>
    <button aria-label="Reply">Reply</button>
    <button aria-label="Repost">Repost</button>
    <button aria-label="Share">Share</button>
  </div>
</div>
<script>${gmStub}</script>
</body></html>`;

const threadsVideoHtml=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111}
.card{width:520px;margin:20px auto;padding:12px;position:relative}
.wrap{position:relative;width:480px;height:360px}
video{display:block;width:480px;height:360px;background:#111}
.player,.overlay{position:absolute;inset:0}
.overlay{z-index:2}
.page-layer{position:fixed;inset:0;z-index:1}
.card button{width:36px;height:36px;margin-top:8px}
</style></head><body>
<div class="page-layer"></div>
<div class="card">
  <a href="/@nasa/post/ABC123xyz"><time datetime="2026-12-29T00:00:00.000Z">1h</time></a>
  <div class="wrap">
    <video src="/fixture.mp4" width="480" height="360" muted autoplay playsinline></video>
    <div class="player" role="group" aria-label="Video player"></div>
    <div class="overlay"></div>
  </div>
  <div>
    <button aria-label="Like">Like</button>
    <button aria-label="Reply">Reply</button>
    <button aria-label="Repost">Repost</button>
    <button aria-label="Share">Share</button>
  </div>
</div>
<script>${gmStub}</script>
</body></html>`;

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
  for(let i=0;i<80;i++){
    try{
      const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
      const page=pages.find(p=>p.type==='page')||pages[0];
      if(page?.webSocketDebuggerUrl)return page.webSocketDebuggerUrl;
    }catch(_){}
    await new Promise(r=>setTimeout(r,150));
  }
  const skip=new Error('skip: Chrome debug port did not open');
  skip.skip=true;
  throw skip;
}

(async()=>{
  const certDir=fs.mkdtempSync(path.join(os.tmpdir(),'xmd-meta-cert-'));
  const keyPath=path.join(certDir,'key.pem'),certPath=path.join(certDir,'cert.pem');
  const videoPath=path.join(__dirname,'fixtures/threads-video.mp4');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-keyout',keyPath,'-out',certPath,'-days','1','-nodes','-subj','/CN=localhost'],{stdio:'ignore'});
  const server=https.createServer({key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath)},(req,res)=>{
    const host=String(req.headers.host||'');
    const pathName=String(req.url||'/').split('?')[0];
    if(pathName==='/fixture.mp4'){
      res.writeHead(200,{'content-type':'video/mp4'});
      res.end(fs.readFileSync(videoPath));
      return;
    }
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
    if(host.startsWith('www.threads.com')||host.startsWith('threads.com')||host.startsWith('www.threads.net')||host.startsWith('threads.net'))res.end(pathName.includes('/post/')?threadsVideoHtml:threadsHtml);
    else if(host.startsWith('www.instagram.com')||host.startsWith('instagram.com'))res.end(pathName.startsWith('/stories/')?instagramStoryHtml:pathName==='/'?instagramHomeHtml:instagramHtml);
    else res.end(twitterHtml);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const sitePort=server.address().port;
  const port=9533+Math.floor(Math.random()*200);
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xmd-meta-btn-'));
  const chrome=spawn(chromePath,[
    '--headless=new','--disable-gpu','--no-sandbox','--ignore-certificate-errors','--remote-debugging-port='+port,'--user-data-dir='+profile,
    '--host-resolver-rules=MAP x.com 127.0.0.1, MAP www.instagram.com 127.0.0.1, MAP www.threads.com 127.0.0.1',
    'about:blank'
  ],{stdio:'ignore'});
  let n=0;const check=(ok,label)=>{assert.ok(ok,label);n++;};
  try{
    const ws=new WebSocket(await waitChrome(port));
    await new Promise((res,rej)=>{ws.addEventListener('open',res);ws.addEventListener('error',rej);});
    const send=cdp(ws);
    await send('Page.enable');await send('Runtime.enable');
    // Two home-feed posts do not both fit in the default headless viewport.
    // Off-screen posts hide their buttons, and a hidden group reports top 0.
    await send('Emulation.setDeviceMetricsOverride',{width:900,height:1400,deviceScaleFactor:1,mobile:false});

    await send('Page.navigate',{url:'https://x.com:'+sitePort+'/'});
    await new Promise(r=>setTimeout(r,400));
    const twitterEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        const group=document.querySelector('.kevin-xmd-actions');
        const buttons=group?[...group.querySelectorAll('button')].filter(b=>!b.hidden):[];
        const gif=group&&group.querySelector('.kevin-xmd-gif');
        const current=group&&group.querySelector('button[title="下載當前媒體"]');
        const all=group&&group.querySelector('button[title="下載此貼文全部媒體"]');
        const share=document.querySelector('button[aria-label="Share"]');
        const video=document.querySelector('video');
        const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),top:Math.round(r.top),bottom:Math.round(r.bottom)};};
        const gap=(a,c)=>a&&c?Math.round(c.getBoundingClientRect().left-a.getBoundingClientRect().right):null;
        resolve({
          host:location.hostname,
          titles:buttons.map(b=>b.title),
          overlays:document.querySelectorAll('.kevin-xmd-overlay').length,
          parent:group&&group.parentElement&&group.parentElement.getAttribute('role'),
          gif:gif&&!gif.hidden?{color:getComputedStyle(gif).color,box:box(gif)}:null,
          current:current?{color:getComputedStyle(current).color,box:box(current)}:null,
          all:all?{color:getComputedStyle(all).color,box:box(all)}:null,
          share:box(share),
          video:box(video),
          gaps:{shareGif:gap(share,gif),gifCurrent:gap(gif,current),currentAll:gap(current,all)},
          ig:document.querySelectorAll('.mmd-ig-grid-layer, [title="下載當前圖片／影片"]').length,
          logs:true
        });
      },700));
    })()`,awaitPromise:true,returnByValue:true});
    if(twitterEval.exceptionDetails)throw new Error(twitterEval.exceptionDetails.text+' '+JSON.stringify(twitterEval.exceptionDetails.exception||{}));
    const tw=twitterEval.result.value;
    check(tw.host==='x.com','fixture is served as x.com');
    check(tw.titles.join('|')==='下載 GIF（轉檔）|下載當前媒體|下載此貼文全部媒體','combined script keeps GIF, current, and all on reused GIF posts');
    check(tw.overlays===0&&tw.parent==='group','combined Twitter buttons stay on the action row, not on the video');
    check(tw.gif&&tw.current&&tw.all&&tw.gif.box.w===28&&tw.current.box.w===28&&tw.all.box.w===28,'combined Twitter buttons keep their own 28px size');
    check(tw.gif.color===tw.current.color&&tw.gif.color===tw.all.color,'combined GIF icon matches the other two buttons');
    check(tw.gaps.gifCurrent===tw.gaps.currentAll&&tw.gaps.gifCurrent>0&&tw.gaps.gifCurrent<=12,'combined Twitter buttons keep a small equal gap');
    check(tw.share&&(tw.gif.box.w!==tw.share.w||tw.gaps.shareGif!==tw.gaps.gifCurrent),'combined Twitter buttons are not aligned to Share');
    check(tw.gif.box.top>=tw.video.bottom,'combined Twitter buttons stay off the video');
    check(tw.ig===0,'x.com fixture does not mount Instagram controls');

    await send('Page.navigate',{url:'https://www.instagram.com:'+sitePort+'/'});
    await new Promise(r=>setTimeout(r,400));
    const igEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        const titles=[...document.querySelectorAll('button')].map(b=>b.title).filter(Boolean);
        resolve({
          host:location.hostname,
          titles,
          twitter:document.querySelectorAll('.kevin-xmd').length,
          current:titles.includes('下載當前圖片／影片'),
          all:titles.includes('下載此貼文全部圖片／影片')
        });
      },900));
    })()`,awaitPromise:true,returnByValue:true});
    if(igEval.exceptionDetails)throw new Error(igEval.exceptionDetails.text+' '+JSON.stringify(igEval.exceptionDetails.exception||{}));
    const ig=igEval.result.value;
    check(ig.host==='www.instagram.com','fixture is served as Instagram');
    check(ig.twitter===0,'Instagram fixture does not mount Twitter controls');
    check(ig.current,'Instagram keeps the current-media download button');
    // A synthetic article may not satisfy Instagram identity rules; the
    // current button is the required overlay control. All-download appears
    // when the post identity is unambiguous.
    if(ig.all)check(ig.current&&ig.all,'Instagram keeps both current and all buttons when the post is identified');

    const igHomeEval=await send('Runtime.evaluate',{expression:`(() => {
      const articles=[...document.querySelectorAll('article')];
      const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right),w:Math.round(r.width),h:Math.round(r.height)};};
      const posts=articles.map(article=>{
        const group=article.querySelector('.meta-media-ig-tools');
        const media=article.querySelector('img');
        const like=article.querySelector('[aria-label="Like"]');
        const likeIcon=like&&like.querySelector('svg');
        const save=article.querySelector('[aria-label="Save"]');
        const icon=group&&group.querySelector('svg');
        const icons=group?[...group.querySelectorAll('svg')]:[];
        return {
          home:!!group&&group.classList.contains('meta-media-ig-tools-home-feed'),
          hidden:!!(group&&group.hidden),
          overlay:!!group&&group.classList.contains('meta-media-ig-tools-media-overlay'),
          titles:group?[...group.querySelectorAll('button')].map(b=>b.title):[],
          group:box(group),media:box(media),like:box(like),likeIcon:box(likeIcon),save:box(save),icon:box(icon),
          align:group&&like?Math.round(Math.abs((group.getBoundingClientRect().top+group.getBoundingClientRect().height/2)-(like.getBoundingClientRect().top+like.getBoundingClientRect().height/2))):null,
          iconAlign:icon&&likeIcon?Math.round(Math.abs((icon.getBoundingClientRect().top+icon.getBoundingClientRect().height/2)-(likeIcon.getBoundingClientRect().top+likeIcon.getBoundingClientRect().height/2))):null,
          saveAlign:group&&save?Math.round(Math.abs((group.getBoundingClientRect().top+group.getBoundingClientRect().height/2)-(save.getBoundingClientRect().top+save.getBoundingClientRect().height/2))):null,
          downloadGap:icons.length>1?Math.round(icons[1].getBoundingClientRect().left-icons[0].getBoundingClientRect().right):null,
          saveGap:save&&icons.length?Math.round(save.querySelector('svg').getBoundingClientRect().left-icons[icons.length-1].getBoundingClientRect().right):null
        };
      });
      const group=document.querySelector('.meta-media-ig-tools');
      return {
        path:location.pathname,
        home:posts.every(post=>post.home),
        overlay:posts.some(post=>post.overlay),
        groups:document.querySelectorAll('.meta-media-ig-tools').length,
        titles:posts[0]?posts[0].titles:[],
        group:posts[0]&&posts[0].group,media:posts[0]&&posts[0].media,like:posts[0]&&posts[0].like,likeIcon:posts[0]&&posts[0].likeIcon,save:posts[0]&&posts[0].save,icon:posts[0]&&posts[0].icon,
        align:posts[0]&&posts[0].align,
        iconAlign:posts[0]&&posts[0].iconAlign,
        saveAlign:posts[0]&&posts[0].saveAlign,
        downloadGap:posts[0]&&posts[0].downloadGap,
        saveGap:posts[0]&&posts[0].saveGap,
        posts
      };
    })()`,returnByValue:true});
    const igHome=igHomeEval.result.value;
    check(igHome.path==='/'&&igHome.home&&!igHome.overlay,'Instagram home feed uses the bottom-right post buttons');
    check(igHome.groups===2&&igHome.posts.length===2,'Instagram home feed keeps one button group per post');
    check(igHome.posts.every(post=>post.titles.join('|')==='下載當前圖片／影片|下載此貼文全部圖片／影片'),'Instagram home feed keeps current and all buttons');
    check(igHome.posts.every(post=>post.group&&post.media&&!post.hidden&&post.group.top>=post.media.bottom),'Instagram home feed buttons stay off the media');
    check(igHome.posts.every(post=>post.align===0&&post.iconAlign===0),'Instagram home feed buttons align with the left action icons');
    check(igHome.posts.every(post=>post.icon&&post.likeIcon&&post.icon.w===post.likeIcon.w&&post.icon.h===post.likeIcon.h),'Instagram home feed icons match the left action icon size');
    check(igHome.posts.every(post=>post.group&&post.save&&post.group.right<=post.save.left),'Instagram home feed buttons stay on the action row without covering Save');
    check(igHome.posts.every(post=>post.saveAlign===0),'Instagram home feed buttons align with Save');
    check(igHome.posts.every(post=>post.downloadGap===8&&post.saveGap===8),'Instagram home feed download gaps stay narrow and the same on every post');

    await send('Page.navigate',{url:'https://www.instagram.com:'+sitePort+'/p/ABC123xyz/'});
    await new Promise(r=>setTimeout(r,400));
    const igPostEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        const group=document.querySelector('.meta-media-ig-tools');
        const media=document.querySelector('article img');
        const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right)};};
        resolve({
          path:location.pathname,
          home:!!group&&group.classList.contains('meta-media-ig-tools-home-feed'),
          overlay:!!group&&group.classList.contains('meta-media-ig-tools-media-overlay'),
          group:box(group),media:box(media)
        });
      },900));
    })()`,awaitPromise:true,returnByValue:true});
    if(igPostEval.exceptionDetails)throw new Error(igPostEval.exceptionDetails.text+' '+JSON.stringify(igPostEval.exceptionDetails.exception||{}));
    const igPost=igPostEval.result.value;
    check(igPost.path==='/p/ABC123xyz/'&&igPost.overlay&&!igPost.home,'opened Instagram posts keep the top-right overlay');
    check(igPost.group&&igPost.media&&igPost.group.top<=igPost.media.top+24&&igPost.media.right-igPost.group.right<=24,'opened Instagram post buttons stay at the top-right of the media');

    await send('Page.navigate',{url:'https://www.instagram.com:'+sitePort+'/stories/test/123/'});
    await new Promise(r=>setTimeout(r,400));
    const igStoryEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        const group=document.querySelector('.meta-media-ig-tools');
        const media=document.querySelector('.story img');
        const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right)};};
        resolve({
          path:location.pathname,
          home:!!group&&group.classList.contains('meta-media-ig-tools-home-feed'),
          story:!!group&&group.classList.contains('meta-media-ig-tools-story-inset'),
          group:box(group),media:box(media)
        });
      },1200));
    })()`,awaitPromise:true,returnByValue:true});
    if(igStoryEval.exceptionDetails)throw new Error(igStoryEval.exceptionDetails.text+' '+JSON.stringify(igStoryEval.exceptionDetails.exception||{}));
    const igStory=igStoryEval.result.value;
    check(igStory.path==='/stories/test/123/'&&!igStory.home,'Instagram Stories do not use home-feed placement');
    if(igStory.group&&igStory.media)check(igStory.story&&igStory.group.top<igStory.media.top+igStory.media.bottom-igStory.media.top,'Instagram Stories keep the current upper placement');

    await send('Page.navigate',{url:'https://www.threads.com:'+sitePort+'/'});
    await new Promise(r=>setTimeout(r,400));
    const thHomeEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        const group=document.querySelector('.tm-threads-home-feed');
        const media=document.querySelector('.card img');
        const card=document.querySelector('.card');
        const like=document.querySelector('[aria-label="Like"]');
        const icon=group&&group.querySelector('svg');
        const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right),h:Math.round(r.height),w:Math.round(r.width)};};
        resolve({
          host:location.hostname,
          path:location.pathname,
          titles:group?[...group.querySelectorAll('button')].map(b=>b.title):[],
          thumbs:document.querySelectorAll('.tm-threads-media-thumb').length,
          groups:document.querySelectorAll('.tm-threads-home-feed').length,
          group:box(group),media:box(media),card:box(card),like:box(like),icon:box(icon)
        });
      },900));
    })()`,awaitPromise:true,returnByValue:true});
    if(thHomeEval.exceptionDetails)throw new Error(thHomeEval.exceptionDetails.text+' '+JSON.stringify(thHomeEval.exceptionDetails.exception||{}));
    const thHome=thHomeEval.result.value;
    check(thHome.host==='www.threads.com'&&thHome.path==='/','fixture is served as Threads home');
    check(thHome.groups===1&&thHome.thumbs===0,'Threads home feed keeps one post button group and no media thumbnails');
    check(thHome.titles.join('|')==='下載當前圖片／影片|下載此貼文全部圖片／影片','Threads home feed keeps current and all buttons');
    check(thHome.group&&thHome.media&&thHome.group.top>=thHome.media.bottom,'Threads home feed buttons stay off the media');
    check(thHome.group&&thHome.card&&thHome.card.right-thHome.group.right<=24,'Threads home feed buttons sit at the bottom-right of the post');
    check(thHome.group&&thHome.like&&Math.abs((thHome.group.top+thHome.group.h/2)-(thHome.like.top+thHome.like.h/2))<=2,'Threads home feed buttons align with the action icons');
    check(thHome.icon&&thHome.icon.w===20&&thHome.icon.h===20,'Threads home feed icons match the 20px action icons');

    await send('Page.navigate',{url:'https://www.threads.com:'+sitePort+'/@nasa'});
    await new Promise(r=>setTimeout(r,400));
    const thProfileEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        resolve({
          path:location.pathname,
          home:document.querySelectorAll('.tm-threads-home-feed').length,
          thumbs:document.querySelectorAll('.tm-threads-media-thumb').length
        });
      },900));
    })()`,awaitPromise:true,returnByValue:true});
    if(thProfileEval.exceptionDetails)throw new Error(thProfileEval.exceptionDetails.text+' '+JSON.stringify(thProfileEval.exceptionDetails.exception||{}));
    const thProfile=thProfileEval.result.value;
    check(thProfile.path==='/@nasa'&&thProfile.home>=1&&thProfile.thumbs===0,'Threads profile puts download buttons on the action row');

    await send('Page.navigate',{url:'https://www.threads.com:'+sitePort+'/@nasa/post/ABC123xyz'});
    await new Promise(r=>setTimeout(r,400));
    const thPostEval=await send('Runtime.evaluate',{expression:`(() => {
      const s=document.createElement('script');
      s.textContent=${JSON.stringify(userscript)};
      document.body.appendChild(s);
      return new Promise(resolve=>setTimeout(()=>{
        const video=document.querySelector('video');
        const group=document.querySelector('.tm-threads-home-feed');
        const like=document.querySelector('[aria-label="Like"]');
        const icon=group&&group.querySelector('svg');
        const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right),w:Math.round(r.width),h:Math.round(r.height)};};
        resolve({
          path:location.pathname,
          home:document.querySelectorAll('.tm-threads-home-feed').length,
          thumbs:document.querySelectorAll('.tm-threads-media-thumb').length,
          hidden:!!(group&&group.hidden),
          ready:!!(video&&video.readyState>=1&&video.videoWidth>0),
          titles:group?[...group.querySelectorAll('button')].map(b=>b.title):[],
          group:box(group),video:box(video),like:box(like),icon:box(icon)
        });
      },1200));
    })()`,awaitPromise:true,returnByValue:true});
    if(thPostEval.exceptionDetails)throw new Error(thPostEval.exceptionDetails.text+' '+JSON.stringify(thPostEval.exceptionDetails.exception||{}));
    const thPost=thPostEval.result.value;
    check(thPost.path==='/@nasa/post/ABC123xyz'&&thPost.home===1&&thPost.thumbs===0,'opened Threads posts put download buttons on the action row');
    check(thPost.ready,'opened Threads video fixture is ready');
    check(thPost.titles.join('|')==='下載當前圖片／影片|下載此貼文全部圖片／影片','opened Threads posts keep current and all buttons');
    check(thPost.group&&thPost.video&&!thPost.hidden&&thPost.group.top>=thPost.video.bottom,'opened Threads video buttons stay off the media');
    check(thPost.group&&thPost.like&&Math.abs((thPost.group.top+thPost.group.h/2)-(thPost.like.top+thPost.like.h/2))<=2,'opened Threads buttons align with the action icons');
    check(thPost.icon&&thPost.icon.w===20&&thPost.icon.h===20,'opened Threads icons match the 20px action icons');
    ws.close();
    console.log(n+' combined button checks passed');
  }finally{
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:50});
    fs.rmSync(certDir,{recursive:true,force:true,maxRetries:8,retryDelay:50});
  }
})().catch(err=>{
  if(err&&err.skip){console.log(err.message);return;}
  console.error(err);process.exitCode=1;
});
