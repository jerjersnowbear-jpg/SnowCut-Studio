// Procedural images shared by the preview and the export: overlay masks,
// light leak and film burn frames, and the soft oval for privacy blur.

/** Mask shape on a black canvas (white = visible). mask: {shape, x, y, w, h, feather, invert}. */
export function drawMaskShape(g, w, h, mask) {
  const m = { shape: 'ellipse', x: 0.5, y: 0.5, w: 0.8, h: 0.8, feather: 0.06, invert: false, ...(mask || {}) };
  g.save();
  g.fillStyle = m.invert ? '#fff' : '#000';
  g.fillRect(0, 0, w, h);
  const f = Math.max(0, m.feather) * Math.min(w, h);
  if (f > 0.5) g.filter = `blur(${(f / 2).toFixed(1)}px)`;
  g.fillStyle = m.invert ? '#000' : '#fff';
  const cx = m.x * w;
  const cy = m.y * h;
  const rw = (m.w * w) / 2;
  const rh = (m.h * h) / 2;
  g.beginPath();
  if (m.shape === 'ellipse') g.ellipse(cx, cy, Math.max(1, rw), Math.max(1, rh), 0, 0, Math.PI * 2);
  else if (m.shape === 'polygon' || m.shape === 'diamond' || m.shape === 'star') {
    let pts=m.points;
    if(m.shape==='diamond')pts=[{x:.5,y:0},{x:1,y:.5},{x:.5,y:1},{x:0,y:.5}];
    if(m.shape==='star')pts=Array.from({length:10},(_,j)=>{const a=-Math.PI/2+j*Math.PI/5,r=j%2?.22:.5;return{x:.5+Math.cos(a)*r,y:.5+Math.sin(a)*r};});
    if(!Array.isArray(pts)||pts.length<3)pts=[{x:.5,y:0},{x:1,y:1},{x:0,y:1}];
    pts.slice(0,64).forEach((p,j)=>{const x=cx+(p.x-.5)*rw*2,y=cy+(p.y-.5)*rh*2;if(j===0)g.moveTo(x,y);else g.lineTo(x,y);});
    g.closePath();
  }
  else if (m.shape === 'round') {
    const r = Math.min(rw, rh) * 0.35;
    g.roundRect(cx - rw, cy - rh, rw * 2, rh * 2, r);
  } else g.rect(cx - rw, cy - rh, rw * 2, rh * 2);
  g.fill();
  g.restore();
}

/** Light leak or film burn frame (transparent PNG-style canvas). */
export function fxImage(type, W, H) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const blob = (x, y, r, rgb, a) => {
    const gr = g.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * Math.max(W, H));
    gr.addColorStop(0, `rgba(${rgb},${a})`);
    gr.addColorStop(0.45, `rgba(${rgb},${a * 0.45})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
  };
  if (type === 'burn') {
    blob(0.5, 0.5, 1.0, '120,20,0', 0.75);
    blob(0.5, 0.52, 0.62, '255,110,20', 0.95);
    blob(0.48, 0.5, 0.36, '255,190,80', 1);
    blob(0.5, 0.48, 0.18, '255,248,220', 1);
  } else {
    blob(0.88, 0.2, 0.75, '255,120,30', 0.85);
    blob(0.62, 0.05, 0.42, '255,215,120', 0.75);
    blob(0.08, 0.92, 0.55, '255,60,70', 0.55);
    blob(0.98, 0.7, 0.35, '255,170,60', 0.5);
  }
  return c;
}

/** Soft oval used to round off privacy blur boxes (same edge as the preview shader). */
export function ovalMask(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const lx = ((x + 0.5) / w - 0.5) * 2;
      const ly = ((y + 0.5) / h - 0.5) * 2;
      const a = Math.max(0, Math.min(1, (1 - Math.hypot(lx, ly)) * 8));
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(a * 255);
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c;
}
