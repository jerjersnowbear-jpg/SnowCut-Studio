// Right-hand panel: Look, Titles, Audio and the selected clip.
import { store, filmTiming, trackLocked, clipDur, aDur, ovDur, srcDur, makeTitle, makeTitleCard, fillSlot, TRANSITIONS, MOTIONS, TITLE_ANIMS, NO_COLOR, ASPECTS } from './store.js';
import { PRESETS, LETTERBOX, lookFunction, applyToImageData, parseCube, matchColor } from './looks.js';
import { TITLE_STYLES, TITLE_COLORS, CARD_COLORS, drawTitle, drawTitleCard } from './overlays.js';
import { groupWords, captionsToTitles, toSrt } from './captions.js';
import { captionJob } from './exporter.js';
import { el, icon, fmtTime, clamp, debounce, toast, mediaUrl } from './util.js';
import { normalizeCrop } from './visual-edit.js';
import { renderSmart, filmClipExtras, voicePresetRow, overlayExtras, renderBlur, captionsExtras, titleFontRow, audioExtras } from './inspector3.js';

const TABS = [
  { id: 'look', name: 'Look', icon: 'sparkle' },
  { id: 'titles', name: 'Titles', icon: 'text' },
  { id: 'audio', name: 'Audio', icon: 'volume' },
  { id: 'narration', name: 'Voiceover', icon: 'mic' },
  { id: 'smart', name: 'Smart', icon: 'wand' },
  { id: 'selected', name: 'Clip', icon: 'film' },
];

const TX_SWATCH = {
  none: 'linear-gradient(90deg,#6cb8ff 50%,#e6c17a 50%)',
  fade: 'linear-gradient(90deg,#6cb8ff,#e6c17a)',
  black: 'linear-gradient(90deg,#6cb8ff,#000 45%,#000 55%,#e6c17a)',
  white: 'linear-gradient(90deg,#6cb8ff,#fff 45%,#fff 55%,#e6c17a)',
  wipe: 'linear-gradient(90deg,#6cb8ff 60%,#e6c17a 60%)',
  slide: 'linear-gradient(90deg,#6cb8ff 30%,#222 30%,#222 34%,#e6c17a 34%)',
  circle: 'radial-gradient(circle,#e6c17a 35%,#6cb8ff 37%)',
  zoom: 'radial-gradient(circle,#6cb8ff 10%,#e6c17a 60%)',
  whip: 'linear-gradient(90deg,#6cb8ff,#9aa 40%,#bba 60%,#e6c17a)',
  glitch: 'repeating-linear-gradient(90deg,#6cb8ff 0 4px,#ff4d8d 4px 6px,#e6c17a 6px 10px)',
  leak: 'radial-gradient(circle at 80% 30%,#ffb04a,#ff6b4a 35%,#6cb8ff 70%)',
  burn: 'radial-gradient(circle,#fff6d8 10%,#ff8a2a 35%,#5a1400 70%)',
};
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4];
const RAMPS = [
  { id: 'off', name: 'Off' },
  { id: 'fs', name: 'Fast to slow', ramp: { from: 2, to: 0.35 } },
  { id: 'sf', name: 'Slow to fast', ramp: { from: 0.35, to: 2 } },
  { id: 'hit', name: 'Speed up', ramp: { from: 1, to: 3 } },
];

const upd = (fn, key) => store.update(fn, { merge: key, source: 'inspector' });
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '');

function slider({ label, min, max, step = 0.01, value, fmt = (v) => v, onInput, def, key }) {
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
  if (def !== undefined) {
    input.title = 'Double-click to reset';
    input.addEventListener('dblclick', () => {
      input.value = def;
      out.textContent = fmt(def);
      paint();
      onInput(def);
    });
  }
  input.dataset.key = key || label;
  return el('div', { class: 'row' }, el('label', {}, label), input, out);
}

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

function toggle(label, checked, onChange) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, el('span', {}, label), input, el('span', { class: 'knob' }));
}

function numField(value, step, min, max, onChange) {
  const i = el('input', { class: 'num', type: 'number', step, min, max, value: Number(value).toFixed(2) });
  i.addEventListener('change', () => {
    const v = clamp(parseFloat(i.value) || 0, min, max);
    i.value = v.toFixed(2);
    onChange(v);
  });
  return i;
}

const pct = (v) => `${Math.round(v * 100)}%`;
const signed = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
const secs = (v) => `${v.toFixed(1)}s`;
const sec = (title, ...kids) => el('div', { class: 'sec' }, el('h4', {}, ...[].concat(title)), ...kids);
const hint = (t) => el('p', { class: 'hint' }, t);
const status = (task) => el('p', { class: 'hint task', 'data-task': task });

function sampleScene(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  const sky = g.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, '#5f8fc4');
  sky.addColorStop(1, '#f0c9a0');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#f7e3b5';
  g.beginPath();
  g.arc(w * 0.72, h * 0.5, h * 0.09, 0, Math.PI * 2);
  g.fill();
  const ground = g.createLinearGradient(0, h * 0.6, 0, h);
  ground.addColorStop(0, '#5c6b3a');
  ground.addColorStop(1, '#1e2414');
  g.fillStyle = ground;
  g.fillRect(0, h * 0.6, w, h * 0.4);
  g.fillStyle = '#2c2420';
  g.fillRect(w * 0.16, h * 0.3, w * 0.13, h * 0.7);
  g.fillStyle = '#d9a47f';
  g.beginPath();
  g.arc(w * 0.225, h * 0.27, h * 0.085, 0, Math.PI * 2);
  g.fill();
  return g.getImageData(0, 0, w, h);
}

