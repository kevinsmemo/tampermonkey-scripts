// Media Downloader checks. Run: node tests/media-downloader.test.cjs
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const twitter=fs.readFileSync(path.join(root,'scripts/twitter-media-downloader.user.js'),'utf8');
const meta=fs.readFileSync(path.join(root,'scripts/meta-media-downloader.user.js'),'utf8');
const combined=fs.readFileSync(path.join(root,'scripts/media-downloader.user.js'),'utf8');
const baselines=JSON.parse(fs.readFileSync(path.join(root,'docs/userscript-release-baselines.json'),'utf8'));
let n=0;function check(ok,label){assert.ok(ok,label);n++;}

const built=spawnSync(process.execPath,[path.join(root,'tools/build-media-downloader.cjs'),'--check'],{encoding:'utf8'});
check(built.status===0,built.stderr||built.stdout||'generated Media Downloader matches sources');
new Function(combined);check(true,'combined syntax');

check(twitter.includes('// @version      1.2.18')&&twitter.includes("const VERSION='1.2.18'"),'published Twitter script stays 1.2.18');
check(meta.includes('// @version      8.6.1')&&meta.includes('[Meta Media Downloader] 8.6.1'),'published Meta script stays 8.6.1');
check(twitter.includes('// @name         Twitter Media Downloader'),'published Twitter name unchanged');
check(meta.includes('// @name         Meta Media Downloader'),'published Meta name unchanged');
check(twitter.includes('https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/twitter-media-downloader.user.js'),'published Twitter URL unchanged');
check(meta.includes('https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/meta-media-downloader.user.js'),'published Meta URL unchanged');
check(!fs.existsSync(path.join(root,'scripts/twitter-meta-media-downloader.user.js')),'temporary combined filename is gone');

const header=combined.split('// ==/UserScript==')[0];
const publishedURL='https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/media-downloader.user.js';
check(header.includes('// @name         Media Downloader'),'published name is Media Downloader');
check(!/temporary/i.test(header)&&!combined.includes('(temporary)'),'temporary name is gone');
check(header.includes('// @version      1.0.4'),'Instagram home-feed right spacing release version');
check(header.includes('// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts'),'namespace matches catalog');
check(header.includes('// @updateURL    '+publishedURL)&&header.includes('// @downloadURL  '+publishedURL),'stable update and download URLs');
check(header.includes('// @run-at       document-start'),'combined file starts at document-start for Meta capture');
check(header.includes('// @grant        unsafeWindow'),'combined file keeps Meta unsafeWindow grant');
for(const host of ['https://x.com/*','https://twitter.com/*','https://www.instagram.com/*','https://www.threads.com/*','https://threads.net/*']){
  check(header.includes('// @match        '+host),'match '+host);
}
for(const host of ['cdn.syndication.twimg.com','pbs.twimg.com','video.twimg.com','fbcdn.net','cdninstagram.com']){
  check(header.includes('// @connect      '+host),'connect '+host);
}

const registered=baselines.scripts.find(s=>s.script==='media-downloader');
check(registered&&registered.version==='1.0.4'&&registered.path==='scripts/media-downloader.user.js'&&registered.updateURL===publishedURL,'baseline registers Media Downloader 1.0.4');
check(baselines.scripts.some(s=>s.script==='twitter-media-downloader'&&s.version==='1.2.18'),'Twitter baseline stays 1.2.18');
check(baselines.scripts.some(s=>s.script==='meta-media-downloader'&&s.version==='8.6.1'),'Meta baseline stays 8.6.1');

