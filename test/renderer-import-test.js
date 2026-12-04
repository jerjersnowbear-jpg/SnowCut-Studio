'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..'),main=fs.readFileSync(path.join(root,'main.js'),'utf8');
const mime=Object.fromEntries([...main.matchAll(/^\s*'([^']+)': '([^']+)',?\s*$/gm)].map(m=>[m[1],m[2]]));
const seen=new Set();
function visit(file){if(seen.has(file))return;seen.add(file);assert.ok(fs.existsSync(file),'Missing renderer import '+file);assert.match(mime[path.extname(file)]||'',/^(text|application)\/javascript\b/,'Invalid module MIME for '+file);
const source=fs.readFileSync(file,'utf8');const check=spawnSync(process.execPath,['--input-type=module','--check'],{input:source,encoding:'utf8'});assert.equal(check.status,0,file+' '+check.stderr);
for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](\.[^'"]+)['"]/g))visit(path.resolve(path.dirname(file),m[1]));}
visit(path.join(root,'src/js/bootstrap.js'));assert.ok([...seen].some(f=>f.endsWith('dj-math.mjs')));assert.ok([...seen].some(f=>f.endsWith('app.js')));console.log('Renderer import graph and MIME checks passed ('+seen.size+' modules)');
