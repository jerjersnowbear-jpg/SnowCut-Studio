// SnowCut 3 dialogs: sound effects library, voiceover recorder, YouTube
// chapters, thumbnail maker, publishing (YouTube, Facebook) and brand kit.
import { store, filmTiming, aDur, makeAudioClip, makeSfxClip, makeFilmClip } from './store.js';
import { el, icon, fmtTime, toast, clamp, mediaUrl } from './util.js';
import { toSrt } from './captions.js';
import { TITLE_COLORS } from './overlays.js';

const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '');
const mmss = (t) => {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

// ------------------------------------------------------------------ sound effects
export async function soundLibrary({ modal, library, preview }) {
  const list = await window.snow.listSfx();
  if (!list.length) return toast('The sound effects library is missing from this install.', 'error');
  let player = null;
  const stop = () => {
    if (player) {
      player.pause();
      player = null;
    }
  };
  const groups = [...new Set(list.map((s) => s.group))];
  await modal({
    title: 'Sound effects',
    width: 640,
    body: (close) =>
      el(
        'div',
        { class: 'sfx-lib' },
        el('p', { class: 'hint', style: { marginTop: 0 } }, 'All made from scratch by SnowCut, free to use in anything you publish. Click to listen, then add it at the playhead.'),
        ...groups.map((g) =>
          el(
            'div',
            { class: 'sfx-group' },
            el('h5', {}, g),
            el(
              'div',
              { class: 'sfx-grid' },
              ...list
                .filter((s) => s.group === g)
                .map((s) =>
                  el(
                    'div',
                    { class: 'sfx' },
                    el('button', {
                      class: 'btn icon ghost',
                      title: 'Listen',
                      html: icon('play', 14),
                      onclick: () => {
                        stop();
                        player = new Audio(mediaUrl(s.path));
                        player.play().catch(() => {});
                      },
                    }),
                    el('div', { class: 'n' }, el('b', {}, s.name), el('small', {}, `${s.dur.toFixed(1)}s`)),
                    el('button', {
                      class: 'btn small',
                      'data-sfx': s.id,
                      onclick: async () => {
                        stop();
                        const [m] = await library.importPaths([s.path]);
                        if (!m) return;
                        m.sfx = true;
                        const c = makeSfxClip(m, preview.time);
                        store.update((p) => p.sfx.push(c));
                        store.select({ track: 'sfx', id: c.id });
                        toast(`${s.name} added at ${fmtTime(preview.time)}`, 'ok');
                        close(true);
                      },
                    }, 'Add')
                  )
                )
            )
          )
        )
      ),
  });
  stop();
}

// ------------------------------------------------------------------ voiceover recorder
export async function recordVoiceover({ modal, library, preview, cleanVoices }) {
  if (!navigator.mediaDevices?.getUserMedia) return toast('Recording is not available here.', 'error');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    return toast('SnowCut could not use a microphone. Check Windows Settings > Privacy > Microphone.', 'error', 6000);
  }
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  const ctx = new AudioContext();
  let src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(1024);
  const meter = el('canvas', { class: 'rec-meter', width: 360, height: 14 });
  let raf = 0;
  const drawMeter = () => {
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    const g = meter.getContext('2d');
    g.fillStyle = '#1d222b';
    g.fillRect(0, 0, 360, 14);
    const db = peak > 1e-5 ? 20 * Math.log10(peak) : -90;
    const w = clamp((db + 60) / 60, 0, 1) * 360;
    g.fillStyle = db > -3 ? '#ff5a4e' : db > -12 ? '#e6c17a' : '#3fbf7f';
    g.fillRect(0, 0, w, 14);
    raf = requestAnimationFrame(drawMeter);
  };
  drawMeter();
  const state = { hear: localStorage.getItem('snowcut.recHear') !== '0', punch: true, recording: false };
  let rec = null;
  let chunks = [];
  let startAt = 0;
  const status = el('div', { class: 'rec-status' }, 'Ready. Put the playhead where the voiceover should start.');
  const big = el('button', { class: 'btn primary rec-btn', html: `${icon('record', 16)} Record` });
  const devSel = el('select', { class: 'field' }, ...devices.map((d, i) => el('option', { value: d.deviceId }, d.label || `Microphone ${i + 1}`)));
  devSel.onchange = async () => {
    stream.getTracks().forEach((t) => t.stop());
    stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: devSel.value }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    src.disconnect();
    src = ctx.createMediaStreamSource(stream);
    src.connect(an);
  };
  const hear = el('input', { type: 'checkbox' });
  hear.checked = state.hear;
  hear.onchange = () => {
    state.hear = hear.checked;
    localStorage.setItem('snowcut.recHear', hear.checked ? '1' : '0');
  };
  const punch = el('input', { type: 'checkbox' });
  punch.checked = state.punch;
  punch.onchange = () => (state.punch = punch.checked);

  const finish = async () => {
    if (!rec) return;
    const r = rec;
    rec = null;
    const done = new Promise((res) => (r.onstop = res));
    r.stop();
    await done;
    preview.pause();
    if (preview.master) preview.master.gain.value = 1;
    const end = preview.time;
    const blob = new Blob(chunks, { type: r.mimeType || 'audio/webm' });
    status.textContent = 'Saving...';
    try {
      const file = await window.snow.saveRecording(await blob.arrayBuffer(), 'Voiceover');
      const [m] = await library.importPaths([file]);
      if (!m) throw new Error('Could not add the recording.');
      const clip = makeAudioClip(m, startAt);
      clip.fadeIn = 0.02;
      clip.fadeOut = 0.1;
      clip.out = Math.min(m.duration || end - startAt, Math.max(0.2, end - startAt));
      store.update((p) => {
        if (state.punch) {
          // punch in: replace whatever voice was under the new take
          const a = startAt;
          const b = startAt + (clip.out - clip.in);
          const keep = [];
          for (const v of p.voice) {
            const vs = v.start;
            const ve = v.start + aDur(v);
            if (ve <= a || vs >= b) keep.push(v);
            else {
              if (vs < a) keep.push({ ...JSON.parse(JSON.stringify(v)), out: v.in + (a - vs), fadeOut: 0.03 });
              if (ve > b) keep.push({ ...JSON.parse(JSON.stringify(v)), id: `${v.id}_r${Math.round(b * 1000)}`, start: b, in: v.in + (b - vs), fadeIn: 0.03 });
            }
          }
          p.voice = keep;
        }
        p.voice.push(clip);
      });
      store.select({ track: 'voice', id: clip.id });
      cleanVoices?.();
      status.textContent = `Saved a ${fmtTime(clip.out - clip.in)} take. Record another, or close.`;
      toast('Voiceover added to the Voice track', 'ok');
    } catch (e) {
      status.textContent = cleanErr(e);
    }
    big.innerHTML = `${icon('record', 16)} Record`;
    big.classList.remove('recording');
  };

  big.onclick = async () => {
    if (rec) return finish();
    big.disabled = true;
    for (const n of [3, 2, 1]) {
      status.textContent = `Recording in ${n}...`;
      await new Promise((r) => setTimeout(r, 800));
    }
    big.disabled = false;
    chunks = [];
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 192000 } : {});
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    startAt = preview.time;
    rec.start(250);
    if (filmTiming(store.project.film).total > startAt + 0.5) {
      preview.play();
      if (!state.hear && preview.master) preview.master.gain.value = 0;
    }
    status.textContent = 'Recording... press Stop (or Space) when you are done.';
    big.innerHTML = `${icon('pause', 16)} Stop`;
    big.classList.add('recording');
  };
  const onKey = (e) => {
    if (e.key === ' ' && rec) {
      e.preventDefault();
      e.stopPropagation();
      finish();
    }
  };
  window.addEventListener('keydown', onKey, true);
  await modal({
    title: 'Record a voiceover',
    width: 480,
    body: el(
      'div',
      { class: 'recorder' },
      el('div', { class: 'row two' }, el('label', {}, 'Microphone'), devSel),
      meter,
      el('p', { class: 'hint' }, 'Speak at your normal level: the bar should reach the gold part, not red.'),
      el('label', { class: 'check' }, hear, el('span', {}, 'Play the film while I record (use headphones so the mic does not hear it)')),
      el('label', { class: 'check' }, punch, el('span', {}, 'Replace any voiceover under the new take (punch in to redo one line)')),
      status,
      el('div', { class: 'btn-row', style: { justifyContent: 'center', marginTop: '10px' } }, big)
    ),
  });
  window.removeEventListener('keydown', onKey, true);
  if (rec) await finish();
  cancelAnimationFrame(raf);
  stream.getTracks().forEach((t) => t.stop());
  ctx.close();
}

