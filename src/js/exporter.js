// Export dialog (with presets) and the render-job builder.
import { store, filmTiming, projectDuration, audioEnabled, mixerFx, trackHidden, clipIsRamped, aDur, ovDur, srcDur, clipDur, frameSize, ASPECTS } from './store.js';
import { bakeLut, isIdentity, lutToCube, lutKey, letterboxBar } from './looks.js';
import { drawFrame, frameNeeded, drawTitle, drawTitleCard, drawCredits, titleChars, typeRate, watermarkRect } from './overlays.js';
import { pipBox, pipBoxAt, colorFor } from './preview.js';
import { resolveInput } from './colorin.js';
import { presetStages, hasCamera, CAMERA_PROPS, cameraWindow } from './keys.js';
import { placeRect, motionWindow, applyWindow } from './gl.js';
import { drawMaskShape, fxImage, ovalMask } from './fxart.js';
import { el, icon, fmtTime, toast } from './util.js';
import { cropPixels } from './visual-edit.js';
import { toSrt } from './captions.js';

export const PRESETS = [
  { id: 'youtube', name: 'YouTube', sub: '1080p widescreen', aspect: '16:9', short: 1080, quality: 'high' },
  { id: 'youtube4k', name: 'YouTube 4K', sub: 'Ultra HD, slower export', aspect: '16:9', short: 2160, quality: 'high' },
  { id: 'shorts', name: 'Shorts · Reels · TikTok', sub: '1080 x 1920 vertical', aspect: '9:16', short: 1080, quality: 'high' },
  { id: 'insta', name: 'Instagram feed', sub: '1080 x 1350 portrait', aspect: '4:5', short: 1080, quality: 'high' },
  { id: 'square', name: 'Square post', sub: '1080 x 1080', aspect: '1:1', short: 1080, quality: 'high' },
  { id: 'facebook', name: 'Facebook', sub: 'Full HD, any shape', aspect: null, short: 1080, quality: 'high' },
  { id: 'powerpoint', name: 'PowerPoint', sub: 'Plays smoothly in slides', aspect: null, short: 1080, quality: 'slides' },
  { id: 'email', name: 'Email or text', sub: 'Small 720p file', aspect: null, short: 720, quality: 'small' },
  { id: 'custom', name: 'Custom', sub: 'Choose size and quality', aspect: null, short: null, quality: null },
];
const QUALITY = {
  good: { name: 'Good', sub: 'Faster export', preset: 'veryfast', crf: 21, ab: '192k' },
  high: { name: 'High', sub: 'Recommended', preset: 'medium', crf: 18, ab: '256k' },
  master: { name: 'Master', sub: 'Largest file', preset: 'slow', crf: 15, ab: '320k' },
  slides: { preset: 'medium', crf: 20, ab: '192k', profile: 'main', maxrate: '12M', bufsize: '24M' },
  small: { preset: 'veryfast', crf: 26, ab: '128k', profile: 'main', maxrate: '3M', bufsize: '6M' },
};
const SHAPES = [
  { aspect: '16:9', name: 'Widescreen 16:9', sub: 'YouTube, TV', file: 'Widescreen' },
  { aspect: '9:16', name: 'Vertical 9:16', sub: 'Shorts, Reels, TikTok', file: 'Vertical' },
  { aspect: '1:1', name: 'Square 1:1', sub: 'Feed posts', file: 'Square' },
  { aspect: '4:5', name: 'Portrait 4:5', sub: 'Instagram feed', file: 'Portrait' },
];
const SIZES = [
  { id: 720, name: '720p', sub: 'HD' },
  { id: 1080, name: '1080p', sub: 'Full HD' },
  { id: 1440, name: '1440p', sub: '2K' },
  { id: 2160, name: '4K', sub: 'Ultra HD' },
];

function canvasPng(W, H, draw) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  draw(c.getContext('2d'));
  return c.toDataURL('image/png');
}

/** Which file the export reads for a film/overlay clip. */
function exportPath(m, clip) {
  if (clip?.stabilize && m.stab) return m.stab;
  return m.path;
}

/**
 * Build the render job. opts.light skips LUTs and title images (used for the
 * audio-only render behind automatic captions).
 */
