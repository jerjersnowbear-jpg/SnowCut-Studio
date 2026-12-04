// Drawing code shared by the live preview and the export. The export renders
// these at full output resolution to PNG, so titles look identical in both.
import { letterboxBar } from './looks.js';

export const TITLE_STYLES = [
  { id: 'custom', name: 'Custom typography', sample: 'YOUR TEXT' },
  { id: 'epic', name: 'Epic Trailer', sample: 'EPIC' },
  { id: 'modern', name: 'Modern Bold', sample: 'BOLD' },
  { id: 'elegant', name: 'Elegant Serif', sample: 'Elegant' },
  { id: 'chapter', name: 'Chapter', sample: 'Chapter' },
  { id: 'lower', name: 'Lower Third', sample: 'Name' },
  { id: 'caption', name: 'Caption', sample: 'Caption' },
  { id: 'shorts', name: 'Shorts Caption', sample: 'BOLD' },
  { id: 'credits', name: 'Rolling Credits', sample: 'Credits' },
];

export const TITLE_COLORS = ['#ffffff', '#f3ead7', '#e6c17a', '#c9d3dc', '#ff6b4a', '#9fd3ff'];
export const CARD_COLORS = ['#000000', '#0b0d10', '#14202b', '#1f2a1c', '#2b1414', '#f3ead7'];

export function drawFrame(ctx, W, H, look) {
  ctx.clearRect(0, 0, W, H);
  const v = look.vignette || 0;
  if (v > 0) {
    const r = Math.hypot(W, H) / 2;
    const g = ctx.createRadialGradient(W / 2, H / 2, r * (0.62 - v * 0.32), W / 2, H / 2, r * 1.02);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.55, `rgba(0,0,0,${(v * 0.38).toFixed(3)})`);
    g.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, v * 0.92).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  const bar = letterboxBar(look, W, H);
  if (bar > 0) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, bar);
    ctx.fillRect(0, H - bar, W, bar);
  }
  return bar;
}

export const frameNeeded = (look) => (look.vignette || 0) > 0 || (look.letterbox && look.letterbox !== 'none');

// Typewriter support: how many characters may still be drawn (Infinity = all).
let revealLeft = Infinity;
function takeReveal(text) {
  if (revealLeft === Infinity) return text.length;
  const k = Math.max(0, Math.min(text.length, revealLeft));
  revealLeft -= text.length;
  return k;
}

function spaced(ctx, text, x, y, spacingPx, align, stroke = false) {
  const visible = takeReveal(text);
  if (visible <= 0) return 0;
  ctx.letterSpacing = `${spacingPx}px`;
  // letterSpacing adds trailing space after the last glyph: compensate.
  const w = ctx.measureText(text).width - spacingPx;
  let sx = x;
  if (align === 'center') sx = x - w / 2;
  else if (align === 'right') sx = x - w;
  ctx.textAlign = 'left';
  const shown = visible < text.length ? text.slice(0, visible) : text;
  if (stroke) ctx.strokeText(shown, sx, y);
  ctx.fillText(shown, sx, y);
  ctx.letterSpacing = '0px';
  return w;
}

/** Characters revealed by the Type on animation (main text, then the second line). */
export function titleChars(t) {
  return (t.text || '').replace(/\n/g, '').length;
}

function measureSpaced(ctx, text, spacingPx) {
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = `${spacingPx}px`;
    const w = ctx.measureText(text).width - spacingPx;
    ctx.letterSpacing = '0px';
    return w;
  }
  return ctx.measureText(text).width;
}

/** Fit a font size so the widest line stays within maxW. */
function fitSize(ctx, lines, fontFn, size, spacingEm, maxW) {
  let s = size;
  for (let i = 0; i < 30; i++) {
    ctx.font = fontFn(s);
    const w = Math.max(...lines.map((l) => measureSpaced(ctx, l, s * spacingEm)));
    if (w <= maxW) break;
    s *= 0.94;
  }
  return s;
}

function hexToRgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/**
 * Draws a title. alpha: 0..1 (fades). look: used for letterbox safe area.
 */
/**
 * Brand fonts: when a title has a custom font, every font the style sets is
 * swapped for it (same weight and size). Works for preview and export alike.
 */