// ------------------------------------------------------------------ chapters
export function chapterList() {
  const total = filmTiming(store.project.film).total;
  const named = store.project.markers.filter((k) => (k.label || '').trim() && k.t < total).sort((a, b) => a.t - b.t);
  const out = [];
  if (!named.length || named[0].t > 0.5) out.push({ t: 0, label: 'Intro' });
  for (const k of named) out.push({ t: out.length === 0 ? 0 : k.t, label: k.label.trim() });
  const problems = [];
  if (out.length < 3) problems.push('YouTube needs at least 3 chapters. Add named markers (press M, then double-click to name).');
  out.forEach((c, i) => {
    const end = i + 1 < out.length ? out[i + 1].t : total;
    if (end - c.t < 10) problems.push(`"${c.label}" is shorter than 10 seconds (YouTube's minimum).`);
  });
  return { chapters: out, text: out.map((c) => `${mmss(c.t)} ${c.label}`).join('\n'), problems };
}

export async function chaptersDialog({ modal }) {
  const { text, problems } = chapterList();
  await modal({
    title: 'YouTube chapters',
    width: 520,
    body: el(
      'div',
      {},
      el('p', { class: 'hint', style: { marginTop: 0 } }, 'Made from your named markers. Paste them into the YouTube description and YouTube splits the progress bar into chapters.'),
      el('pre', { class: 'chapters' }, text),
      ...problems.map((p) => el('div', { class: 'warn' }, p)),
      el('div', { class: 'btn-row', style: { marginTop: '10px' } }, el('button', {
        class: 'btn primary',
        html: `${icon('copy', 14)} Copy`,
        onclick: async () => {
          await window.snow.copyText(text);
          toast('Chapters copied', 'ok');
        },
      }))
    ),
  });
}

