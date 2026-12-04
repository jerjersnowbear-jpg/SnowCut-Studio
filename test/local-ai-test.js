'use strict';
const assert=require('node:assert/strict');
const {createAiRunner,pythonCommand}=require('../local-ai');
assert.equal(pythonCommand('win32',{}).cmd,'py');
assert.deepEqual(pythonCommand('win32',{}).args,['-3.11']);
assert.equal(pythonCommand('linux',{}).cmd,'python3');
assert.equal(pythonCommand('win32',{SNOWCUT_AI_PYTHON:'C:\\AI\\python.exe'}).cmd,'C:\\AI\\python.exe');
const ai=createAiRunner({root:'.',script:'none',ffmpeg:'none',kindOf:()=>null});
(async()=>{
  await assert.rejects(ai.run('arbitrary','x'),/Invalid/);
  await assert.rejects(ai.run('cutout',require('path').resolve('x')),/Choose/);
  assert.equal(ai.cancel(),false);
})().catch(e=>{console.error(e);process.exitCode=1;});

const {managedPython}=require('../shared/stem-setup');assert.equal(managedPython('root','win32'),require('path').join('root','Scripts','python.exe'));assert.equal(managedPython('root','linux'),require('path').join('root','bin','python'));
