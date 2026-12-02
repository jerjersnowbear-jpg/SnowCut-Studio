// Keyframes, voice presets and other small shared definitions.

/**
 * Value of a keyframe list at local time t. Smooth (eased) between keys and
 * held before the first and after the last key. Same math as keyExpr in
 * shared/render-plan.js, so preview and export match.
 */
export function keyAt(list, t, def, smooth = true) {
  if (!list || !list.length) return def;
  const P = list.length > 1 ? [...list].sort((a, b) => a.t - b.t) : list;
  if (t <= P[0].t) return P[0].v;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i];
    const b = P[i + 1];
    if (t < b.t) {
      const u = Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-4, b.t - a.t)));
      const mode=smooth===false?'linear':a.ease||'smooth';
      const q=mode==='linear'?u:mode==='hold'?0:mode==='in'?u*u:mode==='out'?1-(1-u)*(1-u):u*u*(3-2*u);
      return a.v+(b.v-a.v)*q;
    }
  }
  return P[P.length - 1].v;
}

export const CAMERA_PROPS = ['zoom', 'px', 'py'];
export const OVERLAY_PROPS = ['x', 'y', 'w', 'opacity'];
const TOL = 1 / 48;

export const hasAnyKeys = (item, props) => !!item?.keys && props.some((p) => item.keys[p]?.length);
export const hasCamera = (c) => hasAnyKeys(c, CAMERA_PROPS);

/** Sorted, de-duplicated key times of an item. */
export function keyTimes(item, props) {
  const out = [];
  for (const p of props) for (const k of item?.keys?.[p] || []) if (!out.some((t) => Math.abs(t - k.t) < TOL)) out.push(k.t);
  return out.sort((a, b) => a - b);
}
export const keyAtTime = (item, props, t) => keyTimes(item, props).some((x) => Math.abs(x - t) < TOL);

/** Set (or replace) a key for several props at once. values: {prop: v}. */
export function setKeys(item, t, values) {
  item.keys = item.keys || {};
  for (const [p, v] of Object.entries(values)) {
    const list = (item.keys[p] = item.keys[p] || []);
    const i = list.findIndex((k) => Math.abs(k.t - t) < TOL);
    if (i >= 0) list[i] = { ...list[i], v };
    else list.push({ t, v, ease: item.keyEase || 'smooth' });
    list.sort((a, b) => a.t - b.t);
  }
}
export function removeKeysAt(item, props, t) {
  if (!item.keys) return;
  for (const p of props) if (item.keys[p]) item.keys[p] = item.keys[p].filter((k) => Math.abs(k.t - t) >= TOL);
}
export function clearKeys(item, props) {
  if (!item.keys) return;
  for (const p of props) delete item.keys[p];
}
/** Shift or drop keys when a clip is trimmed or split (dt = seconds removed from the front). */
export function shiftKeys(item, dt, maxT = Infinity) {
  if (!item.keys) return;
  for (const p of Object.keys(item.keys)) {
    const list = item.keys[p];
    if (!list?.length) continue;
    const before = list.filter((k) => k.t - dt < 0);
    const kept = list.map((k) => ({ ...k, t: k.t - dt })).filter((k) => k.t >= 0 && k.t <= maxT);
    if (before.length && dt > 0) {
      // keep the value the curve had at the new start
      const v0 = keyAt(list, dt, before[before.length - 1].v);
      if (!kept.length || kept[0].t > TOL) kept.unshift({ t: 0, v: v0, ease: before[before.length - 1].ease || 'smooth' });
    }
    item.keys[p] = kept;
  }
}

/** Camera window {z, cx, cy} of a keyframed film clip at local time t. */
export function cameraWindow(c, t) {
  if (!hasCamera(c)) return null;
  const z = Math.max(1, Math.min(4, keyAt(c.keys.zoom, t, 1)));
  const px = keyAt(c.keys.px, t, 0.5);
  const py = keyAt(c.keys.py, t, 0.5);
  return { z, cx: 0.5 / z + (1 - 1 / z) * px, cy: 0.5 / z + (1 - 1 / z) * py };
}

/** Picture-in-picture position/size of an overlay at local time t (fractions). */
export function pipAt(o, t) {
  const K = o.keys || {};
  return {
    x: keyAt(K.x, t, o.pip?.x ?? 0.64),
    y: keyAt(K.y, t, o.pip?.y ?? 0.06),
    w: keyAt(K.w, t, o.pip?.w ?? 0.32),
    keyed: !!(K.x?.length || K.y?.length || K.w?.length),
  };
}

// ------------------------------------------------------------------ voice presets
const hp = (f) => ({ type: 'highpass', f });
const lp = (f) => ({ type: 'lowpass', f });
const pk = (f, g, q = 1) => ({ type: 'peaking', f, g, q });
const ls = (f, g) => ({ type: 'lowshelf', f, g });
const hs = (f, g) => ({ type: 'highshelf', f, g });
const comp = (threshold, ratio, attack, release, makeup) => ({ type: 'comp', threshold, ratio, attack, release, makeup });

export const VOICE_PRESETS = [
  { id: 'none', name: 'Natural', sub: 'No change', stages: [] },
  { id: 'broadcast', name: 'Broadcast', sub: 'Clear and close, like TV', stages: [hp(80), ls(180, 2), pk(3500, 4), hs(9000, 2), comp(-20, 4, 0.005, 0.12, 5)] },
  { id: 'deep', name: 'Deep', sub: 'Fuller, heavier low end', stages: [hp(55), ls(140, 7), pk(450, -3), hs(6000, -2), comp(-22, 3, 0.01, 0.15, 4)] },
  { id: 'warm', name: 'Warm', sub: 'Soft and smooth', stages: [hp(70), ls(220, 3), hs(7000, -4), comp(-20, 2.5, 0.01, 0.2, 3)] },
  { id: 'bright', name: 'Bright', sub: 'Crisp and airy', stages: [hp(110), pk(4000, 4, 0.9), hs(10000, 4), comp(-20, 3, 0.005, 0.12, 3)] },
  { id: 'radio', name: 'Radio', sub: 'Two-way radio, old broadcast', stages: [hp(400), lp(3200), pk(1500, 6), comp(-26, 8, 0.002, 0.08, 8)] },
  { id: 'phone', name: 'Phone call', sub: 'Narrow, like a phone', stages: [hp(500), lp(2800), pk(1200, 5, 1.2), comp(-24, 5, 0.003, 0.1, 6)] },
  { id: 'megaphone', name: 'Megaphone', sub: 'Harsh and loud', stages: [hp(700), lp(4000), pk(2000, 10, 2), comp(-30, 10, 0.001, 0.05, 10)] },
];
export const presetStages = (id) => VOICE_PRESETS.find((p) => p.id === id)?.stages || [];
