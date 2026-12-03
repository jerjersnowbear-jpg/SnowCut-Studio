// Live preview engine: keeps one media element per nearby clip in sync with
// the timeline, mixes their audio with Web Audio (with level meters), and
// draws the picture through the WebGL compositor plus a 2D overlay layer
// (vignette, letterbox, titles, watermark, fades).
import { store, filmTiming, projectDuration, audioEnabled, mixerFx, trackHidden, aDur, ovDur, localToSrc, srcToLocal, speedAt, clipIsRamped, envAt, frameSize } from './store.js';
import { Compositor, placeRect, motionWindow, applyWindow } from './gl.js';
import { bakeLut, isIdentity, parseCube, lutKey } from './looks.js';
import { letterboxBar } from './looks.js';
import { drawFrame, frameNeeded, drawTitle, drawTitleCard, titleAlpha, titleOffset, drawCredits, typeRate, titleChars, watermarkRect } from './overlays.js';
import { mediaUrl, toast } from './util.js';
import { cropPixels } from './visual-edit.js';
import { trackLocked } from './store.js';
import { keyAt, cameraWindow, pipAt, presetStages } from './keys.js';
import { resolveInput } from './colorin.js';
import { drawMaskShape, fxImage } from './fxart.js';

const LOOKAHEAD = 4;
const KEEP_BEHIND = 2;
const hexRgba = (hex, a = 1) => {
  const n = parseInt((hex || '#ffffff').replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a];
};

/** Which file plays for a clip: stabilized copy, cleaned voice, proxy or original. */
export function sourceFor(media, clip, track) {
  if (!media) return null;
  if (media.alpha) return media.path;
  if (track === 'film' && clip?.stabilize && media.stab) return media.stab;
  if ((track === 'film' || track === 'overlay') && resolveInput(clip?.color?.input, media) && media.rawProxy) return media.rawProxy;
  if (track === 'voice') {
    const lvl = store.project.audio.clean;
    if (lvl && lvl !== 'off' && media.cleaned?.[lvl] && store.previewClean !== false) return media.cleaned[lvl];
  }
  return media.proxy || media.path;
}

/** Clip color with the input conversion resolved (only when the raw proxy is ready in preview). */
export function colorFor(clip, media, forExport = false) {
  const input = resolveInput(clip?.color?.input, media);
  if (!input || (!forExport && !media?.rawProxy)) return clip?.color ? { ...clip.color, input: null } : clip?.color;
  return { ...(clip.color || {}), input };
}

