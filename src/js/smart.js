// Smart edits: edit by transcript, filler words and pauses, shot detection,
// auto edit to music and syncing a separate microphone. The cut logic is
// pure (works on a project object) so it can be tested directly.
import { store, filmTiming, clipDur, srcDur, makeFilmClip, makeAudioClip } from './store.js';
import { uid } from './util.js';
import { shiftKeys } from './keys.js';

export const FILLERS = new Set(['um', 'uh', 'umm', 'uhm', 'uhh', 'er', 'erm', 'ah', 'ahh', 'hmm', 'hm', 'mm', 'mmm', 'mhm']);
export const normWord = (w) => String(w || '').toLowerCase().replace(/[^a-z0-9']/g, '');
export const isFiller = (w) => FILLERS.has(normWord(w));

/** Clips we can cut inside by source time (a speed ramp would bend the timing). */
export const cuttable = (c) => c && c.kind === 'video' && !c.ramp;

function mergeRanges(list) {
  const rs = list.filter((r) => r.b - r.a > 0.005).sort((x, y) => x.a - y.a);
  const out = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r.a <= last.b + 0.02) last.b = Math.max(last.b, r.b);
    else out.push({ ...r });
  }
  return out;
}

/**
 * Removes source-time ranges from film clips. cuts: Map(clipId -> [{a, b}])
 * in media seconds. With ripple, items on the other tracks (titles,
 * captions, overlays, voice, sound effects, blur boxes, markers) slide left
 * to stay in sync; music is left alone. Returns {removed, cuts}.
 */
export function applyCuts(p, cuts, { ripple = true, minPiece = 0.12 } = {}) {
  const before = filmTiming(p.film).items;
  const removedRanges = [];
  const out = [];
  let count = 0;
  for (const it of before) {
    const c = it.clip;
    const list = cuts.get(c.id);
    if (!list?.length || !cuttable(c)) {
      out.push(c);
      continue;
    }
    const sp = c.speed || 1;
    const merged = mergeRanges(list.map((r) => ({ a: Math.max(c.in, r.a), b: Math.min(c.out, r.b) })));
    if (!merged.length) {
      out.push(c);
      continue;
    }
    const keep = [];
    let start = c.in;
    for (const r of merged) {
      if (r.a - start >= minPiece) keep.push({ a: start, b: r.a });
      else if (r.a > start) removedRanges.push({ a: it.start + (start - c.in) / sp, b: it.start + (r.a - c.in) / sp });
      removedRanges.push({ a: it.start + (r.a - c.in) / sp, b: it.start + (r.b - c.in) / sp });
      start = Math.max(start, r.b);
    }
    if (c.out - start >= minPiece) keep.push({ a: start, b: c.out });
    else if (c.out > start) removedRanges.push({ a: it.start + (start - c.in) / sp, b: it.start + (c.out - c.in) / sp });
    count += merged.length;
    keep.forEach((seg, k) => {
      const piece = JSON.parse(JSON.stringify(c));
      if (k > 0) {
        piece.id = uid('c');
        piece.transition = { type: 'none', dur: c.transition?.dur || 1 };
      }
      piece.in = seg.a;
      piece.out = seg.b;
      shiftKeys(piece, (seg.a - c.in) / sp, (seg.b - seg.a) / sp);
      out.push(piece);
    });
  }
  p.film = out;
  if (p.film[0]) p.film[0].transition = { type: 'none', dur: p.film[0].transition?.dur || 1 };
  const R = mergeRanges(removedRanges);
  const removed = R.reduce((s, r) => s + (r.b - r.a), 0);
  if (ripple && R.length) {
    const map = (t) => {
      let shift = 0;
      for (const r of R) {
        if (t >= r.b) shift += r.b - r.a;
        else if (t > r.a) return r.a - shift;
      }
      return t - shift;
    };
    for (const t of p.titles) {
      const a = map(t.start);
      const b = map(t.start + t.dur);
      t.start = a;
      if (t.caption) t.dur = b - a;
    }
    p.titles = p.titles.filter((t) => t.dur > 0.15);
    for (const list of [p.overlay, p.voice, p.sfx || [], p.blur || []]) for (const x of list) x.start = map(x.start);
    for (const k of p.markers) k.t = map(k.t);
  }
  return { removed, cuts: count };
}

/** Ranges (media seconds) to cut for filler words inside a clip. */
export function fillerRanges(c, words) {
  const out = [];
  (words || []).forEach((w, i) => {
    if (w.start < c.in - 0.01 || w.end > c.out + 0.01 || !isFiller(w.text)) return;
    const next = words[i + 1];
    const end = next && next.start - w.end < 0.25 ? next.start - 0.01 : w.end + 0.04;
    out.push({ a: Math.max(c.in, w.start - 0.02), b: Math.min(c.out, end) });
  });
  return out;
}

/** Ranges to cut for selected words (and the little gap after each). */
export function wordRanges(c, words, picked) {
  const out = [];
  for (const i of picked) {
    const w = words[i];
    if (!w) continue;
    const next = words[i + 1];
    const end = next && next.start - w.end < 0.5 ? next.start - 0.01 : w.end + 0.08;
    out.push({ a: Math.max(c.in, w.start - 0.02), b: Math.min(c.out, end) });
  }
  return out;
}

