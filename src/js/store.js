// Project state, undo history, selection and change notifications.
import { uid, toast } from './util.js';

import { EXTRA_TRANSITIONS } from './transition-pack.js';

export const TRANSITIONS = [
  { id: 'none', name: 'Cut' },
  { id: 'fade', name: 'Crossfade' },
  { id: 'black', name: 'Dip to black' },
  { id: 'white', name: 'Dip to white' },
  { id: 'wipe', name: 'Wipe' },
  { id: 'slide', name: 'Slide' },
  { id: 'circle', name: 'Circle reveal' },
  { id: 'zoom', name: 'Zoom punch' },
  { id: 'whip', name: 'Whip pan' },
  { id: 'glitch', name: 'Glitch' },
  { id: 'leak', name: 'Light leak' },
  { id: 'burn', name: 'Film burn' },
  ...EXTRA_TRANSITIONS,
];

export const ASPECTS = {
  '16:9': { name: 'Widescreen 16:9', short: 'Widescreen', w: 16, h: 9 },
  '9:16': { name: 'Vertical 9:16 (Shorts, Reels, TikTok)', short: 'Vertical', w: 9, h: 16 },
  '1:1': { name: 'Square 1:1', short: 'Square', w: 1, h: 1 },
  '4:5': { name: 'Portrait 4:5 (Instagram feed)', short: 'Portrait', w: 4, h: 5 },
  '4:3': {name:'Classic 4:3',short:'Classic',w:4,h:3},
  '21:9':{name:'Ultrawide 21:9',short:'Ultrawide',w:21,h:9},
  '2:3':{name:'Portrait 2:3',short:'Portrait',w:2,h:3},
};

export function registerAspect(value){
  const m=/^(\d{1,3}):(\d{1,3})$/.exec(String(value));if(!m)return null;
  const w=+m[1],h=+m[2];if(w<1||h<1||w/h>3||h/w>3)return null;
  const gcd=(a,b)=>b?gcd(b,a%b):a,g=gcd(w,h),id=(w/g)+':'+(h/g);
  if(!ASPECTS[id])ASPECTS[id]={name:'Custom '+id,short:'Custom',w:w/g,h:h/g};
  return id;
}
/** Output size for an aspect, with the short side = `short` pixels. */
export function frameSize(aspect, short = 1080) {
  const a = ASPECTS[aspect] || ASPECTS[registerAspect(aspect)] || ASPECTS['16:9'];
  const even = (v) => 2 * Math.round(v / 2);
  if (a.w >= a.h) return { W: even((short * a.w) / a.h), H: short };
  return { W: short, H: even((short * a.h) / a.w) };
}

export const MOTIONS = [
  { id: 'none', name: 'None' },
  { id: 'in', name: 'Zoom in' },
  { id: 'out', name: 'Zoom out' },
  { id: 'left', name: 'Pan left' },
  { id: 'right', name: 'Pan right' },
  { id: 'up', name: 'Pan up' },
  { id: 'down', name: 'Pan down' },
];

export const TITLE_ANIMS = [
  { id: 'fade', name: 'Fade' },
  { id: 'rise', name: 'Rise up' },
  { id: 'slide', name: 'Slide in' },
  { id: 'right', name: 'Slide from right' },
  { id: 'bounce', name: 'Bounce in' },
  { id: 'drift', name: 'Drift' },
  { id: 'type', name: 'Type on' },
  { id: 'none', name: 'None' },
];

export const NO_COLOR = { exposure: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0 };

export function newProject() {
  return {
    version: 3,
    name: 'My Film',
    fps: 24,
    aspect: '16:9',
    look: {
      preset: 'none',
      intensity: 1,
      exposure: 0,
      contrast: 0,
      saturation: 0,
      warmth: 0,
      tint: 0,
      grain: 0.15,
      vignette: 0.2,
      letterbox: 'none',
      lutPath: null,
      lutName: null,
    },
    audio: { duck: true, duckAmount: 0.6, clean: 'medium', loudness: -14, clipVolume: 1, voiceVolume: 1, musicVolume: 1, sfxVolume: 1 },
    captions: { mode: 'burn', lang: '' },
    watermark: { mediaId: null, corner: 'br', size: 0.12, opacity: 0.85, margin: 0.035 },
    fadeIn: 1,
    fadeOut: 1.5,
    film: [],
    overlay: [],
    titles: [],
    voice: [],
    music: [],
    sfx: [],
    blur: [],
    markers: [],
    trackSettings: {},
  };
}

