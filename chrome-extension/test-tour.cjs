// Guards: every tour step points at a control that exists, and the card stays on screen beside the panel or pills.
const assert=require('node:assert/strict'),fs=require('node:fs'),{tourPlacement,TOUR_STEPS}=require('./content.js');
const src=fs.readFileSync(__dirname+'/content.js','utf8');
for(const s of TOUR_STEPS){
  const name=s.target.slice(1);
  assert.ok(src.includes(s.target[0]==='#'?`"id":"${name}"`:`"class":"${name}"`),s.target+' is missing');
  assert.ok(s.title&&s.text);
}
const card={width:280,height:160},view={width:1280,height:800};
const panel={left:876,right:1264,top:70,bottom:726},row={left:888,right:1250,top:200,bottom:240};
assert.deepEqual(tourPlacement(row,panel,card,view),{left:584,top:200});
// Pills in the corner: the card is lifted so it does not run off the bottom.
const pills={left:1000,right:1264,top:734,bottom:778};
assert.deepEqual(tourPlacement(pills,pills,card,view),{left:708,top:632});
// Dragged to the left edge: use the right side instead.
const left={left:8,right:258,top:300,bottom:344};
assert.deepEqual(tourPlacement(left,left,card,view),{left:270,top:300});
// No room on either side: below the control, or above it near the bottom.
const narrow={width:400,height:700},wide={left:14,right:386,top:60,bottom:600};
assert.deepEqual(tourPlacement({left:20,right:380,top:100,bottom:140},wide,card,narrow),{left:100,top:152});
assert.deepEqual(tourPlacement({left:20,right:380,top:560,bottom:600},wide,card,narrow),{left:100,top:388});
console.log('PASS: tour targets exist and the card stays on screen');

assert.equal(TOUR_STEPS.length,7);
const small={width:360,height:400},tall={width:280,height:180};
const place=(top,bottom)=>tourPlacement({left:20,right:340,top,bottom},wide,tall,small);
assert.deepEqual(place(150,220),{left:60,top:232,maxHeight:160});
assert.deepEqual(place(180,250),{left:60,top:8,maxHeight:160});
assert.deepEqual(place(130,200),{left:60,top:212});
assert.deepEqual(place(200,270),{left:60,top:8});
assert.equal(place(20,380),null);
assert.deepEqual(tourPlacement(left,left,tall,{width:640,height:150}),
  {left:270,top:8,maxHeight:134});
for(let top=0;top<=330;top++){
  const bottom=top+70,p=place(top,bottom);
  assert.ok(p);
  const end=p.top+(p.maxHeight??tall.height);
  assert.ok(p.top>=8&&end<=392&&p.left>=8&&p.left+tall.width<=352);
  assert.ok(end<=top-12||p.top>=bottom+12);
}
console.log('PASS: constrained tour placement and 331 target positions');
