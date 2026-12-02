// Automatic reframing: find where the interesting part of a shot is
// (edges, faces/skin tones, contrast) and move the crop window there.
import { mediaUrl } from './util.js';
import { frameSize } from './store.js';

function loadVideo(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.addEventListener('loadeddata', () => resolve(v), { once: true });
    v.addEventListener('error', () => reject(new Error('Could not read the clip')), { once: true });
    v.src = url;
    setTimeout(() => reject(new Error('Timed out reading the clip')), 15000);
  });
}
const seek = (v, t) =>
  new Promise((resolve) => {
    v.addEventListener('seeked', resolve, { once: true });
    v.currentTime = t;
    setTimeout(resolve, 3000);
  });

function saliency(img, w, h, colAcc, rowAcc) {
  const d = img.data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = lum[i + 1] - lum[i - 1];
      const gy = lum[i + w] - lum[i - w];
      let s = Math.sqrt(gx * gx + gy * gy);
      const r = d[i * 4];
      const g = d[i * 4 + 1];
      const b = d[i * 4 + 2];
      // Skin tones attract the frame (people are usually the subject).
      if (r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15 && Math.abs(r - g) > 15) s += 60;
      colAcc[x] += s;
      rowAcc[y] += s;
    }
  }
}

function bestWindow(acc, win) {
  const n = acc.length;
  if (win >= n) return 0.5;
  const sm = acc.map((_, i) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) {
      s += acc[k];
      c++;
    }
    return s / c;
  });
  let best = 0;
  let bestScore = -Infinity;
  for (let start = 0; start + win <= n; start++) {
    let s = 0;
    for (let k = start; k < start + win; k++) s += sm[k];
    const pos = start / (n - win);
    s *= 1 - 0.25 * Math.abs(pos - 0.5); // gentle preference for the middle
    if (s > bestScore) {
      bestScore = s;
      best = start;
    }
  }
  return best / (n - win);
}

/** Returns { x, y } crop position (0..1) for a clip in the project aspect. */
export async function autoReframe(media, clip, aspect) {
  const { W, H } = frameSize(aspect);
  const sw = media.width;
  const sh = media.height;
  if (!sw || !sh) return { x: 0.5, y: 0.5 };
  const cw = 160;
  const ch = Math.max(8, Math.round((cw * sh) / sw));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const col = new Float32Array(cw);
  const row = new Float32Array(ch);
  const url = mediaUrl(media.proxy || media.path);
  if (media.kind === 'image') {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = url;
    });
    g.drawImage(img, 0, 0, cw, ch);
    saliency(g.getImageData(0, 0, cw, ch), cw, ch, col, row);
  } else {
    const v = await loadVideo(url);
    const a = clip.in || 0;
    const b = Math.min(media.duration || a + 1, clip.out ?? a + 1);
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      await seek(v, a + f * Math.max(0.1, b - a));
      g.drawImage(v, 0, 0, cw, ch);
      saliency(g.getImageData(0, 0, cw, ch), cw, ch, col, row);
    }
    v.removeAttribute('src');
    v.load();
  }
  const zoom = clip.frame?.zoom || 1;
  const s = Math.max(W / sw, H / sh) * zoom;
  const visW = Math.min(1, W / (sw * s));
  const visH = Math.min(1, H / (sh * s));
  // frame.x is where the crop window sits: 0 = left edge, 1 = right edge.
  const x = visW < 0.98 ? bestWindow(col, Math.round(visW * cw)) : 0.5;
  const y = visH < 0.98 ? bestWindow(row, Math.round(visH * ch)) : 0.5;
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}
