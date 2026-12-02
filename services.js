'use strict';
// Background services for the main process: downloads, speech-to-text
// (whisper.cpp), text-to-speech (Windows voices, Piper, ElevenLabs),
// stabilization, voice cleanup, color stats, beat detection, collect project.
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { detectBeats } = require('./shared/beats');

let ctx = null; // { app, net, safeStorage, FFMPEG, ASSETS }
function init(c) {
  ctx = c;
}
const userDir = (...p) => path.join(ctx.app.getPath('userData'), ...p);
const isWin = process.platform === 'win32';

// ---------------------------------------------------------------- process helpers
function runProc(cmd, args, { cwd, input, onStdout, onStderr, timeout } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true });
    const out = [];
    let err = '';
    let timer = null;
    if (timeout) timer = setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', (d) => (onStdout ? onStdout(d) : out.push(d)));
    p.stderr.on('data', (d) => {
      const s = d.toString();
      err += s;
      if (err.length > 400000) err = err.slice(-200000);
      onStderr && onStderr(s);
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: err });
    });
    if (input != null) p.stdin.end(input);
    else p.stdin.end();
  });
}
const ff = (args, opts) => runProc(ctx.FFMPEG, args, opts);

async function hashFile(file, extra = '') {
  const st = await fsp.stat(file);
  return crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}|${extra}`).digest('hex').slice(0, 16);
}
async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function durationOf(file) {
  const { stderr } = await ff(['-hide_banner', '-i', file]);
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr);
  return m ? +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]) : 0;
}

/** Run ffmpeg with -progress and report 0..1 against a known duration. */
async function ffProgress(args, duration, onProgress, opts = {}) {
  let buf = '';
  const res = await ff([...args.slice(0, -1), '-progress', 'pipe:1', '-nostats', args[args.length - 1]], {
    ...opts,
    onStdout: (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const m = /^out_time_us=(\d+)/.exec(line);
        if (m && duration > 0) onProgress && onProgress(Math.min(1, Number(m[1]) / 1e6 / duration));
      }
    },
  });
  if (res.code !== 0) throw new Error(res.stderr.split(/\r?\n/).filter(Boolean).slice(-4).join('\n') || 'FFmpeg failed');
  return res;
}

// ---------------------------------------------------------------- downloads
async function download(url, dest, onProgress) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  if(!ctx.modelFetch)throw Error('Offline model setup is not available.');
  const res=await ctx.modelFetch(url,{redirect:'follow',credentials:'omit',method:'GET'});
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const tmp = dest + '.part';
  const fh = await fsp.open(tmp, 'w');
  let got = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      await fh.write(value);
      got += value.length;
      if (onProgress && total) onProgress(got / total);
    }
  } finally {
    await fh.close();
  }
  await fsp.rename(tmp, dest);
  return dest;
}

function unzip(zipFile, destDir) {
  const AdmZip = require('adm-zip');
  new AdmZip(zipFile).extractAllTo(destDir, true);
}

async function findFile(dir, name) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
    if (e.isDirectory()) {
      const f = await findFile(p, name);
      if (f) return f;
    }
  }
  return null;
}

// ---------------------------------------------------------------- whisper captions
const WHISPER_ZIP = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip';
const WHISPER_MODELS = {
  'base.en': { file: 'ggml-base.en.bin', mb: 142 },
  base: { file: 'ggml-base.bin', mb: 142 },
  'small.en': { file: 'ggml-small.en.bin', mb: 466 },
  small: { file: 'ggml-small.bin', mb: 466 },
};
const modelUrl = (file) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`;

async function whisperStatus(model = 'base.en') {
  const dir = userDir('engines', 'whisper');
  const exe = (await exists(dir)) ? await findFile(dir, isWin ? 'whisper-cli.exe' : 'whisper-cli') : null;
  const m = WHISPER_MODELS[model] || WHISPER_MODELS['base.en'];
  const modelPath = userDir('engines', 'models', m.file);
  return { exe, model: (await exists(modelPath)) ? modelPath : null, modelMb: m.mb, supported: isWin || !!exe };
}

