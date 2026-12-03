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
function makeArrangement(style,bpm,tracks){
 if(!Number.isFinite(bpm)||bpm<40||bpm>240||!Array.isArray(tracks)||tracks.length!==2)throw Error('Choose two tracks and a BPM between 40 and 240.');
 const beat=60/bpm,bar=beat*4;
 const sources=tracks.map(t=>{const tempo=bpm/t.bpm;if(!Number.isFinite(tempo)||tempo<.5||tempo>2||!Number.isFinite(t.duration)||!Number.isFinite(t.cue)||t.cue<0||t.cue>=t.duration)throw Error('Check source BPM, cue and duration.');return {...t,tempo,available:(t.duration-t.cue)/tempo};});
 const maxBars=Math.floor(Math.min(...sources.map(t=>t.available))/bar);if(maxBars<2)throw Error('Choose cues with at least two bars remaining on both tracks.');
 const n=Math.min(8,maxBars)*bar,short=Math.max(bar,Math.floor(n/bar/2)*bar);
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
 if(!Array.isArray(files)||files.length<2||files.length>4||!Array.isArray(rows)||rows.length<1||rows.length>32||!['wav','flac'].includes(format))throw Error('Invalid mix configuration.');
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
module.exports={keyEstimate,pitchMatch,makeArrangement,renderArgs,measureArgs,parseLoudness,masterArgs,outputCodec};
