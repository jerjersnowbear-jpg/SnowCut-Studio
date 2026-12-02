'use strict';
// Builds the royalty-free sound effects library in assets/sfx. Every sound is
// synthesized here from scratch (noise, oscillators, filters, reverb), so the
// files are original and free to use in any video.
//   node scripts/make-sfx.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RATE = 48000;
const OUT = path.join(__dirname, '..', 'assets', 'sfx');
fs.mkdirSync(OUT, { recursive: true });

// Seeded random so rebuilding gives identical files.
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const buf = (sec) => [new Float32Array(Math.round(sec * RATE)), new Float32Array(Math.round(sec * RATE))];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

class Biquad {
  constructor() {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  set(type, f, q) {
    const w = (2 * Math.PI * clamp(f, 10, RATE * 0.45)) / RATE;
    const a = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    let b0, b1, b2;
    if (type === 'bp') [b0, b1, b2] = [a, 0, -a];
    else if (type === 'lp') [b0, b1, b2] = [(1 - c) / 2, 1 - c, (1 - c) / 2];
    else [b0, b1, b2] = [(1 + c) / 2, -(1 + c), (1 + c) / 2];
    const a0 = 1 + a;
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - a) / a0;
    return this;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Small Schroeder reverb, mixed into the stereo buffer in place. */
function reverb([L, R], { mix = 0.25, size = 1, damp = 0.4 } = {}) {
  const combs = [1557, 1617, 1491, 1422, 1277, 1356].map((d) => Math.round(d * size * (RATE / 44100)));
  const make = (spread) =>
    combs.map((d) => ({ buf: new Float32Array(d + spread), i: 0, lp: 0 }));
  const run = (x, cs) => {
    let out = 0;
    for (const c of cs) {
      const y = c.buf[c.i];
      c.lp = y * (1 - damp) + c.lp * damp;
      c.buf[c.i] = x + c.lp * 0.84;
      c.i = (c.i + 1) % c.buf.length;
      out += y;
    }
    return out / cs.length;
  };
  const cl = make(0);
  const cr = make(23);
  for (let i = 0; i < L.length; i++) {
    const x = (L[i] + R[i]) * 0.5;
    L[i] += run(x, cl) * mix * 2;
    R[i] += run(x, cr) * mix * 2;
  }
}

function normalize([L, R], peak = 0.89) {
  let m = 1e-9;
  for (let i = 0; i < L.length; i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R[i]));
  const g = peak / m;
  for (let i = 0; i < L.length; i++) {
    L[i] *= g;
    R[i] *= g;
  }
  // tiny fade at the very end to avoid clicks
  const f = Math.min(L.length, 480);
  for (let i = 0; i < f; i++) {
    const k = i / f;
    L[L.length - 1 - i] *= k;
    R[R.length - 1 - i] *= k;
  }
}

function writeWav(file, [L, R]) {
  const n = L.length;
  const b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 4, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round(clamp(L[i], -1, 1) * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(clamp(R[i], -1, 1) * 32767), 46 + i * 4);
  }
  fs.writeFileSync(file, b);
}

// ------------------------------------------------------------------ sounds
const S = {};

S.whoosh = () => {
  const d = 1.3;
  const o = buf(d);
  const bl = new Biquad();
  const br = new Biquad();
  for (let i = 0; i < o[0].length; i++) {
    const t = i / RATE / d;
    const env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 2.2);
    const f = 300 + 2600 * Math.sin(Math.PI * t) ** 2;
    if (i % 32 === 0) {
      bl.set('bp', f, 2.2);
      br.set('bp', f * 1.07, 2.2);
    }
    const pan = t;
    o[0][i] = bl.run(rnd()) * env * (1.2 - pan);
    o[1][i] = br.run(rnd()) * env * (0.2 + pan);
  }
  normalize(o, 0.8);
  return o;
};

S.swoosh = () => {
  const d = 0.6;
  const o = buf(d);
  const b = new Biquad();
  for (let i = 0; i < o[0].length; i++) {
    const t = i / RATE / d;
    const env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 3);
    if (i % 32 === 0) b.set('bp', 800 + 5200 * t, 3);
    const v = b.run(rnd()) * env;
    o[0][i] = v * (1 - t * 0.6);
    o[1][i] = v * (0.4 + t * 0.6);
  }
  normalize(o, 0.8);
  return o;
};

S.riser = () => {
  const d = 3.2;
  const o = buf(d);
  const b = new Biquad();
  let ph = 0;
  let ph2 = 0;
  for (let i = 0; i < o[0].length; i++) {
    const t = i / RATE / d;
    const env = Math.pow(t, 2.2) * (t < 0.97 ? 1 : (1 - t) / 0.03);
    if (i % 32 === 0) b.set('bp', 400 + 6000 * t * t, 1.4);
    const f = 110 * Math.pow(2, 3 * t);
    ph += f / RATE;
    ph2 += (f * 1.503) / RATE;
    const saw = 2 * (ph % 1) - 1;
    const saw2 = 2 * (ph2 % 1) - 1;
    const tone = (saw + saw2 * 0.6) * 0.25;
    const noise = b.run(rnd()) * 1.6;
    o[0][i] = (tone + noise) * env;
    o[1][i] = (tone * 0.9 + noise) * env;
  }
  reverb(o, { mix: 0.2, size: 1.1 });
  normalize(o, 0.85);
  return o;
};

