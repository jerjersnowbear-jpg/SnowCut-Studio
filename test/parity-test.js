'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {catalog,wav}=require('../shared/local-assets'),{buildPlan}=require('../shared/render-plan');
const list=catalog();assert.equal(list.length,300);assert.equal(new Set(list.map(x=>x.id)).size,300);
assert.equal(list.filter(x=>x.kind==='sfx').length,200);assert.equal(list.filter(x=>x.kind==='music').length,100);
for(const x of [list[0],list[199],list[200],list[299]]){const b=wav(x);assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.length,44+Math.round(x.duration*24000)*2);assert.ok(b.subarray(44).some(x=>x!==0));assert.deepEqual(b,wav(x));}
for(const format of ['gif','mp3','wav','flac']){const p=buildPlan({width:320,height:180,fps:24,clips:[{kind:'slot',dur:2}],output:{format,path:'output.'+format}});assert.ok(p.args.includes('output.'+format));assert.match(p.filter,format==='gif'?/paletteuse/:/nullsink/);}
const code=fs.readFileSync(path.join(__dirname,'../src/js/kinetic.js'),'utf8').replace(/^import .*?;\s*$/gm,'').replace(/^export\s+/gm,'');
const K=new Function('makeTitle',code+'\nreturn {KINETIC_STYLES,makeKinetic,parseTimedWords};')((style,start)=>({style,start}));
assert.equal(K.KINETIC_STYLES.length,20);const words=K.parseTimedWords('1,1.4,ready\n2,2.5,go');
const titles=K.makeKinetic(words,{start:5,in:1,out:3},'Impact');assert.equal(titles[0].start,5);assert.equal(titles[1].start,6);assert.equal(titles[0].text,'READY');
assert.throws(()=>K.parseTimedWords('2,1,no'),/Invalid/);
console.log('300 procedural audio recipes, 20 kinetic styles, timing and new export graphs verified.');
