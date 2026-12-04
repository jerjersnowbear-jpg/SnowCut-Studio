'use strict';
function keyEstimate(samples,sr=11025){
 const n=4096,chrom=new Float64Array(12),re=new Float64Array(n),im=new Float64Array(n),win=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(n-1)));let frames=0;
 for(let start=0;start+n<=samples.length;start+=n*2){
  let energy=0;for(let i=0;i<n;i++){const v=samples[start+i]||0;energy+=v*v;re[i]=v*win[i];im[i]=0;}if(energy/n<1e-7)continue;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){const v=re[i];re[i]=re[j];re[j]=v;}}
  for(let len=2;len<=n;len*=2){const a=-2*Math.PI/len;for(let i=0;i<n;i+=len)for(let j=0;j<len/2;j++){const c=Math.cos(a*j),s=Math.sin(a*j),k=i+j,l=k+len/2,r=re[l]*c-im[l]*s,q=re[l]*s+im[l]*c;re[l]=re[k]-r;im[l]=im[k]-q;re[k]+=r;im[k]+=q;}}
  const mag=Float64Array.from(re,(r,i)=>Math.hypot(r,im[i]));let total=0;const local=new Float64Array(12);
  for(let k=Math.ceil(65*n/sr);k<Math.min(n/2-1,Math.floor(2000*n/sr));k++){const m=mag[k];if(m<=mag[k-1]||m<mag[k+1])continue;const den=mag[k-1]-2*m+mag[k+1],delta=den?Math.max(-.5,Math.min(.5,.5*(mag[k-1]-mag[k+1])/den)):0;const midi=69+12*Math.log2((k+delta)*sr/n/440),pc=((Math.round(midi)%12)+12)%12,weight=Math.sqrt(m);local[pc]+=weight;total+=weight;}
  if(total>0){for(let p=0;p<12;p++)chrom[p]+=local[p]/total;frames++;}
 }
 if(!frames)return {key:null,root:null,mode:null,confidence:0};
 const profiles={major:[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],minor:[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]};
 const names=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'],scores=[],mean=chrom.reduce((a,b)=>a+b,0)/12,norm=Math.sqrt(chrom.reduce((a,b)=>a+(b-mean)**2,0));if(norm<1e-8)return {key:null,root:null,mode:null,confidence:0};
 for(const [mode,p] of Object.entries(profiles)){const avg=p.reduce((a,b)=>a+b,0)/12,pn=Math.sqrt(p.reduce((a,b)=>a+(b-avg)**2,0));for(let root=0;root<12;root++){let sum=0;for(let i=0;i<12;i++)sum+=(chrom[(i+root)%12]-mean)*(p[i]-avg);scores.push({key:names[root]+' '+mode,root,mode,score:sum/(norm*pn)});}}
 scores.sort((a,b)=>b.score-a.score);const best=scores[0];return {...best,confidence:Math.max(0,Math.min(1,(best.score-scores[1].score)*4))};
}
function pitchMatch(a,b){if(!a||!b||!Number.isInteger(a.root)||!Number.isInteger(b.root)||a.mode!==b.mode)return null;return ((a.root-b.root+18)%12)-6;}
function makeArrangement(style,bpm,tracks,bars=8){
 if(!Number.isFinite(bpm)||bpm<40||bpm>240||!Array.isArray(tracks)||tracks.length!==2)throw Error('Choose two tracks and a BPM between 40 and 240.');
 if(!Number.isInteger(bars)||bars<2||bars>64)throw Error('Choose 2–64 bars per source.');
 const beat=60/bpm,bar=beat*4;
 const sources=tracks.map(t=>{const tempo=bpm/t.bpm;if(!Number.isFinite(tempo)||tempo<.5||tempo>2||!Number.isFinite(t.duration)||!Number.isFinite(t.cue)||t.cue<0||t.cue>=t.duration)throw Error('Check source BPM, cue and duration.');return {...t,tempo,available:(t.duration-t.cue)/tempo};});
 const maxBars=Math.floor(Math.min(...sources.map(t=>t.available))/bar);if(maxBars<2)throw Error('Choose cues with at least two bars remaining on both tracks.');
 const n=Math.min(bars,maxBars,Math.floor(150/bar))*bar,short=Math.max(bar,Math.floor(n/bar/2)*bar);
 const row=(source,start,duration,offset=0,gain=.75,fadeIn=.02,fadeOut=.02)=>({source,start,duration,offset:sources[source].cue+offset*sources[source].tempo,tempo:sources[source].tempo,pitch:0,gain,fadeIn,fadeOut});
 switch(style){
 case 'blend':return [row(0,0,n,0,.65),row(1,0,n,0,.65)];
 case 'crossfade':{const fade=Math.min(bar,n/2);return [row(0,0,n,0,.9,.02,fade),row(1,n-fade,n,0,.9,fade,.02)];}
 case 'drop':return [row(0,0,n,0,.9),row(1,n,n,0,.9)];
 case 'alternating':return [row(0,0,short,0,.9),row(1,short,short,0,.9),row(0,short*2,short,short,.9),row(1,short*3,short,short,.9)];
 case 'bed':return [row(0,0,n,0,.55),row(1,bar,n-bar,0,.85,beat,.02)];
 default:throw Error('Unknown arrangement style.');
 }
}
function renderArgs(files,rows,format,out){
 if(!Array.isArray(files)||files.length<2||files.length>8||!Array.isArray(rows)||rows.length<1||rows.length>64||!['wav','flac'].includes(format))throw Error('Invalid mix configuration.');
 const num=(v,min,max,name)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw Error('Invalid '+name);return v;};
 const fmt=n=>Number(n.toFixed(6)).toString(),filters=[],args=['-hide_banner','-loglevel','error','-nostdin','-y'];for(const f of files)args.push('-protocol_whitelist','file,pipe','-i',f);
 const refs=files.map((_,i)=>rows.map((r,j)=>r.source===i?j:null).filter(j=>j!==null));
 refs.forEach((list,i)=>{if(list.length>1)filters.push('['+i+':a:0]asplit='+list.length+list.map(j=>'[s'+j+']').join(''));});
 let end=0;
 rows.forEach((r,j)=>{
 const source=num(r.source,0,files.length-1,'source');if(!Number.isInteger(source))throw Error('Invalid source.');
 const start=num(r.start,0,300,'start'),duration=num(r.duration,.1,300,'duration'),offset=num(r.offset,0,86400,'cue'),tempo=num(r.tempo,.5,2,'tempo'),pitch=num(r.pitch,-12,12,'pitch'),gain=num(r.gain,0,2,'gain'),fi=num(r.fadeIn,0,duration/2,'fade in'),fo=num(r.fadeOut,0,duration/2,'fade out');end=Math.max(end,start+duration);if(end>300)throw Error('Mix exceeds five minutes.');
 const p=2**(pitch/12),chain=['atrim=start='+fmt(offset)+':duration='+fmt(duration*tempo),'asetpts=PTS-STARTPTS','aresample=48000','aformat=sample_fmts=fltp:channel_layouts=stereo'];
 if(pitch!==0)chain.push('asetrate='+fmt(48000*p),'aresample=48000');
 let t=tempo/p;while(t>2){chain.push('atempo=2');t/=2;}while(t<.5){chain.push('atempo=0.5');t*=2;}chain.push('atempo='+fmt(t),'apad','atrim=duration='+fmt(duration),'volume='+fmt(gain));
 if(fi>0)chain.push('afade=t=in:st=0:d='+fmt(fi)+':curve=qsin');if(fo>0)chain.push('afade=t=out:st='+fmt(duration-fo)+':d='+fmt(fo)+':curve=qsin');
 const pan=num(r.pan??0,-1,1,'pan');if(pan!==0)chain.push('pan=stereo|c0='+fmt(pan>0?1-pan:1)+'*c0|c1='+fmt(pan<0?1+pan:1)+'*c1');
 chain.push('adelay='+Math.round(start*1000)+':all=1');
 filters.push((refs[source].length>1?'[s'+j+']':'['+source+':a:0]')+chain.join(',')+'[r'+j+']');
 });
 filters.push(rows.map((_,i)=>'[r'+i+']').join('')+'amix=inputs='+rows.length+':duration=longest:normalize=0,alimiter=limit=0.89:level=false:latency=true,atrim=duration='+fmt(end)+'[mix]');
 return [...args,'-filter_complex',filters.join(';'),'-map','[mix]','-vn','-ar','48000','-ac','2',...outputCodec(format),out];
}
function masterTarget(target){if(![-11,-14,-16,-23].includes(target))throw Error('Choose a supported loudness target.');return 'loudnorm=I='+target+':TP=-1.5:LRA=7';}
function measureArgs(file,target){return ['-hide_banner','-nostdin','-protocol_whitelist','file,pipe','-i',file,'-vn','-af',masterTarget(target)+':print_format=json','-f','null','-'];}
function parseLoudness(stderr){const matches=String(stderr).match(/\{\s*"input_i"\s*:[\s\S]*?\}/g);if(!matches?.length)throw Error('Could not measure audio loudness.');const m=JSON.parse(matches.at(-1)),keys=['input_i','input_lra','input_tp','input_thresh','target_offset'],ranges=[[-99,0],[0,99],[-99,99],[-99,0],[-99,99]],values={};for(let i=0;i<keys.length;i++){const k=keys[i],v=Number(m[k]);if(m[k]===null||m[k]===''||!Number.isFinite(v)||v<ranges[i][0]||v>ranges[i][1])throw Error('Mix is silent or unsuitable for loudness normalization.');values[k]=v;}return values;}
function outputCodec(format){if(format==='wav')return ['-c:a','pcm_s24le'];if(format==='flac')return ['-c:a','flac','-sample_fmt','s32','-bits_per_raw_sample','24'];throw Error('Unsupported audio format.');}
function masterArgs(file,out,format,target,measured){const prefix=masterTarget(target),m=parseLoudness(JSON.stringify(measured));return ['-hide_banner','-loglevel','error','-nostdin','-y','-protocol_whitelist','file,pipe','-i',file,'-vn','-af',prefix+':linear=true:measured_I='+m.input_i+':measured_LRA='+m.input_lra+':measured_TP='+m.input_tp+':measured_thresh='+m.input_thresh+':offset='+m.target_offset,'-ar','48000','-ac','2',...outputCodec(format),out];}
function energyProfile(samples,sr=8000){
 if(!samples||!Number.isFinite(sr)||sr<1000||sr>48000)return {duration:0,points:[],drops:[],sections:[]};
 const frame=Math.floor(sr*.5),alpha=1-Math.exp(-2*Math.PI*160/sr),points=[];let low=0;
 for(let start=0;start<samples.length;start+=frame){const n=Math.min(frame,samples.length-start);let sum=0,bass=0;for(let i=0;i<n;i++){const v=Number(samples[start+i])||0;low+=alpha*(v-low);sum+=v*v;bass+=low*low;}points.push({time:start/sr,rms:Math.sqrt(sum/n),bass:Math.sqrt(bass/n)});}
 const duration=samples.length/sr;if(!points.length)return {duration,points:[],drops:[],sections:[]};
 const scale=Math.max(1e-6,...points.map(p=>p.rms)),bscale=Math.max(1e-6,...points.map(p=>p.bass));
 for(const p of points){p.energy=p.rms/scale;p.low=p.bass/bscale;delete p.rms;delete p.bass;}
 const avg=(a,b,key)=>{const from=Math.max(0,a),to=Math.min(points.length,b);let v=0;for(let i=from;i<to;i++)v+=points[i][key];return to>from?v/(to-from):0;};
 const candidates=[];if(scale>1e-5){for(let i=4;i+4<=points.length;i++){const before=avg(i-4,i,'energy'),after=avg(i,i+4,'energy'),lo=avg(i,i+4,'low')-avg(i-4,i,'low'),score=.55*(after-before)+.45*lo;if(after>.25&&score>.19)candidates.push({time:points[i].time,score});}}
 candidates.sort((a,b)=>b.score-a.score);const drops=[];for(const c of candidates){if(drops.every(d=>Math.abs(d.time-c.time)>=4))drops.push(c);if(drops.length>=8)break;}
 const sections=[];for(let i=0;i<points.length;i+=16){const value=avg(i,i+16,'energy'),bass=avg(i,i+16,'low');sections.push({start:points[i].time,end:Math.min(duration,points[i].time+8),energy:value,bass,label:scale<=1e-5?'quiet':value>=.65?'high energy':value>=.30?'medium energy':'low energy'});}
 return {duration,points:points.map(p=>({time:p.time,energy:Number(p.energy.toFixed(3)),low:Number(p.low.toFixed(3))})),drops:drops.sort((a,b)=>a.time-b.time),sections};
}
function recommendCues(profile,bpm,anchor,needed=8){
 if(!profile||!Array.isArray(profile.sections)||!Number.isFinite(profile.duration)||!Number.isFinite(bpm)||bpm<20||bpm>300||!Number.isFinite(anchor)||anchor<0||!Number.isFinite(needed)||needed<=0)return [];
 const beat=60/bpm, snap=t=>Math.max(0,anchor+Math.round((t-anchor)/beat)*beat),end=profile.duration-needed;
 if(end<0)return [];
 const options=[{time:Math.max(0,anchor),label:'First beat',score:.1},...((profile.drops||[]).map(d=>({time:d.time,label:'Energy rise / possible drop',score:.9+d.score}))),...profile.sections.filter(s=>s.label!=='quiet').map(s=>({time:s.start,label:s.label+' section',score:.2+s.energy*.6+s.bass*.2}))];
 const picks=[];for(const c of options.sort((a,b)=>b.score-a.score)){const time=snap(c.time);if(time>end||time<0||picks.some(p=>Math.abs(p.time-time)<beat*4))continue;picks.push({time:Number(time.toFixed(3)),label:c.label,score:Number(c.score.toFixed(3))});if(picks.length===6)break;}return picks;
}
function stemRenderArgs(files,gains,out){if(!Array.isArray(files)||files.length!==4||!Array.isArray(gains)||gains.length!==4||gains.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0||x>1.5)||!gains.some(x=>x>0))throw Error('Choose at least one audible stem and valid volume levels.');const args=['-hide_banner','-loglevel','error','-nostdin','-y'];for(const file of files)args.push('-protocol_whitelist','file,pipe','-i',file);const graph=gains.map((g,i)=>'['+i+':a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume='+Number(g.toFixed(4))+'[s'+i+']').join(';')+';[s0][s1][s2][s3]amix=inputs=4:duration=longest:normalize=0,alimiter=limit=0.95:level=false:latency=true[m]';return [...args,'-filter_complex',graph,'-map','[m]','-vn','-ar','48000','-ac','2','-c:a','pcm_s24le',out];}
function stemPlan(mode,bpm,seconds,songs){
 if(!Number.isFinite(bpm)||bpm<40||bpm>240||!Number.isFinite(seconds)||seconds<2||seconds>300||!Array.isArray(songs)||songs.length<1||songs.length>2)throw Error('Choose valid target BPM and length (2–300 seconds).');
 const src=songs.map(s=>{const tempo=bpm/s.bpm;if(!Number.isFinite(s.duration)||!Number.isFinite(s.cue)||s.cue<0||s.cue>=s.duration||!Number.isFinite(tempo)||tempo<.5||tempo>2)throw Error('Check source BPM and cue.');return {...s,tempo,available:(s.duration-s.cue)/tempo};});
 const total=Math.min(seconds,...src.map(s=>s.available));if(total<2)throw Error('Not enough source audio after cue.');
 const step=Math.min(480/bpm,total/4);
 const row=(song,stem,start=0,end=total,gain=.8)=>{const s=src[song],duration=end-start;return {source:song*4+stem,start,duration,offset:s.cue+start*s.tempo,tempo:s.tempo,pitch:0,gain,fadeIn:Math.min(.035,duration/2),fadeOut:Math.min(.035,duration/2),pan:0};};
 const all=(s=0)=>[0,1,2,3].map(i=>row(s,i));const need=()=>{if(src.length!==2)throw Error('Prepare two songs for this preset.');};
 switch(mode){
 case 'original':return all();
 case 'instrumental':return [1,2,3].map(i=>row(0,i));
 case 'vocals':return [row(0,0,0,total,1)];
 case 'no-bass':return [0,1,3].map(i=>row(0,i));
 case 'cinematic':return [row(0,0),row(0,3,step),row(0,1,step*2),row(0,2,step*3)];
 case 'vocal-swap':need();return [row(1,0,0,total,1),...[1,2,3].map(i=>row(0,i))];
 case 'bass-swap':need();return [row(1,2),...[0,1,3].map(i=>row(0,i))];
 case 'drum-swap':need();return [row(1,1),...[0,2,3].map(i=>row(0,i))];
 case 'hype':need();return [row(0,0,0,total/2),row(0,1,0,total/2),row(0,3,0,total/2),row(0,2,step,total/2),...[0,1,2,3].map(i=>row(1,i,total/2,total))];
 case 'blend':need();return [...all(0),...all(1)].map(r=>({...r,gain:.45}));
 default:throw Error('Unknown stem preset.');
 }
}
function splitStemRow(row,at){if(!row||!Number.isFinite(at)||at-row.start<.1||row.start+row.duration-at<.1)throw Error('Split must be at least 0.1 seconds from both ends.');const a=at-row.start,b=row.duration-a;return [{...row,duration:a,fadeIn:Math.min(row.fadeIn,a/2),fadeOut:Math.min(.015,a/2)},{...row,start:at,duration:b,offset:row.offset+a*row.tempo,fadeIn:Math.min(.015,b/2),fadeOut:Math.min(row.fadeOut,b/2)}];}
module.exports={stemPlan,splitStemRow,stemRenderArgs,energyProfile,recommendCues,keyEstimate,pitchMatch,makeArrangement,renderArgs,measureArgs,parseLoudness,masterArgs,outputCodec};