export async function buildJob({ W, H, quality = 'high', outPath, customLut, customLutPath, light = false, aspect = null }) {
  const p = store.project;
  const other = aspect && aspect !== p.aspect;
  const frameOf = (c) => (other ? c.frames?.[aspect] || c.frame : c.frame);
  const captionsAsFile = p.captions?.mode === 'file';
  const capLang = p.captions?.lang || '';
  const timing = filmTiming(p.film);
  const total = projectDuration(p);
  if (total <= 0) throw new Error('Your timeline is empty. Add some clips first.');
  const missing = [];
  const files = {};
  const lutNames = new Map();
  const lutFor = (color) => {
    if (light || isIdentity(p.look, customLut, color)) return null;
    const key = lutKey(p.look, customLutPath, color);
    if (!lutNames.has(key)) {
      const name = `look_${lutNames.size}.cube`;
      files[name] = lutToCube(bakeLut(p.look, customLut, 33, color));
      lutNames.set(key, name);
    }
    return lutNames.get(key);
  };
  const clips = [];
  let cards = 0;
  let slots = 0;
  for (const it of timing.items) {
    const c = it.clip;
    const base = { hidden:trackHidden(p,'film'),dur: it.dur, transition: c.transition, volume: (c.volume ?? 1) * (p.audio.clipVolume ?? 1), muted: !audioEnabled(p,'film',c) };
    if (c.kind === 'title' || c.kind === 'slot') {
      if (c.kind === 'slot') slots++;
      const name = `card_${cards++}.png`;
      if (!light) files[name] = canvasPng(W, H, (g) => (c.kind === 'title' ? drawTitleCard(g, W, H, c.title, p.look) : (g.fillStyle = '#000', g.fillRect(0, 0, W, H))));
      else files[name] = canvasPng(16, 16, (g) => g.fillRect(0, 0, 16, 16));
      clips.push({ ...base, kind: 'image', path: name, in: 0, fit: 'fill', lut: null });
      continue;
    }
    const m = store.mediaById(c.mediaId);
    if (!m || m.offline || m.status === 'error') {
      missing.push(m?.name || 'a clip');
      continue;
    }
    const color = colorFor(c, m, true);
    const camera = hasCamera(c) ? Object.fromEntries(CAMERA_PROPS.filter((k) => c.keys[k]?.length).map((k) => [k, c.keys[k]])) : null;
    const common = { ...base, srcW: m.width, srcH: m.height, crop:c.crop, fit: c.fit || 'fill', frame: frameOf(c), motion: c.motion, keys: camera, lut: lutFor(color), hdr: !!color?.input, hasAudio: !!m.hasAudio, fx: presetStages(c.voicePreset) };
    if (c.kind === 'video') clips.push({ ...common, kind: 'video', path: exportPath(m, c), in: c.in, srcDur: srcDur(c), speed: c.speed || 1, ramp: c.ramp || null });
    else clips.push({ ...common, kind: 'image', path: m.path, in: 0 });
  }

  const tail = total - timing.total;
  if (tail > 0.0001) {
    const name = 'timeline_black.png';
    files[name] = canvasPng(light?16:W,light?16:H,g=>{g.fillStyle='#000';g.fillRect(0,0,light?16:W,light?16:H);});
    clips.push({kind:'image',path:name,in:0,dur:tail,fit:'fill',transition:{type:'none'},lut:null});
  }
  const overlays = [];
  for (const o of p.overlay) {
    const m = store.mediaById(o.mediaId);
    if (!m || m.offline || m.status === 'error') {
      missing.push(m?.name || 'an overlay clip');
      continue;
    }
    const d = ovDur(o);
    const color = colorFor(o, m, true);
    const out = { kind: o.kind, path: m.path, hidden:trackHidden(p,'overlay'), blendMode:o.mode==='full'?o.blendMode||'normal':'normal', ramp:o.ramp||null, alpha: !!m.alpha, in: o.in || 0, dur: d, srcDur: o.kind === 'video' ? srcDur(o) : d, speed: o.speed || 1, start: o.start, mode: o.mode, srcW: m.width, srcH: m.height, crop:o.crop, fit: o.fit || 'fill', frame: frameOf(o), opacity: o.opacity ?? 1, lut: lutFor(color), hdr: !!color?.input, fadeIn: o.fadeIn || 0, fadeOut: o.fadeOut || 0, hasAudio: !!m.hasAudio, audio: (o.volume || 0) > 0 && audioEnabled(p,'overlay',o) && !clipIsRamped(o) ? { volume: o.volume } : null };
    const K = o.keys || {};
    out.keys = {};
    if (K.opacity?.length) out.keys.opacity = K.opacity;
    if (o.key?.color) out.key = { color: o.key.color, similarity: o.key.similarity ?? 0.3, blend: o.key.blend ?? 0.1, spill: o.key.spill || null };
    const oi = overlays.length;
    if (o.mode === 'pip') {
      const q = cropPixels(o.crop,m.width,m.height);
      const b = pipBoxAt(o, q.w, q.h, W, H, 0);
      out.box = { x: b.x, y: b.y, w: b.w0, h: b.h0 };
      if (K.x?.length) out.keys.x = K.x;
      if (K.y?.length) out.keys.y = K.y;
      if (K.w?.length) out.keys.w = K.w;
      if ((K.x?.length || K.y?.length || K.w?.length) && !K.x?.length) out.keys.x = [{ t: 0, v: o.pip?.x ?? 0.64 }];
      if ((K.x?.length || K.y?.length || K.w?.length) && !K.y?.length) out.keys.y = [{ t: 0, v: o.pip?.y ?? 0.06 }];
      out.border = { w: Math.round((o.border?.w || 0) * Math.min(W, H)), color: o.border?.color || '#ffffff' };
      if (o.mask && !light) {
        const mw = 2 * Math.round(b.w0 / 2);
        const mh = 2 * Math.round(b.h0 / 2);
        files[`mask_${oi}.png`] = canvasPng(Math.max(2, mw), Math.max(2, mh), (g) => drawMaskShape(g, Math.max(2, mw), Math.max(2, mh), o.mask));
        out.mask = `mask_${oi}.png`;
      }
    } else if (o.mask && !light) {
      files[`mask_${oi}.png`] = canvasPng(W, H, (g) => drawMaskShape(g, W, H, o.mask));
      out.mask = `mask_${oi}.png`;
    }
    overlays.push(out);
  }

  const cleanLevel = p.audio.clean && p.audio.clean !== 'off' ? p.audio.clean : null;
  let allCleaned = true;
  const audioList = (track, trackVol) =>
    p[track]
      .filter(c=>audioEnabled(p,track,c))
      .map((c) => {
        const m = store.mediaById(c.mediaId);
        if (!m || m.offline || m.status === 'error') {
          missing.push(m?.name || 'an audio clip');
          return null;
        }
        let path = m.path;
        if (track === 'voice' && cleanLevel) {
          if (m.cleaned?.[cleanLevel]) path = m.cleaned[cleanLevel];
          else allCleaned = false;
        }
        return { path, start: c.start, in: c.in, dur: aDur(c), volume: (c.volume ?? 1) * trackVol, fadeIn: c.fadeIn || 0, fadeOut: c.fadeOut || 0, env: c.env || [], pan: c.pan || 0, fx: [...(track === 'voice' ? presetStages(c.preset) : []),...mixerFx(c)] };
      })
      .filter(Boolean);
  const voice = audioList('voice', p.audio.voiceVolume ?? 1);
  const music = audioList('music', p.audio.musicVolume ?? 1);
  const sfx = (p.sfx || []).length ? audioList('sfx', p.audio.sfxVolume ?? 1) : [];

  // Privacy blur boxes, in pixels and timeline seconds.
  const blurs = [];
  (p.blur || []).forEach((bl, j) => {
    if (trackHidden(p,'blur') || !(bl.dur > 0) || bl.start >= total) return;
    let pts = (bl.pts || []).map((q) => ({ t: bl.start + q.t, x: q.x, y: q.y, s: 1 }));
    if (other) {
      // Blur boxes are placed on the project's picture: follow the same spot
      // of the footage into the other shape.
      if (!pts.length) pts = [{ t: bl.start, x: 0.5, y: 0.5, s: 1 }];
      const P = frameSize(p.aspect, H);
      const dense = [];
      for (let t = bl.start; t <= bl.start + bl.dur + 1e-6; t += 0.25) dense.push(t);
      const at = (t) => {
        const k = pts.findIndex((q) => q.t > t);
        if (k <= 0) return k === 0 ? pts[0] : pts[pts.length - 1];
        const a = pts[k - 1];
        const b = pts[k];
        const u = (t - a.t) / Math.max(1e-4, b.t - a.t);
        return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
      };
      pts = dense.map((t) => {
        const q = at(t);
        const it = timing.items.find((x) => t >= x.start && t < x.end);
        const c = it?.clip;
        const m = c?.mediaId ? store.mediaById(c.mediaId) : null;
        if (!m?.width || (c.kind !== 'video' && c.kind !== 'image')) return { t, x: q.x, y: q.y, s: 1 };
        const fit = c.fit === 'blur' ? 'fit' : c.fit || 'fill';
        const local = t - it.start;
        const win = cameraWindow(c, local) || motionWindow(c.motion, Math.max(0, Math.min(1, local / it.dur)));
        const rP = applyWindow(placeRect(m.width, m.height, P.W, P.H, fit, c.frame), win);
        const rT = applyWindow(placeRect(m.width, m.height, W, H, fit, frameOf(c)), win);
        const sx = (q.x - rP[0]) / rP[2];
        const sy = (q.y - rP[1]) / rP[3];
        return { t, x: rT[0] + sx * rT[2], y: rT[1] + sy * rT[3], s: rT[2] / rP[2], sy: rT[3] / rP[3] };
      });
    }
    const scaleX = other ? Math.max(...pts.map((q) => q.s)) : 1;
    const scaleY = other ? Math.max(...pts.map((q) => q.sy || q.s)) : 1;
    const bw = Math.max(8, Math.round(Math.min(1, bl.w * scaleX) * W));
    const bh = Math.max(8, Math.round(Math.min(1, bl.h * scaleY) * H));
    const out = { start: bl.start, dur: bl.dur, w: bw, h: bh, style: bl.style || 'blur', strength: bl.strength ?? 0.5, pts: pts.map((q) => ({ t: q.t, x: q.x * W, y: q.y * H })) };
    if (bl.shape === 'ellipse' && !light && out.style !== 'black') {
      files[`blurmask_${j}.png`] = ovalMask(2 * Math.round(bw / 2), 2 * Math.round(bh / 2)).toDataURL('image/png');
      out.mask = `blurmask_${j}.png`;
    }
    blurs.push(out);
  });
  const fxImages = {};
  if (!light) {
    for (const type of ['leak', 'burn']) {
      if (p.film.some((c, i) => i > 0 && c.transition?.type === type)) {
        files[`${type}.png`] = fxImage(type, W, H).toDataURL('image/png');
        fxImages[type] = `${type}.png`;
      }
    }
  }
  if (missing.length) throw new Error(`Some files are missing: ${[...new Set(missing)].join(', ')}. Use "Find file" in your media to relink them.`);

  let frame = null;
  const titles = [];
  let watermark = null;
  if (!light) {
    if (frameNeeded(p.look)) {
      files['frame.png'] = canvasPng(W, H, (g) => drawFrame(g, W, H, p.look));
      frame = 'frame.png';
    }
    p.titles
      .filter((t) => !trackHidden(p,'titles') && t.start < total && t.dur > 0 && !(captionsAsFile && t.caption))
      .map((t) => (t.caption && capLang && t.tr?.[capLang] != null ? { ...t, text: t.tr[capLang] } : t))
      .sort((a, b) => a.start - b.start)
      .forEach((t, i) => {
        const dur = Math.min(t.dur, total - t.start);
        if (t.style === 'credits' || t.anim === 'credits') {
          const c = drawCredits(W, H, t);
          files[`credits_${i}.png`] = c.toDataURL('image/png');
          titles.push({ path: `credits_${i}.png`, start: t.start, dur: t.dur, anim: 'credits', scrollH: c.height });
          return;
        }
        if (t.anim === 'type' && titleChars(t) > 1) {
          const n = titleChars(t);
          for (let k = 1; k <= n; k++) files[`type_${i}_${String(k).padStart(3, '0')}.png`] = canvasPng(W, H, (g) => drawTitle(g, W, H, t, p.look, 1, { reveal: k }));
          titles.push({ seq: { pattern: `type_${i}_%03d.png`, count: n, rate: typeRate(t) }, start: t.start, dur, fade: t.fade ?? 0.6, anim: 'type' });
          return;
        }
        files[`title_${i}.png`] = canvasPng(W, H, (g) => drawTitle(g, W, H, t, p.look, 1));
        titles.push({ path: `title_${i}.png`, start: t.start, dur, fade: t.anim === 'none' ? 0 : t.fade ?? 0.6, anim: t.anim === 'type' ? 'fade' : t.anim || 'fade', rise: H * 0.06, slide: W * 0.08 });
      });
    const wm = p.watermark;
    const lm = wm.mediaId ? store.mediaById(wm.mediaId) : null;
    if (lm && !lm.offline) {
      const r = watermarkRect(wm, lm.width, lm.height, W, H, letterboxBar(p.look, W, H));
      if (r) watermark = { path: lm.path, ...r, opacity: wm.opacity ?? 0.85 };
    }
  }

  const q = QUALITY[quality] || QUALITY.high;
  const job = {
    width: W,
    height: H,
    fps: p.fps || 24,
    clips,
    grain: light ? 0 : p.look.grain || 0,
    frame,
    overlays,
    blurs,
    fxImages,
    titles,
    watermark,
    voice,
    music,
    sfx,
    audio: { duck: p.audio.duck !== false, duckAmount: p.audio.duckAmount ?? 0.6, clean: cleanLevel && !allCleaned ? cleanLevel : 'off', loudness: p.audio.loudness },
    fadeIn: p.fadeIn || 0,
    fadeOut: p.fadeOut || 0,
    output: { path: outPath, encoderPreference: localStorage.getItem('snowcut.encoder')==='auto'?'auto':'cpu', preset: q.preset, crf: q.crf, audioBitrate: q.ab, profile: q.profile, maxrate: q.maxrate, bufsize: q.bufsize },
  };
  return { job, files, total, slots };
}

