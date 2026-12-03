// Timeline: Titles, Overlay, Film (magnetic), Voice and Music lanes with drag,
// trim, reorder, snapping (edges, playhead, markers, beats), transitions,
// template slots, volume curves, markers and multi-select.
import { store, filmTiming, projectDuration, stackRows, trackSettings, trackLocked, aDur, ovDur, makeFilmClip, makeAudioClip, makeOverlay, fillSlot, makeMarker, makeSfxClip, TRANSITIONS } from './store.js';
import { el, fmtTime, clamp, icon, toast } from './util.js';
import { replaceVisual } from './visual-edit.js';
import { keyTimes, CAMERA_PROPS, OVERLAY_PROPS } from './keys.js';

const TRACKS = [
  { id: 'titles', name: 'Titles', icon: 'text', h: 40 },
  { id: 'blur', name: 'Privacy', icon: 'eye', h: 30 },
  { id: 'overlay', name: 'Film layers', icon: 'photo', h: 44 },
  { id: 'film', name: 'Main film', icon: 'film', h: 72 },
  { id: 'voice', name: 'Voice', icon: 'mic', h: 52 },
  { id: 'music', name: 'Music', icon: 'music', h: 52 },
  { id: 'sfx', name: 'SFX', icon: 'bolt', h: 38 },
];
const SNAP_PX = 8;
const ENV_DB_MIN = -40;
const ENV_DB_MAX = 6;
const gainToY = (v) => {
  if (v <= 0.0001) return 1;
  const db = 20 * Math.log10(v);
  return 1 - clamp((db - ENV_DB_MIN) / (ENV_DB_MAX - ENV_DB_MIN), 0, 1);
};
const yToGain = (y) => {
  const n = 1 - clamp(y, 0, 1);
  if (n < 0.02) return 0;
  return Math.pow(10, (n * (ENV_DB_MAX - ENV_DB_MIN) + ENV_DB_MIN) / 20);
};
const isAudioTrack = (t) => t === 'voice' || t === 'music' || t === 'sfx';
const itemDur = (track, it) => (track === 'titles' || track === 'blur' ? it.dur : track === 'overlay' ? ovDur(it) : aDur(it));
const keyDiamonds = (item, props, pps) => {
  const ts = keyTimes(item, props);
  if (!ts.length) return null;
  return el('div', { class: 'kfs' }, ...ts.map((t) => el('i', { style: { left: `${t * pps}px` }, title: `Keyframe at ${t.toFixed(2)}s` })));
};

export class Timeline {
  constructor(root, preview, actions) {
    this.root = root;
    this.preview = preview;
    this.actions = actions;
    this.pps = 40;
    this.snap = true;
    this.drag = null;
    this.autoFit = true;
    this.build();
    store.on(() => this.render());
    preview.onTime((t, playing) => this.updatePlayhead(t, playing));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    new ResizeObserver(() => {
      if (this.autoFit) this.fit(false);
      this.render();
    }).observe(this.scroll);
  }

