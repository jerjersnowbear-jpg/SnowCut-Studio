'use strict';
// SnowCut Studio 3 services (main process): transcripts of media files,
// silence and scene detection, syncing a separate microphone, freeze frames,
// reversed clips, saved recordings, sound effects, brand kit storage,
// caption translation (DeepL) and YouTube publishing.
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const base = require('./services');

let ctx = null;
function init(c) {
  ctx = c;
}
const userDir = (...p) => path.join(ctx.app.getPath('userData'), ...p);
const ff = (args, opts) => base.runProc(ctx.FFMPEG, args, opts);
const doFetch=(...a)=>{if(ctx?.offlineOnly)throw Error('Cloud requests disabled in SnowCut Offline.');return (ctx.fetch||globalThis.fetch)(...a);};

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

// ------------------------------------------------------------------ transcripts
const transcriptJobs = new Map();
/** Word-level transcript of a whole media file, in media seconds. Cached. */
async function transcribeMedia(file, opts = {}, progress = () => {}) {
  const model = opts.model || 'base.en';
  const language = opts.language || 'en';
  const key = await hashFile(file, `${model}|${language}`);
  const out = userDir('transcripts', `${key}.json`);
  if (await exists(out)) return JSON.parse(await fsp.readFile(out, 'utf8'));
  if (transcriptJobs.has(out)) return transcriptJobs.get(out);
  const job = (async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'snowcut-tr-'));
    try {
      const wav = path.join(dir, 'audio.wav');
      progress({ stage: 'Reading the sound', p: 0 });
      const r = await ff(['-hide_banner', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
      if (r.code !== 0) throw new Error('Could not read the sound in this file.');
      const words = await base.transcribe(wav, { model, language }, progress);
      await fsp.mkdir(userDir('transcripts'), { recursive: true });
      await fsp.writeFile(out, JSON.stringify(words));
      return words;
    } finally {
      fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  })();
  transcriptJobs.set(out, job);
  try {
    return await job;
  } finally {
    transcriptJobs.delete(out);
  }
}

// ------------------------------------------------------------------ silence + scenes
/** Quiet stretches of a file: [{start, end}] in media seconds. */
async function detectSilence(file, { noise = -35, min = 0.5 } = {}) {
  const { stderr, code } = await ff(['-hide_banner', '-nostats', '-i', file, '-vn', '-af', `silencedetect=noise=${noise}dB:d=${min}`, '-f', 'null', '-']);
  if (code !== 0) throw new Error('Could not read the sound in this file.');
  const dur = await durationOf(file);
  const out = [];
  let start = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = /silence_start: (-?[\d.]+)/.exec(line);
    const e = /silence_end: ([\d.]+)/.exec(line);
    if (s) start = Math.max(0, parseFloat(s[1]));
    if (e && start != null) {
      out.push({ start, end: parseFloat(e[1]) });
      start = null;
    }
  }
  if (start != null && dur > start) out.push({ start, end: dur });
  return out;
}

/** Shot changes in a video file, in media seconds. */
async function detectScenes(file, { threshold = 0.3, from = 0, to = 0 } = {}, progress = () => {}) {
  const dur = await durationOf(file);
  const args = ['-hide_banner', '-nostats'];
  if (from > 0) args.push('-ss', String(from));
  if (to > from) args.push('-t', String(to - from));
  args.push('-i', file, '-an', '-vf', `scale=320:-2,select=gt(scene\\,${threshold}),showinfo`, '-f', 'null', '-');
  const span = to > from ? to - from : dur - from;
  const { stderr, code } = await ff(args, {
    onStderr: (s) => {
      const m = /time=(\d+):(\d+):([\d.]+)/.exec(s);
      if (m && span > 0) progress({ stage: 'Looking for shot changes', p: Math.min(1, (+m[1] * 3600 + +m[2] * 60 + parseFloat(m[3])) / span) });
    },
  });
  if (code !== 0) throw new Error('Could not read this video.');
  const times = [];
  for (const m of stderr.matchAll(/pts_time:([\d.]+)/g)) {
    const t = from + parseFloat(m[1]);
    if (!times.length || t - times[times.length - 1] > 0.4) times.push(Math.round(t * 1000) / 1000);
  }
  return times;
}

