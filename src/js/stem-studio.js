import {store,makeAudioClip,makeMarker,trackLocked} from './store.js';
import {el,mediaUrl,fmtTime,toast} from './util.js';
const names=['Vocals','Drums','Bass','Other instruments'];
const modes={'original':'All original stems','instrumental':'Instrumental only','vocals':'Vocals only','no-bass':'Remove bass','cinematic':'Cinematic build','vocal-swap':'Vocal swap: B vocals + A instrumental','bass-swap':'Bass swap','drum-swap':'Drum swap','hype':'Hype switch','blend':'Full stem blend'};
export async function stemStudio({modal,library,preview}){
 preview.pause();const project=store.project,placement=preview.time;
 let closed=false,busy=false,files=[],rows=[],revision=0,rendered=null,renderedRows=[],player=null,sources=[],buttons=[];
 const status=el('p',{role:'status',class:'hint'},'Prepare one or two songs, generate a preset, then customize the stem segments.');
 const report=t=>status.textContent=String(t);
 const btn=(label,fn,primary=false)=>el('button',{type:'button',class:'btn small'+(primary?' primary':''),onclick:()=>Promise.resolve().then(()=>{if(!busy&&!closed)return fn();}).catch(e=>report(e.message||e))},label);
 const field=(label,value,min,max,step=.01)=>el('input',{type:'number',class:'field',value,min,max,step,'aria-label':label,title:label});
 const wrap=(label,input)=>el('label',{class:'dj-control'},label,input);
 const target=field('Target BPM',120,40,240,.1),length=field('Length seconds',30,2,300),cut=field('Split time seconds',10,0,300);
 const select=(label,options)=>el('select',{class:'field','aria-label':label},...Object.entries(options).map(([v,n])=>el('option',{value:v},n)));
 const preset=select('Preset',modes),format=select('Export format',{wav:'24-bit WAV',flac:'24-bit FLAC'}),loud=select('Mastering',{off:'Mastering off','-11':'-11 LUFS','-14':'-14 LUFS','-16':'-16 LUFS','-23':'-23 LUFS'});loud.value='-14';
 const timeline=el('div',{class:'stempro-timeline'}),table=el('div',{class:'stempro-table'}),previewTime=el('output',{},'00:00'),previewSeek=el('input',{type:'range',min:0,max:1,step:.01,value:0,'aria-label':'Preview position'});
 previewSeek.oninput=()=>{if(player&&Number.isFinite(player.duration))player.currentTime=Number(previewSeek.value);};
 const candidates=()=>store.media.filter(m=>m.kind==='audio'&&m.status==='ready'&&!m.offline);
 function refresh(){for(const s of sources){const v=s.select.value;s.select.replaceChildren(el('option',{value:''},'Choose local audio…'),...candidates().map(m=>el('option',{value:m.id},m.name)));s.select.value=v;}}
 function stop(){if(player){player.pause();player.removeAttribute('src');player.load();player=null;}previewSeek.value=0;previewTime.textContent='00:00';}
 function invalidate(){revision++;rendered=null;renderedRows=[];stop();}
 function clearPlan(){files=[];rows=[];invalidate();display();}
 const label=i=>(i<4?'A':'B')+' · '+names[i%4];
 function draw(){
  timeline.replaceChildren();const end=Math.max(1,...rows.map(r=>Number.isFinite(r.start+r.duration)?r.start+r.duration:0));
  timeline.append(el('div',{class:'stempro-axis'},...Array.from({length:6},(_,i)=>el('span',{},fmtTime(i*end/5)))));
  for(let i=0;i<files.length;i++){const rail=el('div',{class:'stempro-rail'}),lane=el('div',{class:'stempro-lane'},el('strong',{},label(i)),rail);
   rows.forEach(r=>{if(r.source!==i||!Number.isFinite(r.start+r.duration))return;const block=el('button',{type:'button',class:'stempro-block s'+i%4,style:{left:100*r.start/end+'%',width:100*r.duration/end+'%',opacity:r.gain===0?.28:1},title:'Drag to move'},fmtTime(r.duration));let x=0,initial=0;
    block.onpointerdown=e=>{if(busy)return;x=e.clientX;initial=r.start;block.setPointerCapture(e.pointerId);};
    block.onpointerup=e=>{if(busy||!block.hasPointerCapture(e.pointerId))return;const dx=e.clientX-x;if(Math.abs(dx)>3){r.start=Math.round(Math.max(0,Math.min(300-r.duration,initial+dx/Math.max(1,rail.clientWidth)*end))*1000)/1000;invalidate();display();}};rail.append(block);});timeline.append(lane);
  }
 }
 function display(){draw();table.replaceChildren();if(!rows.length)return;
  table.append(el('div',{class:'stempro-row'},...['Stem','Start s','Length s','Cue s','Tempo','Pitch st','Gain','Pan','Fade in','Fade out','Actions'].map(h=>el('small',{},h))));
  rows.forEach((r,i)=>{const source=el('select',{class:'field','aria-label':'Stem'},...files.map((_,j)=>el('option',{value:j,selected:r.source===j},label(j))));source.onchange=()=>{r.source=Number(source.value);invalidate();draw();};
   const fields=[['start',0,300,.01],['duration',.1,300,.01],['offset',0,900,.01],['tempo',.5,2,.001],['pitch',-12,12,1],['gain',0,2,.01],['pan',-1,1,.01],['fadeIn',0,150,.01],['fadeOut',0,150,.01]].map(([k,min,max,step])=>{const f=field(k,Number((r[k]??0).toFixed(4)),min,max,step);f.onchange=()=>{r[k]=f.valueAsNumber;invalidate();draw();};return f;});
   const split=btn('Split',async()=>{if(rows.length>=64)throw Error('Maximum 64 segments.');const rev=revision,pair=await window.snow.djStemSplit({...r},cut.valueAsNumber);if(closed||rev!==revision)return;rows.splice(i,1,...pair);invalidate();display();});
   const mute=btn(r.gain===0?'Unmute':'Mute',()=>{r.gain=r.gain===0?.8:0;invalidate();display();}),clone=btn('Copy',()=>{if(rows.length>=64)throw Error('Maximum 64 segments.');rows.splice(i+1,0,{...r});invalidate();display();}),del=btn('Delete',()=>{rows.splice(i,1);invalidate();display();});
   table.append(el('div',{class:'stempro-row'},source,...fields,el('div',{class:'btn-row'},split,mute,clone,del)));
  });
 }
 async function guard(fn){if(busy||closed)return;busy=true;buttons.forEach(b=>b.disabled=true);try{await fn();}finally{busy=false;buttons.forEach(b=>b.disabled=false);}}
 function source(i){
  const s={select:el('select',{class:'field','aria-label':'Song '+(i+1)}),bpm:field('Source BPM',120,20,300,.1),cue:field('Source cue seconds',0,0,900),files:null,info:el('p',{class:'hint'},'Not prepared')};
  const selected=()=>candidates().find(m=>m.id===s.select.value);
  s.select.onchange=()=>{s.files=null;s.cue.value=0;s.bpm.value=selected()?.bpm||120;s.info.textContent='Prepare to separate';clearPlan();};
  const imp=btn('Import',()=>guard(async()=>{const path=await window.snow.pickFile('Choose local song',['mp3','wav','flac','m4a','aac','ogg','opus','wma']);if(!path||closed||store.project!==project)return;const [m]=await library.importPaths([path]);if(closed||store.project!==project)return;refresh();if(m?.status!=='ready'||m.kind!=='audio')throw Error('Audio import failed.');s.select.value=m.id;s.select.dispatchEvent(new Event('change'));}));
  const prep=btn('Prepare stems',()=>guard(async()=>{const m=selected();if(!m)throw Error('Choose a song first.');report('Preparing '+m.name+' locally…');const r=await window.snow.djStems(m.path);if(closed||selected()!==m||store.project!==project)return;s.files=r.files.slice(0,4);s.info.textContent='Four stems ready';clearPlan();report('Song '+(i+1)+' prepared. Generate a preset.');}),true);
  const analysis=btn('Analyze BPM',()=>guard(async()=>{const m=selected();if(!m)throw Error('Choose a song first.');const r=await window.snow.djAnalyze(m.path);if(closed||selected()!==m)return;if(r.bpm){s.bpm.value=r.bpm;if(i===0)target.value=r.bpm;}if(r.beats?.length)s.cue.value=r.beats[0].toFixed(3);report('Estimated BPM and first beat updated; verify by ear.');}));
  s.get=()=>{const m=selected();return m&&s.files?{duration:m.duration,bpm:s.bpm.valueAsNumber,cue:s.cue.valueAsNumber}:null;};
  s.view=el('section',{class:'dj-deck'},el('h4',{},'SONG '+(i===0?'A':'B')),s.select,el('div',{class:'btn-row'},imp,prep,analysis),wrap('BPM',s.bpm),wrap('Cue (seconds)',s.cue),s.info);sources.push(s);buttons.push(imp,prep,analysis);
 }
 source(0);source(1);refresh();
 const checkModel=btn('Check local AI model',()=>guard(async()=>{report('Checking Python and cached model offline…');const r=await window.snow.djModelStatus();if(!closed)report(r.ready?'Local stem engine ready.':('Model not ready: '+r.detail));}));
 const setupModel=btn('Install local AI model',()=>guard(async()=>{report('One-time setup may download several GB. No source audio is sent.');const r=await window.snow.djModelSetup();if(!closed)report(r?r.ready?'Local model installed and loaded successfully.':'Setup completed but model check failed: '+r.detail:'Setup cancelled.');}));
 const cancel=el('button',{type:'button',class:'btn small',onclick:async()=>{try{const r=await window.snow.localAiCancel();report(r?'Separation cancellation requested.':'No cancellable separation running.');}catch(e){report(e.message);}}},'Cancel separation');
 const generate=btn('Generate stem arrangement',()=>guard(async()=>{const a=sources[0].get(),b=sources[1].get();if(!a)throw Error('Prepare Song A first.');const rev=revision,plan=await window.snow.djStemPlan(preset.value,target.valueAsNumber,length.valueAsNumber,b?[a,b]:[a]);if(closed||rev!==revision)return;files=[...sources[0].files,...(b?sources[1].files:[])];rows=plan;invalidate();display();report('Arrangement generated. Split and mute segments to automate instruments.');}),true);
 const add=btn('Add segment',()=>{if(!files.length||rows.length>=64)throw Error('Generate a plan first (maximum 64 segments).');rows.push({source:0,start:0,duration:2,offset:0,tempo:1,pitch:0,gain:.8,pan:0,fadeIn:.02,fadeOut:.02});invalidate();display();});
 const render=btn('Render & listen',()=>guard(async()=>{if(!files.length||!rows.some(r=>r.gain>0))throw Error('Choose at least one audible segment.');stop();rendered=null;const rev=revision,plan=rows.map(r=>({...r}));report('Rendering local multistem mix…');const path=await window.snow.djRender({files:[...files],rows:plan,format:format.value,target:loud.value==='off'?null:Number(loud.value)});if(closed)return;if(rev!==revision){report('Saved an earlier revision; render again.');return;}rendered=path;renderedRows=plan;player=new Audio(mediaUrl(path));player.ontimeupdate=()=>{if(!player)return;previewSeek.max=Number.isFinite(player.duration)?player.duration:1;previewSeek.value=player.currentTime;previewTime.textContent=fmtTime(player.currentTime)+' / '+fmtTime(player.duration);};await player.play().catch(()=>{});report('Mix saved: '+path);}),true);
 const listen=btn('Play / pause',async()=>{if(!player)throw Error('Render first.');if(player.paused)await player.play();else player.pause();});
 const insert=btn('Add mix + markers to Music',()=>guard(async()=>{if(!rendered||store.project!==project||trackLocked(project,'music'))throw Error('Render first and unlock Music.');const path=rendered,plan=renderedRows.map(r=>({...r})),rev=revision;const [m]=await library.importPaths([path]);if(closed||store.project!==project||rev!==revision||m?.status!=='ready')throw Error('Mix changed or import failed.');const c=makeAudioClip(m,placement);c.fadeIn=0;c.fadeOut=0;if(!store.update(p=>{p.music.push(c);p.markers||=[];for(const t of [...new Set(plan.flatMap(r=>[r.start,r.start+r.duration]))])if(t<m.duration&&!p.markers.some(k=>Math.abs(k.t-placement-t)<.025))p.markers.push(makeMarker(placement+t,'Stem arrangement change'));}))throw Error('Timeline locked.');store.select({track:'music',id:c.id});refresh();toast('Stem mix and transition markers added.','ok');}),true);
 const save=btn('Save session',()=>guard(async()=>{if(!rows.length)throw Error('Generate a session first.');await window.snow.saveText('Stem Studio Pro',JSON.stringify({schema:'snowcut-stem-pro-1',files,rows,bpm:target.valueAsNumber},null,2),'json');}));
 const open=btn('Open session',()=>guard(async()=>{const s=await window.snow.djOpenReconstruction();if(!s||closed)return;if(!window.confirm('Open saved arrangement referencing local stem files?'))return;files=s.files;rows=s.rows;target.value=s.bpm;invalidate();display();report('Session restored. Separated files must still be available.');}));
 buttons.push(checkModel,setupModel,generate,add,render,listen,insert,save,open);format.onchange=loud.onchange=()=>invalidate();
 try{await modal({title:'SnowCut Stem Studio Pro · Offline',width:1200,body:()=>el('div',{class:'dj-studio'},el('div',{class:'btn-row'},checkModel,setupModel,cancel),el('div',{class:'dj-decks'},...sources.map(s=>s.view)),el('div',{class:'dj-master'},wrap('Target BPM',target),wrap('Mix length seconds',length),wrap('Preset',preset),wrap('Split position seconds',cut),el('div',{class:'btn-row'},generate,add)),timeline,table,el('div',{class:'btn-row'},format,loud,render,listen,insert,save,open),previewSeek,previewTime,status,el('p',{class:'hint'},'Split at the chosen time, mute or delete a segment, drag it to move, or set gain/fades/pan. Tempo and cue alignment are estimates; adjust by ear. Maximum five minutes and 64 segments. Source files unchanged.'))});}finally{closed=true;stop();}
}
