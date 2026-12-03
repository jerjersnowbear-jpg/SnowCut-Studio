'use strict';
// End-to-end test of the render planner: generates sample media with FFmpeg,
// builds a project with every feature turned on, renders it, and checks the
// result with ffprobe. Usage: node test/plan-test.js [ffmpegBinary]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { buildPlan, sequenceTiming } = require('../shared/render-plan');

const FF = process.argv[2] || require('ffmpeg-static');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snowcut-test-'));
const media = path.join(work, 'media with spaces');
fs.mkdirSync(media);
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

ff(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=5', '-f', 'lavfi', '-i', 'sine=f=440:d=5', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(media, 'clip1.mp4')]);
ff(['-f', 'lavfi', '-i', 'testsrc=s=640x480:r=24:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, 'clip2 noaudio.mp4')]);
ff(['-f', 'lavfi', '-i', 'mandelbrot=s=1200x1800', '-frames:v', '1', path.join(media, 'photo.jpg')]);
ff(['-f', 'lavfi', '-i', 'sine=f=220:d=30', '-f', 'lavfi', '-i', 'sine=f=330:d=30', '-filter_complex', 'amix=inputs=2', '-c:a', 'libmp3lame', path.join(media, 'music.mp3')]);
ff(['-f', 'lavfi', '-i', 'anoisesrc=d=6:c=pink:a=0.2', '-af', 'volume=enable=\'lt(mod(t,1),0.5)\':volume=1', path.join(media, 'voice.wav')]);
// Helper files the editor would normally render
// Transparent overlays (the editor renders these with a canvas)
ff(['-f', 'lavfi', '-i', 'color=c=black:s=1920x1080,format=rgba,geq=r=0:g=0:b=0:a=255*(lt(Y\\,138)+gt(Y\\,941))', '-frames:v', '1', path.join(work, 'frame.png')]);
ff(['-f', 'lavfi', '-i', 'color=c=white:s=1920x1080,format=rgba,geq=r=255:g=255:b=255:a=230*between(X\\,660\\,1259)*between(Y\\,500\\,579)', '-frames:v', '1', path.join(work, 'title_0.png')]);
ff(['-f', 'lavfi', '-i', 'color=c=0x101418:s=1920x1080,format=rgb24,drawbox=x=560:y=480:w=800:h=120:color=0xd8b56a:t=fill', '-frames:v', '1', path.join(work, 'card_0.png')]);
// Warm test LUT
const N = 17;
let cube = `TITLE "test"\nLUT_3D_SIZE ${N}\n`;
for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
  const R = r / (N - 1), G = g / (N - 1), B = b / (N - 1);
  cube += `${Math.min(1, R * 1.08).toFixed(6)} ${G.toFixed(6)} ${(B * 0.9).toFixed(6)}\n`;
}
fs.writeFileSync(path.join(work, 'look.cube'), cube);
fs.copyFileSync(path.join(__dirname, '..', 'assets', 'voice.rnnn'), path.join(work, 'voice.rnnn'));

const job = {
  width: 1920, height: 1080, fps: 24,
  clips: [
    { kind: 'image', path: path.join(work, 'card_0.png'), in: 0, dur: 3, fit: 'fill', useLook: false },
    { kind: 'video', path: path.join(media, 'clip1.mp4'), in: 1, dur: 3.5, fit: 'fill', hasAudio: true, volume: 0.8, transition: { type: 'black', dur: 1 } },
    { kind: 'video', path: path.join(media, 'clip2 noaudio.mp4'), in: 0, dur: 4, fit: 'fit', hasAudio: false, transition: { type: 'fade', dur: 1 } },
    { kind: 'image', path: path.join(media, 'photo.jpg'), in: 0, dur: 3, srcW:1200,srcH:1800,crop:{left:.1,right:.15,top:.2,bottom:.1},frame:{zoom:.8,freeX:.22,freeY:.12},fit: 'fit', transition: { type: 'none' } },
    { kind: 'video', path: path.join(media, 'clip1.mp4'), in: 0, dur: 2.5, fit: 'fill', hasAudio: true, muted: true, transition: { type: 'circle', dur: 0.8 } },
    { kind: 'video', path: path.join(media, 'clip1.mp4'), in: 2, dur: 2, fit: 'fill', hasAudio: true, transition: { type: 'slide', dur: 0.6 } },
    { kind: 'video', path: path.join(media, 'clip1.mp4'), in: 0, dur: 2, fit: 'fill', hasAudio: true, transition: { type: 'wipe', dur: 0.6 } },
    { kind: 'video', path: path.join(media, 'clip1.mp4'), in: 0, dur: 2, fit: 'fill', hasAudio: true, transition: { type: 'white', dur: 0.6 } },
  ],
  lut: 'look.cube',
  grain: 0.4,
  frame: 'frame.png',
  titles: [{ path: 'title_0.png', start: 4, dur: 3, fade: 0.5 }],
  voice: [
    { path: path.join(media, 'voice.wav'), start: 2, in: 0, dur: 6, volume: 1, fadeIn: 0.2, fadeOut: 0.3 },
    { path: path.join(media, 'voice.wav'), start: 12, in: 1, dur: 3, volume: 1.2 },
  ],
  music: [{ path: path.join(media, 'music.mp3'), start: 0, in: 0, dur: 30, volume: 0.5, fadeIn: 1, fadeOut: 2 }],
  audio: { duck: true, duckAmount: 0.6, clean: 'medium', loudness: -14 },
  fadeIn: 1, fadeOut: 1.5,
  output: { path: path.join(media, 'out film.mp4'), preset: 'ultrafast', crf: 28 },
};

const plan = buildPlan(job);
fs.writeFileSync(path.join(work, 'graph.txt'), plan.filter);
console.log('Expected duration', plan.total.toFixed(3), 'timing', sequenceTiming(job.clips).starts.map((s) => s.toFixed(2)).join(' '));
const t0 = Date.now();
const r = spawnSync(FF, plan.args, { cwd: work, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (r.status !== 0) {
    console.error(String(r.stderr || r.error).split('\n').filter((l) => /rror|nvalid|ailed|annot|No such|mismatch/.test(l)).join('\n'));
  process.exit(1);
}
const lastTime = (r.stdout.match(/out_time_us=(\d+)/g) || []).pop();
console.log('render ok in', ((Date.now() - t0) / 1000).toFixed(1) + 's', lastTime);
const probe = spawnSync(FF, ['-hide_banner', '-i', job.output.path], { encoding: 'utf8' }).stderr;
const dm = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
const dur = dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]) : NaN;
const vs = /Video: h264.*?(\d{3,4})x(\d{3,4}).*?(\d+) fps/.exec(probe);
console.log('output', dur, vs && vs.slice(1).join(' '), /Audio: aac/.test(probe) ? 'aac' : 'NO AUDIO');
if (!vs || !/Audio: aac/.test(probe)) { console.error('missing streams'); process.exit(1); }
if (Math.abs(dur - plan.total) > 0.15) { console.error('DURATION MISMATCH', dur, plan.total); process.exit(1); }
// Loudness check
const ln = spawnSync(FF, ['-hide_banner', '-i', job.output.path, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
const I = (ln.stderr.match(/I:\s+(-?[\d.]+) LUFS/g) || []).pop();
console.log('Integrated loudness', I);
// Grab frames for visual check
for (const t of [1.5, 3.2, 5, 9, 15]) {
  execFileSync(FF, ['-loglevel', 'error', '-y', '-ss', String(t), '-i', job.output.path, '-frames:v', '1', '-vf', 'scale=480:-2', path.join(os.tmpdir(), `snowcut_frame_${t}.png`)]);
}
console.log('PASS', work);
