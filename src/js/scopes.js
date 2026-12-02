// Video scopes: luma waveform, vectorscope and RGB histogram of the preview
// picture, for checking exposure and color like a colorist.
import { el } from './util.js';

const SW = 240;
const SH = 136;

export class Scopes {
  constructor(host, preview) {
    this.preview = preview;
    this.mode = localStorage.getItem('snowcut.scope') || 'waveform';
    this.on = false;
    this.canvas = el('canvas', { width: 256, height: 160 });
    this.tabs = el('div', { class: 'scope-tabs' });
    for (const [id, name] of [
      ['waveform', 'Waveform'],
      ['vector', 'Vectorscope'],
      ['histogram', 'Histogram'],
    ]) {
      this.tabs.append(
        el('button', {
          class: id === this.mode ? 'active' : '',
          'data-mode': id,
          onclick: () => {
            this.mode = id;
            localStorage.setItem('snowcut.scope', id);
            for (const b of this.tabs.children) b.classList.toggle('active', b.dataset.mode === id);
            this.draw(true);
          },
        }, name)
      );
    }
    this.panel = el('div', { class: 'scopes' }, this.tabs, this.canvas, el('div', { class: 'scope-legend' }));
    host.append(this.panel);
    this.small = document.createElement('canvas');
    this.small.width = SW;
    this.small.height = SH;
    this.last = 0;
    preview.renderHooks.add(() => this.draw());
  }

  toggle(v = !this.on) {
    this.on = v;
    this.panel.classList.toggle('show', v);
    if (v) this.draw(true);
    return v;
  }

  draw(force = false) {
    if (!this.on) return;
    const now = performance.now();
    if (!force && now - this.last < 90) return;
    this.last = now;
    const src = this.preview.glCanvas;
    const g = this.small.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, SW, SH);
    const d = g.getImageData(0, 0, SW, SH).data;
    const c = this.canvas.getContext('2d');
    const W = this.canvas.width;
    const H = this.canvas.height;
    c.fillStyle = '#07090c';
    c.fillRect(0, 0, W, H);
    const legend = this.panel.querySelector('.scope-legend');
    if (this.mode === 'waveform') {
      const img = c.createImageData(W, H);
      const acc = new Uint16Array(W * H);
      for (let y = 0; y < SH; y++)
        for (let x = 0; x < SW; x++) {
          const i = (y * SW + x) * 4;
          const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          const px = Math.floor((x / SW) * W);
          const py = Math.round((1 - l / 255) * (H - 9)) + 4;
          acc[py * W + px]++;
        }
      for (let i = 0; i < acc.length; i++) {
        const v = Math.min(255, acc[i] * 40);
        img.data[i * 4] = v * 0.55;
        img.data[i * 4 + 1] = v;
        img.data[i * 4 + 2] = v * 0.6;
        img.data[i * 4 + 3] = 255;
      }
      c.putImageData(img, 0, 0);
      c.strokeStyle = 'rgba(255,255,255,0.14)';
      c.fillStyle = 'rgba(255,255,255,0.45)';
      c.font = '9px Inter';
      for (const [lv, name] of [
        [1, '100'],
        [0.5, '50'],
        [0, '0'],
      ]) {
        const y = Math.round((1 - lv) * (H - 9)) + 4.5;
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(W, y);
        c.stroke();
        c.fillText(name, 2, y - 2);
      }
      legend.textContent = 'Brightness across the picture. Keep skin around 60-70, avoid flat tops (clipped whites).';
    } else if (this.mode === 'vector') {
      const cx = W / 2;
      const cy = H / 2;
      const R = H / 2 - 6;
      c.strokeStyle = 'rgba(255,255,255,0.15)';
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      c.stroke();
      // skin tone line (about 123 degrees)
      c.strokeStyle = 'rgba(230,193,122,0.5)';
      c.beginPath();
      c.moveTo(cx, cy);
      const a = (-123 * Math.PI) / 180;
      c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      c.stroke();
      const img = c.getImageData(0, 0, W, H);
      for (let i = 0; i < d.length; i += 8) {
        const r = d[i] / 255;
        const gg = d[i + 1] / 255;
        const b = d[i + 2] / 255;
        const y = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
        const cb = (b - y) / 1.8556;
        const cr = (r - y) / 1.5748;
        const px = Math.round(cx + cb * R * 1.9);
        const py = Math.round(cy - cr * R * 1.9);
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        const k = (py * W + px) * 4;
        img.data[k] = Math.min(255, img.data[k] + d[i] * 0.35 + 20);
        img.data[k + 1] = Math.min(255, img.data[k + 1] + d[i + 1] * 0.35 + 20);
        img.data[k + 2] = Math.min(255, img.data[k + 2] + d[i + 2] * 0.35 + 20);
      }
      c.putImageData(img, 0, 0);
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.font = '9px Inter';
      for (const [ang, name] of [
        [-103, 'R'],
        [61, 'B'],
        [-241, 'G'],
      ]) {
        const aa = (ang * Math.PI) / 180;
        c.fillText(name, cx + Math.cos(aa) * (R - 8) - 3, cy + Math.sin(aa) * (R - 8) + 3);
      }
      legend.textContent = 'Color direction and strength. Skin tones sit near the gold line; a blob pulled to one side means a color cast.';
    } else {
      const hist = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
      for (let i = 0; i < d.length; i += 4) for (let ch = 0; ch < 3; ch++) hist[ch][d[i + ch] >> 2]++;
      const max = Math.max(1, ...hist.flatMap((h) => [...h].slice(1, 63)));
      c.globalCompositeOperation = 'lighter';
      ['rgba(255,70,70,0.7)', 'rgba(70,220,90,0.7)', 'rgba(80,140,255,0.75)'].forEach((col, ch) => {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(0, H);
        for (let k = 0; k < 64; k++) c.lineTo((k / 63) * W, H - Math.min(1, hist[ch][k] / max) * (H - 6));
        c.lineTo(W, H);
        c.fill();
      });
      c.globalCompositeOperation = 'source-over';
      legend.textContent = 'How many pixels sit at each brightness, per color. A pile at either edge means clipped shadows or highlights.';
    }
  }
}