// ------------------------------------------------------------------ speed
const isRamp = (c) => c.ramp && c.ramp.from > 0 && c.ramp.to > 0 && Math.abs(c.ramp.from - c.ramp.to) > 1e-3;
export const srcDur = (c) => Math.max(0.05, (c.out ?? 0) - (c.in ?? 0));

/** Seconds of timeline a clip occupies (after speed changes). */
export function clipDur(c) {
  if (c.kind !== 'video') return Math.max(0.05, c.dur || 0);
  const D = srcDur(c);
  if (isRamp(c)) {
    const { from: s0, to: s1 } = c.ramp;
    return Math.max(0.05, (D * Math.log(s1 / s0)) / (s1 - s0));
  }
  return Math.max(0.05, D / (c.speed || 1));
}
/** Source seconds (from c.in) shown at local time t of a clip. */
export function localToSrc(c, t) {
  if (c.kind !== 'video') return t;
  if (isRamp(c)) {
    const D = srcDur(c);
    const s0 = c.ramp.from;
    const k = (c.ramp.to - s0) / D;
    return (s0 * (Math.exp(k * t) - 1)) / k;
  }
  return t * (c.speed || 1);
}
export function srcToLocal(c, s) {
  if (c.kind !== 'video') return s;
  if (isRamp(c)) {
    const D = srcDur(c);
    const s0 = c.ramp.from;
    const k = (c.ramp.to - s0) / D;
    return Math.log((s0 + k * s) / s0) / k;
  }
  return s / (c.speed || 1);
}
/** Instant playback speed at local time t. */
export function speedAt(c, t) {
  if (c.kind !== 'video') return 1;
  if (isRamp(c)) {
    const src = localToSrc(c, t);
    return c.ramp.from + (c.ramp.to - c.ramp.from) * (src / srcDur(c));
  }
  return c.speed || 1;
}
export const clipIsRamped = isRamp;

export const aDur = (c) => Math.max(0.05, c.out - c.in);
export const ovDur = o => clipDur(o);
export function projectDuration(p) {
  let end = filmTiming(p.film || []).total;
  for (const track of ['overlay','titles','blur','voice','music','sfx']) for (const item of p[track] || []) {
    const d = track === 'overlay' ? ovDur(item) : track === 'titles' || track === 'blur' ? item.dur : aDur(item);
    end = Math.max(end, (item.start || 0) + d);
  }
  return end;
}
export function trackSettings(p, track) { return p.trackSettings?.[track === 'transition' ? 'film' : track] || {}; }
export const trackLocked=(p,track)=>!!trackSettings(p,track).locked;
export const trackHidden=(p,track)=>!!trackSettings(p,track).hidden;
export function audioEnabled(p, track, clip) {
  const audioTracks = ['film','overlay','voice','music','sfx'];
  if (clip?.muted || trackSettings(p,track).mute) return false;
  const solo = audioTracks.some(k => trackSettings(p,k).solo || (p[k] || []).some(x => x.solo));
  return !solo || !!trackSettings(p,track).solo || !!clip?.solo;
}
export function mixerFx(c) {
  const eq = c.eq || {};
  const stages = [['lowshelf',120,'low'],['peaking',1200,'mid'],['highshelf',8000,'high']]
    .filter(([, ,k]) => Number(eq[k])).map(([type,f,k]) => ({type,f,q:1,g:Math.max(-12,Math.min(12,Number(eq[k])))}));
  if (c.compress) stages.push({type:'comp',threshold:-18,ratio:3,attack:0.02,release:0.2,makeup:0});
  return stages;
}
export function stackRows(items, duration) {
  const ends = [], rows = new Map();
  for (const item of [...items].sort((a,b) => a.start-b.start)) {
    let row = ends.findIndex(end => end <= item.start + 0.000001);
    if (row < 0) row = ends.length;
    ends[row] = item.start + duration(item);
    rows.set(item.id, row);
  }
  return { rows, count: Math.max(1, ends.length) };
}

/** Gain of a volume envelope at local time t (1 if none). */
export function envAt(env, t) {
  if (!env || !env.length) return 1;
  const pts = [...env].sort((a, b) => a.t - b.t);
  if (t <= pts[0].t) return pts[0].v;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (t < b.t) return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1e-4, b.t - a.t);
  }
  return pts[pts.length - 1].v;
}

