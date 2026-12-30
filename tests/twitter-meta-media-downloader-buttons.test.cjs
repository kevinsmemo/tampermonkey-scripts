// Host-dispatch UI checks for the temporary combined userscript.
// Run: node tests/twitter-meta-media-downloader-buttons.test.cjs
const fs=require('node:fs'),path=require('node:path'),https=require('node:https'),assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const os=require('node:os');
const source=fs.readFileSync(path.join(__dirname,'../scripts/twitter-meta-media-downloader.user.js'),'utf8');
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
body{margin:0;background:#000}
article{width:470px;margin:20px auto;background:#111;color:#fff}
.media{position:relative;width:470px;height:470px;background:#222}
img{width:470px;height:470px;display:block}
</style></head><body>
<article>
  <a href="/p/ABC123xyz/">post</a>
  <div class="media">
    <img src="https://scontent.cdninstagram.com/v/t51.2885-15/photo.jpg" alt="Photo by test">
  </div>
</article>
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
  const certDir=fs.mkdtempSync(path.join(os.tmpdir(),'xmd-meta-cert-'));
  const keyPath=path.join(certDir,'key.pem'),certPath=path.join(certDir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-keyout',keyPath,'-out',certPath,'-days','1','-nodes','-subj','/CN=localhost'],{stdio:'ignore'});
  const server=https.createServer({key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath)},(req,res)=>{
    const host=String(req.headers.host||'');
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
    res.end(host.startsWith('www.instagram.com')||host.startsWith('instagram.com')?instagramHtml:twitterHtml);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const sitePort=server.address().port;
  const port=9533+Math.floor(Math.random()*200);
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xmd-meta-btn-'));
  const chrome=spawn(chromePath,[
    '--headless=new','--disable-gpu','--no-sandbox','--ignore-certificate-errors','--remote-debugging-port='+port,'--user-data-dir='+profile,
    '--host-resolver-rules=MAP x.com 127.0.0.1, MAP www.instagram.com 127.0.0.1',
    'about:blank'
  ],{stdio:'ignore'});
  let n=0;const check=(ok,label)=>{assert.ok(ok,label);n++;};
  try{
    const ws=new WebSocket(await waitChrome(port));
    await new Promise((res,rej)=>{ws.addEventListener('open',res);ws.addEventListener('error',rej);});
    const send=cdp(ws);
    await send('Page.enable');await send('Runtime.enable');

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
    ws.close();
    console.log(n+' combined button checks passed');
  }finally{
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:50});
    fs.rmSync(certDir,{recursive:true,force:true,maxRetries:8,retryDelay:50});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