/** Ranges to cut for long pauses, keeping `pad` seconds of breathing room. */
export function pauseRanges(c, silences, { min = 0.7, pad = 0.2 } = {}) {
  const out = [];
  for (const s of silences || []) {
    const a = Math.max(c.in, s.start);
    const b = Math.min(c.out, s.end);
    if (b - a < min) continue;
    const ca = a <= c.in + 0.01 ? a : a + pad;
    const cb = b >= c.out - 0.01 ? b : b - pad;
    if (cb - ca > 0.05) out.push({ a: ca, b: cb });
  }
  return out;
}

/** Splits a film clip at media times (shot changes). Returns the number of new pieces. */
export function splitAt(p, clipId, times) {
  const i = p.film.findIndex((x) => x.id === clipId);
  const c = p.film[i];
  if (!cuttable(c)) return 0;
  const sp = c.speed || 1;
  const ts = times.filter((t) => t > c.in + 0.25 && t < c.out - 0.25).sort((a, b) => a - b);
  if (!ts.length) return 0;
  const edges = [c.in, ...ts, c.out];
  const pieces = [];
  for (let k = 0; k < edges.length - 1; k++) {
    const piece = JSON.parse(JSON.stringify(c));
    if (k > 0) {
      piece.id = uid('c');
      piece.transition = { type: 'none', dur: c.transition?.dur || 1 };
    }
    piece.in = edges[k];
    piece.out = edges[k + 1];
    shiftKeys(piece, (edges[k] - c.in) / sp, (edges[k + 1] - edges[k]) / sp);
    pieces.push(piece);
  }
  p.film.splice(i, 1, ...pieces);
  return pieces.length - 1;
}

/**
 * Builds a film track cut to the beat. beats: timeline seconds (sorted),
 * sources: media items (video or photo), every: cut every N beats,
 * length: seconds (0 = up to the last beat).
 */
export function autoEditPlan({ beats, sources, every = 2, length = 0, shots = null }) {
  const grid = beats.filter((b) => b > 0.05).filter((_, i) => i % every === every - 1 || every === 1);
  const end = length > 0 ? length : grid[grid.length - 1] || 0;
  const bounds = [0, ...grid.filter((b) => b < end - 0.3), end];
  const segs = [];
  for (let i = 0; i < bounds.length - 1; i++) if (bounds[i + 1] - bounds[i] > 0.15) segs.push(bounds[i + 1] - bounds[i]);
  if (!segs.length || !sources.length) return [];
  // spread each video's uses across its length so the edit shows variety
  const uses = new Map();
  segs.forEach((_, i) => {
    const m = sources[i % sources.length];
    uses.set(m.id, (uses.get(m.id) || 0) + 1);
  });
  const used = new Map();
  const motions = ['in', 'out', 'left', 'right'];
  const clips = [];
  segs.forEach((d, i) => {
    const m = sources[i % sources.length];
    const k = used.get(m.id) || 0;
    used.set(m.id, k + 1);
    const c = makeFilmClip(m);
    if (m.kind === 'image') {
      c.dur = d;
      c.motion = { type: motions[i % motions.length], amount: 0.1 };
    } else {
      const D = m.duration || d;
      const n = uses.get(m.id);
      // prefer the middle of each shot when shot changes are known
      let start = Math.max(0, ((D - d) * (k + 0.5)) / n - d / 2);
      const shot = shots?.[m.id]?.[k % Math.max(1, shots[m.id].length)];
      if (shot && shot.b - shot.a >= d) start = shot.a + (shot.b - shot.a - d) / 2;
      start = Math.max(0, Math.min(Math.max(0, D - d), start));
      c.in = start;
      c.out = Math.min(D, start + d);
      if (c.out - c.in < d - 0.01) c.speed = (c.out - c.in) / d;
    }
    clips.push(c);
  });
  return clips;
}

/**
 * Lines up a separate recording with a film clip and puts it on the Voice
 * track. Returns {clip, offset, confidence}.
 */
export async function syncMic(clipId, media, { mute = true } = {}) {
  const p = store.project;
  const it = filmTiming(p.film).items.find((x) => x.clip.id === clipId);
  if (!it) throw new Error('Pick a film clip first.');
  const c = it.clip;
  const cm = store.mediaById(c.mediaId);
  if (!cm?.hasAudio) throw new Error('This film clip has no sound to sync against.');
  if (c.ramp || Math.abs((c.speed || 1) - 1) > 1e-6) throw new Error('Set the clip to normal speed before syncing.');
  const r = await window.snow.syncAudio(cm.path, media.path, { refIn: c.in, refDur: srcDur(c) });
  let start = it.start + (r.offset - c.in);
  let inP = 0;
  if (start < it.start) {
    inP = it.start - start;
    start = it.start;
  }
  const clip = makeAudioClip(media, start);
  clip.in = inP;
  clip.out = Math.min(media.duration || inP + clipDur(c), inP + (it.end - start));
  clip.fadeIn = 0.03;
  clip.fadeOut = 0.08;
  if (clip.out - clip.in < 0.2) throw new Error('The recordings do not overlap.');
  store.update((pp) => {
    pp.voice.push(clip);
    if (mute) pp.film.find((x) => x.id === clipId).muted = true;
  });
  return { clip, offset: r.offset, confidence: r.confidence };
}