S.impact = () => {
  const d = 3;
  const o = buf(d);
  const lp = new Biquad().set('lp', 900, 0.7);
  let ph = 0;
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    const f = 38 + 70 * Math.exp(-s * 9);
    ph += f / RATE;
    const boom = Math.sin(2 * Math.PI * ph) * Math.exp(-s * 1.6);
    const crack = lp.run(rnd()) * Math.exp(-s * 14) * 1.4;
    const v = Math.tanh((boom * 1.3 + crack) * 1.6);
    o[0][i] = v;
    o[1][i] = v;
  }
  reverb(o, { mix: 0.35, size: 1.4, damp: 0.5 });
  normalize(o, 0.9);
  return o;
};

S.hit = () => {
  const d = 2.6;
  const o = buf(d);
  const partials = [1, 2.76, 5.4, 8.93, 13.34].map((r, k) => ({ f: 92 * r, a: 1 / (k + 1), decay: 1.4 + k * 1.1 }));
  const hp = new Biquad().set('hp', 1500, 0.7);
  let ph = 0;
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    let v = 0;
    for (const p of partials) v += Math.sin(2 * Math.PI * p.f * s) * p.a * Math.exp(-s * p.decay);
    ph += (45 + 40 * Math.exp(-s * 12)) / RATE;
    const sub = Math.sin(2 * Math.PI * ph) * Math.exp(-s * 2.2) * 1.2;
    const snap = hp.run(rnd()) * Math.exp(-s * 30);
    const x = Math.tanh(v * 0.6 + sub + snap * 0.8);
    o[0][i] = x;
    o[1][i] = x;
  }
  reverb(o, { mix: 0.4, size: 1.5, damp: 0.35 });
  normalize(o, 0.9);
  return o;
};

S.subdrop = () => {
  const d = 2.6;
  const o = buf(d);
  let ph = 0;
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    const f = 25 + 75 * Math.exp(-s * 2.2);
    ph += f / RATE;
    const env = Math.min(1, s / 0.01) * Math.exp(-s * 1.1);
    const v = Math.tanh(Math.sin(2 * Math.PI * ph) * 1.5) * env;
    o[0][i] = v;
    o[1][i] = v;
  }
  normalize(o, 0.9);
  return o;
};

S.swell = () => {
  // reversed cymbal: decaying bright noise, played backwards
  const d = 2.2;
  const o = buf(d);
  const hp = new Biquad().set('hp', 3500, 0.7);
  const hp2 = new Biquad().set('hp', 3600, 0.7);
  const n = o[0].length;
  for (let i = 0; i < n; i++) {
    const s = i / RATE;
    const env = Math.exp(-s * 2.3);
    o[0][n - 1 - i] = hp.run(rnd()) * env;
    o[1][n - 1 - i] = hp2.run(rnd()) * env;
  }
  normalize(o, 0.75);
  return o;
};

S.shutter = () => {
  const d = 0.35;
  const o = buf(d);
  const bp = new Biquad().set('bp', 4200, 1.5);
  const bp2 = new Biquad().set('bp', 2400, 2);
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    const c1 = Math.exp(-s * 160);
    const c2 = s > 0.11 ? Math.exp(-(s - 0.11) * 120) * 0.8 : 0;
    const v = bp.run(rnd()) * c1 * 1.4 + bp2.run(rnd()) * c2;
    o[0][i] = v;
    o[1][i] = v;
  }
  normalize(o, 0.8);
  return o;
};

S.glitch = () => {
  const d = 0.9;
  const o = buf(d);
  const seg = Math.round(RATE * 0.045);
  let mode = 0;
  let ph = 0;
  let hold = 0;
  for (let i = 0; i < o[0].length; i++) {
    if (i % seg === 0) mode = Math.floor(((rnd() + 1) / 2) * 4);
    const s = i / RATE;
    let v;
    if (mode === 0) {
      ph += (220 + 1800 * ((Math.floor(i / 900) * 7) % 5)) / RATE;
      v = Math.sign(Math.sin(2 * Math.PI * ph)) * 0.5;
    } else if (mode === 1) {
      if (i % 24 === 0) hold = rnd();
      v = hold * 0.8;
    } else if (mode === 2) v = rnd() * 0.6;
    else v = 0;
    const env = s < 0.8 ? 1 : (d - s) / 0.1;
    o[0][i] = v * env;
    o[1][i] = (mode === 2 ? rnd() * 0.6 : v) * env;
  }
  normalize(o, 0.7);
  return o;
};

