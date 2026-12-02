// SnowCut 3 panels for the inspector: the Smart tab, and extra sections on
// the Clip tab (keyframes, green screen, masks, footage type, voice presets,
// clip tools, privacy blur) and the Titles and Audio tabs.
import { store, filmTiming, clipDur, aDur, ovDur, srcDur, makeBlur, makeFilmClip } from './store.js';
import { el, icon, fmtTime, clamp, toast } from './util.js';
import { keySection } from './keyui.js';
import { VOICE_PRESETS } from './keys.js';
import { INPUTS, resolveInput } from './colorin.js';
import { applyCuts, fillerRanges, wordRanges, pauseRanges, splitAt, autoEditPlan, syncMic, cuttable, isFiller } from './smart.js';
import { trackBlur, canFindFaces, findFaces } from './tracker.js';
import { blurPosAt } from './preview.js';
import { FONT_CHOICES } from './v3ui.js';

const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '');
const upd = (fn, key) => store.update(fn, { merge: key, source: 'inspector' });
const sec = (title, ...kids) => el('div', { class: 'sec' }, el('h4', {}, ...[].concat(title)), ...kids);
const hint = (t) => el('p', { class: 'hint' }, t);
const status = (task) => el('p', { class: 'hint task', 'data-task': task });
const pct = (v) => `${Math.round(v * 100)}%`;
const row = (label, ctl) => el('div', { class: 'row two' }, el('label', {}, label), ctl);

function seg(options, value, onPick, cls = '') {
  const s = el('div', { class: `seg ${cls}` });
  options.forEach(([id, name, title]) => {
    s.append(
      el(
        'button',
        {
          class: String(id) === String(value) ? 'active' : '',
          title: title || null,
          onclick: (e) => {
            for (const b of s.children) b.classList.remove('active');
            e.currentTarget.classList.add('active');
            onPick(id);
          },
        },
        name
      )
    );
  });
  return s;
}
function slider({ label, min, max, step = 0.01, value, fmt = (v) => v, onInput, def }) {
  const out = el('output', {}, fmt(value));
  const input = el('input', { type: 'range', min, max, step, value });
  const paint = () => input.style.setProperty('--p', `${((input.value - min) / (max - min)) * 100}%`);
  paint();
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    out.textContent = fmt(v);
    paint();
    onInput(v);
  });
  if (def !== undefined) input.addEventListener('dblclick', () => ((input.value = def), (out.textContent = fmt(def)), paint(), onInput(def)));
  return el('div', { class: 'row' }, el('label', {}, label), input, out);
}
function toggle(label, checked, onChange) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, el('span', {}, label), input, el('span', { class: 'knob' }));
}
function select(options, value, onChange) {
  const s = el('select', { class: 'field' }, ...options.map(([v, n]) => el('option', { value: v }, n)));
  s.value = value;
  s.addEventListener('change', () => onChange(s.value));
  return s;
}
const busyBtn = (label, iconName, fn, cls = 'btn small') => {
  const b = el('button', { class: cls, html: `${iconName ? icon(iconName, 14) : ''} ${label}` });
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn(b);
    } catch (e) {
      toast(cleanErr(e), 'error', 6000);
    } finally {
      b.disabled = false;
    }
  };
  return b;
};

// ------------------------------------------------------------------ footage type (HDR / LOG)
export function footageSection(insp, item, track) {
  const m = store.mediaById(item.mediaId);
  if (!m || m.kind !== 'video') return null;
  const get = (p) => p[track].find((x) => x.id === item.id);
  const cur = item.color?.input || 'auto';
  const eff = resolveInput(cur, m);
  const note = eff
    ? m.rawProxy
      ? `Converting ${INPUTS.find((x) => x.id === eff)?.name} to normal video. Looks and color fixes apply after.`
      : 'Preparing an accurate preview copy...'
    : m.hdr
      ? 'HDR detected.'
      : 'Normal video. Pick LOG if you filmed flat and gray on purpose (Apple Log, S-Log3, V-Log).';
  return sec(
    'Footage type',
    select(INPUTS.map((x) => [x.id, `${x.name}${x.id === 'auto' && m.hdr ? ` (found ${m.hdr.toUpperCase()})` : ''}`]), cur, (v) => {
      upd((p) => (get(p).color = { ...(get(p).color || {}), input: v }), 'input');
      if (resolveInput(v, m)) insp.actions.ensureRawProxy?.(m);
      insp.render();
    }),
    status(`rawproxy:${m.path}`),
    hint(note)
  );
}

