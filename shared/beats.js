'use strict';
/**
 * Beat tracking for "cut to the beat".
 * Input: mono Float32Array samples at `rate` Hz.
 * Onset strength = half-wave rectified spectral flux (log magnitude), tempo
 * from autocorrelation (with a mild preference for 120 BPM), beats from
 * dynamic programming (Ellis 2007).
 */

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

function onsetEnvelope(samples, rate, hop = 256, size = 1024) {
  const frames = Math.max(0, Math.floor((samples.length - size) / hop));
  const win = new Float32Array(size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const bins = size / 2;
  let prev = new Float32Array(bins);
  const env = new Float32Array(frames);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < size; i++) {
      re[i] = samples[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const cur = new Float32Array(bins);
    let flux = 0;
    for (let k = 1; k < bins; k++) {
      const mag = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = mag;
      const d = mag - prev[k];
      if (d > 0) flux += d;
    }
    env[f] = flux;
    prev = cur;
  }
  // Remove slow trend and normalise.
  const out = new Float32Array(frames);
  const w = 16;
  let mean = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, f - w); k <= Math.min(frames - 1, f + w); k++) {
      s += env[k];
      c++;
    }
    out[f] = Math.max(0, env[f] - s / c);
    mean += out[f];
  }
  mean /= Math.max(1, frames);
  let sd = 0;
  for (const v of out) sd += (v - mean) ** 2;
  sd = Math.sqrt(sd / Math.max(1, frames)) || 1;
  for (let f = 0; f < frames; f++) out[f] /= sd;
  return { env: out, fps: rate / hop };
}

function estimatePeriod(env, fps, minBpm = 70, maxBpm = 180) {
  const minLag = Math.floor((60 * fps) / maxBpm);
  const maxLag = Math.ceil((60 * fps) / minBpm);
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    s /= env.length - lag;
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    const score = s * prior;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  return best;
}

function trackBeats(env, period, tightness = 100) {
  const n = env.length;
  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = 0;
    let arg = -1;
    const lo = Math.max(0, i - Math.round(2 * period));
    const hi = i - Math.round(period / 2);
    for (let j = lo; j <= hi; j++) {
      const v = score[j] - tightness * Math.pow(Math.log((i - j) / period), 2);
      if (v > best || arg < 0) {
        best = v;
        arg = j;
      }
    }
    score[i] = env[i] + (arg >= 0 ? Math.max(0, best) : 0);
    back[i] = arg >= 0 && best > 0 ? arg : -1;
  }
  // Start from the best score near the end.
  let i = n - 1;
  let bestEnd = -Infinity;
  for (let k = Math.max(0, n - Math.round(period)); k < n; k++) {
    if (score[k] > bestEnd) {
      bestEnd = score[k];
      i = k;
    }
  }
  const beats = [];
  while (i >= 0) {
    beats.push(i);
    i = back[i];
  }
  return beats.reverse();
}

/** Returns { bpm, beats: [seconds] } */
function detectBeats(samples, rate) {
  const { env, fps } = onsetEnvelope(samples, rate);
  if (env.length < 32) return { bpm: 0, beats: [] };
  const period = estimatePeriod(env, fps);
  const idx = trackBeats(env, period);
  const latency = (512 + 256) / rate; // half the window plus one hop (measured)
  const beats = idx.map((f) => Math.max(0, f / fps + latency));
  return { bpm: Math.round(((60 * fps) / period) * 10) / 10, beats };
}

module.exports = { detectBeats };
