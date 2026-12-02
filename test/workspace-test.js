'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/js/workspace-layout.js'),'utf8').replace(/^export\s+/gm,'');
const W=new Function(source+'\nreturn {THEMES,MODES,DEFAULT_KEYS,normalizeKey,validShortcut,layoutBounds,matchesCommand};')();
assert.equal(W.MODES.length,8);assert.equal(W.THEMES.length,3);assert.equal(new Set(Object.values(W.DEFAULT_KEYS)).size,7);
for(const width of [900,1024,1280,1920,3840]){const b=W.layoutBounds(width,9999,9999);assert.ok(b.left+b.right<=width-330);}
assert.equal(W.normalizeKey({key:'p',ctrlKey:true,shiftKey:true}),'Ctrl+Shift+P');
assert.ok(W.validShortcut('Alt+F9'));assert.ok(!W.validShortcut('Ctrl+Delete'));
assert.ok(W.matchesCommand({name:'Motion title library',group:'Motion'},'title motion'));assert.ok(!W.matchesCommand({name:'Export',group:'Deliver'},'audio mixer'));
const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');for(const id of ['workspaceModes','workspaceUtilities','leftDivider','rightDivider','statusProject','statusMedia','statusSelection'])assert.ok(html.includes('id="'+id+'"'));
console.log('Workspace presets, sizing bounds, shortcut and search logic verified.');
