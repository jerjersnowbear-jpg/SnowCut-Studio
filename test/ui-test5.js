'use strict';
// v3 second-half test: everything at once, chapters, thumbnail, publish,
// brand kit, caption languages and multi-shape export. (Split from
// ui-test4 so each run stays short.)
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

  // ---------- build a project that uses every v3 feature at once
  await S(async () => {
    const { store, library } = window.__snowcut;
    const { makeBlur } = await import('./js/store.js');
    const M = (n) => store.media.find((m) => m.name === n);
    for (const n of ['Moving.mp4', 'Three Shots.mp4', 'Talk.mp4', 'Phone HDR.mkv']) library.addToFilm(M(n));
    store.update((p) => {
      p.film[0].keys = { zoom: [{ t: 0, v: 1 }, { t: 4, v: 1.6 }], px: [{ t: 0, v: 0.3 }, { t: 4, v: 0.7 }] };
      p.film[1].transition = { type: 'whip', dur: 0.6 };
      p.film[2].transition = { type: 'leak', dur: 1 };
      p.film[2].voicePreset = 'broadcast';
      p.film[3].transition = { type: 'zoom', dur: 0.8 };
    });
    library.addToOverlay(M('Green Screen.mp4'), 'full');
    library.addToOverlay(M('Talk.mp4'), 'pip');
    store.update((p) => {
      Object.assign(p.overlay[0], { start: 6, key: { color: '#00b140', similarity: 0.3, blend: 0.1, spill: 'green' }, keys: { opacity: [{ t: 0, v: 0 }, { t: 0.5, v: 1 }] } });
      Object.assign(p.overlay[1], { start: 1, out: 4, mask: { shape: 'ellipse', x: 0.5, y: 0.5, w: 0.9, h: 0.9, feather: 0.08 }, keys: { x: [{ t: 0, v: 1.0 }, { t: 1, v: 0.6 }], w: [{ t: 0, v: 0.2 }, { t: 1, v: 0.32 }] } });
      const b = makeBlur(0.2, 'blur');
      Object.assign(b, { dur: 3, w: 0.12, h: 0.2, pts: [{ t: 0, x: 0.14, y: 0.5 }, { t: 3, x: 0.6, y: 0.5 }] });
      const b2 = makeBlur(6.5, 'pixelate');
      p.blur.push(b, b2);
    });
    await library.addToAudio(M('Narration.wav'), 'voice');
    store.update((p) => (p.voice[0].preset = 'radio'));
    const sfx = (await window.snow.listSfx()).find((s) => s.id === 'whoosh');
    const [sm] = await library.importPaths([sfx.path]);
    const { makeSfxClip } = await import('./js/store.js');
    store.update((p) => p.sfx.push(makeSfxClip(sm, 4.4)));
  });
  await page.waitForTimeout(500);
  await shot(page, '20-everything.png');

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
