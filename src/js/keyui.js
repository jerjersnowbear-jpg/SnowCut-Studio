// Keyframe controls for the Clip tab: camera moves on film clips and
// animated position, size and opacity on overlays.
import { store, filmTiming, clipDur, ovDur } from './store.js';
import { el, icon, clamp } from './util.js';
import { keyAt, keyTimes, setKeys, removeKeysAt, clearKeys, keyAtTime, CAMERA_PROPS, OVERLAY_PROPS } from './keys.js';

const pct = (v) => `${Math.round(v * 100)}%`;

function liveSlider(label, min, max, step, get, set, fmt = pct) {
  const out = el('output', {});
  const input = el('input', { type: 'range', min, max, step });
  const paint = () => input.style.setProperty('--p', `${((input.value - min) / (max - min)) * 100}%`);
  let dragging = false;
  input.addEventListener('pointerdown', () => (dragging = true));
  input.addEventListener('pointerup', () => (dragging = false));
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    out.textContent = fmt(v);
    paint();
    set(v);
  });
  const row = el('div', { class: 'row' }, el('label', {}, label), input, out);
  row.refresh = () => {
    if (dragging || document.activeElement === input) return;
    const v = get();
    input.value = v;
    out.textContent = fmt(v);
    paint();
  };
  row.refresh();
  return row;
}

/**
 * Keyframe section. kind: 'camera' (film clip) or 'overlay'.
 * Returns an element with .refresh() for when the playhead moves.
 */
export function keySection(item, kind, preview, onChange = () => {}) {
  const track = kind === 'camera' ? 'film' : 'overlay';
  const pip = kind === 'overlay' && item.mode === 'pip';
  const props = kind === 'camera' ? CAMERA_PROPS : pip ? OVERLAY_PROPS : ['opacity'];
  const get = (p) => p[track].find((x) => x.id === item.id);
  const span = () => {
    if (kind === 'camera') {
      const it = filmTiming(store.project.film).items.find((x) => x.clip.id === item.id);
      return it ? { start: it.start, dur: it.dur } : { start: 0, dur: clipDur(item) };
    }
    return { start: item.start, dur: ovDur(item) };
  };
  const local = () => {
    const s = span();
    return clamp(preview.time - s.start, 0, s.dur);
  };
  const cur = () => get(store.project) || item;
  const defaults = () => {
    const c = cur();
    return { zoom: 1, px: 0.5, py: 0.5, x: c.pip?.x ?? 0.64, y: c.pip?.y ?? 0.06, w: c.pip?.w ?? 0.32, opacity: 1 };
  };
  const valueOf = (prop) => keyAt(cur().keys?.[prop], local(), defaults()[prop]);
  const pose = () => Object.fromEntries(props.map((p) => [p, valueOf(p)]));
  const set = (prop) => (v) => {
    const t = local();
    store.update(
      (pp) => {
        const it = get(pp);
        const full = pose();
        full[prop] = v;
        setKeys(it, Math.round(t * 1000) / 1000, full);
      },
      { merge: `key-${item.id}-${prop}`, source: 'inspector' }
    );
    onChange();
    refreshAll();
  };
  const rows = [];
  if (kind === 'camera') {
    rows.push(liveSlider('Zoom', 1, 4, 0.01, () => valueOf('zoom'), set('zoom')));
    rows.push(liveSlider('Left / right', 0, 1, 0.005, () => valueOf('px'), set('px')));
    rows.push(liveSlider('Up / down', 0, 1, 0.005, () => valueOf('py'), set('py')));
  } else {
    if (pip) {
      rows.push(liveSlider('Size', 0.08, 1, 0.005, () => valueOf('w'), set('w')));
      rows.push(liveSlider('Left / right', -0.5, 1.2, 0.005, () => valueOf('x'), set('x')));
      rows.push(liveSlider('Up / down', -0.5, 1.2, 0.005, () => valueOf('y'), set('y')));
    }
    rows.push(liveSlider('Opacity', 0, 1, 0.01, () => valueOf('opacity'), set('opacity')));
  }
  const ease = el('select',{class:'field'},...[
    ['smooth','Smooth (ease in/out)'],['linear','Linear'],['in','Ease in'],['out','Ease out'],['hold','Hold / step']
  ].map(([value,label])=>el('option',{value},label)));
  ease.value=cur().keyEase||'smooth';
  ease.addEventListener('change',()=>{store.update(pp=>{
    const x=get(pp);x.keyEase=ease.value;for(const prop of props)for(const point of x.keys?.[prop]||[])point.ease=ease.value;
  },{source:'inspector'});onChange();refreshAll();});
  const info = el('p', { class: 'hint' });
  const addBtn = el('button', { class: 'btn small', html: `${icon('diamond', 13)} Add keyframe` });
  const delBtn = el('button', { class: 'btn small', html: `${icon('x', 13)} Remove` });
  const prevBtn = el('button', { class: 'btn small icon', title: 'Previous keyframe', html: icon('back', 13) });
  const nextBtn = el('button', { class: 'btn small icon', title: 'Next keyframe', html: icon('fwd', 13) });
  const clearBtn = el('button', { class: 'btn small ghost' }, 'Clear all');
  addBtn.onclick = () => {
    const t = local();
    store.update((pp) => setKeys(get(pp), Math.round(t * 1000) / 1000, pose()), { source: 'inspector' });
    onChange();
    refreshAll();
  };
  delBtn.onclick = () => {
    store.update((pp) => removeKeysAt(get(pp), props, local()), { source: 'inspector' });
    onChange();
    refreshAll();
  };
  clearBtn.onclick = () => {
    store.update((pp) => clearKeys(get(pp), props), { source: 'inspector' });
    onChange();
    refreshAll();
  };
  const jump = (dir) => {
    const ts = keyTimes(cur(), props);
    const t = local();
    const next = dir > 0 ? ts.find((x) => x > t + 0.01) : [...ts].reverse().find((x) => x < t - 0.01);
    if (next != null) preview.seek(span().start + next + 0.001);
  };
  prevBtn.onclick = () => jump(-1);
  nextBtn.onclick = () => jump(1);
  function refreshAll() {
    for (const r of rows) r.refresh();
    const s = span();
    const inside = preview.time >= s.start - 0.001 && preview.time <= s.start + s.dur + 0.001;
    const n = keyTimes(cur(), props).length;
    const here = keyAtTime(cur(), props, local());
    delBtn.disabled = !here;
    addBtn.disabled = here || !inside;
    info.textContent = !inside
      ? 'Move the playhead over this clip to set keyframes.'
      : n === 0
        ? kind === 'camera'
          ? 'Change a value to set the first keyframe. Then move the playhead, change it again, and SnowCut glides the camera between them (this replaces the Motion preset).'
          : 'Change a value to set the first keyframe. Move the playhead and change it again to animate. Values can go off screen for slide-ins.'
        : `${n} keyframe${n > 1 ? 's' : ''}${here ? ' · on a keyframe now' : ''}. Changing a value here adds or updates a keyframe at the playhead.`;
  }
  const wrap = el(
    'div',
    { class: 'sec keysec' },
    el('h4', {}, kind === 'camera' ? 'Camera moves (keyframes)' : 'Animate (keyframes)', el('span', { class: 'key-nav' }, prevBtn, nextBtn)),
    ...rows,
    el('div',{class:'row two'},el('label',{},'Motion curve'),ease),
    el('div', { class: 'btn-row' }, addBtn, delBtn, clearBtn),
    info
  );
  wrap.refresh = refreshAll;
  refreshAll();
  return wrap;
}
