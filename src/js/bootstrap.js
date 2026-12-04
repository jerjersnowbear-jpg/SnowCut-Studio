// Keep initialization failures visible even when a module cannot load.
(async function boot(){
 const host=document.createElement('section');host.id='startupStatus';host.setAttribute('role','status');
 const title=document.createElement('h2');title.textContent='Starting SnowCut Studio…';
 const detail=document.createElement('p');detail.textContent='Loading the local editor and audio workspaces.';
 host.append(title,detail);document.body.append(host);
 let done=false;
 function fail(error){
  if(done)return;done=true;clearTimeout(timer);
  host.id='startupFailure';host.setAttribute('role','alert');
  title.textContent='SnowCut could not start';
  detail.textContent='Your project files were not changed by this startup check. Press F12 for diagnostics or copy the message below. Reinstall the latest working build if necessary.';
  const msg=document.createElement('pre');msg.textContent=String(error?.message||error||'Unknown startup error');host.append(msg);
  const actions=document.createElement('div');actions.className='btn-row';
  const retry=document.createElement('button');retry.className='btn primary';retry.textContent='Retry startup';retry.onclick=()=>location.reload();
  const copy=document.createElement('button');copy.className='btn';copy.textContent='Copy diagnostic';copy.onclick=async()=>{try{await window.snow.copyText(msg.textContent);copy.textContent='Copied';}catch{copy.textContent='Copy unavailable';}};
  actions.append(retry,copy);host.append(actions);console.error('SnowCut startup:',error);
 }
 const timer=setTimeout(()=>fail('Editor initialization timed out after 45 seconds.'),45000);
 try{await import('./app.js');if(!window.__snowcut)throw Error('Editor initialization did not finish.');if(!done){done=true;clearTimeout(timer);host.remove();}}catch(error){fail(error);}
})();
