// Optional local AI process bridge. No shell, no arbitrary commands, no uploads.
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

function pythonCommand(platform=process.platform, env=process.env) {
  return env.SNOWCUT_AI_PYTHON ? {cmd:env.SNOWCUT_AI_PYTHON,args:[]} :
    platform==='win32' ? {cmd:'py',args:['-3.11']} : {cmd:'python3',args:[]};
}
function createAiRunner({root,script,ffmpeg,kindOf,spawnImpl=spawn,python=pythonCommand()}) {
  let busy = false, active = null;
  function cancel() { if(active){ active.kill(); return true; } return false; }
  async function execute(args,onProgress) {
    return new Promise((resolve,reject)=>{
      let proc;
      try{proc=spawnImpl(python.cmd,[...python.args,script,...args],{windowsHide:true,stdio:['ignore','pipe','pipe'],shell:false});}
      catch(e){reject(e);return;}
      active=proc;
      let log='', buf='';
      const capture=d=>{log=(log+d.toString()).slice(-12000);};
      proc.stderr.on('data',capture);
      proc.stdout.on('data',d=>{
        capture(d);buf=(buf+d.toString()).slice(-8192);
        let ix;while((ix=buf.indexOf('\n'))>=0){const line=buf.slice(0,ix);buf=buf.slice(ix+1);
          const p=/^PROGRESS ([0-9.]+)$/.exec(line.trim());if(p)onProgress?.(Math.max(0,Math.min(1,Number(p[1]))));}
      });
      proc.once('error',e=>reject(Error('Local AI Python could not start. Install Python 3.11 and the optional model packages. '+e.message)));
      proc.once('close',(code,signal)=>code===0?resolve():reject(Error(signal?'Local AI job cancelled.':'Local AI processing failed. Install the optional packages and cached model weights separately (see LOCAL-AI.md). No cloud fallback.\n'+log)));
    });
  }
  async function run(action,file,onProgress,model=null) {
    if(busy)throw Error('Another local AI job is running.');
    if(!['cutout','stems','upscale'].includes(action)||typeof file!=='string'||!path.isAbsolute(file))throw Error('Invalid local media request.');
    const kind=kindOf(file);
    if(action==='cutout'&&!['video','image'].includes(kind))throw Error('Choose an image or video.');
    if(action==='stems'&&!['audio','video'].includes(kind))throw Error('Choose an audio or video file.');
    if(action==='upscale'&&(kind!=='video'||typeof model!=='string'||!path.isAbsolute(model)||path.extname(model).toLowerCase()!=='.pb'))throw Error('Select a video and a local FSRCNN x2 .pb model.');
    busy=true;let folder=null;
    try {
      const stat=await fs.stat(file);if(!stat.isFile())throw Error('Input must be a file.');
      await fs.mkdir(root,{recursive:true});
      folder=path.join(root,randomUUID());await fs.mkdir(folder);
      const output=action==='stems'?folder:path.join(folder,action==='upscale'?'upscaled.mp4':kind==='image'?'cutout.png':'cutout.webm');
      await execute([action,'--input',file,'--output',output,'--ffmpeg',ffmpeg,'--kind',kind==='video'?'video':'image',...(action==='upscale'?['--model',model]:[])],onProgress);
      const files=action==='stems'?['vocals','drums','bass','other'].map(n=>path.join(folder,'htdemucs','source',n+'.wav')):[output];
      for(const f of files){const st=await fs.stat(f);if(!st.isFile()||st.size===0)throw Error('Model returned no usable output.');}
      return {files,alpha:action==='cutout',video:kind==='video'&&action==='cutout'};
    }catch(e){if(folder)await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});throw e;}
    finally{busy=false;active=null;}
  }
  return {run,cancel};
}
module.exports={createAiRunner,pythonCommand};
