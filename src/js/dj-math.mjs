export function crossfade(x){x=Math.max(0,Math.min(1,Number(x)||0));return [Math.cos(x*Math.PI/2),Math.sin(x*Math.PI/2)];}
export function syncRate(masterBpm,slaveBpm,masterRate=1){const n=Number(masterBpm)*Number(masterRate)/Number(slaveBpm);return Number.isFinite(n)&&n>=0.5&&n<=2?n:null;}
export function loopEnd(start,bpm,beats,duration){if(![start,bpm,beats,duration].every(Number.isFinite)||start<0||bpm<=0||beats<=0||duration<=start)return null;const end=start+60*beats/bpm;return end<=duration?end:null;}
export function nearestBeat(t,beats){if(!Number.isFinite(t)||!Array.isArray(beats)||!beats.length)return t;return beats.reduce((best,b)=>Number.isFinite(b)&&Math.abs(b-t)<Math.abs(best-t)?b:best,Number.isFinite(beats[0])?beats[0]:t);}

export function alignBeat(a,b,gridA,gridB,bpmA,bpmB,duration){if(![a,b,bpmA,bpmB,duration].every(Number.isFinite)||bpmA<=0||bpmB<=0||!Array.isArray(gridA)||!Array.isArray(gridB)||!gridA.length||!gridB.length||!Number.isFinite(gridA[0])||!Number.isFinite(gridB[0]))return null;const pa=60/bpmA,pb=60/bpmB,phase=((a-gridA[0])%pa+pa)%pa/pa;const ideal=gridB[0]+phase*pb,t=ideal+Math.round((b-ideal)/pb)*pb;return t>=0&&t<duration?t:null;}

export function routedGains(x,routes,mutes,solos){const [l,r]=crossfade(x),any=solos.some(Boolean);return routes.map((route,i)=>mutes[i]||(any&&!solos[i])?0:route==='left'?l:route==='right'?r:1);}
export function beatGrid(bpm,anchor,duration){if(![bpm,anchor,duration].every(Number.isFinite)||bpm<20||bpm>300||duration<=0||duration>3600||anchor<0||anchor>=duration)return [];const p=60/bpm,start=((anchor%p)+p)%p;return Array.from({length:Math.min(18000,Math.max(0,Math.ceil((duration-start)/p)))},(_,i)=>start+i*p);}
export function waveformWindow(time,duration,span=8){if(![time,duration,span].every(Number.isFinite)||duration<=0||span<=0)return null;const length=Math.min(duration,span),start=Math.max(0,Math.min(duration-length,time-length/2));return {start,length,end:start+length};}
export function clipCue(value,duration){return Number.isFinite(value)&&value>=0&&value<duration?value:null;}

export function mixMarkers(rows,bpm,duration,mode='sections'){
 if(!Array.isArray(rows)||!Number.isFinite(duration)||duration<=0||!['sections','bars'].includes(mode))return [];
 const out=[];const add=(time,label)=>{if(!Number.isFinite(time)||time<0||time>=duration-.01||out.length>=160)return;const existing=out.find(x=>Math.abs(x.time-time)<.025);if(!existing)out.push({time,label});};
 rows.forEach(r=>add(r.start,'Mashup source '+(r.source+1)+' enters'));
 if(mode==='bars'&&Number.isFinite(bpm)&&bpm>=40&&bpm<=240){const bar=240/bpm;for(let i=0;i*bar<duration-.01&&out.length<160;i++)add(i*bar,'Estimated bar '+(i+1));}
 return out.sort((a,b)=>a.time-b.time);
}
export function samplerSignal(name,sr=48000){
 if(!Number.isFinite(sr)||sr<8000||sr>96000)throw Error('Invalid sample rate.');
 const lengths={kick:.4,snare:.28,hat:.16,clap:.32,riser:1.2,impact:1,downlift:.8,beep:.25};
 if(!Object.hasOwn(lengths,name))throw Error('Unknown sample.');
 const len=Math.floor(lengths[name]*sr),data=new Float32Array(len);let seed=37,phase=0;
 for(let i=0;i<len;i++){const t=i/sr,p=i/len;seed=(Math.imul(seed,1664525)+1013904223)>>>0;const noise=seed/2147483648-1;let v=0;
 switch(name){
 case 'kick':phase+=2*Math.PI*(45+110*Math.exp(-t*30))/sr;v=Math.sin(phase)*Math.exp(-t*13);break;
 case 'snare':v=(noise*.7+.3*Math.sin(2*Math.PI*180*t))*Math.exp(-t*19);break;
 case 'hat':v=noise*Math.exp(-t*38)*(.6+.4*Math.sin(2*Math.PI*3400*t));break;
 case 'clap':v=noise*(Math.exp(-t*44)+.6*Math.exp(-Math.abs(t-.024)*90)+.5*Math.exp(-Math.abs(t-.049)*80));break;
 case 'riser':phase+=2*Math.PI*(150+1300*p*p)/sr;v=(.6*noise+.4*Math.sin(phase))*p*p;break;
 case 'impact':phase+=2*Math.PI*(42+50*Math.exp(-t*10))/sr;v=(.65*Math.sin(phase)+.35*noise)*Math.exp(-t*5);break;
 case 'downlift':phase+=2*Math.PI*(90+900*(1-p)**2)/sr;v=(.7*Math.sin(phase)+.3*noise)*Math.exp(-t*4);break;
 case 'beep':v=Math.sin(2*Math.PI*880*t)*Math.exp(-t*5);break;}
 const edge=Math.min(1,i/Math.max(1,sr*.003),(len-1-i)/Math.max(1,sr*.012));data[i]=edge===0?0:Math.max(-1,Math.min(1,v*.65*edge));}
 return data;
}
export function roomImpulse(sr=48000,channel=0){if(!Number.isFinite(sr)||sr<8000||sr>96000)throw Error('Invalid sample rate.');const n=Math.floor(sr*1.3),data=new Float32Array(n);let seed=channel===0?101:711;for(let i=0;i<n;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data[i]=(seed/2147483648-1)*(1-i/n)**3*.6;}return data;}
