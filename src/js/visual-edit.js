// Non-destructive source cropping and timeline media replacement.
export const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));
export function normalizeCrop(c = {}) {
  const left = Math.min(.9, clamp01(c?.left)), top = Math.min(.9, clamp01(c?.top));
  return {left, top, right: Math.min(.9-left, clamp01(c?.right)), bottom: Math.min(.9-top, clamp01(c?.bottom))};
}
export function cropPixels(c, w, h) {
  const q = normalizeCrop(c);
  w = Math.max(1, Math.round(w) || 1); h = Math.max(1, Math.round(h) || 1);
  const x = Math.min(w-1, Math.round(q.left*w)), y = Math.min(h-1, Math.round(q.top*h));
  return {x, y, w: Math.max(1, w-x-Math.round(q.right*w)), h: Math.max(1, h-y-Math.round(q.bottom*h))};
}
export function replaceVisual(clip, media, duration) {
  if (!clip || !['image','video'].includes(clip.kind) || !['image','video'].includes(media?.kind) || !(duration>0)) return null;
  if (clip.mediaId === media.id) return clip;
  const next = {...clip, kind:media.kind, mediaId:media.id, in:0, ramp:null, speed:1, stabilize:false};
  // Source-relative timing cannot be copied blindly to a new file.
  delete next.out; delete next.dur;
  if (media.kind === 'image') next.dur = duration;
  else {
    if (!Number.isFinite(media.duration) || media.duration + 1e-6 < duration) return null;
    next.out = duration;
  }
  return next;
}
