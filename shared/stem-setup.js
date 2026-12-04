'use strict';
const path=require('node:path'),fs=require('node:fs/promises'),{spawn}=require('node:child_process');
const {pythonCommand}=require('../local-ai');
function managedPython(root,platform=process.platform){return path.join(root,platform==='win32'?'Scripts':'bin',platform==='win32'?'python.exe':'python');}
async function chooseStemPython(root){const cmd=managedPython(root);if(process.env.SNOWCUT_AI_PYTHON)return pythonCommand();try{await fs.access(cmd);return {cmd,args:[]};}catch{return pythonCommand();}}
function command(cmd,args,{timeout=120000,onLog=()=>{},env=process.env}={}){
 return new Promise((resolve,reject)=>{
  let proc;try{proc=spawn(cmd,args,{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env});}catch(e){reject(e);return;}
  let log='',settled=false;const timer=setTimeout(()=>{proc.kill();finish(Error('Local setup command timed out.'));},timeout);
  function finish(err){if(settled)return;settled=true;clearTimeout(timer);if(err)reject(err);else resolve(log);}
  const capture=b=>{const s=b.toString();log=(log+s).slice(-12000);onLog(s);};proc.stdout.on('data',capture);proc.stderr.on('data',capture);
  proc.once('error',e=>finish(e));proc.once('close',code=>finish(code===0?null:Error('Python command failed ('+code+'). '+log.slice(-2500))));
 });
}
async function checkStemModel(root){
 const python=await chooseStemPython(root);
 const code="import socket; block=lambda *a,**k: (_ for _ in ()).throw(RuntimeError('Offline check: model not cached')); socket.create_connection=block; socket.socket.connect=block; socket.socket.connect_ex=block; socket.getaddrinfo=block; import torch; from demucs.pretrained import get_model; get_model('htdemucs'); print('SNOWCUT_STEM_READY')";
 try{const log=await command(python.cmd,[...python.args,'-c',code],{timeout:90000,env:{...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1'}});return {ready:log.includes('SNOWCUT_STEM_READY'),detail:'Local four-stem model loaded.'};}catch(e){return {ready:false,detail:String(e.message||e).slice(-1800)};}
}
async function installStemModel(root,onLog=()=>{}){
 if(process.env.SNOWCUT_AI_PYTHON)throw Error('A custom SNOWCUT_AI_PYTHON override is set. Use that environment or remove the override before managed setup.');
 const base=pythonCommand(),exe=managedPython(root);
 const options={timeout:1200000,onLog,env:{...process.env,PIP_DISABLE_PIP_VERSION_CHECK:'1',PYTHONNOUSERSITE:'1'}};
 await fs.mkdir(path.dirname(root),{recursive:true});
 await command(base.cmd,[...base.args,'-m','venv',root],options);
 await command(exe,['-m','pip','install','--index-url','https://download.pytorch.org/whl/cpu','torch==2.5.1','torchaudio==2.5.1'],options);
 await command(exe,['-m','pip','install','demucs==4.0.1','numpy<2'],options);
 await command(exe,['-c',"from demucs.pretrained import get_model; get_model('htdemucs'); print('Model downloaded')"],options);
 return checkStemModel(root);
}
module.exports={managedPython,chooseStemPython,checkStemModel,installStemModel};
