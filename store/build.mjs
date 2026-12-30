// Builds the public Chrome Web Store edition from ../chrome-extension (the owner's edition).
// Why generated: both editions share one capture engine, so fixes land in both.
// Every edit must match exactly once; a changed source stops the build instead of
// silently shipping private features or the full Drive scope.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),src=join(here,'..','chrome-extension'),out=join(here,'dist');
const cfg=JSON.parse(readFileSync(join(here,'config.json'),'utf8'));
// sha256 (first 12) of the owner's connect(); update after re-reviewing connect.js against it.
const CONNECT_REVIEWED='8eed4efe16da';

function file(name){
 let s=readFileSync(join(src,name),'utf8').replace(/\r\n/g,'\n');
 const once=(a)=>{const n=s.split(a).length-1;if(n!==1)throw Error(`${name}: expected 1 match, found ${n}: ${a.slice(0,90)}`);return s.indexOf(a);};
 return {
  sub(a,b){const i=once(a);s=s.slice(0,i)+b+s.slice(i+a.length);return this;},
  // Removes from a up to, not including, b.
  cut(a,b,put=''){const i=once(a),j=b===END?s.length:s.indexOf(b,i+a.length);if(j<0)throw Error(`${name}: end not found: ${String(b).slice(0,90)}`);s=s.slice(0,i)+put+s.slice(j);return this;},
  all(a,b,n){const c=s.split(a).length-1;if(c!==n)throw Error(`${name}: expected ${n} matches, found ${c}: ${a}`);s=s.split(a).join(b);return this;},
  part(a,b){const i=once(a);return s.slice(i,s.indexOf(b,i));},
  save(){for(const bad of FORBIDDEN)if(bad.test(s))throw Error(`${name}: public build still contains ${bad}`);writeFileSync(join(out,name),s);}
 };
}
const END=Symbol('end of file');
const FORBIDDEN=[/auth\/drive['"\s]/,/127\.0\.0\.1/,/githubusercontent/,/getDisplayMedia/,/DRM/,/bridge/i,/forceTab/,/YouTube Slides/,/kbghnfojpidgmkfmjnajikpnhgcpphan/,/apps\.googleusercontent\.com/,/早晨財經/];

mkdirSync(out,{recursive:true});

// --- worker: drive.file only, no bridge, no folder clean-up (needs the full scope) ---
const w=file('worker.js'),original=w.part('async function connect(m){','async function renamePendingRecord');
const sha=createHash('sha256').update(original).digest('hex').slice(0,12);
if(sha!==CONNECT_REVIEWED)throw Error(`worker.js: connect() changed (${sha}); review store/connect.js, then update CONNECT_REVIEWED`);
w.sub("importScripts('daily-slides.js','jobs.js','bridge.js','meeting-store.js','meeting-drive.js');","importScripts('jobs.js');")
 .sub(",ALL_SCOPE='https://www.googleapis.com/auth/drive';",`,ROOT_NAME=${JSON.stringify(cfg.name)};`)
 .sub("+' and (name = '+qstr('YouTube Slides')+' or name = '+qstr('YouTube Slides - API')+')'","+' and name = '+qstr(ROOT_NAME)")
 .cut('async function connect(m){','async function renamePendingRecord',readFileSync(join(here,'connect.js'),'utf8').replace(/\r\n/g,'\n')+'\n')
 .sub('指定資料夾已無法存取或不是資料夾，停止同步','雲端資料夾已無法存取，已停止同步。尚未上傳的圖片仍保留在本機；登出再登入後會重新建立資料夾')
 .sub("'# YouTube Slides 索引'","'# '+ROOT_NAME+' 索引'")
 .cut('// Folder timestamps do not tell us when the last child disappeared.','const resumePending=')
 .sub(" // Why: daily-slides.js reuses namedIndexFile/uploadTextFile for .txt handoff files (text/plain).\n",'')
 .sub("   // Event-driven handoff: trigger dailyPoll once right after index.json updates without shortening the 5-min alarm.\n   if(savedIndex&&!force&&typeof dailyPoll==='function')void queue(dailyPoll).catch(e=>console.error('游庭皓公開投影片失敗',e));\n",'')
 .sub(" const meeting=sender.url===chrome.runtime.getURL('meeting.html')&&sender.frameId===0;\n if(m.type==='deleteMeetingImages'&&!meeting)return false;\n if(meeting&&m.type!=='deleteMeetingImages'&&m.type!=='status'&&!(m.type==='put'&&/^mt_[a-f0-9]{8}$/.test(m.videoId)))return false;\n if(!options&&!yt&&!meeting)return false;"," if(!options&&!yt)return false;")
 .sub(" case 'deleteMeetingImages':data=await queue(()=>queueWrite(()=>deleteMeetingImages(m)));break;\n",'')
 .sub(" case 'put':data=await queueWrite(()=>meeting&&m.meetingId?putMeetingImage(m):put(m));try{await arm();}catch(_){}requestImmediateSync();break;"," case 'put':data=await queueWrite(()=>put(m));try{await arm();}catch(_){}requestImmediateSync();break;")
 .sub("if(['bridgeSettings','bridgeSet','bridgePoll'].includes(m.type)&&!options)return false;",'')
 .cut(" case 'bridgeSettings':"," case 'panelJobSubmit':")
 .save();
file('jobs.js')
 .cut(' const bridgeId=',' const videoId=')
 .sub(' if(bridgeId)j.bridgeId=bridgeId;\n','')
 .save();

// --- page UI: direct video reads only, no tab sharing ---
file('content.js')
 .sub(`  // Share the detector and encoders without mounting the YouTube controls.
  if(location.href===chrome.runtime.getURL('meeting.html')){
    window.meetingTools={signature,decide,zip,slideTimeName,toBase64,MAX,W,H};
    return;
  }
`,'')
 .sub('{"class":"brand"},["YouTube Slides"]',`{"class":"brand"},[${JSON.stringify(cfg.name)}]`)
 .sub('[YouTube Slides Extractor]',`[${cfg.name}]`)
 .sub(`          ["div",{"class":"row"},[
            ["label",{},[["input",{"id":"forceTab","type":"checkbox"},[]],"強制使用分頁擷取（DRM 影片用）"]]
          ]],
`,'')
 .sub("    $('forceTab').disabled=running||starting;\n",'')
 .cut("try{mode='direct';if($('forceTab').checked)","if(token!==generation)return;running=true;","try{mode='direct';try{drawTest(v);}catch(_){if(auto)current.autoStartSuppressed=true;throw Error('這部影片不允許讀取畫面，無法擷取。');}")
 .cut("if(mode==='tab'){if(!captureVideo?.videoWidth",'sx+=sw*l;')
 .sub("stop('影片不允許直接讀取，請勾選「強制使用分頁擷取」再開始。')","stop('這部影片不允許讀取畫面，無法擷取。')")
 .sub("'此影片受保護無法直接截圖，請切到「即時自動擷取」並勾選強制使用分頁擷取。'","'這部影片不允許讀取畫面，無法截圖。'")
 .sub("'影片限制直接讀取；請改用即時擷取。'","'這部影片不允許讀取畫面。'")
 .cut("    if($('forceTab').checked){status('快速掃描","    let startTime=0")
 .sub("$('forceTab').checked=false;",'')
 .sub(".replace(/[【\\[]早晨財經速解讀[】\\]]/g,'_早晨財經速解讀')",'')
 .sub('自動掃過整部或指定區間。','自動掃過整部或指定區間。如果重複的圖片太多，把「靈敏度」調成「中」。')
 // A missed slide is worse than a duplicate for new users; medium skipped 1 of 5 same-template slides.
 .sub('["option",{"value":"0.022"},["高"]]','["option",{"value":"0.022","selected":""},["高"]]')
 .sub('["option",{"value":"0.045","selected":""},["中"]]','["option",{"value":"0.045"},["中"]]')
 .sub("return ['離線本機模式 · 待傳 '+s.pending+' 張','neutral'];","return ['只存在這台電腦 · '+s.pending+' 張','neutral'];")
 .sub("'離線本機模式')+' · 本機已保留","'只存在這台電腦')+' · 本機已保留")
 // Chrome defers video loading in a tab that was never shown, so the job looks stuck without this.
 .sub("opening:'載入影片'","opening:'等待影片載入，請切到該分頁一次'")
 .sub('（適合貼進 Obsidian）','（適合貼進筆記）')
 .save();

// --- settings page ---
file('options.html')
 .sub('<title>YouTube Slides Extractor</title>',`<title>${cfg.name}</title>`)
 .sub('<h1>YouTube Slides Extractor</h1>',`<h1>${cfg.name}</h1>`)
 .sub('<section class="panel row"><a href="meeting.html" target="_blank" rel="noopener">開啟視訊會議擷取 ↗</a><span class="muted">分享瀏覽器分頁或桌面應用程式視窗</span></section>\n\n','')
 .sub('<h2 id="loginHeading">連接 Google Drive</h2>','<h2 id="loginHeading">備份到 Google Drive（選用）</h2>')
 .sub('登入後會自動找到你的「YouTube Slides」資料夾。不登入也能截圖和匯出 ZIP。',`登入後，截圖會自動存進你的 Google Drive「${cfg.name}」資料夾。只能存取本套件建立的檔案，看不到你的其他檔案。不登入也能截圖和匯出。`)
 .cut('    <div><button id="createNew"','  </div>\n  <details class="sub">')
 .cut('  <details class="sub">\n    <summary>改用其他資料夾</summary>','  <div class="message" id="loginResult"')
 .cut('      <details class="sub" id="switchRow">','      <div class="message" id="advResult"')
 .cut('    <div class="stack">\n      <div class="item">\n        <div><strong>套件更新','  </div>\n</details>\n</main>')
 .sub('</main><script',cfg.privacyUrl?`<p class="muted"><a href="${cfg.privacyUrl}" target="_blank" rel="noopener noreferrer">隱私權政策</a></p>\n</main><script`:'</main><script')
 .save();
file('options.js')
 .sub(',updateBusy=false','')
 .sub("||'YouTube Slides'",`||${JSON.stringify(cfg.name)}`)
 .sub(" $('connectExisting').disabled=busy||!s.clientConfigured||s.connected;\n $('switchConnect').disabled=busy||!s.clientConfigured||!s.connected||s.syncing;\n $('createNew').disabled=busy||!s.clientConfigured||s.connected;\n",'')
 .sub("    $('createNew').hidden=true;\n",'')
 .sub('找到多個「YouTube Slides」資料夾',`找到多個「${cfg.name}」資料夾`)
 .cut("   }else if(s.setupAction==='needsChoice'){",'   }else{\n    $(\'noFolderChoices\').hidden=true;')
 .cut("s.setupAction==='created'?","'已綁定 Google Drive",`s.setupAction==='created'?'已在你的 Google Drive 建立「${cfg.name}」資料夾，之後會自動備份。':s.setupAction==='found'?'已連接到你的「${cfg.name}」資料夾。':`)
 .cut("$('connectExisting').onclick=","$('reauth').onclick=")
 // Without a login nothing is waiting to upload; the images simply live on this device.
 .sub(" $('cacheSummary').textContent="," if(!st.totalMeta){$('cacheSummary').textContent='還沒有圖片';return;}\n if(snapshot&&!snapshot.connected&&st.pendingCount){$('cacheSummary').textContent=st.pendingCount+' 張圖片只存在這台電腦（'+formatBytes(st.pendingBytes)+'）'+(st.cachedCloudCount?'。另有 '+st.cachedCloudCount+' 張已同步（'+formatBytes(st.cachedCloudBytes)+'），可安全清理':'');return;}\n $('cacheSummary').textContent=")
 .sub(" syncCacheButtons();\n}\n\nasync function display"," syncCacheButtons();if(lastStats)drawStorage(lastStats);\n}\n\nasync function display")
 .cut('// 套件更新檢查','// 本機空間與索引修復')
 .cut('// Local bridge: explicit',END)
 .save();

// --- manifest: no key (the store assigns the ID), no optional hosts ---
const m=JSON.parse(readFileSync(join(src,'manifest.json'),'utf8'));
delete m.key;delete m.optional_host_permissions;
const icons=Object.fromEntries([16,32,48,128].map(n=>[n,`icons/${n}.png`]));
Object.assign(m,{name:cfg.name,version:cfg.version,description:cfg.shortDescriptionZh,icons,action:{default_title:cfg.name,default_icon:icons}});
if([...m.description].length>132)throw Error('Store descriptions are limited to 132 characters');
if(JSON.stringify(m.oauth2.scopes)!=='["https://www.googleapis.com/auth/drive.file"]')throw Error('Only drive.file is allowed');
if(cfg.oauthClientId)m.oauth2.client_id=cfg.oauthClientId;else delete m.oauth2;
const allowed=['identity','storage','alarms','unlimitedStorage'];
if(m.permissions.some(p=>!allowed.includes(p))||m.host_permissions.join()!=='https://www.googleapis.com/*')throw Error('Unexpected permission in the public manifest');
writeFileSync(join(out,'manifest.json'),JSON.stringify(m,null,2)+'\n');
mkdirSync(join(out,'icons'),{recursive:true});
for(const n of [16,32,48,128])cpSync(join(here,'assets',`icon-${n}.png`),join(out,'icons',`${n}.png`));
// Unpacked copies get a path-based ID, which the store's OAuth client rejects. With the store
// item's public key, dist-dev/ loads under the real ID so Google login can be tested locally.
if(cfg.storePublicKey){const dev=join(here,'dist-dev');cpSync(out,dev,{recursive:true});writeFileSync(join(dev,'manifest.json'),JSON.stringify({...m,name:cfg.name+' (測試)',key:cfg.storePublicKey},null,2)+'\n');}

const expected=['content.js','icons','jobs.js','manifest.json','options.html','options.js','worker.js'];
const extra=readdirSync(out).filter(f=>!expected.includes(f));
if(extra.length)throw Error('Unexpected files in dist: '+extra.join(', '));
// bsdtar ships with Windows and macOS and writes ZIP; manifest.json must sit at the archive root.
const zip=join(here,`${cfg.name}-${cfg.version}.zip`);
execFileSync(process.platform==='win32'?'C:/Windows/System32/tar.exe':'tar',['-a','-cf',zip,'-C',out,...expected]);
console.log(`Built ${cfg.name} v${cfg.version}: ${zip}`);
if(!cfg.oauthClientId)console.log('NOTE: oauthClientId is empty, so Google login is disabled in this build.');
if(!cfg.storePublicKey)console.log('NOTE: storePublicKey is empty, so dist-dev/ (local login testing) was not created.');
if(!cfg.privacyUrl)console.log('NOTE: privacyUrl is empty; the settings page has no privacy link yet.');
