import { store, newProject, filmTiming, projectDuration, registerAspect, trackLocked, localToSrc, aDur, ovDur, ASPECTS, frameSize, makeMarker, makeAudioClip, makeFilmClip, makeOverlay, clipDur, srcDur } from './store.js';
import { Preview } from './preview.js';
import { Timeline } from './timeline.js';
import { Library } from './library.js';
import { Inspector } from './inspector.js';
import { ExportDialog } from './exporter.js';
import { TEMPLATES, TEMPLATE_CATEGORIES, templateMeta } from './templates.js';
import { autoReframe } from './reframe.js';
import { matchColor } from './looks.js';
import { toSrt } from './captions.js';
import { $, el, icon, fmtTime, toast, uid, isTyping, debounce, clamp } from './util.js';
import { shiftKeys } from './keys.js';
import { syncMic } from './smart.js';
import { Scopes } from './scopes.js';
import { StageEditor } from './stageedit.js';
import {installWorkspace} from './workspace-ui.js';
import {djStudio} from './dj-studio.js';
import {mashupStudio} from './mashup-studio.js';
import {stemStudio} from './stem-studio.js';
import {assetsDialog,kineticDialog,captureDialog,tutorialDialog,visualLibraryDialog,motionLibraryDialog,transitionLibraryDialog} from './offline-studios.js';
import { soundLibrary, recordVoiceover, chaptersDialog, thumbnailMaker, publishDialog, brandKitDialog, applyBrandKit, loadBrandFonts, lastExport } from './v3ui.js';

// Fonts must be ready before any title is drawn.
await Promise.all(
  ['300 12px Inter', '400 12px Inter', '500 12px Inter', '600 12px Inter', '700 12px Inter', '400 12px Cinzel', '700 12px Cinzel', '400 12px "Bebas Neue"', '400 12px "Playfair Display"', '700 12px "Playfair Display"', 'italic 400 12px "Playfair Display"'].map((f) =>
    document.fonts.load(f).catch(() => null)
  )
);

const preview = new Preview($('#stage'));
let library;
let timeline;
let inspector;
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '');

// ------------------------------------------------------------------ modal helpers
let activeModalClose=null;
function modal({ title, body, buttons, width, cls }) {
  return new Promise((resolve) => {
    const host = $('#modalHost');
    activeModalClose?.(null);
    const close = (v) => {
      if(activeModalClose===close){activeModalClose=null;host.replaceChildren();}
      resolve(v);
    };
    activeModalClose=close;
    const m = el(
      'div',
      { class: `modal ${cls || ''}`, role:'dialog','aria-modal':'true','aria-label':title, style: width ? { width: `${width}px` } : {} },
      el('header', {}, el('h3', {}, title), el('button', { class: 'btn icon ghost', html: icon('x', 16), onclick: () => close(null) })),
      el('div', { class: 'body' }, typeof body === 'function' ? body(close) : body),
      buttons?.length ? el('footer', {}, ...buttons.map((b) => el('button', { class: `btn${b.primary ? ' primary' : ''}`, onclick: () => close(b.value) }, b.label))) : null
    );
    const veil = el('div', { class: 'modal-veil', onclick: (e) => e.target === veil && close(null) }, m);
    host.replaceChildren(veil);
  });
}

async function confirmDiscard() {
  if (!store.dirty) return true;
  const r = await modal({
    title: 'Save your changes?',
    body: el('p', {}, 'Your project has unsaved changes.'),
    buttons: [
      { label: 'Cancel', value: 'cancel' },
      { label: "Don't save", value: 'discard' },
      { label: 'Save', value: 'save', primary: true },
    ],
  });
  if (r === 'save') return !!(await save());
  return r === 'discard';
}