  build() {
    const heads = el('div', { class: 'tl-heads' }, el('div', { class: 'tl-head ruler-head' },'TRACKS'));
    this.heads = {};
    for (const t of TRACKS) {
      const head = el('div', { class: `tl-head t-${t.id}`, style: { height: `${t.h}px` }, title: t.id === 'overlay' ? 'Drop additional videos or images here at any time.' : t.name, html: `${icon(t.icon,16)}<span>${t.name}</span>` });
      this.heads[t.id] = head;
      const controls = el('div',{class:'track-controls'});
      const change = (key,val) => store.update(p=>{p.trackSettings ||= {};p.trackSettings[t.id]={...p.trackSettings[t.id],[key]:val};});
      if (['film','overlay','voice','music','sfx'].includes(t.id)) {
        for (const [key,label] of [['mute','M'],['solo','S']]) controls.append(el('button',{class:'track-toggle', 'data-setting':key, title:key==='mute'?'Mute track audio':'Solo track audio',onclick:()=>change(key,!trackSettings(store.project,t.id)[key])},label));
      }
      controls.append(el('button',{class:'track-toggle','data-setting':'locked',title:'Lock track editing',onclick:()=>change('locked',!trackSettings(store.project,t.id).locked)},'L'));
      if(['film','overlay','titles','blur'].includes(t.id))controls.append(el('button',{class:'track-toggle','data-setting':'hidden',title:'Hide visual track (keeps sound)',onclick:()=>change('hidden',!trackSettings(store.project,t.id).hidden)},'H'));
      if (t.id !== 'film') controls.append(el('button',{class:'track-toggle','data-setting':'compact',title:'Toggle compact track rows',onclick:()=>change('compact',!trackSettings(store.project,t.id).compact)},'↕'));
      head.append(controls);
      head.querySelector('span').title='Double-click to rename track';
      head.querySelector('span').addEventListener('dblclick',ev=>{
        ev.stopPropagation();
        const label=head.querySelector('span');
        if(label.querySelector('input'))return;
        const field=el('input',{class:'track-name',value:trackSettings(store.project,t.id).name||t.name,maxlength:32});
        label.replaceChildren(field);field.focus();field.select();
        let done=false;const finish=save=>{if(done)return;done=true;const name=field.value.trim();label.textContent=trackSettings(store.project,t.id).name||t.name;if(save)change('name',name);};
        field.addEventListener('blur',()=>finish(true));
        field.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();finish(true);}else if(ev.key==='Escape')finish(false);});
      });
      heads.append(head);
    }
    this.scroll = el('div', { class: 'tl-scroll' });
    this.content = el('div', { class: 'tl-content' });
    this.rulerCanvas = el('canvas', { class: 'tl-ruler' });
    this.markerLayer = el('div', { class: 'tl-markers' });
    this.content.append(this.rulerCanvas);
    this.lanes = {};
    for (const t of TRACKS) {
      const lane = el('div', { class: `tl-lane lane-${t.id}`, 'data-track': t.id, style: { height: `${t.h}px` } });
      this.lanes[t.id] = lane;
      this.content.append(lane);
      lane.addEventListener('dragover', (e) => this.onDragOver(e, t.id));
      lane.addEventListener('dragleave', () => this.clearDropHint());
      lane.addEventListener('drop', (e) => this.onDrop(e, t.id));
    }
    this.playhead = el('div', { class: 'tl-playhead' }, el('div', { class: 'ph-knob' }));
    this.dropHint = el('div', { class: 'tl-drophint' });
    this.snapLine = el('div', { class: 'tl-snapline' });
    this.content.append(this.markerLayer, this.dropHint, this.snapLine, this.playhead);
    this.scroll.append(this.content);
    this.root.append(el('div', { class: 'tl-body' }, heads, this.scroll));

    this.scroll.addEventListener('scroll', () => this.drawRuler());
    this.scroll.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const rect = this.scroll.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const t = (this.scroll.scrollLeft + x) / this.pps;
          this.setZoom(this.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15), false);
          this.scroll.scrollLeft = t * this.pps - x;
        } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.shiftKey) {
          this.scroll.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false }
    );
    this.content.addEventListener('pointerdown', (e) => this.onDown(e));
    this.content.addEventListener('contextmenu', (e) => this.onContext(e));
    this.content.addEventListener('dblclick', (e) => this.onDouble(e));
  }

  // ------------------------------------------------------------ geometry
  timeAt(clientX) {
    const r = this.content.getBoundingClientRect();
    return Math.max(0, (clientX - r.left) / this.pps);
  }
  contentEnd() {
    const p = store.project;
    let end = filmTiming(p.film).total;
    for (const c of [...p.voice, ...p.music, ...p.sfx]) end = Math.max(end, c.start + aDur(c));
    for (const o of p.overlay) end = Math.max(end, o.start + ovDur(o));
    for (const t of [...p.titles, ...p.blur]) end = Math.max(end, t.start + t.dur);
    return end;
  }
  fitEnd() {
    const p = store.project;
    const film = filmTiming(p.film).total;
    let end = film;
    for (const c of [...p.voice, ...p.sfx]) end = Math.max(end, c.start + aDur(c));
    for (const o of p.overlay) end = Math.max(end, o.start + ovDur(o));
    for (const t of [...p.titles, ...p.blur]) end = Math.max(end, t.start + t.dur);
    if (film <= 0) for (const c of p.music) end = Math.max(end, c.start + aDur(c));
    return Math.max(end * 1.04, 10);
  }
  setZoom(pps, keepCenter = true) {
    const old = this.pps;
    this.pps = clamp(pps, 2, 400);
    this.autoFit = false;
    if (keepCenter) {
      const mid = (this.scroll.scrollLeft + this.scroll.clientWidth / 2) / old;
      this.render();
      this.scroll.scrollLeft = mid * this.pps - this.scroll.clientWidth / 2;
    } else this.render();
    this.actions.onZoom?.(this.pps);
  }
  fit() {
    const w = Math.max(200, this.scroll.clientWidth - 60);
    this.pps = clamp(w / this.fitEnd(), 2, 400);
    this.autoFit = true;
    this.render();
    this.scroll.scrollLeft = 0;
    this.actions.onZoom?.(this.pps);
  }

  /** Beat times on the timeline (from music clips). */
  beatTimes() {
    const out = [];
    for (const c of store.project.music) {
      const m = store.mediaById(c.mediaId);
      if (!m?.beats) continue;
      for (const b of m.beats) if (b >= c.in && b <= c.out) out.push(c.start + (b - c.in));
    }
    return out;
  }
  snapPoints(excludeIds) {
    const ex = excludeIds instanceof Set ? excludeIds : new Set([excludeIds]);
    const pts = [0, this.preview.time];
    const p = store.project;
    for (const it of filmTiming(p.film).items) if (!ex.has(it.clip.id)) pts.push(it.start, it.end);
    for (const c of [...p.voice, ...p.music, ...p.sfx]) if (!ex.has(c.id)) pts.push(c.start, c.start + aDur(c));
    for (const o of p.overlay) if (!ex.has(o.id)) pts.push(o.start, o.start + ovDur(o));
    for (const t of [...p.titles, ...p.blur]) if (!ex.has(t.id)) pts.push(t.start, t.start + t.dur);
    for (const k of p.markers) if (!ex.has(k.id)) pts.push(k.t);
    pts.push(...this.beatTimes());
    return pts;
  }
  snapTime(t, excludeIds, alsoEdges = []) {
    if (!this.snap) return { t, snapped: null };
    const pts = this.snapPoints(excludeIds);
    let best = null;
    let bestD = SNAP_PX / this.pps;
    for (const edge of [0, ...alsoEdges]) {
      for (const p of pts) {
        const d = Math.abs(t + edge - p);
        if (d < bestD) {
          bestD = d;
          best = { t: p - edge, at: p };
        }
      }
    }
    return best ? { t: best.t, snapped: best.at } : { t, snapped: null };
  }

  // ------------------------------------------------------------ render
  render() {
    const p = store.project;
    if (this.autoFit && !this.drag) {
      const want = clamp(Math.max(200, this.scroll.clientWidth - 60) / this.fitEnd(), 2, 400);
      if (Math.abs(want - this.pps) / this.pps > 0.04) {
        this.pps = want;
        this.actions.onZoom?.(this.pps);
      }
    }
    const pps = this.pps;
    const timing = filmTiming(p.film);
    const end = this.contentEnd();
    const width = Math.max(this.scroll.clientWidth, (end + Math.max(20, (this.scroll.clientWidth / pps) * 0.5)) * pps);
    this.content.style.width = `${width}px`;
    const isSel = (track, id) => store.isSelected(track, id);

    // Film
    const film = this.lanes.film;
    film.replaceChildren();
    if (!p.film.length) film.append(el('div', { class: 'lane-empty' }, 'Drag videos and photos here, or double-click them in your media'));
    const dragFilm = this.drag && this.drag.type === 'reorder' && this.drag.moved ? this.drag : null;
    for (const it of timing.items) {
      const c = it.clip;
      const m = c.mediaId ? store.mediaById(c.mediaId) : null;
      const left = it.start * pps;
      const w = Math.max(6, it.dur * pps);
      if (c.kind === 'slot') {
        film.append(
          el(
            'div',
            { class: `clip film k-slot${isSel('film', c.id) ? ' sel' : ''}`, 'data-id': c.id, 'data-track': 'film', style: { left: `${left}px`, width: `${w}px`, zIndex: String(10 + it.index) } },
            el('div', { class: 'slot-label' }, el('span', { html: icon('plus', 14) }), el('span', {}, c.label || 'Your clip')),
            el('div', { class: 'h h-l' }),
            el('div', { class: 'h h-r' })
          )
        );
      } else {
        const label = c.kind === 'title' ? (c.title?.text || 'Title card').split('\n')[0] : m ? m.name : 'Missing media';
        const badges = [];
        if (c.kind === 'video' && (c.speed || 1) !== 1 && !c.ramp) badges.push(`${+(c.speed || 1).toFixed(2)}x`);
        if (c.ramp) badges.push('ramp');
        if (c.motion && c.motion.type && c.motion.type !== 'none') badges.push('motion');
        if (c.stabilize) badges.push(m?.stab ? 'stable' : 'stabilizing');
        if (c.voicePreset && c.voicePreset !== 'none') badges.push('voice fx');
        if (c.color?.input && c.color.input !== 'auto' && c.color.input !== 'rec709') badges.push(c.color.input === 'hlg' || c.color.input === 'pq' ? 'HDR' : 'LOG');
        else if (m?.hdr && (!c.color?.input || c.color.input === 'auto')) badges.push('HDR');
        if (m?.reversedFrom) badges.push('reversed');
        if (c.color && (c.color.exposure || c.color.contrast || c.color.saturation || c.color.warmth || c.color.tint)) badges.push('color');
        film.append(
          el(
            'div',
            {
              class: `clip film k-${c.kind}${isSel('film', c.id) ? ' sel' : ''}${m && m.offline ? ' offline' : ''}${dragFilm && dragFilm.id === c.id ? ' dragging' : ''}`,
              'data-id': c.id,
              'data-track': 'film',
              style: { left: `${left}px`, width: `${w}px`, zIndex: String(10 + it.index) },
            },
            el('div', { class: 'clip-thumbs', style: m && m.thumb && c.kind !== 'title' ? { backgroundImage: `url("${m.thumb}")` } : c.kind === 'title' ? { background: c.title?.bg || '#000' } : {} }),
            badges.length ? el('div', { class: 'clip-tags' }, ...badges.map((b) => el('span', {}, b))) : null,
            el('div', { class: 'clip-label' }, c.kind === 'title' ? el('span', { class: 'tag' }, 'TITLE') : null, el('span', { class: 'name' }, label), el('span', { class: 'dur' }, fmtTime(it.dur))),
            c.muted || (c.kind === 'video' && m && !m.hasAudio) ? el('div', { class: 'clip-badge', html: icon('mute', 12) }) : null,
            keyDiamonds(c, CAMERA_PROPS, pps),
            el('div', { class: 'h h-l' }),
            el('div', { class: 'h h-r' })
          )
        );
      }
      if (it.index > 0) {
        const tr = TRANSITIONS.find((x) => x.id === it.ttype) || TRANSITIONS[0];
        const has = it.ttype !== 'none';
        if (has) film.append(el('div', { class: 'tx-zone', style: { left: `${it.start * pps}px`, width: `${it.tdur * pps}px`, zIndex: '40' } }));
        film.append(
          el('button', {
            class: `tx${has ? ' on' : ''}${store.selection?.track === 'transition' && store.selection.id === c.id ? ' sel' : ''}`,
            'data-tx': c.id,
            title: has ? `${tr.name} (${it.tdur.toFixed(1)}s). Click to change.` : 'Add a transition',
            style: { left: `${(has ? it.start + it.tdur / 2 : it.start) * pps}px` },
            html: has ? '<span>◆</span>' : icon('plus', 12),
          })
        );
      }
    }
    if (dragFilm && dragFilm.insertIndex != null) {
      const items = timing.items;
      const x = dragFilm.insertIndex >= items.length ? timing.total : items[dragFilm.insertIndex].start;
      film.append(el('div', { class: 'insert-mark', style: { left: `${x * pps}px` } }));
    }

    // Overlay lane
    const ovl = this.lanes.overlay;
    ovl.replaceChildren();
    if (!p.overlay.length) ovl.append(el('div', { class: 'lane-empty' }, 'Drop extra films, photos, overlays or picture-in-picture here. Overlaps stack automatically.'));
    for (const o of p.overlay) {
      const m = store.mediaById(o.mediaId);
      const d = ovDur(o);
      ovl.append(
        el(
          'div',
          { class: `clip overlay${isSel('overlay', o.id) ? ' sel' : ''}${m && m.offline ? ' offline' : ''}`, 'data-id': o.id, 'data-track': 'overlay', style: { left: `${o.start * pps}px`, width: `${Math.max(6, d * pps)}px` } },
          el('div', { class: 'clip-thumbs', style: m?.thumb ? { backgroundImage: `url("${m.thumb}")` } : {} }),
          el('div', { class: 'clip-label' }, el('span', { class: 'tag' }, o.key?.color ? 'KEYED' : o.mode === 'pip' ? 'PIP' : 'FILM LAYER'), el('span', { class: 'name' }, m ? m.name : 'Missing media'), el('span', { class: 'dur' }, fmtTime(d))),
          keyDiamonds(o, OVERLAY_PROPS, pps),
          el('div', { class: 'h h-l' }),
          el('div', { class: 'h h-r' })
        )
      );
    }

    // Audio lanes
    for (const track of ['voice', 'music', 'sfx']) {
      const lane = this.lanes[track];
      lane.replaceChildren();
      if (!p[track].length) lane.append(el('div', { class: 'lane-empty' }, track === 'voice' ? 'Voiceover and narration: music ducks under it automatically' : track === 'sfx' ? 'Sound effects: whooshes, hits, risers (Sound FX button above)' : 'Drop music here'));
      for (const c of p[track]) {
        const m = store.mediaById(c.mediaId);
        const d = aDur(c);
        const fullW = m && m.duration ? m.duration * pps : d * pps;
        const node = el(
          'div',
          {
            class: `clip audio a-${track}${isSel(track, c.id) ? ' sel' : ''}${m && m.offline ? ' offline' : ''}`,
            'data-id': c.id,
            'data-track': track,
            style: { left: `${c.start * pps}px`, width: `${Math.max(6, d * pps)}px` },
          },
          el('div', { class: 'clip-wave', style: m && m.wave ? { backgroundImage: `url("${m.wave}")`, backgroundSize: `${fullW}px 100%`, backgroundPosition: `${-c.in * pps}px 0` } : {} }),
          el('div', { class: 'clip-label' }, c.preset && c.preset !== 'none' ? el('span', { class: 'tag' }, c.preset.toUpperCase()) : null, el('span', { class: 'name' }, m ? m.name : 'Missing media'), el('span', { class: 'dur' }, fmtTime(d))),
          el('div', { class: 'h h-l' }),
          el('div', { class: 'h h-r' })
        );
        const fi = Math.min(c.fadeIn || 0, d / 2) * pps;
        const fo = Math.min(c.fadeOut || 0, d / 2) * pps;
        if (fi > 2) node.append(el('div', { class: 'fade fin', style: { width: `${fi}px` } }));
        if (fo > 2) node.append(el('div', { class: 'fade fout', style: { width: `${fo}px` } }));
        if (track === 'music' && m?.beats && pps * (60 / (m.bpm || 120)) > 5) {
          const ticks = el('div', { class: 'beats' });
          for (const b of m.beats) if (b >= c.in && b <= c.out) ticks.append(el('i', { style: { left: `${(b - c.in) * pps}px` } }));
          node.append(ticks);
        }
        const primary = store.selection?.track === track && store.selection.id === c.id;
        const eh = track === 'sfx' ? 38 : 52;
        if (primary) node.append(this.envelopeSvg(c, d * pps, eh));
        else if (c.env && c.env.length) node.append(this.envelopeSvg(c, d * pps, eh, true));
        lane.append(node);
      }
    }

    // Titles lane
    const tl = this.lanes.titles;
    tl.replaceChildren();
    if (!p.titles.length) tl.append(el('div', { class: 'lane-empty' }, 'Add titles and captions from the Titles tab'));
    for (const t of p.titles) {
      tl.append(
        el(
          'div',
          {
            class: `clip ttl s-${t.style}${t.caption ? ' cap' : ''}${isSel('titles', t.id) ? ' sel' : ''}`,
            'data-id': t.id,
            'data-track': 'titles',
            style: { left: `${t.start * pps}px`, width: `${Math.max(6, t.dur * pps)}px` },
          },
          el('div', { class: 'clip-label', html: `${icon('text', 12)}` }, el('span', { class: 'name' }, (t.text || '').split('\n')[0] || 'Title')),
          el('div', { class: 'h h-l' }),
          el('div', { class: 'h h-r' })
        )
      );
    }
    // Privacy blur lane
    const bl = this.lanes.blur;
    bl.replaceChildren();
    if (!p.blur.length) bl.append(el('div', { class: 'lane-empty' }, 'Blur faces, name tapes and plates from the Smart tab'));
    for (const b of p.blur) {
      bl.append(
        el(
          'div',
          { class: `clip blurbox s-${b.style}${isSel('blur', b.id) ? ' sel' : ''}`, 'data-id': b.id, 'data-track': 'blur', style: { left: `${b.start * pps}px`, width: `${Math.max(6, b.dur * pps)}px` } },
          el('div', { class: 'clip-label', html: icon('eye', 12) }, el('span', { class: 'name' }, b.label || (b.style === 'pixelate' ? 'Pixelate' : b.style === 'black' ? 'Black bar' : 'Blur')), (b.pts || []).length > 2 ? el('span', { class: 'dur' }, 'tracked') : null),
          el('div', { class: 'h h-l' }),
          el('div', { class: 'h h-r' })
        )
      );
    }
    for (const track of TRACKS) {
      const settings = trackSettings(p,track.id);
      const head = this.heads[track.id];
      this.lanes[track.id].classList.toggle('locked',!!settings.locked);
      this.lanes[track.id].classList.toggle('hidden-visual',!!settings.hidden);
      for(const btn of head.querySelectorAll('[data-setting]')) {const on=!!settings[btn.dataset.setting];btn.classList.toggle('active',on);btn.setAttribute('aria-pressed',String(on));}
      const label=head.querySelector('span');
      if (track.id === 'film') { if(!label.querySelector('input'))label.textContent=settings.name||track.name; continue; }
      const rowHeight = settings.compact ? Math.max(28,Math.round(track.h*0.72)) : track.h;
      const lane = this.lanes[track.id];
      const {rows,count} = stackRows(p[track.id] || [], item => itemDur(track.id,item));
      lane.style.height = this.heads[track.id].style.height = `${count * rowHeight}px`;
      if(!label.querySelector('input'))label.textContent = (settings.name||track.name) + (count > 1 ? ' ×' + count : '');
      for (const node of lane.querySelectorAll('.clip[data-id]')) {
        node.style.top = `${(rows.get(node.dataset.id) || 0) * rowHeight + 5}px`;
        node.style.bottom = 'auto';
        node.style.height = `${rowHeight - 10}px`;
      }
    }
    const projectEnd = projectDuration(p);
    if (projectEnd > 0) for (const lane of Object.values(this.lanes)) lane.append(el('div',{class:'end-mark',style:{left:`${projectEnd * pps}px`}}));
    // Markers
    this.markerLayer.replaceChildren();
    for (const k of p.markers) {
      this.markerLayer.append(
        el('div', { class: `marker${isSel('markers', k.id) ? ' sel' : ''}`, 'data-marker': k.id, style: { left: `${k.t * pps}px` }, title: k.label ? `${k.label} (double-click to rename)` : 'Marker (double-click to name it)' }, el('div', { class: 'flag' }, k.label ? el('span', {}, k.label) : null))
      );
    }
    this.drawRuler();
    this.updatePlayhead(this.preview.time, this.preview.playing);
  }

  envelopeSvg(c, w, h, passive = false) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', `env${passive ? ' passive' : ''}`);
    const H = h - 10;
    svg.setAttribute('width', String(Math.max(1, w)));
    svg.setAttribute('height', String(H));
    const sorted = c.env && c.env.length ? [...c.env].sort((a, b) => a.t - b.t) : [];
    const pts = sorted.map((p) => [p.t * this.pps, gainToY(p.v) * H, p]);
    const line = pts.length ? [[0, pts[0][1]], ...pts.map((p) => [p[0], p[1]]), [w, pts[pts.length - 1][1]]] : [[0, gainToY(1) * H], [w, gainToY(1) * H]];
    const d = line.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const hit = document.createElementNS(ns, 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('class', 'env-hit');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'env-line');
    svg.append(hit, path);
    if (!passive) {
      for (const [x, y, p] of pts) {
        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx', x.toFixed(1));
        dot.setAttribute('cy', y.toFixed(1));
        dot.setAttribute('r', '5');
        dot.setAttribute('class', 'env-pt');
        dot.dataset.i = String(c.env.indexOf(p));
        const title = document.createElementNS(ns, 'title');
        title.textContent = `${p.v <= 0 ? 'Silent' : `${(20 * Math.log10(p.v)).toFixed(1)} dB`} (double-click to remove)`;
        dot.append(title);
        svg.append(dot);
      }
    }
    return svg;
  }

  drawRuler() {
    const c = this.rulerCanvas;
    const w = this.scroll.clientWidth;
    const h = 26;
    const dpr = window.devicePixelRatio || 1;
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    c.style.left = `${this.scroll.scrollLeft}px`;
    if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
    if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((s) => s * this.pps >= 80) || 600;
    const div = step >= 10 ? 5 : step >= 2 ? 4 : 5;
    const minor = step / div;
    const t0 = this.scroll.scrollLeft / this.pps;
    const t1 = (this.scroll.scrollLeft + w) / this.pps;
    const light=document.documentElement.dataset.theme==='light';g.strokeStyle=light?'rgba(22,38,55,.25)':'rgba(255,255,255,.19)';g.fillStyle=light?'#34485b':'#9daec0';
    g.font = '11px Inter, sans-serif';
    g.beginPath();
    for (let i = Math.floor(t0 / minor); i * minor <= t1; i++) {
      const t = i * minor;
      const x = Math.round((t - t0) * this.pps) + 0.5;
      const major = i % div === 0;
      g.moveTo(x, h);
      g.lineTo(x, major ? h - 12 : h - 5);
      if (major) g.fillText(fmtTime(t), x + 4, 12);
    }
    g.stroke();
    const total = projectDuration(store.project);
    if (total > 0) {
      const x = (total - t0) * this.pps;
      g.fillStyle = 'rgba(230,193,122,0.8)';
      g.fillRect(x - 1, 0, 2, h);
    }
  }

  updatePlayhead(t, playing) {
    const x = t * this.pps;
    this.playhead.style.transform = `translateX(${x}px)`;
    if (playing) {
      const s = this.scroll;
      if (x > s.scrollLeft + s.clientWidth - 60 || x < s.scrollLeft) s.scrollLeft = x - 80;
    }
  }

  // ------------------------------------------------------------ pointer
  onDown(e) {
    if (e.button !== 0) return;
    const laneTrack=e.target.closest('.tl-lane')?.dataset.track;
    if(laneTrack && trackLocked(store.project,laneTrack)){this.preview.seek(this.timeAt(e.clientX));return;}
    const mk = e.target.closest('.marker');
    if (mk) {
      const k = store.project.markers.find((x) => x.id === mk.dataset.marker);
      if (k) {
        store.select({ track: 'markers', id: k.id });
        this.preview.seek(k.t);
        this.drag = { type: 'marker', id: k.id, x0: e.clientX, orig: k.t, moved: false };
      }
      e.preventDefault();
      return;
    }
    const envPt = e.target.closest('.env-pt');
    const envHit = !envPt && e.target.closest('.env-hit');
    if ((envPt || envHit) && !e.target.closest('svg.passive')) {
      const clipEl = e.target.closest('.clip');
      const track = clipEl.dataset.track;
      const c = store.findItem(track, clipEl.dataset.id);
      const svg = e.target.closest('svg');
      const r = svg.getBoundingClientRect();
      store.checkpoint();
      let idx;
      if (envPt) idx = Number(envPt.dataset.i);
      else {
        const t = clamp((e.clientX - r.left) / this.pps, 0, aDur(c));
        const v = yToGain((e.clientY - r.top) / r.height);
        store.update(
          (pr) => {
            const it = pr[track].find((x) => x.id === c.id);
            it.env = [...(it.env || []), { t, v }];
          },
          { history: false }
        );
        idx = store.findItem(track, c.id).env.length - 1;
      }
      this.drag = { type: 'env', track, id: c.id, idx, rect: r, moved: true };
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const tx = e.target.closest('.tx');
    if (tx) {
      store.select({ track: 'transition', id: tx.dataset.tx });
      this.actions.showInspector?.('selected');
      return;
    }
    const clipEl = e.target.closest('.clip');
    if (!clipEl) {
      if (this.preview.playing) this.preview.pause();
      if (!e.ctrlKey && !e.shiftKey) store.select(null);
      this.drag = { type: 'scrub' };
      this.preview.seek(this.timeAt(e.clientX));
      return;
    }
    const track = clipEl.dataset.track;
    const id = clipEl.dataset.id;
    if (e.ctrlKey || e.metaKey) {
      store.select({ track, id }, 'toggle');
      return;
    }
    if (e.shiftKey && store.selection && store.selection.track === track && track !== 'film') {
      const a = store.findItem(track, store.selection.id);
      const b = store.findItem(track, id);
      if (a && b) {
        const lo = Math.min(a.start, b.start);
        const hi = Math.max(a.start, b.start);
        for (const it of store.project[track]) if (it.start >= lo && it.start <= hi && it.id !== store.selection.id) store.multi.add(`${track}:${it.id}`);
      }
      store.select({ track, id }, 'add');
      return;
    }
    if (!store.isSelected(track, id)) store.select({ track, id });
    else if (store.selection?.id !== id || store.selection?.track !== track) store.select({ track, id }, 'add');
    else store.emit({ kind: 'selection' });
    if(!e.ctrlKey && !e.metaKey && !e.shiftKey){
      const groupId=store.findItem(track,id)?.groupId;
      if(groupId){for(const k of ['overlay','titles','blur','voice','music','sfx'])for(const x of store.project[k]||[])if(x.groupId===groupId&&x.id!==id&&!trackLocked(store.project,k))store.multi.add(k+':'+x.id);store.emit({kind:'selection'});}
    }
    this.actions.showInspector?.('selected');
    const handle = e.target.classList.contains('h-l') ? 'l' : e.target.classList.contains('h-r') ? 'r' : null;
    const item = store.findItem(track, id);
    if (!item) return;
    if(handle && item.ramp){this.actions.notice?.('Turn off the speed ramp before trimming.');return;}
    const group = handle || track === 'film' ? [] : store.selectedAll().filter((s) => s.track !== 'film' && s.track !== 'markers' && !trackLocked(store.project,s.track) && !(s.track === track && s.id === id));
    this.drag = {
      type: handle ? 'trim' : track === 'film' ? 'reorder' : 'move',
      handle,
      track,
      id,
      x0: e.clientX,
      y0: e.clientY,
      orig: JSON.parse(JSON.stringify(item)),
      group: group.map((s) => ({ ...s, start: store.findItem(s.track, s.id).start })),
      moved: false,
    };
    e.preventDefault();
  }

  onMove(e) {
    const d = this.drag;
    if (!d) return;
    if (d.type === 'scrub') {
      this.preview.seek(this.timeAt(e.clientX));
      return;
    }
    if (d.type === 'env') {
      const c = store.findItem(d.track, d.id);
      if (!c) return;
      const t = clamp((e.clientX - d.rect.left) / this.pps, 0, aDur(c));
      const v = yToGain((e.clientY - d.rect.top) / d.rect.height);
      store.update(
        (pr) => {
          const it = pr[d.track].find((x) => x.id === d.id);
          if (it.env[d.idx]) it.env[d.idx] = { t, v };
        },
        { history: false, source: 'timeline' }
      );
      return;
    }
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 4 && Math.abs(e.clientY - (d.y0 ?? e.clientY)) < 4) return;
    if (!d.moved) {
      d.moved = true;
      store.checkpoint();
    }
    const dt = dx / this.pps;
    const p = store.project;
    let snappedAt = null;

    if (d.type === 'marker') {
      const s = this.snapTime(Math.max(0, d.orig + dt), d.id);
      store.update(
        (pr) => {
          const k = pr.markers.find((x) => x.id === d.id);
          if (k) k.t = s.t;
        },
        { history: false, source: 'timeline' }
      );
      snappedAt = s.snapped;
    } else if (d.type === 'reorder') {
      const t = this.timeAt(e.clientX);
      const items = filmTiming(p.film).items.filter((it) => it.clip.id !== d.id);
      let idx = items.length;
      for (let i = 0; i < items.length; i++) {
        if (t < (items[i].start + items[i].end) / 2) {
          idx = i;
          break;
        }
      }
      const full = filmTiming(p.film).items;
      const target = items[idx];
      d.insertIndex = target ? full.findIndex((it) => it.clip.id === target.clip.id) : full.length;
      d.newIndex = idx;
      this.render();
      return;
    } else if (d.type === 'move') {
      const o = d.orig;
      const len = itemDur(d.track, o);
      const ex = new Set([d.id, ...d.group.map((g) => g.id)]);
      const s = this.snapTime(Math.max(0, o.start + dt), ex, [len]);
      snappedAt = s.snapped;
      let delta = Math.max(0, s.t) - o.start;
      for (const g of d.group) delta = Math.max(delta, -g.start);
      let newTrack = d.track;
      const laneEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tl-lane');
      if (laneEl && isAudioTrack(laneEl.dataset.track) && isAudioTrack(d.track) && !d.group.length && !trackLocked(store.project,laneEl.dataset.track)) newTrack = laneEl.dataset.track;
      store.update(
        (pr) => {
          const it = pr[d.track].find((x) => x.id === d.id);
          if (!it) return;
          it.start = o.start + delta;
          for (const g of d.group) {
            const gi = pr[g.track].find((x) => x.id === g.id);
            if (gi) gi.start = g.start + delta;
          }
          if (newTrack !== d.track) {
            pr[d.track] = pr[d.track].filter((x) => x.id !== d.id);
            pr[newTrack].push(it);
          }
        },
        { history: false, source: 'timeline' }
      );
      if (newTrack !== d.track) {
        d.track = newTrack;
        store.selection = { track: newTrack, id: d.id };
      }
    } else if (d.type === 'trim') {
      const o = d.orig;
      store.update(
        (pr) => {
          const it = pr[d.track].find((x) => x.id === d.id);
          if (!it) return;
          if (d.track === 'film') {
            const m = it.mediaId ? store.mediaById(it.mediaId) : null;
            if (it.kind === 'video') {
              const sp = it.ramp ? 1 : it.speed || 1;
              const maxOut = m?.duration || o.out;
              if (d.handle === 'l') it.in = clamp(o.in + dt * sp, 0, o.out - 0.2);
              else it.out = clamp(o.out + dt * sp, o.in + 0.2, maxOut);
            } else {
              it.dur = clamp(d.handle === 'l' ? o.dur - dt : o.dur + dt, 0.5, 600);
            }
          } else if (d.track === 'titles' || d.track === 'blur' || (d.track === 'overlay' && it.kind === 'image')) {
            if (d.handle === 'l') {
              const s = this.snapTime(clamp(o.start + dt, 0, o.start + o.dur - 0.3), d.id);
              snappedAt = s.snapped;
              it.start = s.t;
              it.dur = o.start + o.dur - it.start;
              if (d.track === 'blur' && o.pts) it.pts = o.pts.map((q) => ({ ...q, t: q.t - (it.start - o.start) }));
            } else {
              const s = this.snapTime(o.start + Math.max(0.3, o.dur + dt), d.id);
              snappedAt = s.snapped;
              it.dur = Math.max(0.3, s.t - o.start);
            }
          } else {
            const m = store.mediaById(it.mediaId);
            const maxOut = m?.duration || o.out;
            const rate = d.track === 'overlay' ? (o.speed || 1) : 1;
            if (d.handle === 'l') {
              const lo = Math.max(-o.in / rate,-o.start), hi = (o.out-o.in-0.05)/rate;
              const s = this.snapTime(o.start + clamp(dt,lo,hi),d.id);
              snappedAt = s.snapped;
              const delta = clamp(s.t-o.start,lo,hi);
              it.start = o.start + delta;
              it.in = o.in + delta * rate;
              if (o.env?.length) it.env = o.env.map((pt) => ({ ...pt, t: pt.t - delta })).filter((pt) => pt.t >= -0.01);
            } else {
              const s = this.snapTime(o.start + (o.out - o.in) / rate + dt, d.id);
              snappedAt = s.snapped;
              it.out = clamp(o.in + (s.t - o.start) * rate, o.in + 0.05, maxOut);
            }
          }
        },
        { history: false, source: 'timeline' }
      );
      if (d.track === 'film') {
        const it = filmTiming(store.project.film).items.find((x) => x.clip.id === d.id);
        if (it) this.preview.seek(d.handle === 'l' ? it.start + 0.001 : it.end - 0.04);
      }
    }
    if (snappedAt != null) {
      this.snapLine.style.display = 'block';
      this.snapLine.style.transform = `translateX(${snappedAt * this.pps}px)`;
    } else this.snapLine.style.display = 'none';
  }

  onUp() {
    const d = this.drag;
    this.drag = null;
    this.snapLine.style.display = 'none';
    if (!d) return;
    if (d.type === 'reorder' && d.moved && d.newIndex != null) {
      store.update(
        (pr) => {
          const i = pr.film.findIndex((x) => x.id === d.id);
          if (i < 0) return;
          const [c] = pr.film.splice(i, 1);
          pr.film.splice(d.newIndex, 0, c);
          if (pr.film[0]) pr.film[0].transition = { type: 'none', dur: pr.film[0].transition?.dur || 1 };
        },
        { history: false }
      );
    } else if (d.moved) this.render();
    if (d.moved) store.dropCheckpointIfUnchanged();
  }

  onDouble(e) {
    const pt = e.target.closest('.env-pt');
    if (pt) {
      const clipEl = e.target.closest('.clip');
      const track = clipEl.dataset.track;
      const i = Number(pt.dataset.i);
      store.update((pr) => {
        const it = pr[track].find((x) => x.id === clipEl.dataset.id);
        it.env.splice(i, 1);
      });
      return;
    }
    const mk = e.target.closest('.marker');
    if (mk) {
      this.actions.renameMarker?.(mk.dataset.marker);
      return;
    }
    const c = e.target.closest('.clip');
    if (c && c.dataset.track === 'titles') this.actions.focusTitleText?.();
    if (c && c.classList.contains('k-slot')) this.actions.pickForSlot?.(c.dataset.id);
  }

  onContext(e) {
    const mk = e.target.closest('.marker');
    if (mk) {
      e.preventDefault();
      this.actions.markerMenu?.(e.clientX, e.clientY, mk.dataset.marker);
      return;
    }
    const clipEl = e.target.closest('.clip');
    if (!clipEl) return;
    e.preventDefault();
    if (!store.isSelected(clipEl.dataset.track, clipEl.dataset.id)) store.select({ track: clipEl.dataset.track, id: clipEl.dataset.id });
    this.actions.contextMenu?.(e.clientX, e.clientY);
  }

  // ------------------------------------------------------------ drop from library / desktop
  replacementTarget(e, track) {
    if (e.shiftKey || e.altKey || !['film','overlay'].includes(track)) return null;
    const node = e.target.closest?.('.clip[data-id]');
    const clip = node?.dataset.track === track ? store.findItem(track,node.dataset.id) : null;
    return clip && ['image','video'].includes(clip.kind) ? node : null;
  }
  onDragOver(e, track) {
    if(track==='film' && e.altKey && !e.target.closest?.('.k-slot')) track='overlay';
    const types = [...e.dataTransfer.types];
    if (!types.includes('application/x-snowcut-media') && !types.includes('Files')) return;
    if (track === 'titles' || track === 'blur' || trackLocked(store.project,track)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const t = this.timeAt(e.clientX);
    let x = t;
    for (const s of this.lanes.film.querySelectorAll('.k-slot.drop')) s.classList.remove('drop');
    this.clearReplacementHint();
    const replace = this.replacementTarget(e, track);
    if (replace) {
      replace.style.outline = '3px solid #55d6be';
      replace.style.outlineOffset = '-3px';
      this.replaceHint = replace;
      this.dropHint.style.display = 'none';
      return;
    }
    const slot = e.target.closest?.('.k-slot');
    if (slot) {
      slot.classList.add('drop');
      this.dropHint.style.display = 'none';
      return;
    }
    if (track === 'film') {
      const items = filmTiming(store.project.film).items;
      const idx = items.findIndex((it) => t < (it.start + it.end) / 2);
      x = idx < 0 ? filmTiming(store.project.film).total : items[idx].start;
    }
    const lane = this.lanes[track];
    this.dropHint.style.display = 'block';
    this.dropHint.style.top = `${lane.offsetTop}px`;
    this.dropHint.style.height = `${lane.offsetHeight}px`;
    this.dropHint.style.transform = `translateX(${x * this.pps}px)`;
  }
  clearReplacementHint() {
    if (this.replaceHint) { this.replaceHint.style.outline = ''; this.replaceHint.style.outlineOffset = ''; this.replaceHint = null; }
  }
  clearDropHint() {
    this.clearReplacementHint();
    this.dropHint.style.display = 'none';
    for (const s of this.lanes.film.querySelectorAll('.k-slot.drop')) s.classList.remove('drop');
  }
  onDrop(e, track) {
    if(track==='film' && e.altKey && !e.target.closest?.('.k-slot')) track='overlay';
    const slotEl = e.target.closest?.('.k-slot');
    const replaceEl = this.replacementTarget(e, track);
    this.clearDropHint();
    if (track === 'titles' || track === 'blur' || trackLocked(store.project,track)) return;
    e.preventDefault();
    const t = this.timeAt(e.clientX);
    const id = e.dataTransfer.getData('application/x-snowcut-media');
    if (replaceEl) {
      const target = { track, replace: replaceEl.dataset.id };
      if (id) {
        const m = store.mediaById(id), c = store.findItem(track,target.replace);
        const next = replaceVisual(c,m,c ? ovDur(c) : 0);
        if (!next) return toast('Use a photo or a video at least as long as this clip.','error');
        if (store.update(p=>{const i=p[track].findIndex(x=>x.id===target.replace);if(i>=0)p[track][i]=next;})) store.select({track,id:target.replace});
      } else if (e.dataTransfer.files.length) {
        e.stopPropagation(); this.actions.importFiles?.([...e.dataTransfer.files],target);
      }
      return;
    }
    if (slotEl) {
      if (id) this.fillSlotWith(slotEl.dataset.id, id);
      else if (e.dataTransfer.files.length) {
        e.stopPropagation();
        this.actions.importFiles?.([...e.dataTransfer.files], { slot: slotEl.dataset.id });
      }
      return;
    }
    if (id) {
      this.addMediaAt(id, track, t);
      return;
    }
    if (e.dataTransfer.files.length) {
      e.stopPropagation();
      this.actions.importFiles?.([...e.dataTransfer.files], { track, time: t });
    }
  }

  fillSlotWith(slotId, mediaId) {
    const m = store.mediaById(mediaId);
    if (!m || m.kind === 'audio') return;
    store.update((p) => {
      const i = p.film.findIndex((c) => c.id === slotId);
      if (i >= 0) p.film[i] = fillSlot(p.film[i], m);
    });
    store.select({ track: 'film', id: slotId });
    this.actions.afterFilmAdd?.(slotId);
  }

  /** Adds a media item to a track at time t (film: nearest slot). */
  addMediaAt(mediaId, track, t) {
    if(trackLocked(store.project,track))return;
    const m = store.mediaById(mediaId);
    if (!m) return;
    if (track === 'overlay') {
      if (m.kind === 'audio') return;
      const o = makeOverlay(m, this.snapTime(t, null).t, 'full');
      store.update((p) => p.overlay.push(o));
      store.select({ track: 'overlay', id: o.id });
      return;
    }
    if (track === 'film') {
      if (m.kind === 'audio') track = 'music';
      else {
        const items = filmTiming(store.project.film).items;
        let idx = items.findIndex((it) => t < (it.start + it.end) / 2);
        if (idx < 0) idx = items.length;
        const clip = makeFilmClip(m);
        store.update((p) => p.film.splice(idx, 0, clip));
        store.select({ track: 'film', id: clip.id });
        this.actions.afterFilmAdd?.(clip.id);
        return;
      }
    }
    if (m.kind === 'image') return;
    if (m.kind === 'video' && !m.hasAudio) return;
    const clip = track === 'sfx' ? makeSfxClip(m, this.snapTime(t, null).t) : makeAudioClip(m, this.snapTime(t, null).t);
    store.update((p) => p[track].push(clip));
    store.select({ track, id: clip.id });
    if (track === 'music') this.actions.analyzeBeats?.(m);
  }

  addMarker(t, label = '') {
    const k = makeMarker(t, label);
    store.update((p) => p.markers.push(k));
    return k;
  }
}

export { TRACKS };