// ------------------------------------------------------------------ thumbnail maker
export const thumbState = { dataUrl: null, path: null };

export async function thumbnailMaker({ modal, preview, logoImg }) {
  const W = 1280;
  const H = 720;
  const cv = el('canvas', { class: 'thumb-canvas', width: W, height: H });
  const frame = document.createElement('canvas');
  frame.width = W;
  frame.height = H;
  const grab = async () => {
    preview.pause();
    preview.invalidate();
    await preview.waitFrame();
    const src = preview.glCanvas;
    const g = frame.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    const s = Math.max(W / src.width, H / src.height);
    g.drawImage(src, (W - src.width * s) / 2, (H - src.height * s) / 2, src.width * s, src.height * s);
  };
  const st = JSON.parse(localStorage.getItem('snowcut.thumb') || 'null') || { text: store.project.name.toUpperCase(), sub: '', color: '#ffe14d', pos: 'left', size: 1, pop: 0.35, shade: true, logo: true };
  const paint = () => {
    const g = cv.getContext('2d');
    g.filter = `brightness(${1 + st.pop * 0.25}) contrast(${1 + st.pop * 0.6}) saturate(${1 + st.pop * 0.8})`;
    g.drawImage(frame, 0, 0);
    g.filter = 'none';
    if (st.shade) {
      const gr = st.pos === 'bottom' ? g.createLinearGradient(0, H, 0, H * 0.35) : g.createLinearGradient(st.pos === 'right' ? W : 0, 0, st.pos === 'right' ? W * 0.3 : W * 0.7, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.75)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, W, H);
    }
    const lines = st.text.split('\n').filter(Boolean);
    let fs = 118 * st.size;
    g.font = `400 ${fs}px "Bebas Neue"`;
    const maxW = st.pos === 'bottom' ? W * 0.9 : W * 0.58;
    const widest = Math.max(1, ...lines.map((l) => g.measureText(l).width));
    if (widest > maxW) fs *= maxW / widest;
    g.font = `400 ${fs}px "Bebas Neue"`;
    g.textBaseline = 'alphabetic';
    g.textAlign = st.pos === 'right' ? 'right' : st.pos === 'bottom' ? 'center' : 'left';
    const x = st.pos === 'right' ? W - 60 : st.pos === 'bottom' ? W / 2 : 60;
    const lh = fs * 0.95;
    const blockH = lines.length * lh + (st.sub ? fs * 0.45 : 0);
    let y = st.pos === 'bottom' ? H - 50 - blockH + lh : (H - blockH) / 2 + lh * 0.85;
    g.lineJoin = 'round';
    for (const l of lines) {
      g.lineWidth = fs * 0.12;
      g.strokeStyle = 'rgba(0,0,0,0.9)';
      g.strokeText(l, x, y);
      g.fillStyle = st.color;
      g.fillText(l, x, y);
      y += lh;
    }
    if (st.sub) {
      g.font = `700 ${fs * 0.32}px Inter`;
      g.lineWidth = fs * 0.05;
      g.strokeText(st.sub.toUpperCase(), x, y - lh * 0.35);
      g.fillStyle = '#ffffff';
      g.fillText(st.sub.toUpperCase(), x, y - lh * 0.35);
    }
    if (st.logo && logoImg) {
      const lw = 150;
      const lh2 = (lw * logoImg.naturalHeight) / logoImg.naturalWidth;
      g.drawImage(logoImg, st.pos === 'right' ? 30 : W - lw - 30, 30, lw, lh2);
    }
    localStorage.setItem('snowcut.thumb', JSON.stringify(st));
  };
  await grab();
  paint();
  const text = el('textarea', { class: 'field', rows: 2 });
  text.value = st.text;
  text.oninput = () => {
    st.text = text.value;
    paint();
  };
  const sub = el('input', { class: 'field', value: st.sub, placeholder: 'Small line (optional)' });
  sub.oninput = () => {
    st.sub = sub.value;
    paint();
  };
  const segBtns = (opts, key) =>
    el('div', { class: 'seg' }, ...opts.map(([id, name]) => el('button', { class: st[key] === id ? 'active' : '', onclick: (e) => {
      st[key] = id;
      for (const b of e.currentTarget.parentNode.children) b.classList.remove('active');
      e.currentTarget.classList.add('active');
      paint();
    } }, name)));
  const range = (label, key, min, max) => {
    const i = el('input', { type: 'range', min, max, step: 0.01, value: st[key] });
    i.oninput = () => {
      st[key] = parseFloat(i.value);
      paint();
    };
    return el('div', { class: 'row' }, el('label', {}, label), i, el('output', {}));
  };
  const chk = (label, key) => {
    const i = el('input', { type: 'checkbox' });
    i.checked = !!st[key];
    i.onchange = () => {
      st[key] = i.checked;
      paint();
    };
    return el('label', { class: 'check' }, i, el('span', {}, label));
  };
  await modal({
    title: 'Thumbnail maker',
    width: 900,
    cls: 'wide',
    body: (close) =>
      el(
        'div',
        { class: 'thumb-maker' },
        cv,
        el(
          'div',
          { class: 'thumb-side' },
          el('button', { class: 'btn small', html: `${icon('photo', 14)} Use the frame at the playhead`, onclick: async () => (await grab(), paint()) }),
          el('label', { class: 'lbl' }, 'Headline'),
          text,
          sub,
          el('label', { class: 'lbl' }, 'Color'),
          el('div', { class: 'swatches' }, ...['#ffe14d', '#ffffff', '#e6c17a', '#ff6b4a', '#9fd3ff', ...TITLE_COLORS.slice(3, 4)].map((c) => el('button', { class: 'swatch', style: { background: c }, onclick: () => ((st.color = c), paint()) }))),
          el('label', { class: 'lbl' }, 'Text position'),
          segBtns([['left', 'Left'], ['right', 'Right'], ['bottom', 'Bottom']], 'pos'),
          range('Text size', 'size', 0.6, 1.6),
          range('Pop', 'pop', 0, 1),
          chk('Dark fade behind text', 'shade'),
          logoImg ? chk('Show my logo', 'logo') : null,
          el(
            'div',
            { class: 'btn-row', style: { marginTop: '10px' } },
            el('button', {
              class: 'btn',
              onclick: async () => {
                const p = await window.snow.saveImage(`${store.project.name} thumbnail`, cv.toDataURL('image/png'));
                if (p) toast('Thumbnail saved', 'ok');
              },
            }, 'Save as PNG...'),
            el('button', {
              class: 'btn primary',
              onclick: async () => {
                thumbState.dataUrl = cv.toDataURL('image/jpeg', 0.9);
                thumbState.path = await window.snow.tempImage(`${store.project.name}-thumb`, thumbState.dataUrl);
                toast('Thumbnail ready for your YouTube upload', 'ok');
                close(true);
              },
            }, 'Use for YouTube')
          ),
          el('p', { class: 'hint' }, '1280 x 720, the size YouTube recommends. Big, short words read best on phones.')
        )
      ),
  });
}