// ------------------------------------------------------------------ mic sync
async function decodeMono(file, rate, start = 0, dur = 0) {
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (start > 0) args.push('-ss', String(start));
  if (dur > 0) args.push('-t', String(dur));
  args.push('-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1');
  const { stdout, code } = await ff(args);
  if (code !== 0) throw new Error(`Could not read the sound in ${path.basename(file)}.`);
  const buf = Buffer.from(stdout);
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + Math.floor(buf.length / 4) * 4));
}
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}
/** Onset envelope at 1 kHz: positive changes of the short-term loudness. */
function onsets(x, rate) {
  const hop = Math.round(rate / 1000);
  const n = Math.floor(x.length / hop);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < hop; k++) s += x[i * hop + k] * x[i * hop + k];
    e[i] = Math.log(1e-6 + Math.sqrt(s / hop));
  }
  const d = new Float64Array(n);
  for (let i = 1; i < n; i++) d[i] = Math.max(0, e[i] - e[i - 1]);
  let mean = 0;
  for (const v of d) mean += v;
  mean /= Math.max(1, n);
  for (let i = 0; i < n; i++) d[i] -= mean;
  return d;
}
/**
 * Finds where a separate recording lines up with a reference clip.
 * Returns {offset, confidence}: reference media time = other time + offset.
 */
async function syncAudio(refFile, otherFile, { refIn = 0, refDur = 0 } = {}, progress = () => {}) {
  const RATE = 8000;
  progress({ stage: 'Listening to both recordings', p: 0.1 });
  const span = Math.min(refDur || 90, 90);
  const ref = onsets(await decodeMono(refFile, RATE, refIn, span), RATE);
  progress({ stage: 'Listening to both recordings', p: 0.4 });
  const other = onsets(await decodeMono(otherFile, RATE, 0, 600), RATE);
  if (ref.length < 500 || other.length < 500) throw new Error('One of the recordings is too short or silent to sync.');
  progress({ stage: 'Matching the sound', p: 0.7 });
  let N = 1;
  while (N < ref.length + other.length) N <<= 1;
  const ar = new Float64Array(N);
  const ai = new Float64Array(N);
  const br = new Float64Array(N);
  const bi = new Float64Array(N);
  ar.set(other);
  br.set(ref);
  fft(ar, ai);
  fft(br, bi);
  for (let i = 0; i < N; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const im = ai[i] * br[i] - ar[i] * bi[i];
    ar[i] = r;
    ai[i] = im;
  }
  fft(ar, ai, true);
  let best = -Infinity;
  let bestLag = 0;
  let second = -Infinity;
  const vals = [];
  for (let i = 0; i < N; i++) {
    const lag = i < N / 2 ? i : i - N;
    if (lag > other.length || -lag > ref.length) continue;
    const v = ar[i];
    vals.push(v);
    if (v > best) {
      best = v;
      bestLag = lag;
    }
  }
  for (let i = 0; i < N; i++) {
    const lag = i < N / 2 ? i : i - N;
    if (Math.abs(lag - bestLag) > 50 && ar[i] > second && !(lag > other.length || -lag > ref.length)) second = ar[i];
  }
  vals.sort((a, b) => a - b);
  const med = vals[Math.floor(vals.length / 2)] || 0;
  const confidence = Math.max(0, Math.min(1, (best - second) / Math.max(1e-9, best - med) * 2));
  progress({ stage: 'Matching the sound', p: 1 });
  return { offset: refIn - bestLag / 1000, confidence: Math.round(confidence * 100) / 100 };
}

// ------------------------------------------------------------------ freeze + reverse
async function freezeFrame(file, time) {
  const dir = userDir('frames');
  await fsp.mkdir(dir, { recursive: true });
  const key = await hashFile(file, String(Math.round(time * 1000)));
  const out = path.join(dir, `${key}.png`);
  if (await exists(out)) return out;
  await ff(['-hide_banner', '-y', '-ss', String(Math.max(0, time)), '-i', file, '-frames:v', '1', out]);
  if (!(await exists(out))) {
    // Near the very end there may be no frame after the seek point: take the
    // last frame of a short window instead.
    await ff(['-hide_banner', '-y', '-ss', String(Math.max(0, time - 0.5)), '-t', '0.6', '-i', file, '-update', '1', out]);
  }
  if (!(await exists(out))) throw new Error('Could not grab that frame.');
  return out;
}

