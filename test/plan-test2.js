'use strict';
// Export engine v2 test: speed, ramps, motion, reframing, blur fit, per-clip
// looks, overlays/PiP, watermark, animated titles, credits, envelopes, AI voice
// cleanup and the audio-only render used for captions.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { buildPlan, sequenceTiming } = require('../shared/render-plan');

const FF = process.argv[2] || require('ffmpeg-static');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snowcut-t2-'));
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const M = (f) => path.join(work, f);
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=8', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', M('wide.mp4')]);
ff(['-f', 'lavfi', '-i', 'testsrc=s=720x1280:r=30:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', M('tall.mp4')]);
ff(['-f', 'lavfi', '-i', 'mandelbrot=s=1600x1200', '-frames:v', '1', M('photo.jpg')]);
ff(['-f', 'lavfi', '-i', 'color=c=white:s=400x200,format=rgba,geq=r=230:g=190:b=110:a=255*lt(hypot(X-200\\,Y-100)\\,90)', '-frames:v', '1', M('logo.png')]);
ff(['-f', 'lavfi', '-i', 'sine=f=220:d=30', '-c:a', 'libmp3lame', M('music.mp3')]);
ff(['-f', 'lavfi', '-i', 'anoisesrc=d=6:c=pink:a=0.2', M('voice.wav')]);
ff(['-f', 'lavfi', '-i', 'color=c=black@0:s=1080x1920,format=rgba,geq=r=255:g=255:b=255:a=255*between(X\\,200\\,880)*between(Y\\,1300\\,1400)', '-frames:v', '1', M('title_0.png')]);
for (let i = 1; i <= 6; i++) ff(['-f', 'lavfi', '-i', `color=c=black@0:s=1080x1920,format=rgba,geq=r=255:g=220:b=120:a=255*between(X\\,200\\,${200 + i * 100})*between(Y\\,800\\,900)`, '-frames:v', '1', M(`title_1_${String(i).padStart(3, '0')}.png`)]);
ff(['-f', 'lavfi', '-i', 'color=c=black@0:s=1080x3000,format=rgba,geq=r=255:g=255:b=255:a=255*eq(mod(floor(Y/150)\\,2)\\,0)*between(X\\,300\\,780)', '-frames:v', '1', M('credits_2.png')]);
fs.copyFileSync(path.join(__dirname, '..', 'assets', 'voice.rnnn'), M('voice.rnnn'));
const N = 17;
const cube = (fn) => {
  let s = `LUT_3D_SIZE ${N}\n`;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) s += fn(r / (N - 1), g / (N - 1), b / (N - 1)).map((x) => Math.min(1, Math.max(0, x)).toFixed(5)).join(' ') + '\n';
  return s;
};
fs.writeFileSync(M('look_0.cube'), cube((r, g, b) => [r * 1.1, g, b * 0.85]));
fs.writeFileSync(M('look_1.cube'), cube((r, g, b) => [r * 0.8, g * 0.95, b * 1.15]));

