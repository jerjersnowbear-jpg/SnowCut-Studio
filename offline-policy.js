'use strict';
function localProtocol(url){
  try{return ['snowcut:','file:','data:','blob:','about:','devtools:'].includes(new URL(url).protocol);}catch{return false;}
}
function modelHost(url){
  try{const u=new URL(url),h=u.hostname;return u.protocol==='https:'&&!u.username&&!u.password&&(h==='github.com'||h==='githubusercontent.com'||h.endsWith('.githubusercontent.com')||h==='huggingface.co'||h.endsWith('.huggingface.co')||h==='hf.co'||h.endsWith('.hf.co'));}catch{return false;}
}
function modelSource(url){
  if(!modelHost(url))return false;
  const u=new URL(url);
  return (u.hostname==='github.com'&&/^\/(?:ggml-org\/whisper\.cpp|rhasspy\/piper)\/releases\/download\/[^/]+\/[^/]+\.zip$/.test(u.pathname))||(u.hostname==='huggingface.co'&&(/^\/ggerganov\/whisper\.cpp\/resolve\/main\/ggml-(?:base|small)(?:\.en)?\.bin$/.test(u.pathname)||/^\/rhasspy\/piper-voices\/resolve\/v1\.0\.0\/[A-Za-z0-9_/-]+\.onnx(?:\.json)?$/.test(u.pathname)));
}
module.exports={localProtocol,modelHost,modelSource};
