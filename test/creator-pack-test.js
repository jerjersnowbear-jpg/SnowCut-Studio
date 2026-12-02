'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {catalog,frame}=require('../shared/local-visuals');
const c=catalog();assert.equal(c.length,200);assert.equal(new Set(c.map(x=>x.id)).size,200);
for(const kind of ['sticker','background']){const items=c.filter(x=>x.kind===kind);assert.equal(items.length,100);const f=frame(items[0],0,64,36),g=frame(items[0],.5,64,36);assert.equal(f.length,64*36*4);assert.notDeepEqual(f,g);assert.equal(f[3],kind==='sticker'?0:255);}
const strip=s=>s.replace(/^import .*?;\s*$/gm,'').replace(/^export\s+/gm,'');
const src=fs.readFileSync(path.join(__dirname,'../src/js/store.js'),'utf8');
const S=new Function('uid','toast',strip(src)+'\nreturn {registerAspect,frameSize,TRANSITIONS,makeTitle};')(()=>Math.random().toString(),()=>{});
assert.equal(S.registerAspect('192:120'),'8:5');assert.equal(S.registerAspect('999:1'),null);assert.deepEqual(S.frameSize('8:5',720),{W:1152,H:720});
const M=new Function('TRANSITIONS','makeTitle',strip(fs.readFileSync(path.join(__dirname,'../src/js/motion-presets.js'),'utf8'))+'\nreturn {motionPresets,transitionPresets,titleFromPreset};')(S.TRANSITIONS,S.makeTitle);
assert.equal(M.motionPresets().length,100);assert.equal(M.transitionPresets().length,100);
assert.equal(M.titleFromPreset(M.motionPresets()[0],3).start,3);
console.log('Visual recipes, custom aspects and 200 editing presets verified.');
