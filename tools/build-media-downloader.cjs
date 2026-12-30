// Combine the published Twitter and Meta userscripts into Media Downloader.
// The two source scripts stay independent; this concatenates them behind
// a host dispatcher and applies Media Downloader home-feed button placement.
// Run: node tools/build-media-downloader.cjs
const fs=require('node:fs'),path=require('node:path');
const {applyHomeFeedPatch}=require('./media-downloader-home-feed.cjs');
const root=path.resolve(__dirname,'..');
const twitterPath=path.join(root,'scripts/twitter-media-downloader.user.js');
const metaPath=path.join(root,'scripts/meta-media-downloader.user.js');
const target=path.join(root,'scripts/media-downloader.user.js');
const updateURL='https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/media-downloader.user.js';

function body(file){
  const src=fs.readFileSync(file,'utf8');
  const marker='// ==/UserScript==';
  const i=src.indexOf(marker);
  if(i<0)throw Error('missing userscript header in '+file);
  return src.slice(i+marker.length).replace(/^\r?\n/,'');
}

const header=`// ==UserScript==
// @name         Media Downloader
// @namespace    https://github.com/kevinsmemo/tampermonkey-scripts
// @version      1.0.1
// @description  Download original X/Twitter, Instagram, and Threads media locally and on demand.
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
// @updateURL    ${updateURL}
// @downloadURL  ${updateURL}
// @license      MIT
// ==/UserScript==

`;

const generated=header+`(() => {
  'use strict';
  // Host dispatcher for Media Downloader. Each published userscript keeps
  // its own IIFE, settings keys, and site behaviour.
  const host=String(location.hostname||'').toLowerCase();
  const twitterHost=/^(?:www\\.)?(?:x\\.com|twitter\\.com)$/.test(host);
  const metaHost=/^(?:www\\.)?(?:instagram\\.com|threads\\.com|threads\\.net)$/.test(host);
  if(twitterHost){
    const bootTwitter=()=>{
${body(twitterPath)}    };
    // Twitter Media Downloader 1.2.18 runs at document-idle. Media Downloader
    // starts at document-start so Meta can install its passive capture.
    if(document.readyState==='loading'||!document.body)document.addEventListener('DOMContentLoaded',bootTwitter,{once:true});
    else bootTwitter();
  }
  if(metaHost){
${applyHomeFeedPatch(body(metaPath))}  }
})();
`;

new Function(generated);
if(process.argv.includes('--check')){
  if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==generated)throw Error('Generated Media Downloader is out of date; run node tools/build-media-downloader.cjs');
  console.log('Generated Media Downloader matches Twitter 1.2.18 and Meta 8.6.1 with home-feed button placement.');
}else{
  fs.writeFileSync(target,generated);
  console.log('Built '+target);
}