/** Make sure stabilized clips and cleaned voice files exist before export. */
export async function prepareAssets(onStage = () => {}) {
  const p = store.project;
  const stabNeeded = new Map();
  for (const c of p.film) {
    if (c.kind !== 'video' || !c.stabilize) continue;
    const m = store.mediaById(c.mediaId);
    if (m && !m.stab) stabNeeded.set(m.id, m);
  }
  for (const m of stabNeeded.values()) {
    onStage(`Stabilizing ${m.name}`);
    m.stab = await window.snow.stabilize(m.path);
  }
  const lvl = p.audio.clean;
  if (lvl && lvl !== 'off') {
    const voiceMedia = new Map();
    for (const c of p.voice) {
      const m = store.mediaById(c.mediaId);
      if (m && !m.cleaned?.[lvl]) voiceMedia.set(m.id, m);
    }
    for (const m of voiceMedia.values()) {
      onStage(`Cleaning voice: ${m.name}`);
      m.cleaned = { ...(m.cleaned || {}), [lvl]: await window.snow.cleanAudio(m.path, lvl) };
    }
  }
}

export class ExportDialog {
  constructor(host, preview, actions = {}) {
    this.host = host;
    this.preview = preview;
    this.actions = actions;
    this.preset = localStorage.getItem('snowcut.preset') || 'youtube';
    this.short = Number(localStorage.getItem('snowcut.short') || 1080);
    this.quality = localStorage.getItem('snowcut.quality') || 'high';
    this.running = false;
    this.format='mp4';
    this.extra = new Set(JSON.parse(localStorage.getItem('snowcut.extraShapes') || '[]'));
    window.snow.onExportProgress((d) => this.onProgress(d));
  }