S.ding = () => {
  const d = 1.8;
  const o = buf(d);
  const parts = [
    [1, 1, 1.6],
    [2.0, 0.5, 2.4],
    [3.01, 0.25, 3.3],
    [4.2, 0.12, 4.6],
  ];
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    let v = 0;
    for (const [r, a, k] of parts) v += Math.sin(2 * Math.PI * 1318.5 * r * s) * a * Math.exp(-s * k);
    v *= Math.min(1, s / 0.003);
    o[0][i] = v;
    o[1][i] = v;
  }
  reverb(o, { mix: 0.18, size: 0.8 });
  normalize(o, 0.7);
  return o;
};

S.pop = () => {
  const d = 0.25;
  const o = buf(d);
  let ph = 0;
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    ph += (900 * Math.exp(-s * 35) + 180) / RATE;
    const v = Math.sin(2 * Math.PI * ph) * Math.exp(-s * 28);
    o[0][i] = v;
    o[1][i] = v;
  }
  normalize(o, 0.8);
  return o;
};

S.typewriter = () => {
  const d = 1.6;
  const o = buf(d);
  const bp = new Biquad().set('bp', 3000, 3);
  const times = [0.02, 0.17, 0.29, 0.38, 0.55, 0.66, 0.81, 0.93, 1.05, 1.22, 1.31];
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    let v = 0;
    for (const t0 of times) if (s >= t0 && s < t0 + 0.05) v += Math.exp(-(s - t0) * 180) * (1 + 0.3 * Math.sin(t0 * 97));
    const x = bp.run(rnd() * v) * 3 + Math.sin(2 * Math.PI * 160 * s) * v * 0.3;
    o[0][i] = x;
    o[1][i] = x;
  }
  normalize(o, 0.7);
  return o;
};

S.heartbeat = () => {
  const d = 2.2;
  const o = buf(d);
  const beats = [0.05, 0.33, 1.1, 1.38];
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    let v = 0;
    beats.forEach((t0, k) => {
      if (s >= t0) {
        const u = s - t0;
        v += Math.sin(2 * Math.PI * (55 - 15 * Math.min(1, u * 8)) * u) * Math.exp(-u * 18) * (k % 2 ? 0.7 : 1);
      }
    });
    const x = Math.tanh(v * 1.5);
    o[0][i] = x;
    o[1][i] = x;
  }
  normalize(o, 0.9);
  return o;
};

S.rumble = () => {
  const d = 4.5;
  const o = buf(d);
  const lp = new Biquad().set('lp', 120, 0.9);
  const lp2 = new Biquad().set('lp', 140, 0.9);
  let b = 0;
  let b2 = 0;
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    const env = Math.min(1, s / 1.2) * Math.min(1, (d - s) / 1.5);
    b = b * 0.995 + rnd() * 0.05;
    b2 = b2 * 0.995 + rnd() * 0.05;
    o[0][i] = lp.run(b) * env * (1 + 0.3 * Math.sin(s * 3.1));
    o[1][i] = lp2.run(b2) * env * (1 + 0.3 * Math.sin(s * 2.7));
  }
  normalize(o, 0.9);
  return o;
};

S.beep = () => {
  const d = 1;
  const o = buf(d);
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    const v = Math.sin(2 * Math.PI * 1000 * s) * Math.min(1, s / 0.005, (d - s) / 0.005);
    o[0][i] = v;
    o[1][i] = v;
  }
  normalize(o, 0.5);
  return o;
};

S.tick = () => {
  const d = 2;
  const o = buf(d);
  const bp = new Biquad().set('bp', 2500, 6);
  for (let i = 0; i < o[0].length; i++) {
    const s = i / RATE;
    const k = Math.floor(s / 0.5);
    const u = s - k * 0.5;
    const v = bp.run((u < 0.004 ? rnd() : 0) * (k % 2 ? 0.7 : 1)) * 6;
    o[0][i] = v;
    o[1][i] = v;
  }
  normalize(o, 0.7);
  return o;
};

const LIST = [
  ['whoosh', 'Whoosh', 'transition'],
  ['swoosh', 'Fast swoosh', 'transition'],
  ['riser', 'Riser', 'build up'],
  ['swell', 'Reverse swell', 'build up'],
  ['impact', 'Boom impact', 'hit'],
  ['hit', 'Cinematic hit', 'hit'],
  ['subdrop', 'Sub drop', 'hit'],
  ['rumble', 'Low rumble', 'tension'],
  ['heartbeat', 'Heartbeat', 'tension'],
  ['tick', 'Clock tick', 'tension'],
  ['shutter', 'Camera shutter', 'everyday'],
  ['typewriter', 'Typewriter', 'everyday'],
  ['ding', 'Ding', 'everyday'],
  ['pop', 'Pop', 'everyday'],
  ['glitch', 'Glitch', 'digital'],
  ['beep', 'Censor beep', 'digital'],
];

const ff = process.env.FFMPEG || require('ffmpeg-static');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-'));
const index = [];
for (const [id, name, group] of LIST) {
  const data = S[id]();
  const wav = path.join(tmp, `${id}.wav`);
  writeWav(wav, data);
  const out = path.join(OUT, `${id}.flac`);
  execFileSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'flac', '-compression_level', '8', out]);
  index.push({ id, name, group, file: `${id}.flac`, dur: Math.round((data[0].length / RATE) * 100) / 100 });
  console.log(id, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
}
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