// ------------------------------------------------------------------ publish
export const lastExport = { path: null };

export async function publishDialog({ modal, preview, logoImg }) {
  let status = await window.snow.ytStatus();
  const caps = store.project.titles.filter((t) => t.caption);
  const ch = chapterList();
  const st = {
    file: lastExport.path,
    title: store.project.name,
    description: '',
    tags: '',
    privacy: 'private',
    kids: false,
    chapters: ch.problems.length === 0,
    captions: caps.length > 0,
  };
  const body = el('div', { class: 'publish' });
  const render = (close) => {
    body.replaceChildren();
    if (!status.connected) {
      const id = el('input', { class: 'field', placeholder: 'Client ID (ends in .apps.googleusercontent.com)' });
      const secret = el('input', { class: 'field', placeholder: 'Client secret', type: 'password' });
      body.append(
        el('h4', {}, 'Connect your YouTube channel'),
        el(
          'ol',
          { class: 'howto' },
          el('li', {}, 'Go to console.cloud.google.com, create a project, and turn on "YouTube Data API v3".'),
          el('li', {}, 'Under "OAuth consent screen", choose External and add your own Google account as a test user.'),
          el('li', {}, 'Under "Credentials", create an OAuth client ID of type "Desktop app".'),
          el('li', {}, 'Paste the client ID and secret here, press Connect, and sign in to Google in your browser.')
        ),
        el('p', { class: 'hint' }, 'This one-time setup keeps uploads between you and Google: SnowCut never sees your password. Until Google reviews your app, videos you upload this way may be locked to Private.'),
        id,
        el('div', { style: { height: '6px' } }),
        secret,
        el('div', { class: 'btn-row', style: { marginTop: '10px' } }, el('button', {
          class: 'btn primary',
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            e.currentTarget.textContent = 'Waiting for Google sign-in...';
            try {
              await window.snow.ytConnect({ clientId: id.value || undefined, clientSecret: secret.value || undefined });
              status = await window.snow.ytStatus();
            } catch (err) {
              toast(cleanErr(err), 'error', 6000);
            }
            render(close);
          },
        }, status.hasClient ? 'Connect (use saved client)' : 'Connect')),
        facebookBox()
      );
      return;
    }
    const fileLabel = el('span', { class: 'file' }, st.file ? st.file.split(/[\\/]/).pop() : 'No video chosen');
    const title = el('input', { class: 'field', value: st.title, maxlength: 100 });
    title.oninput = () => (st.title = title.value);
    const desc = el('textarea', { class: 'field', rows: 4, placeholder: 'Description' });
    desc.value = st.description;
    desc.oninput = () => (st.description = desc.value);
    const tags = el('input', { class: 'field', value: st.tags, placeholder: 'Tags, separated by commas' });
    tags.oninput = () => (st.tags = tags.value);
    const pick = (opts, key) =>
      el('div', { class: 'seg' }, ...opts.map(([v, n]) => el('button', { class: st[key] === v ? 'active' : '', onclick: (e) => {
        st[key] = v;
        for (const b of e.currentTarget.parentNode.children) b.classList.remove('active');
        e.currentTarget.classList.add('active');
      } }, n)));
    const chk = (label, key, disabled = false) => {
      const i = el('input', { type: 'checkbox', disabled });
      i.checked = !!st[key];
      i.onchange = () => (st[key] = i.checked);
      return el('label', { class: 'check' }, i, el('span', {}, label));
    };
    const bar = el('div');
    const prog = el('div', { class: 'progress' }, bar);
    const pstat = el('p', { class: 'hint' });
    body.append(
      el('div', { class: 'yt-head' }, el('span', {}, 'Connected to ', el('b', {}, status.channel?.title || 'your channel')), el('button', { class: 'btn small ghost', onclick: async () => (await window.snow.ytDisconnect(), (status = await window.snow.ytStatus()), render(close)) }, 'Disconnect')),
      el('div', { class: 'row two' }, el('label', {}, 'Video'), el('div', { class: 'filepick' }, fileLabel, el('button', { class: 'btn small', onclick: async () => {
        const f = await window.snow.pickFile('Choose the exported video', ['mp4', 'mov', 'mkv']);
        if (f) {
          st.file = f;
          fileLabel.textContent = f.split(/[\\/]/).pop();
        }
      } }, 'Choose...'))),
      st.file ? null : el('p', { class: 'hint' }, 'Export your film first (it is picked automatically), or choose a file.'),
      el('label', { class: 'lbl' }, 'Title'),
      title,
      el('label', { class: 'lbl' }, 'Description'),
      desc,
      tags,
      el('div', { class: 'row two' }, el('label', {}, 'Who can see it'), pick([['private', 'Private'], ['unlisted', 'Unlisted'], ['public', 'Public']], 'privacy')),
      el('div', { class: 'row two' }, el('label', {}, 'Made for kids?'), pick([[false, 'No'], [true, 'Yes']], 'kids')),
      chk(`Add chapters to the description${ch.problems.length ? ' (needs 3+ named markers)' : ''}`, 'chapters', ch.problems.length > 0),
      chk(caps.length ? `Upload captions (${caps.length} lines${Object.keys(caps[0]?.tr || {}).length ? ' plus translations' : ''})` : 'Upload captions (none yet)', 'captions', !caps.length),
      el('p', { class: 'hint' }, thumbState.path ? 'Your thumbnail from the Thumbnail maker will be used.' : 'Tip: make a custom thumbnail first with the Thumbnail maker.'),
      prog,
      pstat,
      el('div', { class: 'btn-row' }, el('button', {
        class: 'btn primary',
        html: `${icon('upload', 15)} Upload to YouTube`,
        onclick: async (e) => {
          if (!st.file) return toast('Choose the video to upload first.', 'error');
          const btn = e.currentTarget;
          btn.disabled = true;
          const off = window.snow.onTaskProgress((d) => {
            if (d.task !== 'upload') return;
            bar.style.width = `${Math.round((d.p || 0) * 100)}%`;
            pstat.textContent = `${d.stage} ${Math.round((d.p || 0) * 100)}%`;
          });
          try {
            const captions = [];
            if (st.captions && caps.length) {
              const srcLang = store.project.captions?.source || 'en';
              captions.push({ path: await window.snow.tempText(`captions-${srcLang}.srt`, toSrt(caps)), language: srcLang, name: srcLang.toUpperCase() });
              for (const lang of Object.keys(caps[0].tr || {})) {
                const srt = toSrt(caps.map((t) => ({ ...t, text: t.tr?.[lang] ?? t.text })));
                captions.push({ path: await window.snow.tempText(`captions-${lang}.srt`, srt), language: lang, name: lang.toUpperCase() });
              }
            }
            const description = [st.description, st.chapters && !ch.problems.length ? `\n${ch.text}` : ''].filter(Boolean).join('\n');
            const r = await window.snow.ytUpload({ file: st.file, title: st.title, description, tags: st.tags.split(',').map((x) => x.trim()).filter(Boolean), privacy: st.privacy, madeForKids: st.kids, captions, thumbnail: thumbState.path });
            body.replaceChildren(
              el('div', { class: 'done-icon', html: icon('check', 28) }),
              el('p', { style: { textAlign: 'center' } }, 'Uploaded. YouTube is processing it now.'),
              el('p', { style: { textAlign: 'center' } }, el('a', { href: r.url, target: '_blank' }, r.url)),
              ...r.warnings.map((w) => el('div', { class: 'warn' }, w)),
              el('div', { class: 'btn-row', style: { justifyContent: 'center' } }, el('button', { class: 'btn', onclick: () => window.open(r.studio) }, 'Open in YouTube Studio'), el('button', { class: 'btn', onclick: () => window.snow.copyText(r.url).then(() => toast('Link copied', 'ok')) }, 'Copy link'))
            );
          } catch (err) {
            pstat.textContent = cleanErr(err);
            btn.disabled = false;
          } finally {
            off();
          }
        },
      })),
      facebookBox()
    );
  };
  const facebookBox = () =>
    el(
      'div',
      { class: 'fb-box' },
      el('h4', {}, 'Facebook'),
      el('p', { class: 'hint' }, 'Facebook does not let apps post videos to personal profiles. SnowCut copies your title and description, shows the file, and opens Facebook so you can drop it in.'),
      el('button', {
        class: 'btn small',
        onclick: async () => {
          const ch2 = chapterList();
          await window.snow.copyText([st.title, st.description, ch2.problems.length ? '' : ch2.text].filter(Boolean).join('\n\n'));
          if (st.file) window.snow.showInFolder(st.file);
          window.open('https://www.facebook.com/');
          toast('Title and description copied. Paste them in Facebook.', 'ok', 6000);
        },
      }, 'Copy text and open Facebook')
    );
  await modal({ title: 'Publish', width: 560, body: (close) => (render(close), body) });
}

