'use strict';
/**
 * SnowCut Studio render planner (v3).
 *
 * Turns a fully resolved render job (built by the editor) into an FFmpeg
 * argument list plus a filter graph script. Pure function: no I/O, so it can
 * be unit tested in plain Node.
 *
 * Helper files (LUTs, frame.png, title PNGs, noise model) live in job.workDir
 * and are referenced by bare file name, because FFmpeg runs with
 * cwd = workDir. That avoids escaping Windows paths inside filter graphs.
 */

const XFADE = {
  fade: 'fade',
  black: 'fadeblack',
  white: 'fadewhite',
  wipe: 'wipeleft',
  slide: 'slideleft',
  circle: 'circleopen',
  zoom: 'zoomin',
  glitch: 'pixelize',
  whip: 'slideleft',
  leak: 'fade',
  burn: 'fade',
};
// Transitions that add an extra effect on top of the xfade.
const FX_TRANSITIONS = new Set(['whip', 'glitch', 'leak', 'burn']);

// Voice cleanup chains. "voice.rnnn" is the RNNoise speech model, copied
// into the working folder before FFmpeg starts.
const CLEAN = {
  light: 'highpass=f=70,afftdn=nr=10:nf=-45',
  medium: 'highpass=f=80,arnndn=m=voice.rnnn:mix=0.9,acompressor=threshold=-18dB:ratio=2.5:attack=15:release=250:makeup=2',
  strong: 'highpass=f=90,arnndn=m=voice.rnnn,afftdn=nr=10:nf=-42,lowpass=f=12500,acompressor=threshold=-20dB:ratio=3:attack=10:release=200:makeup=3',
};

const AFMT = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';

function n(x, digits = 4) {
  const v = Number(x);
  if (!Number.isFinite(v)) return '0';
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}
const even = (v) => Math.max(2, 2 * Math.round(v / 2));

function clampTransition(clips) {
  return clips.map((c, i) => {
    const t = c.transition || { type: 'none', dur: 0 };
    if (i === 0 || !t.type || t.type === 'none' || !XFADE[t.type]) return { type: 'none', dur: 0 };
    const max = Math.min(clips[i - 1].dur, c.dur) * 0.45;
    const dur = Math.max(0.1, Math.min(Number(t.dur) || 1, max));
    return { type: t.type, dur };
  });
}

/** Timeline start of each clip and total length, same math the editor uses. */
function sequenceTiming(clips) {
  const trans = clampTransition(clips);
  const starts = [];
  let len = 0;
  clips.forEach((c, i) => {
    const d = trans[i].dur;
    const start = i === 0 ? 0 : len - d;
    starts.push(start);
    len = start + c.dur;
  });
  return { starts, total: len, trans };
}

/** atempo only accepts 0.5..2 per instance in older FFmpeg, so chain it. */
function atempoChain(speed) {
  const parts = [];
  let s = speed;
  while (s > 2.0001) {
    parts.push('atempo=2');
    s /= 2;
  }
  while (s < 0.4999) {
    parts.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 1e-4) parts.push(`atempo=${n(s, 5)}`);
  return parts.join(',');
}

/** Piecewise-linear volume envelope as an FFmpeg expression of t. */
function envelopeExpr(env) {
  const pts = (env || []).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v)).sort((a, b) => a.t - b.t);
  if (pts.length === 0) return null;
  if (pts.length === 1) return n(pts[0].v);
  let expr = n(pts[pts.length - 1].v);
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i];
    const b = pts[i + 1];
    const span = Math.max(1e-4, b.t - a.t);
    const lerp = `${n(a.v)}+(${n(b.v - a.v)})*(t-${n(a.t)})/${n(span)}`;
    expr = `if(lt(t,${n(b.t)}),${lerp},${expr})`;
  }
  return `if(lt(t,${n(pts[0].t)}),${n(pts[0].v)},${expr})`;
}

/**
 * Keyframe curve as an FFmpeg expression of variable v. Smooth curves use
 * smoothstep easing between keys (same as keyAt in the editor), linear
 * curves are used for tracking data. Built as a balanced tree of if()s so
 * long point lists stay shallow.
 */
function keyExpr(pts, v = 't', { smooth = true, scale = 1, add = 0 } = {}) {
  const P = (pts || []).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v)).sort((a, b) => a.t - b.t);
  const val = (x) => n(x * scale + add);
  if (P.length === 0) return null;
  if (P.length === 1) return val(P[0].v);
  const seg = (i) => {
    const a = P[i];
    const b = P[i + 1];
    const span = Math.max(1e-4, b.t - a.t);
    const u = `clip((${v}-${n(a.t)})/${n(span)},0,1)`;
    const mode=smooth===false?'linear':a.ease||'smooth';
    const e=mode==='linear'?u:mode==='hold'?`if(lt(${u},1),0,1)`:mode==='in'?`${u}*${u}`:mode==='out'?`(1-(1-${u})*(1-${u}))`:`${u}*${u}*(3-2*${u})`;
    return `${val(a.v)}+(${n((b.v - a.v) * scale)})*${e}`;
  };
  const node = (lo, hi) => {
    if (hi - lo === 1) return seg(lo);
    const mid = (lo + hi) >> 1;
    return `if(lt(${v},${n(P[mid].t)}),${node(lo, mid)},${node(mid, hi)})`;
  };
  return node(0, P.length - 1);
}
const hasKeys = (keys, prop) => !!(keys && Array.isArray(keys[prop]) && keys[prop].length);