const FONT_DESC = typeof CanvasRenderingContext2D !== 'undefined' ? Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font') : null;
export function withFont(ctx, family, fn) {
  if (!family || !FONT_DESC) return fn();
  Object.defineProperty(ctx, 'font', {
    configurable: true,
    get() {
      return FONT_DESC.get.call(this);
    },
    set(v) {
      const m = /^(.*?\d+(?:\.\d+)?px)\s+.+$/.exec(v);
      FONT_DESC.set.call(this, m ? `${m[1]} "${family.replace(/"/g, '')}", Inter` : v);
    },
  });
  try {
    return fn();
  } finally {
    delete ctx.font;
  }
}

export function drawTitle(ctx, W, H, t, look, alpha = 1, opts = {}) {
  return withFont(ctx, t.font, () => drawTitleInner(ctx, W, H, t, look, alpha, opts));
}
export function titleAnchor(t) {
  return t.style === 'lower' ? {x:0.3,y:0.82} : ['caption','shorts'].includes(t.style) ? {x:0.5,y:0.83} : {x:0.5,y:0.5};
}
function drawTitleInner(ctx, W, H, t, look, alpha = 1, opts = {}) {
  if (alpha <= 0) return;
  if (t.style === 'credits') return;
  const typing = opts.reveal != null && opts.reveal < titleChars(t);
  revealLeft = typing ? opts.reveal : Infinity;
  const bar = letterboxBar(look || {}, W, H);
  const scale = (t.size || 1) * (Math.min(W, H) / 1080);
  const color = t.color || '#ffffff';
  const text = (t.text || '').trim();
  const subFull = (t.sub || '').trim();
  const lines = text ? text.split(/\n/) : [];
  ctx.save();
  ctx.translate((t.offsetX || 0) * W, (t.offsetY || 0) * H);
  const pivot = titleAnchor(t);
  ctx.translate(pivot.x*W,pivot.y*H);
  ctx.rotate((Number(t.rotation)||0)*Math.PI/180);
  ctx.translate(-pivot.x*W,-pivot.y*H);
  // While typing, the second line waits until the main text is complete.
  const sub = typing ? '' : subFull;
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  const cx = W / 2;
  const maxW = W * 0.86;
  const shadow = (blur, a = 0.55) => {
    ctx.shadowColor = `rgba(0,0,0,${a})`;
    ctx.shadowBlur = blur * scale;
    ctx.shadowOffsetY = blur * 0.15 * scale;
  };

  switch (t.style) {
    case 'custom': {
      const fs = fitSize(ctx,lines,s=>`700 ${s}px Inter`,96*scale,0,maxW);
      const spacing = (t.letterSpacing || 0)*fs;
      const lh=fs*(t.lineHeight||1.2), subFs=fs*0.35;
      const align=['left','right','center'].includes(t.align)?t.align:'center';
      const x=align==='left'?W*0.07:align==='right'?W*0.93:cx;
      let y=H/2-(lines.length*lh+(sub?subFs*1.6:0))/2+fs*0.85;
      ctx.font=`700 ${fs}px Inter`;
      ctx.strokeStyle=t.outlineColor||'#000000';ctx.lineWidth=Math.max(0,Math.min(12,t.outline||0))*scale;ctx.lineJoin='round';
      ctx.shadowColor='rgba(0,0,0,0.7)';ctx.shadowBlur=Math.max(0,t.shadow??12)*scale;
      if(t.gradient){const g=ctx.createLinearGradient(0,y-fs,0,y);g.addColorStop(0,color);g.addColorStop(1,t.gradientColor||'#dba64f');ctx.fillStyle=g;}
      for(const line of lines){spaced(ctx,line,x,y,spacing,align,(t.outline||0)>0);y+=lh;}
      if(sub){ctx.fillStyle=color;ctx.font=`400 ${subFs}px Inter`;spaced(ctx,sub,x,y,spacing*0.4,align,(t.outline||0)>0);}
      break;
    }
    case 'modern': {
      const fs = fitSize(ctx, lines.map((l) => l.toUpperCase()), (s) => `400 ${s}px "Bebas Neue"`, 150 * scale, 0.03, maxW);
      const lh = fs * 0.92;
      const subFs = 34 * scale;
      const blockH = lines.length * lh + (sub ? subFs * 1.8 : 0);
      let y = H / 2 - blockH / 2 + lh * 0.85;
      shadow(30, 0.45);
      ctx.font = `400 ${fs}px "Bebas Neue"`;
      for (const l of lines) {
        spaced(ctx, l.toUpperCase(), cx, y, fs * 0.03, 'center');
        y += lh;
      }
      if (sub) {
        ctx.font = `400 ${subFs}px Inter`;
        ctx.globalAlpha = alpha * 0.85;
        spaced(ctx, sub, cx, y + subFs * 0.6, subFs * 0.05, 'center');
      }
      break;
    }
    case 'elegant': {
      const fs = fitSize(ctx, lines, (s) => `italic 400 ${s}px "Playfair Display"`, 88 * scale, 0, maxW);
      const lh = fs * 1.15;
      const subFs = 22 * scale;
      const blockH = lines.length * lh + (sub ? subFs * 3 : 0);
      let y = H / 2 - blockH / 2 + lh * 0.8;
      shadow(24, 0.5);
      ctx.font = `italic 400 ${fs}px "Playfair Display"`;
      for (const l of lines) {
        spaced(ctx, l, cx, y, 0, 'center');
        y += lh;
      }
      if (sub) {
        ctx.shadowBlur = 0;
        const ly = y - lh * 0.35;
        ctx.globalAlpha = alpha * 0.6;
        ctx.fillRect(cx - 40 * scale, ly, 80 * scale, Math.max(1, 1.5 * scale));
        ctx.globalAlpha = alpha * 0.9;
        ctx.font = `300 ${subFs}px Inter`;
        spaced(ctx, sub.toUpperCase(), cx, ly + subFs * 2, subFs * 0.45, 'center');
      }
      break;
    }
    case 'chapter': {
      const subFs = 24 * scale;
      const fs = fitSize(ctx, lines, (s) => `700 ${s}px "Playfair Display"`, 96 * scale, 0, maxW);
      const lh = fs * 1.1;
      const blockH = (sub ? subFs * 2.4 : 0) + lines.length * lh;
      let y = H / 2 - blockH / 2;
      shadow(24, 0.5);
      if (sub) {
        ctx.font = `600 ${subFs}px Inter`;
        ctx.globalAlpha = alpha * 0.85;
        spaced(ctx, sub.toUpperCase(), cx, y + subFs, subFs * 0.5, 'center');
        ctx.globalAlpha = alpha;
        y += subFs * 2.4;
      }
      ctx.font = `700 ${fs}px "Playfair Display"`;
      for (const l of lines) {
        spaced(ctx, l, cx, y + lh * 0.8, 0, 'center');
        y += lh;
      }
      break;
    }
    case 'lower': {
      const x = W * 0.07;
      const bottom = H - Math.max(bar, 0) - H * 0.09;
      const nameFs = 50 * scale;
      const subFs = 26 * scale;
      const name = lines.join(' ');
      ctx.font = `700 ${nameFs}px Inter`;
      const nameW = measureSpaced(ctx, name, 0);
      ctx.font = `500 ${subFs}px Inter`;
      const subW = sub ? measureSpaced(ctx, sub.toUpperCase(), subFs * 0.22) : 0;
      const boxW = Math.max(nameW, subW) + 70 * scale;
      const boxH = nameFs * 1.25 + (sub ? subFs * 1.7 : 0) + 34 * scale;
      const top = bottom - boxH;
      const g = ctx.createLinearGradient(x, 0, x + boxW * 1.25, 0);
      g.addColorStop(0, 'rgba(8,10,14,0.72)');
      g.addColorStop(0.75, 'rgba(8,10,14,0.45)');
      g.addColorStop(1, 'rgba(8,10,14,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, top, boxW * 1.25, boxH);
      ctx.fillStyle = '#e6c17a';
      ctx.fillRect(x, top, Math.max(3, 6 * scale), boxH);
      ctx.fillStyle = color;
      ctx.font = `700 ${nameFs}px Inter`;
      const tx = x + 34 * scale;
      spaced(ctx, name, tx, top + 17 * scale + nameFs * 0.95, 0, 'left');
      if (sub) {
        ctx.font = `500 ${subFs}px Inter`;
        ctx.globalAlpha = alpha * 0.85;
        spaced(ctx, sub.toUpperCase(), tx, top + 17 * scale + nameFs * 1.25 + subFs * 1.2, subFs * 0.22, 'left');
      }
      break;
    }
    case 'caption': {
      const fs = fitSize(ctx, lines, (s) => `500 ${s}px Inter`, 44 * scale, 0, maxW);
      const lh = fs * 1.3;
      const bottom = H - Math.max(bar, 0) - H * 0.07;
      let y = bottom - (lines.length - 1) * lh;
      ctx.font = `500 ${fs}px Inter`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, fs * 0.12);
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      shadow(14, 0.6);
      for (const l of lines) {
        spaced(ctx, l, cx, y, 0, 'center', true);
        y += lh;
      }
      break;
    }
    case 'shorts': {
      const up = lines.map((l) => l.toUpperCase());
      const fs = fitSize(ctx, up, (s) => `700 ${s}px Inter`, 96 * scale, 0, W * 0.88);
      const lh = fs * 1.12;
      let y = H * 0.68 - ((up.length - 1) * lh) / 2;
      ctx.font = `700 ${fs}px Inter`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(4, fs * 0.2);
      ctx.strokeStyle = 'rgba(0,0,0,0.92)';
      shadow(18, 0.55);
      for (const l of up) {
        spaced(ctx, l, cx, y, fs * 0.01, 'center', true);
        y += lh;
      }
      break;
    }
    case 'epic':
    default: {
      const up = lines.map((l) => l.toUpperCase());
      const fs = fitSize(ctx, up, (s) => `700 ${s}px Cinzel`, 104 * scale, 0.12, maxW);
      const lh = fs * 1.12;
      const subFs = 22 * scale;
      const blockH = up.length * lh + (sub ? subFs * 3.2 : 0);
      let y = H / 2 - blockH / 2 + lh * 0.78;
      ctx.shadowColor = hexToRgba(color, 0.35);
      ctx.shadowBlur = 40 * scale;
      ctx.font = `700 ${fs}px Cinzel`;
      for (const l of up) {
        spaced(ctx, l, cx, y, fs * 0.12, 'center');
        y += lh;
      }
      if (sub) {
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = 12 * scale;
        ctx.font = `500 ${subFs}px Inter`;
        ctx.globalAlpha = alpha * 0.8;
        spaced(ctx, sub.toUpperCase(), cx, y - lh * 0.2 + subFs * 1.6, subFs * 0.55, 'center');
      }
      break;
    }
  }
  ctx.restore();
  revealLeft = Infinity;
}

