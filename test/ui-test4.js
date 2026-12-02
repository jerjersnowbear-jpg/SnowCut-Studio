'use strict';
// v3 feature test (items 21-40): transcript editing, filler and pause
// removal, shot splitting, auto edit to music, mic sync, camera and overlay
// keyframes, green screen, masks, tracked privacy blur, scopes, HDR input,
// new transitions, freeze/reverse, voiceover recording, sound effects, voice
// presets, chapters, thumbnail, publish, export queue, caption files and
// translation display, brand kit, and a full export of everything together.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync, spawnSync } = require('child_process');
const { _electron: electron } = require(process.env.PW || 'playwright-core');
const OUT = process.argv[2] || '/tmp/scshots4';
const FF = process.env.FF || 'ffmpeg';
fs.mkdirSync(OUT, { recursive: true });
const root = path.join(__dirname, '..');
const log = (...a) => console.log(...a);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });
const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'scmedia4-'));
const M = (f) => path.join(MEDIA, f);
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const fails = [];
const check = (ok, msg) => {
  log(ok ? 'ok  ' : 'FAIL', msg);
  if (!ok) fails.push(msg);
};

// ---- media
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=8', '-f', 'lavfi', '-i', "sine=f=220:d=8,volume='if(between(t,3,4.5)+between(t,6,6.4),0,0.5)':eval=frame", '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', M('Talk.mp4')]);
ff(['-f', 'lavfi', '-i', 'color=c=0x203040:s=1280x720:r=24:d=5', '-f', 'lavfi', '-i', 'color=c=white:s=120x120:r=24:d=5', '-f', 'lavfi', '-i', 'color=c=red:s=30x30:r=24:d=5', '-filter_complex', "[0][1]overlay=x='100+200*t':y=300[a];[a][2]overlay=x='130+200*t':y=330", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('Moving.mp4')]);
ff(['-f', 'lavfi', '-i', 'color=c=0x00b140:s=1280x720:r=24:d=5', '-vf', "drawbox=x=500:y=200:w=280:h=320:color=red:t=fill", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('Green Screen.mp4')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=4', '-vf', 'format=yuv420p10le', '-c:v', 'ffv1', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', M('Phone HDR.mkv')]);
ff(['-f', 'lavfi', '-i', 'testsrc=s=1280x720:r=24:d=2', '-f', 'lavfi', '-i', 'smptebars=s=1280x720:r=24:d=2', '-f', 'lavfi', '-i', 'color=c=navy:s=1280x720:r=24:d=2', '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('Three Shots.mp4')]);
const clicks = [0.5, 1.1, 2.0, 2.3, 3.7, 4.1, 5.6, 6.2, 7.9, 8.3, 9.5];
const expr = (off) => clicks.map((c) => `between(t,${c + off},${c + off + 0.04})`).join('+');
ff(['-f', 'lavfi', '-i', `anoisesrc=d=10:c=white:a=0.6,volume='0.02+(${expr(0)})':eval=frame`, '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=24:d=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', M('Camera.mp4')]);
ff(['-f', 'lavfi', '-i', `anoisesrc=d=13:c=pink:a=0.5,volume='0.01+0.8*(${expr(1.37)})':eval=frame,lowpass=f=3000`, M('Lav Mic.wav')]);
ff(['-f', 'lavfi', '-i', 'sine=f=180:d=6', M('Narration.wav')]);
ff(['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*55*t)*exp(-12*mod(t,0.5))':d=20:s=44100", M('Beat.wav')]);
ff(['-f', 'lavfi', '-i', 'color=c=black@0:s=400x200,format=rgba,geq=r=230:g=190:b=110:a=255*lt(hypot(X-200\\,Y-100)\\,90)', '-frames:v', '1', M('Logo.png')]);

(async () => {
  const app = await electron.launch({
    executablePath: require(path.join(root, 'node_modules', 'electron')),
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', root],
    cwd: root,
    env: { ...process.env, SNOWCUT_FFMPEG: FF },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.waitForFunction(() => window.__snowcut, null, { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('#modalHost').replaceChildren();
    document.querySelector('.banner')?.remove();
    localStorage.removeItem('snowcut.autosave');
  });
  const S = (fn, arg) => page.evaluate(fn, arg);
  await S(async () => {
    const { startFresh } = window.__snowcut;
    const { newProject } = await import('./js/store.js');
    const p = newProject();
    p.name = 'V3 Test';
    p.look.grain = 0.1;
    await startFresh(p);
  });
  const files = ['Talk.mp4', 'Moving.mp4', 'Green Screen.mp4', 'Phone HDR.mkv', 'Three Shots.mp4', 'Camera.mp4', 'Lav Mic.wav', 'Narration.wav', 'Beat.wav', 'Logo.png'].map(M);
  await S((f) => window.__snowcut.library.importPaths(f), files);
  await page.waitForFunction(() => window.__snowcut.store.media.every((m) => m.status === 'ready' || m.status === 'error'), null, { timeout: 180000 });
  log('media', await S(() => window.__snowcut.store.media.map((m) => `${m.name}:${m.status}${m.hdr ? ':' + m.hdr : ''}`).join(', ')));
  const mid = (name) => S((n) => window.__snowcut.store.media.find((m) => m.name === n).id, name);

  // ---------- 21. edit by transcript (words injected: Windows does the real listening)
  await S(async () => {
    const { store, library } = window.__snowcut;
    const m = store.media.find((x) => x.name === 'Talk.mp4');
    library.addToFilm(m);
    const text = 'So um today we talk about the mission uh and the plan for tomorrow okay';
    let t = 0.2;
    m.words = text.split(' ').map((w) => {
      const d = 0.3 + w.length * 0.03;
      const out = { start: t, end: t + d, text: ' ' + w };
      t += d + 0.12;
      if (w === 'mission') t = 4.6;
      return out;
    });
    store.emit({ kind: 'media' });
  });
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => p.titles.push({ id: 'tAfter', start: 6.5, dur: 1, text: 'AFTER', sub: '', style: 'modern', color: '#fff', size: 1, fade: 0.2, anim: 'fade' }));
  });
  await page.click('#tabs button[data-tab="smart"]');
  await page.waitForTimeout(400);
  await shot(page, '01-smart-transcript.png');
  const words = page.locator('.transcript .w');
  log('transcript words', await words.count());
  // select "talk about the" (words 4..6) and delete
  await words.nth(4).click();
  await words.nth(6).click({ modifiers: ['Shift'] });
  await page.locator('.transcript').press('Delete');
  await page.waitForTimeout(300);
  const afterCut = await S(() => {
    const { store } = window.__snowcut;
    return { pieces: store.project.film.length, total: store.project.film.reduce((s, c) => s + (c.out - c.in), 0), title: store.project.titles.find((t) => t.id === 'tAfter')?.start };
  });
  check(afterCut.pieces === 2 && afterCut.total < 7.3 && afterCut.title < 6.4, `cut words: ${JSON.stringify(afterCut)}`);
  // ---------- 22. filler words + pauses
  await page.locator('button', { hasText: /Remove \d+ filler/ }).click();
  await page.waitForTimeout(300);
  const afterFill = await S(() => window.__snowcut.store.project.film.length);
  check(afterFill >= 3, `fillers removed (film pieces ${afterFill})`);
  await S(() => window.__snowcut.store.undo());
  await S(() => window.__snowcut.store.undo());
  const beforePause = await S(() => window.__snowcut.store.project.film.reduce((s, c) => s + (c.out - c.in), 0));
  await page.locator('button', { hasText: 'Remove pauses from film clips' }).click();
  await page.waitForFunction((b) => window.__snowcut.store.project.film.reduce((s, c) => s + (c.out - c.in), 0) < b - 0.5, beforePause, { timeout: 30000 }).catch(() => {});
  const afterPause = await S(() => window.__snowcut.store.project.film.map((c) => [c.in.toFixed(2), c.out.toFixed(2)]));
  check(afterPause.length === 2 && Math.abs(Number(afterPause[0][1]) - 3.2) < 0.15 && Math.abs(Number(afterPause[1][0]) - 4.3) < 0.15, `pause 3.0-4.5 removed with breath: ${JSON.stringify(afterPause)}`);
  await shot(page, '02-pauses-removed.png');

  // ---------- 23. split into shots
  await S(async () => {
    const { store, library } = window.__snowcut;
    store.update((p) => (p.film = []));
    library.addToFilm(store.media.find((x) => x.name === 'Three Shots.mp4'));
  });
  await page.click('#tabs button[data-tab="smart"]');
  await page.locator('button', { hasText: 'Find shot changes in all film clips' }).click();
  await page.waitForFunction(() => window.__snowcut.store.project.film.length === 3, null, { timeout: 30000 }).catch(() => {});
  check((await S(() => window.__snowcut.store.project.film.length)) === 3, 'three shots found');

  // ---------- 24. auto edit to music
  await S(async () => {
    const { store, library } = window.__snowcut;
    await library.addToAudio(store.media.find((m) => m.name === 'Beat.wav'), 'music');
  });
  await page.waitForFunction(() => window.__snowcut.store.media.find((m) => m.name === 'Beat.wav').beats, null, { timeout: 60000 });
  await page.click('#tabs button[data-tab="audio"]');
  await page.click('#tabs button[data-tab="smart"]');
  await page.locator('.seg button', { hasText: '15s' }).click();
  await page.locator('button', { hasText: /Make the edit from/ }).click();
  await page.waitForTimeout(500);
  const auto = await S(() => {
    const { store, timeline } = window.__snowcut;
    const { filmTiming } = window.__snowcutStore || {};
    const beats = timeline.beatTimes();
    const items = [];
    let t = 0;
    for (const c of store.project.film) {
      const d = c.kind === 'video' ? (c.out - c.in) / (c.speed || 1) : c.dur;
      items.push(t);
      t += d;
    }
    const off = items.slice(1).map((x) => Math.min(...beats.map((b) => Math.abs(b - x))));
    return { n: store.project.film.length, total: t, worst: Math.max(...off) };
  });
  check(auto.n >= 6 && Math.abs(auto.total - 15) < 1.2 && auto.worst < 0.01, `auto edit ${JSON.stringify(auto)}`);
  await shot(page, '03-auto-edit.png');

  // ---------- 25. mic sync
  await S(async () => {
    const { store, library } = window.__snowcut;
    store.update((p) => {
      p.film = [];
      p.music = [];
    });
    library.addToFilm(store.media.find((x) => x.name === 'Camera.mp4'));
  });
  const sync = await S(async () => {
    const { store } = window.__snowcut;
    const { syncMic } = await import('./js/smart.js');
    const r = await syncMic(store.project.film[0].id, store.media.find((m) => m.name === 'Lav Mic.wav'), { mute: true });
    const v = store.project.voice[0];
    return { offset: r.offset, conf: r.confidence, start: v.start, in: v.in, muted: store.project.film[0].muted };
  });
  // mic is 1.37 s late, so its first 1.37 s are skipped and it starts with the clip
  check(Math.abs(sync.in - 1.37) < 0.02 && sync.start < 0.01 && sync.muted, `mic synced ${JSON.stringify(sync)}`);

  // ---------- 26. camera keyframes through the Clip tab
  await S(async () => {
    const { store, library } = window.__snowcut;
    store.update((p) => {
      p.film = [];
      p.voice = [];
    });
    library.addToFilm(store.media.find((x) => x.name === 'Moving.mp4'));
    store.select({ track: 'film', id: store.project.film[0].id });
  });
  await page.click('#tabs button[data-tab="selected"]');
  await S(() => window.__snowcut.preview.seek(0.2));
  await page.waitForTimeout(300);
  const setRange = async (label, v) => {
    const input = page.locator('.keysec .row', { hasText: label }).locator('input[type=range]');
    await input.evaluate((i, val) => {
      i.value = val;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    }, String(v));
  };
  await setRange('Zoom', 1);
  await S(() => window.__snowcut.preview.seek(3));
  await page.waitForTimeout(250);
  await setRange('Zoom', 2.2);
  await setRange('Left / right', 0.9);
  const keys = await S(() => window.__snowcut.store.project.film[0].keys);
  check(keys?.zoom?.length === 2 && Math.abs(keys.zoom[1].v - 2.2) < 0.01 && keys.px?.length === 2, `camera keys ${JSON.stringify(keys)}`);
  check((await page.locator('.clip.film .kfs i').count()) === 2, 'keyframe diamonds on the clip');
  await S(() => window.__snowcut.preview.seek(2));
  await page.waitForTimeout(400);
  await shot(page, '04-camera-keys.png');

  // ---------- 28. privacy blur: drag on stage + track the moving square
  await page.click('#tabs button[data-tab="smart"]');
  await S(() => window.__snowcut.preview.seek(0.0));
  await page.locator('button', { hasText: 'Blur box' }).click();
  await page.waitForTimeout(300);
  // drag the box onto the white square (at x=100..220, y=300..420 of 1280x720 at t=0, zoom keys make it different: remove camera keys first)
  await S(() => window.__snowcut.store.update((p) => (p.film[0].keys = {})));
  await S(() => window.__snowcut.preview.seek(0.0));
  await page.waitForTimeout(300);
  const st = await page.locator('#stage').boundingBox();
  const box = await page.locator('.se-box').boundingBox();
  const target = { x: st.x + (160 / 1280) * st.width, y: st.y + (360 / 720) * st.height };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await page.mouse.up();
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => Object.assign(p.blur[0], { w: 150 / 1280, h: 150 / 720 }));
  });
  const placed = await S(() => window.__snowcut.store.project.blur[0].pts);
  check(Math.abs(placed[0].x - 160 / 1280) < 0.02 && Math.abs(placed[0].y - 0.5) < 0.03, `blur dragged onto subject ${JSON.stringify(placed)}`);
  await page.click('#tabs button[data-tab="selected"]');
  await page.waitForTimeout(200);
  await page.locator('button', { hasText: 'Track from playhead' }).click();
  await page.waitForFunction(() => (window.__snowcut.store.project.blur[0].pts || []).length > 10, null, { timeout: 120000 }).catch(() => {});
  const tracked = await S(() => window.__snowcut.store.project.blur[0].pts.map((q) => [q.t, q.x * 1280, q.y * 720]));
  const worst = Math.max(...tracked.map(([t, x, y]) => Math.hypot(x - (160 + 200 * t), y - 360)));
  check(tracked.length > 10 && worst < 25, `tracked ${tracked.length} points, worst error ${worst.toFixed(1)} px`);
  await S(() => window.__snowcut.preview.seek(2.5));
  await page.waitForTimeout(500);
  await shot(page, '05-privacy-blur-tracked.png');
  // the subject must be hidden in the preview: compare center pixel brightness (white square -> blurred)
  const blurredCenter = await S(() => {
    const { preview, store } = window.__snowcut;
    const c = document.createElement('canvas');
    c.width = preview.W;
    c.height = preview.H;
    c.getContext('2d').drawImage(preview.glCanvas, 0, 0);
    const x = Math.round(((160 + 200 * 2.5) / 1280) * preview.W);
    const y = Math.round(0.5 * preview.H);
    return [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3);
  });
  check(blurredCenter[0] < 235 || blurredCenter[1] < 235, `subject blurred in preview (center ${blurredCenter})`);

  // ---------- 27. green screen + mask + PiP keys
  await S(async () => {
    const { store, library } = window.__snowcut;
    library.addToOverlay(store.media.find((m) => m.name === 'Green Screen.mp4'), 'full');
    const o = store.project.overlay[store.project.overlay.length - 1];
    store.update((p) => Object.assign(p.overlay.find((x) => x.id === o.id), { start: 0, fadeIn: 0, fadeOut: 0 }));
    store.select({ track: 'overlay', id: o.id });
    window.__snowcut.preview.seek(1);
  });
  await page.waitForTimeout(300);
  await page.locator('.sec', { hasText: 'Green screen' }).locator('.switch').click();
  await page.waitForTimeout(700);
  const keyedPx = await S(() => {
    const { preview } = window.__snowcut;
    const c = document.createElement('canvas');
    c.width = preview.W;
    c.height = preview.H;
    c.getContext('2d').drawImage(preview.glCanvas, 0, 0);
    const g = c.getContext('2d');
    return { corner: [...g.getImageData(5, 5, 1, 1).data].slice(0, 3), center: [...g.getImageData(Math.round(preview.W * 0.5), Math.round(preview.H * 0.5), 1, 1).data].slice(0, 3) };
  });
  check(!(keyedPx.corner[1] > 140 && keyedPx.corner[0] < 60) && keyedPx.center[0] > 150, `green keyed out in preview ${JSON.stringify(keyedPx)}`);
  await shot(page, '06-green-screen.png');
  await S(async () => {
    const { store, library } = window.__snowcut;
    library.addToOverlay(store.media.find((m) => m.name === 'Talk.mp4'), 'pip');
    const o = store.project.overlay[store.project.overlay.length - 1];
    store.update((p) => {
      const x = p.overlay.find((y) => y.id === o.id);
      Object.assign(x, { start: 0, fadeIn: 0, mask: { shape: 'ellipse', x: 0.5, y: 0.5, w: 0.9, h: 0.9, feather: 0.08, invert: false }, keys: { x: [{ t: 0, v: 1.0 }, { t: 1.5, v: 0.6 }], w: [{ t: 0, v: 0.2 }, { t: 1.5, v: 0.35 }], y: [{ t: 0, v: 0.05 }] } });
    });
    store.select({ track: 'overlay', id: o.id });
    window.__snowcut.preview.seek(2);
  });
  await page.waitForTimeout(600);
  await shot(page, '07-pip-mask-keys.png');
  const pipAt = await S(async () => {
    const { pipBoxAt } = await import('./js/preview.js');
    const { store } = window.__snowcut;
    const o = store.project.overlay[store.project.overlay.length - 1];
    return [0, 0.75, 2].map((t) => pipBoxAt(o, 1280, 720, 1280, 720, t)).map((b) => [Math.round(b.x), Math.round(b.w)]);
  });
  check(pipAt[0][0] === 1280 && pipAt[2][0] === 768 && pipAt[1][0] > 768 && pipAt[1][0] < 1280, `PiP slides in ${JSON.stringify(pipAt)}`);

  // ---------- 31. new transitions preview without errors
  await S(async () => {
    const { store, library } = window.__snowcut;
    const shots = store.media.find((m) => m.name === 'Three Shots.mp4');
    const mov = store.media.find((m) => m.name === 'Moving.mp4');
    library.addToFilm(shots);
    library.addToFilm(mov);
    library.addToFilm(shots);
    library.addToFilm(mov);
    library.addToFilm(shots);
    const types = ['zoom', 'whip', 'glitch', 'leak', 'burn'];
    store.update((p) => p.film.forEach((c, i) => i > 0 && (c.transition = { type: types[(i - 1) % types.length], dur: 1 })));
  });
  const tx = await S(() => {
    const { store } = window.__snowcut;
    let t = 0;
    const starts = [];
    store.project.film.forEach((c, i) => {
      const d = (c.out - c.in) / (c.speed || 1);
      const td = i > 0 ? Math.min(1, d * 0.45) : 0;
      t = i === 0 ? 0 : t - td;
      starts.push(t + td / 2);
      t += d;
    });
    return starts.slice(1);
  });
  for (let i = 0; i < tx.length; i++) {
    await S((t) => window.__snowcut.preview.seek(t), tx[i]);
    await page.waitForTimeout(450);
    await page.locator('#stage').screenshot({ path: path.join(OUT, `08-transition-${i + 1}.png`) });
  }

  // ---------- 29. scopes
  await page.locator('button', { hasText: 'Scopes' }).click();
  await page.waitForTimeout(400);
  await shot(page, '09-scopes.png');
  for (const m of ['Vectorscope', 'Histogram']) {
    await page.locator('.scope-tabs button', { hasText: m }).click();
    await page.waitForTimeout(200);
    await page.locator('.scopes').screenshot({ path: path.join(OUT, `09-scope-${m}.png`) });
  }
  await page.locator('button', { hasText: 'Scopes' }).click();

  // ---------- 30. HDR input: auto detected, raw preview copy, LUT
  await S(async () => {
    const { store, library } = window.__snowcut;
    const m = store.media.find((x) => x.name === 'Phone HDR.mkv');
    library.addToFilm(m);
    const c = store.project.film[store.project.film.length - 1];
    store.select({ track: 'film', id: c.id });
  });
  await page.waitForFunction(() => window.__snowcut.store.media.find((x) => x.name === 'Phone HDR.mkv').rawProxy, null, { timeout: 120000 }).catch(() => {});
  const hdr = await S(() => {
    const m = window.__snowcut.store.media.find((x) => x.name === 'Phone HDR.mkv');
    return { hdr: m.hdr, raw: !!m.rawProxy };
  });
  check(hdr.hdr === 'hlg' && hdr.raw, `HDR detected and raw preview made ${JSON.stringify(hdr)}`);
  await page.click('#tabs button[data-tab="selected"]');
  await S(async () => {
    const { store, preview } = window.__snowcut;
    const { filmTiming } = await import('./js/store.js');
    const it = filmTiming(store.project.film).items.at(-1);
    preview.seek(it.start + 1.5);
  });
  await page.waitForTimeout(800);
  await shot(page, '10-hdr-clip.png');

  // ---------- 32. freeze frame, hold, reverse
  await S(async () => {
    const { store, actions } = window.__snowcut;
    const id = store.project.film[1].id;
    await actions.holdLastFrame(id);
    await actions.reverseClip(store.project.film[0].id);
  });
  const fr = await S(() => {
    const { store } = window.__snowcut;
    return { stills: store.project.film.filter((c) => c.freeze).length, reversed: !!store.mediaById(store.project.film[0].mediaId)?.reversedFrom };
  });
  check(fr.stills === 1 && fr.reversed, `freeze + reverse ${JSON.stringify(fr)}`);

  // ---------- 34. sound effects library
  await page.locator('#tlToolbar button', { hasText: 'Sound FX' }).click();
  await page.waitForSelector('.sfx-lib');
  await shot(page, '11-sfx-library.png');
  await page.locator('.sfx', { hasText: 'Whoosh' }).locator('button', { hasText: 'Add' }).click();
  await page.waitForFunction(() => window.__snowcut.store.project.sfx.length === 1, null, { timeout: 20000 }).catch(() => {});
  check((await S(() => window.__snowcut.store.project.sfx.length)) === 1, 'whoosh on the Sound FX track');

  // ---------- 33. record a voiceover (fake microphone)
  await S(() => window.__snowcut.preview.seek(1));
  await page.locator('#tlToolbar button', { hasText: 'Record' }).click();
  await page.waitForSelector('.recorder');
  await page.waitForTimeout(500);
  await shot(page, '12-recorder.png');
  await page.locator('.rec-btn').click();
  await page.waitForTimeout(2400 + 2500);
  await page.locator('.rec-btn').click();
  await page.waitForFunction(() => window.__snowcut.store.project.voice.length > 0, null, { timeout: 20000 }).catch(() => {});
  const recd = await S(() => window.__snowcut.store.project.voice.map((v) => ({ start: +v.start.toFixed(2), len: +(v.out - v.in).toFixed(2) })));
  check(recd.length === 1 && recd[0].len > 1.5 && Math.abs(recd[0].start - 1) < 0.05, `voiceover recorded ${JSON.stringify(recd)}`);
  await page.keyboard.press('Escape');

  // ---------- 35. voice preset
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => (p.voice[0].preset = 'radio'));
    store.select({ track: 'voice', id: store.project.voice[0].id });
  });
  await page.waitForTimeout(300);
  await shot(page, '13-voice-preset.png');

  // ---------- 36. chapters + thumbnail
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => {
      p.markers = [
        { id: 'k1', t: 0, label: 'Opening' },
        { id: 'k2', t: 10, label: 'The drill' },
        { id: 'k3', t: 21, label: 'Wrap up' },
      ];
    });
  });
  const ch = await S(async () => (await import('./js/v3ui.js')).chapterList());
  log('chapters', JSON.stringify(ch));
  await S(() => {
    window.__snowcut.actions.chapters();
  });
  await page.waitForTimeout(300);
  await shot(page, '14-chapters.png');
  await page.keyboard.press('Escape');
  await S(() => {
    window.__snowcut.preview.seek(2.5);
    window.__snowcut.actions.thumbnail();
  });
  await page.waitForSelector('.thumb-maker', { timeout: 15000 });
  await page.waitForTimeout(800);
  await shot(page, '15-thumbnail.png');
  await page.keyboard.press('Escape');

  // ---------- 37. publish dialog (not connected)
  await page.click('#publishBtn');
  await page.waitForSelector('.publish');
  await shot(page, '16-publish.png');
  await page.keyboard.press('Escape');

  // ---------- 40. brand kit
  await S(() => window.__snowcut.store.update((p) => p.titles.push({ id: 'tb', start: 0.5, dur: 3, text: 'BRANDED', sub: 'with a kit', style: 'epic', color: '#fff', size: 1, fade: 0.3, anim: 'fade' })));
  await S(async (logo) => {
    const { applyBrandKit } = await import('./js/v3ui.js');
    const { library } = window.__snowcut;
    await applyBrandKit({ logo, titleFont: 'Cinzel', captionFont: '', colors: ['#9fd3ff'], corner: 'tr' }, { library });
  }, M('Logo.png'));
  const brand = await S(() => {
    const { store } = window.__snowcut;
    const t = store.project.titles.find((x) => x.id === 'tb');
    return { wm: !!store.project.watermark.mediaId, corner: store.project.watermark.corner, font: t?.font, color: t?.color };
  });
  check(brand.wm && brand.corner === 'tr' && brand.font === 'Cinzel' && brand.color === '#9fd3ff', `brand kit applied ${JSON.stringify(brand)}`);

  // ---------- 39. captions as separate files + translation shown
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => {
      p.titles.push({ id: 'c1', caption: true, start: 0.5, dur: 1.5, text: 'Hello team', sub: '', style: 'caption', color: '#fff', size: 1, fade: 0.08, anim: 'none', tr: { es: 'Hola equipo' } });
      p.titles.push({ id: 'c2', caption: true, start: 2.2, dur: 1.5, text: 'Move out', sub: '', style: 'caption', color: '#fff', size: 1, fade: 0.08, anim: 'none', tr: { es: 'En marcha' } });
      p.captions = { mode: 'both', lang: 'es' };
    });
    window.__snowcut.preview.seek(1);
  });
  await page.waitForTimeout(400);
  await page.locator('#stage').screenshot({ path: path.join(OUT, '17-spanish-caption.png') });

  // ---------- 38 + everything: export 16:9 and a vertical version, caption files beside
  const outA = path.join(OUT, 'v3-wide.mp4');
  const outB = path.join(OUT, 'v3-wide (Vertical).mp4');
  for (const f of [outA, outB, outA.replace('.mp4', '.en.srt'), outA.replace('.mp4', '.es.srt')]) fs.rmSync(f, { force: true });
  const ex = await S(async ([outA, outB]) => {
    const { buildJob, prepareAssets } = await import('./js/exporter.js');
    const { preview, exporter } = window.__snowcut;
    await prepareAssets();
    await document.fonts.ready;
    const r = [];
    const a = await buildJob({ W: 960, H: 540, quality: 'good', outPath: outA, customLut: preview.customLut, customLutPath: preview.customLutPath });
    r.push(await window.snow.startExport(a.job, a.files));
    await exporter.writeCaptionFiles(outA);
    await exporter.actions.reframeFor('9:16');
    const b = await buildJob({ W: 540, H: 960, quality: 'good', outPath: outB, aspect: '9:16', customLut: preview.customLut, customLutPath: preview.customLutPath });
    r.push(await window.snow.startExport(b.job, b.files));
    return r.map((x) => ({ ok: x.ok, error: x.error && x.error.slice(0, 400), seconds: x.seconds }));
  }, [outA, outB]);
  log('exports', JSON.stringify(ex));
  check(ex.every((x) => x.ok), 'both shapes exported');
  check(fs.existsSync(outA.replace('.mp4', '.en.srt')) && /Hola equipo/.test(fs.readFileSync(outA.replace('.mp4', '.es.srt'), 'utf8')), 'caption files written next to the video');
  for (const [f, tag] of [[outA, 'wide'], [outB, 'tall']]) {
    if (!fs.existsSync(f)) continue;
    const pr = spawnSync(FF, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;
    log(tag, /Duration: [\d:.]+/.exec(pr)?.[0], /(\d{3,4}x\d{3,4})/.exec(pr)?.[1]);
    const times = [1, 3.4, 6, 8.5, 11, 14];
    times.forEach((t, i) => ff(['-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=-2:180', path.join(OUT, `x-${tag}-${i}.png`)]));
    ff([...times.flatMap((_, i) => ['-i', path.join(OUT, `x-${tag}-${i}.png`)]), '-filter_complex', `${times.map((_, i) => `[${i}]`).join('')}hstack=inputs=${times.length}`, path.join(OUT, `18-export-${tag}.png`)]);
  }
  fs.writeFileSync(path.join(OUT, 'project.snowcut'), await S(() => window.__snowcut.store.serialize()));
  log('errors', errors.length ? errors.slice(0, 12).join('\n') : 'none');
  if (errors.length) fails.push('console errors');
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  if (fails.length) {
    console.error(`\n${fails.length} FAILED:\n${fails.join('\n')}`);
    process.exit(1);
  }
  console.log('PASS ui-test4');
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