export class Preview {
  constructor(stage) {
    this.stage = stage;
    this.glCanvas = stage.querySelector('#gl');
    this.ovCanvas = stage.querySelector('#ov');
    this.ov = this.ovCanvas.getContext('2d');
    this.comp = new Compositor(this.glCanvas);
    if (!this.comp.ok) this.fallback = this.glCanvas.getContext('2d');
    this.time = 0;
    this.playing = false;
    this.rate = 1;
    this.els = new Map();
    this.titleCache = new Map();
    this.frameCache = null;
    this.needsRender = true;
    this.listeners = new Set();
    this.ctx = null;
    this.master = null;
    this.duck = 1;
    this.levels = { l: -90, r: -90, pl: -90, pr: -90 };
    this.lastTick = performance.now();
    this.customLut = null;
    this.customLutPath = null;
    this.logo = { id: null, img: null };
    this.W = 960;
    this.H = 540;
    this.frameWaiters = [];
    this.renderHooks = new Set();
    const ro = new ResizeObserver(() => this.layout());
    ro.observe(stage.parentElement);
    this.layout();
    const loop = (now) => {
      try {
        this.tick(now);
      } catch (e) {
        console.error(e);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // Opt-in direct positioning, so normal playback and privacy tools keep their gestures.
  startImageMove(track,id) {
    this.cancelImageMove?.();
    const clip = store.findItem(track,id);
    if (!clip || !['image','video'].includes(clip.kind) || trackLocked(store.project,track)) return;
    if (track==='overlay' && clip.mode==='pip' && ['x','y','w'].some(k=>clip.keys?.[k]?.length)) return toast('Remove PiP position keyframes before dragging.','error');
    const m = store.mediaById(clip.mediaId);
    if (!m?.width || !m?.height) return toast('Media dimensions are not ready.','error');
    const t = track==='film' ? filmTiming(store.project.film).items.find(x=>x.clip.id===id)?.start : clip.start;
    if (!Number.isFinite(t)) return;
    const d = track==='film' ? filmTiming(store.project.film).items.find(x=>x.clip.id===id)?.dur : ovDur(clip);
    this.pause();
    if (this.time<t || this.time>=t+d) this.seek(t+Math.min(.05,d/2));
    const stage = this.stage, oldCursor = stage.style.cursor, oldTouch = stage.style.touchAction;
    stage.style.cursor='move'; stage.style.touchAction='none';
    let drag = null, changed = false;
    const project = store.project;
    let unsubscribe = () => {};
    const cleanup = () => {
      unsubscribe();
      stage.removeEventListener('pointerdown',down,true);
      stage.removeEventListener('pointermove',move,true);
      stage.removeEventListener('pointerup',end,true);
      stage.removeEventListener('pointercancel',end,true);
      window.removeEventListener('keydown',escape,true);
      stage.style.cursor=oldCursor;stage.style.touchAction=oldTouch;
      if (drag && stage.hasPointerCapture(drag.pid)) stage.releasePointerCapture(drag.pid);
      this.cancelImageMove=null;
    };
    const escape=e=>{if(e.key==='Escape'){e.preventDefault();cleanup();}};
    const down=e=>{
      if(e.button!==0 || store.selection?.id!==id || trackLocked(store.project,track)) return;
      e.preventDefault();e.stopImmediatePropagation();
      const c=store.findItem(track,id);if(!c)return cleanup();
      const p=cropPixels(c.crop,m.width,m.height);
      const fit=c.fit==='blur'?'fit':c.fit;
      const r=placeRect(p.w,p.h,this.W,this.H,fit,c.frame);
      const pip=track==='overlay'&&c.mode==='pip';
      const box=pip?pipBox(c,p.w,p.h,this.W,this.H):null;
      drag={pid:e.pointerId,x:e.clientX,y:e.clientY,r:pip?[box.x/this.W,box.y/this.H,box.w/this.W,box.h/this.H]:r,pip};
      stage.setPointerCapture(e.pointerId);
    };
    const move=e=>{
      if(!drag||e.pointerId!==drag.pid)return;
      e.preventDefault();e.stopImmediatePropagation();
      if(store.selection?.id!==id||trackLocked(store.project,track)||!store.findItem(track,id))return cleanup();
      const bounds=stage.getBoundingClientRect();
      if(!bounds.width||!bounds.height)return;
      const dx=(e.clientX-drag.x)/bounds.width,dy=(e.clientY-drag.y)/bounds.height;
      if(!changed&&Math.hypot(dx,dy)<.003)return;
      if(!changed){store.checkpoint();changed=true;}
      const [x,y,w,h]=drag.r;
      store.update(p=>{
        const c=p[track].find(z=>z.id===id);if(!c)return;
        if(drag.pip)c.pip={...c.pip,x:Math.max(0,Math.min(1-w,x+dx)),y:Math.max(0,Math.min(1-h,y+dy))};
        else c.frame={...c.frame,freeX:Math.max(.002-w,Math.min(.998,x+dx)),freeY:Math.max(.002-h,Math.min(.998,y+dy))};
      },{history:false,source:'timeline'});
      this.needsRender=true;
    };
    const end=e=>{if(drag&&e.pointerId===drag.pid){e.preventDefault();e.stopImmediatePropagation();cleanup();store.dropCheckpointIfUnchanged();}};
    stage.addEventListener('pointerdown',down,true);
    stage.addEventListener('pointermove',move,true);
    stage.addEventListener('pointerup',end,true);
    stage.addEventListener('pointercancel',end,true);
    window.addEventListener('keydown',escape,true);
    this.cancelImageMove=cleanup;
    unsubscribe=store.on(()=>{if(store.project!==project||store.selection?.id!==id||trackLocked(store.project,track)||!store.findItem(track,id))cleanup();});
    toast('Drag the selected picture in the preview. Esc cancels move mode.');
  }

  croppedSource(rec,source,w,h,crop) {
    if(!source||!w||!h||!crop)return {source,w,h};
    const q=cropPixels(crop,w,h);
    if(q.x===0&&q.y===0&&q.w===w&&q.h===h)return {source,w,h};
    const canvas=rec.cropCanvas||(rec.cropCanvas=document.createElement('canvas'));
    const scale=Math.min(1,4096/Math.max(q.w,q.h));
    const cw=Math.max(1,Math.round(q.w*scale)),ch=Math.max(1,Math.round(q.h*scale));
    const sig=[q.x,q.y,q.w,q.h,cw,ch].join(':');
    if(rec.img&&rec.cropSig===sig)return {source:canvas,w:q.w,h:q.h};
    if(canvas.width!==cw)canvas.width=cw;if(canvas.height!==ch)canvas.height=ch;
    const g=canvas.getContext('2d');g.clearRect(0,0,cw,ch);
    g.drawImage(source,q.x,q.y,q.w,q.h,0,0,cw,ch);rec.cropSig=sig;
    return {source:canvas,w:q.w,h:q.h};
  }

  onTime(fn) {
    this.listeners.add(fn);
  }

  aspectRatio() {
    const { W, H } = frameSize(store.project.aspect);
    return W / H;
  }

  layout() {
    const host = this.stage.parentElement;
    const r = host.getBoundingClientRect();
    const availW = Math.max(160, r.width - 24);
    const availH = Math.max(90, r.height - 24);
    const ar = this.aspectRatio();
    let w = availW;
    let h = w / ar;
    if (h > availH) {
      h = availH;
      w = h * ar;
    }
    this.stage.style.width = `${Math.floor(w)}px`;
    this.stage.style.height = `${Math.floor(h)}px`;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const quality=Number(localStorage.getItem('snowcut.previewShort'))||1080;
    const full = frameSize(store.project.aspect, [360,540,720,1080].includes(quality)?quality:1080);
    let W = Math.max(2,Math.min(Math.round(w*dpr),full.W,Math.round(full.H*ar)));
    let H = Math.max(2,Math.round(W/ar));
    W -= W % 2;
    H -= H % 2;
    if (W !== this.W || H !== this.H) {
      this.W = W;
      this.H = H;
      this.titleCache.clear();
      this.frameCache = null;
      for (const rec of this.els.values()) if (rec.canvas) rec.stale = true;
    }
    this.comp.resize(this.W, this.H);
    if (this.fallback) {
      this.glCanvas.width = this.W;
      this.glCanvas.height = this.H;
    }
    this.ovCanvas.width = this.W;
    this.ovCanvas.height = this.H;
    this.needsRender = true;
  }

  // ------------------------------------------------------------ look
  async setCustomLutPath(p) {
    if (p === this.customLutPath) return;
    this.customLutPath = p;
    this.customLut = null;
    if (p) {
      const text = await window.snow.readLut(p);
      if (text) {
        try {
          this.customLut = parseCube(text);
        } catch {
          this.customLut = null;
        }
      }
    }
    this.comp.clearLuts?.();
    this.needsRender = true;
  }
  setCustomLut(lut, p) {
    this.customLut = lut;
    this.customLutPath = p;
    this.comp.clearLuts?.();
    this.needsRender = true;
  }
  lutFor(clipColor) {
    const look = store.project.look;
    if (isIdentity(look, this.customLut, clipColor)) return null;
    const key = lutKey(look, this.customLutPath + (this.customLut ? '+' : ''), clipColor);
    return this.comp.lut(key, () => bakeLut(look, this.customLut, 33, clipColor));
  }

  syncLook() {
    const look = store.project.look;
    if ((look.lutPath || null) !== this.customLutPath) this.setCustomLutPath(look.lutPath || null);
    const fkey = JSON.stringify([look.vignette, look.letterbox, this.W, this.H]);
    if (!this.frameCache || this.frameCache.key !== fkey) {
      if (frameNeeded(look)) {
        const c = this.frameCache?.canvas || document.createElement('canvas');
        c.width = this.W;
        c.height = this.H;
        drawFrame(c.getContext('2d'), this.W, this.H, look);
        this.frameCache = { key: fkey, canvas: c, on: true };
      } else this.frameCache = { key: fkey, canvas: null, on: false };
      this.titleCache.clear();
    }
    const wm = store.project.watermark;
    if (wm.mediaId !== this.logo.id) {
      this.logo = { id: wm.mediaId, img: null };
      const m = wm.mediaId ? store.mediaById(wm.mediaId) : null;
      if (m) {
        const img = new Image();
        img.onload = () => {
          this.logo.img = img;
          this.needsRender = true;
        };
        img.src = mediaUrl(m.path);
      }
    }
  }

  // ------------------------------------------------------------ transport
  total() {
    return projectDuration(store.project);
  }
  ensureAudio() {
    if (this.ctx) return;
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      const split = this.ctx.createChannelSplitter(2);
      this.master.connect(split);
      this.anL = this.ctx.createAnalyser();
      this.anR = this.ctx.createAnalyser();
      this.anL.fftSize = this.anR.fftSize = 1024;
      split.connect(this.anL, 0);
      split.connect(this.anR, 1);
      this.meterBuf = new Float32Array(1024);
      for (const rec of this.els.values()) this.connect(rec);
    } catch {
      this.ctx = null;
    }
  }
  play(rate = 1) {
    const total = this.total();
    if (total <= 0) return;
    if (rate > 0 && this.time >= total - 0.02) this.time = 0;
    this.ensureAudio();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    this.rate = rate;
    this.playing = true;
    this.playStartTime = this.time;
    this.playStartWall = performance.now();
    for (const rec of this.els.values()) rec.resync = true;
    this.needsRender = true;
    this.emit();
  }
  pause() {
    this.playing = false;
    this.rate = 1;
    for (const rec of this.els.values()) if (rec.media && !rec.media.paused) rec.media.pause();
    this.needsRender = true;
    this.emit();
  }
  toggle() {
    if (this.playing) this.pause();
    else this.play(1);
  }
  /** J/K/L shuttle: dir 1 forward, -1 reverse; repeated presses speed up. */
  shuttle(dir) {
    if (!this.playing || Math.sign(this.rate) !== dir) this.play(dir);
    else this.play(Math.max(-8, Math.min(8, this.rate * 2)));
  }
  seek(t) {
    const total = this.total();
    this.time = Math.max(0, Math.min(t, Math.max(0, total - 1 / (store.project.fps || 24) / 2)));
    if (this.playing) {
      this.playStartTime = this.time;
      this.playStartWall = performance.now();
      for (const rec of this.els.values()) rec.resync = true;
    }
    this.needsRender = true;
    this.emit();
  }
  step(frames) {
    if (this.playing) this.pause();
    const fps = store.project.fps || 24;
    this.seek(Math.round(this.time * fps + frames) / fps);
  }
  emit() {
    for (const fn of this.listeners) fn(this.time, this.playing);
  }
  invalidate() {
    this.needsRender = true;
  }

  // ------------------------------------------------------------ elements
  connect(rec) {
    if (!this.ctx || rec.node || !rec.media) return;
    try {
      rec.node = this.ctx.createMediaElementSource(rec.media);
      rec.gain = this.ctx.createGain();
      rec.gain.gain.value = 0;
      if (this.ctx.createStereoPanner) {
        rec.pan = this.ctx.createStereoPanner();
        rec.gain.connect(rec.pan);rec.pan.connect(this.master);
      } else rec.gain.connect(this.master);
      rec.fxSig = null;
      this.applyFx(rec, rec.fxWant || []);
    } catch {
      rec.node = null;
    }
  }

  /** Voice preset filters between the element and its gain (same stages as the export). */
  applyFx(rec, stages) {
    rec.fxWant = stages;
    const sig = JSON.stringify(stages);
    if (!this.ctx || !rec.node || rec.fxSig === sig) return;
    try {
      rec.node.disconnect();
      for (const n of rec.fxNodes || []) n.disconnect();
    } catch {}
    const nodes = [];
    for (const st of stages) {
      if (st.type === 'comp') {
        const c = this.ctx.createDynamicsCompressor();
        c.threshold.value = st.threshold;
        c.ratio.value = Math.min(20, st.ratio);
        c.attack.value = st.attack;
        c.release.value = st.release;
        c.knee.value = 3;
        const g = this.ctx.createGain();
        g.gain.value = Math.pow(10, (st.makeup || 0) / 20);
        nodes.push(c, g);
      } else if (st.type === 'gain') {
        const g = this.ctx.createGain();
        g.gain.value = Math.pow(10, st.g / 20);
        nodes.push(g);
      } else {
        const f = this.ctx.createBiquadFilter();
        f.type = st.type;
        f.frequency.value = st.f;
        if (st.type === 'highpass' || st.type === 'lowpass') f.Q.value = -3.01;
        else if (st.type === 'peaking') f.Q.value = st.q || 1;
        if (st.g != null) f.gain.value = st.g;
        nodes.push(f);
      }
    }
    let prev = rec.node;
    for (const n of nodes) {
      prev.connect(n);
      prev = n;
    }
    prev.connect(rec.gain);
    rec.fxNodes = nodes;
    rec.fxSig = sig;
  }

  element(key, kind, path, extra) {
    const src = path ? mediaUrl(path) : null;
    let rec = this.els.get(key);
    if (rec && rec.src === src && rec.kind === kind && !rec.stale && (!extra?.sig || rec.sig === extra.sig)) return rec;
    if (rec) this.release(key);
    rec = { key, kind, src, ready: false, sig: extra?.sig };
    if (kind === 'video' || kind === 'audio') {
      const m = document.createElement(kind === 'video' ? 'video' : 'audio');
      m.preload = 'auto';
      m.playsInline = true;
      m.preservesPitch = true;
      m.src = src;
      m.addEventListener('loadeddata', () => {
        rec.ready = true;
        this.needsRender = true;
      });
      m.addEventListener('seeked', () => (this.needsRender = true));
      m.addEventListener('error', () => (rec.error = true));
      rec.media = m;
      this.connect(rec);
    } else if (kind === 'image') {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        rec.ready = true;
        this.needsRender = true;
      };
      img.src = src;
      rec.img = img;
    } else if (kind === 'title' || kind === 'slot') {
      const c = document.createElement('canvas');
      c.width = this.W;
      c.height = this.H;
      const g = c.getContext('2d');
      if (kind === 'title') drawTitleCard(g, this.W, this.H, extra.title, store.project.look);
      else drawSlot(g, this.W, this.H, extra.label);
      rec.canvas = c;
      rec.ready = true;
    }
    this.els.set(key, rec);
    return rec;
  }

  release(key) {
    const rec = this.els.get(key);
    if (!rec) return;
    if (rec.media) {
      try {
        rec.media.pause();
        rec.media.removeAttribute('src');
        rec.media.load();
      } catch {}
      try {
        rec.node?.disconnect();
        rec.gain?.disconnect();
        rec.pan?.disconnect();
      } catch {}
    }
    this.els.delete(key);
  }

  releaseAll() {
    for (const k of [...this.els.keys()]) this.release(k);
    this.titleCache.clear();
    this.needsRender = true;
  }

  setGain(rec, v) {
    if (!rec.gain || !this.ctx) {
      if (rec.media && !rec.node) rec.media.volume = Math.max(0, Math.min(1, v));
      return;
    }
    if (Math.abs((rec.lastGain ?? -1) - v) > 0.002) {
      rec.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
      rec.lastGain = v;
    }
  }

  syncMedia(rec, want, active, rate = 1) {
    const m = rec.media;
    if (!m) return;
    rec.want = active ? want : null;
    const forward = this.playing && this.rate > 0;
    if (!active || !forward) {
      if (!m.paused) m.pause();
      if (m.readyState >= 1 && Math.abs(m.currentTime - want) > (active ? 0.01 : 0.05) && !m.seeking) m.currentTime = Math.max(0, want);
      return;
    }
    const r = Math.max(0.0625, Math.min(16, rate * this.rate));
    if (Math.abs(m.playbackRate - r) > 0.01) m.playbackRate = r;
    if (m.paused) {
      if (Math.abs(m.currentTime - want) > 0.08) m.currentTime = Math.max(0, want);
      m.play().catch(() => {});
    } else if ((rec.resync || Math.abs(m.currentTime - want) > 0.3 * Math.max(1, r)) && !m.seeking) {
      m.currentTime = Math.max(0, want);
    }
    rec.resync = false;
  }

  // ------------------------------------------------------------ main loop
  tick(now) {
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    const project = store.project;
    const timing = filmTiming(project.film);
    const total = projectDuration(project);

    if (this.playing) {
      let t = this.playStartTime + ((now - this.playStartWall) / 1000) * this.rate;
      if (this.rate === 1) {
        const cur = timing.items.filter((it) => this.time >= it.start && this.time < it.end);
        if (cur.length === 1 && cur[0].clip.kind === 'video') {
          const rec = this.els.get(cur[0].clip.id);
          const m = rec?.media;
          if (m && !m.paused && !m.seeking && m.readyState >= 3) {
            const mt = cur[0].start + srcToLocal(cur[0].clip, m.currentTime - cur[0].clip.in);
            if (Math.abs(mt - t) < 0.25) t = Math.max(this.time, mt);
          }
        }
      }
      this.time = t;
      this.playStartTime = t;
      this.playStartWall = now;
      if (this.time >= total) {
        this.time = total;
        this.pause();
      } else if (this.time <= 0 && this.rate < 0) {
        this.time = 0;
        this.pause();
      }
    }

    this.syncLook();
    const time = this.time;
    const keepFrom = time - KEEP_BEHIND;
    const keepTo = time + LOOKAHEAD;
    const live = new Set();
    const audio = project.audio;
    const fIn = Math.min(project.fadeIn || 0, total / 3);
    const fOut = Math.min(project.fadeOut || 0, total / 3);
    let master = 1;
    if (fIn > 0 && time < fIn) master = Math.min(master, time / fIn);
    if (fOut > 0 && time > total - fOut) master = Math.min(master, Math.max(0, (total - time) / fOut));
    const audible = this.playing && this.rate > 0;

    // ---- film track
    const active = [];
    for (const it of timing.items) {
      const c = it.clip;
      if (it.end < keepFrom || it.start > keepTo) continue;
      const m = c.mediaId ? store.mediaById(c.mediaId) : null;
      if ((c.kind === 'video' || c.kind === 'image') && (!m || m.offline || m.status === 'loading' || m.status === 'error')) continue;
      let rec;
      if (c.kind === 'title') rec = this.element(c.id, 'title', null, { title: c.title, sig: JSON.stringify([c.title, this.W, this.H, project.look.letterbox]) });
      else if (c.kind === 'slot') rec = this.element(c.id, 'slot', null, { label: c.label, sig: `${c.label}|${this.W}x${this.H}` });
      else rec = this.element(c.id, c.kind, sourceFor(m, c, 'film'));
      live.add(c.id);
      const isActive = time >= it.start && time < it.end;
      if (isActive && !trackHidden(project,'film')) active.push({ it, rec, media: m });
      if (rec.media) {
        const local = Math.max(0, time - it.start);
        this.applyFx(rec, presetStages(c.voicePreset));
        this.syncMedia(rec, c.in + localToSrc(c, local), isActive, speedAt(c, local));
        let g = !audioEnabled(project,'film',c) || clipIsRamped(c) ? 0 : (c.volume ?? 1) * (audio.clipVolume ?? 1);
        if (isActive && audible) {
          const next = timing.items[it.index + 1];
          if (it.tdur > 0 && time < it.start + it.tdur) g *= (time - it.start) / it.tdur;
          if (next && next.tdur > 0 && time >= next.start) g *= 1 - (time - next.start) / next.tdur;
        } else g = 0;
        this.setGain(rec, g * master);
      }
    }

    // ---- overlay track
    const ovActive = [];
    for (const o of project.overlay) {
      const d = ovDur(o);
      if (o.start + d < keepFrom || o.start > keepTo || o.start >= total) continue;
      const m = store.mediaById(o.mediaId);
      if (!m || m.offline || m.status === 'loading' || m.status === 'error') continue;
      const rec = this.element(o.id, o.kind, sourceFor(m, o, 'overlay'));
      live.add(o.id);
      const isActive = time >= o.start && time < o.start + d;
      if (isActive && !trackHidden(project,'overlay')) ovActive.push({ o, rec, m, d });
      if (rec.media) {
        this.syncMedia(rec, (o.in || 0) + localToSrc(o, Math.max(0,time-o.start)), isActive, speedAt(o,Math.max(0,time-o.start)));
        this.setGain(rec, isActive && audible && audioEnabled(project,'overlay',o) && !clipIsRamped(o) ? (o.volume || 0) * master : 0);
      }
    }

    // ---- voice + music
    let voiceActive = false;
    const pending = [];
    for (const [track, trackVol] of [
      ['voice', audio.voiceVolume ?? 1],
      ['music', audio.musicVolume ?? 1],
      ['sfx', audio.sfxVolume ?? 1],
    ]) {
      for (const c of project[track] || []) {
        const d = aDur(c);
        if (c.start + d < keepFrom || c.start > keepTo || c.start >= total) continue;
        const m = store.mediaById(c.mediaId);
        if (!m || m.offline || m.status === 'error') continue;
        const rec = this.element(c.id, 'audio', sourceFor(m, c, track));
        live.add(c.id);
        this.applyFx(rec,[...(track==='voice'?presetStages(c.preset):[]),...mixerFx(c)]);
        if(rec.pan) rec.pan.pan.value = Math.max(-1,Math.min(1,c.pan||0));
        const isActive = time >= c.start && time < c.start + d;
        this.syncMedia(rec, c.in + Math.max(0, time - c.start), isActive);
        let g = 0;
        if (isActive) {
          const local = time - c.start;
          g = audioEnabled(project,track,c) ? (c.volume ?? 1) * trackVol * envAt(c.env, local) : 0;
          const fi = Math.min(c.fadeIn || 0, d / 2);
          const fo = Math.min(c.fadeOut || 0, d / 2);
          if (fi > 0 && local < fi) g *= local / fi;
          if (fo > 0 && local > d - fo) g *= Math.max(0, (d - local) / fo);
          if (track === 'voice' && g > 0.01) voiceActive = true;
        }
        pending.push({ rec, g: audible ? g : 0, track });
      }
    }
    const duckTarget = audio.duck !== false && voiceActive ? Math.pow(10, (-(audio.duckAmount ?? 0.6) * 20) / 20) : 1;
    const tau = duckTarget < this.duck ? 0.04 : 0.45;
    this.duck += (duckTarget - this.duck) * (1 - Math.exp(-dt / tau));
    for (const p of pending) this.setGain(p.rec, p.g * master * (p.track === 'music' ? this.duck : 1));

    for (const k of [...this.els.keys()]) if (!live.has(k)) this.release(k);
    this.updateMeters();

    // ---- picture
    if (!this.playing && !this.needsRender) return;
    this.needsRender = false;
    const W = this.W;
    const H = this.H;
    active.sort((a, b) => a.it.index - b.it.index);
    const toLayer = (x) => {
      if (!x) return null;
      const c = x.it.clip;
      const r = x.rec;
      let source = null;
      let w = 0;
      let h = 0;
      if (r.media && r.ready) [source, w, h] = [r.media, r.media.videoWidth, r.media.videoHeight];
      else if (r.img && r.ready) [source, w, h] = [r.img, r.img.naturalWidth, r.img.naturalHeight];
      else if (r.canvas) [source, w, h] = [r.canvas, W, H];
      ({source,w,h}=this.croppedSource(r,source,w,h,c.crop));
      const card = c.kind === 'title' || c.kind === 'slot';
      const fit = card ? 'fill' : c.fit === 'blur' ? 'fit' : c.fit;
      let rect = placeRect(w, h, W, H, fit, card ? null : c.frame);
      let blur = null;
      if (!card && c.fit === 'blur' && w && h) {
        const bg = placeRect(w, h, W, H, 'fill', { x: 0.5, y: 0.5, zoom: 1 });
        const lod = Math.max(1, Math.log2(Math.max(w, h) / (Math.max(W, H) / 6)) + 1.6);
        blur = { rect: bg, lod };
      }
      const local = time - x.it.start;
      const win = card ? null : cameraWindow(c, local) || motionWindow(c.motion, Math.max(0, Math.min(1, local / x.it.dur)));
      if (win) {
        rect = applyWindow(rect, win);
        if (blur) blur.rect = applyWindow(blur.rect, win);
      }
      return { source, rect, blur, lut: card ? null : this.lutFor(colorFor(c, x.media)) };
    };
    const a = toLayer(active[0]);
    const b = toLayer(active[1]);
    let ttype = 'none';
    let progress = 0;
    let fx = null;
    let leak = null;
    if (active[1]) {
      ttype = active[1].it.ttype;
      progress = Math.max(0, Math.min(1, (time - active[1].it.start) / active[1].it.tdur));
      if (ttype === 'whip' && progress >= 0.2 && progress <= 0.8) fx = { blur: W / 60 };
      if (ttype === 'glitch') fx = { shift: Math.max(1, W / 160) };
      if (ttype === 'leak' || ttype === 'burn') leak = { type: ttype, alpha: 1 - Math.abs(progress * 2 - 1) };
    }
    const overlays = [];
    for (const { o, rec, d, m } of ovActive) {
      let source = null;
      let w = 0;
      let h = 0;
      if (rec.media && rec.ready) [source, w, h] = [rec.media, rec.media.videoWidth, rec.media.videoHeight];
      else if (rec.img && rec.ready) [source, w, h] = [rec.img, rec.img.naturalWidth, rec.img.naturalHeight];
      if (!source || !w) continue;
      ({source,w,h}=this.croppedSource(rec,source,w,h,o.crop));
      const local = time - o.start;
      let fade = 1;
      const fi = Math.min(o.fadeIn || 0, d / 2);
      const fo = Math.min(o.fadeOut || 0, d / 2);
      if (fi > 0 && local < fi) fade = Math.min(fade, local / fi);
      if (fo > 0 && local > d - fo) fade = Math.min(fade, (d - local) / fo);
      const kop = o.keys?.opacity?.length ? Math.max(0, Math.min(1, keyAt(o.keys.opacity, local, 1))) : 1;
      const opacity = (o.opacity ?? 1) * Math.max(0, fade) * kop;
      const color = colorFor(o, m);
      const key = o.key?.color ? { color: hexRgba(o.key.color).slice(0, 3), similarity: Math.max(0.01, o.key.similarity ?? 0.3), blend: Math.max(0, o.key.blend ?? 0.1), spill: o.key.spill || null, first: !color?.input } : null;
      const lut = this.lutFor(color);
      if (o.mode === 'pip') {
        const box = pipBoxAt(o, w, h, W, H, local);
        const mask = o.mask ? { source: this.maskCanvas(o, Math.round(box.w0), Math.round(box.h0)), mode: 'inner' } : null;
        const b = mask ? 0 : (o.border?.w || 0) * Math.min(W, H);
        const inner = [box.x / W, box.y / H, box.w / W, box.h / H];
        const outer = [inner[0] - b / W, inner[1] - b / H, inner[2] + (2 * b) / W, inner[3] + (2 * b) / H];
        overlays.push({ source, slot: `ov_${o.id}`, outer, inner, edge: hexRgba(o.border?.color, b > 0 ? 1 : 0), opacity, lut, key, mask });
      } else {
        const mask = o.mask ? { source: this.maskCanvas(o, W, H), mode: 'frame' } : null;
        overlays.push({ source, slot: `ov_${o.id}`, outer: [0, 0, 1, 1], inner: placeRect(w, h, W, H, o.fit, o.frame), edge: [0, 0, 0, (m.alpha || Number.isFinite(o.frame?.freeX) || Number.isFinite(o.frame?.freeY)) ? 0 : 1], opacity, lut, key, mask, blendMode:o.blendMode||'normal' });
      }
    }
    if (leak && leak.alpha > 0) {
      overlays.push({ source: this.fxCanvas(leak.type), slot: `fx_${leak.type}`, outer: [0, 0, 1, 1], inner: [0, 0, 1, 1], edge: [0, 0, 0, 0], opacity: leak.alpha, lut: null });
    }
    const regions = this.hideBlurs ? [] : this.blurRegions(time, W, H);
    const grain = ((project.look.grain || 0) * 28) / 219;
    if (this.comp.ok) {
      this.comp.render({ a, b, ttype, progress, overlays, grain, seed: this.playing ? (now % 1000) / 1000 : 0.37, fx, regions });
    } else if (this.fallback) {
      const g = this.fallback;
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
      const draw = (l, alpha) => {
        if (!l || !l.source) return;
        g.globalAlpha = alpha;
        g.drawImage(l.source, l.rect[0] * W, l.rect[1] * H, l.rect[2] * W, l.rect[3] * H);
        g.globalAlpha = 1;
      };
      draw(a, 1);
      if (b) draw(b, progress);
      for (const o of overlays) {
        g.globalAlpha = o.opacity;
        g.globalCompositeOperation=({'softlight':'soft-light',multiply:'multiply',screen:'screen',overlay:'overlay',difference:'difference'})[o.blendMode]||'source-over';
        g.drawImage(o.source, o.inner[0] * W, o.inner[1] * H, o.inner[2] * W, o.inner[3] * H);
        g.globalAlpha = 1;g.globalCompositeOperation='source-over';
      }
    }

    // ---- overlay layer
    const ov = this.ov;
    ov.clearRect(0, 0, W, H);
    if (this.frameCache?.on && this.frameCache.canvas) ov.drawImage(this.frameCache.canvas, 0, 0);
    const capLang = project.captions?.lang || '';
    for (const t0 of trackHidden(project,'titles')?[]:project.titles) {
      const al = titleAlpha(t0, time);
      if (al <= 0 || t0.start >= total) continue;
      const t = t0.caption && capLang && t0.tr?.[capLang] != null ? { ...t0, id: `${t0.id}_${capLang}`, text: t0.tr[capLang] } : t0;
      this.drawTitleAt(ov, t, time, al);
    }
    const wm = project.watermark;
    if (wm.mediaId && this.logo.img) {
      const r = watermarkRect(wm, this.logo.img.naturalWidth, this.logo.img.naturalHeight, W, H, letterboxBar(project.look, W, H));
      if (r) {
        ov.globalAlpha = wm.opacity ?? 0.85;
        ov.drawImage(this.logo.img, r.x, r.y, r.w, r.h);
        ov.globalAlpha = 1;
      }
    }
    let fadeA = 0;
    if (fIn > 0 && time < fIn) fadeA = Math.max(fadeA, 1 - time / fIn);
    if (fOut > 0 && time > total - fOut) fadeA = Math.max(fadeA, (time - (total - fOut)) / fOut);
    if (total <= 0) fadeA = 0;
    if (fadeA > 0) {
      ov.fillStyle = `rgba(0,0,0,${Math.min(1, fadeA)})`;
      ov.fillRect(0, 0, W, H);
      if (!this.playing && fadeA > 0.6) {
        ov.save();
        ov.fillStyle = 'rgba(255,255,255,0.55)';
        ov.font = `500 ${Math.round(Math.min(W, H) * 0.028)}px Inter`;
        ov.textAlign = 'center';
        ov.fillText(time < total / 2 ? 'Fading in from black (change it on the Look tab)' : 'Fading out to black (change it on the Look tab)', W / 2, H * 0.94);
        ov.restore();
      }
    }
    for (const fn of this.renderHooks) fn(this);
    if (this.frameWaiters.length) {
      const settled = [...this.els.values()].every((r) => !r.media || r.want == null || r.error || (!r.media.seeking && r.media.readyState >= 2 && Math.abs(r.media.currentTime - r.want) < 0.06));
      if (settled) {
        const w = this.frameWaiters;
        this.frameWaiters = [];
        w.forEach((r) => r());
      } else this.needsRender = true;
    }
    if (this.playing) this.emit();
  }

  /** Resolves after the next frame is drawn with every visible video at the right time. */
  waitFrame(timeout = 4000) {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, timeout);
      this.frameWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
      this.needsRender = true;
    });
  }

  /** Mask image for an overlay at a size (cached until the mask changes). */
  maskCanvas(o, w, h) {
    this.maskCache = this.maskCache || new Map();
    const sig = JSON.stringify([o.mask, w, h]);
    let c = this.maskCache.get(o.id);
    if (!c || c.sig !== sig) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, w);
      canvas.height = Math.max(2, h);
      drawMaskShape(canvas.getContext('2d'), canvas.width, canvas.height, o.mask);
      c = { sig, canvas };
      this.maskCache.set(o.id, c);
    }
    return c.canvas;
  }
  fxCanvas(type) {
    this.fxCache = this.fxCache || {};
    const key = `${type}|${this.W}x${this.H}`;
    if (!this.fxCache[key]) this.fxCache[key] = fxImage(type, this.W, this.H);
    return this.fxCache[key];
  }
  /** Privacy blur boxes active at time t, in the compositor's format. */
  blurRegions(time, W, H) {
    const out = [];
    if(trackHidden(store.project,'blur'))return out;
    for (const bl of store.project.blur || []) {
      if (time < bl.start || time >= bl.start + bl.dur) continue;
      const pos = blurPosAt(bl, time - bl.start);
      const bw = Math.min(1, bl.w);
      const bh = Math.min(1, bl.h);
      const x = Math.max(0, Math.min(1 - bw, pos.x - bw / 2));
      const y = Math.max(0, Math.min(1 - bh, pos.y - bh / 2));
      const r = { rect: [x, y, bw, bh], style: bl.style || 'blur', ellipse: bl.shape === 'ellipse' };
      const pw = bw * W;
      const ph = bh * H;
      if (r.style === 'pixelate') {
        const blocks = Math.max(3, Math.round(Math.min(pw, ph) / Math.max(4 * (H / 1080), (bl.strength ?? 0.5) * Math.min(W, H) * 0.06)));
        r.amount = Math.max(1, Math.round((pw / Math.min(pw, ph)) * blocks));
        r.ny = Math.max(1, Math.round((ph / Math.min(pw, ph)) * blocks));
      } else if (r.style === 'blur') {
        r.amount = Math.max(4 * (Math.min(W, H) / 1080), (bl.strength ?? 0.5) * Math.min(pw, ph) * 0.4) / Math.min(W, H);
      }
      out.push(r);
    }
    return out;
  }

  drawTitleAt(ov, t, time, alpha) {
    const W = this.W;
    const H = this.H;
    const look = store.project.look;
    const baseSig = JSON.stringify([t.text, t.sub, t.style, t.color, t.size, t.font, t.offsetX, t.offsetY, t.rotation, t.align, t.letterSpacing, t.lineHeight, t.outline, t.outlineColor, t.shadow, t.gradient, t.gradientColor, look.letterbox, W, H]);
    if (t.style === 'credits' || t.anim === 'credits') {
      let c = this.titleCache.get(t.id);
      if (!c || c.sig !== baseSig) {
        c = { sig: baseSig, canvas: drawCredits(W, H, t) };
        this.titleCache.set(t.id, c);
      }
      const h = c.canvas.height;
      const y = H - (time - t.start) * ((h + H) / t.dur);
      ov.drawImage(c.canvas, 0, y);
      return;
    }
    let reveal = null;
    if (t.anim === 'type') {
      const n = titleChars(t);
      reveal = Math.min(n, Math.floor((time - t.start) * typeRate(t)) + 1);
      if (reveal >= n) reveal = null;
    }
    const key = `${t.id}|${reveal ?? 'all'}`;
    let c = this.titleCache.get(key);
    if (!c || c.sig !== baseSig) {
      const canvas = c?.canvas || document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, W, H);
      drawTitle(g, W, H, t, look, 1, reveal != null ? { reveal } : {});
      c = { sig: baseSig, canvas };
      this.titleCache.set(key, c);
      if (this.titleCache.size > 200) this.titleCache.delete(this.titleCache.keys().next().value);
    }
    const off = titleOffset(t, time, W, H);
    ov.globalAlpha = alpha;
    ov.drawImage(c.canvas, off.x, off.y);
    ov.globalAlpha = 1;
  }

  updateMeters() {
    if (!this.anL || !this.playing) {
      const fall = (v) => Math.max(-90, v - 1.5);
      this.levels = { l: fall(this.levels.l), r: fall(this.levels.r), pl: fall(this.levels.pl), pr: fall(this.levels.pr) };
      return;
    }
    const read = (an) => {
      an.getFloatTimeDomainData(this.meterBuf);
      let sum = 0;
      let peak = 0;
      for (const v of this.meterBuf) {
        sum += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      const db = (x) => (x > 1e-6 ? 20 * Math.log10(x) : -90);
      return [db(Math.sqrt(sum / this.meterBuf.length)), db(peak)];
    };
    const [l, pl] = read(this.anL);
    const [r, pr] = read(this.anR);
    const hold = (old, v) => (v > old ? v : Math.max(v, old - 0.8));
    this.levels = { l, r, pl: hold(this.levels.pl, pl), pr: hold(this.levels.pr, pr) };
  }

  /** Current frame without the look, for the look thumbnails. */
  grabRaw(w, h) {
    const timing = filmTiming(store.project.film);
    const it = timing.items.find((x) => this.time >= x.start && this.time < x.end) || timing.items.find((x) => x.clip.kind === 'video' || x.clip.kind === 'image');
    if (!it || it.clip.kind === 'title' || it.clip.kind === 'slot') return null;
    const rec = this.els.get(it.clip.id);
    if (!rec) return null;
    let src = null;
    let sw = 0;
    let sh = 0;
    if (rec.media && rec.ready) [src, sw, sh] = [rec.media, rec.media.videoWidth, rec.media.videoHeight];
    else if (rec.img && rec.ready) [src, sw, sh] = [rec.img, rec.img.naturalWidth, rec.img.naturalHeight];
    if (!src) return null;
    ({source:src,w:sw,h:sh}=this.croppedSource(rec,src,sw,sh,it.clip.crop));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    const r = placeRect(sw, sh, w, h, it.clip.fit === 'fit' ? 'fit' : 'fill', it.clip.frame);
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    try {
      g.drawImage(src, r[0] * w, r[1] * h, r[2] * w, r[3] * h);
      return g.getImageData(0, 0, w, h);
    } catch {
      return null;
    }
  }
}

