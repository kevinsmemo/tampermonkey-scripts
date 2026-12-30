'use strict';
// Drive queue cleanup must never remove the user's local meeting archive.
const meetingArchive=(()=>{
  let opening;
  function open(){
    if(opening)return opening;
    opening=new Promise((resolve,reject)=>{
      const request=indexedDB.open('slides-meetings',1);
      request.onupgradeneeded=()=>{
        const db=request.result;
        db.createObjectStore('meetings',{keyPath:'id'});
        db.createObjectStore('images',{keyPath:['id','number']});
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>{opening=null;reject(request.error);};
    });
    return opening;
  }
  async function save(id,title,frame){
    const db=await open();
    return new Promise((resolve,reject)=>{
      // Commit the count and PNG together, even when the tab closes during a write.
      const tx=db.transaction(['meetings','images'],'readwrite',{durability:'strict'});
      let savedNumber;
      tx.oncomplete=()=>resolve(savedNumber);
      tx.onabort=()=>reject(tx.error||Error('本機寫入中斷'));
      const meetings=tx.objectStore('meetings');
      const read=meetings.get(id);
      read.onsuccess=()=>{
        const count=(read.result?.count||0)+1;
        // A deleted image leaves a gap. Older archives used count as the last key.
        const number=Math.max(Date.now(),(read.result?.lastNumber??read.result?.count??0)+1);
        savedNumber=number;
        tx.objectStore('images').add({id,number,...frame});
        meetings.put({id,title,count,lastNumber:number,updated:Date.now()});
      };
    });
  }
  const imageRange=id=>IDBKeyRange.bound([id,1],[id,Number.MAX_SAFE_INTEGER]);
  async function remove(id,snapshot,frame){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['meetings','images'],'readwrite',{durability:'strict'});
      const meetings=tx.objectStore('meetings');
      const images=tx.objectStore('images');
      const range=imageRange(id);
      const read=meetings.get(id);
      const keys=images.getAllKeys(range);
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error||Error('會議內容已變更，請重新整理後再試。'));
      keys.onsuccess=()=>{
        // Never delete captures added by another tab after the confirmation preview.
        const row=read.result;
        if(!row||keys.result.length!==snapshot.length||
           keys.result.some((key,i)=>key[1]!==snapshot[i].number||snapshot[i].id!==id)||
           (frame&&!snapshot.includes(frame))){
          tx.abort();
          return;
        }
        if(!frame||snapshot.length===1){
          images.delete(range);
          meetings.delete(id);
        }else{
          images.delete([id,frame.number]);
          meetings.put({...row,count:snapshot.length-1,lastNumber:row.lastNumber??row.count});
        }
      };
    });
  }
  async function read(store,id,number){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store);
      const range=id?imageRange(id):undefined;
      const source=tx.objectStore(store);
      const request=number?source.get([id,number]):source.getAll(range);
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error||Error('讀取本機紀錄失敗'));
    });
  }
  return {save,remove,image:(id,number)=>read('images',id,number),list:()=>read('meetings'),images:id=>read('images',id)};
})();
