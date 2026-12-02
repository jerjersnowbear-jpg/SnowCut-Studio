'use strict';
const assert = require('node:assert/strict');
const {buildPlan}=require('../shared/render-plan');
const job={width:640,height:360,fps:30,clips:[{kind:'image',path:'base.png',dur:10,fit:'fill'}],overlays:[
{kind:'video',path:'slow.mp4',start:1,in:0,srcDur:2,dur:4,speed:0.5,mode:'full',hasAudio:true,audio:{volume:0.5}},
{kind:'video',path:'fast.mp4',start:2,in:1,srcDur:6,dur:3,speed:2,mode:'full',hasAudio:true,audio:{volume:0.5}}],
music:[{path:'one.wav',start:1,in:0,dur:4,volume:0.4,pan:-0.5,fx:[{type:'peaking',f:1200,g:3,q:1}]},{path:'two.wav',start:2,in:0,dur:3,volume:0.4}],output:{path:'result.mp4',preset:'ultrafast',crf:28}};
const plan=buildPlan(job);
assert.equal(plan.total,10);
assert.match(plan.filter,/setpts=\(PTS-STARTPTS\)\/0\.5/);
assert.match(plan.filter,/setpts=\(PTS-STARTPTS\)\/2/);
assert.match(plan.filter,/atempo=0\.5/);
assert.match(plan.filter,/atempo=2/);
assert.match(plan.filter,/\[vov0\]/);
assert.match(plan.filter,/\[vov1\]/);
assert.match(plan.filter,/amix=inputs=/);
assert.ok(plan.args.includes('slow.mp4')&&plan.args.includes('fast.mp4'));

assert.match(plan.filter,/pan=stereo\|c0=1\*c0\|c1=0\.5\*c1/);
assert.match(plan.filter,/equalizer=f=1200/);

const {keyExpr}=require('../shared/render-plan');
assert.match(keyExpr([{t:0,v:0,ease:'hold'},{t:1,v:1}]),/if\(lt\(/);
assert.match(keyExpr([{t:0,v:0,ease:'out'},{t:1,v:1}]),/1-\(/);

const {encoderArgs}=require('../shared/render-plan');
assert.equal(encoderArgs({encoder:'h264_nvenc',crf:20})[1],'h264_nvenc');
assert.equal(encoderArgs({encoder:'h264_qsv'})[1],'h264_qsv');
assert.equal(encoderArgs({encoder:'h264_amf'})[1],'h264_amf');
assert.equal(encoderArgs({encoder:'invalid'})[1],'libx264');
const alphaPlan=buildPlan({...job,overlays:[{kind:'video',path:'cutout.webm',alpha:true,start:0,in:0,dur:2,srcW:64,srcH:64,fit:'fit',mode:'full'}]});
assert.ok(alphaPlan.args.includes('libvpx-vp9'));
assert.match(alphaPlan.filter,/format=rgba/);
assert.match(alphaPlan.filter,/color=black@0/);

const blendPlan=buildPlan({...job,overlays:[{kind:'video',path:'blend.mp4',start:1,in:0,dur:2,srcW:64,srcH:64,mode:'full',blendMode:'screen'}]});
assert.match(blendPlan.filter,/blend=all_mode=screen/);
assert.match(blendPlan.filter,/alphaextract\[bmask0\]/);
const hiddenPlan=buildPlan({...job,clips:[{kind:'image',path:'base.png',dur:10,fit:'fill',hidden:true}],overlays:[{kind:'video',path:'hidden.mp4',start:1,dur:2,hidden:true}]});
assert.match(hiddenPlan.filter,/color=c=black/);assert.ok(!hiddenPlan.filter.includes('[vov0]'));
const rampPlan=buildPlan({...job,overlays:[{kind:'video',path:'ramp.mp4',start:0,in:0,dur:2.7726,srcDur:4,ramp:{from:1,to:2},mode:'full'}]});
assert.match(rampPlan.filter,/setpts='\(log/);