export function drawTitleCard(ctx, W, H, card, look) {
  ctx.save();
  ctx.fillStyle = card.bg || '#000000';
  ctx.fillRect(0, 0, W, H);
  // Soft light falloff gives cards a filmic feel instead of a flat fill.
  const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H / 2, Math.hypot(W, H) / 1.6);
  g.addColorStop(0, 'rgba(255,255,255,0.05)');
  g.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  drawTitle(ctx, W, H, card, look, 1);
}

/** Opacity of an overlay title at timeline time t. */
export function titleAlpha(t, time) {
  if (time < t.start || time > t.start + t.dur) return 0;
  if (t.anim === 'none' || t.anim === 'credits' || t.style === 'credits') return 1;
  const f = Math.min(t.fade ?? 0.6, t.dur / 2);
  if (t.anim === 'type') {
    if (f <= 0) return 1;
    return Math.max(0, Math.min(1, (t.start + t.dur - time) / f));
  }
  if (f <= 0) return 1;
  const a = Math.min(1, (time - t.start) / f, (t.start + t.dur - time) / f);
  return Math.max(0, a);
}

/** Rolling credits as one tall transparent canvas (scrolled bottom to top). */
export function drawCredits(W, H, t) {
  return drawCreditsInner(W, H, t, t.font || null);
}
function drawCreditsInner(W, H, t, family) {
  const scale = (t.size || 1) * (Math.min(W, H) / 1080);
  const color = t.color || '#ffffff';
  const lines = (t.text || '').split(/\n/);
  const headFs = 34 * scale;
  const roleFs = 26 * scale;
  const nameFs = 34 * scale;
  const gap = 24 * scale;
  const rows = [];
  let y = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      y += nameFs * 1.2;
      continue;
    }
    const i = line.indexOf(':');
    if (i > 0) {
      rows.push({ kind: 'pair', role: line.slice(0, i).trim(), name: line.slice(i + 1).trim(), y });
      y += nameFs * 1.55;
    } else {
      rows.push({ kind: 'head', text: line, y });
      y += headFs * 1.8;
    }
  }
  const endFs = 64 * scale;
  if ((t.sub || '').trim()) {
    y += H * 0.25;
    rows.push({ kind: 'end', text: t.sub.trim(), y });
    y += endFs * 1.5;
  }
  const h = Math.min(32000, Math.ceil(y + 40 * scale));
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Math.max(2, h);
  const g = c.getContext('2d');
  if (family) {
    Object.defineProperty(g, 'font', {
      configurable: true,
      get() {
        return FONT_DESC.get.call(this);
      },
      set(v) {
        const m = /^(.*?\d+(?:\.\d+)?px)\s+.+$/.exec(v);
        FONT_DESC.set.call(this, m ? `${m[1]} "${family.replace(/"/g, '')}", Inter` : v);
      },
    });
  }
  g.fillStyle = color;
  g.textBaseline = 'top';
  g.shadowColor = 'rgba(0,0,0,0.6)';
  g.shadowBlur = 10 * scale;
  const cx = W / 2;
  for (const r of rows) {
    if (r.kind === 'pair') {
      g.globalAlpha = 0.7;
      g.font = `500 ${roleFs}px Inter`;
      g.textAlign = 'right';
      g.letterSpacing = `${roleFs * 0.12}px`;
      g.fillText(r.role.toUpperCase(), cx - gap, r.y + (nameFs - roleFs) * 0.6);
      g.letterSpacing = '0px';
      g.globalAlpha = 1;
      g.font = `400 ${nameFs}px "Playfair Display"`;
      g.textAlign = 'left';
      g.fillText(r.name, cx + gap, r.y);
    } else if (r.kind === 'head') {
      g.font = `700 ${headFs}px Cinzel`;
      g.textAlign = 'center';
      g.letterSpacing = `${headFs * 0.1}px`;
      g.fillText(r.text.toUpperCase(), cx, r.y);
      g.letterSpacing = '0px';
    } else {
      g.font = `700 ${endFs}px Cinzel`;
      g.textAlign = 'center';
      g.letterSpacing = `${endFs * 0.12}px`;
      g.fillText(r.text.toUpperCase(), cx, r.y);
      g.letterSpacing = '0px';
    }
  }
  return c;
}