function menu(x, y, items) {
  const host = $('#menuHost');
  const m = el('div', { class: 'menu' });
  for (const it of items) {
    if (it === '-') {
      m.append(el('hr'));
      continue;
    }
    if (!it) continue;
    m.append(
      el(
        'button',
        {
          onclick: () => {
            host.replaceChildren();
            it.run();
          },
          disabled: it.disabled,
        },
        el('span', { html: it.icon ? icon(it.icon, 15) : '' }),
        it.label,
        it.key ? el('kbd', {}, it.key) : null
      )
    );
  }
  host.replaceChildren(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  setTimeout(() => window.addEventListener('pointerdown', (e) => !m.contains(e.target) && host.replaceChildren(), { once: true }), 0);
}

async function prompt(title, value = '', placeholder = '') {
  let input;
  const r = await modal({
    title,
    body: () => {
      input = el('input', { class: 'field', value, placeholder });
      setTimeout(() => (input.focus(), input.select()), 30);
      input.addEventListener('keydown', (e) => e.key === 'Enter' && $('#modalHost .btn.primary')?.click());
      return input;
    },
    buttons: [
      { label: 'Cancel', value: null },
      { label: 'OK', value: 'ok', primary: true },
    ],
  });
  return r === 'ok' ? input.value : null;
}

// ------------------------------------------------------------------ editing actions
function split() {
  const t = preview.time;
  const p = store.project;
  const sel = store.selection;
  if(sel && trackLocked(p,sel.track))return toast('Track is locked.','error');
  const done = (track, id) => {
    store.select({ track, id });
    toast('Split');
  };
  if (sel && ['voice', 'music', 'sfx'].includes(sel.track)) {
    const c = store.findItem(sel.track, sel.id);
    if (c && t > c.start + 0.1 && t < c.start + aDur(c) - 0.1) {
      const nid = uid('a');
      store.update((pr) => {
        const a = pr[sel.track].find((x) => x.id === c.id);
        const local = t - a.start;
        const env = a.env || [];
        const b = { ...a, id: nid, start: t, in: a.in + local, fadeIn: 0, env: env.filter((e) => e.t >= local).map((e) => ({ ...e, t: e.t - local })) };
        a.out = a.in + local;
        a.fadeOut = 0;
        a.env = env.filter((e) => e.t <= local);
        pr[sel.track].push(b);
      });
      return done(sel.track, nid);
    }
  }
  if (sel && (sel.track === 'titles' || sel.track === 'overlay' || sel.track === 'blur')) {
    const c = store.findItem(sel.track, sel.id);
    if(c?.ramp)return toast('Turn off the speed ramp before splitting.','error');
    const d = sel.track === 'overlay' ? c && ovDur(c) : c?.dur;
    if (c && t > c.start + 0.1 && t < c.start + d - 0.1) {
      const nid = uid(sel.track === 'titles' ? 't' : sel.track === 'blur' ? 'b' : 'o');
      store.update((pr) => {
        const a = pr[sel.track].find((x) => x.id === c.id);
        const local = t - a.start;
        const b = { ...JSON.parse(JSON.stringify(a)), id: nid, start: t };
        if (sel.track === 'titles' || sel.track === 'blur' || a.kind === 'image') {
          b.dur = a.dur - local;
          a.dur = local;
        } else {
          const offset = local * (a.speed || 1);
          b.in = a.in + offset;
          a.out = a.in + offset;
        }
        if (sel.track === 'blur' && a.pts) {
          const at = blurPosAtLocal(a, local);
          b.pts = [{ t: 0, ...at }, ...a.pts.filter((q) => q.t > local).map((q) => ({ ...q, t: q.t - local }))];
          a.pts = [...a.pts.filter((q) => q.t < local), { t: local, ...at }];
        }
        if (sel.track === 'overlay') shiftKeys(b, local);
        pr[sel.track].push(b);
      });
      return done(sel.track, nid);
    }
  }
  const items = filmTiming(p.film).items;
  let it = null;
  if (sel && sel.track === 'film') it = items.find((x) => x.clip.id === sel.id && t > x.start && t < x.end);
  if (!it) it = [...items].reverse().find((x) => t > x.start && t < x.end);
  if (!it) return toast('Move the playhead over a clip to split it');
  if(trackLocked(p,'film'))return toast('Track is locked.','error');
  if (it.clip.ramp) return toast('Clips with a speed ramp cannot be split. Turn the ramp off first.');
  const local = t - it.start;
  if (local < 0.1 || local > it.dur - 0.1) return toast('Too close to the edge of the clip');
  const nid = uid('c');
  store.update((pr) => {
    const a = pr.film.find((x) => x.id === it.clip.id);
    const b = JSON.parse(JSON.stringify(a));
    b.id = nid;
    b.transition = { type: 'none', dur: a.transition?.dur || 1 };
    if (a.kind === 'video') {
      b.in = a.in + local * (a.speed || 1);
      a.out = b.in;
    } else {
      b.dur = a.dur - local;
      a.dur = local;
    }
    shiftKeys(b, local);
    pr.film.splice(pr.film.indexOf(a) + 1, 0, b);
  });
  done('film', nid);
}

function deleteSelected() {
  const sel = store.selection;
  if (sel?.track === 'transition') {
    store.update((p) => {
      const c = p.film.find((x) => x.id === sel.id);
      if (c) c.transition = { type: 'none', dur: c.transition?.dur || 1 };
    });
    return;
  }
  const all = store.selectedAll();
  if (!all.length) return;
  if(all.some(s=>trackLocked(store.project,s.track)))return toast('Unlock the affected tracks before deleting.','error');
  store.update((p) => {
    for (const s of all) {
      const i = p[s.track].findIndex((x) => x.id === s.id);
      if (i >= 0) p[s.track].splice(i, 1);
    }
    if (p.film[0]) p.film[0].transition = { type: 'none', dur: 1 };
  });
  store.select(null);
  preview.seek(Math.min(preview.time, projectDuration(store.project)));
}

function duplicate() {
  const sel = store.selection;
  const c = store.selected();
  if (!sel || !c || sel.track === 'transition' || sel.track === 'markers') return;
  if(trackLocked(store.project,sel.track))return toast('Track is locked.','error');
  const copy = JSON.parse(JSON.stringify(c));
  copy.id = uid(sel.track[0]);delete copy.groupId;
  store.update((p) => {
    const list = p[sel.track];
    if (sel.track === 'film') list.splice(list.indexOf(list.find((x) => x.id === c.id)) + 1, 0, copy);
    else {
      copy.start = c.start + (sel.track === 'titles' || sel.track === 'blur' ? c.dur : sel.track === 'overlay' ? ovDur(c) : aDur(c));
      list.push(copy);
    }
  });
  store.select({ track: sel.track, id: copy.id });
}

function copySelection() {
  const all = store.selectedAll().filter((s) => s.track !== 'markers');
  if (!all.length) return;
  const items = all.map((s) => ({ track: s.track, item: JSON.parse(JSON.stringify(store.findItem(s.track, s.id))) }));
  const starts = items.filter((x) => x.track !== 'film').map((x) => x.item.start);
  store.clipboard = { items, base: starts.length ? Math.min(...starts) : 0 };
  toast(`Copied ${items.length} item(s)`);
}
function paste() {
  const cb = store.clipboard;
  if (!cb) return;
  if(cb.items.some(x=>trackLocked(store.project,x.track)))return toast('Unlock the affected tracks before pasting.','error');
  const t = preview.time;
  const fresh = [];
  store.update((p) => {
    const items = filmTiming(p.film).items;
    const under = items.find((it) => t >= it.start && t < it.end);
    let at = under ? under.index + 1 : p.film.length;
    for (const { track, item } of cb.items) {
      const c = JSON.parse(JSON.stringify(item));
      c.id = uid(track[0]);delete c.groupId;
      if (track === 'film') p.film.splice(at++, 0, c);
      else {
        c.start = t + (item.start - cb.base);
        p[track].push(c);
      }
      fresh.push({ track, id: c.id });
    }
  });
  store.select(fresh[0]);
  for (const f of fresh.slice(1)) store.multi.add(`${f.track}:${f.id}`);
  store.emit({ kind: 'selection' });
}

function addMarker() {
  const k = makeMarker(preview.time);
  store.update((p) => p.markers.push(k));
  toast('Marker added (double-click it to name it)');
}
async function renameMarker(id) {
  const k = store.project.markers.find((x) => x.id === id);
  if (!k) return;
  const name = await prompt('Name this marker', k.label || '', 'For example: Big reveal');
  if (name != null) store.update((p) => (p.markers.find((x) => x.id === id).label = name.trim()));
}
function jumpMarker(dir) {
  const ts = [...store.project.markers.map((k) => k.t), 0, projectDuration(store.project)].sort((a, b) => a - b);
  const now = preview.time;
  const next = dir > 0 ? ts.find((t) => t > now + 0.01) : [...ts].reverse().find((t) => t < now - 0.01);
  if (next != null) preview.seek(next);
}

// ------------------------------------------------------------------ smart actions
async function analyzeBeats(m) {
  if (!m || m.beats || m.beatsPending) return;
  m.beatsPending = true;
  try {
    const r = await window.snow.beats(m.path);
    m.beats = r.beats;
    m.bpm = r.bpm;
    store.emit({ kind: 'media' });
  } catch {
    m.beats = null;
  } finally {
    m.beatsPending = false;
  }
}

function cutToBeat(every = 1) {
  const beats = timeline.beatTimes().sort((a, b) => a - b);
  if (beats.length < 2) return toast('Add music with a clear beat first.', 'error');
  const grid = beats.filter((_, i) => i % every === 0);
  let changed = 0;
  store.update((p) => {
    for (let i = 0; i < p.film.length - 1; i++) {
      const items = filmTiming(p.film).items;
      const cut = items[i + 1].start;
      const prevCut = items[i].start;
      let best = null;
      for (const b of grid) {
        if (b - prevCut < 0.6) continue;
        if (best === null || Math.abs(b - cut) < Math.abs(best - cut)) best = b;
      }
      if (best === null || Math.abs(best - cut) < 0.005) continue;
      const c = p.film[i];
      const delta = best - cut;
      if (c.kind === 'video') {
        const m = store.mediaById(c.mediaId);
        const sp = c.ramp ? 1 : c.speed || 1;
        const maxOut = m?.duration || c.out;
        const want = c.out + delta * sp;
        if (want > maxOut + 1e-3) continue;
        c.out = Math.max(c.in + 0.2, want);
      } else c.dur = Math.max(0.5, c.dur + delta);
      changed++;
    }
  });
  toast(changed ? `Moved ${changed} cut(s) onto the beat` : 'Your cuts already land on the beat', 'ok');
}

async function reframeClip(id, quiet = false) {
  const track = store.findItem('film', id) ? 'film' : 'overlay';
  const c = store.findItem(track, id);
  if (!c || !c.mediaId) return;
  const m = store.mediaById(c.mediaId);
  if (!m || !m.width) return;
  try {
    const pos = await autoReframe(m, c, store.project.aspect);
    store.update((p) => {
      const it = p[track].find((x) => x.id === id);
      if (it) it.frame = { ...(it.frame || { zoom: 1 }), x: pos.x, y: pos.y };
    });
    if (!quiet) toast('Reframed on the subject', 'ok');
  } catch (e) {
    if (!quiet) toast(cleanErr(e), 'error');
  }
}

/** New film clips: in vertical/square projects, wide shots get reframed automatically. */
function afterFilmAdd(id) {
  const c = store.findItem('film', id);
  const m = c && store.mediaById(c.mediaId);
  if (!m || !m.width) return;
  const { W, H } = frameSize(store.project.aspect);
  if (Math.abs(m.width / m.height - W / H) > 0.15 && (c.fit || 'fill') === 'fill') reframeClip(id, true);
}

async function setAspect(aspect) {
  if (aspect === store.project.aspect) return;
  store.update((p) => {
    p.aspect = aspect;
    if (aspect !== '16:9') p.look.letterbox = 'none';
  });
  preview.layout();
  preview.releaseAll();
  const fill = store.project.film.filter((c) => (c.kind === 'video' || c.kind === 'image') && (c.fit || 'fill') === 'fill');
  if (fill.length) {
    toast(`Switched to ${ASPECTS[aspect].short}. Reframing ${fill.length} clip(s) on their subjects...`);
    for (const c of fill) await reframeClip(c.id, true);
    toast('Reframing done. Fine-tune any clip on the Clip tab.', 'ok');
  }
}

async function matchColorAction(targetIds, refId) {
  const ref = store.findItem('film', refId);
  const rm = ref && store.mediaById(ref.mediaId);
  if (!rm || !targetIds.length) return;
  const say = (t) => document.querySelectorAll('[data-task="match"]').forEach((n) => (n.textContent = t));
  try {
    say('Reading the reference clip...');
    const refStats = await window.snow.colorStats(rm.path, rm.kind, ref.in || 0, ref.out || 0);
    const results = {};
    let i = 0;
    for (const id of targetIds) {
      const c = store.findItem('film', id);
      const m = c && store.mediaById(c.mediaId);
      if (!m) continue;
      say(`Matching ${++i} of ${targetIds.length}...`);
      const st = await window.snow.colorStats(m.path, m.kind, c.in || 0, c.out || 0);
      results[id] = matchColor(st, refStats, ref.color || {});
    }
    store.update((p) => {
      for (const [id, color] of Object.entries(results)) {
        const c = p.film.find((x) => x.id === id);
        if (c) c.color = color;
      }
    });
    say('');
    toast(`Matched ${Object.keys(results).length} clip(s)`, 'ok');
  } catch (e) {
    say('');
    toast(cleanErr(e), 'error');
  }
}

async function stabilizeClip(id) {
  const c = store.findItem('film', id);
  const m = c && store.mediaById(c.mediaId);
  if (!m || m.stab) return;
  try {
    m.stab = await window.snow.stabilize(m.path);
    preview.releaseAll();
    store.emit({ kind: 'media' });
    toast(`${m.name} is stabilized`, 'ok');
  } catch (e) {
    toast(cleanErr(e), 'error');
  }
}

const cleanVoices = debounce(async () => {
  const lvl = store.project.audio.clean;
  if (!lvl || lvl === 'off') return preview.releaseAll();
  const todo = new Map();
  for (const c of store.project.voice) {
    const m = store.mediaById(c.mediaId);
    if (m && !m.offline && !m.cleaned?.[lvl]) todo.set(m.id, m);
  }
  for (const m of todo.values()) {
    try {
      const out = await window.snow.cleanAudio(m.path, lvl);
      m.cleaned = { ...(m.cleaned || {}), [lvl]: out };
    } catch (e) {
      toast(`Voice cleanup failed: ${cleanErr(e)}`, 'error');
    }
  }
  if (todo.size) document.querySelectorAll('[data-task="clean"]').forEach((n) => (n.textContent = 'Cleaned voice ready'));
  preview.releaseAll();
}, 400);

async function pickLogo() {
  const p = await window.snow.pickImage();
  if (!p) return;
  const [m] = await library.importPaths([p]);
  if (m) store.update((pp) => (pp.watermark.mediaId = m.id));
}

async function pickForSlot(slotId) {
  const paths = await window.snow.pickMedia();
  if (paths.length) await library.importPaths(paths.slice(0, 1), { slot: slotId });
}

async function addVoiceFile(file, at=preview.time, target=store.project) {
  if(store.project!==target || trackLocked(store.project,'voice'))throw Error('Voice track locked or project changed. The recording was saved to disk.');
  const [m] = await library.importPaths([file]);
  if (!m) throw Error('Generated audio could not be imported.');
  if(store.project!==target || trackLocked(store.project,'voice'))throw Error('Project changed or Voice track was locked.');
  const clip = makeAudioClip(m, at);
  clip.fadeIn = 0.05;
  clip.fadeOut = 0.2;
  if(!store.update((p) => p.voice.push(clip)))throw Error('Could not add the voiceover to the timeline.');
  store.select({ track: 'voice', id: clip.id });
  cleanVoices();
  return clip;
}

// ------------------------------------------------------------------ v3 clip actions
function blurPosAtLocal(b, t) {
  const pts = b.pts || [];
  if (!pts.length) return { x: 0.5, y: 0.5 };
  if (t <= pts[0].t) return { x: pts[0].x, y: pts[0].y };
  for (let i = 0; i < pts.length - 1; i++) {
    if (t < pts[i + 1].t) {
      const u = (t - pts[i].t) / Math.max(1e-4, pts[i + 1].t - pts[i].t);
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * u, y: pts[i].y + (pts[i + 1].y - pts[i].y) * u };
    }
  }
  const l = pts[pts.length - 1];
  return { x: l.x, y: l.y };
}

