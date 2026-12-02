'use strict';
const assert=require('node:assert/strict');
const os=require('node:os'),path=require('node:path'),fs=require('node:fs/promises');
const {localProtocol,modelHost,modelSource}=require('../offline-policy');
const svc=require('../services'),s2=require('../services2');
(async()=>{
 let calls=0;
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'snowcut-offline-'));
 const deny=()=>{calls++;throw Error('Network should not be used');};
 const ctx={app:{getPath:()=>root},net:{fetch:deny},fetch:deny,modelFetch:deny,offlineOnly:true};
 svc.init(ctx);s2.init(ctx);
 try{
  assert.equal(localProtocol('snowcut://app/index.html'),true);
  assert.equal(localProtocol('https://example.com/'),false);
  assert.equal(localProtocol('wss://example.com/'),false);
  assert.equal(modelHost('https://github.com.evil.test/'),false);
  assert.equal(modelHost('http://huggingface.co/'),false);
  assert.equal(modelSource('https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip'),true);
  assert.equal(modelSource('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin'),true);
  assert.equal(modelSource('https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/amy/medium/en_US-amy-medium.onnx.json'),true);
  assert.equal(modelSource('https://github.com/other/project/releases/download/v1/a.zip'),false);
  assert.equal(modelSource('https://api.elevenlabs.io/v1/voices'),false);
  await assert.rejects(svc.listVoices('elevenlabs'),/disabled/);
  await assert.rejects(svc.speak({engine:'elevenlabs',voice:'x',text:'test'}),/disabled/);
  await assert.rejects(svc.speak({engine:'piper',text:'test'}),/not installed/);
  await assert.rejects(svc.transcribe('missing.wav'),/not installed/);
  await assert.rejects(svc.installOfflineModel('speech','invalid'),/Unknown/);
  await assert.rejects(s2.deeplTranslate(['test'],'fr'),/disabled/);
  await assert.rejects(s2.ytConnect({clientId:'x'}),/disabled/);
  await assert.rejects(s2.ytUpload({}),/disabled/);
  assert.equal((await s2.ytStatus()).connected,false);
  assert.equal(calls,0);
  console.log('Offline policy and no cloud fallback verified.');
 }finally{await fs.rm(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