async function ensureWhisper(model, progress, setup=false) {
  if(!Object.hasOwn(WHISPER_MODELS,model))throw Error('Unknown speech model.');
  let st = await whisperStatus(model);
  if((!st.exe||!st.model)&&!setup)throw Error('Speech model not installed. Use Menu > Install offline models. No download was started.');
  if (!st.exe) {
    if (!isWin) throw new Error('Automatic captions need the Windows version of SnowCut.');
    progress({ stage: 'Downloading speech engine', p: 0 });
    const zip = userDir('engines', 'whisper-bin-x64.zip');
    await download(WHISPER_ZIP, zip, (p) => progress({ stage: 'Downloading speech engine', p }));
    unzip(zip, userDir('engines', 'whisper'));
    await fsp.rm(zip, { force: true });
  }
  if (!st.model) {
    const m = WHISPER_MODELS[model] || WHISPER_MODELS['base.en'];
    await download(modelUrl(m.file), userDir('engines', 'models', m.file), (p) => progress({ stage: `Downloading speech model (${m.mb} MB, one time)`, p }));
  }
  st = await whisperStatus(model);
  if (!st.exe || !st.model) throw new Error('The speech engine could not be installed.');
  return st;
}

/** Transcribe a 16 kHz mono WAV. Returns words [{start, end, text}]. */
async function transcribe(wav, { model = 'base.en', language = 'en', translate = false, prompt = '' } = {}, progress = () => {}) {
  const st = await ensureWhisper(model, progress);
  const outBase = path.join(path.dirname(wav), 'whisper-out');
  const threads = Math.max(2, Math.min(8, os.cpus().length - 1));
  progress({ stage: 'Listening to your audio', p: 0 });
  const args = ['-m', st.model, '-f', wav, '-l', language || 'auto', '-t', String(threads), '-ml', '1', '-sow', '-oj', '-of', outBase, '-pp'];
  if (translate) args.push('-tr');
  if (prompt) args.push('--prompt', prompt);
  const dur = await durationOf(wav);
  const res = await runProc(st.exe, args, {
    cwd: path.dirname(st.exe),
    onStderr: (s) => {
      const m = /progress\s*=\s*(\d+)%/.exec(s);
      if (m) progress({ stage: 'Listening to your audio', p: Number(m[1]) / 100 });
    },
  });
  if (res.code !== 0) throw new Error('Speech recognition failed:\n' + res.stderr.split(/\r?\n/).slice(-6).join('\n'));
  const json = JSON.parse(await fsp.readFile(outBase + '.json', 'utf8'));
  return parseWhisper(json, dur);
}

function parseWhisper(json, dur = Infinity) {
  const words = [];
  for (const seg of json.transcription || []) {
    const text = String(seg.text || '').trim();
    if (!text || /^\[.*\]$|^\(.*\)$/.test(text)) continue; // [BLANK_AUDIO], (music)
    const start = (seg.offsets?.from ?? 0) / 1000;
    const end = (seg.offsets?.to ?? 0) / 1000;
    if (end <= start || start > dur) continue;
    words.push({ start, end: Math.min(end, dur), text });
  }
  return words;
}

// ---------------------------------------------------------------- text to speech
const PIPER_ZIP = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip';
const PIPER_VOICES = [
  { id: 'en_US-lessac-medium', name: 'Lessac (US, female, warm)' },
  { id: 'en_US-amy-medium', name: 'Amy (US, female, bright)' },
  { id: 'en_US-ryan-high', name: 'Ryan (US, male, clear)' },
  { id: 'en_US-joe-medium', name: 'Joe (US, male, casual)' },
  { id: 'en_US-hfc_male-medium', name: 'HFC (US, male, deep)' },
  { id: 'en_GB-alan-medium', name: 'Alan (British, male)' },
  { id: 'en_GB-jenny_dioco-medium', name: 'Jenny (British, female)' },
  {id:'de_DE-thorsten-medium',name:'Thorsten (German)'},
  {id:'fr_FR-siwis-medium',name:'Siwis (French)'},
  {id:'es_ES-sharvard-medium',name:'Sharvard (Spanish)'},
  {id:'pt_BR-faber-medium',name:'Faber (Brazilian Portuguese)'},
  {id:'it_IT-riccardo-x_low',name:'Riccardo (Italian)'},
  {id:'ru_RU-dmitri-medium',name:'Dmitri (Russian)'},
];
function piperVoiceUrl(id) {
  const [code, name, quality] = id.split('-');
  const fam = code.split('_')[0];
  return `https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/${fam}/${code}/${name}/${quality}/${id}.onnx`;
}

