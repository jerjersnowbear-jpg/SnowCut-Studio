// Cinematic looks. Every look is a pure color function that gets baked into a
// 3D LUT. The same LUT drives the live preview (WebGL) and the export (FFmpeg
// lut3d), so what you see is what you get.

import { inputTransform } from './colorin.js';
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function sat(c, s) {
  const l = luma(c);
  return [l + (c[0] - l) * s, l + (c[1] - l) * s, l + (c[2] - l) * s];
}
// Smooth S-curve. k > 1 adds contrast, k < 1 flattens. Stays inside 0..1.
function curve(v, k, p = 0.5) {
  v = clamp01(v);
  return v < p ? p * Math.pow(v / p, k) : 1 - (1 - p) * Math.pow((1 - v) / (1 - p), k);
}
const contrast = (c, k, p = 0.5) => [curve(c[0], k, p), curve(c[1], k, p), curve(c[2], k, p)];
const lift = (c, a) => c.map((v) => a + v * (1 - a));
const gain = (c, g) => [c[0] * g[0], c[1] * g[1], c[2] * g[2]];
const mul = (c, k) => c.map((v) => v * k);
function split(c, sh, hi, amt = 1) {
  const l = clamp01(luma(c));
  const ws = (1 - l) * (1 - l);
  const wh = l * l;
  return [c[0] + (sh[0] * ws + hi[0] * wh) * amt, c[1] + (sh[1] * ws + hi[1] * wh) * amt, c[2] + (sh[2] * ws + hi[2] * wh) * amt];
}
const clampC = (c) => [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])];
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055);

export const PRESETS = [
  { id: 'none', name: 'Natural', fn: (c) => c },
  {
    id: 'blockbuster',
    name: 'Blockbuster',
    fn: (c) => sat(split(contrast(c, 1.25, 0.45), [-0.07, 0.03, 0.1], [0.09, 0.025, -0.07]), 1.12),
  },
  {
    id: 'golden',
    name: 'Golden Hour',
    fn: (c) => sat(contrast(lift(split(gain(c, [1.08, 1.0, 0.86]), [0.03, 0.012, -0.02], [0.06, 0.03, -0.045]), 0.03), 1.08), 1.1),
  },
  {
    id: 'bleach',
    name: 'Bleach Bypass',
    fn: (c) => gain(contrast(sat(c, 0.42), 1.45), [0.985, 1.0, 1.02]),
  },
  {
    id: 'noir',
    name: 'Noir',
    fn: (c) => {
      const l = 0.4 * c[0] + 0.45 * c[1] + 0.15 * c[2];
      const v = lift([curve(l, 1.55), 0, 0], 0.02)[0];
      return [v, v, v * 1.01];
    },
  },
  {
    id: 'moonlight',
    name: 'Moonlight',
    fn: (c) => mul(contrast(sat(split(gain(c, [0.82, 0.93, 1.12]), [-0.02, 0.0, 0.05], [0, 0.01, 0.03]), 0.7), 1.12), 0.93),
  },
  {
    id: 'vintage',
    name: 'Vintage Film',
    fn: (c) => contrast(sat(lift(split(gain(c, [1.05, 1.0, 0.9]), [0, 0.035, 0.025], [0.045, 0.025, -0.035]), 0.07), 0.78), 0.92),
  },
  {
    id: 'desert',
    name: 'Desert Heat',
    fn: (c) => split(contrast(sat(gain(c, [1.1, 1.0, 0.76]), 0.85), 1.3), [0.01, 0, -0.02], [0.05, 0.03, -0.05]),
  },
  {
    id: 'battle',
    name: 'Battlefield',
    fn: (c) => gain(contrast(split(sat(c, 0.55), [-0.025, 0.02, 0.012], [0.03, 0.03, 0.0]), 1.35), [0.98, 1.0, 0.95]),
  },
  {
    id: 'arctic',
    name: 'Arctic',
    fn: (c) => mul(sat(contrast(lift(split(gain(c, [0.86, 0.98, 1.16]), [-0.02, 0.0, 0.04], [0.0, 0.02, 0.04]), 0.03), 1.08), 0.78), 1.05),
  },
  {
    id: 'dream',
    name: 'Dreamy',
    fn: (c) => mul(sat(split(contrast(lift(c, 0.06), 0.85), [0.0, 0.0, 0.02], [0.05, 0.0, 0.04]), 0.9), 1.03),
  },
];

