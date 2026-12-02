// Drag-and-resize boxes drawn over the preview for the selected privacy blur
// box or picture-in-picture overlay.
import { store, ovDur, trackLocked } from './store.js';
import { el, clamp } from './util.js';
import { blurPosAt, pipBoxAt } from './preview.js';
import { setKeys, keyAt, OVERLAY_PROPS } from './keys.js';
import { titleAnchor } from './overlays.js';

export class StageEditor {
  constructor(stage, preview) {
    this.stage = stage;
    this.preview = preview;
    this.layer = el('div', { class: 'stage-edit' });
    this.box = el('div', { class: 'se-box' }, el('div', { class: 'se-h' }), el('span', { class: 'se-tag' }));
    this.layer.append(this.box);
    stage.append(this.layer);
    this.drag = null;
    this.box.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => this.up());
    window.addEventListener('pointercancel', () => this.up());
    preview.renderHooks.add(() => this.update());
    store.on(() => this.update());
  }

  target() {
    const s = store.selection;
    if (!s || trackLocked(store.project,s.track)) return null;
    const t = this.preview.time;
    if (s.track === 'titles') {
      const item=store.findItem('titles',s.id);
      if(item && item.style!=='credits' && t>=item.start && t<item.start+item.dur)return {kind:'title',item,local:t-item.start};
    }
    if (s.track === 'blur') {
      const b = store.findItem('blur', s.id);
      if (b && t >= b.start && t < b.start + b.dur) return { kind: 'blur', item: b, local: t - b.start };
    }
    if (s.track === 'overlay') {
      const o = store.findItem('overlay', s.id);
      if (o && o.mode === 'pip' && t >= o.start && t < o.start + ovDur(o)) return { kind: 'pip', item: o, local: t - o.start };
    }
    return null;
  }

  rect(tg) {
    if(tg.kind==='title'){
      const p=titleAnchor(tg.item),size=tg.item.size||1,w=Math.min(0.9,0.6*size),h=Math.min(0.65,0.22*size);
      return {x:p.x+(tg.item.offsetX||0)-w/2,y:p.y+(tg.item.offsetY||0)-h/2,w,h};
    }
    if (tg.kind === 'blur') {
      const b = tg.item;
      const p = blurPosAt(b, tg.local);
      const w = Math.min(1, b.w);
      const h = Math.min(1, b.h);
      return { x: clamp(p.x - w / 2, 0, 1 - w), y: clamp(p.y - h / 2, 0, 1 - h), w, h };
    }
    const o = tg.item;
    const m = store.mediaById(o.mediaId);
    const W = this.preview.W;
    const H = this.preview.H;
    const bx = pipBoxAt(o, m?.width || 16, m?.height || 9, W, H, tg.local);
    return { x: bx.x / W, y: bx.y / H, w: bx.w / W, h: bx.h / H };
  }

  update() {
    if (this.drag) return;
    const tg = this.target();
    if (!tg || this.preview.playing) {
      this.layer.style.display = 'none';
      return;
    }
    this.layer.style.display = 'block';
    const r = this.rect(tg);
    Object.assign(this.box.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
    this.box.className = `se-box k-${tg.kind}`;
    this.box.querySelector('.se-tag').textContent = tg.kind === 'blur' || tg.kind === 'title' ? 'Drag to move, corner to resize' : 'Drag to place';
  }

  down(e) {
    const tg = this.target();
    if (!tg) return;
    e.preventDefault();
    e.stopPropagation();
    const sr = this.stage.getBoundingClientRect();
    this.drag = { tg, x0: e.clientX, y0: e.clientY, r0: this.rect(tg), title0: tg.kind==='title'?{x:tg.item.offsetX||0,y:tg.item.offsetY||0,size:tg.item.size||1}:null, sr, resize: e.target.classList.contains('se-h') };
    store.checkpoint();
  }

  move(e) {
    const d = this.drag;
    if (!d) return;
    const dx = (e.clientX - d.x0) / d.sr.width;
    const dy = (e.clientY - d.y0) / d.sr.height;
    const r = { ...d.r0 };
    if (d.resize) {
      r.w = clamp(d.r0.w + dx, 0.03, 1);
      r.h = clamp(d.r0.h + dy, 0.03, 1);
    } else {
      r.x = d.r0.x + dx;
      r.y = d.r0.y + dy;
    }
    Object.assign(this.box.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
    const { tg } = d;
    const id = tg.item.id;
    store.update(
      (p) => {
        if (tg.kind==='title') {
          const t=p.titles.find(x=>x.id===id);if(!t)return;
          if(d.resize)t.size=clamp(d.title0.size*r.w/d.r0.w,0.5,1.8);
          else {t.offsetX=clamp(d.title0.x+dx,-1,1);t.offsetY=clamp(d.title0.y+dy,-1,1);}
        } else if (tg.kind === 'blur') {
          const b = p.blur.find((x) => x.id === id);
          if (d.resize) {
            b.w = r.w;
            b.h = tg.item.style === 'black' ? r.h : r.h;
            return;
          }
          const cx = clamp(r.x + r.w / 2, 0, 1);
          const cy = clamp(r.y + r.h / 2, 0, 1);
          const pts = b.pts || [];
          if (pts.length <= 1) b.pts = [{ t: 0, x: cx, y: cy }];
          else {
            const t = Math.round(tg.local * 1000) / 1000;
            const i = pts.findIndex((q) => Math.abs(q.t - t) < 1 / 24);
            if (i >= 0) pts[i] = { t: pts[i].t, x: cx, y: cy };
            else {
              pts.push({ t, x: cx, y: cy });
              pts.sort((a, b2) => a.t - b2.t);
            }
          }
        } else {
          const o = p.overlay.find((x) => x.id === id);
          const K = o.keys || {};
          const keyed = K.x?.length || K.y?.length || K.w?.length;
          const vals = d.resize ? { w: r.w } : { x: r.x, y: r.y };
          if (keyed) {
            const pose = Object.fromEntries(OVERLAY_PROPS.map((k) => [k, keyAt(K[k], tg.local, k === 'opacity' ? 1 : o.pip?.[k] ?? 0.5)]));
            setKeys(o, Math.round(tg.local * 1000) / 1000, { ...pose, ...vals });
          } else o.pip = { ...(o.pip || {}), ...vals };
        }
      },
      { history: false, source: 'stage' }
    );
  }

  up() {
    if (!this.drag) return;
    this.drag = null;
    store.dropCheckpointIfUnchanged();
    store.emit({ kind: 'edit' });
    this.update();
  }
}
