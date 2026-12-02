'use strict';
const assert=require('node:assert/strict');
const {normalizeSpeech,listVoices}=require('../services');
(async()=>{
 const voices=await listVoices('piper');
 assert.equal(voices.length,13);
 assert.equal(new Set(voices.map(v=>v.id)).size,13);
 for(const voice of voices)assert.equal(normalizeSpeech({engine:'piper',voice:voice.id,text:'hello',rate:1}).voice,voice.id);
 assert.throws(()=>normalizeSpeech({engine:'piper',voice:'../bad',text:'hi'}),/supported/);
 assert.throws(()=>normalizeSpeech({engine:'bad',text:'hi'}),/Unknown/);
 assert.throws(()=>normalizeSpeech({engine:'piper',text:' '}),/Type/);
 assert.throws(()=>normalizeSpeech({engine:'piper',text:'x'.repeat(20001)}),/20,000/);
 assert.equal(normalizeSpeech({engine:'piper',text:'hi',rate:99}).rate,1.4);
 assert.equal(normalizeSpeech({engine:'windows',text:'hi',rate:NaN}).rate,1);
 assert.throws(()=>normalizeSpeech({engine:'elevenlabs',voice:'bad/voice',text:'hi'}),/Select/);
 console.log('Thirteen local voice models and speech request validation passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
