import {store,makeAudioClip,trackLocked} from './store.js';
import {el,toast,mediaUrl,fmtTime} from './util.js';
import {crossfade,syncRate,loopEnd,nearestBeat,alignBeat} from './dj-math.mjs';

export async function djStudio({modal,library,preview}){
  preview.pause();
  const project=store.project, placement=preview.time;
  let ctx, master, limiter, analyser, capture, decks=[], raf=0, closed=false, busy=false, recording=null, saved=null, saving=null, recTimer=0;
  const status=el('p',{class:'hint',role:'status'},'Load two audio files from your library. All mixing happens on this computer.');
  const btn=(label,fn,primary=false)=>el('button',{class:'btn small'+(primary?' primary':''),type:'button',onclick:()=>Promise.resolve().then(fn).catch(e=>report(e?.message||e))},label);
  const report=msg=>{status.textContent=String(msg);};
  const candidates=()=>store.media.filter(m=>m.kind==='audio'&&m.status==='ready'&&!m.offline);
  const level=(label,min,max,step,value,change)=>{const out=el('output',{},String(value));const input=el('input',{type:'range',min,max,step,value,'aria-label':label});input.oninput=()=>{out.textContent=input.value;change(Number(input.value));};return {input,view:el('label',{class:'dj-control'},el('span',{},label,' ',out),input)};};
  function audioParam(param,value){param.setTargetAtTime(value,ctx.currentTime,.015);}
  const refresh=()=>{for(const d of decks){const value=d.media?.id||'';d.select.replaceChildren(el('option',{value:''},'Select audio…'),...candidates().map(m=>el('option',{value:m.id},m.name)));d.select.value=value;}};
  async function resume(){if(closed)throw Error('DJ Studio is closed.');if(ctx.state==='suspended')await ctx.resume();}
  function applyCross(){const gains=crossfade(Number(fader.input.value));decks.forEach((d,i)=>audioParam(d.cross.gain,gains[i]));}
  function tempo(d,r){if(!Number.isFinite(r)||r<.5||r>2)throw Error('Tempo must be between 50% and 200%.');d.audio.playbackRate=r;d.rate.input.value=String(r);d.rate.input.dispatchEvent(new Event('input'));}
  function seek(d,t){if(!d.media||!Number.isFinite(d.audio.duration))return;d.audio.currentTime=Math.max(0,Math.min(d.audio.duration-.01,t));}
  async function load(d,m){
    if(!m||closed)return;
    const token=++d.token;
    d.audio.pause();d.loop=null;d.cues=[null,null,null,null];d.media=m;d.select.value=m.id;d.audio.src=mediaUrl(m.proxy||m.path);d.audio.load();d.wave.style.backgroundImage=m.wave?'url("'+m.wave+'")':'';
    tempo(d,1);d.title.textContent=m.name;d.bpm.value=m.bpm||'';d.beats=m.beats||[];d.cueButtons.forEach((b,i)=>{b.textContent='Cue '+(i+1);b.setAttribute('aria-pressed','false');});
    report('Loaded '+m.name+'. Analyzing beat grid…');
    try{const r=m.bpm&&m.beats?m:await window.snow.beats(m.path);if(closed||token!==d.token)return;d.bpm.value=r.bpm||'';d.beats=Array.isArray(r.beats)?r.beats:[];report(r.bpm?'Estimated '+r.bpm+' BPM. Verify beat alignment by ear.':'No reliable BPM found. Enter BPM manually.');}
    catch(e){if(!closed&&token===d.token)report('Beat analysis unavailable. Enter BPM manually.');}
  }
  async function importDeck(d){
    const path=await window.snow.pickFile('Choose audio for Deck '+d.name,['mp3','wav','flac','m4a','aac','ogg','opus','aiff','wma']);
    if(!path||closed||store.project!==project)return;
    const [m]=await library.importPaths([path]);if(closed||store.project!==project)return;refresh();if(!m||m.kind!=='audio'||m.status!=='ready')throw Error('Audio could not be imported.');await load(d,m);
  }
  async function stems(d){
    if(!d.media||busy)return;
    if(!window.confirm('Separate this file locally with optional Demucs? The model and Python dependencies must already be installed. No audio is uploaded.'))return;
    busy=true;report('Separating vocals, drums, bass and other instruments locally…');
    try{const r=await window.snow.djStems(d.media.path);if(!r||closed||store.project!==project)return;await library.importPaths(r.files);if(!closed){refresh();report('Stems imported. Choose a vocal or instrumental stem on either deck.');}}finally{busy=false;}
  }
  function makeDeck(name){
    const audio=new Audio();audio.preload='metadata';audio.preservesPitch=true;
    const source=ctx.createMediaElementSource(audio),low=ctx.createBiquadFilter(),mid=ctx.createBiquadFilter(),high=ctx.createBiquadFilter(),gain=ctx.createGain(),cross=ctx.createGain();
    low.type='lowshelf';low.frequency.value=180;mid.type='peaking';mid.frequency.value=1100;mid.Q.value=.8;high.type='highshelf';high.frequency.value=5000;
    const filter=ctx.createBiquadFilter();filter.type='lowpass';filter.frequency.value=20000;const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=20;source.connect(low).connect(mid).connect(high).connect(filter).connect(hp).connect(gain).connect(cross).connect(master);const delay=ctx.createDelay(1),wet=ctx.createGain(),feedback=ctx.createGain();delay.delayTime.value=.25;feedback.gain.value=.25;wet.gain.value=0;gain.connect(delay);delay.connect(feedback).connect(delay);delay.connect(wet).connect(cross);
    const d={name,audio,source,low,mid,high,gain,cross,media:null,beats:[],token:0,cues:[null,null,null,null],loop:null};
    d.select=el('select',{class:'field','aria-label':'Deck '+name+' audio'});d.select.onchange=()=>{const m=candidates().find(x=>x.id===d.select.value);if(m)load(d,m).catch(e=>report(e.message));else{audio.pause();audio.removeAttribute('src');audio.load();d.token++;d.media=null;d.beats=[];d.bpm.value='';d.title.textContent='No track loaded';d.wave.style.backgroundImage='';d.loop=null;d.cues.fill(null);d.cueButtons.forEach((b,i)=>{b.textContent='Cue '+(i+1);b.setAttribute('aria-pressed','false');});}};
    d.title=el('strong',{class:'dj-track'},'No track loaded');d.wave=el('div',{class:'dj-source-wave'});d.wave.onclick=e=>{const rect=d.wave.getBoundingClientRect();seek(d,(e.clientX-rect.left)/rect.width*d.audio.duration);};
    d.clock=el('output',{},'00:00 / 00:00');
    d.position=el('input',{type:'range',min:0,max:1,step:.01,value:0,'aria-label':'Deck '+name+' position'});d.position.oninput=()=>seek(d,Number(d.position.value));
    d.bpm=el('input',{class:'field',type:'number',min:20,max:300,step:.1,placeholder:'BPM','aria-label':'Deck '+name+' BPM'});
    d.rate=level('Tempo',.5,2,.001,1,v=>{audio.playbackRate=v;});
    const trim=level('Gain',0,1.5,.01,.8,v=>audioParam(gain.gain,v));gain.gain.value=.8;
    const eq=[['Low',low],['Mid',mid],['High',high]].map(([label,node])=>level(label+' EQ (dB)',-24,12,1,0,v=>audioParam(node.gain,v)).view);
    d.cueButtons=Array.from({length:4},(_,i)=>{const b=btn('Cue '+(i+1),()=>{if(!d.media)return;if(d.cues[i]===null){d.cues[i]=audio.currentTime;b.textContent='Cue '+(i+1)+' '+fmtTime(d.cues[i]);b.setAttribute('aria-pressed','true');}else seek(d,d.cues[i]);});b.oncontextmenu=e=>{e.preventDefault();d.cues[i]=null;b.textContent='Cue '+(i+1);b.setAttribute('aria-pressed','false');};return b;});
    audio.onerror=()=>{if(d.media&&!closed)report('Deck '+name+' cannot decode this file. Try WAV or MP3.');};
    const loop=beats=>{const start=nearestBeat(audio.currentTime,d.beats),end=loopEnd(start,Number(d.bpm.value),beats,audio.duration);if(end===null)throw Error('Enter valid BPM and leave enough song remaining for this loop.');d.loop={start,end};seek(d,start);report('Deck '+name+': '+beats+'-beat loop.');};
    d.view=el('section',{class:'dj-deck'},el('h4',{},'DECK '+name),d.select,el('div',{class:'btn-row'},btn('Import audio…',()=>importDeck(d)),btn('Separate stems',()=>stems(d))),d.title,d.wave,d.clock,d.position,
      el('div',{class:'btn-row'},btn('Play / pause',async()=>{if(!d.media)throw Error('Load audio first.');await resume();if(audio.paused)await audio.play();else audio.pause();},true),btn('Stop',()=>{audio.pause();seek(d,0);}),btn('−20 ms',()=>seek(d,audio.currentTime-.02)),btn('+20 ms',()=>seek(d,audio.currentTime+.02))),
      el('label',{class:'dj-control'},'Estimated / manual BPM',d.bpm),d.rate.view,trim.view,...eq,level('Low-pass Hz',100,20000,50,20000,v=>audioParam(filter.frequency,v)).view,level('High-pass Hz',20,5000,10,20,v=>audioParam(hp.frequency,v)).view,level('Echo mix',0,.7,.01,0,v=>audioParam(wet.gain,v)).view,
      el('div',{class:'btn-row'},...d.cueButtons),btn('Clear cues',()=>{d.cues.fill(null);d.cueButtons.forEach((b,i)=>{b.textContent='Cue '+(i+1);b.setAttribute('aria-pressed','false');});}),
      el('div',{class:'btn-row'},...[1,2,4,8,16].map(n=>btn(n+' beat',()=>loop(n))),btn('Loop off',()=>{d.loop=null;report('Loop disabled.');})));
    return d;
  }
  let fader, meter, recButton, addButton;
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
    const [a,b]=decks;if(!a.media||!b.media)throw Error('Load both decks first.');
    const rate=syncRate(Number(a.bpm.value),Number(b.bpm.value),a.audio.playbackRate);if(rate===null)throw Error('Enter valid BPM values with a compatible tempo range.');
    tempo(b,rate);report('Deck B tempo matched to A at '+(Number(a.bpm.value)*a.audio.playbackRate).toFixed(1)+' BPM. Align downbeats manually with cue and nudge.');
  }
  function align(){const [a,b]=decks;sync();const t=alignBeat(a.audio.currentTime,b.audio.currentTime,a.beats,b.beats,Number(a.bpm.value),Number(b.bpm.value),b.audio.duration);if(t===null)throw Error('Analyze both tracks to get a beat grid.');b.loop=null;seek(b,t);report('Deck B aligned to estimated beat phase. Verify by ear; bar downbeats are not detected.');}
  function addMix(){
    if(!saved||store.project!==project||trackLocked(project,'music'))throw Error('Unlock Music or return to the original project.');
    const c=makeAudioClip(saved,placement);c.fadeIn=0;c.fadeOut=0;if(!store.update(p=>p.music.push(c)))throw Error('Could not add mix.');store.select({track:'music',id:c.id});toast('DJ mix added at '+fmtTime(placement),'ok');
  }
  try{
    ctx=new AudioContext();master=ctx.createGain();master.gain.value=.85;limiter=ctx.createDynamicsCompressor();limiter.threshold.value=-3;limiter.knee.value=0;limiter.ratio.value=20;limiter.attack.value=.003;limiter.release.value=.1;analyser=ctx.createAnalyser();analyser.fftSize=1024;capture=ctx.createMediaStreamDestination();master.connect(limiter).connect(analyser);analyser.connect(ctx.destination);analyser.connect(capture);
    decks=[makeDeck('A'),makeDeck('B')];
    fader=level('Crossfader A ↔ B',0,1,.01,.5,applyCross);applyCross();
    meter=el('meter',{min:0,max:1,low:.5,high:.85,optimum:.2,value:0,'aria-label':'Master peak level',class:'dj-meter'});
    const samples=new Float32Array(analyser.fftSize);
    const draw=()=>{for(const d of decks){const dur=d.audio.duration;if(Number.isFinite(dur)){d.position.max=String(dur);if(document.activeElement!==d.position)d.position.value=String(d.audio.currentTime);d.clock.textContent=fmtTime(d.audio.currentTime)+' / '+fmtTime(dur);if(d.loop&&!d.audio.paused&&d.audio.currentTime>=d.loop.end)seek(d,d.loop.start);}}analyser.getFloatTimeDomainData(samples);let peak=0;for(const v of samples)peak=Math.max(peak,Math.abs(v));meter.value=Math.min(peak,1);raf=requestAnimationFrame(draw);};
    recButton=btn('Record mix',record,true);addButton=btn('Add saved mix to Music',addMix,true);addButton.disabled=true;
    refresh();draw();
    await modal({title:'SnowCut DJ Studio · Offline',width:1080,body:()=>el('div',{class:'dj-studio'},el('div',{class:'dj-decks'},...decks.map(d=>d.view)),el('div',{class:'dj-master'},fader.view,el('label',{class:'dj-control'},'Master peak',meter),level('Master gain',0,1,.01,.85,v=>audioParam(master.gain,v)).view,el('div',{class:'btn-row'},btn('Sync B to A (BPM)',sync),btn('Align beat phase',align),btn('Play both',async()=>{if(!decks.every(d=>d.media))throw Error('Load both decks first.');await resume();await Promise.all(decks.map(d=>d.audio.play()));}),btn('Pause both',()=>decks.forEach(d=>d.audio.pause())),recButton,addButton)),status,el('p',{class:'hint'},'BPM sync preserves pitch but can align estimated beat phase, not musical downbeats or keys. Cues are session-only; loops are approximate. Closing saves any active recording to disk.'))});
  }finally{
    closed=true;cancelAnimationFrame(raf);clearTimeout(recTimer);
    try{if(recording||saving)await finish();}catch(e){toast('DJ recording could not be saved: '+e.message,'error');}
    for(const d of decks){d.audio.pause();d.audio.removeAttribute('src');d.audio.load();d.source.disconnect();}
    capture?.stream.getTracks().forEach(t=>t.stop());if(ctx&&ctx.state!=='closed')await ctx.close();
  }
}
