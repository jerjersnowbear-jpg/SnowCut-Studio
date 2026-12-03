// Media library: import, probe, thumbnails, preview-proxies, drag to timeline.
import { store, makeFilmClip, makeAudioClip, makeSfxClip, makeOverlay, fillSlot, filmTiming, ovDur, trackLocked } from './store.js';
import { el, icon, fmtDuration, uid, toast, mediaUrl } from './util.js';
import { replaceVisual } from './visual-edit.js';

const basename = (p) => p.split(/[\\/]/).pop();

/** Can Chromium decode this file? (H.265, ProRes, WMV etc. need a proxy) */
function canPlay(path, kind) {
  return new Promise((resolve) => {
    if (kind === 'image') {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0);
      img.onerror = () => resolve(false);
      img.src = mediaUrl(path);
      setTimeout(() => resolve(false), 15000);
      return;
    }
    const m = document.createElement(kind === 'video' ? 'video' : 'audio');
    m.preload = 'auto';
    m.muted = true;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      m.removeAttribute('src');
      m.load();
      resolve(ok);
    };
    m.addEventListener('loadeddata', () => finish(kind === 'video' ? m.videoWidth > 0 : true));
    m.addEventListener('error', () => finish(false));
    setTimeout(() => finish(false), 12000);
    m.src = mediaUrl(path);
  });
}

