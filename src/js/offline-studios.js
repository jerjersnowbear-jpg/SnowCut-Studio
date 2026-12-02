import {store,trackLocked,makeAudioClip,makeSfxClip,makeOverlay,makeFilmClip} from './store.js';
import {el,toast,mediaUrl} from './util.js';
import {KINETIC_STYLES,makeKinetic,parseTimedWords} from './kinetic.js';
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
 const choices=[...store.project.music,...store.project.voice].filter(x=>store.mediaById(x.mediaId)?.status==='ready');
 if(!choices.length)return toast('Add a song to Music or a voice clip first.','error');
 const project=store.project;await modal({title:'Kinetic typography · Offline lyrics',width:690,body:close=>{
 const clipSel=el('select',{class:'field'},...choices.map((c,j)=>el('option',{value:String(j)},store.mediaById(c.mediaId).name+' @ '+c.start.toFixed(1)+'s')));
 const style=el('select',{class:'field'},...KINETIC_STYLES.map(x=>el('option',{value:x},x)));
 const manual=el('textarea',{class:'field',rows:6,placeholder:'Optional manual timing: start,end,word (source seconds)\n0.5,0.9,READY\n1.0,1.4,GO'});
 const offset=el('input',{class:'field',type:'number',step:.05,value:0,min:-30,max:30});
 const stat=el('p',{class:'hint'});let busy=false;
 const go=el('button',{class:'btn primary',onclick:async()=>{
 if(busy)return;busy=true;go.disabled=true;try{
 if(trackLocked(store.project,'titles'))throw Error('Unlock Titles first.');
 const c=choices[Number(clipSel.value)],m=store.mediaById(c.mediaId);stat.textContent='Preparing words locally…';
 const words=manual.value.trim()?parseTimedWords(manual.value):await window.snow.transcribeMedia(m.path,{model:'small.en',language:'en'});
 if(project!==store.project)throw Error('Project changed during transcription.');
 const titles=makeKinetic(words,c,style.value,Number(offset.value)||0);if(!titles.length)throw Error('No usable words in the selected clip.');
 if(!store.update(p=>p.titles.push(...titles)))throw Error('Could not add titles.');
 store.select({track:'titles',id:titles[0].id});preview.seek(titles[0].start);toast(titles.length+' editable word titles added','ok');close(true);
 }catch(err){stat.textContent=String(err.message||err);}finally{busy=false;go.disabled=false;}
 }},'Generate word layers');
 return el('div',{},el('p',{class:'hint'},'Uses installed Whisper Small English locally. Song transcription is approximate; for best accuracy isolate vocals or enter exact word timestamps. Existing titles are preserved.'),el('label',{},'Song / voice'),clipSel,el('label',{},'Animation theme'),style,el('label',{},'Timing adjustment (seconds)'),offset,manual,go,stat);
 }});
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
