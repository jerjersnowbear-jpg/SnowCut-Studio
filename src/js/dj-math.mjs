export function crossfade(x){x=Math.max(0,Math.min(1,Number(x)||0));return [Math.cos(x*Math.PI/2),Math.sin(x*Math.PI/2)];}
export function syncRate(masterBpm,slaveBpm,masterRate=1){const n=Number(masterBpm)*Number(masterRate)/Number(slaveBpm);return Number.isFinite(n)&&n>=0.5&&n<=2?n:null;}
export function loopEnd(start,bpm,beats,duration){if(![start,bpm,beats,duration].every(Number.isFinite)||start<0||bpm<=0||beats<=0||duration<=start)return null;const end=start+60*beats/bpm;return end<=duration?end:null;}
export function nearestBeat(t,beats){if(!Number.isFinite(t)||!Array.isArray(beats)||!beats.length)return t;return beats.reduce((best,b)=>Number.isFinite(b)&&Math.abs(b-t)<Math.abs(best-t)?b:best,Number.isFinite(beats[0])?beats[0]:t);}