// ------------------------------------------------------------------ film clip extras
export function filmClipExtras(insp, item) {
  const out = [];
  const p = store.project;
  const m = item.mediaId ? store.mediaById(item.mediaId) : null;
  if (item.kind === 'video' || item.kind === 'image') {
    const ks = keySection(item, 'camera', insp.preview);
    insp.refreshers.push(ks.refresh);
    out.push(ks);
  }
  if (item.kind === 'video') {
    out.push(footageSection(insp, item, 'film'));
    const tools = sec(
      'Clip tools',
      el(
        'div',
        { class: 'btn-row wrap' },
        busyBtn('Split into shots', 'scissors', async () => {
          const times = await window.snow.detectScenes(m.path, { threshold: 0.3, from: item.in, to: item.out });
          let n = 0;
          store.update((pp) => (n = splitAt(pp, item.id, times)));
          toast(n ? `Split into ${n + 1} shots` : 'No shot changes found in this clip', 'ok');
        }),
        busyBtn('Freeze frame', 'pause', () => insp.actions.freezeFrame?.(item.id)),
        busyBtn('Hold last frame', 'end', () => insp.actions.holdLastFrame?.(item.id)),
        busyBtn(m?.reversedFrom ? 'Play forward again' : 'Reverse', 'back', () => insp.actions.reverseClip?.(item.id)),
        busyBtn('Sync a separate mic...', 'mic', () => insp.actions.syncMicDialog?.(item.id))
      ),
      status(`scenes:${m?.path || ''}`),
      status(`reverse:${m?.reversedFrom || m?.path || ''}`),
      status('sync'),
      hint('Freeze holds the picture at the playhead for 2 seconds. Sync lines up audio from a separate recorder or lav mic by listening to both.')
    );
    out.push(tools);
  }
  return out.filter(Boolean);
}

export function voicePresetRow(item, track) {
  const get = (p) => p[track].find((x) => x.id === item.id);
  const key = track === 'film' ? 'voicePreset' : 'preset';
  return el(
    'div',
    {},
    row('Voice preset', select(VOICE_PRESETS.map((v) => [v.id, `${v.name} - ${v.sub}`]), item[key] || 'none', (v) => upd((p) => (get(p)[key] = v), 'preset'))),
    hint('Shapes the sound of a voice: Broadcast for narration, Radio or Phone for effect. You hear it in the preview.')
  );
}

