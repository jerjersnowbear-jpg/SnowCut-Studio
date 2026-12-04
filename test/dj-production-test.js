'use strict';
const assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {keyEstimate,pitchMatch,makeArrangement,renderArgs,measureArgs,parseLoudness,masterArgs,outputCodec}=require('../shared/dj-production');
assert.equal(keyEstimate(new Float32Array(8192)).key,null);
assert.equal(pitchMatch({root:0,mode:'major'},{root:11,mode:'major'}),1);
assert.equal(pitchMatch({root:0,mode:'major'},{root:11,mode:'minor'}),null);
const tracks=[{bpm:120,cue:0,duration:60},{bpm:100,cue:1,duration:60}];
for(const style of ['blend','crossfade','drop','alternating','bed']){const rows=makeArrangement(style,120,tracks);assert.ok(rows.length>=2);assert.ok(renderArgs(['a.wav','b.wav'],rows,'wav','out.wav').includes('-filter_complex'));}
assert.throws(()=>makeArrangement('blend',0,tracks));assert.throws(()=>renderArgs(['a','b'],[{source:0,start:0,duration:1,offset:0,tempo:1,pitch:NaN,gain:1,fadeIn:0,fadeOut:0}],'wav','o'));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'snowcut-dj-'));const ff=process.env.SNOWCUT_FFMPEG||require('ffmpeg-static');
function run(args){const r=spawnSync(ff,args,{encoding:'utf8',timeout:60000});assert.equal(r.status,0,r.stderr||String(r.error));return r;}
try{const files=[440,660].map((hz,i)=>{const p=path.join(dir,i+'.wav');run(['-v','error','-y','-f','lavfi','-i','sine=frequency='+hz+':duration=8','-ac','2',p]);return p;});const rows=makeArrangement('alternating',120,[{bpm:120,cue:0,duration:8},{bpm:120,cue:0,duration:8}]);rows[1].pitch=2;for(const ext of ['wav','flac']){const out=path.join(dir,'mix.'+ext);run(renderArgs(files,rows,ext,out));assert.ok(fs.statSync(out).size>10000);run(['-v','error','-i',out,'-f','null','-']);}const input=path.join(dir,'mix.wav'),out=path.join(dir,'mastered.flac');const measured=parseLoudness(run(measureArgs(input,-14)).stderr);run(masterArgs(input,out,'flac',-14,measured));assert.ok(fs.statSync(out).size>10000);const verify=parseLoudness(run(measureArgs(out,-14)).stderr);assert.ok(Math.abs(verify.input_i+14)<1.5,JSON.stringify(verify));assert.ok(verify.input_tp<=-1.0,JSON.stringify(verify));assert.throws(()=>parseLoudness('{"input_i":"-inf"}'));assert.throws(()=>measureArgs(input,0));}finally{fs.rmSync(dir,{recursive:true,force:true});}
console.log('DJ production math and stereo FFmpeg render tests passed');

const {energyProfile,recommendCues}=require('../shared/dj-production');
const signal=Float32Array.from({length:8000*12},(_,i)=>(i<8000*6?.04:.65)*Math.sin(i*2*Math.PI*90/8000));
const energy=energyProfile(signal);assert.ok(energy.drops.some(d=>Math.abs(d.time-6)<=1));
assert.equal(energyProfile(new Float32Array(8000*4)).drops.length,0);
assert.ok(recommendCues(energy,120,0,2).every(c=>c.time<=10&&Math.abs(c.time*2-Math.round(c.time*2))<.001));
assert.deepEqual(recommendCues(energy,0,0,2),[]);
assert.ok(makeArrangement('blend',120,[{bpm:120,duration:200,cue:0},{bpm:120,duration:200,cue:0}],32)[0].duration===64);
assert.throws(()=>makeArrangement('blend',120,tracks,65));

const {stemRenderArgs}=require('../shared/dj-production');assert.throws(()=>stemRenderArgs(['a','b','c','d'],[0,0,0,0],'out'));assert.throws(()=>stemRenderArgs(['a','b','c','d'],[0,1,NaN,1],'out'));
const stemDir=fs.mkdtempSync(path.join(os.tmpdir(),'snowcut-stem-test-'));try{const files=[440,660,110,880].map((hz,i)=>{const p=path.join(stemDir,i+'.wav');run(['-v','error','-y','-f','lavfi','-i','sine=frequency='+hz+':duration=2','-ac','2',p]);return p;});const out=path.join(stemDir,'out.wav');run(stemRenderArgs(files,[1,0,0,0],out));assert.ok(fs.statSync(out).size>10000);run(['-v','error','-i',out,'-f','null','-']);}finally{fs.rmSync(stemDir,{recursive:true,force:true});}

const {stemPlan,splitStemRow}=require('../shared/dj-production');const songPlans=[{bpm:120,duration:100,cue:0},{bpm:100,duration:100,cue:4}];for(const mode of ['original','instrumental','vocals','no-bass','cinematic','vocal-swap','bass-swap','drum-swap','hype','blend']){const rows=stemPlan(mode,120,30,songPlans);assert.ok(rows.every(r=>r.duration>=.1&&r.offset+r.duration*r.tempo<=100));assert.ok(renderArgs(Array.from({length:8},(_,i)=>i+'.wav'),rows,'wav','out.wav').includes('-filter_complex'));}const swap=stemPlan('vocal-swap',120,30,songPlans);assert.equal(swap[0].source,4);assert.equal(splitStemRow(swap[0],10)[1].offset,16);assert.throws(()=>splitStemRow(swap[0],0));assert.throws(()=>stemPlan('bass-swap',120,30,[songPlans[0]]));
const reconDir=fs.mkdtempSync(path.join(os.tmpdir(),'snowcut-recon-'));try{const inputs=Array.from({length:8},(_,i)=>{const p=path.join(reconDir,i+'.wav');run(['-v','error','-y','-f','lavfi','-i','sine=frequency='+(220+i*55)+':duration=5','-ac','2',p]);return p;});const rows=stemPlan('vocal-swap',120,4,[{bpm:120,duration:5,cue:0},{bpm:120,duration:5,cue:0}]);rows[0].pan=-.5;const out=path.join(reconDir,'out.wav');run(renderArgs(inputs,rows,'wav',out));assert.ok(fs.statSync(out).size>10000);run(['-v','error','-i',out,'-f','null','-']);}finally{fs.rmSync(reconDir,{recursive:true,force:true});}
