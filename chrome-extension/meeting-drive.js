'use strict';
async function putMeetingImage(m){
  // A delayed base64 conversion can finish after another tab removed the frame.
  const frame=await meetingArchive.image(m.meetingId,m.number);
  if(!frame||frame.slideId!==m.slideId||m.videoId!=='mt_'+m.meetingId.slice(0,8)){
    throw Error('找不到對應的本機會議截圖，已停止加入同步佇列。');
  }
  return put(m);
}

async function meetingTargets(images,rows,files,token){
  const targets=[],items=[];
  for(const image of images){
    if(image.slideId===null)continue;
    let slideId=image.slideId;
    if(!slideId){
      // v0.8.20–21 saved no UUID in the archive. A timestamp alone is not unique.
      const time=slideFileInfo(image.name)?.timestampMs;
      const candidates=rows.filter(row=>row.timestampMs===time);
      const matches=[];
      for(const row of candidates){
        const bytes=await read('bytes',row.key);
        if(bytes&&await equal(bytes,image.data))matches.push(row.slideId);
      }
      for(const file of files){
        if(slideFileInfo(file.name)?.timestampMs!==time||matches.includes(file.appProperties?.slideId))continue;
        if(Number(file.size)!==image.data.size)continue;
        const response=await fetchApi(token,API+'/files/'+encodeURIComponent(file.id)+'?alt=media');
        if(await equal(await response.blob(),image.data))matches.push(file.appProperties?.slideId);
      }
      if(!matches.length&&!candidates.length)continue;
      if(matches.length!==1||!SLIDE_ID.test(matches[0]))throw Error('無法確認舊版截圖 '+image.name+' 的雲端身分。');
      slideId=matches[0];
    }
    const local=rows.filter(row=>row.slideId===slideId);
    const remote=files.filter(file=>file.appProperties?.slideId===slideId);
    if(local.length>1||remote.length>1)throw Error('找到多張相同識別碼的截圖，已停止。');
    const row=local[0],file=remote[0];
    if(row?.driveId&&row.driveId!==file?.id){
      // A retry may find an already trashed item. A missing permission is not proof of deletion.
      const meta=await json(token,'/files/'+encodeURIComponent(row.driveId)+'?fields=id,trashed,appProperties');
      if(file||!meta.trashed||meta.appProperties?.slideId!==slideId)throw Error('Drive 檔案位置或識別碼已變更。');
    }
    if(row)items.push(row);
    if(file)targets.push(file);
  }
  return {targets,items};
}

async function deleteMeetingImages({id,numbers,number}){
  if(!SLIDE_ID.test(id)||!Array.isArray(numbers))throw Error('會議識別碼無效。');
  const snapshot=await meetingArchive.images(id);
  const frame=number===undefined?undefined:snapshot.find(item=>item.number===number);
  if(!snapshot.length||snapshot.length!==numbers.length||snapshot.some((item,i)=>item.number!==numbers[i])||
     (number!==undefined&&!frame))throw Error('會議內容已變更，請重新整理。');
  const images=frame?[frame]:snapshot;
  const videoId='mt_'+id.slice(0,8);
  let trashed=0,pending=0;
  if(images.some(item=>item.slideId!==null)){
    const c=await config();
    if(!c)throw Error('請先連接原本的 Google Drive，或取消勾選雲端刪除。');
    const token=await auth(c);
    await checkRoot(token,c);
    const files=[];
    for(const dir of await videoDirs(token,c,videoId)){
      const entries=await children(token,dir);
      files.push(...entries.filter(f=>SLIDE_MIMES.has(f.mimeType)&&f.parents?.includes(dir)&&!f.trashed));
    }
    const rows=await records('videoId',videoId);
    const {targets,items}=await meetingTargets(images,rows,files,token);
    pending=items.filter(row=>row.state==='pending').length;
    // Resolve every target first. Never fall back to deleting files by name.
    try{
      for(const file of targets){
        const result=await json(token,'/files/'+encodeURIComponent(file.id)+'?fields=id,trashed',{
          method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trashed:true})
        });
        if(result.id!==file.id||!result.trashed)throw Error('Drive 未確認已移至垃圾桶。');
        trashed++;
      }
    }catch(error){
      throw Error('已確認移至垃圾桶 '+trashed+' 張，本機紀錄已保留。'+error.message);
    }finally{
      if(trashed)await markIndexDirty([videoId]);
    }
    await tx(['meta','bytes'],'readwrite',(transaction,done)=>{
      for(const row of items){
        transaction.objectStore('meta').delete(row.key);
        transaction.objectStore('bytes').delete(row.key);
      }
      done(true);
    });
    await reconcileAlarm();
  }
  await meetingArchive.remove(id,snapshot,frame);
  return {trashed,pending};
}
