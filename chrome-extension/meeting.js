'use strict';
const {signature,decide,zip,slideTimeName,toBase64,MAX,W,H}=window.meetingTools;
const el=id=>document.getElementById(id);
const video=document.querySelector('video');
const frames=[];
const meetingId=crypto.randomUUID();
const videoId='mt_'+meetingId.slice(0,8);
const probe=document.createElement('canvas');
probe.width=W;
probe.height=H;
const ctx=probe.getContext('2d',{willReadFrequently:true});
const started=performance.now();
const full={x:0,y:0,w:1,h:1};
let crop=full,drag=null,timer=null,previous=null,busy=false,unsaved=false;
el('date').value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const title=()=>el('date').value+' 會議 · '+(el('title').value.trim()||'投影片');
function status(text){el('status').textContent=text;}
function controls(){
  const live=!!video.srcObject&&video.readyState>=2;
  el('choose').disabled=!!video.srcObject||busy;
  el('stop').disabled=!video.srcObject;
  el('auto').disabled=!live||!!drag||frames.length>=MAX;
  el('auto').textContent=timer?'暫停自動擷取':'開始自動擷取';
  el('snap').disabled=!live||busy||!!drag||frames.length>=MAX;
  el('reset').disabled=!live||!!timer||!!drag;
  el('save').disabled=!frames.length;
  el('count').textContent=frames.length+' 張';
}
function pause(){
  clearInterval(timer);
  timer=null;
  previous=null;
  controls();
}
function stop(){
  video.srcObject?.getTracks().forEach(track=>track.stop());
  video.srcObject=null;
  drag=null;
  el('preview').hidden=true;
  el('hint').hidden=false;
  pause();
  status('已停止分享，仍可下載截圖。');
}
el('stop').onclick=stop;
window.addEventListener('pagehide',stop);
window.addEventListener('beforeunload',event=>{
  if(unsaved||busy){event.preventDefault();event.returnValue=true;}
});
el('choose').onclick=async()=>{
  el('choose').disabled=true;
  try{
    const stream=await navigator.mediaDevices.getDisplayMedia({
      video:{frameRate:{ideal:5,max:10}},audio:false,
      selfBrowserSurface:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
    });
    const track=stream.getVideoTracks()[0];
    video.srcObject=stream;
    if(track.getSettings().displaySurface==='monitor')throw Error('請選擇分頁或應用程式視窗。');
    track.addEventListener('ended',()=>{if(video.srcObject===stream)stop();});
    await video.play();
    if(video.srcObject!==stream)return;
    setCrop(full);
    el('preview').hidden=false;
    el('hint').hidden=true;
    status('預覽中，可先框選投影片。');
  }catch(error){
    stop();
    status(error.name==='NotAllowedError'?'已取消分享或未取得螢幕錄製權限。':error.message);
  }
  controls();
};
function setCrop(rect){
  crop=rect;
  previous=null;
  Object.assign(el('box').style,{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.w*100+'%',height:rect.h*100+'%'});
}
el('reset').onclick=()=>setCrop(full);
function point(event){
  const rect=video.getBoundingClientRect();
  const unit=x=>Math.min(1,Math.max(0,x));
  return {x:unit((event.clientX-rect.left)/rect.width),y:unit((event.clientY-rect.top)/rect.height)};
}
el('preview').onpointerdown=event=>{
  if(timer||drag||event.button!==0)return;
  drag={...point(event),id:event.pointerId,original:crop};
  el('preview').setPointerCapture(event.pointerId);
  controls();
};
el('preview').onpointermove=event=>{
  if(drag?.id!==event.pointerId)return;
  const {x,y}=point(event);
  setCrop({x:Math.min(x,drag.x),y:Math.min(y,drag.y),w:Math.abs(x-drag.x),h:Math.abs(y-drag.y)});
};
el('preview').onlostpointercapture=event=>{
  if(drag?.id!==event.pointerId)return;
  if(crop.w<.05||crop.h<.05)setCrop(drag.original);
  drag=null;
  controls();
};
async function rpc(message){
  const reply=await chrome.runtime.sendMessage(message);
  if(!reply?.ok)throw Error(reply?.error||'擴充功能沒有回應');
  return reply.data;
}
el('drive').onchange=async()=>{
  if(!el('drive').checked){status('後續截圖只儲存在本機。');return;}
  el('drive').disabled=true;
  try{
    if(!(await rpc({type:'status'})).connected)throw Error('請先到擴充功能設定連接 Drive。');
    status('後續截圖會加入同步佇列。');
  }catch(error){el('drive').checked=false;status(error.message);}
  finally{el('drive').disabled=false;}
};
async function capture(manual){
  if(busy||drag||!video.srcObject||video.readyState<2||frames.length>=MAX)return;
  const sync=el('drive').checked&&!el('drive').disabled;
  const w=video.videoWidth,h=video.videoHeight;
  const area=[crop.x*w,crop.y*h,crop.w*w,crop.h*h];
  busy=true;
  controls();
  try{
    ctx.drawImage(video,...area,0,0,W,H);
    const sig=signature(ctx.getImageData(0,0,W,H).data);
    const stable=manual||decide(previous,sig,frames,.045);
    previous=sig;
    if(!stable)return;
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(area[2]));
    canvas.height=Math.max(1,Math.round(area[3]));
    canvas.getContext('2d').drawImage(video,...area,0,0,canvas.width,canvas.height);
    const name=slideTimeName(performance.now()-started);
    const data=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!data)throw Error('無法編碼截圖。');
    frames.push({sig,name,data});
    el('date').disabled=el('title').disabled=true;
    const frame={name,data,thumbnail:probe.toDataURL(),slideId:sync?crypto.randomUUID():null};
    showFrame(el('list'),frame);
    status('正在儲存到本機…');
    try{
      frame.number=await meetingArchive.save(meetingId,title(),frame);
    }catch(error){
      unsaved=true;
      pause();
      status('本機儲存失敗，請在關閉前下載 ZIP。'+error.message);
      return;
    }
    status('已存到本機 · '+name);
    if(sync){
      await rpc({type:'put',videoId,title:title(),name,data:await toBase64(data),source:'tab',
        mode:'normal',slideId:frame.slideId,meetingId,number:frame.number,capturedAt:new Date().toISOString()});
      status('已加入同步佇列 · '+name);
    }
  }catch(error){
    pause();
    status('擷取或排入同步失敗，請下載已擷取的圖片。'+error.message);
  }finally{
    busy=false;
    if(frames.length>=MAX)pause();
    controls();
  }
}
el('auto').onclick=()=>{
  if(timer){pause();status('已暫停自動擷取。');return;}
  previous=null;
  timer=setInterval(()=>capture(false),1000);
  status('自動擷取中，等待畫面穩定。');
  controls();
  void capture(false);
};
el('snap').onclick=()=>capture(true);
window.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.repeat||event.isComposing||event.target.matches?.('input,textarea,select'))return;
  if(event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&event.code==='KeyC'){
    event.preventDefault();
    el('snap').click();
  }
});
async function downloadZip(batch,label){
    const link=document.createElement('a');
    link.href=URL.createObjectURL(await zip(batch));
    link.download=label.replace(/[\\/:*?"<>|]/g,'-')+'.zip';
    link.click();

    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
el('save').onclick=async()=>{
  const batch=frames.slice();
  try{
    await downloadZip(batch,title());
    if(batch.length===frames.length)unsaved=false;
  }catch(error){status('匯出失敗。'+error.message);}
};
function showFrame(container,frame){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(frame.data);
  link.download=frame.name;
  const thumb=new Image();
  thumb.src=frame.thumbnail;
  thumb.alt=frame.name;
  link.append(thumb);
  if(container===el('list')){
    container.prepend(link);
    return;
  }
  const item=document.createElement('article');
  const button=document.createElement('button');
  button.textContent='刪除這張';
  button.setAttribute('aria-label','刪除 '+frame.name);
  button.onclick=()=>deleteHistory(frame);
  item.append(link,button);
  container.prepend(item);
}
let archived=[];
let historyRequest=0;
async function loadHistory(){
  const request=++historyRequest;
  el('deleteDrive').checked=false;
  const id=el('history').value;
  el('exportHistory').disabled=true;
  el('deleteMeeting').disabled=true;
  for(const link of el('archive').querySelectorAll('a'))URL.revokeObjectURL(link.href);
  el('archive').replaceChildren();
  archived=[];
  el('historyStatus').textContent=id?'正在讀取…':'';
  if(!id)return;
  try{
    const images=await meetingArchive.images(id);
    if(request!==historyRequest)return;
    archived=images;
    for(const frame of images)showFrame(el('archive'),frame);
    el('historyStatus').textContent=images.length+' 張，點選縮圖可下載單張。';
    el('exportHistory').disabled=!images.length;
    el('deleteMeeting').disabled=!images.length;
  }catch(error){
    if(request===historyRequest)el('historyStatus').textContent=error.message;
  }
}
async function refreshHistory(){
  const select=el('history');
  el('refresh').disabled=true;
  try{
    const rows=await meetingArchive.list();
    const previousId=select.value;
    select.replaceChildren(new Option(rows.length?'選擇會議':'尚無本機紀錄',''));
    for(const row of rows.sort((a,b)=>b.updated-a.updated)){
      const time=new Date(row.updated).toLocaleTimeString('zh-TW');
      const item=new Option(row.title+' · '+time+' · '+row.count+' 張',row.id);
      item.dataset.title=row.title;
      select.add(item);
    }
    select.value=previousId;
    await loadHistory();
  }catch(error){el('historyStatus').textContent='無法讀取本機紀錄。'+error.message;}
  finally{el('refresh').disabled=false;}
}
const deletions=new BroadcastChannel('slides-meeting-deletions');
function discardLocalFrames({id,names}){
  if(id!==meetingId)return;
  const removed=new Set(names);
  for(let i=frames.length-1;i>=0;i--){
    if(removed.has(frames[i].name))frames.splice(i,1);
  }
  for(const link of [...el('list').children]){
    if(removed.has(link.download)){
      URL.revokeObjectURL(link.href);
      link.remove();
    }
  }
  controls();
}
deletions.onmessage=event=>{
  discardLocalFrames(event.data);
  void refreshHistory();
};
async function deleteHistory(frame){
  const select=el('history');
  const id=select.value;
  const snapshot=archived;
  if(!id||!snapshot.length||select.disabled)return;
  const label=select.selectedOptions[0].dataset.title;
  const target=frame?'截圖「'+frame.name+'」':'全部 '+snapshot.length+' 張截圖';
  const last=frame&&snapshot.length===1?'這是最後一張，會一併移除會議紀錄。':'';
  const cloud=el('deleteDrive').checked;
  el('deleteDrive').checked=false;
  const scope=cloud?'對應的 Google Drive 圖片會移至垃圾桶，待同步項目會取消。':'Google Drive 和同步佇列會保留。';
  if(!confirm('確定從本機刪除「'+label+'」的'+target+'？'+last+'\n本機刪除後無法復原。'+scope))return;
  select.disabled=true;
  el('refresh').disabled=true;
  el('archive').inert=true;
  el('deleteMeeting').disabled=true;
  el('exportHistory').disabled=true;
  try{
    let result;
    if(cloud){
      el('historyStatus').textContent='正在核對並刪除 Drive 截圖，請保持分頁開啟。';
      result=await rpc({type:'deleteMeetingImages',id,numbers:snapshot.map(item=>item.number),number:frame?.number});
    }else{
      await meetingArchive.remove(id,snapshot,frame);
    }
    const change={id,names:frame?[frame.name]:snapshot.map(item=>item.name)};
    discardLocalFrames(change);
    deletions.postMessage(change);
    await refreshHistory();
    if(result)el('historyStatus').textContent='本機已刪除，Drive 移至垃圾桶 '+result.trashed+' 張，取消待同步 '+result.pending+' 張。';
  }catch(error){
    await refreshHistory();
    el('historyStatus').textContent='刪除失敗。'+error.message;
  }finally{
    select.disabled=false;
    el('archive').inert=false;
  }
}
el('deleteMeeting').onclick=()=>deleteHistory();
el('history').onchange=loadHistory;
el('refresh').onclick=refreshHistory;
el('exportHistory').onclick=async()=>{
  try{await downloadZip(archived,el('history').selectedOptions[0].dataset.title);}
  catch(error){el('historyStatus').textContent='匯出失敗。'+error.message;}
};
void refreshHistory();