// ------------------------------------------------------------------ overlay extras
export function overlayExtras(insp, o) {
  const get = (p) => p.overlay.find((x) => x.id === o.id);
  const out = [];
  const ks = keySection(o, 'overlay', insp.preview);
  insp.refreshers.push(ks.refresh);
  out.push(ks);
  // green screen
  const k = o.key || null;
  const keyOn = !!k?.color;
  const setKey = (patch) => upd((p) => (get(p).key = { color: '#00b140', similarity: 0.3, blend: 0.1, spill: 'green', ...(get(p).key || {}), ...patch }), 'key');
  const keySec = sec(
    'Green screen',
    toggle('Remove the background color', keyOn, (v) => {
      upd((p) => (get(p).key = v ? { color: '#00b140', similarity: 0.3, blend: 0.1, spill: 'green' } : null), 'keyon');
      insp.render();
    })
  );
  if (keyOn) {
    const custom = el('input', { type: 'color', value: k.color });
    custom.addEventListener('input', () => setKey({ color: custom.value }));
    keySec.append(
      row('Screen color', el('div', { class: 'swatches' }, el('button', { class: 'btn small', onclick: () => (setKey({ color: '#00b140', spill: 'green' }), insp.render()) }, 'Green'), el('button', { class: 'btn small', onclick: () => (setKey({ color: '#0047bb', spill: 'blue' }), insp.render()) }, 'Blue'), el('label', { class: 'swatch custom', title: 'Pick the exact color', style: { background: k.color } }, custom), busyBtn('Pick from video', 'wand', async () => setKey({ color: await insp.actions.sampleOverlayColor?.(o.id) })))),
      slider({ label: 'Strength', min: 0.05, max: 0.6, value: k.similarity ?? 0.3, fmt: pct, def: 0.3, onInput: (v) => setKey({ similarity: v }) }),
      slider({ label: 'Soft edges', min: 0, max: 0.4, value: k.blend ?? 0.1, fmt: pct, def: 0.1, onInput: (v) => setKey({ blend: v }) }),
      toggle('Remove green or blue spill on edges', !!k.spill, (v) => setKey({ spill: v ? (k.color.toLowerCase() === '#0047bb' ? 'blue' : 'green') : null })),
      hint('Raise Strength until the screen disappears, then add Soft edges for hair. Even lighting on the screen works best.')
    );
  } else keySec.append(hint('For footage shot in front of a green or blue screen: the screen turns see-through so your film shows behind.'));
  out.push(keySec);
  // mask
  const mk = o.mask || null;
  const setMask = (patch) => upd((p) => (get(p).mask = { shape: 'ellipse', x: 0.5, y: 0.5, w: 0.8, h: 0.8, feather: 0.06, invert: false, ...(get(p).mask || {}), ...patch }), 'mask');
  const maskSec = sec(
    'Mask',
    seg([['none', 'None'], ['ellipse', 'Oval'], ['rect', 'Box'], ['round', 'Rounded'], ['diamond','Diamond'], ['star','Star'], ['polygon','Draw polygon']], mk?.shape || 'none', (id) => {
      if (id === 'none') upd((p) => (get(p).mask = null), 'mshape');
      else setMask({ shape: id });
      insp.render();
    })
  );
  if (mk) {
    if(mk.shape==='polygon'){
      const grid=el('canvas',{width:240,height:160,style:{width:'100%',height:'auto',border:'1px solid var(--line)',cursor:'crosshair',background:'#10151b'}});
      const read=()=>get(store.project)?.mask?.points||[];
      function paint(){
        const g=grid.getContext('2d'),w=grid.width,h=grid.height,pts=read();
        g.clearRect(0,0,w,h);g.strokeStyle='#394350';g.lineWidth=1;
        for(let j=1;j<4;j++){g.beginPath();g.moveTo(w*j/4,0);g.lineTo(w*j/4,h);g.moveTo(0,h*j/4);g.lineTo(w,h*j/4);g.stroke();}
        if(pts.length){g.beginPath();pts.forEach((p,j)=>j?g.lineTo(p.x*w,p.y*h):g.moveTo(p.x*w,p.y*h));if(pts.length>=3){g.closePath();g.fillStyle='rgba(234,197,125,.18)';g.fill();}g.strokeStyle='#eac57d';g.stroke();}
        for(const p of pts){g.beginPath();g.arc(p.x*w,p.y*h,3,0,Math.PI*2);g.fillStyle='#eac57d';g.fill();}
      }
      grid.addEventListener('pointerdown',ev=>{
        const r=grid.getBoundingClientRect(),pts=read();
        if(pts.length>=64)return toast('Polygon limit is 64 points.','error');
        setMask({points:[...pts,{x:clamp((ev.clientX-r.left)/r.width,0,1),y:clamp((ev.clientY-r.top)/r.height,0,1)}]});paint();
      });
      maskSec.append(hint('Click to draw polygon vertices. Three or more points close the shape.'),grid,
        el('div',{class:'btn-row'},el('button',{class:'btn small',onclick:()=>{setMask({points:read().slice(0,-1)});paint();}},'Undo point'),
        el('button',{class:'btn small',onclick:()=>{setMask({points:[]});paint();}},'Clear polygon')));paint();
    }
    maskSec.append(
      slider({ label: 'Width', min: 0.05, max: 1.2, value: mk.w, fmt: pct, def: 0.8, onInput: (v) => setMask({ w: v }) }),
      slider({ label: 'Height', min: 0.05, max: 1.2, value: mk.h, fmt: pct, def: 0.8, onInput: (v) => setMask({ h: v }) }),
      slider({ label: 'Left / right', min: 0, max: 1, value: mk.x, fmt: pct, def: 0.5, onInput: (v) => setMask({ x: v }) }),
      slider({ label: 'Up / down', min: 0, max: 1, value: mk.y, fmt: pct, def: 0.5, onInput: (v) => setMask({ y: v }) }),
      slider({ label: 'Feather', min: 0, max: 0.4, value: mk.feather ?? 0.06, fmt: pct, def: 0.06, onInput: (v) => setMask({ feather: v }) }),
      toggle('Invert (cut a hole instead)', !!mk.invert, (v) => setMask({ invert: v })),
      hint(o.mode === 'pip' ? 'Shapes the picture-in-picture window (the border is turned off while masked).' : 'Shows only part of the overlay, with soft edges.')
    );
  } else maskSec.append(hint('Shape the overlay: a round picture in picture, a soft spotlight, or reveal just one part of a shot.'));
  out.push(maskSec);
  out.push(footageSection(insp, o, 'overlay'));
  return out.filter(Boolean);
}

