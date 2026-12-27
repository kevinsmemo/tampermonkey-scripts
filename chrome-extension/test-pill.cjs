// Guards: pills default to the corner, move freely in every direction, stay on screen, and a small window is not sticky.
const assert=require('node:assert/strict'),{pillOffsets,PILL_HOME,FS_HOME}=require('./content.js');
const box={pillWidth:250,pillHeight:44},big={...box,width:1893,height:1024},small={...box,width:400,height:200};
assert.deepEqual(pillOffsets(PILL_HOME,big),PILL_HOME);assert.deepEqual(pillOffsets(FS_HOME,big),FS_HOME);
// YouTube's fullscreen watermark reaches 172px, its action row 120px.
assert.ok(FS_HOME.bottom>172);
for(const pos of [{right:8,bottom:8},{right:900,bottom:10},{right:20,bottom:900}])assert.deepEqual(pillOffsets(pos,big),pos);
const wanted=Object.freeze({right:900,bottom:700});
assert.deepEqual(pillOffsets(wanted,small),{right:142,bottom:148});assert.deepEqual(pillOffsets(wanted,big),wanted);
assert.deepEqual(pillOffsets({right:-50,bottom:-50},big),{right:8,bottom:8});
assert.deepEqual(pillOffsets({right:9999,bottom:9999},big),{right:1635,bottom:972});
console.log('PASS: corner defaults, free movement, stays on screen, clamp is not sticky');
