import {el,toast,clamp,fmtTime} from './util.js';
import {store,projectDuration,trackSettings} from './store.js';
import {MODES,THEMES,DEFAULT_KEYS,normalizeKey,validShortcut,layoutBounds,matchesCommand} from './workspace-layout.js';
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function write(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
export function installWorkspace({preview,inspector,timeline,scopes,modal,commands,actions}){
 const root=document.documentElement,nav=document.querySelector('#workspaceModes'),tools=document.querySelector('#workspaceUtilities');
 let mode=MODES.find(x=>x.id===read('snowcut.workspace','edit'))||MODES[0],theme=read('snowcut.theme','graphite');
 let sizes=read('snowcut.panelSizes',{});if(!sizes||typeof sizes!=='object')sizes={};
 let keys={...DEFAULT_KEYS,...read('snowcut.keys',{})};
 let focus=false;
 function applyTheme(t){theme=THEMES.includes(t)?t:'graphite';root.dataset.theme=theme;write('snowcut.theme',theme);timeline.render();}
 function applySize(){const pref=sizes[mode.id]||mode,b=layoutBounds(innerWidth,pref.left,pref.right);root.style.setProperty('--library-w',b.left+'px');root.style.setProperty('--inspector-w',b.right+'px');}
 function setMode(id,{initial=false}={}){
  mode=MODES.find(x=>x.id===id)||MODES[0];root.dataset.workspace=mode.id;
  nav.querySelectorAll('button').forEach(b=>{const on=b.dataset.mode===mode.id;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));});
  applySize();root.style.setProperty('--tl-h',Math.round(clamp(innerHeight*mode.timeline,220,innerHeight*.58))+'px');
  inspector.show(mode.tab);scopes.toggle(mode.id==='color');write('snowcut.workspace',mode.id);preview.layout();
  shortcuts.replaceChildren(...commands.filter(x=>x.workspace===mode.id).map(x=>el('button',{class:'btn small ghost',onclick:()=>x.run()},x.name)));
 }
 for(const x of MODES)nav.append(el('button',{'data-mode':x.id,'aria-pressed':'false',class:'workspace-mode',onclick:()=>setMode(x.id)},x.name));
 function focusMode(){focus=!focus;root.classList.toggle('focus-preview',focus);focusBtn.textContent=focus?'Restore panels':'Focus preview';focusBtn.setAttribute('aria-pressed',String(focus));preview.layout();}
 const themeSel=el('select',{class:'studio-select','aria-label':'Appearance'},...THEMES.map(t=>el('option',{value:t},({graphite:'Graphite',oled:'OLED black',light:'Light'})[t])));
 themeSel.value=THEMES.includes(theme)?theme:'graphite';themeSel.onchange=()=>applyTheme(themeSel.value);
 const focusBtn=el('button',{class:'btn small ghost','aria-pressed':'false',onclick:focusMode},'Focus preview');
 const cmdBtn=el('button',{class:'btn small ghost',title:'Search all studio commands',onclick:()=>palette()},'Search commands');
 tools.append(cmdBtn,focusBtn,themeSel);
 const shortcuts=el('div',{class:'workspace-shortcuts','aria-label':'Workspace tools'});document.querySelector('#studioNav').append(shortcuts);
 for(const [id,side] of [['leftDivider','left'],['rightDivider','right']]){
  const divider=document.getElementById(id);
  const resize=value=>{const current=sizes[mode.id]||mode,b=layoutBounds(innerWidth,side==='left'?value:current.left,side==='right'?value:current.right);sizes[mode.id]=b;applySize();write('snowcut.panelSizes',sizes);};
  divider.onpointerdown=e=>{e.preventDefault();divider.setPointerCapture(e.pointerId);};
  divider.onpointermove=e=>{if(!divider.hasPointerCapture(e.pointerId))return;resize(side==='left'?e.clientX:innerWidth-e.clientX);};
  divider.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();e.stopPropagation();const b=layoutBounds(innerWidth,(sizes[mode.id]||mode).left,(sizes[mode.id]||mode).right);resize(b[side]+(e.key==='ArrowRight'?1:-1)*(side==='left'?1:-1)*16);};
  divider.ondblclick=()=>{delete sizes[mode.id];applySize();write('snowcut.panelSizes',sizes);};
 }
 window.addEventListener('resize',applySize);
 const all=()=>[...commands,...MODES.map(x=>({name:'Workspace: '+x.name,group:'Workspaces',run:()=>setMode(x.id)})),{name:'Focus preview / restore panels',group:'View',run:focusMode},{name:'Reset workspace panel sizes',group:'View',run:()=>{sizes={};write('snowcut.panelSizes',sizes);applySize();}},{name:'Keyboard shortcut settings',group:'Settings',run:shortcutDialog},{name:'Audio mixing console',group:'Audio',run:()=>mixerDialog({modal,preview})}];
 async function palette(){
  let filtered=[],active=0;
  const selected=await modal({title:'Command search',width:660,body:close=>{
   const input=el('input',{class:'field command-input',type:'search',placeholder:'Find a tool, workspace or action…','aria-label':'Search commands'});
   const list=el('div',{class:'command-results',role:'listbox'});
   function paint(reset=true){if(reset){filtered=all().filter(x=>matchesCommand(x,input.value));active=0;}
    list.replaceChildren(...filtered.map((x,j)=>el('button',{class:'command-row'+(j===active?' active':''),role:'option','aria-selected':String(j===active),onclick:()=>close(x)},el('span',{},x.name),el('small',{},x.group))));
    if(!filtered.length)list.append(el('p',{class:'hint'},'No matching commands.'));else list.children[active]?.scrollIntoView({block:'nearest'});
   }
   input.oninput=()=>paint();input.onkeydown=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();active=clamp(active+(e.key==='ArrowDown'?1:-1),0,Math.max(0,filtered.length-1));paint(false);}else if(e.key==='Enter'&&filtered[active]){e.preventDefault();close(filtered[active]);}};
   paint();requestAnimationFrame(()=>input.focus());return el('div',{},input,list,el('p',{class:'hint'},'Up / Down to select · Enter to run · Escape to close'));
  }});
  if(selected)try{await selected.run();}catch(err){toast(String(err.message||err),'error');}
 }
 async function shortcutDialog(){
  const draft={...keys};await modal({title:'Keyboard shortcuts',width:570,body:close=>{
   const list=el('div'),stat=el('p',{class:'hint',role:'status'});
   function paint(){list.replaceChildren(...Object.entries(DEFAULT_KEYS).map(([id,def])=>{
    const input=el('input',{class:'field',value:draft[id]||def,'aria-label':'Shortcut for '+id,readonly:true});
    input.onkeydown=e=>{if(e.key==='Tab'||e.key==='Escape')return;e.preventDefault();e.stopPropagation();const chord=normalizeKey(e);if(!validShortcut(chord)){stat.textContent='Choose a letter, number, function key or Space.';return;}if(Object.entries(draft).some(([k,v])=>k!==id&&v===chord)){stat.textContent='Already assigned.';return;}if(['Ctrl+S','Ctrl+O','Ctrl+Z','Ctrl+Y','Ctrl+C','Ctrl+V','Ctrl+A','Ctrl+D','Ctrl+Shift+Z','J','K','L','F'].includes(chord)){stat.textContent='Reserved editing shortcut.';return;}draft[id]=chord;input.value=chord;stat.textContent='Shortcut updated.';};
    return el('div',{class:'row two'},el('label',{},id),input);
   }));}
   paint();return el('div',{},el('p',{class:'hint'},'Focus a field and press a new shortcut. Seven commands are customizable.'),list,stat,el('div',{class:'btn-row'},el('button',{class:'btn',onclick:()=>{Object.assign(draft,DEFAULT_KEYS);paint();}},'Restore defaults'),el('button',{class:'btn primary',onclick:()=>{keys={...draft};write('snowcut.keys',keys);close(true);}},'Save shortcuts')));
  }});
 }
 const runs={commands:palette,split:actions.split,marker:actions.marker,play:()=>preview.toggle(),fit:()=>timeline.fit(),import:actions.import,export:actions.export};
 function handleKey(e){
  if(document.querySelector('#modalHost')?.children.length)return false;
  if(document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return false;
  if(e.defaultPrevented)return false;
  const chord=normalizeKey(e),id=Object.keys(runs).find(k=>keys[k]===chord);
  if(id){e.preventDefault();if(!e.repeat)runs[id]?.();return true;}
  if(Object.values(DEFAULT_KEYS).includes(chord)&&!Object.values(keys).includes(chord)){e.preventDefault();return true;}
  return false;
 }
 function status(){const p=store.project;document.querySelector('#statusProject').textContent=p.aspect+' · '+p.fps+' fps · '+fmtTime(projectDuration(p));document.querySelector('#statusMedia').textContent=store.media.length+' media';document.querySelector('#statusSelection').textContent=store.selection?'Selected: '+store.selection.track:'No selection';}
 store.on(status);status();applyTheme(theme);setMode(mode.id,{initial:true});return {handleKey,palette,setMode,mixer:()=>mixerDialog({modal,preview}),shortcutDialog};
}
export async function mixerDialog({modal,preview}){
 let raf=0;
 try{await modal({title:'Audio mixing console',width:720,body:()=>{
  const specs=[['film','Clip sound','clipVolume'],['voice','Voice','voiceVolume'],['music','Music','musicVolume'],['sfx','Sound FX','sfxVolume']];
  const strips=specs.map(([track,name,prop])=>{
   const val=el('output');const gain=el('input',{type:'range',min:0,max:2,step:.01,'aria-label':name+' volume',class:'mixer-fader'});gain.value=store.project.audio[prop]??1;
   const paint=()=>{const v=Number(gain.value);val.textContent=v===0?'−∞ dB':(20*Math.log10(v)).toFixed(1)+' dB';};paint();
   gain.oninput=()=>{store.update(p=>p.audio[prop]=Number(gain.value),{merge:'mixer-'+prop});paint();};
   const toggle=key=>{const b=el('button',{class:'btn small',title:key+' '+name},key==='mute'?'M':'S');const draw=()=>{const on=!!trackSettings(store.project,track)[key];b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));};draw();b.onclick=()=>{store.update(p=>{p.trackSettings||={};p.trackSettings[track]={...p.trackSettings[track],[key]:!trackSettings(p,track)[key]};});draw();};return b;};
   return el('div',{class:'mixer-strip'},el('strong',{},name),val,gain,el('div',{class:'btn-row'},toggle('mute'),toggle('solo')));
  });
  const meter=el('canvas',{width:100,height:220,class:'master-meter','aria-label':'Stereo master output levels'});
  function draw(){const g=meter.getContext('2d');g.fillStyle='#0b1118';g.fillRect(0,0,100,220);for(const [j,v] of [preview.levels.l,preview.levels.r].entries()){const h=clamp((v+60)/60,0,1)*174;g.fillStyle='#243748';g.fillRect(18+j*38,15,20,174);g.fillStyle=v>-3?'#ff716b':v>-12?'#ffcf75':'#54d9b4';g.fillRect(18+j*38,189-h,20,h);g.fillStyle='#e6eef8';g.font='12px sans-serif';g.fillText(j?'R':'L',23+j*38,207);}raf=requestAnimationFrame(draw);}draw();
  return el('div',{},el('div',{class:'mixer-console'},...strips,el('div',{class:'mixer-strip'},el('strong',{},'Master output'),meter,el('button',{class:'btn small',onclick:()=>preview.toggle()},'Play / pause'))),el('p',{class:'hint'},'Live stereo master meter. Track gain, mute and solo change the project. Per-clip EQ, compression and pan remain in Clip properties.'));
 }});}finally{cancelAnimationFrame(raf);}
}