/** Voice preset stages to an FFmpeg audio chain. */
function fxChain(stages) {
  const out = [];
  for (const s of stages || []) {
    if (s.type === 'highpass') out.push(`highpass=f=${n(s.f)}:t=q:w=0.7071`);
    else if (s.type === 'lowpass') out.push(`lowpass=f=${n(s.f)}:t=q:w=0.7071`);
    else if (s.type === 'peaking') out.push(`equalizer=f=${n(s.f)}:t=q:w=${n(s.q || 1)}:g=${n(s.g)}`);
    else if (s.type === 'lowshelf') out.push(`lowshelf=f=${n(s.f)}:t=s:w=1:g=${n(s.g)}`);
    else if (s.type === 'highshelf') out.push(`highshelf=f=${n(s.f)}:t=s:w=1:g=${n(s.g)}`);
    else if (s.type === 'comp')
      out.push(`acompressor=threshold=${n(s.threshold)}dB:ratio=${n(s.ratio)}:attack=${n(s.attack * 1000, 2)}:release=${n(s.release * 1000, 2)}:knee=2.8:makeup=${n(Math.max(1, Math.min(64, Math.pow(10, (s.makeup || 0) / 20))), 3)}`);
    else if (s.type === 'gain') out.push(`volume=${n(s.g)}dB`);
  }
  return out.join(',');
}

/**
 * Frame a source inside W x H. Returns a filter chain (input already
 * scaled/converted) for fill, fit and blur modes with reframe position/zoom.
 */
function sourceCrop(c) {
  const w=c.srcW|0,h=c.srcH|0;
  if(!c.crop||w<1||h<1)return {w,h,filter:''};
  const clamp=v=>Math.max(0,Math.min(1,Number(v)||0));
  const l=Math.min(.9,clamp(c.crop.left)),t=Math.min(.9,clamp(c.crop.top));
  const r=Math.min(.9-l,clamp(c.crop.right)),b=Math.min(.9-t,clamp(c.crop.bottom));
  const x=Math.min(w-1,Math.round(l*w)),y=Math.min(h-1,Math.round(t*h));
  const cw=Math.max(1,w-x-Math.round(r*w)),ch=Math.max(1,h-y-Math.round(b*h));
  return {w:cw,h:ch,filter:x||y||cw!==w||ch!==h?'crop='+cw+':'+ch+':'+x+':'+y+':exact=1,':''};
}
function framingChain(c, W, H, id, pf = 'rgb24') {
  const fit = c.fit || 'fill';
  const fx = Number.isFinite(c.frame?.x) ? c.frame.x : 0.5;
  const fy = Number.isFinite(c.frame?.y) ? c.frame.y : 0.5;
  const zoom = Math.max(0.2, Number(c.frame?.zoom) || 1);
  const {w,h,filter} = sourceCrop(c);
  if (!w || !h) {
    // Unknown source size: classic centered framing.
    return fit === 'fill'
      ? `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,format=${pf},crop=${W}:${H}`
      : `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,format=${pf},pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${pf==='rgba'?'black@0':'black'}`;
  }
  const s = (fit === 'fill' ? Math.max(W / w, H / h) : Math.min(W / w, H / h)) * zoom;
  const sw = even(w * s);
  const sh = even(h * s);
  const pos=(free,fallback,scaled,output)=>Math.round(Number.isFinite(free)?Math.max(1-scaled,Math.min(output-1,free*output)):fallback);
  const px=pos(c.frame?.freeX,(W-sw)*fx,sw,W);
  const py=pos(c.frame?.freeY,(H-sh)*fy,sh,H);
  if (fit === 'blur') {
    const bw = even(W / 6);
    const bh = even(H / 6);
    return (
      `${filter}split=2[fg${id}][bgs${id}];` +
      `[bgs${id}]scale=${bw}:${bh}:force_original_aspect_ratio=increase,format=${pf},crop=${bw}:${bh},gblur=sigma=3,scale=${W}:${H}:flags=bicubic,colorchannelmixer=rr=0.72:gg=0.72:bb=0.72[bg${id}];` +
      `[fg${id}]scale=${sw}:${sh}:flags=lanczos,format=${pf}[fgs${id}];` +
      `[bg${id}][fgs${id}]overlay=${px}:${py}:format=${pf === 'rgb24' ? 'rgb' : 'auto'}`
    );
  }
  const cx = Math.max(0, -px);
  const cy = Math.max(0, -py);
  const cw = Math.min(sw - cx, W - Math.max(0, px));
  const ch = Math.min(sh - cy, H - Math.max(0, py));
  let chain = `${filter}scale=${sw}:${sh}:flags=lanczos,format=${pf}`;
  if (cx > 0 || cy > 0 || cw < sw || ch < sh) chain += `,crop=${cw}:${ch}:${cx}:${cy}`;
  if (cw < W || ch < H) chain += `,pad=${W}:${H}:${Math.max(0, px)}:${Math.max(0, py)}:color=${pf==='rgba'?'black@0':'black'}`;
  return chain;
}

