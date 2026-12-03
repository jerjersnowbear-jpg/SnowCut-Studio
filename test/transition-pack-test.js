'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {EXTRA_XFADE}=require('../shared/transition-pack');
const {XFADE,sequenceTiming}=require('../shared/render-plan');
(async()=>{
 const {EXTRA_TRANSITIONS,TRANSITION_CODES,TRANSITION_SHADER}=await import('../src/js/transition-pack.js');
 assert.equal(EXTRA_TRANSITIONS.length,60);
 assert.equal(new Set(EXTRA_TRANSITIONS.map(x=>x.id)).size,60);
 assert.equal(new Set(Object.values(EXTRA_XFADE)).size,60);
 assert.equal(new Set(EXTRA_TRANSITIONS.map(x=>x.category)).size,10);
 const ff=process.argv[2]||require('ffmpeg-static');
 for(const t of EXTRA_TRANSITIONS){
   assert.equal(XFADE[t.id],'custom');
   assert.ok(TRANSITION_SHADER.includes('ttype == '+TRANSITION_CODES[t.id]+')'));
   assert.ok(EXTRA_XFADE[t.id]);
   const timing=sequenceTiming([{dur:1},{dur:1,transition:{type:t.id,dur:.4}}]);
   assert.equal(timing.total,1.6);
   const graph="[0:v][1:v]xfade=transition=custom:duration=0.4:offset=0.6:expr='"+EXTRA_XFADE[t.id]+"'";
   const r=spawnSync(ff,['-hide_banner','-loglevel','error','-filter_complex_threads','1','-f','lavfi','-i','testsrc2=s=64x48:r=10:d=1','-f','lavfi','-i','color=blue:s=64x48:r=10:d=1','-filter_complex',graph,'-f','null','-'],{encoding:'utf8',timeout:15000});
   assert.equal(r.status,0,t.name+': '+r.stderr+' '+(r.error||''));
 }
 console.log('60 transition expressions rendered successfully');
})().catch(e=>{console.error(e);process.exitCode=1;});