  open() {
    if (this.running) {
      this.host.replaceChildren(this.veil);
      return;
    }
    const total = projectDuration(store.project);
    if (total <= 0) {
      toast('Add clips to the Film track before exporting.', 'error');
      return;
    }
    this.preview.pause();
    this.veil = el('div', { class: 'modal-veil', onclick: (e) => e.target === this.veil && !this.running && this.close() });
    this.modal = el('div', { class: 'modal wide' });
    this.veil.append(this.modal);
    this.host.replaceChildren(this.veil);
    const pr = PRESETS.find((x) => x.id === this.preset);
    if (pr && pr.aspect && pr.aspect !== store.project.aspect) {
      this.preset = PRESETS.find((x) => x.aspect === store.project.aspect)?.id || 'facebook';
    }
    this.renderSettings();
  }
  close() {
    this.host.replaceChildren();
  }

  choice(list, value, onPick, cls = '') {
    const wrap = el('div', { class: `choice ${cls}` });
    for (const o of list) {
      wrap.append(
        el(
          'button',
          {
            class: o.id === value ? 'active' : '',
            onclick: () => {
              for (const b of wrap.children) b.classList.remove('active');
              wrap.children[list.indexOf(o)].classList.add('active');
              onPick(o.id);
            },
          },
          el('b', {}, o.name),
          el('small', {}, o.sub)
        )
      );
    }
    return wrap;
  }

