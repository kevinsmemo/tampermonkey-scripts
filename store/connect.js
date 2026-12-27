// Public edition: only drive.file, so discovery sees nothing but folders this app created.
async function connect(m){
 const current=await config();
 const prior=(await chrome.storage.local.get('previousDriveConnection')).previousDriveConnection||null;
 const t=await token(FILE_SCOPE,true),who=await owner(t);
 if(current&&current.owner!==who)throw Error('已連接另一個 Google 帳號。請先登出，再使用新的帳號登入。');
 if(!current&&prior&&prior.owner!==who&&await pendingCount())
  throw Error('本機仍有前一個 Google 帳號的待上傳圖片。請重新登入原帳號，避免將圖片傳到其他人的 Drive。');
 if(current){
  await checkRoot(t,current);
  await updateHealth({lastCheckedAt:Date.now(),checkError:''});
  return {...await state(),setupAction:'unchanged'};
 }
 let root,rootName,setupAction='found';
 if(m.mode==='useVisible'){
  const id=String(m.folder||'').trim();
  if(!/^[A-Za-z0-9_-]{10,150}$/.test(id))throw Error('無效的資料夾 ID');
  const r=await json(t,'/files/'+encodeURIComponent(id)+'?fields=id,name,mimeType,trashed');
  if(r.trashed||r.mimeType!==FOLDER||!r.id)throw Error('選擇的資料夾已不存在或無法存取，請重新檢查 Google Drive。');
  root=r.id;rootName=r.name;
 }else{
  // Pending images belong to one folder; reconnect to it even if the user renamed it.
  if(prior?.owner===who&&/^[A-Za-z0-9_-]{10,150}$/.test(prior.root||'')){
   const r=await json(t,'/files/'+encodeURIComponent(prior.root)+'?fields=id,name,mimeType,trashed').catch(e=>{if(e.status===404)return null;throw e;});
   if(r&&!r.trashed&&r.mimeType===FOLDER){root=r.id;rootName=r.name;}
  }
  if(!root){
   const found=await discoverDefaultRoot(t);
   if(found?.root){root=found.root;rootName=found.rootName;}
   else if(found?.candidates?.length)return {...await state(),setupAction:'pickCandidate',candidates:found.candidates};
  }
  if(!root){
   rootName=ROOT_NAME;
   const created=await json(t,'/files?fields=id,name,mimeType',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:rootName,mimeType:FOLDER,parents:['root']})});
   if(!created.id||created.name!==rootName||created.mimeType!==FOLDER)throw Error('新資料夾建立後驗證失敗，請檢查 Google Drive。');
   root=created.id;setupAction='created';
  }
 }
 await checkRoot(t,{root,rootName});
 await chrome.storage.local.set({config:{root,rootName,mode:'auto',scope:FILE_SCOPE,owner:who}});
 const samePrior=prior&&prior.owner===who&&prior.root===root;
 if(prior){videoDirCache.clear();await chrome.storage.local.remove(['indexCache','indexCheckedAt']);}
 if(samePrior&&prior.dirty&&typeof prior.dirty==='object'){
  const restore={};for(const key of CLOUD_DIRTY_KEYS)if(Object.hasOwn(prior.dirty,key))restore[key]=prior.dirty[key];
  if(Object.keys(restore).length)await chrome.storage.local.set(restore);
 }
 await updateHealth({lastCheckedAt:Date.now(),checkError:'',syncError:'',indexError:''});
 return {...await state(),setupAction,root,rootName};
}