export const LETTERBOX = [
  { id: 'none', name: 'Off', ratio: 0 },
  { id: '1.85', name: '1.85 : 1 Flat', ratio: 1.85 },
  { id: '2.00', name: '2.00 : 1 Univisium', ratio: 2.0 },
  { id: '2.39', name: '2.39 : 1 Scope', ratio: 2.39 },
];

export function letterboxBar(look, W, H) {
  if (W / H < 1.5) return 0; // bars only make sense on widescreen frames
  const lb = LETTERBOX.find((l) => l.id === look.letterbox);
  if (!lb || !lb.ratio) return 0;
  const picH = W / lb.ratio;
  return Math.max(0, Math.round((H - picH) / 2));
}

// ------------------------------------------------------------------ custom LUTs
export function parseCube(text) {
  let size = 0;
  let dmin = [0, 0, 0];
  let dmax = [1, 1, 1];
  const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const up = line.toUpperCase();
    if (up.startsWith('TITLE')) continue;
    if (up.startsWith('LUT_1D_SIZE')) throw new Error('1D LUTs are not supported. Please use a 3D .cube LUT.');
    if (up.startsWith('LUT_3D_SIZE')) {
      size = parseInt(line.split(/\s+/)[1], 10);
      continue;
    }
    if (up.startsWith('DOMAIN_MIN')) {
      dmin = line.split(/\s+/).slice(1, 4).map(Number);
      continue;
    }
    if (up.startsWith('DOMAIN_MAX')) {
      dmax = line.split(/\s+/).slice(1, 4).map(Number);
      continue;
    }
    if (/^[A-Z_]/.test(up)) continue;
    const p = line.split(/\s+/).map(Number);
    if (p.length >= 3 && p.every(Number.isFinite)) vals.push(p[0], p[1], p[2]);
  }
  if (!size || size < 2 || size > 128 || vals.length < size * size * size * 3) throw new Error('This .cube file is not a valid 3D LUT.');
  return { size, dmin, dmax, data: new Float32Array(vals.slice(0, size * size * size * 3)) };
}

export function sampleCube(lut, c) {
  const n = lut.size;
  const idx = (r, g, b) => 3 * (r + n * (g + n * b));
  const pos = [0, 1, 2].map((i) => clamp01((c[i] - lut.dmin[i]) / (lut.dmax[i] - lut.dmin[i] || 1)) * (n - 1));
  const i0 = pos.map((p) => Math.min(n - 2, Math.floor(p)));
  const f = pos.map((p, i) => p - i0[i]);
  const out = [0, 0, 0];
  for (let dz = 0; dz < 2; dz++)
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const w = (dx ? f[0] : 1 - f[0]) * (dy ? f[1] : 1 - f[1]) * (dz ? f[2] : 1 - f[2]);
        if (w === 0) continue;
        const k = idx(i0[0] + dx, i0[1] + dy, i0[2] + dz);
        out[0] += lut.data[k] * w;
        out[1] += lut.data[k + 1] * w;
        out[2] += lut.data[k + 2] * w;
      }
  return out;
}

// ------------------------------------------------------------------ pipeline
const hasColor = (c) => !!c && !!(c.exposure || c.contrast || c.saturation || c.warmth || c.tint);

export function isIdentity(look, customLut, clipColor) {
  const presetOn = look.preset !== 'none' && !(look.preset === 'custom' && !customLut) && look.intensity > 0;
  return !presetOn && !hasColor(look) && !hasColor(clipColor) && !clipColor?.input;
}

/** Basic correction (exposure, warmth/tint, contrast, saturation) as a function. */
function correction(adj) {
  if (!hasColor(adj)) return null;
  const e = Math.pow(2, adj.exposure || 0);
  const k = 1 + (adj.contrast || 0) * 0.6;
  const s = 1 + (adj.saturation || 0);
  const w = adj.warmth || 0;
  const t = adj.tint || 0;
  const wg = [1 + 0.12 * w + 0.05 * t, 1 - 0.08 * t, 1 - 0.12 * w + 0.05 * t];
  return (c) => {
    let o = c;
    if (e !== 1) o = o.map((v) => toSrgb(toLin(v) * e));
    if (w || t) o = gain(o, wg);
    if (k !== 1) o = contrast(o, k);
    if (s !== 1) o = sat(o, s);
    return clampC(o);
  };
}