  settings() {
    const pr = PRESETS.find((x) => x.id === this.preset) || PRESETS[0];
    const short = pr.short || this.short;
    const quality = pr.quality || this.quality;
    const { W, H } = frameSize(store.project.aspect, short);
    return { pr, W, H, quality };
  }

  renderSettings() {
    const p = store.project;
    const total = projectDuration(p);
    const { pr, W, H } = this.settings();
    const slots = p.film.filter((c) => c.kind === 'slot').length;
    const warn = [];
    if (pr.aspect && pr.aspect !== p.aspect) {
      warn.push(
        el(
          'div',
          { class: 'warn' },
          el('span', {}, `This preset is ${ASPECTS[pr.aspect].short.toLowerCase()} but your project is ${ASPECTS[p.aspect].short.toLowerCase()}.`),
          el('button', {
            class: 'btn small primary',
            onclick: async () => {
              await this.actions.setAspect?.(pr.aspect);
              this.renderSettings();
            },
          }, `Switch project to ${pr.aspect}`)
        )
      );
    }
    if (slots) warn.push(el('div', { class: 'warn' }, `${slots} template slot(s) are still empty. They will export as black until you drop clips on them.`));
    const custom = pr.id === 'custom';
    this.modal.replaceChildren(
      el('header', {}, el('h3', {}, 'Export your film'), el('button', { class: 'btn icon ghost', html: icon('x', 16), onclick: () => this.close() })),
      el(
        'div',
        { class: 'body' },
        el(
          'div',
          { class: 'summary' },
          el('span', {}, 'Length ', el('b', {}, fmtTime(total))),
          el('span', {}, 'Format ', el('b', {}, ASPECTS[p.aspect].short)),
          el('span', {}, 'Size ', el('b', {}, `${W} x ${H}`)),
          el('span', {}, 'File ', el('b', {}, 'MP4'))
        ),
        ...warn,
        el('div', { class: 'label' }, 'Where is it going?'),
        this.choice(PRESETS, this.preset, (id) => {
          this.preset = id;
          localStorage.setItem('snowcut.preset', id);
          this.renderSettings();
        }, 'presets'),
        custom ? el('div', { class: 'label' }, 'Resolution (short side)') : null,
        custom
          ? this.choice(SIZES, this.short, (id) => {
              this.short = id;
              localStorage.setItem('snowcut.short', String(id));
              this.renderSettings();
            })
          : null,
        custom ? el('div', { class: 'label' }, 'Quality') : null,
        custom
          ? this.choice(['good', 'high', 'master'].map((id) => ({ id, ...QUALITY[id] })), this.quality, (id) => {
              this.quality = id;
              localStorage.setItem('snowcut.quality', id);
            })
          : null,
        el('div',{class:'label'},'Output format'),
        this.choice([{id:'mp4',name:'MP4',sub:'Video'},{id:'gif',name:'GIF',sub:'Animated, silent'},{id:'mp3',name:'MP3',sub:'Audio'},{id:'wav',name:'WAV',sub:'PCM audio'},{id:'flac',name:'FLAC',sub:'Lossless audio'}],this.format,id=>{this.format=id;}),
        el('div',{class:'label'},'Encoding engine'),
        this.choice([{id:'cpu',name:'CPU / software',sub:'Reliable H.264'},{id:'auto',name:'Auto hardware',sub:'Test GPU encoder; retry on CPU if needed'}],localStorage.getItem('snowcut.encoder')||'cpu',id=>localStorage.setItem('snowcut.encoder',id)),
        this.extraShapes(pr),
        el('div', { class: 'label' }, 'Frame rate'),
        this.choice(
          [
            { id: 24, name: '24 fps', sub: 'Cinematic' },
            { id: 30, name: '30 fps', sub: 'TV and web' },
            { id: 60, name: '60 fps', sub: 'Smooth action' },
          ],
          p.fps || 24,
          (id) => store.update((pp) => (pp.fps = id))
        )
      ),
      el('footer', {}, el('button', { class: 'btn', onclick: () => this.close() }, 'Cancel'), el('button', { class: 'btn primary', html: `${icon('export', 16)} Export...`, onclick: () => this.start() }))
    );
  }

