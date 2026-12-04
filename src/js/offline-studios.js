import {store,trackLocked,trackHidden,makeAudioClip,makeSfxClip,makeOverlay,makeFilmClip} from './store.js';
import {el,toast,mediaUrl} from './util.js';
import {KINETIC_STYLES,makeKinetic,parseTimedWords,scriptWords,groupRecognizedWords} from './kinetic.js';
import {motionPresets,titleFromPreset,transitionPresets} from './motion-presets.js';
export async function assetsDialog({modal,library,preview}){
 const list=await window.snow.assetCatalog();let player,closed=false;
 try{await modal({title:'Offline original audio library · 300 assets',width:740,body:close=>{
  const search=el('input',{class:'field',placeholder:'Search sounds or music'}),type=el('select',{class:'field'},el('option',{value:'sfx'},'200 sound effects'),el('option',{value:'music'},'100 background tracks'));
  const grid=el('div',{class:'sfx-lib',style:{maxHeight:'48vh',overflowY:'auto'}});
  function render(){grid.replaceChildren(...list.filter(x=>x.kind===type.value&&x.name.toLowerCase().includes(search.value.toLowerCase())).map(x=>el('div',{class:'row two'},el('span',{},x.name+' · '+x.duration.toFixed(1)+'s'),el('div',{class:'btn-row'},
  el('button',{class:'btn small',onclick:async()=>{try{const f=await window.snow.assetGenerate(x.id);if(closed)return;player?.pause();player=new Audio(mediaUrl(f));await player.play();}catch(err){toast(err.message,'error');}}},'Listen'),
  el('button',{class:'btn small',onclick:async()=>{try{const track=x.kind==='music'?'music':'sfx';if(trackLocked(store.project,track))throw Error('Unlock the target track first.');const f=await window.snow.assetGenerate(x.id);if(closed)return;const [m]=await library.importPaths([f]);if(!m)throw Error('Asset import failed');m.name=x.name;const c=x.kind==='music'?makeAudioClip(m,preview.time):makeSfxClip(m,preview.time);store.update(p=>p[track].push(c));store.select({track,id:c.id});close(true);}catch(err){toast(err.message,'error');}}},'Add')))));}search.oninput=render;type.onchange=render;render();return el('div',{},type,search,grid);
 }});}finally{closed=true;player?.pause();}
}
export async function kineticDialog({modal,preview}){
 const project=store.project;
 const choices=[...project.music,...project.voice,...project.sfx].filter(x=>{const m=store.mediaById(x.mediaId);return m?.status==='ready'&&!m.offline;});
 let closed=false,unsubscribe=null;
 try{await modal({title:'Kinetic Typography Studio · Offline',width:820,body:close=>{
 const stat=el('p',{class:'hint',role:'status'},'Choose a mode. Typed text works without any model or audio.');
 const clipSel=el('select',{class:'field','aria-label':'Audio source'},el('option',{value:'none'},'No audio / start at playhead'),...choices.map((c,j)=>el('option',{value:j},store.mediaById(c.mediaId).name+' @ '+c.start.toFixed(1)+'s')));
 if(choices.length)clipSel.value='0';
 const mode=el('select',{class:'field','aria-label':'Typography input mode'},el('option',{value:'script'},'Paste lyrics or text (no model)'),el('option',{value:'auto'},'Automatically transcribe local audio'),el('option',{value:'timed'},'Exact timestamps (CSV)'));
 const style=el('select',{class:'field','aria-label':'Animation theme'},...KINETIC_STYLES.map(x=>el('option',{value:x},x)));
 const model=el('select',{class:'field','aria-label':'Speech model'},el('option',{value:'small.en'},'Small English'),el('option',{value:'base.en'},'Base English'),el('option',{value:'small'},'Small multilingual'),el('option',{value:'base'},'Base multilingual'));
 const modelStatus=el('p',{class:'hint'},'Checking local speech models…');
 const manual=el('textarea',{class:'field',rows:8,'aria-label':'Lyrics or text',placeholder:'Type or paste the words to animate…'});
 const offset=el('input',{class:'field',type:'number',step:.05,value:0,min:-30,max:30,'aria-label':'Timing adjustment'});
 const length=el('input',{class:'field',type:'number',step:.1,value:10,min:.1,max:3600,'aria-label':'Duration seconds'});
 const grouping=el('select',{class:'field','aria-label':'Words per title'},...Array.from({length:6},(_,i)=>el('option',{value:i+1},String(i+1))));
 const previewText=el('div',{class:'kinetic-sample'},'YOUR WORDS');
 const selected=()=>clipSel.value==='none'?null:choices[Number(clipSel.value)];
 let installed=[],busy=false;
 function setDuration(){const c=selected();if(c)length.value=Math.min(3600,Math.max(.1,c.out-c.in)).toFixed(2);}
 function paintModel(){const item=installed.find(x=>x.id===model.value);modelStatus.textContent=item?.ready?'Speech model installed and ready.':'Selected speech model is not installed. Download once or use pasted lyrics without a model.';}
 async function refreshModels(){const r=await window.snow.offlineModelStatus();if(closed)return;installed=r.speech||[];if(!installed.find(x=>x.id===model.value)?.ready){const ready=installed.find(x=>x.ready&&x.id.endsWith('.en'))||installed.find(x=>x.ready);if(ready)model.value=ready.id;}paintModel();}
 const install=el('button',{type:'button',class:'btn small',onclick:async()=>{if(busy)return;busy=true;go.disabled=true;install.disabled=true;try{stat.textContent='Waiting for your approval to download the free local model…';const result=await window.snow.offlineModelInstall('speech',model.value);if(closed)return;if(result){installed=result.speech||[];paintModel();stat.textContent='Model installed.';}else stat.textContent='Installation cancelled.';}catch(e){stat.textContent=e.message;}finally{busy=false;go.disabled=false;install.disabled=false;}}},'Install selected speech model');
 const modelBox=el('div',{class:'kinetic-model'},model,install,modelStatus);
 function paintMode(){modelBox.hidden=mode.value!=='auto';manual.hidden=mode.value==='auto';length.disabled=mode.value!=='script';manual.placeholder=mode.value==='timed'?'0.5,0.9,READY\n1.0,1.4,GO (source seconds)':'Paste lyrics or type your own words…';}
 function paintSample(){previewText.textContent=manual.value.trim().split(/\s+/).slice(0,Number(grouping.value)).join(' ').toUpperCase()||'YOUR WORDS';}
 clipSel.onchange=setDuration;mode.onchange=paintMode;model.onchange=paintModel;manual.oninput=grouping.onchange=paintSample;
 setDuration();paintMode();paintSample();
 refreshModels().catch(e=>{if(!closed)modelStatus.textContent='Speech model check failed: '+e.message;});
 unsubscribe=window.snow.onTaskProgress?.(e=>{if(closed||!busy)return;if(String(e.task||'').startsWith('transcript:')||e.task==='offline-setup')stat.textContent=(e.stage||'Working locally')+(Number.isFinite(e.p)?' · '+Math.round(e.p*100)+'%':'');});
 const go=el('button',{type:'button',class:'btn primary',onclick:async()=>{
 if(busy)return;busy=true;go.disabled=true;install.disabled=true;
 try{
 if(project!==store.project)throw Error('Project changed. Reopen Typography Studio.');
 if(trackLocked(project,'titles'))throw Error('Unlock the Titles track first.');
 if(trackHidden(project,'titles'))throw Error('Unhide the Titles track using its eye control first.');
 const c=selected(),source=c?{...c}:{start:preview.time,in:0,out:Number(length.value)};
 const shift=Number(offset.value);if(!Number.isFinite(shift)||Math.abs(shift)>30)throw Error('Timing adjustment must be between -30 and 30 seconds.');
 const group=Number(grouping.value),theme=style.value;let words;
 if(mode.value==='auto'){
  if(!c)throw Error('Choose an audio clip on Music, Voice or SFX, or use pasted text.');
  if(!installed.find(x=>x.id===model.value)?.ready){await refreshModels();if(!installed.find(x=>x.id===model.value)?.ready)throw Error('Install a speech model first or switch to pasted text.');}
  const m=store.mediaById(c.mediaId);if(!m||m.offline)throw Error('The audio source is unavailable.');
  stat.textContent='Recognizing words locally…';words=groupRecognizedWords(await window.snow.transcribeMedia(m.path,{model:model.value,language:model.value.endsWith('.en')?'en':'auto'}),group);
 }else if(mode.value==='timed'){
  words=parseTimedWords(manual.value);if(!c){source.out=Math.max(0,...words.map(w=>w.end));}
 }else{
  const duration=Number(length.value);if(!Number.isFinite(duration)||duration<.1||duration>3600)throw Error('Choose a duration between 0.1 and 3,600 seconds.');
  const end=c?Math.min(c.out,c.in+duration):duration;source.out=end;words=scriptWords(manual.value,source.in,end,group);
 }
 if(closed)return;
 if(project!==store.project||c&&![...project.music,...project.voice,...project.sfx].some(x=>x.id===c.id&&x.start===source.start&&x.in===source.in&&(mode.value==='script'?x.out>=source.out:x.out===source.out)))throw Error('Audio clip or project changed. Generate again.');
 const titles=makeKinetic(words,source,theme,shift);if(!titles.length)throw Error('No usable words in the selected time range. Check the duration or timestamps.');
 if(!store.update(p=>p.titles.push(...titles)))throw Error('Could not add titles.');
 store.select({track:'titles',id:titles[0].id});preview.pause();preview.seek(titles[0].start+titles[0].dur/2);toast(titles.length+' editable typography titles added','ok');close(true);
 }catch(e){if(!closed)stat.textContent=String(e.message||e);}finally{busy=false;go.disabled=false;install.disabled=false;}
 }},'Generate typography');
 const label=(name,node)=>el('label',{class:'dj-control'},name,node);
 return el('div',{class:'kinetic-dialog'},el('p',{class:'hint'},'Paste your own words, use exact timestamps, or recognize audio locally. Pasted text is evenly spaced, not automatically matched to singing. Existing titles are preserved.'),label('Input mode',mode),label('Audio source / placement',clipSel),modelBox,manual,el('div',{class:'kinetic-options'},label('Theme',style),label('Duration (seconds)',length),label('Words per title',grouping),label('Timing shift (seconds)',offset)),previewText,go,stat);
 }});}finally{closed=true;unsubscribe?.();}
}
export async function captureDialog({modal,library,preview}){
 let screen,cam,mic,record,output,raf=0,promptRaf=0,timer,closed=false,chunks=[],bytes=0,savePromise;
 const stopTracks=()=>{for(const stream of [screen,cam,mic,output])stream?.getTracks().forEach(t=>t.stop());cancelAnimationFrame(raf);cancelAnimationFrame(promptRaf);promptRaf=0;clearTimeout(timer);};
 try{await modal({title:'Screen & camera recorder',width:720,body:close=>{
  const mode=el('select',{class:'field'},...['Screen','Camera','Screen + camera'].map(x=>el('option',{value:x},x)));
  const micBox=el('input',{type:'checkbox'}),script=el('textarea',{class:'field',rows:4,placeholder:'Optional teleprompter script (not recorded)'});
  const prompt=el('div',{style:{maxHeight:'96px',overflowY:'auto',whiteSpace:'pre-wrap',fontSize:'20px',background:'#111',padding:'8px'}});let last=0;
  const promptSpeed=el('input',{type:'range',min:10,max:100,value:35,'aria-label':'Teleprompter scroll speed'});
  const scrollPrompt=now=>{if(!last)last=now;prompt.scrollTop+=(now-last)*Number(promptSpeed.value)/1000;last=now;promptRaf=requestAnimationFrame(scrollPrompt);};
  const promptToggle=el('button',{class:'btn small',onclick:()=>{if(promptRaf){cancelAnimationFrame(promptRaf);promptRaf=0;last=0;}else{prompt.textContent=script.value;prompt.scrollTop=0;last=0;promptRaf=requestAnimationFrame(scrollPrompt);}}},'Start / pause teleprompter');
  const canvas=el('canvas',{width:1280,height:720,style:{width:'100%',background:'#111'}});
  const stat=el('p',{class:'hint'},'Local recording. Screen picker opens only when you start. Maximum 10 minutes or 256 MB per take.');
  const stop=el('button',{class:'btn',disabled:true,onclick:()=>{if(record?.state==='recording')record.stop();}},'Stop & save');
  const start=el('button',{class:'btn primary',onclick:async()=>{
   start.disabled=true;mode.disabled=true;micBox.disabled=true;try{
    preview.pause();
    if(mode.value!=='Camera')screen=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
    if(closed){stopTracks();return;}
    if(mode.value!=='Screen')cam=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720}},audio:false});
    if(closed){stopTracks();return;}
    if(micBox.checked)mic=await navigator.mediaDevices.getUserMedia({audio:true});
    if(closed){stopTracks();return;}
    const vids=await Promise.all([screen,cam].map(async stream=>{if(!stream)return null;const v=document.createElement('video');v.srcObject=stream;v.muted=true;await v.play();return v;}));
    const g=canvas.getContext('2d');const draw=()=>{g.fillStyle='#000';g.fillRect(0,0,1280,720);const v=vids[0]||vids[1];if(v?.videoWidth){const scale=Math.min(1280/v.videoWidth,720/v.videoHeight),w=v.videoWidth*scale,h=v.videoHeight*scale;g.drawImage(v,(1280-w)/2,(720-h)/2,w,h);}if(vids[0]&&vids[1])g.drawImage(vids[1],940,480,320,220);raf=requestAnimationFrame(draw);};draw();
    output=canvas.captureStream(30);mic?.getAudioTracks().forEach(t=>output.addTrack(t));
    const mime=['video/webm;codecs=vp8,opus','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));
    record=new MediaRecorder(output,mime?{mimeType:mime,videoBitsPerSecond:2500000}:undefined);
    chunks=[];bytes=0;
    record.ondataavailable=ev=>{if(ev.data.size){bytes+=ev.data.size;chunks.push(ev.data);}if(bytes>240*1024*1024&&record.state==='recording')record.stop();};
    record.onstop=()=>{savePromise=(async()=>{stopTracks();if(closed)return;stop.disabled=true;stat.textContent='Saving locally…';try{const blob=new Blob(chunks,{type:record.mimeType});const f=await window.snow.saveVideoRecording(await blob.arrayBuffer());const [m]=await library.importPaths([f]);if(!m)throw Error('Recording saved but import failed.');toast('Recording imported into Media','ok');close(true);}catch(err){stat.textContent=err.message;start.disabled=false;mode.disabled=false;micBox.disabled=false;}})();};
    screen?.getVideoTracks()[0]?.addEventListener('ended',()=>{if(record.state==='recording')record.stop();});
    record.start(1000);timer=setTimeout(()=>{if(record.state==='recording')record.stop();},600000);stop.disabled=false;stat.textContent='Recording locally. Stop to save.';
   }catch(err){stopTracks();stat.textContent=String(err.message||err);start.disabled=false;mode.disabled=false;micBox.disabled=false;}
  }},'Start recording');
  return el('div',{},mode,el('label',{},micBox,' Include microphone'),canvas,script,prompt,el('div',{class:'btn-row'},promptToggle,promptSpeed),el('div',{class:'btn-row'},start,stop),stat);
 }});}finally{closed=true;if(record?.state==='recording')record.stop();stopTracks();}
}
export async function tutorialDialog({modal}){
 const steps=['Create a project or choose a template.','Import clips from your PC.','Drag clips into the Film track or independent film layers.','Add music and narration.','Select a title and drag it in the preview.','Generate kinetic word layers using a local speech model.','Select Export, choose a format, and save locally.'];
 await modal({title:'Quick start · Interactive checklist',width:540,body:el('div',{},...steps.map(x=>el('label',{class:'row'},el('input',{type:'checkbox'}),x)))});
}

