'use strict';
const SFX=['Impact','Whoosh','Riser','Pulse','Glitch','Click','Chime','Rumble','Drop','Sweep','Pop','Shutter','Beep','Thump','Spark','Transition','Tension','Tick','Swell','Laser'];
const MUSIC=['Cinematic','Ambient','Electronic','Percussion','Motivational','Lo-fi','Suspense','Adventure','Corporate','Minimal'];
function catalog(){return [...SFX.flatMap((name,k)=>Array.from({length:10},(_,j)=>({id:'sfx-'+k+'-'+j,name:name+' '+(j+1),kind:'sfx',family:k,variant:j,duration:.35+j*.13+k%3*.2}))),...MUSIC.flatMap((name,k)=>Array.from({length:10},(_,j)=>({id:'music-'+k+'-'+j,name:name+' '+(j+1),kind:'music',family:k,variant:j,duration:16+4*(j%3)})))];}
function wav(item){
 const sr=24000,count=Math.round(sr*item.duration),b=Buffer.alloc(44+count*2);
 b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(count*2,40);
 let seed=(item.family+1)*73939133+(item.variant+1)*937;let phase=0;const f0=55*Math.pow(2,(item.family%12+item.variant)/12),tau=2*Math.PI;
 for(let j=0;j<count;j++){
  const t=j/sr,u=t/item.duration;seed=(Math.imul(seed,1664525)+1013904223)>>>0;const noise=seed/2147483648-1;let x;
  if(item.kind==='sfx'){
   const f=f0*(1+(item.family%5+1)*(item.family%2?u:1-u));phase+=tau*f/sr;
   const env=Math.min(1,t/.02)*Math.pow(Math.max(0,1-u),item.family%4+.5);
   x=(Math.sin(phase)*.55+Math.sin(phase*(1.5+item.variant*.07))*.19+noise*(item.family%5)*.09)*env;
  }else{
   const bpm=70+item.family*7+item.variant*3,beat=t*bpm/60,step=Math.floor(beat*2),q=beat%1;
   const chords=[[0,3,7,10],[0,4,7,11],[5,8,12,15],[7,10,14,17]],ch=chords[Math.floor(beat/4)%4];
   const note=ch[(step+item.variant)%4],f=f0*2*Math.pow(2,note/12);
   const arp=Math.sin(tau*f*t)*Math.exp(-5*(beat*2%1))*.19;
   const bass=Math.sin(tau*f0*Math.pow(2,ch[0]/12)*t)*Math.exp(-2*q)*.22;
   const kick=Math.sin(tau*(47*t+4*Math.exp(-q*15)))*Math.exp(-12*q)*.2;
   const hat=noise*Math.exp(-20*(beat*2%1))*.08;
   const pad=ch.reduce((sum,n)=>sum+Math.sin(tau*f0*2*Math.pow(2,n/12)*t),0)*.035;
   x=(arp+bass+kick+hat+pad)*Math.min(1,t/.12,(item.duration-t)/.45);
  }
  b.writeInt16LE(Math.round(Math.max(-1,Math.min(1,x))*28000),44+j*2);
 }return b;
}
module.exports={catalog,wav};
