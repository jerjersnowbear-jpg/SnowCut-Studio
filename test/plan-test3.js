'use strict';
// Export engine v3 test: camera keyframes, animated picture in picture,
// opacity keyframes, green screen with spill removal, shape masks, tracked
// privacy blur (blur, pixelate, rounded), new transitions (zoom punch, whip
// pan, glitch, light leak, film burn), HDR (HLG 10-bit) clip path, sound
// effects bus and voice presets.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { buildPlan, keyExpr, fxChain } = require('../shared/render-plan');

const FF = process.argv[2] || require('ffmpeg-static');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snowcut-t3-'));
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const M = (f) => path.join(work, f);

// keyExpr sanity: evaluate the expression with a tiny JS evaluator.
const evalExpr = (e, t) =>
  Function('t', 'clip', 'lt', 'iff', `return ${e.replace(/\bif\(/g, 'iff(')};`)(t, (x, a, b) => Math.min(b, Math.max(a, x)), (a, b) => (a < b ? 1 : 0), (c, a, b) => (c ? a : b));
const kx = keyExpr([{ t: 0, v: 1 }, { t: 2, v: 3 }, { t: 4, v: 1 }], 't');
const near = (a, b) => Math.abs(a - b) < 1e-3;
if (!near(evalExpr(kx, -1), 1) || !near(evalExpr(kx, 1), 2) || !near(evalExpr(kx, 2), 3) || !near(evalExpr(kx, 0.5), 1 + 2 * (0.0625 * 2.5)) || !near(evalExpr(kx, 9), 1)) {
  console.error('keyExpr math wrong', kx);
  process.exit(1);
}
const lin = keyExpr([{ t: 0, v: 0 }, { t: 1, v: 10 }, { t: 2, v: 30 }, { t: 3, v: 0 }, { t: 4, v: 5 }], 't', { smooth: false });
if (!near(evalExpr(lin, 1.5), 20) || !near(evalExpr(lin, 3.5), 2.5)) {
  console.error('linear keyExpr wrong', lin);
  process.exit(1);
}
const fxs = fxChain([{ type: 'highpass', f: 90 }, { type: 'peaking', f: 3000, q: 1, g: 4 }, { type: 'lowshelf', f: 150, g: 3 }, { type: 'comp', threshold: -20, ratio: 4, attack: 0.005, release: 0.1, makeup: 6 }]);
if (!/acompressor=threshold=-20dB/.test(fxs) || !/equalizer=f=3000/.test(fxs)) {
  console.error('fxChain wrong', fxs);
  process.exit(1);
}

// ---- media
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=8', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', M('a.mp4')]);
ff(['-f', 'lavfi', '-i', 'smptehdbars=s=1280x720:r=24:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('b.mp4')]);
// 10-bit HLG source (lossless FFV1 so the test does not depend on x265)
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=4', '-vf', 'format=yuv420p10le', '-c:v', 'ffv1', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', M('hlg.mkv')]);
// Green screen: green frame with a red box and a moving white square
ff(['-f', 'lavfi', '-i', 'color=c=0x00d040:s=640x360:r=24:d=5', '-vf', "drawbox=x=220:y=100:w=200:h=160:color=red:t=fill,drawbox=x='40+40*t':y=40:w=60:h=60:color=white:t=fill", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('green.mp4')]);
ff(['-f', 'lavfi', '-i', 'mandelbrot=s=800x600', '-frames:v', '1', M('photo.jpg')]);
// Masks: soft circle (gray)
ff(['-f', 'lavfi', '-i', "color=c=black:s=400x226,format=gray,geq=lum='255*clip((110-hypot(X-200,Y-113))/12,0,1)'", '-frames:v', '1', M('mask_0.png')]);
ff(['-f', 'lavfi', '-i', "color=c=black:s=200x120,format=gray,geq=lum='255*clip((1-hypot((X-100)/100,(Y-60)/60))*8,0,1)'", '-frames:v', '1', M('blurmask_1.png')]);
// Light leak / film burn images (RGBA)
ff(['-f', 'lavfi', '-i', "color=c=black@0:s=1280x720,format=rgba,geq=r=255:g='170-60*X/W':b=60:a='200*clip(1-hypot(X-W*0.8,Y-H*0.3)/(W*0.6),0,1)'", '-frames:v', '1', M('leak.png')]);
ff(['-f', 'lavfi', '-i', "color=c=black@0:s=1280x720,format=rgba,geq=r=255:g='120+100*clip(1-hypot(X-W/2,Y-H/2)/(H/2),0,1)':b=40:a='230*clip(1.2-hypot(X-W/2,Y-H/2)/(W*0.5),0,1)'", '-frames:v', '1', M('burn.png')]);
ff(['-f', 'lavfi', '-i', 'anoisesrc=d=1.2:c=pink:a=0.5,afade=t=out:st=0.3:d=0.9', M('whoosh.wav')]);
ff(['-f', 'lavfi', '-i', 'sine=f=180:d=5', M('voice.wav')]);

