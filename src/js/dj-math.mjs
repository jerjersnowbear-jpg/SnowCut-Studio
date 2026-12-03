export function crossfade(x){x=Math.max(0,Math.min(1,Number(x)||0));return [Math.cos(x*Math.PI/2),Math.sin(x*Math.PI/2)];}
export function syncRate(masterBpm,slaveBpm,masterRate=1){const n=Number(masterBpm)*Number(masterRate)/Number(slaveBpm);return Number.isFinite(n)&&n>=0.5&&n<=2?n:null;}
export function loopEnd(start,bpm,beats,duration){if(![start,bpm,beats,duration].every(Number.isFinite)||start<0||bpm<=0||beats<=0||duration<=start)return null;const end=start+60*beats/bpm;return end<=duration?end:null;}
export function nearestBeat(t,beats){if(!Number.isFinite(t)||!Array.isArray(beats)||!beats.length)return t;return beats.reduce((best,b)=>Number.isFinite(b)&&Math.abs(b-t)<Math.abs(best-t)?b:best,Number.isFinite(beats[0])?beats[0]:t);}

export function alignBeat(a,b,gridA,gridB,bpmA,bpmB,duration){if(![a,b,bpmA,bpmB,duration].every(Number.isFinite)||bpmA<=0||bpmB<=0||!Array.isArray(gridA)||!Array.isArray(gridB)||!gridA.length||!gridB.length||!Number.isFinite(gridA[0])||!Number.isFinite(gridB[0]))return null;const pa=60/bpmA,pb=60/bpmB,phase=((a-gridA[0])%pa+pa)%pa/pa;const ideal=gridB[0]+phase*pb,t=ideal+Math.round((b-ideal)/pb)*pb;return t>=0&&t<duration?t:null;}

export function routedGains(x,routes,mutes,solos){const [l,r]=crossfade(x),any=solos.some(Boolean);return routes.map((route,i)=>mutes[i]||(any&&!solos[i])?0:route==='left'?l:route==='right'?r:1);}
export function beatGrid(bpm,anchor,duration){if(![bpm,anchor,duration].every(Number.isFinite)||bpm<20||bpm>300||duration<=0||duration>3600||anchor<0||anchor>=duration)return [];const p=60/bpm,start=((anchor%p)+p)%p;return Array.from({length:Math.min(18000,Math.max(0,Math.ceil((duration-start)/p)))},(_,i)=>start+i*p);}
export function waveformWindow(time,duration,span=8){if(![time,duration,span].every(Number.isFinite)||duration<=0||span<=0)return null;const length=Math.min(duration,span),start=Math.max(0,Math.min(duration-length,time-length/2));return {start,length,end:start+length};}
export function clipCue(value,duration){return Number.isFinite(value)&&value>=0&&value<duration?value:null;}