const reverseJobs = new Map();
/** Reversed copy of part of a video (sound reversed too). Built in 2 second pieces to keep memory low. */
async function reverseClip(file, inPoint, dur, hasAudio, progress = () => {}) {
  const dir = userDir('reversed');
  await fsp.mkdir(dir, { recursive: true });
  const key = await hashFile(file, `${inPoint.toFixed(3)}|${dur.toFixed(3)}`);
  const out = path.join(dir, `${key}.mp4`);
  if (await exists(out)) return out;
  if (reverseJobs.has(out)) return reverseJobs.get(out);
  const job = (async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'snowcut-rev-'));
    try {
      const STEP = 2;
      const n = Math.max(1, Math.ceil(dur / STEP - 1e-6));
      const parts = [];
      for (let k = 0; k < n; k++) {
        const s = inPoint + k * STEP;
        const len = Math.min(STEP, inPoint + dur - s);
        const part = path.join(tmp, `p${k}.mkv`);
        const args = ['-hide_banner', '-y', '-ss', s.toFixed(3), '-t', len.toFixed(3), '-i', file, '-map', '0:v:0', '-vf', 'reverse,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16'];
        if (hasAudio) args.push('-map', '0:a:0', '-af', 'areverse', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2');
        args.push(part);
        const r = await ff(args);
        if (r.code !== 0) throw new Error('Could not reverse this clip.');
        parts.push({ part, len });
        progress({ stage: 'Reversing', p: (k + 1) / n });
      }
      const list = path.join(tmp, 'list.txt');
      await fsp.writeFile(list, parts.reverse().map((p) => `file '${p.part.replace(/\\/g, '/').replace(/'/g, "'\\''")}'\nduration ${p.len.toFixed(3)}`).join('\n'));
      const r = await ff(['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out + '.part.mp4']);
      if (r.code !== 0) throw new Error('Could not join the reversed pieces.');
      await fsp.rename(out + '.part.mp4', out);
      return out;
    } finally {
      fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  })();
  reverseJobs.set(out, job);
  try {
    return await job;
  } finally {
    reverseJobs.delete(out);
  }
}

// ------------------------------------------------------------------ recordings
/** Saves a voiceover recording (WebM from the browser) as a WAV file. */
async function saveRecording(bytes, name = 'Voiceover') {
  const dir = path.join(ctx.app.getPath('videos'), 'SnowCut', 'Recordings');
  await fsp.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)+(name==='DJ Mix'?' '+require('crypto').randomUUID().slice(0,8):'');
  const webm = path.join(dir, `${name} ${stamp}.webm`);
  const wav = path.join(dir, `${name} ${stamp}.wav`);
  await fsp.writeFile(webm, Buffer.from(bytes));
  const r = await ff(['-hide_banner', '-y', '-i', webm, '-vn', '-ac', name==='DJ Mix'?'2':'1', '-ar', '48000', '-c:a', 'pcm_s16le', wav]);
  if (r.code !== 0) throw new Error('Could not save the recording.');
  await fsp.rm(webm, { force: true });
  return wav;
}

// ------------------------------------------------------------------ sound effects + brand kit
async function listSfx() {
  const dir = path.join(ctx.ASSETS, 'sfx');
  try {
    const list = JSON.parse(await fsp.readFile(path.join(dir, 'index.json'), 'utf8'));
    return list.map((s) => ({ ...s, path: path.join(dir, s.file) }));
  } catch {
    return [];
  }
}

async function getBrandKit() {
  try {
    return JSON.parse(await fsp.readFile(userDir('brandkit.json'), 'utf8'));
  } catch {
    return null;
  }
}
async function saveBrandKit(kit) {
  await fsp.mkdir(userDir(), { recursive: true });
  await fsp.writeFile(userDir('brandkit.json'), JSON.stringify(kit, null, 1));
  return true;
}
/** Copies a font file into the app's font folder so the brand kit keeps working. */
async function importFont(file) {
  const dir = userDir('fonts');
  await fsp.mkdir(dir, { recursive: true });
  const out = path.join(dir, path.basename(file));
  await fsp.copyFile(file, out);
  return out;
}

// ------------------------------------------------------------------ translation (DeepL)
async function deeplTranslate(texts, target, source = null) {
  if(ctx?.offlineOnly)throw Error('Cloud translation disabled. Use offline English captions.');
  const key = await base.getSecret('deepl');
  if (!key) throw new Error('Add your DeepL API key first (free at deepl.com/pro-api).');
  const host = key.trim().endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    const body = { text: batch, target_lang: target.toUpperCase() };
    if (source) body.source_lang = source.toUpperCase();
    const res = await doFetch(`${process.env.SNOWCUT_DEEPL_BASE || host}/v2/translate`, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${key.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 403) throw new Error('DeepL did not accept the API key.');
    if (res.status === 456) throw new Error('Your DeepL monthly character limit is used up.');
    if (!res.ok) throw new Error(`DeepL error ${res.status}`);
    const json = await res.json();
    out.push(...json.translations.map((t) => t.text));
  }
  return out;
}