/** Same math as shared/render-plan.js sequenceTiming. */
export function filmTiming(film) {
  const items = [];
  let len = 0;
  film.forEach((c, i) => {
    const dur = clipDur(c);
    let tdur = 0;
    let type = 'none';
    const t = c.transition;
    if (i > 0 && t && t.type && t.type !== 'none') {
      const max = Math.min(clipDur(film[i - 1]), dur) * 0.45;
      tdur = Math.max(0.1, Math.min(Number(t.dur) || 1, max));
      type = t.type;
    }
    const start = i === 0 ? 0 : len - tdur;
    items.push({ clip: c, index: i, start, end: start + dur, dur, tdur, ttype: type });
    len = start + dur;
  });
  return { items, total: len };
}

// ------------------------------------------------------------------ store
const listeners = new Set();
const HISTORY_LIMIT = 120;
export const TRACK_LISTS = ['film', 'overlay', 'titles', 'voice', 'music', 'sfx', 'blur'];

export const store = {
  project: newProject(),
  media: [],
  selection: null, // { track, id }
  multi: new Set(), // extra selected items as "track:id"
  filePath: null,
  dirty: false,
  undoStack: [],
  redoStack: [],
  clipboard: null,
  _lastMerge: null,
  _lastMergeAt: 0,

  on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  emit(detail = {}) {
    for (const fn of listeners) fn(detail);
  },

  snapshot() {
    return JSON.stringify(this.project);
  },

  update(fn, opts = {}) {
    const now = performance.now();
    const before=this.snapshot();
    const protectedTracks=TRACK_LISTS.filter(k=>trackLocked(this.project,k));
    fn(this.project);
    if(protectedTracks.length){
      const old=JSON.parse(before);
      if(protectedTracks.some(k=>JSON.stringify(this.project[k])!==JSON.stringify(old[k]))){
        this.project=old;this.validateSelection();toast('Unlock the affected track before editing it.','error');this.emit({kind:'edit'});return false;
      }
    }
    if(before===this.snapshot())return true;
    const merging = opts.merge && opts.merge === this._lastMerge && now - this._lastMergeAt < 800;
    if (opts.history !== false && !merging) {
      this.undoStack.push(before);
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
    }
    this._lastMerge = opts.merge || null;
    this._lastMergeAt = now;
    this.setDirty(true);
    this.emit({ source: opts.source || null, kind: opts.kind || 'edit' });
    return true;
  },

  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this._lastMerge = null;
  },
  dropCheckpointIfUnchanged() {
    if (this.undoStack.length && this.undoStack[this.undoStack.length - 1] === this.snapshot()) this.undoStack.pop();
  },

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    this.project = migrate(JSON.parse(this.undoStack.pop()));
    this._lastMerge = null;
    this.validateSelection();
    this.setDirty(true);
    this.emit({ kind: 'history' });
    return true;
  },
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    this.project = migrate(JSON.parse(this.redoStack.pop()));
    this._lastMerge = null;
    this.validateSelection();
    this.setDirty(true);
    this.emit({ kind: 'history' });
    return true;
  },

  select(sel, mode = 'replace') {
    if (mode === 'toggle' && sel) {
      const key = `${sel.track}:${sel.id}`;
      if (this.selection && `${this.selection.track}:${this.selection.id}` === key) {
        // demote primary
        const next = [...this.multi][0];
        this.multi.delete(next);
        this.selection = next ? { track: next.split(':')[0], id: next.split(':').slice(1).join(':') } : null;
      } else if (this.multi.has(key)) this.multi.delete(key);
      else {
        if (this.selection) this.multi.add(`${this.selection.track}:${this.selection.id}`);
        this.selection = sel;
      }
    } else if (mode === 'add' && sel) {
      if (this.selection) this.multi.add(`${this.selection.track}:${this.selection.id}`);
      this.selection = sel;
    } else {
      this.selection = sel;
      this.multi.clear();
    }
    this.emit({ kind: 'selection' });
  },
  /** Every selected item as {track, id}. */
  selectedAll() {
    const out = [];
    if (this.selection && this.selection.track !== 'transition') out.push(this.selection);
    for (const k of this.multi) {
      const i = k.indexOf(':');
      out.push({ track: k.slice(0, i), id: k.slice(i + 1) });
    }
    return out.filter((s) => this.findItem(s.track, s.id));
  },
  isSelected(track, id) {
    return (this.selection && this.selection.track === track && this.selection.id === id) || this.multi.has(`${track}:${id}`);
  },
  validateSelection() {
    for (const k of [...this.multi]) {
      const i = k.indexOf(':');
      if (!this.findItem(k.slice(0, i), k.slice(i + 1))) this.multi.delete(k);
    }
    if (!this.selection) return;
    if (!this.findItem(this.selection.track === 'transition' ? 'film' : this.selection.track, this.selection.id)) this.selection = null;
  },

  findItem(track, id) {
    if (track === 'transition') track = 'film';
    const list = this.project[track];
    return Array.isArray(list) ? list.find((x) => x.id === id) : null;
  },
  selected() {
    if (!this.selection) return null;
    return this.findItem(this.selection.track, this.selection.id);
  },
  mediaById(id) {
    return this.media.find((m) => m.id === id) || null;
  },

  setDirty(d) {
    if (this.dirty === d) return;
    this.dirty = d;
    window.snow?.setDirty(d);
    this.updateTitle();
  },
  updateTitle() {
    const name = this.project.name || 'Untitled';
    window.snow?.setTitle(`${this.dirty ? '• ' : ''}${name} - SnowCut Studio`);
  },

  load(project, media, filePath) {
    this.project = migrate(project);
    this.media = media;
    this.filePath = filePath || null;
    this.selection = null;
    this.multi.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = true;
    this.setDirty(false);
    this.emit({ kind: 'load' });
  },

  serialize() {
    const dir = this.filePath ? this.filePath.replace(/[\\/][^\\/]*$/, '') : null;
    return JSON.stringify(
      {
        app: 'SnowCut Studio',
        version: 3,
        project: this.project,
        media: this.media.map(({ id, path, name, kind, duration, width, height, hasAudio, beats, bpm, hdr, words, sfx, alpha }) => ({
          id,
          path,
          rel: dir ? relPath(dir, path) : null,
          name,
          kind,
          duration,
          width,
          height,
          hasAudio,
          beats,
          bpm,
          hdr,
          words,
          sfx,
          alpha: !!alpha,
        })),
      },
      null,
      1
    );
  },
};