async function ensurePiper(voice, progress, setup=false) {
  if(!PIPER_VOICES.some(v=>v.id===voice))throw Error('Unknown local voice.');
  const dir = userDir('engines', 'piper');
  let exe = (await exists(dir)) ? await findFile(dir, isWin ? 'piper.exe' : 'piper') : null;
  const model=userDir('engines','voices',voice+'.onnx');
  if((!exe||!(await exists(model))||!(await exists(model+'.json')))&&!setup)throw Error('Voice model not installed. Use Menu > Install offline models or choose an installed Windows voice. No download was started.');
  if (!exe) {
    if (!isWin) throw new Error('Piper voices need the Windows version of SnowCut.');
    const zip = userDir('engines', 'piper.zip');
    await download(PIPER_ZIP, zip, (p) => progress({ stage: 'Downloading voice engine', p }));
    unzip(zip, dir);
    await fsp.rm(zip, { force: true });
    exe = await findFile(dir, 'piper.exe');
  }
  if (!(await exists(model+'.json'))) await download(piperVoiceUrl(voice)+'.json',model+'.json');
  if (!(await exists(model))) {
    await download(piperVoiceUrl(voice), model, (p) => progress({ stage: 'Downloading voice (about 60 MB, one time)', p }));
  }
  if (!exe) throw new Error('The voice engine could not be installed.');
  return { exe, model };
}

async function offlineModelStatus(){
  const speech=await Promise.all(Object.keys(WHISPER_MODELS).map(async id=>{const st=await whisperStatus(id);return {id,ready:!!(st.exe&&st.model),mb:st.modelMb};}));
  const dir=userDir('engines','piper'),exe=await exists(dir)?await findFile(dir,isWin?'piper.exe':'piper'):null;
  const voices=await Promise.all(PIPER_VOICES.map(async v=>{const model=userDir('engines','voices',v.id+'.onnx');return {...v,ready:!!(exe&&await exists(model)&&await exists(model+'.json'))};}));
  return {speech,voices,folder:userDir('engines')};
}
async function installOfflineModel(kind,id,progress=()=>{}){
  if(kind==='speech'&&Object.hasOwn(WHISPER_MODELS,id))await ensureWhisper(id,progress,true);
  else if(kind==='voice'&&PIPER_VOICES.some(v=>v.id===id))await ensurePiper(id,progress,true);
  else throw Error('Unknown offline model.');
  return offlineModelStatus();
}
function voiceDir() {
  return path.join(ctx.app.getPath('videos'), 'SnowCut', 'Voiceovers');
}
function safeName(text) {
  return (text || 'voiceover').replace(/[^\w\s-]/g, '').trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 48) || 'voiceover';
}

async function listVoices(engine) {
  if(ctx?.offlineOnly && engine==='elevenlabs')throw Error('Cloud voices disabled in SnowCut Offline.');
  if (engine === 'piper') return PIPER_VOICES;
  if (engine === 'windows') {
    if (!isWin) return [];
    const ps = 'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Gender + "|" + $_.VoiceInfo.Culture }';
    const r = await runProc('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000 });
    return r.stdout
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        const [name, gender, culture] = l.split('|');
        return { id: name.trim(), name: `${name.replace(/^Microsoft /, '').trim()} (${culture}, ${String(gender).toLowerCase()})` };
      });
  }
  if (engine === 'elevenlabs') {
    const key = await getSecret('elevenlabs');
    if (!key) throw new Error('Add your ElevenLabs API key first.');
    const res = await ctx.net.fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
    if (!res.ok) throw new Error(res.status === 401 ? 'ElevenLabs did not accept that API key.' : `ElevenLabs error ${res.status}`);
    const j = await res.json();
    return (j.voices || []).map((v) => ({ id: v.voice_id, name: `${v.name}${v.labels?.accent ? ` (${v.labels.accent})` : ''}` }));
  }
  return [];
}

