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

const {buildPlan}=require('../shared/render-plan');
const plan=buildPlan({width:320,height:180,fps:24,clips:[{kind:'image',path:'base.png',srcW:320,srcH:180,dur:1,fit:'fit',frame:{zoom:.8,freeX:.1,freeY:.1},crop:{left:.1,top:.1,right:.1,bottom:.1}}],overlays:[{kind:'image',path:'overlay.png',srcW:200,srcH:100,dur:1,start:0,fit:'fit',mode:'full',frame:{zoom:.5,freeX:.35,freeY:.4},crop:{left:.1,top:.1,right:.2,bottom:.1}},{kind:'image',path:'overlay.png',srcW:200,srcH:100,dur:1,start:0,mode:'pip',box:{x:8,y:8,w:70,h:40},crop:{left:.1,top:.1,right:.2,bottom:.1}}],audio:{},output:{path:'result.mp4'}});
assert.ok(plan.filter.includes('crop=256:144:32:18:exact=1'));
assert.equal((plan.filter.match(/crop=140:80:20:10:exact=1/g)||[]).length,2);
assert.ok(plan.filter.includes('pad=320:180:112:72:color=black@0'));
assert.equal(plan.total,1);
console.log('Film, full overlay and picture-in-picture export graph verified.');
