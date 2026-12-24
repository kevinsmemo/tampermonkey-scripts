'use strict';
// Opt-in loopback integration. Never send OAuth tokens, image bytes or unrelated jobs.
const BRIDGE_KEY='dg-slides-bridge-v1', BRIDGE_ALARM='slides-local-bridge', BRIDGE_URL='http://127.0.0.1:8765';
let bridgeBusy=false;
async function bridgeConfig(){return (await chrome.storage.local.get(BRIDGE_KEY))[BRIDGE_KEY]||{enabled:false};}
async function bridgeSettings(){const c=await bridgeConfig();return {enabled:!!c.enabled,lastOk:c.lastOk||0,error:c.error||''};}
async function bridgeSet(m){
 if(m.enabled!==true){await chrome.storage.local.remove(BRIDGE_KEY);await chrome.alarms.clear(BRIDGE_ALARM);return bridgeSettings();}
 if(typeof m.token!=='string'||!/^[a-f0-9]{64}$/.test(m.token))throw Error('請輸入本機橋接程式產生的 64 位十六進位金鑰');
 if(!await chrome.permissions.contains({origins:['http://127.0.0.1/*']}))throw Error('請先授權本機橋接連線');
 await chrome.storage.local.set({[BRIDGE_KEY]:{enabled:true,token:m.token}});await bridgeArm();void bridgePoll();return bridgeSettings();
}
async function bridgeArm(){if((await bridgeConfig()).enabled&&!await chrome.alarms.get(BRIDGE_ALARM))await chrome.alarms.create(BRIDGE_ALARM,{periodInMinutes:.5});}
async function bridgeFetch(c,path,body){
 const r=await fetch(BRIDGE_URL+path,{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('本機 API HTTP '+r.status);return r.json();
}
async function bridgePoll(){if(bridgeBusy)return;bridgeBusy=true;let c;
 try{c=await bridgeConfig();if(!c.enabled)return;
  const rows=(await jobRead()).filter(j=>j.bridgeId);
  const snapshots=[];
  for(const j of rows){let result=null;if(JOB_FINAL.has(j.state)){
   const files=await records('videoId',j.videoId);
   result={scope:'video_catalog',localCount:files.length,pendingCount:files.filter(f=>f.state==='pending').length,files:files.map(f=>({name:f.name,timestampMs:f.timestampMs,driveId:f.driveId||null,state:f.state}))};
  }
  snapshots.push({requestId:j.bridgeId,jobId:j.id,videoId:j.videoId,title:j.title||'',state:j.state,progress:j.progress,count:j.count,error:j.error||'',result});}
  const response=await bridgeFetch(c,'/v1/agent/poll',{jobs:snapshots});
  if(!Array.isArray(response.requests)||response.requests.length>10)throw Error('橋接回應格式錯誤');
  for(const req of response.requests){if(!/^[0-9a-f-]{36}$/.test(req.id||''))continue;
   const latest=await bridgeConfig();if(!latest.enabled||latest.token!==c.token)break;
   let j;try{j=await jobSubmit({...req.params,bridgeId:req.id});}
   catch(e){await bridgeFetch(c,'/v1/agent/ack',{requestId:req.id,state:'rejected',error:String(e.message||e).slice(0,240)});continue;}
   await bridgeFetch(c,'/v1/agent/ack',{requestId:req.id,jobId:j.id,state:j.state});
  }
  const latest=await bridgeConfig();if(latest.enabled&&latest.token===c.token)await chrome.storage.local.set({[BRIDGE_KEY]:{...latest,lastOk:Date.now(),error:''}});
 }catch(e){const latest=await bridgeConfig();if(c?.enabled&&latest.enabled&&latest.token===c.token)await chrome.storage.local.set({[BRIDGE_KEY]:{...latest,error:String(e.message||e).slice(0,200)}});}
 finally{bridgeBusy=false;}}
chrome.alarms.onAlarm.addListener(a=>{if(a.name===BRIDGE_ALARM)void bridgePoll();});
chrome.runtime.onStartup.addListener(()=>void bridgeArm().catch(()=>{}));
chrome.runtime.onInstalled.addListener(()=>void bridgeArm().catch(()=>{}));