export async function visualLibraryDialog({modal,library,preview}){
 const list=await window.snow.visualCatalog();let closed=false,player,busy=false;
 try{await modal({title:'Animated assets · 200 original designs',width:740,body:close=>{
  const type=el('select',{class:'field'},el('option',{value:'background'},'100 animated backgrounds'),el('option',{value:'sticker'},'100 animated stickers'));
  const search=el('input',{class:'field',placeholder:'Search designs'}),stat=el('p',{class:'hint'}),grid=el('div',{style:{maxHeight:'44vh',overflowY:'auto'}});
  player=el('video',{controls:true,loop:true,muted:true,style:{width:'100%',maxHeight:'180px',display:'none'}});
  async function action(item,add){if(busy)return;busy=true;stat.textContent='Rendering '+item.name+' locally…';try{
   const f=await window.snow.visualGenerate(item.id);if(closed)return;
   if(!add){player.src=mediaUrl(f);player.style.display='block';await player.play();stat.textContent='Preview ready';return;}
   const track=item.kind==='sticker'?'overlay':'film';if(trackLocked(store.project,track))throw Error('Unlock '+track+' first.');
   const [m]=await library.importPaths([f]);if(!m||m.status!=='ready')throw Error('Generated asset could not be decoded.');
   m.name=item.name;if(item.kind==='sticker'){m.alpha=true;delete m.proxy;const o=makeOverlay(m,preview.time,'full');o.fadeIn=0;o.fadeOut=0;store.update(p=>p.overlay.push(o));store.select({track:'overlay',id:o.id});}
   else library.addToFilm(m);close(true);
  }catch(err){stat.textContent=String(err.message||err);}finally{busy=false;}}
  function render(){grid.replaceChildren(...list.filter(x=>x.kind===type.value&&x.name.toLowerCase().includes(search.value.toLowerCase())).map(x=>el('div',{class:'row two'},el('span',{},el('span',{style:{display:'inline-block',width:'12px',height:'12px',background:'rgb('+x.rgb.join(',')+')',marginRight:'8px'}}),x.name),el('div',{class:'btn-row'},el('button',{class:'btn small',onclick:()=>action(x,false)},'Preview'),el('button',{class:'btn small',onclick:()=>action(x,true)},'Add')))));}type.onchange=render;search.oninput=render;render();return el('div',{},type,search,player,grid,stat);
 }});}finally{closed=true;player?.pause();}
}
export async function motionLibraryDialog({modal,preview}){
 const list=motionPresets();await modal({title:'100 motion title presets',width:740,body:close=>{
 const q=el('input',{class:'field',placeholder:'Search motion titles'}),grid=el('div',{class:'templates',style:{maxHeight:'52vh',overflowY:'auto'}});
 function render(){grid.replaceChildren(...list.filter(p=>p.name.toLowerCase().includes(q.value.toLowerCase())).map(p=>el('button',{class:'tpl',onclick:()=>{if(trackLocked(store.project,'titles'))return toast('Unlock Titles first','error');const t=titleFromPreset(p,preview.time);store.update(pr=>pr.titles.push(t));store.select({track:'titles',id:t.id});close(true);}},el('div',{class:'tpl-art',style:{background:'#151924',color:p.color}},el('b',{},p.name)),el('small',{},p.anim+' · '+p.size.toFixed(1)+'x'))));}q.oninput=render;render();return el('div',{},q,grid);
 }});
}
export async function transitionLibraryDialog({modal}){
 const clip=store.selected(),index=store.project.film.findIndex(c=>c.id===clip?.id);
 if(index<1)return toast('Select a Film clip other than the first one.','error');
 const list=transitionPresets();await modal({title:'100 transition timing presets',width:700,body:close=>{
 const q=el('input',{class:'field',placeholder:'Find transition or length'}),grid=el('div',{class:'templates',style:{maxHeight:'50vh',overflowY:'auto'}});
 function render(){grid.replaceChildren(...list.filter(p=>p.name.toLowerCase().includes(q.value.toLowerCase())).map(p=>el('button',{class:'btn small',onclick:()=>{if(!store.update(pr=>{const c=pr.film.find(c=>c.id===clip.id);if(c)c.transition={type:p.type,dur:p.dur};}))return;close(true);}},p.name)));}q.oninput=render;render();return el('div',{},el('p',{class:'hint'},'Ten existing transition effects, ten timing variations each.'),q,grid);
 }});
}