export class Library {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;
    this.filter = 'all';this.query='';this.listMode=localStorage.getItem('snowcut.mediaView')==='list';
    this.build();
    store.on((e) => {
      if (e.source === 'timeline' || e.source === 'inspector') return;
      if (e.kind === 'media' || e.kind === 'load' || e.kind === 'edit' || e.kind === 'history') this.scheduleRender();
    });
    window.snow.onProxyProgress(({ file, progress }) => {
      const m = store.media.find((x) => x.path === file);
      if (m && m.status === 'optimizing') {
        m.progress = progress;
        this.render();
      }
    });
    this.render();
  }

  build() {
    const importBtn = el('button', { class: 'btn small', html: `${icon('plus', 14)} Import`, onclick: () => this.pick() });
    this.filterSeg = el('div', { class: 'seg lib-filter' });
    for (const [id, name] of [
      ['all', 'All'],
      ['video', 'Video'],
      ['image', 'Photos'],
      ['audio', 'Audio'],
    ]) {
      this.filterSeg.append(
        el('button', {
          'data-f': id,
          class: id === this.filter ? 'active' : '',
          onclick: () => {
            this.filter = id;
            this.render();
          },
        }, name)
      );
    }
    this.grid = el('div', { class: 'lib-grid' });
    const search=el('input',{class:'field media-search',type:'search',placeholder:'Search project media…','aria-label':'Search project media'});
    search.oninput=()=>{this.query=search.value.toLowerCase().trim();this.render();};
    const view=el('button',{class:'btn small ghost',title:'Switch media library view',onclick:()=>{this.listMode=!this.listMode;localStorage.setItem('snowcut.mediaView',this.listMode?'list':'grid');view.textContent=this.listMode?'Grid view':'List view';this.render();}},this.listMode?'Grid view':'List view');
    this.root.append(el('div',{class:'lib-head'},el('h3',{},'Project media'),importBtn),el('div',{class:'media-tools'},search,view),this.filterSeg,this.grid);
    this.grid.addEventListener('dragover', (e) => {
      if ([...e.dataTransfer.types].includes('Files')) {
        e.preventDefault();
        this.grid.classList.add('dragover');
      }
    });
    this.grid.addEventListener('dragleave', () => this.grid.classList.remove('dragover'));
    this.grid.addEventListener('drop', (e) => {
      this.grid.classList.remove('dragover');
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      this.importFiles([...e.dataTransfer.files]);
    });
  }

  async pick(target) {
    const paths = await window.snow.pickMedia();
    if (paths.length) return this.importPaths(paths, target);
    return [];
  }

  importFiles(files, target) {
    const paths = files.map((f) => window.snow.pathForFile(f)).filter(Boolean);
    return this.importPaths(paths, target);
  }

  async importPaths(paths, target) {
    const projectAtImport = store.project;
    const added = [];
    for (const p of paths) {
      if (p.toLowerCase().endsWith('.snowcut')) {
        this.actions.openProject?.(p);
        return [];
      }
      const kind = await window.snow.kindOf(p);
      if (!kind) {
        toast(`${basename(p)}: this file type is not supported`, 'error');
        continue;
      }
      let m = store.media.find((x) => x.path === p);
      if (!m) {
        m = { id: uid('m'), path: p, name: basename(p), kind, status: 'loading', duration: 0, alpha: /[\\/]ai-media[\\/].*[\\/]cutout\.(png|webm)$/i.test(p)||/[\\/]generated-assets[\\/]sticker-\d+-\d+\.webm$/i.test(p) };
        store.media.push(m);
        store.emit({ kind: 'media' });
        await this.prepare(m);
        store.setDirty(true);
      }
      else if (m.status === 'error' || m.offline) await this.retry(m);
      if (m.status === 'ready') added.push(m);
    }
    if (target?.replace) {
      const track = target.track;
      if (store.project !== projectAtImport || !['film','overlay'].includes(track) || trackLocked(store.project,track)) return added;
      const c = store.findItem(track,target.replace);
      const next = replaceVisual(c,added[0],c ? ovDur(c) : 0);
      if (!next) { toast('Replacement needs a photo or a video at least as long as the selected clip.','error'); return added; }
      if (store.update(p=>{const i=p[track].findIndex(x=>x.id===target.replace);if(i>=0)p[track][i]=next;})) store.select({track,id:target.replace});
      return added;
    }
    if (target?.slot && added[0] && added[0].kind !== 'audio') {
      const m = added[0];
      store.update((p) => {
        const i = p.film.findIndex((c) => c.id === target.slot);
        if (i >= 0) p.film[i] = fillSlot(p.film[i], m);
      });
      store.select({ track: 'film', id: target.slot });
      this.actions.afterFilmAdd?.(target.slot);
      return added;
    }
    if (target && added.length) this.placeAll(added, target);
    return added;
  }

  async optimize(m) {
    if(m.kind!=='video'||m.status!=='ready')return;
    const old=m.proxy;m.status='optimizing';m.progress=0;store.emit({kind:'media'});
    try {
      const path=await window.snow.makeProxy(m.path);
      if(!(await canPlay(path,m.kind)))throw Error('Proxy could not be decoded');
      m.proxy=path;toast('720p preview proxy ready. Export still uses your original.','ok');
    }catch(e){m.proxy=old;toast('Proxy creation failed: '+e.message,'error');}
    finally{m.status='ready';store.emit({kind:'media'});this.actions.mediaChanged?.();}
  }
  async retry(m) {
    m.status = 'loading';
    m.offline = false;
    delete m.error;
    delete m.proxy;
    store.emit({ kind: 'media' });
    await this.prepare(m);
    store.setDirty(true);
    this.actions.mediaChanged?.();
  }

  /** Probe, thumbnail, waveform and (if needed) a preview proxy. */
  async prepare(m) {
    try {
      const info = await window.snow.probe(m.path);
      Object.assign(m, { duration: info.duration, width: info.width, height: info.height, hasAudio: info.hasAudio, fps: info.fps, hdr: info.hdr || null, bits: info.bits || 8 });
      m.offline = false;
      delete m.error;
      if (m.kind !== 'audio') m.thumb = await window.snow.thumbnail(m.path, m.kind, m.duration).catch(() => null);
      if (m.kind === 'audio') m.wave = await window.snow.waveform(m.path).catch(() => null);
      store.emit({ kind: 'media' });
      const ok = await canPlay(m.path, m.kind);
      if (!ok) {
        if (m.kind === 'image') throw new Error('This photo format cannot be shown. Try JPG or PNG.');
        if(m.alpha || /[\\/]ai-media[\\/].*[\\/]cutout\.webm$/i.test(m.path))throw Error('This transparent VP9 cutout requires native VP9 alpha playback.');
        m.status = 'optimizing';
        m.progress = 0;
        store.emit({ kind: 'media' });
        m.proxy = await window.snow.makeProxy(m.path);
        if (!(await canPlay(m.proxy, m.kind))) throw new Error('The converted preview could not be decoded.');
      }
      if (m.kind === 'video' && m.hasAudio && this.usedOnAudio(m.id)) m.wave = m.wave || (await window.snow.waveform(m.path));
      m.status = 'ready';
      if (m.kind === 'video' && (m.hdr || this.needsRaw?.(m))) this.actions.ensureRawProxy?.(m);
    } catch (err) {
      m.status = 'error';
      m.error = String(err?.message || err).replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '');
      toast(`${m.name}: ${m.error}`, 'error', 5000);
    }
    store.emit({ kind: 'media' });
  }

  needsRaw(m) {
    const p = store.project;
    return [...p.film, ...p.overlay].some((c) => c.mediaId === m.id && c.color?.input && !['auto', 'rec709'].includes(c.color.input));
  }
  usedOnAudio(id) {
    const p = store.project;
    return [...p.voice, ...p.music, ...(p.sfx || [])].some((c) => c.mediaId === id);
  }
  usedAnywhere(id) {
    const p = store.project;
    return [...p.film, ...p.overlay, ...p.voice, ...p.music, ...(p.sfx || [])].some((c) => c.mediaId === id) || p.watermark.mediaId === id;
  }

  placeAll(list, target) {
    const { track, time } = target;
    if(trackLocked(store.project,track))return toast('Track is locked.','error');
    const added = [];
    store.update((p) => {
      let t = time ?? 0;
      let insertAt = p.film.length;
      if (track === 'film' && time != null) {
        const items = filmTiming(p.film).items;
        const idx = items.findIndex((it) => time < (it.start + it.end) / 2);
        insertAt = idx < 0 ? items.length : idx;
      }
      for (const m of list) {
        if (track === 'overlay' && m.kind !== 'audio') {
          const o=makeOverlay(m,t,'full');p.overlay.push(o);
          t+=ovDur(o);
          continue;
        }
        if (m.kind === 'audio' || ['voice','music','sfx'].includes(track)) {
          if (m.kind === 'image') continue;
          const tr = ['voice','music','sfx'].includes(track)?track:'music';
          if(m.kind==='video'&&!m.hasAudio)continue;
          const c = tr==='sfx'?makeSfxClip(m,t):makeAudioClip(m,t);
          p[tr].push(c);
          t += m.duration || 0;
        } else {
          const c = makeFilmClip(m);
          p.film.splice(insertAt++, 0, c);
          added.push(c.id);
        }
      }
    });
    for (const id of added) this.actions.afterFilmAdd?.(id);
    for (const m of list) if (m.kind === 'audio' && track !== 'voice') this.actions.analyzeBeats?.(m);
    if (track === 'voice') this.actions.cleanVoices?.();
  }

  addToFilm(m) {
    if(trackLocked(store.project,'film'))return toast('Track is locked.','error');
    const clip = makeFilmClip(m);
    // Insert after the clip under the playhead, or at the end.
    const time = this.actions.time?.() ?? 0;
    const items = filmTiming(store.project.film).items;
    const under = items.find((it) => time >= it.start && time < it.end);
    const idx = under ? under.index + 1 : items.length;
    store.update((p) => p.film.splice(idx, 0, clip));
    store.select({ track: 'film', id: clip.id });
    const it = filmTiming(store.project.film).items.find((x) => x.clip.id === clip.id);
    if (it) this.actions.seek?.(it.start);
    this.actions.afterFilmAdd?.(clip.id);
  }

  addToOverlay(m, mode = 'full') {
    if(trackLocked(store.project,'overlay'))return toast('Track is locked.','error');
    const o = makeOverlay(m, this.actions.time?.() ?? 0, mode);
    store.update((p) => p.overlay.push(o));
    store.select({ track: 'overlay', id: o.id });
  }

  async addToAudio(m, track) {
    if(trackLocked(store.project,track))return toast('Track is locked.','error');
    if (m.kind === 'video' && !m.wave) {
      m.wave = await window.snow.waveform(m.path);
    }
    const start = track === 'music' && !store.project.music.length ? 0 : this.actions.time?.() ?? 0;
    const clip = makeAudioClip(m, start);
    store.update((p) => p[track].push(clip));
    store.select({ track, id: clip.id });
    if (track === 'music') this.actions.analyzeBeats?.(m);
    if (track === 'voice') this.actions.cleanVoices?.();
  }

  async relink(m) {
    const p = await window.snow.relinkMedia(m.name);
    if (!p) return;
    m.path = p;
    m.name = basename(p);
    m.status = 'loading';
    m.offline = false;
    store.emit({ kind: 'media' });
    await this.prepare(m);
    store.setDirty(true);
    this.actions.mediaChanged?.();
  }

  remove(m) {
    if (this.usedAnywhere(m.id)) {
      toast('This file is used on the timeline. Remove those clips first.', 'error');
      return;
    }
    store.media = store.media.filter((x) => x !== m);
    store.setDirty(true);
    store.emit({ kind: 'media' });
  }

  scheduleRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this.render();
    });
  }

  render() {
    const list=store.media.filter(m=>(this.filter==='all'||m.kind===this.filter)&&(!this.query||String(m.name||'').toLowerCase().includes(this.query)));this.grid.classList.toggle('list-view',this.listMode);
    for (const b of this.filterSeg.children) b.classList.toggle('active', b.dataset.f === this.filter);
    this.grid.replaceChildren();
    if (!store.media.length) {
      this.grid.append(
        el(
          'div',
          { class: 'lib-empty' },
          el('div', { html: icon('film', 34) }),
          el('div', { style: { color: 'var(--text)', fontWeight: 600 } }, 'Bring in your footage'),
          el('p', {}, 'Drop videos, photos and music here, or'),
          el('button', { class: 'btn primary', onclick: () => this.pick() }, 'Import media')
        )
      );
      return;
    }
    if(!list.length)this.grid.append(el('div',{class:'lib-empty'},'No matching media.'));
    for (const m of list) {
      const used = this.usedAnywhere(m.id);
      const thumb = el('div', { class: 'thumb', style: m.thumb ? { backgroundImage: `url("${m.thumb}")` } : {}, html: m.thumb ? '' : icon(m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'photo' : 'film', 28) });
      const actions = el('div', { class: 'actions' });
      if (m.status === 'ready') {
        if (m.kind === 'audio') {
          actions.append(
            el('button', { onclick: (e) => (e.stopPropagation(), this.addToAudio(m, 'music')) }, '+ Music'),
            el('button', { onclick: (e) => (e.stopPropagation(), this.addToAudio(m, 'voice')) }, '+ Voice')
          );
        } else {
          actions.append(el('button', { onclick: (e) => (e.stopPropagation(), this.addToFilm(m)) }, '+ Film'), el('button', { onclick: (e) => (e.stopPropagation(), this.addToOverlay(m)) }, '+ Overlay'));
        }
      }
      let status = null;
      if (m.status === 'loading') status = el('div', { class: 'status' }, el('div', {}, el('div', { class: 'spin' }), 'Reading...'));
      else if (m.status === 'optimizing')
        status = el('div', { class: 'status' }, el('div', {}, el('div', { class: 'spin' }), `Optimizing for preview ${Math.round((m.progress || 0) * 100)}%`));
      else if (m.offline)
        status = el('div', { class: 'status' }, el('div', {}, 'File not found', el('br'), el('button', { class: 'btn small', style: { marginTop: '6px' }, onclick: () => this.relink(m) }, 'Find file...')));
      else if (m.status === 'error') status = el('div', { class: 'status', title: m.error || '' }, el('div', {}, 'Cannot use this file', el('br'), el('button', { class: 'btn small', title: m.error || '', onclick: (e) => { e.stopPropagation(); this.retry(m); } }, 'Retry'), el('button', { class: 'btn small', onclick: (e) => { e.stopPropagation(); toast(m.error || 'Unknown media error', 'error', 10000); } }, 'Details')));
      const card = el(
        'div',
        {
          class: `card k-${m.kind}${m.offline ? ' offline' : ''}`,
          draggable: m.status === 'ready' ? 'true' : 'false',
          title: m.path,tabindex:0,'aria-label':m.name,
          onkeydown:e=>{if(e.target!==e.currentTarget||e.key!=='Enter')return;e.preventDefault();e.stopPropagation();if(m.status==='ready'){if(m.kind==='audio')this.addToAudio(m,'music');else this.addToFilm(m);}},
          ondblclick: () => {
            if (m.status !== 'ready') return;
            if (m.kind === 'audio') this.addToAudio(m, 'music');
            else this.addToFilm(m);
          },
          oncontextmenu: (e) => {
            e.preventDefault();
            this.actions.libraryMenu?.(e.clientX, e.clientY, m);
          },
          ondragstart: (e) => {
            e.dataTransfer.setData('application/x-snowcut-media', m.id);
            e.dataTransfer.effectAllowed = 'copy';
          },
        },
        thumb,
        actions,
        status,
        used ? el('div', { class: 'used', title: 'Used in your film' }) : null,
        m.kind !== 'image' && m.duration ? el('div', { class: 'badge' }, fmtDuration(m.duration)) : null,
        el(
          'div',
          { class: 'meta' },
          el('div', { class: 'name' }, m.name),
          el('div', { class: 'sub' }, m.kind === 'video' ? `${m.width || '?'}x${m.height || '?'}${m.proxy ? ' · proxy' : ''}` : m.kind === 'image' ? 'Photo' : 'Audio')
        )
      );
      this.grid.append(card);
    }
  }
}