function normalizeSpeech({engine,voice,text,rate=1}){
  if(!['piper','windows','elevenlabs'].includes(engine))throw Error('Unknown voice engine');
  text=String(text||'').trim();
  if(!text)throw Error('Type the words you want spoken first.');
  if(text.length>20000)throw Error('Use 20,000 characters or fewer per narration.');
  voice=String(voice||'');
  if(engine==='piper'){
    voice=voice||PIPER_VOICES[0].id;
    if(!PIPER_VOICES.some(v=>v.id===voice))throw Error('Select a supported local voice.');
  }
  if(engine==='elevenlabs'&&!/^[A-Za-z0-9_-]{1,128}$/.test(voice))throw Error('Select an ElevenLabs voice.');
  if(engine==='windows'&&voice.length>200)throw Error('Invalid Windows voice.');
  rate=Number(rate);if(!Number.isFinite(rate))rate=1;
  return {engine,voice,text,rate:Math.max(0.7,Math.min(1.4,rate))};
}

async function pitchVoice(file,pitch){
  const semitones=Math.max(-6,Math.min(6,Number(pitch)||0));if(!semitones)return file;
  const factor=Math.pow(2,semitones/12),out=file.replace(/\.wav$/i,'-pitch.wav');
  const r=await runProc(ctx.FFMPEG,['-hide_banner','-y','-i',file,'-af','aresample=48000,asetrate='+Math.round(48000*factor)+',aresample=48000,atempo='+(1/factor).toFixed(6),'-c:a','pcm_s16le',out]);
  if(r.code!==0||!(await exists(out)))throw Error('Could not apply pitch adjustment.');
  await fsp.rm(file,{force:true});return out;
}
async function speak({ engine, voice, text, rate = 1, pitch=0 }, progress = () => {}) {
  if(ctx?.offlineOnly && engine==='elevenlabs')throw Error('Cloud voices disabled in SnowCut Offline.');
  ({engine,voice,text,rate}=normalizeSpeech({engine,voice,text,rate}));
  const dir = voiceDir();
  await fsp.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const base = path.join(dir, `${safeName(text)} ${stamp} ${crypto.randomBytes(4).toString('hex')}`);
  if (engine === 'windows') {
    if (!isWin) throw new Error('Windows voices are only available on Windows.');
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'snowcut-tts-'));
    const txt = path.join(tmp, 'text.txt');
    await fsp.writeFile(txt, text, 'utf8');
    const out = base + '.wav';
    const sapiRate = Math.max(-10, Math.min(10, Math.round((rate - 1) * 10)));
    const ps1 = path.join(tmp, 'speak.ps1');
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    await fsp.writeFile(
      ps1,
      [
        'Add-Type -AssemblyName System.Speech',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
        voice ? `$s.SelectVoice(${q(voice)})` : '',
        `$s.Rate = ${sapiRate}`,
        `$t = Get-Content -Raw -Encoding UTF8 -LiteralPath ${q(txt)}`,
        `$s.SetOutputToWaveFile(${q(out)})`,
        '$s.Speak($t)',
        '$s.Dispose()',
      ].join('\r\n'),
      'utf8'
    );
    progress({ stage: 'Speaking', p: 0.5 });
    const r = await runProc('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1], { timeout: 300000 });
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    if (r.code !== 0 || !(await exists(out))) throw new Error('Windows could not create the voiceover.\n' + r.stderr.slice(-400));
    return pitchVoice(out,pitch);
  }
  if (engine === 'piper') {
    const { exe, model } = await ensurePiper(voice || PIPER_VOICES[0].id, progress);
    const out = base + '.wav';
    progress({ stage: 'Speaking', p: 0.5 });
    const r = await runProc(exe, ['--model', model, '--output_file', out, '--length_scale', String(Math.max(0.5, Math.min(2, 1 / rate))), '--sentence_silence', '0.35'], {
      cwd: path.dirname(exe),
      input: text,
      timeout: 600000,
    });
    if (r.code !== 0 || !(await exists(out))) throw new Error('The voice engine failed.\n' + r.stderr.slice(-400));
    return pitchVoice(out,pitch);
  }
  if (engine === 'elevenlabs') {
    const key = await getSecret('elevenlabs');
    if (!key) throw new Error('Add your ElevenLabs API key first.');
    progress({ stage: 'Generating with ElevenLabs', p: 0.3 });
    const res = await ctx.net.fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: Math.max(0.7, Math.min(1.2, rate)) } }),
    });
    if (!res.ok) {
      let msg = `ElevenLabs error ${res.status}`;
      try {
        const j = await res.json();
        msg += `: ${j.detail?.message || j.detail || ''}`;
      } catch {}
      throw new Error(msg);
    }
    const out = base + '.mp3';
    await fsp.writeFile(out, Buffer.from(await res.arrayBuffer()));
    return out;
  }
  throw new Error('Unknown voice engine');
}