check(combined.includes("const VERSION='1.2.18'")&&combined.includes('Twitter Media Downloader'),'embeds Twitter 1.2.18 body');
check(combined.includes('[Meta Media Downloader] 8.6.1 Instagram loaded')&&combined.includes('[Meta Media Downloader] 8.6.1 Threads loaded'),'embeds Meta 8.6.1 body');
check(combined.includes("makeGroup(id,['current','all']")&&combined.includes('Timeline control stays on the action row as its own three-button group.'),'keeps Twitter three-button action-row group');
check(combined.includes("const label=mode==='current'?'下載當前圖片／影片':'下載此貼文全部圖片／影片'"),'keeps Instagram current and all buttons');
check(combined.includes("CLASS+'-home-feed'")&&combined.includes('tm-threads-home-feed')&&combined.includes('function igHomeFeedBrowsing'),'home-feed placement is Media Downloader only');
check(!meta.includes('tm-threads-home-feed')&&!meta.includes("CLASS+'-home-feed'"),'published Meta script keeps its original button placement');
check(combined.includes(".'+CLASS+'-story-inset{position:fixed!important")&&combined.includes('function storyInsetPosition'),'Stories keep the current inset placement');
check(combined.includes(".'+CLASS+'-media-overlay{position:absolute!important;top:12px;right:12px"),'opened Instagram posts keep the top-right overlay');
check(combined.includes('including opened posts, uses the action-row buttons.'),'opened Threads posts use the action-row buttons');
check(combined.includes("GM_setValue('xmd-settings'")&&combined.includes("SETTINGS_KEY='mmd-settings-v1'"),'keeps separate Twitter and Meta storage keys');
check(twitter.split('// ==/UserScript==')[1].trim()===combined.slice(combined.indexOf('    const bootTwitter=()=>{')+'    const bootTwitter=()=>{'.length,combined.indexOf('    };\n    // Twitter Media Downloader 1.2.18')).trim(),'Twitter body is copied unchanged');

function boot(hostname,readyState){
  const logs=[],styles=[],timers=[],listeners={};
  const doc={
    readyState:readyState||'complete',
    body:{appendChild(){},append(){},querySelectorAll:()=>[]},
    documentElement:{classList:{add(){}},appendChild(){}},
    head:{appendChild:e=>styles.push(e&&e.textContent),append:e=>styles.push(e&&e.textContent)},
    createElement:()=>({textContent:'',appendChild(){}}),
    addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},
    querySelectorAll:()=>[],
    querySelector:()=>null
  };
  class M{observe(){}}
  class IO{observe(){}}
  const win={addEventListener(){},setTimeout(fn){timers.push(fn);return timers.length;},setInterval(){return 1;}};
  const loc={hostname,origin:'https://'+hostname,href:'https://'+hostname+'/',pathname:'/'};
  new Function('document','location','window','MutationObserver','IntersectionObserver','setTimeout','clearTimeout','setInterval','requestAnimationFrame','console','URL','TextEncoder','GM_getValue','GM_setValue','GM_registerMenuCommand','unsafeWindow',combined)(
    doc,loc,win,M,IO,win.setTimeout,()=>{},win.setInterval,win.setTimeout,{info:x=>logs.push(String(x)),warn(){}},URL,TextEncoder,()=>({}),()=>{},()=>{},win);
  return {logs,styles,timers,listeners,doc};
}

{
  const twitterBoot=boot('x.com');
  check(twitterBoot.logs.some(x=>x.includes('[Twitter Media Downloader] 1.2.18 loaded')),'x.com starts Twitter');
  check(!twitterBoot.logs.some(x=>x.includes('Meta Media Downloader')),'x.com does not start Meta');
}
{
  const ig=boot('www.instagram.com');
  check(ig.logs.some(x=>x.includes('[Meta Media Downloader] 8.6.1 Instagram loaded')),'Instagram starts Meta');
  check(!ig.logs.some(x=>x.includes('Twitter Media Downloader')),'Instagram does not start Twitter');
}
{
  const th=boot('www.threads.com');
  check(th.logs.some(x=>x.includes('[Meta Media Downloader] 8.6.1 Threads loaded')),'Threads starts Meta');
  check(!th.logs.some(x=>x.includes('Twitter Media Downloader')),'Threads does not start Twitter');
}
{
  const other=boot('example.com');
  check(other.logs.length===0,'unknown hosts start neither module');
}
{
  const loading=boot('x.com','loading');
  check(loading.logs.length===0&&typeof loading.listeners.DOMContentLoaded?.[0]==='function','Twitter waits for DOMContentLoaded');
  loading.listeners.DOMContentLoaded[0]();
  check(loading.logs.some(x=>x.includes('[Twitter Media Downloader] 1.2.18 loaded')),'Twitter boots after DOMContentLoaded');
}
{
  const loading=boot('www.instagram.com','loading');
  check(loading.logs.length===0&&typeof loading.listeners.DOMContentLoaded?.[0]==='function','Instagram UI waits for DOMContentLoaded');
  loading.listeners.DOMContentLoaded[0]();
  check(loading.logs.some(x=>x.includes('[Meta Media Downloader] 8.6.1 Instagram loaded')),'Instagram boots after DOMContentLoaded');
}

console.log(n+' Media Downloader checks passed');
