'use strict';
const { app, BrowserWindow, protocol, ipcMain, dialog, shell, Menu, net, safeStorage, session, clipboard, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { Readable } = require('stream');
const { buildPlan, encoderArgs } = require('./shared/render-plan');
const services = require('./services');
const services2 = require('./services2');
const { createAiRunner } = require('./local-ai');
const stemSetup=require('./shared/stem-setup');
const {localProtocol,modelHost,modelSource}=require('./offline-policy');
let modelSetupActive=false;

// Resolve and execute the actual platform binary, not an ASAR virtual path.
// Portable distributions may be unpacked under a different temporary directory.
const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const ffmpegCandidates = [];
if (process.env.SNOWCUT_FFMPEG) ffmpegCandidates.push(process.env.SNOWCUT_FFMPEG);
if (process.resourcesPath) {
  ffmpegCandidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', ffmpegName));
  ffmpegCandidates.push(path.join(process.resourcesPath, ffmpegName));
}
try {
  const bundled = require('ffmpeg-static');
  if (typeof bundled === 'string') ffmpegCandidates.push(bundled.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked'));
} catch {}
ffmpegCandidates.push(ffmpegName);
const engine = [...new Set(ffmpegCandidates)].find((candidate) => {
  try {
    const result = spawnSync(candidate, ['-version'], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
    return result.status === 0 && /ffmpeg version/i.test(result.stdout || '');
  } catch { return false; }
});
const FFMPEG = engine || ffmpegCandidates[0];
const engineError = 'FFmpeg could not start. Install the Windows SnowCut build or set SNOWCUT_FFMPEG to a working ffmpeg.exe, then restart SnowCut.';

const SRC_DIR = path.join(__dirname, 'src');
const ASSETS = path.join(__dirname, 'assets').replace('app.asar', 'app.asar.unpacked');
const SCHEME = 'snowcut';

// If the graphics driver is blocklisted, fall back to software WebGL so the
// look preview still works (slower, but correct).
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
// Face finding for privacy blur uses the browser's Shape Detection API.
app.commandLine.appendSwitch('enable-experimental-web-platform-features');

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.wmv': 'video/x-ms-wmv',
  '.mts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.wma': 'audio/x-ms-wma',
  '.opus': 'audio/ogg',
  '.3gp': 'video/3gpp',
};
const mimeFor = (p) => MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';

const VIDEO_EXT = ['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.wmv', '.mts', '.m2ts', '.3gp'];
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'];
const AUDIO_EXT = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.flac', '.wma', '.opus'];
const kindOf = (p) => {
  const e = path.extname(p).toLowerCase();
  if (VIDEO_EXT.includes(e)) return 'video';
  if (IMAGE_EXT.includes(e)) return 'image';
  if (AUDIO_EXT.includes(e)) return 'audio';
  return null;
};

// ---------------------------------------------------------------- protocol
async function serveFile(file, request, extraHeaders = {}) {
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const size = stat.size;
  const type = mimeFor(file);
  const range = request.headers.get('Range');
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...extraHeaders };
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
    if (m && !m[1] && m[2]) {
      start = Math.max(0, size - parseInt(m[2], 10));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
    }
    const stream = fs.createReadStream(file, { start, end });
    return new Response(Readable.toWeb(stream), {
      status: 206,
      headers: { ...base, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    status: 200,
    headers: { ...base, 'Content-Length': String(size) },
  });
}

async function handleProtocol(request) {
  const url = new URL(request.url);
  if (url.host !== 'app') return new Response('Not found', { status: 404 });
  if (url.pathname === '/media') {
    const p = url.searchParams.get('p') || '';
    if (!path.isAbsolute(p) || !kindOf(p)) return new Response('Forbidden', { status: 403 });
    return serveFile(p, request);
  }
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  const full = path.normalize(path.join(SRC_DIR, rel));
  if (!full.startsWith(SRC_DIR)) return new Response('Forbidden', { status: 403 });
  // App files live inside app.asar once installed, so read them whole.
  try {
    const data = await fsp.readFile(full);
    return new Response(data, { status: 200, headers: { 'Content-Type': mimeFor(full), 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// ---------------------------------------------------------------- ffmpeg helpers
function run(args, { cwd, onStdout, input } = {}) {
  return new Promise((resolve, reject) => {
    if (!engine) return reject(new Error(engineError));
    const proc = spawn(FFMPEG, args, { cwd, windowsHide: true });
    const out = [];
    let err = '';
    proc.stdout.on('data', (d) => (onStdout ? onStdout(d) : out.push(d)));
    proc.stderr.on('data', (d) => {
      err += d.toString();
      if (err.length > 200000) err = err.slice(-100000);
    });
    proc.on('error', (err) => reject(new Error('FFmpeg could not run (' + (err.code || err.message) + '). Check the SnowCut installation.')));
    proc.on('close', (code) => resolve({ code, stdout: Buffer.concat(out), stderr: err, proc }));
    if (input) proc.stdin.end(input);
  });
}

function parseTime(h, m, s) {
  return Number(h) * 3600 + Number(m) * 60 + parseFloat(s);
}

async function probe(file) {
  const kind = kindOf(file);
  if (!kind) throw new Error('Unsupported file type.');
  try { await fsp.access(file, fs.constants.R_OK); } catch { throw new Error('File not found or not readable. Check its location and permissions.'); }
  const { stderr } = await run(['-hide_banner', '-i', file]);
  if (/No such file|Invalid data found/i.test(stderr)) throw new Error('This file could not be read.');
  const dm = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr);
  let duration = dm ? parseTime(dm[1], dm[2], dm[3]) : 0;
  const lines = stderr.split(/\r?\n/);
  let width = 0;
  let height = 0;
  let fps = 0;
  let hasVideo = false;
  let hasAudio = false;
  let rotation = 0;
  let hdr = null;
  let bits = 8;
  for (const line of lines) {
    if (/Stream #\d+:\d+.*: Video:/.test(line) && !/attached pic/.test(line)) {
      if (!hasVideo) {
        if (/smpte2084/.test(line)) hdr = 'pq';
        else if (/arib-std-b67/.test(line)) hdr = 'hlg';
        if (/(10|12|16)le/.test(line)) bits = Number(/(10|12|16)le/.exec(line)[1]);
        const s = /, (\d{2,5})x(\d{2,5})/.exec(line);
        if (s) {
          width = +s[1];
          height = +s[2];
        }
        const f = /([\d.]+) fps/.exec(line);
        if (f) fps = parseFloat(f[1]);
      }
      hasVideo = true;
    }
    if (/Stream #\d+:\d+.*: Audio:/.test(line)) hasAudio = true;
    const r = /rotation of (-?[\d.]+) degrees/.exec(line) || /rotate\s*:\s*(-?\d+)/.exec(line);
    if (r) rotation = Math.round(parseFloat(r[1]));
  }
  if (Math.abs(rotation) === 90 || Math.abs(rotation) === 270) [width, height] = [height, width];
  if (kind === 'image') {
    if (!hasVideo || !width || !height) throw new Error('No readable image found in this file.');
    duration = 0;
  }
  if (kind === 'video' && !hasVideo) throw new Error('No video stream found in this file.');
  if (kind === 'audio' && !hasAudio) throw new Error('No audio found in this file.');
  return { kind, duration, width, height, fps, hasAudio, hasVideo, hdr: kind === 'video' ? hdr : null, bits };
}

async function thumbnail(file, kind, duration) {
  const at = kind === 'video' ? Math.min(1, (duration || 0) / 3) : 0;
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (kind === 'video') args.push('-ss', String(at));
  args.push('-i', file, '-frames:v', '1', '-vf', 'scale=320:180:force_original_aspect_ratio=increase,crop=320:180', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1');
  const { stdout } = await run(args);
  if (!stdout.length) return null;
  return 'data:image/jpeg;base64,' + stdout.toString('base64');
}

async function waveform(file) {
  const { stdout } = await run([
    '-hide_banner', '-loglevel', 'error', '-i', file,
    '-filter_complex', 'aformat=channel_layouts=mono,compand=gain=3,showwavespic=s=2000x120:colors=white',
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1',
  ]);
  if (!stdout.length) return null;
  return 'data:image/png;base64,' + stdout.toString('base64');
}

const proxyJobs = new Map();
async function makeProxy(file, sender, opts = {}) {
  const dir = path.join(app.getPath('userData'), 'proxies');
  await fsp.mkdir(dir, { recursive: true });
  const stat = await fsp.stat(file);
  const key = crypto.createHash('sha1').update(file + stat.size + stat.mtimeMs).digest('hex').slice(0, 16) + (opts.raw ? '-raw' : '');
  const audioOnly = kindOf(file) === 'audio';
  const ext = audioOnly ? '.wav' : '.mp4';
  const out = path.join(dir, key + ext);
  try {
    await fsp.access(out);
    return out;
  } catch {}
  if (proxyJobs.has(out)) return proxyJobs.get(out);
  const job = (async () => {
    const info = await probe(file);
    const tmp = out + '.part' + ext;
    const args = audioOnly ? ['-hide_banner', '-y', '-i', file, '-vn', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-progress', 'pipe:1', '-nostats', tmp] : [
      '-hide_banner', '-y', '-i', file,
      // Raw proxies keep HDR and LOG signals untouched (tagged as normal
      // video) so the preview can apply the same conversion as the export.
      '-vf', opts.raw ? 'scale=-2:min(720\\,ih):flags=bicubic,format=gbrp16le,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' : 'scale=-2:min(720\\,ih),format=yuv420p',
      ...(opts.raw ? ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', opts.raw ? '18' : '23', '-g', '24',
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', tmp,
    ];
    const res = await run(args, {
      onStdout: (d) => {
        const m = /out_time_us=(\d+)/.exec(d.toString());
        if (m && info.duration > 0 && !sender.isDestroyed()) {
          sender.send('proxy-progress', { file, progress: Math.min(1, Number(m[1]) / 1e6 / info.duration) });
        }
      },
    });
    if (res.code !== 0) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw new Error('Could not prepare this media for preview: ' + (res.stderr.trim().split(/\r?\n/).slice(-2).join(' ') || 'conversion failed'));
    }
    await fsp.rename(tmp, out);
    return out;
  })();
  proxyJobs.set(out, job);
  try {
    return await job;
  } finally {
    proxyJobs.delete(out);
  }
}

// ---------------------------------------------------------------- export
let currentExport = null;

/** Temp folder with the editor's helper files (LUTs, PNGs) and the noise model. */
async function prepareWork(files) {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'snowcut-export-'));
  for (const [name, content] of Object.entries(files || {})) {
    if (!/^[\w.-]+$/.test(name)) throw new Error('Bad helper file name');
    const data = content.startsWith('data:') ? Buffer.from(content.slice(content.indexOf(',') + 1), 'base64') : Buffer.from(content, 'utf8');
    await fsp.writeFile(path.join(workDir, name), data);
  }
  await fsp.copyFile(path.join(ASSETS, 'voice.rnnn'), path.join(workDir, 'voice.rnnn')).catch(() => {});
  return workDir;
}

/** Render the timeline's audio to a 16 kHz WAV, then run speech-to-text. */
async function makeCaptions(sender, job, files, opts) {
  const workDir = await prepareWork(files);
  const progress = (d) => !sender.isDestroyed() && sender.send('task-progress', { task: 'captions', ...d });
  try {
    progress({ stage: 'Preparing audio', p: 0 });
    const wav = path.join(workDir, 'speech.wav');
    const plan = buildPlan({ ...job, audioOnly: { path: wav, rate: 16000, include: opts.include || ['voice'] } });
    await fsp.writeFile(path.join(workDir, 'graph.txt'), plan.filter, 'utf8');
    const r = await run(plan.args, { cwd: workDir });
    if (r.code !== 0) throw new Error('Could not prepare the audio:\n' + r.stderr.split(/\r?\n/).slice(-5).join('\n'));
    return await services.transcribe(wav, opts, progress);
  } finally {
    fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

function chooseHardwareEncoder() {
  if(!engine)return null;
  for(const encoder of ['h264_nvenc','h264_qsv','h264_amf']){
    try{
      const probe=spawnSync(FFMPEG,['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=black:s=128x128:r=24','-frames:v','2',...encoderArgs({encoder,crf:22}),'-pix_fmt','yuv420p','-f','null','-'],{windowsHide:true,timeout:3500,encoding:'utf8'});
      if(probe.status===0)return encoder;
    }catch{}
  }
  return null;
}
async function startExport(sender, job, files) {
  if (currentExport) throw new Error('An export is already running.');
  const workDir = await prepareWork(files);
  try {
    const encoder = job.output?.encoderPreference === 'auto' && (!job.output.format||job.output.format==='mp4') ? chooseHardwareEncoder() : null;
    const started = Date.now();
    let plan;
    const render = async chosen => {
      plan = buildPlan({...job,output:{...job.output,encoder:chosen||'libx264'}});
      await fsp.writeFile(path.join(workDir,'graph.txt'),plan.filter,'utf8');
      return new Promise((resolve, reject) => {
      const proc = spawn(FFMPEG, plan.args, { cwd: workDir, windowsHide: true });
      currentExport = { proc, cancelled: false };
      let err = '';
      let buf = '';
      proc.stdout.on('data', (d) => {
        buf += d.toString();
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          const m = /^out_time_us=(\d+)/.exec(line);
          if (m && !sender.isDestroyed()) {
            const done = Number(m[1]) / 1e6;
            const progress = Math.max(0, Math.min(1, done / plan.total));
            const elapsed = (Date.now() - started) / 1000;
            const eta = progress > 0.02 ? (elapsed / progress) * (1 - progress) : null;
            sender.send('export-progress', { progress, eta, elapsed });
          }
        }
      });
      proc.stderr.on('data', (d) => {
        err += d.toString();
        if (err.length > 200000) err = err.slice(-100000);
      });
      proc.on('error', reject);
      proc.on('close', (code) => resolve({ code, err }));
      });
    };
    let result = await render(encoder);
    let usedEncoder = encoder || 'libx264';
    if(encoder && result.code!==0 && !currentExport?.cancelled){
      if(!sender.isDestroyed())sender.send('export-progress',{progress:0,eta:null,elapsed:0});
      result=await render(null);usedEncoder='libx264';
    }
    const cancelled = currentExport && currentExport.cancelled;
    if (cancelled) {
      await fsp.rm(job.output.path, { force: true }).catch(() => {});
      return { ok: false, cancelled: true };
    }
    if (result.code !== 0) {
      const tail = result.err.split(/\r?\n/).filter(Boolean).slice(-25).join('\n');
      const logPath = path.join(app.getPath('userData'), 'last-export-error.txt');
      await fsp.writeFile(logPath, result.err + '\n\nGRAPH:\n' + plan.filter).catch(() => {});
      return { ok: false, error: tail, logPath };
    }
    return { ok: true, path: job.output.path, encoder:usedEncoder, seconds: (Date.now() - started) / 1000 };
  } finally {
    currentExport = null;
    fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------- window
let win = null;
let dirty = false;
let pendingOpen = null;

function fileArg(argv) {
  return argv.slice(1).find((a) => a && a.toLowerCase().endsWith('.snowcut') && fs.existsSync(a)) || null;
}

function createWindow({smoke=false}={}) {
  win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#0d0f13',
    title: 'SnowCut Studio',
    icon: path.join(__dirname, 'src', 'img', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.once('ready-to-show', () => {
    if(!smoke){win.maximize();
    win.show();}
  });
  win.loadURL(`${SCHEME}://app/index.html`);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${SCHEME}://app/`)) e.preventDefault();
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
  win.on('close', (e) => {
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Save', "Don't save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      title: 'SnowCut Studio',
      message: 'Save changes to your project before closing?',
    });
    e.preventDefault();
    if (choice === 0) win.webContents.send('save-and-close');
    else if (choice === 1) {
      // Discarding on purpose: drop the crash-recovery copy too.
      win.webContents
        .executeJavaScript("localStorage.removeItem('snowcut.autosave')")
        .catch(() => {})
        .finally(() => {
          dirty = false;
          win.close();
        });
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const f = fileArg(argv);
    if (f) win.webContents.send('open-project-file', f);
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    session.defaultSession.webRequest.onBeforeRequest({urls:['<all_urls>']},(d,cb)=>cb({cancel:!localProtocol(d.url)}));
    const setupSession=session.fromPartition('snowcut-model-setup',{cache:false});
    setupSession.webRequest.onBeforeRequest({urls:['<all_urls>']},(d,cb)=>cb({cancel:!modelSetupActive||!modelHost(d.url)||d.method!=='GET'}));
    const denyNetwork=()=>{throw Error('Cloud requests disabled in SnowCut Offline.');};
    services.init({app,net:{fetch:denyNetwork},safeStorage,FFMPEG,ASSETS,offlineOnly:true,modelFetch:(url,opts)=>{if(!modelSetupActive||!modelSource(url))throw Error('Model download not authorized.');return setupSession.fetch(url,{...opts,credentials:'omit'});}});
    services2.init({app,net:{fetch:denyNetwork},safeStorage,FFMPEG,ASSETS,offlineOnly:true,fetch:denyNetwork,openExternal:denyNetwork});
    // Microphone for recording voiceovers (asked only when you press Record).
    session.defaultSession.setPermissionRequestHandler((wc,perm,cb)=>cb(wc===win?.webContents && perm==='media'));
    session.defaultSession.setPermissionCheckHandler((wc,perm)=>wc===win?.webContents&&perm==='media');
    session.defaultSession.setDisplayMediaRequestHandler(async (req,cb)=>{
      try{
        if(!win||req.frame!==win.webContents.mainFrame)return cb({});
        const sources=(await desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:0,height:0}})).slice(0,20);
        if(!sources.length)return cb({});
        const picked=await dialog.showMessageBox(win,{type:'question',title:'Choose recording source',message:'Select a screen or window to record locally.',buttons:['Cancel',...sources.map(x=>x.name.slice(0,100))],cancelId:0,defaultId:0});
        const source=sources[picked.response-1];cb(source?{video:source}:{});
      }catch{cb({});}
    });
    protocol.handle(SCHEME, handleProtocol);
    if (process.argv.includes('--media-smoke-test')) {
      (async () => {
        const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'snowcut-media-smoke-'));
        try {
          const fixtures = [
            ['sample photo.png', 'image', ['-f', 'lavfi', '-i', 'color=c=blue:s=64x64', '-frames:v', '1']],
            ['sample video.mp4', 'video', ['-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']],
            ['sample audio.wav', 'audio', ['-f', 'lavfi', '-i', 'sine=f=440:d=1']]
          ];
          for (const [name, kind, args] of fixtures) {
            const file = path.join(dir, name);
            const result = await run(['-hide_banner', '-loglevel', 'error', '-y', ...args, file]);
            if (result.code !== 0) throw new Error(result.stderr);
            const info = await probe(file);
            if (info.kind !== kind || (kind !== 'audio' && !info.width) || (kind !== 'image' && !info.duration)) throw new Error('Invalid metadata for ' + name);
            const preview = kind === 'audio' ? await waveform(file) : await thumbnail(file, kind, info.duration);
            if (!preview) throw new Error('Preview generation failed for ' + name);
          }
          app.exit(0);
        } catch (err) {
          console.error(err);
          app.exit(1);
        } finally { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
      })().catch((err) => { console.error(err); app.exit(1); });
      return;
    }
    if(process.argv.includes('--ui-smoke-test')){
      (async()=>{
        createWindow({smoke:true});
        const wc=win.webContents, deadline=Date.now()+45000;
        let last='Editor initialization not complete';
        while(Date.now()<deadline){
          if(wc.isDestroyed())throw Error('Renderer closed during startup');
          let state;
          try{state=await wc.executeJavaScript(`({ready:!!window.__snowcut,failed:document.querySelector('#startupFailure')?.textContent||'',menus:document.querySelectorAll('#fileButtons button').length,workspaces:document.querySelectorAll('#workspaceModes button').length,tabs:document.querySelectorAll('#tabs button').length,tracks:document.querySelectorAll('#timeline .tl-lane').length,exportLabel:document.querySelector('#exportBtn')?.textContent||''})`);}catch(err){last=String(err);}
          if(state){
            last=JSON.stringify(state);
            if(state.failed)throw Error('Renderer startup failure: '+state.failed);
            if(state.ready&&state.menus>0&&state.workspaces>=8&&state.tabs>0&&state.tracks>=7&&state.exportLabel.trim()){
              const result=await wc.executeJavaScript(`(async()=>{const math=await import('./js/dj-math.mjs');const dj=await import('./js/dj-studio.js');const mash=await import('./js/mashup-studio.js');const stem=await import('./js/stem-studio.js');const k=await import('./js/kinetic.js');const titles=k.makeKinetic(k.scriptWords('READY GO',0,2),{start:0,in:0,out:2});return typeof dj.djStudio==='function'&&typeof mash.mashupStudio==='function'&&typeof stem.stemStudio==='function'&&math.beatGrid(120,0,2).length===4&&titles.length===2&&titles[0].text==='READY';})()`);
              if(!result)throw Error('DJ renderer module smoke test failed');
              console.log('Packaged editor startup and DJ imports passed: '+last);app.exit(0);return;
            }
          }
          await new Promise(resolve=>setTimeout(resolve,250));
        }
        throw Error('Editor did not initialize: '+last);
      })().catch(err=>{console.error(err);app.exit(1);});
      return;
    }
    pendingOpen = fileArg(process.argv);
    createWindow();
  });

  app.on('window-all-closed', () => {
    if (currentExport) currentExport.proc.kill();
    app.quit();
  });
}

// ---------------------------------------------------------------- IPC
const MEDIA_FILTERS = [
  { name: 'Videos, photos and audio', extensions: [...VIDEO_EXT, ...IMAGE_EXT, ...AUDIO_EXT].map((e) => e.slice(1)) },
  { name: 'All files', extensions: ['*'] },
];

ipcMain.handle('pick-media', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Import media', properties: ['openFile', 'multiSelections'], filters: MEDIA_FILTERS });
  return r.canceled ? [] : r.filePaths;
});
let localAi;
ipcMain.handle('local-ai-run', async (ev, action, file) => {
  if(!engine)throw Error(engineError);
  localAi ||= createAiRunner({root:path.join(app.getPath('userData'),'ai-media'),script:path.join(ASSETS,'snowcut-ai.py'),ffmpeg:FFMPEG,kindOf});
  let model=null;if(action==='upscale'){const pick=await dialog.showOpenDialog(win,{title:'Choose local FSRCNN x2 model',properties:['openFile'],filters:[{name:'TensorFlow model',extensions:['pb']}]});if(pick.canceled)return null;model=pick.filePaths[0];}
  return localAi.run(action,file,p=>{if(!ev.sender.isDestroyed())ev.sender.send('task-progress',{task:'local-ai',p,stage:'Local AI processing'});},model);
});
ipcMain.handle('local-ai-cancel', () => djLocalAi?.cancel() || localAi?.cancel() || false);

const djProduction=require('./shared/dj-production');
let djBusy=false;
function djPath(file){if(typeof file!=='string'||!path.isAbsolute(file)||kindOf(file)!=='audio')throw Error('Select a local audio file.');return file;}
ipcMain.handle('dj-analyze',async(_e,file)=>{
 if(djBusy)throw Error('Another DJ analysis or render is running.');djBusy=true;
 try{file=djPath(file);const p=await probe(file);if(!p.hasAudio||p.duration>3600)throw Error('Choose audio no longer than one hour.');
 const r=await run(['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','file,pipe','-ss',String(Math.min(15,Math.max(0,p.duration-45))),'-i',file,'-t','45','-vn','-ac','1','-ar','11025','-f','f32le','pipe:1']);
 if(r.code!==0||!r.stdout.length)throw Error('Could not analyze key.');
 const samples=new Float32Array(Math.floor(r.stdout.length/4));for(let i=0;i<samples.length;i++)samples[i]=r.stdout.readFloatLE(i*4);
 const key=djProduction.keyEstimate(samples);let beat={};try{beat=await services.beats(file);}catch{}
 return {bpm:beat.bpm||null,beats:Array.isArray(beat.beats)?beat.beats.slice(0,10000):[],key};}finally{djBusy=false;}
});
const djStemCache=new Map();let djLocalAi;
const stemEnv=()=>path.join(app.getPath('userData'),'stem-python');
ipcMain.handle('dj-model-status',async()=>{if(djBusy)throw Error('Another DJ job is running.');djBusy=true;try{return await stemSetup.checkStemModel(stemEnv());}finally{djBusy=false;}});
ipcMain.handle('dj-model-setup',async(ev)=>{if(djBusy)throw Error('Another DJ job is running.');const choice=await dialog.showMessageBox(win,{type:'question',title:'Install local stem engine?',message:'One-time internet download of free Python dependencies and Demucs model. Several GB of disk space may be required. No audio will be uploaded. Python 3.11 must already be installed.',buttons:['Cancel','Install local model'],defaultId:0,cancelId:0});if(choice.response!==1)return null;if(djBusy)throw Error('Another DJ job is running.');djBusy=true;try{const r=await stemSetup.installStemModel(stemEnv(),()=>{});djLocalAi=null;return r;}finally{djBusy=false;}});
async function stemCacheFile(key){const dir=path.join(app.getPath('userData'),'stem-cache-index');await fsp.mkdir(dir,{recursive:true});return path.join(dir,crypto.createHash('sha256').update(key).digest('hex')+'.json');}
async function validCachedStems(entry){if(!entry||!Array.isArray(entry.files)||entry.files.length!==5)return false;const root=path.resolve(app.getPath('userData'),'ai-media')+path.sep;if(!entry.files.every(f=>typeof f==='string'&&path.resolve(f).startsWith(root)))return false;return (await Promise.all(entry.files.map(f=>fsp.stat(f).then(s=>s.isFile()&&s.size>44).catch(()=>false)))).every(Boolean);}
ipcMain.handle('dj-stems',async(ev,file)=>{
 if(djBusy)throw Error('Another DJ analysis or render is running.');djBusy=true;let temp;
 try{file=djPath(file);if(!engine)throw Error(engineError);const st=await fsp.stat(file),key=JSON.stringify([file,st.size,st.mtimeMs]);const index=await stemCacheFile(key);let cached=djStemCache.get(key);if(!cached)try{cached=JSON.parse(await fsp.readFile(index,'utf8'));}catch{}if(await validCachedStems(cached))return cached;
 djLocalAi ||= createAiRunner({root:path.join(app.getPath('userData'),'ai-media'),script:path.join(ASSETS,'snowcut-ai.py'),ffmpeg:FFMPEG,kindOf,python:await stemSetup.chooseStemPython(stemEnv())});
 const r=await djLocalAi.run('stems',file,p=>{if(!ev.sender.isDestroyed())ev.sender.send('task-progress',{task:'local-ai',p,stage:'Local stem separation'});});
 const stems=r.files, out=path.join(path.dirname(stems[0]),'instrumental.wav');temp=out;
 const args=['-hide_banner','-loglevel','error','-nostdin','-y'];for(const f of stems.slice(1))args.push('-protocol_whitelist','file,pipe','-i',f);
 args.push('-filter_complex','[0:a][1:a][2:a]amix=inputs=3:normalize=0:duration=longest,alimiter=limit=0.95:level=false:latency=true[m]','-map','[m]','-ac','2','-c:a','pcm_s24le',out);
 const result=await run(args);if(result.code!==0)throw Error(result.stderr.slice(-1000)||'Instrumental reconstruction failed.');
 temp=null;const resultFiles={files:[...stems,out]};djStemCache.set(key,resultFiles);await fsp.writeFile(index,JSON.stringify(resultFiles),'utf8').catch(()=>{});if(djStemCache.size>24)djStemCache.delete(djStemCache.keys().next().value);return resultFiles;}finally{if(temp)await fsp.rm(temp,{force:true}).catch(()=>{});djBusy=false;}
});
ipcMain.handle('dj-stem-render',async(_e,job)=>{
 if(djBusy)throw Error('Another DJ analysis or render is running.');djBusy=true;let temp;
 try{if(!job||!Array.isArray(job.files)||job.files.length!==4)throw Error('Four stem files required.');
 const files=job.files.map(djPath);const meta=await Promise.all(files.map(probe));const durations=meta.map(p=>p.duration);
 if(meta.some(p=>!p.hasAudio)||durations.some(d=>!Number.isFinite(d)||d<=0||d>900)||Math.max(...durations)-Math.min(...durations)>.1)throw Error('Choose aligned stems no longer than 15 minutes.');
 const dir=path.join(app.getPath('videos'),'SnowCut','Mashups');await fsp.mkdir(dir,{recursive:true});const out=path.join(dir,'Stem Mix '+crypto.randomUUID().slice(0,12)+'.wav');temp=out;
 const r=await run(djProduction.stemRenderArgs(files,job.gains,out));if(r.code!==0)throw Error(r.stderr.slice(-1000)||'Stem export failed.');temp=null;return out;
 }finally{if(temp)await fsp.rm(temp,{force:true}).catch(()=>{});djBusy=false;}
});
ipcMain.handle('dj-open-session',async()=>{
 const pick=await dialog.showOpenDialog(win,{title:'Open SnowCut Mashup session',properties:['openFile'],filters:[{name:'Mashup JSON',extensions:['json']}]});
 if(pick.canceled||!pick.filePaths[0])return null;
 const file=pick.filePaths[0],stat=await fsp.stat(file);if(!stat.isFile()||stat.size>262144)throw Error('Invalid or oversized mashup session.');
 const s=JSON.parse(await fsp.readFile(file,'utf8'));if(!s||s.schema!==1||!Array.isArray(s.files)||s.files.length!==2||!Number.isFinite(s.bpm)||s.bpm<40||s.bpm>240||!['blend','crossfade','drop','alternating','bed'].includes(s.style))throw Error('Invalid mashup session.');
 const files=s.files.map(djPath);djProduction.renderArgs(files,s.rows,'wav','validation.wav');
 return {files,rows:s.rows,bpm:s.bpm,style:s.style};
});
ipcMain.handle('dj-energy',async(_e,file)=>{
 if(djBusy)throw Error('Another DJ analysis or render is running.');djBusy=true;
 try{file=djPath(file);const p=await probe(file);if(!p.hasAudio||!Number.isFinite(p.duration)||p.duration<=0||p.duration>900)throw Error('Energy analysis supports local tracks up to 15 minutes.');
 const r=await run(['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','file,pipe','-i',file,'-t','900','-vn','-ac','1','-ar','8000','-f','f32le','pipe:1']);
 if(r.code!==0||!r.stdout.length)throw Error('Could not decode track energy.');
 const samples=new Float32Array(Math.floor(r.stdout.length/4));for(let i=0;i<samples.length;i++)samples[i]=r.stdout.readFloatLE(i*4);
 return djProduction.energyProfile(samples,8000);
 }finally{djBusy=false;}
});
ipcMain.handle('dj-recommend',(_e,p,bpm,anchor,needed)=>{
 if(!p||!Array.isArray(p.sections)||p.sections.length>120||!Array.isArray(p.drops)||p.drops.length>8)throw Error('Invalid energy analysis.');
 return djProduction.recommendCues(p,bpm,anchor,needed);
});
ipcMain.handle('dj-arrange',(_e,style,bpm,tracks,bars)=>djProduction.makeArrangement(style,bpm,tracks,bars));
ipcMain.handle('dj-pitch-match',(_e,a,b)=>djProduction.pitchMatch(a,b));
ipcMain.handle('dj-stem-plan',(_e,mode,bpm,seconds,songs)=>djProduction.stemPlan(mode,bpm,seconds,songs));
ipcMain.handle('dj-stem-split',(_e,row,at)=>djProduction.splitStemRow(row,at));
ipcMain.handle('dj-open-reconstruction',async()=>{
 const pick=await dialog.showOpenDialog(win,{title:'Open Stem Studio session',properties:['openFile'],filters:[{name:'Stem Studio JSON',extensions:['json']}]});
 if(pick.canceled||!pick.filePaths[0])return null;
 const file=pick.filePaths[0],stat=await fsp.stat(file);if(!stat.isFile()||stat.size>262144)throw Error('Invalid session size.');
 const s=JSON.parse(await fsp.readFile(file,'utf8'));if(s?.schema!=='snowcut-stem-pro-1'||!Array.isArray(s.files)||![4,8].includes(s.files.length)||!Number.isFinite(s.bpm)||s.bpm<40||s.bpm>240)throw Error('Invalid Stem Studio session.');
 const files=s.files.map(djPath);djProduction.renderArgs(files,s.rows,'wav','validation.wav');return {files,rows:s.rows,bpm:s.bpm};
});
ipcMain.handle('dj-render',async(_e,job)=>{
 if(djBusy)throw Error('Another DJ analysis or render is running.');djBusy=true;let temp,intermediate;
 try{if(!job||!Array.isArray(job.files)||job.files.length<2||job.files.length>8||!['wav','flac'].includes(job.format))throw Error('Invalid mix.');
 const files=job.files.map(djPath),dir=path.join(app.getPath('videos'),'SnowCut','Mashups');await fsp.mkdir(dir,{recursive:true});
 const out=path.join(dir,'Mashup '+new Date().toISOString().replace(/[:.]/g,'-')+' '+crypto.randomUUID().slice(0,8)+'.'+job.format);temp=out;
 const target=job.target??null;if(target!==null&&![-11,-14,-16,-23].includes(target))throw Error('Invalid loudness target.');
 if(target!==null)intermediate=path.join(dir,'.unmastered-'+crypto.randomUUID()+'.wav');
 const args=djProduction.renderArgs(files,job.rows,intermediate?'wav':job.format,intermediate||out);
 const durations=await Promise.all(files.map(async f=>(await probe(f)).duration));for(const r of job.rows)if(r.offset+r.duration*r.tempo>durations[r.source]+.1)throw Error('A segment exceeds its source duration.');
 const result=await run(args);if(result.code!==0)throw Error(result.stderr.slice(-1000)||'Mix render failed.');
 if(intermediate){const measured=await run(djProduction.measureArgs(intermediate,target));if(measured.code!==0)throw Error('Loudness measurement failed.');const data=djProduction.parseLoudness(measured.stderr);const mastered=await run(djProduction.masterArgs(intermediate,out,job.format,target,data));if(mastered.code!==0)throw Error(mastered.stderr.slice(-1000)||'Mastering failed.');}
 temp=null;return out;
 }finally{if(temp)await fsp.rm(temp,{force:true}).catch(()=>{});if(intermediate)await fsp.rm(intermediate,{force:true}).catch(()=>{});djBusy=false;}
});

ipcMain.handle('kind-of', (_e, p) => kindOf(p));
ipcMain.handle('probe', (_e, p) => probe(p));
ipcMain.handle('thumbnail', (_e, p, kind, duration) => thumbnail(p, kind, duration).catch(() => null));
ipcMain.handle('waveform', (_e, p) => waveform(p).catch(() => null));
ipcMain.handle('make-proxy', (e, p, opts) => makeProxy(p, e.sender, opts || {}));
ipcMain.handle('file-exists', async (_e, p) => {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('save-project', async (_e, json, filePath, saveAs) => {
  let target = filePath;
  if (!target || saveAs) {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save project',
      defaultPath: target || path.join(app.getPath('videos'), 'My Film.snowcut'),
      filters: [{ name: 'SnowCut project', extensions: ['snowcut'] }],
    });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  await fsp.writeFile(target, json, 'utf8');
  return target;
});
ipcMain.handle('open-project', async (_e, givenPath) => {
  let p = givenPath;
  if (!p) {
    const r = await dialog.showOpenDialog(win, {
      title: 'Open project',
      properties: ['openFile'],
      filters: [{ name: 'SnowCut project', extensions: ['snowcut'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    p = r.filePaths[0];
  }
  return { path: p, json: await fsp.readFile(p, 'utf8') };
});
ipcMain.handle('pending-open', () => {
  const p = pendingOpen;
  pendingOpen = null;
  return p;
});
ipcMain.handle('relink-media', async (_e, name) => {
  const r = await dialog.showOpenDialog(win, { title: `Find "${name}"`, properties: ['openFile'], filters: MEDIA_FILTERS });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('pick-lut', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import a .cube LUT',
    properties: ['openFile'],
    filters: [{ name: '3D LUT', extensions: ['cube'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], text: await fsp.readFile(r.filePaths[0], 'utf8') };
});
ipcMain.handle('read-lut', async (_e, p) => {
  try {
    return await fsp.readFile(p, 'utf8');
  } catch {
    return null;
  }
});
ipcMain.handle('save-video-recording',async(_e,bytes)=>{
  const data=Buffer.from(bytes);if(!data.length||data.length>256*1024*1024)throw Error('Recording is empty or exceeds 256 MB.');
  const dir=path.join(app.getPath('videos'),'SnowCut','Recordings');await fsp.mkdir(dir,{recursive:true});
  const out=path.join(dir,'Capture-'+crypto.randomUUID()+'.webm');await fsp.writeFile(out,data);return out;
});
ipcMain.handle('asset-catalog',()=>require('./shared/local-assets').catalog());
ipcMain.handle('visual-catalog',()=>require('./shared/local-visuals').catalog());
let visualBusy=false;
ipcMain.handle('visual-generate',async(_e,id)=>{
  const {catalog,frame}=require('./shared/local-visuals');const item=catalog().find(x=>x.id===id);if(!item)throw Error('Unknown visual asset.');
  const dir=path.join(app.getPath('userData'),'generated-assets');await fsp.mkdir(dir,{recursive:true});const out=path.join(dir,id+'.webm');if(fs.existsSync(out))return out;
  if(visualBusy)throw Error('Another visual asset is rendering.');visualBusy=true;const tmp=out+'.'+crypto.randomUUID()+'.webm';
  try{const w=item.kind==='sticker'?320:640,h=item.kind==='sticker'?180:360,fps=24;const frames=Array.from({length:item.duration*fps},(_,j)=>frame(item,j/fps,w,h));
    const res=await run(['-hide_banner','-y','-f','rawvideo','-pixel_format','rgba','-video_size',w+'x'+h,'-framerate',String(fps),'-i','pipe:0','-an','-c:v','libvpx-vp9','-pix_fmt',item.kind==='sticker'?'yuva420p':'yuv420p','-auto-alt-ref','0','-b:v','0','-crf','26',tmp],{input:Buffer.concat(frames)});if(res.code!==0)throw Error('Visual rendering failed: '+res.stderr.slice(-600));await fsp.rename(tmp,out);return out;
  }finally{visualBusy=false;await fsp.rm(tmp,{force:true}).catch(()=>{});}
});
ipcMain.handle('asset-generate',async(_e,id)=>{
  const {catalog,wav}=require('./shared/local-assets');const item=catalog().find(x=>x.id===id);if(!item)throw Error('Unknown asset.');
  const dir=path.join(app.getPath('userData'),'generated-assets');await fsp.mkdir(dir,{recursive:true});
  const out=path.join(dir,id+'.wav');if(!fs.existsSync(out)){const data=wav(item);const tmp=out+'.'+crypto.randomUUID()+'.part';await fsp.writeFile(tmp,data);await fsp.rename(tmp,out).catch(async err=>{await fsp.rm(tmp,{force:true});if(!fs.existsSync(out))throw err;});}return out;
});
ipcMain.handle('pick-export-path', async (_e, name, format='mp4') => {
  if(!['mp4','gif','mp3','wav','flac'].includes(format))throw Error('Unsupported format.');
  const r = await dialog.showSaveDialog(win, {
    title: 'Export film',
    defaultPath: path.join(app.getPath('videos'), (name || 'My Film').replace(/[\\/:*?"<>|]/g, '') + '.'+format),
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  });
  return r.canceled ? null : r.filePath;
});
ipcMain.handle('start-export', (e, job, files) => startExport(e.sender, job, files));
ipcMain.handle('cancel-export', () => {
  if (currentExport) {
    currentExport.cancelled = true;
    currentExport.proc.kill();
  }
  return true;
});
ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('open-path',(_e,p)=>{if(typeof p!=='string'||!path.isAbsolute(p))throw Error('Choose a local file or folder.');return shell.openPath(p);});
ipcMain.handle('set-dirty', (_e, d) => {
  dirty = !!d;
  return true;
});
ipcMain.handle('set-title', (_e, t) => {
  if (win) win.setTitle(t);
  return true;
});
ipcMain.handle('close-now', () => {
  dirty = false;
  if (win) win.close();
  return true;
});
ipcMain.handle('app-info', () => ({ version: app.getVersion(), ffmpeg: FFMPEG, ffmpegReady: Boolean(engine), ffmpegError: engine ? null : engineError }));

// ---------------------------------------------------------------- v2 services
const taskProgress = (e, task) => (d) => !e.sender.isDestroyed() && e.sender.send('task-progress', { task, ...d });
ipcMain.handle('beats', (_e, p) => services.beats(p));
ipcMain.handle('color-stats', (_e, p, kind, a, b) => services.colorStats(p, kind, a, b));
ipcMain.handle('stabilize', (e, p) => services.stabilize(p, taskProgress(e, `stab:${p}`)));
ipcMain.handle('clean-audio', (e, p, level) => services.cleanAudio(p, level, taskProgress(e, `clean:${p}`)));
ipcMain.handle('captions', (e, job, files, opts) => makeCaptions(e.sender, job, files, opts || {}));
ipcMain.handle('whisper-status', (_e, model) => services.whisperStatus(model));
ipcMain.handle('offline-model-status',()=>services.offlineModelStatus());
ipcMain.handle('offline-model-folder',async()=>{const st=await services.offlineModelStatus();await fsp.mkdir(st.folder,{recursive:true});return shell.openPath(st.folder);});
ipcMain.handle('offline-model-install',async(e,kind,id)=>{
  if(modelSetupActive)throw Error('A model installation is already in progress.');
  const st=await services.offlineModelStatus();
  if(!['voice','speech'].includes(kind)||!(kind==='voice'?st.voices:st.speech).some(x=>x.id===id))throw Error('Unknown model.');
  const approval=await dialog.showMessageBox(win,{type:'question',title:'Install offline model',message:'Download '+id+' for offline use?',detail:'One-time internet download. No API key, account, tokens or paid service. No media or script is sent.',buttons:['Cancel','Download free model'],defaultId:0,cancelId:0});
  if(approval.response!==1)return null;
  if(modelSetupActive)throw Error('A model installation is already in progress.');
  modelSetupActive=true;
  try{return await services.installOfflineModel(kind,id,taskProgress(e,'offline-setup'));}
  finally{modelSetupActive=false;}
});
ipcMain.handle('tts-voices', (_e, engine) => services.listVoices(engine));
ipcMain.handle('tts-speak', (e, opts) => services.speak(opts, taskProgress(e, 'tts')));
ipcMain.handle('set-secret',()=>{throw Error('API credentials are not used in SnowCut Offline.');});
ipcMain.handle('has-secret',()=>false);
ipcMain.handle('platform', () => process.platform);
ipcMain.handle('pick-image', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a logo (PNG with transparency works best)', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('resolve-rel', async (_e, projectPath, rel) => {
  if (!projectPath || !rel) return null;
  const p = path.resolve(path.dirname(projectPath), rel);
  try {
    await fsp.access(p);
    return p;
  } catch {
    return null;
  }
});
ipcMain.handle('collect', async (e, name, files) => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose where to put the collected project folder', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return services.collect(r.filePaths[0], name, files, taskProgress(e, 'collect'));
});
ipcMain.handle('save-text', async (_e, defaultName, text, ext) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('videos'), defaultName), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled || !r.filePath) return null;
  await fsp.writeFile(r.filePath, text, 'utf8');
  return r.filePath;
});
ipcMain.handle('write-project', async (_e, p, json) => {
  await fsp.writeFile(p, json, 'utf8');
  return p;
});

// ---------------------------------------------------------------- v3 services
ipcMain.handle('transcribe-media', (e, p, opts) => services2.transcribeMedia(p, opts || {}, taskProgress(e, `transcript:${p}`)));
ipcMain.handle('detect-silence', (_e, p, opts) => services2.detectSilence(p, opts || {}));
ipcMain.handle('detect-scenes', (e, p, opts) => services2.detectScenes(p, opts || {}, taskProgress(e, `scenes:${p}`)));
ipcMain.handle('sync-audio', (e, ref, other, opts) => services2.syncAudio(ref, other, opts || {}, taskProgress(e, 'sync')));
ipcMain.handle('freeze-frame', (_e, p, t) => services2.freezeFrame(p, t));
ipcMain.handle('reverse-clip', (e, p, a, d, hasAudio) => services2.reverseClip(p, a, d, hasAudio, taskProgress(e, `reverse:${p}`)));
ipcMain.handle('save-recording', (_e, bytes, name) => services2.saveRecording(bytes, name));
ipcMain.handle('list-sfx', () => services2.listSfx());
ipcMain.handle('brand-kit', () => services2.getBrandKit());
ipcMain.handle('save-brand-kit', (_e, kit) => services2.saveBrandKit(kit));
ipcMain.handle('pick-font', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a font file', properties: ['openFile'], filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return services2.importFont(r.filePaths[0]);
});
ipcMain.handle('pick-file', async (_e, title, exts) => {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [{ name: 'Files', extensions: exts }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('translate', (_e, texts, target, source) => services2.deeplTranslate(texts, target, source));
ipcMain.handle('yt-status', () => services2.ytStatus());
ipcMain.handle('yt-connect', (_e, opts) => services2.ytConnect(opts || {}));
ipcMain.handle('yt-disconnect', () => services2.ytDisconnect());
ipcMain.handle('yt-upload', (e, opts) => services2.ytUpload(opts, taskProgress(e, 'upload')));
ipcMain.handle('copy-text', (_e, text) => {
  clipboard.writeText(String(text));
  return true;
});
ipcMain.handle('save-image', async (_e, defaultName, dataUrl) => {
  const ext = /^data:image\/png/.test(dataUrl) ? 'png' : 'jpg';
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('videos'), `${defaultName}.${ext}`), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled || !r.filePath) return null;
  await fsp.writeFile(r.filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return r.filePath;
});
ipcMain.handle('temp-image', async (_e, name, dataUrl) => {
  const dir = path.join(app.getPath('userData'), 'thumbnails');
  await fsp.mkdir(dir, { recursive: true });
  const ext = /^data:image\/png/.test(dataUrl) ? 'png' : 'jpg';
  const p = path.join(dir, `${name.replace(/[^\w.-]+/g, '_')}.${ext}`);
  await fsp.writeFile(p, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return p;
});
ipcMain.handle('temp-text', async (_e, name, text) => {
  const dir = path.join(app.getPath('userData'), 'temp');
  await fsp.mkdir(dir, { recursive: true });
  const p = path.join(dir, String(name).replace(/[^\w.-]+/g, '_'));
  await fsp.writeFile(p, text, 'utf8');
  return p;
});
// Caption files written next to an exported video (only .srt beside a file we exported).
ipcMain.handle('write-beside', async (_e, videoPath, suffix, text) => {
  if (!/^[\w.-]+\.srt$/.test(suffix)) throw new Error('Not allowed');
  const p = videoPath.replace(/\.[^.\\/]+$/, '') + suffix;
  await fsp.writeFile(p, text, 'utf8');
  return p;
});