/** Where the logo watermark sits, in pixels. */
export function watermarkRect(wm, imgW, imgH, W, H, bar = 0) {
  if (!imgW || !imgH) return null;
  const short = Math.min(W, H);
  const w = Math.max(8, (wm.size || 0.12) * short * (imgW >= imgH ? 1.6 : 1));
  const h = (w * imgH) / imgW;
  const m = (wm.margin ?? 0.035) * short;
  const corner = wm.corner || 'br';
  const x = corner.includes('l') ? m : W - w - m;
  const y = corner.includes('t') ? m + bar : H - h - m - bar;
  return { x, y, w, h };
}

/** Animation offset of a title at time `time` (pixels). */
export function titleOffset(t, time, W, H) {
  const F = Math.max(t.kinetic ? 0.025 : 0.2, Math.min(1.2, t.dur / 3));
  const p = Math.max(0, Math.min(1, (time - t.start) / F));
  const e = Math.pow(1 - p, 3);
  if (t.anim === 'rise') return { x: 0, y: H * 0.06 * e };
  if (t.anim === 'slide') return { x: -W * 0.08 * e, y: 0 };
  if (t.anim === 'right') return { x: W * 0.16 * e, y: 0 };
  if (t.anim === 'bounce') return { x: 0, y: -H * 0.18 * (1-p)*(1-p)*Math.cos(p*12.566370614359172) };
  if (t.anim === 'drift') return { x: W*0.08*(Math.max(0,Math.min(1,(time-t.start)/Math.max(0.05,t.dur)))-0.5), y:0 };
  return { x: 0, y: 0 };
}

/** Type-on rate (characters per second) so typing ends by half the duration. */
export function typeRate(t) {
  const n = Math.max(1, titleChars(t));
  return Math.max(6, Math.min(30, n / Math.max(0.3, t.dur * 0.5)));
}