// ------------------------------------------------------------------ brand kit
export const FONT_CHOICES = ['', 'Inter', 'Cinzel', 'Bebas Neue', 'Playfair Display'];

export async function loadBrandFonts() {
  const kit = await window.snow.brandKit();
  for (const f of kit?.fonts || []) {
    try {
      const face = new FontFace(f.name, `url("${mediaUrl(f.path)}")`);
      await face.load();
      document.fonts.add(face);
    } catch {}
  }
  return kit;
}

export async function brandKitDialog({ modal, library, applyKit }) {
  const kit = Object.assign({ name: 'My brand', colors: ['#e6c17a', '#ffffff', '#0b0d10'], titleFont: '', captionFont: '', fonts: [], logo: null, corner: 'br', size: 0.12, intro: null, outro: null }, (await window.snow.brandKit()) || {});
  const body = el('div', { class: 'brandkit' });
  const render = (close) => {
    const fontSel = (key) => {
      const s = el('select', { class: 'field' }, ...[...FONT_CHOICES, ...kit.fonts.map((f) => f.name)].map((f) => el('option', { value: f }, f || 'Style default')));
      s.value = kit[key] || '';
      s.onchange = () => (kit[key] = s.value);
      return s;
    };
    const colorRow = el(
      'div',
      { class: 'swatches' },
      ...kit.colors.map((c, i) => {
        const inp = el('input', { type: 'color', value: c });
        inp.oninput = () => (kit.colors[i] = inp.value);
        return el('label', { class: 'swatch custom', style: { background: c } }, inp);
      })
    );
    const fileRow = (label, key, exts, kind) =>
      el('div', { class: 'row two' }, el('label', {}, label), el('div', { class: 'filepick' }, el('span', { class: 'file' }, kit[key] ? kit[key].split(/[\\/]/).pop() : 'None'), el('button', {
        class: 'btn small',
        onclick: async () => {
          const f = kind === 'image' ? await window.snow.pickImage() : await window.snow.pickFile(`Choose your ${label.toLowerCase()}`, exts);
          if (f) {
            kit[key] = f;
            render(close);
          }
        },
      }, 'Choose...'), kit[key] ? el('button', { class: 'btn small ghost', onclick: () => ((kit[key] = null), render(close)) }, 'Clear') : null));
    body.replaceChildren(
      el('p', { class: 'hint', style: { marginTop: 0 } }, 'Save your look once, then apply it to any project: logo, fonts, colors, intro and outro.'),
      el('div', { class: 'row two' }, el('label', {}, 'Brand colors'), colorRow),
      el('div', { class: 'row two' }, el('label', {}, 'Title font'), fontSel('titleFont')),
      el('div', { class: 'row two' }, el('label', {}, 'Caption font'), fontSel('captionFont')),
      el('div', { class: 'btn-row' }, el('button', {
        class: 'btn small',
        onclick: async () => {
          const p = await window.snow.pickFont();
          if (!p) return;
          const name = p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
          try {
            const face = new FontFace(name, `url("${mediaUrl(p)}")`);
            await face.load();
            document.fonts.add(face);
            kit.fonts.push({ name, path: p });
            kit.titleFont = kit.titleFont || name;
            render(close);
          } catch {
            toast('That font file could not be read.', 'error');
          }
        },
      }, 'Add a font file (.ttf, .otf)...')),
      fileRow('Logo', 'logo', ['png', 'jpg'], 'image'),
      el('div', { class: 'row two' }, el('label', {}, 'Logo corner'), el('div', { class: 'seg' }, ...[['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']].map(([v, n]) => el('button', { class: kit.corner === v ? 'active' : '', onclick: () => ((kit.corner = v), render(close)) }, n)))),
      fileRow('Intro clip', 'intro', ['mp4', 'mov', 'mkv', 'png', 'jpg']),
      fileRow('Outro clip', 'outro', ['mp4', 'mov', 'mkv', 'png', 'jpg']),
      el(
        'div',
        { class: 'btn-row', style: { marginTop: '12px' } },
        el('button', { class: 'btn', onclick: async () => (await window.snow.saveBrandKit(kit), toast('Brand kit saved', 'ok')) }, 'Save kit'),
        el('button', {
          class: 'btn primary',
          onclick: async () => {
            await window.snow.saveBrandKit(kit);
            await applyKit(kit);
            close(true);
          },
        }, 'Save and apply to this project')
      )
    );
  };
  await modal({ title: 'Brand kit', width: 560, body: (close) => (render(close), body) });
}