function relPath(fromDir, to) {
  const norm = (p) => p.replace(/\\/g, '/');
  const a = norm(fromDir).split('/').filter(Boolean);
  const b = norm(to).split('/').filter(Boolean);
  if (!a.length || !b.length || a[0].toLowerCase() !== b[0].toLowerCase()) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

/** Fills in fields added after v1 so old projects keep working. */
export function migrate(p) {
  const base = newProject();
  const out = Object.assign(base, p);
  out.look = Object.assign(newProject().look, p.look || {});
  out.audio = Object.assign(newProject().audio, p.audio || {});
  out.watermark = Object.assign(newProject().watermark, p.watermark || {});
  out.captions = Object.assign(newProject().captions, p.captions || {});
  for (const k of [...TRACK_LISTS, 'markers']) if (!Array.isArray(out[k])) out[k] = [];
  if (!out.trackSettings || typeof out.trackSettings !== 'object' || Array.isArray(out.trackSettings)) out.trackSettings = {};
  if (!ASPECTS[out.aspect]) out.aspect = registerAspect(out.aspect)||'16:9';
  return out;
}

// ------------------------------------------------------------------ factories
export function makeFilmClip(media) {
  const base = {
    id: uid('c'),
    mediaId: media.id,
    in: 0,
    fit: 'fill',
    frame: { x: 0.5, y: 0.5, zoom: 1 },
    volume: 1,
    muted: false,
    speed: 1,
    ramp: null,
    motion: { type: 'none', amount: 0.15 },
    color: { ...NO_COLOR },
    stabilize: false,
    transition: { type: 'none', dur: 1 },
  };
  if (media.kind === 'image') return { ...base, kind: 'image', dur: 4, motion: { type: 'in', amount: 0.12 } };
  return { ...base, kind: 'video', out: media.duration || 5 };
}

/** Put real media into a template slot, keeping its timing and transition. */
export function fillSlot(slot, media) {
  const c = makeFilmClip(media);
  c.id = slot.id;
  c.transition = slot.transition || c.transition;
  if (media.kind === 'image') {
    c.dur = slot.dur;
    if (slot.motion) c.motion = { ...slot.motion };
  } else {
    c.out = Math.min(media.duration || slot.dur, c.in + slot.dur);
    if (slot.speed) c.speed = slot.speed;
  }
  return c;
}

export function makeTitleCard(style = 'epic') {
  return {
    id: uid('c'),
    kind: 'title',
    mediaId: null,
    in: 0,
    dur: 4,
    fit: 'fill',
    transition: { type: 'black', dur: 1 },
    title: { text: 'YOUR TITLE', sub: 'A SnowCut film', style, color: '#f3ead7', size: 1, bg: '#0b0d10', anim: 'fade' },
  };
}

export function makeSlot(label, dur = 3, extra = {}) {
  return { id: uid('c'), kind: 'slot', mediaId: null, dur, label, transition: { type: 'none', dur: 0.5 }, ...extra };
}

export function makeAudioClip(media, start) {
  return { id: uid('a'), mediaId: media.id, start: Math.max(0, start || 0), in: 0, out: media.duration || 10, volume: 1, fadeIn: 0.5, fadeOut: 1, env: [] };
}

export function makeOverlay(media, start, mode = 'pip') {
  const o = {
    id: uid('o'),
    mediaId: media.id,
    kind: media.kind === 'image' ? 'image' : 'video',
    start: Math.max(0, start || 0),
    in: 0,
    mode,
    speed: 1,
    fit: 'fill',
    frame: { x: 0.5, y: 0.5, zoom: 1 },
    pip: { x: 0.64, y: 0.06, w: 0.32 },
    border: { w: 0.004, color: '#ffffff' },
    opacity: 1,
    fadeIn: 0.3,
    fadeOut: 0.3,
    volume: 0,
    color: { ...NO_COLOR },
  };
  if (o.kind === 'image') o.dur = 4;
  else o.out = mode === 'full' ? (media.duration || 5) : Math.min(media.duration || 5, 8);
  return o;
}

export function makeTitle(style, start) {
  const presets = {
    epic: { text: 'THE MISSION', sub: 'BASED ON A TRUE STORY' },
    modern: { text: 'CHAPTER ONE', sub: 'The beginning' },
    elegant: { text: 'A Day to Remember', sub: 'SUMMER 2026' },
    lower: { text: 'Name Here', sub: 'TITLE OR ROLE' },
    chapter: { text: 'The Journey', sub: 'PART I' },
    caption: { text: 'Your caption text goes here', sub: '' },
    shorts: { text: 'BIG BOLD CAPTION', sub: '' },
    credits: { text: 'Directed by: Your Name\nEdited by: Your Name\n\nMusic: Song Title\n\nSpecial thanks\nEveryone who helped', sub: 'THE END' },
  };
  const p = presets[style] || presets.epic;
  const anim = style === 'lower' ? 'slide' : style === 'caption' || style === 'shorts' ? 'none' : style === 'credits' ? 'credits' : 'fade';
  return {
    id: uid('t'),
    start: Math.max(0, start || 0),
    dur: style === 'caption' || style === 'shorts' ? 3 : style === 'credits' ? 12 : 4,
    text: p.text,
    sub: p.sub,
    style,
    color: style === 'epic' ? '#f3ead7' : style === 'shorts' ? '#ffe14d' : '#ffffff',
    size: 1,
    fade: style === 'caption' || style === 'shorts' ? 0.1 : 0.6,
    anim,
  };
}

export function makeMarker(t, label = '') {
  return { id: uid('k'), t, label };
}

/** Privacy blur box: size and tracked center points are fractions of the frame. */
export function makeBlur(start, style = 'blur') {
  return { id: uid('b'), start: Math.max(0, start || 0), dur: 4, w: 0.2, h: 0.26, style, strength: 0.7, shape: style === 'black' ? 'rect' : 'ellipse', pts: [{ t: 0, x: 0.5, y: 0.45 }], label: '' };
}
export function makeSfxClip(media, start) {
  return { id: uid('s'), mediaId: media.id, start: Math.max(0, start || 0), in: 0, out: media.duration || 1, volume: 1, fadeIn: 0, fadeOut: 0, env: [] };
}