function colorSliders(item, get, keyPrefix) {
  const c = { ...NO_COLOR, ...(item.color || {}) };
  const set = (k) => (v) =>
    upd((p) => {
      const it = get(p);
      it.color = { ...NO_COLOR, ...(it.color || {}), [k]: v };
    }, `${keyPrefix}-${k}`);
  return [
    slider({ label: 'Exposure', min: -2, max: 2, value: c.exposure, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`, def: 0, onInput: set('exposure') }),
    slider({ label: 'Contrast', min: -1, max: 1, value: c.contrast, fmt: signed, def: 0, onInput: set('contrast') }),
    slider({ label: 'Saturation', min: -1, max: 1, value: c.saturation, fmt: signed, def: 0, onInput: set('saturation') }),
    slider({ label: 'Warmth', min: -1, max: 1, value: c.warmth, fmt: signed, def: 0, onInput: set('warmth') }),
    slider({ label: 'Tint', min: -1, max: 1, value: c.tint, fmt: signed, def: 0, onInput: set('tint') }),
  ];
}

export class Inspector {
  constructor(root, preview, actions) {
    this.root = root;
    this.preview = preview;
    this.actions = actions;
    this.tab = 'look';
    this.tabsEl = root.querySelector('#tabs');
    this.body = root.querySelector('#tabBody');
    this.tasks = new Map();
    this.refreshers = [];
    let lastRefresh = 0;
    this.tts = { engine: localStorage.getItem('snowcut.tts')==='windows'?'windows':'piper', voice: localStorage.getItem('snowcut.ttsVoice') || '', rate: 1, pitch:0, pronunciation:'', text: '' };
    this.cap = { include: 'voice', lang: 'en', model: 'base', style: null };
    for (const t of TABS) this.tabsEl.append(el('button', { 'data-tab': t.id, 'aria-label':t.name+' properties',title:t.name+' properties', html: `${icon(t.icon, 15)}<span>${t.name}</span>`, onclick: () => this.show(t.id) }));
    this.refreshTiles = debounce(() => this.paintLookTiles(), 120);
    store.on((e) => {
      if (e.source === 'inspector') {
        if (this.tab === 'look') this.refreshTiles();
        return;
      }
      if (e.kind === 'selection' && this.tab !== 'selected' && store.selection) {
        this.show('selected');
        return;
      }
      if (e.kind === 'media' && this.tab !== 'selected' && this.tab !== 'audio') return;
      if (e.source === 'timeline' && this.tab !== 'selected') return;
      if (e.source === 'timeline' && this.body.contains(document.activeElement) && document.activeElement.tagName !== 'BUTTON') return;
      this.render();
    });
    preview.onTime((t, playing) => {
      if (this.tab === 'look' && !playing) this.refreshTiles();
      const now = performance.now();
      if (now - lastRefresh > 80) {
        lastRefresh = now;
        if (this.tab === 'selected') for (const fn of this.refreshers) fn();
        if (this.tab === 'smart') this.highlightWord?.(t);
      }
    });
    window.snow.onTaskProgress((d) => {
      this.tasks.set(d.task, d);
      for (const n of this.body.querySelectorAll('[data-task]')) {
        if (n.dataset.task === d.task || d.task.startsWith(n.dataset.task + ':')) n.textContent = `${d.stage}${d.p != null ? ` ${Math.round(d.p * 100)}%` : ''}`;
      }
    });
    this.show('look');
  }

  show(tab) {
    this.tab = tab;
    for(const b of this.tabsEl.children){const on=b.dataset.tab===tab;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));}
    const ctx=document.getElementById('inspectorContext');if(ctx)ctx.textContent=TABS.find(t=>t.id===tab)?.name||'Clip';
    this.render();
  }

  render() {
    const scroll = this.body.scrollTop;
    this.body.replaceChildren();
    this.refreshers = [];
    this.highlightWord = null;
    if (this.tab === 'look') this.renderLook();
    else if (this.tab === 'titles') this.renderTitles();
    else if (this.tab === 'audio') this.renderAudio();
    else if (this.tab === 'narration') this.body.append(this.ttsSection());
    else if (this.tab === 'smart') renderSmart(this);
    else this.renderSelected();
    this.body.scrollTop = scroll;
  }

  // ------------------------------------------------------------ LOOK
  renderLook() {
    const p = store.project;
    const look = p.look;
    const grid = el('div', { class: 'looks' });
    this.tiles = [];
    const presets = [...PRESETS];
    if (look.lutPath) presets.push({ id: 'custom', name: look.lutName || 'Custom LUT' });
    for (const pr of presets) {
      const cv = el('canvas', { width: 160, height: 90 });
      const b = el(
        'button',
        {
          class: `look${look.preset === pr.id ? ' active' : ''}`,
          onclick: () => {
            upd((pp) => (pp.look.preset = pr.id), 'look-preset');
            for (const x of grid.children) x.classList.remove('active');
            b.classList.add('active');
          },
        },
        cv,
        el('span', {}, pr.name)
      );
      this.tiles.push({ id: pr.id, canvas: cv });
      grid.append(b);
    }
    this.body.append(
      sec(['Cinematic look', el('button', { class: 'btn small ghost', html: `${icon('plus', 13)} .cube LUT`, onclick: () => this.importLut() })], grid, slider({ label: 'Strength', min: 0, max: 1, value: look.intensity, fmt: pct, def: 1, onInput: (v) => upd((pp) => (pp.look.intensity = v), 'look-int') }), hint('Each clip can also get its own color fixes on the Clip tab.'))
    );
    const wide = p.aspect === '16:9';
    this.body.append(
      sec(
        'Film texture',
        slider({ label: 'Film grain', min: 0, max: 1, value: look.grain, fmt: pct, def: 0.15, onInput: (v) => upd((pp) => (pp.look.grain = v), 'grain') }),
        slider({ label: 'Vignette', min: 0, max: 1, value: look.vignette, fmt: pct, def: 0.2, onInput: (v) => upd((pp) => (pp.look.vignette = v), 'vig') }),
        wide ? el('div', { class: 'row two' }, el('label', {}, 'Letterbox'), seg(LETTERBOX.map((l) => [l.id, l.id === 'none' ? 'Off' : l.id, l.name]), look.letterbox, (id) => upd((pp) => (pp.look.letterbox = id), 'lb'))) : null,
        hint(wide ? 'Letterbox adds widescreen cinema bars. 2.39 is the classic movie-theater shape.' : 'Letterbox bars are only for widescreen projects.')
      )
    );
    this.body.append(
      sec(
        ['Fine tune (whole film)', el('button', { class: 'btn small ghost', onclick: () => upd((pp) => Object.assign(pp.look, { exposure: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0 }), 'reset') }, 'Reset')],
        slider({ label: 'Exposure', min: -2, max: 2, value: look.exposure, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`, def: 0, onInput: (v) => upd((pp) => (pp.look.exposure = v), 'exp') }),
        slider({ label: 'Contrast', min: -1, max: 1, value: look.contrast, fmt: signed, def: 0, onInput: (v) => upd((pp) => (pp.look.contrast = v), 'con') }),
        slider({ label: 'Saturation', min: -1, max: 1, value: look.saturation, fmt: signed, def: 0, onInput: (v) => upd((pp) => (pp.look.saturation = v), 'sat') }),
        slider({ label: 'Warmth', min: -1, max: 1, value: look.warmth, fmt: signed, def: 0, onInput: (v) => upd((pp) => (pp.look.warmth = v), 'warm') }),
        slider({ label: 'Tint', min: -1, max: 1, value: look.tint, fmt: signed, def: 0, onInput: (v) => upd((pp) => (pp.look.tint = v), 'tint') })
      )
    );
    this.body.append(
      sec(
        'Open and close',
        slider({ label: 'Fade in', min: 0, max: 5, step: 0.1, value: p.fadeIn, fmt: secs, def: 1, onInput: (v) => upd((pp) => (pp.fadeIn = v), 'fin') }),
        slider({ label: 'Fade out', min: 0, max: 5, step: 0.1, value: p.fadeOut, fmt: secs, def: 1.5, onInput: (v) => upd((pp) => (pp.fadeOut = v), 'fout') }),
        hint('Your film fades up from black at the start and back to black at the end, picture and sound together.')
      )
    );
    // Watermark
    const wm = p.watermark;
    const logo = wm.mediaId ? store.mediaById(wm.mediaId) : null;
    const wmSec = sec(['Logo or watermark', logo ? el('button', { class: 'btn small ghost', onclick: () => store.update((pp) => (pp.watermark.mediaId = null)) }, 'Remove') : null]);
    if (!logo) {
      wmSec.append(el('button', { class: 'btn small', html: `${icon('photo', 14)} Choose logo...`, onclick: () => this.actions.pickLogo?.() }), hint('A PNG with a transparent background works best, like a unit crest or channel logo.'));
    } else {
      wmSec.append(
        el('div', { class: 'sel-head' }, el('div', { class: 'thumb', style: { backgroundImage: logo.thumb ? `url("${logo.thumb}")` : '', backgroundSize: 'contain', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' } }), el('div', { class: 't' }, logo.name)),
        el('div', { class: 'row two' }, el('label', {}, 'Corner'), seg([['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']], wm.corner, (id) => upd((pp) => (pp.watermark.corner = id), 'wmc'))),
        slider({ label: 'Size', min: 0.04, max: 0.35, value: wm.size, fmt: pct, def: 0.12, onInput: (v) => upd((pp) => (pp.watermark.size = v), 'wms') }),
        slider({ label: 'Opacity', min: 0.1, max: 1, value: wm.opacity, fmt: pct, def: 0.85, onInput: (v) => upd((pp) => (pp.watermark.opacity = v), 'wmo') })
      );
    }
    this.body.append(wmSec);
    this.paintLookTiles();
  }

  paintLookTiles() {
    if (this.tab !== 'look' || !this.tiles) return;
    const look = store.project.look;
    const raw = this.preview.grabRaw(160, 90) || (this._scene ||= sampleScene(160, 90));
    for (const t of this.tiles) {
      if (t.id === 'custom' && !this.preview.customLut) continue;
      const fn = lookFunction({ ...look, preset: t.id, intensity: t.id === 'none' ? 0 : Math.max(0.35, look.intensity) }, this.preview.customLut);
      const img = new ImageData(new Uint8ClampedArray(raw.data), raw.width, raw.height);
      applyToImageData(img, fn);
      t.canvas.getContext('2d').putImageData(img, 0, 0);
    }
  }

  async importLut() {
    const r = await window.snow.pickLut();
    if (!r) return;
    try {
      const lut = parseCube(r.text);
      this.preview.setCustomLut(lut, r.path);
      const name = r.path.split(/[\\/]/).pop().replace(/\.cube$/i, '');
      store.update((p) => {
        p.look.lutPath = r.path;
        p.look.lutName = name;
        p.look.preset = 'custom';
      });
      toast(`LUT "${name}" loaded`, 'ok');
    } catch (e) {
      toast(e.message, 'error', 5000);
    }
  }

  // ------------------------------------------------------------ TITLES
  styleTile(style, sample, onClick, active = false, card = false) {
    const cv = el('canvas', { width: 384, height: 216 });
    const g = cv.getContext('2d');
    sample = { ...sample, size: sample.style === 'lower' || sample.style === 'caption' ? 1.9 : sample.style === 'shorts' ? 1.6 : 2.3 };
    if (card) drawTitleCard(g, 384, 216, sample, { letterbox: 'none' });
    else {
      const bg = g.createLinearGradient(0, 0, 384, 216);
      bg.addColorStop(0, '#2b3a4a');
      bg.addColorStop(1, '#4a3a2a');
      g.fillStyle = bg;
      g.fillRect(0, 0, 384, 216);
      if (style === 'credits') {
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.font = '600 20px Cinzel';
        g.fillText('DIRECTED BY', 192, 80);
        g.font = '400 26px "Playfair Display"';
        g.fillText('Your Name', 192, 116);
        g.globalAlpha = 0.5;
        g.font = '600 20px Cinzel';
        g.fillText('MUSIC', 192, 168);
        g.globalAlpha = 1;
      } else drawTitle(g, 384, 216, sample, { letterbox: 'none' }, 1);
    }
    return el('button', { class: `style${active ? ' active' : ''}`, onclick: onClick }, cv, el('span', {}, TITLE_STYLES.find((s) => s.id === style)?.name || style));
  }

  renderTitles() {
    const p = store.project;
    const grid = el('div', { class: 'styles' });
    for (const s of TITLE_STYLES) {
      grid.append(
        this.styleTile(s.id, makeTitle(s.id, 0), () => {
          const t = makeTitle(s.id, this.preview.time);
          const bf = s.id === 'caption' || s.id === 'shorts' ? p.brand?.captionFont : p.brand?.titleFont;
          if (bf) t.font = bf;
          store.update((pp) => pp.titles.push(t));
          store.select({ track: 'titles', id: t.id });
          this.actions.focusTitleText?.();
        })
      );
    }
    this.body.append(sec('Text over video', grid, hint('Click a style to drop it at the playhead. Pick an animation (rise, slide, type on) on the Clip tab.')));

    const addCard = (where) => {
      const card = makeTitleCard('epic');
      if (where === 'end') {
        card.title.style = 'elegant';
        card.title.text = 'Thank you for watching';
        card.title.sub = '';
      }
      store.update((pp) => {
        if (where === 'start') pp.film.unshift(card);
        else if (where === 'end') pp.film.push(card);
        else {
          const items = filmTiming(pp.film).items;
          const under = items.find((it) => this.preview.time >= it.start && this.preview.time < it.end);
          pp.film.splice(under ? under.index + 1 : pp.film.length, 0, card);
        }
        if (pp.film[0]) pp.film[0].transition = { type: 'none', dur: 1 };
      });
      store.select({ track: 'film', id: card.id });
      const it = filmTiming(store.project.film).items.find((x) => x.clip.id === card.id);
      if (it) this.preview.seek(it.start + Math.min(1, it.dur / 2));
    };
    this.body.append(
      sec(
        'Full-screen title cards',
        el('div', { class: 'btn-row' }, el('button', { class: 'btn small', onclick: () => addCard('start') }, 'Opening card'), el('button', { class: 'btn small', onclick: () => addCard('here') }, 'After this clip'), el('button', { class: 'btn small', onclick: () => addCard('end') }, 'Closing card')),
        hint('Title cards sit on the Film track between your clips, on a solid background.')
      )
    );

    // Automatic captions
    const capCount = p.titles.filter((t) => t.caption).length;
    const vertical = p.aspect === '9:16' || p.aspect === '4:5';
    if (!this.cap.style) this.cap.style = vertical ? 'shorts' : 'caption';
    const busy = this.busyCaptions;
    this.body.append(
      sec(
        'Automatic captions',
        el('div', { class: 'row two' }, el('label', {}, 'Listen to'), seg([['voice', 'Voice track'], ['clips', 'Clip sound'], ['both', 'Both']], this.cap.include, (id) => (this.cap.include = id))),
        el('div', { class: 'row two' }, el('label', {}, 'Language'), seg([['en', 'English'], ['auto', 'Other (detect)']], this.cap.lang, (id) => (this.cap.lang = id))),
        el('div', { class: 'row two' }, el('label', {}, 'Accuracy'), seg([['base', 'Standard'], ['small', 'High']], this.cap.model, (id) => (this.cap.model = id), '', [])),
        el('div', { class: 'row two' }, el('label', {}, 'Style'), seg([['caption', 'Classic'], ['shorts', 'Big and bold']], this.cap.style, (id) => (this.cap.style = id))),
        el(
          'div',
          { class: 'btn-row' },
          el('button', { class: 'btn small primary', disabled: busy, html: `${icon('wand', 14)} ${capCount ? 'Redo captions' : 'Create captions'}`, onclick: () => this.makeCaptions() }),
          capCount ? el('button', { class: 'btn small', onclick: () => this.exportSrt() }, 'Save .srt') : null,
          capCount ? el('button', { class: 'btn small danger', onclick: () => store.update((pp) => (pp.titles = pp.titles.filter((t) => !t.caption))) }, 'Remove') : null
        ),
        status('captions'),
        el('button',{class:'btn small',onclick:()=>this.actions.offlineModels?.()},'Install offline speech models'),hint('Runs locally after model installation. No account, tokens or network fallback.')
      )
    );
    const ce = captionsExtras(this);
    if (ce) this.body.append(ce);

    if (p.titles.length) {
      const list = el('div', { class: 'btn-row', style: { flexDirection: 'column', alignItems: 'stretch' } });
      for (const t of [...p.titles].filter((x) => !x.caption).sort((a, b) => a.start - b.start)) {
        list.append(
          el(
            'button',
            {
              class: 'btn small',
              style: { justifyContent: 'space-between' },
              onclick: () => {
                store.select({ track: 'titles', id: t.id });
                this.preview.seek(t.start + Math.min(1, t.dur / 2));
              },
            },
            el('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, (t.text || 'Title').split('\n')[0]),
            el('span', { style: { color: 'var(--muted)' } }, fmtTime(t.start))
          )
        );
      }
      if (list.children.length) this.body.append(sec('In your film', list));
    }
  }

  async makeCaptions(opts = {}) {
    const p = store.project;
    if (!p.film.length) return toast('Add clips to the Film track first.', 'error');
    const include = this.cap.include === 'both' ? ['voice', 'clips'] : [this.cap.include];
    if (include.includes('voice') && !p.voice.length && !include.includes('clips')) return toast('There is nothing on the Voice track. Choose "Clip sound" to caption what people say in your clips.', 'error', 5000);
    this.busyCaptions = true;
    this.render();
    try {
      const model = this.cap.lang === 'en' && !opts.translate ? `${this.cap.model}.en` : this.cap.model;
      const { job, files } = await captionJob();
      const words = await window.snow.captions(job, files, { include, model, language: this.cap.lang === 'en' && !opts.translate ? 'en' : 'auto', translate: !!opts.translate });
      if (!words.length) throw new Error('No speech was found.');
      const vertical = this.cap.style === 'shorts';
      const caps = groupWords(words, vertical ? { maxChars: 18, maxDur: 1.8, gap: 0.45 } : { maxChars: 40, maxDur: 3.4 });
      const titles = captionsToTitles(caps, this.cap.style, vertical ? '#ffe14d' : '#ffffff');
      if (p.brand?.captionFont) for (const t of titles) t.font = p.brand.captionFont;
      store.update((pp) => (pp.titles = [...pp.titles.filter((t) => !t.caption), ...titles]));
      toast(`Added ${titles.length} captions`, 'ok');
    } catch (e) {
      toast(cleanErr(e), 'error', 7000);
    } finally {
      this.busyCaptions = false;
      if (this.tab === 'titles') this.render();
    }
  }

  async exportSrt(lang = '') {
    const caps = store.project.titles.filter((t) => t.caption).map((t) => (lang && t.tr?.[lang] != null ? { ...t, text: t.tr[lang] } : t));
    const path = await window.snow.saveText(`${store.project.name} captions${lang ? `.${lang}` : ''}.srt`, toSrt(caps), 'srt');
    if (path) toast('Captions saved', 'ok');
  }

  // ------------------------------------------------------------ AUDIO
  renderAudio() {
    const a = store.project.audio;
    const p = store.project;
    this.body.append(
      sec(
        'Mix',
        slider({ label: 'Clip sound', min: 0, max: 2, value: a.clipVolume ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pr) => (pr.audio.clipVolume = v), 'cv') }),
        slider({ label: 'Voice', min: 0, max: 2, value: a.voiceVolume ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pr) => (pr.audio.voiceVolume = v), 'vv') }),
        slider({ label: 'Music', min: 0, max: 2, value: a.musicVolume ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pr) => (pr.audio.musicVolume = v), 'mv') }),
        slider({label:'Sound effects',min:0,max:2,value:a.sfxVolume??1,fmt:pct,def:1,onInput:v=>upd(pr=>(pr.audio.sfxVolume=v),'sv')}),
        hint('Use M and S on timeline track headers for mute and solo. Select an audio clip for EQ, compression, pan and volume curves.')
      )
    );
    const duckAmt = slider({ label: 'Duck amount', min: 0.2, max: 1, value: a.duckAmount ?? 0.6, fmt: (v) => (v < 0.45 ? 'Light' : v < 0.75 ? 'Medium' : 'Strong'), def: 0.6, onInput: (v) => upd((pr) => (pr.audio.duckAmount = v), 'duck') });
    if (a.duck === false) duckAmt.style.opacity = 0.4;
    this.body.append(
      sec(
        'Auto-ducking',
        toggle('Lower music while someone talks', a.duck !== false, (v) => {
          upd((pr) => (pr.audio.duck = v), 'duckon');
          duckAmt.style.opacity = v ? 1 : 0.4;
        }),
        duckAmt,
        hint('Music on the Music track dips smoothly under anything on the Voice track, then comes back up.')
      )
    );
    this.body.append(
      sec(
        'Clean up voice',
        seg([['off', 'Off'], ['light', 'Light'], ['medium', 'Medium'], ['strong', 'Strong']], a.clean || 'off', (id) => {
          upd((pr) => (pr.audio.clean = id), 'clean');
          this.actions.cleanVoices?.();
        }),
        toggle('Hear the cleaned voice in preview', store.previewClean !== false, (v) => {
          store.previewClean = v;
          this.preview.releaseAll();
        }),
        status('clean'),
        hint('Medium and Strong use a trained noise-removal model (RNNoise) to strip hiss, hum, wind and room noise from speech. Toggle above to compare with the original.')
      )
    );
    this.body.append(
      sec(
        'Final loudness',
        seg([[-14, 'YouTube', 'Streaming and social: -14 LUFS'], [-16, 'Podcast', 'Apple and podcast apps: -16 LUFS'], [-23, 'TV', 'Broadcast: -23 LUFS'], ['off', 'Off', 'Leave levels as mixed']], a.loudness ?? 'off', (id) => upd((pr) => (pr.audio.loudness = id), 'loud')),
        hint('Sets your whole film to a standard loudness so it never sounds too quiet or distorted on the platform you post to.')
      )
    );
    // Beat sync
    const music = p.music[0];
    const mm = music ? store.mediaById(music.mediaId) : null;
    this.beatEvery = this.beatEvery || 1;
    this.body.append(
      sec(
        'Cut to the beat',
        mm
          ? el(
              'div',
              {},
              hint(mm.beats ? `${mm.name}: ${mm.bpm} BPM, ${mm.beats.length} beats found. Beats show as ticks on the music clip and clips snap to them.` : `Finding the beat in ${mm.name}...`),
              el('div', { class: 'row two' }, el('label', {}, 'Cut on'), seg([[1, 'Each beat'], [2, 'Every 2nd'], [4, 'Every 4th'], [8, 'Every 8th']], this.beatEvery, (id) => (this.beatEvery = id), 'wrap')),
              el('div', { class: 'btn-row' }, el('button', { class: 'btn small primary', disabled: !mm.beats, html: `${icon('music', 14)} Cut my film to the beat`, onclick: () => this.actions.cutToBeat?.(this.beatEvery) }))
            )
          : hint('Add a song to the Music track and SnowCut will find its beat. Then one click lines your cuts up with the music.')
      )
    );
    if (mm && !mm.beats) this.actions.analyzeBeats?.(mm);
    this.body.append(this.ttsSection());
    this.body.append(audioExtras(this));
    this.body.append(
      sec(
        'Add sound',
        el('div', { class: 'btn-row' }, el('button', { class: 'btn small', html: `${icon('music', 14)} Add music`, onclick: () => this.actions.pickInto?.('music') }), el('button', { class: 'btn small', html: `${icon('mic', 14)} Add a recording`, onclick: () => this.actions.pickInto?.('voice') })),
        hint(`${p.music.length} music clip(s), ${p.voice.length} voice clip(s).`)
      )
    );
  }

  ttsSection() {
    const s=this.tts;
    const wrap=sec('Text-to-speech studio');
    const profiles=[["Cinematic","en_US-hfc_male-medium",0.85,"Deep, measured delivery"],["Documentary","en_GB-alan-medium",0.96,"British narration"],["Energetic","en_US-ryan-high",1.13,"Clear, faster delivery"],["Friendly","en_US-amy-medium",1.03,"Bright delivery"],["Warm","en_US-lessac-medium",0.94,"Warm, relaxed delivery"],["Conversational","en_US-joe-medium",1,"Casual delivery"],["Elegant","en_GB-jenny_dioco-medium",0.92,"British narration"]];
    const voiceSel=el('select',{class:'field','aria-label':'Narration voice'});
    const engineSel=el('select',{class:'field','aria-label':'Voice engine'},...[
      ['piper','Natural local voices (Piper)'],['windows','Installed Windows voices']
    ].map(([value,label])=>el('option',{value},label)));
    engineSel.value=s.engine;
    const text=el('textarea',{class:'field',rows:7,placeholder:'Type or paste your narration here…','aria-label':'Narration script',maxlength:20000});
    text.value=s.text;
    const pronunciation=el('textarea',{class:'field',rows:3,placeholder:'Optional pronunciation replacements, one per line: original=spoken form'});pronunciation.value=s.pronunciation||'';pronunciation.oninput=()=>s.pronunciation=pronunciation.value;
    const pitch=el('input',{type:'range',min:-6,max:6,step:1,value:s.pitch||0,'aria-label':'Pitch in semitones'}),pitchLabel=el('output',{},String(s.pitch||0)+' st');pitch.oninput=()=>{s.pitch=Number(pitch.value);pitchLabel.textContent=s.pitch+' st';};
    const summary=el('p',{class:'hint',role:'status'});
    const info=el('p',{class:'hint',role:'status'});
    const player=el('audio',{controls:true,preload:'metadata',style:{width:'100%',display:'none'}});
    let request=0,loading=false;
    const refresh=()=>{
      const n=text.value.trim().split(/\s+/).filter(Boolean).length;
      summary.textContent=n+' words · '+Math.round(n/150*60/(s.rate||1))+'s estimated narration';
      const disabled=loading||!!s.busy||!voiceSel.value;
      audition.disabled=disabled;go.disabled=disabled||!text.value.trim();
      engineSel.disabled=!!s.busy;voiceSel.disabled=loading||!!s.busy;
      profileButtons.forEach(b=>b.disabled=!!s.busy);
    };
    async function loadVoices(){
      const token=++request,engine=s.engine;
      loading=true;voiceSel.replaceChildren(el('option',{value:''},'Loading voices…'));refresh();
      try{
        const list=await window.snow.ttsVoices(engine);
        if(token!==request)return;
        voiceSel.replaceChildren(...list.map(v=>el('option',{value:v.id},v.name)));
        if(!list.length)voiceSel.append(el('option',{value:''},'No voices available'));
        const wanted=localStorage.getItem('snowcut.ttsVoice.'+engine)||s.voice;
        voiceSel.value=list.some(v=>v.id===wanted)?wanted:list[0]?.id||'';
        s.voice=voiceSel.value;
        info.textContent=list.length?list.length+' voices available':'No voices found for this engine.';
      }catch(err){if(token!==request)return;voiceSel.replaceChildren(el('option',{value:''},'Voice list unavailable'));info.textContent=cleanErr(err);}
      finally{if(token===request){loading=false;refresh();}}
    }
    voiceSel.addEventListener('change',()=>{s.voice=voiceSel.value;localStorage.setItem('snowcut.ttsVoice.'+s.engine,s.voice);refresh();});
    function setEngine(engine){s.engine=engine;engineSel.value=engine;localStorage.setItem('snowcut.tts',engine);player.pause();player.style.display='none';return loadVoices();}
    engineSel.addEventListener('change',()=>setEngine(engineSel.value));
    text.addEventListener('input',()=>{s.text=text.value;refresh();});
    const speed=el('input',{type:'range',min:0.7,max:1.4,step:0.01,value:s.rate,'aria-label':'Narration speed'});
    const speedLabel=el('output',{},s.rate.toFixed(2)+'x');
    function setRate(v){s.rate=Number(v);speed.value=s.rate;speedLabel.textContent=s.rate.toFixed(2)+'x';refresh();}
    speed.addEventListener('input',()=>setRate(speed.value));
    const profileButtons=profiles.map(([name,id,rate,desc])=>el('button',{class:'btn small voice-profile',title:desc,onclick:async()=>{
      s.voice=id;localStorage.setItem('snowcut.ttsVoice.piper',id);setRate(rate);await setEngine('piper');
    }},name));
    async function generate(previewOnly){
      if(s.busy||loading||!voiceSel.value)return;
      const script=previewOnly?(text.value.trim()||'Every great story begins with a single moment.').slice(0,180):text.value.trim();
      if(!script)return;
      if(!previewOnly&&trackLocked(store.project,'voice'))return toast('Unlock the Voice track first.','error');
      const target=store.project,at=this.preview.time;
      s.busy=true;player.pause();this.preview.pause();refresh();
      info.textContent=previewOnly?'Generating voice sample…':'Generating narration…';
      try{
        let spoken=script;for(const line of (s.pronunciation||'').split(/\r?\n/).slice(0,100)){const eq=line.indexOf('=');if(eq>0){const from=line.slice(0,eq).trim(),to=line.slice(eq+1).trim();if(from&&to)spoken=spoken.split(from).join(to);}}
        const file=await window.snow.ttsSpeak({engine:s.engine,voice:voiceSel.value,text:spoken,rate:s.rate,pitch:s.pitch||0});
        if(previewOnly){player.src=mediaUrl(file);player.style.display='block';info.textContent='Sample ready. Press play to listen.';}
        else{
          if(store.project!==target)throw Error('Project changed during generation. The audio was saved to your Voiceovers folder.');
          await this.actions.addVoiceFile?.(file,at,target);
          info.textContent='Narration added to Voice track.';toast('Voiceover added','ok');
        }
      }catch(err){info.textContent=cleanErr(err);toast(cleanErr(err),'error',7000);}
      finally{s.busy=false;refresh();}
    }
    const audition=el('button',{class:'btn small',onclick:()=>generate.call(this,true)},'Preview voice');
    const go=el('button',{class:'btn small primary',onclick:()=>generate.call(this,false)},'Generate & add');
    wrap.append(hint('Pick a voice profile or choose a specific narrator. Each generated take is a separate editable audio clip.'),
      el('div',{class:'voice-profiles'},profileButtons),
      el('div',{class:'row two'},el('label',{},'Engine'),engineSel),
      el('div',{class:'row two'},el('label',{},'Voice'),voiceSel),text,summary,
      el('div',{class:'row'},el('label',{},'Speed'),speed,speedLabel),el('div',{class:'row'},el('label',{},'Pitch'),pitch,pitchLabel),pronunciation,
      el('div',{class:'btn-row'},audition,go),player,info,status('tts'),
      el('button',{class:'btn small',onclick:()=>this.actions.offlineModels?.()},'Install offline voices'),hint('No accounts, tokens or cloud voices. Install Piper models once or choose installed Windows voices. Audio stays on your PC.'));
    loadVoices();return wrap;
  }

  // ------------------------------------------------------------ SELECTED
  transitionEditor(clip, index) {
    const wrap = sec('Transition into this clip');
    if (index === 0) {
      wrap.append(hint('This is the first clip. Use "Fade in" on the Look tab to open from black.'));
      return wrap;
    }
    const grid = el('div', { class: 'tx-grid' });
    const cur = clip.transition?.type || 'none';
    for (const t of TRANSITIONS) {
      grid.append(
        el(
          'button',
          {
            class: cur === t.id ? 'active' : '',
            onclick: () => {
              upd((p) => {
                const c = p.film.find((x) => x.id === clip.id);
                c.transition = { type: t.id, dur: c.transition?.dur || 1 };
              }, 'tx');
              this.render();
            },
          },
          el('i', { style: { background: TX_SWATCH[t.id] } }),
          t.name
        )
      );
    }
    wrap.append(grid);
    if (cur !== 'none') wrap.append(slider({ label: 'Length', min: 0.2, max: 3, step: 0.1, value: clip.transition.dur || 1, fmt: secs, def: 1, onInput: (v) => upd((p) => (p.film.find((x) => x.id === clip.id).transition.dur = v), 'txd') }));
    wrap.append(
      el('div', { class: 'btn-row', style: { marginTop: '8px' } }, el('button', {
        class: 'btn small',
        onclick: () => {
          const t = { ...(clip.transition || { type: 'none', dur: 1 }) };
          store.update((p) => p.film.forEach((c, i) => i > 0 && (c.transition = { ...t })));
          toast(`${TRANSITIONS.find((x) => x.id === t.type)?.name || 'Cut'} applied to every cut`, 'ok');
        },
      }, 'Use on every cut'))
    );
    return wrap;
  }

  titleFields(t, kind) {
    const isCard = kind === 'card';
    const getT = (p) => (isCard ? p.film.find((x) => x.id === t.id)?.title : p.titles.find((x) => x.id === t.id));
    const src = isCard ? t.title : t;
    const text = el('textarea', { class: 'field', rows: src.style === 'credits' ? 8 : 2, id: 'titleText' });
    text.value = src.text || '';
    text.addEventListener('input', () => upd((p) => (getT(p).text = text.value), `txt-${t.id}`));
    const sub = el('input', { class: 'field', value: src.sub || '', placeholder: src.style === 'credits' ? 'Final line, like THE END' : 'Second line (optional)' });
    sub.addEventListener('input', () => upd((p) => (getT(p).sub = sub.value), `sub-${t.id}`));
    const styles = el('div', { class: 'styles' });
    for (const s of TITLE_STYLES) {
      if (isCard && ['lower', 'caption', 'shorts', 'credits'].includes(s.id)) continue;
      const sample = { ...src, style: s.id, text: s.sample, sub: '' };
      styles.append(
        this.styleTile(s.id, isCard ? { ...sample, bg: src.bg } : sample, () => {
          upd((p) => {
            const tt = getT(p);
            tt.style = s.id;
            if (s.id === 'credits') tt.anim = 'credits';
            else if (tt.anim === 'credits') tt.anim = 'fade';
          }, 'style');
          this.render();
        }, src.style === s.id, isCard)
      );
    }
    const colors = el('div', { class: 'swatches' });
    const setColor = (c) => upd((p) => (getT(p).color = c), `col-${t.id}`);
    for (const c of TITLE_COLORS) {
      colors.append(
        el('button', {
          class: `swatch${src.color === c ? ' active' : ''}`,
          style: { background: c },
          onclick: (e) => {
            setColor(c);
            for (const x of colors.children) x.classList.remove('active');
            e.currentTarget.classList.add('active');
          },
        })
      );
    }
    const custom = el('input', { type: 'color', value: src.color || '#ffffff' });
    custom.addEventListener('input', () => setColor(custom.value));
    colors.append(el('label', { class: 'swatch custom', title: 'Pick any color' }, custom));
    const textSec = sec(
      'Text',
      text,
      src.style === 'credits' ? hint('One line per credit. Use "Role: Name" for two columns. A line without a colon becomes a heading.') : null,
      el('div', { style: { height: '6px' } }),
      sub,
      el('div', { style: { height: '10px' } }),
      el('div', { class: 'row two' }, el('label', {}, 'Color'), colors),
      slider({ label: 'Size', min: 0.5, max: 1.8, value: src.size || 1, fmt: pct, def: 1, onInput: (v) => upd((p) => (getT(p).size = v), `size-${t.id}`) }),
      titleFontRow(src, getT)
    );
    if (isCard) {
      const bgs = el('div', { class: 'swatches' });
      for (const c of CARD_COLORS) {
        bgs.append(el('button', { class: `swatch${src.bg === c ? ' active' : ''}`, style: { background: c }, onclick: () => (upd((p) => (getT(p).bg = c), 'bg'), this.render()) }));
      }
      textSec.append(el('div', { class: 'row two' }, el('label', {}, 'Background'), bgs));
    }
    const position = sec('Title position',
      slider({label:'Rotation',min:-180,max:180,step:1,value:src.rotation||0,fmt:v=>v+'°',def:0,onInput:v=>upd(p=>(getT(p).rotation=v),`title-rotation-${t.id}`)}),
      hint('Move the whole title relative to its preset. Negative moves left/up; positive moves right/down.'),
      slider({label:'Horizontal offset',min:-1,max:1,step:0.005,value:src.offsetX||0,fmt:pct,def:0,onInput:v=>upd(p=>(getT(p).offsetX=v),`title-x-${t.id}`)}),
      slider({label:'Vertical offset',min:-1,max:1,step:0.005,value:src.offsetY||0,fmt:pct,def:0,onInput:v=>upd(p=>(getT(p).offsetY=v),`title-y-${t.id}`)}),
      el('button',{class:'btn small',onclick:()=>{upd(p=>{const x=getT(p);x.offsetX=0;x.offsetY=0;x.rotation=0;},'title-pos-reset');this.render();}},'Reset position'));
    const typography=sec('Custom typography',
      seg([['left','Left'],['center','Center'],['right','Right']],src.align||'center',v=>upd(p=>(getT(p).align=v),'title-align')),
      slider({label:'Letter spacing',min:0,max:0.25,step:0.005,value:src.letterSpacing||0,fmt:pct,def:0,onInput:v=>upd(p=>(getT(p).letterSpacing=v),'title-spacing')}),
      slider({label:'Line height',min:0.8,max:2,step:0.05,value:src.lineHeight||1.2,fmt:v=>v.toFixed(2),def:1.2,onInput:v=>upd(p=>(getT(p).lineHeight=v),'title-lineheight')}),
      slider({label:'Outline',min:0,max:12,step:0.5,value:src.outline||0,fmt:v=>v+' px',def:0,onInput:v=>upd(p=>(getT(p).outline=v),'title-outline')}),
      slider({label:'Shadow blur',min:0,max:60,step:1,value:src.shadow??12,fmt:v=>v+' px',def:12,onInput:v=>upd(p=>(getT(p).shadow=v),'title-shadow')}),
      toggle('Gold gradient',!!src.gradient,v=>upd(p=>(getT(p).gradient=v),'title-gradient')));
    return [textSec,...(src.style==='credits'?[]:[position]),...(src.style==='custom'?[typography]:[]),sec('Style',styles)];
  }

  visualTools(item,track) {
    const get=p=>p[track].find(x=>x.id===item.id);
    const media=store.mediaById(item.mediaId);
    const crop=normalizeCrop(item.crop);
    const section=sec('Crop & position',
      el('div',{class:'btn-row'},el('button',{class:'btn small primary',onclick:()=>this.preview.startImageMove(track,item.id)},'Move on preview'),
        el('button',{class:'btn small',onclick:()=>{store.update(p=>{const c=get(p);if(!c)return;if(track==='overlay'&&c.mode==='pip')c.pip={...c.pip,x:.34,y:.34};else c.frame={x:.5,y:.5,zoom:1};});this.render();}},'Reset position')),
      el('div',{class:'btn-row'},el('button',{class:'btn small',onclick:()=>this.actions.pickReplacement?.(track,item.id)},'Replace media…'),
        el('button',{class:'btn small',onclick:()=>{store.update(p=>{const c=get(p);if(c)delete c.crop;});this.render();}},'Reset crop')),
      hint('Drag on the preview to position the selected media. Zoom out in Framing to make it smaller. Drop another image on this timeline clip to replace it; hold Shift to insert instead.'));
    let paintCrop=()=>{};
    if(item.kind==='image'&&media?.path) {
      const image=el('img',{src:mediaUrl(media.path),alt:'Original image for crop',draggable:'false',style:{display:'block',width:'100%',height:'auto',pointerEvents:'none'}});
      const box=el('div',{style:{position:'absolute',border:'2px solid #55d6be',boxShadow:'0 0 0 999px rgba(0,0,0,.55)',pointerEvents:'none'}});
      const area=el('div',{title:'Drag a rectangle to crop the original image',style:{position:'relative',overflow:'hidden',cursor:'crosshair',touchAction:'none',userSelect:'none'}},image,box);
      const paint=q=>{box.style.left=(q.left*100)+'%';box.style.top=(q.top*100)+'%';box.style.width=((1-q.left-q.right)*100)+'%';box.style.height=((1-q.top-q.bottom)*100)+'%';};
      paintCrop=paint;paint(crop);
      let start=null;
      const point=e=>{const r=area.getBoundingClientRect();return [clamp((e.clientX-r.left)/Math.max(1,r.width),0,1),clamp((e.clientY-r.top)/Math.max(1,r.height),0,1)];};
      const selection=e=>{const [x,y]=point(e);return {left:Math.min(x,start[0]),top:Math.min(y,start[1]),right:1-Math.max(x,start[0]),bottom:1-Math.max(y,start[1])};};
      area.addEventListener('pointerdown',e=>{if(e.button!==0||!image.complete||!image.naturalWidth)return;e.preventDefault();start=point(e);area.setPointerCapture(e.pointerId);});
      area.addEventListener('pointermove',e=>{if(start)paint(selection(e));});
      area.addEventListener('pointerup',e=>{if(!start)return;const q=selection(e);start=null;if(1-q.left-q.right<.1||1-q.top-q.bottom<.1){paint(crop);return;}store.update(p=>{const c=get(p);if(c)c.crop=normalizeCrop(q);});this.render();});
      area.addEventListener('pointercancel',()=>{start=null;paint(crop);});
      section.append(hint('Drag a rectangle over the original photo to keep that area.'),area);
    }
    const edge=(k,opposite)=>slider({label:'Crop '+k,min:0,max:Math.max(.001,.9-crop[opposite]),value:crop[k],fmt:pct,def:0,onInput:v=>{upd(p=>{const c=get(p);if(!c)return;const q=normalizeCrop(c.crop);q[k]=Math.min(v,.9-q[opposite]);c.crop=normalizeCrop(q);paintCrop(c.crop);},'crop-'+item.id+'-'+k);}});
    section.append(edge('left','right'),edge('right','left'),edge('top','bottom'),edge('bottom','top'));
    return section;
  }

  renderSelected() {
    const sel = store.selection;
    const item = store.selected();
    const multi = store.selectedAll();
    if (multi.length > 1) {
      this.body.append(
        el(
          'div',
          { class: 'empty-sel' },
          el('div', { html: icon('film', 36) }),
          el('p', { style: { color: 'var(--text)', fontWeight: 600 } }, `${multi.length} items selected`),
          hint('Drag any of them to move them together (titles, overlays and audio). Ctrl+C and Ctrl+V copy them to the playhead.'),
          el('div', { class: 'btn-row', style: { justifyContent: 'center', marginTop: '10px' } }, el('button', { class: 'btn small danger', html: `${icon('trash', 14)} Delete all`, onclick: () => this.actions.deleteSelected?.() }))
        )
      );
      return;
    }
    if (!sel || !item) {
      this.body.append(el('div', { class: 'empty-sel' }, el('div', { html: icon('film', 36) }), el('p', {}, 'Click a clip on the timeline to edit it here.'), hint('Tip: press S to split, M to add a marker, Space to play, J K L to shuttle. Ctrl+click picks several clips.')));
      return;
    }
    const p = store.project;
    if(trackLocked(p,sel.track)){this.body.append(hint('This track is locked. Unlock it using L on the timeline header.'));return;}
    const delBtn = el('button', { class: 'btn small danger', html: `${icon('trash', 14)} Delete`, onclick: () => this.actions.deleteSelected?.() });

    if (sel.track === 'markers') {
      const name = el('input', { class: 'field', value: item.label || '', placeholder: 'Marker name' });
      name.addEventListener('input', () => upd((pp) => (pp.markers.find((k) => k.id === item.id).label = name.value), `mk-${item.id}`));
      this.body.append(el('div', { class: 'sel-head' }, el('div', {}, el('div', { class: 't' }, 'Marker'), el('div', { class: 's' }, `At ${fmtTime(item.t)}`))), sec('Name', name), el('div', { class: 'btn-row' }, delBtn));
      return;
    }

    if (sel.track === 'transition') {
      const idx = p.film.findIndex((c) => c.id === item.id);
      this.body.append(el('div', { class: 'sel-head' }, el('div', {}, el('div', { class: 't' }, 'Transition'), el('div', { class: 's' }, `Between clip ${idx} and ${idx + 1}`))));
      this.body.append(this.transitionEditor(item, idx));
      return;
    }

    if (sel.track === 'film') return this.renderFilmClip(item, delBtn);
    if (sel.track === 'overlay') return this.renderOverlay(item, delBtn);
    if (sel.track === 'blur') return renderBlur(this, item, delBtn);

    if (sel.track === 'titles') {
      this.body.append(el('div', { class: 'sel-head' }, el('div', {}, el('div', { class: 't' }, item.caption ? 'Caption' : 'Title'), el('div', { class: 's' }, `${fmtTime(item.start)} to ${fmtTime(item.start + item.dur)}`))));
      this.body.append(...this.titleFields(item, 'overlay'));
      if (item.style !== 'credits')
        this.body.append(
          sec(
            'Animation',
            seg(TITLE_ANIMS.map((a) => [a.id, a.name]), item.anim || 'fade', (id) => {
              upd((pp) => (pp.titles.find((x) => x.id === item.id).anim = id), 'anim');
              this.preview.seek(item.start + 0.05);
              this.preview.play();
            }, 'wrap'),
            hint('Pick one and the preview plays it from the start of the title.')
          )
        );
      this.body.append(
        sec(
          'Timing',
          el('div', { class: 'row two' }, el('label', {}, 'Starts at'), numField(item.start, 0.1, 0, 36000, (v) => upd((pp) => (pp.titles.find((x) => x.id === item.id).start = v), 'tst'))),
          el('div', { class: 'row two' }, el('label', {}, 'Duration'), numField(item.dur, 0.1, 0.3, 600, (v) => upd((pp) => (pp.titles.find((x) => x.id === item.id).dur = v), 'tdur'))),
          item.style !== 'credits' ? slider({ label: 'Fade', min: 0, max: 2, step: 0.1, value: item.fade ?? 0.6, fmt: secs, def: 0.6, onInput: (v) => upd((pp) => (pp.titles.find((x) => x.id === item.id).fade = v), `tf-${item.id}`) }) : hint('Credits scroll from the bottom to the top over this duration.'),
          el('div', { class: 'btn-row', style: { marginTop: '6px' } }, el('button', { class: 'btn small', onclick: () => upd((pp) => (pp.titles.find((x) => x.id === item.id).start = this.preview.time), 'tst') }, 'Start at playhead'), el('button', { class: 'btn small', onclick: () => this.actions.duplicate?.() }, 'Duplicate'), delBtn)
        )
      );
      return;
    }
    this.renderAudioClip(item, sel.track, delBtn);
  }

  renderFilmClip(item, delBtn) {
    const p = store.project;
    const idx = p.film.findIndex((c) => c.id === item.id);
    const it = filmTiming(p.film).items[idx];
    const m = item.mediaId ? store.mediaById(item.mediaId) : null;
    const get = (pp) => pp.film.find((x) => x.id === item.id);
    if (item.kind === 'slot') {
      const label = el('input', { class: 'field', value: item.label || '' });
      label.addEventListener('input', () => upd((pp) => (get(pp).label = label.value), `sl-${item.id}`));
      this.body.append(
        el('div', { class: 'sel-head' }, el('div', {}, el('div', { class: 't' }, 'Empty slot'), el('div', { class: 's' }, `${fmtTime(clipDur(item))} · starts ${fmtTime(it?.start || 0)}`))),
        sec('Fill it', hint('Drag a video or photo from Media onto this slot, or choose a file.'), el('div', { class: 'btn-row' }, el('button', { class: 'btn small primary', html: `${icon('open', 14)} Choose a file...`, onclick: () => this.actions.pickForSlot?.(item.id) }))),
        sec('Slot', el('div', { class: 'row two' }, el('label', {}, 'Label'), label), el('div', { class: 'row two' }, el('label', {}, 'Duration'), numField(item.dur, 0.5, 0.5, 600, (v) => upd((pp) => (get(pp).dur = v), 'sdur')))),
        this.transitionEditor(item, idx),
        el('div', { class: 'btn-row' }, delBtn)
      );
      return;
    }
    const name = item.kind === 'title' ? 'Title card' : m?.name || 'Clip';
    this.body.append(
      el(
        'div',
        { class: 'sel-head' },
        el('div', { class: 'thumb', style: m?.thumb ? { backgroundImage: `url("${m.thumb}")` } : { background: item.title?.bg || '#000' } }),
        el('div', { style: { minWidth: 0 } }, el('div', { class: 't' }, name), el('div', { class: 's' }, `${item.kind === 'video' ? 'Video' : item.kind === 'image' ? 'Photo' : 'Title card'} · ${fmtTime(clipDur(item))} · starts ${fmtTime(it?.start || 0)}`))
      )
    );
    if (item.kind === 'title') this.body.append(...this.titleFields(item, 'card'));

    // Timing and speed
    const timing = sec('Timing');
    if (item.kind === 'video') {
      timing.append(
        el('div', { class: 'row two' }, el('label', {}, 'Start in file'), numField(item.in, 0.1, 0, (m?.duration || item.out) - 0.2, (v) => upd((pp) => {
          const c = get(pp);
          const len = c.out - c.in;
          c.in = v;
          c.out = Math.min(m?.duration || v + len, v + len);
        }, 'in'))),
        el('div', { class: 'row two' }, el('label', {}, 'Source length'), numField(srcDur(item), 0.1, 0.2, (m?.duration || 9999) - item.in, (v) => upd((pp) => (get(pp).out = get(pp).in + v), 'dur'))),
        el('div', { class: 'row two' }, el('label', {}, 'Speed'), seg(SPEEDS.map((s) => [s, s === 1 ? 'Normal' : `${s}x`]), item.ramp ? '' : item.speed || 1, (id) => {
          upd((pp) => {
            const c = get(pp);
            c.speed = id;
            c.ramp = null;
          }, 'speed');
          this.render();
        }, 'wrap')),
        el('div', { class: 'row two' }, el('label', {}, 'Speed ramp'), seg(RAMPS.map((r) => [r.id, r.name]), item.ramp ? RAMPS.find((r) => r.ramp && r.ramp.from === item.ramp.from && r.ramp.to === item.ramp.to)?.id || 'fs' : 'off', (id) => {
          const r = RAMPS.find((x) => x.id === id);
          upd((pp) => (get(pp).ramp = r.ramp ? { ...r.ramp } : null), 'ramp');
          this.render();
        }, 'wrap')),
        hint(item.ramp ? 'Speed ramps glide between speeds for that action-movie feel. Clip sound is muted during a ramp.' : 'Slow motion keeps the sound at the right pitch. Below 0.5x looks smoothest with 60 fps footage.')
      );
    } else {
      timing.append(el('div', { class: 'row two' }, el('label', {}, 'Duration'), numField(item.dur, 0.5, 0.5, 600, (v) => upd((pp) => (get(pp).dur = v), 'dur'))));
    }
    this.body.append(timing);

    if (item.kind !== 'title') {
      this.body.append(this.visualTools(item,'film'));
      const fr = { x: 0.5, y: 0.5, zoom: 1, ...(item.frame || {}) };
      const setFrame = (k) => (v) => upd(pp=>{const c=get(pp);c.frame={...fr,...c.frame,[k]:v};if(k==='x')delete c.frame.freeX;if(k==='y')delete c.frame.freeY;}, `frame-${k}`);
      const auto = el('button', {
        class: 'btn small',
        html: `${icon('wand', 14)} Auto reframe`,
        onclick: async () => {
          auto.disabled = true;
          try {
            await this.actions.autoReframe?.(item.id);
            this.render();
          } finally {
            auto.disabled = false;
          }
        },
      });
      this.body.append(
        sec(
          'Framing',
          seg([['fill', 'Fill frame'], ['fit', 'Whole picture'], ['blur', 'Blurred background']], item.fit || 'fill', (id) => {
            upd((pp) => (get(pp).fit = id), 'fit');
          }),
          slider({ label: 'Position X', min: 0, max: 1, value: fr.x, fmt: pct, def: 0.5, onInput: setFrame('x') }),
          slider({ label: 'Position Y', min: 0, max: 1, value: fr.y, fmt: pct, def: 0.5, onInput: setFrame('y') }),
          slider({ label: 'Zoom', min: 0.2, max: 3, value: fr.zoom, fmt: pct, def: 1, onInput: setFrame('zoom') }),
          el('div', { class: 'btn-row' }, auto),
          hint('Auto reframe finds the subject (people, faces, detail) and slides the crop to it. Great when turning widescreen footage into a vertical Short.')
        )
      );
      const mo = item.motion || { type: 'none', amount: 0.15 };
      this.body.append(
        sec(
          'Motion',
          seg(MOTIONS.map((x) => [x.id, x.name]), mo.type, (id) => {
            upd((pp) => (get(pp).motion = { ...(get(pp).motion || { amount: 0.15 }), type: id }), 'motion');
            this.render();
          }, 'wrap'),
          mo.type !== 'none' ? slider({ label: 'Amount', min: 0.04, max: 0.4, value: mo.amount ?? 0.15, fmt: pct, def: 0.15, onInput: (v) => upd((pp) => (get(pp).motion = { ...get(pp).motion, amount: v }), 'mamt') }) : null,
          hint('A slow zoom or pan brings photos and still shots to life.')
        )
      );
      this.extras = filmClipExtras(this, item);
      if (this.extras[0]?.classList.contains('keysec')) this.body.append(this.extras.shift());
      const colorSec = sec(['Color for this clip', el('button', { class: 'btn small ghost', onclick: () => upd((pp) => (get(pp).color = { ...NO_COLOR }), 'creset') }, 'Reset')], ...colorSliders(item, get, `cc-${item.id}`));
      colorSec.append(
        el(
          'div',
          { class: 'btn-row' },
          idx > 0 ? el('button', { class: 'btn small', html: `${icon('wand', 14)} Match first clip`, onclick: () => this.actions.matchColor?.([item.id], p.film.find((c) => c.kind === 'video' || c.kind === 'image')?.id) }) : null,
          el('button', { class: 'btn small', onclick: () => this.actions.matchColor?.(p.film.filter((c) => c.id !== item.id && (c.kind === 'video' || c.kind === 'image')).map((c) => c.id), item.id) }, 'Match all to this')
        ),
        status('match'),
        hint('Auto match compares brightness, color balance and contrast so shots from different cameras look like one film. The cinematic look applies on top.')
      );
      this.body.append(colorSec);
    }
    if (item.kind === 'video') {
      this.body.append(
        sec(
          'Stabilize',
          toggle('Smooth out shaky footage', item.stabilize, (v) => {
            upd((pp) => (get(pp).stabilize = v), 'stab');
            if (v) this.actions.stabilize?.(item.id);
          }),
          status(`stab:${m?.path || ''}`),
          hint(item.stabilize ? (m?.stab ? 'Stabilized. The preview and export use the steady version.' : 'Working on a steady version in the background...') : 'Analyzes the camera shake and makes a steady copy (your original is untouched). Takes about as long as the clip.')
        )
      );
      const sound = sec('Clip sound');
      if (m && !m.hasAudio) sound.append(hint('This video has no sound.'));
      else sound.append(toggle('Mute this clip', item.muted, (v) => upd((pp) => (get(pp).muted = v), 'mute')), slider({ label: 'Volume', min: 0, max: 2, value: item.volume ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pp) => (get(pp).volume = v), `vol-${item.id}`) }), voicePresetRow(item, 'film'));
      this.body.append(sound);
      for (const x of this.extras || []) this.body.append(x);
      this.extras = null;
    }
    this.body.append(this.transitionEditor(item, idx));
    this.body.append(el('div', { class: 'btn-row' }, el('button', { class: 'btn small', html: `${icon('scissors', 14)} Split`, onclick: () => this.actions.split?.() }), el('button', { class: 'btn small', onclick: () => this.actions.duplicate?.() }, 'Duplicate'), delBtn));
  }

  renderOverlay(o, delBtn) {
    const m = store.mediaById(o.mediaId);
    const get = (pp) => pp.overlay.find((x) => x.id === o.id);
    this.body.append(
      el(
        'div',
        { class: 'sel-head' },
        el('div', { class: 'thumb', style: m?.thumb ? { backgroundImage: `url("${m.thumb}")` } : {} }),
        el('div', { style: { minWidth: 0 } }, el('div', { class: 't' }, m?.name || 'Overlay'), el('div', { class: 's' }, `${o.mode === 'pip' ? 'Picture in picture' : 'B-roll'} · ${fmtTime(ovDur(o))} · starts ${fmtTime(o.start)}`))
      ),
      sec(
        'Layout',
        seg([['full', 'Full frame (B-roll)'], ['pip', 'Picture in picture']], o.mode, (id) => {
          upd((pp) => (get(pp).mode = id), 'omode');
          this.render();
        }),
        hint(o.mode === 'pip' ? 'A smaller window on top of your film, like a reaction or a second angle.' : 'Covers the film for a moment while its sound keeps playing. Perfect for cutaways over an interview.')
      )
    );
    this.body.append(this.visualTools(o,'overlay'));
    this.body.append(sec('Layer order',
      hint('Front layers cover back layers. Use picture-in-picture or opacity to see multiple clips.'),
      el('div',{class:'btn-row'},
        el('button',{class:'btn small',onclick:()=>{store.update(p=>{const k=p.overlay.findIndex(x=>x.id===o.id);if(k>0)p.overlay.unshift(...p.overlay.splice(k,1));});this.render();}},'Send to back'),
        el('button',{class:'btn small',onclick:()=>{store.update(p=>{const k=p.overlay.findIndex(x=>x.id===o.id);if(k>=0&&k<p.overlay.length-1)p.overlay.push(...p.overlay.splice(k,1));});this.render();}},'Bring to front'))));
    if (o.mode === 'pip') {
      const pip = { x: 0.64, y: 0.06, w: 0.32, ...(o.pip || {}) };
      const setPip = (k) => (v) => upd((pp) => (get(pp).pip = { ...pip, ...(get(pp).pip || {}), [k]: v }), `pip-${k}`);
      const corner = (x, y) => () => {
        upd((pp) => (get(pp).pip = { ...pip, ...(get(pp).pip || {}), x, y }), 'pipc');
        this.render();
      };
      const b = o.border || { w: 0.004, color: '#ffffff' };
      this.body.append(
        sec(
          'Position',
          el('div', { class: 'btn-row' }, el('button', { class: 'btn small', onclick: corner(0.04, 0.06) }, 'Top left'), el('button', { class: 'btn small', onclick: corner(0.96, 0.06) }, 'Top right'), el('button', { class: 'btn small', onclick: corner(0.04, 0.94) }, 'Bottom left'), el('button', { class: 'btn small', onclick: corner(0.96, 0.94) }, 'Bottom right')),
          slider({ label: 'Size', min: 0.12, max: 0.8, value: pip.w, fmt: pct, def: 0.32, onInput: setPip('w') }),
          slider({ label: 'Left / right', min: 0, max: 1, value: pip.x, fmt: pct, def: 0.64, onInput: setPip('x') }),
          slider({ label: 'Up / down', min: 0, max: 1, value: pip.y, fmt: pct, def: 0.06, onInput: setPip('y') }),
          slider({ label: 'Border', min: 0, max: 0.02, step: 0.001, value: b.w, fmt: (v) => (v ? `${Math.round(v * 1080)} px` : 'None'), def: 0.004, onInput: (v) => upd((pp) => (get(pp).border = { ...b, ...(get(pp).border || {}), w: v }), 'bw') }),
          el('div', { class: 'row two' }, el('label', {}, 'Border color'), el('div', { class: 'swatches' }, ...['#ffffff', '#000000', '#e6c17a', '#6cb8ff'].map((c) => el('button', { class: `swatch${b.color === c ? ' active' : ''}`, style: { background: c }, onclick: () => (upd((pp) => (get(pp).border = { ...b, ...(get(pp).border || {}), color: c }), 'bc'), this.render()) }))))
        )
      );
    } else {
      const fr = { x: 0.5, y: 0.5, zoom: 1, ...(o.frame || {}) };
      const setFrame = (k) => (v) => upd(pp=>{const c=get(pp);c.frame={...fr,...c.frame,[k]:v};if(k==='x')delete c.frame.freeX;if(k==='y')delete c.frame.freeY;}, `oframe-${k}`);
      this.body.append(
        sec(
          'Framing',
          seg([['fill', 'Fill frame'], ['fit', 'Whole picture']], o.fit || 'fill', (id) => upd((pp) => (get(pp).fit = id), 'ofit')),
          slider({ label: 'Position X', min: 0, max: 1, value: fr.x, fmt: pct, def: 0.5, onInput: setFrame('x') }),
          slider({ label: 'Position Y', min: 0, max: 1, value: fr.y, fmt: pct, def: 0.5, onInput: setFrame('y') }),
          slider({ label: 'Zoom', min: 0.2, max: 3, value: fr.zoom, fmt: pct, def: 1, onInput: setFrame('zoom') })
        )
      );
    }
    this.body.append(
      sec(
        'Blend',
        ...(o.mode==='full'?[el('div',{class:'row two'},el('label',{},'Blend mode'),seg([['normal','Normal'],['multiply','Multiply'],['screen','Screen'],['overlay','Overlay'],['softlight','Soft light'],['difference','Difference']],o.blendMode||'normal',v=>upd(pp=>(get(pp).blendMode=v),'blend-mode'),'wrap'))]:[hint('Blend modes apply to full-frame film layers.')]),
        slider({ label: 'Opacity', min: 0.05, max: 1, value: o.opacity ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pp) => (get(pp).opacity = v), 'oop') }),
        slider({ label: 'Fade in', min: 0, max: 2, step: 0.1, value: o.fadeIn || 0, fmt: secs, def: 0.3, onInput: (v) => upd((pp) => (get(pp).fadeIn = v), 'ofi') }),
        slider({ label: 'Fade out', min: 0, max: 2, step: 0.1, value: o.fadeOut || 0, fmt: secs, def: 0.3, onInput: (v) => upd((pp) => (get(pp).fadeOut = v), 'ofo') })
      )
    );
    for (const x of overlayExtras(this, o)) this.body.append(x);
    const timing = sec('Timing', el('div', { class: 'row two' }, el('label', {}, 'Starts at'), numField(o.start, 0.1, 0, 36000, (v) => upd((pp) => (get(pp).start = v), 'ost'))));
    if (o.kind === 'video') {
      timing.append(
        slider({label:'Playback speed',min:0.25,max:4,step:0.05,value:o.speed||1,fmt:v=>`${v.toFixed(2)}x`,def:1,onInput:v=>upd(pp=>{const x=get(pp);x.speed=v;x.ramp=null;},'ospeed')}),
        el('div', { class: 'row two' }, el('label', {}, 'Start in file'), numField(o.in || 0, 0.1, 0, (m?.duration || o.out) - 0.2, (v) => upd((pp) => {
          const c = get(pp);
          const len = c.out - c.in;
          c.in = v;
          c.out = Math.min(m?.duration || v + len, v + len);
        }, 'oin'))),
        o.ramp ? hint('Ramp duration: '+fmtTime(ovDur(o))+'. Turn the ramp off to trim or split.') : el('div', { class: 'row two' }, el('label', {}, 'Duration'), numField(ovDur(o),0.1,0.05,((m?.duration||9999)-(o.in||0))/(o.speed||1),v=>upd(pp=>{const x=get(pp);x.out=Math.min(m?.duration||Infinity,x.in+v*(x.speed||1));},'odur')))
      );
      timing.append(el('div',{class:'row two'},el('label',{},'Speed ramp'),seg(RAMPS.map(x=>[x.id,x.name]),o.ramp?RAMPS.find(x=>x.ramp?.from===o.ramp.from&&x.ramp?.to===o.ramp.to)?.id||'fs':'off',id=>{const preset=RAMPS.find(x=>x.id===id);upd(pp=>(get(pp).ramp=preset?.ramp?{...preset.ramp}:null),'oramp');this.render();},'wrap')));
      if(o.ramp)timing.append(hint('Audio is muted during a variable-speed ramp.'));
      if (m?.hasAudio && !o.ramp) timing.append(slider({ label: 'Its sound', min: 0, max: 1.5, value: o.volume || 0, fmt: (v) => (v ? pct(v) : 'Muted'), def: 0, onInput: (v) => upd((pp) => (get(pp).volume = v), 'ovol') }));
    } else timing.append(el('div', { class: 'row two' }, el('label', {}, 'Duration'), numField(o.dur, 0.5, 0.5, 600, (v) => upd((pp) => (get(pp).dur = v), 'odur'))));
    if(o.kind==='video' && !o.ramp)timing.append(hint('Slip moves the source in/out without moving the clip on the timeline.'),
      el('div',{class:'btn-row'},...[-1,-0.1,0.1,1].map(delta=>el('button',{class:'btn small',onclick:()=>{store.update(pp=>{const x=get(pp);const len=x.out-x.in;const begin=clamp(x.in+delta,0,Math.max(0,(m?.duration||x.out)-len));x.in=begin;x.out=begin+len;});this.render();}},(delta>0?'+':'')+delta+'s'))));
    timing.append(el('div', { class: 'btn-row', style: { marginTop: '6px' } }, el('button', { class: 'btn small', onclick: () => upd((pp) => (get(pp).start = this.preview.time), 'ost') }, 'Start at playhead'), el('button', { class: 'btn small', onclick: () => this.actions.duplicate?.() }, 'Duplicate'), delBtn));
    this.body.append(timing, sec(['Color', el('button', { class: 'btn small ghost', onclick: () => upd((pp) => (get(pp).color = { ...NO_COLOR }), 'ocreset') }, 'Reset')], ...colorSliders(o, get, `oc-${o.id}`)));
  }

  renderAudioClip(item, track, delBtn) {
    const m = store.mediaById(item.mediaId);
    const get = (pr) => pr[track].find((x) => x.id === item.id);
    this.body.append(
      el(
        'div',
        { class: 'sel-head' },
        el('div', { class: 'thumb', style: { background: track === 'voice' ? 'linear-gradient(135deg,#1f5f5c,#0f2f2e)' : track === 'sfx' ? 'linear-gradient(135deg,#7a3d1c,#2e1608)' : 'linear-gradient(135deg,#3b3f8f,#1d1f48)' }, html: `<div style="display:grid;place-items:center;height:100%">${icon(track === 'voice' ? 'mic' : track === 'sfx' ? 'bolt' : 'music', 20)}</div>` }),
        el('div', { style: { minWidth: 0 } }, el('div', { class: 't' }, m?.name || 'Audio'), el('div', { class: 's' }, `${track === 'voice' ? 'Voice' : track === 'sfx' ? 'Sound effect' : 'Music'} · ${fmtTime(aDur(item))} · starts ${fmtTime(item.start)}${track === 'music' && m?.bpm ? ` · ${m.bpm} BPM` : ''}`))
      )
    );
    this.body.append(
      sec(
        'Level',
        toggle('Mute clip',!!item.muted,v=>upd(pr=>(get(pr).muted=v),'clip-mute')),
        toggle('Solo clip',!!item.solo,v=>upd(pr=>(get(pr).solo=v),'clip-solo')),
        slider({label:'Stereo pan',min:-1,max:1,step:0.01,value:item.pan||0,fmt:v=>v===0?'Center':Math.round(Math.abs(v)*100)+(v<0?' L':' R'),def:0,onInput:v=>upd(pr=>(get(pr).pan=v),'clip-pan')}),
        slider({ label: 'Volume', min: 0, max: 2, value: item.volume ?? 1, fmt: pct, def: 1, onInput: (v) => upd((pr) => (get(pr).volume = v), `avol-${item.id}`) }),
        slider({ label: 'Fade in', min: 0, max: 5, step: 0.1, value: item.fadeIn || 0, fmt: secs, def: 0.5, onInput: (v) => upd((pr) => (get(pr).fadeIn = v), `afi-${item.id}`) }),
        slider({ label: 'Fade out', min: 0, max: 8, step: 0.1, value: item.fadeOut || 0, fmt: secs, def: 1, onInput: (v) => upd((pr) => (get(pr).fadeOut = v), `afo-${item.id}`) }),
        track === 'voice' ? voicePresetRow(item, 'voice') : null
      ),
      sec('Equalizer & dynamics',...['low','mid','high'].map(k=>slider({label:k[0].toUpperCase()+k.slice(1),min:-12,max:12,step:0.5,value:item.eq?.[k]||0,fmt:v=>v+' dB',def:0,onInput:v=>upd(pr=>{const x=get(pr);x.eq={...x.eq,[k]:v};},'eq-'+k)})),toggle('Compressor',!!item.compress,v=>upd(pr=>(get(pr).compress=v),'compress'))),
      sec(
        ['Volume curve', item.env?.length ? el('button', { class: 'btn small ghost', onclick: () => store.update((pr) => (get(pr).env = [])) }, 'Reset') : null],
        hint('Click the yellow line on the clip to add a point, drag points up or down, double-click a point to remove it. Use it to dip music under a line, or swell it for a big moment.'),
        el('div', { class: 'btn-row' }, el('button', {
          class: 'btn small',
          onclick: () => {
            const local = clamp(this.preview.time - item.start, 0, aDur(item));
            store.update((pr) => {
              const c = get(pr);
              c.env = [...(c.env || []), { t: Math.max(0, local - 0.4), v: 1 }, { t: local, v: 0.25 }, { t: local + 2, v: 0.25 }, { t: local + 2.4, v: 1 }];
            });
          },
        }, 'Dip here for 2 seconds'))
      )
    );
    this.body.append(
      sec(
        'Placement',
        el('div',{class:'row two'},el('label',{},'Source in (slip)'),numField(item.in,0.1,0,Math.max(0,(m?.duration||item.out)-aDur(item)),v=>upd(pr=>{const x=get(pr),len=x.out-x.in;x.in=v;x.out=v+len;},'audio-slip'))),
        el('div', { class: 'row two' }, el('label', {}, 'Starts at'), numField(item.start, 0.1, 0, 36000, (v) => upd((pr) => (get(pr).start = v), 'ast'))),
        el('div', { class: 'row two' }, el('label', {}, 'Track'), seg([['voice', 'Voice'], ['music', 'Music'], ['sfx', 'Sound FX']], track, (id) => {
          if (id === track) return;
          store.update((pr) => {
            const c = get(pr);
            pr[track] = pr[track].filter((x) => x.id !== item.id);
            pr[id].push(c);
          });
          store.select({ track: id, id: item.id });
        })),
        el('div', { class: 'btn-row', style: { marginTop: '8px' } }, el('button', { class: 'btn small', onclick: () => upd((pr) => (get(pr).start = this.preview.time), 'ast') }, 'Move to playhead'), el('button', { class: 'btn small', html: `${icon('scissors', 14)} Split`, onclick: () => this.actions.split?.() }), delBtn)
      )
    );
  }
}
