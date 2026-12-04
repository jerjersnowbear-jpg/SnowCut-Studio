import {store,makeAudioClip,trackLocked} from './store.js';
import {el,toast,mediaUrl,fmtTime} from './util.js';
import {routedGains,syncRate,loopEnd,nearestBeat,alignBeat,beatGrid,waveformWindow,clipCue,samplerSignal,roomImpulse} from './dj-math.mjs';

import {StemMixer,STEM_NAMES} from './dj-stems.mjs';

export async function djStudio({modal,library,preview}){
  preview.pause();
  const project=store.project, placement=preview.time;
  let ctx, master, limiter, analyser, capture, reverbImpulse, decks=[], raf=0, closed=false, busy=false, recording=null, saved=null, saving=null, recTimer=0;
  const status=el('p',{class:'hint',role:'status'},'Load up to four local audio files or stems. All mixing happens on this computer.');
  const btn=(label,fn,primary=false)=>el('button',{class:'btn small'+(primary?' primary':''),type:'button',onclick:()=>Promise.resolve().then(fn).catch(e=>report(e?.message||e))},label);
  const report=msg=>{status.textContent=String(msg);};
  const padSources=new Set(),padBuffers=new Map();let padBus;
  async function triggerPad(name){await resume();if(closed)return;if(padSources.size>=8){report('Eight sampler voices already playing.');return;}
    let buffer=padBuffers.get(name);if(!buffer){const data=samplerSignal(name,ctx.sampleRate);buffer=ctx.createBuffer(1,data.length,ctx.sampleRate);buffer.copyToChannel(data,0);padBuffers.set(name,buffer);}
    const src=ctx.createBufferSource();src.buffer=buffer;src.connect(padBus);padSources.add(src);src.onended=()=>{padSources.delete(src);src.disconnect();};src.start();}
  function stopPads(){for(const src of padSources)try{src.stop();}catch{}padSources.clear();}
  function samplerPanel(){return el('section',{class:'dj-sampler'},el('h4',{},'PERFORMANCE SAMPLER · ORIGINAL SYNTHESIS'),el('div',{class:'dj-pad-grid'},...['kick','snare','hat','clap','riser','impact','downlift','beep'].map(n=>btn(n.toUpperCase(),()=>triggerPad(n)))),level('Sampler gain',0,1,.01,.5,v=>audioParam(padBus.gain,v)).view,btn('Stop pads',stopPads));}
  function jogWheel(d){const wheel=el('div',{class:'dj-jog',role:'slider',tabindex:0,'aria-label':'Deck '+d.name+' jog seek','aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':0},el('span',{},'JOG'),el('i',{}));let active=false,angle=0,rot=0;
    const getAngle=e=>{const r=wheel.getBoundingClientRect();return Math.atan2(e.clientY-r.top-r.height/2,e.clientX-r.left-r.width/2);};
    wheel.onpointerdown=e=>{if(!d.media)return;active=true;angle=getAngle(e);wheel.setPointerCapture(e.pointerId);e.preventDefault();};
    wheel.onpointermove=e=>{if(!active)return;const a=getAngle(e),delta=Math.atan2(Math.sin(a-angle),Math.cos(a-angle));angle=a;rot+=delta;wheel.style.setProperty('--jog-angle',rot+'rad');seek(d,d.audio.currentTime+delta/(2*Math.PI)*2);};
    wheel.onpointerup=wheel.onpointercancel=wheel.onlostpointercapture=()=>{active=false;};
    wheel.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();e.stopPropagation();seek(d,d.audio.currentTime+(e.key==='ArrowLeft'?-.05:.05));};
    d.jog=wheel;return wheel;
  }
  const candidates=()=>store.media.filter(m=>m.kind==='audio'&&m.status==='ready'&&!m.offline);
  const level=(label,min,max,step,value,change)=>{const out=el('output',{},String(value));const input=el('input',{type:'range',min,max,step,value,'aria-label':label});input.oninput=()=>{out.textContent=input.value;change(Number(input.value));};return {input,view:el('label',{class:'dj-control'},el('span',{},label,' ',out),input)};};
  function audioParam(param,value){param.setTargetAtTime(value,ctx.currentTime,.015);}
  const refresh=()=>{for(const d of decks){const value=d.media?.id||'';d.select.replaceChildren(el('option',{value:''},'Select audio…'),...candidates().map(m=>el('option',{value:m.id},m.name)));d.select.value=value;}};
  async function resume(){if(closed)throw Error('DJ Studio is closed.');if(ctx.state==='suspended')await ctx.resume();}
  function applyCross(){if(!fader)return;const gains=routedGains(Number(fader.input.value),decks.map(d=>d.route.value),decks.map(d=>d.muted),decks.map(d=>d.solo));decks.forEach((d,i)=>audioParam(d.cross.gain,gains[i]));}
  function tempo(d,r){if(!Number.isFinite(r)||r<.5||r>2)throw Error('Tempo must be between 50% and 200%.');d.audio.playbackRate=r;d.rate.input.value=String(r);d.rate.input.dispatchEvent(new Event('input'));}
  function seek(d,t){if(!d.media||!Number.isFinite(d.audio.duration)||!Number.isFinite(t))return;d.audio.currentTime=Math.max(0,Math.min(d.audio.duration-.01,t));}
  const cueKey='snowcut.dj.cues.v1';
  function readCues(){try{const x=JSON.parse(localStorage.getItem(cueKey)||'[]');return Array.isArray(x)?x:[];}catch{return [];}}
  function recall(d){const row=readCues().find(x=>x.path===d.media?.path&&x.duration===d.media.duration);if(row&&Array.isArray(row.cues))d.cues=Array.from({length:4},(_,i)=>clipCue(row.cues[i],d.media.duration));paintCues(d);}
  function paintCues(d){d.cueButtons.forEach((b,i)=>{const set=d.cues[i]!==null;b.textContent='Cue '+(i+1)+(set?' '+fmtTime(d.cues[i]):'');b.setAttribute('aria-pressed',String(set));});}
  function persist(d){if(!d.media)return;try{const rows=readCues().filter(x=>x.path!==d.media.path);rows.push({path:d.media.path,duration:d.media.duration,cues:[...d.cues]});localStorage.setItem(cueKey,JSON.stringify(rows.slice(-100)));}catch{}}
  function setGrid(d){const dur=d.audio.duration,bpm=Number(d.bpm.value),anchor=Number(d.anchor.value);const beats=beatGrid(bpm,anchor,dur);if(!beats.length)throw Error('Enter valid BPM and an anchor within the track.');d.beats=beats;d.gridEdited=true;report('Deck '+d.name+' beat grid updated.');}
  function drawWave(d){const c=d.zoomWave,g=c.getContext('2d'),w=c.width,h=c.height,dur=d.audio.duration,win=waveformWindow(d.audio.currentTime,dur,Number(d.zoom.value));g.clearRect(0,0,w,h);g.fillStyle='#111923';g.fillRect(0,0,w,h);if(!win){d.window=null;return;}d.window=win;if(d.waveImage?.complete&&d.waveImage.naturalWidth){const img=d.waveImage;g.drawImage(img,win.start/dur*img.naturalWidth,0,win.length/dur*img.naturalWidth,img.naturalHeight,0,0,w,h);}
    const x=t=>(t-win.start)/win.length*w;g.strokeStyle='#5598d3';g.lineWidth=1;for(const b of d.beats){if(b<win.start)continue;if(b>win.end)break;g.beginPath();g.moveTo(x(b),0);g.lineTo(x(b),h);g.stroke();}
    g.strokeStyle='#f2ba6a';for(const t of d.cues){if(t===null||t<win.start||t>win.end)continue;g.beginPath();g.moveTo(x(t),0);g.lineTo(x(t),h);g.stroke();}
    g.strokeStyle='#ffffff';g.lineWidth=2;g.beginPath();g.moveTo(x(d.audio.currentTime),0);g.lineTo(x(d.audio.currentTime),h);g.stroke();
  }
  async function load(d,m){
    if(!m||closed)return;
    const token=++d.token;
    d.audio.pause();d.stemMixer.reset();paintStems(d);d.loop=null;d.cues=[null,null,null,null];d.media=m;d.select.value=m.id;d.audio.src=mediaUrl(m.proxy||m.path);d.audio.load();d.wave.style.backgroundImage=m.wave?'url("'+m.wave+'")':'';d.waveImage=m.wave?new Image():null;if(d.waveImage)d.waveImage.src=m.wave;d.gridEdited=false;d.anchor.value=0;
    tempo(d,1);d.title.textContent=m.name;d.bpm.value=m.bpm||'';d.beats=m.beats||[];d.anchor.value=Number((d.beats[0]||0).toFixed(3));recall(d);
    report('Loaded '+m.name+'. Analyzing beat grid…');
    try{const r=m.bpm&&m.beats?m:await window.snow.beats(m.path);if(closed||token!==d.token||d.gridEdited)return;d.bpm.value=r.bpm||'';d.beats=Array.isArray(r.beats)?r.beats:[];d.anchor.value=Number((d.beats[0]||0).toFixed(3));report(r.bpm?'Estimated '+r.bpm+' BPM. Verify beat alignment by ear.':'No reliable BPM found. Enter BPM manually.');}
    catch(e){if(!closed&&token===d.token)report('Beat analysis unavailable. Enter BPM manually.');}
  }
  async function importDeck(d){
    const path=await window.snow.pickFile('Choose audio for Deck '+d.name,['mp3','wav','flac','m4a','aac','ogg','opus','aiff','wma']);
    if(!path||closed||store.project!==project)return;
    const [m]=await library.importPaths([path]);if(closed||store.project!==project)return;refresh();if(!m||m.kind!=='audio'||m.status!=='ready')throw Error('Audio could not be imported.');await load(d,m);
  }
  function paintStems(d){
    const active=d.stemMixer.active;d.stemStatus.textContent=active?'STEMS READY · live controls':'Original song · prepare stems to unlock';
    d.stemPanel.replaceChildren(...STEM_NAMES.map((name,i)=>{
      const c=d.stemMixer.channels[i];const mute=btn(c?.muted?'Muted':'Mute',()=>{c.muted=!c.muted;d.stemMixer.apply();paintStems(d);});mute.disabled=!active;mute.setAttribute('aria-pressed',String(!!c?.muted));
      const solo=btn('Solo',()=>{c.solo=!c.solo;d.stemMixer.apply();paintStems(d);});solo.disabled=!active;solo.setAttribute('aria-pressed',String(!!c?.solo));
      const vol=level(name,0,1.5,.01,c?.volume??1,v=>{if(c){c.volume=v;d.stemMixer.apply();}});vol.input.disabled=!active;
      return el('div',{class:'dj-stem-strip'},vol.view,el('div',{class:'btn-row'},mute,solo));
    }));
    for(const b of d.stemActions)b.disabled=!active;
  }
  async function stems(d){
    if(!d.media)throw Error('Load a song first.');if(busy)throw Error('Another stem job is running.');
    if(d.stemMixer.active){report('Stems are already prepared. Use the individual controls.');return;}
    const token=d.token,m=d.media;busy=true;d.prepare.disabled=true;d.stemStatus.textContent='Separating locally…';report('Preparing '+m.name+' with local Demucs. First use requires the installed model. The original song is unchanged.');
    try{const r=await window.snow.djStems(m.path);if(!r||closed||store.project!==project||d.token!==token)return;
      const ok=await d.stemMixer.load(r.files.slice(0,4));if(!ok||closed||d.token!==token)return;
      paintStems(d);report('Stems ready on Deck '+d.name+'. Press Play, then mute vocals, bass, drums or other instruments.');
    }catch(e){if(!closed&&d.token===token){paintStems(d);report(e.message+' · See LOCAL-AI.md for the one-time setup.');}}finally{busy=false;d.prepare.disabled=false;}
  }
  async function exportStems(d){
    if(!d.stemMixer.active||d.stemMixer.failed||busy)throw Error('Prepare a healthy stem mix first.');
    if(store.project!==project||trackLocked(project,'music'))throw Error('Unlock Music first.');
    const token=d.token;busy=true;report('Rendering the selected stems to a lossless WAV…');
    try{const path=await window.snow.djStemRender(d.stemMixer.exportSettings());
      if(closed||store.project!==project||d.token!==token)return;
      const [m]=await library.importPaths([path]);if(closed||store.project!==project||d.token!==token||m?.status!=='ready')return;
      const c=makeAudioClip(m,placement);c.fadeIn=0;c.fadeOut=0;if(!store.update(p=>p.music.push(c)))throw Error('Unlock Music first.');store.select({track:'music',id:c.id});refresh();report('Stem mix saved and added to Music. Whole song at original tempo, without deck effects: '+path);
    }finally{busy=false;}
  }
  function makeDeck(name){
    const audio=new Audio();audio.preload='metadata';audio.preservesPitch=true;
    const source=ctx.createMediaElementSource(audio),low=ctx.createBiquadFilter(),mid=ctx.createBiquadFilter(),high=ctx.createBiquadFilter(),gain=ctx.createGain(),cross=ctx.createGain();
    low.type='lowshelf';low.frequency.value=180;mid.type='peaking';mid.frequency.value=1100;mid.Q.value=.8;high.type='highshelf';high.frequency.value=5000;
    const filter=ctx.createBiquadFilter();filter.type='lowpass';filter.frequency.value=20000;const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=20;const originalGain=ctx.createGain();source.connect(originalGain).connect(low).connect(mid).connect(high).connect(filter).connect(hp).connect(gain).connect(cross).connect(master);const delay=ctx.createDelay(1),wet=ctx.createGain(),feedback=ctx.createGain();delay.delayTime.value=.25;feedback.gain.value=.25;wet.gain.value=0;gain.connect(delay);delay.connect(feedback).connect(delay);delay.connect(wet).connect(cross);const verb=ctx.createConvolver(),verbWet=ctx.createGain();verb.buffer=reverbImpulse;verbWet.gain.value=0;gain.connect(verb);verb.connect(verbWet).connect(cross);
    const d={name,audio,source,low,mid,high,gain,cross,media:null,beats:[],token:0,cues:[null,null,null,null],loop:null,muted:false,solo:false};
    d.stemMixer=new StemMixer({ctx,clock:audio,originalGain,destination:low,mediaUrl,report});
    d.stemStatus=el('p',{class:'hint'},'Original song · prepare stems to unlock');d.stemPanel=el('div',{class:'dj-stem-grid'});d.prepare=btn('Prepare stems (offline)',()=>stems(d),true);
    d.stemActions=['instrumental','vocals','no-bass','all'].map((preset,i)=>btn(['No vocals','Vocals only','No bass','All stems'][i],()=>{d.stemMixer.preset(preset);paintStems(d);}));
    const original=btn('Original song',()=>{audio.pause();d.stemMixer.reset();paintStems(d);report('Original song restored.');});d.stemActions.push(original,btn('Export selected stems to Music',()=>exportStems(d)));
    paintStems(d);
    d.route=el('select',{class:'field','aria-label':'Deck '+name+' crossfader assignment'},el('option',{value:'left'},'Left'),el('option',{value:'right'},'Right'),el('option',{value:'thru'},'Thru'));
    d.route.value=['A','C'].includes(name)?'left':'right';d.route.onchange=applyCross;
    const toggle=(label,key)=>{const b=btn(label,()=>{d[key]=!d[key];b.setAttribute('aria-pressed',String(d[key]));applyCross();});b.setAttribute('aria-pressed','false');return b;};
    d.zoomWave=el('canvas',{class:'dj-zoom-wave',width:480,height:64,'aria-label':'Deck '+name+' scrolling waveform'});d.zoomWave.onclick=e=>{if(!d.window)return;const r=d.zoomWave.getBoundingClientRect();seek(d,d.window.start+(e.clientX-r.left)/r.width*d.window.length);};
    d.zoom=el('select',{class:'field','aria-label':'Deck '+name+' waveform zoom'},...[4,8,16,32].map(n=>el('option',{value:n},n+' seconds')));d.zoom.value='8';
    d.anchor=el('input',{class:'field',type:'number',min:0,max:3600,step:.001,value:0,'aria-label':'Deck '+name+' beat anchor'});
    d.select=el('select',{class:'field','aria-label':'Deck '+name+' audio'});d.select.onchange=()=>{const m=candidates().find(x=>x.id===d.select.value);if(m)load(d,m).catch(e=>report(e.message));else{audio.pause();d.stemMixer.reset();paintStems(d);audio.removeAttribute('src');audio.load();d.token++;d.media=null;d.beats=[];d.bpm.value='';d.title.textContent='No track loaded';d.wave.style.backgroundImage='';d.waveImage=null;d.window=null;d.loop=null;d.cues.fill(null);d.cueButtons.forEach((b,i)=>{b.textContent='Cue '+(i+1);b.setAttribute('aria-pressed','false');});}};
    d.title=el('strong',{class:'dj-track'},'No track loaded');d.wave=el('div',{class:'dj-source-wave'});d.wave.onclick=e=>{const rect=d.wave.getBoundingClientRect();seek(d,(e.clientX-rect.left)/rect.width*d.audio.duration);};
    d.clock=el('output',{},'00:00 / 00:00');
    d.position=el('input',{type:'range',min:0,max:1,step:.01,value:0,'aria-label':'Deck '+name+' position'});d.position.oninput=()=>seek(d,Number(d.position.value));
    d.bpm=el('input',{class:'field',type:'number',min:20,max:300,step:.1,placeholder:'BPM','aria-label':'Deck '+name+' BPM'});
    d.rate=level('Tempo',.5,2,.001,1,v=>{audio.playbackRate=v;});
    const trim=level('Gain',0,1.5,.01,.8,v=>audioParam(gain.gain,v));gain.gain.value=.8;
    const eq=[['Low',low],['Mid',mid],['High',high]].map(([label,node])=>level(label+' EQ (dB)',-24,12,1,0,v=>audioParam(node.gain,v)).view);
    d.cueButtons=Array.from({length:4},(_,i)=>{const b=btn('Cue '+(i+1),()=>{if(!d.media)return;if(d.cues[i]===null){d.cues[i]=audio.currentTime;paintCues(d);persist(d);}else seek(d,d.cues[i]);});b.oncontextmenu=e=>{e.preventDefault();d.cues[i]=null;paintCues(d);persist(d);};return b;});
    audio.onerror=()=>{if(d.media&&!closed)report('Deck '+name+' cannot decode this file. Try WAV or MP3.');};
    const loop=beats=>{const start=nearestBeat(audio.currentTime,d.beats),end=loopEnd(start,Number(d.bpm.value),beats,audio.duration);if(end===null)throw Error('Enter valid BPM and leave enough song remaining for this loop.');d.loop={start,end};seek(d,start);report('Deck '+name+': '+beats+'-beat loop.');};
    d.view=el('section',{class:'dj-deck'},el('h4',{},'DECK '+name),d.select,el('div',{class:'btn-row'},btn('Import audio…',()=>importDeck(d)),d.prepare),d.title,d.wave,d.zoomWave,d.zoom,d.clock,d.position,el('section',{class:'dj-stems'},el('h4',{},'STEM MIXER'),d.stemStatus,d.stemPanel,el('div',{class:'btn-row'},...d.stemActions)),jogWheel(d),el('div',{class:'btn-row'},d.route,toggle('Mute','muted'),toggle('Solo','solo')),
      el('div',{class:'btn-row'},btn('Play / pause',async()=>{if(!d.media)throw Error('Load audio first.');await resume();if(audio.paused)await audio.play();else audio.pause();},true),btn('Stop',()=>{audio.pause();seek(d,0);}),btn('−20 ms',()=>seek(d,audio.currentTime-.02)),btn('+20 ms',()=>seek(d,audio.currentTime+.02))),
      el('label',{class:'dj-control'},'Estimated / manual BPM',d.bpm),el('label',{class:'dj-control'},'Beat anchor (source seconds)',d.anchor),el('div',{class:'btn-row'},btn('Set anchor here',()=>{d.anchor.value=audio.currentTime.toFixed(3);setGrid(d);}),btn('Apply grid',()=>setGrid(d)),btn('Half BPM',()=>{d.bpm.value=Number(d.bpm.value)/2;setGrid(d);}),btn('Double BPM',()=>{d.bpm.value=Number(d.bpm.value)*2;setGrid(d);})),d.rate.view,trim.view,...eq,level('Low-pass Hz',100,20000,50,20000,v=>audioParam(filter.frequency,v)).view,level('High-pass Hz',20,5000,10,20,v=>audioParam(hp.frequency,v)).view,level('Echo mix',0,.7,.01,0,v=>audioParam(wet.gain,v)).view,level('Room reverb',0,.65,.01,0,v=>audioParam(verbWet.gain,v)).view,el('div',{class:'btn-row'},btn('Sync echo to beat',()=>{const bpm=Number(d.bpm.value)*audio.playbackRate;if(!Number.isFinite(bpm)||bpm<30)throw Error('Enter valid BPM first.');audioParam(delay.delayTime,Math.min(.99,30/bpm));}),btn('Previous beat',()=>{const bpm=Number(d.bpm.value);if(bpm>0)seek(d,audio.currentTime-60/bpm);}),btn('Next beat',()=>{const bpm=Number(d.bpm.value);if(bpm>0)seek(d,audio.currentTime+60/bpm);}),btn('Beat roll 1/2',()=>loop(.5)),btn('Beat roll 1/4',()=>loop(.25))),
      el('div',{class:'btn-row'},...d.cueButtons),btn('Clear cues',()=>{d.cues.fill(null);paintCues(d);persist(d);}),
      el('div',{class:'btn-row'},...[1,2,4,8,16].map(n=>btn(n+' beat',()=>loop(n))),btn('Loop off',()=>{d.loop=null;report('Loop disabled.');})));
    return d;
  }
  let fader, meter, recButton, addButton, leader, follower;
  async function finish(){
    if(saving)return saving;if(!recording)return;
    const r=recording;recording=null;clearTimeout(recTimer);recButton.disabled=true;
    saving=(async()=>{try{
      if(r.rec.state!=='inactive'){const done=new Promise((resolve,reject)=>{r.rec.addEventListener('stop',resolve,{once:true});r.rec.addEventListener('error',reject,{once:true});});r.rec.stop();await done;}
      const blob=new Blob(r.chunks,{type:r.rec.mimeType||'audio/webm'});if(!blob.size)throw Error('Recording is empty.');
      const path=await window.snow.saveRecording(await blob.arrayBuffer(),'DJ Mix');
      if(store.project===project&&!closed){const [m]=await library.importPaths([path]);if(m&&store.project===project){saved=m;addButton.disabled=false;refresh();}}
      report('Stereo recording saved: '+path);toast('DJ mix saved to Recordings.','ok');
    }finally{recButton.disabled=false;recButton.textContent='Record mix';saving=null;}})();
    return saving;
  }
  async function record(){
    if(recording)return finish();if(saving)return;if(!decks.some(d=>d.media))throw Error('Load a deck first.');
    await resume();if(!MediaRecorder.isTypeSupported('audio/webm;codecs=opus'))throw Error('Stereo recording is unavailable on this build.');
    const rec=new MediaRecorder(capture.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:256000}),r={rec,chunks:[]};
    rec.ondataavailable=e=>{if(e.data.size)r.chunks.push(e.data);};rec.onerror=()=>report('Recording failed; stop and try again.');
    rec.start(1000);recording=r;recButton.textContent='Stop & save';report('Recording master stereo output. Maximum 10 minutes per take.');recTimer=setTimeout(()=>finish().catch(e=>report(e.message)),600000);
  }
  function sync(){
    const [a,b]=[decks[Number(leader.value)],decks[Number(follower.value)]];if(a===b||!a.media||!b.media)throw Error('Choose two different loaded decks.');
    const rate=syncRate(Number(a.bpm.value),Number(b.bpm.value),a.audio.playbackRate);if(rate===null)throw Error('Enter valid BPM values with a compatible tempo range.');
    tempo(b,rate);report('Deck '+b.name+' tempo matched to '+a.name+' at '+(Number(a.bpm.value)*a.audio.playbackRate).toFixed(1)+' BPM. Align downbeats manually with cue and nudge.');
  }
  function align(){sync();const [a,b]=[decks[Number(leader.value)],decks[Number(follower.value)]];const t=alignBeat(a.audio.currentTime,b.audio.currentTime,a.beats,b.beats,Number(a.bpm.value),Number(b.bpm.value),b.audio.duration);if(t===null)throw Error('Analyze both tracks to get a beat grid.');b.loop=null;seek(b,t);report('Deck '+b.name+' aligned to estimated beat phase. Verify by ear; bar downbeats are not detected.');}
  function addMix(){
    if(!saved||store.project!==project||trackLocked(project,'music'))throw Error('Unlock Music or return to the original project.');
    const c=makeAudioClip(saved,placement);c.fadeIn=0;c.fadeOut=0;if(!store.update(p=>p.music.push(c)))throw Error('Could not add mix.');store.select({track:'music',id:c.id});toast('DJ mix added at '+fmtTime(placement),'ok');
  }
  try{
    ctx=new AudioContext({sampleRate:48000});master=ctx.createGain();master.gain.value=.85;padBus=ctx.createGain();padBus.gain.value=.5;padBus.connect(master);const ir0=roomImpulse(ctx.sampleRate,0),ir1=roomImpulse(ctx.sampleRate,1);reverbImpulse=ctx.createBuffer(2,ir0.length,ctx.sampleRate);reverbImpulse.copyToChannel(ir0,0);reverbImpulse.copyToChannel(ir1,1);limiter=ctx.createDynamicsCompressor();limiter.threshold.value=-3;limiter.knee.value=0;limiter.ratio.value=20;limiter.attack.value=.003;limiter.release.value=.1;analyser=ctx.createAnalyser();analyser.fftSize=1024;capture=ctx.createMediaStreamDestination();master.connect(limiter).connect(analyser);analyser.connect(ctx.destination);analyser.connect(capture);
    decks=['A','B','C','D'].map(makeDeck);leader=el('select',{class:'field','aria-label':'Sync leader'},...decks.map((d,i)=>el('option',{value:i},d.name)));follower=el('select',{class:'field','aria-label':'Sync follower'},...decks.map((d,i)=>el('option',{value:i},d.name)));follower.value='1';
    fader=level('Crossfader left ↔ right',0,1,.01,.5,applyCross);applyCross();
    meter=el('meter',{min:0,max:1,low:.5,high:.85,optimum:.2,value:0,'aria-label':'Master peak level',class:'dj-meter'});
    const samples=new Float32Array(analyser.fftSize);
    let lastWave=0;const draw=(now=0)=>{for(const d of decks){const dur=d.audio.duration;if(Number.isFinite(dur)){d.position.max=String(dur);d.jog.setAttribute('aria-valuenow',String(Math.round(d.audio.currentTime/dur*100)||0));if(document.activeElement!==d.position)d.position.value=String(d.audio.currentTime);d.clock.textContent=fmtTime(d.audio.currentTime)+' / '+fmtTime(dur);if(d.loop&&!d.audio.paused&&d.audio.currentTime>=d.loop.end)seek(d,d.loop.start);}d.stemMixer.tick(now);if(now-lastWave>=40)drawWave(d);}if(now-lastWave>=40)lastWave=now;analyser.getFloatTimeDomainData(samples);let peak=0;for(const v of samples)peak=Math.max(peak,Math.abs(v));meter.value=Math.min(peak,1);raf=requestAnimationFrame(draw);};
    recButton=btn('Record mix',record,true);addButton=btn('Add saved mix to Music',addMix,true);addButton.disabled=true;
    refresh();draw();
    await modal({title:'SnowCut DJ Studio · Offline',width:1080,body:()=>el('div',{class:'dj-studio'},el('div',{class:'dj-decks'},...decks.map(d=>d.view)),samplerPanel(),el('div',{class:'dj-master'},fader.view,el('label',{class:'dj-control'},'Master peak',meter),level('Master gain',0,1,.01,.85,v=>audioParam(master.gain,v)).view,el('div',{class:'btn-row'},el('label',{class:'dj-control'},'Leader',leader),el('label',{class:'dj-control'},'Follower',follower),btn('Sync follower BPM',sync),btn('Align beat phase',align),btn('Play loaded decks',async()=>{const loaded=decks.filter(d=>d.media);if(!loaded.length)throw Error('Load at least one deck.');await resume();await Promise.all(loaded.map(d=>d.audio.play()));}),btn('Pause all',()=>decks.forEach(d=>d.audio.pause())),recButton,addButton)),status,el('p',{class:'hint'},'BPM sync preserves pitch but can align estimated beat phase, not musical downbeats or keys. Hot cues are stored locally by source path; manual beat grids and loops assume a constant tempo. Jog wheel seeks; it does not emulate vinyl scratching. Closing saves any active recording to disk.'))});
  }finally{
    closed=true;cancelAnimationFrame(raf);clearTimeout(recTimer);
    try{if(recording||saving)await finish();}catch(e){toast('DJ recording could not be saved: '+e.message,'error');}
    for(const d of decks){d.stemMixer.dispose();d.audio.pause();d.audio.removeAttribute('src');d.audio.load();d.source.disconnect();}
    stopPads();capture?.stream.getTracks().forEach(t=>t.stop());if(ctx&&ctx.state!=='closed')await ctx.close();
  }
}