// ------------------------------------------------------------------ privacy blur box
export function renderBlur(insp, b, delBtn) {
  const get = (p) => p.blur.find((x) => x.id === b.id);
  const body = insp.body;
  const local = clamp(insp.preview.time - b.start, 0, b.dur);
  const label = el('input', { class: 'field', value: b.label || '', placeholder: 'What is hidden (e.g. name tape, face)' });
  label.addEventListener('input', () => upd((p) => (get(p).label = label.value), `bl-${b.id}`));
  const tracked = (b.pts || []).length > 1;
  const prog = status(`track:${b.id}`);
  body.append(
    el('div', { class: 'sel-head' }, el('div', { class: 'thumb', style: { background: 'repeating-linear-gradient(45deg,#2a3340,#2a3340 6px,#1d232c 6px,#1d232c 12px)' }, html: `<div style="display:grid;place-items:center;height:100%">${icon('eye', 20)}</div>` }), el('div', {}, el('div', { class: 't' }, 'Privacy blur'), el('div', { class: 's' }, `${fmtTime(b.start)} to ${fmtTime(b.start + b.dur)}${tracked ? ` · tracked (${b.pts.length} points)` : ''}`))),
    sec(
      'Hide with',
      seg([['blur', 'Blur'], ['pixelate', 'Pixelate'], ['black', 'Black bar']], b.style || 'blur', (id) => {
        upd((p) => {
          get(p).style = id;
          if (id === 'black') get(p).shape = 'rect';
        }, 'bstyle');
        insp.render();
      }),
      b.style !== 'black' ? seg([['ellipse', 'Oval'], ['rect', 'Box']], b.shape || 'ellipse', (id) => upd((p) => (get(p).shape = id), 'bshape')) : null,
      b.style !== 'black' ? slider({ label: 'Strength', min: 0.2, max: 1, value: b.strength ?? 0.7, fmt: pct, def: 0.7, onInput: (v) => upd((p) => (get(p).strength = v), 'bstr') }) : null,
      slider({ label: 'Width', min: 0.03, max: 1, value: b.w, fmt: pct, onInput: (v) => upd((p) => (get(p).w = v), 'bw') }),
      slider({ label: 'Height', min: 0.03, max: 1, value: b.h, fmt: pct, onInput: (v) => upd((p) => (get(p).h = v), 'bh') }),
      label,
      hint('Drag the box on the picture to place it, or its corner to resize. Moving it at different moments makes it follow by hand.')
    ),
    sec(
      'Follow it',
      el(
        'div',
        { class: 'btn-row wrap' },
        busyBtn('Track from playhead', 'wand', async (btn) => {
          const ctrl = { aborted: false };
          insp.trackCtrl = ctrl;
          const r = await trackBlur(insp.preview, b.id, {
            from: local,
            to: b.dur,
            onProgress: (pp) => (prog.textContent = `Tracking ${Math.round(pp * 100)}%`),
            signal: ctrl,
          });
          store.update((p) => {
            const it = get(p);
            const keep = (it.pts || []).filter((q) => q.t < local - 1e-3);
            it.pts = [...keep, ...r.pts];
          });
          prog.textContent = r.lost ? `Lost it at ${fmtTime(b.start + r.pts[r.pts.length - 1].t)}. Move the box there and track again.` : `Tracked ${r.pts.length} points.`;
        }, 'btn small primary'),
        el('button', { class: 'btn small', onclick: () => insp.trackCtrl && (insp.trackCtrl.aborted = true) }, 'Stop'),
        tracked ? el('button', { class: 'btn small ghost', onclick: () => upd((p) => (get(p).pts = [{ t: 0, ...blurPosAt(get(p), local) }]), 'bclear') }, 'Clear tracking') : null
      ),
      prog,
      hint('Put the playhead on a clear view of the subject, center the box on it, then track. Check the result by playing it back.')
    ),
    sec(
      'Timing',
      row('Starts at', numInput(b.start, 0, 36000, (v) => upd((p) => (get(p).start = v), 'bst'))),
      row('Duration', numInput(b.dur, 0.2, 36000, (v) => upd((p) => (get(p).dur = v), 'bdur'))),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn small', onclick: () => insp.actions.duplicate?.() }, 'Duplicate'), delBtn)
    )
  );
}
function numInput(value, min, max, onChange) {
  const i = el('input', { class: 'num', type: 'number', step: 0.1, min, max, value: Number(value).toFixed(2) });
  i.addEventListener('change', () => {
    const v = clamp(parseFloat(i.value) || 0, min, max);
    i.value = v.toFixed(2);
    onChange(v);
  });
  return i;
}