// ------------------------------------------------------------------ YouTube
const YT = {
  auth: () => process.env.SNOWCUT_YT_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth',
  token: () => process.env.SNOWCUT_YT_TOKEN || 'https://oauth2.googleapis.com/token',
  api: () => process.env.SNOWCUT_YT_API || 'https://www.googleapis.com',
};
const SCOPES = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl';
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function ytStatus() {
  if(ctx?.offlineOnly)return {connected:false,hasClient:false,offline:true};
  const refresh = await base.getSecret('youtube_refresh');
  const client = await base.getSecret('youtube_client');
  let channel = null;
  try {
    channel = JSON.parse((await base.getSecret('youtube_channel')) || 'null');
  } catch {}
  return { connected: !!refresh, hasClient: !!client, channel };
}

/** Sign in with Google (desktop OAuth with PKCE and a loopback redirect). */
async function ytConnect({ clientId, clientSecret } = {}) {
  if(ctx?.offlineOnly)throw Error('Online publishing disabled.');
  if (clientId) await base.setSecret('youtube_client', JSON.stringify({ clientId: clientId.trim(), clientSecret: (clientSecret || '').trim() }));
  const client = JSON.parse((await base.getSecret('youtube_client')) || 'null');
  if (!client?.clientId) throw new Error('Add your Google OAuth client ID first.');
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(12));
  const { code, redirect } = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (!u.searchParams.get('code') && !u.searchParams.get('error')) {
        res.writeHead(404);
        res.end();
        return;
      }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><body style="font-family:sans-serif;background:#111;color:#eee;text-align:center;padding:60px"><h2>${ok ? 'SnowCut Studio is connected to YouTube.' : 'Sign-in was cancelled.'}</h2><p>You can close this tab and go back to SnowCut.</p></body></html>`);
      server.close();
      clearTimeout(timer);
      if (ok) resolve({ code: u.searchParams.get('code'), redirect: `http://127.0.0.1:${server.address()?.port || port}` });
      else reject(new Error('YouTube sign-in was cancelled.'));
    });
    let port = 0;
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('YouTube sign-in timed out.'));
    }, 5 * 60 * 1000);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      const params = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: `http://127.0.0.1:${port}`,
        response_type: 'code',
        scope: SCOPES,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
        state,
      });
      (ctx.openExternal || (() => {}))(`${YT.auth()}?${params}`);
    });
  });
  const tok = await tokenRequest({ code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier });
  if (!tok.refresh_token) throw new Error('Google did not return a sign-in token. Try again.');
  await base.setSecret('youtube_refresh', tok.refresh_token);
  accessCache = { token: tok.access_token, until: Date.now() + (tok.expires_in || 3000) * 1000 - 60000 };
  let channel = null;
  try {
    const res = await api('GET', '/youtube/v3/channels?part=snippet&mine=true');
    const it = res.items?.[0];
    if (it) channel = { id: it.id, title: it.snippet?.title };
  } catch {}
  await base.setSecret('youtube_channel', JSON.stringify(channel));
  return { connected: true, channel };
}
async function ytDisconnect() {
  await base.setSecret('youtube_refresh', '');
  await base.setSecret('youtube_channel', '');
  accessCache = null;
  return true;
}
async function tokenRequest(fields) {
  const res = await doFetch(YT.token(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google sign-in failed: ${json.error_description || json.error || res.status}`);
  return json;
}
let accessCache = null;
async function accessToken() {
  if (accessCache && accessCache.until > Date.now()) return accessCache.token;
  const refresh = await base.getSecret('youtube_refresh');
  const client = JSON.parse((await base.getSecret('youtube_client')) || 'null');
  if (!refresh || !client) throw new Error('Connect your YouTube channel first.');
  const tok = await tokenRequest({ refresh_token: refresh, client_id: client.clientId, client_secret: client.clientSecret, grant_type: 'refresh_token' });
  accessCache = { token: tok.access_token, until: Date.now() + (tok.expires_in || 3000) * 1000 - 60000 };
  return accessCache.token;
}
async function api(method, url, body, headers = {}) {
  const res = await doFetch(YT.api() + url, { method, headers: { Authorization: `Bearer ${await accessToken()}`, ...headers }, body });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {}
  if (!res.ok) throw new Error(json.error?.message || `YouTube error ${res.status}`);
  return json;
}

/**
 * Uploads a video with title, description, tags, privacy, captions and a
 * thumbnail. Resumable upload in 8 MB pieces with progress.
 */
async function ytUpload(opts, progress = () => {}) {
  if(ctx?.offlineOnly)throw Error('Online publishing disabled.');
  const { file, title, description = '', tags = [], privacy = 'private', madeForKids = false, categoryId = '22', captions = [], thumbnail = null } = opts;
  const size = (await fsp.stat(file)).size;
  const meta = {
    snippet: { title: String(title || 'Untitled').slice(0, 100), description: String(description).slice(0, 5000), tags: tags.slice(0, 30), categoryId: String(categoryId) },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: !!madeForKids },
  };
  progress({ stage: 'Starting upload', p: 0 });
  const start = await doFetch(`${YT.api()}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
    body: JSON.stringify(meta),
  });
  if (!start.ok) {
    const j = await start.json().catch(() => ({}));
    throw new Error(j.error?.message || `YouTube refused the upload (${start.status}).`);
  }
  const session = start.headers.get('location');
  if (!session) throw new Error('YouTube did not start the upload.');
  const CHUNK = 8 * 1024 * 1024;
  const fh = await fsp.open(file, 'r');
  let offset = 0;
  let video = null;
  let retries = 0;
  try {
    while (offset < size) {
      const len = Math.min(CHUNK, size - offset);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, offset);
      let res;
      try {
        res = await doFetch(session, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Length': String(len), 'Content-Range': `bytes ${offset}-${offset + len - 1}/${size}` },
          body: buf,
          redirect: 'manual',
        });
      } catch (e) {
        if (++retries > 5) throw new Error('The connection to YouTube keeps dropping. Try again later.');
        await new Promise((r) => setTimeout(r, 2000 * retries));
        const st = await doFetch(session, { method: 'PUT', headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Range': `bytes */${size}` }, redirect: 'manual' });
        const range = st.headers.get('range');
        offset = range ? Number(/-(\d+)/.exec(range)[1]) + 1 : 0;
        continue;
      }
      if (res.status === 308) {
        const range = res.headers.get('range');
        offset = range ? Number(/-(\d+)/.exec(range)[1]) + 1 : offset;
        retries = 0;
      } else if (res.ok) {
        video = await res.json();
        offset = size;
      } else if (res.status >= 500 && ++retries <= 5) {
        await new Promise((r) => setTimeout(r, 2000 * retries));
      } else {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error?.message || `Upload failed (${res.status}).`);
      }
      progress({ stage: 'Uploading', p: offset / size });
    }
  } finally {
    await fh.close();
  }
  if (!video?.id) throw new Error('YouTube did not confirm the upload.');
  const warnings = [];
  for (const c of captions) {
    try {
      progress({ stage: `Adding captions (${c.name || c.language})`, p: 1 });
      const boundary = 'snowcut' + crypto.randomBytes(8).toString('hex');
      const srt = await fsp.readFile(c.path);
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ snippet: { videoId: video.id, language: c.language || 'en', name: c.name || '', isDraft: false } })}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        srt,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      await api('POST', '/upload/youtube/v3/captions?part=snippet&uploadType=multipart', body, { 'Content-Type': `multipart/related; boundary=${boundary}` });
    } catch (e) {
      warnings.push(`Captions (${c.language}): ${e.message}`);
    }
  }
  if (thumbnail) {
    try {
      progress({ stage: 'Setting the thumbnail', p: 1 });
      const img = await fsp.readFile(thumbnail);
      await api('POST', `/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(video.id)}&uploadType=media`, img, { 'Content-Type': thumbnail.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' });
    } catch (e) {
      warnings.push(`Thumbnail: ${e.message} (custom thumbnails need a verified YouTube account)`);
    }
  }
  return { id: video.id, url: `https://youtu.be/${video.id}`, studio: `https://studio.youtube.com/video/${video.id}/edit`, warnings };
}

module.exports = {
  init,
  transcribeMedia,
  detectSilence,
  detectScenes,
  syncAudio,
  freezeFrame,
  reverseClip,
  saveRecording,
  listSfx,
  getBrandKit,
  saveBrandKit,
  importFont,
  deeplTranslate,
  ytStatus,
  ytConnect,
  ytDisconnect,
  ytUpload,
  _test: { onsets, fft },
};
