'use strict';
// Drives the real app with Playwright's Electron support, builds a small film,
// takes screenshots and runs a full export. Usage (Linux CI box):
//   xvfb-run -s "-screen 0 1920x1080x24" node test/ui-test.js /path/to/media /tmp/out
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require(process.env.PW || 'playwright-core');

const MEDIA = process.argv[2] || '/tmp/scmedia';
const OUT = process.argv[3] || '/tmp/scshots';
fs.mkdirSync(OUT, { recursive: true });
const root = path.join(__dirname, '..');

(async () => {
  const app = await electron.launch({
    executablePath: require(path.join(root, 'node_modules', 'electron')),
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--use-angle=swiftshader', root],
    cwd: root,
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  
  await page.waitForFunction(() => window.__snowcut, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  console.log('step: welcome');
  await page.screenshot({ path: path.join(OUT, '01-welcome.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('#modalHost').replaceChildren());
  await page.screenshot({ path: path.join(OUT, '02-empty.png') });

  console.log('step: import');
  const files = ['Mountain Patrol.mp4', 'Base Camp.jpg', 'Sunset Convoy.mp4', 'Epic Score.mp3', 'Narration Take 1.wav'].map((f) => path.join(MEDIA, f));
  await page.evaluate(async (files) => {
    const { library } = window.__snowcut;
    await library.importPaths(files);
  }, files);
  await page.waitForFunction(() => window.__snowcut.store.media.every((m) => m.status === 'ready' || m.status === 'error'), null, { timeout: 120000 });
  const mediaState = await page.evaluate(() => window.__snowcut.store.media.map((m) => `${m.name}:${m.status}:${m.kind}:${m.duration?.toFixed?.(2)}:${m.hasAudio}:${!!m.thumb}:${!!m.wave}:${m.proxy ? 'proxy' : ''}`));
  console.log('media', mediaState);

  console.log('step: build film');
  // Build a film through the same actions the UI uses.
  await page.evaluate(() => {
    const { store, library, preview } = window.__snowcut;
    const [v1, img, v2, music, voice] = store.media;
    library.addToFilm(v1);
    preview.seek(100);
    library.addToFilm(img);
    preview.seek(100);
    library.addToFilm(v2);
    store.update((p) => {
      p.film[1].transition = { type: 'fade', dur: 1 };
      p.film[2].transition = { type: 'black', dur: 1 };
      p.film[0].out = 6;
      p.look.preset = 'blockbuster';
      p.look.letterbox = '2.39';
      p.look.grain = 0.3;
      p.look.vignette = 0.35;
    });
  });
  await page.evaluate(async () => {
    const { store, library } = window.__snowcut;
    const [, , , music, voice] = store.media;
    await library.addToAudio(music, 'music');
    window.__snowcut.preview.seek(2);
    await library.addToAudio(voice, 'voice');
  });
  console.log('step: title');
  // Title via the Titles tab tile click
  await page.click('#tabs button[data-tab="titles"]');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__snowcut.preview.seek(1.2));
  await page.click('.styles .style >> nth=0');
  await page.waitForTimeout(200);
  await page.keyboard.type('OPERATION SNOWFALL');
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    window.__snowcut.preview.seek(2.0);
    window.__snowcut.timeline.fit();
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, '03-edit-title.png') });

  await page.click('#tabs button[data-tab="look"]');
  await page.evaluate(() => window.__snowcut.preview.seek(4.0));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, '04-look.png') });

  // Transition mid-point preview
  const tstate = await page.evaluate(() => {
    const { store } = window.__snowcut;
    return JSON.stringify(store.project.film.map((c) => [c.kind, c.in, c.out, c.dur, c.transition?.type]));
  });
  console.log('film', tstate);
  await page.evaluate(() => window.__snowcut.preview.seek(5.5));
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, '05-crossfade.png') });

  // Select the transition and show the clip tab
  await page.click('.tx.on >> nth=1', { force: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, '06-transition.png') });

  await page.click('#tabs button[data-tab="audio"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '07-audio.png') });

  console.log('step: playback');
  // Playback check
  await page.evaluate(() => window.__snowcut.preview.seek(0));
  await page.keyboard.press('Space');
  await page.waitForTimeout(2500);
  const t = await page.evaluate(() => window.__snowcut.preview.time);
  await page.keyboard.press('Space');
  console.log('played to', t.toFixed(2));

  // Split + undo
  const before = await page.evaluate(() => window.__snowcut.store.project.film.length);
  await page.evaluate(() => {
    window.__snowcut.store.select(null);
    window.__snowcut.preview.seek(2.5);
  });
  await page.keyboard.press('s');
  const afterSplit = await page.evaluate(() => window.__snowcut.store.project.film.length);
  await page.keyboard.press('Control+z');
  const afterUndo = await page.evaluate(() => window.__snowcut.store.project.film.length);
  console.log('split', before, afterSplit, afterUndo);

  // Select a film clip and screenshot clip inspector
  await page.click('.clip.film >> nth=0');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, '08-clip.png') });

  // Export dialog
  await page.click('#exportBtn');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '09-export-dialog.png') });
  await page.keyboard.press('Escape');

  console.log('step: export');
  // Real export through the app pipeline at 720p
  const outFile = path.join(OUT, 'export-test.mp4');
  const res = await page.evaluate(async (outFile) => {
    const { buildJob } = await import('./js/exporter.js');
    const { preview } = window.__snowcut;
    const built = await buildJob({ W: 1280, H: 720, quality: 'good', outPath: outFile, customLut: preview.customLut });
    return window.snow.startExport(built.job, built.files);
  }, outFile);
  console.log('export', JSON.stringify(res).slice(0, 400));

  // Save project round trip
  const saved = await page.evaluate(() => window.__snowcut.store.serialize());
  fs.writeFileSync(path.join(OUT, 'project.snowcut'), saved);

  console.log('console errors:', errors.length ? errors.join('\n') : 'none');
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
