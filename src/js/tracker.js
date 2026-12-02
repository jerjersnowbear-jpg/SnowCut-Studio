// Privacy blur tracking: follows a box (face, name tape, license plate)
// through the shot by matching its picture frame to frame, and finds faces
// with the browser's face detector when the computer supports it.
import { store } from './store.js';

const SMALL_W = 320;

function grabGray(canvas) {
  const h = Math.round((SMALL_W * canvas.height) / canvas.width);
  const c = grabGray.c || (grabGray.c = document.createElement('canvas'));
  c.width = SMALL_W;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, SMALL_W, h);
  const d = g.getImageData(0, 0, SMALL_W, h).data;
  const out = new Float32Array(SMALL_W * h);
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { data: out, w: SMALL_W, h };
}

function patch(img, x0, y0, w, h) {
  const p = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = img.data[Math.min(img.h - 1, Math.max(0, y0 + y)) * img.w + Math.min(img.w - 1, Math.max(0, x0 + x))];
  return p;
}

function stats(p) {
  let m = 0;
  for (const v of p) m += v;
  m /= p.length;
  let s = 0;
  for (const v of p) s += (v - m) * (v - m);
  return { m, s: Math.sqrt(s) || 1 };
}

/** Normalized cross correlation of the template at (x0, y0) in img, sampled every `step` pixels. */
function ncc(img, tpl, tw, th, ts, x0, y0, step) {
  let sum = 0;
  let sumI = 0;
  let sumII = 0;
  let n = 0;
  for (let y = 0; y < th; y += step) {
    const iy = y0 + y;
    if (iy < 0 || iy >= img.h) continue;
    for (let x = 0; x < tw; x += step) {
      const ix = x0 + x;
      if (ix < 0 || ix >= img.w) continue;
      const v = img.data[iy * img.w + ix];
      const t = tpl[y * tw + x] - ts.m;
      sum += v * t;
      sumI += v;
      sumII += v * v;
      n++;
    }
  }
  if (n < 16) return -1;
  const mI = sumI / n;
  const sdI = Math.sqrt(Math.max(1e-6, sumII / n - mI * mI)) * Math.sqrt(n);
  const sdT = ts.s * Math.sqrt(n / (tw * th));
  return sum / (sdI * sdT);
}

/**
 * Tracks a blur box from local time `from` to `to`. Returns tracked points
 * [{t, x, y}] (fractions of the frame), or stops early when it loses the
 * subject. onProgress(p) is called as it goes; cancel with signal.aborted.
 */
export async function trackBlur(preview, blurId, { from, to, fps = 10, onProgress = () => {}, signal = {} } = {}) {
  const bl = store.project.blur.find((b) => b.id === blurId);
  if (!bl) throw new Error('Blur box not found.');
  const canvas = preview.glCanvas;
  const pos0 = (await import('./preview.js')).blurPosAt(bl, from);
  preview.pause();
  preview.hideBlurs = true;
  const pts = [];
  let lost = false;
  try {
    preview.seek(bl.start + from);
    await preview.waitFrame();
    let img = grabGray(canvas);
    const tw = Math.max(8, Math.round(bl.w * img.w));
    const th = Math.max(8, Math.round(bl.h * img.h));
    let cx = pos0.x * img.w;
    let cy = pos0.y * img.h;
    let vx = 0;
    let vy = 0;
    let tpl = patch(img, Math.round(cx - tw / 2), Math.round(cy - th / 2), tw, th);
    const first = tpl.slice();
    let ts = stats(tpl);
    pts.push({ t: from, x: cx / img.w, y: cy / img.h });
    const steps = Math.max(1, Math.round((to - from) * fps));
    for (let k = 1; k <= steps; k++) {
      if (signal.aborted) break;
      const t = from + ((to - from) * k) / steps;
      preview.seek(bl.start + t);
      await preview.waitFrame();
      img = grabGray(canvas);
      const px = cx + vx;
      const py = cy + vy;
      const rx = Math.max(6, Math.round(tw * 0.6));
      const ry = Math.max(6, Math.round(th * 0.6));
      let best = -2;
      let bx = px;
      let by = py;
      // coarse search, then refine around the best spot
      for (let dy = -ry; dy <= ry; dy += 2)
        for (let dx = -rx; dx <= rx; dx += 2) {
          const s = ncc(img, tpl, tw, th, ts, Math.round(px + dx - tw / 2), Math.round(py + dy - th / 2), 2);
          if (s > best) [best, bx, by] = [s, px + dx, py + dy];
        }
      const cx2 = bx;
      const cy2 = by;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const s = ncc(img, tpl, tw, th, ts, Math.round(cx2 + dx - tw / 2), Math.round(cy2 + dy - th / 2), 1);
          if (s > best) [best, bx, by] = [s, cx2 + dx, cy2 + dy];
        }
      if (best < 0.3) {
        lost = true;
        break;
      }
      vx = (bx - cx) * 0.7;
      vy = (by - cy) * 0.7;
      cx = bx;
      cy = by;
      pts.push({ t, x: cx / img.w, y: cy / img.h });
      // adapt slowly to changes in light and angle, anchored to the first look
      const now = patch(img, Math.round(cx - tw / 2), Math.round(cy - th / 2), tw, th);
      for (let i = 0; i < tpl.length; i++) tpl[i] = 0.7 * tpl[i] + 0.2 * now[i] + 0.1 * first[i];
      ts = stats(tpl);
      onProgress(k / steps, { t, x: cx / img.w, y: cy / img.h });
    }
  } finally {
    preview.hideBlurs = false;
    preview.invalidate();
  }
  return { pts, lost };
}

export const canFindFaces = () => typeof window.FaceDetector === 'function';

/** Faces in the current preview frame: [{x, y, w, h}] as fractions (centers). */
export async function findFaces(preview) {
  if (!canFindFaces()) throw new Error('Face finding is not available on this computer. Draw the boxes by hand instead.');
  preview.hideBlurs = true;
  preview.invalidate();
  await preview.waitFrame();
  try {
    const det = new window.FaceDetector({ fastMode: false, maxDetectedFaces: 12 });
    const c = document.createElement('canvas');
    c.width = preview.glCanvas.width;
    c.height = preview.glCanvas.height;
    c.getContext('2d').drawImage(preview.glCanvas, 0, 0);
    const faces = await det.detect(c);
    return faces.map((f) => {
      const b = f.boundingBox;
      return { x: (b.x + b.width / 2) / c.width, y: (b.y + b.height / 2) / c.height, w: (b.width * 1.35) / c.width, h: (b.height * 1.5) / c.height };
    });
  } finally {
    preview.hideBlurs = false;
    preview.invalidate();
  }
}
