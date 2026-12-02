'use strict';
// Mouse-level interaction test: drag from library, reorder, trim, undo,
// title card, custom LUT, proxies for HEVC/ProRes, save + reopen, export.
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require(process.env.PW || 'playwright-core');
const MEDIA = process.argv[2] || '/tmp/scmedia';
const OUT = process.argv[3] || '/tmp/scshots2';
fs.mkdirSync(OUT, { recursive: true });
const root = path.join(__dirname, '..');
const log = (...a) => console.log(...a);

(async () => {
  const app = await electron.launch({
    executablePath: require(path.join(root, 'node_modules', 'electron')),
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--use-angle=swiftshader', root],
    cwd: root,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.waitForFunction(() => window.__snowcut, null, { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('#modalHost').replaceChildren();
    document.querySelector('.banner')?.remove();
    localStorage.removeItem('snowcut.autosave');
  });
  const files = ['Mountain Patrol.mp4', 'Sunset Convoy.mp4', 'Phone Clip HEVC.mp4', 'Camera ProRes.mov', 'Epic Score.mp3', 'Base Camp.jpg'].map((f) => path.join(MEDIA, f));
  await page.evaluate((files) => window.__snowcut.library.importPaths(files), files);
  await page.waitForFunction(() => window.__snowcut.store.media.every((m) => m.status === 'ready' || m.status === 'error'), null, { timeout: 180000 });
  log('media', await page.evaluate(() => window.__snowcut.store.media.map((m) => `${m.name}:${m.status}${m.proxy ? ':proxy' : ''}`).join(' | ')));

  const card = (name) => page.locator('.card', { hasText: name });
  await card('Mountain Patrol.mp4').dragTo(page.locator('.lane-film'), { targetPosition: { x: 50, y: 30 } });
  await card('Camera ProRes.mov').dragTo(page.locator('.lane-film'), { targetPosition: { x: 1200, y: 30 } });
  await card('Phone Clip HEVC.mp4').dragTo(page.locator('.lane-film'), { targetPosition: { x: 1300, y: 30 } });
  await card('Epic Score.mp3').dragTo(page.locator('.lane-music'), { targetPosition: { x: 10, y: 20 } });
  await page.waitForTimeout(300);
  const order1 = await page.evaluate(() => window.__snowcut.store.project.film.map((c) => window.__snowcut.store.mediaById(c.mediaId)?.name));
  log('after drops', order1, 'music', await page.evaluate(() => window.__snowcut.store.project.music.length));

  // Reorder: drag the 3rd film clip to the very start
  const clips = page.locator('.clip.film');
  const b3 = await clips.nth(2).boundingBox();
  const b1 = await clips.nth(0).boundingBox();
  await page.mouse.move(b3.x + b3.width / 2, b3.y + b3.height / 2);
  await page.mouse.down();
  await page.mouse.move(b3.x + b3.width / 2 - 40, b3.y + 10, { steps: 5 });
  await page.mouse.move(b1.x + 10, b1.y + b1.height / 2, { steps: 10 });
  await page.screenshot({ path: path.join(OUT, '01-reorder-drag.png') });
  await page.mouse.up();
  const order2 = await page.evaluate(() => window.__snowcut.store.project.film.map((c) => window.__snowcut.store.mediaById(c.mediaId)?.name));
  log('after reorder', order2);

  // Trim: drag right handle of the first clip left by 60px
  const before = await page.evaluate(() => JSON.stringify(window.__snowcut.store.project.film[0]));
  const fb = await clips.nth(0).boundingBox();
  await page.mouse.move(fb.x + fb.width - 3, fb.y + fb.height / 2);
  await page.mouse.down();
  await page.mouse.move(fb.x + fb.width - 63, fb.y + fb.height / 2, { steps: 8 });
  await page.mouse.up();
  const after = await page.evaluate(() => JSON.stringify(window.__snowcut.store.project.film[0]));
  log('trim', before, '=>', after);
  await page.keyboard.press('Control+z');
  log('undo trim', await page.evaluate(() => JSON.stringify(window.__snowcut.store.project.film[0])));
  await page.keyboard.press('Control+z');
  log('undo reorder', await page.evaluate(() => window.__snowcut.store.project.film.map((c) => window.__snowcut.store.mediaById(c.mediaId)?.name)));
  await page.keyboard.press('Control+y');

  // Transition by clicking the junction marker, then pick Slide
  await page.hover('.lane-film');
  await page.locator('.tx').first().click({ force: true });
  await page.click('.tx-grid button:has-text("Slide")');
  log('transition', await page.evaluate(() => JSON.stringify(window.__snowcut.store.project.film[1].transition)));

  // Opening title card
  await page.click('#tabs button[data-tab="titles"]');
  await page.click('button:has-text("Opening card")');
  await page.waitForTimeout(200);
  await page.fill('#titleText', 'WARRIORS\nOF THE SNOW');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, '02-title-card.png') });
  log('film kinds', await page.evaluate(() => window.__snowcut.store.project.film.map((c) => c.kind).join(',')));

  // Custom LUT (same path as the import button, minus the file dialog)
  const cube = path.join(OUT, 'Warm Test.cube');
  let txt = 'LUT_3D_SIZE 2\n';
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) txt += `${Math.min(1, r * 1.0 + 0.05)} ${g * 0.85} ${b * 0.6}\n`;
  fs.writeFileSync(cube, txt);
  await page.evaluate(async ({ cube, txt }) => {
    const { parseCube } = await import('./js/looks.js');
    const { preview, store } = window.__snowcut;
    preview.setCustomLut(parseCube(txt), cube);
    store.update((p) => {
      p.look.lutPath = cube;
      p.look.lutName = 'Warm Test';
      p.look.preset = 'custom';
    });
    window.__snowcut.inspector.show('look');
    preview.seek(6);
  }, { cube, txt });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, '03-custom-lut.png') });

  // Save and reopen
  const projFile = path.join(OUT, 'Reopen Test.snowcut');
  fs.writeFileSync(projFile, await page.evaluate(() => window.__snowcut.store.serialize()));
  const n1 = await page.evaluate(() => window.__snowcut.store.project.film.length);
  await page.evaluate(async (projFile) => {
    const r = await window.snow.openProject(projFile);
    await window.__snowcut.loadSerialized(r.json, r.path);
  }, projFile);
  await page.waitForFunction(() => window.__snowcut.store.media.every((m) => m.status === 'ready' || m.status === 'error' || m.offline), null, { timeout: 120000 });
  const n2 = await page.evaluate(() => window.__snowcut.store.project.film.length);
  log('reopen film clips', n1, n2, 'dirty', await page.evaluate(() => window.__snowcut.store.dirty));
  await page.evaluate(() => window.__snowcut.preview.seek(1.5));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, '04-reopened.png') });

  // Export 1080p
  const outFile = path.join(OUT, 'export-1080.mp4');
  const res = await page.evaluate(async (outFile) => {
    const { buildJob } = await import('./js/exporter.js');
    const built = await buildJob({ W: 1920, H: 1080, quality: 'good', outPath: outFile, customLut: window.__snowcut.preview.customLut });
    return window.snow.startExport(built.job, built.files);
  }, outFile);
  log('export', JSON.stringify(res).slice(0, 300));
  log('errors', errors.length ? errors.join('\n') : 'none');
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