// ------------------------------------------------------------------ titles tab extras
export const LANGS = [
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt-BR', 'Portuguese (Brazil)'],
  ['it', 'Italian'],
  ['ko', 'Korean'],
  ['ja', 'Japanese'],
  ['zh', 'Chinese'],
  ['ar', 'Arabic'],
  ['uk', 'Ukrainian'],
  ['pl', 'Polish'],
  ['nl', 'Dutch'],
  ['en-US', 'English'],
];
export function captionsExtras(insp) {
  const p = store.project;
  const caps = p.titles.filter((t) => t.caption);
  if (!caps.length) return null;
  const langs = Object.keys(caps[0]?.tr || {});
  const keyIn = el('input', { class: 'field', type: 'password', placeholder: 'DeepL API key (free at deepl.com/pro-api)' });
  window.snow.hasSecret('deepl').then((h) => (keyIn.placeholder = h ? 'DeepL key saved (paste a new one to replace)' : keyIn.placeholder));
  insp.trLang = insp.trLang || 'es';
  return sec(
    'Caption languages',
    row('In the video', seg([['burn', 'Burned in'], ['file', 'Separate file'], ['both', 'Both']], p.captions?.mode || 'burn', (id) => upd((pp) => (pp.captions = { ...(pp.captions || {}), mode: id }), 'capmode'))),
    hint('Burned in: always visible. Separate file: viewers can turn them on and off (an .srt is saved next to your video). Both: burned in, plus the .srt files.'),
    langs.length ? row('Show language', select([['', 'Original'], ...langs.map((l) => [l, LANGS.find((x) => x[0] === l)?.[1] || l])], p.captions?.lang || '', (v) => upd((pp) => (pp.captions = { ...(pp.captions || {}), lang: v }), 'caplang'))) : null,
    el('div', { style: { height: '6px' } }),
    row('Translate to', select(LANGS, insp.trLang, (v) => (insp.trLang = v))),
    el('div', { class: 'btn-row', style: { margin: '6px 0' } }, keyIn, el('button', { class: 'btn small', onclick: async () => (await window.snow.setSecret('deepl', keyIn.value.trim()), (keyIn.value = ''), toast('DeepL key saved (encrypted)', 'ok')) }, 'Save')),
    el(
      'div',
      { class: 'btn-row wrap' },
      busyBtn('Translate captions', 'globe', async () => {
        const list = store.project.titles.filter((t) => t.caption);
        const out = await window.snow.translate(list.map((t) => t.text), insp.trLang);
        store.update((pp) => {
          pp.titles.filter((t) => t.caption).forEach((t, i) => (t.tr = { ...(t.tr || {}), [insp.trLang]: out[i] }));
        });
        toast(`Translated ${out.length} captions`, 'ok');
        insp.render();
      }, 'btn small primary'),
      busyBtn('English captions from any language (offline)', 'wand', () => insp.makeCaptions({ translate: true }))
    ),
    langs.length ? el('div', { class: 'btn-row wrap' }, ...langs.map((l) => el('button', { class: 'btn small', onclick: () => insp.exportSrt(l) }, `Save ${l} .srt`))) : null,
    hint('DeepL translates into 30+ languages with your own free key. The offline option listens again and writes English captions for speech in other languages.')
  );
}
export function titleFontRow(t, getT) {
  const kitFonts = [...document.fonts].map((f) => f.family.replace(/"/g, '')).filter((f, i, a) => a.indexOf(f) === i && !FONT_CHOICES.includes(f));
  return row('Font', select([...FONT_CHOICES, ...kitFonts].map((f) => [f, f || 'Style default']), t.font || '', (v) => upd((p) => (getT(p).font = v || undefined), 'tfont')));
}

// ------------------------------------------------------------------ audio tab extras
export function audioExtras(insp) {
  const p = store.project;
  return sec(
    'Sound effects and recording',
    slider({ label: 'Sound FX level', min: 0, max: 2, value: p.audio.sfxVolume ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pr) => (pr.audio.sfxVolume = v), 'sfxv') }),
    el('div', { class: 'btn-row wrap' }, el('button', { class: 'btn small', html: `${icon('bolt', 14)} Sound effects library`, onclick: () => insp.actions.soundLibrary?.() }), el('button', { class: 'btn small', html: `${icon('record', 14)} Record voiceover`, onclick: () => insp.actions.recordVoiceover?.() })),
    hint('Sound effects sit on their own track and never get ducked. Recording plays your film so you can narrate to the picture, and can replace a single line.')
  );
}