/** Full color function: clip correction, then project fine-tune, then creative look. */
export function lookFunction(look, customLut, clipColor) {
  const inFn = inputTransform(clipColor?.input);
  const clipFn = correction(clipColor);
  const globalFn = correction(look);
  let creative = null;
  if (look.preset === 'custom' && customLut) creative = (c) => sampleCube(customLut, c);
  else {
    const p = PRESETS.find((x) => x.id === look.preset);
    if (p && p.id !== 'none') creative = p.fn;
  }
  const amt = look.intensity ?? 1;
  return (c) => {
    let o = c;
    if (inFn) o = clampC(inFn(o));
    if (clipFn) o = clipFn(o);
    if (globalFn) o = globalFn(o);
    if (creative && amt > 0) {
      const l = clampC(creative(o));
      o = [o[0] + (l[0] - o[0]) * amt, o[1] + (l[1] - o[1]) * amt, o[2] + (l[2] - o[2]) * amt];
    }
    return clampC(o);
  };
}

/** Cache key for a baked LUT. */
export function lutKey(look, customLutPath, clipColor) {
  const c = clipColor || {};
  return JSON.stringify([look.preset, look.intensity, look.exposure, look.contrast, look.saturation, look.warmth, look.tint, customLutPath || null, c.exposure || 0, c.contrast || 0, c.saturation || 0, c.warmth || 0, c.tint || 0, c.input || null]);
}

/**
 * Corrections that make clip stats look like reference stats.
 * Stats: { r, g, b } mean sRGB, lum (linear mean luma), sd (luma spread).
 */
export function matchColor(clip, ref, refColor = {}) {
  const clamp1 = (v) => Math.max(-1, Math.min(1, v));
  const exposure = Math.max(-2, Math.min(2, Math.log2(Math.max(1e-4, ref.lum) / Math.max(1e-4, clip.lum))));
  const k = ref.r / Math.max(1e-4, ref.b) / (clip.r / Math.max(1e-4, clip.b));
  const warmth = clamp1((k - 1) / (0.12 * (k + 1)));
  const mRef = ref.g / Math.max(1e-4, (ref.r + ref.b) / 2);
  const mClip = clip.g / Math.max(1e-4, (clip.r + clip.b) / 2);
  const m = mRef / mClip;
  const tint = clamp1((1 - m) / (0.08 + 0.05 * m));
  const contrastK = ref.sd / Math.max(1e-4, clip.sd);
  const contrast = clamp1((contrastK - 1) / 0.6);
  const satRef = ref.chroma || 0;
  const satClip = clip.chroma || 0;
  const saturation = satClip > 0.002 ? clamp1(satRef / satClip - 1) : 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    exposure: r2(exposure + (refColor.exposure || 0)),
    contrast: r2(clamp1(contrast + (refColor.contrast || 0))),
    saturation: r2(clamp1(saturation + (refColor.saturation || 0))),
    warmth: r2(clamp1(warmth + (refColor.warmth || 0))),
    tint: r2(clamp1(tint + (refColor.tint || 0))),
  };
}

/** Bakes a LUT. Returns RGBA float data for WebGL (r fastest) */
export function bakeLut(look, customLut, size = 33, clipColor = null) {
  const fn = lookFunction(look, customLut, clipColor);
  const data = new Float32Array(size * size * size * 4);
  let i = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const o = fn([r / (size - 1), g / (size - 1), b / (size - 1)]);
        data[i++] = o[0];
        data[i++] = o[1];
        data[i++] = o[2];
        data[i++] = 1;
      }
  return { size, data };
}

export function lutToCube(lut, title = 'SnowCut look') {
  const lines = [`TITLE "${title.replace(/"/g, '')}"`, `LUT_3D_SIZE ${lut.size}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0'];
  const d = lut.data;
  for (let i = 0; i < d.length; i += 4) lines.push(`${d[i].toFixed(6)} ${d[i + 1].toFixed(6)} ${d[i + 2].toFixed(6)}`);
  return lines.join('\n') + '\n';
}

/** Applies a look to ImageData in place (used for the preset thumbnails). */
export function applyToImageData(img, fn) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const o = fn([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
    d[i] = o[0] * 255 + 0.5;
    d[i + 1] = o[1] * 255 + 0.5;
    d[i + 2] = o[2] * 255 + 0.5;
  }
  return img;
}