/** Applies a brand kit: logo watermark, fonts and colors on titles, intro and outro clips. */
export async function applyBrandKit(kit, { library }) {
  const add = async (p) => (p ? (await library.importPaths([p]))[0] || null : null);
  const logo = await add(kit.logo);
  const intro = await add(kit.intro);
  const outro = await add(kit.outro);
  store.update((p) => {
    if (logo) Object.assign(p.watermark, { mediaId: logo.id, corner: kit.corner || 'br', size: kit.size || 0.12 });
    for (const t of p.titles) {
      const f = t.caption || t.style === 'caption' || t.style === 'shorts' ? kit.captionFont : kit.titleFont;
      if (f) t.font = f;
      else delete t.font;
      if (!t.caption && kit.colors?.[0] && t.style !== 'caption') t.color = kit.colors[0];
    }
    for (const c of p.film) if (c.kind === 'title' && c.title) c.title.font = kit.titleFont || undefined;
    p.brand = { titleFont: kit.titleFont || '', captionFont: kit.captionFont || '', color: kit.colors?.[0] || null };
    if (intro && !p.film.some((c) => c.brand === 'intro')) {
      const c = makeFilmClip(intro);
      c.brand = 'intro';
      p.film.unshift(c);
      if (p.film[1]) p.film[1].transition = { type: 'fade', dur: 0.6 };
    }
    if (outro && !p.film.some((c) => c.brand === 'outro')) {
      const c = makeFilmClip(outro);
      c.brand = 'outro';
      c.transition = { type: 'fade', dur: 0.6 };
      p.film.push(c);
    }
  });
  toast('Brand kit applied', 'ok');
}
