'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const load=(file,names)=>new Function(fs.readFileSync(path.join(__dirname,file),'utf8').replace(/^export\s+/gm,'')+'\nreturn {'+names+'};')();
const {normalizeCrop,cropPixels,replaceVisual}=load('../src/js/visual-edit.js','normalizeCrop,cropPixels,replaceVisual');
assert.deepEqual(cropPixels({},1200,1800),{x:0,y:0,w:1200,h:1800});
assert.deepEqual(cropPixels({left:.1,right:.15,top:.2,bottom:.1},1200,1800),{x:120,y:360,w:900,h:1260});
for(let i=0;i<100;i++){const q=normalizeCrop({left:i/30,right:2,top:i/80,bottom:4});assert.ok(q.left+q.right<=.900001);assert.ok(q.top+q.bottom<=.900001);const p=cropPixels(q,1200,1800);assert.ok(p.w>0&&p.h>0&&p.x+p.w<=1200&&p.y+p.h<=1800);}
const old={id:'clip',mediaId:'old',kind:'image',start:12,dur:2.5,frame:{zoom:.5,freeX:.2},crop:{left:.2},transition:{type:'fade',dur:.5},opacity:.8,keys:{opacity:[{t:0,v:1}]}};
const still=replaceVisual(old,{id:'new',kind:'image'},2.5);
assert.equal(still.id,old.id);assert.equal(still.mediaId,'new');assert.equal(still.dur,2.5);assert.equal(still.start,12);assert.deepEqual(still.frame,old.frame);assert.deepEqual(still.crop,old.crop);assert.deepEqual(still.transition,old.transition);assert.deepEqual(still.keys,old.keys);assert.equal(still.opacity,.8);assert.equal(old.mediaId,'old');
const video=replaceVisual(old,{id:'v',kind:'video',duration:5},2.5);assert.equal(video.out,2.5);assert.equal(video.in,0);assert.equal(video.speed,1);assert.equal(video.dur,undefined);
assert.equal(replaceVisual(old,{id:'short',kind:'video',duration:1},2.5),null);
assert.equal(replaceVisual(old,{id:'audio',kind:'audio'},2.5),null);
assert.equal(replaceVisual(old,{id:'old',kind:'image'},2.5),old);
console.log('Crop bounds and duration-preserving replacement verified.');