const rawJobs = new Map();
/** Preview copy that keeps the HDR/LOG signal untouched (see colorin.js). */
async function ensureRawProxy(m) {
  if (!m || m.rawProxy || rawJobs.has(m.id)) return rawJobs.get(m.id);
  const say = (t) => document.querySelectorAll(`[data-task="rawproxy:${CSS.escape(m.path)}"]`).forEach((n) => (n.textContent = t));
  say('Preparing an accurate preview copy...');
  const job = window.snow
    .makeProxy(m.path, { raw: true })
    .then((p) => {
      m.rawProxy = p;
      say('');
      preview.releaseAll();
      store.emit({ kind: 'media' });
    })
    .catch((e) => toast(`${m.name}: ${cleanErr(e)}`, 'error'))
    .finally(() => rawJobs.delete(m.id));
  rawJobs.set(m.id, job);
  return job;
}

/** Inserts a still of the clip (from a grabbed frame) after the clip or at the playhead. */
async function insertStill(clipId, atLocal, dur = 2, splitFirst = true) {
  const it = filmTiming(store.project.film).items.find((x) => x.clip.id === clipId);
  if (!it || it.clip.kind !== 'video') throw new Error('Pick a video clip.');
  const c = it.clip;
  const m = store.mediaById(c.mediaId);
  const local = clamp(atLocal, 0, it.dur - 0.02);
  const srcT = c.in + local * (c.speed || 1);
  const png = await window.snow.freezeFrame(c.stabilize && m.stab ? m.stab : m.path, Math.min(srcT, (m.duration || srcT) - 0.04));
  const [still] = await library.importPaths([png]);
  if (!still) throw new Error('Could not grab that frame.');
  const sc = makeFilmClip(still);
  sc.dur = dur;
  sc.motion = { type: 'none', amount: 0.15 };
  sc.fit = c.fit;
  sc.frame = { ...(c.frame || {}) };
  sc.color = { ...(c.color || {}) };
  sc.freeze = true;
  store.update((p) => {
    const i = p.film.findIndex((x) => x.id === clipId);
    const a = p.film[i];
    if (splitFirst && local > 0.05 && local < it.dur - 0.05) {
      const b = JSON.parse(JSON.stringify(a));
      b.id = uid('c');
      b.transition = { type: 'none', dur: a.transition?.dur || 1 };
      b.in = a.in + local * (a.speed || 1);
      a.out = b.in;
      shiftKeys(b, local);
      p.film.splice(i + 1, 0, sc, b);
    } else p.film.splice(i + 1, 0, sc);
  });
  store.select({ track: 'film', id: sc.id });
  return sc;
}
async function freezeOverlayAction(id){
  const c=store.findItem('overlay',id),m=c&&store.mediaById(c.mediaId);
  if(!m||c.kind!=='video')return;
  const local=clamp(preview.time-c.start,0,Math.max(0,ovDur(c)-0.04)),at=c.start+local;
  const source=Math.max(0,Math.min(c.out-0.02,c.in+localToSrc(c,local)));
  const file=await window.snow.freezeFrame(m.path,source);
  const [still]=await library.importPaths([file]);
  if(!still)throw Error('Could not import freeze frame');
  const x=makeOverlay(still,at,c.mode);Object.assign(x,{dur:2,fit:c.fit,frame:JSON.parse(JSON.stringify(c.frame||{})),pip:JSON.parse(JSON.stringify(c.pip||{})),color:JSON.parse(JSON.stringify(c.color||{})),opacity:c.opacity??1,fadeIn:0,fadeOut:0});
  store.update(p=>p.overlay.push(x));store.select({track:'overlay',id:x.id});toast('Freeze frame layer added (2 seconds)','ok');
}
async function freezeFrameAction(clipId) {
  const it = filmTiming(store.project.film).items.find((x) => x.clip.id === clipId);
  if (!it) return;
  const inside = preview.time >= it.start && preview.time < it.end;
  await insertStill(clipId, inside ? preview.time - it.start : it.dur / 2);
  toast('Freeze frame added (2 seconds). Drag its edge to change how long it holds.', 'ok', 5000);
}
async function holdLastFrame(clipId) {
  const it = filmTiming(store.project.film).items.find((x) => x.clip.id === clipId);
  if (!it) return;
  await insertStill(clipId, it.dur - 0.04, 2, false);
  toast('Held the last frame for 2 seconds', 'ok');
}
async function reverseClipAction(clipId, track='film') {
  const c = store.findItem(track, clipId);
  if(c?.ramp)throw Error('Turn off the speed ramp before reversing.');
  const m = c && store.mediaById(c.mediaId);
  if (!m || c.kind !== 'video') return;
  if (m.reversedFrom) {
    // back to the original direction
    const orig = store.media.find((x) => x.path === m.reversedFrom);
    if (!orig) throw new Error('The original file is not in this project anymore.');
    const len = c.out - c.in;
    const start = (m.reversedIn ?? 0) + (m.duration - c.out);
    store.update((p) => {
      const x = p[track].find((y) => y.id === clipId);
      x.mediaId = orig.id;
      x.in = Math.max(0, start);
      x.out = x.in + len;
    });
    return toast('Playing forward again', 'ok');
  }
  toast('Reversing... (picture and sound)');
  const out = await window.snow.reverseClip(m.path, c.in, c.out - c.in, !!m.hasAudio);
  const [r] = await library.importPaths([out]);
  if (!r) throw new Error('Could not reverse this clip.');
  r.name = `${m.name} (reversed)`;
  r.reversedFrom = m.path;
  r.reversedIn = c.in;
  store.update((p) => {
    const x = p[track].find((y) => y.id === clipId);
    x.mediaId = r.id;
    x.in = 0;
    x.out = Math.min(r.duration || c.out - c.in, c.out - c.in);
  });
  toast('Reversed', 'ok');
}
async function syncMicDialog(clipId) {
  const candidates = store.media.filter((m) => (m.kind === 'audio' || (m.kind === 'video' && m.hasAudio)) && m.status === 'ready' && !m.sfx && m.id !== store.findItem('film', clipId)?.mediaId);
  let pick = null;
  const r = await modal({
    title: 'Sync a separate mic',
    width: 460,
    body: () => {
      const sel = el('select', { class: 'field' }, el('option', { value: '' }, candidates.length ? 'Choose the recording...' : 'Import the mic recording first'), ...candidates.map((m) => el('option', { value: m.id }, m.name)));
      sel.onchange = () => (pick = sel.value);
      const mute = el('input', { type: 'checkbox' });
      mute.checked = true;
      mute.onchange = () => (syncMicDialog.mute = mute.checked);
      syncMicDialog.mute = true;
      return el(
        'div',
        {},
        el('p', { class: 'hint', style: { marginTop: 0 } }, 'SnowCut listens to the camera sound and the separate recording (lav mic, phone, recorder), finds where they match, and places the recording on the Voice track in sync.'),
        sel,
        el('div', { class: 'btn-row', style: { margin: '8px 0' } }, el('button', { class: 'btn small', onclick: () => library.pick() }, 'Import a recording...')),
        el('label', { class: 'check' }, mute, el('span', {}, 'Mute the camera sound after syncing'))
      );
    },
    buttons: [
      { label: 'Cancel', value: null },
      { label: 'Sync', value: 'go', primary: true },
    ],
  });
  if (r !== 'go' || !pick) return;
  const res = await syncMic(clipId, store.mediaById(pick), { mute: syncMicDialog.mute !== false });
  store.select({ track: 'voice', id: res.clip.id });
  toast(res.confidence < 0.25 ? 'Synced, but the match was weak. Play it back to check, and nudge the voice clip if needed.' : `Synced (offset ${res.offset.toFixed(3)}s)`, res.confidence < 0.25 ? 'error' : 'ok', 6000);
}
/** Average color of the overlay picture's border (where a green screen usually is). */
async function sampleOverlayColor(id) {
  const rec = preview.els.get(id);
  const src = rec?.media || rec?.img;
  if (!src) throw new Error('Move the playhead over this overlay first.');
  const w = src.videoWidth || src.naturalWidth;
  const h = src.videoHeight || src.naturalHeight;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 36;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h, 0, 0, 64, 36);
  const d = g.getImageData(0, 0, 64, 36).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  let n = 0;
  for (let y = 0; y < 36; y++)
    for (let x = 0; x < 64; x++) {
      if (x > 4 && x < 59 && y > 3 && y < 32) continue;
      const i = (y * 64 + x) * 4;
      r += d[i];
      gg += d[i + 1];
      b += d[i + 2];
      n++;
    }
  const hex = (v) => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(gg)}${hex(b)}`;
}

// ------------------------------------------------------------------ file ops
async function save(saveAs = false) {
  const path = await window.snow.saveProject(store.serialize(), store.filePath, saveAs);
  if (!path) return null;
  store.filePath = path;
  store.setDirty(false);
  localStorage.removeItem('snowcut.autosave');
  toast('Project saved', 'ok');
  return path;
}

async function loadSerialized(json, filePath) {
  const data = JSON.parse(json);
  if (!data || !data.project) throw new Error('This is not a SnowCut project file.');
  const media = (data.media || []).map((m) => ({ ...m, status: 'loading' }));
  preview.pause();
  preview.releaseAll();
  store.load(data.project, media, filePath);
  preview.layout();
  preview.seek(0);
  timeline.fit();
  $('#projectName').value = store.project.name;
  refreshFormat();
  let relinked = 0;
  for (const m of media) {
    let exists = await window.snow.fileExists(m.path);
    if (!exists && m.rel && filePath) {
      const p = await window.snow.resolveRel(filePath, m.rel);
      if (p) {
        m.path = p;
        exists = true;
        relinked++;
      }
    }
    if (!exists) {
      m.offline = true;
      m.status = 'offline';
      store.emit({ kind: 'media' });
      continue;
    }
    library.prepare(m);
  }
  const missing = media.filter((m) => m.offline).length;
  if (missing) toast(`${missing} file(s) could not be found. Use "Find file" in your media to relink.`, 'error', 6000);
  else if (relinked) toast(`Found ${relinked} moved file(s) next to the project`, 'ok');
  cleanVoices();
  for (const c of store.project.film) if (c.stabilize) stabilizeClip(c.id);
}

async function openProject(path) {
  if (!(await confirmDiscard())) return;
  const r = await window.snow.openProject(path);
  if (!r) return;
  try {
    await loadSerialized(r.json, r.path);
    localStorage.removeItem('snowcut.autosave');
  } catch (e) {
    toast(e.message || 'Could not open this project', 'error');
  }
}

async function startFresh(project) {
  preview.pause();
  preview.releaseAll();
  store.load(project, [], null);
  preview.layout();
  preview.seek(0);
  timeline.fit();
  $('#projectName').value = store.project.name;
  refreshFormat();
  localStorage.removeItem('snowcut.autosave');
}

async function newProjectAction() {
  if (!(await confirmDiscard())) return;
  await startFresh(newProject());
}

async function offlineModelsDialog(){
  let current;
  try{current=await window.snow.offlineModelStatus();}catch(err){return toast(err.message,'error');}
  let busy=false,unsubscribe;
  try{
    await modal({title:'Offline AI setup · No paid API keys',width:690,body:()=>{
      const host=el('div'),status=el('p',{class:'hint',role:'status'});
      const paint=()=>{
        host.replaceChildren(el('p',{class:'hint'},'Install free models once or copy existing engine folders from another computer. Normal editing and AI never start a download.'),
          ...[['speech','Speech recognition',current.speech],['voice','Natural narration',current.voices]].map(([kind,name,items])=>el('div',{class:'sec'},el('h4',{},name),...items.map(item=>el('div',{class:'row two'},el('span',{},(item.name||item.id)+(item.ready?' · Installed':item.mb?' · ~'+item.mb+' MB':' · Not installed')),
          el('button',{class:'btn small',disabled:busy||item.ready,onclick:async()=>{
            busy=true;status.textContent='Requesting installation approval…';paint();
            try{const next=await window.snow.offlineModelInstall(kind,item.id);if(next){current=next;status.textContent='Installed. Ready for offline use.';}else status.textContent='Installation cancelled.';}
            catch(err){status.textContent=String(err.message||err);}
            finally{busy=false;paint();}
          }},item.ready?'Ready':'Install'))))),
          el('div',{class:'btn-row'},el('button',{class:'btn small',onclick:()=>window.snow.offlineModelFolder()},'Open local models folder'),el('button',{class:'btn small',disabled:busy,onclick:async()=>{try{current=await window.snow.offlineModelStatus();paint();}catch(err){status.textContent=err.message;}}},'Refresh')));
      };
      unsubscribe=window.snow.onTaskProgress(d=>{if(d.task==='offline-setup')status.textContent=d.stage+(d.p!=null?' '+Math.round(d.p*100)+'%':'');});
      paint();return el('div',{},host,status);
    }});
  }finally{unsubscribe?.();}
}
async function templateDialog() {
  const catalog=TEMPLATES.map(t=>({t,meta:templateMeta(t)}));
  const pick=await modal({
    title:'Template library · '+TEMPLATES.length+' projects',
    width:1000,
    body:(close)=>{
      const search=el('input',{class:'field',type:'search',placeholder:'Search templates, shots or styles…','aria-label':'Search templates'});
      const cat=el('select',{class:'field','aria-label':'Template category'},...['All categories',...TEMPLATE_CATEGORIES].map(x=>el('option',{value:x},x)));
      const aspect=el('select',{class:'field','aria-label':'Aspect ratio'},...['All formats',...Object.keys(ASPECTS)].map(x=>el('option',{value:x},x)));
      const count=el('p',{class:'hint',role:'status'});
      const cards=el('div',{class:'templates tpl-catalog'});
      function refresh(){
        const q=search.value.trim().toLowerCase();
        const results=catalog.filter(({t,meta})=>(cat.value==='All categories'||(t.category||'Originals')===cat.value)&&(aspect.value==='All formats'||t.aspect===aspect.value)&&(!q||[t.name,t.desc,t.category||'Originals',meta.look,...meta.shots].join(' ').toLowerCase().includes(q)));
        count.textContent=results.length+' of '+catalog.length+' project templates. Your own media fills the labeled slots.';
        cards.replaceChildren(...results.map(({t,meta})=>{
          const art=el('div',{class:'tpl-art tpl-'+t.id,style:t.colors?{background:'linear-gradient(135deg,'+t.colors.join(',')+')'}:{}},
            el('strong',{class:'tpl-headline'},t.headline||t.name),
            el('span',{},t.aspect+' · '+Math.round(meta.duration)+'s'));
          const strip=el('div',{class:'tpl-strip','aria-hidden':'true'},...meta.segments.map(seg=>el('i',{class:seg.kind==='title'?'title':'slot',style:{flex:String(seg.dur)}})));
          return el('button',{class:'tpl',title:t.desc,onclick:()=>close(t.id)},art,strip,el('b',{},t.name),el('small',{class:'tpl-meta'},(t.category||'Originals')+' · '+meta.slots+' media slots'),el('small',{},t.desc));
        }));
        if(!results.length)cards.append(el('p',{class:'hint'},'No matching templates. Try another search or filter.'));
      }
      search.addEventListener('input',refresh);cat.addEventListener('change',refresh);aspect.addEventListener('change',refresh);
      refresh();
      return el('div',{class:'tpl-browser'},el('div',{class:'tpl-filters'},search,cat,aspect),count,cards,
        el('button',{class:'btn',onclick:()=>close('blank')},'Blank project'));
    }
  });
  if(!pick)return;
  if(!(await confirmDiscard()))return;
  if(pick==='blank')return startFresh(newProject());
  const t=TEMPLATES.find(x=>x.id===pick);
  if(!t)return;
  await startFresh(t.build());
  toast('Drop your clips onto the dashed slots, then edit the titles and add your music.', 'ok',6000);
}

async function collectProject() {
  const files = new Set();
  const used = new Set([...store.project.film, ...store.project.overlay, ...store.project.voice, ...store.project.music, ...store.project.sfx].map((c) => c.mediaId));
  if (store.project.watermark.mediaId) used.add(store.project.watermark.mediaId);
  for (const m of store.media) if (used.has(m.id) && !m.offline) files.add(m.path);
  if (store.project.look.lutPath) files.add(store.project.look.lutPath);
  if (!files.size) return toast('There is nothing to collect yet.');
  toast('Choose a folder. SnowCut will copy your project and every file it uses into it.');
  try {
    const r = await window.snow.collect(store.project.name, [...files]);
    if (!r) return;
    for (const m of store.media) if (r.map[m.path]) m.path = r.map[m.path];
    if (store.project.look.lutPath && r.map[store.project.look.lutPath]) store.update((p) => (p.look.lutPath = r.map[p.look.lutPath]), { history: false });
    store.filePath = r.projectPath;
    await window.snow.writeProject(r.projectPath, store.serialize());
    store.setDirty(false);
    preview.releaseAll();
    toast(`Collected ${Object.keys(r.map).length} file(s) into ${r.folder}`, 'ok', 6000);
    window.snow.showInFolder(r.projectPath);
  } catch (e) {
    toast(cleanErr(e), 'error');
  }
}

async function exportSrt() {
  const caps = store.project.titles.filter((t) => t.caption || t.style === 'caption' || t.style === 'shorts');
  if (!caps.length) return toast('No captions yet. Create them on the Titles tab.');
  const p = await window.snow.saveText(`${store.project.name} captions.srt`, toSrt(caps), 'srt');
  if (p) toast('Captions saved', 'ok');
}

// Explicit checkpoint preserves the current project metadata independently of crash autosave.
function checkpointProject() {
  try {
    localStorage.setItem('snowcut.checkpoint',JSON.stringify({at:new Date().toISOString(),path:store.filePath,json:store.serialize()}));
    toast('Project checkpoint saved on this computer','ok');
  } catch(e){toast('Could not save checkpoint: '+e.message,'error');}
}
async function restoreCheckpoint() {
  try {
    const saved=JSON.parse(localStorage.getItem('snowcut.checkpoint')||'null');
    if(!saved)return toast('No project checkpoint yet.','error');
    if(!(await confirmDiscard()))return;
    await loadSerialized(saved.json,saved.path||null);
    store.setDirty(true);toast('Checkpoint restored. Save as a new project to preserve the original.','ok');
  } catch(e){toast('Could not restore checkpoint: '+e.message,'error');}
}
const autosave = debounce(() => {
  if (!store.dirty) return;
  try {
    localStorage.setItem('snowcut.autosave', store.serialize());
    localStorage.setItem('snowcut.autosave.path', store.filePath || '');
  } catch {}
}, 2500);

// ------------------------------------------------------------------ help
function showHelp() {
  const keys = [
    ['Space', 'Play / pause'],
    ['J / K / L', 'Play backward / stop / play forward (press again to go faster)'],
    ['S', 'Split at playhead'],
    ['M', 'Add a marker'],
    ['Ctrl + Left / Right', 'Jump to previous / next marker'],
    ['Delete', 'Delete selected'],
    ['Ctrl + click', 'Select several clips'],
    ['Ctrl + C / Ctrl + V', 'Copy / paste at the playhead'],
    ['Ctrl + D', 'Duplicate'],
    ['Left / Right', 'Step one frame (Shift: 1 second)'],
    ['Ctrl + Z / Ctrl + Y', 'Undo / redo'],
    ['Ctrl + S', 'Save project'],
    ['Ctrl + I', 'Import media'],
    ['Ctrl + E', 'Export film'],
    ['+ / -', 'Zoom timeline'],
    ['F', 'Full screen preview'],
  ];
  modal({
    title: 'How SnowCut works',
    width: 640,
    body: el(
      'div',
      {},
      el(
        'div',
        { class: 'steps' },
        el('div', {}, el('b', {}, '1'), el('div', {}, el('strong', {}, 'Start'), el('p', {}, 'Pick a shape (widescreen, vertical, square) at the top, or start from a template in the menu.'))),
        el('div', {}, el('b', {}, '2'), el('div', {}, el('strong', {}, 'Arrange'), el('p', {}, 'Drag clips to the Film track. Drag edges to trim, click the dot between clips for a transition. Put B-roll or picture in picture on the Overlay track.'))),
        el('div', {}, el('b', {}, '3'), el('div', {}, el('strong', {}, 'Make it cinematic'), el('p', {}, 'Pick a Look, add titles and captions, slow motion, motion on photos, voiceover from text, and cut to the beat of your music.'))),
        el('div', {}, el('b', {}, '4'), el('div', {}, el('strong', {}, 'Export'), el('p', {}, 'Choose where it is going (YouTube, Shorts, PowerPoint...) and SnowCut sets the rest.')))
      ),
      el('h4', { style: { margin: '18px 0 10px', color: 'var(--muted)', fontSize: '11px', letterSpacing: '1.2px' } }, 'KEYBOARD SHORTCUTS'),
      el('div', { class: 'kbd-list' }, ...keys.flatMap(([k, d]) => [el('div', {}, el('kbd', {}, k)), el('div', { style: { color: 'var(--muted)' } }, d)]))
    ),
    buttons: [{ label: 'Got it', value: true, primary: true }],
  });
}

// ------------------------------------------------------------------ actions passed to modules
let aiRunning=false;
async function localAiAction(action,m){
  if(aiRunning)return toast('Another local AI job is running.','error');
  const message=action==='upscale'?'Local FSRCNN x2 neural upscaling needs OpenCV contrib and a compatible model. Processes the first 30 seconds, up to 720p input at 24 fps.':action==='cutout'?'Local AI cutout uses rembg. For video it processes up to the first 30 seconds at 720p. The model must already be installed.':'Local Demucs separates vocals, drums, bass and other instruments. The model must already be installed.';
  if(!window.confirm(message+'\n\nThis uses optional Python packages installed on your PC. Your media is not uploaded. Continue?'))return;
  aiRunning=true;toast('Local AI processing. This may take time on CPU.','ok',6000);
  try{
    const result=await window.snow.localAiRun(action,m.path);
    if(!result)return;
    const imported=await library.importPaths(result.files);
    if(imported.length!==result.files.length)throw Error('Not all generated media could be imported.');
    for(const item of imported){if(result.alpha){item.alpha=true;item.name=m.name+' (AI cutout)';delete item.proxy;}}
    if(action==='upscale'){imported[0].name=m.name+' (AI upscale)';toast('Upscaled clip added to Media','ok');}
    else if(result.alpha){
      const cut=makeOverlay(imported[0],preview.time,'full');
      cut.fadeIn=0;cut.fadeOut=0;cut.volume=0;store.update(p=>p.overlay.push(cut));store.select({track:'overlay',id:cut.id});
    }else{
      const start=preview.time;
      store.update(p=>{for(const item of imported){const clip=makeAudioClip(item,start);clip.fadeIn=0;clip.fadeOut=0;clip.volume=0.75;p.music.push(clip);}});
      toast('Four aligned stems added to Music. Mute the original if it is on the timeline.','ok',6000);
    }
    store.setDirty(true);store.emit({kind:'media'});preview.releaseAll();
  }catch(err){toast(String(err?.message||err),'error',12000);}
  finally{aiRunning=false;}
}
const actions = {
  offlineModels:offlineModelsDialog,
  notice:msg=>toast(msg,'error'),
  time: () => preview.time,
  seek: (t) => preview.seek(t),
  split,
  deleteSelected,
  duplicate,
  importFiles: (files, target) => library.importFiles(files, target),
  pickInto: (track) => library.pick({ track, time: track === 'music' && !store.project.music.length ? 0 : preview.time }),
  openProject,
  showInspector: (tab) => inspector && inspector.tab !== tab && store.selection && inspector.show(tab),
  focusTitleText: () =>
    setTimeout(() => {
      inspector.show('selected');
      const t = $('#titleText');
      if (t) {
        t.focus();
        t.select();
      }
    }, 30),
  mediaChanged: () => preview.releaseAll(),
  onZoom: (pps) => syncZoomSlider(pps),
  analyzeBeats,
  cutToBeat,
  autoReframe: (id) => reframeClip(id),
  afterFilmAdd,
  matchColor: matchColorAction,
  stabilize: stabilizeClip,
  cleanVoices,
  pickLogo,
  pickForSlot,
  addVoiceFile,
  renameMarker,
  setAspect,
  ensureRawProxy,
  freezeFrame: freezeFrameAction,
  holdLastFrame,
  reverseClip: reverseClipAction,
  syncMicDialog,
  sampleOverlayColor,
  beatTimes: () => timeline.beatTimes().sort((a, b) => a - b),
  fitTimeline: () => timeline.fit(),
  soundLibrary: () => soundLibrary({ modal, library, preview }),
  recordVoiceover: () => recordVoiceover({ modal, library, preview, cleanVoices }),
  chapters: () => chaptersDialog({ modal }),
  thumbnail: () => thumbnailMaker({ modal, preview, logoImg: preview.logo?.img }),
  publish: () => publishDialog({ modal, preview, logoImg: preview.logo?.img }),
  brandKit: () => brandKitDialog({ modal, library, applyKit: (kit) => applyBrandKit(kit, { library }) }),
  markerMenu: (x, y, id) =>
    menu(x, y, [
      { label: 'Rename marker', icon: 'text', run: () => renameMarker(id) },
      { label: 'Delete marker', icon: 'trash', run: () => store.update((p) => (p.markers = p.markers.filter((k) => k.id !== id))) },
    ]),
  contextMenu: (x, y) => {
    const sel = store.selection;
    const multi = store.selectedAll().length > 1;
    menu(x, y, [
      multi && store.selectedAll().every(s=>['overlay','titles','blur','voice','music','sfx'].includes(s.track)) && {label:'Group selected layers',run:()=>{const id=uid('group'),all=store.selectedAll();if(store.update(p=>{for(const s of all)p[s.track].find(x=>x.id===s.id).groupId=id;}))toast('Layers grouped. Drag any member to move the group.','ok');}},
      store.selectedAll().some(s=>store.findItem(s.track,s.id)?.groupId) && {label:'Ungroup layers',run:()=>{const ids=new Set(store.selectedAll().map(s=>store.findItem(s.track,s.id)?.groupId).filter(Boolean));store.update(p=>{for(const k of ['overlay','titles','blur','voice','music','sfx'])for(const x of p[k])if(ids.has(x.groupId))delete x.groupId;});}},
      !multi && { label: 'Split at playhead', icon: 'scissors', key: 'S', run: split },
      !multi && { label: 'Duplicate', icon: 'plus', key: 'Ctrl+D', run: duplicate, disabled: sel?.track === 'transition' },
      { label: 'Copy', icon: 'save', key: 'Ctrl+C', run: copySelection },
      sel?.track==='film' && !multi && {label:'Duplicate onto free-position film layer',icon:'plus',run:()=>{
        const it=filmTiming(store.project.film).items.find(x=>x.clip.id===sel.id),c=it?.clip,m=c&&store.mediaById(c.mediaId);
        if(!m || !['image','video'].includes(c.kind))return;
        if(c.ramp)return toast('Turn off speed ramp before duplicating to a film layer.','error');
        const x=makeOverlay(m,it.start,'full');Object.assign(x,{in:c.in,out:c.out,dur:c.dur,speed:c.speed||1,fit:c.fit,frame:JSON.parse(JSON.stringify(c.frame||{})),color:JSON.parse(JSON.stringify(c.color||{})),fadeIn:0,fadeOut:0,volume:0});
        store.update(p=>p.overlay.push(x));store.select({track:'overlay',id:x.id});
      }},
      sel?.track==='overlay' && !multi && store.selected()?.kind==='video' && {label:'Freeze frame as new layer',run:()=>freezeOverlayAction(sel.id).catch(e=>toast(e.message,'error'))},
      sel?.track==='overlay' && !multi && store.selected()?.kind==='video' && {label:'Reverse film layer',run:()=>reverseClipAction(sel.id,'overlay').catch(e=>toast(e.message,'error'))},
      sel?.track === 'film' && !multi && { label: 'Auto reframe', icon: 'wand', run: () => reframeClip(sel.id) },
      sel && !multi && ['overlay','titles','blur','voice','music','sfx'].includes(sel.track) && {label:'Move start to nearest music beat',run:()=>{
        const item=store.selected(),beats=timeline.beatTimes();if(!item||!beats.length)return toast('Add analyzed music first.','error');
        const beat=beats.reduce((best,t)=>Math.abs(t-item.start)<Math.abs(best-item.start)?t:best,beats[0]);
        store.update(p=>{p[sel.track].find(x=>x.id===sel.id).start=Math.max(0,beat);});toast('Aligned to beat','ok');
      }},
      sel?.track === 'film' && !multi && {
        label: 'Jump to clip start',
        icon: 'start',
        run: () => {
          const it = filmTiming(store.project.film).items.find((x) => x.clip.id === sel.id);
          if (it) preview.seek(it.start);
        },
      },
      '-',
      { label: multi ? `Delete ${store.selectedAll().length} items` : 'Delete', icon: 'trash', key: 'Del', run: deleteSelected },
    ]);
  },
  libraryMenu: (x, y, m) => {
    const ready = m.status === 'ready';
    const sound = m.kind !== 'image' && !(m.kind === 'video' && !m.hasAudio);
    menu(x, y, [
      m.kind !== 'audio' && { label: 'Add to Film', icon: 'film', run: () => library.addToFilm(m), disabled: !ready },
      m.kind !== 'audio' && { label: 'Add as B-roll (overlay)', icon: 'photo', run: () => library.addToOverlay(m, 'full'), disabled: !ready },
      m.kind !== 'audio' && { label: 'Add as picture in picture', icon: 'fit', run: () => library.addToOverlay(m, 'pip'), disabled: !ready },
      m.kind === 'image' && { label: 'Use as logo / watermark', icon: 'sparkle', run: () => store.update((p) => (p.watermark.mediaId = m.id)), disabled: !ready },
      sound && { label: 'Add as Music', icon: 'music', run: () => library.addToAudio(m, 'music'), disabled: !ready },
      sound && { label: 'Add as Voice', icon: 'mic', run: () => library.addToAudio(m, 'voice'), disabled: !ready },
      '-',
      { label: 'Show in folder', icon: 'folder', run: () => window.snow.showInFolder(m.path) },
      ready && m.kind==='video' && {label:'AI upscale x2 (local model)',run:()=>localAiAction('upscale',m)},
      ready && ['image','video'].includes(m.kind) && {label:'AI remove background (local)',run:()=>localAiAction('cutout',m)},
      ready && sound && {label:'AI separate vocals, drums, bass and other (local)',run:()=>localAiAction('stems',m)},
      ready && m.kind==='video' && !m.alpha && {label:'Generate 720p editing proxy',run:()=>library.optimize(m)},
      ready && m.proxy && {label:'Use original for preview',run:()=>{delete m.proxy;preview.releaseAll();store.emit({kind:'media'});}},
      m.offline && { label: 'Find file...', icon: 'open', run: () => library.relink(m) },
      m.status === 'error' && { label: 'Retry media import', run: () => library.retry(m) },
      m.status === 'error' && { label: 'Show import error', run: () => toast(m.error || 'Unknown media error', 'error', 10000) },
      { label: 'Remove from project', icon: 'trash', run: () => library.remove(m) },
    ]);
  },
};

library = new Library($('#library'), actions);
timeline = new Timeline($('#timeline'), preview, actions);
inspector = new Inspector($('#inspector'), preview, actions);
const exporter = new ExportDialog($('#modalHost'), preview, {
  setAspect,
  reframeFor: async (aspect) => {
    // auto reframe for another shape without touching the project's own framing
    for (const c of [...store.project.film, ...store.project.overlay]) {
      if (!c.mediaId || c.frames?.[aspect]) continue;
      const m = store.mediaById(c.mediaId);
      if (!m?.width) continue;
      try {
        const pos = await autoReframe(m, c, aspect);
        c.frames = { ...(c.frames || {}), [aspect]: { ...(c.frame || { zoom: 1 }), x: pos.x, y: pos.y } };
      } catch {}
    }
  },
  onDone: (path) => (lastExport.path = path),
});
const scopes = new Scopes($('#stageHost'), preview);
let workspaceUI;
new StageEditor($('#stage'), preview);
loadBrandFonts().catch(() => {});

// ------------------------------------------------------------------ top bar
const tb = (iconName, label, title, onclick) => el('button', { class: `btn ${label ? '' : 'icon '}ghost`, title, html: `${icon(iconName, 17)}${label ? `<span>${label}</span>` : ''}`, onclick });
const moreBtn = tb('menu', '', 'Menu: templates, save as, collect project, captions', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.left, r.bottom + 6, [
    { label: 'New project', icon: 'newdoc', run: newProjectAction },
    { label: 'New from template...', icon: 'sparkle', run: templateDialog },
    {label:'Install offline models...',icon:'download',run:offlineModelsDialog},
    {label:'Screen & camera recording...',icon:'record',run:()=>captureDialog({modal,library,preview})},
    {label:'Stem Studio Pro (offline)...',icon:'music',run:()=>stemStudio({modal,library,preview})},
    {label:'Intelligent Mashup Studio (offline)...',icon:'music',run:()=>mashupStudio({modal,library,preview})},
     {label:'SnowCut DJ Studio (offline)...',icon:'music',run:()=>djStudio({modal,library,preview})},
     {label:'Original audio library (300 assets)...',icon:'music',run:()=>assetsDialog({modal,library,preview})},
    {label:'Animated backgrounds & stickers (200)...',icon:'photo',run:()=>visualLibraryDialog({modal,library,preview})},
    {label:'Motion titles (100)...',icon:'text',run:()=>motionLibraryDialog({modal,preview})},
    {label:'Transition presets (100)...',icon:'film',run:()=>transitionLibraryDialog({modal})},
    {label:'Kinetic typography / song lyrics...',icon:'text',run:()=>kineticDialog({modal,preview})},
    {label:'Interactive quick start...',icon:'help',run:()=>tutorialDialog({modal})},
    { label:'Text-to-speech studio',icon:'mic',run:()=>inspector.show('narration') },
    { label: 'Open...', icon: 'open', key: 'Ctrl+O', run: () => openProject() },
    '-',
    { label: 'Save', icon: 'save', key: 'Ctrl+S', run: () => save() },
    { label: 'Save as...', icon: 'save', key: 'Ctrl+Shift+S', run: () => save(true) },
    { label: 'Collect project into one folder...', icon: 'folder', run: collectProject },
    {label:'Save local project checkpoint',icon:'save',run:checkpointProject},
    {label:'Restore local project checkpoint',icon:'open',run:restoreCheckpoint},
    '-',
    { label: 'Save captions as .srt...', icon: 'text', run: exportSrt },
    '-',
    { label: 'Brand kit...', icon: 'brand', run: actions.brandKit },
    { label: 'Thumbnail maker...', icon: 'photo', run: actions.thumbnail },
    { label: 'YouTube chapters...', icon: 'flag', run: actions.chapters },
    { label: 'Prepare delivery files (offline)...', icon: 'upload', run: actions.publish },
    '-',
    ...[360,540,720,1080].map(n=>({label:'Preview resolution: '+n+'p',icon:Number(localStorage.getItem('snowcut.previewShort')||1080)===n?'check':'',run:()=>{localStorage.setItem('snowcut.previewShort',String(n));preview.layout();preview.invalidate();toast('Preview quality updated; export quality unchanged.','ok');}})),
    {label:'Cancel local AI process',run:()=>window.snow.localAiCancel().then(ok=>toast(ok?'Local AI cancellation requested':'No local AI process running'))},
    { label: 'Help and shortcuts', icon: 'help', key: '?', run: showHelp },
  ]);
});
$('#fileButtons').append(moreBtn, tb('newdoc', '', 'New project', newProjectAction), tb('open', '', 'Open project (Ctrl+O)', () => openProject()), tb('save', '', 'Save project (Ctrl+S)', () => save()));
const formatBtn = el('button', { class: 'btn ghost format', title: 'Video shape: widescreen, vertical or square' });
function refreshFormat() {
  const a = ASPECTS[store.project.aspect];
  const [w, h] = store.project.aspect.split(':').map(Number);
  const k = 14 / Math.max(w, h);
  formatBtn.innerHTML = `<i class="shape" style="width:${Math.round(w * k)}px;height:${Math.round(h * k)}px"></i><span>${a.short} ${store.project.aspect}</span>`;
}
formatBtn.onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.left,r.bottom+6,[...Object.entries(ASPECTS).map(([id,a])=>({label:a.name,icon:id===store.project.aspect?'check':'',run:()=>setAspect(id)})),{label:'Custom aspect ratio...',run:async()=>{const field=el('input',{class:'field',value:store.project.aspect,placeholder:'16:10'});const result=await modal({title:'Custom ratio (1:3 to 3:1)',body:field,buttons:[{label:'Cancel',value:null},{label:'Apply',value:true,primary:true}]});if(!result)return;const id=registerAspect(field.value.trim());if(!id)return toast('Enter a valid ratio such as 16:10.','error');await setAspect(id);}}]);
};
$('#projectName').after(formatBtn);
const undoBtn = tb('undo', '', 'Undo (Ctrl+Z)', () => store.undo());
const redoBtn = tb('redo', '', 'Redo (Ctrl+Y)', () => store.redo());
$('#editButtons').append(undoBtn, redoBtn, tb('record','Record','Screen or webcam recording',()=>captureDialog({modal,library,preview})),tb('text','Lyrics','Kinetic typography',()=>kineticDialog({modal,preview})),tb('help', '', 'Help and shortcuts', showHelp));
$('#exportBtn').innerHTML = `${icon('export', 17)}<span>Export</span>`;
$('#exportBtn').before(el('button', { class: 'btn ghost', id: 'publishBtn', title: 'Prepare local delivery files', html: `${icon('upload', 17)}<span>Delivery</span>`, onclick: () => actions.publish() }));
$('#exportBtn').onclick = () => exporter.open();
const nameInput = $('#projectName');
nameInput.value = store.project.name;
nameInput.addEventListener('change', () => store.update((p) => (p.name = nameInput.value.trim() || 'My Film'), { source: 'name' }));
nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && nameInput.blur());

// ------------------------------------------------------------------ transport
const playBtn = el('button', { class: 'play', title: 'Play (Space)', html: icon('play', 20), onclick: () => preview.toggle() });
$('#transportButtons').append(
  el('button', { class: 'btn icon ghost', title: 'Go to start (Home)', html: icon('start', 17), onclick: () => preview.seek(0) }),
  el('button', { class: 'btn icon ghost', title: 'Back 5 seconds', html: icon('back', 17), onclick: () => preview.seek(preview.time - 5) }),
  playBtn,
  el('button', { class: 'btn icon ghost', title: 'Forward 5 seconds', html: icon('fwd', 17), onclick: () => preview.seek(preview.time + 5) }),
  el('button', { class: 'btn icon ghost', title: 'Go to end (End)', html: icon('end', 17), onclick: () => preview.seek(1e9) })
);
const meter = el('canvas', { class: 'meter', width: 120, height: 22, title: 'Audio levels (left and right). Red means too loud.' });
const rateBadge = el('span', { class: 'rate' });
const fullBtn = el('button', { class: 'btn small ghost', title: 'Full screen preview (F)', html: `${icon('fit', 15)} Full screen`, onclick: () => toggleFull() });
const scopeBtn = el('button', { class: 'btn small ghost', title: 'Video scopes: waveform, vectorscope, histogram', html: `${icon('scope', 15)} Scopes` });
scopeBtn.onclick = () => scopeBtn.classList.toggle('on', scopes.toggle());
$('#transportRight').append(rateBadge, meter, scopeBtn, fullBtn);
function drawMeter() {
  const g = meter.getContext('2d');
  const W = meter.width;
  const lv = preview.levels;
  g.clearRect(0, 0, W, meter.height);
  const pos = (db) => clamp((db + 60) / 60, 0, 1) * W;
  const bar = (rms, peak, y) => {
    g.fillStyle = '#1d222b';
    g.fillRect(0, y, W, 8);
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#3fbf7f');
    grad.addColorStop(0.8, '#e6c17a');
    grad.addColorStop(0.95, '#ff5a4e');
    g.fillStyle = grad;
    g.fillRect(0, y, pos(rms + 6), 8);
    g.fillStyle = peak > -1 ? '#ff5a4e' : '#e8eaef';
    g.fillRect(Math.max(0, pos(peak) - 2), y, 2, 8);
  };
  bar(lv.l, lv.pl, 2);
  bar(lv.r, lv.pr, 12);
  requestAnimationFrame(drawMeter);
}
requestAnimationFrame(drawMeter);
function toggleFull() {
  const host = $('#stageHost');
  if (document.fullscreenElement) document.exitFullscreen();
  else host.requestFullscreen?.().then(() => preview.layout());
}
document.addEventListener('fullscreenchange', () => setTimeout(() => preview.layout(), 50));
$('#stageImport').onclick = () => library.pick({ track: 'film' });
$('#stageTemplate').onclick = () => templateDialog();
$('#stageEmpty .se-icon').innerHTML = icon('film', 44);

const tcNow = $('#tcNow');
const tcTotal = $('#tcTotal');
preview.onTime((t, playing) => {
  tcNow.textContent = fmtTime(t, store.project.fps, true);
  playBtn.innerHTML = icon(playing ? 'pause' : 'play', 20);
  playBtn.title = playing ? 'Pause (Space)' : 'Play (Space)';
  rateBadge.textContent = playing && preview.rate !== 1 ? `${preview.rate}x` : '';
});

// ------------------------------------------------------------------ timeline toolbar
const zoomSlider = el('input', { type: 'range', min: 0, max: 100, step: 0.5 });
const ppsFromSlider = (v) => 2 * Math.pow(200, v / 100);
const sliderFromPps = (pps) => (Math.log(pps / 2) / Math.log(200)) * 100;
function syncZoomSlider(pps) {
  zoomSlider.value = sliderFromPps(pps);
  zoomSlider.style.setProperty('--p', `${zoomSlider.value}%`);
}
zoomSlider.addEventListener('input', () => {
  timeline.setZoom(ppsFromSlider(parseFloat(zoomSlider.value)));
  zoomSlider.style.setProperty('--p', `${zoomSlider.value}%`);
});
const snapBtn = el('button', { class: 'btn small ghost on', title: 'Snap to clip edges, markers, beats and the playhead', html: `${icon('magnet', 15)} Snap` });
snapBtn.onclick = () => {
  timeline.snap = !timeline.snap;
  snapBtn.classList.toggle('on', timeline.snap);
};
$('#tlToolbar').append(
  el('button', { class: 'btn small ghost', title: 'Split at playhead (S)', html: `${icon('scissors', 15)} Split`, onclick: split }),
  el('button', { class: 'btn small ghost', title: 'Delete selected (Delete)', html: `${icon('trash', 15)} Delete`, onclick: deleteSelected }),
  el('button', { class: 'btn small ghost', title: 'Add a marker at the playhead (M)', html: `${icon('flag', 15)} Marker`, onclick: addMarker }),
  el('button', { class: 'btn small ghost', title: 'Add titles and captions', html: `${icon('text', 15)} Title`, onclick: () => inspector.show('titles') }),
  el('button', { class: 'btn small ghost', title: 'Add music', html: `${icon('music', 15)} Music`, onclick: () => actions.pickInto('music') }),
  el('button', { class: 'btn small ghost', title: 'Add a voice recording or make one from text', html: `${icon('mic', 15)} Voice`, onclick: () => inspector.show('audio') }),
  el('button', { class: 'btn small ghost', title: 'Record a voiceover while the film plays', html: `${icon('record', 13)} Record`, onclick: () => actions.recordVoiceover() }),
  el('button', { class: 'btn small ghost', title: 'Sound effects library', html: `${icon('bolt', 15)} Sound FX`, onclick: () => actions.soundLibrary() }),
  el('button', { class: 'btn small ghost', title: 'Smart tools: edit by transcript, remove pauses, auto edit, privacy blur', html: `${icon('wand', 15)} Smart`, onclick: () => inspector.show('smart') }),
  snapBtn,
  el('div', { class: 'sp' }),
  el(
    'div',
    { class: 'zoom' },
    el('button', { class: 'btn icon ghost', title: 'Zoom out (-)', html: icon('zoomout', 16), onclick: () => timeline.setZoom(timeline.pps / 1.4) }),
    zoomSlider,
    el('button', { class: 'btn icon ghost', title: 'Zoom in (+)', html: icon('zoomin', 16), onclick: () => timeline.setZoom(timeline.pps * 1.4) }),
    el('button', { class: 'btn small ghost', title: 'Fit the whole film', onclick: () => timeline.fit() }, 'Fit')
  )
);
syncZoomSlider(timeline.pps);

const resizer = el('div', { class: 'resizer', title: 'Drag to resize' });
$('#timeline').append(resizer);
const savedH = parseInt(localStorage.getItem('snowcut.tlh') || '0', 10);
if (savedH) document.documentElement.style.setProperty('--tl-h', `${savedH}px`);
resizer.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const move = (ev) => {
    const h = clamp(innerHeight - ev.clientY, 240, innerHeight * 0.65);
    document.documentElement.style.setProperty('--tl-h', `${h}px`);
    localStorage.setItem('snowcut.tlh', String(Math.round(h)));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
});

// ------------------------------------------------------------------ global state reactions
let lastAspect = store.project.aspect;
function refreshChrome() {
  const p = store.project;
  const total = projectDuration(p);
  tcTotal.textContent = fmtTime(total);
  undoBtn.disabled = !store.undoStack.length;
  redoBtn.disabled = !store.redoStack.length;
  $('#stageEmpty').classList.toggle('show', !p.film.length && !p.titles.length && !p.overlay.length);
  if (nameInput !== document.activeElement) nameInput.value = p.name;
  if (p.aspect !== lastAspect) {
    lastAspect = p.aspect;
    refreshFormat();
    preview.layout();
  }
  if (preview.time > total) preview.seek(total);
  preview.invalidate();
}
store.on((e) => {
  refreshChrome();
  if (e.kind !== 'selection') autosave();
});
refreshFormat();
refreshChrome();
workspaceUI=installWorkspace({preview,inspector,timeline,scopes,modal,actions:{split,marker:addMarker,import:()=>library.pick(),export:()=>exporter.open()},commands:[
{name:'Import media',group:'Media',workspace:'edit',run:()=>library.pick()},{name:'Project templates',group:'Projects',workspace:'edit',run:templateDialog},{name:'Save project',group:'Projects',run:()=>save()},
{name:'Motion title library',group:'Motion',workspace:'motion',run:()=>motionLibraryDialog({modal,preview})},{name:'Transition presets',group:'Motion',workspace:'motion',run:()=>transitionLibraryDialog({modal})},
{name:'Kinetic typography / lyrics',group:'Typography',workspace:'type',run:()=>kineticDialog({modal,preview})},{name:'Text-to-speech studio',group:'Audio',workspace:'type',run:()=>inspector.show('narration')},
{name:'Stem Studio Pro',group:'Audio',workspace:'audio',run:()=>stemStudio({modal,library,preview})},{name:'Intelligent Mashup Studio',group:'Audio',workspace:'audio',run:()=>mashupStudio({modal,library,preview})},{name:'SnowCut DJ Studio',group:'Audio',workspace:'audio',run:()=>djStudio({modal,library,preview})},{name:'Original audio library',group:'Assets',workspace:'audio',run:()=>assetsDialog({modal,library,preview})},{name:'Audio mixer',group:'Audio',workspace:'audio',run:()=>workspaceUI.mixer()},{name:'Animated backgrounds and stickers',group:'Assets',workspace:'motion',run:()=>visualLibraryDialog({modal,library,preview})},
{name:'Screen and webcam capture',group:'Capture',workspace:'capture',run:()=>captureDialog({modal,library,preview})},{name:'Record voiceover',group:'Capture',workspace:'capture',run:actions.recordVoiceover},
{name:'Install offline AI models',group:'AI Lab',workspace:'ai',run:offlineModelsDialog},{name:'Smart editing and transcript tools',group:'AI Lab',workspace:'ai',run:()=>inspector.show('smart')},
{name:'Color grading',group:'Color',workspace:'color',run:()=>inspector.show('look')},{name:'Toggle color scopes',group:'Color',workspace:'color',run:()=>scopes.toggle()},
{name:'Export video / audio / GIF',group:'Deliver',workspace:'deliver',run:()=>exporter.open()},{name:'Prepare local delivery files',group:'Deliver',workspace:'deliver',run:actions.publish},
{name:'Fit timeline',group:'Edit',run:()=>timeline.fit()},{name:'Split at playhead',group:'Edit',run:split},{name:'Interactive quick start',group:'Help',run:()=>tutorialDialog({modal})},{name:'Help and shortcuts',group:'Help',run:showHelp}
]});

// ------------------------------------------------------------------ keyboard
window.addEventListener('keydown', (e) => {
  if(e.key==='Escape'&&activeModalClose){e.preventDefault();activeModalClose(null);return;}
  if(workspaceUI?.handleKey(e))return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === 's') {
    e.preventDefault();
    save(e.shiftKey);
    return;
  }
  if (ctrl && k === 'o') {
    e.preventDefault();
    openProject();
    return;
  }
  if (ctrl && k === 'e') {
    e.preventDefault();
    exporter.open();
    return;
  }
  if (ctrl && k === 'i') {
    e.preventDefault();
    library.pick();
    return;
  }
  if (isTyping()) return;
  if ($('#modalHost').children.length) {
    if (e.key === 'Escape') $('#modalHost').querySelector('header button')?.click();
    return;
  }
  if (ctrl && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) store.redo();
    else store.undo();
    return;
  }
  if (ctrl && k === 'y') {
    e.preventDefault();
    store.redo();
    return;
  }
  if (ctrl && k === 'd') {
    e.preventDefault();
    duplicate();
    return;
  }
  if (ctrl && k === 'c') {
    e.preventDefault();
    copySelection();
    return;
  }
  if (ctrl && k === 'v') {
    e.preventDefault();
    paste();
    return;
  }
  if (ctrl && k === 'a') {
    e.preventDefault();
    const track = store.selection?.track && !['transition', 'markers'].includes(store.selection.track) ? store.selection.track : 'film';
    const list = store.project[track] || [];
    if (list.length) {
      store.select({ track, id: list[0].id });
      for (const it of list.slice(1)) store.multi.add(`${track}:${it.id}`);
      store.emit({ kind: 'selection' });
    }
    return;
  }
  if (ctrl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    jumpMarker(e.key === 'ArrowRight' ? 1 : -1);
    return;
  }
  if (ctrl) return;
  switch (e.key) {
    case ' ':
      e.preventDefault();
      preview.toggle();
      break;
    case 'j':
    case 'J':
      preview.shuttle(-1);
      break;
    case 'k':
    case 'K':
      preview.pause();
      break;
    case 'l':
    case 'L':
      preview.shuttle(1);
      break;
    case 's':
    case 'S':
      split();
      break;
    case 'm':
    case 'M':
      addMarker();
      break;
    case 'Delete':
    case 'Backspace':
      deleteSelected();
      break;
    case 'ArrowLeft':
      e.preventDefault();
      if (e.shiftKey) preview.seek(preview.time - 1);
      else preview.step(-1);
      break;
    case 'ArrowRight':
      e.preventDefault();
      if (e.shiftKey) preview.seek(preview.time + 1);
      else preview.step(1);
      break;
    case 'Home':
      preview.seek(0);
      break;
    case 'End':
      preview.seek(1e9);
      break;
    case '+':
    case '=':
      timeline.setZoom(timeline.pps * 1.4);
      break;
    case '-':
    case '_':
      timeline.setZoom(timeline.pps / 1.4);
      break;
    case 'f':
    case 'F':
      toggleFull();
      break;
    case 'Escape':
      store.select(null);
      break;
    case '?':
      showHelp();
      break;
  }
});

// ------------------------------------------------------------------ drag and drop from Explorer
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  document.body.classList.add('dragging-files');
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging-files');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging-files');
  if (e.dataTransfer?.files?.length) {
    const target = store.project.film.length ? null : { track: 'film', time: 0 };
    library.importFiles([...e.dataTransfer.files], target);
  }
});
for (const id of ['#library', '#timeline']) {
  $(id).addEventListener('drop', () => {
    dragDepth = 0;
    document.body.classList.remove('dragging-files');
  });
}

// ------------------------------------------------------------------ window lifecycle
window.snow.onSaveAndClose(async () => {
  const ok = await save();
  if (ok) window.snow.closeNow();
});
window.snow.onOpenProjectFile((p) => openProject(p));

const pending = await window.snow.pendingOpen();
if (pending) {
  try {
    const r = await window.snow.openProject(pending);
    if (r) await loadSerialized(r.json, r.path);
  } catch (e) {
    toast(e.message, 'error');
  }
} else {
  const saved = localStorage.getItem('snowcut.autosave');
  if (saved) {
    const banner = el(
      'div',
      { class: 'banner' },
      el('span', {}, 'SnowCut closed with unsaved work. Restore it?'),
      el('button', {
        class: 'btn small primary',
        onclick: async () => {
          banner.remove();
          try {
            await loadSerialized(saved, localStorage.getItem('snowcut.autosave.path') || null);
            store.setDirty(true);
          } catch {
            toast('Could not restore', 'error');
          }
        },
      }, 'Restore'),
      el('button', {
        class: 'btn small ghost',
        onclick: () => {
          banner.remove();
          localStorage.removeItem('snowcut.autosave');
        },
      }, 'Dismiss')
    );
    document.body.append(banner);
  } else if (!localStorage.getItem('snowcut.welcomed')) {
    localStorage.setItem('snowcut.welcomed', '1');
    setTimeout(showHelp, 400);
  }
}
window.__snowcut = { store, preview, timeline, library, inspector, exporter, scopes, actions, loadSerialized, setAspect, templateDialog, cutToBeat, reframeClip, matchColor: matchColorAction, copySelection, paste, addMarker, startFresh, split, TEMPLATES };
