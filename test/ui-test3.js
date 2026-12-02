'use strict';
// v2 feature test: templates + slots, beat sync, speed/motion/color, overlays,
// watermark, animated titles, volume curves, markers, multi-select, vertical
// format with auto reframe, stabilize, voice cleanup and a full export.
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require(process.env.PW || 'playwright-core');
const MEDIA = process.argv[2] || '/tmp/scmedia';
const OUT = process.argv[3] || '/tmp/scshots3';
fs.mkdirSync(OUT, { recursive: true });
const root = path.join(__dirname, '..');
const log = (...a) => console.log(...a);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });

(async () => {
  const app = await electron.launch({
    executablePath: require(path.join(root, 'node_modules', 'electron')),
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--use-angle=swiftshader', root],
    cwd: root,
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

  // 1. Template
  await S(() => window.__snowcut.startFresh(window.__snowcut.TEMPLATES[0].build()));
  await page.waitForTimeout(800);
  log('template film', await S(() => window.__snowcut.store.project.film.map((c) => c.kind).join(',')));
  await shot(page, '01-template.png');

  // 2. Import media
  const files = ['Mountain Patrol.mp4', 'Sunset Convoy.mp4', 'Base Camp.jpg', 'Beat Track.wav', 'Narration Take 1.wav', 'Unit Crest.png', 'Shaky Walk.mp4'].map((f) => path.join(MEDIA, f));
  await S((f) => window.__snowcut.library.importPaths(f), files);
  await page.waitForFunction(() => window.__snowcut.store.media.every((m) => m.status === 'ready' || m.status === 'error'), null, { timeout: 120000 });

  // 3. Fill slots by dragging from the library
  const card = (name) => page.locator('.card', { hasText: name });
  await card('Mountain Patrol.mp4').dragTo(page.locator('.k-slot').first());
  await card('Base Camp.jpg').dragTo(page.locator('.k-slot').first());
  await card('Sunset Convoy.mp4').dragTo(page.locator('.k-slot').first());
  await card('Shaky Walk.mp4').dragTo(page.locator('.k-slot').first());
  log('after slot fills', await S(() => window.__snowcut.store.project.film.map((c) => c.kind).join(',')));

  // 4. Music + beats + cut to beat
  await S(async () => {
    const { store, library } = window.__snowcut;
    await library.addToAudio(store.media.find((m) => m.name === 'Beat Track.wav'), 'music');
  });
  await page.waitForFunction(() => window.__snowcut.store.media.find((m) => m.name === 'Beat Track.wav').beats, null, { timeout: 60000 });
  const beatInfo = await S(() => {
    const { store, timeline, cutToBeat } = window.__snowcut;
    const m = store.media.find((x) => x.name === 'Beat Track.wav');
    cutToBeat(2);
    const { filmTiming } = window.__snowcut;
    return { bpm: m.bpm, beats: m.beats.length };
  });
  const cutCheck = await S(() => {
    const { store, timeline } = window.__snowcut;
    const beats = timeline.beatTimes();
    const items = [];
    let len = 0;
    // Recompute cut points from the timeline rendering data
    return [...document.querySelectorAll('.lane-film .clip.film')].map((n) => parseFloat(n.style.left) / timeline.pps).slice(1, 6).map((t) => Math.min(...beats.map((b) => Math.abs(b - t))).toFixed(3));
  });
  log('beats', JSON.stringify(beatInfo), 'cut distance to nearest beat (s)', cutCheck.join(' '));

  // 5. Clip features through the inspector UI
  await page.click('.lane-film .clip.k-video >> nth=0');
  await page.waitForTimeout(300);
  await page.click('#tabBody .seg button:has-text("0.5x")');
  await page.click('#tabBody .seg button:has-text("Zoom in")');
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => {
      const c = p.film.find((x) => x.kind === 'video');
      c.color = { exposure: 0.2, contrast: 0.1, saturation: 0.2, warmth: 0.5, tint: 0 };
    });
  });
  log('clip after inspector', await S(() => JSON.stringify((({ speed, motion, color }) => ({ speed, motion, color }))(window.__snowcut.store.project.film.find((x) => x.kind === 'video')))));
  await page.waitForTimeout(500);
  await shot(page, '02-clip-inspector.png');

  // 6. Overlay PiP + watermark + titles
  await S(() => {
    const { store, library, preview } = window.__snowcut;
    preview.seek(4);
    library.addToOverlay(store.media.find((m) => m.name === 'Sunset Convoy.mp4'), 'pip');
    store.update((p) => (p.watermark.mediaId = store.media.find((m) => m.name === 'Unit Crest.png').id));
  });
  await page.click('#tabs button[data-tab="titles"]');
  await S(() => window.__snowcut.preview.seek(1));
  await page.click('.styles .style:has-text("Lower Third")');
  await page.waitForTimeout(200);
  await page.click('#tabBody .seg button:has-text("Type on")');
  await page.waitForTimeout(1500);
  await shot(page, '03-type-on.png');
  await S(() => {
    const { store, preview } = window.__snowcut;
    preview.pause();
    preview.seek(5.0);
  });
  await page.waitForTimeout(1200);
  await shot(page, '04-pip-watermark.png');

  // 7. Volume curve: select music clip and click its line
  await page.click('.lane-music .clip.audio');
  await page.waitForTimeout(300);
  const env = page.locator('.lane-music svg.env .env-hit');
  const eb = await env.boundingBox();
  await page.mouse.click(eb.x + eb.width * 0.3, eb.y + eb.height * 0.5);
  await page.mouse.move(eb.x + eb.width * 0.4, eb.y + eb.height * 0.5);
  await page.mouse.down();
  await page.mouse.up();
  log('envelope points', await S(() => JSON.stringify(window.__snowcut.store.project.music[0].env.map((p) => [p.t.toFixed(2), p.v.toFixed(2)]))));

  // 8. Markers + multi-select delete
  await S(() => window.__snowcut.preview.seek(3));
  await page.keyboard.press('m');
  await S(() => {
    const { store } = window.__snowcut;
    store.update((p) => p.titles.push({ id: 'tA', start: 10, dur: 2, text: 'A', sub: '', style: 'caption', anim: 'none', color: '#fff', size: 1, fade: 0.1 }, { id: 'tB', start: 13, dur: 2, text: 'B', sub: '', style: 'caption', anim: 'none', color: '#fff', size: 1, fade: 0.1 }));
  });
  await page.click('.lane-titles .clip[data-id="tA"]', { force: true });
  await page.click('.lane-titles .clip[data-id="tB"]', { modifiers: ['Control'], force: true });
  const selCount = await S(() => window.__snowcut.store.selectedAll().length);
  await page.keyboard.press('Delete');
  log('markers', await S(() => window.__snowcut.store.project.markers.length), 'multi-selected', selCount, 'titles left', await S(() => window.__snowcut.store.project.titles.map((t) => t.id).filter((x) => x === 'tA' || x === 'tB').length));

  // 9. Stabilize + voice cleanup
  await S(async () => {
    const { store, library } = window.__snowcut;
    const c = store.project.film.find((x) => store.mediaById(x.mediaId)?.name === 'Shaky Walk.mp4');
    store.update((p) => (p.film.find((x) => x.id === c.id).stabilize = true));
    await library.addToAudio(store.media.find((m) => m.name === 'Narration Take 1.wav'), 'voice');
    store.update((p) => (p.audio.clean = 'strong'));
  });
  await S(() => window.__snowcut.inspector.actions?.stabilize?.(window.__snowcut.store.project.film.find((x) => x.stabilize).id));
  await page.waitForFunction(() => window.__snowcut.store.media.find((m) => m.name === 'Shaky Walk.mp4').stab, null, { timeout: 180000 });
  await page.click('#tabs button[data-tab="audio"]');
  await page.waitForFunction(() => window.__snowcut.store.media.find((m) => m.name === 'Narration Take 1.wav').cleaned?.strong, null, { timeout: 60000 });
  log('stabilized + cleaned ok');
  await page.waitForTimeout(800);
  await shot(page, '05-audio-tab.png');

  // 10. Captions and TTS on Linux should fail politely
  const capErr = await S(async () => {
    try {
      const { captionJob } = await import('./js/exporter.js');
      const { job, files } = await captionJob();
      await window.snow.captions(job, files, { include: ['voice'], model: 'base.en', language: 'en' });
      return 'no error';
    } catch (e) {
      return e.message.slice(-80);
    }
  });
  const ttsVoices = await S(() => window.snow.ttsVoices('piper').then((v) => v.length));
  log('captions on linux:', capErr, '| piper voices listed:', ttsVoices);

  // 11. Vertical format with auto reframe
  await S(() => window.__snowcut.setAspect('9:16'));
  await page.waitForTimeout(2500);
  log('frames after reframe', await S(() => JSON.stringify(window.__snowcut.store.project.film.filter((c) => c.frame).map((c) => [c.frame.x, c.frame.y]))));
  await S(() => window.__snowcut.preview.seek(5.5));
  await page.waitForTimeout(1500);
  await shot(page, '06-vertical.png');

  // 12. Export dialog + real export (720 short side)
  await page.click('#exportBtn');
  await page.waitForTimeout(400);
  await shot(page, '07-export-presets.png');
  await page.keyboard.press('Escape');
  const outFile = path.join(OUT, 'vertical-export.mp4');
  const res = await S(async (outFile) => {
    const { buildJob, prepareAssets } = await import('./js/exporter.js');
    await prepareAssets();
    const { preview } = window.__snowcut;
    const built = await buildJob({ W: 720, H: 1280, quality: 'good', outPath: outFile, customLut: preview.customLut, customLutPath: preview.customLutPath });
    return window.snow.startExport(built.job, built.files);
  }, outFile);
  log('export', JSON.stringify(res).slice(0, 300));
  fs.writeFileSync(path.join(OUT, 'project.snowcut'), await S(() => window.__snowcut.store.serialize()));
  log('errors', errors.length ? errors.slice(0, 10).join('\n') : 'none');
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
