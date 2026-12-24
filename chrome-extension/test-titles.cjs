// Guards: a video never inherits the previous video's title during SPA navigation.
const assert=require('node:assert/strict'),{createTitleResolver}=require('./content.js');
const A='AAAAAAAAAAA',B='BBBBBBBBBBB';
function make(fetchTitle,dom){const e={dom,calls:0,got:[]};e.t=createTitleResolver({readDom:()=>e.dom,fetchTitle:async id=>{e.calls++;return fetchTitle(id);},onTitle:(id,t)=>e.got.push([id,t]),retryMs:20});return e;}
(async()=>{
 // Real incident: URL is B while the page still shows A.
 {const e=make(async id=>id===B?'Title B':'Title A','Title A - YouTube');assert.equal(e.t.titleFor(A),'Title A');e.t.leaving(A,'Title A');
  assert.equal(e.t.titleFor(B),'');assert.equal(await e.t.resolve(B),'Title B');assert.equal(e.t.titleFor(B),'Title B');assert.deepEqual(e.got,[[B,'Title B']]);
  await e.t.resolve(B);assert.equal(e.calls,1);}
 // Lookup fails: stale DOM rejected, updated DOM accepted, never throws, retried later.
 {const e=make(async()=>{throw Error('offline');},'Title A');e.t.leaving(A,'Title A');
  assert.equal(await e.t.resolve(B),'');assert.equal(e.t.titleFor(B),'');e.dom='Title B';assert.equal(e.t.titleFor(B),'Title B');
  await e.t.resolve(B);assert.equal(e.calls,1);await new Promise(r=>setTimeout(r,40));await e.t.resolve(B);assert.equal(e.calls,2);}
 // Reload/return to the same video keeps its own title; placeholders are ignored.
 {const e=make(async()=>'','Title A');e.t.leaving(A,'Title A');assert.equal(e.t.titleFor(A),'Title A');e.dom='YouTube';assert.equal(e.t.titleFor(B),'');e.dom=B;assert.equal(e.t.titleFor(B),'');assert.equal(e.t.titleFor(null),'');}
 // A wrong saved title of the video being left does not hide its official one.
 {const e=make(async()=>'Title A','Title A');await e.t.resolve(A);e.t.leaving(A,'Wrong');assert.equal(e.t.titleFor(B),'');}
 console.log('PASS: stale title rejected, ID lookup wins, fallback, retry, placeholders');
})().catch(e=>{console.error(e);process.exitCode=1;});
