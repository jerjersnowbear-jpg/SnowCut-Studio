import assert from 'node:assert/strict';
import {stemGains,stemPosition,StemMixer} from '../src/js/dj-stems.mjs';
const state=[{volume:1},{volume:.6,muted:true},{volume:1.25},{volume:1}];
assert.deepEqual(stemGains(state),[1,0,1.25,1]);state[2].solo=true;assert.deepEqual(stemGains(state),[0,0,1.25,0]);assert.equal(stemPosition(10,4),3.999);assert.equal(stemPosition(NaN,4),null);
class FakeAudio extends EventTarget{constructor(){super();this.duration=12;this.currentTime=0;this.playbackRate=1;this.paused=true;this.readyState=4;}load(){}pause(){this.paused=true;}play(){this.paused=false;return Promise.resolve();}removeAttribute(){}}
const node=()=>({gain:{value:1,cancelScheduledValues(){},setTargetAtTime(v){this.value=v;}},connect(x){return x;},disconnect(){}});
const clock=new FakeAudio(),originalGain=node();const ctx={currentTime:0,createGain:node,createMediaElementSource:node};
const mixer=new StemMixer({ctx,clock,originalGain,destination:node(),mediaUrl:x=>x,report:()=>{},createAudio:()=>new FakeAudio()});
assert.equal(await mixer.load(['v','d','b','o']),true);assert.equal(originalGain.gain.value,0);
mixer.preset('no-bass');assert.deepEqual(mixer.exportSettings().gains,[1,1,0,1]);
mixer.preset('vocals');assert.deepEqual(mixer.exportSettings().gains,[1,0,0,0]);
clock.paused=false;clock.currentTime=4;clock.playbackRate=1.2;mixer.sync(true);assert.ok(mixer.channels.every(c=>!c.audio.paused&&c.audio.currentTime===4&&c.audio.playbackRate===1.2));
clock.paused=true;mixer.sync();assert.ok(mixer.channels.every(c=>c.audio.paused));mixer.dispose();assert.equal(originalGain.gain.value,1);assert.equal(mixer.channels.length,0);
console.log('Stem gain, transport, and cleanup tests passed.');