/** Center of a privacy blur box at local time t (linear between tracked points). */
export function blurPosAt(bl, t) {
  const pts = bl.pts || [];
  if (!pts.length) return { x: 0.5, y: 0.5 };
  return { x: keyAt(pts.map((p) => ({ t: p.t, v: p.x })), t, 0.5, false), y: keyAt(pts.map((p) => ({ t: p.t, v: p.y })), t, 0.5, false) };
}

/** PiP box at local time t, including keyframed position and size. w0/h0 is the largest size (for masks). */
export function pipBoxAt(o, srcW, srcH, W, H, t) {
  const p = pipAt(o, t);
  if (!p.keyed) {
    const b = pipBox(o, srcW, srcH, W, H);
    return { ...b, w0: b.w, h0: b.h };
  }
  const w = Math.max(16, p.w * W);
  const h = (w * srcH) / Math.max(1, srcW);
  const wmax = Math.max(16, Math.max(p.w, ...(o.keys?.w || []).map((k) => k.v)) * W);
  return { x: p.x * W, y: p.y * H, w, h, w0: wmax, h0: (wmax * srcH) / Math.max(1, srcW) };
}

/** Picture-in-picture box in pixels (keeps the source shape). */
export function pipBox(o, srcW, srcH, W, H) {
  const w = Math.max(16, (o.pip?.w ?? 0.32) * W);
  const h = (w * srcH) / Math.max(1, srcW);
  const x = Math.max(0, Math.min(W - w, (o.pip?.x ?? 0.64) * W));
  const y = Math.max(0, Math.min(H - h, (o.pip?.y ?? 0.06) * H));
  return { x, y, w, h };
}

function drawSlot(g, W, H, label) {
  g.fillStyle = '#10141a';
  g.fillRect(0, 0, W, H);
  const s = Math.min(W, H) / 1080;
  g.strokeStyle = 'rgba(230,193,122,0.7)';
  g.setLineDash([18 * s, 12 * s]);
  g.lineWidth = Math.max(2, 4 * s);
  g.strokeRect(W * 0.06, H * 0.08, W * 0.88, H * 0.84);
  g.setLineDash([]);
  g.fillStyle = '#e6c17a';
  g.textAlign = 'center';
  g.font = `600 ${Math.round(46 * s)}px Inter`;
  g.fillText(label || 'Your clip here', W / 2, H / 2 - 10 * s);
  g.fillStyle = 'rgba(255,255,255,0.6)';
  g.font = `400 ${Math.round(28 * s)}px Inter`;
  g.fillText('Drop a video or photo on this slot', W / 2, H / 2 + 44 * s);
}
