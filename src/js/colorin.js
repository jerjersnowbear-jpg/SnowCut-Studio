// Input color conversions for HDR and LOG footage. Each one turns the
// recorded signal (already converted to full range RGB by FFmpeg or the
// browser) into normal Rec.709 video, so the looks and grades that follow
// behave like they do on regular footage. Baked into the clip LUT, which is
// shared by the live preview and the export.

export const INPUTS = [
  { id: 'auto', name: 'Automatic', sub: 'Detects HDR (HLG and PQ)' },
  { id: 'rec709', name: 'Normal video', sub: 'Rec.709 / SDR' },
  { id: 'hlg', name: 'HDR HLG', sub: 'Phones, broadcast' },
  { id: 'pq', name: 'HDR PQ', sub: 'HDR10, Dolby Vision base' },
  { id: 'applelog', name: 'Apple Log', sub: 'iPhone 15 Pro and newer' },
  { id: 'slog3', name: 'Sony S-Log3', sub: 'S-Gamut3.Cine' },
  { id: 'vlog', name: 'Panasonic V-Log', sub: 'V-Gamut' },
];

// ---------------------------------------------------------------- gamuts
const D65 = [0.3127, 0.329];
const PRIMARIES = {
  rec709: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]],
  rec2020: [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]],
  sgamut3cine: [[0.766, 0.275], [0.225, 0.8], [0.089, -0.087]],
  vgamut: [[0.73, 0.28], [0.165, 0.84], [0.1, -0.03]],
};

function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
const mul3 = (m, n) => {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += m[r * 3 + k] * n[k * 3 + c];
  return o;
};
function toXyz(prim, white = D65) {
  const xyz = ([x, y]) => [x / y, 1, (1 - x - y) / y];
  const [R, G, B] = prim.map(xyz);
  const M = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]];
  const S = mul3(inv3(M), [...xyz(white), 0, 0, 0, 0, 0, 0]);
  const s = [S[0], S[3], S[6]];
  return [M[0] * s[0], M[1] * s[1], M[2] * s[2], M[3] * s[0], M[4] * s[1], M[5] * s[2], M[6] * s[0], M[7] * s[1], M[8] * s[2]];
}
const TO709 = {};
for (const k of Object.keys(PRIMARIES)) TO709[k] = mul3(inv3(toXyz(PRIMARIES.rec709)), toXyz(PRIMARIES[k]));
const apply3 = (m, c) => [m[0] * c[0] + m[1] * c[1] + m[2] * c[2], m[3] * c[0] + m[4] * c[1] + m[5] * c[2], m[6] * c[0] + m[7] * c[1] + m[8] * c[2]];

// ---------------------------------------------------------------- curves
const PQ = { m1: 2610 / 16384, m2: (2523 / 4096) * 128, c1: 3424 / 4096, c2: (2413 / 4096) * 32, c3: (2392 / 4096) * 32 };
function pqToNits(e) {
  const p = Math.pow(Math.max(0, e), 1 / PQ.m2);
  return 10000 * Math.pow(Math.max(0, p - PQ.c1) / (PQ.c2 - PQ.c3 * p), 1 / PQ.m1);
}
const HLG = { a: 0.17883277, b: 0.28466892, c: 0.55991073 };
function hlgToScene(e) {
  e = Math.max(0, e);
  return e <= 0.5 ? (e * e) / 3 : (Math.exp((e - HLG.c) / HLG.a) + HLG.b) / 12;
}
// Code value helpers: the file is legal range, so F (0..1 after range
// expansion) maps back to 10-bit code values like this.
const cv10 = (f) => 64 + f * 876;
function slog3(f) {
  const x = cv10(f) / 1023;
  return x >= 171.2102946929 / 1023 ? Math.pow(10, (x * 1023 - 420) / 261.5) * (0.18 + 0.01) - 0.01 : ((x * 1023 - 95) * 0.01125) / (171.2102946929 - 95);
}
function vlog(f) {
  const x = cv10(f) / 1023;
  const [b, c, d] = [0.00873, 0.241514, 0.598206];
  return x < 0.181 ? (x - 0.125) / 5.6 : Math.pow(10, (x - d) / c) - b;
}
function appleLog(p) {
  const R0 = -0.05641088;
  const Rt = 0.01;
  const c = 47.28711236;
  const b = 0.00964052;
  const g = 0.08550479;
  const B = 0.69336945;
  const Pt = c * (Rt - R0) * (Rt - R0);
  if (p >= Pt) return Math.pow(2, (p - B) / g) - b;
  if (p >= 0) return Math.sqrt(p / c) + R0;
  return R0;
}
// Soft highlight roll-off: straight line up to k, then eases into 1.
function knee(x, k = 0.7) {
  if (x <= k) return Math.max(0, x);
  return k + (1 - k) * (1 - Math.exp(-(x - k) / (1 - k)));
}
const encode = (v) => Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.4);

/** Returns fn(rgb) -> rgb for an input type, or null for normal video. */
export function inputTransform(kind) {
  switch (kind) {
    case 'hlg':
      return (c) => {
        const E = c.map(hlgToScene);
        const Ys = 0.2627 * E[0] + 0.678 * E[1] + 0.0593 * E[2];
        const g = (1000 / 203) * Math.pow(Math.max(1e-6, Ys), 0.2);
        const L = apply3(TO709.rec2020, E.map((v) => v * g));
        return L.map((v) => encode(knee(v)));
      };
    case 'pq':
      return (c) => {
        const L = apply3(TO709.rec2020, c.map((v) => pqToNits(v) / 203));
        return L.map((v) => encode(knee(v)));
      };
    case 'applelog':
    case 'slog3':
    case 'vlog': {
      const curve = { applelog: appleLog, slog3, vlog }[kind];
      const gamut = kind === 'slog3' ? TO709.sgamut3cine : kind === 'vlog' ? TO709.vgamut : TO709.rec2020;
      return (c) => {
        const L = apply3(gamut, c.map(curve));
        return L.map((v) => encode(knee(v * 0.8, 0.6)));
      };
    }
    default:
      return null;
  }
}

/** Input type actually used for a clip ("auto" follows the file's HDR tag). */
export function resolveInput(input, media) {
  if (!input || input === 'auto') return media?.hdr || null;
  if (input === 'rec709') return null;
  return input;
}