const W = 1280, H = 720, fps = 24;
const job = {
  width: W, height: H, fps,
  clips: [
    // camera keyframes: push in from 1x to 2x on the right side
    { kind: 'video', path: M('a.mp4'), in: 0, srcDur: 3, dur: 3, srcW: 1280, srcH: 720, fit: 'fill', hasAudio: true, volume: 1, lut: null, keys: { zoom: [{ t: 0, v: 1 }, { t: 2.5, v: 2 }], px: [{ t: 0, v: 0.5 }, { t: 2.5, v: 1 }] }, fx: [{ type: 'highpass', f: 300 }] },
    { kind: 'video', path: M('b.mp4'), in: 0, srcDur: 2, dur: 2, srcW: 1280, srcH: 720, fit: 'fill', hasAudio: false, lut: null, transition: { type: 'zoom', dur: 0.8 } },
    { kind: 'video', path: M('a.mp4'), in: 3, srcDur: 2, dur: 2, srcW: 1280, srcH: 720, fit: 'fill', hasAudio: true, lut: null, transition: { type: 'whip', dur: 0.6 } },
    { kind: 'video', path: M('hlg.mkv'), in: 0, srcDur: 3, dur: 3, srcW: 1280, srcH: 720, fit: 'fill', hasAudio: false, hdr: true, lut: 'look_hdr.cube', transition: { type: 'glitch', dur: 0.6 } },
    { kind: 'image', path: M('photo.jpg'), in: 0, dur: 2, srcW: 800, srcH: 600, fit: 'fill', lut: null, transition: { type: 'leak', dur: 1 } },
    { kind: 'video', path: M('b.mp4'), in: 2, srcDur: 2, dur: 2, srcW: 1280, srcH: 720, fit: 'fill', hasAudio: false, lut: null, transition: { type: 'burn', dur: 1 } },
  ],
  fxImages: { leak: 'leak.png', burn: 'burn.png' },
  grain: 0.2,
  overlays: [
    // animated PiP with mask, sliding in from off screen and growing
    { kind: 'video', path: M('a.mp4'), in: 2, dur: 3, start: 0.2, mode: 'pip', box: { x: 800, y: 60, w: 400, h: 226 }, border: { w: 6, color: '#ffffff' }, opacity: 1, lut: null, fadeIn: 0, fadeOut: 0.3, mask: 'mask_0.png', keys: { x: [{ t: 0, v: 1.05 }, { t: 1, v: 0.62 }], y: [{ t: 0, v: 0.08 }], w: [{ t: 0, v: 0.2 }, { t: 1.5, v: 0.3125 }] } },
    // green screen over the HLG clip with opacity keyframes
    { kind: 'video', path: M('green.mp4'), in: 0, dur: 3, start: 5.3, mode: 'full', srcW: 640, srcH: 360, fit: 'fill', frame: { x: 0.5, y: 0.5, zoom: 1 }, opacity: 1, lut: 'look_tint.cube', key: { color: '#00d040', similarity: 0.25, blend: 0.08, spill: 'green' }, keys: { opacity: [{ t: 0, v: 0 }, { t: 0.6, v: 1 }] } },
    // plain PiP with border, no keys
    { kind: 'image', path: M('photo.jpg'), dur: 2, start: 8.2, mode: 'pip', box: { x: 40, y: 400, w: 320, h: 240 }, border: { w: 4, color: '#e6c17a' }, opacity: 0.9, lut: null },
  ],
  blurs: [
    { start: 0.5, dur: 3, w: 260, h: 180, style: 'blur', strength: 0.6, pts: [{ t: 0.5, x: 300, y: 300 }, { t: 2, x: 700, y: 400 }, { t: 3.5, x: 900, y: 200 }] },
    { start: 3.6, dur: 1.6, w: 200, h: 120, style: 'pixelate', strength: 0.5, mask: 'blurmask_1.png', pts: [{ t: 3.6, x: 640, y: 360 }, { t: 5.2, x: 300, y: 500 }] },
    { start: 9.2, dur: 1, w: 2000, h: 80, style: 'black', pts: [{ t: 9.2, x: 640, y: 680 }] },
  ],
  titles: [],
  voice: [{ path: M('voice.wav'), start: 1, in: 0, dur: 5, volume: 1, fx: [{ type: 'highpass', f: 500 }, { type: 'lowpass', f: 2800 }, { type: 'peaking', f: 1200, q: 1, g: 5 }, { type: 'comp', threshold: -24, ratio: 6, attack: 0.002, release: 0.08, makeup: 6 }] }],
  music: [],
  sfx: [{ path: M('whoosh.wav'), start: 2.0, in: 0, dur: 1.2, volume: 0.9 }, { path: M('whoosh.wav'), start: 6.8, in: 0, dur: 1.2, volume: 0.9 }],
  audio: { duck: true, duckAmount: 0.6, clean: 'off', loudness: -14 },
  fadeIn: 0, fadeOut: 0.5,
  output: { path: M('out.mp4'), preset: 'ultrafast', crf: 26, profile: 'main' },
};
// Simple LUTs: HDR clip gets an HLG-ish decode (gamma), tint LUT is a cool grade.
const N = 17;
const cube = (fn) => {
  let s = `LUT_3D_SIZE ${N}\n`;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) s += fn(r / (N - 1), g / (N - 1), b / (N - 1)).map((x) => Math.min(1, Math.max(0, x)).toFixed(5)).join(' ') + '\n';
  return s;
};
fs.writeFileSync(M('look_hdr.cube'), cube((r, g, b) => [r ** 1.2, g ** 1.2, b ** 1.2]));
fs.writeFileSync(M('look_tint.cube'), cube((r, g, b) => [r * 0.9, g, b * 1.1]));

