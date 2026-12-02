'use strict';
// Main-process service tests in plain Node (no Electron): silence and scene
// detection, mic sync, freeze frame, reverse, recordings, DeepL and the full
// YouTube sign-in + resumable upload flow against a local mock server.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

const FF = process.argv[2] || require('ffmpeg-static');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snowcut-svc-'));
const M = (f) => path.join(work, f);
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const base = require('../services');
const s2 = require('../services2');
const ctx = {
  app: { getPath: (n) => path.join(work, n) },
  FFMPEG: FF,
  ASSETS: path.join(__dirname, '..', 'assets'),
  safeStorage: { isEncryptionAvailable: () => false },
  net: { fetch: globalThis.fetch },
};
base.init(ctx);
s2.init(ctx);
const fails = [];
const check = (ok, msg) => {
  console.log(ok ? 'ok  ' : 'FAIL', msg);
  if (!ok) fails.push(msg);
};

(async () => {
  // ---------- silence: tone 0-2, silence 2-3.5, tone 3.5-5
  ff(['-f', 'lavfi', '-i', 'sine=f=300:d=5', '-af', "volume='if(between(t,2,3.5),0,1)':eval=frame", M('talk.wav')]);
  const sil = await s2.detectSilence(M('talk.wav'), { noise: -40, min: 0.5 });
  check(sil.length === 1 && Math.abs(sil[0].start - 2) < 0.05 && Math.abs(sil[0].end - 3.5) < 0.05, `silence found ${JSON.stringify(sil)}`);

  // ---------- scenes: three different test patterns
  ff(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=2', '-f', 'lavfi', '-i', 'smptebars=s=640x360:r=25:d=2', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360:r=25:d=2', '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('shots.mp4')]);
  const sc = await s2.detectScenes(M('shots.mp4'), { threshold: 0.3 });
  check(sc.length === 2 && Math.abs(sc[0] - 2) < 0.1 && Math.abs(sc[1] - 4) < 0.1, `scene cuts ${JSON.stringify(sc)}`);

  // ---------- mic sync: camera audio = clicks; mic file starts 1.37 s earlier with different tone/noise
  const clicks = [0.5, 1.1, 2.0, 2.3, 3.7, 4.1, 5.6, 6.2, 7.9, 8.3, 9.5];
  const expr = clicks.map((c) => `between(t,${c},${c + 0.04})`).join('+');
  ff(['-f', 'lavfi', '-i', `anoisesrc=d=11:c=white:a=0.6,volume='0.02+(${expr})':eval=frame`, '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=25:d=11', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', M('cam.mp4')]);
  const off = 1.37;
  const expr2 = clicks.map((c) => `between(t,${c + off},${c + off + 0.04})`).join('+');
  ff(['-f', 'lavfi', '-i', `anoisesrc=d=14:c=pink:a=0.5,volume='0.01+0.8*(${expr2})':eval=frame,lowpass=f=3000`, M('mic.wav')]);
  const sy = await s2.syncAudio(M('cam.mp4'), M('mic.wav'), { refIn: 0, refDur: 11 });
  // camera time = mic time + offset  ->  offset = -1.37
  check(Math.abs(sy.offset - -off) < 0.01 && sy.confidence > 0.3, `mic sync ${JSON.stringify(sy)}`);
  const sy2 = await s2.syncAudio(M('cam.mp4'), M('mic.wav'), { refIn: 3, refDur: 6 });
  check(Math.abs(sy2.offset - -off) < 0.01, `mic sync from mid clip ${JSON.stringify(sy2)}`);

  // ---------- freeze frame + reverse
  const png = await s2.freezeFrame(M('shots.mp4'), 3);
  check(fs.existsSync(png) && fs.statSync(png).size > 1000, 'freeze frame saved');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=5', '-f', 'lavfi', '-i', 'sine=f=440:d=5', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', M('fwd.mp4')]);
  const rev = await s2.reverseClip(M('fwd.mp4'), 0.5, 4.2, true);
  const probe = require('child_process').spawnSync(FF, ['-hide_banner', '-i', rev], { encoding: 'utf8' }).stderr;
  const dm = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
  const d = +dm[3] + +dm[2] * 60;
  check(Math.abs(d - 4.2) < 0.15 && /Audio/.test(probe), `reversed clip ${d}s with audio`);
  // first frame of the reversed clip should match the frame at 4.66 s of the original
  const fa = execFileSync(FF, ['-loglevel', 'error', '-i', rev, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '32x18', '-']);
  const fb = execFileSync(FF, ['-loglevel', 'error', '-ss', '4.66', '-i', M('fwd.mp4'), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '32x18', '-']);
  const fc = execFileSync(FF, ['-loglevel', 'error', '-ss', '0.6', '-i', M('fwd.mp4'), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '32x18', '-']);
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  check(diff(fa, fb) < diff(fa, fc), `reversed starts at the end (${diff(fa, fb).toFixed(1)} vs ${diff(fa, fc).toFixed(1)})`);

  // ---------- recording save (webm -> wav)
  ff(['-f', 'lavfi', '-i', 'sine=f=200:d=2', '-c:a', 'libopus', M('rec.webm')]);
  const wav = await s2.saveRecording(fs.readFileSync(M('rec.webm')));
  check(fs.existsSync(wav) && /\.wav$/.test(wav), `recording saved ${path.basename(wav)}`);

  // ---------- sound effects index
  const sfx = await s2.listSfx();
  check(sfx.length >= 12 && sfx.every((x) => fs.existsSync(x.path)), `sound effects listed (${sfx.length})`);

  // ---------- mock server for DeepL + YouTube
  const state = { chunks: 0, bytes: 0, failedOnce: false, captions: null, thumb: false, meta: null };
  let size = 0;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const body = await new Promise((r) => {
      const parts = [];
      req.on('data', (d) => parts.push(d));
      req.on('end', () => r(Buffer.concat(parts)));
    });
    const json = (code, obj, headers = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(obj));
    };
    if (u.pathname === '/v2/translate') {
      const b = JSON.parse(body);
      if (req.headers.authorization !== 'DeepL-Auth-Key test:fx') return json(403, {});
      return json(200, { translations: b.text.map((t) => ({ text: `[${b.target_lang}] ${t}` })) });
    }
    if (u.pathname === '/token') {
      const f = new URLSearchParams(body.toString());
      if (f.get('grant_type') === 'authorization_code' && f.get('code') === 'CODE123' && f.get('code_verifier')) return json(200, { access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600 });
      if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === 'RT1') return json(200, { access_token: 'AT2', expires_in: 3600 });
      return json(400, { error: 'invalid_grant' });
    }
    if (!/^Bearer AT[12]$/.test(req.headers.authorization || '')) return json(401, { error: { message: 'no auth' } });
    if (u.pathname === '/youtube/v3/channels') return json(200, { items: [{ id: 'UC1', snippet: { title: 'Test Channel' } }] });
    if (u.pathname === '/upload/youtube/v3/videos') {
      state.meta = JSON.parse(body);
      size = Number(req.headers['x-upload-content-length']);
      res.writeHead(200, { Location: `http://127.0.0.1:${server.address().port}/session/1` });
      return res.end();
    }
    if (u.pathname === '/session/1') {
      const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers['content-range'] || '');
      if (range && !state.failedOnce && state.chunks === 1) {
        state.failedOnce = true;
        res.writeHead(503);
        return res.end();
      }
      if (range) {
        state.chunks++;
        state.bytes = Number(range[2]) + 1;
      }
      if (state.bytes >= size) return json(200, { id: 'VID42' });
      res.writeHead(308, { Range: `bytes=0-${state.bytes - 1}` });
      return res.end();
    }
    if (u.pathname === '/upload/youtube/v3/captions') {
      state.captions = body.toString();
      return json(200, { id: 'CAP1' });
    }
    if (u.pathname === '/upload/youtube/v3/thumbnails/set') {
      state.thumb = u.searchParams.get('videoId') === 'VID42' && body.length > 100;
      return json(200, {});
    }
    json(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const B = `http://127.0.0.1:${server.address().port}`;
  process.env.SNOWCUT_DEEPL_BASE = B;
  process.env.SNOWCUT_YT_AUTH = `${B}/auth`;
  process.env.SNOWCUT_YT_TOKEN = `${B}/token`;
  process.env.SNOWCUT_YT_API = B;

  await base.setSecret('deepl', 'test:fx');
  const tr = await s2.deeplTranslate(['Hello there', 'Good morning'], 'es');
  check(tr[0] === '[ES] Hello there' && tr.length === 2, `DeepL translate ${JSON.stringify(tr)}`);

  // Simulated browser: follow the consent URL straight to the loopback redirect.
  ctx.openExternal = (url) => {
    const u = new URL(url);
    check(u.searchParams.get('code_challenge_method') === 'S256' && /youtube.upload/.test(u.searchParams.get('scope')), 'consent URL uses PKCE and upload scope');
    setTimeout(() => fetch(`${u.searchParams.get('redirect_uri')}/?code=CODE123&state=${u.searchParams.get('state')}`).catch(() => {}), 50);
  };
  const con = await s2.ytConnect({ clientId: 'cid.apps.googleusercontent.com', clientSecret: 'sec' });
  check(con.connected && con.channel?.title === 'Test Channel', `YouTube connect ${JSON.stringify(con)}`);
  const st = await s2.ytStatus();
  check(st.connected && st.channel?.title === 'Test Channel', 'YouTube status remembered');

  const big = M('upload.mp4');
  fs.writeFileSync(big, Buffer.alloc(20 * 1024 * 1024 + 12345, 7));
  fs.writeFileSync(M('cap.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello\n');
  ff(['-f', 'lavfi', '-i', 'testsrc=s=1280x720', '-frames:v', '1', M('thumb.jpg')]);
  const seen = [];
  const up = await s2.ytUpload({ file: big, title: 'My film', description: 'Chapters\n00:00 Intro', tags: ['army'], privacy: 'unlisted', madeForKids: false, captions: [{ path: M('cap.srt'), language: 'en', name: 'English' }], thumbnail: M('thumb.jpg') }, (p) => seen.push(p.p));
  check(up.id === 'VID42' && up.url === 'https://youtu.be/VID42' && !up.warnings.length, `YouTube upload ${JSON.stringify(up)}`);
  check(state.bytes === fs.statSync(big).size && state.chunks >= 3 && state.failedOnce, `resumable upload sent ${state.bytes} bytes in ${state.chunks} pieces after a retry`);
  check(state.meta.status.privacyStatus === 'unlisted' && state.meta.snippet.title === 'My film', 'video details sent');
  check(/"videoId":"VID42"/.test(state.captions || '') && /Hello/.test(state.captions || ''), 'captions uploaded');
  check(state.thumb, 'thumbnail uploaded');
  check(seen[seen.length - 1] === 1, 'upload progress reached 100%');
  server.close();
  if (fails.length) {
    console.error(`\n${fails.length} FAILED`);
    process.exit(1);
  }
  console.log('PASS services', work);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
