import assert from 'node:assert/strict';
import {crossfade,syncRate,loopEnd,nearestBeat,alignBeat} from '../src/js/dj-math.mjs';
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