const run = (j, name) => {
  const plan = buildPlan(JSON.parse(JSON.stringify(j)));
  fs.writeFileSync(M('graph.txt'), plan.filter);
  const t0 = Date.now();
  const r = spawnSync(FF, plan.args, { cwd: work, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    console.error(String(r.stderr).split('\n').filter((l) => /rror|nvalid|ailed|annot|No such|mismatch|Unable|Option/.test(l)).slice(0, 14).join('\n'));
    fs.writeFileSync(path.join(os.tmpdir(), `${name}-graph.txt`), plan.filter);
    console.error('FAIL', name, '(graph saved to tmp)');
    process.exit(1);
  }
  console.log(name, 'ok in', ((Date.now() - t0) / 1000).toFixed(1) + 's', 'expected', plan.total.toFixed(2));
  return plan;
};
const plan = run(job, 'v3-video');
const probe = spawnSync(FF, ['-hide_banner', '-i', job.output.path], { encoding: 'utf8' }).stderr;
const dm = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
const dur = +dm[1] * 3600 + +dm[2] * 60 + parseFloat(dm[3]);
console.log('duration', dur, /1280x720/.test(probe) ? '1280x720' : 'WRONG SIZE', /Audio: aac/.test(probe) ? 'aac' : 'NO AUDIO');
if (Math.abs(dur - plan.total) > 0.15 || !/1280x720/.test(probe)) process.exit(1);

// Pixel checks on decoded frames.
const frameAt = (t) => {
  const raw = execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', job.output.path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  return (x, y) => [raw[(y * W + x) * 3], raw[(y * W + x) * 3 + 1], raw[(y * W + x) * 3 + 2]];
};
const fails = [];
// Black privacy bar at the bottom from 12 s
const f12 = frameAt(9.6);
const bar = f12(640, 690);
if (bar[0] > 40 || bar[1] > 40 || bar[2] > 40) fails.push(`privacy black bar missing ${bar}`);
// Green screen at 7.0 s: keyed area must not be green, red box must be visible
const f9 = frameAt(7.0);
const keyed = f9(100, 650);
if (keyed[1] > 150 && keyed[0] < 80 && keyed[2] < 120) fails.push(`green not keyed ${keyed}`);
const red = f9(640, 360);
if (!(red[0] > 150 && red[1] < 90)) fails.push(`keyed foreground missing ${red}`);
const shots = [0.4, 1.2, 2.6, 3.9, 4.4, 5.3, 7.0, 7.55, 8.65, 9.6];
shots.forEach((t, i) => ff(['-ss', String(t), '-i', job.output.path, '-frames:v', '1', '-vf', 'scale=320:-2', M(`s${i}.png`)]));
ff([...shots.flatMap((_, i) => ['-i', M(`s${i}.png`)]), '-filter_complex', `${shots.slice(0, 5).map((_, i) => `[${i}]`).join('')}hstack=inputs=5[top];${shots.slice(5).map((_, i) => `[${i + 5}]`).join('')}hstack=inputs=5[bot];[top][bot]vstack`, path.join(os.tmpdir(), 'snowcut_t3_frames.png')]);
if (fails.length) {
  console.error('FAIL checks:\n' + fails.join('\n'));
  process.exit(1);
}
console.log('PASS', work);
