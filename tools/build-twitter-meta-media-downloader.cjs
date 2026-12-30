// Combine the published Twitter and Meta userscripts into one preview file.
// The two source scripts stay independent; this only concatenates them behind
// a host dispatcher. Run: node tools/build-twitter-meta-media-downloader.cjs
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const twitterPath=path.join(root,'scripts/twitter-media-downloader.user.js');
const metaPath=path.join(root,'scripts/meta-media-downloader.user.js');
const target=path.join(root,'scripts/twitter-meta-media-downloader.user.js');

function body(file){
  const src=fs.readFileSync(file,'utf8');
  const marker='// ==/UserScript==';
  const i=src.indexOf(marker);
  if(i<0)throw Error('missing userscript header in '+file);
  return src.slice(i+marker.length).replace(/^\r?\n/,'');
}

const header=`// ==UserScript==
// @name         Twitter and Meta Media Downloader (temporary)
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      0.1.0
// @description  Temporary combined preview of Twitter Media Downloader 1.2.18 and Meta Media Downloader 8.6.1. The name is temporary. The two published scripts stay separate.
// @author       StevenJon0826 (original Threads); kevinsmemo (maintenance)
// @homepageURL  https://github.com/kevinsmemo/tampermonkey-scripts
// @match        https://x.com/*
// @match        https://www.x.com/*
// @match        https://twitter.com/*
// @match        https://www.twitter.com/*
// @match        https://www.threads.com/*
// @match        https://threads.com/*
// @match        https://www.threads.net/*
// @match        https://threads.net/*
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      cdn.syndication.twimg.com
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @connect      fbcdn.net
// @connect      cdninstagram.com
// @noframes
// @run-at       document-start
// @license      MIT
// ==/UserScript==

`;

const generated=header+`(() => {
  'use strict';
  // Host dispatcher for the temporary combined preview. Each published
  // userscript keeps its own IIFE, settings keys, and site behaviour.
  const host=String(location.hostname||'').toLowerCase();
  const twitterHost=/^(?:www\\.)?(?:x\\.com|twitter\\.com)$/.test(host);
  const metaHost=/^(?:www\\.)?(?:instagram\\.com|threads\\.com|threads\\.net)$/.test(host);
  if(twitterHost){
    const bootTwitter=()=>{
${body(twitterPath)}    };
    // Twitter Media Downloader 1.2.18 runs at document-idle. This combined
    // file starts at document-start so Meta can install its passive capture.
    if(document.readyState==='loading'||!document.body)document.addEventListener('DOMContentLoaded',bootTwitter,{once:true});
    else bootTwitter();
  }
  if(metaHost){
${body(metaPath)}  }
})();
`;

new Function(generated);
if(process.argv.includes('--check')){
  if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==generated)throw Error('Generated combined userscript is out of date; run node tools/build-twitter-meta-media-downloader.cjs');
  console.log('Generated combined userscript matches Twitter 1.2.18 and Meta 8.6.1.');
}else{
  fs.writeFileSync(target,generated);
  console.log('Built '+target);
}