// ---------------------------------------------------------------- secrets (API keys)
async function setSecret(name, value) {
  const file = userDir('secrets.json');
  let all = {};
  try {
    all = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {}
  if (!value) delete all[name];
  else if (ctx.safeStorage.isEncryptionAvailable()) all[name] = { enc: ctx.safeStorage.encryptString(value).toString('base64') };
  else all[name] = { plain: value };
  await fsp.writeFile(file, JSON.stringify(all), 'utf8');
  return true;
}
async function getSecret(name) {
  try {
    const all = JSON.parse(await fsp.readFile(userDir('secrets.json'), 'utf8'));
    const v = all[name];
    if (!v) return null;
    if (v.enc) return ctx.safeStorage.decryptString(Buffer.from(v.enc, 'base64'));
    return v.plain || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- stabilization
let vidstab = null;
async function hasVidstab() {
  if (vidstab === null) {
    const r = await ff(['-hide_banner', '-filters']);
    vidstab = /vidstabdetect/.test(r.stdout.toString());
  }
  return vidstab;
}
const stabJobs = new Map();
async function stabilize(file, progress = () => {}) {
  const dir = userDir('stabilized');
  await fsp.mkdir(dir, { recursive: true });
  const out = path.join(dir, (await hashFile(file, 'stab2')) + '.mp4');
  if (await exists(out)) return out;
  if (stabJobs.has(out)) return stabJobs.get(out);
  const job = (async () => {
    const dur = await durationOf(file);
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'snowcut-stab-'));
    try {
      const part = out + '.part.mp4';
      const enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];
      if (await hasVidstab()) {
        await ffProgress(['-hide_banner', '-y', '-i', file, '-vf', 'vidstabdetect=shakiness=6:accuracy=15:result=transforms.trf', '-an', '-f', 'null', '-'], dur, (p) => progress({ stage: 'Analyzing shake', p: p * 0.4 }), { cwd: tmp });
        await ffProgress(['-hide_banner', '-y', '-i', file, '-vf', 'vidstabtransform=input=transforms.trf:smoothing=18:zoom=3:optzoom=0:interpol=bicubic,unsharp=5:5:0.5:3:3:0.2', ...enc, part], dur, (p) => progress({ stage: 'Stabilizing', p: 0.4 + p * 0.6 }), { cwd: tmp });
      } else {
        await ffProgress(['-hide_banner', '-y', '-i', file, '-vf', 'deshake=rx=48:ry=48:edge=mirror', ...enc, part], dur, (p) => progress({ stage: 'Stabilizing', p }), { cwd: tmp });
      }
      await fsp.rename(part, out);
      return out;
    } finally {
      fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  })();
  stabJobs.set(out, job);
  try {
    return await job;
  } finally {
    stabJobs.delete(out);
  }
}

// ---------------------------------------------------------------- voice cleanup files
const CLEAN_CHAINS = {
  light: 'highpass=f=70,afftdn=nr=10:nf=-45',
  medium: 'highpass=f=80,arnndn=m=voice.rnnn:mix=0.9,acompressor=threshold=-18dB:ratio=2.5:attack=15:release=250:makeup=2',
  strong: 'highpass=f=90,arnndn=m=voice.rnnn,afftdn=nr=10:nf=-42,lowpass=f=12500,acompressor=threshold=-20dB:ratio=3:attack=10:release=200:makeup=3',
};
const cleanJobs = new Map();
async function cleanAudio(file, level, progress = () => {}) {
  if (!CLEAN_CHAINS[level]) throw new Error('Unknown cleanup level');
  const dir = userDir('cleaned');
  await fsp.mkdir(dir, { recursive: true });
  const out = path.join(dir, `${await hashFile(file, 'clean1')}-${level}.flac`);
  if (await exists(out)) return out;
  if (cleanJobs.has(out)) return cleanJobs.get(out);
  const job = (async () => {
    const dur = await durationOf(file);
    const part = out + '.part.flac';
    await ffProgress(['-hide_banner', '-y', '-i', file, '-vn', '-af', CLEAN_CHAINS[level], '-ar', '48000', '-c:a', 'flac', part], dur, (p) => progress({ stage: 'Cleaning voice', p }), { cwd: ctx.ASSETS });
    await fsp.rename(part, out);
    return out;
  })();
  cleanJobs.set(out, job);
  try {
    return await job;
  } finally {
    cleanJobs.delete(out);
  }
}

// ---------------------------------------------------------------- analysis
async function colorStats(file, kind, inPoint = 0, outPoint = 0) {
  const times = kind === 'image' ? [0] : [0.15, 0.35, 0.5, 0.65, 0.85].map((f) => inPoint + f * Math.max(0.1, outPoint - inPoint));
  const acc = { r: 0, g: 0, b: 0, lum: 0, sd: 0, chroma: 0, n: 0 };
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  for (const t of times) {
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (kind !== 'image') args.push('-ss', String(t));
    args.push('-i', file, '-frames:v', '1', '-vf', 'scale=96:54,format=rgb24', '-f', 'rawvideo', 'pipe:1');
    const { stdout } = await ff(args);
    if (stdout.length < 96 * 54 * 3) continue;
    let r = 0;
    let g = 0;
    let b = 0;
    let l = 0;
    let l2 = 0;
    let ch = 0;
    const px = stdout.length / 3;
    for (let i = 0; i < stdout.length; i += 3) {
      const R = stdout[i] / 255;
      const G = stdout[i + 1] / 255;
      const B = stdout[i + 2] / 255;
      r += R;
      g += G;
      b += B;
      const y = 0.2126 * lin(R) + 0.7152 * lin(G) + 0.0722 * lin(B);
      const ys = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      l += y;
      l2 += ys * ys;
      ch += Math.max(R, G, B) - Math.min(R, G, B);
    }
    const meanYs = (0.2126 * r + 0.7152 * g + 0.0722 * b) / px;
    acc.r += r / px;
    acc.g += g / px;
    acc.b += b / px;
    acc.lum += l / px;
    acc.sd += Math.sqrt(Math.max(0, l2 / px - meanYs * meanYs));
    acc.chroma += ch / px;
    acc.n++;
  }
  if (!acc.n) throw new Error('Could not read this clip.');
  for (const k of ['r', 'g', 'b', 'lum', 'sd', 'chroma']) acc[k] /= acc.n;
  return acc;
}

const beatCache = new Map();
async function beats(file) {
  if (beatCache.has(file)) return beatCache.get(file);
  const { stdout, code } = await ff(['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '11025', '-f', 'f32le', 'pipe:1']);
  if (code !== 0 || stdout.length < 4096) throw new Error('Could not read the music.');
  const buf = Buffer.from(stdout);
  const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
  const r = detectBeats(samples, 11025);
  beatCache.set(file, r);
  return r;
}

// ---------------------------------------------------------------- collect project
async function collect(targetDir, name, files, progress = () => {}) {
  const folder = path.join(targetDir, name.replace(/[\\/:*?"<>|]/g, '').trim() || 'My Film');
  const media = path.join(folder, 'Media');
  await fsp.mkdir(media, { recursive: true });
  const map = {};
  const used = new Set();
  let total = 0;
  for (const f of files) total += (await fsp.stat(f).catch(() => ({ size: 0 }))).size;
  let done = 0;
  for (const f of files) {
    if (!(await exists(f))) continue;
    let base = path.basename(f);
    const ext = path.extname(base);
    const stem = base.slice(0, base.length - ext.length);
    let k = 2;
    while (used.has(base.toLowerCase())) base = `${stem} (${k++})${ext}`;
    used.add(base.toLowerCase());
    const dest = path.join(media, base);
    if (path.resolve(dest) !== path.resolve(f)) {
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(f);
        const ws = fs.createWriteStream(dest);
        rs.on('data', (c) => {
          done += c.length;
          progress({ stage: `Copying ${path.basename(f)}`, p: total ? done / total : 0 });
        });
        rs.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        rs.pipe(ws);
      });
    }
    map[f] = dest;
  }
  return { folder, projectPath: path.join(folder, `${path.basename(folder)}.snowcut`), map };
}

module.exports = {
  init,
  runProc,
  parseWhisper,
  whisperStatus,
  offlineModelStatus,
  installOfflineModel,
  transcribe,
  listVoices,
  normalizeSpeech,
  speak,
  setSecret,
  getSecret,
  stabilize,
  cleanAudio,
  colorStats,
  beats,
  collect,
  PIPER_VOICES,
  CLEAN_CHAINS,
};