// ------------------------------------------------------------------ SMART tab
export function renderSmart(insp) {
  const p = store.project;
  const body = insp.body;
  const items = filmTiming(p.film).items.filter((it) => it.clip.kind === 'video');
  const talk = items.filter((it) => store.mediaById(it.clip.mediaId)?.hasAudio);
  insp.sm = insp.sm || { ripple: true, quiet: -38, min: 0.7, pad: 0.2, every: 2, length: 0, model: 'base' };
  const sm = insp.sm;

  // ---- transcript
  const tr = sec(['Edit by transcript', el('span', { class: 'sub' }, 'delete words, the video follows')]);
  const haveWords = talk.some((it) => store.mediaById(it.clip.mediaId)?.words);
  tr.append(
    el(
      'div',
      { class: 'btn-row wrap' },
      busyBtn(haveWords ? 'Transcribe again' : 'Transcribe my clips', 'text', async () => {
        if (!talk.length) throw new Error('Add video clips with sound to the Film track first.');
        const done = new Set();
        for (const it of talk) {
          const m = store.mediaById(it.clip.mediaId);
          if (done.has(m.id)) continue;
          done.add(m.id);
          m.words = await window.snow.transcribeMedia(m.path, { model: `${sm.model}.en`, language: 'en', prompt: 'Um, uh, so, like, you know, I mean, uh, hmm.' });
        }
        store.emit({ kind: 'media' });
        insp.render();
      }, 'btn small primary'),
      seg([['base', 'Standard'], ['small', 'High accuracy']], sm.model, (id) => (sm.model = id))
    ),
    status('transcript')
  );
  if (haveWords) {
    const words = [];
    for (const it of talk) {
      const c = it.clip;
      const m = store.mediaById(c.mediaId);
      if (!m?.words || !cuttable(c)) continue;
      m.words.forEach((w, i) => {
        if (w.end < c.in || w.start > c.out) return;
        words.push({ clip: c, i, w, t: it.start + (w.start - c.in) / (c.speed || 1), list: m.words });
      });
    }
    insp.wordSel = insp.wordSel || new Set();
    const box = el('div', { class: 'transcript', tabindex: 0 });
    let anchor = null;
    words.forEach((x, k) => {
      const span = el('span', { class: `w${isFiller(x.w.text) ? ' filler' : ''}${insp.wordSel.has(k) ? ' sel' : ''}`, 'data-k': k, 'data-t': x.t }, x.w.text.trim() + ' ');
      span.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (e.shiftKey && anchor != null) {
          const [a, b] = [Math.min(anchor, k), Math.max(anchor, k)];
          insp.wordSel = new Set(Array.from({ length: b - a + 1 }, (_, j) => a + j));
        } else if (e.ctrlKey) {
          if (insp.wordSel.has(k)) insp.wordSel.delete(k);
          else insp.wordSel.add(k);
          anchor = k;
        } else {
          insp.wordSel = new Set([k]);
          anchor = k;
          insp.preview.seek(x.t);
        }
        for (const n of box.children) n.classList.toggle('sel', insp.wordSel.has(Number(n.dataset.k)));
        cutBtn.disabled = !insp.wordSel.size;
      });
      box.append(span);
      if (words[k + 1] && words[k + 1].clip !== x.clip) box.append(el('span', { class: 'clip-break' }, '|'));
    });
    const cutWords = () => {
      const cuts = new Map();
      for (const k of insp.wordSel) {
        const x = words[k];
        if (!x) continue;
        const list = cuts.get(x.clip.id) || [];
        list.push(...wordRanges(x.clip, x.list, [x.i]));
        cuts.set(x.clip.id, list);
      }
      let r;
      store.update((pp) => (r = applyCuts(pp, cuts, { ripple: sm.ripple })));
      insp.wordSel = new Set();
      toast(`Cut ${r.cuts} part(s), ${r.removed.toFixed(1)}s shorter`, 'ok');
    };
    box.addEventListener('keydown', (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && insp.wordSel.size) {
        e.preventDefault();
        e.stopPropagation();
        cutWords();
      }
    });
    const cutBtn = el('button', { class: 'btn small danger', html: `${icon('scissors', 14)} Cut selected words`, disabled: !insp.wordSel.size, onclick: cutWords });
    const fillers = words.filter((x) => isFiller(x.w.text)).length;
    tr.append(
      box,
      el('div', { class: 'btn-row wrap' }, cutBtn, el('button', {
        class: 'btn small',
        disabled: !fillers,
        onclick: () => {
          const cuts = new Map();
          for (const it of talk) {
            const m = store.mediaById(it.clip.mediaId);
            if (!m?.words) continue;
            const r = fillerRanges(it.clip, m.words);
            if (r.length) cuts.set(it.clip.id, r);
          }
          let r;
          store.update((pp) => (r = applyCuts(pp, cuts, { ripple: sm.ripple })));
          toast(`Removed ${r.cuts} filler word(s)`, 'ok');
        },
      }, `Remove ${fillers} filler word${fillers === 1 ? '' : 's'} (um, uh)`)),
      hint('Click a word to jump there. Shift+click selects a range, Ctrl+click adds words. Press Delete to cut them from the video. Filler words are underlined.')
    );
    insp.highlightWord = (t) => {
      let best = null;
      for (const n of box.children) {
        if (!n.dataset.t) continue;
        if (Number(n.dataset.t) <= t + 0.02) best = n;
        n.classList.remove('now');
      }
      best?.classList.add('now');
    };
  } else {
    tr.append(hint('SnowCut writes down every word said in your Film clips (offline, on your PC). Then you edit the talk like a document: delete a sentence and it is cut from the video. Windows only.'));
  }
  tr.append(toggle('Keep titles, captions, overlays and voice in sync (ripple)', sm.ripple, (v) => (sm.ripple = v)));
  body.append(tr);

  // ---- pauses
  body.append(
    sec(
      'Tighten pauses',
      row('Quiet means below', seg([[-45, 'Very quiet'], [-38, 'Quiet'], [-30, 'Noisy room']], sm.quiet, (id) => (sm.quiet = id))),
      slider({ label: 'Longer than', min: 0.3, max: 2.5, step: 0.05, value: sm.min, fmt: (v) => `${v.toFixed(2)}s`, def: 0.7, onInput: (v) => (sm.min = v) }),
      slider({ label: 'Keep a breath of', min: 0, max: 0.5, step: 0.01, value: sm.pad, fmt: (v) => `${v.toFixed(2)}s`, def: 0.2, onInput: (v) => (sm.pad = v) }),
      el(
        'div',
        { class: 'btn-row' },
        busyBtn('Remove pauses from film clips', 'scissors', async () => {
          if (!talk.length) throw new Error('Add video clips with sound to the Film track first.');
          const cuts = new Map();
          const cache = new Map();
          for (const it of talk) {
            const m = store.mediaById(it.clip.mediaId);
            if (!cuttable(it.clip)) continue;
            const key = `${m.id}|${sm.quiet}|${sm.min}`;
            if (!cache.has(key)) cache.set(key, await window.snow.detectSilence(m.path, { noise: sm.quiet, min: Math.max(0.2, sm.min * 0.8) }));
            const r = pauseRanges(it.clip, cache.get(key), { min: sm.min, pad: sm.pad });
            if (r.length) cuts.set(it.clip.id, r);
          }
          if (!cuts.size) return toast('No pauses that long were found.');
          let r;
          store.update((pp) => (r = applyCuts(pp, cuts, { ripple: sm.ripple })));
          toast(`Removed ${r.cuts} pause(s), ${r.removed.toFixed(1)}s shorter`, 'ok');
        }, 'btn small primary')
      ),
      hint('Great for interviews and talking to camera. Undo (Ctrl+Z) brings everything back.')
    )
  );

  // ---- scenes
  body.append(
    sec(
      'Split into shots',
      el('div', { class: 'btn-row' }, busyBtn('Find shot changes in all film clips', 'scissors', async () => {
        let total = 0;
        for (const it of filmTiming(store.project.film).items) {
          const c = it.clip;
          if (!cuttable(c)) continue;
          const m = store.mediaById(c.mediaId);
          const times = await window.snow.detectScenes(m.path, { threshold: 0.3, from: c.in, to: c.out });
          store.update((pp) => (total += splitAt(pp, c.id, times)));
        }
        toast(total ? `Made ${total} new cut(s) at shot changes` : 'No shot changes found', 'ok');
      })),
      status('scenes'),
      hint('For long recordings with many shots (like a phone video or a drone flight): every camera change becomes its own clip, ready to trim or reorder.')
    )
  );

  // ---- auto edit to music
  const music = p.music[0];
  const mm = music && store.mediaById(music.mediaId);
  const visuals = store.media.filter((m) => (m.kind === 'video' || m.kind === 'image') && m.status === 'ready' && !m.sfx);
  body.append(
    sec(
      'Auto edit to music',
      mm ? hint(mm.beats ? `${mm.name}: ${mm.bpm} BPM` : `Finding the beat in ${mm.name}...`) : hint('Add a song to the Music track first.'),
      row('Cut every', seg([[1, 'Beat'], [2, '2 beats'], [4, '4 beats'], [8, '8 beats']], sm.every, (id) => (sm.every = id))),
      row('Length', seg([[0, 'Whole song'], [15, '15s'], [30, '30s'], [60, '60s']], sm.length, (id) => (sm.length = id))),
      el('div', { class: 'btn-row' }, busyBtn(`Make the edit from ${visuals.length} clip(s)`, 'music', async () => {
        if (!mm?.beats) throw new Error('Add music with a clear beat to the Music track first.');
        if (!visuals.length) throw new Error('Import some videos or photos first.');
        const beats = insp.actions.beatTimes();
        const clips = autoEditPlan({ beats, sources: visuals, every: sm.every, length: sm.length });
        if (!clips.length) throw new Error('The song is too short for that.');
        store.update((pp) => {
          pp.film = clips;
          const end = clips.reduce((s, c) => s + clipDur(c), 0);
          const mc = pp.music[0];
          if (mc && mc.start + aDur(mc) > end) {
            mc.out = mc.in + (end - mc.start);
            mc.fadeOut = Math.min(2, end / 4);
          }
        });
        insp.actions.fitTimeline?.();
        toast(`Built a ${clips.length}-cut edit on the beat. Ctrl+Z to undo.`, 'ok', 5000);
      }, 'btn small primary')),
      hint('Uses every video and photo in your media, cut on the beat, with motion on photos. Replaces the Film track (undo brings it back).')
    )
  );
  if (mm && !mm.beats) insp.actions.analyzeBeats?.(mm);

  // ---- privacy
  body.append(
    sec(
      'Privacy blur (OPSEC)',
      el(
        'div',
        { class: 'btn-row wrap' },
        ...[['blur', 'Blur box'], ['pixelate', 'Pixelate box'], ['black', 'Black bar']].map(([style, name]) =>
          el('button', {
            class: 'btn small',
            html: `${icon('eye', 14)} ${name}`,
            onclick: () => {
              const b = makeBlur(insp.preview.time, style);
              if (style === 'black') Object.assign(b, { w: 0.4, h: 0.08 });
              store.update((pp) => pp.blur.push(b));
              store.select({ track: 'blur', id: b.id });
            },
          })
        ),
        canFindFaces()
          ? busyBtn('Find faces here', 'wand', async () => {
              const faces = await findFaces(insp.preview);
              if (!faces.length) return toast('No faces found in this frame.');
              const ids = [];
              store.update((pp) => {
                for (const f of faces) {
                  const b = makeBlur(insp.preview.time, 'blur');
                  Object.assign(b, { w: f.w, h: f.h, pts: [{ t: 0, x: f.x, y: f.y }], label: 'Face' });
                  pp.blur.push(b);
                  ids.push(b.id);
                }
              });
              store.select({ track: 'blur', id: ids[0] });
              toast(`Found ${faces.length} face(s). Track each one to follow it.`, 'ok');
            })
          : null
      ),
      hint('Hide faces of people who did not agree to be filmed, name tapes, unit patches, license plates, screens and badges. Each box can follow its subject (Track it on the Clip tab).')
    )
  );

  // ---- share and brand
  body.append(
    sec(
      'Share and brand',
      el(
        'div',
        { class: 'btn-row wrap' },
        el('button', { class: 'btn small', html: `${icon('flag', 14)} YouTube chapters`, onclick: () => insp.actions.chapters?.() }),
        el('button', { class: 'btn small', html: `${icon('photo', 14)} Thumbnail maker`, onclick: () => insp.actions.thumbnail?.() }),
        el('button', { class: 'btn small', html: `${icon('upload', 14)} Publish`, onclick: () => insp.actions.publish?.() }),
        el('button', { class: 'btn small', html: `${icon('brand', 14)} Brand kit`, onclick: () => insp.actions.brandKit?.() })
      ),
      hint('Chapters come from your named markers. Publish uploads straight to YouTube with title, description, captions and thumbnail.')
    )
  );
}
