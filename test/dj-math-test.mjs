import assert from 'node:assert/strict';
import {crossfade,syncRate,loopEnd,nearestBeat,alignBeat,routedGains,beatGrid,waveformWindow,clipCue,mixMarkers,samplerSignal,roomImpulse} from '../src/js/dj-math.mjs';
assert.deepEqual(crossfade(0),[1,0]);
assert.ok(Math.abs(crossfade(1)[0])<1e-10);
for(let i=0;i<=100;i++){const [a,b]=crossfade(i/100);assert.ok(Math.abs(a*a+b*b-1)<1e-10);}
assert.equal(syncRate(120,100),1.2);assert.equal(syncRate(120,100,.9),1.08);
assert.equal(syncRate(120,0),null);assert.equal(syncRate(200,50),null);
assert.equal(loopEnd(5,120,4,12),7);assert.equal(loopEnd(5,120,16,10),null);
assert.equal(loopEnd(5,0,4,10),null);assert.equal(nearestBeat(2.1,[1,2,3]),2);
console.log('DJ math tests passed');

assert.equal(alignBeat(2.25,3.01,[0],[0],120,120,10),3.25);
assert.equal(alignBeat(0,0,[],[],120,120,10),null);

assert.deepEqual(routedGains(0,['left','right','thru'],[false,false,false],[false,false,false]),[1,0,1]);
assert.deepEqual(routedGains(0,['left','right','thru'],[false,false,false],[false,false,true]),[0,0,1]);
assert.deepEqual(routedGains(0,['left'],[true],[true]),[0]);
assert.deepEqual(beatGrid(120,.25,2),[.25,.75,1.25,1.75]);
assert.deepEqual(beatGrid(0,0,10),[]);
assert.deepEqual(waveformWindow(99,100),{start:92,length:8,end:100});
assert.deepEqual(waveformWindow(0,2),{start:0,length:2,end:2});
assert.equal(clipCue(10,10),null);assert.equal(clipCue(0,10),0);

assert.equal(mixMarkers([{source:0,start:0},{source:1,start:4}],120,8,'bars').length,4);
assert.equal(mixMarkers([{source:0,start:0},{source:1,start:4}],120,8,'sections')[1].time,4);
assert.deepEqual(mixMarkers([],120,0,'bars'),[]);
for(const name of ['kick','snare','hat','clap','riser','impact','downlift','beep']){const s=samplerSignal(name,8000);assert.ok(s.some(x=>Math.abs(x)>.01));assert.ok(s.every(x=>Number.isFinite(x)&&Math.abs(x)<=1));assert.equal(s[0],0);assert.ok(Math.abs(s.at(-1))<1e-8);}
assert.notDeepEqual(roomImpulse(8000,0),roomImpulse(8000,1));assert.throws(()=>samplerSignal('invalid'));
