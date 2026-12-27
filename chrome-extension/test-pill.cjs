// Guards: the pills return to the corner after a small window, and never cover YouTube's fullscreen controls.
const assert=require('node:assert/strict'),{pillOffsets,PILL_HOME,FS_CLEAR}=require('./content.js');
const box={pillWidth:250,pillHeight:44,fullscreen:false},big={...box,width:1893,height:1024},small={...box,width:400,height:200};
assert.deepEqual(pillOffsets(PILL_HOME,big),PILL_HOME);
// Clamping a small window leaves the wanted position untouched, so it comes back.
const wanted=Object.freeze({right:900,bottom:700});
assert.deepEqual(pillOffsets(wanted,small),{right:142,bottom:148});assert.deepEqual(pillOffsets(wanted,big),wanted);
assert.deepEqual(pillOffsets({right:-50,bottom:-50},big),{right:8,bottom:8});
assert.deepEqual(pillOffsets(PILL_HOME,{...big,fullscreen:true}),{right:16,bottom:FS_CLEAR});
assert.equal(pillOffsets(PILL_HOME,{...small,height:90,fullscreen:true}).bottom,FS_CLEAR);
console.log('PASS: corner home, clamp is not sticky, fullscreen clearance');