  /** Extra versions in other shapes, made one after another (export queue). */
  extraShapes(pr) {
    const p = store.project;
    const main = pr.aspect || p.aspect;
    const opts = SHAPES.filter((x) => x.aspect !== main);
    const wrap = el('div', { class: 'extra-shapes' });
    for (const o of opts) {
      const i = el('input', { type: 'checkbox' });
      i.checked = this.extra.has(o.aspect);
      i.onchange = () => {
        if (i.checked) this.extra.add(o.aspect);
        else this.extra.delete(o.aspect);
        localStorage.setItem('snowcut.extraShapes', JSON.stringify([...this.extra]));
      };
      wrap.append(el('label', { class: 'check' }, i, el('span', {}, `${o.name} `, el('small', {}, o.sub))));
    }
    return el('div', {}, el('div', { class: 'label' }, 'Also make'), wrap, el('p', { class: 'hint' }, 'Each extra shape gets its own file, reframed on your subjects automatically. Your project is not changed.'));
  }

  async start() {
    const { pr, W, H, quality } = this.settings();
    const suffix = pr.id === 'custom' || pr.id === 'youtube' ? '' : ` (${pr.name.split(' ')[0]})`;
    const format=this.format;
    const outPath = await window.snow.pickExportPath(`${store.project.name}${suffix}`,format);
    if (!outPath) return;
    const main = pr.aspect || store.project.aspect;
    const queue = [{ name: pr.name, W, H, quality, aspect: null, outPath }];
    for (const o of SHAPES) {
      if (format!=='mp4'||o.aspect === main || !this.extra.has(o.aspect)) continue;
      const f = frameSize(o.aspect, 1080);
      queue.push({ name: o.name, W: f.W, H: f.H, quality: 'high', aspect: o.aspect, outPath: outPath.replace(/\.mp4$/i, '') + ` (${o.file}).mp4` });
    }
    this.running = true;
    this.outPath = outPath;
    this.bar = el('div');
    this.pct = el('span', {}, '0%');
    this.eta = el('span', {}, 'Getting ready...');
    this.which = el('p', { class: 'hint', style: { marginTop: 0 } }, `${pr.name} · ${W} x ${H}. You can keep working while this runs.`);
    this.modal.replaceChildren(
      el('header', {}, el('h3', {}, 'Exporting...')),
      el('div', { class: 'body' }, this.which, el('div', { class: 'progress' }, this.bar), el('div', { class: 'pstats' }, this.pct, this.eta)),
      el('footer', {}, el('button', { class: 'btn', onclick: () => ((this.cancelled = true), window.snow.cancelExport()) }, 'Cancel export'), el('button', { class: 'btn', onclick: () => this.close() }, 'Hide'))
    );
    let res;
    const done = [];
    this.cancelled = false;
    const t0 = performance.now();
    try {
      await prepareAssets((s) => (this.eta.textContent = s));
      await document.fonts.ready;
      for (let k = 0; k < queue.length; k++) {
        const q = queue[k];
        if (queue.length > 1) this.which.textContent = `Version ${k + 1} of ${queue.length}: ${q.name} · ${q.W} x ${q.H}`;
        this.eta.textContent = q.aspect ? 'Reframing for this shape...' : 'Preparing titles and looks...';
        if (q.aspect) await this.actions.reframeFor?.(q.aspect);
        const built = await buildJob({ W: q.W, H: q.H, quality: q.quality, outPath: q.outPath, aspect: q.aspect, customLut: this.preview.customLut, customLutPath: this.preview.customLutPath });
        this.eta.textContent = 'Starting...';
        built.job.output.format=format;
        res = await window.snow.startExport(built.job, built.files);
        if (!res.ok) break;
        done.push(res.path);
        if(format==='mp4')await this.writeCaptionFiles(res.path);
        if (this.cancelled) break;
      }
    } catch (e) {
      res = { ok: false, error: String(e.message || e).replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '') };
    }
    this.running = false;
    if (res?.ok) {
      res.all = done;
      res.seconds = (performance.now() - t0) / 1000;
      res.path = done[0];
      this.actions.onDone?.(done[0]);
    }
    if (!this.host.contains(this.veil)) this.host.replaceChildren(this.veil);
    if (res.ok) this.renderDone(res);
    else if (res.cancelled) {
      toast('Export cancelled');
      this.renderSettings();
    } else this.renderError(res.error || 'Unknown error', res.logPath);
  }

  onProgress({ progress, eta }) {
    if (!this.running || !this.bar) return;
    this.bar.style.width = `${(progress * 100).toFixed(1)}%`;
    this.pct.textContent = `${Math.round(progress * 100)}%`;
    this.eta.textContent = eta != null ? `About ${eta > 90 ? Math.ceil(eta / 60) + ' min' : Math.ceil(eta) + ' sec'} left` : 'Working...';
    this.actions.onProgress?.(progress);
  }

  /** Caption .srt files next to the video when captions are a separate file. */
  async writeCaptionFiles(videoPath) {
    const p = store.project;
    const mode = p.captions?.mode || 'burn';
    const caps = p.titles.filter((t) => t.caption);
    if (mode === 'burn' || !caps.length) return;
    const src = p.captions?.source || 'en';
    await window.snow.writeBeside(videoPath, `.${src}.srt`, toSrt(caps));
    for (const lang of Object.keys(caps[0].tr || {})) await window.snow.writeBeside(videoPath, `.${lang}.srt`, toSrt(caps.map((t) => ({ ...t, text: t.tr?.[lang] ?? t.text }))));
  }

  renderDone(res) {
    const name = (res.all && res.all.length > 1 ? `${res.all.length} videos: ` : '') + res.all.map((x) => x.split(/[\\/]/).pop()).join(', ');
    this.actions.onProgress?.(null);
    this.modal.replaceChildren(
      el('header', {}, el('h3', {}, 'Your film is ready'), el('button', { class: 'btn icon ghost', html: icon('x', 16), onclick: () => this.close() })),
      el('div', { class: 'body', style: { textAlign: 'center' } }, el('div', { class: 'done-icon', html: icon('check', 28) }), el('div', { style: { fontWeight: 600 } }, name), el('p', { class: 'hint' }, `Finished in ${fmtTime(res.seconds)}.`)),
      el('footer', {}, el('button', { class: 'btn', html: `${icon('folder', 15)} Show in folder`, onclick: () => window.snow.showInFolder(res.path) }), el('button', { class: 'btn primary', html: `${icon('play', 15)} Play`, onclick: () => window.snow.openPath(res.path) }))
    );
  }

  renderError(msg, logPath) {
    this.actions.onProgress?.(null);
    this.modal.replaceChildren(
      el('header', {}, el('h3', {}, 'Export did not finish'), el('button', { class: 'btn icon ghost', html: icon('x', 16), onclick: () => this.close() })),
      el('div', { class: 'body' }, el('p', {}, 'Something went wrong while rendering.'), el('div', { class: 'err' }, msg), logPath ? el('p', { class: 'hint' }, `Full log saved to ${logPath}`) : null),
      el('footer', {}, el('button', { class: 'btn', onclick: () => this.renderSettings() }, 'Back'), el('button', { class: 'btn', onclick: () => this.close() }, 'Close'))
    );
  }
}

/** Audio-only job for automatic captions (cheap: no titles or looks). */
export async function captionJob() {
  await prepareAssets();
  return buildJob({ W: 320, H: 180, light: true, outPath: 'unused.mp4' });
}