/** Ken Burns style motion as zoompan expressions. */
function motionChain(c, W, H, fps) {
  const K = c.keys;
  if (hasKeys(K, 'zoom') || hasKeys(K, 'px') || hasKeys(K, 'py')) {
    // Keyframed camera: zoom >= 1 and a pan position 0..1 on each axis.
    const tv = `(on/${fps})`;
    const z = keyExpr((K.zoom || []).map((p) => ({ ...p, v: Math.max(1, Math.min(4, p.v)) })), tv) || '1';
    const px = keyExpr(K.px, tv) || '0.5';
    const py = keyExpr(K.py, tv) || '0.5';
    return (
      `,scale=${W * 2}:${H * 2}:flags=bicubic,` +
      `zoompan=z='${z}':x='(1-1/zoom)*(${px})*iw':y='(1-1/zoom)*(${py})*ih':d=1:s=${W}x${H}:fps=${fps}`
    );
  }
  const m = c.motion;
  if (!m || !m.type || m.type === 'none') return '';
  const a = Math.max(0.02, Math.min(0.6, Number(m.amount) || 0.15));
  const frames = Math.max(2, Math.round(c.dur * fps));
  const p = `(on/${frames - 1})`;
  let z = `${n(1 + a)}`;
  let cx = '0.5';
  let cy = '0.5';
  const off = (1 - 1 / (1 + a)) / 2;
  switch (m.type) {
    case 'in':
      z = `(1+${n(a)}*${p})`;
      break;
    case 'out':
      z = `(1+${n(a)}*(1-${p}))`;
      break;
    case 'left':
      cx = `(0.5+${n(off)}-${n(2 * off)}*${p})`;
      break;
    case 'right':
      cx = `(0.5-${n(off)}+${n(2 * off)}*${p})`;
      break;
    case 'up':
      cy = `(0.5+${n(off)}-${n(2 * off)}*${p})`;
      break;
    case 'down':
      cy = `(0.5-${n(off)}+${n(2 * off)}*${p})`;
      break;
    default:
      return '';
  }
  // Upscale first so the moving crop lands on half pixels (less jitter).
  return (
    `,scale=${W * 2}:${H * 2}:flags=bicubic,` +
    `zoompan=z='${z}':x='(${cx}-0.5/zoom)*iw':y='(${cy}-0.5/zoom)*ih':d=1:s=${W}x${H}:fps=${fps}`
  );
}

function speedChain(c) {
  if (c.kind !== 'video') return '';
  if (c.ramp && Number(c.ramp.from) > 0 && Number(c.ramp.to) > 0 && Math.abs(c.ramp.from - c.ramp.to) > 1e-3) {
    const s0 = Number(c.ramp.from);
    const s1 = Number(c.ramp.to);
    const D = Math.max(0.05, Number(c.srcDur));
    const k = (s1 - s0) / D;
    return `setpts=PTS-STARTPTS,setpts='(log((${n(s0, 6)}+(${n(k, 6)})*T)/${n(s0, 6)})/(${n(k, 6)}))/TB',`;
  }
  const s = Number(c.speed) || 1;
  if (Math.abs(s - 1) > 1e-4) return `setpts=(PTS-STARTPTS)/${n(s, 6)},`;
  return '';
}

function encoderArgs(out={}) {
  const q = Math.round(Math.max(0,Math.min(51,Number(out.crf??18))));
  if(out.encoder==='h264_nvenc')return ['-c:v','h264_nvenc','-preset','p4','-rc','vbr','-cq',String(q),'-b:v','0'];
  if(out.encoder==='h264_qsv')return ['-c:v','h264_qsv','-preset','medium','-global_quality',String(q)];
  if(out.encoder==='h264_amf')return ['-c:v','h264_amf','-quality','balanced','-rc','cqp','-qp_i',String(q),'-qp_p',String(q)];
  return ['-c:v','libx264','-preset',out.preset||'medium','-crf',String(q)];
}