const W = 1080, H = 1920, fps = 30;
const ramp = { from: 2, to: 0.5 };
const rampDur = (D, a, b) => (D * Math.log(b / a)) / (b - a);
const job = {
  width: W, height: H, fps,
  clips: [
    { kind: 'video', path: M('wide.mp4'), in: 0, srcDur: 3, dur: 6, speed: 0.5, srcW: 1920, srcH: 1080, fit: 'fill', frame: { x: 0.2, y: 0.5, zoom: 1 }, hasAudio: true, volume: 1, lut: 'look_0.cube' },
    { kind: 'video', path: M('wide.mp4'), in: 2, srcDur: 4, dur: 2, speed: 2, srcW: 1920, srcH: 1080, fit: 'blur', frame: { x: 0.5, y: 0.5, zoom: 1 }, hasAudio: true, volume: 1, lut: 'look_1.cube', transition: { type: 'fade', dur: 0.5 } },
    { kind: 'video', path: M('wide.mp4'), in: 0, srcDur: 4, dur: rampDur(4, 2, 0.5), ramp, srcW: 1920, srcH: 1080, fit: 'fill', frame: { x: 0.8, y: 0.5, zoom: 1.2 }, hasAudio: true, lut: null, transition: { type: 'black', dur: 0.5 } },
    { kind: 'image', path: M('photo.jpg'), in: 0, dur: 3, srcW: 1600, srcH: 1200, fit: 'fill', motion: { type: 'in', amount: 0.2 }, lut: 'look_0.cube', transition: { type: 'slide', dur: 0.5 } },
    { kind: 'image', path: M('photo.jpg'), in: 0, dur: 3, srcW: 1600, srcH: 1200, fit: 'fill', motion: { type: 'left', amount: 0.2 }, lut: null },
    { kind: 'video', path: M('tall.mp4'), in: 0, srcDur: 3, dur: 3, srcW: 720, srcH: 1280, fit: 'fit', frame: { x: 0.5, y: 0.5, zoom: 1 }, motion: { type: 'out', amount: 0.15 }, hasAudio: false, lut: null, transition: { type: 'circle', dur: 0.6 } },
  ],
  grain: 0.3,
  overlays: [
    { kind: 'video', path: M('wide.mp4'), in: 1, dur: 3, start: 1, mode: 'pip', box: { x: 600, y: 120, w: 400, h: 226 }, border: { w: 6, color: '#ffffff' }, opacity: 1, lut: 'look_1.cube', fadeIn: 0.3, fadeOut: 0.3, hasAudio: true, audio: { volume: 0.5 } },
    { kind: 'image', path: M('photo.jpg'), dur: 2, start: 9, mode: 'full', srcW: 1600, srcH: 1200, fit: 'fill', frame: { x: 0.5, y: 0.5, zoom: 1 }, opacity: 0.8, lut: null, fadeIn: 0.3, fadeOut: 0.3 },
  ],
  titles: [
    { path: 'title_0.png', start: 0.5, dur: 3, fade: 0.4, anim: 'rise', rise: 110 },
    { seq: { pattern: 'title_1_%03d.png', count: 6, rate: 6 }, start: 6, dur: 3, fade: 0.4, anim: 'type' },
    { path: 'credits_2.png', start: 13, dur: 5, anim: 'credits', scrollH: 3000 },
  ],
  watermark: { path: M('logo.png'), x: 900, y: 1750, w: 140, h: 70, opacity: 0.7 },
  voice: [{ path: M('voice.wav'), start: 1, in: 0, dur: 6, volume: 1, fadeIn: 0.2, fadeOut: 0.3, env: [{ t: 0, v: 1 }, { t: 2, v: 0.2 }, { t: 4, v: 1.5 }] }],
  music: [{ path: M('music.mp3'), start: 0, in: 0, dur: 30, volume: 0.6, env: [{ t: 3, v: 1 }, { t: 5, v: 0 }] }],
  audio: { duck: true, duckAmount: 0.6, clean: 'medium', loudness: -14 },
  fadeIn: 0.5, fadeOut: 1,
  output: { path: M('out.mp4'), preset: 'ultrafast', crf: 28, profile: 'main' },
};
const run = (j, name) => {
  const plan = buildPlan(j);
  fs.writeFileSync(M('graph.txt'), plan.filter);
  const t0 = Date.now();
  const r = spawnSync(FF, plan.args, { cwd: work, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    console.error(String(r.stderr).split('\n').filter((l) => /rror|nvalid|ailed|annot|No such|mismatch|Unable/.test(l)).slice(0, 12).join('\n'));
    fs.writeFileSync(path.join(os.tmpdir(), `${name}-graph.txt`), plan.filter);
    console.error('FAIL', name);
    process.exit(1);
  }
  console.log(name, 'ok in', ((Date.now() - t0) / 1000).toFixed(1) + 's', 'expected', plan.total.toFixed(2));
  return plan;
};
const plan = run(job, 'video');
const probe = spawnSync(FF, ['-hide_banner', '-i', job.output.path], { encoding: 'utf8' }).stderr;
const dm = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
const dur = +dm[1] * 3600 + +dm[2] * 60 + parseFloat(dm[3]);
console.log('duration', dur, /1080x1920/.test(probe) ? '1080x1920' : 'WRONG SIZE', /Audio: aac/.test(probe) ? 'aac' : 'NO AUDIO');
if (Math.abs(dur - plan.total) > 0.15 || !/1080x1920/.test(probe)) process.exit(1);
const shots = [0.3, 2.0, 5.8, 8.2, 10.6, 12.1, 15.0, 17.0];
shots.forEach((t, i) => ff(['-ss', String(t), '-i', job.output.path, '-frames:v', '1', '-vf', 'scale=270:-2', M(`s${i}.png`)]));
ff([...shots.flatMap((_, i) => ['-i', M(`s${i}.png`)]), '-filter_complex', `${shots.map((_, i) => `[${i}]`).join('')}hstack=inputs=${shots.length}`, path.join(os.tmpdir(), 'snowcut_t2_frames.png')]);
// Audio-only render for captions
const a = run({ ...job, audioOnly: { path: M('cap.wav'), rate: 16000, include: ['voice', 'clips'] } }, 'audio-only');
const ap = spawnSync(FF, ['-hide_banner', '-i', M('cap.wav')], { encoding: 'utf8' }).stderr;
console.log('caption audio', /16000 Hz, (mono|1 channels)/.test(ap) ? '16k mono' : 'WRONG', /Duration: [\d:.]+/.exec(ap)[0]);
console.log('PASS', work);
