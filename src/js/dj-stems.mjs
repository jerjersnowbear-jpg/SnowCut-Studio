export const STEM_NAMES=['Vocals','Drums','Bass','Other'];
export function stemGains(channels){const solo=channels.some(c=>c.solo);return channels.map(c=>c.muted||(solo&&!c.solo)?0:Math.max(0,Math.min(1.5,Number.isFinite(c.volume)?c.volume:0)));}
export function stemPosition(clock,duration){return Number.isFinite(clock)&&Number.isFinite(duration)&&duration>0?Math.max(0,Math.min(duration-.001,clock)):null;}

export class StemMixer{
 constructor({ctx,clock,originalGain,destination,mediaUrl,report,createAudio=()=>new Audio()}){
  Object.assign(this,{ctx,clock,originalGain,destination,mediaUrl,report,createAudio});this.channels=[];this.active=false;this.serial=0;this.lastSync=0;this.waiting=false;this.failed=false;
  this.listeners={playing:()=>{this.waiting=false;this.sync(true);},pause:()=>this.pause(),ended:()=>this.pause(),seeking:()=>{this.pause();},seeked:()=>this.sync(true),ratechange:()=>this.sync(true),waiting:()=>{this.waiting=true;this.pause();}};
  for(const [name,fn] of Object.entries(this.listeners))clock.addEventListener(name,fn);
 }
 set(param,v){param.cancelScheduledValues(this.ctx.currentTime);param.setTargetAtTime(v,this.ctx.currentTime,.008);}
 apply(){const gains=stemGains(this.channels);this.channels.forEach((c,i)=>this.set(c.gain.gain,this.active&&!this.failed?gains[i]:0));}
 pause(){for(const c of this.channels)c.audio.pause();}
 disposeChannel(c){c.audio.pause();c.audio.removeAttribute('src');c.audio.load();c.node.disconnect();c.gain.disconnect();}
 reset(){this.serial++;this.active=false;this.waiting=false;this.failed=false;this.pause();for(const c of this.channels)this.disposeChannel(c);this.channels=[];this.set(this.originalGain.gain,1);}
 dispose(){this.reset();for(const [name,fn] of Object.entries(this.listeners))this.clock.removeEventListener(name,fn);}
 fail(message){if(!this.active||this.failed)return;this.failed=true;this.clock.pause();this.pause();this.apply();this.report('Stem playback stopped: '+message+'. Select Original song to restore playback.');}
 async load(files){
  if(!Array.isArray(files)||files.length!==4)throw Error('Four aligned stem files are required.');
  this.clock.pause();this.reset();const token=this.serial;const created=[];
  try{
   for(let i=0;i<4;i++){const audio=this.createAudio();audio.preload='auto';audio.preservesPitch=true;const node=this.ctx.createMediaElementSource(audio),gain=this.ctx.createGain();gain.gain.value=0;node.connect(gain).connect(this.destination);created.push({name:STEM_NAMES[i],file:files[i],audio,node,gain,volume:1,muted:false,solo:false});}
   this.channels=created;
   await Promise.all(created.map(c=>new Promise((resolve,reject)=>{
    let timer;const clean=()=>{clearTimeout(timer);c.audio.removeEventListener('canplay',ok);c.audio.removeEventListener('error',bad);};
    const ok=()=>{clean();resolve();};const bad=()=>{clean();reject(Error('Could not decode '+c.name+' stem.'));};
    timer=setTimeout(()=>{clean();reject(Error('Timed out loading '+c.name+' stem.'));},20000);
    c.audio.addEventListener('canplay',ok,{once:true});c.audio.addEventListener('error',bad,{once:true});c.audio.src=this.mediaUrl(c.file);c.audio.load();if(c.audio.readyState>=3)ok();
   })));
   if(token!==this.serial)return false;
   const lengths=created.map(c=>c.audio.duration);if(lengths.some(x=>!Number.isFinite(x)||x<=0)||Math.max(...lengths)-Math.min(...lengths)>.1||!Number.isFinite(this.clock.duration)||Math.abs(lengths[0]-this.clock.duration)>.25)throw Error('Stem durations are not aligned with the source song.');
   this.active=true;this.set(this.originalGain.gain,0);this.apply();
   for(const c of created){c.audio.addEventListener('error',()=>{if(token===this.serial)this.fail(c.name+' could not decode');});}
   this.sync(true);return true;
  }catch(e){if(token===this.serial)this.reset();throw e;}
 }
 sync(force=false){
  if(!this.active||this.failed)return;
  const t=this.clock.currentTime,rate=this.clock.playbackRate;
  for(const c of this.channels){const a=c.audio,p=stemPosition(t,a.duration);if(p===null)continue;
   if(a.playbackRate!==rate)a.playbackRate=rate;
   if(force||Math.abs(a.currentTime-p)>.08)a.currentTime=p;
   if(this.clock.paused||this.clock.ended||this.clock.seeking||this.waiting||t>=a.duration){a.pause();}
   else if(a.paused){const serial=this.serial;Promise.resolve(a.play()).catch(e=>{if(serial===this.serial&&!this.clock.paused&&!this.clock.seeking&&!this.waiting)this.fail(e?.message||'Could not play stem');});}
  }
 }
 tick(now){if(this.active&&now-this.lastSync>=250){this.lastSync=now;this.sync();}}
 preset(name){for(const c of this.channels){c.muted=name==='instrumental'?c.name==='Vocals':name==='vocals'?c.name!=='Vocals':name==='no-bass'?c.name==='Bass':false;c.solo=false;c.volume=1;}this.apply();}
 exportSettings(){return {files:this.channels.map(c=>c.file),gains:stemGains(this.channels)};}
}