function buildPlan(job) {
  if (!job || !Array.isArray(job.clips) || job.clips.length === 0) {
    throw new Error('Add at least one clip to the Film track before exporting.');
  }
  const W = job.width | 0;
  const H = job.height | 0;
  const fps = job.fps || 24;
  const args = ['-hide_banner', '-y'];
  const graph = [];
  let input = 0;
  const addInput = (list) => {
    args.push(...list);
    return input++;
  };
  const audioOnly = job.audioOnly || null;
  const include = audioOnly ? new Set(audioOnly.include || ['voice']) : null;

  const { starts, total: T, trans } = sequenceTiming(job.clips);

  // Inputs for a film or overlay clip. Video reads srcDur seconds of source.
  const clipInput = (c) => {
    if (c.kind === 'image') return addInput(['-loop', '1', '-framerate', String(fps), '-t', n(c.dur), '-i', c.path]);
    return addInput(['-ss', n(c.in || 0), '-t', n(c.srcDur ?? c.dur), ...(c.alpha && /\.webm$/i.test(c.path)?['-c:v','libvpx-vp9']:[]), '-i', c.path]);
  };
  const clipAudio = (c, idx, label) => {
    const ramped = c.ramp && Math.abs((c.ramp.from || 1) - (c.ramp.to || 1)) > 1e-3;
    if (c.kind === 'video' && c.hasAudio && !c.muted && !ramped && idx != null) {
      const tempo = atempoChain(Number(c.speed) || 1);
      const fx = fxChain(c.fx);
      graph.push(
        `[${idx}:a]${AFMT},asetpts=PTS-STARTPTS${fx ? ',' + fx : ''},volume=${n(c.volume ?? 1)}${tempo ? ',' + tempo : ''},apad,atrim=end=${n(c.dur)},asetpts=PTS-STARTPTS[${label}]`
      );
    } else {
      graph.push(`aevalsrc=0:c=stereo:s=48000:d=${n(c.dur)},${AFMT}[${label}]`);
    }
  };

  let vCur = null;
  let aCur = null;

  if (!audioOnly) {
    // ---------- Film track ----------
    job.clips.forEach((c, i) => {
      const idx = clipInput(c);
      const lutFile = c.lut !== undefined ? c.lut : c.useLook !== false ? job.lut : null;
      const look = lutFile ? `,lut3d=file=${lutFile}:interp=tetrahedral` : '';
      // HDR and log sources keep 16 bits per channel until the LUT has
      // converted them to normal video.
      const pf = c.hdr ? 'rgb48le' : 'rgb24';
      if(c.hidden)graph.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${n(c.dur)},format=yuv420p[v${i}]`);
      else graph.push(
        `[${idx}:v]setpts=PTS-STARTPTS,${speedChain(c)}${framingChain(c, W, H, `c${i}`, pf)},setsar=1,fps=${fps}${motionChain(c, W, H, fps)},format=${pf}${look},` +
          `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,` +
          `tpad=stop_mode=clone:stop_duration=2,trim=duration=${n(c.dur)},setpts=PTS-STARTPTS,fps=${fps}[v${i}]`
      );
      clipAudio(c, idx, `a${i}`);
    });

    // Join clips: hard cuts use concat, transitions use xfade/acrossfade.
    vCur = 'v0';
    aCur = 'a0';
    let len = job.clips[0].dur;
    const fxWindows = [];
    for (let i = 1; i < job.clips.length; i++) {
      const t = trans[i];
      const vOut = `vs${i}`;
      const aOut = `as${i}`;
      if (t.type === 'none') {
        // FFmpeg 7 marks setpts/concat output as variable rate, which xfade
        // rejects, so the constant rate is asserted again after every join.
        graph.push(`[${vCur}][v${i}]concat=n=2:v=1:a=0,fps=${fps}[${vOut}]`);
        graph.push(`[${aCur}][a${i}]concat=n=2:v=0:a=1[${aOut}]`);
        len += job.clips[i].dur;
      } else {
        const offset = len - t.dur;
        graph.push(`[${vCur}][v${i}]xfade=transition=${XFADE[t.type]}:duration=${n(t.dur)}:offset=${n(offset)}[${vOut}]`);
        graph.push(`[${aCur}][a${i}]acrossfade=d=${n(t.dur)}:c1=tri:c2=tri[${aOut}]`);
        if (FX_TRANSITIONS.has(t.type)) fxWindows.push({ type: t.type, start: offset, dur: t.dur });
        len = offset + job.clips[i].dur;
      }
      vCur = vOut;
      aCur = aOut;
    }
    // Whip pans get motion blur, glitches get split color channels.
    const whip = fxWindows.filter((w) => w.type === 'whip');
    const glitch = fxWindows.filter((w) => w.type === 'glitch');
    if (whip.length) {
      const en = whip.map((w) => `between(t,${n(w.start + w.dur * 0.2)},${n(w.start + w.dur * 0.8)})`).join('+');
      graph.push(`[${vCur}]gblur=sigma=${n(W / 60, 2)}:sigmaV=0:enable='${en}'[vwhip]`);
      vCur = 'vwhip';
    }
    if (glitch.length) {
      const en = glitch.map((w) => `between(t,${n(w.start)},${n(w.start + w.dur)})`).join('+');
      const r = Math.max(2, Math.round(W / 160));
      graph.push(`[${vCur}]format=gbrp,rgbashift=rh=-${r}:bh=${r}:enable='${en}',format=yuv420p[vglitch]`);
      vCur = 'vglitch';
    }
    job._fxWindows = fxWindows;
  } else {
    // Audio-only render (used for captions): clip sound placed at its start.
    const parts = [];
    if (include.has('clips')) {
      job.clips.forEach((c, i) => {
        if (!(c.kind === 'video' && c.hasAudio && !c.muted)) return;
        const idx = addInput(['-ss', n(c.in || 0), '-t', n(c.srcDur ?? c.dur), '-i', c.path]);
        clipAudio(c, idx, `ca${i}`);
        const ms = Math.round(starts[i] * 1000);
        graph.push(`[ca${i}]adelay=${ms}|${ms}[cd${i}]`);
        parts.push(`cd${i}`);
      });
    }
    graph.push(`aevalsrc=0:c=stereo:s=48000:d=${n(T)},${AFMT}[abase]`);
    if (parts.length) {
      graph.push(`[abase]${parts.map((p) => `[${p}]`).join('')}amix=inputs=${parts.length + 1}:normalize=0:duration=first:dropout_transition=0[aclips]`);
      aCur = 'aclips';
    } else aCur = 'abase';
  }

  // ---------- Overlay track (B-roll, picture in picture, green screen) ----------
  const overlayAudio = [];
  let v = vCur;
  (job.overlays || []).forEach((o, j) => {
    if (!(o.dur > 0) || o.start >= T) return;
    const idx = clipInput(o);
    if (!audioOnly && !o.hidden) {
      const pf = o.alpha || (!o.hdr && (Number.isFinite(o.frame?.freeX)||Number.isFinite(o.frame?.freeY))) ? 'rgba' : o.hdr ? 'rgb48le' : 'rgb24';
      const lut = o.lut ? `,lut3d=file=${o.lut}:interp=tetrahedral` : '';
      const K = o.keys || {};
      const keyed = o.key && o.key.color;
      // Green screen: key before the look so a creative grade cannot shift
      // the screen color. HDR sources are converted first.
      let keyChain = '';
      if (keyed) {
        const kc = o.key.color.replace('#', '0x');
        keyChain = `,colorkey=color=${kc}:similarity=${n(Math.max(0.01, o.key.similarity ?? 0.3), 3)}:blend=${n(Math.max(0, o.key.blend ?? 0.1), 3)}`;
        if (o.key.spill) keyChain += o.key.spill === 'blue' ? ',despill=type=blue:green=0:blue=-1' : ',despill=type=green';
      }
      const colorAndKey = o.hdr || !keyed ? `${lut},format=rgba${keyChain}` : `,format=rgba${keyChain}${lut}`;
      let x = '0';
      let y = '0';
      let body = '';
      let pre = '';
      const tl = `(t-${n(o.start)})`;
      if (o.mode === 'pip' && o.box) {
        const bw = even(o.box.w);
        const bh = even(o.box.h);
        const b = o.mask ? 0 : Math.max(0, Math.round(o.border?.w || 0));
        body = `${sourceCrop(o).filter}scale=${bw}:${bh}:flags=lanczos,format=${pf},setsar=1,fps=${fps}${colorAndKey}`;
        const kx = keyExpr(K.x, tl, { scale: W });
        const ky = keyExpr(K.y, tl, { scale: H });
        const kw = keyExpr(K.w, 't', { scale: W });
        pre = body;
        body = '';
        if (kw) body += `,scale=w='max(16,trunc((${kw})/2)*2)':h=-2:eval=frame:flags=bicubic`;
        if (b > 0) body += kw ? `,pad=w='iw+${2 * b}':h='ih+${2 * b}':x=${b}:y=${b}:color=${(o.border.color || '#ffffff').replace('#', '0x')}:eval=frame` : `,pad=${bw + 2 * b}:${bh + 2 * b}:${b}:${b}:color=${(o.border.color || '#ffffff').replace('#', '0x')}`;
        x = kx ? `'${kx}-${b}'` : String(Math.round(o.box.x) - b);
        y = ky ? `'${ky}-${b}'` : String(Math.round(o.box.y) - b);
      } else {
        pre = `${framingChain(o, W, H, `o${j}`, pf)},setsar=1,fps=${fps}${colorAndKey}`;
      }
      // Mask: multiply the alpha with a feathered shape image.
      let src = `[${idx}:v]setpts=PTS-STARTPTS,${o.kind === 'video' ? speedChain(o) : ''}${pre}`;
      if (o.mask) {
        const mi = addInput(['-loop', '1', '-framerate', String(fps), '-t', n(o.dur + 1), '-i', o.mask]);
        graph.push(`${src},split[om${j}c][om${j}a]`);
        graph.push(`[om${j}a]alphaextract[om${j}x]`);
        graph.push(`[${mi}:v]format=gray,setpts=PTS-STARTPTS[om${j}m]`);
        graph.push(`[om${j}x][om${j}m]blend=all_mode=multiply:shortest=1[om${j}y]`);
        graph.push(`[om${j}c][om${j}y]alphamerge[om${j}]`);
        src = `[om${j}]null`;
      }
      const fi = Math.min(o.fadeIn || 0, o.dur / 2);
      const fo = Math.min(o.fadeOut || 0, o.dur / 2);
      let fades = '';
      if (fi > 0) fades += `,fade=t=in:st=0:d=${n(fi)}:alpha=1`;
      if (fo > 0) fades += `,fade=t=out:st=${n(o.dur - fo)}:d=${n(fo)}:alpha=1`;
      const ko = keyExpr(K.opacity, 'T');
      let op = '';
      if (ko) op = `,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${ko},0,1)*${n(o.opacity ?? 1, 3)}'`;
      else if (o.opacity != null && o.opacity < 0.999) op = `,colorchannelmixer=aa=${n(Math.max(0, o.opacity), 3)}`;
      graph.push(`${src}${body},format=rgba${op}${fades},trim=duration=${n(o.dur)},setpts=PTS-STARTPTS+${n(o.start)}/TB[ov${j}]`);
      const animated = x.startsWith("'") || y.startsWith("'");
      const mode=o.mode==='full' && ['multiply','screen','overlay','softlight','difference'].includes(o.blendMode)?o.blendMode:null;
      if(mode){
        // Blend RGB first, then restore the overlay's alpha and composite only in its time window.
        graph.push(`[${v}]split[bk${j}][bb${j}]`);
        graph.push(`[bb${j}]format=gbrp[bg${j}]`);
        graph.push(`[ov${j}]split[bc${j}][ba${j}]`);
        graph.push(`[bc${j}]format=gbrp[bf${j}]`);
        graph.push(`[ba${j}]alphaextract[bmask${j}]`);
        graph.push(`[bg${j}][bf${j}]blend=all_mode=${mode}[blend${j}]`);
        graph.push(`[blend${j}][bmask${j}]alphamerge[bmix${j}]`);
        graph.push(`[bk${j}][bmix${j}]overlay=0:0:enable='gte(t,${n(o.start)})*lt(t,${n(o.start+o.dur)})':eof_action=pass:format=auto[vov${j}]`);
      } else graph.push(`[${v}][ov${j}]overlay=x=${x}:y=${y}:eof_action=pass:format=auto${animated ? ':eval=frame' : ''}[vov${j}]`);
      v = `vov${j}`;
    }
    if (o.audio && o.hasAudio && o.kind === 'video' && !o.ramp) {
      const ms = Math.round(o.start * 1000);
      const tempo = atempoChain(o.speed || 1);
      graph.push(`[${idx}:a]${AFMT},asetpts=PTS-STARTPTS,volume=${n(o.audio.volume ?? 1)}${tempo ? ',' + tempo : ''},atrim=end=${n(o.dur)}${ms > 0 ? `,adelay=${ms}|${ms}` : ''}[oa${j}]`);
      overlayAudio.push(`oa${j}`);
    }
  });

  if (!audioOnly) {
    // ---------- Light leak and film burn transitions ----------
    (job._fxWindows || []).forEach((w, k) => {
      if (w.type !== 'leak' && w.type !== 'burn') return;
      const file = job.fxImages?.[w.type];
      if (!file) return;
      const li = addInput(['-loop', '1', '-framerate', String(fps), '-t', n(w.dur), '-i', file]);
      const h = w.dur / 2;
      graph.push(`[${li}:v]format=rgba,fade=t=in:st=0:d=${n(h)}:alpha=1,fade=t=out:st=${n(h)}:d=${n(h)}:alpha=1,setpts=PTS-STARTPTS+${n(w.start)}/TB[lk${k}]`);
      graph.push(`[${v}][lk${k}]overlay=0:0:eof_action=pass:format=auto[vlk${k}]`);
      v = `vlk${k}`;
    });
    delete job._fxWindows;

    // ---------- Privacy blur (tracked boxes) ----------
    (job.blurs || []).forEach((bl, j) => {
      if (!(bl.dur > 0) || bl.start >= T) return;
      const bw = Math.min(W, even(bl.w));
      const bh = Math.min(H, even(bl.h));
      const pts = (bl.pts || []).length ? bl.pts : [{ t: bl.start, x: W / 2, y: H / 2 }];
      const cx = keyExpr(pts.map((p) => ({ t: p.t, v: p.x })), 't', { smooth: false });
      const cy = keyExpr(pts.map((p) => ({ t: p.t, v: p.y })), 't', { smooth: false });
      const S = n(bl.start);
      const E = n(Math.min(T, bl.start + bl.dur));
      let fx;
      if (bl.style === 'pixelate') {
        const blocks = Math.max(3, Math.round(Math.min(bw, bh) / Math.max(4, (bl.strength ?? 0.5) * Math.min(W, H) * 0.06)));
        fx = `scale=${Math.max(1, Math.round((bw / Math.min(bw, bh)) * blocks))}:${Math.max(1, Math.round((bh / Math.min(bw, bh)) * blocks))}:flags=area,scale=${bw}:${bh}:flags=neighbor`;
      } else if (bl.style === 'black') {
        fx = `drawbox=x=0:y=0:w=${bw}:h=${bh}:color=black:t=fill`;
      } else {
        fx = `gblur=sigma=${n(Math.max(4, (bl.strength ?? 0.5) * Math.min(bw, bh) * 0.4), 2)}:steps=3`;
      }
      graph.push(`[${v}]split[bm${j}][bs${j}]`);
      let crop = `[bs${j}]crop=w=${bw}:h=${bh}:x='clip((${cx})-${bw / 2},0,iw-${bw})':y='clip((${cy})-${bh / 2},0,ih-${bh})',${fx},format=rgba`;
      if (bl.mask) {
        const mi = addInput(['-loop', '1', '-framerate', String(fps), '-t', n(T + 1), '-i', bl.mask]);
        graph.push(`${crop}[bc${j}]`);
        graph.push(`[${mi}:v]format=gray,scale=${bw}:${bh},setpts=PTS-STARTPTS[bk${j}]`);
        graph.push(`[bc${j}][bk${j}]alphamerge[bb${j}]`);
      } else graph.push(`${crop}[bb${j}]`);
      graph.push(`[bm${j}][bb${j}]overlay=x='clip((${cx})-${bw / 2},0,W-${bw})':y='clip((${cy})-${bh / 2},0,H-${bh})':enable='between(t,${S},${E})':eval=frame:format=auto[vb${j}]`);
      v = `vb${j}`;
    });

    // ---------- Look: grain, frame (vignette + letterbox), titles ----------
    const grain = Math.round(Math.max(0, Math.min(1, job.grain || 0)) * 28);
    if (grain > 0) {
      graph.push(`[${v}]format=yuv420p,noise=c0s=${grain}:c0f=t+u[vg]`);
      v = 'vg';
    }
    if (job.frame) {
      const fi = addInput(['-loop', '1', '-framerate', String(fps), '-t', n(T + 1), '-i', job.frame]);
      graph.push(`[${fi}:v]format=rgba,setpts=PTS-STARTPTS[frm]`);
      graph.push(`[${v}][frm]overlay=0:0:shortest=1[vf]`);
      v = 'vf';
    }
    (job.titles || []).forEach((t, j) => {
      if (!(t.dur > 0) || t.start >= T) return;
      const S = n(t.start);
      const anim = t.anim || 'fade';
      let ti;
      let pre = '';
      if (anim === 'type' && t.seq) {
        ti = addInput(['-framerate', n(t.seq.rate, 4), '-start_number', '1', '-i', t.seq.pattern]);
        pre = `,tpad=stop_mode=clone:stop_duration=${n(t.dur + 1)},fps=${fps}`;
      } else {
        ti = addInput(['-loop', '1', '-framerate', String(fps), '-t', n(t.dur), '-i', t.path]);
      }
      const f = anim === 'credits' || anim === 'none' ? 0 : Math.min(t.fade ?? 0.6, t.dur / 2);
      let fades = '';
      if (f > 0) {
        if (anim !== 'type') fades += `,fade=t=in:st=0:d=${n(f)}:alpha=1`;
        fades += `,fade=t=out:st=${n(t.dur - f)}:d=${n(f)}:alpha=1`;
      }
      graph.push(`[${ti}:v]format=rgba${pre},trim=duration=${n(t.dur)}${fades},setpts=PTS-STARTPTS+${S}/TB[t${j}]`);
      let pos = 'x=0:y=0';
      const F = n(Math.max(0.2, Math.min(1.2, t.dur / 3)));
      if (anim === 'rise') pos = `x=0:y='${n(t.rise || H * 0.06)}*pow(1-clip((t-${S})/${F},0,1),3)'`;
      else if (anim === 'slide') pos = `x='-${n(t.slide || W * 0.08)}*pow(1-clip((t-${S})/${F},0,1),3)':y=0`;
      else if (anim === 'right') pos = `x='${n(W*0.16)}*pow(1-clip((t-${S})/${F},0,1),3)':y=0`;
      else if (anim === 'bounce') pos = `x=0:y='-${n(H*0.18)}*pow(1-clip((t-${S})/${F},0,1),2)*cos(clip((t-${S})/${F},0,1)*12.566370614359172)'`;
      else if (anim === 'drift') pos = `x='${n(W*0.08)}*(clip((t-${S})/${n(Math.max(0.05,t.dur))},0,1)-0.5)':y=0`;
      else if (anim === 'credits') pos = `x=0:y='main_h-(t-${S})*${n(((t.scrollH || H) + H) / t.dur)}'`;
      graph.push(`[${v}][t${j}]overlay=${pos}:eval=frame:eof_action=pass[vt${j}]`);
      v = `vt${j}`;
    });
    if (job.watermark && job.watermark.path) {
      const wm = job.watermark;
      const wi = addInput(['-loop', '1', '-framerate', String(fps), '-t', n(T + 1), '-i', wm.path]);
      const op = wm.opacity != null && wm.opacity < 0.999 ? `,colorchannelmixer=aa=${n(wm.opacity, 3)}` : '';
      graph.push(`[${wi}:v]scale=${even(wm.w)}:${even(wm.h)}:flags=lanczos,format=rgba${op},setpts=PTS-STARTPTS[wm]`);
      graph.push(`[${v}][wm]overlay=${Math.round(wm.x)}:${Math.round(wm.y)}:shortest=1[vw]`);
      v = 'vw';
    }
  }

  const fIn = Math.max(0, Math.min(job.fadeIn || 0, T / 3));
  const fOut = Math.max(0, Math.min(job.fadeOut || 0, T / 3));
  if (!audioOnly) {
    let vFinal = '';
    if (fIn > 0) vFinal += `fade=t=in:st=0:d=${n(fIn)},`;
    if (fOut > 0) vFinal += `fade=t=out:st=${n(T - fOut)}:d=${n(fOut)},`;
    graph.push(`[${v}]${vFinal}scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[vout]`);
  }

  // ---------- Audio: voice bus, music bus, sound effects, ducking, master ----------
  const audio = job.audio || {};
  const busFrom = (list, prefix) => {
    const labels = [];
    (list || []).forEach((c, k) => {
      if (!(c.dur > 0) || c.start >= T) return;
      const idx = addInput(['-ss', n(c.in || 0), '-t', n(c.dur), '-i', c.path]);
      const fi = Math.min(c.fadeIn || 0, c.dur / 2);
      const fo = Math.min(c.fadeOut || 0, c.dur / 2);
      const fx = fxChain(c.fx);
      let chain = `[${idx}:a]${AFMT},asetpts=PTS-STARTPTS${fx ? ',' + fx : ''},volume=${n(c.volume ?? 1)}`;
      const pan = Math.max(-1,Math.min(1,Number(c.pan)||0));
      if(pan) chain += `,pan=stereo|c0=${n(pan>0?1-pan:1)}*c0|c1=${n(pan<0?1+pan:1)}*c1`;
      const env = envelopeExpr(c.env);
      if (env) chain += `,volume='${env}':eval=frame`;
      if (fi > 0) chain += `,afade=t=in:st=0:d=${n(fi)}`;
      if (fo > 0) chain += `,afade=t=out:st=${n(c.dur - fo)}:d=${n(fo)}`;
      const ms = Math.round(Math.max(0, c.start) * 1000);
      if (ms > 0) chain += `,adelay=${ms}|${ms}`;
      const label = `${prefix}${k}`;
      graph.push(`${chain}[${label}]`);
      labels.push(label);
    });
    if (labels.length === 0) return null;
    if (labels.length === 1) return labels[0];
    const bus = `${prefix}bus`;
    graph.push(`${labels.map((l) => `[${l}]`).join('')}amix=inputs=${labels.length}:normalize=0:duration=longest:dropout_transition=0[${bus}]`);
    return bus;
  };

  let voice = !audioOnly || include.has('voice') ? busFrom(job.voice, 'vo') : null;
  let music = !audioOnly || include.has('music') ? busFrom(job.music, 'mu') : null;
  const sfx = !audioOnly ? busFrom(job.sfx, 'fx') : null;

  if (voice && audio.clean && CLEAN[audio.clean]) {
    graph.push(`[${voice}]${CLEAN[audio.clean]}[voc]`);
    voice = 'voc';
  }
  if (voice && music && audio.duck !== false && !audioOnly) {
    const amt = Math.max(0, Math.min(1, audio.duckAmount ?? 0.6));
    const ratio = n(2 + amt * 18, 2);
    graph.push(`[${voice}]asplit=2[vomix][vosc]`);
    graph.push(`[vosc]apad[voscp]`);
    graph.push(`[${music}][voscp]sidechaincompress=threshold=0.015:ratio=${ratio}:attack=30:release=450:makeup=1[mud]`);
    voice = 'vomix';
    music = 'mud';
  }

  const mixIn = [aCur, ...overlayAudio, voice, music, sfx].filter(Boolean);
  let master = mixIn.length === 1 ? `[${aCur}]anull` : `${mixIn.map((l) => `[${l}]`).join('')}amix=inputs=${mixIn.length}:normalize=0:duration=first:dropout_transition=0`;
  const lufs = Number(audio.loudness);
  if (audioOnly) {
    master += `,alimiter=limit=0.97:level=0`;
  } else if (Number.isFinite(lufs) && lufs < 0) {
    master += `,loudnorm=I=${lufs}:TP=-1.5:LRA=11,aresample=48000`;
  } else {
    master += `,alimiter=limit=0.97:level=0`;
  }
  if (!audioOnly) {
    if (fIn > 0) master += `,afade=t=in:st=0:d=${n(fIn)}`;
    if (fOut > 0) master += `,afade=t=out:st=${n(T - fOut)}:d=${n(fOut)}`;
  }
  graph.push(`${master},atrim=end=${n(T)}[aout]`);

  // ---------- Output ----------
  if (audioOnly) {
    args.push('-filter_complex_script', 'graph.txt', '-map', '[aout]', '-t', n(T), '-ac', '1', '-ar', String(audioOnly.rate || 16000), '-c:a', 'pcm_s16le', '-progress', 'pipe:1', '-nostats', audioOnly.path);
    return { args, filter: graph.join(';\n'), total: T };
  }
  const out = job.output || {};
  if(['mp3','wav','flac'].includes(out.format)){
    graph.push('[vout]nullsink');
    const codec={mp3:'libmp3lame',wav:'pcm_s16le',flac:'flac'}[out.format];
    args.push('-filter_complex_script','graph.txt','-map','[aout]','-t',n(T),'-c:a',codec,'-ar','48000','-ac','2',...(out.format==='mp3'?['-b:a','320k']:[]),'-progress','pipe:1','-nostats',out.path);
    return {args,filter:graph.join(';\n'),total:T};
  }
  if(out.format==='gif'){
    graph.push('[aout]anullsink');
    graph.push('[vout]fps=12,scale=640:640:force_original_aspect_ratio=decrease:flags=lanczos,split[g1][g2];[g1]palettegen=max_colors=128[pal];[g2][pal]paletteuse=dither=bayer[gifout]');
    args.push('-filter_complex_script','graph.txt','-map','[gifout]','-t',n(T),'-loop','0','-progress','pipe:1','-nostats',out.path);
    return {args,filter:graph.join(';\n'),total:T};
  }
  args.push(
    '-filter_complex_script', 'graph.txt',
    '-map', '[vout]',
    '-map', '[aout]',
    '-t', n(T),
    '-r', String(fps),
    ...encoderArgs(out),
    '-profile:v', out.profile || 'high',
    '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-color_range', 'tv'
  );
  if (out.maxrate) args.push('-maxrate', out.maxrate, '-bufsize', out.bufsize || out.maxrate);
  args.push('-c:a', 'aac', '-b:a', out.audioBitrate || '256k', '-ar', '48000', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', out.path || 'output.mp4');

  return { args, filter: graph.join(';\n'), total: T };
}

module.exports = { encoderArgs, buildPlan, sequenceTiming, envelopeExpr, keyExpr, fxChain, atempoChain, XFADE, CLEAN };
